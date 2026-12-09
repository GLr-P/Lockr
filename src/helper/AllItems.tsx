// Every item on the hero with its stats, sorted into groups: meta, off-meta gems, support, utility, by slot and phase.
import { useMemo, useState } from 'react'
import { ItemCell, Seg, Th, useLoad } from '../BuildExplorer'
import type { Assets, Item } from '../data'
import { heroItems, minGames, PHASES, SUPPORT_ITEMS, type Ctx } from '../helperData'
import { clock, compact, pct, signedPct, wilson } from '../stats'
import { ScoreBadge, type RatedSet } from './shared'

type Group = 'all' | 'meta' | 'offmeta' | 'trap' | 'support' | 'utility'
type SortKey = 'score' | 'name' | 'cost' | 'pick' | 'wr' | 'phaseLift' | 'buy'
const GROUPS: [Group, string][] = [
  ['all', 'All'],
  ['meta', 'Meta picks'],
  ['offmeta', 'Off-meta gems'],
  ['trap', 'Traps'],
  ['support', 'Support'],
  ['utility', 'Utility / actives'],
]
const GROUP_HINT: Record<Group, string> = {
  all: '',
  meta: 'Bought in 15%+ of games.',
  offmeta: 'Bought in under 8% of games but clearly win more than items bought at the same time.',
  trap: 'Popular (8%+) but clearly win less than items bought at the same time.',
  support: 'Heals, shields and team buffs.',
  utility: 'Items with an active ability (not support).',
}

interface Row {
  item: Item
  pick: number
  wr: number
  matches: number
  buy: number
  phase: number | null
  phaseLift: number | null
  score: number | null // rating behind the Score
  points: number | null
  sure: number
  tags: Group[]
}

export function AllItems({ assets, ctx, rated, onOpen }: { assets: Assets; ctx: Ctx; rated: RatedSet | null; onOpen: (id: number) => void }) {
  const [group, setGroup] = useState<Group>('all')
  const [slot, setSlot] = useState<'any' | Item['slot']>('any')
  const [phase, setPhase] = useState<number>(-1)
  const [sort, setSort] = useState<SortKey>('score')
  const key = [ctx.heroId, ctx.source, JSON.stringify(ctx.filters), JSON.stringify(ctx.style)].join('|')
  const data = useLoad(() => heroItems(ctx), [key])

  const rows = useMemo<Row[]>(() => {
    if (!data.data?.games) return []
    const { games } = data.data
    const minN = minGames(ctx, 30, 2)
    return data.data.rows
      .filter((r) => assets.itemById.has(r.item_id) && r.matches >= minN)
      .map((r) => {
        const item = assets.itemById.get(r.item_id)!
        const rt = rated?.byId.get(r.item_id)
        const pick = r.matches / games
        const tags: Group[] = []
        if (pick >= 0.15) tags.push('meta')
        if (rt && pick < 0.08 && rt.sure > 0) tags.push('offmeta')
        if (rt && pick >= 0.08 && rt.sure < 0) tags.push('trap')
        if (SUPPORT_ITEMS.includes(item.className)) tags.push('support')
        else if (item.active) tags.push('utility')
        return {
          item,
          pick,
          wr: r.wins / r.matches,
          matches: r.matches,
          buy: r.avg_buy_time_s ?? 0,
          phase: rt?.phase ?? null,
          phaseLift: rt?.lift ?? null,
          score: rt?.score ?? null,
          points: rt?.points ?? null,
          sure: wilson(r.wins, r.matches)[0],
          tags,
        }
      })
  }, [data.data, assets, rated, ctx])

  const shown = rows
    .filter((r) => (group === 'all' || r.tags.includes(group)) && (slot === 'any' || r.item.slot === slot) && (phase < 0 || r.phase === phase))
    .sort((a, b) => {
      if (sort === 'name') return a.item.name.localeCompare(b.item.name)
      if (sort === 'cost') return a.item.cost - b.item.cost
      if (sort === 'buy') return a.buy - b.buy
      if (sort === 'phaseLift') return (b.phaseLift ?? -1) - (a.phaseLift ?? -1)
      if (sort === 'score') return (b.score ?? -99) - (a.score ?? -99)
      return b[sort] - a[sort]
    })
  const base = data.data?.games ? data.data.wins / data.data.games : 0.5

  return (
    <>
      <div className="toolbar">
        <Seg value={group} onChange={setGroup} options={GROUPS} />
        <Seg
          value={slot}
          onChange={setSlot}
          options={[
            ['any', 'Any slot'],
            ['weapon', 'Weapon'],
            ['vitality', 'Vitality'],
            ['spirit', 'Spirit'],
          ]}
        />
        <Seg value={phase} onChange={setPhase} options={[[-1, 'Any time'], ...PHASES.map((p, i) => [i, p.name] as [number, string])]} />
      </div>
      {GROUP_HINT[group] && <p className="muted small">{GROUP_HINT[group]}</p>}
      {data.error && <p className="error small">Couldn't load: {data.error}</p>}
      {!data.data && !data.error && <p className="muted small">Loading items…</p>}
      {data.data && (
        <div className="tablewrap">
          <table className="items">
            <thead>
              <tr>
                <Th k="name" sort={sort} setSort={setSort}>
                  Item
                </Th>
                <Th k="score" sort={sort} setSort={setSort} title="Every statistic weighed together, 0-100 (50 = average item here). Weights: Best items by phase › Change how the Score is weighted">
                  Score
                </Th>
                <Th k="pick" sort={sort} setSort={setSort} title="Share of this hero's games that bought it">
                  Bought
                </Th>
                <Th k="wr" sort={sort} setSort={setSort} title={`Raw win rate (hero average ${pct(base)}). Late items win more because long games are won more`}>
                  Win rate
                </Th>
                <Th k="phaseLift" sort={sort} setSort={setSort} title="Win rate vs other items bought in the same phase: the fair comparison">
                  Vs same phase
                </Th>
                <Th k="buy" sort={sort} setSort={setSort}>
                  Bought at
                </Th>
                <th>Groups</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.item.id} className={r.matches < minGames(ctx, 300, 10) ? 'faded' : ''} onClick={() => onOpen(r.item.id)} style={{ cursor: 'pointer' }}>
                  <ItemCell item={r.item} />
                  <td>{r.points === null ? '–' : <ScoreBadge points={r.points} />}</td>
                  <td>{pct(r.pick)}</td>
                  <td>
                    {pct(r.wr)} <small className="muted">{compact(r.matches)}</small>
                  </td>
                  <td className={r.phaseLift === null ? '' : r.phaseLift > 0.005 ? 'good' : r.phaseLift < -0.005 ? 'bad' : ''}>
                    {r.phaseLift === null ? '–' : `${signedPct(r.phaseLift)}%`}
                  </td>
                  <td>
                    {clock(r.buy)} {r.phase !== null && <small className="muted">{PHASES[r.phase].name.toLowerCase()}</small>}
                  </td>
                  <td className="small muted">{r.tags.map((t) => GROUPS.find((g) => g[0] === t)![1]).join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <p className="muted small">No items in this group.</p>}
        </div>
      )}
    </>
  )
}

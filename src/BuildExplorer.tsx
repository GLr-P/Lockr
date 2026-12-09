import { Fragment, useEffect, useMemo, useState } from 'react'
import { proAccountIds } from './known'
import type { Assets, Filters, Item } from './data'
import { baseStats, comboStats, itemStats, timingStats, wpaStats, type Combo, type Scope, type TimingRow, type Wpa } from './queries'
import { clock, compact, expectedComboWinRate, pct, signedPct, toItemRows, wilson, type ItemRow } from './stats'
import { ScoreBadge } from './helper/shared'
import { refStats } from './helperData'
import { refValue, SCORE_PARTS, scoreItems, type ItemScore } from './score'
import { useWeights } from './Weights'

export const MIN_SAMPLE = 100 // rows with fewer matches are shown faded

/** Runs an async loader whenever `deps` change; ignores results that arrive after a newer request. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string } {
  const [state, setState] = useState<{ data: T | null; error: string }>({ data: null, error: '' })
  useEffect(() => {
    let live = true
    setState({ data: null, error: '' })
    load().then(
      (data) => live && setState({ data, error: '' }),
      (e: Error) => live && setState({ data: null, error: e.message }),
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return state
}

export function BuildExplorer(props: {
  assets: Assets
  filters: Filters
  heroId: number
  have: number[]
  setHave: (ids: number[]) => void
  enemy: number
  setEnemy: (id: number) => void
  prosOnly?: boolean
}) {
  const { assets, filters, heroId, have, setHave, enemy, setEnemy, prosOnly } = props
  const pros = useLoad(() => (prosOnly ? proAccountIds() : Promise.resolve(undefined)), [prosOnly])
  const [view, setView] = useState<'items' | 'combos'>('items')
  const scope = useMemo<Scope>(() => ({ assets, filters, heroId, have, enemy, accounts: pros.data ?? undefined }), [assets, filters, heroId, have, enemy, pros.data])
  if (prosOnly && !pros.data) return <p className="muted">Loading the pro list…</p>

  return (
    <section>
      <div className="toolbar">
        <Seg value={view} onChange={setView} options={[['items', 'Items'], ['combos', 'Combos']]} />
        <label>
          Against
          <select value={enemy} onChange={(e) => setEnemy(Number(e.target.value))}>
            <option value={0}>any enemy</option>
            {assets.heroes
              .filter((h) => h.id !== heroId)
              .map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
          </select>
        </label>
      </div>

      <div className="have">
        <span className="label">{have.length ? 'Already bought:' : 'Click an item to see what to buy with it.'}</span>
        {have.map((id) => {
          const it = assets.itemById.get(id)
          return (
            <button key={id} className={`chip slot-${it?.slot}`} onClick={() => setHave(have.filter((x) => x !== id))} title="Remove">
              {it?.icon && <img src={it.icon} alt="" />}
              {it?.name ?? id} ✕
            </button>
          )
        })}
        {have.length > 0 && (
          <button className="link" onClick={() => setHave([])}>
            clear
          </button>
        )}
      </div>

      {view === 'items' ? (
        <ItemsView scope={scope} onPick={(id) => setHave([...have, id])} />
      ) : (
        <CombosView scope={scope} onPick={(ids) => setHave([...new Set([...have, ...ids])])} />
      )}
    </section>
  )
}

/* ---------------- Items ---------------- */

type SortKey = 'score' | 'pickRate' | 'winRate' | 'delta' | 'confident' | 'wpa' | 'avgBuyS' | 'matches'
type SlotFilter = 'all' | Item['slot']

function ItemsView({ scope, onPick }: { scope: Scope; onPick: (id: number) => void }) {
  const { assets, heroId, have, enemy } = scope
  const [sort, setSort] = useState<SortKey>('score')
  const [slot, setSlot] = useState<SlotFilter>('all')
  const [tier, setTier] = useState(0)
  const [search, setSearch] = useState('')
  const [timingFor, setTimingFor] = useState(0)

  const main = useLoad(() => Promise.all([baseStats(scope), itemStats(scope)]), [scope])
  // The fair rating doesn't depend on chosen items or enemy, so it reloads only when hero or filters change.
  const wpa = useLoad(() => wpaStats(scope).catch(() => [] as Wpa[]), [assets, scope.filters, heroId])
  const wpaById = useMemo(() => new Map((wpa.data ?? []).map((w) => [w.item_id, w])), [wpa.data])
  const ref = useLoad(() => refStats(assets, scope.filters, heroId).catch(() => null), [assets, scope.filters, heroId])
  const weights = useWeights('lockr:score-weights2', SCORE_PARTS)

  const base = main.data?.[0]
  const baseWr = base?.matches ? base.wins / base.matches : 0
  const rows = useMemo(() => {
    if (!main.data) return null
    const [b, items] = main.data
    return toItemRows(
      items.filter((i) => assets.itemById.has(i.item_id) && !have.includes(i.item_id)),
      b.wins,
      b.matches,
    )
  }, [main.data, assets, have])

  // Score: every statistic here weighed together (same weights as the Build helper)
  const scores = useMemo(() => {
    if (!rows) return new Map<number, ItemScore>()
    const r0 = ref.data
    return scoreItems(
      rows.map((r) => ({
        id: r.itemId,
        delta: r.delta * (r.matches / (r.matches + 80)),
        sure: r.ci[0] - baseWr,
        popular: Math.sqrt(r.pickRate),
        fair: wpaById.get(r.itemId)?.wpa ?? null,
        pros: refValue(r0?.pros?.get(r.itemId), !!r0?.pros),
        high: refValue(r0?.high?.get(r.itemId), !!r0?.high),
      })),
      weights.w,
    )
  }, [rows, baseWr, wpaById, ref.data, weights.w])

  const shown = useMemo(() => {
    if (!rows) return []
    const q = search.trim().toLowerCase()
    const out = rows.filter((r) => {
      const it = assets.itemById.get(r.itemId)!
      return (slot === 'all' || it.slot === slot) && (!tier || it.tier === tier) && (!q || it.name.toLowerCase().includes(q))
    })
    const key = (r: ItemRow) =>
      sort === 'score'
        ? (scores.get(r.itemId)?.rating ?? -99)
        : sort === 'confident'
        ? r.ci[0] - baseWr
        : sort === 'wpa'
          ? (wpaById.get(r.itemId)?.wpa_low ?? -99)
          : sort === 'avgBuyS'
            ? -r.avgBuyS
            : r[sort]
    return out.sort((a, b) => key(b) - key(a))
  }, [rows, slot, tier, search, sort, assets, baseWr, wpaById, scores])

  const heroName = assets.heroById.get(heroId)?.name ?? ''
  const enemyName = enemy ? assets.heroById.get(enemy)?.name : ''

  return (
    <>
      {base && (
        <p className="summary">
          <b>{heroName}</b>
          {have.length ? ' with these items' : ''}
          {enemyName ? ` against ${enemyName}` : ''}: <b>{pct(baseWr)}</b> win rate over <b>{compact(base.matches)}</b> matches.
        </p>
      )}

      <div className="toolbar">
        <Seg value={slot} onChange={setSlot} options={[['all', 'All'], ['weapon', 'Weapon'], ['vitality', 'Vitality'], ['spirit', 'Spirit']]} />
        <Seg value={tier} onChange={setTier} options={[[0, 'Any tier'], [1, '800'], [2, '1.6k'], [3, '3.2k'], [4, '6.4k']]} />
        <input placeholder="Find item" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {main.error && <p className="error">Couldn't load stats: {main.error}</p>}
      {!rows && !main.error && <p className="muted">Loading…</p>}
      {rows && (
        <div className="tablewrap">
        <table className="items">
          <thead>
            <tr>
              <th>Item</th>
              <Th k="score" sort={sort} setSort={setSort} title="Every statistic weighed together, 0-100 (50 = average item here): win rate vs average, proven win rate, popularity, fair rating, pros and high ranks">
                Score
              </Th>
              <Th k="pickRate" sort={sort} setSort={setSort} title="Share of matches that bought it">
                Pick
              </Th>
              <Th k="winRate" sort={sort} setSort={setSort} title="Win rate of matches that bought it">
                Win rate
              </Th>
              <Th k="delta" sort={sort} setSort={setSort} title="Win rate minus the base win rate above">
                Delta
              </Th>
              <Th k="confident" sort={sort} setSort={setSort} title="Worst-case delta: low end of the 95% range minus base. Sorts out lucky small samples">
                Sure delta
              </Th>
              <Th
                k="wpa"
                sort={sort}
                setSort={setSort}
                title="Fair rating (win probability added): how much more often buyers win than players who bought another item of the same tier at the same minute and game state. Not fooled by late buys or rich teams. Uses rank and time filters only"
              >
                Fair
              </Th>
              <Th k="avgBuyS" sort={sort} setSort={setSort} title="Average game time it was bought">
                Bought at
              </Th>
              <Th k="matches" sort={sort} setSort={setSort}>
                Matches
              </Th>
              <th title="Win rate by when it was bought" />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const it = assets.itemById.get(r.itemId)!
              const w = wpaById.get(r.itemId)
              return (
                <Fragment key={r.itemId}>
                  <tr className={r.matches < MIN_SAMPLE ? 'faded' : ''} onClick={() => onPick(r.itemId)} title="Add to already bought">
                    <ItemCell item={it} />
                    <td>{scores.get(r.itemId) ? <ScoreBadge points={scores.get(r.itemId)!.points} /> : '–'}</td>
                    <td>
                      <Bar value={r.pickRate} />
                      {pct(r.pickRate)}
                    </td>
                    <td title={`95% range ${pct(r.ci[0])} – ${pct(r.ci[1])}`}>{pct(r.winRate)}</td>
                    <td className={r.significant > 0 ? 'good' : r.significant < 0 ? 'bad' : ''}>{signedPct(r.delta)}</td>
                    <td className="muted">{signedPct(r.ci[0] - baseWr)}</td>
                    <td
                      className={w ? (w.wpa_low > 0 ? 'good' : w.wpa_high < 0 ? 'bad' : 'muted') : 'muted'}
                      title={w ? `${w.wpa_low.toFixed(1)} to ${w.wpa_high.toFixed(1)} points, ${compact(w.purchases)} purchases` : 'Not enough data'}
                    >
                      {w ? `${w.wpa >= 0 ? '+' : ''}${w.wpa.toFixed(1)}` : wpa.data ? '–' : '…'}
                    </td>
                    <td>{clock(r.avgBuyS)}</td>
                    <td className="muted">{compact(r.matches)}</td>
                    <td>
                      <button
                        className={`icon ${timingFor === r.itemId ? 'on' : ''}`}
                        title="Win rate by when it was bought"
                        onClick={(e) => {
                          e.stopPropagation()
                          setTimingFor(timingFor === r.itemId ? 0 : r.itemId)
                        }}
                      >
                        ◷
                      </button>
                    </td>
                  </tr>
                  {timingFor === r.itemId && (
                    <tr className="detail">
                      <td colSpan={10}>
                        <Timing scope={scope} itemId={r.itemId} baseWr={baseWr} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
        </div>
      )}
      {rows && (
        <p className="muted small">
          Green/red delta: the whole 95% range is above/below the base (not luck). Faded rows have under {MIN_SAMPLE} matches. Win rates
          favour items bought late (rich, winning teams buy them); the Fair column and the ◷ timing view correct for that.
        </p>
      )}
    </>
  )
}

const WINDOWS: [number, number][] = [
  [0, 5],
  [5, 10],
  [10, 15],
  [15, 20],
  [20, 25],
  [25, 30],
  [30, 35],
  [35, 999],
]

function Timing({ scope, itemId, baseWr }: { scope: Scope; itemId: number; baseWr: number }) {
  const t = useLoad(() => timingStats(scope), [scope])
  if (t.error) return <p className="error">Couldn't load timing: {t.error}</p>
  if (!t.data) return <p className="muted">Loading timing…</p>
  const rows = t.data.filter((r: TimingRow) => r.item_id === itemId)
  const buckets = WINDOWS.map(([from, to]) => {
    const inWin = rows.filter((r) => r.bucket >= from && r.bucket < to)
    const wins = inWin.reduce((s, r) => s + r.wins, 0)
    const matches = inWin.reduce((s, r) => s + r.matches, 0)
    return { from, to, wins, matches, wr: matches ? wins / matches : 0 }
  })
  const total = buckets.reduce((s, b) => s + b.matches, 0)
  return (
    <div className="timing">
      {buckets.map((b) => {
        const [lo, hi] = wilson(b.wins, b.matches)
        const cls = !b.matches ? 'empty' : lo > baseWr ? 'good' : hi < baseWr ? 'bad' : ''
        return (
          <div key={b.from} className={`tbin ${b.matches < 50 ? 'faded' : ''}`} title={`${compact(b.matches)} matches, 95% range ${pct(lo)} – ${pct(hi)}`}>
            <div className={`twr ${cls}`}>{b.matches ? pct(b.wr, 0) : '–'}</div>
            <div className="tshare">{total ? pct(b.matches / total, 0) : ''} bought</div>
            <div className="tlabel">{b.to > 100 ? `${b.from}+ min` : `${b.from}–${b.to} min`}</div>
          </div>
        )
      })}
      <p className="muted small">
        Win rate when bought in each window. Earlier buys usually win more because being ahead lets you buy sooner; a steep drop
        shows the item stops paying off when it's bought late.
      </p>
    </div>
  )
}

/* ---------------- Combos ---------------- */

type ComboSort = 'best' | 'synergy' | 'matches'

function CombosView({ scope, onPick }: { scope: Scope; onPick: (ids: number[]) => void }) {
  const { assets, have } = scope
  const [size, setSize] = useState<2 | 3>(2)
  const [sort, setSort] = useState<ComboSort>('best')
  // Combos ignore chosen items and enemy in the API, so singles and base use the same plain scope.
  const plain = useMemo<Scope>(() => ({ ...scope, have: [], enemy: 0 }), [scope.assets, scope.filters, scope.heroId]) // eslint-disable-line react-hooks/exhaustive-deps
  const data = useLoad(async () => {
    const [base, singles] = await Promise.all([baseStats(plain), itemStats(plain)])
    const minMatches = Math.max(50, Math.round(base.matches * (size === 2 ? 0.003 : 0.002)))
    const combos = await comboStats(plain, size, minMatches)
    return { base, singles, combos }
  }, [plain, size])

  const rows = useMemo(() => {
    if (!data.data) return null
    const { base, singles, combos } = data.data
    const baseWr = base.matches ? base.wins / base.matches : 0.5
    const single = new Map(singles.map((s) => [s.item_id, s.matches ? s.wins / s.matches : baseWr]))
    return combos
      .filter((c: Combo) => c.item_ids.every((id) => assets.itemById.has(id)))
      .filter((c) => have.every((id) => c.item_ids.includes(id)))
      .map((c) => {
        const wr = c.matches ? c.wins / c.matches : 0
        const expected = expectedComboWinRate(baseWr, c.item_ids.map((id) => single.get(id) ?? baseWr))
        const ci = wilson(c.wins, c.matches)
        return {
          ids: c.item_ids,
          matches: c.matches,
          share: base.matches ? c.matches / base.matches : 0,
          wr,
          expected,
          synergy: wr - expected,
          sure: ci[0] - baseWr,
          delta: wr - baseWr,
          ci,
        }
      })
  }, [data.data, assets, have])

  const shown = useMemo(() => {
    if (!rows) return []
    const key = (r: NonNullable<typeof rows>[number]) => (sort === 'matches' ? r.matches : sort === 'best' ? r.sure : r.synergy)
    // Synergy only matters for combos that actually win: two bad items doing slightly less badly together is no tip.
    const pool = sort === 'synergy' ? rows.filter((r) => r.delta >= 0) : rows
    return [...pool].sort((a, b) => key(b) - key(a)).slice(0, 150)
  }, [rows, sort])

  return (
    <>
      <div className="toolbar">
        <Seg value={size} onChange={setSize} options={[[2, 'Pairs'], [3, 'Trios']]} />
        <Seg value={sort} onChange={setSort} options={[['best', 'Best combos'], ['synergy', 'Best synergy'], ['matches', 'Most bought']]} />
      </div>
      <p className="muted small">
        Best combos: highest win rate you can be sure of (low end of the 95% range). Synergy: how much better the items do together than
        their separate win rates predict, among combos that win at least as often as the hero does. {have.length ? 'Showing combos that contain your chosen items. ' : ''}Combos use the hero, time, mode and rank filters but not
        the enemy filter.
      </p>
      {data.error && <p className="error">Couldn't load combos: {data.error}</p>}
      {!rows && !data.error && <p className="muted">Loading combos… (trios can take a few seconds)</p>}
      {rows && !shown.length && <p className="muted">No combos with enough matches. Try a longer time window or fewer chosen items.</p>}
      {rows && shown.length > 0 && (
        <div className="tablewrap">
        <table className="items combos">
          <thead>
            <tr>
              <th>Items</th>
              <th title="Share of the hero's matches that bought all of them">Bought together</th>
              <th>Win rate</th>
              <th title="Win rate predicted from each item on its own">Expected</th>
              <th title="Win rate minus expected">Synergy</th>
              <th title="Win rate minus the hero's base">Delta</th>
              <th>Matches</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.ids.join(',')} className={r.matches < MIN_SAMPLE ? 'faded' : ''} onClick={() => onPick(r.ids)} title="Add these to already bought">
                <td className="combo-items">
                  {r.ids.map((id) => {
                    const it = assets.itemById.get(id)!
                    return (
                      <span key={id} className={`citem slot-${it.slot}`}>
                        <img src={it.icon} alt="" loading="lazy" />
                        {it.name}
                      </span>
                    )
                  })}
                </td>
                <td>{pct(r.share)}</td>
                <td title={`95% range ${pct(r.ci[0])} – ${pct(r.ci[1])}`}>{pct(r.wr)}</td>
                <td className="muted">{pct(r.expected)}</td>
                <td className={r.ci[0] > r.expected ? 'good' : r.ci[1] < r.expected ? 'bad' : ''}>{signedPct(r.synergy)}</td>
                <td>{signedPct(r.delta)}</td>
                <td className="muted">{compact(r.matches)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </>
  )
}

/* ---------------- Shared bits ---------------- */

export function ItemCell({ item }: { item: Item }) {
  return (
    <td className={`item slot-${item.slot}`}>
      <img src={item.icon} alt="" loading="lazy" />
      <span>{item.name}</span>
      <small>{item.cost.toLocaleString()}</small>
    </td>
  )
}

export function Th<K extends string>({ k, sort, setSort, title, children }: { k: K; sort: K; setSort: (k: K) => void; title?: string; children: React.ReactNode }) {
  return (
    <th className={`sortable ${sort === k ? 'active' : ''}`} onClick={() => setSort(k)} title={title}>
      {children}
    </th>
  )
}

export function Bar({ value }: { value: number }) {
  return <span className="bar" style={{ width: `${Math.min(100, value * 100) * 0.5}px` }} />
}

export function Seg<T extends string | number>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="seg">
      {options.map(([v, label]) => (
        <button key={String(v)} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  )
}

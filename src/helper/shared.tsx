// Shared pieces of the Build helper: item scoring and small item/ability widgets.
import type { Assets, Item } from '../data'
import { PHASES, type AbilitySeq, type RefMap, type Source, type VsRow } from '../helperData'
import type { Inputs } from './engine'
import type { Effect } from './planner'
import { refValue, SCORE_PARTS, scoreClass, scoreItems, type ScoreKey, type ScoreWeights } from '../score'
import { maxOrder } from '../players'
import { compact, pct, signedPct, wilson } from '../stats'

export const WEIGHTS = SCORE_PARTS
export type Key = ScoreKey

const CORE_PER_PHASE = [5, 4, 3, 4]
const SHRINK = 80 // games: small samples are pulled toward "no effect"

export interface Rated {
  item: Item
  phase: number // the phase most players buy it in
  matches: number
  wins: number
  pick: number // share of games reaching that phase that bought it
  lift: number // win rate vs the phase average, shrunk for small samples
  sure: -1 | 0 | 1 // the 95% range is entirely above / below the phase average
  soulsAtBuy: number
  wpa: number | null
  vs: number | null
  vsEach: Map<number, number> // lift against each enemy
  byPhase: { phase: number; matches: number; pick: number; wr: number }[]
  delta: number // win rate in all its games minus the hero's
  score: number // rating behind the Score (sort by this)
  points: number // Score, 0-100
  parts: Partial<Record<ScoreKey, number>> // what the Score is made of
}

/* ---------- scoring ---------- */

export function rate(
  input: Inputs,
  assets: Assets,
  enemies: number[],
  vs: { items: VsRow[]; hero: Map<number, number> } | null,
  wpa: { item_id: number; wpa: number }[],
  w: ScoreWeights,
  source: Source,
  ref: { pros: RefMap; high: RefMap } | null = null,
  effects: Map<number, Effect> | null = null, // each item's effect at the same minute and souls, when the game sample is in
) {
  const colWr = input.phaseWr
  const baseWr = input.baseWr
  const games = input.games || 1
  const wpaBy = new Map(wpa.map((x) => [x.item_id, x.wpa]))

  const list: (Omit<Rated, 'score' | 'points' | 'parts'> & { sureLo: number | null })[] = []
  for (const it of input.items) {
    const item = assets.itemById.get(it.id)
    if (!item || !it.phases.length) continue
    const main = it.phases.reduce((a, b) => (b.matches > a.matches ? b : a))
    const raw = (main.wins - main.expected) / main.matches
    const expWr = main.expected / main.matches
    const [lo, hi] = wilson(Math.round(main.wins), Math.max(1, Math.round(main.matches)))
    const all = it.phases.reduce((a, n) => ({ w: a.w + n.wins, m: a.m + n.matches, e: a.e + n.expected }), { w: 0, m: 0, e: 0 })
    const itemDelta = all.m ? all.w / all.m - baseWr : 0
    let vsLift: number | null = null
    const vsEach = new Map<number, number>()
    if (enemies.length && vs) {
      let sum = 0
      for (const e of enemies) {
        const row = vs.items.find((r) => r.item_id === it.id && r.bucket === e)
        if (!row) continue
        const lift = (row.wins / row.matches - (vs.hero.get(e) ?? baseWr) - itemDelta) * (row.matches / (row.matches + SHRINK))
        vsEach.set(e, lift)
        sum += lift
      }
      vsLift = sum / enemies.length
    }
    const [alo] = all.m ? wilson(Math.round(all.w), Math.max(1, Math.round(all.m))) : [0]
    list.push({
      item,
      phase: main.phase,
      matches: main.matches,
      wins: main.wins,
      pick: main.matches / games,
      lift: effects?.get(it.id)?.lift ?? raw * (main.matches / (main.matches + SHRINK)),
      sure: lo > expWr ? 1 : hi < expWr ? -1 : 0,
      soulsAtBuy: main.souls / main.matches,
      wpa: wpaBy.get(it.id) ?? null,
      vs: vsLift,
      vsEach,
      byPhase: it.phases.map((n) => ({ phase: n.phase, matches: n.matches, pick: n.matches / games, wr: n.wins / n.matches })),
      delta: itemDelta * (all.m / (all.m + SHRINK)),
      // proven: the low end of the win rate range minus what buys at the same souls win
      sureLo: all.m ? alo - all.e / all.m : null,
    })
  }
  const scores = scoreItems(
    list.map((r) => ({
      id: r.item.id,
      phase: r.lift,
      delta: r.delta,
      sure: r.sureLo,
      popular: Math.sqrt(r.pick),
      pros: refValue(ref?.pros?.get(r.item.id), !!ref?.pros),
      high: refValue(ref?.high?.get(r.item.id), !!ref?.high),
      fair: r.wpa,
      vs: enemies.length ? (r.vs ?? 0) : null,
    })),
    w,
  )
  const items: Rated[] = list.map(({ sureLo: _, ...r }) => {
    const sc = scores.get(r.item.id)!
    return { ...r, score: sc.rating, points: sc.points, parts: sc.parts }
  })

  const minN = source === 'ranks' ? minGamesFor(games) : MIN_GAMES.few
  const phases = PHASES.map((ph, c) => {
    const here = items.filter((r) => r.phase === c).sort((a, b) => b.score - a.score)
    const core = here
      .filter((r) => r.matches >= minN)
      .slice(0, CORE_PER_PHASE[c])
      .sort((a, b) => a.soulsAtBuy - b.soulsAtBuy) // in the order players usually buy them
    return { ...ph, core, options: here.filter((r) => !core.includes(r)).slice(0, 6), wr: colWr[c], reached: games }
  })
  const counters = enemies.length ? items.filter((r) => r.vs !== null && r.vs > 0.003 && r.matches >= minN).sort((a, b) => b.vs! - a.vs!).slice(0, 8) : []
  return { items, byId: new Map(items.map((r) => [r.item.id, r])), phases, counters, baseWr, minN }
}
/** Games an item needs before it's suggested as core (a sample, not a popularity bar). */
export const MIN_GAMES = { ranks: 150, few: 8 }
/** Rank data: 150 games, but at most 5% of the games there are (at least 20), so a small rank range like Eternus
 *  on one playstyle (a few hundred games) still gets a full build instead of empty phases. */
export const minGamesFor = (games: number) => Math.min(MIN_GAMES.ranks, Math.max(20, Math.round(games * 0.05)))
export type RatedSet = ReturnType<typeof rate>

export function topAbilityOrders(seqs: AbilitySeq[]) {
  const groups = new Map<string, { max: number[]; seq: number[]; wins: number; matches: number; best: number }>()
  for (const s of seqs) {
    const max = maxOrder(s.abilities)
    const k = max.join(',')
    const g = groups.get(k) ?? { max, seq: s.abilities, wins: 0, matches: 0, best: 0 }
    g.wins += s.wins
    g.matches += s.matches
    if (s.matches > g.best) {
      g.best = s.matches
      g.seq = s.abilities
    }
    groups.set(k, g)
  }
  const total = [...groups.values()].reduce((a, g) => a + g.matches, 0)
  return [...groups.values()]
    .sort((a, b) => b.matches - a.matches)
    .slice(0, 3)
    .map((g) => ({ ...g, wr: g.wins / g.matches, share: g.matches / (total || 1) }))
}

export function AbilityIcons({ assets, ids }: { assets: Assets; ids: number[] }) {
  return (
    <span className="abilicons">
      {ids.map((id, i) => {
        const a = assets.abilityById.get(id)
        return (
          <span key={id}>
            {i > 0 && <span className="muted">›</span>}
            {a?.icon ? <img src={a.icon} alt={a.name} title={a.desc ? `${a.name}: ${a.desc}` : a.name} /> : <span title={a?.name}>?</span>}
          </span>
        )
      })}
    </span>
  )
}

/** One-line summary of what an item does (stats and effect), for tooltips. */
export const itemDesc = (it: Item) =>
  it.info
    .map((i) => [i.stats.join(', '), i.text].filter(Boolean).join('. '))
    .filter(Boolean)
    .join(' | ')

export const tip = (r: Rated) =>
  `${r.item.name} (${r.item.cost.toLocaleString()} souls): Score ${r.points}/100, ${pct(r.wins / r.matches)} win, bought by ${pct(r.pick, 0)} in ${PHASES[r.phase].name.toLowerCase()} at about ${compact(r.soulsAtBuy)} souls · ${compact(r.matches)} games` +
  (r.vs !== null ? ` · vs your enemies ${signedPct(r.vs)}%` : '') +
  (r.item.info.length ? `\n\n${itemDesc(r.item)}` : '')

/** What the item does, laid out like the shop tooltip. */
export function ItemInfoBox({ item }: { item: Item }) {
  if (!item.info.length) return null
  return (
    <div className="iteminfo">
      {item.info.map((i, k) => (
        <div key={k} className={`infosec info-${i.kind}`}>
          {i.kind && i.kind !== 'innate' && <span className="infokind">{i.kind}</span>}
          {i.stats.length > 0 && (
            <div className="infostats">
              {i.stats.map((st) => (
                <span key={st}>{st}</span>
              ))}
            </div>
          )}
          {i.text && <p>{i.text}</p>}
        </div>
      ))}
    </div>
  )
}

export function ItemRowBtn({ r, onOpen, showVs }: { r: Rated; onOpen: (id: number) => void; showVs: boolean }) {
  return (
    <button className={`itemrow slot-${r.item.slot}`} onClick={() => onOpen(r.item.id)} title={tip(r)}>
      <img src={r.item.icon} alt="" />
      <span className="itemname">
        {r.item.name}
        <small className="muted">
          <ScoreBadge points={r.points} /> <span className={r.sure > 0 ? 'good' : r.sure < 0 ? 'bad' : ''}>{pct(r.wins / r.matches)}</span> · {pct(r.pick, 0)} buy
          {showVs && r.vs !== null && <span className={r.vs > 0.003 ? 'good' : r.vs < -0.003 ? 'bad' : ''}> · vs {signedPct(r.vs)}%</span>}
        </small>
      </span>
      <span className="cost">{compact(r.item.cost)}</span>
    </button>
  )
}

export function ItemIcon({ r, onOpen, dot }: { r: Rated; onOpen: (id: number) => void; dot?: boolean }) {
  return (
    <button className={`itemicon slot-${r.item.slot}`} onClick={() => onOpen(r.item.id)} title={tip(r)}>
      <img src={r.item.icon} alt={r.item.name} />
      {dot && <span className={`dot ${r.sure > 0 ? 'good' : r.sure < 0 ? 'bad' : ''}`} />}
    </button>
  )
}

export function Card({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card">
      <div className="muted small">{label}</div>
      <div className="big">{value}</div>
      {sub && <div className="muted small">{sub}</div>}
    </div>
  )
}

/** The item's Score (0-100), coloured from red to gold. */
export function ScoreBadge({ points }: { points: number }) {
  return (
    <span className={`scorebadge ${scoreClass(points)}`} title={`Score ${points}/100: all statistics weighed together (50 = average item here)`}>
      {points}
    </span>
  )
}

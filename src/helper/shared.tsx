// Shared pieces of the Build helper: item scoring and small item/ability widgets.
import type { Assets, Item } from '../data'
import { PHASES, type AbilitySeq, type Flow, type Source, type VsRow } from '../helperData'
import { maxOrder } from '../players'
import { compact, pct, signedPct, wilson } from '../stats'

export const WEIGHTS = [
  { key: 'winRate', label: 'Win rate', hint: 'Win rate compared with items bought in the same phase (adjusted for small samples)', def: 40 },
  { key: 'popular', label: 'Popularity', hint: 'How many players buy it in that phase', def: 35 },
  { key: 'fair', label: 'Fair rating', hint: 'Win chance added vs players in the same game state (WPA). Only with rank-based data', def: 20 },
  { key: 'vs', label: 'Vs your enemies', hint: 'How much better the item does against the picked enemies than usual', def: 50 },
] as const
export type Key = (typeof WEIGHTS)[number]['key']

const CORE_PER_PHASE = [5, 4, 4, 4]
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
  score: number
}

/* ---------- scoring ---------- */

export function rate(
  flow: Flow,
  assets: Assets,
  enemies: number[],
  vs: { items: VsRow[]; hero: Map<number, number> } | null,
  wpa: { item_id: number; wpa: number }[],
  w: Record<Key, number>,
  source: Source,
) {
  const reached = flow.reached_per_column
  const colWr = reached.map((n, i) => (n ? flow.reached_wins_per_column[i] / n : 0.5))
  const baseWr = flow.baseline.matches ? flow.baseline.wins / flow.baseline.matches : 0.5
  const wpaBy = new Map(wpa.map((x) => [x.item_id, x.wpa]))

  const byItem = new Map<number, typeof flow.nodes>()
  for (const n of flow.nodes) if (assets.itemById.has(n.item_id)) byItem.set(n.item_id, [...(byItem.get(n.item_id) ?? []), n])

  const list: Omit<Rated, 'score'>[] = []
  for (const [id, nodes] of byItem) {
    const main = nodes.reduce((a, b) => (b.matches > a.matches ? b : a))
    const c = main.column
    const raw = main.adjusted_win_rate - colWr[c]
    const [lo, hi] = wilson(main.wins, main.matches)
    let vsLift: number | null = null
    const vsEach = new Map<number, number>()
    if (enemies.length && vs) {
      const all = nodes.reduce((a, n) => ({ w: a.w + n.wins, m: a.m + n.matches }), { w: 0, m: 0 })
      const itemDelta = all.m ? all.w / all.m - baseWr : 0
      let sum = 0
      for (const e of enemies) {
        const row = vs.items.find((r) => r.item_id === id && r.bucket === e)
        if (!row) continue
        const lift = (row.wins / row.matches - (vs.hero.get(e) ?? baseWr) - itemDelta) * (row.matches / (row.matches + SHRINK))
        vsEach.set(e, lift)
        sum += lift
      }
      vsLift = sum / enemies.length
    }
    list.push({
      item: assets.itemById.get(id)!,
      phase: c,
      matches: main.matches,
      wins: main.wins,
      pick: reached[c] ? main.matches / reached[c] : 0,
      lift: raw * (main.matches / (main.matches + SHRINK)),
      sure: lo > colWr[c] ? 1 : hi < colWr[c] ? -1 : 0,
      soulsAtBuy: main.avg_net_worth_at_buy,
      wpa: wpaBy.get(id) ?? null,
      vs: vsLift,
      vsEach,
      byPhase: nodes
        .map((n) => ({ phase: n.column, matches: n.matches, pick: reached[n.column] ? n.matches / reached[n.column] : 0, wr: n.wins / n.matches }))
        .sort((a, b) => a.phase - b.phase),
    })
  }
  const z = (vals: number[]) => {
    const mean = vals.reduce((a, v) => a + v, 0) / (vals.length || 1)
    const sd = Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / (vals.length || 1)) || 1
    return vals.map((v) => (v - mean) / sd)
  }
  const zWin = z(list.map((r) => r.lift))
  const zPop = z(list.map((r) => Math.sqrt(r.pick)))
  const zFair = z(list.map((r) => r.wpa ?? 0))
  const zVs = z(list.map((r) => r.vs ?? 0))
  const items: Rated[] = list.map((r, i) => ({
    ...r,
    score: (w.winRate * zWin[i] + w.popular * zPop[i] + (r.wpa === null ? 0 : w.fair * zFair[i]) + (enemies.length ? w.vs * zVs[i] : 0)) / 100,
  }))

  const minPick = source === 'ranks' ? 0.05 : 0.1
  const phases = PHASES.map((ph, c) => {
    const here = items.filter((r) => r.phase === c).sort((a, b) => b.score - a.score)
    const core = here
      .filter((r) => r.pick >= minPick)
      .slice(0, CORE_PER_PHASE[c])
      .sort((a, b) => a.soulsAtBuy - b.soulsAtBuy) // in the order players usually buy them
    return { ...ph, core, options: here.filter((r) => !core.includes(r)).slice(0, 6), wr: colWr[c], reached: reached[c] }
  })
  const counters = enemies.length ? items.filter((r) => r.vs !== null && r.vs > 0.003 && r.pick >= 0.03).sort((a, b) => b.vs! - a.vs!).slice(0, 8) : []
  return { items, byId: new Map(items.map((r) => [r.item.id, r])), phases, counters, baseWr }
}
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
            {a?.icon ? <img src={a.icon} alt={a.name} title={a.name} /> : <span title={a?.name}>?</span>}
          </span>
        )
      })}
    </span>
  )
}

export const tip = (r: Rated) =>
  `${r.item.name} (${r.item.cost.toLocaleString()} souls): ${pct(r.wins / r.matches)} win, bought by ${pct(r.pick, 0)} in ${PHASES[r.phase].name.toLowerCase()} at about ${compact(r.soulsAtBuy)} souls · ${compact(r.matches)} games` +
  (r.vs !== null ? ` · vs your enemies ${signedPct(r.vs)}%` : '')

export function ItemRowBtn({ r, onOpen, showVs }: { r: Rated; onOpen: (id: number) => void; showVs: boolean }) {
  return (
    <button className={`itemrow slot-${r.item.slot}`} onClick={() => onOpen(r.item.id)} title={tip(r)}>
      <img src={r.item.icon} alt="" />
      <span className="itemname">
        {r.item.name}
        <small className="muted">
          <span className={r.sure > 0 ? 'good' : r.sure < 0 ? 'bad' : ''}>{pct(r.wins / r.matches)}</span> · {pct(r.pick, 0)} buy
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

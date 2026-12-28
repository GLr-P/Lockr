// The build planner behind "Suggest a full build". It works from a few thousand real games of the hero with the whole build:
//  1. what winning is expected at every buy, from the minute AND the souls held then. Buying at 12k souls at 9 min isn't the
//     same as at 14 min, so comparing buys on souls alone flatters items that snowballing players buy;
//  2. each item's own effect after that, pulled toward zero by how little data it has (no lucky 3%-pick items);
//  3. a path built phase by phase: at each step the games that look like the build so far say what fits next, so the items
//     belong together, and the item effects decide between the ones that fit.
// Tuned and checked on games it hadn't seen (scripts/build-lab, numbers in Information/PLAN.md).
import type { Assets, Item } from '../data'
import { PHASES } from '../helperData'
import type { Clock, Game, Inputs } from './engine'
import { guideOf, type Job } from './itemGuide'

export const PLAN_SLOTS = 12
const MAX_ACTIVES = 4 // the game has four active item keys

/* ---------- expected win from minute + souls ---------- */

export type WinModel = (minute: number, spent: number) => number

const spentCache = new WeakMap<Game, number[]>()
/**
 * Souls put into items so far, at each buy of a game (that buy included; an upgrade costs its price minus the component).
 * The API's own "souls at buy" is only refreshed every few minutes, this is exact.
 */
export function spentAt(g: Game, assets: Assets): number[] {
  const hit = spentCache.get(g)
  if (hit) return hit
  const held = new Set<number>()
  let s = 0
  const out = g.buys.map((b) => {
    const it = assets.itemById.get(b.id)
    if (it) {
      s += it.cost
      for (const c of it.components) if (held.delete(c)) s -= assets.itemById.get(c)?.cost ?? 0
      held.add(b.id)
    }
    return s
  })
  spentCache.set(g, out)
  return out
}
const T_BIN = 4 // minutes
const T_BINS = 11

/** Logistic win chance by log-souls spent in each stretch of the game, from every buy in the sample. */
export function winModel(games: Game[], assets: Assets): WinModel {
  const by: { x: number; y: number }[][] = Array.from({ length: T_BINS }, () => [])
  for (const g of games) {
    const spent = spentAt(g, assets)
    g.buys.forEach((b, i) => spent[i] > 0 && by[Math.min(T_BINS - 1, Math.floor(b.t / 60 / T_BIN))].push({ x: Math.log(spent[i]), y: g.win ? 1 : 0 }))
  }
  const base = games.length ? games.filter((g) => g.win).length / games.length : 0.5
  const fit = by.map((rows) => {
    if (rows.length < 200) return null
    const mean = rows.reduce((s, r) => s + r.x, 0) / rows.length
    const sd = Math.sqrt(rows.reduce((s, r) => s + (r.x - mean) ** 2, 0) / rows.length) || 1
    let a = Math.log(base / (1 - base))
    let k = 0
    for (let it = 0; it < 12; it++) {
      let [ga, gk, haa, hak, hkk] = [0, -k * 5, 1e-6, 0, 5]
      for (const r of rows) {
        const z = (r.x - mean) / sd
        const p = 1 / (1 + Math.exp(-(a + k * z)))
        const w = p * (1 - p)
        ga += r.y - p
        gk += (r.y - p) * z
        haa += w
        hak += w * z
        hkk += w * z * z
      }
      const det = haa * hkk - hak * hak
      if (!(det > 1e-9)) break
      a += (hkk * ga - hak * gk) / det
      k += (haa * gk - hak * ga) / det
    }
    return { a, k, mean, sd }
  })
  return (minute, souls) => {
    const f = fit[Math.min(T_BINS - 1, Math.max(0, Math.floor(minute / T_BIN)))]
    if (!f || souls <= 0) return base
    return 1 / (1 + Math.exp(-(f.a + f.k * Math.max(-3, Math.min(3, (Math.log(souls) - f.mean) / f.sd)))))
  }
}

/* ---------- each item's own effect ---------- */

export interface Effect {
  lift: number // win chance added, best estimate (0.02 = +2 points)
  sd: number // how unsure that is
  n: number // games in this playstyle's sample
}
const TAU = 0.02 // items' true effects are mostly within ±2 points of each other
const STYLE_SD = 0.02 // how much an item's effect can differ between playstyles

/**
 * `mine` = games of the playstyle, `all` = the whole sample, `agg` = the item-stats numbers over every game of the hero
 * (far more games, but compared on souls only). The sample tells how much that comparison flatters each item, which is
 * taken off before the two are averaged by how sure each is.
 */
export function itemEffects(mine: Game[], all: Game[], model: WinModel, agg: Inputs | null, assets: Assets): Map<number, Effect> {
  const bucket = new Map<number, { w: number; m: number }>()
  for (const g of all) {
    const spent = spentAt(g, assets)
    g.buys.forEach((b, i) => {
      const k = Math.floor(b.souls / 1000)
      const x = bucket.get(k) ?? { w: 0, m: 0 }
      x.m++
      x.w += model(b.t / 60, spent[i])
      bucket.set(k, x)
    })
  }
  const flat = new Map<number, { s: number; n: number }>() // how much "same souls" flatters each item
  const own = new Map<number, { s: number; n: number }>()
  const each = (gs: Game[], f: (g: Game, b: Game['buys'][number], spent: number) => void) =>
    gs.forEach((g) => {
      const seen = new Set<number>()
      const spent = spentAt(g, assets)
      g.buys.forEach((b, i) => {
        if (!seen.has(b.id)) (seen.add(b.id), f(g, b, spent[i]))
      })
    })
  each(all, (_, b, spent) => {
    const k = bucket.get(Math.floor(b.souls / 1000))!
    const x = flat.get(b.id) ?? { s: 0, n: 0 }
    x.s += model(b.t / 60, spent) - k.w / k.m
    x.n++
    flat.set(b.id, x)
  })
  each(mine, (g, b, spent) => {
    const x = own.get(b.id) ?? { s: 0, n: 0 }
    x.s += (g.win ? 1 : 0) - model(b.t / 60, spent)
    x.n++
    own.set(b.id, x)
  })
  // a playstyle that loses more in general isn't its items' fault: compare inside the style
  const all1 = [...own.values()].reduce((a, v) => ({ s: a.s + v.s, n: a.n + v.n }), { s: 0, n: 0 })
  const offset = all1.n ? all1.s / all1.n : 0
  for (const v of own.values()) v.s -= offset * v.n
  const wide = new Map(agg?.items.map((i) => [i.id, i.phases.reduce((a, p) => ({ s: a.s + p.wins - p.expected, n: a.n + p.matches }), { s: 0, n: 0 })]) ?? [])
  const out = new Map<number, Effect>()
  for (const id of new Set([...own.keys(), ...wide.keys()])) {
    let prec = 1 / TAU ** 2
    let sum = 0
    const o = own.get(id)
    const f = flat.get(id)
    const w = wide.get(id)
    if (o?.n) {
      const p = o.n / 0.24
      prec += p
      sum += (o.s / o.n) * p
    }
    // the big numbers include the sample's own games when the hero has few: count only the rest
    const extra = w ? w.n - (f?.n ?? 0) : 0
    if (w && f && f.n >= 20 && extra > 50) {
      const p = 1 / (0.24 / extra + STYLE_SD ** 2 + 0.01 / f.n)
      prec += p
      sum += (w.s / w.n - f.s / f.n) * p
    }
    out.set(id, { lift: sum / prec, sd: Math.sqrt(1 / prec), n: o?.n ?? 0 })
  }
  return out
}

/* ---------- abilities ---------- */

/**
 * Ability order for the build: the max order that wins most among the ones people really play (15%+ of games, small samples
 * pulled to the average), then the average order its players spend their points in.
 */
export function planAbilities(games: Game[]): number[] {
  const full = games.filter((g) => g.abilities.length >= 12)
  if (full.length < 5) return []
  const base = full.filter((g) => g.win).length / full.length
  const by = new Map<string, Game[]>()
  for (const g of full) {
    const n = new Map<number, number>()
    const maxed: number[] = []
    for (const id of g.abilities) {
      const k = (n.get(id) ?? 0) + 1
      n.set(id, k)
      if (k === 4) maxed.push(id)
    }
    const key = maxed.slice(0, 2).join(',') // the first two maxed define the order
    if (maxed.length >= 2) by.set(key, [...(by.get(key) ?? []), g])
  }
  const best = [...by.values()]
    .filter((gs) => gs.length >= full.length * 0.15 || gs.length === Math.max(...[...by.values()].map((x) => x.length)))
    .map((gs) => ({ gs, v: (gs.filter((g) => g.win).length + base * 150) / (gs.length + 150) + 0.05 * (gs.length / full.length) }))
    .sort((a, b) => b.v - a.v)[0]
  if (!best) return []
  // average place of every point (e.g. "2nd point in Fireball"); a game that ended first counts as "after everything"
  const place = new Map<string, { id: number; k: number; s: number }>()
  const ids = [...new Set(best.gs.flatMap((g) => g.abilities))].filter((id) => best.gs.filter((g) => g.abilities.includes(id)).length > best.gs.length / 2)
  for (const g of best.gs) {
    const at = new Map<number, number[]>()
    g.abilities.forEach((id, i) => at.set(id, [...(at.get(id) ?? []), i]))
    for (const id of ids)
      for (let k = 0; k < 4; k++) {
        const key = `${id}:${k}`
        const p = place.get(key) ?? { id, k, s: 0 }
        p.s += at.get(id)?.[k] ?? 16
        place.set(key, p)
      }
  }
  return [...place.values()].sort((a, b) => a.s - b.s || a.k - b.k).map((p) => p.id)
}

/* ---------- the path ---------- */

export interface PlanOpts {
  lift: number // weight of an item's effect (per point of win chance)
  near: number // how strongly games like the build so far count
  floor: number // least share of similar games that buy an item
  core: number // extra for items most similar games have (they're the build, not an option)
  situ: number // least share for answers (vs gun, cleanse, anti-heal...) to be part of the main path
  early: number // minutes before a part of the game that its items may usually be bought
}
export const PLAN_OPTS: PlanOpts = { lift: 0.9, near: 5, floor: 0.1, core: 0.5, situ: 0.35, early: 5 }

export interface PlanItem {
  id: number
  phase: number
  share: number // of games built like this one, how many had it by the end of the phase
  souls: number // typical souls when bought
  minute: number // typical minute when bought
  effect: Effect
  imbue?: number // ability most players put it on
  worth: number // how convincing it is next to the others (share + effect)
}
/** An item outside the main path. */
export interface Option {
  id: number
  share: number // of games that had it (alternatives: by the end of that part of the game)
  effect: Effect
  minute: number // typical buy minute
  imbue?: number
}
export interface Plan {
  phases: PlanItem[][] // lane, early, mid, late
  alternatives: Option[][] // the next best per phase, best first
  pool: Option[] // every item with enough games, best first
  sell: number[] // items to sell for slots, first one first
  effects: Map<number, Effect>
  games: number
}

interface Prepared {
  g: Game
  first: Map<number, { t: number; souls: number }>
}
/** Answers to one kind of enemy: only on the main path when a good share of players always buys them. */
const ANSWERS: Job[] = ['vsgun', 'vsspirit', 'antiheal', 'cleanse']
export const isAnswer = (it: Item) => ANSWERS.includes(guideOf(it).jobs[0])
const NO_EFFECT: Effect = { lift: 0, sd: TAU, n: 0 }

export const buyable = (it: Item | undefined): it is Item => !!it && it.tier <= 4 && it.cost > 0 && !it.name.startsWith('upgrade_')

/** What a list costs, bought in order (components already held make the upgrade cheaper). */
function cost(ids: Iterable<number>, assets: Assets): number {
  const list = [...ids]
  const has = new Set(list)
  let s = 0
  for (const id of list) s += assets.itemById.get(id)?.cost ?? 0
  // a component is part of its upgrade's price
  const used = new Set<number>()
  for (const id of list) for (const c of assets.itemById.get(id)?.components ?? []) if (has.has(c) && !used.has(c)) (used.add(c), (s -= assets.itemById.get(c)?.cost ?? 0))
  return s
}
const upgradedIn = (id: number, set: Iterable<number>, assets: Assets) => [...set].some((x) => assets.itemById.get(x)?.components.includes(id))
const heldOf = (ids: number[], assets: Assets) => ids.filter((id) => !upgradedIn(id, ids, assets))

export function planBuild(x: { games: Game[]; effects: Map<number, Effect>; assets: Assets; clock: Clock; opts?: Partial<PlanOpts> }): Plan {
  const { games, effects, assets, clock } = x
  const o = { ...PLAN_OPTS, ...x.opts }
  const prep: Prepared[] = games.map((g) => {
    const first = new Map<number, { t: number; souls: number }>()
    for (const b of g.buys) if (!first.has(b.id) && buyable(assets.itemById.get(b.id))) first.set(b.id, { t: b.t, souls: b.souls })
    return { g, first }
  })
  // each part of the game ends at a minute; budgets are what an average Oracle+ player has by then
  const end = [PHASES[0].end, PHASES[1].end, PHASES[2].end, 40]
  const start = [0, ...end.slice(0, 3)]
  const budget = [clock.soulsAt(end[0]), clock.soulsAt(end[1]), clock.soulsAt(end[2]), clock.soulsAt(38)]
  const chosen: number[] = []
  const phases: number[][] = [[], [], [], []]
  const shareAt = new Map<number, number>()
  const eff = (id: number) => effects.get(id) ?? NO_EFFECT
  const effectScore = (id: number) => o.lift * 100 * eff(id).lift

  /** Share of games like the build so far that had each item by the end of the phase. */
  const shares = (phase: number, build: number[], skip?: number) => {
    const t = end[phase] * 60
    const ref = build.filter((id) => id !== skip)
    const total = ref.reduce((s, id) => s + (assets.itemById.get(id)?.cost ?? 0), 0) || 1
    const sum = new Map<number, number>()
    let all = 0
    for (const { g, first } of prep) {
      if (g.dur < Math.min(t, 30 * 60)) continue
      let same = 0
      for (const id of ref) if ((first.get(id)?.t ?? Infinity) <= t) same += assets.itemById.get(id)!.cost
      const w = Math.exp(o.near * (same / total))
      all += w
      for (const [id, b] of first) if (b.t <= t) sum.set(id, (sum.get(id) ?? 0) + w)
    }
    for (const [id, v] of sum) sum.set(id, v / (all || 1))
    return sum
  }
  const value = (id: number, share: number) => Math.log(share + 0.01) + effectScore(id) + o.core * Math.max(0, Math.min(1, (share - 0.5) / 0.25))
  /** Is this an item for this part of the game (not a leftover lane item, not a niche answer)? */
  const suits = (id: number, share: number, phase: number) => {
    const it = assets.itemById.get(id)!
    if (share < o.floor || (phase === 3 && it.tier < 3 && share < 0.5) || (phase === 2 && it.tier < 2)) return false
    if (phase < 3 && share < 0.5 && typical(id).t / 60 > end[phase] + 4) return false // usually a later item
    if (phase > 0 && share < 0.6 && typical(id).t / 60 < start[phase] - o.early) return false
    if (phase > 0 && it.tier === 1 && share < 0.5) return false
    return !(isAnswer(it) && share < o.situ)
  }

  const alternatives: Option[][] = []
  const med = new Map<number, { t: number; souls: number }>()
  const typical = (id: number) => {
    const hit = med.get(id)
    if (hit) return hit
    const v = prep.flatMap((p) => p.first.get(id) ?? [])
    const mid = (f: (b: { t: number; souls: number }) => number) => v.map(f).sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0
    const r = { t: mid((b) => b.t), souls: mid((b) => b.souls) }
    med.set(id, r)
    return r
  }
  const actives = (ids: number[]) => heldOf(ids, assets).filter((id) => assets.itemById.get(id)?.active).length
  const fits = (id: number, build: number[], phase: number) => {
    if (build.includes(id) || upgradedIn(id, build, assets)) return false
    const next = [...build, id]
    if (actives(next) > MAX_ACTIVES) return false
    return cost(next, assets) <= budget[phase] * (phase === 3 ? 1 : 1.03)
  }
  for (let p = 0; p < 4; p++) {
    for (let step = 0; step < 14; step++) {
      const s = shares(p, chosen)
      const pick = [...s]
        .filter(([id, v]) => suits(id, v, p) && fits(id, chosen, p))
        .map(([id, v]) => ({ id, v, u: value(id, v) }))
        .sort((a, b) => b.u - a.u)[0]
      if (!pick) break
      if (p === 3 && heldOf([...chosen, pick.id], assets).length > PLAN_SLOTS + 4) break
      chosen.push(pick.id)
      phases[p].push(pick.id)
    }
    // second look: each item of this phase again, now that the rest is known
    for (let round = 0; round < 2; round++) {
      let changed = false
      for (const id of [...phases[p]]) {
        const rest = chosen.filter((c) => c !== id)
        const s = shares(p, chosen, id)
        const now = value(id, s.get(id) ?? 0)
        const better = [...s]
          .filter(([c, v]) => c !== id && suits(c, v, p) && fits(c, rest, p) && assets.itemById.get(c)!.cost >= assets.itemById.get(id)!.cost * 0.75)
          .map(([c, v]) => ({ c, u: value(c, v) }))
          .sort((a, b) => b.u - a.u)[0]
        if (better && better.u > now + 0.05) {
          chosen.splice(chosen.indexOf(id), 1, better.c)
          phases[p].splice(phases[p].indexOf(id), 1, better.c)
          changed = true
        }
      }
      if (!changed) break
    }
    const s = shares(p, chosen)
    for (const id of phases[p]) shareAt.set(id, s.get(id) ?? 0)
    alternatives.push(
      [...s]
        .filter(([id, v]) => v >= Math.max(0.04, o.floor * 0.7) && !chosen.includes(id) && !upgradedIn(id, chosen, assets) && (p < 2 || assets.itemById.get(id)!.tier >= 2))
        .sort((a, b) => value(b[0], b[1]) - value(a[0], a[1]))
        .slice(0, 24)
        .map(([id, v]) => ({ id, share: v, effect: eff(id), minute: typical(id).t / 60, imbue: imbue(id) })),
    )
  }

  // components most buyers of an upgrade had first cost nothing extra: they're the first half of it
  for (let p = 0; p < 4; p++)
    for (const id of [...phases[p]])
      for (const c of assets.itemById.get(id)?.components ?? []) {
        if (chosen.includes(c) || !buyable(assets.itemById.get(c))) continue
        const buyers = prep.filter((q) => q.first.has(id))
        const had = buyers.filter((q) => (q.first.get(c)?.t ?? Infinity) <= q.first.get(id)!.t)
        if (had.length < buyers.length * 0.5) continue
        const at = Math.min(p, Math.max(0, end.findIndex((e) => typical(c).t / 60 <= e)))
        const share = shares(at, chosen, c).get(c) ?? 0
        if (share < o.floor) continue
        phases[at].push(c)
        chosen.push(c)
        shareAt.set(c, share)
      }

  // buy order inside a phase: when players buy them, components before their upgrades
  for (const list of phases) {
    list.sort((a, b) => typical(a).t - typical(b).t)
    for (let i = 0; i < list.length; i++) {
      const j = list.findIndex((c, k) => k > i && assets.itemById.get(list[i])?.components.includes(c))
      if (j > i) (list.splice(i, 0, ...list.splice(j, 1)), i--)
    }
  }
  function imbue(id: number) {
    const c = new Map<number, number>()
    for (const g of games) for (const b of g.buys) if (b.id === id && b.imbue) c.set(b.imbue, (c.get(b.imbue) ?? 0) + 1)
    const best = [...c].sort((a, b) => b[1] - a[1])[0]
    return best && best[1] >= 5 && assets.abilityById.has(best[0]) ? best[0] : undefined
  }
  const order = phases.flat()
  // everything else people buy, for the optional tabs
  const n = new Map<number, number>()
  for (const p of prep) for (const id of p.first.keys()) n.set(id, (n.get(id) ?? 0) + 1)
  const pool = [...n]
    .filter(([id, k]) => k >= Math.max(6, games.length * 0.015) && !order.includes(id))
    .map(([id, k]) => ({ id, share: k / games.length, effect: eff(id), minute: typical(id).t / 60, imbue: imbue(id) }))
    .sort((a, b) => value(b.id, b.share) - value(a.id, a.share))
  // out of slots: sell the cheapest finished items first, weakest effect first
  const held = heldOf(order, assets)
  const sell = held
    .filter((id) => (assets.itemById.get(id)?.tier ?? 9) <= 2 && phases[3].indexOf(id) < 0)
    .sort((a, b) => assets.itemById.get(a)!.cost - assets.itemById.get(b)!.cost || eff(a).lift - eff(b).lift)
  return {
    phases: phases.map((list, p) => list.map((id) => ({ id, phase: p, share: shareAt.get(id) ?? 0, souls: typical(id).souls, minute: typical(id).t / 60, effect: eff(id), imbue: imbue(id), worth: value(id, shareAt.get(id) ?? 0) }))),
    alternatives,
    pool,
    sell,
    effects,
    games: games.length,
  }
}

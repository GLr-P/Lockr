// The build helper's numbers, worked out from three sources:
//  1. the soul clock: average souls at each minute for this hero at Oracle+ (what you can afford by when);
//  2. every item buy grouped by the souls the player had when buying (each buy is compared with every other buy at the same
//     souls, which takes out "richer players win more"), cut into the game phases by the soul clock;
//  3. a sample of real games (up to 4,000) with the player's whole build, to sort games into playstyles by where the souls went.
import { get, graph } from '../api'
import { filterParams, type Assets, type Filters, type Item } from '../data'
import { PHASES, REF_TIER, sourceParams, SUPPORT_ITEMS, type Ctx } from '../helperData'

/* ---------- soul clock ---------- */

export interface Clock {
  minuteAt: (souls: number) => number
  soulsAt: (minute: number) => number
  points: [number, number][] // [minute, souls]
  phaseSouls: number[] // souls at the end of each phase but the last
}

interface CurveRow {
  game_time: number
  net_worth_avg: number
  samples: number
}

/** Average souls by minute for the hero at Oracle+ (same time window), whatever data source is picked. */
export async function soulClock(assets: Assets, filters: Filters, heroId: number): Promise<Clock> {
  const p = filterParams({ ...filters, minTier: REF_TIER, maxTier: 11 }, assets, heroId)
  let rows = await get<CurveRow[]>('/v1/analytics/player-performance-curve', { ...p, hero_ids: [heroId], resolution: 0 }).catch(() => [] as CurveRow[])
  if (rows.filter((r) => r.samples >= 50).length < 4)
    rows = await get<CurveRow[]>('/v1/analytics/player-performance-curve', { ...p, resolution: 0 }).catch(() => [] as CurveRow[]) // every hero
  return makeClock(rows)
}

export function makeClock(rows: CurveRow[]): Clock {
  const pts: [number, number][] = [[0, 0]]
  for (const r of rows.filter((r) => r.samples >= 30).sort((a, b) => a.game_time - b.game_time)) {
    const m = r.game_time / 60
    const last = pts[pts.length - 1]
    if (m > last[0] && r.net_worth_avg > last[1]) pts.push([m, r.net_worth_avg])
  }
  if (pts.length < 4) pts.splice(1, pts.length, [12, 10000], [20, 19000], [30, 33000], [45, 55000]) // fallback: a typical Oracle+ game
  const interp = (v: number, from: 0 | 1) => {
    const to = from === 0 ? 1 : 0
    let i = 1
    while (i < pts.length - 1 && pts[i][from] < v) i++
    const [a, b] = [pts[i - 1], pts[i]]
    return Math.max(0, a[to] + ((v - a[from]) * (b[to] - a[to])) / (b[from] - a[from]))
  }
  const soulsAt = (m: number) => interp(m, 0)
  return { minuteAt: (s) => interp(s, 1), soulsAt, points: pts, phaseSouls: PHASES.slice(0, -1).map((p) => soulsAt(p.end)) }
}

export const phaseOfSouls = (clock: Clock, souls: number) => {
  const i = clock.phaseSouls.findIndex((s) => souls < s)
  return i < 0 ? PHASES.length - 1 : i
}

/* ---------- item buys by souls at purchase ---------- */

export interface WorthRow {
  item_id: number
  bucket: number // souls at buy, in steps of 1,000
  wins: number
  matches: number
}
export async function itemsByWorth(c: Ctx): Promise<WorthRow[]> {
  const { p, accounts } = await sourceParams(c)
  if (accounts && !accounts.length) throw new Error('No accounts to look at: add yourself in Me & friends first.')
  return get<WorthRow[]>('/v1/analytics/item-stats', { ...p, hero_id: c.heroId, account_ids: accounts, bucket: 'net_worth_by_1000', min_matches: 1 })
}

/** One item's record in one phase: wins, games, and the wins expected from other buys at the same souls. */
export interface PhaseStat {
  phase: number
  wins: number
  matches: number
  expected: number
  souls: number // sum of souls at buy (for the average)
}
export interface ItemInput {
  id: number
  phases: PhaseStat[]
}
export interface Inputs {
  items: ItemInput[]
  games: number // hero games in this data
  baseWr: number
  phaseWr: number[] // win rate of all buys in each phase
}

/** Every item's buys by phase, each compared with all buys at the same souls. */
export function worthInputs(rows: WorthRow[], clock: Clock, games: number, baseWr: number): Inputs {
  const bucketWr = new Map<number, { w: number; m: number }>()
  for (const r of rows) {
    const b = bucketWr.get(r.bucket) ?? { w: 0, m: 0 }
    b.w += r.wins
    b.m += r.matches
    bucketWr.set(r.bucket, b)
  }
  const exp = (bucket: number) => {
    const b = bucketWr.get(bucket)!
    return b.w / b.m
  }
  const byItem = new Map<number, Map<number, PhaseStat>>()
  const ph = PHASES.map(() => ({ w: 0, m: 0 }))
  for (const r of rows) {
    const phase = phaseOfSouls(clock, r.bucket + 500)
    const m = byItem.get(r.item_id) ?? new Map<number, PhaseStat>()
    const s = m.get(phase) ?? { phase, wins: 0, matches: 0, expected: 0, souls: 0 }
    s.wins += r.wins
    s.matches += r.matches
    s.expected += r.matches * exp(r.bucket)
    s.souls += r.matches * (r.bucket + 500)
    m.set(phase, s)
    byItem.set(r.item_id, m)
    ph[phase].w += r.wins
    ph[phase].m += r.matches
  }
  return {
    items: [...byItem].map(([id, m]) => ({ id, phases: [...m.values()].sort((a, b) => a.phase - b.phase) })),
    games,
    baseWr,
    phaseWr: ph.map((x) => (x.m ? x.w / x.m : baseWr)),
  }
}

/* ---------- a sample of real games: playstyles ---------- */

export type StyleId = 'any' | 'gun' | 'spirit' | 'hybrid' | 'melee' | 'support'
export const STYLE_LABEL: Record<StyleId, string> = { any: 'Any', gun: 'Gun', spirit: 'Spirit', hybrid: 'Hybrid', melee: 'Melee', support: 'Support' }
export const STYLE_HINT: Record<StyleId, string> = {
  any: 'All games.',
  gun: 'At least 62% of the souls spent on weapon + spirit items went to weapon items.',
  spirit: 'At least 62% of the souls spent on weapon + spirit items went to spirit items.',
  hybrid: 'Weapon and spirit souls close to even.',
  melee: 'At least 15% of all souls in melee items.',
  support: 'At least 15% of all souls in items that heal or protect teammates.',
}
const MELEE = ['upgrade_boxing_glove', 'upgrade_crushing_fists', 'upgrade_melee_charge', 'upgrade_melee_rebuttal', 'upgrade_lifestrike_gauntlets']

export interface Buy {
  id: number
  t: number // seconds into the game
  souls: number // souls when bought
  sold: number // seconds, 0 = kept
  imbue?: number // ability it was put on (imbued items)
}
export interface Game {
  id?: number
  win: boolean
  dur: number
  buys: Buy[] // shop items, in buy order
  abilities: number[] // ability point spends, in order
}

interface RawPlayerGame {
  match_id: number
  won: boolean
  duration_s: number
  items: { game_time_s: number; item_id: number; sold_time_s: number; net_worth_at_buy: number; imbued_ability_id: number }[]
}

// Pages of the sample, asked for together: the small one is back in about a second and shows the playstyles, the big one
// (about 5 s) makes the build sure. More pages would be a little faster but each one costs a full read of the hourly limit.
const PAGES = [300, 3000]
export const SAMPLE_GAMES = PAGES.reduce((a, b) => a + b, 0)
const SAMPLE_TTL = 6 * 3600_000 // builds don't change by the hour

/** One page of the hero's most recent games in this data, with the player's whole build. */
export async function gameSample(c: Ctx, assets: Assets, page = 0): Promise<Game[]> {
  const { p, accounts } = await sourceParams(c)
  if (accounts && !accounts.length) return []
  const badge = [p.min_average_badge ? `gte:${p.min_average_badge}` : '', p.max_average_badge ? `lte:${p.max_average_badge}` : ''].filter(Boolean).join(',')
  const where = [
    `hero_id:{eq:${c.heroId}}`,
    `start_time:{gte:${p.min_unix_timestamp}}`,
    'game_mode:{eq:"Normal"}',
    `match_mode:{in:[${p.match_mode ? `"${p.match_mode}"` : '"Ranked","Unranked"'}]}`,
    badge && `average_badge:{${badge}}`,
    accounts && `account_id:{in:[${accounts.join(',')}]}`,
  ].filter(Boolean)
  const query = `{match_players(where:{${where.join(',')}},order_by:MATCH_ID,order_direction:DESC,limit:${PAGES[page]},offset:${PAGES.slice(0, page).reduce((a, b) => a + b, 0)}){match_id won duration_s items{game_time_s item_id sold_time_s net_worth_at_buy imbued_ability_id}}}`
  return graph<{ match_players: RawPlayerGame[] }, Game[]>(
    query,
    (d) =>
      d.match_players.map((g) => {
        const ev = [...g.items].sort((a, b) => a.game_time_s - b.game_time_s)
        return {
          id: g.match_id,
          win: g.won,
          dur: g.duration_s,
          buys: ev.filter((e) => assets.itemById.has(e.item_id)).map((e) => ({ id: e.item_id, t: e.game_time_s, souls: e.net_worth_at_buy, sold: e.sold_time_s, ...(e.imbued_ability_id ? { imbue: e.imbued_ability_id } : {}) })),
          abilities: ev.filter((e) => assets.abilityById.has(e.item_id)).map((e) => e.item_id),
        }
      }),
    c.source === 'me' ? 600_000 : SAMPLE_TTL,
  )
}
/** Every page together (a game that slid onto the next page meanwhile is counted once). */
export async function fullSample(c: Ctx, assets: Assets): Promise<Game[]> {
  const pages = await Promise.allSettled(PAGES.map((_, i) => gameSample(c, assets, i)))
  const got = pages.flatMap((p) => (p.status === 'fulfilled' ? [p.value] : []))
  if (!got.length) throw (pages[0] as PromiseRejectedResult).reason
  return [...new Map(got.flat().map((g) => [g.id, g])).values()]
}

export interface StyleWeights {
  weapon: number
  spirit: number
  vitality: number
  melee: number
  support: number
}

/** Where a game's souls went, and the playstyle that makes it. */
export function classify(g: Game, assets: Assets): { style: Exclude<StyleId, 'any'>; w: StyleWeights } {
  const w: StyleWeights = { weapon: 0, spirit: 0, vitality: 0, melee: 0, support: 0 }
  for (const b of g.buys) {
    const it = assets.itemById.get(b.id)
    if (!it) continue
    w[it.slot] += it.cost
    if (MELEE.includes(it.className)) w.melee += it.cost
    if (SUPPORT_ITEMS.includes(it.className)) w.support += it.cost
  }
  const total = w.weapon + w.spirit + w.vitality || 1
  const ws = w.weapon + w.spirit || 1
  const style = w.melee / total >= 0.15 ? 'melee' : w.support / total >= 0.15 ? 'support' : w.spirit / ws >= 0.62 ? 'spirit' : w.weapon / ws >= 0.62 ? 'gun' : 'hybrid'
  return { style, w }
}

export interface StyleShare {
  id: Exclude<StyleId, 'any'>
  games: number
  share: number
  wr: number
}
export function styleShares(games: Game[], assets: Assets): StyleShare[] {
  const by = new Map<string, { n: number; w: number }>()
  for (const g of games) {
    const s = classify(g, assets).style
    const x = by.get(s) ?? { n: 0, w: 0 }
    x.n++
    if (g.win) x.w++
    by.set(s, x)
  }
  return (['gun', 'spirit', 'hybrid', 'melee', 'support'] as const)
    .map((id) => ({ id, games: by.get(id)?.n ?? 0, share: (by.get(id)?.n ?? 0) / (games.length || 1), wr: by.get(id) ? by.get(id)!.w / by.get(id)!.n : 0 }))
    .filter((s) => s.games >= 15 && s.share >= 0.04)
}

/**
 * Inputs for one playstyle: the style's games in the sample, each buy compared with buys at the same souls (from all games),
 * then blended with the all-games numbers so an item seen in a handful of style games can't look extreme.
 */
export function styleInputs(all: Inputs, games: Game[], style: StyleId, assets: Assets, clock: Clock): Inputs {
  if (style === 'any' || !games.length) return all
  const mine = games.filter((g) => classify(g, assets).style === style)
  if (!mine.length) return all
  // win rate of every sample buy at each 1,000 souls (the "expected" for a buy there)
  const bucket = new Map<number, { w: number; m: number }>()
  for (const g of games)
    for (const b of g.buys) {
      const k = Math.floor(b.souls / 1000)
      const x = bucket.get(k) ?? { w: 0, m: 0 }
      x.m++
      if (g.win) x.w++
      bucket.set(k, x)
    }
  const exp = (souls: number) => {
    const x = bucket.get(Math.floor(souls / 1000))!
    return x.w / x.m
  }
  const sample = new Map<number, Map<number, PhaseStat>>()
  const seen = new Set<string>()
  mine.forEach((g, gi) =>
    g.buys.forEach((b) => {
      const k = `${gi}:${b.id}` // one buy per item per game
      if (seen.has(k)) return
      seen.add(k)
      const phase = phaseOfSouls(clock, b.souls)
      const m = sample.get(b.id) ?? new Map<number, PhaseStat>()
      const s = m.get(phase) ?? { phase, wins: 0, matches: 0, expected: 0, souls: 0 }
      s.matches++
      if (g.win) s.wins++
      s.expected += exp(b.souls)
      s.souls += b.souls
      m.set(phase, s)
      sample.set(b.id, m)
    }),
  )
  // scale: the style's share of all games, so pick rates come out per style game
  const scale = all.games * (mine.length / games.length)
  const K = 120 // sample buys before the style's own numbers count as much as all games'
  const items: ItemInput[] = []
  const ids = new Set([...all.items.map((i) => i.id), ...sample.keys()])
  for (const id of ids) {
    const agg = all.items.find((i) => i.id === id)
    const smp = sample.get(id)
    const phases: PhaseStat[] = []
    for (let ph = 0; ph < PHASES.length; ph++) {
      const a = agg?.phases.find((x) => x.phase === ph)
      const s = smp?.get(ph)
      if (!s || s.matches < 15) continue // the style (almost) never buys it here
      // pick rate from the style's games; lift = style lift blended toward the all-games lift
      const n = (s.matches / mine.length) * scale
      const aLift = a ? (a.wins - a.expected) / a.matches : 0
      const sLift = (s.wins - s.expected) / s.matches
      const lift = (s.matches * sLift + K * aLift) / (s.matches + K)
      const wr = a ? a.expected / a.matches : s.expected / s.matches
      phases.push({ phase: ph, matches: n, wins: n * (wr + lift), expected: n * wr, souls: n * (s.souls / s.matches) })
    }
    if (phases.length) items.push({ id, phases })
  }
  const wins = mine.filter((g) => g.win).length
  return { items, games: scale, baseWr: wins / mine.length, phaseWr: all.phaseWr }
}

/** Ability spend orders from the style's games, in the shape of /ability-order-stats. */
export function styleAbilities(games: Game[], style: StyleId, assets: Assets): { abilities: number[]; wins: number; matches: number }[] {
  const mine = style === 'any' ? games : games.filter((g) => classify(g, assets).style === style)
  return mine.filter((g) => g.abilities.length >= 4).map((g) => ({ abilities: g.abilities, wins: g.win ? 1 : 0, matches: 1 }))
}

/** Playstyle of a published build from its items: same rule as for games. */
export function itemsStyle(ids: number[], assets: Assets): Exclude<StyleId, 'any'> {
  return classify({ win: false, dur: 0, abilities: [], buys: ids.map((id) => ({ id, t: 0, souls: 0, sold: 0 })) }, assets).style
}

export type { Item }

/** The sample games of one playstyle (all games when the style has too few). */
export function styleGames(games: Game[], style: StyleId, assets: Assets, min = 120): Game[] {
  if (style === 'any') return games
  const mine = games.filter((g) => classify(g, assets).style === style)
  return mine.length >= min ? mine : games
}

/** When players buy each item: the middle half of buy times, in minutes (25th to 75th percentile). */
export interface BuyWindow {
  lo: number
  hi: number
  n: number
}
export function buyWindows(games: Game[]): Map<number, BuyWindow> {
  const times = new Map<number, number[]>()
  for (const g of games)
    for (const b of g.buys) {
      const t = times.get(b.id) ?? []
      t.push(b.t / 60)
      times.set(b.id, t)
    }
  const out = new Map<number, BuyWindow>()
  for (const [id, t] of times) {
    if (t.length < 10) continue
    t.sort((a, b) => a - b)
    out.set(id, { lo: t[Math.floor(t.length * 0.25)], hi: t[Math.floor(t.length * 0.75)], n: t.length })
  }
  return out
}

/** One buy position of the opening (1st, 2nd, 3rd item) and the items players pick there, best first. */
export interface OpeningPick {
  pos: number
  choices: { id: number; share: number; wins: number; matches: number; wr: number }[]
}
/**
 * The lane opening from real buy order: for each of the first three buys, the items players actually start with
 * (at least 5% of them), ranked by win rate pulled toward the average (so small samples don't jump ahead) with a small
 * nudge for common picks. An item picked for an earlier buy isn't offered again as the main pick.
 */
export function openingFrom(games: Game[], positions = 3): OpeningPick[] {
  if (games.length < 60) return []
  const base = games.filter((g) => g.win).length / games.length
  const K = 40
  const chosen: number[] = []
  const out: OpeningPick[] = []
  for (let pos = 0; pos < positions; pos++) {
    const c = new Map<number, { w: number; m: number }>()
    let total = 0
    for (const g of games) {
      const b = g.buys[pos]
      if (!b) continue
      total++
      const x = c.get(b.id) ?? { w: 0, m: 0 }
      x.m++
      if (g.win) x.w++
      c.set(b.id, x)
    }
    const choices = [...c.entries()]
      .map(([id, x]) => ({ id, share: x.m / total, wins: x.w, matches: x.m, wr: x.w / x.m, v: (x.w + base * K) / (x.m + K) + 0.2 * (x.m / total) }))
      .filter((x) => x.share >= 0.05 && x.matches >= 20 && !chosen.includes(x.id))
      .sort((a, b) => b.v - a.v)
      .slice(0, 3)
      .map(({ v: _v, ...x }) => x)
    if (!choices.length) break
    chosen.push(choices[0].id)
    out.push({ pos: pos + 1, choices })
  }
  return out
}

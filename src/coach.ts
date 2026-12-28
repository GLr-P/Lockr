// Coaching: the player's recent games, snapshot by snapshot (every 3 min to 15 min, then every 5), compared with players
// at a chosen rank on the same hero (/v1/analytics/player-performance-curve). Pure functions, no React.
import { get, getReduced } from './api'
import { filterParams, type Assets, type Filters } from './data'

// The API's fixed snapshot times (seconds); a game's last snapshot is at its end and isn't one of these.
export const STAMPS = [180, 360, 540, 720, 900, 1200, 1500, 1800, 2100, 2400, 2700, 3000]
export const mins = (s: number) => Math.round(s / 60)
export const span = (i: number) => `${mins(i ? STAMPS[i - 1] : 0)}-${mins(STAMPS[i])}`

/** Cumulative numbers at one moment of a game (or the average of many games). */
export interface Snap {
  t: number
  souls: number
  kills: number
  deaths: number
  assists: number
  lh: number
  denies: number
  dmg: number
  heal: number
  obj: number
  lost: number // souls lost when dying
  lane: number // souls from lane creeps + their orbs
  jungle: number
  fromKills: number
  fromObj: number
  fromAssists: number
  boxes: number // crates and other breakables
  other: number // urn, denies, team bonus, item and ability souls
  // only known for the player's own games
  possible?: number
  taken?: number
  hit?: number
  miss?: number
  heroHit?: number
  crit?: number
}

export interface Death {
  t: number
  ttk: number // seconds from first damage to death
  dur: number // seconds dead
  killer: number // player slot
}
export interface Buy {
  id: number
  t: number
  sold: number
}
export interface CGame {
  id: number
  start: number
  hero: number
  win: boolean
  dur: number
  ranked: boolean
  badge: number // average badge of the match, 0 unknown
  snaps: Snap[]
  buys: Buy[]
  deaths: Death[]
}

/** Ways to compare, by stat. `low` = lower is better. `min` = smallest benchmark rate per minute worth comparing. */
export const METRICS: { key: keyof Snap; label: string; low?: boolean; min: number; tip: string }[] = [
  { key: 'souls', label: 'Souls', min: 50, tip: 'Farm lane waves and nearby camps between fights, and spend less time walking or dead' },
  { key: 'lh', label: 'Last hits', min: 0.3, tip: 'Last-hit more creeps and shoot the soul orbs before the enemy does' },
  { key: 'kills', label: 'Kills', min: 0.03, tip: 'Look for picks on enemies who are low or alone, and join fights your team starts' },
  { key: 'deaths', label: 'Deaths', low: true, min: 0.03, tip: 'Play closer to cover and your team, and back off sooner when low' },
  { key: 'assists', label: 'Assists', min: 0.03, tip: 'Rotate to fights near you and group with your team more' },
  { key: 'dmg', label: 'Hero damage', min: 50, tip: 'Spend more time hitting enemy heroes in fights instead of creeps' },
  { key: 'obj', label: 'Objective damage', min: 50, tip: 'Hit guardians, walkers and the patron when the enemy is dead or away' },
  { key: 'heal', label: 'Healing', min: 30, tip: 'Use your healing on teammates more often' },
  { key: 'denies', label: 'Denies', min: 0.15, tip: 'Deny your own creeps’ orbs in lane' },
]

// ---------- loading ----------

interface RawSnap {
  time_stamp_s: number
  net_worth: number
  kills: number
  deaths: number
  assists: number
  creep_kills: number
  possible_creeps: number
  denies: number
  player_damage: number
  player_damage_taken: number
  player_healing: number
  boss_damage: number
  gold_death_loss: number
  gold_lane_creep: number
  gold_lane_creep_orbs: number
  gold_neutral_creep: number
  gold_neutral_creep_orbs: number
  gold_player: number
  gold_player_orbs: number
  gold_boss: number
  gold_boss_orb: number
  // the bulk endpoint names every soul source; the single-match one lists them in gold_sources by number
  gold_sources?: { source: number; gold: number; gold_orbs: number | null }[]
  [k: string]: unknown
  shots_hit: number
  shots_missed: number
  hero_bullets_hit: number
  hero_bullets_hit_crit: number
}
export interface RawPlayer {
  account_id: number
  player_slot: number
  hero_id: number
  team: number | string
  assigned_lane?: number
  kills?: number
  deaths?: number
  assists?: number
  net_worth?: number
  last_hits?: number
  denies?: number
  stats: RawSnap[]
  items: { game_time_s: number; item_id: number; sold_time_s: number }[]
  death_details: { game_time_s: number; time_to_kill_s: number; death_duration_s: number; killer_player_slot: number }[]
  power_up_buffs?: { type: string; pickup_times_s: number[] }[]
}
interface RawMatch {
  match_id: number
  start_time: number | string
  winning_team: number | string
  duration_s: number
  match_mode: number | string
  average_badge_team0?: number
  average_badge_team1?: number
  players: RawPlayer[]
}

// soul source numbers in gold_sources, in the order of the API's named fields
const SRC = { players: 1, lane_creeps: 2, neutrals: 3, bosses: 4, treasure: 5, assists: 6, denies: 7, team_bonus: 8, ability_assassinate: 9, item_trophy_collector: 10, item_cultist_sacrifice: 11, breakable: 12, item_goose_egg: 13 }
const OTHER = ['treasure', 'denies', 'team_bonus', 'ability_assassinate', 'item_trophy_collector', 'item_cultist_sacrifice', 'item_goose_egg'] as const
function srcGold(s: RawSnap, name: keyof typeof SRC): number {
  if (s.gold_sources) return s.gold_sources.filter((g) => g.source === SRC[name]).reduce((a, g) => a + g.gold + (g.gold_orbs ?? 0), 0)
  return ((s[`gold_source_${name}_gold`] as number) ?? 0) + ((s[`gold_source_${name}_gold_orbs`] as number) ?? 0)
}

const snapOf = (s: RawSnap): Snap => ({
  t: s.time_stamp_s,
  souls: s.net_worth,
  kills: s.kills,
  deaths: s.deaths,
  assists: s.assists,
  lh: s.creep_kills,
  denies: s.denies,
  dmg: s.player_damage,
  heal: s.player_healing,
  obj: s.boss_damage,
  lost: s.gold_death_loss,
  lane: s.gold_lane_creep + s.gold_lane_creep_orbs,
  jungle: s.gold_neutral_creep + s.gold_neutral_creep_orbs,
  fromKills: s.gold_player + s.gold_player_orbs,
  fromObj: s.gold_boss + s.gold_boss_orb,
  fromAssists: srcGold(s, 'assists'),
  boxes: srcGold(s, 'breakable'),
  other: OTHER.reduce((a, k) => a + srcGold(s, k), 0),
  possible: s.possible_creeps,
  taken: s.player_damage_taken,
  hit: s.shots_hit,
  miss: s.shots_missed,
  heroHit: s.hero_bullets_hit,
  crit: s.hero_bullets_hit_crit,
})

const teamNo = (t: number | string) => (typeof t === 'number' ? t : t === 'Team1' ? 1 : 0)

export function gameOf(m: RawMatch, p: RawPlayer, assets: Assets): CGame {
  const b0 = m.average_badge_team0 ?? 0
  const b1 = m.average_badge_team1 ?? 0
  return {
    id: m.match_id,
    start: typeof m.start_time === 'number' ? m.start_time : Date.parse(m.start_time.replace(' ', 'T') + 'Z') / 1000,
    hero: p.hero_id,
    win: teamNo(p.team) === teamNo(m.winning_team),
    dur: m.duration_s,
    ranked: m.match_mode === 4 || m.match_mode === 'Ranked',
    badge: b0 && b1 ? Math.round((b0 + b1) / 2) : b0 || b1,
    snaps: [...p.stats].sort((a, b) => a.time_stamp_s - b.time_stamp_s).map(snapOf),
    buys: p.items
      .filter((e) => assets.itemById.has(e.item_id))
      .sort((a, b) => a.game_time_s - b.game_time_s)
      .map((e) => ({ id: e.item_id, t: e.game_time_s, sold: e.sold_time_s })),
    deaths: (p.death_details ?? []).map((d) => ({ t: d.game_time_s, ttk: d.time_to_kill_s, dur: d.death_duration_s, killer: d.killer_player_slot })),
  }
}

/** The player's most recent uploaded normal games with their timelines (about 30 KB a game, cached an hour). */
export function recentGames(accountId: number, limit: number, f: Filters, assets: Assets): Promise<CGame[]> {
  const p = filterParams(f, assets)
  return getReduced<RawMatch[], CGame[]>(
    '/v1/matches/metadata',
    {
      account_ids: [accountId],
      only_filtered_players: true,
      include_info: true,
      include_player_stats: true,
      include_player_items: true,
      include_player_death_details: true,
      game_mode: 'normal',
      match_mode: p.match_mode,
      order_by: 'start_time',
      order_direction: 'desc',
      limit,
    },
    (raw) =>
      raw
        .flatMap((m) => m.players.filter((pl) => pl.account_id === accountId && pl.stats?.length).map((pl) => gameOf(m, pl, assets)))
        .filter((g) => g.dur >= 600 && assets.heroById.has(g.hero)),
  )
}

interface RawCurve {
  game_time: number
  samples: number
  [k: string]: number
}
const MIN_CURVE_SAMPLES = 30

/** One averaged curve row (all *_avg fields) as a snapshot. */
export const curveSnap = (c: RawCurve): Snap => ({
    t: c.game_time,
    souls: c.net_worth_avg,
    kills: c.kills_avg,
    deaths: c.deaths_avg,
    assists: c.assists_avg,
    lh: c.creep_kills_avg,
    denies: c.denies_avg,
    dmg: c.player_damage_avg,
    heal: c.player_healing_avg,
    obj: c.boss_damage_avg,
    lost: c.gold_death_loss_avg,
    lane: c.gold_lane_creep_avg + c.gold_lane_creep_orbs_avg,
    jungle: c.gold_neutral_creep_avg + c.gold_neutral_creep_orbs_avg,
    fromKills: c.gold_player_avg + c.gold_player_orbs_avg,
    fromObj: c.gold_boss_avg + c.gold_boss_orb_avg,
    fromAssists: c.gold_assists_avg ?? 0,
    boxes: c.gold_breakable_avg ?? 0,
    other: ['treasure', 'denied', 'team_bonus', 'ability_assassinate', 'item_trophy_collector', 'item_cultist_sacrifice', 'item_goose_egg'].reduce((a, k) => a + (c[`gold_${k}_avg`] ?? 0), 0),
  })

/** Average snapshot of every game on the hero in the benchmark filters, by time. */
export function benchmark(heroId: number, f: Filters, assets: Assets): Promise<Map<number, Snap>> {
  return get<RawCurve[]>('/v1/analytics/player-performance-curve', { ...filterParams(f, assets), hero_ids: [heroId], resolution: 0 }).then(
    (rows) => new Map(rows.filter((c) => c.samples >= MIN_CURVE_SAMPLES).map((c) => [c.game_time, curveSnap(c)])),
  )
}

/**
 * The hero's curve split by rank tier (one request, bucket=avg_badge), badges of a tier averaged by samples.
 * Also used for pros (account_ids, no split). Times with too few games are dropped.
 */
export async function curvesByTier(heroId: number, params: Record<string, unknown>, split: boolean, minSamples = MIN_CURVE_SAMPLES): Promise<Map<number, Map<number, Snap>>> {
  const rows = await get<(RawCurve & { bucket?: number })[]>('/v1/analytics/player-performance-curve', { ...params, hero_ids: [heroId], resolution: 0, bucket: split ? 'avg_badge' : undefined })
  const groups = new Map<number, Map<number, { n: number; sum: Record<string, number> }>>()
  for (const r of rows) {
    const tier = split ? Math.floor((r.bucket ?? 0) / 10) : -1
    if (split && tier < 1) continue
    if (!groups.has(tier)) groups.set(tier, new Map())
    const g = groups.get(tier)!
    const e = g.get(r.game_time) ?? { n: 0, sum: {} }
    for (const [k, v] of Object.entries(r)) if (k.endsWith('_avg') && typeof v === 'number') e.sum[k] = (e.sum[k] ?? 0) + v * r.samples
    e.n += r.samples
    g.set(r.game_time, e)
  }
  const out = new Map<number, Map<number, Snap>>()
  for (const [tier, g] of groups) {
    const m = new Map<number, Snap>()
    for (const [t, e] of g) {
      if (e.n < minSamples) continue
      const avg: Record<string, number> = { game_time: t, samples: e.n }
      for (const k in e.sum) avg[k] = e.sum[k] / e.n
      m.set(t, curveSnap(avg as RawCurve))
    }
    out.set(tier, m)
  }
  return out
}

/** Per-minute rates between two fixed times (a part of the game), the player's games vs a benchmark. */
export function phaseRates(games: CGame[], bench: Bench, keys: (keyof Snap)[], from: number, to: number): { you: Record<string, number>; peer: Record<string, number>; games: number } {
  const you: Record<string, number> = {}
  const peer: Record<string, number> = {}
  for (const k of keys) (you[k] = 0), (peer[k] = 0)
  let n = 0
  for (const g of games) {
    const b = bench(g.hero)
    const s1 = at(g, to)
    const s0 = from ? at(g, from) : zero
    const p1 = b?.get(to)
    const p0 = from ? b?.get(from) : zero
    if (!s1 || !s0 || !p1 || !p0) continue
    n++
    for (const k of keys) {
      you[k] += (s1[k] as number) - (s0[k] as number)
      peer[k] += (p1[k] as number) - (p0[k] as number)
    }
  }
  const dt = ((to - from) / 60) * n
  for (const k of keys) if (dt) (you[k] /= dt), (peer[k] /= dt)
  return { you, peer, games: n }
}

/** Average buy time (seconds) of each item on the hero in the benchmark filters. */
export function buyTimes(heroId: number, f: Filters, assets: Assets): Promise<Map<number, { t: number; matches: number }>> {
  return get<{ item_id: number; matches: number; avg_buy_time_s: number }[]>('/v1/analytics/item-stats', { ...filterParams(f, assets), hero_ids: [heroId] }).then(
    (rows) => new Map(rows.map((r) => [r.item_id, { t: r.avg_buy_time_s, matches: r.matches }])),
  )
}

// ---------- comparing ----------

export type Bench = (heroId: number) => Map<number, Snap> | undefined

/** Snapshot at one of the fixed times, or undefined if the game ended before it. */
export const at = (g: CGame, t: number) => g.snaps.find((s) => s.t === t)

export interface Cell {
  you: number // per minute (rates) or per game (totals)
  peer: number
  games: number
}
export const ratio = (c: Cell | undefined) => (c && c.peer > 0 ? c.you / c.peer - 1 : 0)
/** Ratio with "good" pointing up for every stat. */
export const goodness = (c: Cell | undefined, low?: boolean) => (low ? -ratio(c) : ratio(c))

/** Per-minute rate of each stat in each time span (0-3, 3-6 ... min), the player's games vs the benchmark on the same hero. */
export function spanRates(games: CGame[], bench: Bench, keys: (keyof Snap)[] = METRICS.map((m) => m.key)): Record<string, Cell[]> {
  const out: Record<string, Cell[]> = {}
  for (const k of keys) out[k] = STAMPS.map(() => ({ you: 0, peer: 0, games: 0 }))
  const dt = STAMPS.map(() => 0)
  for (const g of games) {
    const b = bench(g.hero)
    if (!b) continue
    STAMPS.forEach((t, i) => {
      const s = at(g, t)
      const prev = i ? at(g, STAMPS[i - 1]) : zero
      const p = b.get(t)
      const pp = i ? b.get(STAMPS[i - 1]) : zero
      if (!s || !prev || !p || !pp) return
      dt[i] += (t - (i ? STAMPS[i - 1] : 0)) / 60
      for (const k of keys) {
        const c = out[k][i]
        c.you += (s[k] as number) - (prev[k] as number)
        c.peer += (p[k] as number) - (pp[k] as number)
        c.games++
      }
    })
  }
  for (const k of keys)
    out[k].forEach((c, i) => {
      if (dt[i]) {
        c.you /= dt[i]
        c.peer /= dt[i]
      }
    })
  return out
}
const zero: Snap = { t: 0, souls: 0, kills: 0, deaths: 0, assists: 0, lh: 0, denies: 0, dmg: 0, heal: 0, obj: 0, lost: 0, lane: 0, jungle: 0, fromKills: 0, fromObj: 0, fromAssists: 0, boxes: 0, other: 0 }

/** Running totals at each fixed time (souls by 12 min etc.), per game, the player's games vs the benchmark. */
export function totalsAt(games: CGame[], bench: Bench, keys: (keyof Snap)[] = METRICS.map((m) => m.key)): Record<string, Cell[]> {
  const out: Record<string, Cell[]> = {}
  for (const k of keys) out[k] = STAMPS.map(() => ({ you: 0, peer: 0, games: 0 }))
  for (const g of games) {
    const b = bench(g.hero)
    if (!b) continue
    STAMPS.forEach((t, i) => {
      const s = at(g, t)
      const p = b.get(t)
      if (!s || !p) return
      for (const k of keys) {
        const c = out[k][i]
        c.you += s[k] as number
        c.peer += p[k] as number
        c.games++
      }
    })
  }
  for (const k of keys)
    out[k].forEach((c) => {
      if (c.games) {
        c.you /= c.games
        c.peer /= c.games
      }
    })
  return out
}

/** Spans with enough games to show (3+ games, or 1 for a single match). */
export const shownSpans = (rates: Record<string, Cell[]>, minGames: number) => STAMPS.map((_, i) => i).filter((i) => rates.souls[i].games >= minGames)

/** One game's souls vs the benchmark at a time, as a fraction (-0.1 = 10% behind). */
export function soulGap(g: CGame, bench: Bench, t: number): number | null {
  const s = at(g, t)
  const p = bench(g.hero)?.get(t)
  return s && p && p.souls ? s.souls / p.souls - 1 : null
}

// ---------- plain-language findings ----------

export interface Finding {
  tone: 'good' | 'bad' | 'info'
  text: string
  tip?: string
  weight?: number // how much it matters, for picking the biggest mistakes (about 1 = a big one)
  topic?: string // the highlights take one finding per topic
}

const num = (x: number) => Math.round(x).toLocaleString("en-US")
const pctText = (x: number) => `${x >= 0 ? '+' : '−'}${Math.round(Math.abs(x) * 100)}%`

/**
 * Where in the game each stat falls behind or pulls ahead: the worst and best time span per stat, and the first time the
 * running total drops 10%+ behind for good.
 */
export function timingFindings(rates: Record<string, Cell[]>, totals: Record<string, Cell[]>, versus: string, minGames: number, only?: (keyof Snap)[], cut = 0.12): Finding[] {
  const out: (Finding & { weight: number })[] = []
  for (const m of METRICS) {
    if (m.key === 'denies' || m.key === 'heal' || (only && !only.includes(m.key))) continue
    // in a single game the first 3 minutes are a handful of creeps: noise
    const idx = STAMPS.map((_, i) => i).filter((i) => (i > 0 || minGames > 1) && rates[m.key][i].games >= minGames && rates[m.key][i].peer >= m.min)
    if (idx.length < 2) continue
    const g = idx.map((i) => ({ i, v: goodness(rates[m.key][i], m.low) }))
    const worst = g.reduce((a, b) => (b.v < a.v ? b : a))
    const best = g.reduce((a, b) => (b.v > a.v ? b : a))
    const name = m.label.toLowerCase()
    if (worst.v <= -cut) {
      const r = ratio(rates[m.key][worst.i])
      out.push({
        tone: 'bad',
        weight: -worst.v * (m.key === 'souls' ? 2 : m.key === 'deaths' ? 1.5 : 1),
        topic: m.key,
        text:
          m.key === 'deaths'
            ? `You die ${pctText(r).replace('+', '')} more often than ${versus} at ${span(worst.i)} min.`
            : `Your biggest drop in ${name} per minute: ${span(worst.i)} min, ${pctText(r)} vs ${versus}.`,
        tip: m.tip,
      })
    }
    if (best.v >= cut && best.i !== worst.i) {
      const r = ratio(rates[m.key][best.i])
      out.push({
        tone: 'good',
        weight: best.v * 0.6,
        topic: m.key,
        text: m.key === 'deaths' ? `You die ${pctText(-r).replace('+', '')} less than ${versus} at ${span(best.i)} min.` : `Your best ${name} per minute: ${span(best.i)} min, ${pctText(r)} vs ${versus}.`,
      })
    }
    // running total: from when is it 10%+ behind until the end of the shown spans?
    const tot = idx.map((i) => goodness(totals[m.key][i], m.low))
    if (m.key === 'souls' || m.key === 'kills' || m.key === 'lh') {
      let from = -1
      for (let k = tot.length - 1; k >= 0 && tot[k] <= -0.1; k--) from = k
      if (from >= 0 && from < tot.length - 1)
        out.push({
          tone: 'bad',
          weight: 0.4 + -tot[tot.length - 1],
          topic: m.key,
          text: `By ${mins(STAMPS[idx[from]])} min you're 10%+ behind ${versus} on total ${name}, and you stay behind for the rest of the game.`,
        })
    }
  }
  return out.sort((a, b) => b.weight - a.weight)
}

/** Deaths: how many happen in lane, how long you're dead, how fast you die. */
export function deathFindings(games: CGame[], bench: Bench, versus: string): Finding[] {
  if (games.length < 3) return []
  const out: Finding[] = []
  const lane = totalsAt(games, bench, ['deaths'])
  const i9 = STAMPS.indexOf(540)
  const c = lane.deaths[i9]
  if (c.games >= 3 && c.peer > 0.2) {
    const r = c.you / c.peer - 1
    if (Math.abs(r) >= 0.2)
      out.push({
        tone: r > 0 ? 'bad' : 'good',
        weight: Math.abs(r) * 1.2,
        text: `${c.you.toFixed(1)} deaths in the first 9 minutes per game, ${versus} ${c.peer.toFixed(1)}.`,
        tip: r > 0 ? 'Early deaths cost the most souls and lane pressure: respect the enemy’s power spikes and keep stamina for escaping' : undefined,
      })
  }
  const dead = games.reduce((a, g) => a + g.deaths.reduce((x, d) => x + d.dur, 0), 0)
  const time = games.reduce((a, g) => a + g.dur, 0)
  if (time) out.push({ tone: dead / time > 0.12 ? 'bad' : 'info', weight: (dead / time) * 5, text: `You spend ${Math.round((dead / time) * 100)}% of the game dead (${(dead / games.length / 60).toFixed(1)} min a game).` })
  const all = games.flatMap((g) => g.deaths).filter((d) => d.ttk > 0 && d.ttk < 60)
  if (all.length >= 8 && all.filter((d) => d.ttk < 3).length / all.length >= 0.2) {
    const fast = all.filter((d) => d.ttk < 3).length / all.length
    out.push({
      tone: fast > 0.35 ? 'bad' : 'info',
      weight: fast * 1.5,
      text: `${Math.round(fast * 100)}% of your deaths take under 3 seconds from the first hit.`,
      tip: fast > 0.35 ? 'That usually means getting caught out or burst from range: watch the minimap, and hold a defensive item or escape for when you’re jumped' : undefined,
    })
  }
  return out
}

/** Wins vs losses: how far ahead or behind you are at 12 min, and how often a good start turns into a win. */
export function startFindings(games: CGame[], bench: Bench, versus: string): Finding[] {
  const gaps = games.map((g) => ({ g, gap: soulGap(g, bench, 720) })).filter((x): x is { g: CGame; gap: number } => x.gap != null)
  if (gaps.length < 6) return []
  const out: Finding[] = []
  const ahead = gaps.filter((x) => x.gap >= 0)
  const behind = gaps.filter((x) => x.gap < 0)
  const wr = (xs: typeof gaps) => xs.filter((x) => x.g.win).length / xs.length
  out.push({
    tone: ahead.length / gaps.length >= 0.5 ? 'good' : 'bad',
    weight: Math.abs(ahead.length / gaps.length - 0.5) * 3,
    text: `You're ahead of ${versus} on souls at 12 min in ${ahead.length} of ${gaps.length} games.`,
  })
  if (ahead.length >= 3 && behind.length >= 3)
    out.push({
      tone: 'info',
      text: `When ahead at 12 min you win ${Math.round(wr(ahead) * 100)}%, when behind ${Math.round(wr(behind) * 100)}%.`,
      tip: wr(ahead) - wr(behind) > 0.15 ? 'Your lane decides a lot of your games: it’s the best place to spend practice' : undefined,
    })
  const w = gaps.filter((x) => x.g.win)
  const l = gaps.filter((x) => !x.g.win)
  if (w.length >= 3 && l.length >= 3) {
    const avg = (xs: typeof gaps) => xs.reduce((a, x) => a + x.gap, 0) / xs.length
    out.push({ tone: 'info', text: `Souls at 12 min vs ${versus}: ${pctText(avg(w))} in wins, ${pctText(avg(l))} in losses.` })
  }
  // trend: older half vs newer half of the games
  const sorted = [...gaps].sort((a, b) => a.g.start - b.g.start)
  if (sorted.length >= 10) {
    const half = Math.floor(sorted.length / 2)
    const avg = (xs: typeof gaps) => xs.reduce((a, x) => a + x.gap, 0) / xs.length
    const d = avg(sorted.slice(half)) - avg(sorted.slice(0, half))
    if (Math.abs(d) >= 0.05) out.push({ tone: d > 0 ? 'good' : 'bad', weight: Math.abs(d) * 6, text: `Your 12 min souls are ${d > 0 ? 'improving' : 'getting worse'}: ${pctText(d)} in your newer games compared with your older ones.` })
  }
  return out
}

export interface ItemTiming {
  id: number
  you: number // average buy time, seconds
  peer: number
  games: number
}
/** Items bought in 30%+ of the games: when you buy them vs the benchmark's average buy time. Biggest delays first. */
export function itemTimings(games: CGame[], peer: Map<number, { t: number; matches: number }>, minShare = 0.3): ItemTiming[] {
  const by = new Map<number, number[]>()
  for (const g of games)
    for (const b of g.buys) {
      if (!by.has(b.id)) by.set(b.id, [])
      // first buy only
      if (!g.buys.some((x) => x.id === b.id && x.t < b.t)) by.get(b.id)!.push(b.t)
    }
  const min = Math.max(3, Math.ceil(games.length * minShare))
  return [...by]
    .filter(([id, ts]) => ts.length >= min && (peer.get(id)?.matches ?? 0) >= 50)
    .map(([id, ts]) => ({ id, you: ts.reduce((a, b) => a + b, 0) / ts.length, peer: peer.get(id)!.t, games: ts.length }))
    .sort((a, b) => (b.you - b.peer) * Math.sqrt(b.games) - (a.you - a.peer) * Math.sqrt(a.games))
}

/** Accuracy and headshots from the player's own snapshots (the benchmark has no shot data per minute). */
export function aim(games: CGame[]): { acc: number; head: number; shots: number } | null {
  let hit = 0
  let miss = 0
  let hh = 0
  let crit = 0
  for (const g of games) {
    const s = g.snaps[g.snaps.length - 1]
    if (!s) continue
    hit += s.hit ?? 0
    miss += s.miss ?? 0
    hh += s.heroHit ?? 0
    crit += s.crit ?? 0
  }
  return hit + miss ? { acc: hit / (hit + miss), head: hh ? crit / hh : 0, shots: hit + miss } : null
}

/** Share of lane creeps in reach that you last-hit, by 9 min. */
export function creepShare(games: CGame[]): number | null {
  let lh = 0
  let pos = 0
  for (const g of games) {
    const s = at(g, 540)
    if (s?.possible) {
      lh += s.lh
      pos += s.possible
    }
  }
  return pos ? lh / pos : null
}

/** Heroes in the games with how many games each, most played first. */
export function heroCounts(games: CGame[]): { hero: number; games: number; wins: number }[] {
  const m = new Map<number, { hero: number; games: number; wins: number }>()
  for (const g of games) {
    const e = m.get(g.hero) ?? { hero: g.hero, games: 0, wins: 0 }
    e.games++
    if (g.win) e.wins++
    m.set(g.hero, e)
  }
  return [...m.values()].sort((a, b) => b.games - a.games)
}

// ---------- one match, everyone in it ----------

export interface FullMatch {
  game: CGame
  slot: number
  team: number
  lane: number
  players: { slot: number; account: number; hero: number; team: number; lane: number; k: number; d: number; a: number; souls: number; lh: number; snaps: Snap[] }[]
  // damage you dealt to / took from each enemy slot, whole game (plain objects: the result is cached as JSON)
  dealt: Record<number, number>
  taken: Record<number, number>
  objectives: { team: number; id: number; t: number }[]
  buffs: { type: string; times: number[] }[]
  deaths?: DeathReview[]
}

/** What was around you when you died, from everyone's position 2 seconds before. */
export interface DeathReview {
  t: number
  ttk: number
  dur: number
  killerHero: number
  allies: number // teammates alive within reach
  enemies: number // enemies alive within reach
  kind: 'alone' | 'outnumbered' | 'even' | 'unknown'
  soulsBehind: number // killer's souls minus yours at that moment (positive = they had more)
}
export const DEATH_KIND = { alone: 'Caught alone', outnumbered: 'Outnumbered', even: 'Even fight', unknown: 'Not known' } as const
const REACH = 2000 // map units: about the distance at which a teammate can still help in a fight

/** Souls of a player at any time, between their snapshots. */
export function soulsAt(snaps: Snap[], t: number): number {
  let prev = { t: 0, souls: 0 }
  for (const s of snaps) {
    if (s.t >= t) return prev.souls + ((s.souls - prev.souls) * (t - prev.t)) / Math.max(1, s.t - prev.t)
    prev = s
  }
  return prev.souls
}

interface RawFull {
  match_info: RawMatch & {
    objectives: { team: number | string; team_objective_id: number | string; destroyed_time_s: number }[]
    match_paths?: { paths: { player_slot: number; x_min: number; y_min: number; x_max: number; y_max: number; x_pos: number[]; y_pos: number[]; health: number[] }[] }
    damage_matrix?: { damage_dealers: { dealer_player_slot: number; damage_sources: { damage_to_players: { target_player_slot: number; damage: number[] }[] }[] }[] }
    players: (RawPlayer & { power_up_buffs?: { type: string; pickup_times_s: number[] }[] })[]
  }
}

/** One match with every player (about 1 MB from the API, kept reduced). */
export function fullMatch(matchId: number, accountId: number, assets: Assets): Promise<FullMatch | null> {
  return getReduced<RawFull, FullMatch | null>(`/v1/matches/${matchId}/metadata`, {}, (raw) => {
    const m = raw.match_info
    const me = m.players.find((p) => p.account_id === accountId)
    if (!me) return null
    const lastDmg = (slot: number, target: number) =>
      (m.damage_matrix?.damage_dealers ?? [])
        .filter((d) => d.dealer_player_slot === slot)
        .flatMap((d) => d.damage_sources)
        .flatMap((s) => s.damage_to_players)
        .filter((x) => x.target_player_slot === target)
        .reduce((a, x) => a + (x.damage[x.damage.length - 1] ?? 0), 0)
    const team = teamNo(me.team)
    const enemies = m.players.filter((p) => teamNo(p.team) !== team)
    return {
      game: gameOf(m, me, assets),
      slot: me.player_slot,
      team,
      lane: me.assigned_lane ?? 0,
      players: m.players.map((p) => ({
        slot: p.player_slot,
        account: p.account_id,
        hero: p.hero_id,
        team: teamNo(p.team),
        lane: p.assigned_lane ?? 0,
        k: p.kills ?? 0,
        d: p.deaths ?? 0,
        a: p.assists ?? 0,
        souls: p.net_worth ?? 0,
        lh: p.last_hits ?? 0,
        snaps: [...(p.stats ?? [])].sort((a, b) => a.time_stamp_s - b.time_stamp_s).map(snapOf),
      })),
      dealt: Object.fromEntries(enemies.map((e) => [e.player_slot, lastDmg(me.player_slot, e.player_slot)])),
      taken: Object.fromEntries(enemies.map((e) => [e.player_slot, lastDmg(e.player_slot, me.player_slot)])),
      deaths: reviewDeaths(m, me, team),
      objectives: (m.objectives ?? [])
        .filter((o) => o.destroyed_time_s > 0)
        .map((o) => ({ team: teamNo(o.team), id: typeof o.team_objective_id === 'number' ? o.team_objective_id : 0, t: o.destroyed_time_s }))
        .sort((a, b) => a.t - b.t),
      buffs: (me.power_up_buffs ?? []).map((b) => ({ type: b.type, times: b.pickup_times_s ?? [] })),
    }
  })
}

/** Objective name by team_objective_id (the game's enum: 1-4 tier 1 lanes, 5-8 tier 2, 9 titan, 10-11 shrines, 12-15 base). */
export function objectiveName(id: number): string {
  if (id >= 1 && id <= 4) return 'Guardian'
  if (id >= 5 && id <= 8) return 'Walker'
  if (id === 10 || id === 11) return 'Shrine'
  if (id >= 12 && id <= 15) return 'Base Guardian'
  if (id === 9) return 'Patron'
  if (id === 0) return 'Patron (final)'
  return 'Objective'
}

/** One game's spans vs the benchmark: the biggest moments, worst first. */
/** Kills, deaths and assists come one at a time, so in one game only steady stats are compared span by span. */
export const COUNTS: (keyof Snap)[] = ['kills', 'deaths', 'assists', 'denies']

/** One game vs the benchmark and vs the lane enemies: the biggest moments, worst first. */
export function matchFindings(f: FullMatch, bench: Bench, versus: string): Finding[] {
  const g = f.game
  const out: Finding[] = []
  const opp = f.players.filter((p) => p.team !== f.team && f.lane && p.lane === f.lane)
  const t = [720, 540, 360].find((x) => at(g, x))
  if (opp.length && t) {
    const mine = at(g, t)!.souls
    const theirs = opp.map((p) => p.snaps.find((s) => s.t === t)?.souls ?? 0)
    const avg = theirs.reduce((a, x) => a + x, 0) / theirs.length
    const r = avg ? mine / avg - 1 : 0
    out.push({
      tone: r >= 0.05 ? 'good' : r <= -0.05 ? 'bad' : 'info',
      weight: Math.abs(r) * 4,
      topic: 'lane',
      text: r >= 0.05 ? `You won your lane: ${pctText(r)} souls vs your lane enemies at ${mins(t)} min.` : r <= -0.05 ? `You lost your lane: ${pctText(r)} souls vs your lane enemies at ${mins(t)} min.` : `Even lane: about the same souls as your lane enemies at ${mins(t)} min.`,
    })
  }
  const early = g.deaths.filter((d) => d.t < 600).length
  if (early >= 2) out.push({ tone: 'bad', weight: early * 0.4, topic: 'deaths-early', text: `${early} deaths in the first 10 minutes.`, tip: 'Early deaths give your lane enemy free souls and tower damage' })
  const dead = g.deaths.reduce((a, d) => a + d.dur, 0)
  if (dead / g.dur > 0.15) out.push({ tone: 'bad', weight: (dead / g.dur) * 5, topic: 'dead', text: `Dead for ${Math.round((dead / g.dur) * 100)}% of the game.` })
  return [...out, ...timingFindings(spanRates([g], bench), totalsAt([g], bench), versus, 1, ['souls', 'lh', 'dmg'], 0.25)]
}

// ---------- where the souls come from, by part of the game ----------

export const SOURCES: { key: keyof Snap; label: string; tip: string }[] = [
  { key: 'lane', label: 'Minions', tip: 'Last-hit lane creeps and secure their orbs, and push waves before rotating' },
  { key: 'jungle', label: 'Camps', tip: 'Clear camps on your way between lanes and fights, and take the big camps when your lane is pushed' },
  { key: 'boxes', label: 'Boxes', tip: 'Break crates and statues you pass on the way to lanes, camps and fights' },
  { key: 'fromKills', label: 'Kills', tip: 'Look for picks on enemies who are low or alone' },
  { key: 'fromAssists', label: 'Assists', tip: 'Join fights near you so you share the kill souls' },
  { key: 'fromObj', label: 'Objectives', tip: 'Take guardians, walkers and the mid boss when the enemy is dead or away' },
  { key: 'other', label: 'Other', tip: '' },
]
export const SOURCE_KEYS = SOURCES.map((s) => s.key)
export const spanLen = (i: number) => (STAMPS[i] - (i ? STAMPS[i - 1] : 0)) / 60

/** The biggest gaps by source and time span, in souls over that span, plus where your main source differs. */
export function sourceFindings(rates: Record<string, Cell[]>, versus: string, minGames: number): Finding[] {
  const spans = STAMPS.map((_, i) => i).filter((i) => rates.lane[i].games >= minGames)
  const gaps = spans.flatMap((i) =>
    SOURCES.filter((s) => s.key !== 'other').map((s) => {
      const c = rates[s.key][i]
      return { s, i, c, gap: (c.you - c.peer) * spanLen(i) }
    }),
  )
  // a part of the game is either behind or ahead overall: few camps while the kills more than made up for it isn't a mistake
  const net = new Map<number, number>()
  for (const i of spans) net.set(i, SOURCES.reduce((a, s) => a + (rates[s.key][i].you - rates[s.key][i].peer) * spanLen(i), 0))
  const out: Finding[] = []
  const behind = gaps.filter((g) => net.get(g.i)! < 0 && g.gap <= -150 && g.c.peer > 0 && g.c.you / g.c.peer < 0.85).sort((a, b) => a.gap - b.gap)
  const ahead = gaps.filter((g) => net.get(g.i)! > 0 && g.gap >= 150 && g.c.you / Math.max(1, g.c.peer) > 1.15).sort((a, b) => b.gap - a.gap)
  // one line per part of the game, the sources that fell behind (or pulled ahead) together, biggest first
  const merge = (list: typeof gaps, tone: 'bad' | 'good', n: number) => {
    const by = new Map<number, typeof gaps>()
    for (const g of list) by.set(g.i, [...(by.get(g.i) ?? []), g])
    return [...by.entries()]
      .map(([i, gs]) => ({ i, gs, total: gs.reduce((x, g) => x + Math.abs(g.gap), 0) }))
      .sort((x, y) => y.total - x.total)
      .slice(0, n)
      .map(({ i, gs, total }) => {
        const parts = gs.map((g) => `${g.s.label.toLowerCase()} ${tone === 'bad' ? '−' : '+'}${num(Math.abs(g.gap))}`).join(', ')
        const one = gs.length === 1 ? gs[0] : null
        return {
          tone,
          weight: total / (tone === 'bad' ? 400 : 600),
          topic: "souls", // same topic as the souls-per-minute finding: one souls line in the highlights
          text: one
            ? `${one.s.label} at ${span(i)} min: ${num(total)} ${tone === 'bad' ? 'fewer' : 'more'} souls than ${versus} (you ${Math.round(one.c.you)} a minute, they ${Math.round(one.c.peer)}).`
            : `At ${span(i)} min: ${num(total)} ${tone === 'bad' ? 'fewer' : 'more'} souls than ${versus} (${parts}).`,
          tip: tone === 'bad' ? gs[0].s.tip || undefined : undefined,
        } as Finding
      })
  }
  out.push(...merge(behind, 'bad', 4), ...merge(ahead, 'good', 3))
  // main source per span, where yours differs from theirs
  for (const i of spans) {
    const top = (side: 'you' | 'peer') => SOURCES.reduce((a, s) => (rates[s.key][i][side] > rates[a.key][i][side] ? s : a))
    const y = top('you')
    const p = top('peer')
    if (y.key !== p.key) out.push({ tone: 'info', text: `At ${span(i)} min most of your souls come from ${y.label.toLowerCase()}; for ${versus} it's ${p.label.toLowerCase()}.` })
  }
  return out
}

/** Items bought 2+ min later than the benchmark, as findings (for the highlights). */
export function itemFindings(rows: ItemTiming[], name: (id: number) => string, cost: (id: number) => number, versus: string, heroName?: (id: number) => string): Finding[] {
  // cheap items bought late are usually a different build order, not lost farm
  return rows
    .filter((r) => r.you - r.peer >= 120 && cost(r.id) >= 1250)
    .slice(0, 3)
    .map((r) => ({
      tone: 'bad' as const,
      weight: ((r.you - r.peer) / 600) * Math.min(1, r.games / 6),
      topic: 'items',
      text: `${name(r.id)}${heroName && (r as ItemTiming & { hero?: number }).hero ? ` on ${heroName((r as ItemTiming & { hero?: number }).hero!)}` : ''}: you buy it ${Math.round((r.you - r.peer) / 60)} min later than ${versus} (${Math.floor(r.you / 60)}:${String(Math.round(r.you % 60)).padStart(2, '0')} vs ${Math.floor(r.peer / 60)}:${String(Math.round(r.peer % 60)).padStart(2, '0')}).`,
      tip: 'A late core item usually means lost farm before it, or a slower route than needed',
    }))
}

/** The biggest mistakes and strengths: worst first, one per topic. */
export function highlights(all: Finding[]): { bad: Finding[]; good: Finding[] } {
  const pick = (tone: 'bad' | 'good', n: number) => {
    const seen = new Set<string>()
    return all
      .filter((f) => f.tone === tone)
      .sort((a, b) => (b.weight ?? 0.3) - (a.weight ?? 0.3))
      .filter((f) => {
        const t = f.topic ?? f.text
        if (seen.has(t)) return false
        seen.add(t)
        return true
      })
      .slice(0, n)
  }
  return { bad: pick('bad', 3), good: pick('good', 3) }
}

type FullInfo = RawFull['match_info']
/** Each death of the player: who was near (alive, within reach, 2 s before), the killer, and the souls gap to the killer. */
function reviewDeaths(m: FullInfo, me: FullInfo['players'][number], team: number): DeathReview[] {
  const paths = new Map((m.match_paths?.paths ?? []).map((p) => [p.player_slot, p]))
  const snapsOf = new Map(m.players.map((p) => [p.player_slot, [...(p.stats ?? [])].sort((a, b) => a.time_stamp_s - b.time_stamp_s).map(snapOf)]))
  const pos = (slot: number, t: number) => {
    const p = paths.get(slot)
    if (!p || t < 0 || t >= p.x_pos.length || !(p.health?.[t] > 0)) return null
    return { x: p.x_min + (p.x_pos[t] / 16383) * (p.x_max - p.x_min), y: p.y_min + (p.y_pos[t] / 16383) * (p.y_max - p.y_min) }
  }
  return (me.death_details ?? []).map((d) => {
    const t = Math.max(0, Math.round(d.game_time_s) - 2)
    const mine = pos(me.player_slot, t)
    let allies = 0
    let enemies = 0
    if (mine)
      for (const p of m.players) {
        if (p.player_slot === me.player_slot) continue
        const q = pos(p.player_slot, t)
        if (!q || Math.hypot(q.x - mine.x, q.y - mine.y) > REACH) continue
        if (teamNo(p.team) === team) allies++
        else enemies++
      }
    const killer = m.players.find((p) => p.player_slot === d.killer_player_slot)
    // the killer was in the fight even when shooting from further away
    if (mine && killer && teamNo(killer.team) !== team) enemies = Math.max(enemies, 1)
    // you plus teammates vs enemies: outnumbered when they have two or more extra
    const kind: DeathReview['kind'] = !mine ? 'unknown' : allies === 0 ? 'alone' : enemies >= allies + 1 + 2 ? 'outnumbered' : 'even'
    return {
      t: d.game_time_s,
      ttk: d.time_to_kill_s,
      dur: d.death_duration_s,
      killerHero: killer?.hero_id ?? 0,
      allies,
      enemies,
      kind,
      soulsBehind: killer ? soulsAt(snapsOf.get(killer.player_slot) ?? [], d.game_time_s) - soulsAt(snapsOf.get(me.player_slot) ?? [], d.game_time_s) : 0,
    }
  })
}

/** Your team's souls lead at each snapshot (negative = behind), from everyone's snapshots. */
export function teamLead(f: FullMatch): { t: number; lead: number }[] {
  // fixed times only: players' end-of-game snapshots don't all line up
  const times = f.game.snaps.map((s) => s.t).filter((t) => STAMPS.includes(t))
  return times.map((t) => ({
    t,
    lead: f.players.reduce((a, p) => a + (p.team === f.team ? 1 : -1) * soulsAt(p.snaps, t), 0),
  }))
}

/** Plain lines about deaths in one or more matches. */
export function deathReviewFindings(list: DeathReview[], games: number): Finding[] {
  if (list.length < (games > 1 ? 6 : 2)) return []
  const out: Finding[] = []
  list = list.filter((d) => d.kind !== 'unknown')
  if (!list.length) return []
  const share = (k: DeathReview['kind']) => list.filter((d) => d.kind === k).length / list.length
  const alone = share('alone')
  const outn = share('outnumbered')
  if (alone >= 0.3)
    out.push({ tone: 'bad', weight: alone * 2, topic: 'deaths-alone', text: `${Math.round(alone * 100)}% of your deaths happen with no teammate in reach.`, tip: 'Push lanes and farm far side only when you know where the enemies are, and group up when several are missing from the map' })
  if (outn >= 0.3) out.push({ tone: 'bad', weight: outn * 1.5, topic: 'deaths-outnumbered', text: `${Math.round(outn * 100)}% of your deaths happen when outnumbered.`, tip: 'Back off when more enemies show up than you have teammates nearby' })
  const behind = list.filter((d) => d.soulsBehind >= 3000).length / list.length
  if (behind >= 0.4) out.push({ tone: 'bad', weight: behind, topic: 'deaths-behind', text: `In ${Math.round(behind * 100)}% of your deaths the killer had 3,000+ more souls than you.`, tip: 'Avoid fighting heroes far ahead of you alone: play near your team until you catch up' })
  if (alone < 0.15 && list.length >= 6) out.push({ tone: 'good', weight: 0.5, topic: 'deaths-alone', text: `Only ${Math.round(alone * 100)}% of your deaths happen alone: you die with your team, not caught out.` })
  return out
}

/** Throws, comebacks and your share of your team's souls. */
export function leadFindings(f: FullMatch): Finding[] {
  const lead = teamLead(f)
  if (lead.length < 3) return []
  const out: Finding[] = []
  const max = lead.reduce((a, x) => (x.lead > a.lead ? x : a))
  const min = lead.reduce((a, x) => (x.lead < a.lead ? x : a))
  if (!f.game.win && max.lead >= 5000)
    out.push({ tone: 'bad', weight: max.lead / 4000, topic: 'throw', text: `Thrown game: your team led by ${num(max.lead)} souls at ${mins(max.t)} min and still lost.`, tip: 'With a big lead, take objectives together instead of chasing kills, and don’t give picks' })
  if (f.game.win && min.lead <= -5000) out.push({ tone: 'good', weight: -min.lead / 5000, topic: 'throw', text: `Comeback: your team was ${num(-min.lead)} souls behind at ${mins(min.t)} min and won.` })
  const mates = f.players.filter((p) => p.team === f.team)
  const total = mates.reduce((a, p) => a + p.souls, 0)
  const mine = f.players.find((p) => p.slot === f.slot)?.souls ?? 0
  if (total) {
    const share = mine / total
    out.push({ tone: share >= 0.19 ? 'good' : share <= 0.14 ? 'bad' : 'info', weight: Math.abs(share - 1 / 6) * 8, topic: 'share', text: `You had ${Math.round(share * 100)}% of your team's souls (an even share is 17%).` })
  }
  return out
}

// ---------- one game vs your other games on the hero ----------

const sAt = (t: number, k: keyof Snap) => (g: CGame) => {
  const s = at(g, t)
  return s ? (s[k] as number) : null
}
export const COMPARE_ROWS: { label: string; low?: boolean; big?: boolean; get: (g: CGame) => number | null }[] = [
  { label: 'Souls at 6 min', big: true, get: sAt(360, 'souls') },
  { label: 'Souls at 12 min', big: true, get: sAt(720, 'souls') },
  { label: 'Souls at 20 min', big: true, get: sAt(1200, 'souls') },
  { label: 'Last hits by 9 min', get: sAt(540, 'lh') },
  { label: 'Deaths by 12 min', low: true, get: sAt(720, 'deaths') },
  { label: 'Deaths by 20 min', low: true, get: sAt(1200, 'deaths') },
  { label: 'Kills + assists by 20 min', get: (g) => (at(g, 1200) ? at(g, 1200)!.kills + at(g, 1200)!.assists : null) },
  { label: 'Hero damage by 20 min', big: true, get: sAt(1200, 'dmg') },
  { label: 'Souls from camps by 12 min', big: true, get: sAt(720, 'jungle') },
  { label: 'Souls from boxes by 12 min', big: true, get: sAt(720, 'boxes') },
  { label: 'Objective damage by 20 min', big: true, get: sAt(1200, 'obj') },
]

export interface LikeRow {
  label: string
  low?: boolean
  big?: boolean
  me: number
  win: number | null
  loss: number | null
  winN: number
  lossN: number
}
/** This game next to your average win and average loss on the same hero (other games only). */
export function likeThisGame(g: CGame, others: CGame[]): { rows: LikeRow[]; findings: Finding[]; likeLosses: number; counted: number } {
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null)
  const rows: LikeRow[] = []
  for (const r of COMPARE_ROWS) {
    const me = r.get(g)
    if (me == null) continue
    const w = others.filter((o) => o.win).map(r.get).filter((x): x is number => x != null)
    const l = others.filter((o) => !o.win).map(r.get).filter((x): x is number => x != null)
    rows.push({ label: r.label, low: r.low, big: r.big, me, win: w.length >= 2 ? avg(w) : null, loss: l.length >= 2 ? avg(l) : null, winN: w.length, lossN: l.length })
  }
  // closer to your losses or your wins, on numbers where the two differ
  let likeLosses = 0
  let counted = 0
  for (const r of rows) {
    if (r.win == null || r.loss == null || Math.abs(r.win - r.loss) < 0.05 * Math.max(1, Math.abs(r.win))) continue
    counted++
    if (Math.abs(r.me - r.loss) < Math.abs(r.me - r.win)) likeLosses++
  }
  const fmt = (r: LikeRow, v: number) => (r.big ? num(v) : (Math.round(v * 10) / 10).toString())
  const findings = rows
    .filter((r) => r.win != null && r.win > 0)
    .map((r) => {
      const d = (r.me - r.win!) / Math.max(1, Math.abs(r.win!))
      return { r, d: r.low ? -d : d }
    })
    .filter((x) => Math.abs(x.d) >= 0.1 && Math.abs(x.r.me - x.r.win!) >= (x.r.big ? 300 : 1))
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d))
    .slice(0, 4)
    .map(({ r, d }) => ({
      tone: (d < 0 ? 'bad' : 'good') as Finding['tone'],
      weight: Math.min(2, Math.abs(d) * 2),
      topic: 'like-' + r.label,
      text: `${r.label}: ${fmt(r, r.me)} this game, ${fmt(r, r.win!)} in your average win${r.loss != null ? `, ${fmt(r, r.loss)} in your average loss` : ''}.`,
    }))
  return { rows, findings, likeLosses, counted }
}

// ---------- report card ----------

export const AREAS: { key: string; label: string; sub: string; keys: (keyof Snap)[]; low?: boolean; from: number; to: number }[] = [
  { key: 'lane', label: 'Lane', sub: 'souls, first 9 min', keys: ['souls', 'lh'], from: 0, to: 540 },
  { key: 'farm', label: 'Farming', sub: 'souls, 9-20 min', keys: ['souls'], from: 540, to: 1200 },
  { key: 'fight', label: 'Fighting', sub: 'kills and assists, 9-20 min', keys: ['kills', 'assists'], from: 540, to: 1200 },
  { key: 'alive', label: 'Staying alive', sub: 'deaths, first 20 min', keys: ['deaths'], low: true, from: 0, to: 1200 },
  { key: 'dmg', label: 'Damage', sub: 'hero damage, first 20 min', keys: ['dmg'], from: 0, to: 1200 },
  { key: 'obj', label: 'Objectives', sub: 'objective damage, 9-20 min', keys: ['obj'], from: 540, to: 1200 },
]
/** How far above (+) or below (−) the benchmark you are in an area, over the games, as a fraction. */
export function areaScore(games: CGame[], bench: Bench, area: (typeof AREAS)[number], minGames = 2): { v: number; games: number } | null {
  const r = phaseRates(games, bench, area.keys, area.from, area.to)
  if (r.games < minGames) return null
  const parts = area.keys.filter((k) => r.peer[k] > 0).map((k) => r.you[k] / r.peer[k] - 1)
  if (!parts.length) return null
  const v = parts.reduce((a, x) => a + x, 0) / parts.length
  return { v: area.low ? -v : v, games: r.games }
}
export const grade = (v: number) => (v >= 0.15 ? 'A' : v >= 0.05 ? 'B' : v >= -0.05 ? 'C' : v >= -0.15 ? 'D' : 'F')

/** One game's overall score: the average of its area scores vs the benchmark (null if it can't be compared). */
export function gameScore(g: CGame, bench: Bench): number | null {
  const vs = AREAS.map((a) => areaScore([g], bench, a, 1)?.v).filter((v): v is number => v != null && isFinite(v))
  // one runaway number (triple objective damage) doesn't make a game with 11 deaths a good one
  return vs.length >= 3 ? vs.reduce((a, v) => a + Math.max(-0.5, Math.min(0.5, v)), 0) / vs.length : null
}

// ---------- start point: "from this game on" ----------

export interface Mark {
  matchId: number
  start: number
  hero: number
}
const MARK_KEY = 'lockr:coach-mark'
export function getMark(accountId: number): Mark | null {
  try {
    return (JSON.parse(localStorage.getItem(MARK_KEY) ?? '{}') as Record<string, Mark>)[accountId] ?? null
  } catch {
    return null
  }
}
export function saveMark(accountId: number, m: Mark | null) {
  let all: Record<string, Mark> = {}
  try {
    all = JSON.parse(localStorage.getItem(MARK_KEY) ?? '{}')
  } catch {
    /* start over */
  }
  if (m) all[accountId] = m
  else delete all[accountId]
  localStorage.setItem(MARK_KEY, JSON.stringify(all))
}

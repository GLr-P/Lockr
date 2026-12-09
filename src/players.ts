// Queries and scoring for players: top players per hero, Steam names, ranks, per-player breakdowns.
import { get, getSaved, type Params } from './api'
import { filterParams } from './data'
import { loadScene, proFriends } from './known'
import type { Scope } from './queries'
import type { RawItemStat } from './stats'

export const REGIONS = ['NAmerica', 'Europe', 'Asia', 'SAmerica', 'Oceania'] as const
export type Region = (typeof REGIONS)[number]

interface ScoreRow {
  account_id: number
  matches: number
}
interface PlayerHeroRow {
  account_id: number
  hero_id: number
  matches_played: number
  wins: number
  kills: number
  deaths: number
  assists: number
  damage_per_min: number
  networth_per_min: number
  last_played: number
}
interface LeaderRow {
  account_name: string
  possible_account_ids: number[]
  rank: number
}
export interface SteamProfile {
  account_id: number
  personaname: string
  avatar: string
  profileurl: string
  friends?: { account_id: number }[]
}
interface RankRow {
  account_id: number
  rank: number // tier
  subrank: number
}

export interface TopPlayer {
  accountId: number
  name: string
  avatar: string
  profileUrl: string
  proFriends: string[] // known pros/streamers among their Steam friends
  matches: number
  wins: number
  winRate: number
  fairWinRate: number // win rate pulled toward the hero's average when matches are few
  kda: number
  damagePerMin: number
  soulsPerMin: number
  leaderboardRank: number // 0 = not on the hero leaderboard
  overallRank: number // place on the region's overall leaderboard, 0 = not on it
  tier: number // rank tier, -1 unknown
  subrank: number
  score: number
  parts: ScoreParts // standard scores behind the score, so the weights can change without reloading
}

export type ScoreKey = 'rank' | 'winRate' | 'damage' | 'kda' | 'souls' | 'games' | 'leaderboard'
export type ScoreParts = Record<ScoreKey, number>
export const SCORE_WEIGHTS = [
  { key: 'rank', label: 'Rank', hint: "The player's rank (badge)", def: 35 },
  { key: 'winRate', label: 'Win rate', hint: 'Win rate on the hero, pulled toward average when games are few', def: 30 },
  { key: 'damage', label: 'Damage', hint: 'Player damage per minute', def: 10 },
  { key: 'kda', label: 'KDA', hint: '(Kills + assists) / deaths', def: 10 },
  { key: 'souls', label: 'Souls', hint: 'Souls per minute', def: 5 },
  { key: 'games', label: 'Games played', hint: 'More games on the hero', def: 5 },
  { key: 'leaderboard', label: 'Leaderboard place', hint: 'Bonus for being on the hero leaderboard (top 100), more for higher places', def: 100 },
] as const satisfies readonly { key: ScoreKey; label: string; hint: string; def: number }[]

/** Combined score with weights 0-100 (leaderboard: 100 = up to +1). */
export function scoreWith(parts: ScoreParts, w: Record<ScoreKey, number>): number {
  let s = 0
  for (const k of Object.keys(parts) as ScoreKey[]) s += (w[k] / 100) * parts[k]
  return s
}
const DEFAULT_WEIGHTS = Object.fromEntries(SCORE_WEIGHTS.map((d) => [d.key, d.def])) as Record<ScoreKey, number>

/**
 * Valve's leaderboards come live from Steam and sometimes fail. Each one is saved in the browser, so a failure falls back
 * to the last copy (up to a week old); the page says when it shows an old copy or none.
 */
export const leaderboardStatus = { failed: false, oldCopyAt: 0 }
const HOUR = 3600_000
async function leaderboard(path: string): Promise<{ entries: LeaderRow[] }> {
  try {
    const { data, savedAt } = await getSaved<{ entries: LeaderRow[] }>(path, (d) => ({
      // keep only what's used, and drop names too common to match (most of the size)
      entries: d.entries
        .filter((e) => e.possible_account_ids.length <= MAX_NAME_ACCOUNTS)
        .map((e) => ({ account_name: e.account_name, possible_account_ids: e.possible_account_ids, rank: e.rank })),
    }))
    if (Date.now() - savedAt > HOUR && (!leaderboardStatus.oldCopyAt || savedAt < leaderboardStatus.oldCopyAt)) leaderboardStatus.oldCopyAt = savedAt
    return data
  } catch {
    leaderboardStatus.failed = true
    return { entries: [] }
  }
}

export const MIN_PLAYER_MATCHES = 15
const HIGH_BADGE = 91 // Oracle 1
const MAX_NAME_ACCOUNTS = 10 // leaderboard names matching more accounts than this are too common to trust
const PRIOR_MATCHES = 25 // how strongly few-match win rates are pulled toward the hero average

const chunk = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

export async function steamProfiles(ids: number[]): Promise<Map<number, SteamProfile>> {
  const out = new Map<number, SteamProfile>()
  for (const part of chunk([...new Set(ids)].sort((a, b) => a - b), 100)) {
    const rows = await get<SteamProfile[]>('/v1/players/steam', { account_ids: part }).catch(() => [] as SteamProfile[])
    for (const r of rows) out.set(r.account_id, r)
  }
  return out
}

async function ranks(ids: number[]): Promise<Map<number, RankRow>> {
  const out = new Map<number, RankRow>()
  for (const part of chunk([...new Set(ids)].sort((a, b) => a - b), 100)) {
    const rows = await get<RankRow[]>('/v1/players/rank', { account_ids: part }).catch(() => [] as RankRow[])
    for (const r of rows) out.set(r.account_id, r)
  }
  return out
}

/**
 * Best players on a hero. Candidates: most active, highest win rate, and the hero leaderboard of a region. Each is scored
 * on win rate (shrunk toward average), damage, KDA, souls, games played and leaderboard place, as standard scores.
 */
export async function topPlayers(s: Scope, region: Region): Promise<TopPlayer[]> {
  leaderboardStatus.failed = false
  leaderboardStatus.oldCopyAt = 0
  const p = filterParams(s.filters, s.assets, s.heroId)
  const board = (sort_by: string, extra: Params = {}) =>
    get<ScoreRow[]>('/v1/analytics/scoreboards/players', { ...p, hero_id: s.heroId, sort_by, min_matches: MIN_PLAYER_MATCHES, limit: 120, ...extra })
  // Also look in high-rank games (Oracle+) unless the rank filter already starts there, so stompers in low ranks don't crowd them out.
  const highMin = Math.max(Number(p.min_average_badge ?? 0), HIGH_BADGE)
  const high = Number(p.max_average_badge ?? 999) >= highMin
  const [active, winners, highActive, leaders, overall] = await Promise.all([
    board('matches'),
    board('winrate'),
    high ? board('matches', { min_average_badge: highMin }) : Promise.resolve([] as ScoreRow[]),
    leaderboard(`/v1/leaderboard/${region}/${s.heroId}`),
    leaderboard(`/v1/leaderboard/${region}`),
  ])
  const overallRank = new Map<number, number>()
  for (const e of overall.entries)
    if (e.possible_account_ids.length <= MAX_NAME_ACCOUNTS) for (const id of e.possible_account_ids) if (!overallRank.has(id)) overallRank.set(id, e.rank)
  const lbRank = new Map<number, number>()
  // Leaderboard entries are matched to accounts by name; common names match thousands of accounts, so skip those.
  for (const e of leaders.entries.slice(0, 100))
    if (e.possible_account_ids.length <= MAX_NAME_ACCOUNTS) for (const id of e.possible_account_ids) if (!lbRank.has(id)) lbRank.set(id, e.rank)

  const ids = [...new Set([...active, ...winners, ...highActive].map((r) => r.account_id).concat([...lbRank.keys()]))].sort((a, b) => a - b)
  const statsRows: PlayerHeroRow[] = []
  for (const part of chunk(ids, 200)) {
    statsRows.push(
      ...(await get<PlayerHeroRow[]>('/v1/players/hero-stats', {
        account_ids: part,
        hero_ids: [s.heroId],
        game_mode: p.game_mode,
        match_mode: p.match_mode,
        min_unix_timestamp: p.min_unix_timestamp,
        min_average_badge: p.min_average_badge,
        max_average_badge: p.max_average_badge,
      })),
    )
  }
  const rows = statsRows.filter((r) => r.hero_id === s.heroId && r.matches_played >= MIN_PLAYER_MATCHES)
  if (!rows.length) return []

  const rankRows = await ranks(rows.map((r) => r.account_id))
  const badgeOf = (id: number) => {
    const rk = rankRows.get(id)
    return rk && rk.rank > 0 ? rk.rank * 10 + rk.subrank : 0
  }
  const knownBadges = rows.map((r) => badgeOf(r.account_id)).filter(Boolean).sort((a, b) => a - b)
  const unknownBadge = knownBadges[Math.floor(knownBadges.length / 4)] ?? 50 // lower quarter: unranked stompers shouldn't look elite

  const totalWins = rows.reduce((a, r) => a + r.wins, 0)
  const totalMatches = rows.reduce((a, r) => a + r.matches_played, 0)
  const avgWr = totalWins / totalMatches

  const players = rows.map((r) => ({
    accountId: r.account_id,
    matches: r.matches_played,
    wins: r.wins,
    winRate: r.wins / r.matches_played,
    fairWinRate: (r.wins + PRIOR_MATCHES * avgWr) / (r.matches_played + PRIOR_MATCHES),
    kda: (r.kills + r.assists) / Math.max(1, r.deaths),
    damagePerMin: r.damage_per_min,
    soulsPerMin: r.networth_per_min,
    leaderboardRank: lbRank.get(r.account_id) ?? 0,
    overallRank: overallRank.get(r.account_id) ?? 0,
    badge: badgeOf(r.account_id) || unknownBadge,
  }))
  const z = (vals: number[]) => {
    const mean = vals.reduce((a, v) => a + v, 0) / vals.length
    const sd = Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / vals.length) || 1
    return vals.map((v) => (v - mean) / sd)
  }
  const zWr = z(players.map((x) => x.fairWinRate))
  const zDmg = z(players.map((x) => x.damagePerMin))
  const zKda = z(players.map((x) => Math.log(x.kda + 0.1)))
  const zSouls = z(players.map((x) => x.soulsPerMin))
  const zBadge = z(players.map((x) => x.badge))
  const zGames = z(players.map((x) => Math.log(x.matches)))

  const top = players
    .map((x, i) => {
      const parts: ScoreParts = {
        winRate: zWr[i],
        rank: zBadge[i],
        damage: zDmg[i],
        kda: zKda[i],
        souls: zSouls[i],
        games: zGames[i],
        leaderboard: x.leaderboardRank ? 1 - (x.leaderboardRank - 1) / 100 : 0,
      }
      return { ...x, parts, score: scoreWith(parts, DEFAULT_WEIGHTS) }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 300) // everyone can rise to the top with other weights

  const [profiles] = await Promise.all([steamProfiles(top.map((x) => x.accountId)), loadScene()])
  return top.map((x) => {
    const pr = profiles.get(x.accountId)
    const rk = rankRows.get(x.accountId)
    return {
      ...x,
      name: pr?.personaname ?? `Player ${x.accountId}`,
      avatar: pr?.avatar ?? '',
      profileUrl: pr?.profileurl ?? '',
      proFriends: proFriends((pr?.friends ?? []).map((f) => f.account_id)),
      tier: rk && rk.rank > 0 ? rk.rank : -1,
      subrank: rk?.subrank ?? 0,
    }
  })
}

export interface HeroSummary {
  heroId: number
  matches: number
  wins: number
  leaderboardRank: number // on the region's hero leaderboard, 0 = not on it
}

/** A player's most played heroes in the time window, with their place on each hero leaderboard. */
export async function bestHeroes(s: Scope, accountId: number, region: Region): Promise<HeroSummary[]> {
  const p = filterParams(s.filters, s.assets, s.heroId)
  const rows = await get<PlayerHeroRow[]>('/v1/players/hero-stats', {
    account_ids: [accountId],
    game_mode: p.game_mode,
    match_mode: p.match_mode,
    min_unix_timestamp: p.min_unix_timestamp,
  })
  const top = rows.sort((a, b) => b.matches_played - a.matches_played).slice(0, 6)
  return Promise.all(
    top.map(async (r) => {
      const lb = await leaderboard(`/v1/leaderboard/${region}/${r.hero_id}`)
      const e = lb.entries.find((x) => x.possible_account_ids.length <= MAX_NAME_ACCOUNTS && x.possible_account_ids.includes(accountId))
      return { heroId: r.hero_id, matches: r.matches_played, wins: r.wins, leaderboardRank: e?.rank ?? 0 }
    }),
  )
}

/** Item stats for one or more players on the hero (what they build). */
export function playerItems(s: Scope, accountIds: number[]): Promise<RawItemStat[]> {
  return get<RawItemStat[]>('/v1/analytics/item-stats', {
    ...filterParams(s.filters, s.assets, s.heroId),
    hero_id: s.heroId,
    account_ids: [...accountIds].sort((a, b) => a - b),
    min_matches: 1,
  })
}

export interface AbilityOrder {
  abilities: number[]
  wins: number
  losses: number
  matches: number
}

export function abilityOrders(s: Scope, accountIds?: number[]): Promise<AbilityOrder[]> {
  return get<AbilityOrder[]>('/v1/analytics/ability-order-stats', {
    ...filterParams(s.filters, s.assets, s.heroId),
    hero_id: s.heroId,
    account_ids: accountIds ? [...accountIds].sort((a, b) => a - b) : undefined,
    min_matches: accountIds ? 1 : 200,
  })
}

export interface Matchup {
  enemyId: number
  wins: number
  matches: number
}

/** How a player does on the hero against each enemy hero (all lanes). */
export async function playerMatchups(s: Scope, accountId: number): Promise<Matchup[]> {
  const p = filterParams(s.filters, s.assets, s.heroId)
  const rows = await get<{ hero_id: number; enemy_hero_id: number; wins: number; matches_played: number }[]>(
    '/v1/analytics/hero-counter-stats',
    { ...p, account_id: accountId, same_lane_filter: false, min_matches: 1 },
  )
  return rows.filter((r) => r.hero_id === s.heroId).map((r) => ({ enemyId: r.enemy_hero_id, wins: r.wins, matches: r.matches_played }))
}

/** The order abilities were maxed (reached their last upgrade), from an unlock/upgrade sequence. */
export function maxOrder(seq: number[]): number[] {
  const count = new Map<number, number>()
  const out: number[] = []
  for (const id of seq) {
    const n = (count.get(id) ?? 0) + 1
    count.set(id, n)
    if (n === 4) out.push(id)
  }
  for (const id of count.keys()) if (!out.includes(id)) out.push(id)
  return out
}

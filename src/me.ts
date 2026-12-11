// "Me and friends": saved players, their match history and per-player breakdowns.
import { get } from './api'
import { filterParams, type Assets, type Filters } from './data'
import type { SteamProfile } from './players'

export interface SavedPlayer {
  accountId: number
  name: string
  avatar: string
}

const PLAYERS_KEY = 'lockr:players'
const ME_KEY = 'lockr:me'

export function savedPlayers(): SavedPlayer[] {
  try {
    return JSON.parse(localStorage.getItem(PLAYERS_KEY) ?? '[]')
  } catch {
    return []
  }
}
export function saveCurrent(list: SavedPlayer[]) {
  localStorage.setItem(PLAYERS_KEY, JSON.stringify(list))
}
export const meId = () => Number(localStorage.getItem(ME_KEY)) || 0
export const setMe = (id: number) => localStorage.setItem(ME_KEY, String(id))

const STEAM64_BASE = 76561197960265728n

/** Account ID from a number, a SteamID64 or a steamcommunity.com/profiles/... link. Null for names and vanity links. */
export function parseAccount(text: string): number | null {
  const t = text.trim()
  const m = t.match(/steamcommunity\.com\/profiles\/(\d{17})/) ?? t.match(/^(\d{17})$/)
  if (m) return Number(BigInt(m[1]) - STEAM64_BASE)
  if (/^\d{1,10}$/.test(t)) return Number(t)
  return null
}
/** Vanity links (steamcommunity.com/id/name) can only be found by searching the name. */
export const vanityName = (text: string) => text.match(/steamcommunity\.com\/id\/([^/?#]+)/)?.[1] ?? ''

export function searchPlayers(q: string): Promise<SteamProfile[]> {
  return get<SteamProfile[]>('/v1/players/steam-search', { search_query: q.trim(), limit: 8 })
}

export interface MatchRow {
  match_id: number
  hero_id: number
  start_time: number
  game_mode: number
  match_mode: number // 1 unranked, 4 ranked
  player_team: number
  match_result: number
  player_kills: number
  player_deaths: number
  player_assists: number
  net_worth: number
  last_hits: number
  match_duration_s: number
  ranked_display_badge: number | null
  ranked_delta: number | null
}
export const won = (m: MatchRow) => m.match_result === m.player_team

export function matchHistory(accountId: number): Promise<MatchRow[]> {
  return get<MatchRow[]>(`/v1/players/${accountId}/match-history`)
}

/** Every normal-mode ranked/unranked game, any time (for week-by-week views that reach past the time window). */
export const normalGames = (rows: MatchRow[]) => rows.filter((m) => m.game_mode === 1 && (m.match_mode === 1 || m.match_mode === 4))

/** Normal-mode ranked/unranked games in the time window and mode of the filters (rank filter doesn't apply here). */
export function inScope(rows: MatchRow[], f: Filters, assets: Assets): MatchRow[] {
  const min = Number(filterParams(f, assets).min_unix_timestamp)
  return rows.filter(
    (m) => m.game_mode === 1 && (m.match_mode === 1 || m.match_mode === 4) && m.start_time >= min && (f.mode === 'all' || (f.mode === 'ranked') === (m.match_mode === 4)),
  )
}

export interface Summary {
  games: number
  wins: number
  kda: number
  soulsPerMin: number
  lastPlayed: number
}
export function summarize(rows: MatchRow[]): Summary {
  const k = rows.reduce((a, m) => a + m.player_kills, 0)
  const d = rows.reduce((a, m) => a + m.player_deaths, 0)
  const as = rows.reduce((a, m) => a + m.player_assists, 0)
  const souls = rows.reduce((a, m) => a + m.net_worth, 0)
  const mins = rows.reduce((a, m) => a + m.match_duration_s, 0) / 60
  return {
    games: rows.length,
    wins: rows.filter(won).length,
    kda: (k + as) / Math.max(1, d),
    soulsPerMin: mins ? souls / mins : 0,
    lastPlayed: rows.reduce((a, m) => Math.max(a, m.start_time), 0),
  }
}
export function byHero(rows: MatchRow[]): { heroId: number; s: Summary }[] {
  const groups = new Map<number, MatchRow[]>()
  for (const m of rows) groups.set(m.hero_id, [...(groups.get(m.hero_id) ?? []), m])
  return [...groups].map(([heroId, ms]) => ({ heroId, s: summarize(ms) })).sort((a, b) => b.s.games - a.s.games)
}

export interface IngestStatus {
  active: boolean // the player uploads their own matches
  friend_active: boolean // a Steam friend's uploader covers them
}
export function ingestStatus(accountId: number): Promise<IngestStatus> {
  return get<IngestStatus>(`/v1/players/${accountId}/ingest-status`)
}

export interface Rank {
  rank: number
  subrank: number
}
export const playerRank = (accountId: number) => get<Rank>(`/v1/players/${accountId}/rank`)

/** How the player does against each enemy hero, over all their heroes (or one). */
export async function enemyRecord(accountId: number, f: Filters, assets: Assets, heroId = 0) {
  const p = filterParams(f, assets)
  const rows = await get<{ hero_id: number; enemy_hero_id: number; wins: number; matches_played: number }[]>('/v1/analytics/hero-counter-stats', {
    game_mode: p.game_mode,
    match_mode: p.match_mode,
    min_unix_timestamp: p.min_unix_timestamp,
    account_id: accountId,
    same_lane_filter: false,
    min_matches: 1,
  })
  const out = new Map<number, { enemyId: number; wins: number; matches: number }>()
  for (const r of rows) {
    if (heroId && r.hero_id !== heroId) continue
    const e = out.get(r.enemy_hero_id) ?? { enemyId: r.enemy_hero_id, wins: 0, matches: 0 }
    e.wins += r.wins
    e.matches += r.matches_played
    out.set(r.enemy_hero_id, e)
  }
  return [...out.values()].sort((a, b) => b.matches - a.matches)
}

export interface Mate {
  mate_id: number
  wins: number
  matches_played: number
}
export function mateStats(accountId: number, f: Filters, assets: Assets): Promise<Mate[]> {
  const p = filterParams(f, assets)
  return get<Mate[]>(`/v1/players/${accountId}/mate-stats`, { game_mode: p.game_mode, min_unix_timestamp: p.min_unix_timestamp })
}

/** Damage per minute per hero (match history has no damage). */
export function heroDamage(accountId: number, f: Filters, assets: Assets) {
  const p = filterParams(f, assets)
  return get<{ hero_id: number; damage_per_min: number }[]>('/v1/players/hero-stats', {
    account_ids: [accountId],
    game_mode: p.game_mode,
    match_mode: p.match_mode,
    min_unix_timestamp: p.min_unix_timestamp,
  })
}

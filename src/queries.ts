// The analytics queries behind the build screens. Each returns plain rows; caching happens in api.ts.
import { get, type Params } from './api'
import { filterParams, type Assets, type Filters } from './data'
import type { RawItemStat } from './stats'

export interface Scope {
  assets: Assets
  filters: Filters
  heroId: number
  have: number[] // items already chosen: only matches where the player bought all of them
  enemy: number // 0 = any enemy
  accounts?: number[] // only these players' games (any rank), e.g. pros
}

const scopeParams = (s: Scope, have = s.have): Params => ({
  ...filterParams(s.accounts ? { ...s.filters, minTier: 0, maxTier: 11 } : s.filters, s.assets, s.heroId),
  hero_id: s.heroId,
  account_ids: s.accounts,
  include_item_ids: have.length ? have : undefined,
  enemy_hero_ids: s.enemy ? [s.enemy] : undefined,
})

export function itemStats(s: Scope): Promise<RawItemStat[]> {
  return get<RawItemStat[]>('/v1/analytics/item-stats', { ...scopeParams(s), min_matches: 20 })
}

/** Wins and matches of the hero in this scope (with the chosen items, against the chosen enemy). */
export async function baseStats(s: Scope): Promise<{ wins: number; matches: number }> {
  if (s.have.length) {
    // Matches with all chosen items = the last item's row among matches with the others. Works with every filter.
    const last = s.have[s.have.length - 1]
    const rows = await get<RawItemStat[]>('/v1/analytics/item-stats', { ...scopeParams(s, s.have.slice(0, -1)), min_matches: 1 })
    const row = rows.find((r) => r.item_id === last)
    return { wins: row?.wins ?? 0, matches: row?.matches ?? 0 }
  }
  const p = { ...filterParams(s.accounts ? { ...s.filters, minTier: 0, maxTier: 11 } : s.filters, s.assets, s.heroId), account_ids: s.accounts }
  if (s.enemy) {
    const rows = await get<{ hero_id: number; enemy_hero_id: number; wins: number; matches_played: number }[]>(
      '/v1/analytics/hero-counter-stats',
      { ...p, same_lane_filter: false }, // the API defaults to same-lane matchups only
    )
    const row = rows.find((r) => r.hero_id === s.heroId && r.enemy_hero_id === s.enemy)
    return { wins: row?.wins ?? 0, matches: row?.matches_played ?? 0 }
  }
  const rows = await get<{ hero_id: number; wins: number; matches: number }[]>('/v1/analytics/hero-stats', p)
  const row = rows.find((r) => r.hero_id === s.heroId)
  return { wins: row?.wins ?? 0, matches: row?.matches ?? 0 }
}

export interface Wpa {
  item_id: number
  wpa: number // percentage points
  wpa_low: number
  wpa_high: number
  purchases: number
}

/** Win probability added per item for the hero: compares buyers in the same game state. Rank + time filters only. */
export function wpaStats(s: Scope): Promise<Wpa[]> {
  const p = filterParams(s.filters, s.assets, s.heroId)
  const DAY = 86400
  const today = Math.floor(Date.now() / 1000 / DAY) * DAY
  return get<Wpa[]>('/v1/analytics/item-wpa-stats', {
    hero_ids: [s.heroId],
    min_unix_timestamp: Math.max(Number(p.min_unix_timestamp), today - 61 * DAY), // the endpoint allows at most 62 days
    min_average_badge: p.min_average_badge,
    max_average_badge: p.max_average_badge,
  })
}

export interface TimingRow extends RawItemStat {
  bucket: number // minute the item was bought
}

/** Every item's win rate by the minute it was bought. One query for the whole hero, filtered client-side. */
export function timingStats(s: Scope): Promise<TimingRow[]> {
  return get<TimingRow[]>('/v1/analytics/item-stats', { ...scopeParams(s), bucket: 'game_time_min', min_matches: 1 })
}

export interface Combo {
  item_ids: number[]
  wins: number
  losses: number
  matches: number
}

/** Item pairs or trios the hero's players bought together. Ignores the enemy and chosen-item filters (API limit). */
export function comboStats(s: Scope, size: 2 | 3, minMatches: number): Promise<Combo[]> {
  return get<Combo[]>('/v1/analytics/item-permutation-stats', {
    ...filterParams(s.filters, s.assets, s.heroId),
    hero_id: s.heroId,
    comb_size: size,
    min_matches: minMatches,
  })
}

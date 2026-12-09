// Data behind the Build helper. Every query takes a Source: which games to learn from (everyone in a rank range, pros,
// the top players on the hero, or just you).
import { get, type Params } from './api'
import { filterParams, type Assets, type Filters } from './data'
import { proAccountIds } from './known'
import { meId } from './me'
import { steamProfiles, topPlayers, type Region } from './players'

export type Source = 'ranks' | 'pros' | 'stars' | 'me'

export interface Ctx {
  assets: Assets
  filters: Filters
  heroId: number
  source: Source
  style?: Style // only games of one playstyle
}

/* ---------- playstyles ---------- */

export type StyleId = 'any' | 'gun' | 'spirit' | 'melee' | 'support'
export interface Style {
  id: StyleId
  include: number[] // games where the player bought this item…
  exclude: number[] // …and none of these (the other styles' key items)
}
export const STYLE_LABEL: Record<StyleId, string> = { any: 'Any', gun: 'Gun', spirit: 'Spirit', melee: 'Melee', support: 'Support' }

// Items that mark a melee or support player whatever the hero
const MELEE = ['upgrade_boxing_glove', 'upgrade_crushing_fists', 'upgrade_melee_charge', 'upgrade_melee_rebuttal']
export const SUPPORT_ITEMS = ['upgrade_rescue_beam', 'upgrade_health_nova', 'upgrade_divine_barrier', 'upgrade_guardian_ward', 'upgrade_restorative_locket', 'upgrade_dps_aura', 'upgrade_nullification_aura']
const STYLE_MIN_PICK = 0.03

export interface StyleOption {
  id: Exclude<StyleId, 'any'>
  candidates: { itemId: number; pick: number }[] // key items, most bought first
}

/** Which playstyles this hero is really played with, and the key items that mark each (from what players buy). */
export function styleOptions(rows: { item_id: number; matches: number }[], total: number, assets: Assets): StyleOption[] {
  const picks = rows
    .map((r) => ({ itemId: r.item_id, pick: total ? r.matches / total : 0, item: assets.itemById.get(r.item_id) }))
    .filter((r) => r.item && r.pick >= STYLE_MIN_PICK)
    .sort((a, b) => b.pick - a.pick)
  const special = new Set([...MELEE, ...SUPPORT_ITEMS])
  const pick = (test: (i: NonNullable<(typeof picks)[number]['item']>) => boolean) =>
    picks.filter((p) => test(p.item!)).map(({ itemId, pick }) => ({ itemId, pick }))
  const out: StyleOption[] = [
    { id: 'gun', candidates: pick((i) => i.slot === 'weapon' && i.tier >= 3 && !special.has(i.className)) },
    { id: 'spirit', candidates: pick((i) => i.slot === 'spirit' && i.tier >= 3) },
    { id: 'melee', candidates: pick((i) => MELEE.includes(i.className)) },
    { id: 'support', candidates: pick((i) => SUPPORT_ITEMS.includes(i.className)) },
  ]
  return out.filter((o) => o.candidates.length)
}

/** A playstyle filter: its key item, without the other styles' first key items. */
export function makeStyle(id: StyleId, options: StyleOption[], chosen?: number): Style | undefined {
  if (id === 'any') return undefined
  const me = options.find((o) => o.id === id)
  if (!me) return undefined
  const key = chosen && me.candidates.some((c) => c.itemId === chosen) ? chosen : me.candidates[0].itemId
  const exclude = options.filter((o) => o.id !== id).map((o) => o.candidates[0].itemId).filter((x) => x !== key)
  return { id, include: [key], exclude }
}

/** Playstyle of a published build, from its items. */
export function buildStyle(itemIds: number[], assets: Assets): StyleId {
  const items = itemIds.map((id) => assets.itemById.get(id)).filter((i): i is NonNullable<typeof i> => !!i)
  if (items.some((i) => ['upgrade_boxing_glove', 'upgrade_crushing_fists'].includes(i.className))) return 'melee'
  if (items.filter((i) => SUPPORT_ITEMS.includes(i.className)).length >= 2) return 'support'
  const souls = { weapon: 0, spirit: 0, vitality: 0 }
  for (const i of items) if (i.tier >= 2) souls[i.slot] += i.cost
  return souls.spirit > souls.weapon ? 'spirit' : 'gun'
}

/** Match filters + the accounts to restrict to (none = everyone in the rank range) + the playstyle's items. */
export async function sourceParams(c: Ctx): Promise<{ p: Params; accounts?: number[] }> {
  const st: Params = c.style ? { include_item_ids: c.style.include, exclude_item_ids: c.style.exclude.length ? c.style.exclude : undefined } : {}
  if (c.source === 'ranks') return { p: { ...filterParams(c.filters, c.assets, c.heroId), ...st } }
  const p = { ...filterParams({ ...c.filters, minTier: 0, maxTier: 11 }, c.assets, c.heroId), ...st }
  if (c.source === 'pros') return { p, accounts: await proAccountIds() }
  if (c.source === 'me') return { p, accounts: meId() ? [meId()] : [] }
  const region = (localStorage.getItem('lockr:region') as Region) || 'NAmerica'
  const top = await topPlayers({ assets: c.assets, filters: c.filters, heroId: c.heroId, have: [], enemy: 0 }, region)
  return { p, accounts: top.slice(0, 25).map((x) => x.accountId).sort((a, b) => a - b) }
}

/** Smallest sample worth showing: much lower when only a few accounts are counted. */
export const minGames = (c: Ctx, everyone: number, few: number) => (c.source === 'ranks' ? everyone : few)

/* ---------- item flow: what's bought in each phase ---------- */

export const PHASES = [
  { name: 'Lane', range: '0–9 min' },
  { name: 'Early', range: '9–20 min' },
  { name: 'Mid game', range: '20–30 min' },
  { name: 'Late game', range: '30 min+' },
]

export interface FlowNode {
  column: number
  item_id: number
  wins: number
  losses: number
  matches: number
  adjusted_win_rate: number
  avg_net_worth_at_buy: number
}
export interface FlowEdge {
  from_column: number
  from_item_id: number
  to_item_id: number
  wins: number
  matches: number
}
export interface Flow {
  nodes: FlowNode[]
  edges: FlowEdge[]
  baseline: { wins: number; matches: number; players: number; avg_net_worth: number; avg_duration_s: number; total_kills: number; total_deaths: number; total_assists: number }
  reached_per_column: number[]
  reached_wins_per_column: number[]
}

export async function itemFlow(c: Ctx): Promise<Flow> {
  const { p, accounts } = await sourceParams(c)
  if (accounts && !accounts.length) throw new Error('No accounts to look at: add yourself in Me & friends first.')
  return get<Flow>('/v1/analytics/item-flow-stats', {
    game_mode: p.game_mode,
    match_mode: p.match_mode,
    min_unix_timestamp: p.min_unix_timestamp,
    min_average_badge: p.min_average_badge,
    max_average_badge: p.max_average_badge,
    hero_ids: [c.heroId],
    account_ids: accounts,
    include_item_ids: p.include_item_ids,
    exclude_item_ids: p.exclude_item_ids,
    min_matches: minGames(c, 30, 2),
  })
}

/* ---------- against enemies ---------- */

export interface VsRow {
  item_id: number
  bucket: number // enemy hero
  wins: number
  matches: number
}
export async function itemsVsEnemies(c: Ctx): Promise<{ items: VsRow[]; hero: Map<number, number> }> {
  const { p, accounts } = await sourceParams(c)
  const [items, counters] = await Promise.all([
    get<VsRow[]>('/v1/analytics/item-stats', { ...p, hero_id: c.heroId, account_ids: accounts, bucket: 'enemy_hero', min_matches: 1 }),
    get<{ hero_id: number; enemy_hero_id: number; wins: number; matches_played: number }[]>('/v1/analytics/hero-counter-stats', {
      ...p,
      include_item_ids: undefined,
      exclude_item_ids: undefined,
      account_ids: accounts,
      same_lane_filter: false,
      min_matches: 1,
    }),
  ])
  const hero = new Map(counters.filter((r) => r.hero_id === c.heroId).map((r) => [r.enemy_hero_id, r.wins / r.matches_played]))
  return { items, hero }
}

/* ---------- ability order ---------- */

export interface AbilitySeq {
  abilities: number[]
  wins: number
  matches: number
}
export async function abilitySeqs(c: Ctx): Promise<AbilitySeq[]> {
  const { p, accounts } = await sourceParams(c)
  return get<AbilitySeq[]>('/v1/analytics/ability-order-stats', { ...p, hero_id: c.heroId, account_ids: accounts, min_matches: minGames(c, 100, 1) })
}

/* ---------- player-made builds (the in-game build browser) ---------- */

export interface BuildUse {
  hero_build_id: number
  wins: number
  losses: number
  matches: number
  players: number
}
export interface BuildMod {
  ability_id: number
  annotation: string | null
}
export interface BuildCategory {
  name: string
  description: string | null
  mods: BuildMod[]
  optional: boolean | null
}
export interface PublishedBuild {
  hero_build: {
    hero_build_id: number
    hero_id: number
    author_account_id: number
    name: string
    description: string
    language: number
    version: number
    last_updated_timestamp: number
    details: {
      mod_categories: BuildCategory[]
      ability_order?: { currency_changes: { ability_id: number; currency_type: number; delta: number }[] }
    }
  }
  num_favorites: number | null
  num_weekly_favorites: number | null
}

const BUILD_STATS_START = Date.UTC(2026, 2, 1) / 1000 // the endpoint has no data before March 1, 2026

export async function buildUse(c: Ctx): Promise<BuildUse[]> {
  const { p, accounts } = await sourceParams(c)
  return get<BuildUse[]>('/v1/analytics/hero-build-stats', { // no item filters here: builds are sorted into styles by their items

    match_mode: p.match_mode === 'Ranked' ? 'ranked' : p.match_mode === 'Unranked' ? 'unranked' : undefined,
    min_unix_timestamp: Math.max(Number(p.min_unix_timestamp), BUILD_STATS_START),
    min_average_badge: p.min_average_badge,
    max_average_badge: p.max_average_badge,
    hero_ids: [c.heroId],
    account_ids: accounts,
    min_matches: minGames(c, 50, 2),
  })
}

export async function buildDetails(id: number): Promise<PublishedBuild | undefined> {
  const rows = await get<PublishedBuild[]>('/v1/builds', { build_id: id, only_latest: true }).catch(() => [])
  return rows[0]
}

export async function authors(ids: number[]) {
  return steamProfiles(ids)
}

/** Order the abilities were unlocked and maxed in a published build (currency 2 = unlock, currency 1 = upgrade, -5 = last). */
export function buildAbilityOrder(b: PublishedBuild): { unlock: number[]; max: number[] } {
  const changes = b.hero_build.details.ability_order?.currency_changes ?? []
  const unlock: number[] = []
  const max: number[] = []
  for (const ch of changes) {
    if (ch.currency_type === 2 && !unlock.includes(ch.ability_id)) unlock.push(ch.ability_id)
    if (ch.currency_type === 1 && ch.delta === -5 && !max.includes(ch.ability_id)) max.push(ch.ability_id)
  }
  for (const id of unlock) if (!max.includes(id)) max.push(id)
  return { unlock, max }
}

// Valve's language numbers, for builds not in English
export const LANGUAGES: Record<number, string> = {
  0: 'English', 1: 'German', 2: 'French', 3: 'Italian', 4: 'Korean', 5: 'Spanish', 6: 'Chinese', 7: 'Chinese (trad.)', 8: 'Russian',
  9: 'Thai', 10: 'Japanese', 11: 'Portuguese', 12: 'Polish', 13: 'Danish', 14: 'Dutch', 15: 'Finnish', 16: 'Norwegian', 17: 'Swedish',
  18: 'Hungarian', 19: 'Czech', 20: 'Romanian', 21: 'Turkish', 22: 'Portuguese (BR)', 23: 'Bulgarian', 24: 'Greek', 25: 'Ukrainian',
  26: 'Spanish (LatAm)', 27: 'Vietnamese', 28: 'Indonesian',
}

/* ---------- every item for the hero ---------- */

export interface ItemRowRaw {
  item_id: number
  wins: number
  losses: number
  matches: number
  avg_buy_time_s?: number
}
/** Every item's record for the hero in this data (and the hero's own games, for pick rates). */
export async function heroItems(c: Ctx, have: number[] = []): Promise<{ rows: ItemRowRaw[]; games: number; wins: number }> {
  const { p, accounts } = await sourceParams(c)
  const inc = [...((p.include_item_ids as number[] | undefined) ?? []), ...have]
  const q = { ...p, hero_id: c.heroId, account_ids: accounts, include_item_ids: inc.length ? inc : undefined }
  const [rows, hero] = await Promise.all([
    get<ItemRowRaw[]>('/v1/analytics/item-stats', { ...q, min_matches: minGames(c, 20, 1) }),
    get<{ hero_id: number; wins: number; matches: number }[]>('/v1/analytics/hero-stats', { ...p, account_ids: accounts, include_item_ids: inc.length ? inc : undefined }),
  ])
  const h = hero.find((x) => x.hero_id === c.heroId)
  return { rows, games: h?.matches ?? 0, wins: h?.wins ?? 0 }
}

export interface TimingRow extends ItemRowRaw {
  bucket: number // minute bought
}
/** Win rate of each item by the minute it was bought: when it's a power spike and when it's too late. */
export async function itemTiming(c: Ctx): Promise<TimingRow[]> {
  const { p, accounts } = await sourceParams(c)
  return get<TimingRow[]>('/v1/analytics/item-stats', { ...p, hero_id: c.heroId, account_ids: accounts, bucket: 'game_time_min', min_matches: 1 })
}

/* ---------- reference groups for the Score ---------- */

export interface RefStat {
  pick: number // share of the group's games on this hero that bought it
  delta: number // their win rate with it minus their hero win rate, small samples pulled toward 0
}
export type RefMap = Map<number, RefStat> | null
const REF_SHRINK = 40

/** What pros and Ascendant+ players buy on this hero (same time window), for the Score. */
export async function refStats(assets: Assets, filters: Filters, heroId: number): Promise<{ pros: RefMap; high: RefMap }> {
  const conv = (d: { rows: ItemRowRaw[]; games: number; wins: number } | null): RefMap => {
    if (!d || !d.games) return null
    const base = d.wins / d.games
    return new Map(d.rows.map((r) => [r.item_id, { pick: r.matches / d.games, delta: (r.wins / r.matches - base) * (r.matches / (r.matches + REF_SHRINK)) }]))
  }
  const [pros, high] = await Promise.all([
    heroItems({ assets, filters, heroId, source: 'pros' }).catch(() => null),
    heroItems({ assets, filters: { ...filters, minTier: 10, maxTier: 11 }, heroId, source: 'ranks' }).catch(() => null),
  ])
  return { pros: conv(pros), high: conv(high) }
}

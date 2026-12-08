import { get, type Params } from './api'

export interface Hero {
  id: number
  name: string
  icon: string
}
export interface Item {
  id: number
  name: string
  tier: number
  slot: 'weapon' | 'vitality' | 'spirit'
  cost: number
  icon: string
}
export interface Ability {
  id: number
  name: string
  icon: string
}
export interface Rank {
  tier: number
  name: string
  icon: string
}

interface RawHero {
  id: number
  name: string
  player_selectable: boolean
  disabled: boolean
  in_development: boolean
  images: Record<string, string>
}
interface RawItem {
  id: number
  name: string
  type: string
  shopable?: boolean
  item_tier?: number
  item_slot_type?: string
  cost?: number
  shop_image_webp?: string
  shop_image?: string
  image?: string
  image_webp?: string
}
interface RawRank {
  tier: number
  name: string
  images: Record<string, string>
}

export interface Assets {
  heroes: Hero[]
  heroById: Map<number, Hero>
  items: Item[]
  itemById: Map<number, Item>
  abilityById: Map<number, Ability>
  ranks: Rank[]
  lastPatch: number // unix seconds of the latest big update
}

export async function loadAssets(): Promise<Assets> {
  const [rh, ri, rr, days] = await Promise.all([
    get<RawHero[]>('/v1/assets/heroes', { only_active: true }),
    get<RawItem[]>('/v1/assets/items'),
    get<RawRank[]>('/v1/assets/ranks'),
    get<string[]>('/v1/patches/big-days').catch(() => [] as string[]),
  ])
  const heroes = rh
    // only_active already drops unreleased heroes; new ones (Violet, Baba) stay flagged in_development while playable
    .filter((h) => h.player_selectable && !h.disabled)
    .map((h) => ({ id: h.id, name: h.name, icon: h.images.icon_image_small_webp ?? h.images.icon_image_small ?? '' }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const items = ri
    .filter((i) => i.type === 'upgrade' && i.shopable && i.item_tier)
    .map((i) => ({
      id: i.id,
      name: i.name,
      tier: i.item_tier ?? 0,
      slot: (i.item_slot_type ?? 'weapon') as Item['slot'],
      cost: i.cost ?? 0,
      icon: i.shop_image_webp ?? i.shop_image ?? i.image ?? '',
    }))
  const abilities = ri
    .filter((i) => i.type === 'ability')
    .map((i) => ({ id: i.id, name: i.name, icon: i.image_webp ?? i.image ?? '' }))
  const ranks = rr.map((r) => ({ tier: r.tier, name: r.name, icon: r.images.small_subrank1_webp ?? r.images.large_webp ?? r.images.large ?? '' }))
  const lastPatch = days.length ? Math.floor(Date.parse(days[0]) / 1000) : 0
  return {
    heroes,
    heroById: new Map(heroes.map((h) => [h.id, h])),
    items,
    itemById: new Map(items.map((i) => [i.id, i])),
    abilityById: new Map(abilities.map((a) => [a.id, a])),
    ranks,
    lastPatch,
  }
}

export type TimeWindow = '7d' | '14d' | '30d' | 'patch'
export type Mode = 'all' | 'ranked' | 'unranked'
export interface Filters {
  window: TimeWindow
  mode: Mode
  minTier: number // rank tiers 0-11; badge = tier * 10 + subrank
  maxTier: number
}
export const defaultFilters: Filters = { window: '14d', mode: 'all', minTier: 0, maxTier: 11 }

const DAY = 86400
export function filterParams(f: Filters, assets: Assets): Params {
  // Round to the start of the UTC day so identical filters hit the API's cache.
  const today = Math.floor(Date.now() / 1000 / DAY) * DAY
  const days = { '7d': 7, '14d': 14, '30d': 30 } as const
  const min = f.window === 'patch' && assets.lastPatch ? assets.lastPatch : today - days[f.window === 'patch' ? '14d' : f.window] * DAY
  return {
    game_mode: 'normal',
    match_mode: f.mode === 'all' ? undefined : f.mode === 'ranked' ? 'Ranked' : 'Unranked',
    min_unix_timestamp: min,
    min_average_badge: f.minTier > 0 ? f.minTier * 10 + 1 : undefined,
    max_average_badge: f.maxTier < 11 ? f.maxTier * 10 + 6 : undefined,
  }
}

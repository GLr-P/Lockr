import { get, type Params } from './api'

export interface Hero {
  id: number
  name: string
  icon: string
  card: string // tall portrait
  background: string
  color: string // the hero's UI colour, #rrggbb
  /** Investment bonuses: spending this many souls on a slot's items gives this bonus (weapon damage %, bonus health, spirit power). */
  investments: Record<Item['slot'], { at: number; bonus: number }[]>
}
export interface Item {
  id: number
  name: string
  className: string
  active: boolean // has an activated ability
  tier: number
  slot: 'weapon' | 'vitality' | 'spirit'
  cost: number
  icon: string
  components: number[] // items this one upgrades from (their cost is part of this one's)
  info: ItemInfo[] // what it does, as in the shop tooltip
}
export interface ItemInfo {
  kind: string // innate, passive, active…
  text: string
  stats: string[] // e.g. "+85% Weapon Damage"
}
export interface Ability {
  id: number
  name: string
  icon: string
  desc: string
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
  colors?: { ui?: [number, number, number] }
  cost_bonuses?: Partial<Record<string, { gold_threshold: number; bonus: number }[]>>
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
  class_name?: string
  is_active_item?: boolean
  component_items?: string[] | null
  description?: { desc?: string } | null
  properties?: Record<string, { value?: string | number; label?: string; postfix?: string; prefix?: string; disable_value?: string } | undefined> | null
  tooltip_sections?: { section_type?: string; section_attributes?: { loc_string?: string; properties?: string[]; elevated_properties?: string[] }[] }[] | null
}

/** Shop text to plain words: drops inline icons and markup, fills {s:Property} values. */
export function plainText(html: string, props: RawItem['properties'] = null): string {
  return html
    .replace(/<svg[\s\S]*?<\/svg>/g, '')
    .replace(/<br\s*\/?>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\{s:(\w+)\}/g, (_, k: string) => {
      const p = props?.[k]
      return p?.value !== undefined ? `${p.value}${p.postfix ?? ''}` : ''
    })
    .replace(/\{[^}]*\}/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function statLine(p: NonNullable<NonNullable<RawItem['properties']>[string]>): string | null {
  const v = String(p.value ?? '')
  if (!p.label || !v || v === '0' || v === p.disable_value) return null
  const pre = (p.prefix ?? '').replace('{s:sign}', v.startsWith('-') ? '' : '+')
  return `${pre}${v}${p.postfix ?? ''} ${p.label}`
}

function itemInfo(i: RawItem): ItemInfo[] {
  const out: ItemInfo[] = []
  for (const sec of i.tooltip_sections ?? []) {
    for (const a of sec.section_attributes ?? []) {
      const stats = [...(a.properties ?? []), ...(a.elevated_properties ?? [])]
        .map((k) => i.properties?.[k])
        .filter((p): p is NonNullable<typeof p> => !!p)
        .map(statLine)
        .filter((x): x is string => !!x)
      const text = a.loc_string ? plainText(a.loc_string, i.properties) : ''
      if (text || stats.length) out.push({ kind: sec.section_type ?? '', text, stats })
    }
  }
  if (!out.length && i.description?.desc) out.push({ kind: '', text: plainText(i.description.desc, i.properties), stats: [] })
  return out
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
  heroChanges: Map<number, HeroChange> // last patch whose notes name the hero
  patches: Patch[] // newest first
}

export interface HeroChange {
  t: number
  title: string
  link: string
  lines: string[] // the hero's lines from the patch notes
}

export interface Patch {
  title: string
  pub_date: string
  link: string
  content: string
}

/** Each hero's most recent patch-notes entry (only patches whose full notes are in the feed). */
function heroChanges(patches: Patch[], heroes: { id: number; name: string }[]): Map<number, HeroChange> {
  const out = new Map<number, HeroChange>()
  const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  const sorted = [...patches].sort((a, b) => Date.parse(b.pub_date) - Date.parse(a.pub_date))
  for (const p of sorted) {
    const lines = decode(p.content.replace(/<[^>]+>/g, '\n'))
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('-'))
    for (const h of heroes) {
      if (out.has(h.id)) continue
      const mine = lines.filter((l) => l.toLowerCase().startsWith(`- ${h.name.toLowerCase()}:`))
      if (mine.length) out.set(h.id, { t: Math.floor(Date.parse(p.pub_date) / 1000), title: p.title.trim(), link: p.link, lines: mine.map((l) => l.slice(2)) })
    }
  }
  return out
}

/** Start of "since this hero changed": the later of its last patch-notes entry and the last big update. */
export function heroSince(assets: Assets, heroId: number): { t: number; why: 'hero' | 'patch' } {
  const c = assets.heroChanges.get(heroId)
  return c && c.t > assets.lastPatch ? { t: c.t, why: 'hero' } : { t: assets.lastPatch, why: 'patch' }
}

export async function loadAssets(): Promise<Assets> {
  const [rh, ri, rr, days, patches] = await Promise.all([
    get<RawHero[]>('/v1/assets/heroes', { only_active: true }),
    get<RawItem[]>('/v1/assets/items'),
    get<RawRank[]>('/v1/assets/ranks'),
    get<string[]>('/v1/patches/big-days').catch(() => [] as string[]),
    get<Patch[]>('/v2/patches').catch(() => [] as Patch[]),
  ])
  const heroes = rh
    // only_active already drops unreleased heroes; new ones (Violet, Baba) stay flagged in_development while playable
    .filter((h) => h.player_selectable && !h.disabled)
    .map((h) => ({
      id: h.id,
      name: h.name,
      icon: h.images.icon_image_small_webp ?? h.images.icon_image_small ?? '',
      card: h.images.icon_hero_card_webp ?? h.images.icon_hero_card ?? '',
      background: h.images.background_image_webp ?? h.images.background_image ?? '',
      investments: {
        weapon: (h.cost_bonuses?.weapon ?? []).map((b) => ({ at: b.gold_threshold, bonus: b.bonus })),
        vitality: (h.cost_bonuses?.vitality ?? []).map((b) => ({ at: b.gold_threshold, bonus: b.bonus })),
        spirit: (h.cost_bonuses?.spirit ?? []).map((b) => ({ at: b.gold_threshold, bonus: b.bonus })),
      },
      color: h.colors?.ui ? `#${h.colors.ui.map((c) => c.toString(16).padStart(2, '0')).join('')}` : '#e0b25a',
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const idByClass = new Map(ri.map((i) => [i.class_name ?? '', i.id]))
  const items = ri
    .filter((i) => i.type === 'upgrade' && i.shopable && i.item_tier && !i.name.startsWith('upgrade_')) // seasonal event items have no name yet
    .map((i) => ({
      id: i.id,
      name: i.name,
      className: i.class_name ?? '',
      active: !!i.is_active_item,
      tier: i.item_tier ?? 0,
      slot: (i.item_slot_type ?? 'weapon') as Item['slot'],
      cost: i.cost ?? 0,
      icon: i.shop_image_webp ?? i.shop_image ?? i.image ?? '',
      components: (i.component_items ?? []).map((c) => idByClass.get(c) ?? 0).filter((x) => x),
      info: itemInfo(i),
    }))
  const abilities = ri
    .filter((i) => i.type === 'ability')
    .map((i) => ({ id: i.id, name: i.name, icon: i.image_webp ?? i.image ?? '', desc: i.description?.desc ? plainText(i.description.desc, i.properties) : '' }))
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
    heroChanges: heroChanges(patches, heroes),
    patches: [...patches].sort((a, b) => Date.parse(b.pub_date) - Date.parse(a.pub_date)),
  }
}

export type TimeWindow = '7d' | '14d' | '30d' | 'patch' | 'hero'
export type Mode = 'all' | 'ranked' | 'unranked'
export interface Filters {
  window: TimeWindow
  mode: Mode
  minTier: number // rank tiers 0-11; badge = tier * 10 + subrank
  maxTier: number
}
export const defaultFilters: Filters = { window: 'hero', mode: 'all', minTier: 8, maxTier: 11 } // Oracle+

const DAY = 86400
export function filterParams(f: Filters, assets: Assets, heroId = 0): Params {
  // Round to the start of the UTC day so identical filters hit the API's cache.
  const today = Math.floor(Date.now() / 1000 / DAY) * DAY
  const days = { '7d': 7, '14d': 14, '30d': 30 } as const
  const since = f.window === 'hero' && heroId ? heroSince(assets, heroId).t : f.window === 'patch' || f.window === 'hero' ? assets.lastPatch : 0
  // hero-change starts are kept exact; a start under 3 days ago would leave too few games, so it reaches back 3 days at least
  const min = since ? Math.min(Math.floor(since / DAY) * DAY, today - 3 * DAY) : today - days[f.window as '7d' | '14d' | '30d'] * DAY
  return {
    game_mode: 'normal',
    match_mode: f.mode === 'all' ? undefined : f.mode === 'ranked' ? 'Ranked' : 'Unranked',
    min_unix_timestamp: min,
    min_average_badge: f.minTier > 0 ? f.minTier * 10 + 1 : undefined,
    max_average_badge: f.maxTier < 11 ? f.maxTier * 10 + 6 : undefined,
  }
}

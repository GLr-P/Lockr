// A build shaped like Deadlock's in-game build: named categories (each optional or not, with a description) holding items
// with notes, plus an ability order. Saved per hero; converts to and from the in-game code (gameCode.ts).
import type { Assets, Hero } from '../data'
import type { CodeBuild } from './gameCode'

export interface BItem {
  id: number
  note?: string
  imbue?: number // ability it goes on
  sell?: number // in-game sell order, 100 = sell first
}
export interface BCat {
  key: string
  name: string
  desc: string
  optional: boolean
  phase: number // 0 lane, 1 early, 2 mid, 3 late: what the guide helps with for this category
  items: BItem[]
}
export interface Build {
  name: string
  desc: string
  cats: BCat[]
  abilities: number[] // ability id per point spent, in order
}

export const PHASE_NAMES = ['Lane', 'Early game', 'Mid game', 'Late game']
export const PHASE_RANGE = ['0–12 min', '12–20 min', '20–26 min', '26 min+']

let n = 0
export const newKey = () => `k${Date.now().toString(36)}${(n++).toString(36)}`

export const cat = (name: string, phase: number, optional = false, items: BItem[] = [], desc = ''): BCat => ({ key: newKey(), name, desc, optional, phase, items })

/** An empty build with the usual categories, ready to fill. */
export const emptyBuild = (hero: Hero): Build => ({
  name: `${hero.name} build`,
  desc: '',
  cats: [cat('Lane', 0), cat('Lane options', 0, true), cat('Early game', 1), cat('Mid game', 2), cat('Late game', 3), cat('Situational', 3, true)],
  abilities: [],
})

export const buildItems = (b: Build) => b.cats.flatMap((c) => c.items.map((i) => i.id))
/** Items bought in order: every non-optional category, top to bottom. */
export const mainItems = (b: Build) => b.cats.filter((c) => !c.optional).flatMap((c) => c.items.map((i) => i.id))

/* ---------- saving ---------- */

export const buildKey = (heroId: number) => `lockr:build:${heroId}`
interface OldSheet {
  parts: { name: string; main: number[]; options: number[]; situ?: number[]; id: string }[]
}
const PART_PHASE: Record<string, number> = { lane: 0, early: 1, mid: 2, late: 3, extra: 3 }
/** A build from the old sheet format (main / options / situational per section). */
export function fromSheet(s: OldSheet, hero: Hero): Build {
  const cats: BCat[] = []
  s.parts.forEach((p, i) => {
    const phase = PART_PHASE[p.id] ?? Math.min(3, i)
    if (p.main.length) cats.push(cat(p.name, phase, false, p.main.map((id) => ({ id }))))
    const opt = [...p.options, ...(p.situ ?? [])]
    if (opt.length) cats.push(cat(`${p.name} options`, phase, true, opt.map((id) => ({ id }))))
  })
  return { name: `${hero.name} build`, desc: '', cats, abilities: [] }
}
export function loadBuild(hero: Hero): Build | null {
  try {
    const b = JSON.parse(localStorage.getItem(buildKey(hero.id)) ?? 'null')
    if (b && Array.isArray(b.cats)) return b as Build
    const old = JSON.parse(localStorage.getItem(`lockr:sheet:${hero.id}`) ?? 'null')
    if (old && Array.isArray(old.parts)) return fromSheet(old, hero)
  } catch {
    /* unreadable */
  }
  return null
}
export const saveBuild = (heroId: number, b: Build | null) => (b ? localStorage.setItem(buildKey(heroId), JSON.stringify(b)) : localStorage.removeItem(buildKey(heroId)))

/* ---------- in-game code ---------- */

export const toCode = (b: Build, heroId: number): CodeBuild => ({
  heroId,
  name: b.name,
  desc: b.desc,
  categories: b.cats.map((c) => ({ name: c.name, desc: c.desc, optional: c.optional, items: c.items.map((i) => ({ id: i.id, note: i.note, imbue: i.imbue, sell: i.sell })) })),
  abilities: b.abilities,
})
const GAME_NAMES: Record<string, string> = {
  '#Citadel_HeroBuilds_EarlyGame': 'Early game',
  '#Citadel_HeroBuilds_MidGame': 'Mid game',
  '#Citadel_HeroBuilds_LateGame': 'Late game',
  '#Citadel_HeroBuilds_Situational': 'Situational',
}
export function fromCode(c: CodeBuild, assets: Assets): Build {
  const guess = (name: string, i: number, total: number) => {
    const t = name.toLowerCase()
    if (/lane|early|lan|start/.test(t)) return t.includes('early game') && i > 0 ? 1 : 0
    if (/mid/.test(t)) return 2
    if (/late|lux/.test(t)) return 3
    return Math.min(3, Math.floor((i / Math.max(1, total)) * 4))
  }
  return {
    name: c.name || 'Pasted build',
    desc: c.desc,
    cats: c.categories.map((x, i) => {
      const name = GAME_NAMES[x.name] ?? x.name
      return cat(name, guess(name, i, c.categories.length), x.optional, x.items.filter((it) => assets.itemById.has(it.id)).map((it) => ({ id: it.id, note: it.note, imbue: it.imbue, sell: it.sell })), x.desc)
    }),
    abilities: c.abilities.filter((id) => assets.abilityById.has(id)),
  }
}

/* ---------- editing ---------- */

/** Remove an item from wherever it is. */
export const withoutItem = (b: Build, id: number): Build => ({ ...b, cats: b.cats.map((c) => ({ ...c, items: c.items.filter((i) => i.id !== id) })) })
/** Put an item into a category at a position (moving it if it's already in the build, keeping its note). */
export function putItem(b: Build, id: number, catKey: string, at?: number): Build {
  const was = b.cats.flatMap((c) => c.items).find((i) => i.id === id)
  const from = b.cats.find((c) => c.items.some((i) => i.id === id))
  const fromIdx = from?.items.findIndex((i) => i.id === id) ?? -1
  const rest = withoutItem(b, id)
  return {
    ...rest,
    cats: rest.cats.map((c) => {
      if (c.key !== catKey) return c
      const items = [...c.items]
      let pos = at ?? items.length
      if (from?.key === catKey && fromIdx >= 0 && fromIdx < pos) pos-- // moving later inside the same category
      items.splice(Math.max(0, Math.min(pos, items.length)), 0, was ?? { id })
      return { ...c, items }
    }),
  }
}

// A build shaped like Deadlock's in-game build: named categories (each optional or not, with a description) holding items
// with notes, plus an ability order. Saved per hero; converts to and from the in-game code (gameCode.ts).
import type { Assets, Hero, Item } from '../data'
import type { CodeBuild } from './gameCode'
import type { OpeningPick } from './engine'
import { situWhy, SPIKE_AT, type Route, type SheetSteps, type SituPick } from './sheet'
import type { RatedSet } from './shared'

export interface BItem {
  id: number
  note?: string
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
  categories: b.cats.map((c) => ({ name: c.name, desc: c.desc, optional: c.optional, items: c.items.map((i) => ({ id: i.id, note: i.note })) })),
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
      return cat(name, guess(name, i, c.categories.length), x.optional, x.items.filter((it) => assets.itemById.has(it.id)).map((it) => ({ id: it.id, note: it.note })), x.desc)
    }),
    abilities: c.abilities.filter((id) => assets.abilityById.has(id)),
  }
}

/* ---------- editing ---------- */

const ORD = ['1st', '2nd', '3rd']

/** Remove an item from wherever it is. */
export const withoutItem = (b: Build, id: number): Build => ({ ...b, cats: b.cats.map((c) => ({ ...c, items: c.items.filter((i) => i.id !== id) })) })
/** Put an item into a category at a position (moving it if it's already in the build, keeping its note). */
export function putItem(b: Build, id: number, catKey: string, at?: number): Build {
  const note = b.cats.flatMap((c) => c.items).find((i) => i.id === id)?.note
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
      items.splice(Math.max(0, Math.min(pos, items.length)), 0, { id, note })
      return { ...c, items }
    }),
  }
}

/* ---------- the suggested build ---------- */

/** Notes for the main items: where a slot reaches its 4,800 spike, and which items upgrade into later ones. */
function spikeNotes(ids: number[], assets: Assets): Map<number, string> {
  const notes = new Map<number, string>()
  const invest: Record<Item['slot'], number> = { weapon: 0, vitality: 0, spirit: 0 }
  const label = { weapon: 'Gun', vitality: 'Vitality', spirit: 'Spirit' }
  const held: number[] = []
  const done = new Set<string>()
  for (const id of ids) {
    const it = assets.itemById.get(id)
    if (!it) continue
    for (const c of it.components)
      if (held.includes(c)) {
        held.splice(held.indexOf(c), 1)
        invest[assets.itemById.get(c)!.slot] -= assets.itemById.get(c)!.cost
      }
    const before = invest[it.slot]
    invest[it.slot] += it.cost
    held.push(id)
    if (before < SPIKE_AT && invest[it.slot] >= SPIKE_AT && !done.has(it.slot)) done.add(it.slot), notes.set(id, `${label[it.slot]} spike (${SPIKE_AT.toLocaleString()} souls)`)
  }
  return notes
}

export interface SuggestInput {
  hero: Hero
  assets: Assets
  rated: RatedSet
  steps: SheetSteps
  situ: SituPick[][]
  opening: OpeningPick[]
  routes: Route[][]
  abilities: number[]
}
/** The whole build filled in: main items per phase (lane opening first), options and situational picks, notes, ability order. */
export function suggestBuild(x: SuggestInput): Build {
  const { hero, assets, rated, steps, situ, opening, routes } = x
  const name = (id: number) => assets.itemById.get(id)?.name ?? '?'
  const mains = [steps.lane, steps.early, steps.mid, steps.late]
  const notes = spikeNotes(mains.flat(), assets)
  const used = new Set(mains.flat())
  const take = (id: number) => (used.has(id) || !assets.itemById.has(id) ? false : (used.add(id), true))

  const optional: { id: number; note: string }[][] = [[], [], [], []]
  // lane: the other opening choices, then other ways to each spike
  for (const p of opening)
    for (const c of p.choices.slice(1)) if (take(c.id)) optional[0].push({ id: c.id, note: `${ORD[p.pos - 1]} buy instead of ${name(p.choices[0].id)}` })
  const SLOT = { weapon: 'gun', spirit: 'spirit', vitality: 'vitality' }
  for (const rs of routes)
    for (const r of rs.slice(0, 3))
      for (const id of r.items) if (optional[0].length < 7 && take(id)) optional[0].push({ id, note: `${SLOT[r.slot]} spike route` })
  // each phase: the next best items, then situational answers
  for (let ph = 0; ph < 4; ph++) {
    const best = rated.items
      .filter((r) => r.phase === ph && r.matches >= 40 && r.points >= 55 && !used.has(r.item.id))
      .sort((a, b) => b.score - a.score)
      .slice(0, ph === 0 ? 2 : 4)
    for (const r of best) if (take(r.item.id)) optional[ph].push({ id: r.item.id, note: `good ${PHASE_NAMES[ph].toLowerCase()} pick (Score ${r.points})` })
    for (const s of situ[ph] ?? []) if (take(s.id)) optional[ph].push({ id: s.id, note: situWhy(assets.itemById.get(s.id)) || s.why })
  }

  const DESC = [
    'Start with the first items in order, then pick a spike to rush.',
    'Finish your power spike first.',
    'Core items for team fights.',
    'Big items to finish the build.',
  ]
  const cats: BCat[] = []
  for (let ph = 0; ph < 4; ph++) {
    cats.push(cat(PHASE_NAMES[ph], ph, false, mains[ph].map((id) => ({ id, note: notes.get(id) })), `${PHASE_RANGE[ph]}. ${DESC[ph]}`))
    if (optional[ph].length) cats.push(cat(`${PHASE_NAMES[ph]} options`, ph, true, optional[ph], 'Swap in when the game calls for it.'))
  }
  return { name: `${hero.name} (Lockr suggested)`, desc: 'Suggested by Lockr from recent Oracle+ games.', cats, abilities: x.abilities }
}

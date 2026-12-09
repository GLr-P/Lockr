// The build sheet: a full build in the order of the game, like Deadlock's own build page. Lane items, the cheapest best way
// to the big 4,800-soul investment spike, core items for mid and late game, then situational groups (counters, anti-heal,
// cleanse, defence, escape, utility, support). Everything is worked out from the rated items (helper/shared.ts).
import type { Assets, Hero, Item } from '../data'
import { SUPPORT_ITEMS } from '../helperData'
import type { Rated, RatedSet } from './shared'

export const SLOTS = 12
export const SPIKE_AT = 4800 // every hero's big investment jump
type Slot = Item['slot']

/* ---------- souls → minutes ---------- */

/** Minute a player reaches a soul total, fitted from when items are bought (souls at buy vs buy time). */
export interface Clock {
  minuteAt: (souls: number) => number
  soulsAt: (minute: number) => number
}
export function fitClock(rated: RatedSet, buyTime: Map<number, number>): Clock {
  // one anchor per phase: average souls at buy and average buy minute of its items (weighted by games)
  const anchors: [number, number][] = [[0, 0]]
  for (let c = 0; c < 4; c++) {
    const pts = rated.items.filter((r) => r.phase === c && r.soulsAtBuy > 0 && (buyTime.get(r.item.id) ?? 0) > 0)
    const W = pts.reduce((s, r) => s + r.matches, 0)
    if (!W) continue
    const x = pts.reduce((s, r) => s + r.matches * r.soulsAtBuy, 0) / W
    const y = pts.reduce((s, r) => s + r.matches * buyTime.get(r.item.id)!, 0) / W / 60
    const [px, py] = anchors[anchors.length - 1]
    if (x > px && y > py) anchors.push([x, y])
  }
  if (anchors.length < 3) anchors.splice(1, anchors.length, [15000, 10], [45000, 35]) // fallback: about 1,200-1,500 souls a minute
  const interp = (v: number, from: 0 | 1) => {
    const to = from === 0 ? 1 : 0
    let i = 1
    while (i < anchors.length - 1 && anchors[i][from] < v) i++
    const [p, q] = [anchors[i - 1], anchors[i]]
    return Math.max(0, p[to] + ((v - p[from]) * (q[to] - p[to])) / (q[from] - p[from]))
  }
  return { minuteAt: (souls) => interp(souls, 0), soulsAt: (minute) => interp(minute, 1) }
}

/* ---------- ownership: upgrades, sells, investment ---------- */

export interface Owned {
  id: number
  consumedBy?: number // upgraded into this later item (its souls carry over)
  sold?: boolean // sold to make room (over 12 slots)
}

/** Walks the build in buy order: which items get upgraded into later ones, and which to sell to stay within 12 slots. */
/** `value` breaks ties between equally cheap items: the lower-rated one is sold. */
export function ownership(order: number[], assets: Assets, value: (id: number) => number = () => 0): Owned[] {
  const out: Owned[] = order.map((id) => ({ id }))
  for (let i = 0; i < out.length; i++) {
    const it = assets.itemById.get(out[i].id)
    if (!it) continue
    for (const c of it.components) {
      const j = out.findIndex((o, k) => k < i && o.id === c && !o.consumedBy)
      if (j >= 0) out[j].consumedBy = it.id
    }
  }
  // over 12 slots: sell the cheapest early items that don't upgrade into anything
  const held = () => out.filter((o) => !o.consumedBy && !o.sold)
  while (held().length > SLOTS) {
    const cheap = held()
      .slice(0, -4) // never the last few bought
      .sort((x, y) => (assets.itemById.get(x.id)?.cost ?? 0) - (assets.itemById.get(y.id)?.cost ?? 0) || value(x.id) - value(y.id))[0]
    if (!cheap) break
    cheap.sold = true
  }
  return out
}

/** Souls per slot in the items still held (upgraded items count once, at their full cost). */
export function investment(owned: Owned[], assets: Assets, upTo = owned.length): Record<Slot, number> {
  const out: Record<Slot, number> = { weapon: 0, vitality: 0, spirit: 0 }
  const order = owned.slice(0, upTo)
  for (const o of order) {
    const it = assets.itemById.get(o.id)
    if (!it) continue
    const upgradedHere = o.consumedBy && order.some((x) => x.id === o.consumedBy)
    if (upgradedHere || o.sold) continue
    out[it.slot] += it.cost
  }
  return out
}

/** Souls actually paid for an item: its cost minus components already held. */
export function paid(id: number, before: number[], assets: Assets): number {
  const it = assets.itemById.get(id)
  if (!it) return 0
  return it.cost - it.components.filter((c) => before.includes(c)).reduce((s, c) => s + (assets.itemById.get(c)?.cost ?? 0), 0)
}

/* ---------- auto build ---------- */

export interface SheetSteps {
  lane: number[]
  mid: number[]
  late: number[]
}

export interface SpikePlan {
  slot: Slot
  items: number[] // the set that reaches 4,800 in that slot
  cost: number
  bonus: number
  why: string
}

const MIN_PICK = { ranks: 0.05, few: 0.1 }

/** The suggested build: lane within its soul budget (spike items first), mid core, late core. */
export function autoBuild(rated: RatedSet, assets: Assets, hero: Hero, clock: Clock, fewPlayers: boolean, endSouls: number): { steps: SheetSteps; spike: SpikePlan | null } {
  const minPick = fewPlayers ? MIN_PICK.few : MIN_PICK.ranks
  const ok = (r: Rated) => r.pick >= minPick && r.item.tier <= 5
  const byScore = (a: Rated, b: Rated) => b.score - a.score
  const used = new Set<number>()

  // late and mid core first: lane components of these aren't wasted
  const late = rated.items.filter((r) => r.phase === 3 && ok(r)).sort(byScore).slice(0, 4)
  late.forEach((r) => used.add(r.item.id))
  const mid = rated.items
    .filter((r) => (r.phase === 1 || r.phase === 2) && ok(r) && !used.has(r.item.id))
    .sort(byScore)
    .slice(0, 7)
  mid.forEach((r) => used.add(r.item.id))
  const later = [...mid, ...late]
  const feeds = (id: number) => later.some((r) => r.item.components.includes(id))

  const spike = spikePlan(rated, assets, hero, minPick, feeds, later)

  // lane: spike items bought in lane, then the best lane items while souls last
  const laneBudget = clock.soulsAt(9)
  const lane: Rated[] = []
  let spent = 0
  const tryAdd = (r: Rated, force = false) => {
    if (lane.includes(r) || used.has(r.item.id)) return
    if (!force && spent + r.item.cost > laneBudget) return
    lane.push(r)
    spent += r.item.cost
  }
  for (const id of spike?.items ?? []) {
    const r = rated.byId.get(id)
    if (r && r.phase === 0) tryAdd(r, true)
  }
  rated.items
    .filter((r) => r.phase === 0 && ok(r))
    .sort((a, b) => b.score + (feeds(b.item.id) ? 0.3 : 0) - (a.score + (feeds(a.item.id) ? 0.3 : 0)))
    .forEach((r) => tryAdd(r))
  lane.forEach((r) => used.add(r.item.id))

  // spike items past lane go first in mid game
  const spikeMid = (spike?.items ?? []).map((id) => rated.byId.get(id)).filter((r): r is Rated => !!r && !lane.includes(r))
  const midOrder = [...spikeMid, ...mid.filter((r) => !spikeMid.includes(r)).sort((a, b) => a.soulsAtBuy - b.soulsAtBuy)]
  // a mid item never comes before its own components
  const byBuy = (list: Rated[]) => list.sort((a, b) => a.soulsAtBuy - b.soulsAtBuy).map((r) => r.item.id)
  // late items only while the whole build fits in the souls an average game ends with
  const all = [...lane, ...midOrder, ...late]
  const cost = (list: Rated[]) => list.reduce((s, r) => s + r.item.cost, 0) - list.reduce((s, r) => s + r.item.components.filter((c) => list.some((o) => o.item.id === c)).reduce((t, c) => t + (assets.itemById.get(c)?.cost ?? 0), 0), 0)
  while (endSouls > 0 && late.length > 1 && cost(all) > endSouls) {
    const worst = late.reduce((a, b) => (b.score < a.score ? b : a))
    late.splice(late.indexOf(worst), 1)
    all.splice(all.indexOf(worst), 1)
  }
  return {
    steps: {
      lane: byBuy(lane),
      mid: [...new Set(midOrder.map((r) => r.item.id))],
      late: byBuy(late.filter((r) => !spikeMid.includes(r))),
    },
    spike,
  }
}

/**
 * The best way to the 4,800-soul spike in the hero's main slot: every set of up to 6 good lane/early items in that slot is
 * tried (an upgrade and its component count once). Sets that land within 800 souls of the cheapest are compared by score,
 * with a bonus for items that later upgrade into core items (no souls lost).
 */
function spikePlan(rated: RatedSet, assets: Assets, hero: Hero, minPick: number, feeds: (id: number) => boolean, later: Rated[]): SpikePlan | null {
  // main slot: where the core build puts its souls
  const souls: Record<Slot, number> = { weapon: 0, vitality: 0, spirit: 0 }
  for (const r of rated.phases.flatMap((p) => p.core)) souls[r.item.slot] += r.item.cost * Math.max(0.2, r.pick)
  const slot = (Object.keys(souls) as Slot[]).sort((a, b) => souls[b] - souls[a])[0]
  const tier = hero.investments[slot].find((t) => t.at === SPIKE_AT) ?? hero.investments[slot].find((t) => t.at >= SPIKE_AT)
  if (!tier) return null

  const pool = rated.items
    .filter((r) => r.item.slot === slot && r.phase <= 1 && r.pick >= minPick / 2)
    .concat(later.filter((r) => r.item.slot === slot && r.item.cost <= SPIKE_AT && r.phase <= 2))
    .filter((r, i, a) => a.indexOf(r) === i)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
  if (!pool.length) return null

  let best: { set: Rated[]; cost: number; value: number } | null = null
  const sets: { set: Rated[]; cost: number; value: number }[] = []
  const n = pool.length
  for (let mask = 1; mask < 1 << n; mask++) {
    const set: Rated[] = []
    for (let i = 0; i < n; i++) if (mask & (1 << i)) set.push(pool[i])
    if (set.length > 6) continue
    // an item and its own component: the component is part of the upgrade, so drop the component's cost
    const cost = set.reduce((s, r) => s + (set.some((o) => o.item.components.includes(r.item.id)) ? 0 : r.item.cost), 0)
    if (cost < SPIKE_AT) continue
    const value = set.reduce((s, r) => s + r.score + (feeds(r.item.id) ? 0.3 : 0), 0) / set.length
    sets.push({ set, cost, value })
  }
  if (!sets.length) return null
  const cheapest = Math.min(...sets.map((s) => s.cost))
  for (const s of sets) if (s.cost <= cheapest + 800 && (!best || s.value > best.value || (s.value === best.value && s.cost < best.cost))) best = s
  if (!best) return null
  const items = best.set.sort((a, b) => a.item.cost - b.item.cost || a.soulsAtBuy - b.soulsAtBuy).map((r) => r.item.id)
  // components before their upgrades
  items.sort((a, b) => (assets.itemById.get(b)?.components.includes(a) ? -1 : assets.itemById.get(a)?.components.includes(b) ? 1 : 0))
  const label = { weapon: 'Weapon', vitality: 'Vitality', spirit: 'Spirit' }[slot]
  return {
    slot,
    items,
    cost: best.cost,
    bonus: tier.bonus,
    why: `${label} is where this build puts most of its souls, so the ${SPIKE_AT.toLocaleString()} spike there pays off most. Of every way to reach it with good items, this is among the cheapest (${best.cost.toLocaleString()} souls) and rates best.`,
  }
}

/* ---------- situational groups ---------- */

export interface Group {
  id: string
  label: string
  hint: string
  items: { item: Item; r?: Rated }[]
}

const GROUPS: { id: string; label: string; hint: string; classes: string[] }[] = [
  { id: 'antiheal', label: 'Anti-heal', hint: 'Against heroes or teams that heal or lifesteal a lot', classes: ['upgrade_healbane', 'upgrade_toxic_bullets'] },
  {
    id: 'cleanse',
    label: 'Cleanse and anti-stun',
    hint: 'Against stuns, silences, slows and roots',
    classes: ['upgrade_debuff_reducer', 'upgrade_reduce_debuff_duration', 'upgrade_unstoppable', 'upgrade_auto_cleanse', 'upgrade_spellbreaker'],
  },
  {
    id: 'vsgun',
    label: 'Against gun damage',
    hint: 'When most of the enemy damage is bullets',
    classes: ['upgrade_regenerating_bullet_shield', 'upgrade_weapon_shielding', 'upgrade_improved_bullet_armor', 'upgrade_metal_skin', 'upgrade_deflecting_armor'],
  },
  {
    id: 'vsspirit',
    label: 'Against spirit damage',
    hint: 'When most of the enemy damage is abilities',
    classes: ['upgrade_spirit_bubble', 'upgrade_tech_purge', 'upgrade_counterspell', 'upgrade_absorbing_armor'],
  },
  {
    id: 'escape',
    label: 'Escape and mobility',
    hint: 'When you get caught or need to reach fights',
    classes: ['upgrade_warp_stone', 'upgrade_rocket_booster', 'upgrade_magic_carpet', 'upgrade_self_bubble', 'upgrade_cloaking_device_active', 'upgrade_phantom_strike'],
  },
  { id: 'support', label: 'Support', hint: 'Healing and protecting teammates', classes: SUPPORT_ITEMS },
]

/** Situational items: counters for the picked enemies, the fixed groups above, and the best other active items. */
export function situational(rated: RatedSet, assets: Assets, inBuild: Set<number>, enemies: number[]): Group[] {
  const withStats = (it: Item) => ({ item: it, r: rated.byId.get(it.id) })
  const order = (a: { r?: Rated }, b: { r?: Rated }) => (b.r ? b.r.score : -9) - (a.r ? a.r.score : -9)
  const out: Group[] = []
  if (enemies.length)
    out.push({
      id: 'counters',
      label: 'Counters for this enemy team',
      hint: 'Items that do better than usual against the heroes you picked',
      items: rated.counters.filter((r) => !inBuild.has(r.item.id)).slice(0, 5).map((r) => ({ item: r.item, r })),
    })
  const grouped = new Set<string>()
  for (const g of GROUPS) {
    g.classes.forEach((c) => grouped.add(c))
    const items = assets.items.filter((i) => g.classes.includes(i.className) && !inBuild.has(i.id)).map(withStats).sort(order).slice(0, 4)
    if (items.length) out.push({ id: g.id, label: g.label, hint: g.hint, items })
  }
  const utility = rated.items
    .filter((r) => r.item.active && !grouped.has(r.item.className) && !inBuild.has(r.item.id) && r.pick >= 0.03)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((r) => ({ item: r.item, r }))
  if (utility.length) out.splice(enemies.length ? 1 : 0, 0, { id: 'utility', label: 'Utility actives', hint: 'Active items players on this hero win with', items: utility })
  return out
}

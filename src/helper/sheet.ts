// The build sheet: a full build in the order of the game, like Deadlock's own build page. Lane items, the cheapest best way
// to the big 4,800-soul investment spike, core items for mid and late game, then situational groups (counters, anti-heal,
// cleanse, defence, escape, utility, support). Everything is worked out from the rated items (helper/shared.ts).
import type { Assets, Hero, Item } from '../data'
import { SUPPORT_ITEMS } from '../helperData'
import { MIN_GAMES, type Rated, type RatedSet } from './shared'
import { phaseOfSouls, type Clock } from './engine'
export type { Clock }

export const SLOTS = 12
export const SPIKE_AT = 4800 // every hero's big investment jump
type Slot = Item['slot']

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
  early: number[]
  mid: number[]
  late: number[]
}

export interface SpikePlan {
  slot: Slot
  items: number[] // what to buy to reach 4,800 in that slot (on top of what's owned)
  have: number // souls already in that slot before these
  cost: number // souls these cost (components already owned are free)
  minute: number // when an average Oracle+ player has the souls for it
  bonus: number
  value: number // average rating of the items
  why: string
}

const SLOT_LABEL: Record<Slot, string> = { weapon: 'Weapon', vitality: 'Vitality', spirit: 'Spirit' }
const SLOT_NAMES: Slot[] = ['weapon', 'vitality', 'spirit']

/** Souls each slot holds after buying these items in order (upgrades replace their components). */
export function slotSouls(ids: number[], assets: Assets): Record<Slot, number> {
  return investment(ownership(ids, assets), assets)
}

/** Souls spent on a list bought in order (components already held make an upgrade cheaper). */
export function spent(ids: number[], assets: Assets, before: number[] = []): number {
  const held = [...before]
  let s = 0
  for (const id of ids) {
    s += paid(id, held, assets)
    held.push(id)
  }
  return s
}

/**
 * Fastest good way to the 4,800 spike in one slot from what is already owned: every set of up to 4 good items (phase
 * up to mid game) that gets the slot there is tried. Sets within 800 souls of the cheapest compete on rating.
 */
export function spikeFor(slot: Slot, owned: number[], rated: RatedSet, assets: Assets, hero: Hero, clock: Clock, minN: number, feeds: (id: number) => boolean = () => false): SpikePlan | null {
  const tier = hero.investments[slot].find((t) => t.at === SPIKE_AT) ?? hero.investments[slot].find((t) => t.at >= SPIKE_AT)
  if (!tier) return null
  const have = slotSouls(owned, assets)[slot]
  const ownedCost = spent(owned, assets)
  if (have >= SPIKE_AT) return null
  const pool = rated.items
    .filter((r) => r.item.slot === slot && r.phase <= 2 && r.item.tier <= 3 && r.matches >= minN && !owned.includes(r.item.id))
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
  const sets: { set: Rated[]; cost: number; value: number }[] = []
  const n = pool.length
  for (let mask = 1; mask < 1 << n; mask++) {
    const set: Rated[] = []
    for (let i = 0; i < n && set.length <= 4; i++) if (mask & (1 << i)) set.push(pool[i])
    if (set.length > 4) continue
    const ids = set.sort((a, b) => a.item.cost - b.item.cost).map((r) => r.item.id)
    if (slotSouls([...owned, ...ids], assets)[slot] < SPIKE_AT) continue
    const cost = spent(ids, assets, owned)
    const value = set.reduce((s, r) => s + r.score + (feeds(r.item.id) ? 0.2 : 0), 0) / set.length
    sets.push({ set, cost, value })
  }
  if (!sets.length) return null
  const cheapest = Math.min(...sets.map((s) => s.cost))
  const best = sets.filter((s) => s.cost <= cheapest + 800).sort((a, b) => b.value - a.value || a.cost - b.cost)[0]
  const items = best.set.map((r) => r.item.id)
  items.sort((a, b) => (assets.itemById.get(b)?.components.includes(a) ? -1 : assets.itemById.get(a)?.components.includes(b) ? 1 : 0))
  const minute = clock.minuteAt(ownedCost + best.cost)
  const ownedNote = have ? ` You already have ${have.toLocaleString()} souls in ${SLOT_LABEL[slot].toLowerCase()} items, so only ${best.cost.toLocaleString()} more are needed.` : ''
  return {
    slot,
    items,
    have,
    cost: best.cost,
    minute,
    bonus: tier.bonus,
    value: best.value,
    why: `The cheapest strong way to ${SPIKE_AT.toLocaleString()} souls in ${SLOT_LABEL[slot].toLowerCase()} items.${ownedNote} An average Oracle+ player has the souls at about ${Math.round(minute)} min.`,
  }
}

/** Every slot's spike from what's owned, best first: earlier spikes and better items win; the build's main slot gets a nudge. */
export function spikeOptions(owned: number[], mainSlot: Slot | null, rated: RatedSet, assets: Assets, hero: Hero, clock: Clock, minN: number, feeds?: (id: number) => boolean): SpikePlan[] {
  const plans = SLOT_NAMES.map((s) => spikeFor(s, owned, rated, assets, hero, clock, minN, feeds)).filter((p): p is SpikePlan => !!p)
  const first = Math.min(...plans.map((p) => p.minute))
  const rank = (p: SpikePlan) => p.value - 0.06 * (p.minute - first) + (p.slot === mainSlot ? 0.25 : 0)
  return plans.sort((a, b) => rank(b) - rank(a))
}

/** The slot the build's core puts most of its souls in. */
export function mainSlotOf(ids: number[], assets: Assets): Slot {
  const souls: Record<Slot, number> = { weapon: 0, vitality: 0, spirit: 0 }
  for (const id of ids) {
    const it = assets.itemById.get(id)
    if (it) souls[it.slot] += it.cost
  }
  return SLOT_NAMES.sort((a, b) => souls[b] - souls[a])[0]
}

/**
 * The suggested build. Each phase is filled with its best-rated items (rating, not popularity) up to the souls an average
 * Oracle+ player earns in that phase (soul clock), lane items that upgrade into later core count extra, and the fastest
 * good spike (from what the lane already owns) goes first in the next phase. Late game fills the build to 12 slots.
 */
export function autoBuild(rated: RatedSet, assets: Assets, hero: Hero, clock: Clock, fewPlayers: boolean): { steps: SheetSteps; spike: SpikePlan | null; spikes: SpikePlan[] } {
  const minN = fewPlayers ? MIN_GAMES.few : MIN_GAMES.ranks
  const ok = (r: Rated) => r.matches >= minN && r.item.tier <= 4
  const byScore = (a: Rated, b: Rated) => b.score - a.score
  const ends = [...clock.phaseSouls] // souls at the end of lane, early, mid
  const budget = [ends[0], ends[1] - ends[0], ends[2] - ends[1]]

  // late core first, so lane/early components of it get a bonus (their souls aren't lost)
  const lateCore = rated.items.filter((r) => r.phase === 3 && ok(r)).sort(byScore).slice(0, 6)
  const midCore = rated.items.filter((r) => r.phase === 2 && ok(r)).sort(byScore).slice(0, 6)
  const feeds = (id: number) => [...lateCore, ...midCore].some((r) => r.item.components.includes(id))
  const mainSlot = mainSlotOf([...midCore, ...lateCore].map((r) => r.item.id), assets)

  const build: number[] = []
  const fill = (phase: number, cap: number, first: number[] = [], maxItems = 8) => {
    const out: number[] = []
    let s = 0
    for (const id of first) {
      if (build.includes(id)) continue
      s += paid(id, build, assets)
      build.push(id)
      out.push(id)
    }
    const pool = rated.items
      .filter((r) => r.phase === phase && ok(r) && !build.includes(r.item.id))
      .sort((a, b) => b.score + (feeds(b.item.id) ? 0.2 : 0) - (a.score + (feeds(a.item.id) ? 0.2 : 0)))
    for (const r of pool) {
      if (out.length >= maxItems) break
      const c = paid(r.item.id, build, assets)
      if (s + c > cap) continue
      s += c
      build.push(r.item.id)
      out.push(r.item.id)
    }
    return out
  }

  const lane = fill(0, budget[0], [], 6)
  const spikes = spikeOptions(lane, mainSlot, rated, assets, hero, clock, minN, feeds)
  const spike = spikes[0] ?? null
  const early = fill(1, budget[1], spike?.items ?? [])
  const mid = fill(2, budget[2])
  // late: best late items until 12 slots are held at the end
  const late: number[] = []
  for (const r of rated.items.filter((r) => r.phase === 3 && ok(r)).sort(byScore)) {
    const held = ownership([...build, r.item.id], assets).filter((o) => !o.consumedBy && !o.sold).length
    if (late.length >= 5 || (held > SLOTS && late.length >= 2)) break
    build.push(r.item.id)
    late.push(r.item.id)
  }
  const inOrder = (ids: number[]) => [...ids].sort((a, b) => (rated.byId.get(a)?.soulsAtBuy ?? 0) - (rated.byId.get(b)?.soulsAtBuy ?? 0))
  // a phase's own items in the order players buy them; spike items stay first
  const sp = new Set(spike?.items ?? [])
  return {
    steps: { lane: inOrder(lane), early: [...early.filter((id) => sp.has(id)), ...inOrder(early.filter((id) => !sp.has(id)))], mid: inOrder(mid), late: inOrder(late) },
    spike,
    spikes,
  }
}

/* ---------- what to buy next ---------- */

export interface NextPath {
  id: string
  label: string
  hint: string
  items: number[]
  cost: number
  minute: number
  spike?: SpikePlan
}

const ROAM = ['upgrade_sprint_booster', 'upgrade_cardio_calibrator', 'upgrade_fleetfoot_boots', 'upgrade_improved_stamina', 'upgrade_superior_stamina', 'upgrade_warp_stone', 'upgrade_rocket_booster', 'upgrade_magic_carpet', 'upgrade_kinetic_sash', 'upgrade_veil_walker']
const SUSTAIN = ['upgrade_health_stimpak', 'upgrade_endurance', 'upgrade_medic_bullets', 'upgrade_vampire', 'upgrade_health_stealing_magic', 'upgrade_healing_booster', 'upgrade_damage_recycler', 'upgrade_mystic_regeneration', 'upgrade_resonant_healing', 'upgrade_healbuff', 'upgrade_siphon_bullets', 'upgrade_lifestrike_gauntlets', 'upgrade_spirit_snatch', 'upgrade_health', 'upgrade_chonky']
const SAFETY = ['upgrade_regenerating_bullet_shield', 'upgrade_spirit_bubble', 'upgrade_weapon_shielding', 'upgrade_vex_barrier', 'upgrade_debuff_reducer', 'upgrade_return_fire', 'upgrade_improved_bullet_armor', 'upgrade_tech_purge', 'upgrade_reduce_debuff_duration', 'upgrade_counterspell', 'upgrade_auto_cleanse', 'upgrade_unstoppable', 'upgrade_self_bubble', 'upgrade_absorbing_armor', 'upgrade_deflecting_armor', 'upgrade_spellbreaker']

/**
 * From the items you have: each slot's spike (what to add and when you'd have the souls), and the best 1-2 items for
 * roaming, sustain and safety that fit in the next few minutes of souls.
 */
export function nextPaths(owned: number[], rated: RatedSet, assets: Assets, hero: Hero, clock: Clock, fewPlayers: boolean): NextPath[] {
  const minN = fewPlayers ? MIN_GAMES.few : MIN_GAMES.ranks
  const ownedCost = spent(owned, assets)
  const now = clock.minuteAt(ownedCost)
  const out: NextPath[] = spikeOptions(owned, mainSlotOf(owned, assets), rated, assets, hero, clock, minN).map((p) => ({
    id: `spike-${p.slot}`,
    label: `${SLOT_LABEL[p.slot]} spike`,
    hint: `${SLOT_LABEL[p.slot]} items to ${SPIKE_AT.toLocaleString()} souls (+${p.bonus}${p.slot === 'weapon' ? '% weapon damage' : p.slot === 'vitality' ? '% base health' : ' spirit power'} in total)`,
    items: p.items,
    cost: p.cost,
    minute: p.minute,
    spike: p,
  }))
  // a utility goal: the best 2 items of that kind that fit about 8 minutes of souls from now
  const room = clock.soulsAt(now + 8) - ownedCost
  const goal = (id: string, label: string, hint: string, classes: string[]) => {
    const pool = rated.items
      .filter((r) => classes.includes(r.item.className) && !owned.includes(r.item.id) && r.matches >= minN && r.phase <= phaseOfSouls(clock, ownedCost + 3200))
      .sort((a, b) => b.score - a.score)
    const items: number[] = []
    let cost = 0
    for (const r of pool) {
      const c = paid(r.item.id, [...owned, ...items], assets)
      if (cost + c > room || items.length >= 2) continue
      items.push(r.item.id)
      cost += c
    }
    if (items.length) out.push({ id, label, hint, items, cost, minute: clock.minuteAt(ownedCost + cost) })
  }
  goal('roam', 'Roam', 'Move faster between lanes and fights', ROAM)
  goal('sustain', 'Sustain', 'Heal more, stay in lane or fights longer', SUSTAIN)
  goal('safety', 'Safety', 'Survive burst, crowd control and focus fire', SAFETY)
  return out
}

/* ---------- situational options for each phase ---------- */

export interface SituPick {
  id: number
  why: string
}
const SITU: { why: string; classes: string[] }[] = [
  { why: 'vs gun', classes: ['upgrade_regenerating_bullet_shield', 'upgrade_weapon_shielding', 'upgrade_improved_bullet_armor', 'upgrade_return_fire', 'upgrade_deflecting_armor', 'upgrade_metal_skin'] },
  { why: 'vs spirit', classes: ['upgrade_spirit_bubble', 'upgrade_tech_purge', 'upgrade_counterspell', 'upgrade_absorbing_armor'] },
  { why: 'sustain', classes: SUSTAIN },
  { why: 'anti-heal', classes: ['upgrade_healbane', 'upgrade_toxic_bullets', 'upgrade_inhibitor'] },
  { why: 'cleanse', classes: ['upgrade_debuff_reducer', 'upgrade_reduce_debuff_duration', 'upgrade_unstoppable', 'upgrade_auto_cleanse', 'upgrade_spellbreaker'] },
  { why: 'escape', classes: ['upgrade_warp_stone', 'upgrade_rocket_booster', 'upgrade_magic_carpet', 'upgrade_self_bubble', 'upgrade_cloaking_device_active', 'upgrade_phantom_strike', 'upgrade_sprint_booster', 'upgrade_cardio_calibrator'] },
]
/** Why an item is a situational pick ("vs gun", "sustain"…). */
export const situWhy = (it?: Item) => (it && SITU.find((g) => g.classes.includes(it.className))?.why) || 'situational'

const SITU_TIERS = [
  [1, 2],
  [1, 2, 3],
  [2, 3, 4],
  [3, 4],
] // item tiers that make sense to buy in each phase

/** For each phase: the best answer of each kind that fits that stage (e.g. Battle Vest vs gun in lane), not already in the build. */
export function situationalByPhase(rated: RatedSet, assets: Assets, taken: Set<number>): SituPick[][] {
  const used = new Set(taken)
  return SITU_TIERS.map((tiers) => {
    const out: SituPick[] = []
    for (const g of SITU) {
      const best = assets.items
        .filter((i) => g.classes.includes(i.className) && tiers.includes(i.tier) && !used.has(i.id))
        .map((i) => ({ i, r: rated.byId.get(i.id) }))
        .filter((x) => x.r && x.r.points >= 40) // only answers that actually do well on this hero
        .sort((a, b) => (b.r ? b.r.score : -9) - (a.r ? a.r.score : -9))[0]
      if (!best) continue
      used.add(best.i.id)
      out.push({ id: best.i.id, why: g.why })
    }
    return out
  })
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

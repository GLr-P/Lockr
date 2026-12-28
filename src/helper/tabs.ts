// Turns a plan (planner.ts) into an in-game build that explains itself: main tabs named after what they do and when
// ("Best in Lane: Gun Pressure", "Core Spirit Spikes"), then blue optional tabs by problem ("Vs Guns", "Vs Healing"...),
// a note on every item, the ability each imbued item goes on, and the game's own sell order.
import type { Assets, Hero, Item } from '../data'
import { cat, type BCat, type BItem, type Build } from './build'
import type { Clock, StyleId } from './engine'
import { guideOf, type Job } from './itemGuide'
import { PLAN_SLOTS, type Option, type Plan, type PlanItem } from './planner'
import { ownership, paid, SPIKE_AT } from './sheet'

const NOTE_MAX = 150 // notes in popular in-game builds go up to about 200 characters
type Damage = 'gun' | 'spirit' | 'melee'
const DAMAGE: Damage[] = ['gun', 'spirit', 'melee']
const LANE_NAME: Record<Damage, string> = { gun: 'Gun Pressure', spirit: 'Spirit Poke', melee: 'Brawl' }
const CORE_NAME: Record<Damage, string> = { gun: 'Gun', spirit: 'Spirit', melee: 'Melee' }
const SPIKE_NAME: Record<Item['slot'], string> = { weapon: 'GUN SPIKE', spirit: 'SPIRIT SPIKE', vitality: 'VITALITY SPIKE' }
const SPIKE_UNIT: Record<Item['slot'], string> = { weapon: '% gun damage', spirit: ' spirit power', vitality: '% health' }

/** What a set of items mostly does, by souls (the two biggest when they're close). */
function theme(ids: number[], assets: Assets, style: string, least: number): Damage[] {
  const w: Record<Damage, number> = { gun: 0, spirit: 0, melee: 0 }
  for (const id of ids) {
    const it = assets.itemById.get(id)
    const d = guideOf(it).jobs.filter((j): j is Damage => (DAMAGE as Job[]).includes(j))
    // the first job counts most: Close Quarters is a gun item that also suits punching
    d.forEach((j, i) => (w[j] += (it?.cost ?? 0) / (i + 1)))
  }
  const total = ids.reduce((s, id) => s + (assets.itemById.get(id)?.cost ?? 0), 0)
  if (Math.max(...DAMAGE.map((d) => w[d])) < total * least) return [] // mostly armor and speed: don't call it a damage tab
  if (style === 'gun' || style === 'spirit' || style === 'melee') w[style] *= style === 'melee' ? 2.5 : 1.5 // what the build is about wins near-ties
  const sorted = [...DAMAGE].sort((a, b) => w[b] - w[a])
  if (!w[sorted[0]]) return []
  return w[sorted[1]] >= w[sorted[0]] * 0.7 ? sorted.slice(0, 2) : [sorted[0]]
}

export interface TabsInput {
  hero: Hero
  assets: Assets
  plan: Plan
  clock: Clock
  style: Exclude<StyleId, 'any'> | 'any'
  styleLabel: string
  abilities: number[]
  /** items that do well against the picked enemies, best first, with the heroes they're good against */
  counters?: { id: number; vs: string[] }[]
  source: string // "Oracle+ games"
}

const cut = (parts: string[]) => {
  let s = ''
  for (const p of parts.filter(Boolean)) {
    const next = s ? `${s} · ${p}` : p
    if (next.length > NOTE_MAX) break
    s = next
  }
  return s
}

export function buildFromPlan(x: TabsInput): Build {
  const { hero, assets, plan, clock } = x
  const item = (id: number) => assets.itemById.get(id)!
  const name = (id: number) => assets.itemById.get(id)?.name ?? '?'
  const order = plan.phases.flat()
  const ids = order.map((i) => i.id)
  const owned = ownership(ids, assets)
  const tooMany = owned.filter((o) => !o.consumedBy).length - PLAN_SLOTS
  const sellAt = new Map(plan.sell.map((id, i) => [id, 100 - i]))

  // notes for the main path: order, when, what for, and what it completes
  const notes = new Map<number, string>()
  const bought: number[] = []
  let souls = 0
  const invest: Record<Item['slot'], number> = { weapon: 0, vitality: 0, spirit: 0 }
  const spikesIn: number[] = [0, 0, 0, 0]
  const spiked = new Set<string>()
  order.forEach((p, i) => {
    const it = item(p.id)
    souls += paid(p.id, bought, assets)
    for (const c of it.components) if (bought.includes(c)) invest[item(c).slot] -= item(c).cost
    const before = invest[it.slot]
    invest[it.slot] += it.cost
    bought.push(p.id)
    const parts = [`#${i + 1}, ~${Math.max(1, Math.round(clock.minuteAt(souls)))} min`, guideOf(it).does]
    if (before < SPIKE_AT && invest[it.slot] >= SPIKE_AT && !spiked.has(it.slot)) {
      spiked.add(it.slot)
      const t = hero.investments[it.slot].find((q) => q.at === SPIKE_AT)
      parts.push(`${SPIKE_NAME[it.slot]}${t ? ` +${t.bonus}${SPIKE_UNIT[it.slot]}` : ''}`)
      spikesIn[p.phase]++
    }
    if (p.imbue) parts.push(`put on ${assets.abilityById.get(p.imbue)?.name}`)
    const into = owned[i].consumedBy
    if (into) parts.push(`turns into ${name(into)}`)
    if (tooMany > 0 && plan.sell.indexOf(p.id) >= 0 && plan.sell.indexOf(p.id) < tooMany) parts.push('sell when slots are full')
    if (p.share >= 0.15) parts.push(`${Math.round(p.share * 100)}% buy it`)
    notes.set(p.id, cut(parts))
  })
  const main = (p: PlanItem): BItem => ({ id: p.id, note: notes.get(p.id), imbue: p.imbue, sell: sellAt.get(p.id) })

  /* ---------- main tabs ---------- */
  const RANGE = ['0–12 min', '12–20 min', '20–26 min', '26 min+']
  const isTeam = (id: number) => guideOf(item(id)).jobs[0] === 'team'
  const cats: BCat[] = []
  const after: BCat[][] = [[], [], [], []] // optional tabs shown right after a part of the game
  plan.phases.forEach((list, ph) => {
    if (!list.length) return
    const team = list.filter((p) => isTeam(p.id))
    const split = team.length > 0 && team.length < list.length && (x.style === 'support' || team.length >= 2)
    const rest = split ? list.filter((p) => !isTeam(p.id)) : list
    const t = theme(rest.map((p) => p.id), assets, x.style, [0.2, 0.35, 0.5, 0.5][ph])
    const title =
      ph === 0
        ? `Best in Lane${t.length === 1 ? `: ${LANE_NAME[t[0]]}` : t.length ? `: ${t.map((d) => CORE_NAME[d]).join(' + ')}` : ''}`
        : ph === 1
          ? `Core ${t.map((d) => CORE_NAME[d]).join(' + ')}${spikesIn[1] ? ' Spikes' : ' Items'}`.replace(/ {2,}/g, ' ')
          : ph === 2
            ? `Mid Game${t.length ? `: ${t.map((d) => CORE_NAME[d]).join(' + ')} Damage` : ''}`
            : 'Late Game: Finish the Build'
    cats.push(cat(title, ph, false, rest.map(main), RANGE[ph]))
    if (split) cats.push(cat(['Best Lane Support', 'Best Support', 'Mid Game Support', 'Late Game Support'][ph], ph, false, team.map(main)))
  })

  /* ---------- optional tabs ---------- */
  const used = new Set(ids)
  const free = (o: Option) => !used.has(o.id) && !ids.some((id) => item(id).components.includes(o.id))
  const take = (list: Option[], n: number) => {
    const out = list.filter(free).slice(0, n)
    out.forEach((o) => used.add(o.id))
    return out
  }
  /** The main item an option would replace: same kind and price range, the least convincing one. */
  const swap = (id: number, phases: number[]) => {
    const it = item(id)
    return order
      .filter((p) => phases.includes(p.phase) && item(p.id).slot === it.slot && Math.abs(item(p.id).tier - it.tier) <= (it.tier <= 2 ? 0 : 1) && !owned.find((o) => o.id === p.id)?.consumedBy)
      .sort((a, b) => a.worth - b.worth)[0]
  }
  const imbued = (o: Option) => (o.imbue ? `put on ${assets.abilityById.get(o.imbue)?.name}` : '')
  const opt = (o: Option, ...extra: string[]): BItem => ({ id: o.id, note: cut([guideOf(item(o.id)).does, ...extra, imbued(o)]), imbue: o.imbue })
  const answer = new Set<Job>(['vsgun', 'vsspirit', 'antiheal', 'cleanse', 'team'])
  const job = (o: Option) => guideOf(item(o.id)).jobs

  const vs = (x.counters ?? []).filter((c) => !used.has(c.id)).slice(0, 5)
  vs.forEach((c) => used.add(c.id))

  const laneSwaps = take(plan.alternatives[0].filter((o) => o.share >= 0.05 && !answer.has(job(o)[0]) && item(o.id).tier <= 2), 4)
  if (laneSwaps.length) after[0].push(cat('Lane Swaps', 0, true, laneSwaps.map((o) => opt(o, swap(o.id, [0]) ? `instead of ${name(swap(o.id, [0]).id)}` : 'if you want it early'))))

  const by = (jobs: Job[], first = true) => plan.pool.filter((o) => (first ? jobs.includes(job(o)[0]) : job(o).some((j) => jobs.includes(j))))
  // answers: a cheap one for lane and stronger ones for later, not four of the same price
  const mixed = (list: Option[], n: number) => {
    const ok = list.filter(free)
    const cheap = ok.filter((o) => item(o.id).tier <= 2).slice(0, Math.ceil(n / 2))
    const big = ok.filter((o) => item(o.id).tier >= 3).slice(0, n - Math.min(cheap.length, Math.floor(n / 2)))
    const out = [...cheap, ...big].slice(0, n).sort((a, b) => item(a.id).cost - item(b.id).cost)
    out.forEach((o) => used.add(o.id))
    return out
  }
  const when = (o: Option) => (item(o.id).tier <= 2 ? 'from lane on' : `from ~${Math.max(12, Math.round(o.minute))} min`)
  const late: BCat[] = []
  const named = new Set<number>() // each main item is offered up once, not on every swap
  const swapNote = (o: Option, phases: number[]) => {
    const s = swap(o.id, phases)
    if (!s || named.has(s.id)) return ''
    named.add(s.id)
    return `instead of ${name(s.id)}`
  }
  const tab = (title: string, list: Option[], note: (o: Option) => string[]) => list.length && late.push(cat(title, 3, true, list.map((o) => opt(o, ...note(o)))))

  const guns = mixed(by(['vsgun']), 4)
  const spirits = mixed(by(['vsspirit']), 4)
  const heals = mixed(by(['antiheal'], false), 3)
  const stuns = mixed(by(['cleanse']), 3)
  const team = mixed(by(['team']).filter((o) => x.style === 'support' || o.share >= 0.04), x.style === 'support' ? 5 : 3)
  const damage = take(by(DAMAGE).filter((o) => item(o.id).tier >= 3 && o.share >= 0.05), 5)
  const alive = mixed(by(['sustain', 'tough']).filter((o) => o.share >= 0.03), 4)
  const moves = mixed(by(['move', 'catch']).filter((o) => o.share >= 0.03), 4)

  tab('More Damage', damage, (o) => [swapNote(o, [2, 3]), `from ~${Math.round(o.minute)} min`])
  tab(x.style === 'support' ? 'More Support' : 'Help Your Team', team, (o) => [when(o)])
  tab('Stay Alive', alive, (o) => [when(o)])
  tab('Move & Catch', moves, (o) => [when(o)])
  tab('Vs Guns', guns, (o) => [when(o)])
  tab('Vs Spirit', spirits, (o) => [when(o)])
  tab('Vs Healing', heals, (o) => [when(o)])
  tab('Vs Stuns', stuns, (o) => [when(o)])

  // a tab with one item joins a small neighbour of its kind ("Vs Healing & Stuns")
  const isVs = (c: BCat) => c.name.startsWith('Vs ')
  for (let i = 0; i < late.length; i++) {
    if (late[i].items.length > 1) continue
    const mate = late.filter((c, j) => j !== i && isVs(c) === isVs(late[i]) && c.items.length <= 3 && !c.name.includes(' & ')).sort((a, b) => a.items.length - b.items.length)[0]
    if (!mate || late[i].name.includes(' & ')) continue
    const [a, b] = [mate, late[i]].sort((x, y) => late.indexOf(x) - late.indexOf(y))
    a.name = `${a.name} & ${isVs(b) ? b.name.slice(3) : b.name}`
    a.items.push(...b.items)
    late.splice(late.indexOf(b), 1)
    i = -1
  }

  const out: BCat[] = []
  for (let ph = 0; ph < 4; ph++) {
    out.push(...cats.filter((c) => c.phase === ph), ...after[ph])
    if (ph === 0 && vs.length) out.push(cat('Vs This Team', 0, true, vs.map((c) => ({ id: c.id, note: cut([guideOf(item(c.id)).does, c.vs.length ? `strong into ${c.vs.join(', ')}` : '']) }))))
  }
  out.push(...late)
  return {
    name: `${x.styleLabel ? `${x.styleLabel} ` : ''}${hero.name} (Lockr)`,
    desc: `White tabs: buy in order, #1 first. Blue tabs: pick what the game needs. From ${plan.games.toLocaleString('en-US')} ${x.source}.`,
    cats: out,
    abilities: x.abilities,
  }
}

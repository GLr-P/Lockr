// "Suggest a full build" from start to finish: pick the playstyle, plan the path (planner.ts), lay it out in tabs (tabs.ts).
// No React and no fetching, so scripts/build-lab.mjs can run the same code over every hero.
import type { Assets, Hero } from '../data'
import type { Build } from './build'
import { classify, STYLE_LABEL, styleShares, type Clock, type Game, type Inputs, type StyleId, type StyleShare } from './engine'
import { itemEffects, planAbilities, planBuild, winModel, type Effect, type Plan } from './planner'
import { buildFromPlan } from './tabs'

const MIN_STYLE_GAMES = 60

/**
 * The playstyle to build when none is chosen: the one that wins most among the common ones. Small samples are pulled to the
 * average, and the way most people play the hero wins near-ties (a 1% gap between styles is mostly luck and who picks them).
 */
export function bestStyle(shares: StyleShare[], games: Game[]): StyleShare | undefined {
  const base = games.length ? games.filter((g) => g.win).length / games.length : 0.5
  const v = (s: StyleShare) => (s.wr * s.games + base * 300) / (s.games + 300) + 0.04 * s.share
  const common = shares.filter((s) => s.share >= 0.15)
  return [...(common.length ? common : shares)].sort((a, b) => v(b) - v(a))[0]
}

const ofStyle = (games: Game[], style: StyleId, assets: Assets) => {
  const mine = style === 'any' ? games : games.filter((g) => classify(g, assets).style === style)
  return mine.length >= MIN_STYLE_GAMES ? mine : games
}

/** Each item's own effect on winning in this playstyle (see planner.ts). */
export function styleEffects(games: Game[], style: StyleId, agg: Inputs | null, assets: Assets): Map<number, Effect> {
  return itemEffects(ofStyle(games, style, assets), games, winModel(games, assets), agg, assets)
}

export interface Suggested {
  build: Build
  plan: Plan
  style: StyleId
  games: number
  auto?: StyleShare // set when the playstyle was picked for the player
}
export function suggestFull(x: {
  assets: Assets
  hero: Hero
  clock: Clock
  games: Game[]
  agg: Inputs | null // item-stats over every game of the hero, for surer item effects
  style: StyleId
  source: string
  counters?: { id: number; vs: string[] }[]
}): Suggested | null {
  const { assets, hero, clock, games, agg, source, counters } = x
  if (games.length < 10) return null
  const picked = x.style === 'any' ? bestStyle(styleShares(games, assets), games) : undefined
  const style: StyleId = picked?.id ?? x.style
  const mine = ofStyle(games, style, assets)
  const plan = planBuild({ games: mine, effects: styleEffects(games, style, agg, assets), assets, clock })
  if (!plan.phases.some((p) => p.length)) return null
  const abilities = planAbilities(mine)
  const build = buildFromPlan({ hero, assets, plan, clock, style, styleLabel: style === 'any' || mine === games ? '' : STYLE_LABEL[style], abilities: abilities.length ? abilities : planAbilities(games), counters, source })
  return { build, plan, style, games: mine.length, auto: picked }
}

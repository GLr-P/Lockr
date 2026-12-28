// Score: one number (0-100) per item that weighs every statistic we have, so items can be ranked without picking a
// single column. Each statistic becomes a standard score across the items being compared (small samples are pulled
// toward average first), the weighted average of those is the item's rating, and Score is where that rating falls on a
// bell curve: 50 = average item here, 80+ = clearly among the best, 20- = clearly among the worst.

export const SCORE_PARTS = [
  { key: 'phase', label: 'Vs buys at the same time and souls', hint: 'Win rate against other items bought at the same minute with the same souls spent: takes out "players who are ahead win more"', def: 30 },
  { key: 'delta', label: 'Win rate vs hero average', hint: 'Win rate of games with the item minus the hero\'s win rate, small samples pulled toward 0 (favours late items: long games)', def: 8 },
  { key: 'sure', label: 'Proven win rate', hint: 'Worst case of the 95% range minus what buys at the same souls win: rewards items that win across many games', def: 15 },
  { key: 'popular', label: 'Popularity', hint: 'Share of games that buy it. Kept low: most players copy the top in-game builds, so it shows habit more than strength', def: 3 },
  { key: 'pros', label: 'Bought by pros', hint: 'How often known pro players buy it on this hero, and how they do with it', def: 20 },
  { key: 'high', label: 'Bought at Oracle+', hint: 'How Oracle and higher players do with it on this hero (and how often they buy it)', def: 15 },
  { key: 'fair', label: 'Fair rating (WPA)', hint: 'Win chance added compared with players in the same game state (only with rank-based data)', def: 15 },
  { key: 'vs', label: 'Vs your enemies', hint: 'How much better it does against the enemy heroes you picked than usual', def: 40 },
] as const
export type ScoreKey = (typeof SCORE_PARTS)[number]['key']
export type ScoreWeights = Record<ScoreKey, number>

/** Raw statistics of one item; anything unknown is null and simply left out of that item's score. */
export type ScoreInput = { id: number } & Partial<Record<ScoreKey, number | null>>

export interface ItemScore {
  points: number // 0-100
  rating: number // weighted standard score (for exact sorting)
  parts: Partial<Record<ScoreKey, number>> // standard score per statistic (+1 = one spread above average)
}

const erf = (x: number) => {
  // Abramowitz-Stegun 7.1.26
  const s = Math.sign(x)
  const a = Math.abs(x)
  const t = 1 / (1 + 0.3275911 * a)
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a)
  return s * y
}
const bell = (z: number) => 0.5 * (1 + erf(z / Math.SQRT2))

export function scoreItems(inputs: ScoreInput[], w: ScoreWeights): Map<number, ItemScore> {
  const z = new Map<number, Partial<Record<ScoreKey, number>>>(inputs.map((i) => [i.id, {}]))
  for (const { key } of SCORE_PARTS) {
    const have = inputs.filter((i) => i[key] !== null && i[key] !== undefined && Number.isFinite(i[key]!))
    if (have.length < 3) continue
    const vals = have.map((i) => i[key]!)
    const mean = vals.reduce((a, v) => a + v, 0) / vals.length
    const sd = Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / vals.length)
    if (!sd) continue
    have.forEach((i) => (z.get(i.id)![key] = Math.max(-3, Math.min(3, (i[key]! - mean) / sd))))
  }
  // weighted average over the statistics each item has; missing ones count as average, so thin data can't look extreme
  const totalW = SCORE_PARTS.reduce((a, p) => a + (inputs.some((i) => z.get(i.id)![p.key] !== undefined) ? w[p.key] : 0), 0) || 1
  const ratings = inputs.map((i) => {
    const parts = z.get(i.id)!
    const sum = SCORE_PARTS.reduce((a, p) => a + w[p.key] * (parts[p.key] ?? 0), 0)
    return { id: i.id, rating: sum / totalW, parts }
  })
  const sd = Math.sqrt(ratings.reduce((a, r) => a + r.rating ** 2, 0) / (ratings.length || 1)) || 1
  return new Map(ratings.map((r) => [r.id, { rating: r.rating, points: Math.round(100 * bell(r.rating / sd)), parts: r.parts }]))
}

/** Pick rate and shrunk win delta from a reference group (pros, high ranks): one number for "they buy it and win with it". */
export function refValue(ref: { pick: number; delta: number } | undefined, haveRef: boolean): number | null {
  if (!haveRef) return null
  if (!ref) return -0.05 // the group never buys it on this hero
  return Math.sqrt(ref.pick) * 0.05 + ref.delta
}

export const scoreClass = (p: number) => (p >= 75 ? 'sc-top' : p >= 60 ? 'sc-good' : p >= 40 ? 'sc-mid' : p >= 25 ? 'sc-low' : 'sc-bad')

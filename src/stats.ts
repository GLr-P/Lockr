/** Wilson score interval for a win rate (95% by default). Returns [low, high] as fractions. */
export function wilson(wins: number, n: number, z = 1.96): [number, number] {
  if (n <= 0) return [0, 1]
  const p = wins / n
  const z2 = z * z
  const denom = 1 + z2 / n
  const centre = (p + z2 / (2 * n)) / denom
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom
  return [Math.max(0, centre - half), Math.min(1, centre + half)]
}

export interface ItemRow {
  itemId: number
  wins: number
  matches: number
  pickRate: number // share of the hero's matches (with the chosen items) that bought it
  winRate: number
  delta: number // win rate minus the base win rate
  ci: [number, number] // interval of the win rate
  significant: -1 | 0 | 1 // the interval is entirely below / around / above the base
  avgBuyS: number
}

export interface RawItemStat {
  item_id: number
  wins: number
  losses: number
  matches: number
  avg_buy_time_s?: number
}

export function toItemRows(raw: RawItemStat[], baseWins: number, baseMatches: number): ItemRow[] {
  const baseWr = baseMatches ? baseWins / baseMatches : 0.5
  return raw.map((r) => {
    const winRate = r.matches ? r.wins / r.matches : 0
    const ci = wilson(r.wins, r.matches)
    return {
      itemId: r.item_id,
      wins: r.wins,
      matches: r.matches,
      pickRate: baseMatches ? r.matches / baseMatches : 0,
      winRate,
      delta: winRate - baseWr,
      ci,
      significant: ci[0] > baseWr ? 1 : ci[1] < baseWr ? -1 : 0,
      avgBuyS: r.avg_buy_time_s ?? 0,
    }
  })
}

const logit = (p: number) => Math.log(Math.min(0.999, Math.max(0.001, p)) / (1 - Math.min(0.999, Math.max(0.001, p))))
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))

/**
 * Win rate a combo "should" have if its items just added up: each item's effect on the base win rate, summed on the
 * log-odds scale. Synergy = actual combo win rate minus this.
 */
export function expectedComboWinRate(base: number, singles: number[]): number {
  return sigmoid(logit(base) + singles.reduce((sum, wr) => sum + logit(wr) - logit(base), 0))
}

export const pct =(x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`
export const signedPct = (x: number, digits = 1) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(digits)}`
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
export const compact = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n)

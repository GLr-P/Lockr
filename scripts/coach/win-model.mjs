// How much things are worth in win chance, from recent ranked matches (all 12 players). Saves win-model.json in the cache.
// node scripts/coach/win-model.mjs [minBadge maxBadge matches]   (default 43 73 2000: Sentinel to Emissary)
import fs from 'node:fs'
import { CACHE } from './demo.mjs'
const [lo = 43, hi = 73, want = 2000] = process.argv.slice(2).map(Number)
const PAGE = 4800 // rows, 400 matches (6000 is over the query limit)
const F = 'time_stamp_s net_worth deaths kills assists gold_lane_creep gold_neutral_creep gold_boss gold_treasure player_damage boss_damage'
const today = Math.floor(Date.now() / 86400e3) * 86400 // one page per day: a narrow start_time keeps the query cheap
const page = async (i) => {
  const q = `{match_players(where:{match_mode:{in:["Ranked"]},game_mode:{eq:"Normal"},start_time:{gte:${today - (i + 2) * 86400},lt:${today - (i + 1) * 86400}},average_badge:{gte:${lo},lte:${hi}}},order_by:MATCH_ID,order_direction:DESC,limit:${PAGE}){match_id team won stats{${F}}}}`
  const r = await fetch('https://api.deadlock-api.com/v1/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: q }), signal: AbortSignal.timeout(50000) })
  const j = await r.json()
  if (!j.data) throw new Error(JSON.stringify(j.errors).slice(0, 400))
  return j.data.match_players
}
const rows = (await Promise.all(Array.from({ length: Math.ceil((want * 12) / PAGE) }, (_, i) => page(i)))).flat()
const M = new Map()
for (const r of rows) (M.get(r.match_id) ?? M.set(r.match_id, []).get(r.match_id)).push(r)
const games = [...M.values()].filter((g) => g.length === 12)

// logistic regression, Newton steps, small ridge
function logit(X, y, ridge = 1e-3) {
  const k = X[0].length, w = Array(k).fill(0)
  let H
  for (let it = 0; it < 12; it++) {
    const g = Array(k).fill(0); H = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j ? ridge : 0)))
    X.forEach((x, n) => { const p = 1 / (1 + Math.exp(-x.reduce((s, v, i) => s + v * w[i], 0))), e = y[n] - p, q = p * (1 - p); for (let i = 0; i < k; i++) { g[i] += e * x[i]; for (let j = 0; j < k; j++) H[i][j] += q * x[i] * x[j] } })
    const d = solve(H, g); d.forEach((v, i) => (w[i] += v))
  }
  const se = w.map((_, i) => Math.sqrt(solve(H, w.map((_, j) => (i === j ? 1 : 0)))[i]))
  return { w, se }
}
function solve(A, b) { const n = b.length, m = A.map((r, i) => [...r, b[i]]); for (let i = 0; i < n; i++) { let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(m[r][i]) > Math.abs(m[p][i])) p = r;[m[i], m[p]] = [m[p], m[i]]; for (let r = 0; r < n; r++) if (r !== i) { const f = m[r][i] / m[i][i]; for (let c = i; c <= n; c++) m[r][c] -= f * m[i][c] } } return m.map((r, i) => r[n] / r[i]) }

const at = (p, t) => p.stats.find((s) => s.time_stamp_s === t)
const lead = (g, t) => { let a = 0; for (const p of g) { const s = at(p, t); if (!s) return null; a += (p.team === g[0].team ? 1 : -1) * s.net_worth } return a / 1000 }
const souls = {}
for (const t of [360, 540, 720, 900, 1200, 1500, 1800, 2100]) {
  const X = [], y = []
  for (const g of games) { const l = lead(g, t); if (l != null) { X.push([l]); y.push(g[0].won ? 1 : 0) } }
  if (X.length < 150) continue
  const { w, se } = logit(X, y)
  souls[t / 60] = { perK: +(w[0]).toFixed(4), se: +se[0].toFixed(4), n: X.length, pointsPer1k: +(25 * w[0]).toFixed(2) }
}
// one player's phase numbers vs winning, at the same team lead when the phase starts
const keys = { deaths: 1, kills: 1, assists: 1, gold_lane_creep: 500, gold_neutral_creep: 500, gold_treasure: 500, player_damage: 2000, boss_damage: 1000 }
const phases = {}
for (const [name, a, b] of [['0-9', 0, 540], ['9-15', 540, 900], ['15-25', 900, 1500], ['25-35', 1500, 2100]]) {
  const X = [], y = []
  for (const g of games) {
    const l = a ? lead(g, a) : 0
    if (l == null) continue
    for (const p of g) { const e = at(p, b), s = a ? at(p, a) : null; if (!e || (a && !s)) continue; X.push([1, l * (p.team === g[0].team ? 1 : -1), ...Object.entries(keys).map(([k, u]) => ((e[k] ?? 0) - (s?.[k] ?? 0)) / u)]); y.push(p.won ? 1 : 0) }
  }
  if (X.length < 2000) continue
  const { w, se } = logit(X, y)
  phases[name] = { rows: X.length, points: Object.fromEntries(Object.entries(keys).map(([k, u], i) => [`${k} per ${u}`, [+(25 * w[i + 2]).toFixed(2), +(25 * se[i + 2] * 1.7).toFixed(2)]])) }
}
const out = { made: new Date().toISOString().slice(0, 10), badges: [lo, hi], matches: games.length, souls, phases }
fs.writeFileSync(`${CACHE}/win-model.json`, JSON.stringify(out, null, 1))
console.log(JSON.stringify(out, null, 1))

// Stands in for ../api.ts when the coach is bundled for the Discord bot (scripts/bot-coach.mjs): no browser storage, and
// answers are kept in memory only as long as they stay useful.
const BASE = 'https://api.deadlock-api.com'
const kept = new Map<string, { until: number; p: Promise<unknown> }>()

async function load(url: string): Promise<unknown> {
  for (let n = 0; ; n++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(45_000), headers: { 'User-Agent': 'Loungr/1.0' } })
    if (res.ok) return res.json()
    if (n >= 2 || (res.status !== 429 && res.status < 500)) throw new Error(`Deadlock API ${res.status}`)
    await new Promise((r) => setTimeout(r, Math.min(20, Number(res.headers.get('Retry-After')) || 3 * (n + 1)) * 1000))
  }
}
export function getReduced<T, R>(path: string, params: Record<string, unknown>, reduce: (d: T) => R): Promise<R> {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, Array.isArray(v) ? v.join(',') : String(v))
  const url = `${BASE}${path}${q.size ? `?${q}` : ''}`
  const now = Date.now()
  for (const [k, v] of kept) if (v.until < now) kept.delete(k)
  const hit = kept.get(url)
  if (hit) return hit.p as Promise<R>
  const p = load(url).then((d) => reduce(d as T))
  // averages and item lists for hours; matches are read once
  if (/analytics|assets|patches/.test(path)) {
    kept.set(url, { until: now + 6 * 3600_000, p })
    p.catch(() => kept.delete(url))
  }
  return p
}
export const get = <T>(path: string, params: Record<string, unknown> = {}): Promise<T> => getReduced<T, T>(path, params, (d) => d)

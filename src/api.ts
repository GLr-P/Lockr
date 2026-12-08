// All calls to the community Deadlock API go through here: caching, a small request queue and retry on 429/503.
const BASE = 'https://api.deadlock-api.com'
const MAX_IN_FLIGHT = 4
const TTL_MS = 60 * 60 * 1000 // the API caches identical queries for 1 hour too

type Param = string | number | boolean | undefined | null | readonly (string | number)[]
export type Params = Record<string, Param>

export function queryString(params: Params): string {
  const parts: string[] = []
  for (const key of Object.keys(params).sort()) {
    const v = params[key]
    if (v === undefined || v === null || v === '') continue
    if (Array.isArray(v)) {
      if (v.length) parts.push(`${key}=${v.join(',')}`)
    } else parts.push(`${key}=${encodeURIComponent(String(v))}`)
  }
  return parts.length ? `?${parts.join('&')}` : ''
}

const inMemory = new Map<string, Promise<unknown>>()
let active = 0
const waiting: (() => void)[] = []

async function takeSlot() {
  if (active >= MAX_IN_FLIGHT) await new Promise<void>((r) => waiting.push(r))
  active++
}
function releaseSlot() {
  active--
  waiting.shift()?.()
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function fetchWithRetry(url: string): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    await takeSlot()
    let res: Response
    try {
      res = await fetch(url)
    } finally {
      releaseSlot()
    }
    if (res.ok) return res.json()
    const retryAfter = Number(res.headers.get('retry-after')) || 2
    if ((res.status === 429 || res.status === 503) && attempt < 3) {
      await sleep(Math.min(retryAfter, 30) * 1000)
      continue
    }
    const text = await res.text().catch(() => '')
    throw new ApiError(res.status, text.slice(0, 300) || res.statusText)
  }
}

/** GET a JSON endpoint. Identical requests share one response, kept for an hour in this tab. */
export function get<T>(path: string, params: Params = {}): Promise<T> {
  const url = BASE + path + queryString(params)
  const cached = inMemory.get(url)
  if (cached) return cached as Promise<T>
  const stored = readStored(url)
  const p = stored !== undefined ? Promise.resolve(stored) : fetchWithRetry(url).then((data) => (writeStored(url, data), data))
  p.catch(() => inMemory.delete(url))
  inMemory.set(url, p)
  return p as Promise<T>
}

function readStored(url: string): unknown {
  try {
    const raw = sessionStorage.getItem('api:' + url)
    if (!raw) return undefined
    const { t, d } = JSON.parse(raw) as { t: number; d: unknown }
    return Date.now() - t < TTL_MS ? d : undefined
  } catch {
    return undefined
  }
}
function writeStored(url: string, data: unknown) {
  try {
    const raw = JSON.stringify({ t: Date.now(), d: data })
    if (raw.length < 400_000) sessionStorage.setItem('api:' + url, raw)
  } catch {
    /* storage full: memory cache still works */
  }
}

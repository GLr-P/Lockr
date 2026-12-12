// All calls to the community Deadlock API go through here: caching, a small request queue and retry on 429/503.
const BASE = 'https://api.deadlock-api.com'
const MAX_IN_FLIGHT = 4
const TTL_MS = 60 * 60 * 1000 // the API caches its rank-wide analytics for 1 hour too
const PLAYER_TTL_MS = 5 * 60 * 1000 // one player's games and stats: the API itself only holds these 2-5 minutes

/** One player's own data (games, stats, history) changes after every game, so it is kept briefly. */
const isPlayerData = (url: string) => /account_ids?=|\/players\//.test(url) && !/\/matches\/\d+\//.test(url)
const ttlOf = (url: string) => (isPlayerData(url) ? PLAYER_TTL_MS : TTL_MS)

const FRESH_KEY = 'lockr:fresh'
/** Set by "Refresh data": player requests carry it so the API's own short cache is skipped too. */
const freshToken = () => {
  try {
    return sessionStorage.getItem(FRESH_KEY) ?? ''
  } catch {
    return ''
  }
}
const withFresh = (url: string) => {
  const t = freshToken()
  return t && isPlayerData(url) ? url + (url.includes('?') ? '&' : '?') + '_fresh=' + t : url
}

/** "Refresh data": forget every kept response (this tab and saved copies), then reload the page. */
export function refreshAll() {
  inMemory.clear()
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith('api:')) sessionStorage.removeItem(k)
    sessionStorage.setItem(FRESH_KEY, String(Date.now()))
    localStorage.setItem(REFRESHED_KEY, String(Date.now()))
  } catch {
    /* storage blocked: the reload still drops the memory cache */
  }
  location.reload()
}
const REFRESHED_KEY = 'lockr:refreshed-at'
const refreshedAt = () => Number(localStorage.getItem(REFRESHED_KEY) ?? 0)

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
const inMemoryAt = new Map<string, number>()
function fromMemory(url: string) {
  const p = inMemory.get(url)
  if (p && Date.now() - (inMemoryAt.get(url) ?? 0) < ttlOf(url)) return p
  inMemory.delete(url)
  return undefined
}
function toMemory(url: string, p: Promise<unknown>) {
  p.catch(() => inMemory.delete(url))
  inMemory.set(url, p)
  inMemoryAt.set(url, Date.now())
}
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
      res = await fetch(withFresh(url))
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
  const cached = fromMemory(url)
  if (cached) return cached as Promise<T>
  const stored = readStored(url)
  const p = stored !== undefined ? Promise.resolve(stored) : fetchWithRetry(url).then((data) => (writeStored(url, data), data))
  toMemory(url, p)
  return p as Promise<T>
}

/** GET a large response (match samples) and keep only the reduced result: memory + this tab's storage, an hour. */
export function getReduced<T, R>(path: string, params: Params, reduce: (raw: T) => R): Promise<R> {
  const url = BASE + path + queryString(params) + '#reduced'
  const cached = fromMemory(url)
  if (cached) return cached as Promise<R>
  const stored = readStored(url)
  const p = stored !== undefined ? Promise.resolve(stored) : fetchWithRetry(url.slice(0, -8)).then((raw) => {
    const out = reduce(raw as T)
    writeStored(url, out)
    return out
  })
  toMemory(url, p)
  return p as Promise<R>
}

/** POST JSON (match uploads). Not cached; retried on 429/5xx a few times. */
export async function post(path: string, body: unknown): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    await takeSlot()
    let res: Response
    try {
      res = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    } finally {
      releaseSlot()
    }
    if (res.ok) return res.text()
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await sleep((Number(res.headers.get('retry-after')) || 3) * 1000)
      continue
    }
    const text = await res.text().catch(() => '')
    throw new ApiError(res.status, text.slice(0, 300) || res.statusText)
  }
}

const SAVED_PREFIX = 'lockr:saved:'

/**
 * GET kept in localStorage between visits, for data that fails now and then (Valve's leaderboards). A copy younger
 * than `freshMs` is used without asking; otherwise the API is asked and, if it fails, a copy up to `keepMs` old is used.
 * `shrink` trims the response before saving. Returns the data and when it was fetched.
 */
export async function getSaved<T>(path: string, shrink: (d: T) => T, freshMs = TTL_MS, keepMs = 7 * 86400_000): Promise<{ data: T; savedAt: number }> {
  const key = SAVED_PREFIX + path
  let saved: { t: number; d: T } | undefined
  try {
    const raw = localStorage.getItem(key)
    if (raw) saved = JSON.parse(raw) as { t: number; d: T }
  } catch {
    /* unreadable copy: fetch */
  }
  if (saved && Date.now() - saved.t < freshMs && saved.t > refreshedAt()) return { data: saved.d, savedAt: saved.t }
  try {
    const data = shrink(await get<T>(path))
    saveCopy(key, JSON.stringify({ t: Date.now(), d: data }))
    return { data, savedAt: Date.now() }
  } catch (e) {
    if (saved && Date.now() - saved.t < keepMs) return { data: saved.d, savedAt: saved.t }
    throw e
  }
}

function saveCopy(key: string, raw: string) {
  for (let tries = 0; tries < 20; tries++) {
    try {
      localStorage.setItem(key, raw)
      return
    } catch {
      // storage full: drop the oldest saved copy and try again
      let oldest: string | undefined
      let oldestT = Infinity
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (!k?.startsWith(SAVED_PREFIX) || k === key) continue
        const t = Number(/"t":(\d+)/.exec(localStorage.getItem(k) ?? '')?.[1] ?? 0)
        if (t < oldestT) (oldestT = t), (oldest = k)
      }
      if (!oldest) return
      localStorage.removeItem(oldest)
    }
  }
}

function readStored(url: string): unknown {
  try {
    const raw = sessionStorage.getItem('api:' + url)
    if (!raw) return undefined
    const { t, d } = JSON.parse(raw) as { t: number; d: unknown }
    return Date.now() - t < ttlOf(url) ? d : undefined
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

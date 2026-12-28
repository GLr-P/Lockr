// All calls to the community Deadlock API go through here: caching, a small request queue and retry on 429/503.
const BASE = 'https://api.deadlock-api.com'
const MAX_IN_FLIGHT = 8 // the API allows 16 heavy requests at once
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
export async function refreshAll() {
  inMemory.clear()
  await dbClear()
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
// What a suggested build and the playstyles wait for doesn't queue behind the rest of the page (or the hero looked at before).
const URGENT = /graphql|player-performance-curve|net_worth_by_1000|\/item-stats\?(?!.*(account_ids|bucket|include_item))|\/hero-stats\?(?!.*(account_ids|bucket|include_item))/
const MAX_URGENT = 14
let active = 0
const waiting: { urgent: boolean; go: () => void }[] = []

const free = (urgent: boolean) => active < (urgent ? MAX_URGENT : MAX_IN_FLIGHT)
async function takeSlot(url: string) {
  const urgent = URGENT.test(url)
  if (free(urgent)) active++
  else await new Promise<void>((go) => waiting.push({ urgent, go }))
}
function releaseSlot() {
  active--
  const u = waiting.findIndex((w) => w.urgent)
  const next = u >= 0 ? u : 0
  if (waiting[next] && free(waiting[next].urgent)) {
    active++
    waiting.splice(next, 1)[0].go()
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/* ---------- big responses on disk (IndexedDB), so a hero opened before is there at once ---------- */

const DB_STORE = 'responses'
let db: Promise<IDBDatabase | null> | null = null
function openDb(): Promise<IDBDatabase | null> {
  return (db ??= new Promise((ok) => {
    try {
      const r = indexedDB.open('lockr', 1)
      r.onupgradeneeded = () => r.result.createObjectStore(DB_STORE)
      r.onsuccess = () => ok(r.result)
      r.onerror = r.onblocked = () => ok(null)
    } catch {
      ok(null) // no storage (private window): everything still works from the network
    }
  }))
}
async function dbDo<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const d = await openDb()
  if (!d) return undefined
  return new Promise((ok) => {
    try {
      const r = f(d.transaction(DB_STORE, mode).objectStore(DB_STORE))
      r.onsuccess = () => ok(r.result)
      r.onerror = () => ok(undefined)
    } catch {
      ok(undefined)
    }
  })
}
interface Kept {
  t: number
  d: unknown
}
async function dbRead(key: string, ttl: number): Promise<unknown> {
  const x = (await dbDo('readonly', (s) => s.get(key))) as Kept | undefined
  return x && Date.now() - x.t < ttl ? x.d : undefined
}
const DB_KEEP = 24 * 3600_000
let cleaned = false
async function dbWrite(key: string, d: unknown) {
  await dbDo('readwrite', (s) => s.put({ t: Date.now(), d } satisfies Kept, key))
  if (cleaned) return
  cleaned = true // once a visit: drop what's too old to be used
  const base = await openDb()
  const cur = base?.transaction(DB_STORE, 'readwrite').objectStore(DB_STORE).openCursor()
  if (cur)
    cur.onsuccess = () => {
      const c = cur.result
      if (!c) return
      if (Date.now() - (c.value as Kept).t > DB_KEEP) c.delete()
      c.continue()
    }
}
const dbClear = () => dbDo('readwrite', (s) => s.clear())

/**
 * A GraphQL query reduced to what's needed, kept on disk for `ttl`. Used for samples of whole games: it can return just one
 * hero's players (3 MB for 1,000 games; /v1/matches/metadata sends all twelve, 58 MB).
 */
export function graph<T, R>(query: string, reduce: (d: T) => R, ttl: number): Promise<R> {
  const key = 'gql:' + query
  const at = inMemoryAt.get(key) ?? 0
  const hit = inMemory.get(key)
  if (hit && Date.now() - at < ttl) return hit as Promise<R>
  const load = async () => {
    const kept = await dbRead(key, ttl)
    if (kept !== undefined) return kept as R
    const raw = (await fetchWithRetry(BASE + '/v1/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) })) as { data?: T; errors?: { message: string }[] }
    if (!raw.data) throw new Error(raw.errors?.[0]?.message ?? 'No data')
    const out = reduce(raw.data)
    void dbWrite(key, out)
    return out
  }
  const p = load()
  toMemory(key, p)
  return p
}

async function fetchWithRetry(url: string, init?: RequestInit): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    await takeSlot(url)
    let res: Response
    try {
      res = await fetch(init ? url : withFresh(url), init)
    } finally {
      releaseSlot()
    }
    if (res.ok) return res.json()
    const retryAfter = Number(res.headers.get('retry-after')) || 2
    // a short wait is worth it; when the hourly limit is used up, say so instead
    if ((res.status === 429 || res.status === 503) && attempt < 3 && retryAfter <= 30) {
      await sleep(retryAfter * 1000)
      continue
    }
    if (res.status === 429) throw new ApiError(429, `the stats site limits how much one connection can read an hour. It opens again in about ${Math.max(1, Math.ceil(retryAfter / 60))} min`)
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
  const load = async () => {
    const kept = await dbRead(url, ttlOf(url))
    if (kept !== undefined) return kept
    const data = await fetchWithRetry(url)
    writeStored(url, data)
    return data
  }
  const p = stored !== undefined ? Promise.resolve(stored) : load()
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
    await takeSlot(path)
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
    if (raw.length < 100_000) sessionStorage.setItem('api:' + url, raw)
    else void dbWrite(url, data)
  } catch {
    /* storage full: memory cache still works */
  }
}

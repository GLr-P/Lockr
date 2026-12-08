// Background uploader: reads Steam's download cache for Deadlock replay links and sends new match keys to the
// community Deadlock API, the same as the website's Upload tab but automatic. Only match ids and keys leave the PC.
import { execFile } from 'node:child_process'
import { promises as fs, watch, type FSWatcher } from 'node:fs'
import path from 'node:path'
import { HEAD_BYTES, latin1, saltKey, saltsIn, type Salt } from '../src/saltParse'

const API = 'https://api.deadlock-api.com/v1/matches/salts'
const BATCH = 1000
const KEEP_SENT = 20_000 // keys remembered, so old cache files aren't sent again
const WATCH_DELAY = 15_000 // Steam writes many files at once: wait for it to settle
const EVERY = 10 * 60_000 // rescan even when the folder watcher misses something

export interface UploaderState {
  sent: string[]
  matchIds: number[]
  lastScan: number
  lastSend?: { at: number; matches: number[] }
}

export interface UploaderEvents {
  changed(): void
}

type Post = (body: Salt[]) => Promise<void>

/** Steam's install folder from the registry, falling back to the default. */
export function steamCacheDir(): Promise<string> {
  const fallback = 'C:\\Program Files (x86)\\Steam\\appcache\\httpcache'
  return new Promise((resolve) => {
    execFile('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { windowsHide: true }, (err, out) => {
      const m = !err && /SteamPath\s+REG_SZ\s+(.+)/.exec(out)
      resolve(m ? path.join(path.normalize(m[1].trim()), 'appcache', 'httpcache') : fallback)
    })
  })
}

/** Every Deadlock salt in the cache files changed since `since` (ms). */
export async function readCache(dir: string, since: number): Promise<Salt[]> {
  const found = new Map<string, Salt>()
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true })
  const head = Buffer.alloc(HEAD_BYTES)
  for (const e of entries) {
    if (!e.isFile()) continue
    const file = path.join(e.parentPath, e.name)
    try {
      if (since && (await fs.stat(file)).mtimeMs < since) continue
      const h = await fs.open(file, 'r')
      try {
        const { bytesRead } = await h.read(head, 0, HEAD_BYTES, 0)
        for (const s of saltsIn(latin1(head.subarray(0, bytesRead)))) found.set(saltKey(s), s)
      } finally {
        await h.close()
      }
    } catch {
      /* file vanished or locked while Steam writes it: the next scan gets it */
    }
  }
  return [...found.values()]
}

export class Uploader {
  scanning = false
  error: string | undefined
  cacheFound = false
  private watcher: FSWatcher | undefined
  private timer: NodeJS.Timeout | undefined
  private soon: NodeJS.Timeout | undefined
  private running = false

  dir: string
  state: UploaderState
  private save: (s: UploaderState) => Promise<void>
  private changed: () => void
  private post: Post

  constructor(dir: string, state: UploaderState, save: (s: UploaderState) => Promise<void>, changed: () => void, post: Post = postSalts) {
    this.dir = dir
    this.state = state
    this.save = save
    this.changed = changed
    this.post = post
  }

  start() {
    if (this.running) return
    this.running = true
    void this.scan()
    this.timer = setInterval(() => void this.scan(), EVERY)
    this.watch()
  }

  stop() {
    this.running = false
    clearInterval(this.timer)
    clearTimeout(this.soon)
    this.watcher?.close()
    this.watcher = undefined
  }

  setDir(dir: string) {
    const was = this.running
    this.stop()
    this.dir = dir
    this.state.lastScan = 0 // new folder: read all of it
    if (was) this.start()
  }

  private watch() {
    try {
      this.watcher = watch(this.dir, { recursive: true }, () => {
        clearTimeout(this.soon)
        this.soon = setTimeout(() => void this.scan(), WATCH_DELAY)
      })
      this.watcher.on('error', () => this.watcher?.close())
    } catch {
      /* folder missing: the timer rescans and reports it */
    }
  }

  /** Reads new cache files and sends unseen keys. Returns how many matches were sent. */
  async scan(): Promise<number> {
    if (this.scanning) return 0
    this.scanning = true
    this.changed()
    const started = Date.now()
    let sentMatches = 0
    try {
      try {
        await fs.access(this.dir)
        this.cacheFound = true
      } catch {
        this.cacheFound = false
        throw new Error('Steam cache folder not found')
      }
      if (!this.watcher && this.running) this.watch()
      // a minute of overlap, so files written during the last scan aren't missed
      const salts = await readCache(this.dir, this.state.lastScan && this.state.lastScan - 60_000)
      const seen = new Set(this.state.sent)
      const fresh = salts.filter((s) => !seen.has(saltKey(s)))
      for (let i = 0; i < fresh.length; i += BATCH) {
        const batch = fresh.slice(i, i + BATCH)
        await this.post(batch)
        const matches = [...new Set(batch.map((s) => s.match_id))]
        this.state.sent = [...this.state.sent, ...batch.map(saltKey)].slice(-KEEP_SENT)
        this.state.matchIds = [...new Set([...this.state.matchIds, ...matches])].slice(-KEEP_SENT)
        this.state.lastSend = { at: Date.now(), matches: matches.sort((a, b) => b - a).slice(0, 50) }
        sentMatches += matches.length
      }
      this.state.lastScan = started
      this.error = undefined
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e)
    } finally {
      this.scanning = false
      await this.save(this.state).catch(() => {})
      this.changed()
    }
    return sentMatches
  }
}

async function postSalts(body: Salt[]) {
  if (process.env.LOCKR_DRY_RUN) {
    console.log(`[dry run] would send ${body.length} salts:`, JSON.stringify(body))
    return
  }
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (res.ok) return
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, (Number(res.headers.get('retry-after')) || 5) * 1000))
      continue
    }
    throw new Error(`Upload failed (${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`)
  }
}

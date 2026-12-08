// Match upload: Steam keeps the replay links of every Deadlock match you open (match history, replays) in its download
// cache. Each link holds the match id and the "salt" the data source needs to fetch that match from Valve.
import { post } from './api'

export interface Salt {
  match_id: number
  cluster_id: number
  metadata_salt?: number
  replay_salt?: number
}

const DEADLOCK_APP = '1422450'
const MAX_MATCH_ID = 10_000_000_000
const BATCH = 1000 // the API takes at most this many per request
const HEAD_BYTES = 200 // the link sits at the start of each cache file
const LINK = /replay(\d+)\.valve\.net\/(\d+)\/(\d+)_(\d+)\.(meta|dem)\.bz2/g

/** Every Deadlock replay link in a piece of text, as salts (one per link). */
export function saltsIn(text: string): Salt[] {
  const out: Salt[] = []
  for (const m of text.matchAll(LINK)) {
    const [, cluster, app, match, salt, kind] = m
    if (app !== DEADLOCK_APP) continue
    const match_id = Number(match)
    if (!match_id || match_id > MAX_MATCH_ID) continue
    const s: Salt = { match_id, cluster_id: Number(cluster) }
    if (kind === 'meta') s.metadata_salt = Number(salt)
    else s.replay_salt = Number(salt)
    out.push(s)
  }
  return out
}

/** Reads the start of each file and collects the replay links found, one entry per match and kind. */
export async function saltsInFiles(files: Iterable<File>, onProgress?: (done: number) => void): Promise<Salt[]> {
  const found = new Map<string, Salt>()
  let done = 0
  for (const f of files) {
    const head = new Uint8Array(await f.slice(0, HEAD_BYTES).arrayBuffer())
    // latin1 keeps every byte as one character, so binary around the link can't break it
    let text = ''
    for (const b of head) text += String.fromCharCode(b)
    for (const s of saltsIn(text)) found.set(key(s), s)
    if (++done % 200 === 0) onProgress?.(done)
  }
  onProgress?.(done)
  return [...found.values()]
}

/** Dedupes salts pasted or picked more than once. */
export function uniqueSalts(list: Salt[]): Salt[] {
  return [...new Map(list.map((s) => [key(s), s])).values()]
}
const key = (s: Salt) => `${s.match_id}:${s.metadata_salt !== undefined ? 'm' : 'r'}`

/** Sends salts in batches. Returns how many were accepted and the first error, if any. */
export async function sendSalts(salts: Salt[]): Promise<{ sent: number; error?: string }> {
  let sent = 0
  let error: string | undefined
  for (let i = 0; i < salts.length; i += BATCH) {
    const batch = salts.slice(i, i + BATCH)
    try {
      await post('/v1/matches/salts', batch)
      sent += batch.length
      remember(batch)
    } catch (e) {
      error ??= e instanceof Error ? e.message : String(e)
    }
  }
  return { sent, error }
}

// Matches sent from this browser, so a second upload says which ones are new.
const SENT_KEY = 'lockr:sent-matches'
export function sentBefore(): Set<number> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SENT_KEY) || '[]') as number[])
  } catch {
    return new Set()
  }
}
function remember(batch: Salt[]) {
  const all = sentBefore()
  for (const s of batch) all.add(s.match_id)
  try {
    localStorage.setItem(SENT_KEY, JSON.stringify([...all].slice(-5000)))
  } catch {
    /* storage full: only the "new" count suffers */
  }
}

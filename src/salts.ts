// Match upload: Steam keeps the replay links of every Deadlock match you open (match history, replays) in its download
// cache. Each link holds the match id and the "salt" the data source needs to fetch that match from Valve.
import { post } from './api'
import { HEAD_BYTES, latin1, saltKey, saltsIn, type Salt } from './saltParse'
export { saltsIn, uniqueSalts, type Salt } from './saltParse'

const BATCH = 1000 // the API takes at most this many per request

/** Reads the start of each file and collects the replay links found, one entry per match and kind. */
export async function saltsInFiles(files: Iterable<File>, onProgress?: (done: number) => void): Promise<Salt[]> {
  const found = new Map<string, Salt>()
  let done = 0
  for (const f of files) {
    const head = new Uint8Array(await f.slice(0, HEAD_BYTES).arrayBuffer())
    for (const s of saltsIn(latin1(head))) found.set(saltKey(s), s)
    if (++done % 200 === 0) onProgress?.(done)
  }
  onProgress?.(done)
  return [...found.values()]
}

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

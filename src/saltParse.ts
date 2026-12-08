// Finds Deadlock replay links in text. No imports, so the desktop app's background uploader uses the same code.

export interface Salt {
  match_id: number
  cluster_id: number
  metadata_salt?: number
  replay_salt?: number
}

const DEADLOCK_APP = '1422450'
const MAX_MATCH_ID = 10_000_000_000
export const HEAD_BYTES = 200 // the link sits at the start of each Steam cache file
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

/** Bytes as text, one character per byte, so binary around the link can't break it. */
export function latin1(bytes: Uint8Array): string {
  let text = ''
  for (const b of bytes) text += String.fromCharCode(b)
  return text
}

/** One key per match and kind (meta or replay). */
export const saltKey = (s: Salt) => `${s.match_id}:${s.metadata_salt !== undefined ? 'm' : 'r'}`

/** Dedupes salts found more than once. */
export function uniqueSalts(list: Salt[]): Salt[] {
  return [...new Map(list.map((s) => [saltKey(s), s])).values()]
}

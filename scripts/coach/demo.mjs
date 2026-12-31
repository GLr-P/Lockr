// Runs SQL on a match's replay on deadlock-api's servers (nothing big is downloaded: a replay is ~250 MB, the answers ~1 MB).
// Limits: 2,500 units an hour per IP (a job here costs ~10), 8 jobs at once. Tables unquoted, m_ columns quoted (qt does it).
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'
export const CACHE = fileURLToPath(new URL('../../node_modules/.cache/coach', import.meta.url))
fs.mkdirSync(CACHE, { recursive: true })
const API = 'https://api.deadlock-api.com/v1/matches/demo/query'
const qt = (s) => s.replace(/\b(m_\w+|CBodyComponent__\w+)\b/g, '"$1"')
const sleep = (ms) => new Promise((s) => setTimeout(s, ms))
export async function getJson(url, tries = 3) {
  for (let i = 1; ; i++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(40000) }).catch((e) => ({ ok: false, status: e.name }))
    if (r.ok) return r.json()
    if (i >= tries || r.status === 404 || r.status === 400) throw new Error(`${r.status} ${url}`)
    await sleep(2000 * i)
  }
}
let open = 0
/** Rows of each query, in order. Throws after `maxS` seconds; asking again later picks up the same job. */
export async function demo(match_id, queries, maxS = 240) {
  while (open >= 5) await sleep(300)
  open++
  try {
    let r
    for (let i = 0; i < 12; i++) { // 429 = our 8 job slots are full, or the hour's units are used up
    r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ match_id, queries: queries.map(qt), format: 'ndjson' }), signal: AbortSignal.timeout(20000) })
    if (r.status !== 429) break
    const w = +r.headers.get('retry-after') || 10
    if (w > 60) break
    await sleep(w * 1000)
    }
    const t = await r.text()
    if (!r.ok) throw new Error(`${r.status} ${t.slice(0, 600)}`)
    const { job_id } = JSON.parse(t)
    for (const t0 = Date.now(); Date.now() - t0 < maxS * 1000; await sleep(2000)) {
      const s = await getJson(`${API}/${job_id}`)
      if (s.status === 'failed') throw new Error(`replay query failed: ${s.error}`)
      if (s.status === 'done')
        return await Promise.all(s.result_urls.map(async (u) => {
          const b = Buffer.from(await (await fetch(u, { signal: AbortSignal.timeout(40000) })).arrayBuffer())
          const x = b.readUInt32LE(0) === 0xfd2fb528 ? zstdDecompressSync(b) : b
          return x.toString().split('\n').filter(Boolean).map((l) => JSON.parse(l))
        }))
    }
    throw new Error(`replay query still waiting after ${maxS}s (match ${match_id})`)
  } finally { open-- }
}

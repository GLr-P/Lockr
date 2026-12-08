// Builds src/known-players.json: Deadlock pros and streamers with their Steam accounts, from Liquipedia player pages
// (infobox fields steam64ID / twitch). Content is CC-BY-SA 3.0, credited in the app footer.
// Run: node scripts/known-players.mjs   (respects Liquipedia's API terms: gzip, a user agent, 1 request per 2 s)
import { writeFileSync } from 'node:fs'

const API = 'https://liquipedia.net/deadlock/api.php'
const UA = 'Lockr/0.1 (https://github.com/GLr-P/Lockr; open-source Deadlock stats site)'
const STEAM64_BASE = 76561197960265728n
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function query(params) {
  const url = `${API}?${new URLSearchParams({ format: 'json', ...params })}`
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Encoding': 'gzip' } })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return res.json()
}

const field = (text, name) => text.match(new RegExp(`\\|\\s*${name}\\s*=\\s*([^\\n|}]*)`))?.[1]?.trim() ?? ''

const players = {}
let cont = {}
let pages = 0
for (;;) {
  const data = await query({
    action: 'query',
    generator: 'categorymembers',
    gcmtitle: 'Category:Players',
    gcmlimit: '50',
    gcmnamespace: '0',
    prop: 'revisions',
    rvprop: 'content',
    rvslots: 'main',
    ...cont,
  })
  for (const page of Object.values(data.query?.pages ?? {})) {
    pages++
    const text = page.revisions?.[0]?.slots?.main?.['*'] ?? ''
    const name = field(text, 'id') || page.title
    const twitch = field(text, 'twitch')
    for (const m of text.matchAll(/\|\s*steam64ID\d*\s*=\s*(\d{17})/g)) {
      const accountId = Number(BigInt(m[1]) - STEAM64_BASE)
      players[accountId] = { name, ...(twitch ? { twitch } : {}), source: `https://liquipedia.net/deadlock/${encodeURIComponent(page.title.replace(/ /g, '_'))}` }
    }
  }
  if (!data.continue) break
  cont = data.continue
  await sleep(2100)
}

const sorted = Object.fromEntries(Object.entries(players).sort(([a], [b]) => Number(a) - Number(b)))
writeFileSync(new URL('../src/known-players.json', import.meta.url), JSON.stringify(sorted, null, 1) + '\n')
console.log(`${pages} player pages, ${Object.keys(sorted).length} Steam accounts`)

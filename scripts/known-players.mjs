// Builds src/scene.json: the Deadlock pro scene from Liquipedia (content CC-BY-SA 3.0, credited in the app footer).
//  - player pages: name, aliases, Twitch, Steam accounts (infobox steam64ID)
//  - tournament pages: every team card (team + players), so players without a page still get their team and events
// Run: node scripts/known-players.mjs   (Liquipedia API terms: gzip, a user agent, 1 request per 2 s)
import { writeFileSync } from 'node:fs'

const API = 'https://liquipedia.net/deadlock/api.php'
const UA = 'Lockr/0.1 (https://github.com/GLr-P/Lockr; open-source Deadlock stats site)'
const STEAM64_BASE = 76561197960265728n
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

async function* category(title) {
  let cont = {}
  for (;;) {
    const url = `${API}?${new URLSearchParams({
      format: 'json',
      action: 'query',
      generator: 'categorymembers',
      gcmtitle: title,
      gcmlimit: '50',
      gcmnamespace: '0',
      prop: 'revisions',
      rvprop: 'content',
      rvslots: 'main',
      ...cont,
    })}`
    const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Encoding': 'gzip' } })
    if (!res.ok) throw new Error(`${res.status} ${url}`)
    const data = await res.json()
    for (const page of Object.values(data.query?.pages ?? {})) yield { title: page.title, text: page.revisions?.[0]?.slots?.main?.['*'] ?? '' }
    if (!data.continue) return
    cont = data.continue
    await sleep(2100)
  }
}

const field = (text, name) => text.match(new RegExp(`\\|\\s*${name}\\s*=\\s*([^\\n|}]*)`))?.[1]?.trim() ?? ''

/** people keyed by normalized name */
const people = {}
const person = (name) => {
  const key = norm(name)
  if (!key) return null
  return (people[key] ??= { name, accounts: [], events: {}, lastDate: '' })
}

// 1. Player pages
let playerPages = 0
for await (const { title, text } of category('Category:Players')) {
  playerPages++
  const name = field(text, 'id') || title
  const p = person(name)
  if (!p) continue
  p.name = name
  p.page = title
  const twitch = field(text, 'twitch')
  if (twitch) p.twitch = twitch
  for (const m of text.matchAll(/\|\s*steam64ID\d*\s*=\s*(\d{17})/g)) p.accounts.push(Number(BigInt(m[1]) - STEAM64_BASE))
  // Older in-game names point at the same person.
  for (const alias of field(text, 'ids').split(',').map((s) => s.trim()).filter(Boolean)) people[norm(alias)] ??= { alias: norm(name) }
}

// 2. Tournament team cards
let tournaments = 0
for await (const { text } of category('Category:Tournaments')) {
  const series = field(text, 'series') || field(text, 'name')
  const date = field(text, 'edate') || field(text, 'date') || field(text, 'sdate')
  const credit = (raw, team) => {
    let p = person(raw)
    if (!p) return
    if (p.alias) p = people[p.alias]
    if (series) p.events[series] = (p.events[series] ?? 0) + 1
    if (team && date >= p.lastDate) {
      p.team = team
      p.lastDate = date
    }
  }
  // Older pages: {{TeamCard |team=X |p1=Name |p1link=Page ...}}
  const cards = text.split(/\{\{TeamCard\s*\n/).slice(1)
  for (const card of cards) {
    const team = field(card, 'team')
    for (const m of card.matchAll(/\|\s*p(\d+)\s*=\s*([^\n|}]+)/g)) credit(field(card, `p${m[1]}link`) || m[2].trim(), team)
  }
  // Newer pages: {{TeamOpponent|X |players={{Persons |{{Person|Name|link=Page}} ...}}}} (staff skipped)
  const opponents = text.split(/\{\{TeamOpponent\|/).slice(1).filter((o) => o.includes('{{Person|'))
  for (const o of opponents) {
    const team = o.match(/^([^\n|}]+)/)?.[1]?.trim() ?? ''
    for (const m of o.matchAll(/\{\{Person\|([^}]*)\}\}/g)) {
      const parts = m[1].split('|')
      if (parts.some((x) => /^type\s*=\s*staff/.test(x.trim()))) continue
      const link = parts.find((x) => /^link\s*=/.test(x.trim()))?.split('=')[1]?.trim()
      credit(link || parts[0].trim(), team)
    }
  }
  if (cards.length || opponents.length) tournaments++
}

// Compact output: top 3 event series per person, drop empty entries.
const out = { accounts: {}, people: {} }
for (const [key, p] of Object.entries(people)) {
  if (p.alias) {
    out.people[key] = { alias: p.alias }
    continue
  }
  const events = Object.entries(p.events).sort((a, b) => b[1] - a[1]).slice(0, 3)
  if (!p.page && !events.length) continue
  out.people[key] = {
    name: p.name,
    ...(p.page ? { page: p.page } : {}),
    ...(p.twitch ? { twitch: p.twitch } : {}),
    ...(p.team ? { team: p.team, teamDate: p.lastDate } : {}),
    ...(events.length ? { events } : {}),
  }
  for (const id of p.accounts) out.accounts[id] = key
}
writeFileSync(new URL('../src/scene.json', import.meta.url), JSON.stringify(out) + '\n')
console.log(`${playerPages} player pages, ${tournaments} tournaments, ${Object.keys(out.people).length} people, ${Object.keys(out.accounts).length} Steam accounts`)

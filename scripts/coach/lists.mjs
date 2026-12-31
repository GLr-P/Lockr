import fs from 'node:fs'
import { CACHE, getJson } from './demo.mjs'
const API = 'https://api.deadlock-api.com/v1'
export async function rankedGames(acc) {
  const h = await getJson(`${API}/players/${acc}/match-history`)
  return h.filter((g) => g.match_mode === 4).sort((a, b) => b.start_time - a.start_time)
}
const file = `${CACHE}/peers.json`
/** { heroId: [{ id, acc }] }: Oracle+ games used for comparison. */
export const peers = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {})
export async function addPeers(hero, n) {
  const since = Math.floor(Date.now() / 86400e3) * 86400 - 7 * 86400
  const rows = await (async () => {
    const q = `{match_players(where:{hero_id:{eq:${hero}},match_mode:{in:["Ranked"]},game_mode:{eq:"Normal"},start_time:{gte:${since}},average_badge:{gte:81},duration_s:{gte:1500,lte:2700}},order_by:MATCH_ID,order_direction:DESC,limit:300){match_id account_id won}}`
    const r = await fetch(`${API}/graphql`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: q }), signal: AbortSignal.timeout(40000) })
    const j = await r.json(); if (!j.data) throw new Error(JSON.stringify(j.errors).slice(0, 300))
    return j.data.match_players
  })()
  const seen = new Set() // one game a player, so nobody weighs double
  const uniq = rows.filter((x) => x.account_id && !seen.has(x.account_id) && seen.add(x.account_id))
  // many games have no replay: look before picking (stored links only, 100 a second allowed)
  const has = async (x) => !!(await getJson(`${API}/matches/${x.match_id}/salts?disable_steam=true`, 1).catch(() => null))?.demo_url
  const ok = []
  for (const won of [true, false]) { const c = uniq.filter((x) => x.won === won).slice(0, 80), h = []; for (let i = 0; i < c.length && h.length < n / 2; i += 10) { const b = c.slice(i, i + 10), r = await Promise.all(b.map(has)); h.push(...b.filter((_, j) => r[j])) } ok.push(...h.slice(0, Math.ceil(n / 2))) }
  const list = ok.map((x) => ({ id: x.match_id, acc: x.account_id })), all = peers()
  const have = new Set((all[hero] ?? []).map((x) => x.id))
  all[hero] = [...(all[hero] ?? []), ...list.filter((x) => !have.has(x.id))].slice(-60)
  fs.writeFileSync(file, JSON.stringify(all))
  return list.map((x) => x.id)
}

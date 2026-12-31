// The numbers behind "Analyze my gameplay". Prints text for the coach (an AI) to read, not for the player.
// node scripts/coach/review.mjs <account> [--games 12] [--match id] [--focus <focus.json>] [--seen <reviewed.json>]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CACHE } from './demo.mjs'
import { facts, names, mean } from './game.mjs'
import { peers, rankedGames } from './lists.mjs'
const args = process.argv.slice(2), acc = +args[0]
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1] }
const read = (f, d) => (f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d)
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`
const seenIds = new Set(read(opt('seen'), [])), focus = read(opt('focus'), []), model = read(`${CACHE}/win-model.json`, null)
const N = await names(), H = (id) => N.hero[id] ?? id
const history = await rankedGames(acc)
const recent = history.slice(0, +opt('games', 12))
const wanted = opt('match') ? [+opt('match')] : recent.filter((g) => !seenIds.has(g.match_id)).map((g) => g.match_id)
const fresh = (wanted.length ? wanted : [recent[0].match_id]).slice(0, 4)
if (!wanted.length) console.log('(no new ranked games since the last review; showing the newest one again)')
const load = async (ids) => { const out = [], todo = [...ids], work = async () => { while (todo.length) { const id = todo.shift(); try { out.push(await facts(id)) } catch (e) { console.log(`(no replay for ${id}: ${String(e.message).slice(0, 100)})`) } } }; await Promise.all([work(), work(), work()]); return out.sort((a, b) => b.start - a.start) }
const games = await load([...new Set([...fresh, ...recent.map((g) => g.match_id)])])
const mine = games.map((g) => ({ g, p: g.players.find((p) => p.acc === acc) })).filter((x) => x.p)

const PHASE = [[0, 540, '0-9'], [540, 900, '9-15'], [900, 1500, '15-25'], [1500, 1e9, '25-35']]
const deathCost = (t) => { const n = PHASE.find(([a, b]) => t >= a && t < b)[2]; return -(model?.phases[n]?.points['deaths per 1'][0] ?? 0) }
const tags = (d) => [d.foes > d.allies + 1 && 'outnumbered', d.allies === 0 && d.nearestMate > 40 && 'alone', d.hp != null && d.hp < 0.5 && 'started hurt', d.unseen && 'hit from outside view', d.gold >= 3200 && 'souls unspent', d.traded === 0 && 'nothing traded', d.t >= 540 && d.aliveTeam - d.aliveFoes >= 2 && d.traded === 0 && 'numbers up'].filter(Boolean)

for (const { g, p } of mine.filter((x) => fresh.includes(x.g.id))) {
  const old = await oldReview(g.id)
  console.log(`\n=== MATCH ${g.id} ${new Date(g.start * 1000).toISOString().slice(0, 16)}Z ${H(p.hero)} ${p.win ? 'WON' : 'LOST'} ${p.k}/${p.d}/${p.a} ${clock(g.dur)} souls ${p.souls}`)
  const s = p.team === 0 ? 1 : -1
  console.log('team soul lead (k) every 3 min:', g.leads.filter((_, i) => i % 3 === 0).map((l, i) => `${i * 3}m ${(l * s).toFixed(1)}`).join(', '))
  if (old) { console.log(`vs Oracle+: ${old.score?.grade} (${old.score?.percent}%) ` + old.grades.map((x) => `${x.label} ${x.grade}`).join(', ')); for (const l of old.good) console.log(' +', l.text); for (const l of old.bad) console.log(' -', l.text); for (const l of old.items) console.log(' item', l.text) }
  console.log(`deaths (win points each, from ranked games near the player's rank):`)
  for (const d of p.deaths) console.log(` ${clock(d.t)} cost ~${deathCost(d.t).toFixed(1)}pt | ${tags(d).join(', ') || 'no obvious cause'} | ${Math.round(d.hp * 100)}% health at start, ${d.allies} allies v ${d.foes} enemies within 40m, nearest mate ${d.nearestMate}m, alive ${d.aliveTeam}v${d.aliveFoes}, opened by ${H(d.first)}, damage ${Object.entries(d.by).sort((a, b) => b[1] - a[1]).map(([h, v]) => `${H(h)} ${v}`).join(' ')}, over ${d.fightS}s, unspent ${d.gold}, ult ${d.ult ? 'READY unused' : 'down'}, lead ${d.lead}k, dead ${d.wait}s (~${d.missed} souls missed), traded ${d.traded}`)
  console.log('team fights (5+ players):')
  for (const f of p.fights) console.log(` ${clock(f.t)} ${f.us}v${f.them} ${f.kills}-${f.deaths} ${!f.alive ? 'DEAD' : f.in ? `in${f.front ? ', in front' : ''}${f.died ? ', died' : ''}, nearest enemy ${f.foeDist}m, health ${Math.round(f.hp * 100)}%, ult ${f.ult ? 'ready' : 'down'}` : `NOT THERE (${f.away}m away)`}, unspent ${f.gold}`)
  console.log('sat on 4,800+ souls:', p.spells.map((x) => `${clock(x.from)}-${clock(x.to)} up to ${x.max}${x.shopped ? ' (passed a shop without buying)' : ''}`).join('; ') || 'never')
  console.log('buys:', p.buys.filter((b) => (N.item[b.i]?.c ?? 0) >= 1250).map((b) => `${clock(b.t)} ${N.item[b.i].n}`).join(', '))
  console.log('shop trips after 9:00:', p.trips.map((x) => `${clock(x.t)} ${x.c}${x.dead ? ' (right after dying)' : ''}`).join(', '))
  const lob = g.players.filter((x) => x !== p)
  console.log('in this game vs the other 11:', Object.keys(p.m).map((k) => `${k} ${p.m[k]} (${mean(lob.map((x) => x.m[k]).filter((v) => v != null))?.toFixed(1)})`).join(', '))
}

// pattern: last games on each hero vs Oracle+ on that hero
const LOW = new Set(['unspent', 'over4800', 'lowHp', 'unseen', 'fightsDead', 'ultIdle', 'danger', 'deadS', 'd10', 'shopDead', 'fightGold']) // lower is better; front and parry are neither
const P = peers()
for (const hero of [...new Set(mine.map((x) => x.p.hero))]) {
  const me = mine.filter((x) => x.p.hero === hero).map((x) => x.p)
  // only games already downloaded; facts() recomputes them when the numbers' definitions change
  const have = (P[hero] ?? []).filter((x) => fs.existsSync(`${CACHE}/raw2-${x.id}.json.gz`)), them = []
  for (const x of have) { const p = (await facts(x.id)).players.find((p) => p.acc === x.acc && p.hero === hero); if (p) them.push(p) }
  if (me.length < 2 || them.length < 6) continue
  console.log(`\n=== ${H(hero)}: last ${me.length} ranked games vs ${them.length} Oracle+ games (z = how sure; under 2 may be luck)`)
  const rows = Object.keys(me[0].m).map((k) => {
    const a = me.map((p) => p.m[k]).filter((v) => v != null), b = them.map((p) => p.m[k]).filter((v) => v != null)
    if (a.length < 2 || b.length < 5) return null
    const v = (x) => { const m = mean(x); return x.reduce((s, y) => s + (y - m) ** 2, 0) / (x.length - 1) }
    const z = (mean(a) - mean(b)) / Math.sqrt(v(a) / a.length + v(b) / b.length || 1)
    return { k, you: +mean(a).toFixed(1), them: +mean(b).toFixed(1), z: +z.toFixed(1), better: ['front', 'parry'].includes(k) ? '' : (LOW.has(k) ? z < 0 : z > 0) ? 'better' : 'worse' }
  }).filter(Boolean).sort((x, y) => Math.abs(y.z) - Math.abs(x.z))
  for (const r of rows) console.log(` ${r.k}: you ${r.you}, them ${r.them}, z ${r.z} ${r.better}`)
  const share = (ps) => { const d = ps.flatMap((p) => p.deaths), c = {}; for (const x of d) for (const t of tags(x)) c[t] = (c[t] ?? 0) + 1; return [d.length, c] }
  const [nd, c] = share(me), [td, tc] = share(them)
  console.log(` deaths: you ${nd} (${(nd / me.length).toFixed(1)} a game), them ${(td / them.length).toFixed(1)} a game`)
  for (const t of new Set([...Object.keys(c), ...Object.keys(tc)])) console.log(`  ${t}: you ${(((c[t] ?? 0) / nd) * 100).toFixed(0)}% (${((c[t] ?? 0) / me.length).toFixed(1)} a game), them ${(((tc[t] ?? 0) / td) * 100).toFixed(0)}% (${((tc[t] ?? 0) / them.length).toFixed(1)} a game)`)
}

console.log(`\n=== what deaths cost, all ${mine.length} games (win points a game; causes overlap)`)
const all = {}; for (const { p } of mine) for (const d of p.deaths) for (const t of ['all deaths', ...tags(d)]) all[t] = (all[t] ?? 0) + deathCost(d.t)
for (const [t, v] of Object.entries(all).sort((a, b) => b[1] - a[1])) console.log(` ${t}: ${(v / mine.length).toFixed(1)}`)
console.log('\n=== game by game (newest first)')
for (const { g, p } of mine) console.log(` ${g.id} ${new Date(g.start * 1000).toISOString().slice(5, 10)} ${H(p.hero)} ${p.win ? 'W' : 'L'} ${p.k}/${p.d}/${p.a} ` + ['unspent', 'over4800', 'openHp', 'fightsJoined', 'fightsDead', 'ultIdle', 'danger', 'kp'].map((k) => `${k} ${p.m[k]}`).join(' ') + ` hurt-deaths ${p.deaths.filter((d) => d.hp < 0.5).length} alone-deaths ${p.deaths.filter((d) => tags(d).includes('alone')).length}`)
for (const f of focus) { // [{ metric, label, target, better: 'low'|'high', since: ISO time, before }]
  const after = mine.filter((x) => x.g.start * 1000 >= Date.parse(f.since) && (!f.hero || f.hero === x.p.hero)).map((x) => (f.metric.startsWith('deaths:') ? x.p.deaths.filter((d) => tags(d).includes(f.metric.slice(7))).length : x.p.m[f.metric]))
  console.log(`FOCUS "${f.label}": before ${f.before}, target ${f.target}, since ${f.since.slice(0, 10)}: ${after.length ? after.join(', ') + ` (average ${mean(after).toFixed(1)})` : 'no games yet'}`)
}
console.log('\nnewest ranked ids reviewed here:', fresh.join(', '))

async function oldReview(id) {
  const f = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../Loungr/Code/server/vendor/lockr-coach.mjs')
  try { return await (await import(pathToFileURL(f))).reviewMatch(id, acc) } catch { return null }
}

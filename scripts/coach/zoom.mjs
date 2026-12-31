// One stretch of a match, step by step: node scripts/coach/zoom.mjs <account> <match> <from mm:ss> <to mm:ss> [step seconds]
// depth: 0 = own base, 50 = middle, 100 = enemy base. Distances in metres.
import { names, raw } from './game.mjs'
const [acc, id, a, b, step = 5] = process.argv.slice(2)
const toS = (x) => x.split(':').reduce((m, s) => m * 60 + +s, 0), clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, '0')}`
const [R, N] = await Promise.all([raw(+id), names()]), H = (p) => N.hero[p?.hero_id] ?? '?'
const sec = (tick) => { let p = 0; for (const x of R.pauses) if (x.tick <= tick) p = x.pt ?? 0; return (tick - p) / 64 }
const byHero = new Map(R.meta.players.map((p) => [p.hero_id, p])), pawn = new Map(), ctrl = new Map()
for (const [, e, h, pw] of R.ctrl) if (byHero.has(h)) { pawn.set(pw, byHero.get(h)); ctrl.set(e, byHero.get(h)) }
const S = new Map(R.meta.players.map((p) => [p, []])), C = new Map(R.meta.players.map((p) => [p, []]))
for (const [tick, e, x, y, , hp, , gold] of R.pawns) { const p = pawn.get(e); if (p) S.get(p)[Math.round(sec(tick))] = { x, y, hp, gold } }
for (const [tick, e, , , nw, , , , mh] of R.ctrl) { const p = ctrl.get(e); if (p) C.get(p)[Math.round(sec(tick))] = { nw, mh } }
const last = (m, p, t) => { const l = m.get(p); for (let i = t; i >= 0 && i > t - 120; i--) if (l[i]) return l[i]; return null }
const dead = (p, t) => p.death_details.some((d) => t >= d.game_time_s && t < d.game_time_s + d.death_duration_s)
const me = R.meta.players.find((p) => p.account_id === +acc), m = (u, v) => Math.hypot(u.x - v.x, u.y - v.y) / 39.37
const depth = (s) => Math.round(50 + ((me.team === 0 ? 1 : -1) * s.y * 50) / 8000)
const from = toS(a), to = toS(b)
for (let t = from; t <= to; t += +step) {
  const s = last(S, me, t), c = last(C, me, t); if (!s) continue
  const who = (team) => R.meta.players.filter((p) => p !== me && p.team === team && !dead(p, t)).map((p) => [H(p), m(last(S, p, t) ?? { x: 1e6, y: 1e6 }, s)]).filter(([, d]) => d < 70).sort((x, y) => x[1] - y[1]).map(([n, d]) => `${n} ${d.toFixed(0)}`).join(', ')
  const lead = R.meta.players.reduce((x, p) => x + (p.team === me.team ? 1 : -1) * (last(C, p, t)?.nw ?? 0), 0)
  console.log(`${clock(t)} ${dead(me, t) ? 'DEAD' : `x${(s.x / 1000).toFixed(1)} depth ${depth(s)} hp ${Math.round((100 * s.hp) / (c?.mh || 1))}%`} unspent ${s.gold} worth ${c?.nw} lead ${(lead / 1000).toFixed(1)}k | mates ${who(me.team) || '-'} | enemies ${who(1 - me.team) || '-'} | down ${R.meta.players.filter((p) => p.team === me.team && dead(p, t)).length}v${R.meta.players.filter((p) => p.team !== me.team && dead(p, t)).length}`)
  for (const k of R.kills) { const kt = sec(k.tick); if (kt >= t && kt < t + +step) console.log(`   ${clock(kt)} ${H(pawn.get(k.k))} killed ${H(pawn.get(k.v))}${pawn.get(k.v)?.team === me.team ? ' (your side)' : ''}`) }
  for (const o of R.bosses) { const kt = sec(o.tick); if (kt >= t && kt < t + +step) console.log(`   ${clock(kt)} objective down, ${o.team === 4 ? 'mid boss' : o.team - 2 === me.team ? 'YOURS' : 'theirs'} (class ${o.c})`) }
}

// One match, second by second, for all 12 players: replay (demo.mjs) + match file. `facts(id)` is kept in the cache for good.
import fs from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { CACHE, demo, getJson } from './demo.mjs'
const API = 'https://api.deadlock-api.com/v1'
const VERSION = 5
const M = 39.37 // game units in a metre
const B = 'CBodyComponent__m_', G = 'm_PlayerDataGlobal__m_'
const cached = async (name, days, load) => {
  const f = `${CACHE}/${name}.json`
  if (fs.existsSync(f) && Date.now() - fs.statSync(f).mtimeMs < days * 86400e3) return JSON.parse(fs.readFileSync(f, 'utf8'))
  const v = await load(); fs.writeFileSync(f, JSON.stringify(v)); return v
}
export const names = async () => {
  const [h, i] = await Promise.all([
    cached('heroes', 7, async () => Object.fromEntries((await getJson(`${API}/assets/heroes`)).map((x) => [x.id, x.name]))),
    cached('items', 7, async () => Object.fromEntries((await getJson(`${API}/assets/items`)).map((x) => [x.id, { n: x.name, c: x.cost ?? 0, k: x.class_name }]))),
  ])
  return { hero: h, item: i }
}
const median = (a) => { const s = a.filter((x) => x != null && isFinite(x)).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null }
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null)
const r1 = (x, d = 1) => (x == null ? null : +x.toFixed(d))

/** Replay rows + match file, kept gzipped so follow-up questions need no new download. */
export async function raw(id) {
  const f = `${CACHE}/raw2-${id}.json.gz`
  if (fs.existsSync(f)) return JSON.parse(gunzipSync(fs.readFileSync(f)))
  const [meta, a, pawns, ctrl] = await Promise.all([
    getJson(`${API}/matches/${id}/metadata`),
    demo(id, [
      `select m_pGameRules__m_nTotalPausedTicks pt,min(tick) tick,max(m_pGameRules__m_flGameStartTime) gs from CCitadelGameRulesProxy group by m_pGameRules__m_nTotalPausedTicks order by tick`,
      `select tick,entindex_victim v,entindex_scorer k,entindex_assisters a,killfeed_gold g from HeroKilledEvent order by tick`,
      `select tick,objective_team team,entity_killed_class c,entity_position p from BossKilledEvent order by tick`,
      `select tick,entindex_victim v,entindex_attacker a,ability_id ab,health_lost d,victim_health_new hp from DamageEvent where victim_class=1 and attacker_class=1 order by tick`,
      `select m_hOwnerEntity own,m_flCooldownStart cs,min(tick) tick from CCitadel_Ability_MeleeParry where m_flCooldownStart>0 group by m_hOwnerEntity,m_flCooldownStart`,
      `select tick,userid u,ability_id i,sell from ItemPurchaseNotificationEvent order by tick`,
    ]),
    demo(id, [`select tick,entity_index e,${B}cellX cx,${B}vecX vx,${B}cellY cy,${B}vecY vy,m_angClientCamera__y cam,m_iHealth hp,m_iMaxHealth mhp,m_nCurrencies cur,m_bInItemShopZone shop from CCitadelPlayerPawn where tick%64=0`]),
    demo(id, [`select tick,entity_index e,${G}nHeroID hero,m_hHeroPawn pawn,${G}iGoldNetWorth nw,${G}bAlive alive,${G}flUltimateCooldownEnd ult,${G}bUltimateTrained ut,${G}iHealthMax mh from CCitadelPlayerController where tick%64=0 and ${G}nHeroID>0`]),
  ])
  const mi = meta.match_info
  delete mi.damage_matrix; delete mi.match_paths
  const out = { id, meta: mi, pauses: a[0], kills: a[1], bosses: a[2], dmg: a[3], parry: a[4], buys: a[5],
    // columns as arrays keep the file small
    pawns: pawns[0].map((r) => [r.tick, r.e, Math.round((r.cx - 64) * 512 + r.vx), Math.round((r.cy - 64) * 512 + r.vy), Math.round(r.cam), r.hp, r.mhp, r.cur?.[0] ?? null, r.shop ? 1 : 0]),
    ctrl: ctrl[0].map((r) => [r.tick, r.e, r.hero, r.pawn % 16384, r.nw, r.alive ? 1 : 0, r.ult, r.ut ? 1 : 0, r.mh]) }
  fs.writeFileSync(f, gzipSync(JSON.stringify(out)))
  return out
}

export async function facts(id, { fresh = false } = {}) {
  const f = `${CACHE}/facts-${id}.json`
  if (!fresh && fs.existsSync(f)) { const c = JSON.parse(fs.readFileSync(f, 'utf8')); if (c.version === VERSION) return c }
  const R = await raw(id), cost = (await names()).item
  const mi = R.meta
  const sec = (tick) => { let p = 0; for (const x of R.pauses) if (x.tick <= tick) p = x.pt ?? 0; return (tick - p) / 64 }
  const gs = Math.max(...R.pauses.map((p) => p.gs ?? 0))
  const D = mi.duration_s
  // players: match file rows joined to replay entities by hero (a hero is in a match once)
  const P = mi.players.map((p) => ({ slot: p.player_slot, acc: p.account_id, hero: p.hero_id, team: p.team, meta: p, s: [] }))
  const byHero = new Map(P.map((p) => [p.hero, p])), byPawn = new Map(), byCtrl = new Map()
  for (const [, e, hero, pawn] of R.ctrl) { const p = byHero.get(hero); if (p) { byPawn.set(pawn, p); byCtrl.set(e, p) } }
  for (const [tick, e, x, y, cam, hp, mhp, gold, shop] of R.pawns) { const p = byPawn.get(e), t = Math.round(sec(tick)); if (p && t >= 0 && t <= D) p.s[t] = { x, y, cam, hp, mhp, gold, shop } }
  // an entity with nothing new to say has no row (dead players mostly), so every second carries the last known values on
  for (const p of P) p.c = []
  for (const [tick, e, , , nw, alive, ult, ut, mh] of R.ctrl) { const p = byCtrl.get(e), t = Math.round(sec(tick)); if (p && t >= 0 && t <= D) p.c[t] = { nw, up: !!alive, ult: ult - gs, ut, mh } }
  for (const p of P) {
    const away = (p.meta.death_details ?? []).map((d) => [d.game_time_s, d.game_time_s + d.death_duration_s])
    let a = null, c = null
    for (let t = 0; t <= D; t++) {
      a = p.s[t] ?? a; c = p.c[t] ?? c
      if (!a || !c) { p.s[t] = undefined; continue }
      const dead = away.some(([x, y]) => t >= x && t < y)
      p.s[t] = { ...a, shop: p.s[t]?.shop ?? 0, nw: c.nw, mhp: Math.max(c.mh ?? 0, 1), alive: !dead && a.hp > 0, ut: c.ut, ultReady: !!c.ut && c.ult <= t }
    }
  }
  const at = (p, t) => p.s[t] ?? p.s[t - 1] ?? p.s[t + 1]
  const alive = (p, t) => !!at(p, t)?.alive
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) / M
  const near = (p, t, team, m) => { const me = at(p, t); return me ? P.filter((q) => q !== p && q.team === team && alive(q, t) && dist(at(q, t), me) <= m) : [] }
  const lead = (team, t) => { let l = 0; for (const p of P) l += (p.team === team ? 1 : -1) * (at(p, t)?.nw ?? 0); return l }
  const dmg = R.dmg.map((d) => ({ t: sec(d.tick), v: byPawn.get(d.v), a: byPawn.get(d.a), d: d.d, ab: d.ab, hp: d.hp })).filter((d) => d.v && d.a && d.v.team !== d.a.team && d.t >= 0)
  const kills = R.kills.map((k) => ({ t: sec(k.tick), v: byPawn.get(k.v), k: byPawn.get(k.k), a: (k.a ?? []).map((x) => byPawn.get(x)), g: k.g ?? 0 })).filter((k) => k.v && k.t >= 0)
  const bosses = R.bosses.map((b) => ({ t: sec(b.tick), side: b.team, c: b.c, x: b.p?.x, y: b.p?.y }))

  // fights: kills close in time and place; who was there when it began
  const fights = []
  for (const k of kills) {
    const pos = at(k.v, Math.floor(k.t) - 1); if (!pos) continue
    const last = fights.find((f) => k.t - f.end <= 12 && Math.hypot(f.x - pos.x, f.y - pos.y) / M < 50)
    if (last) { last.end = k.t; last.kills.push(k) } else fights.push({ start: k.t, end: k.t, x: pos.x, y: pos.y, kills: [k] })
  }
  for (const f of fights) {
    const t = Math.max(0, Math.floor(f.start) - 6)
    f.t0 = t
    f.d = new Map(P.map((p) => [p, alive(p, t) ? dist(at(p, t), f) : null]))
    f.in = P.filter((p) => { const d = f.d.get(p); return (d != null && d <= 45) || dmg.some((x) => x.a === p && x.t >= t && x.t <= f.end + 2 && f.kills.some((k) => k.v === x.v || k.k === x.v)) })
    f.lost = [0, 1].map((tm) => f.kills.filter((k) => k.v.team === tm).length)
  }

  const out = { version: VERSION, id, start: mi.start_time, dur: D, winner: mi.winning_team, players: [] }
  for (const p of P) {
    const foe = 1 - p.team, secs = p.s.map((s, t) => ({ ...s, t })).filter((s) => s && s.nw != null)
    const late = secs.filter((s) => s.t >= 540)
    const liveLate = late.filter((s) => s.alive)
    // unspent souls and the longest spells sitting on 4,800+
    const spells = []; for (const s of late) { if (s.gold >= 4800) { const l = spells.at(-1); if (l && s.t - l.to <= 5) { l.to = s.t; l.max = Math.max(l.max, s.gold) } else spells.push({ from: s.t, to: s.t, max: s.gold }) } }
    // every time a fight with enemy heroes opens for them: health, first hit on them from outside the camera
    const mine = dmg.filter((d) => d.a === p || d.v === p)
    const opens = []; let prev = -99
    for (const d of mine) { if (d.t - prev > 12) { const s = at(p, Math.floor(d.t) - 1); if (s?.alive) opens.push({ t: d.t, hp: s.hp / s.mhp, hit: d.v === p, unseen: d.v === p ? unseen(p, d) : null }) } prev = d.t }
    function unseen(q, d) { const s = at(q, Math.floor(d.t) - 1), a = at(d.a, Math.floor(d.t) - 1); if (!s || !a || s.cam == null) return null; let x = (Math.atan2(a.y - s.y, a.x - s.x) * 180) / Math.PI - s.cam; x = Math.abs(((x + 540) % 360) - 180); return x > 60 }
    const deaths = kills.filter((k) => k.v === p).map((k) => {
      const hits = dmg.filter((d) => d.v === p && d.t <= k.t + 0.5 && d.t > k.t - 30)
      let i = hits.length - 1; while (i > 0 && hits[i].t - hits[i - 1].t <= 6) i--
      const first = hits[i], t0 = Math.floor(first?.t ?? k.t - 5), s = at(p, t0 - 1) ?? at(p, t0)
      const allies = near(p, t0, p.team, 40), foes = near(p, t0, foe, 40), end = Math.floor(k.t)
      const mates = P.filter((q) => q !== p && q.team === p.team && alive(q, t0)).map((q) => dist(at(q, t0), s ?? at(p, end - 1)))
      const by = {}; for (const h of hits.slice(i)) by[h.a.hero] = (by[h.a.hero] ?? 0) + h.d
      const wait = p.meta.death_details?.find((x) => Math.abs(x.game_time_s - k.t) <= 3)?.death_duration_s ?? 0, rate = ((at(p, end - 1)?.nw ?? 0) - (at(p, Math.max(0, end - 240))?.nw ?? 0)) / 240
      return { t: end, fightS: r1(k.t - (first?.t ?? k.t)), hp: r1(s ? s.hp / s.mhp : null, 2), allies: allies.length, foes: foes.length, nearestMate: r1(mates.length ? Math.min(...mates) : null, 0),
        aliveTeam: P.filter((q) => q.team === p.team && alive(q, t0)).length, aliveFoes: P.filter((q) => q.team === foe && alive(q, t0)).length,
        unseen: first ? unseen(p, first) : null, first: first?.a.hero ?? null, killer: k.k?.hero ?? null, by, gold: s?.gold ?? null, ult: !!s?.ultReady, lead: Math.round(lead(p.team, t0) / 100) / 10,
        x: s?.x, y: s?.y, gave: k.g, wait, missed: Math.max(0, Math.round(rate * wait)), traded: kills.filter((q) => q.v.team === foe && Math.abs(q.t - k.t) <= 10).length }
    })
    const teamFights = fights.filter((f) => f.in.length >= 5)
    const fightRows = teamFights.map((f) => {
      const inIt = f.in.includes(p), us = f.in.filter((q) => q.team === p.team).length, them = f.in.length - us, s = at(p, f.t0)
      const toFoe = (q) => Math.min(...f.in.filter((z) => z.team === foe && at(z, f.t0)).map((z) => dist(at(z, f.t0), at(q, f.t0) ?? { x: 1e9, y: 1e9 })))
      return { t: Math.round(f.start), in: inIt, alive: alive(p, f.t0), away: r1(f.d.get(p), 0), us, them, won: f.lost[foe] - f.lost[p.team], kills: f.lost[foe], deaths: f.lost[p.team], died: f.kills.some((k) => k.v === p), hp: s ? r1(s.hp / s.mhp, 2) : null, ult: !!s?.ultReady, gold: s?.gold ?? null,
        front: inIt && alive(p, f.t0) ? f.in.filter((q) => q.team === p.team && toFoe(q) < toFoe(p)).length === 0 : null, foeDist: inIt && alive(p, f.t0) ? r1(toFoe(p), 0) : null }
    })
    const awake = fightRows.filter((f) => f.alive), ultS = liveLate.filter((s) => s.ut)
    const danger = liveLate.filter((s) => s.t % 2 === 0 && near(p, s.t, foe, 40).length >= 2 && near(p, s.t, p.team, 40).length === 0).length * 2
    // buys come from the match file: the replay's purchase events miss some. A trip = buys within 45 s of each other
    const buys = (p.meta.items ?? []).filter((b) => cost[b.item_id]?.c).map((b) => ({ t: b.game_time_s, i: b.item_id })).sort((a, b) => a.t - b.t)
    const trips = []; for (const b of buys) { const l = trips.at(-1); if (l && b.t - l.end <= 45) { l.end = b.t; l.c += cost[b.i].c } else trips.push({ t: b.t, end: b.t, c: cost[b.i].c }) }
    for (const x of trips) x.dead = (p.meta.death_details ?? []).some((d) => x.t >= d.game_time_s && x.t <= d.game_time_s + d.death_duration_s + 30)
    const big = trips.filter((x) => x.t >= 540 && x.c >= 1250), aliveMin = liveLate.length / 60
    const last = p.meta.stats.at(-1), kd = opens.filter((o) => o.hit && o.unseen != null)
    out.players.push({ acc: p.acc, hero: p.hero, team: p.team, lane: p.meta.assigned_lane, win: p.team === mi.winning_team, k: p.meta.kills, d: p.meta.deaths, a: p.meta.assists, souls: p.meta.net_worth, badge: p.meta.player_rank_data?.initial_display_rank ?? null,
      m: { // comparable numbers
        unspent: r1(mean(late.map((s) => s.gold)), 0), over4800: r1(mean(late.map((s) => (s.gold >= 4800 ? 100 : 0)))), openHp: r1(100 * mean(opens.filter((o) => o.t >= 180).map((o) => o.hp))), lowHp: r1(100 * mean(liveLate.map((s) => (s.hp / s.mhp < 0.4 ? 1 : 0)))),
        unseen: kd.length ? r1(100 * mean(kd.map((o) => (o.unseen ? 1 : 0)))) : null, fightsJoined: awake.length ? r1(100 * mean(awake.map((f) => (f.in ? 1 : 0)))) : null, fightsDead: r1(100 * mean(fightRows.map((f) => (f.alive ? 0 : 1)))), front: r1(100 * mean(fightRows.filter((f) => f.front != null).map((f) => (f.front ? 1 : 0)))),
        ultIdle: ultS.length ? r1(100 * mean(ultS.map((s) => (s.ultReady ? 1 : 0)))) : null, danger: r1((danger / Math.max(60, liveLate.length)) * 600, 0), deadS: secs.filter((s) => s.t > 0 && !s.alive).length,
        fightGold: r1(mean(fightRows.filter((f) => f.in && f.alive && f.t >= 900 && f.gold != null).map((f) => f.gold)), 0),
        shopDead: big.length ? r1((100 * big.filter((x) => x.dead).length) / big.length) : null, shopTrips: r1((10 * big.filter((x) => !x.dead).length) / Math.max(1, aliveMin), 2),
        parry: R.parry.filter((x) => byPawn.get(x.own % 16384) === p).length, kp: r1((100 * (p.meta.kills + p.meta.assists)) / Math.max(1, kills.filter((k) => k.v.team === foe).length)), objDmg: last?.boss_damage ?? null, soulsMin: r1(p.meta.net_worth / (D / 60), 0), d10: r1((p.meta.deaths / D) * 600, 2) },
      deaths, fights: fightRows, spells: spells.filter((s) => s.to - s.from >= 45).map((s) => ({ ...s, shopped: p.s.slice(s.from, Math.max(s.from, s.to - 20)).some((x) => x?.shop) })),
      buys, trips: big,
      souls5: [300, 600, 900, 1200, 1500, 1800, 2100, 2400].filter((t) => t <= D).map((t) => at(p, t)?.nw ?? null) })
  }
  out.leads = Array.from({ length: Math.floor(D / 60) + 1 }, (_, i) => Math.round(lead(0, i * 60) / 100) / 10)
  out.bosses = bosses.map((b) => ({ t: Math.round(b.t), side: b.side, c: b.c }))
  fs.writeFileSync(f, JSON.stringify(out))
  return out
}
export { median, mean, r1 }

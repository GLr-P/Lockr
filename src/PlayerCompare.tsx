// Player comparisons: a top player's typical build path (with import into the build helper), your stats next to theirs,
// and how a player's per-game numbers compare with every rank and with pros.
import { useMemo, useState } from 'react'
import { STATS, type PeerHero, type PlayerHero } from './Analysis'
import { get } from './api'
import { useLoad } from './BuildExplorer'
import { filterParams, type Assets, type Filters, type Item } from './data'
import { cat, loadBuild, PHASE_NAMES, PHASE_RANGE, saveBuild, type Build } from './helper/build'
import { proAccountIds } from './known'
import { meId } from './me'
import { abilityOrders, playerItems } from './players'
import type { Scope } from './queries'
import { compact, pct } from './stats'

const CORE = 0.4 // bought in this share of their games or more: part of the path
const OPTION = 0.12 // from here up to CORE: an option they sometimes take
const phaseOf = (s: number) => (s < 12 * 60 ? 0 : s < 20 * 60 ? 1 : s < 26 * 60 ? 2 : 3)
const minutes = (s: number) => `${Math.round(s / 60)}m`

interface PathItem {
  item: Item
  share: number
  at: number
  wr: number
}

/** A player's usual build on the hero, by phase, from what they buy and when; can be copied into the build helper. */
export function TypicalPath({ scope, accountId, name, games, openHelper }: { scope: Scope; accountId: number; name: string; games: number; openHelper: () => void }) {
  const { assets } = scope
  const data = useLoad(() => Promise.all([playerItems(scope, [accountId]), abilityOrders(scope, [accountId])]), [scope, accountId])
  const path = useMemo(() => {
    const phases = [0, 1, 2, 3].map(() => ({ core: [] as PathItem[], options: [] as PathItem[] }))
    for (const r of data.data?.[0] ?? []) {
      const item = assets.itemById.get(r.item_id)
      if (!item || !r.avg_buy_time_s || !games) continue
      const share = Math.min(1, r.matches / games)
      if (share < OPTION) continue
      const x = { item, share, at: r.avg_buy_time_s, wr: r.wins / r.matches }
      const ph = phases[phaseOf(r.avg_buy_time_s)]
      ;(share >= CORE ? ph.core : ph.options).push(x)
    }
    for (const ph of phases) {
      ph.core.sort((a, b) => a.at - b.at)
      ph.options = ph.options.sort((a, b) => b.share - a.share).slice(0, 6)
    }
    return phases
  }, [data.data, assets, games])
  const topOrder = useMemo(() => [...(data.data?.[1] ?? [])].sort((a, b) => b.matches - a.matches)[0], [data.data])
  const hero = assets.heroById.get(scope.heroId)!
  const [done, setDone] = useState(false)

  const importIt = () => {
    if (loadBuild(hero) && !confirm(`Replace your saved ${hero.name} build in the build helper with ${name}'s path?`)) return
    const note = (x: PathItem) => `${name}: ${pct(x.share, 0)} of games, around ${minutes(x.at)}`
    const b: Build = {
      name: `${name}'s ${hero.name}`,
      desc: `Typical path of ${name} over ${games} games, from Lockr`,
      cats: path.flatMap((ph, i) => [
        ...(ph.core.length ? [cat(PHASE_NAMES[i], i, false, ph.core.map((x) => ({ id: x.item.id, note: note(x) })))] : []),
        ...(ph.options.length ? [cat(`${PHASE_NAMES[i]} options`, i, true, ph.options.map((x) => ({ id: x.item.id, note: note(x) })))] : []),
      ]),
      abilities: topOrder?.abilities ?? [],
    }
    saveBuild(hero.id, b)
    setDone(true)
    openHelper()
  }

  if (data.error) return <p className="error">Couldn't load their items: {data.error}</p>
  if (!data.data) return <p className="muted">Loading their build path…</p>
  const empty = path.every((p) => !p.core.length && !p.options.length)
  return (
    <div className="tpath">
      <div className="tpath-head">
        <h3>Typical build path</h3>
        <button className="primary" disabled={empty} onClick={importIt}>
          {done ? 'Imported' : 'Import to build helper'}
        </button>
      </div>
      <p className="muted small">
        Items they buy in at least {pct(CORE, 0)} of their {games} games, in order of when they usually buy them. Faded: options they take in {pct(OPTION, 0)}–{pct(CORE, 0)} of games.
      </p>
      {empty && <p className="muted">Not enough games to see a pattern.</p>}
      <div className="tpath-phases">
        {path.map((ph, i) => (
          <div key={i} className="tpath-phase">
            <b>{PHASE_NAMES[i]}</b>
            <small className="muted">{PHASE_RANGE[i]}</small>
            <div className="tpath-items">
              {ph.core.map((x) => (
                <PathTile key={x.item.id} x={x} />
              ))}
              {!ph.core.length && <small className="muted">nothing every game</small>}
            </div>
            {ph.options.length > 0 && (
              <div className="tpath-items opt">
                {ph.options.map((x) => (
                  <PathTile key={x.item.id} x={x} />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function PathTile({ x }: { x: PathItem }) {
  return (
    <div className={`ptile slot-${x.item.slot}`} title={`${x.item.name}: bought in ${pct(x.share, 0)} of games, around ${minutes(x.at)}, ${pct(x.wr, 0)} win when bought`}>
      <img src={x.item.icon} alt="" />
      <small>{minutes(x.at)}</small>
      <small className="muted">{pct(x.share, 0)}</small>
    </div>
  )
}

/* ---------- your stats next to theirs ---------- */

const show = (key: string, v: number) => (key === 'wr' || key === 'acc' ? pct(v) : v >= 1000 ? compact(v) : v >= 100 ? String(Math.round(v)) : v.toFixed(1))
const NEUTRAL = new Set(['taken']) // more damage taken is a role, not good or bad

/** Your numbers on this hero next to another player's, card by card. */
export function CompareStats({ assets, filters, heroId, them, themName }: { assets: Assets; filters: Filters; heroId: number; them: number; themName: string }) {
  const me = meId()
  const data = useLoad(async () => {
    if (!me) return null
    const p = filterParams({ ...filters, minTier: 0, maxTier: 11 }, assets)
    return get<(PlayerHero & { account_id: number })[]>('/v1/players/hero-stats', { account_ids: [me, them].sort((a, b) => a - b), game_mode: p.game_mode, match_mode: p.match_mode, min_unix_timestamp: p.min_unix_timestamp })
  }, [me, them, filters])
  const hero = assets.heroById.get(heroId)!
  if (!me)
    return (
      <p className="muted">
        Add yourself in <a href="#tab=me">Me &amp; friends</a> and mark the profile as you, then come back to compare.
      </p>
    )
  if (data.error) return <p className="error">{data.error}</p>
  if (!data.data) return <p className="muted">Loading both players…</p>
  const mine = data.data.find((h) => h.account_id === me && h.hero_id === heroId)
  const theirs = data.data.find((h) => h.account_id === them && h.hero_id === heroId)
  if (!mine) return <p className="muted">You have no {hero.name} games in the chosen time window yet.</p>
  if (!theirs) return <p className="muted">No {hero.name} games for them in the chosen time window.</p>
  return (
    <div className="cmp">
      <p className="muted small">
        Per game on {hero.name}: you over {mine.matches_played} games, {themName} over {theirs.matches_played}. Green: you're ahead.
      </p>
      <div className="hp-stats">
        {STATS.map((st) => {
          const a = st.me(mine)
          const b = st.me(theirs)
          if (!isFinite(a) || !isFinite(b)) return null
          const diff = b ? a / b - 1 : 0
          const ahead = st.low ? diff < -0.03 : diff > 0.03
          const behind = st.low ? diff > 0.03 : diff < -0.03
          const tone = NEUTRAL.has(st.key) ? 'muted' : ahead ? 'good' : behind ? 'bad' : 'muted'
          const max = Math.max(a, b) || 1
          return (
            <div key={st.key} className="hp-stat cmp-stat">
              <small className="muted">{st.label}</small>
              <div className="cmp-row">
                <span>You</span>
                <i style={{ width: `${(a / max) * 100}%` }} className="cmp-you" />
                <b>{show(st.key, a)}</b>
              </div>
              <div className="cmp-row">
                <span>Them</span>
                <i style={{ width: `${(b / max) * 100}%` }} className="cmp-them" />
                <b>{show(st.key, b)}</b>
              </div>
              <small className={tone}>{Math.abs(diff) < 0.005 ? 'same' : `you ${Math.abs(Math.round(diff * 100))}% ${diff > 0 ? 'more' : 'less'}`}</small>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ---------- a player against every rank and pros ---------- */

// every rank wins about half its games, so win rate says nothing here (a function: Analysis and this file import each other)
const ladderStats = () => STATS.filter((s) => s.key !== 'wr')
type LadderStat = (typeof STATS)[number]
const RATIO = new Set(['acc']) // already a rate: not scaled by game length
const PER = 30 // numbers are shown per 30 minutes of game
interface GameRow {
  bucket: number
  total_matches: number
  avg_duration_s: number
}

/** Adds up hero-stats rows per hero (badge buckets of one tier into one row). */
function sumByHero(rows: PeerHero[]): PeerHero[] {
  const by = new Map<number, PeerHero>()
  for (const r of rows) {
    const x = by.get(r.hero_id)
    if (!x) by.set(r.hero_id, { ...r })
    else for (const k of Object.keys(r) as (keyof PeerHero)[]) if (k !== 'hero_id' && typeof r[k] === 'number') (x[k] as number) += r[k] as number
  }
  return [...by.values()]
}

/**
 * How a player's numbers compare with each rank and with pros, per 30 minutes of game (higher ranks play shorter games,
 * so per-game numbers would favour low ranks). Each group's number is taken on the player's own heroes, weighted by how
 * often the player plays each, so a support main is compared with supports.
 */
export function RankLadder({ assets, filters, accountId }: { assets: Assets; filters: Filters; accountId: number }) {
  const tiers = useMemo(() => assets.ranks.filter((r) => r.tier >= 1 && r.tier <= 11), [assets])
  const data = useLoad(async () => {
    const any = filterParams({ ...filters, minTier: 0, maxTier: 11 }, assets)
    const ids = await proAccountIds().catch(() => [] as number[])
    const [mine, byBadge, lengths, pros, proLength] = await Promise.all([
      get<PlayerHero[]>('/v1/players/hero-stats', { account_ids: [accountId], game_mode: any.game_mode, match_mode: any.match_mode, min_unix_timestamp: any.min_unix_timestamp }),
      get<(PeerHero & { bucket: number })[]>('/v1/analytics/hero-stats', { ...any, bucket: 'avg_badge' }),
      get<GameRow[]>('/v1/analytics/game-stats', { ...any, bucket: 'avg_badge' }),
      ids.length ? get<PeerHero[]>('/v1/analytics/hero-stats', { ...any, account_ids: ids }).catch(() => [] as PeerHero[]) : Promise.resolve([] as PeerHero[]),
      ids.length ? get<GameRow[]>('/v1/analytics/game-stats', { ...any, account_ids: ids }).catch(() => [] as GameRow[]) : Promise.resolve([] as GameRow[]),
    ])
    const tierOf = (badge: number) => Math.floor(badge / 10)
    const groups = tiers.map((t) => sumByHero(byBadge.filter((r) => tierOf(r.bucket) === t.tier)))
    const minutesOf = (rows: GameRow[]) => {
      const n = rows.reduce((a, r) => a + r.total_matches, 0)
      return n ? rows.reduce((a, r) => a + r.avg_duration_s * r.total_matches, 0) / n / 60 : 0
    }
    const all = minutesOf(lengths)
    const durations = tiers.map((t) => minutesOf(lengths.filter((r) => tierOf(r.bucket) === t.tier)) || all)
    return { mine: mine.filter((h) => h.matches_played > 0 && assets.heroById.has(h.hero_id)), pros, groups, durations, proMinutes: minutesOf(proLength) || all }
  }, [accountId, filters, tiers])

  const table = useMemo(() => {
    if (!data.data) return null
    const { mine, pros, groups, durations, proMinutes } = data.data
    const games = mine.reduce((a, h) => a + h.matches_played, 0)
    const minutes = mine.reduce((a, h) => a + h.time_played / 60, 0)
    if (!games || !minutes) return null
    // the player: totals over all their minutes, scaled to 30 minutes (rates such as accuracy: per-game average)
    const you = (st: LadderStat) => {
      const total = mine.reduce((a, h) => a + st.me(h) * h.matches_played, 0)
      return RATIO.has(st.key) ? total / games : (total / minutes) * PER
    }
    // a group: its per-game number on the player's heroes, weighted by the player's games, scaled by its game length
    const theirs = (rows: PeerHero[], gameMin: number, st: LadderStat) => {
      const by = new Map(rows.map((r) => [r.hero_id, r]))
      let sum = 0
      let w = 0
      for (const h of mine) {
        const r = by.get(h.hero_id)
        if (!r || r.matches < 30) continue
        const v = st.peer(r)
        if (!isFinite(v)) continue
        sum += v * h.matches_played
        w += h.matches_played
      }
      if (!w) return null
      return RATIO.has(st.key) ? sum / w : (sum / w / gameMin) * PER
    }
    const cols = [
      ...tiers.map((t, i) => ({ key: `t${t.tier}`, name: t.name, icon: t.icon, rows: groups[i], min: durations[i] })),
      { key: 'pros', name: 'Pros', icon: '', rows: pros, min: proMinutes },
    ]
    const rows = ladderStats().map((st) => {
      const v = you(st)
      const vals = cols.map((c) => theirs(c.rows, c.min, st))
      const better = vals.map((g) => (g == null || NEUTRAL.has(st.key) ? null : st.low ? v < g : v > g))
      // closest rank by value
      let like = -1
      let gap = Infinity
      vals.slice(0, tiers.length).forEach((g, i) => {
        if (g != null && Math.abs(g - v) < gap) (gap = Math.abs(g - v)), (like = i)
      })
      return { st, v, vals, better, like }
    })
    const beat = cols.map((_, i) => {
      const counted = rows.filter((r) => r.better[i] != null)
      return { n: counted.filter((r) => r.better[i]).length, of: counted.length }
    })
    // plays like: the highest rank they beat on at least half the numbers
    let level = -1
    beat.slice(0, tiers.length).forEach((b, i) => {
      if (b.of && b.n / b.of >= 0.5) level = i
    })
    return { cols, rows, beat, level, games }
  }, [data.data, tiers])

  if (data.error) return <p className="error">{data.error}</p>
  if (!table) return <p className="muted">{data.data ? 'No games in the chosen time window.' : 'Comparing with every rank…'}</p>
  const { cols, rows, beat, level, games } = table
  const lvl = level >= 0 ? cols[level] : null
  const proBeat = beat[cols.length - 1]
  return (
    <div className="ladder">
      <div className="ladder-head">
        {lvl ? (
          <>
            {lvl.icon && <img src={lvl.icon} alt="" />}
            <div>
              <small className="muted">Plays like</small>
              <b>{lvl.name}</b>
              <small className="muted">ahead of {lvl.name} players on {beat[level].n} of {beat[level].of} numbers</small>
            </div>
          </>
        ) : (
          <div>
            <small className="muted">Plays like</small>
            <b>below {cols[0].name}</b>
          </div>
        )}
        <div>
          <small className="muted">Against pros</small>
          <b>
            {proBeat.n} of {proBeat.of}
          </b>
          <small className="muted">numbers ahead</small>
        </div>
        <small className="muted ladder-note">
          {games} games. Numbers per 30 minutes of game, since higher ranks play shorter games. Each rank's numbers are taken on the same heroes, weighted by how often this player plays them. Win rate is left out: every rank wins about half its games.
        </small>
      </div>
      <div className="ladder-strip">
        {cols.map((c, i) => (
          <div key={c.key} className={`lad-col${i === level ? ' on' : ''}${c.key === 'pros' ? ' pros' : ''}`} title={`Ahead of ${c.name} on ${beat[i].n} of ${beat[i].of} numbers`}>
            {c.icon ? <img src={c.icon} alt="" /> : <span className="lad-pro">PRO</span>}
            <small>{c.name}</small>
            <div className="lad-bar">
              <i style={{ height: `${beat[i].of ? (beat[i].n / beat[i].of) * 100 : 0}%` }} />
            </div>
            <small className="muted">
              {beat[i].n}/{beat[i].of}
            </small>
          </div>
        ))}
      </div>
      <div className="ladder-table-wrap">
        <table className="ladder-table">
          <thead>
            <tr>
              <th>Per 30 min</th>
              <th>You</th>
              <th>Like</th>
              {cols.map((c) => (
                <th key={c.key} title={c.name}>
                  {c.icon ? <img src={c.icon} alt={c.name} /> : 'Pros'}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.st.key}>
                <td>{r.st.label}</td>
                <td>
                  <b>{show(r.st.key, r.v)}</b>
                </td>
                <td className="muted">{r.like >= 0 ? cols[r.like].name : ''}</td>
                {r.vals.map((g, i) => (
                  <td key={i} className={r.better[i] == null ? 'muted' : r.better[i] ? 'lad-good' : 'lad-bad'}>
                    {g == null ? '–' : show(r.st.key, g)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">Green: this player is ahead of that group. Red: behind. "Like": the rank whose number is closest.</p>
    </div>
  )
}

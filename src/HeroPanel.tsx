// Hero details from the tier list: every number worth knowing about one hero, each with how it ranks among all heroes and
// how it compares with a typical hero, plus lane, pros, high ranks, matchups and teammates.
import { useEffect } from 'react'
import { get, type Params } from './api'
import { useLoad } from './BuildExplorer'
import type { Assets } from './data'
import { ScoreBadge } from './helper/shared'
import { compact, pct, wilson } from './stats'

export interface StatRow {
  hero_id: number
  wins: number
  matches: number
  total_kills?: number
  total_deaths?: number
  total_assists?: number
  total_net_worth?: number
  total_last_hits?: number
  total_denies?: number
  total_player_damage?: number
  total_player_damage_taken?: number
  total_boss_damage?: number
  total_creep_damage?: number
  total_neutral_damage?: number
  total_max_health?: number
  total_shots_hit?: number
  total_shots_missed?: number
  total_permanent_buffs?: number
  total_first_permanent_buff_time_s?: number
  permanent_buff_timing_matches?: number
}
export interface PanelHero {
  hero: { id: number; name: string; icon: string }
  wr: number
  pick: number
  matches: number
  row: StatRow
  tier: string
  rank: number
  pro?: { pick: number; wr: number; m: number }
  high?: { pick: number; wr: number; m: number }
  lane?: { lead: number; wr: number; n: number }
  late: number | null
  flairs: string[]
  s: { points: number }
}
interface LaneDuo {
  hero_ids: number[]
  wins: number
  matches_played: number
  net_worth_diff: number
  sample_matches: number
}
interface Counter {
  hero_id: number
  enemy_hero_id: number
  wins: number
  matches_played: number
}
interface Synergy {
  hero_id1: number
  hero_id2: number
  wins: number
  matches_played: number
}

// every per-game stat: label, how to read it from a row, how to show it, and whether lower is better
const STATS: { key: string; label: string; get: (r: StatRow) => number | null; show: (v: number) => string; low?: boolean; neutral?: boolean; hint?: string }[] = [
  { key: 'k', label: 'Kills', get: (r) => (r.total_kills ?? 0) / r.matches, show: (v) => v.toFixed(1) },
  { key: 'd', label: 'Deaths', get: (r) => (r.total_deaths ?? 0) / r.matches, show: (v) => v.toFixed(1), low: true },
  { key: 'a', label: 'Assists', get: (r) => (r.total_assists ?? 0) / r.matches, show: (v) => v.toFixed(1) },
  { key: 'kda', label: 'KDA ratio', get: (r) => ((r.total_kills ?? 0) + (r.total_assists ?? 0)) / Math.max(1, r.total_deaths ?? 0), show: (v) => v.toFixed(2), hint: '(kills + assists) / deaths' },
  { key: 'souls', label: 'Souls', get: (r) => (r.total_net_worth ?? 0) / r.matches, show: compact },
  { key: 'lh', label: 'Last hits', get: (r) => (r.total_last_hits ?? 0) / r.matches, show: (v) => String(Math.round(v)) },
  { key: 'deny', label: 'Denies', get: (r) => (r.total_denies ?? 0) / r.matches, show: (v) => v.toFixed(1) },
  { key: 'dmg', label: 'Hero damage', get: (r) => (r.total_player_damage ?? 0) / r.matches, show: compact },
  { key: 'taken', label: 'Damage taken', get: (r) => (r.total_player_damage_taken ?? 0) / r.matches, show: compact, neutral: true, hint: 'more usually means a frontliner, not a weakness' },
  { key: 'obj', label: 'Objective damage', get: (r) => (r.total_boss_damage ?? 0) / r.matches, show: compact, hint: 'guardians, walkers, base' },
  { key: 'creep', label: 'Lane creep damage', get: (r) => (r.total_creep_damage ?? 0) / r.matches, show: compact },
  { key: 'jungle', label: 'Jungle damage', get: (r) => (r.total_neutral_damage ?? 0) / r.matches, show: compact, hint: 'damage to neutral camps' },
  { key: 'hp', label: 'Max health', get: (r) => (r.total_max_health ?? 0) / r.matches, show: compact, hint: 'at the end of the game' },
  { key: 'acc', label: 'Accuracy', get: (r) => ((r.total_shots_hit ?? 0) + (r.total_shots_missed ?? 0) ? (r.total_shots_hit ?? 0) / ((r.total_shots_hit ?? 0) + (r.total_shots_missed ?? 0)) : null), show: (v) => pct(v) },
  { key: 'buffs', label: 'Permanent buffs', get: (r) => (r.total_permanent_buffs ?? 0) / r.matches, show: (v) => v.toFixed(1), hint: 'permanent stat buffs picked up per game' },
  {
    key: 'buff1',
    label: 'First buff at',
    get: (r) => (r.permanent_buff_timing_matches ? (r.total_first_permanent_buff_time_s ?? 0) / r.permanent_buff_timing_matches / 60 : null),
    show: (v) => `${v.toFixed(1)} min`,
    low: true,
  },
]

export function HeroPanel({ assets, x, list, lanes, params, pairMin = 300, flairLabel, onClose, openBuild }: { assets: Assets; x: PanelHero; pairMin?: number; list: PanelHero[]; lanes: LaneDuo[]; params: Params; flairLabel: (k: string) => string; onClose: () => void; openBuild: (id: number) => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [onClose])
  const pairs = useLoad(
    () =>
      Promise.all([
        chunked<Counter>('/v1/analytics/hero-counter-stats', { ...params, same_lane_filter: false }, (c) => `${c.hero_id}-${c.enemy_hero_id}`),
        chunked<Synergy>('/v1/analytics/hero-synergy-stats', params, (c) => `${c.hero_id1}-${c.hero_id2}`),
      ]),
    [JSON.stringify(params)],
  )
  const id = x.hero.id
  const name = (h: number) => assets.heroById.get(h)?.name ?? '?'
  const icon = (h: number) => assets.heroById.get(h)?.icon
  const [lo, hi] = wilson(x.row.wins, x.row.matches)

  // stat table: value, vs typical hero, rank
  const stats = STATS.map((st) => {
    const all = list.map((h) => ({ id: h.hero.id, v: st.get(h.row) })).filter((h): h is { id: number; v: number } => h.v != null && isFinite(h.v))
    const mine = all.find((h) => h.id === id)?.v
    if (mine == null) return null
    const avg = all.reduce((a, h) => a + h.v, 0) / all.length
    const rank = [...all].sort((a, b) => (st.low ? a.v - b.v : b.v - a.v)).findIndex((h) => h.id === id) + 1
    return { st, mine, avg, rank, n: all.length }
  }).filter((s): s is NonNullable<typeof s> => !!s)

  // matchups and teammates (shrunk toward 50% so small samples don't top the list)
  const shrink = (w: number, m: number) => (w + 0.5 * 100) / (m + 100)
  const vs = (pairs.data?.[0] ?? []).filter((c) => c.hero_id === id && c.matches_played >= pairMin && assets.heroById.has(c.enemy_hero_id)).map((c) => ({ h: c.enemy_hero_id, wr: c.wins / c.matches_played, s: shrink(c.wins, c.matches_played), m: c.matches_played }))
  const mates = (pairs.data?.[1] ?? [])
    .filter((c) => (c.hero_id1 === id || c.hero_id2 === id) && c.matches_played >= pairMin)
    .map((c) => ({ h: c.hero_id1 === id ? c.hero_id2 : c.hero_id1, wr: c.wins / c.matches_played, s: shrink(c.wins, c.matches_played), m: c.matches_played }))
    .filter((c) => assets.heroById.has(c.h))
  const top = <T extends { s: number }>(a: T[], best: boolean) => [...a].sort((p, q) => (best ? q.s - p.s : p.s - q.s)).slice(0, 5)
  // lane partners: duos with this hero, by soul lead at 12 min
  const duos = lanes
    .filter((l) => l.hero_ids.includes(id) && l.sample_matches >= 150)
    .map((l) => ({ h: l.hero_ids.find((o) => o !== id) ?? id, lead: l.net_worth_diff, wr: l.wins / l.matches_played, m: l.sample_matches }))
    .filter((d) => d.h !== id)
    .sort((a, b) => b.lead - a.lead)

  const heroList = (rows: { h: number; wr: number; m: number }[], extra?: (r: { h: number; wr: number; m: number }) => string) => (
    <div className="hp-list">
      {rows.map((r) => (
        <div key={r.h} className="hp-li" title={`${compact(r.m)} games`}>
          <img src={icon(r.h)} alt="" />
          <span>{name(r.h)}</span>
          <b className={r.wr >= x.wr ? 'good' : 'bad'} title={`its usual win rate is ${pct(x.wr)}`}>{pct(r.wr)}</b>
          {extra && <small className="muted">{extra(r)}</small>}
        </div>
      ))}
      {!rows.length && <small className="muted">{pairs.data ? 'not enough games' : 'loading…'}</small>}
    </div>
  )

  return (
    <div className="hp-back" onClick={onClose}>
      <div className="hp" onClick={(e) => e.stopPropagation()}>
        <div className="hp-head">
          <img src={x.hero.icon} alt="" />
          <div>
            <h2>{x.hero.name}</h2>
            <small className="muted">
              Tier {x.tier} · #{x.rank} of {list.length} · <ScoreBadge points={x.s.points} /> Score
            </small>
            <div className="hp-flairs">
              {x.flairs.map((k) => (
                <span key={k} className={`flair small flair-${k}`}>
                  {flairLabel(k)}
                </span>
              ))}
            </div>
          </div>
          <div className="hp-wr">
            <span className={x.wr >= 0.5 ? 'good' : 'bad'}>{pct(x.wr)}</span>
            <small className="muted">
              win · {compact(x.matches)} games
              <br />
              95% sure: {pct(lo)}–{pct(hi)}
            </small>
          </div>
          <div className="hp-btns">
            <button className="primary" onClick={() => openBuild(id)}>
              Open build
            </button>
            <button onClick={onClose} title="Close (Esc)">
              ×
            </button>
          </div>
        </div>

        <div className="hp-cards">
          <div className="hp-card">
            <small className="muted">Lane (12 min)</small>
            <b>{x.lane ? `${x.lane.lead >= 0 ? '+' : ''}${Math.round(x.lane.lead)} souls` : '–'}</b>
            <small>{x.lane ? `vs the enemy lane · wins ${pct(x.lane.wr)} of these games` : 'not enough 2v2 lanes'}</small>
          </div>
          <div className="hp-card">
            <small className="muted">After lane</small>
            <b>{x.late != null ? `${x.late >= 0 ? '+' : ''}${(x.late * 100).toFixed(1)}% wins` : '–'}</b>
            <small>{x.late != null ? (x.late >= 0 ? 'more than its lane predicts: scales well' : 'fewer than its lane predicts: falls off') : ''}</small>
          </div>
          <div className="hp-card">
            <small className="muted">Pros</small>
            <b>{x.pro ? pct(x.pro.wr) : '–'}</b>
            <small>{x.pro ? `win · in ${pct(x.pro.pick, 0)} of pro games (${compact(x.pro.m)})` : 'not played by tracked pros'}</small>
          </div>
          <div className="hp-card">
            <small className="muted">Ascendant+</small>
            <b>{x.high ? pct(x.high.wr) : '–'}</b>
            <small>{x.high ? `win · ${compact(x.high.m)} games` : ''}</small>
          </div>
          <div className="hp-card">
            <small className="muted">Picked</small>
            <b>{pct(x.pick, 0)}</b>
            <small>of games (doesn't affect the ranking)</small>
          </div>
        </div>

        <h4>Per game</h4>
        <div className="hp-stats">
          {stats.map(({ st, mine, avg, rank, n }) => {
            const diff = mine / avg - 1
            const good = !st.neutral && (st.low ? diff < -0.03 : diff > 0.03)
            const bad = !st.neutral && (st.low ? diff > 0.03 : diff < -0.03)
            return (
              <div key={st.key} className="hp-stat" title={st.hint}>
                <small className="muted">{st.label}</small>
                <b>{st.show(mine)}</b>
                <small className={good ? 'good' : bad ? 'bad' : 'muted'}>
                  {Math.abs(diff) < 0.005 ? 'same as' : `${Math.abs(Math.round(diff * 100))}% ${diff > 0 ? 'more' : 'less'} than`} a typical hero ({st.show(avg)})
                </small>
                <small className="muted">
                  #{rank} of {n}
                </small>
              </div>
            )
          })}
        </div>

        <div className="hp-pairs">
          <div>
            <h4>Beats</h4>
            {heroList(top(vs, true))}
          </div>
          <div>
            <h4>Struggles against</h4>
            {heroList(top(vs, false))}
          </div>
          <div>
            <h4>Best teammates</h4>
            {heroList(top(mates, true))}
          </div>
          <div>
            <h4>Best lane partners</h4>
            {heroList(duos.slice(0, 5), (r) => {
              const d = duos.find((x) => x.h === r.h)!
              return `${d.lead >= 0 ? '+' : ''}${Math.round(d.lead)} at 12m`
            })}
          </div>
        </div>
        <p className="muted small">Matchups and teammates: win rate in games with both heroes ({pairMin}+ games{pairMin < 300 ? ', pros only' : ''}). Lane partners: soul lead over the enemy lane at 12 minutes when laning together.</p>
      </div>
    </div>
  )
}

// The API fails on these queries with many account ids over a long window, so a big id list is sent in parts and the
// parts' wins and games are added up per pair.
async function chunked<T extends { wins: number; matches_played: number }>(path: string, params: Params, key: (r: T) => string): Promise<T[]> {
  const ids = params.account_ids
  if (!Array.isArray(ids) || ids.length <= 40) return get<T[]>(path, params).catch(() => [] as T[])
  const parts: unknown[][] = []
  for (let i = 0; i < ids.length; i += 40) parts.push(ids.slice(i, i + 40))
  const res = await Promise.all(parts.map((p) => get<T[]>(path, { ...params, account_ids: p } as Params).catch(() => [] as T[])))
  const sum = new Map<string, T>()
  for (const r of res.flat()) {
    const k = key(r)
    const x = sum.get(k)
    if (x) sum.set(k, { ...x, wins: x.wins + r.wins, matches_played: x.matches_played + r.matches_played })
    else sum.set(k, { ...r })
  }
  return [...sum.values()]
}

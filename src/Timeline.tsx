// Game timeline for one player on one hero vs players at their rank, from /v1/analytics/player-performance-curve
// (filtered to the player's account): souls by minute, kills/deaths/assists at set minutes, and where the souls came from.
import { useMemo, useState } from 'react'
import { get } from './api'
import { useLoad } from './BuildExplorer'
import { filterParams, type Assets, type Filters } from './data'
import { compact as compactRaw } from './stats'

/** compact() for big numbers, whole numbers below 1,000 */
const compact = (v: number) => (Math.abs(v) >= 1000 ? compactRaw(v) : String(Math.round(v)))

interface Curve {
  game_time: number
  samples: number
  net_worth_avg: number
  kills_avg: number
  deaths_avg: number
  assists_avg: number
  creep_kills_avg: number
  denies_avg: number
  player_damage_avg: number
  [k: string]: number
}

// chart colours, checked for colour-blind separation and contrast on the dark panel (dataviz validator)
const YOU = '#b8892f'
const AVG = '#5a9fd6'
const MIN_MINE = 5 // your games at a minute before it's drawn
const MIN_PEER = 30

// where souls come from (sums of the API's gold_* fields)
const SOURCES: { key: string; label: string; fields: string[]; loss?: boolean }[] = [
  { key: 'lane', label: 'Lane creeps', fields: ['gold_lane_creep_avg', 'gold_lane_creep_orbs_avg'] },
  { key: 'jungle', label: 'Jungle camps', fields: ['gold_neutral_creep_avg', 'gold_neutral_creep_orbs_avg'] },
  { key: 'kills', label: 'Kills', fields: ['gold_player_avg', 'gold_player_orbs_avg'] },
  { key: 'assists', label: 'Assists', fields: ['gold_assists_avg'] },
  { key: 'obj', label: 'Objectives', fields: ['gold_boss_avg', 'gold_boss_orb_avg'] },
  { key: 'loot', label: 'Crates and urn', fields: ['gold_breakable_avg', 'gold_treasure_avg'] },
  { key: 'team', label: 'Team bonus', fields: ['gold_team_bonus_avg'] },
  { key: 'death', label: 'Lost when dying', fields: ['gold_death_loss_avg'], loss: true },
]
const AT = [6, 12, 20, 30] // minutes for the table

const sum = (c: Curve, fields: string[]) => fields.reduce((a, f) => a + (c[f] ?? 0), 0)

export function Timeline({ assets, accountId, heroId, anyRank, peerF, versusLabel }: { assets: Assets; accountId: number; heroId: number; anyRank: Filters; peerF: Filters; versusLabel: string }) {
  const d = useLoad(async () => {
    const mp = filterParams(anyRank, assets)
    const pp = filterParams(peerF, assets)
    const [mine, peer] = await Promise.all([
      get<Curve[]>('/v1/analytics/player-performance-curve', { game_mode: mp.game_mode, match_mode: mp.match_mode, min_unix_timestamp: mp.min_unix_timestamp, hero_ids: [heroId], account_ids: [accountId], resolution: 0 }),
      get<Curve[]>('/v1/analytics/player-performance-curve', { ...pp, hero_ids: [heroId], resolution: 0 }),
    ])
    return { mine, peer }
  }, [accountId, heroId, anyRank, peerF])

  const pts = useMemo(() => {
    if (!d.data) return []
    const peerBy = new Map(d.data.peer.map((c) => [c.game_time, c]))
    return d.data.mine
      .filter((c) => c.samples >= MIN_MINE && (peerBy.get(c.game_time)?.samples ?? 0) >= MIN_PEER)
      .sort((a, b) => a.game_time - b.game_time)
      .map((c) => ({ t: c.game_time / 60, me: c, peer: peerBy.get(c.game_time)! }))
  }, [d.data])

  const hero = assets.heroById.get(heroId)?.name ?? ''
  if (d.error) return <p className="error small">Couldn't load the timeline: {d.error}</p>
  if (!d.data) return <p className="muted small">Loading the game timeline…</p>
  if (pts.length < 3) return null

  // nearest measured minute to each table minute (the API reports at fixed times)
  const near = (m: number) => pts.reduce((a, p) => (Math.abs(p.t - m) < Math.abs(a.t - m) ? p : a))
  const rows = [...new Map(AT.filter((m) => m <= pts[pts.length - 1].t + 2).map((m) => [near(m).t, near(m)])).values()]
  const lane = near(12)
  const late = near(20)
  const diff = (a: number, b: number) => (b ? a / b - 1 : 0)
  const sources = (p: (typeof pts)[number]) =>
    SOURCES.map((s) => ({ ...s, me: sum(p.me, s.fields), peer: sum(p.peer, s.fields) })).filter((s) => s.me > 0 || s.peer > 0)
  const src12 = sources(lane)
  // the biggest gaps in souls at 12 minutes, as plain tips
  const gaps = src12
    .map((s) => ({ ...s, gap: s.loss ? s.peer - s.me : s.me - s.peer }))
    .filter((s) => Math.abs(s.gap) >= 150)
    .sort((a, b) => a.gap - b.gap)
  const behind = gaps.filter((g) => g.gap < 0).slice(0, 2)
  const ahead = [...gaps].reverse().filter((g) => g.gap > 0).slice(0, 2)
  const at = (p: (typeof pts)[number]) => `${Math.round(p.t)} min`

  return (
    <>
      <h3>
        {hero}: your game minute by minute vs {versusLabel}
      </h3>
      <SoulChart pts={pts} versusLabel={versusLabel} />
      <p className="small">
        At {at(lane)} you have <b>{compact(lane.me.net_worth_avg)}</b> souls, {versusLabel} have {compact(lane.peer.net_worth_avg)} (
        <b className={diff(lane.me.net_worth_avg, lane.peer.net_worth_avg) >= 0 ? 'good' : 'bad'}>
          {diff(lane.me.net_worth_avg, lane.peer.net_worth_avg) >= 0 ? '+' : ''}
          {Math.round(diff(lane.me.net_worth_avg, lane.peer.net_worth_avg) * 100)}%
        </b>
        ){late !== lane && (
          <>
            ; at {at(late)} it's {compact(late.me.net_worth_avg)} vs {compact(late.peer.net_worth_avg)} (
            <b className={diff(late.me.net_worth_avg, late.peer.net_worth_avg) >= 0 ? 'good' : 'bad'}>
              {diff(late.me.net_worth_avg, late.peer.net_worth_avg) >= 0 ? '+' : ''}
              {Math.round(diff(late.me.net_worth_avg, late.peer.net_worth_avg) * 100)}%
            </b>
            )
          </>
        )}
        .
      </p>
      <div className="tablewrap">
        <table className="items compare">
          <thead>
            <tr>
              <th>At</th>
              <th>Souls</th>
              <th>Kills</th>
              <th>Deaths</th>
              <th>Assists</th>
              <th>Last hits</th>
              <th>Denies</th>
              <th>Hero damage</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.t}>
                <td>{at(p)}</td>
                <Pair a={p.me.net_worth_avg} b={p.peer.net_worth_avg} big />
                <Pair a={p.me.kills_avg} b={p.peer.kills_avg} />
                <Pair a={p.me.deaths_avg} b={p.peer.deaths_avg} low />
                <Pair a={p.me.assists_avg} b={p.peer.assists_avg} />
                <Pair a={p.me.creep_kills_avg} b={p.peer.creep_kills_avg} big />
                <Pair a={p.me.denies_avg} b={p.peer.denies_avg} />
                <Pair a={p.me.player_damage_avg} b={p.peer.player_damage_avg} big />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">Each cell: you, then {versusLabel} in grey. Green or red when you're 10% or more ahead or behind. From {lane.me.samples} of your games.</p>

      <h4>Where your souls come from by {at(lane)}</h4>
      {(behind.length > 0 || ahead.length > 0) && (
        <ul className="plain small">
          {behind.map((g) => (
            <li key={g.key}>
              <b className="bad">{g.loss ? `You lose ${compact(Math.abs(g.gap))} more souls dying` : `${compact(Math.abs(g.gap))} fewer souls from ${g.label.toLowerCase()}`}</b> than {versusLabel}.
            </li>
          ))}
          {ahead.map((g) => (
            <li key={g.key}>
              <b className="good">{g.loss ? `You lose ${compact(g.gap)} fewer souls dying` : `${compact(g.gap)} more souls from ${g.label.toLowerCase()}`}</b> than {versusLabel}.
            </li>
          ))}
        </ul>
      )}
      <div className="bars srcbars">
        {src12.map((s) => {
          const max = Math.max(...src12.map((x) => Math.max(x.me, x.peer))) || 1
          return (
            <div key={s.key} className="srcrow" title={`${s.label} by ${at(lane)}: you ${Math.round(s.me)}, ${versusLabel} ${Math.round(s.peer)}`}>
              <span className="barlabel">{s.label}</span>
              <span className="srcpair">
                <span className="bartrack">
                  <span className="barfill" style={{ width: `${(s.me / max) * 100}%`, background: YOU }} />
                </span>
                <span className="bartrack">
                  <span className="barfill" style={{ width: `${(s.peer / max) * 100}%`, background: AVG }} />
                </span>
              </span>
              <span className="srcnums">
                <b>{compact(s.me)}</b>
                <small className="muted">{compact(s.peer)}</small>
              </span>
            </div>
          )
        })}
      </div>
      <p className="muted small">
        <span className="swatch" style={{ background: YOU }} /> you <span className="swatch" style={{ background: AVG }} /> {versusLabel}. Lane creeps include the orbs you secure.
      </p>
    </>
  )
}

function Pair({ a, b, low, big }: { a: number; b: number; low?: boolean; big?: boolean }) {
  const r = b ? a / b - 1 : 0
  const good = low ? -r : r
  const f = (v: number) => (big ? compact(v) : v.toFixed(1))
  return (
    <td className={good >= 0.1 ? 'good' : good <= -0.1 ? 'bad' : ''}>
      {f(a)} <small className="muted">{f(b)}</small>
    </td>
  )
}

/** Souls by minute: two lines, ends labelled, crosshair with both values on hover. */
function SoulChart({ pts, versusLabel }: { pts: { t: number; me: Curve; peer: Curve }[]; versusLabel: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 640
  const H = 200
  const L = 44
  const R = 92
  const T = 10
  const B = 24
  const maxT = pts[pts.length - 1].t
  const maxY = Math.max(...pts.map((p) => Math.max(p.me.net_worth_avg, p.peer.net_worth_avg))) * 1.05
  const x = (t: number) => L + (t / maxT) * (W - L - R)
  const y = (v: number) => T + (1 - v / maxY) * (H - T - B)
  const line = (k: 'me' | 'peer') => `M${x(0)},${y(0)} ` + pts.map((p) => `L${x(p.t)},${y(p[k].net_worth_avg)}`).join(' ')
  const ticksY = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round((maxY * f) / 5000) * 5000).filter((v, i, a) => a.indexOf(v) === i && v <= maxY)
  const ticksX = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45].filter((m) => m <= maxT)
  const last = pts[pts.length - 1]
  // keep the two end labels apart
  let ly1 = y(last.me.net_worth_avg)
  let ly2 = y(last.peer.net_worth_avg)
  if (Math.abs(ly1 - ly2) < 14) {
    const mid = (ly1 + ly2) / 2
    const up = ly1 <= ly2 ? -1 : 1
    ly1 = mid + up * 7
    ly2 = mid - up * 7
  }
  const h = hover != null ? pts[hover] : null
  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect()
    const t = (((e.clientX - box.left) / box.width) * W - L) / (W - L - R) * maxT
    let best = 0
    pts.forEach((p, i) => (Math.abs(p.t - t) < Math.abs(pts[best].t - t) ? (best = i) : 0))
    setHover(best)
  }
  return (
    <div className="soulchart">
      <div className="small muted">Average souls by minute</div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Average souls by minute, you vs ${versusLabel}`}>
        {ticksY.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" />
            <text x={L - 6} y={y(v) + 4} textAnchor="end" className="axis">
              {v ? `${v / 1000}k` : '0'}
            </text>
          </g>
        ))}
        {ticksX.map((m) => (
          <text key={m} x={x(m)} y={H - 6} textAnchor="middle" className="axis">
            {m}m
          </text>
        ))}
        <path d={line('peer')} fill="none" stroke={AVG} strokeWidth={2} />
        <path d={line('me')} fill="none" stroke={YOU} strokeWidth={2} />
        <text x={x(last.t) + 6} y={ly1 + 4} className="endlabel">
          You
        </text>
        <text x={x(last.t) + 6} y={ly2 + 4} className="endlabel">
          {versusLabel.replace(' players', '')}
        </text>
        {h && (
          <g pointerEvents="none">
            <line x1={x(h.t)} x2={x(h.t)} y1={T} y2={H - B} className="cross" />
            <circle cx={x(h.t)} cy={y(h.me.net_worth_avg)} r={4} fill={YOU} stroke="var(--panel)" strokeWidth={2} />
            <circle cx={x(h.t)} cy={y(h.peer.net_worth_avg)} r={4} fill={AVG} stroke="var(--panel)" strokeWidth={2} />
          </g>
        )}
        <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="transparent" onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
      </svg>
      {h ? (
        <div className="small charttip">
          <b>{Math.round(h.t)} min</b> · <span className="swatch" style={{ background: YOU }} /> you {compact(h.me.net_worth_avg)} · <span className="swatch" style={{ background: AVG }} /> {versusLabel}{' '}
          {compact(h.peer.net_worth_avg)} · {h.me.samples} of your games
        </div>
      ) : (
        <div className="small muted charttip">
          <span className="swatch" style={{ background: YOU }} /> you <span className="swatch" style={{ background: AVG }} /> {versusLabel} · hover for numbers
        </div>
      )}
    </div>
  )
}

// The Coaching numbers against every rank and pros, part by part of the game: souls, last hits, kills, deaths, damage
// and where the souls come from, per minute, on the player's own heroes (each hero's numbers weighted by how often they
// play it, from their recent games). "Plays like" per part of the game = highest rank they beat on half the numbers.
import { Fragment, useMemo, useState } from 'react'
import { Seg, useLoad } from './BuildExplorer'
import { curvesByTier, heroCounts, METRICS, phaseRates, recentGames, SOURCES, type Bench, type Snap } from './coach'
import { filterParams, type Assets, type Filters } from './data'
import { proAccountIds } from './known'

const PHASES = [
  { key: 'lane', label: 'Lane', sub: '0-9 min', from: 0, to: 540 },
  { key: 'early', label: 'Early', sub: '9-15 min', from: 540, to: 900 },
  { key: 'mid', label: 'Mid', sub: '15-25 min', from: 900, to: 1500 },
  { key: 'late', label: 'Late', sub: '25-35 min', from: 1500, to: 2100 },
] as const
type PhaseKey = (typeof PHASES)[number]['key']

// what counts toward "plays like" (sources and healing are style, not better or worse)
const COUNTED = METRICS.filter((m) => m.key !== 'heal' && m.key !== 'denies')
const ROWS: { key: keyof Snap; label: string; low?: boolean; counted: boolean; group: string }[] = [
  ...METRICS.map((m) => ({ key: m.key, label: m.label, low: m.low, counted: COUNTED.includes(m), group: 'Per minute' })),
  ...SOURCES.map((s) => ({ key: s.key, label: s.label, counted: false, group: 'Souls a minute from' })),
]
const KEYS = ROWS.map((r) => r.key)
const MAX_HEROES = 8

export function RankTimeline({ assets, filters, accountId }: { assets: Assets; filters: Filters; accountId: number }) {
  const [phase, setPhase] = useState<PhaseKey>('lane')
  const tiers = useMemo(() => assets.ranks.filter((r) => r.tier >= 1 && r.tier <= 11), [assets])
  const data = useLoad(async () => {
    const games = await recentGames(accountId, 60, filters, assets)
    const heroes = heroCounts(games)
      .filter((h) => h.games >= 2)
      .slice(0, MAX_HEROES)
      .map((h) => h.hero)
    const params = filterParams({ ...filters, window: '30d', minTier: 0, maxTier: 11 }, assets)
    const pros = await proAccountIds().catch(() => [] as number[])
    const [byRank, byPros] = await Promise.all([
      Promise.all(heroes.map((h) => curvesByTier(h, params, true).catch(() => new Map<number, Map<number, Snap>>()))),
      Promise.all(heroes.map((h) => (pros.length ? curvesByTier(h, { ...params, account_ids: pros }, false, 10).catch(() => new Map<number, Map<number, Snap>>()) : Promise.resolve(new Map<number, Map<number, Snap>>())))),
    ])
    return { games: games.filter((g) => heroes.includes(g.hero)), heroes, byRank, byPros }
  }, [accountId, filters.mode])

  const table = useMemo(() => {
    if (!data.data) return null
    const { games, heroes, byRank, byPros } = data.data
    const idx = new Map(heroes.map((h, i) => [h, i]))
    const benchFor =
      (tier: number): Bench =>
      (h) => {
        const i = idx.get(h)
        const m = i == null ? undefined : tier < 0 ? byPros[i].get(-1) : byRank[i].get(tier)
        return m && m.size >= 3 ? m : undefined
      }
    const cols = [...tiers.map((t) => ({ key: `t${t.tier}`, name: t.name, icon: t.icon, tier: t.tier })), { key: 'pros', name: 'Pros', icon: '', tier: -1 }]
    return PHASES.map((p) => {
      // your numbers: compared against the most complete group, so every game that reached the phase counts
      const per = cols.map((c) => phaseRates(games, benchFor(c.tier), KEYS, p.from, p.to))
      const ref = per.reduce((a, b) => (b.games > a.games ? b : a))
      const rows = ROWS.map((r) => {
        const v = ref.you[r.key]
        const vals = per.map((x) => (x.games >= Math.max(2, ref.games * 0.5) ? x.peer[r.key] : null))
        const better = vals.map((g) => (g == null || !r.counted ? null : r.low ? v < g : v > g))
        let like = -1
        let gap = Infinity
        vals.slice(0, tiers.length).forEach((g, i) => {
          if (g != null && Math.abs(g - v) < gap) (gap = Math.abs(g - v)), (like = i)
        })
        return { r, v, vals, better, like }
      })
      const beat = cols.map((_, i) => {
        const counted = rows.filter((x) => x.better[i] != null)
        return { n: counted.filter((x) => x.better[i]).length, of: counted.length }
      })
      let level = -1
      beat.slice(0, tiers.length).forEach((b, i) => {
        if (b.of && b.n / b.of >= 0.5) level = i
      })
      return { p, rows, beat, level, games: ref.games }
    }).filter((x) => x.games > 0)
      .map((x) => ({ ...x, cols }))
  }, [data.data, tiers])

  if (data.error) return <p className="error small">Couldn't load the game timeline by rank: {data.error}</p>
  if (!table) return <p className="muted small">Comparing every part of the game with every rank…</p>
  if (!table.length) return <p className="muted small">Not enough uploaded games with timelines to compare by part of the game.</p>
  const cur = table.find((x) => x.p.key === phase) ?? table[0]
  const fmt = (v: number) => (v >= 100 ? String(Math.round(v)) : v >= 10 ? v.toFixed(0) : v.toFixed(2))
  return (
    <div className="ladder">
      <div className="phase-likes">
        {table.map((x) => {
          const c = x.level >= 0 ? x.cols[x.level] : null
          return (
            <button key={x.p.key} className={x.p.key === cur.p.key ? 'phase-like on' : 'phase-like'} onClick={() => setPhase(x.p.key)}>
              <small className="muted">
                {x.p.label} · {x.p.sub}
              </small>
              <span>
                {c?.icon && <img src={c.icon} alt="" />}
                <b>{c ? c.name : `below ${x.cols[0].name}`}</b>
              </span>
              <small className="muted">{x.games} games</small>
            </button>
          )
        })}
      </div>
      <p className="muted small">
        Plays like, in each part of the game: the highest rank you beat on at least half of souls, last hits, kills, deaths, assists, hero damage and objective damage per minute. Click one to see its numbers.
      </p>
      <div className="toolbar">
        <Seg value={cur.p.key} onChange={setPhase} options={table.map((x) => [x.p.key, `${x.p.label} (${x.p.sub})`] as [PhaseKey, string])} />
      </div>
      <div className="ladder-table-wrap">
        <table className="ladder-table">
          <thead>
            <tr>
              <th>{cur.p.label}, {cur.p.sub}</th>
              <th>You</th>
              <th>Like</th>
              {cur.cols.map((c) => (
                <th key={c.key} title={c.name}>
                  {c.icon ? <img src={c.icon} alt={c.name} /> : 'Pros'}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cur.rows.map((x, i) => (
              <Fragment key={x.r.key}>
                {(i === 0 || cur.rows[i - 1].r.group !== x.r.group) && (
                  <tr key={`g-${x.r.group}`} className="lad-group">
                    <td colSpan={3 + cur.cols.length}>{x.r.group}</td>
                  </tr>
                )}
                <tr>
                  <td>{x.r.label}</td>
                  <td>
                    <b>{fmt(x.v)}</b>
                  </td>
                  <td className="muted">{x.like >= 0 ? cur.cols[x.like].name : ''}</td>
                  {x.vals.map((g, j) => (
                    <td key={j} className={x.better[j] == null ? 'muted' : x.better[j] ? 'lad-good' : 'lad-bad'}>
                      {g == null ? '–' : fmt(g)}
                    </td>
                  ))}
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        From your last 60 uploaded games (heroes with 2+ games), each rank on the same heroes over the last 30 days. Green: you're ahead of that rank. Red: behind. Where souls come from isn't green or red: it's style, not better or worse.
      </p>
    </div>
  )
}

// Since the patch: how the hero and its items changed after the hero's last patch-notes change (or the last big update).
// Compares the two weeks before with the time since, for players in the chosen ranks: win rate vs the hero average and
// how often it's bought, so you see which items got better or worse and what players switched to.
import { useMemo } from 'react'
import { get } from '../api'
import { useLoad } from '../BuildExplorer'
import { filterParams, heroSince, type Assets, type Filters } from '../data'
import { compact, pct, signedPct } from '../stats'
import { itemDesc } from './shared'

interface Row {
  item_id: number
  wins: number
  matches: number
}
interface HeroRow {
  hero_id: number
  wins: number
  matches: number
}
const DAY = 86400
const BEFORE_DAYS = 14
const MIN_GAMES = 150

async function load(assets: Assets, filters: Filters, heroId: number) {
  const since = heroSince(assets, heroId)
  const p = filterParams({ ...filters, window: '30d' }, assets)
  const span = (min: number, max?: number) => ({ ...p, min_unix_timestamp: min, max_unix_timestamp: max })
  const before = span(since.t - BEFORE_DAYS * DAY, since.t)
  const after = span(since.t)
  const [ib, ia, hb, ha] = await Promise.all([
    get<Row[]>('/v1/analytics/item-stats', { ...before, hero_id: heroId, min_matches: MIN_GAMES }),
    get<Row[]>('/v1/analytics/item-stats', { ...after, hero_id: heroId, min_matches: MIN_GAMES }),
    get<HeroRow[]>('/v1/analytics/hero-stats', { ...before, hero_ids: [heroId] }),
    get<HeroRow[]>('/v1/analytics/hero-stats', { ...after, hero_ids: [heroId] }),
  ])
  return { since, ib, ia, hb: hb.find((h) => h.hero_id === heroId), ha: ha.find((h) => h.hero_id === heroId) }
}

export function Movers({ assets, filters, heroId, onOpen }: { assets: Assets; filters: Filters; heroId: number; onOpen: (id: number) => void }) {
  const key = [heroId, filters.mode, filters.minTier, filters.maxTier].join('|')
  const data = useLoad(() => load(assets, filters, heroId), [key])

  const view = useMemo(() => {
    const d = data.data
    if (!d || !d.hb?.matches || !d.ha?.matches) return null
    const wb = d.hb.wins / d.hb.matches
    const wa = d.ha.wins / d.ha.matches
    const before = new Map(d.ib.map((r) => [r.item_id, r]))
    const rows = d.ia
      .filter((r) => assets.itemById.has(r.item_id) && before.has(r.item_id))
      .map((r) => {
        const b = before.get(r.item_id)!
        const n = Math.min(r.matches, b.matches)
        const da = r.wins / r.matches - wa
        const db = b.wins / b.matches - wb
        return {
          item: assets.itemById.get(r.item_id)!,
          change: (da - db) * (n / (n + 400)), // small samples pulled toward no change
          da,
          db,
          pickA: r.matches / d.ha!.matches,
          pickB: b.matches / d.hb!.matches,
          n,
        }
      })
    const up = rows.filter((r) => r.change > 0.004).sort((a, b) => b.change - a.change).slice(0, 6)
    const down = rows.filter((r) => r.change < -0.004).sort((a, b) => a.change - b.change).slice(0, 6)
    const picked = rows
      .map((r) => ({ ...r, pickChange: r.pickA - r.pickB }))
      .filter((r) => Math.abs(r.pickChange) >= 0.04)
      .sort((a, b) => Math.abs(b.pickChange) - Math.abs(a.pickChange))
      .slice(0, 6)
    return { wb, wa, up, down, picked, gamesB: d.hb.matches, gamesA: d.ha.matches }
  }, [data.data, assets])

  if (data.error) return <p className="error small">Couldn't load: {data.error}</p>
  if (!data.data) return <p className="muted small">Comparing before and after…</p>
  if (!view) return <p className="muted small">Not enough games before or after the change.</p>
  const since = data.data.since
  const when = new Date(since.t * 1000).toLocaleDateString()
  const row = (r: (typeof view.up)[number], show: 'wr' | 'pick') => (
    <div key={r.item.id} className={`nextitem slot-${r.item.slot}`} title={itemDesc(r.item)}>
      <img src={r.item.icon} alt="" onClick={() => onOpen(r.item.id)} />
      <span className="itemname" onClick={() => onOpen(r.item.id)}>
        {r.item.name}
        <small className="muted">
          {show === 'wr' ? (
            <>
              vs hero average {signedPct(r.db)} → <span className={r.da > r.db ? 'good' : 'bad'}>{signedPct(r.da)}</span> · {compact(r.n)} games
            </>
          ) : (
            <>
              bought {pct(r.pickB, 0)} → <b>{pct(r.pickA, 0)}</b>
            </>
          )}
        </small>
      </span>
    </div>
  )
  return (
    <>
      <p className="small">
        {since.why === 'hero' ? 'Since this hero last changed' : 'Since the last big update'} ({when}): win rate {pct(view.wb)} →{' '}
        <b className={view.wa > view.wb + 0.005 ? 'good' : view.wa < view.wb - 0.005 ? 'bad' : ''}>{pct(view.wa)}</b>{' '}
        <span className="muted">
          ({compact(view.gamesB)} games in the {BEFORE_DAYS} days before, {compact(view.gamesA)} since; players in the chosen ranks)
        </span>
      </p>
      <div className="moverscols">
        <div className="panel">
          <b className="good">Got better</b>
          <p className="muted small">Win rate vs the hero average rose the most.</p>
          {view.up.length ? view.up.map((r) => row(r, 'wr')) : <p className="muted small">Nothing clearly better.</p>}
        </div>
        <div className="panel">
          <b className="bad">Got worse</b>
          <p className="muted small">Win rate vs the hero average fell the most.</p>
          {view.down.length ? view.down.map((r) => row(r, 'wr')) : <p className="muted small">Nothing clearly worse.</p>}
        </div>
        <div className="panel">
          <b>Players switched</b>
          <p className="muted small">Bought much more or less often than before.</p>
          {view.picked.length ? view.picked.map((r) => row(r, 'pick')) : <p className="muted small">Buying habits barely changed.</p>}
        </div>
      </div>
    </>
  )
}

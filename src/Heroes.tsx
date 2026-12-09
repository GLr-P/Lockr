// Hero tier list: every hero ranked by Score (win rate, proven win rate, how often they're picked, how pros and high ranks
// play them), grouped into tiers S to D. Click a hero to open its build helper.
import { useMemo, useState } from 'react'
import { get } from './api'
import { Seg, useLoad } from './BuildExplorer'
import { filterParams, type Assets, type Filters } from './data'
import { ScoreBadge } from './helper/shared'
import { proAccountIds } from './known'
import { SCORE_PARTS, scoreItems, type ScoreWeights } from './score'
import { pct, wilson } from './stats'

interface HeroRow {
  hero_id: number
  wins: number
  matches: number
}
type Ranks = 'all' | 'high' | 'top'
const RANKS: [Ranks, string][] = [
  ['all', 'Everyone'],
  ['high', 'Ascendant+'],
  ['top', 'Eternus'],
]
const TIERS = [
  { name: 'S', min: 85, hint: 'clearly the strongest right now' },
  { name: 'A', min: 65, hint: 'strong picks' },
  { name: 'B', min: 40, hint: 'solid, around average' },
  { name: 'C', min: 20, hint: 'below average' },
  { name: 'D', min: 0, hint: 'struggling this patch' },
]
const SHRINK = 2000 // games: heroes with few games are pulled toward 50%

// hero Score: same scale as items, without the item-only parts
const HERO_W: ScoreWeights = { ...(Object.fromEntries(SCORE_PARTS.map((p) => [p.key, 0])) as ScoreWeights), delta: 35, sure: 20, popular: 15, pros: 15, high: 15 }

async function heroStats(assets: Assets, filters: Filters, ranks: Ranks) {
  const tiers = { all: [0, 11], high: [10, 11], top: [11, 11] }[ranks]
  const p = filterParams({ ...filters, minTier: tiers[0], maxTier: tiers[1] }, assets)
  const everyone = filterParams({ ...filters, minTier: 0, maxTier: 11 }, assets)
  const [rows, pros, high] = await Promise.all([
    get<HeroRow[]>('/v1/analytics/hero-stats', p),
    proAccountIds()
      .then((ids) => get<HeroRow[]>('/v1/analytics/hero-stats', { ...everyone, account_ids: ids }))
      .catch(() => [] as HeroRow[]),
    get<HeroRow[]>('/v1/analytics/hero-stats', filterParams({ ...filters, minTier: 10, maxTier: 11 }, assets)).catch(() => [] as HeroRow[]),
  ])
  return { rows, pros, high }
}

export function Heroes({ assets, filters, openHero }: { assets: Assets; filters: Filters; openHero: (id: number) => void }) {
  const [ranks, setRanks] = useState<Ranks>(() => (localStorage.getItem('lockr:tier-ranks') as Ranks) || 'all')
  const pickRanks = (r: Ranks) => (localStorage.setItem('lockr:tier-ranks', r), setRanks(r))
  const data = useLoad(() => heroStats(assets, filters, ranks), [assets, JSON.stringify(filters), ranks])

  const list = useMemo(() => {
    if (!data.data) return []
    const { rows, pros, high } = data.data
    const live = rows.filter((r) => assets.heroById.has(r.hero_id) && r.matches > 0)
    const games = live.reduce((a, r) => a + r.matches, 0) / 12 || 1
    const share = (src: HeroRow[]) => {
      const n = src.reduce((a, r) => a + r.matches, 0) / 12 || 1
      return new Map(src.map((r) => [r.hero_id, { pick: r.matches / n, wr: r.wins / r.matches, m: r.matches }]))
    }
    const pro = share(pros)
    const hi = share(high)
    const ref = (m: Map<number, { pick: number; wr: number; m: number }>, id: number) => {
      const x = m.get(id)
      if (!m.size) return null
      return x ? Math.sqrt(x.pick) * 0.2 + (x.wr - 0.5) * (x.m / (x.m + 200)) : -0.05
    }
    const scores = scoreItems(
      live.map((r) => ({
        id: r.hero_id,
        delta: (r.wins / r.matches - 0.5) * (r.matches / (r.matches + SHRINK)),
        sure: wilson(r.wins, r.matches)[0] - 0.5,
        popular: Math.sqrt(r.matches / games),
        pros: ref(pro, r.hero_id),
        high: ranks === 'all' ? ref(hi, r.hero_id) : null,
      })),
      HERO_W,
    )
    return live
      .map((r) => ({ hero: assets.heroById.get(r.hero_id)!, wr: r.wins / r.matches, pick: r.matches / games, matches: r.matches, pro: pro.get(r.hero_id), s: scores.get(r.hero_id)! }))
      .sort((a, b) => b.s.rating - a.s.rating)
  }, [data.data, assets, ranks])

  const now = Date.now() / 1000
  return (
    <section className="tierlist">
      <div className="toolbar">
        <Seg value={ranks} onChange={pickRanks} options={RANKS} />
      </div>
      <p className="muted small">
        Every hero ranked by Score: win rate (pulled toward 50% when there are few games), proven win rate, how often they're picked, and how often pros and high-rank
        players pick them and win. Uses the time window and ranked/unranked choice at the top. Click a hero for its build.
      </p>
      {data.error && <p className="error">Couldn't load heroes: {data.error}</p>}
      {!data.data && !data.error && <p className="muted">Loading heroes…</p>}
      {TIERS.map((t, i) => {
        const hi = i === 0 ? 101 : TIERS[i - 1].min
        const here = list.filter((x) => x.s.points >= t.min && x.s.points < hi)
        if (!here.length) return null
        return (
          <div key={t.name} className="tierrow">
            <div className={`tiername tier-${t.name}`}>
              <b>{t.name}</b>
              <small>{t.hint}</small>
            </div>
            <div className="tierheroes">
              {here.map((x) => {
                const change = assets.heroChanges.get(x.hero.id)
                const days = change ? Math.round((now - change.t) / 86400) : null
                return (
                  <button key={x.hero.id} className="tierhero" onClick={() => openHero(x.hero.id)} title={`${x.hero.name}: Score ${x.s.points}/100 · ${pct(x.wr)} win · picked in ${pct(x.pick, 0)} of games · ${x.matches.toLocaleString()} games${x.pro ? ` · pros pick ${pct(x.pro.pick, 0)}` : ''}`}>
                    <img src={x.hero.icon} alt="" />
                    <span className="tiername2">{x.hero.name}</span>
                    <small>
                      <ScoreBadge points={x.s.points} /> <span className={x.wr > 0.51 ? 'good' : x.wr < 0.49 ? 'bad' : ''}>{pct(x.wr)}</span>
                    </small>
                    <small className="muted">
                      {pct(x.pick, 0)} pick{days !== null && days <= 14 ? ` · changed ${days <= 0 ? 'today' : `${days}d ago`}` : ''}
                    </small>
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </section>
  )
}

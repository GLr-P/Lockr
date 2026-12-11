// Hero tier list: every hero ranked almost entirely by win rate (pulled toward 50% when there are few games, plus how
// proven it is), with a little weight for how pros play them and, for everyone, how Ascendant+ players do. Popularity
// doesn't count. Flairs mark what each hero stands out at; the top hero of each is marked BEST. Lane and late come from
// lane-matchup-stats. Views: all heroes (S to D), by role (main job from per-game numbers) and by lane (York, Broadway,
// Greenwich: win rate and soul lead in that lane only). Click a hero to open its stats panel.
import { useMemo, useState } from 'react'
import { HeroPanel, type StatRow } from './HeroPanel'
import { get, type Params } from './api'
import { useLoad } from './BuildExplorer'
import { filterParams, type Assets, type Filters } from './data'
import { ScoreBadge } from './helper/shared'
import { proAccountIds } from './known'
import { SCORE_PARTS, scoreItems, type ScoreWeights } from './score'
import { compact, pct, wilson } from './stats'

type HeroRow = StatRow
const TIERS = [
  { name: 'S', min: 85, hint: 'clearly the strongest right now' },
  { name: 'A', min: 65, hint: 'strong picks' },
  { name: 'B', min: 40, hint: 'solid, around average' },
  { name: 'C', min: 20, hint: 'below average' },
  { name: 'D', min: 0, hint: 'struggling this patch' },
]
const SHRINK = 2000 // games: heroes with few games are pulled toward 50%
const LANE_END = 12 * 60 // lane soul lead is read at this time

interface LaneRow {
  hero_ids: number[]
  wins: number
  matches_played: number
  net_worth_diff: number // the duo's average soul lead over the duo they laned against, at sample_time_s
  sample_matches: number
}

// hero Score: win rate first; pros and high ranks a little; popularity not at all
const HERO_W: ScoreWeights = { ...(Object.fromEntries(SCORE_PARTS.map((p) => [p.key, 0])) as ScoreWeights), delta: 50, sure: 30, pros: 12, high: 8 }

async function heroStats(assets: Assets, filters: Filters, prosOnly: boolean) {
  const p = filterParams(filters, assets)
  const everyone = filterParams({ ...filters, minTier: 0, maxTier: 11 }, assets)
  const ids = await proAccountIds().catch(() => [] as number[])
  const [ranked, pros, high, lanes] = await Promise.all([
    prosOnly ? Promise.resolve([] as HeroRow[]) : get<HeroRow[]>('/v1/analytics/hero-stats', p),
    ids.length ? get<HeroRow[]>('/v1/analytics/hero-stats', { ...everyone, account_ids: ids }).catch(() => [] as HeroRow[]) : Promise.resolve([] as HeroRow[]),
    get<HeroRow[]>('/v1/analytics/hero-stats', filterParams({ ...filters, minTier: 10, maxTier: 11 }, assets)).catch(() => [] as HeroRow[]),
    // every lane duo's soul lead at 12 min and its win rate (2v2 lanes only)
    get<LaneRow[]>('/v1/analytics/lane-matchup-stats', {
      group_by: 'hero_ids',
      sample_time_s: LANE_END,
      min_unix_timestamp: p.min_unix_timestamp,
      match_mode: p.match_mode,
      min_average_badge: p.min_average_badge,
      max_average_badge: p.max_average_badge,
    }).catch(() => [] as LaneRow[]),
  ])
  // pros only: the pros' own games are the main numbers (any rank)
  return { rows: prosOnly ? pros : ranked, pros, high, lanes, ids }
}

interface Proof {
  key: string
  hero: { id: number; name: string; icon: string }
  big: string
  unit: string
  cmp: string
}

interface Flair {
  key: string
  label: string
  top: string // tag of the single best hero at it
  hint: string
}
const FLAIRS: Flair[] = [
  { key: 'pro', top: 'Most pro picked', label: 'Pro pick', hint: 'among the heroes pros pick most' },
  { key: 'early', top: 'Best laner', label: 'Wins lane', hint: 'biggest soul lead over the enemy lane at 12 minutes' },
  { key: 'late', top: 'Best late game', label: 'Late game', hint: 'wins more games than its lane result would predict: wins late, even from a lost lane' },
  { key: 'fight', top: 'Best team fighter', label: 'Team fight', hint: 'lots of assists and damage per game' },
  { key: 'roam', top: 'Best roamer', label: 'Roamer', hint: 'many kills and assists for few last hits: ganks other lanes' },
  { key: 'support', top: 'Best support', label: 'Support', hint: 'many assists on few souls' },
  { key: 'damage', top: 'Highest damage', label: 'Damage', hint: 'most damage to heroes per game' },
  { key: 'farm', top: 'Highest souls', label: 'Farmer', hint: 'most souls per game' },
  { key: 'tank', top: 'Best frontline', label: 'Frontline', hint: 'takes the most damage per game' },
  { key: 'objective', top: 'Best at objectives', label: 'Objectives', hint: 'most damage to guardians, walkers and the patron per game' },
]
const PER_FLAIR = 4 // heroes that get each flair

// roles: each hero's main job, worked out from its per-game numbers (the game has no fixed roles)
const ROLES = [
  { key: 'carry', label: 'Carry', hint: 'farms the most souls and scales into the late game' },
  { key: 'damage', label: 'Damage', hint: 'deals the most damage to heroes' },
  { key: 'frontline', label: 'Frontline', hint: 'big health pool, takes the most damage for the team' },
  { key: 'roam', label: 'Roamer', hint: 'many kills and assists on few last hits: ganks other lanes' },
  { key: 'support', label: 'Support', hint: 'many assists on few souls: helps the team win fights' },
]
const SECOND_ROLE = 0.75 // a second role counts when the hero is this far above average at it too

// lanes (assigned_lane in the API; names and colours from the game's lane_info)
const LANES = [
  { id: 1, name: 'York', color: '#f1cc30' },
  { id: 4, name: 'Broadway', color: '#29b1cc' },
  { id: 6, name: 'Greenwich', color: '#59b247' },
]
const LANE_MIN = 150 // games in a lane before a hero is listed there
type View = 'all' | 'role' | 'lane'
const VIEW_KEY = 'lockr:tier-view'
interface LaneDuoRow extends LaneRow {
  assigned_lane: number
}

export function Heroes({ assets, filters, prosOnly, openHero }: { assets: Assets; filters: Filters; prosOnly: boolean; openHero: (id: number) => void }) {
  // Ascendant+ counts as its own reference only when the chosen ranks reach below it; pros only when the list isn't pros already
  const highRef = !prosOnly && filters.minTier < 10
  const proRef = !prosOnly
  const [only, setOnly] = useState<string | null>(null)
  const [openId, setOpenId] = useState<number | null>(null)
  const [view, setViewState] = useState<View>(() => (['all', 'role', 'lane'].includes(localStorage.getItem(VIEW_KEY) ?? '') ? (localStorage.getItem(VIEW_KEY) as View) : 'all'))
  const setView = (v: View) => (setViewState(v), localStorage.setItem(VIEW_KEY, v))
  const data = useLoad(() => heroStats(assets, filters, prosOnly), [assets, JSON.stringify(filters), prosOnly])
  // lane view: every duo's result per lane in the chosen ranks (like the lane flairs, also in pros-only mode: too few pro lanes)
  const laneData = useLoad(async () => {
    if (view !== 'lane') return null
    const p = filterParams(filters, assets)
    return get<LaneDuoRow[]>('/v1/analytics/lane-matchup-stats', {
      group_by: 'assigned_lane,hero_ids',
      sample_time_s: LANE_END,
      min_unix_timestamp: p.min_unix_timestamp,
      match_mode: p.match_mode,
      min_average_badge: p.min_average_badge,
      max_average_badge: p.max_average_badge,
    })
  }, [assets, JSON.stringify(filters), view])
  // per lane: each hero's win rate and soul lead at 12 min there, scored like the main list (win rate only)
  const laneLists = useMemo(() => {
    if (!laneData.data) return null
    return LANES.map((ln) => {
      const acc = new Map<number, { w: number; m: number; lead: number; n: number }>()
      for (const d of laneData.data!)
        if (d.assigned_lane === ln.id)
          for (const id of d.hero_ids) {
            const x = acc.get(id) ?? { w: 0, m: 0, lead: 0, n: 0 }
            x.w += d.wins
            x.m += d.matches_played
            x.lead += d.net_worth_diff * d.sample_matches
            x.n += d.sample_matches
            acc.set(id, x)
          }
      const rows = [...acc].filter(([id, x]) => assets.heroById.has(id) && x.m >= LANE_MIN)
      const sc = scoreItems(
        rows.map(([id, x]) => ({ id, delta: (x.w / x.m - 0.5) * (x.m / (x.m + SHRINK / 4)), sure: wilson(x.w, x.m)[0] - 0.5 })),
        HERO_W,
      )
      const heroes = rows
        .map(([id, x]) => ({ id, wr: x.w / x.m, m: x.m, lead: x.n ? x.lead / x.n : 0, s: sc.get(id)! }))
        .sort((a, b) => b.s.rating - a.s.rating)
      return { ...ln, heroes, games: rows.reduce((a, [, x]) => a + x.m, 0) / 2 }
    })
  }, [laneData.data, assets])
  const panelParams = useMemo(
    () => (prosOnly ? { ...filterParams({ ...filters, minTier: 0, maxTier: 11 }, assets), account_ids: data.data?.ids ?? [] } : filterParams(filters, assets)) as Params,
    [filters, assets, prosOnly, data.data],
  )

  const { list, proof, total } = useMemo(() => {
    if (!data.data) return { list: [], proof: [] as Proof[], total: 0 }
    const { rows, pros, high, lanes } = data.data
    const live = rows.filter((r) => assets.heroById.has(r.hero_id) && r.matches > 0)
    const games = live.reduce((a, r) => a + r.matches, 0) / 12 || 1
    const share = (src: HeroRow[]) => {
      const n = src.reduce((a, r) => a + r.matches, 0) / 12 || 1
      return new Map(src.map((r) => [r.hero_id, { pick: r.matches / n, wr: r.wins / r.matches, m: r.matches }]))
    }
    const pro = share(pros)
    const hi = share(high)
    // pros and high ranks: mostly how they do with the hero, a bit how often pros take it
    const ref = (m: Map<number, { pick: number; wr: number; m: number }>, id: number, pickW: number) => {
      const x = m.get(id)
      if (!m.size) return null
      return x ? Math.sqrt(x.pick) * pickW + (x.wr - 0.5) * (x.m / (x.m + 200)) : -0.05
    }
    const scores = scoreItems(
      live.map((r) => ({
        id: r.hero_id,
        delta: (r.wins / r.matches - 0.5) * (r.matches / (r.matches + (prosOnly ? 150 : SHRINK))),
        sure: wilson(r.wins, r.matches)[0] - 0.5,
        pros: proRef ? ref(pro, r.hero_id, 0.15) : null,
        high: highRef ? ref(hi, r.hero_id, 0) : null,
      })),
      HERO_W,
    )

    // per-game numbers and flairs
    const per = (r: HeroRow, k: keyof HeroRow) => ((r[k] as number | undefined) ?? 0) / r.matches
    // lane: each hero's average soul lead at 12 min over every duo it laned in, and those lanes' win rate
    const laneAcc = new Map<number, { lead: number; n: number; w: number; m: number }>()
    for (const l of lanes)
      for (const id of l.hero_ids) {
        const x = laneAcc.get(id) ?? { lead: 0, n: 0, w: 0, m: 0 }
        x.lead += l.net_worth_diff * l.sample_matches
        x.n += l.sample_matches
        x.w += l.wins
        x.m += l.matches_played
        laneAcc.set(id, x)
      }
    const lane = new Map([...laneAcc].filter(([, x]) => x.n >= 200).map(([id, x]) => [id, { lead: x.lead / x.n, wr: x.w / x.m, n: x.n }]))
    // late: win rate above what the lane lead predicts (straight-line fit of win rate on lane lead across heroes)
    const pts = [...lane.values()]
    const mx = pts.reduce((a, x) => a + x.lead, 0) / (pts.length || 1)
    const my = pts.reduce((a, x) => a + x.wr, 0) / (pts.length || 1)
    const slope = pts.reduce((a, x) => a + (x.lead - mx) * (x.wr - my), 0) / (pts.reduce((a, x) => a + (x.lead - mx) ** 2, 0) || 1)
    const lateEdge = (id: number) => {
      const x = lane.get(id)
      return x ? x.wr - (my + slope * (x.lead - mx)) : null
    }
    const z = (vals: Map<number, number>) => {
      const v = [...vals.values()]
      const mean = v.reduce((a, b) => a + b, 0) / (v.length || 1)
      const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (v.length || 1)) || 1
      return (id: number) => ((vals.get(id) ?? mean) - mean) / sd
    }
    const m = (k: keyof HeroRow) => z(new Map(live.map((r) => [r.hero_id, per(r, k)])))
    const kills = m('total_kills')
    const assists = m('total_assists')
    const souls = m('total_net_worth')
    const lastHits = m('total_last_hits')
    const dmg = m('total_player_damage')
    const taken = m('total_player_damage_taken')
    const boss = m('total_boss_damage')
    const measures: Record<string, (id: number) => number | null> = {
      pro: (id) => (pro.get(id) && pro.get(id)!.m >= 30 ? pro.get(id)!.pick : null),
      early: (id) => lane.get(id)?.lead ?? null,
      late: lateEdge,
      fight: (id) => assists(id) + dmg(id),
      roam: (id) => kills(id) + assists(id) - 1.5 * lastHits(id),
      support: (id) => assists(id) - 1.5 * souls(id),
      damage: (id) => dmg(id),
      farm: (id) => souls(id),
      tank: (id) => taken(id),
      objective: (id) => boss(id),
    }
    // roles: z of each role measure across heroes; main role = the highest, plus any other well above average
    const health = m('total_max_health')
    const roleRaw: Record<string, (id: number) => number> = {
      carry: souls,
      damage: dmg,
      frontline: (id) => taken(id) + health(id),
      roam: (id) => kills(id) + assists(id) - 1.5 * lastHits(id),
      support: (id) => assists(id) - 1.5 * souls(id),
    }
    const roleZ = Object.fromEntries(ROLES.map((r) => [r.key, z(new Map(live.map((h) => [h.hero_id, roleRaw[r.key](h.hero_id)])))]))
    const rolesOf = (id: number) => {
      const v = ROLES.map((r) => ({ key: r.key, v: roleZ[r.key](id) })).sort((a, b) => b.v - a.v)
      return [v[0].key, ...v.slice(1).filter((x) => x.v >= SECOND_ROLE).map((x) => x.key)]
    }

    const flairs = new Map<number, string[]>()
    const best = new Map<string, number>() // flair → the hero that's best at it
    for (const f of FLAIRS) {
      const ranked = live
        .map((r) => ({ id: r.hero_id, v: measures[f.key](r.hero_id) }))
        .filter((x): x is { id: number; v: number } => x.v != null)
        .sort((a, b) => b.v - a.v)
        .slice(0, PER_FLAIR)
      if (ranked[0]) best.set(f.key, ranked[0].id)
      for (const x of ranked) flairs.set(x.id, [...(flairs.get(x.id) ?? []), f.key])
    }

    // proof for each flair's top hero: the raw number next to the average hero
    const avg = (k: keyof HeroRow) => live.reduce((a, r) => a + per(r, k), 0) / (live.length || 1)
    const rowOf = (id: number) => live.find((r) => r.hero_id === id)!
    // "45% more than a typical hero (34k)"
    const more = (v: number, base: number, what: string) => `${Math.round((v / base - 1) * 100)}% more than a typical hero (${what})`
    const vs = (k: keyof HeroRow, unit: string) => (id: number) => ({ big: `${compact(per(rowOf(id), k))}`, unit, cmp: more(per(rowOf(id), k), avg(k), compact(avg(k))) })
    const proofOf: Record<string, (id: number) => { big: string; unit: string; cmp: string }> = {
      pro: (id) => ({ big: pct(pro.get(id)!.pick, 0), unit: 'of pro games', cmp: `pros win ${pct(pro.get(id)!.wr)} on it · a typical hero is in ${pct([...pro.values()].reduce((a, x) => a + x.pick, 0) / (pro.size || 1), 0)} of pro games` }),
      early: (id) => ({ big: `+${Math.round(lane.get(id)!.lead)}`, unit: 'souls ahead of the enemy lane at 12 min', cmp: `from ${compact(lane.get(id)!.n)} lanes · a typical hero comes out of lane even` }),
      late: (id) => ({
        big: `+${(lateEdge(id)! * 100).toFixed(1)}%`,
        unit: 'more wins than its lane predicts',
        cmp: `lane ${lane.get(id)!.lead >= 0 ? '+' : ''}${Math.round(lane.get(id)!.lead)} souls at 12 min, still wins ${pct(lane.get(id)!.wr)}`,
      }),
      fight: (id) => ({ big: compact(per(rowOf(id), 'total_player_damage')), unit: `hero damage and ${per(rowOf(id), 'total_assists').toFixed(1)} assists a game`, cmp: more(per(rowOf(id), 'total_player_damage'), avg('total_player_damage'), `${compact(avg('total_player_damage'))} damage, ${avg('total_assists').toFixed(1)} assists`) }),
      roam: (id) => ({
        big: (per(rowOf(id), 'total_kills') + per(rowOf(id), 'total_assists')).toFixed(1),
        unit: `kills + assists on ${Math.round(per(rowOf(id), 'total_last_hits'))} last hits a game`,
        cmp: `a typical hero gets ${(avg('total_kills') + avg('total_assists')).toFixed(1)} on ${Math.round(avg('total_last_hits'))} last hits`,
      }),
      support: (id) => ({ big: per(rowOf(id), 'total_assists').toFixed(1), unit: `assists on ${compact(per(rowOf(id), 'total_net_worth'))} souls a game`, cmp: `a typical hero gets ${avg('total_assists').toFixed(1)} assists on ${compact(avg('total_net_worth'))} souls` }),
      damage: vs('total_player_damage', 'hero damage a game'),
      farm: vs('total_net_worth', 'souls a game'),
      tank: vs('total_player_damage_taken', 'damage taken a game'),
      objective: vs('total_boss_damage', 'objective damage a game'),
    }
    const proof: Proof[] = FLAIRS.filter((fl) => best.has(fl.key)).map((fl) => ({ key: fl.key, hero: assets.heroById.get(best.get(fl.key)!)!, ...proofOf[fl.key](best.get(fl.key)!) }))
    const total = live.reduce((a, r) => a + r.matches, 0) / (prosOnly ? 1 : 12) // pros: games played by pros (few share a match)

    const list = live
      .map((r) => ({
        hero: assets.heroById.get(r.hero_id)!,
        wr: r.wins / r.matches,
        pick: r.matches / games,
        matches: r.matches,
        pro: pro.get(r.hero_id),
        high: hi.get(r.hero_id),
        row: r,
        tier: '',
        rank: 0,
        lane: lane.get(r.hero_id),
        late: lateEdge(r.hero_id),
        bestAt: FLAIRS.filter((f) => best.get(f.key) === r.hero_id).map((f) => f.key),
        kda: `${per(r, 'total_kills').toFixed(1)} / ${per(r, 'total_deaths').toFixed(1)} / ${per(r, 'total_assists').toFixed(1)}`,
        souls: per(r, 'total_net_worth'),
        dmg: per(r, 'total_player_damage'),
        flairs: flairs.get(r.hero_id) ?? [],
        roles: rolesOf(r.hero_id),
        s: scores.get(r.hero_id)!,
      }))
      .sort((a, b) => b.s.rating - a.s.rating)
    list.forEach((x, i) => ((x.rank = i + 1), (x.tier = TIERS.find((t) => x.s.points >= t.min)?.name ?? 'D')))
    return { list, proof, total }
  }, [data.data, assets, highRef, proRef, prosOnly])

  const now = Date.now() / 1000
  const shown = only ? list.filter((x) => x.flairs.includes(only)) : list
  const flairOf = (k: string) => FLAIRS.find((f) => f.key === k)!
  const tierOf = (points: number) => TIERS.find((t) => points >= t.min)?.name ?? 'D'
  type Row = (typeof list)[number]

  /** One hero card; `badge` adds the tier letter (role rows), `roleNote` the hero's main role when it's another. */
  const card = (x: Row, opts: { badge?: boolean; roleNote?: string } = {}) => {
    const change = assets.heroChanges.get(x.hero.id)
    const days = change ? Math.round((now - change.t) / 86400) : null
    const tip = [
      `${x.hero.name}: Score ${x.s.points}/100`,
      `${pct(x.wr)} win in ${x.matches.toLocaleString()} games`,
      x.lane ? `lane: ${x.lane.lead >= 0 ? '+' : ''}${Math.round(x.lane.lead)} souls vs the enemy lane at 12 min; wins ${x.late != null ? `${x.late >= 0 ? '+' : ''}${(x.late * 100).toFixed(1)}% more than that lane predicts` : ''}` : '',
      x.pro ? `pros: ${pct(x.pro.wr)} win, picked in ${pct(x.pro.pick, 0)} of their games` : '',
      `per game: K/D/A ${x.kda}, ${compact(x.souls)} souls, ${compact(x.dmg)} hero damage`,
      `role: ${x.roles.map((k) => ROLES.find((r) => r.key === k)!.label).join(', ')}`,
      `picked in ${pct(x.pick, 0)} of games (not counted)`,
    ]
      .filter(Boolean)
      .join('\n')
    const wr = x.wr
    const points = x.s.points
    return (
      <button key={x.hero.id} className="tierhero" onClick={() => setOpenId(x.hero.id)} title={tip}>
        {opts.badge && <span className={`tierbadge tier-${tierOf(points)}`}>{tierOf(points)}</span>}
        <img src={x.hero.icon} alt="" />
        <span className="tiername2">{x.hero.name}</span>
        <span className={`tierwr ${wr > 0.51 ? 'good' : wr < 0.49 ? 'bad' : ''}`}>{pct(wr)}</span>
        <small>
          <ScoreBadge points={points} /> <span className="muted">{compact(x.matches)} games</span>
        </small>
        {opts.roleNote && <small className="muted">{opts.roleNote}</small>}
        {x.flairs.length > 0 && (
          <span className="flairs">
            {x.flairs.map((k) => (
              <span key={k} className={`flair small flair-${k}${x.bestAt.includes(k) ? ' best' : ''}`} title={(x.bestAt.includes(k) ? 'The best hero at this: ' : '') + flairOf(k).hint}>
                {x.bestAt.includes(k) ? flairOf(k).top : flairOf(k).label}
              </span>
            ))}
          </span>
        )}
        {days !== null && days <= 14 && <small className="muted">changed {days <= 0 ? 'today' : `${days}d ago`}</small>}
      </button>
    )
  }

  const views: { key: View; label: string; hint: string }[] = [
    { key: 'all', label: 'All heroes', hint: 'every hero in one list, S to D' },
    { key: 'role', label: 'By role', hint: 'heroes grouped by their main job, best first' },
    { key: 'lane', label: 'By lane', hint: 'how each hero does in each lane, from that lane\'s games only' },
  ]
  return (
    <section className="tierlist">
      {list.length > 0 && <Why list={list} proof={proof} total={total} highRef={highRef} proRef={proRef} openHero={openHero} />}
      {list.length > 0 && (
        <button className="tierhint" onClick={() => setOpenId(list[0].hero.id)}>
          <b>Tip: click any hero</b> to see all its stats: lane lead, damage, souls, accuracy, how it ranks on each, who it beats, who it struggles against and its best
          teammates. <span className="tierhintgo">Try {list[0].hero.name} →</span>
        </button>
      )}
      <div className="tierviews">
        {views.map((v) => (
          <button key={v.key} className={view === v.key ? 'on' : ''} title={v.hint} onClick={() => setView(v.key)}>
            {v.label}
          </button>
        ))}
      </div>
      <div className="flairbar">
        {FLAIRS.map((f) => (
          <button key={f.key} className={`flair flair-${f.key}${only === f.key ? ' on' : ''}`} title={f.hint} onClick={() => setOnly(only === f.key ? null : f.key)}>
            {f.label}
          </button>
        ))}
        {only && (
          <button className="link" onClick={() => setOnly(null)}>
            show all
          </button>
        )}
      </div>
      {data.error && <p className="error">Couldn't load heroes: {data.error}</p>}
      {!data.data && !data.error && <p className="muted">Loading heroes…</p>}
      {view === 'all' &&
        TIERS.map((t, i) => {
          const hi = i === 0 ? 101 : TIERS[i - 1].min
          const here = shown.filter((x) => x.s.points >= t.min && x.s.points < hi)
          if (!here.length) return null
          return (
            <div key={t.name} className="tierrow">
              <div className={`tiername tier-${t.name}`}>
                <b>{t.name}</b>
                <small>{t.hint}</small>
              </div>
              <div className="tierheroes">{here.map((x) => card(x))}</div>
            </div>
          )
        })}
      {view === 'role' && list.length > 0 && (
        <>
          <p className="muted small">
            Deadlock has no fixed roles, so each hero's role comes from what it does in a typical game (souls, damage dealt and taken, health, kills and assists for its last hits). A hero
            far above average at a second job shows in both rows. Best first; the letter is its tier in the full list.
          </p>
          {ROLES.map((r) => {
            const here = shown.filter((x) => x.roles.includes(r.key))
            if (!here.length) return null
            return (
              <div key={r.key} className="tierrow">
                <div className={`tiername top role-${r.key}`}>
                  <b className="rolename">{r.label}</b>
                  <small>{r.hint}</small>
                </div>
                <div className="tierheroes">
                  {here.map((x) =>
                    card(x, {
                      badge: true,
                      roleNote: x.roles[0] !== r.key ? `mainly ${ROLES.find((o) => o.key === x.roles[0])!.label.toLowerCase()}` : undefined,
                    }),
                  )}
                </div>
              </div>
            )
          })}
        </>
      )}
      {view === 'lane' && (
        <>
          {laneData.error && <p className="error">Couldn't load lanes: {laneData.error}</p>}
          {!laneData.data && !laneData.error && <p className="muted">Loading lanes…</p>}
          {laneLists && list.length > 0 && (
            <>
              <p className="muted small">
                Each lane on its own: the hero's win rate in games where it laned there, and its duo's soul lead over the enemy lane at 12 minutes. Ranked by win rate (pulled toward
                50% with few games); the letter is its tier in that lane. Heroes need {LANE_MIN}+ games in a lane; faded = under {LANE_MIN * 3}.
                {prosOnly ? ' Lanes always use the chosen ranks: pros play too few games per lane.' : ''}
              </p>
              <div className="lanecols">
                {laneLists.map((ln) => {
                  const here = ln.heroes.map((h) => ({ h, x: list.find((x) => x.hero.id === h.id) })).filter((y) => y.x && (!only || y.x.flairs.includes(only)))
                  return (
                    <div key={ln.id} className="lanecol">
                      <div className="lanehead" style={{ background: ln.color }}>
                        <b>{ln.name}</b>
                        <small>{compact(ln.games)} games</small>
                      </div>
                      {here.length === 0 && <p className="muted">Not enough games in this lane.</p>}
                      {here.map(({ h, x }, i) => {
                        const t = tierOf(h.s.points)
                        return (
                          <button
                            key={h.id}
                            className={`lanerow${h.m < LANE_MIN * 3 ? ' thin' : ''}`}
                            onClick={() => setOpenId(h.id)}
                            title={`${x!.hero.name} in ${ln.name}: Score ${h.s.points}/100, ${pct(h.wr)} win in ${h.m.toLocaleString()} games, ${h.lead >= 0 ? '+' : ''}${Math.round(h.lead)} souls vs the enemy lane at 12 min (all lanes: ${pct(x!.wr)} win)`}
                          >
                            <span className="muted lanerank">{i + 1}</span>
                            <span className={`tierbadge tier-${t}`}>{t}</span>
                            <img src={x!.hero.icon} alt="" />
                            <span className="lanename">{x!.hero.name}</span>
                            <b className={h.wr > 0.51 ? 'good' : h.wr < 0.49 ? 'bad' : ''}>{pct(h.wr)}</b>
                            <small className={h.lead >= 0 ? 'good' : 'bad'}>
                              {h.lead >= 0 ? '+' : ''}
                              {Math.round(h.lead)}
                            </small>
                            <small className="muted">{compact(h.m)}</small>
                          </button>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
              <p className="muted small">Columns: rank, tier in that lane, win rate there, soul lead at 12 minutes, games.</p>
            </>
          )}
        </>
      )}
      {openId != null && list.find((x) => x.hero.id === openId) && (
        <HeroPanel
          assets={assets}
          x={list.find((x) => x.hero.id === openId)!}
          list={list}
          lanes={data.data?.lanes ?? []}
          params={panelParams}
          pairMin={prosOnly ? 25 : 300}
          flairLabel={(k) => FLAIRS.find((f) => f.key === k)!.label}
          onClose={() => setOpenId(null)}
          openBuild={openHero}
        />
      )}
    </section>
  )
}

/** The proof panel: how the list is ranked (weights and sample), why the top hero is on top, and the numbers behind each top tag. */
function Why({ list, proof, total, highRef, proRef, openHero }: { list: { hero: { id: number; name: string; icon: string }; wr: number; matches: number; s: { points: number } }[]; proof: Proof[]; total: number; highRef: boolean; proRef: boolean; openHero: (id: number) => void }) {
  const top = list[0]
  const last = list[list.length - 1]
  const [lo, hi] = wilson(Math.round(top.wr * top.matches), top.matches)
  const parts = [
    { label: 'Win rate', w: HERO_W.delta + HERO_W.sure, cls: 'wr', hint: 'each hero\'s win rate, pulled toward 50% with few games, plus how sure it is' },
    { label: 'Pros', w: proRef ? HERO_W.pros : 0, cls: 'pro', hint: 'how pros do on the hero, and a little how often they pick it' },
    { label: 'Ascendant+', w: highRef ? HERO_W.high : 0, cls: 'high', hint: 'how Ascendant and Eternus players do on the hero' },
  ]
  const sum = parts.reduce((a, p) => a + p.w, 0)
  const flair = (k: string) => FLAIRS.find((f) => f.key === k)!
  return (
    <div className="why">
      <div className="whyhead">
        <div className="whymethod">
          <b>How heroes are ranked</b>
          <div className="whybar">
            {parts
              .filter((p) => p.w > 0)
              .map((p) => (
                <span key={p.label} className={`whyseg seg-${p.cls}`} style={{ flexGrow: p.w }} title={p.hint}>
                  {p.label} {Math.round((p.w / sum) * 100)}%
                </span>
              ))}
          </div>
          <small className="muted">
            Popularity counts 0%. From <b>{compact(total)}</b> {proRef ? 'games in the chosen ranks and time window' : 'games played by known pros in the chosen time window, any rank'}. Click a hero for all its numbers.
          </small>
        </div>
        <button className="whytop" onClick={() => openHero(top.hero.id)}>
          <img src={top.hero.icon} alt="" />
          <span>
            <small className="muted">#1 right now</small>
            <b>{top.hero.name}</b>
            <span className="good whybig">{pct(top.wr)}</span>
            <small className="muted">
              win in {compact(top.matches)} games · 95% sure it's {pct(lo)} to {pct(hi)} · last place {last.hero.name} {pct(last.wr)}
            </small>
          </span>
        </button>
      </div>
      <div className="whygrid">
        {proof.map((p) => (
          <button key={p.key} className={`whycard flair-${p.key}`} onClick={() => openHero(p.hero.id)} title={flair(p.key).hint}>
            <span className="whytag">{flair(p.key).top}</span>
            <span className="whyhero">
              <img src={p.hero.icon} alt="" />
              <b>{p.hero.name}</b>
            </span>
            <span className="whynum">{p.big}</span>
            <small>{p.unit}</small>
            <small className="whycmp">{p.cmp}</small>
          </button>
        ))}
      </div>
    </div>
  )
}

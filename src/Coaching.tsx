// Coaching tab: what to work on, from the player's recent games compared minute by minute with a chosen rank on the same
// hero. Three views: Overall (every game), Hero (one hero) and Match (one game, with everyone in it).
import { useMemo, useState } from 'react'
import { Seg, useLoad } from './BuildExplorer'
import {
  aim,
  benchmark,
  SOURCE_KEYS,
  gameScore,
  getMark,
  saveMark,
  type Mark,
  AREAS,
  areaScore,
  grade,
  likeThisGame,
  type LikeRow,
  DEATH_KIND,
  deathReviewFindings,
  leadFindings,
  teamLead,
  highlights,
  itemFindings,
  SOURCES,
  sourceFindings,
  spanLen,
  buyTimes,
  COUNTS,
  creepShare,
  deathFindings,
  fullMatch,
  goodness,
  heroCounts,
  itemTimings,
  matchFindings,
  METRICS,
  mins,
  objectiveName,
  ratio,
  recentGames,
  shownSpans,
  soulGap,
  span,
  spanRates,
  STAMPS,
  startFindings,
  timingFindings,
  totalsAt,
  type Bench,
  type CGame,
  type Cell,
  type Finding,
  type FullMatch,
  type ItemTiming,
  type Snap,
} from './coach'
import type { Assets, Filters } from './data'
import { meId, playerRank, savedPlayers } from './me'
import { clock, compact as compactRaw, pct } from './stats'
import { RankBadge } from './TopPlayers'

const compact = (v: number) => (Math.abs(v) >= 1000 ? compactRaw(v) : String(Math.round(v)))
const signed = (x: number) => `${x >= 0 ? '+' : '−'}${Math.round(Math.abs(x) * 100)}%`
const YOU = '#b8892f'
const AVG = '#5a9fd6'
const OPP = '#8f887c'

// #tab=coach&a=<account>&m=<match> opens one match (the Discord bot's DMs link here)
const linkedMatch = Number(new URLSearchParams(location.hash.slice(1)).get('m')) || 0

type View = 'overall' | 'week' | 'hero' | 'match'

export function Coaching({ assets, filters, player, setPlayer }: { assets: Assets; filters: Filters; player: number; setPlayer: (id: number) => void }) {
  const players = savedPlayers()
  const id = player || meId() || players[0]?.accountId || 0
  const [limit, setLimit] = useState(60)
  const [view, setView] = useState<View>(linkedMatch ? 'match' : 'overall')
  const [heroPick, setHeroPick] = useState(0)
  const [matchPick, setMatchPick] = useState(linkedMatch)
  // the start point: games from it on are compared with the games before it (saved per player in this browser)
  const [marks, setMarks] = useState<Record<number, Mark | null>>({})
  const mark = id in marks ? marks[id] : getMark(id)
  const setMark = (g: CGame | null) => {
    const m = g ? { matchId: g.id, start: g.start, hero: g.hero } : null
    saveMark(id, m)
    setMarks({ ...marks, [id]: m })
  }

  const rank = useLoad(() => (id ? playerRank(id).catch(() => null) : Promise.resolve(null)), [id])
  // compared with the shared rank picker (Oracle+ by default), last 30 days of their games
  const peerF = useMemo<Filters>(() => ({ ...filters, window: '30d' }), [filters])
  const rankName = (t: number) => assets.ranks.find((r) => r.tier === t)?.name ?? ''
  const { minTier: lo, maxTier: hi } = peerF
  const versusLabel = lo === 0 && hi === 11 ? 'all players' : lo === hi ? `${rankName(lo)} players` : hi === 11 ? `${rankName(lo)}+ players` : `${rankName(lo)} to ${rankName(hi)} players`

  const games = useLoad(() => (id ? recentGames(id, limit, filters, assets) : Promise.resolve([])), [id, limit, filters.mode])
  const heroes = useMemo(() => heroCounts(games.data ?? []), [games.data])
  const heroId = heroes.some((h) => h.hero === heroPick) ? heroPick : (heroes[0]?.hero ?? 0)
  const matchId = (games.data ?? []).some((g) => g.id === matchPick) ? matchPick : (games.data?.[0]?.id ?? 0)
  const matchHero = games.data?.find((g) => g.id === matchId)?.hero ?? 0

  // benchmark curves for every hero with 2+ games (and the open match's hero)
  const needed = useMemo(() => [...new Set([...heroes.filter((h) => h.games >= 2).map((h) => h.hero), heroId, matchHero].filter(Boolean))].sort((a, b) => a - b), [heroes, heroId, matchHero])
  const curves = useLoad(async () => new Map(await Promise.all(needed.map(async (h) => [h, await benchmark(h, peerF, assets)] as const))), [needed.join(','), peerF])
  const bench: Bench = (h) => {
    const c = curves.data?.get(h)
    return c && c.size >= 3 ? c : undefined
  }

  if (!id)
    return (
      <p className="muted">
        Add yourself in <a href="#tab=me">Me &amp; friends</a> first, then come back for coaching.
      </p>
    )

  const list = games.data ?? []
  const ready = !!curves.data
  return (
    <section className="analysis coaching">
      <div className="toolbar">
        <label>
          Player
          <select value={id} onChange={(e) => setPlayer(Number(e.target.value))}>
            {!players.some((p) => p.accountId === id) && <option value={id}>Linked player</option>}
            {players.map((p) => (
              <option key={p.accountId} value={p.accountId}>
                {p.name}
                {p.accountId === meId() ? ' (me)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          Games
          <Seg
            value={limit}
            onChange={setLimit}
            options={[
              [30, 'Last 30'],
              [60, 'Last 60'],
              [100, 'Last 100'],
            ]}
          />
        </label>
        {rank.data && rank.data.rank > 0 && <RankBadge assets={assets} tier={rank.data.rank} subrank={rank.data.subrank} />}
      </div>
      <div className="toolbar">
        <Seg
          value={view}
          onChange={setView}
          options={[
            ['overall', 'Overall'],
            ['hero', 'By hero'],
            ['match', 'One match'],
            ['week', 'Report card'],
          ]}
        />
      </div>
      <p className="muted small">
        Your last {limit} uploaded games, compared with {versusLabel} on the same hero (last 30 days), every 3 minutes up to 15 and every 5 after. Change the ranks with the picker above.
      </p>

      {games.error && <p className="error">Couldn't load your games: {games.error}</p>}
      {curves.error && <p className="error">Couldn't load the comparison: {curves.error}</p>}
      {!games.data && !games.error && <p className="muted">Loading your games…</p>}
      {games.data && !list.length && <p className="muted">No uploaded games with timelines yet. Upload your matches in the Upload tab.</p>}
      {list.length > 0 && !ready && !curves.error && <p className="muted">Loading {versusLabel}…</p>}

      {list.length > 0 && ready && view === 'overall' && <Overall assets={assets} accountId={id} games={list} bench={bench} versusLabel={versusLabel} peerF={peerF} openHero={(h) => (setHeroPick(h), setView('hero'))} openMatch={(m) => (setMatchPick(m), setView('match'))} />}
      {list.length > 0 && ready && view === 'hero' && (
        <>
          <HeroPicks assets={assets} heroes={heroes} heroId={heroId} onPick={setHeroPick} />
          <HeroView key={heroId} assets={assets} heroId={heroId} games={list.filter((g) => g.hero === heroId)} bench={bench} versusLabel={versusLabel} peerF={peerF} openMatch={(m) => (setMatchPick(m), setView('match'))} />
        </>
      )}
      {list.length > 0 && ready && view === 'week' && <ReportCard assets={assets} games={list} bench={bench} versusLabel={versusLabel} openMatch={(m) => (setMatchPick(m), setView('match'))} mark={mark} setMark={setMark} more={limit < 100 ? () => setLimit(100) : undefined} />}
      {list.length > 0 && ready && view === 'match' && (
        <>
          <MatchView key={matchId} assets={assets} accountId={id} matchId={matchId} bench={bench} versusLabel={versusLabel} peerF={peerF} others={list.filter((g) => g.hero === matchHero && g.id !== matchId)} mark={mark} onMark={(g) => (setMark(g), setView('week'))} />
          <h3>Pick a match</h3>
          <GameList assets={assets} games={list} bench={bench} versusLabel={versusLabel} current={matchId} onPick={setMatchPick} />
        </>
      )}
    </section>
  )
}

// ---------- views ----------

function Overall({ assets, accountId, games, bench, versusLabel, peerF, openHero, openMatch }: { assets: Assets; accountId: number; games: CGame[]; bench: Bench; versusLabel: string; peerF: Filters; openHero: (h: number) => void; openMatch: (m: number) => void }) {
  const compared = games.filter((g) => bench(g.hero))
  const rates = spanRates(compared, bench)
  const totals = totalsAt(compared, bench)
  const findings = [...startFindings(compared, bench, versusLabel), ...timingFindings(rates, totals, versusLabel, Math.max(3, Math.ceil(compared.length * 0.15))), ...deathFindings(compared, bench, versusLabel)]
  const heroes = heroCounts(games)
  // item timings for heroes with 3+ games
  const timingHeroes = heroes.filter((h) => h.games >= 3).map((h) => h.hero)
  const timings = useLoad(
    async () =>
      (
        await Promise.all(
          timingHeroes.map(async (h) => itemTimings(games.filter((g) => g.hero === h), await buyTimes(h, peerF, assets)).map((t) => ({ ...t, hero: h }))),
        )
      )
        .flat()
        .sort((a, b) => (b.you - b.peer) * Math.sqrt(b.games) - (a.you - a.peer) * Math.sqrt(a.games)),
    [timingHeroes.join(','), peerF],
  )
  const srcMin = Math.max(3, Math.ceil(compared.length * 0.15))
  const all = [
    ...findings,
    ...sourceFindings(spanRates(compared, bench, SOURCE_KEYS), versusLabel, srcMin),
    ...itemFindings(timings.data ?? [], (id) => assets.itemById.get(id)?.name ?? '', (id) => assets.itemById.get(id)?.cost ?? 0, versusLabel, (h) => assets.heroById.get(h)?.name ?? ''),
  ]
  return (
    <>
      <Highlights findings={all} versusLabel={versusLabel} games={compared.length} />
      <Summary games={games} />
      <Section title="When in the game you fall behind" how={`Your numbers per minute in each part of the game vs ${versusLabel}. Green: you get more. Red: you get less (for deaths, red means you die more).`}>
        <SpanTable rates={rates} minGames={3} versusLabel={versusLabel} />
        <TotalChart totals={totals} versusLabel={versusLabel} />
      </Section>
      <Section title="Where your souls come from" how="Souls a minute from each source in each part of the game. Bold is where most souls come from.">
        <SourceTable games={compared} bench={bench} minGames={srcMin} versusLabel={versusLabel} />
      </Section>
      <Section title="Item timings" how={`When you buy your usual items vs ${versusLabel}. Latest first.`}>
        {timings.data ? <Timings assets={assets} rows={timings.data.slice(0, 12)} versusLabel={versusLabel} showHero /> : <p className="muted small">Loading item timings…</p>}
      </Section>
      <Section title="How you die" how="Your last 10 games, death by death: who was near you, who killed you and whether they were ahead.">
        <DeathPatterns assets={assets} accountId={accountId} games={games.slice(0, 10)} />
      </Section>
      <Section title="Heroes" how="Click a hero for its own breakdown.">
        <HeroTable assets={assets} games={games} bench={bench} versusLabel={versusLabel} onPick={openHero} />
      </Section>
      <Section title="Recent games" how="Click a game for the full breakdown of that match.">
        <GameList assets={assets} games={games} bench={bench} versusLabel={versusLabel} onPick={openMatch} />
      </Section>
      <AllFindings findings={all} note={`${compared.length} of ${games.length} games compared (heroes played once, or with too few ${versusLabel}, are left out).`} />
    </>
  )
}

function HeroView({ assets, heroId, games, bench, versusLabel, peerF, openMatch }: { assets: Assets; heroId: number; games: CGame[]; bench: Bench; versusLabel: string; peerF: Filters; openMatch: (m: number) => void }) {
  const b = bench(heroId)
  const rates = spanRates(games, bench)
  const totals = totalsAt(games, bench, [...METRICS.map((m) => m.key), 'lane', 'jungle', 'fromKills', 'fromObj', 'lost'])
  const peer = useLoad(() => buyTimes(heroId, peerF, assets), [heroId, peerF])
  const name = assets.heroById.get(heroId)?.name ?? ''
  if (!b) return <p className="muted">Not enough {versusLabel} on {name} in the last 30 days to compare.</p>
  const minGames = games.length >= 3 ? 2 : 1
  const findings = [...startFindings(games, bench, versusLabel), ...timingFindings(rates, totals, versusLabel, Math.max(minGames, Math.ceil(games.length * 0.15))), ...deathFindings(games, bench, versusLabel)]
  const srcMin = Math.max(minGames, Math.ceil(games.length * 0.15))
  const timingRows = peer.data ? itemTimings(games, peer.data, 0.25) : []
  const all = [...findings, ...sourceFindings(spanRates(games, bench, SOURCE_KEYS), versusLabel, srcMin), ...itemFindings(timingRows, (id) => assets.itemById.get(id)?.name ?? '', (id) => assets.itemById.get(id)?.cost ?? 0, versusLabel)]
  return (
    <>
      {games.length < 3 && <p className="muted small">Only {games.length} game{games.length === 1 ? '' : 's'} on {name}: read these as hints, not facts.</p>}
      <Highlights findings={all} versusLabel={versusLabel} games={games.length} hero={name} />
      <Summary games={games} />
      <Section title="When in the game you fall behind" how={`Your numbers per minute in each part of the game vs ${versusLabel} on ${name}. Green: you get more. Red: you get less.`}>
        <SpanTable rates={rates} minGames={minGames} versusLabel={versusLabel} />
        <TotalChart totals={totals} versusLabel={versusLabel} />
      </Section>
      <Section title="Where your souls come from" how="Souls a minute from each source in each part of the game. Bold is where most souls come from.">
        <SourceTable games={games} bench={bench} minGames={srcMin} versusLabel={versusLabel} />
      </Section>
      <Section title={`Item timings on ${name}`} how={`When you buy your usual items vs ${versusLabel}. Latest first.`}>
        {peer.data ? <Timings assets={assets} rows={timingRows} versusLabel={versusLabel} /> : <p className="muted small">Loading…</p>}
      </Section>
      <Section title={`Games on ${name}`} how="Click a game for the full breakdown of that match.">
        <GameList assets={assets} games={games} bench={bench} versusLabel={versusLabel} onPick={openMatch} />
      </Section>
      <AllFindings findings={all} />
    </>
  )
}

function MatchView({ assets, accountId, matchId, bench, versusLabel, peerF, others, mark, onMark }: { assets: Assets; accountId: number; matchId: number; bench: Bench; versusLabel: string; peerF: Filters; others: CGame[]; mark: Mark | null; onMark: (g: CGame) => void }) {
  const m = useLoad(() => fullMatch(matchId, accountId, assets), [matchId, accountId])
  const heroId = m.data?.game.hero ?? 0
  const peer = useLoad(() => (heroId ? buyTimes(heroId, peerF, assets) : Promise.resolve(new Map())), [heroId, peerF])
  if (m.error) return <p className="error">Couldn't load the match: {m.error}</p>
  if (!m.data) return m.data === null && !m.error ? <p className="muted">Loading the match…</p> : <p className="muted">Loading the match…</p>
  const f = m.data
  const g = f.game
  const hero = assets.heroById.get(g.hero)
  const b = bench(g.hero)
  const rates = spanRates([g], bench)
  const opp = f.players.filter((p) => p.team !== f.team && p.lane === f.lane && f.lane)
  const mate = f.players.filter((p) => p.team === f.team && p.lane === f.lane && p.slot !== f.slot && f.lane)
  const last = g.snaps[g.snaps.length - 1]
  const heroOf = (slot: number) => assets.heroById.get(f.players.find((p) => p.slot === slot)?.hero ?? 0)
  const review = f.deaths ?? []
  const lead = teamLead(f)
  const findings = [
    ...(b ? [...matchFindings(f, bench, versusLabel), ...sourceFindings(spanRates([g], bench, SOURCE_KEYS), versusLabel, 1)] : []),
    ...deathReviewFindings(review, 1),
    ...leadFindings(f),
  ]
  // lane vs lane opponents at 3/6/9/12 min
  const laneRows = [180, 360, 540, 720].filter((t) => g.snaps.some((s) => s.t === t))
  const avgOpp = (t: number, k: keyof Snap) => {
    const xs = opp.map((p) => p.snaps.find((s) => s.t === t)?.[k] as number | undefined).filter((x): x is number => x != null)
    return xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : NaN
  }
  const dmgRows = f.players
    .filter((p) => p.team !== f.team)
    .map((p) => ({ p, dealt: f.dealt?.[p.slot] ?? 0, taken: f.taken?.[p.slot] ?? 0 }))
    .sort((a, b) => b.dealt + b.taken - (a.dealt + a.taken))
  const dmgMax = Math.max(1, ...dmgRows.map((r) => Math.max(r.dealt, r.taken)))
  const myTeam = f.players.filter((p) => p.team === f.team).sort((a, b) => b.souls - a.souls)
  const theirTeam = f.players.filter((p) => p.team !== f.team).sort((a, b) => b.souls - a.souls)
  const soulPlace = [...f.players].sort((a, b) => b.souls - a.souls).findIndex((p) => p.slot === f.slot) + 1
  const series: Series[] = [{ label: 'You', color: YOU, pts: g.snaps.map((s) => ({ t: s.t, v: s.souls })) }]
  if (b) series.push({ label: versusLabel.replace(' players', ''), color: AVG, pts: [...b.values()].filter((s) => s.t <= g.dur + 60).map((s) => ({ t: s.t, v: s.souls })) })
  if (opp.length) {
    const ts = g.snaps.map((s) => s.t)
    series.push({ label: 'Lane enemy', color: OPP, dash: true, pts: ts.map((t) => ({ t, v: avgOpp(t, 'souls') })).filter((p) => !isNaN(p.v)) })
  }
  return (
    <>
      <div className="matchhead">
        {hero?.icon && <img src={hero.icon} alt="" />}
        <div>
          <b className={g.win ? 'good' : 'bad'}>{g.win ? 'Win' : 'Loss'}</b> on {hero?.name} · {clock(g.dur)} · {new Date(g.start * 1000).toLocaleString()} · {g.ranked ? 'ranked' : 'unranked'}
          <div className="small muted">
            {last?.kills}/{last?.deaths}/{last?.assists} · {compact(last?.souls ?? 0)} souls ({soulPlace} of {f.players.length} in the game) · {last?.lh} last hits · match {g.id}
          </div>
        </div>
        {mark?.matchId === g.id ? (
          <span className="markbadge">Your start point</span>
        ) : (
          <button className="btn markbtn" onClick={() => onMark(g)} title="Compare every game from this one on with the games before it">
            Compare from this game on
          </button>
        )}
      </div>
      {!b && <p className="muted small">Not enough {versusLabel} on {hero?.name} to compare this match.</p>}
      <Highlights findings={findings} versusLabel={versusLabel} games={1} />
      <LineChart title="Souls through the game" series={series} />
      <LikeThisGame g={g} others={others} hero={hero?.name ?? ''} />
      {b && (
        <>
          <h3>Minute by minute vs {versusLabel}</h3>
          <SpanTable rates={rates} minGames={1} versusLabel={versusLabel} single />
          <SourceTable games={[g]} bench={bench} minGames={1} versusLabel={versusLabel} />
        </>
      )}

      {opp.length > 0 && (
        <>
          <h3>Lane</h3>
          <p className="small muted">
            Against{' '}
            {opp.map((p) => assets.heroById.get(p.hero)?.name).join(' and ')}
            {mate.length > 0 && <>, with {mate.map((p) => assets.heroById.get(p.hero)?.name).join(' and ')}</>}. Each cell: you, then the lane enemies’ average in grey.
          </p>
          <div className="tablewrap">
            <table className="items compare">
              <thead>
                <tr>
                  <th>At</th>
                  <th>Souls</th>
                  <th>Last hits</th>
                  <th>Denies</th>
                  <th>Kills</th>
                  <th>Deaths</th>
                  <th>Hero damage</th>
                </tr>
              </thead>
              <tbody>
                {laneRows.map((t) => {
                  const s = g.snaps.find((x) => x.t === t)!
                  return (
                    <tr key={t}>
                      <td>{mins(t)} min</td>
                      <Pair a={s.souls} b={avgOpp(t, 'souls')} big />
                      <Pair a={s.lh} b={avgOpp(t, 'lh')} />
                      <Pair a={s.denies} b={avgOpp(t, 'denies')} />
                      <Pair a={s.kills} b={avgOpp(t, 'kills')} />
                      <Pair a={s.deaths} b={avgOpp(t, 'deaths')} low />
                      <Pair a={s.dmg} b={avgOpp(t, 'dmg')} big />
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {(() => {
            const s = g.snaps.find((x) => x.t === 540)
            return s?.possible ? (
              <p className="small">
                You last-hit <b>{pct(s.lh / s.possible, 0)}</b> of the creeps in reach by 9 minutes ({s.lh} of {s.possible}).
              </p>
            ) : null
          })()}
        </>
      )}

      <h3>Deaths</h3>
      {g.deaths.length === 0 ? (
        <p className="small good">No deaths this game.</p>
      ) : (
        <>
          <p className="small">
            {g.deaths.length} deaths, {clock(g.deaths.reduce((a, d) => a + d.dur, 0))} spent dead ({Math.round((g.deaths.reduce((a, d) => a + d.dur, 0) / g.dur) * 100)}% of the game)
            {review.length > 0 && <>: {(['alone', 'outnumbered', 'even'] as const).map((k) => `${review.filter((d) => d.kind === k).length} ${DEATH_KIND[k].toLowerCase()}`).join(', ')}</>}.
          </p>
          <div className="tablewrap">
            <table className="items">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Killed by</th>
                  <th>What happened</th>
                  <th>Killer's souls</th>
                  <th>Time to kill</th>
                  <th>Dead for</th>
                </tr>
              </thead>
              <tbody>
                {g.deaths.map((d, i) => {
                  const k = heroOf(d.killer)
                  const r = review[i]
                  return (
                    <tr key={i}>
                      <td>{clock(d.t)}</td>
                      <td className="who">
                        {k?.icon && <img src={k.icon} alt="" />}
                        {k?.name ?? 'Creeps or objective'}
                      </td>
                      <td className={r?.kind === 'alone' || r?.kind === 'outnumbered' ? 'bad' : ''}>
                        {r && r.kind !== 'unknown' ? (
                          <>
                            {DEATH_KIND[r.kind]}{' '}
                            <small className="muted">
                              (you{r.allies ? ` + ${r.allies}` : ' alone'} vs {r.enemies})
                            </small>
                          </>
                        ) : (
                          <span className="muted">–</span>
                        )}
                      </td>
                      <td className={r && r.soulsBehind >= 3000 ? 'bad' : r && r.soulsBehind <= -3000 ? 'good' : ''}>{r && k ? `${r.soulsBehind >= 0 ? '+' : '−'}${compact(Math.abs(r.soulsBehind))}` : '–'}</td>
                      <td className={d.ttk > 0 && d.ttk < 3 ? 'bad' : ''}>{d.ttk > 0 ? `${d.ttk.toFixed(1)} s` : '–'}</td>
                      <td>{d.dur} s</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            What happened: who was alive within reach 2 seconds before you died (you and your teammates vs enemies). Outnumbered: two or more extra enemies. Killer's souls: how many more (+) or fewer souls your killer had than you. Time to kill: from the first hit to the death; under 3 seconds (red) usually means you were caught out or burst.
          </p>
        </>
      )}

      <h3>Items, in buy order</h3>
      {peer.data ? (
        <div className="tablewrap">
          <table className="items">
            <thead>
              <tr>
                <th>Item</th>
                <th>You bought at</th>
                <th>{versusLabel} on average</th>
                <th>Difference</th>
                <th>Sold</th>
              </tr>
            </thead>
            <tbody>
              {g.buys.map((x, i) => {
                const it = assets.itemById.get(x.id)
                const p = peer.data!.get(x.id)
                const d = p ? x.t - p.t : 0
                return (
                  <tr key={i}>
                    <td className="who">
                      {it?.icon && <img src={it.icon} alt="" />}
                      {it?.name}
                    </td>
                    <td>{clock(x.t)}</td>
                    <td className="muted">{p ? clock(p.t) : '–'}</td>
                    <td className={!p ? '' : d > 120 ? 'bad' : d < -120 ? 'good' : ''}>{p ? `${d >= 0 ? '+' : '−'}${clock(Math.abs(d))}` : '–'}</td>
                    <td className="muted">{x.sold ? clock(x.sold) : ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted small">Loading…</p>
      )}

      <h3>Damage with each enemy</h3>
      <div className="bars srcbars">
        {dmgRows.map(({ p, dealt, taken }) => {
          const h = assets.heroById.get(p.hero)
          return (
            <div key={p.slot} className="srcrow" title={`${h?.name}: you dealt ${Math.round(dealt)}, took ${Math.round(taken)}`}>
              <span className="barlabel who">
                {h?.icon && <img src={h.icon} alt="" />}
                {h?.name}
              </span>
              <span className="srcpair">
                <span className="bartrack">
                  <span className="barfill" style={{ width: `${(dealt / dmgMax) * 100}%`, background: YOU }} />
                </span>
                <span className="bartrack">
                  <span className="barfill" style={{ width: `${(taken / dmgMax) * 100}%`, background: 'var(--bad)' }} />
                </span>
              </span>
              <span className="srcnums">
                <b>{compact(dealt)}</b>
                <small className="muted">{compact(taken)}</small>
              </span>
            </div>
          )
        })}
      </div>
      <p className="muted small">
        <span className="swatch" style={{ background: YOU }} /> damage you dealt <span className="swatch" style={{ background: 'var(--bad)' }} /> damage you took from them
      </p>

      <h3>Scoreboard</h3>
      <div className="twocol">
        {[myTeam, theirTeam].map((team, ti) => (
          <div key={ti} className="tablewrap">
            <table className="items">
              <thead>
                <tr>
                  <th>{ti ? 'Enemy team' : 'Your team'}</th>
                  <th>K/D/A</th>
                  <th>Souls</th>
                  <th>Last hits</th>
                </tr>
              </thead>
              <tbody>
                {team.map((p) => {
                  const h = assets.heroById.get(p.hero)
                  return (
                    <tr key={p.slot} className={p.slot === f.slot ? 'on' : ''}>
                      <td className="who">
                        {h?.icon && <img src={h.icon} alt="" />}
                        {h?.name}
                      </td>
                      <td>
                        {p.k}/{p.d}/{p.a}
                      </td>
                      <td>{compact(p.souls)}</td>
                      <td>{p.lh}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>

      {lead.length > 2 && (
        <>
          <h3>Team souls lead</h3>
          <div className="objline">
            {lead.map((x) => (
              <span key={x.t} className={x.lead >= 1000 ? 'obj took' : x.lead <= -1000 ? 'obj lost' : 'obj'}>
                <b>{mins(x.t)} min</b> {x.lead >= 0 ? '+' : '−'}
                {compact(Math.abs(x.lead))}
              </span>
            ))}
          </div>
          <p className="muted small">Your team's souls minus the enemy team's. Green: your team ahead by 1,000+. Red: behind.</p>
        </>
      )}

      <Objectives f={f} />
      {f.buffs.length > 0 && (
        <p className="small muted">
          Power-ups picked up: {f.buffs.reduce((a, x) => a + x.times.length, 0)} (first at {clock(Math.min(...f.buffs.flatMap((x) => x.times)))}).
        </p>
      )}
    </>
  )
}

/** Deaths over several games, from the full match data (loaded on request: about 1 MB a game). */
function DeathPatterns({ assets, accountId, games }: { assets: Assets; accountId: number; games: CGame[] }) {
  const [go, setGo] = useState(false)
  const data = useLoad(async () => (go ? (await Promise.all(games.map((g) => fullMatch(g.id, accountId, assets).catch(() => null)))).filter((x): x is FullMatch => !!x) : null), [go, games.map((g) => g.id).join(',')])
  if (!go)
    return (
      <button className="btn" onClick={() => setGo(true)}>
        Review my deaths in the last {games.length} games
      </button>
    )
  if (data.error) return <p className="error small">{data.error}</p>
  if (!data.data) return <p className="muted small">Loading {games.length} matches…</p>
  const all = data.data.flatMap((f) => f.deaths ?? []).filter((d) => d.kind !== 'unknown')
  if (!all.length) return <p className="muted small">No deaths found in these games.</p>
  const kinds = (['alone', 'outnumbered', 'even'] as const).map((k) => ({ k, n: all.filter((d) => d.kind === k).length }))
  const killers = [...all.reduce((m, d) => m.set(d.killerHero, (m.get(d.killerHero) ?? 0) + 1), new Map<number, number>())]
    .filter(([h]) => h)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
  const early = all.filter((d) => d.t < 600).length
  const ahead = all.filter((d) => d.soulsBehind >= 3000).length
  return (
    <>
      <div className="cards">
        {kinds.map(({ k, n }) => (
          <div key={k} className="card">
            <div className="muted small">{DEATH_KIND[k]}</div>
            <div className={`big ${k === 'even' ? '' : 'bad'}`}>{Math.round((n / all.length) * 100)}%</div>
            <div className="small">{n} of {all.length} deaths</div>
          </div>
        ))}
        <div className="card">
          <div className="muted small">Killer 3,000+ souls ahead</div>
          <div className="big">{Math.round((ahead / all.length) * 100)}%</div>
        </div>
        <div className="card">
          <div className="muted small">Deaths before 10 min</div>
          <div className="big">{(early / data.data.length).toFixed(1)}</div>
          <div className="small">a game</div>
        </div>
      </div>
      {killers.length > 0 && (
        <p className="small">
          Killed most by:{' '}
          {killers.map(([h, n], i) => (
            <span key={h}>
              {i ? ', ' : ''}
              <b>{assets.heroById.get(h)?.name}</b> {n}
            </span>
          ))}
        </p>
      )}
      <FindingList list={deathReviewFindings(all, data.data.length)} />
      <p className="muted small">Caught alone: no teammate alive within reach 2 seconds before dying. Outnumbered: two or more extra enemies (you and your teammates vs them).</p>
    </>
  )
}

/** This game next to your average win and loss on the same hero. */
function LikeThisGame({ g, others, hero }: { g: CGame; others: CGame[]; hero: string }) {
  if (others.length < 3) return null
  const { rows, findings, likeLosses, counted } = likeThisGame(g, others)
  const f = (r: LikeRow, v: number | null) => (v == null ? '–' : r.big ? compact(v) : String(Math.round(v * 10) / 10))
  const closer = (r: LikeRow) => (r.win == null || r.loss == null ? '' : Math.abs(r.me - r.loss) < Math.abs(r.me - r.win) ? 'bad' : 'good')
  return (
    <section className="coachsec">
      <h3>Compared with your other {hero} games</h3>
      <p className="muted small how">
        This game next to your average win and average loss on {hero} ({others.filter((o) => o.win).length} wins, {others.filter((o) => !o.win).length} losses in your recent games).
        {counted >= 3 && (
          <>
            {' '}
            <b className={likeLosses * 2 > counted ? 'bad' : 'good'}>
              It looked like your {likeLosses * 2 > counted ? 'losses' : 'wins'} on {likeLosses * 2 > counted ? likeLosses : counted - likeLosses} of {counted} numbers.
            </b>
          </>
        )}
      </p>
      <FindingList list={findings} />
      <div className="tablewrap">
        <table className="items">
          <thead>
            <tr>
              <th></th>
              <th>This game</th>
              <th>Your average win</th>
              <th>Your average loss</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <td>{r.label}</td>
                <td className={closer(r)}>
                  <b>{f(r, r.me)}</b>
                </td>
                <td className="muted">{f(r, r.win)}</td>
                <td className="muted">{f(r, r.loss)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">Green: closer to your wins. Red: closer to your losses.</p>
    </section>
  )
}

/** Grades per area for this week vs last week (or your last 10 games vs the 10 before), plus this week's biggest mistakes. */
function ReportCard({ assets, games, bench, versusLabel, openMatch, mark, setMark, more }: { assets: Assets; games: CGame[]; bench: Bench; versusLabel: string; openMatch: (m: number) => void; mark: Mark | null; setMark: (g: CGame | null) => void; more?: () => void }) {
  const [mode, setMode] = useState<'mark' | 'week'>('mark')
  const byStart = mode === 'mark' && !!mark
  const now = Date.now() / 1000
  const WEEK = 7 * 86400
  let cur = games.filter((g) => g.start >= now - WEEK && bench(g.hero))
  let prev = games.filter((g) => g.start < now - WEEK && g.start >= now - 2 * WEEK && bench(g.hero))
  let names = ['This week', 'Last week']
  const markGame = mark ? games.find((g) => g.id === mark.matchId) : undefined
  const markName = mark ? `${new Date(mark.start * 1000).toLocaleDateString()} (${assets.heroById.get(mark.hero)?.name ?? ''})` : ''
  const startBar = (
    <div className="markbar">
      {mark ? (
        <>
          <span>
            Start point: <b>{markName}</b>
            {markGame && (
              <>
                {' '}
                <button className="link" onClick={() => openMatch(mark.matchId)}>
                  open game
                </button>
              </>
            )}
          </span>
          <Seg
            value={byStart ? 'mark' : 'week'}
            onChange={setMode}
            options={[
              ['mark', 'Since my start point'],
              ['week', 'This week vs last week'],
            ]}
          />
          <button className="link" onClick={() => setMark(null)}>
            Remove start point
          </button>
        </>
      ) : (
        <span className="muted">
          Want to see if you're getting better from a certain game on? Press <b>Start here</b> next to a game below, or <b>Compare from this game on</b> when looking at a match.
        </span>
      )}
    </div>
  )
  if (byStart) {
    cur = games.filter((g) => g.start >= mark!.start && bench(g.hero))
    prev = games.filter((g) => g.start < mark!.start && bench(g.hero))
    names = [`Since ${markName}`, 'Before']
  } else if (cur.length < 4) {
    const ok = games.filter((g) => bench(g.hero))
    cur = ok.slice(0, 10)
    prev = ok.slice(10, 20)
    names = [`Last ${cur.length} games`, `The ${prev.length} before`]
  }
  const trend = <GameTrend games={games} bench={bench} mark={mark} versusLabel={versusLabel} />
  const picker = (
    <details className="coachsec allfindings" open={!mark}>
      <summary>{mark ? 'Move your start point' : 'Pick a start point'}</summary>
      <GameList assets={assets} games={games} bench={bench} versusLabel={versusLabel} onPick={openMatch} onMark={setMark} mark={mark} />
    </details>
  )
  if (cur.length < 2)
    return (
      <>
        {startBar}
        <p className="muted">{byStart ? `${cur.length} game since your start point so far: play a few more and come back.` : 'Not enough recent games for a report card.'}</p>
        {trend}
        {picker}
      </>
    )
  const wr = (xs: CGame[]) => (xs.length ? Math.round((xs.filter((g) => g.win).length / xs.length) * 100) : 0)
  const rows = AREAS.map((a) => ({ a, now: areaScore(cur, bench, a), before: prev.length >= 2 ? areaScore(prev, bench, a) : null }))
  const findings = [
    ...startFindings(cur, bench, versusLabel),
    ...timingFindings(spanRates(cur, bench), totalsAt(cur, bench), versusLabel, Math.max(2, Math.ceil(cur.length * 0.2))),
    ...deathFindings(cur, bench, versusLabel),
    ...sourceFindings(spanRates(cur, bench, SOURCE_KEYS), versusLabel, Math.max(2, Math.ceil(cur.length * 0.2))),
  ]
  const p = (v: number) => `${v >= 0 ? '+' : '−'}${Math.round(Math.abs(v) * 100)}%`
  const change = (a: number, b: number) => (grade(a) === grade(b) ? `still ${grade(b)}, ${p(a)} → ${p(b)}` : `${grade(a)} → ${grade(b)} (${p(a)} → ${p(b)})`)
  const better = rows.filter((r) => r.now && r.before && r.now.v - r.before.v >= 0.05)
  const worse = rows.filter((r) => r.now && r.before && r.now.v - r.before.v <= -0.05)
  return (
    <>
      {startBar}
      {byStart && prev.length < 3 && (
        <p className="muted small">
          Only {prev.length} older game{prev.length === 1 ? '' : 's'} to compare with.{' '}
          {more && (
            <button className="link" onClick={more}>
              Load your last 100 games
            </button>
          )}
        </p>
      )}
      <div className="reporthead">
        <div>
          <small className="muted">{names[0]}</small>
          <b>
            {cur.length} games · {wr(cur)}% won
          </b>
        </div>
        {prev.length > 0 && (
          <div>
            <small className="muted">{names[1]}</small>
            <b className="muted">
              {prev.length} games · {wr(prev)}% won
            </b>
          </div>
        )}
      </div>
      <div className="grades">
        {rows.map(({ a, now: n, before: b }) => {
          const d = n && b ? n.v - b.v : null
          return (
            <div key={a.key} className="gradecard">
              <small className="muted">{a.label}</small>
              <span className={`grade g${n ? grade(n.v) : 'x'}`}>{n ? grade(n.v) : '–'}</span>
              <small>{n ? `${n.v >= 0 ? '+' : '−'}${Math.round(Math.abs(n.v) * 100)}% vs ${versusLabel.replace(' players', '')}` : 'not enough games'}</small>
              {b && (
                <small className={d == null ? 'muted' : d >= 0.05 ? 'good' : d <= -0.05 ? 'bad' : 'muted'}>
                  {d != null && d >= 0.05 ? '▲ ' : d != null && d <= -0.05 ? '▼ ' : ''}
                  {names[1].toLowerCase()}: {grade(b.v)}
                </small>
              )}
              <small className="muted">{a.sub}</small>
            </div>
          )
        })}
      </div>
      <p className="muted small">
        Grades compare you with {versusLabel} on the same heroes: A is 15%+ better, B 5%+, C about the same, D 5%+ worse, F 15%+ worse.
      </p>
      {(better.length > 0 || worse.length > 0) && (
        <ul className="findings">
          {better.map((r) => (
            <li key={r.a.key} className="good">
              <b>{r.a.label} got better</b> than {names[1].toLowerCase()}: {change(r.before!.v, r.now!.v)}.
            </li>
          ))}
          {worse.map((r) => (
            <li key={r.a.key} className="bad">
              <b>{r.a.label} got worse</b> than {names[1].toLowerCase()}: {change(r.before!.v, r.now!.v)}.
            </li>
          ))}
        </ul>
      )}
      {trend}
      <Highlights findings={findings} versusLabel={versusLabel} games={cur.length} />
      <Section title={`Games: ${names[0].toLowerCase()}`} how="Click a game for the full breakdown of that match.">
        <GameList assets={assets} games={cur} bench={bench} versusLabel={versusLabel} onPick={openMatch} />
      </Section>
      {picker}
    </>
  )
}

/** Every game's overall score vs the benchmark, oldest to newest, a 5-game average line and the start point. */
function GameTrend({ games, bench, mark, versusLabel }: { games: CGame[]; bench: Bench; mark: Mark | null; versusLabel: string }) {
  const pts = [...games]
    .sort((a, b) => a.start - b.start)
    .map((g) => ({ g, v: gameScore(g, bench) }))
    .filter((x): x is { g: CGame; v: number } => x.v != null)
  if (pts.length < 5) return null
  const W = 640
  const H = 170
  const L = 40
  const R = 10
  const T = 12
  const B = 18
  const lim = Math.min(1, Math.max(0.3, ...pts.map((p) => Math.abs(p.v)))) // clamp outliers at ±100%
  const x = (i: number) => L + (i / (pts.length - 1)) * (W - L - R)
  const y = (v: number) => T + (1 - (Math.max(-lim, Math.min(lim, v)) + lim) / (2 * lim)) * (H - T - B)
  const avg = pts.map((_, i) => {
    const w = pts.slice(Math.max(0, i - 4), i + 1)
    return w.reduce((a, p) => a + p.v, 0) / w.length
  })
  const mi = mark ? pts.findIndex((p) => p.g.start >= mark.start) : -1
  const before = mi > 0 ? pts.slice(0, mi) : []
  const after = mi >= 0 ? pts.slice(mi) : []
  const mean = (xs: typeof pts) => xs.reduce((a, p) => a + p.v, 0) / Math.max(1, xs.length)
  const pc = (v: number) => `${v >= 0 ? '+' : '−'}${Math.round(Math.abs(v) * 100)}%`
  return (
    <section className="coachsec">
      <h3>Game by game</h3>
      <p className="muted small how">
        Each dot is one game: how far above or below {versusLabel} you were, averaged over lane, farming, fighting, staying alive, damage and objectives. The line is your average over the last 5 games.
        {before.length >= 3 && after.length >= 1 && (
          <>
            {' '}
            <b className={mean(after) > mean(before) ? 'good' : 'bad'}>
              Since your start point: {pc(mean(after))} on average, before it {pc(mean(before))}.
            </b>
          </>
        )}
      </p>
      <div className="soulchart">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Score of each game over time">
          {[lim, lim / 2, 0, -lim / 2, -lim].map((v) => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" strokeDasharray={v ? undefined : '0'} />
              <text x={L - 6} y={y(v) + 4} textAnchor="end" className="axis">
                {pc(v)}
              </text>
            </g>
          ))}
          {mi > 0 && (
            <g>
              <rect x={x(mi) - 3} y={T} width={W - R - x(mi) + 3} height={H - T - B} fill="var(--accent)" opacity={0.06} />
              <line x1={x(mi) - 3} x2={x(mi) - 3} y1={T} y2={H - B} stroke="var(--accent)" strokeDasharray="4 3" />
              <text x={x(mi) + 2} y={T + 10} className="axis" fill="var(--accent)">
                start point
              </text>
            </g>
          )}
          <path d={avg.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(' ')} fill="none" stroke={YOU} strokeWidth={2} />
          {pts.map((p, i) => (
            <circle key={p.g.id} cx={x(i)} cy={y(p.v)} r={3.5} fill={p.g.win ? 'var(--good)' : 'var(--bad)'} opacity={0.85}>
              <title>{`${new Date(p.g.start * 1000).toLocaleDateString()}: ${p.g.win ? 'win' : 'loss'}, ${pc(p.v)} vs ${versusLabel}`}</title>
            </circle>
          ))}
          <text x={L} y={H - 4} className="axis">
            older
          </text>
          <text x={W - R} y={H - 4} textAnchor="end" className="axis">
            newer
          </text>
        </svg>
        <div className="small muted charttip">
          <span className="swatch" style={{ background: 'var(--good)' }} /> win <span className="swatch" style={{ background: 'var(--bad)' }} /> loss <span className="swatch" style={{ background: YOU }} /> 5-game average
        </div>
      </div>
    </section>
  )
}

function Objectives({ f }: { f: FullMatch }) {
  if (!f.objectives.length) return null
  return (
    <>
      <h3>Objectives</h3>
      <div className="objline">
        {f.objectives.map((o, i) => (
          <span key={i} className={o.team === f.team ? 'obj lost' : 'obj took'} title={`${o.team === f.team ? 'Your team lost' : 'Your team took'} a ${objectiveName(o.id)} at ${clock(o.t)}`}>
            <b>{clock(o.t)}</b> {o.team === f.team ? 'lost' : 'took'} {objectiveName(o.id)}
          </span>
        ))}
      </div>
    </>
  )
}

// ---------- pieces ----------

function Summary({ games }: { games: CGame[] }) {
  const wins = games.filter((g) => g.win).length
  const a = aim(games)
  const cs = creepShare(games)
  const last = games.map((g) => g.snaps[g.snaps.length - 1]).filter(Boolean)
  const perMin = last.reduce((x, s) => x + s.souls, 0) / Math.max(1, games.reduce((x, g) => x + g.dur, 0) / 60)
  return (
    <div className="cards">
      <div className="card">
        <div className="muted small">Games</div>
        <div className="big">{games.length}</div>
        <div className="small">{pct(wins / Math.max(1, games.length), 0)} won</div>
      </div>
      <div className="card">
        <div className="muted small">Souls per minute</div>
        <div className="big">{Math.round(perMin)}</div>
      </div>
      {a && (
        <div className="card">
          <div className="muted small">Accuracy</div>
          <div className="big">{pct(a.acc, 0)}</div>
          <div className="small">{pct(a.head, 0)} of hero hits are headshots</div>
        </div>
      )}
      {cs != null && (
        <div className="card">
          <div className="muted small">Lane creeps last-hit by 9 min</div>
          <div className="big">{pct(cs, 0)}</div>
          <div className="small">of the ones in reach</div>
        </div>
      )}
    </div>
  )
}

/** The top of every view: the three biggest mistakes, big and numbered, and what's going well. */
function Highlights({ findings, versusLabel, games, hero }: { findings: Finding[]; versusLabel: string; games: number; hero?: string }) {
  const { bad, good } = highlights(findings)
  if (!bad.length && !good.length) return null
  return (
    <div className="highlights">
      <div className="hl-col">
        <h3>Biggest mistakes{hero ? ` on ${hero}` : ''}</h3>
        {bad.length ? (
          <ol className="hl-list">
            {bad.map((f, i) => (
              <li key={i} className="bad">
                <b>{f.text}</b>
                {f.tip && <span>{f.tip}.</span>}
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted">Nothing big: you're level with or ahead of {versusLabel} almost everywhere.</p>
        )}
      </div>
      {good.length > 0 && (
        <div className="hl-col">
          <h3>What you do best</h3>
          <ul className="hl-list">
            {good.map((f, i) => (
              <li key={i} className="good">
                <b>{f.text}</b>
              </li>
            ))}
          </ul>
        </div>
      )}
      <small className="muted hl-note">
        Compared with {versusLabel} on the same hero{games > 1 ? `, over ${games} games` : ''}. Everything else is in the sections below.
      </small>
    </div>
  )
}

function Section({ title, how, children }: { title: string; how: string; children: React.ReactNode }) {
  return (
    <section className="coachsec">
      <h3>{title}</h3>
      <p className="muted small how">{how}</p>
      {children}
    </section>
  )
}

function AllFindings({ findings, note }: { findings: Finding[]; note?: string }) {
  if (!findings.length) return null
  return (
    <details className="coachsec allfindings">
      <summary>Every finding ({findings.length})</summary>
      <Findings title="" findings={findings} />
      {note && <p className="muted small">{note}</p>}
    </details>
  )
}

function Findings({ title, findings }: { title: string; findings: Finding[] }) {
  if (!findings.length) return null
  const bad = findings.filter((f) => f.tone === 'bad')
  const info = findings.filter((f) => f.tone === 'info')
  const good = findings.filter((f) => f.tone === 'good')
  return (
    <>
      {title && <h3>{title}</h3>}
      <FindingList list={[...bad, ...info]} />
      {good.length > 0 && (
        <>
          <h4>Doing well</h4>
          <FindingList list={good} />
        </>
      )}
    </>
  )
}

function FindingList({ list }: { list: Finding[] }) {
  if (!list.length) return <p className="muted small">Nothing stands out.</p>
  return (
    <>
      <ul className="findings">
        {list.map((f, i) => (
          <li key={i} className={f.tone}>
            <span>{f.text}</span>
            {f.tip && <small className="muted"> {f.tip}.</small>}
          </li>
        ))}
      </ul>
    </>
  )
}

/** Stat rows × time spans; each cell is your per-minute rate vs the benchmark, coloured by how much better or worse. */
function SpanTable({ rates, minGames, versusLabel, single }: { rates: Record<string, Cell[]>; minGames: number; versusLabel: string; single?: boolean }) {
  const cols = shownSpans(rates, minGames)
  if (!cols.length) return <p className="muted small">Not enough games to compare.</p>
  return (
    <>
      <div className="tablewrap">
        <table className="items heat">
          <thead>
            <tr>
              <th>Per minute</th>
              {cols.map((i) => (
                <th key={i}>{span(i)} min</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {METRICS.filter((m) => cols.some((i) => rates[m.key][i].peer >= m.min)).map((m) => (
              <tr key={m.key}>
                <td>{m.label}</td>
                {cols.map((i) => {
                  const c = rates[m.key][i]
                  if (single && COUNTS.includes(m.key)) {
                    // one game: how many in this span vs the benchmark's average count
                    const len = (STAMPS[i] - (i ? STAMPS[i - 1] : 0)) / 60
                    const you = Math.round(c.you * len)
                    const peer = c.peer * len
                    const d = m.low ? peer - you : you - peer
                    return (
                      <td key={i} className={d >= 0.75 ? 'good' : d <= -0.75 ? 'bad' : ''} title={`${m.label} at ${span(i)} min: you ${you}, ${versusLabel} ${peer.toFixed(1)} on average`}>
                        {you} <small className="muted">{peer.toFixed(1)}</small>
                      </td>
                    )
                  }
                  if (c.peer < m.min) return <td key={i} className="muted">–</td>
                  const g = goodness(c, m.low)
                  const a = Math.min(1, Math.abs(g) / 0.4) * 0.5
                  const bg = g >= 0 ? `rgba(108,197,108,${a})` : `rgba(224,106,90,${a})`
                  const f = (v: number) => (v >= 100 ? compact(v) : v.toFixed(v >= 10 ? 0 : 2))
                  return (
                    <td key={i} style={{ background: bg }} title={`${m.label} per minute at ${span(i)} min: you ${f(c.you)}, ${versusLabel} ${f(c.peer)} (${c.games} game${c.games === 1 ? '' : 's'})`}>
                      {signed(ratio(c))}
                    </td>
                  )
                })}
              </tr>
            ))}
            <tr className="muted small">
              <td>Games</td>
              {cols.map((i) => (
                <td key={i}>{rates.souls[i].games}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="muted small">
        How much more (green) or less (red) you get per minute in each part of the game than {versusLabel}. For deaths, green means fewer.
        {single && ` Kills, deaths, assists and denies show how many you had in that span, then ${versusLabel}' average in grey.`} Hover a cell for the numbers.
      </p>
    </>
  )
}

function TotalChart({ totals, versusLabel }: { totals: Record<string, Cell[]>; versusLabel: string }) {
  const [key, setKey] = useState<string>('souls')
  const metric = METRICS.find((m) => m.key === key)!
  const cells = totals[key]
  const idx = STAMPS.map((_, i) => i).filter((i) => cells[i].games >= 2 || (cells[i].games >= 1 && cells.every((c) => c.games <= 1)))
  if (idx.length < 2) return null
  const series: Series[] = [
    { label: 'You', color: YOU, pts: [{ t: 0, v: 0 }, ...idx.map((i) => ({ t: STAMPS[i], v: cells[i].you }))] },
    { label: versusLabel.replace(' players', ''), color: AVG, pts: [{ t: 0, v: 0 }, ...idx.map((i) => ({ t: STAMPS[i], v: cells[i].peer }))] },
  ]
  return (
    <>
      <div className="toolbar">
        <Seg value={key} onChange={setKey} options={METRICS.filter((m) => m.key !== 'heal' && m.key !== 'denies').map((m) => [m.key as string, m.label])} />
      </div>
      <LineChart title={`${metric.label} so far, average per game`} series={series} />
    </>
  )
}

/** Souls per minute from each source in each part of the game, you vs the benchmark; the biggest source per span in bold. */
function SourceTable({ games, bench, minGames, versusLabel }: { games: CGame[]; bench: Bench; minGames: number; versusLabel: string }) {
  const rates = spanRates(games, bench, SOURCE_KEYS)
  const cols = STAMPS.map((_, i) => i).filter((i) => rates.lane[i].games >= minGames)
  if (!cols.length) return null
  const top = (i: number, side: 'you' | 'peer') => SOURCES.reduce((a, s) => (rates[s.key][i][side] > rates[a.key][i][side] ? s : a)).key
  const found = sourceFindings(rates, versusLabel, minGames)
  const info = found.filter((f) => f.tone === 'info').slice(0, 3)
  return (
    <>
      <div className="tablewrap">
        <table className="items heat">
          <thead>
            <tr>
              <th>Souls per minute</th>
              {cols.map((i) => (
                <th key={i}>{span(i)} min</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SOURCES.map((s) => (
              <tr key={s.key}>
                <td>{s.label}</td>
                {cols.map((i) => {
                  const c = rates[s.key][i]
                  const r = c.peer > 0 ? c.you / c.peer - 1 : 0
                  const big = Math.abs(c.you - c.peer) * spanLen(i) >= 100
                  const tone = big && c.peer >= 15 && r >= 0.15 ? 'good' : big && c.peer >= 15 && r <= -0.15 ? 'bad' : ''
                  return (
                    <td key={i} className={tone} title={`${s.label} at ${span(i)} min: you ${Math.round(c.you)} souls a minute, ${versusLabel} ${Math.round(c.peer)}`}>
                      {top(i, 'you') === s.key ? <b>{Math.round(c.you)}</b> : Math.round(c.you)} <small className="muted">{top(i, 'peer') === s.key ? <b>{Math.round(c.peer)}</b> : Math.round(c.peer)}</small>
                    </td>
                  )
                })}
              </tr>
            ))}
            <tr className="muted small">
              <td>Games</td>
              {cols.map((i) => (
                <td key={i}>{rates.lane[i].games}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Each cell: your souls a minute from that source, then {versusLabel} in grey. Bold is the biggest source in that part of the game. Minions include the orbs you secure; boxes are crates and statues; other is the urn, denies and team bonus.
      </p>
      <FindingList list={[...found.filter((f) => f.tone !== 'info'), ...info]} />
    </>
  )
}

function Timings({ assets, rows, versusLabel, showHero }: { assets: Assets; rows: (ItemTiming & { hero?: number })[]; versusLabel: string; showHero?: boolean }) {
  if (!rows.length) return <p className="muted small">No item you buy often enough to compare yet.</p>
  return (
    <>
      <div className="tablewrap">
        <table className="items">
          <thead>
            <tr>
              {showHero && <th>Hero</th>}
              <th>Item</th>
              <th>You buy it at</th>
              <th>{versusLabel}</th>
              <th>Difference</th>
              <th>Games</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const it = assets.itemById.get(r.id)
              const h = r.hero ? assets.heroById.get(r.hero) : undefined
              const d = r.you - r.peer
              return (
                <tr key={`${r.hero ?? 0}-${r.id}`}>
                  {showHero && (
                    <td className="who">
                      {h?.icon && <img src={h.icon} alt="" />}
                      {h?.name}
                    </td>
                  )}
                  <td className="who">
                    {it?.icon && <img src={it.icon} alt="" />}
                    {it?.name}
                  </td>
                  <td>{clock(r.you)}</td>
                  <td className="muted">{clock(r.peer)}</td>
                  <td className={d > 120 ? 'bad' : d < -120 ? 'good' : ''}>
                    {d >= 0 ? '+' : '−'}
                    {clock(Math.abs(d))}
                  </td>
                  <td>{r.games}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small">Items you buy in a good share of your games, latest compared with {versusLabel} first. Two or more minutes late is red: usually a sign of lost farm or a slow route to the item.</p>
    </>
  )
}

function HeroTable({ assets, games, bench, versusLabel, onPick }: { assets: Assets; games: CGame[]; bench: Bench; versusLabel: string; onPick: (h: number) => void }) {
  const rows = heroCounts(games).map((h) => {
    const gs = games.filter((g) => g.hero === h.hero)
    const t = totalsAt(gs, bench, ['souls', 'deaths', 'kills'])
    const i12 = STAMPS.indexOf(720)
    const i20 = STAMPS.indexOf(1200)
    return { ...h, s12: t.souls[i12], s20: t.souls[i20], d12: t.deaths[i12], k20: t.kills[i20] }
  })
  const cell = (c: Cell, low?: boolean) => (c.games ? <td className={goodness(c, low) >= 0.1 ? 'good' : goodness(c, low) <= -0.1 ? 'bad' : ''}>{signed(ratio(c))}</td> : <td className="muted">–</td>)
  return (
    <>
      <div className="tablewrap">
        <table className="items">
          <thead>
            <tr>
              <th>Hero</th>
              <th>Games</th>
              <th>Won</th>
              <th>Souls at 12 min</th>
              <th>Souls at 20 min</th>
              <th>Deaths by 12 min</th>
              <th>Kills by 20 min</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const h = assets.heroById.get(r.hero)
              return (
                <tr key={r.hero} className={r.games < 3 ? 'faded' : ''} onClick={() => onPick(r.hero)}>
                  <td className="who">
                    {h?.icon && <img src={h.icon} alt="" />}
                    {h?.name}
                  </td>
                  <td>{r.games}</td>
                  <td>{pct(r.wins / r.games, 0)}</td>
                  {cell(r.s12)}
                  {cell(r.s20)}
                  {cell(r.d12, true)}
                  {cell(r.k20)}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small">Each number is you vs {versusLabel} on that hero. Click a hero for its full breakdown.</p>
    </>
  )
}

function HeroPicks({ assets, heroes, heroId, onPick }: { assets: Assets; heroes: { hero: number; games: number }[]; heroId: number; onPick: (h: number) => void }) {
  return (
    <div className="heropicks">
      {heroes.map((h) => {
        const info = assets.heroById.get(h.hero)
        return (
          <button key={h.hero} className={h.hero === heroId ? 'on' : ''} onClick={() => onPick(h.hero)} title={info?.name}>
            {info?.icon && <img src={info.icon} alt="" />}
            <span>{info?.name}</span>
            <small className="muted">{h.games}</small>
          </button>
        )
      })}
    </div>
  )
}

function GameList({ assets, games, bench, versusLabel, current, onPick, onMark, mark }: { assets: Assets; games: CGame[]; bench: Bench; versusLabel: string; current?: number; onPick: (m: number) => void; onMark?: (g: CGame) => void; mark?: Mark | null }) {
  const [all, setAll] = useState(false)
  const shown = all ? games : games.slice(0, 15)
  return (
    <>
      <div className="tablewrap">
        <table className="items">
          <thead>
            <tr>
              <th>When</th>
              <th>Hero</th>
              <th>Result</th>
              <th>K/D/A</th>
              <th>Length</th>
              <th>Souls at 12 min</th>
              <th>Souls at end</th>
              {onMark && <th></th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((g) => {
              const h = assets.heroById.get(g.hero)
              const s = g.snaps[g.snaps.length - 1]
              const g12 = soulGap(g, bench, 720)
              // end of game vs the benchmark at the last fixed time the game reached
              const lastT = [...STAMPS].reverse().find((t) => t <= g.dur)
              const gEnd = lastT ? soulGap(g, bench, lastT) : null
              const gapCell = (x: number | null) => (x == null ? <td className="muted">–</td> : <td className={x >= 0.1 ? 'good' : x <= -0.1 ? 'bad' : ''}>{signed(x)}</td>)
              return (
                <tr key={g.id} className={g.id === current ? 'on' : ''} onClick={() => onPick(g.id)}>
                  <td>{new Date(g.start * 1000).toLocaleDateString()}</td>
                  <td className="who">
                    {h?.icon && <img src={h.icon} alt="" />}
                    {h?.name}
                  </td>
                  <td className={g.win ? 'good' : 'bad'}>{g.win ? 'Win' : 'Loss'}</td>
                  <td>
                    {s?.kills}/{s?.deaths}/{s?.assists}
                  </td>
                  <td>{clock(g.dur)}</td>
                  {gapCell(g12)}
                  {gapCell(gEnd)}
                  {onMark && (
                    <td>
                      {mark?.matchId === g.id ? (
                        <span className="markbadge">Start point</span>
                      ) : (
                        <button
                          className="link"
                          onClick={(e) => {
                            e.stopPropagation()
                            onMark(g)
                          }}
                        >
                          Start here
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Souls vs {versusLabel} on the same hero. Click a game for the full breakdown.{' '}
        {games.length > 15 && (
          <button className="link" onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show all ${games.length}`}
          </button>
        )}
      </p>
    </>
  )
}

function Pair({ a, b, low, big }: { a: number; b: number; low?: boolean; big?: boolean }) {
  if (isNaN(b)) return <td>{big ? compact(a) : Math.round(a)}</td>
  const r = b ? a / b - 1 : a > 0 ? 1 : 0
  const good = low ? -r : r
  const f = (v: number) => (big ? compact(v) : String(Math.round(v * 10) / 10))
  return (
    <td className={Math.abs(a - b) < 1 && !big ? '' : good >= 0.1 ? 'good' : good <= -0.1 ? 'bad' : ''}>
      {f(a)} <small className="muted">{f(b)}</small>
    </td>
  )
}

interface Series {
  label: string
  color: string
  dash?: boolean
  pts: { t: number; v: number }[]
}

/** Lines over game time with labelled ends and a hover crosshair. */
function LineChart({ title, series }: { title: string; series: Series[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const live = series.filter((s) => s.pts.length >= 2)
  if (!live.length) return null
  const W = 640
  const H = 210
  const L = 44
  const R = 100
  const T = 10
  const B = 24
  const maxT = Math.max(...live.map((s) => s.pts[s.pts.length - 1].t))
  const maxY = Math.max(1e-6, ...live.flatMap((s) => s.pts.map((p) => p.v))) * 1.05
  const x = (t: number) => L + (t / maxT) * (W - L - R)
  const y = (v: number) => T + (1 - v / maxY) * (H - T - B)
  const step = niceStep(maxY / 4)
  const ticksY = Array.from({ length: Math.floor(maxY / step) + 1 }, (_, i) => i * step)
  const ticksX = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50].filter((m) => m * 60 <= maxT)
  const times = [...new Set(live.flatMap((s) => s.pts.map((p) => p.t)))].sort((a, b) => a - b)
  const fmt = (v: number) => (maxY >= 1000 ? compact(v) : v < 10 ? v.toFixed(1) : String(Math.round(v)))
  // end labels, nudged apart
  const ends = live.map((s) => ({ s, y: y(s.pts[s.pts.length - 1].v), x: x(s.pts[s.pts.length - 1].t) })).sort((a, b) => a.y - b.y)
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14
  const ht = hover != null ? times[hover] : null
  const valAt = (s: Series, t: number) => s.pts.reduce((a, p) => (Math.abs(p.t - t) < Math.abs(a.t - t) ? p : a))
  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect()
    const t = ((((e.clientX - box.left) / box.width) * W - L) / (W - L - R)) * maxT
    let best = 0
    times.forEach((p, i) => (Math.abs(p - t) < Math.abs(times[best] - t) ? (best = i) : 0))
    setHover(best)
  }
  return (
    <div className="soulchart">
      <div className="small muted">{title}</div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
        {ticksY.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" />
            <text x={L - 6} y={y(v) + 4} textAnchor="end" className="axis">
              {fmt(v)}
            </text>
          </g>
        ))}
        {ticksX.map((m) => (
          <text key={m} x={x(m * 60)} y={H - 6} textAnchor="middle" className="axis">
            {m}m
          </text>
        ))}
        {live.map((s) => (
          <path key={s.label} d={s.pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t)},${y(p.v)}`).join(' ')} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dash ? '5 4' : undefined} />
        ))}
        {ends.map((e) => (
          <text key={e.s.label} x={e.x + 6} y={e.y + 4} className="endlabel">
            {e.s.label}
          </text>
        ))}
        {ht != null && (
          <g pointerEvents="none">
            <line x1={x(ht)} x2={x(ht)} y1={T} y2={H - B} className="cross" />
            {live.map((s) => {
              const p = valAt(s, ht)
              return <circle key={s.label} cx={x(p.t)} cy={y(p.v)} r={4} fill={s.color} stroke="var(--panel)" strokeWidth={2} />
            })}
          </g>
        )}
        <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="transparent" onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
      </svg>
      <div className="small charttip">
        {ht != null ? <b>{clock(ht)}</b> : <span className="muted">hover for numbers</span>}
        {live.map((s) => (
          <span key={s.label}>
            {' '}
            · <span className="swatch" style={{ background: s.color }} /> {s.label}
            {ht != null && ` ${fmt(valAt(s, ht).v)}`}
          </span>
        ))}
      </div>
    </div>
  )
}

function niceStep(raw: number) {
  const p = 10 ** Math.floor(Math.log10(raw || 1))
  const n = raw / p
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p
}

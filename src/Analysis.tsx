// Analysis: how a player compares to others at their rank, hero by hero: stats per game, strengths and weaknesses,
// items worth buying more or less, all heroes together, habits (time of day, weekday, game length, session, after a
// loss), heroes worth trying at their rank and the weekly trend.
import { useMemo, useState } from 'react'
import { Seg, useLoad } from './BuildExplorer'
import { get } from './api'
import { filterParams, type Assets, type Filters } from './data'
import { afterResult, byDay, byHour, byLength, bySessionGame } from './habits'
import { Bars, Learning, Weeks, WinsLosses } from './HabitsView'
import { RankLadder } from './PlayerCompare'
import { RankTimeline } from './RankTimeline'
import { Timeline } from './Timeline'
import { matchHistory, meId, normalGames, playerRank, savedPlayers, won, type MatchRow } from './me'
import { playerItems } from './players'
import { baseStats, itemStats, type Scope } from './queries'
import { compact, pct, signedPct, toItemRows, wilson } from './stats'
import { RankBadge } from './TopPlayers'

export interface PlayerHero {
  hero_id: number
  matches_played: number
  wins: number
  time_played: number
  kills: number
  deaths: number
  assists: number
  total_player_damage: number
  total_player_damage_taken: number
  total_boss_damage: number
  networth_per_min: number
  last_hits_per_min: number
  denies_per_match: number
  accuracy: number
}
export interface PeerHero {
  hero_id: number
  wins: number
  matches: number
  total_kills: number
  total_deaths: number
  total_assists: number
  total_net_worth: number
  total_last_hits: number
  total_denies: number
  total_player_damage: number
  total_player_damage_taken: number
  total_boss_damage: number
  total_shots_hit: number
  total_shots_missed: number
}

type Versus = 'rank' | 'up' | 'top' | 'all'
const MIN_HERO_GAMES = 3

/** Per-game numbers for comparing a player with everyone else. `low` = lower is better. */
export const STATS: { key: string; label: string; low?: boolean; pct?: boolean; me: (h: PlayerHero) => number; peer: (h: PeerHero) => number }[] = [
  { key: 'wr', label: 'Win rate', pct: true, me: (h) => h.wins / h.matches_played, peer: (h) => h.wins / h.matches },
  { key: 'kills', label: 'Kills', me: (h) => h.kills / h.matches_played, peer: (h) => h.total_kills / h.matches },
  { key: 'deaths', label: 'Deaths', low: true, me: (h) => h.deaths / h.matches_played, peer: (h) => h.total_deaths / h.matches },
  { key: 'assists', label: 'Assists', me: (h) => h.assists / h.matches_played, peer: (h) => h.total_assists / h.matches },
  { key: 'souls', label: 'Souls', me: (h) => (h.networth_per_min * h.time_played) / 60 / h.matches_played, peer: (h) => h.total_net_worth / h.matches },
  { key: 'dmg', label: 'Hero damage', me: (h) => h.total_player_damage / h.matches_played, peer: (h) => h.total_player_damage / h.matches },
  { key: 'taken', label: 'Damage taken', low: true, me: (h) => h.total_player_damage_taken / h.matches_played, peer: (h) => h.total_player_damage_taken / h.matches },
  { key: 'obj', label: 'Objective damage', me: (h) => h.total_boss_damage / h.matches_played, peer: (h) => h.total_boss_damage / h.matches },
  { key: 'lh', label: 'Last hits', me: (h) => (h.last_hits_per_min * h.time_played) / 60 / h.matches_played, peer: (h) => h.total_last_hits / h.matches },
  { key: 'denies', label: 'Denies', me: (h) => h.denies_per_match, peer: (h) => h.total_denies / h.matches },
  { key: 'acc', label: 'Accuracy', pct: true, me: (h) => h.accuracy, peer: (h) => h.total_shots_hit / Math.max(1, h.total_shots_hit + h.total_shots_missed) },
]

const fmt = (v: number, isPct?: boolean) => (isPct ? pct(v) : v >= 1000 ? compact(v) : v.toFixed(1))

function peerFilters(filters: Filters, tier: number, versus: Versus): Filters {
  if (versus === 'all' || tier <= 0) return { ...filters, minTier: 0, maxTier: 11 }
  if (versus === 'top') return { ...filters, minTier: 11, maxTier: 11 }
  const t = versus === 'up' ? Math.min(11, tier + 1) : tier
  return { ...filters, minTier: t, maxTier: t }
}

export function Analysis({ assets, filters, player, setPlayer, openHero }: { assets: Assets; filters: Filters; player: number; setPlayer: (id: number) => void; openHero: (id: number) => void }) {
  const players = savedPlayers()
  const id = player || meId() || players[0]?.accountId || 0
  const [versus, setVersus] = useState<Versus>('rank')
  const [heroPick, setHeroPick] = useState(0)
  const anyRank = useMemo(() => ({ ...filters, minTier: 0, maxTier: 11 }), [filters])

  const mine = useLoad(async () => {
    if (!id) return null
    const p = filterParams(anyRank, assets)
    const [hist, rank, heroes] = await Promise.all([
      matchHistory(id),
      playerRank(id).catch(() => null),
      get<PlayerHero[]>('/v1/players/hero-stats', { account_ids: [id], game_mode: p.game_mode, match_mode: p.match_mode, min_unix_timestamp: p.min_unix_timestamp }),
    ])
    return { hist, rank, heroes: heroes.filter((h) => h.matches_played >= MIN_HERO_GAMES && assets.heroById.has(h.hero_id)).sort((a, b) => b.matches_played - a.matches_played) }
  }, [id, anyRank])

  const tier = mine.data?.rank?.rank ?? 0
  const peerF = useMemo(() => peerFilters(filters, tier, versus), [filters, tier, versus])
  const peers = useLoad(() => get<PeerHero[]>('/v1/analytics/hero-stats', filterParams(peerF, assets)), [peerF])
  const peerBy = useMemo(() => new Map((peers.data ?? []).map((h) => [h.hero_id, h])), [peers.data])

  if (!players.length)
    return (
      <p className="muted">
        Add yourself in <a href="#tab=me">Me &amp; friends</a> first, then come back for the analysis.
      </p>
    )

  const heroes = mine.data?.heroes ?? []
  const heroId = heroes.some((h) => h.hero_id === heroPick) ? heroPick : (heroes[0]?.hero_id ?? 0)
  const mineHero = heroes.find((h) => h.hero_id === heroId)
  const peerHero = peerBy.get(heroId)
  const rankName = assets.ranks.find((r) => r.tier === peerF.minTier)?.name ?? ''
  const versusLabel = peerF.minTier === 0 && peerF.maxTier === 11 ? 'all players' : `${rankName} players`

  return (
    <section className="analysis">
      <div className="toolbar">
        <label>
          Player
          <select value={id} onChange={(e) => setPlayer(Number(e.target.value))}>
            {players.map((p) => (
              <option key={p.accountId} value={p.accountId}>
                {p.name}
                {p.accountId === meId() ? ' (me)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          Compare with
          <Seg
            value={versus}
            onChange={setVersus}
            options={[
              ['rank', 'Same rank'],
              ['up', 'One rank up'],
              ['top', 'Top rank'],
              ['all', 'Everyone'],
            ]}
          />
        </label>
        {mine.data?.rank && mine.data.rank.rank > 0 && <RankBadge assets={assets} tier={mine.data.rank.rank} subrank={mine.data.rank.subrank} />}
      </div>
      <p className="muted small">
        Compared with {versusLabel} on the same hero, in the chosen time window. Numbers are per game. Only uploaded matches count.
        {tier <= 0 && mine.data && ' Rank unknown, so comparing with everyone.'}
      </p>

      {mine.error && <p className="error">Couldn't load: {mine.error}</p>}
      {!mine.data && !mine.error && <p className="muted">Loading…</p>}
      {mine.data && !heroes.length && <p className="muted">No hero with {MIN_HERO_GAMES}+ games in this time window.</p>}

      {id > 0 && (
        <>
          <h3>Compared with every rank</h3>
          <RankLadder assets={assets} filters={filters} accountId={id} />
          <h3>Every part of the game vs every rank</h3>
          <RankTimeline assets={assets} filters={filters} accountId={id} />
        </>
      )}

      {heroes.length > 0 && (
        <>
          <h3>Your heroes vs average</h3>
          <div className="tablewrap">
            <table className="items">
              <thead>
                <tr>
                  <th>Hero</th>
                  <th>Games</th>
                  <th>Your win rate</th>
                  <th>Average</th>
                  <th>Difference</th>
                  <th>Your KDA</th>
                  <th>Average KDA</th>
                </tr>
              </thead>
              <tbody>
                {heroes.map((h) => {
                  const pe = peerBy.get(h.hero_id)
                  const wr = h.wins / h.matches_played
                  const pwr = pe ? pe.wins / pe.matches : 0
                  const kda = (h.kills + h.assists) / Math.max(1, h.deaths)
                  const pkda = pe ? (pe.total_kills + pe.total_assists) / Math.max(1, pe.total_deaths) : 0
                  const info = assets.heroById.get(h.hero_id)
                  return (
                    <tr key={h.hero_id} className={h.hero_id === heroId ? 'on' : ''} onClick={() => setHeroPick(h.hero_id)}>
                      <td className="who">
                        {info?.icon && <img src={info.icon} alt="" />}
                        {info?.name}
                      </td>
                      <td>{h.matches_played}</td>
                      <td>{pct(wr)}</td>
                      <td className="muted">{pe ? pct(pwr) : '–'}</td>
                      <td className={!pe ? '' : wr - pwr > 0.03 ? 'good' : wr - pwr < -0.03 ? 'bad' : ''}>{pe ? signedPct(wr - pwr) : '–'}</td>
                      <td>{kda.toFixed(2)}</td>
                      <td className="muted">{pe ? pkda.toFixed(2) : '–'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">Click a hero for the full breakdown. Few games swing win rates a lot.</p>

          {mineHero && peerHero && <HeroBreakdown assets={assets} heroId={heroId} me={mineHero} peer={peerHero} versusLabel={versusLabel} />}
          {mineHero && <Timeline assets={assets} accountId={id} heroId={heroId} anyRank={anyRank} peerF={peerF} versusLabel={versusLabel} />}
          {mineHero && <ItemAdvice assets={assets} accountId={id} heroId={heroId} anyRank={anyRank} peerF={peerF} games={mineHero.matches_played} />}

          {peers.data && <Overall heroes={heroes} peerBy={peerBy} versusLabel={versusLabel} />}
          {peers.data && <TryHeroes assets={assets} heroes={heroes} peers={peers.data} versusLabel={versusLabel} openHero={openHero} />}

          <h3>Wins vs losses</h3>
          <WinsLosses rows={normalGames(mine.data!.hist)} />
          <Habits rows={normalGames(mine.data!.hist)} />
          <h3>Getting better?</h3>
          <Learning rows={normalGames(mine.data!.hist)} assets={assets} />

          <h3>Week by week</h3>
          <Weeks rows={normalGames(mine.data!.hist)} />
        </>
      )}
    </section>
  )
}

function HeroBreakdown({ assets, heroId, me, peer, versusLabel }: { assets: Assets; heroId: number; me: PlayerHero; peer: PeerHero; versusLabel: string }) {
  const rows = STATS.map((s) => {
    const a = s.me(me)
    const b = s.peer(peer)
    const rel = b ? a / b - 1 : 0
    return { ...s, a, b, rel, good: s.low ? -rel : rel }
  })
  const ranked = rows.filter((r) => r.key !== 'wr' && Number.isFinite(r.rel))
  const strengths = [...ranked].sort((x, y) => y.good - x.good).filter((r) => r.good >= 0.05).slice(0, 3)
  const weaknesses = [...ranked].sort((x, y) => x.good - y.good).filter((r) => r.good <= -0.05).slice(0, 3)
  const say = (r: (typeof rows)[number]) =>
    `${r.label}: ${fmt(r.a, r.pct)} vs ${fmt(r.b, r.pct)} (${Math.abs(Math.round(r.rel * 100))}% ${r.rel > 0 ? 'more' : 'less'})`

  return (
    <>
      <h3>
        {assets.heroById.get(heroId)?.name}: you vs {versusLabel}
      </h3>
      <div className="split">
        <div>
          <h4 className="good">Strengths</h4>
          {strengths.length ? (
            <ul className="plain">
              {strengths.map((r) => (
                <li key={r.key}>{say(r)}</li>
              ))}
            </ul>
          ) : (
            <p className="muted small">Nothing clearly above average.</p>
          )}
        </div>
        <div>
          <h4 className="bad">Work on</h4>
          {weaknesses.length ? (
            <ul className="plain">
              {weaknesses.map((r) => (
                <li key={r.key}>{say(r)}</li>
              ))}
            </ul>
          ) : (
            <p className="muted small">Nothing clearly below average.</p>
          )}
        </div>
      </div>
      <div className="tablewrap">
        <table className="items compare">
          <thead>
            <tr>
              <th>Per game</th>
              <th>You</th>
              <th>Average</th>
              <th>Difference</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>
                  {r.label}
                  {r.low && <span className="muted small"> (lower is better)</span>}
                </td>
                <td>{fmt(r.a, r.pct)}</td>
                <td className="muted">{fmt(r.b, r.pct)}</td>
                <td className={r.good >= 0.05 ? 'good' : r.good <= -0.05 ? 'bad' : ''}>
                  {r.rel >= 0 ? '+' : ''}
                  {Math.round(r.rel * 100)}%
                  <span className={`diffbar ${r.good >= 0 ? 'up' : 'down'}`} style={{ width: `${Math.min(60, Math.abs(r.good) * 120)}px` }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Based on your {me.matches_played} games and {compact(peer.matches)} of theirs. Longer games mean bigger per-game totals.
      </p>
    </>
  )
}

function ItemAdvice(props: { assets: Assets; accountId: number; heroId: number; anyRank: Filters; peerF: Filters; games: number }) {
  const { assets, accountId, heroId, anyRank, peerF, games } = props
  const mineScope = useMemo<Scope>(() => ({ assets, filters: anyRank, heroId, have: [], enemy: 0 }), [assets, anyRank, heroId])
  const peerScope = useMemo<Scope>(() => ({ assets, filters: peerF, heroId, have: [], enemy: 0 }), [assets, peerF, heroId])
  const d = useLoad(() => Promise.all([playerItems(mineScope, [accountId]), itemStats(peerScope), baseStats(peerScope)]), [mineScope, peerScope, accountId])

  const advice = useMemo(() => {
    if (!d.data) return null
    const [mine, all, base] = d.data
    const myN = Math.max(games, ...mine.map((r) => r.matches))
    const myBy = new Map(mine.map((r) => [r.item_id, r]))
    const rows = toItemRows(all, base.wins, base.matches).filter((r) => assets.itemById.has(r.itemId) && r.matches >= 100)
    const withMe = rows.map((r) => {
      const m = myBy.get(r.itemId)
      return { ...r, item: assets.itemById.get(r.itemId)!, myRate: (m?.matches ?? 0) / myN, myWins: m?.wins ?? 0, myGames: m?.matches ?? 0 }
    })
    const buyMore = withMe
      .filter((r) => r.significant > 0 && r.pickRate >= 0.15 && r.myRate < r.pickRate * 0.6)
      .sort((a, b) => b.ci[0] - a.ci[0])
      .slice(0, 6)
    const rethink = withMe
      .filter((r) => r.myRate >= 0.25 && r.significant < 0)
      .sort((a, b) => a.delta - b.delta)
      .slice(0, 6)
    const yours = withMe.filter((r) => r.myGames > 0).sort((a, b) => b.myGames - a.myGames).slice(0, 12)
    return { buyMore, rethink, yours }
  }, [d.data, assets, games])

  return (
    <>
      <h3>Items</h3>
      {d.error && <p className="error small">Couldn't load items: {d.error}</p>}
      {!advice && !d.error && <p className="muted small">Loading items…</p>}
      {advice && (
        <>
          <div className="split">
            <div>
              <h4>Worth buying more</h4>
              {advice.buyMore.length === 0 && <p className="muted small">Nothing: you already buy the winning items.</p>}
              {advice.buyMore.map((r) => (
                <div key={r.itemId} className={`pick slot-${r.item.slot}`}>
                  <img src={r.item.icon} alt="" />
                  <div>
                    <div>{r.item.name}</div>
                    <div className="small muted">
                      wins <span className="good">{signedPct(r.delta)}</span> · others buy {pct(r.pickRate, 0)}, you {pct(r.myRate, 0)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div>
              <h4>Rethink</h4>
              {advice.rethink.length === 0 && <p className="muted small">None of your regular items clearly lose.</p>}
              {advice.rethink.map((r) => (
                <div key={r.itemId} className={`pick slot-${r.item.slot}`}>
                  <img src={r.item.icon} alt="" />
                  <div>
                    <div>{r.item.name}</div>
                    <div className="small muted">
                      wins <span className="bad">{signedPct(r.delta)}</span> for others · you buy it in {pct(r.myRate, 0)} of games
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
          {advice.yours.length > 0 && (
            <div className="tablewrap">
              <table className="items">
                <thead>
                  <tr>
                    <th>Your most bought</th>
                    <th>You buy</th>
                    <th>Others buy</th>
                    <th>Your win rate</th>
                    <th>Their win rate</th>
                  </tr>
                </thead>
                <tbody>
                  {advice.yours.map((r) => (
                    <tr key={r.itemId}>
                      <td className={`item slot-${r.item.slot}`}>
                        <img src={r.item.icon} alt="" loading="lazy" />
                        <span>{r.item.name}</span>
                      </td>
                      <td>{pct(r.myRate, 0)}</td>
                      <td className="muted">{pct(r.pickRate, 0)}</td>
                      <td>
                        {pct(r.myWins / r.myGames, 0)} <span className="muted small">({r.myGames})</span>
                      </td>
                      <td className="muted">{pct(r.winRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  )
}

/** Every hero together: each stat as you vs the same hero's average, weighted by how often you play the hero. */
function Overall({ heroes, peerBy, versusLabel }: { heroes: PlayerHero[]; peerBy: Map<number, PeerHero>; versusLabel: string }) {
  const both = heroes.filter((h) => peerBy.has(h.hero_id))
  const n = both.reduce((a, h) => a + h.matches_played, 0)
  if (both.length < 2 || !n) return null
  const rows = STATS.map((st) => {
    let rel = 0
    for (const h of both) {
      const b = st.peer(peerBy.get(h.hero_id)!)
      if (b) rel += (st.me(h) / b - 1) * h.matches_played
    }
    rel /= n
    return { ...st, rel, good: st.low ? -rel : rel }
  }).filter((r) => Number.isFinite(r.rel))
  const sorted = rows.filter((r) => r.key !== 'wr').sort((a, b) => b.good - a.good)
  const best = sorted.filter((r) => r.good >= 0.05).slice(0, 3)
  const worst = [...sorted].reverse().filter((r) => r.good <= -0.05).slice(0, 3)
  const wr = rows.find((r) => r.key === 'wr')
  const line = (r: (typeof rows)[number]) => `${r.label}: ${Math.abs(Math.round(r.rel * 100))}% ${r.rel > 0 ? 'more' : 'less'} than average`
  return (
    <>
      <h3>All your heroes together</h3>
      <p className="small">
        Over {n} games on {both.length} heroes, each compared with {versusLabel} on the same hero
        {wr ? (
          <>
            : you win <b className={wr.rel > 0.03 ? 'good' : wr.rel < -0.03 ? 'bad' : ''}>{Math.abs(Math.round(wr.rel * 100))}% {wr.rel >= 0 ? 'more' : 'less'}</b> often than they do.
          </>
        ) : (
          '.'
        )}
      </p>
      <div className="split">
        <div>
          <h4 className="good">What you do well on every hero</h4>
          {best.length ? (
            <ul className="plain">
              {best.map((r) => (
                <li key={r.key}>{line(r)}</li>
              ))}
            </ul>
          ) : (
            <p className="muted small">Nothing clearly above average.</p>
          )}
        </div>
        <div>
          <h4 className="bad">What to work on everywhere</h4>
          {worst.length ? (
            <ul className="plain">
              {worst.map((r) => (
                <li key={r.key}>
                  {line(r)}
                  {r.low && <span className="muted small"> (lower is better)</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">Nothing clearly below average.</p>
          )}
        </div>
      </div>
      <div className="bargrid">
        <div className="bars">
          {rows.map((r) => (
            <div key={r.key} className="barrow">
              <span className="barlabel">
                {r.label}
                {r.low && <span className="muted small"> (lower better)</span>}
              </span>
              <span className="bartrack">
                <span className={`barfill ${r.good >= 0.05 ? 'good' : r.good <= -0.05 ? 'bad' : ''}`} style={{ left: r.good >= 0 ? '50%' : `${50 - Math.min(50, Math.abs(r.good) * 100)}%`, width: `${Math.min(50, Math.abs(r.good) * 100)}%` }} />
                <span className="barmid" style={{ left: '50%' }} />
              </span>
              <b className={r.good >= 0.05 ? 'good' : r.good <= -0.05 ? 'bad' : ''}>
                {r.rel >= 0 ? '+' : ''}
                {Math.round(r.rel * 100)}%
              </b>
              <small />
            </div>
          ))}
        </div>
      </div>
    </>
  )
}

/** Heroes that win the most at the compared rank that the player hasn't really played yet. */
function TryHeroes({ assets, heroes, peers, versusLabel, openHero }: { assets: Assets; heroes: PlayerHero[]; peers: PeerHero[]; versusLabel: string; openHero: (id: number) => void }) {
  const played = new Set(heroes.map((h) => h.hero_id))
  const list = peers
    .filter((p) => assets.heroById.has(p.hero_id) && !played.has(p.hero_id) && p.matches >= 300)
    .map((p) => ({ p, lo: wilson(p.wins, p.matches)[0] }))
    .sort((a, b) => b.lo - a.lo)
    .slice(0, 6)
  if (!list.length) return null
  return (
    <>
      <h3>Heroes worth trying</h3>
      <div className="trylist">
        {list.map(({ p }) => {
          const h = assets.heroById.get(p.hero_id)!
          return (
            <button key={p.hero_id} onClick={() => openHero(p.hero_id)} title="Open its build helper">
              <img src={h.icon} alt="" />
              <span>
                <b>{h.name}</b>
                <br />
                <span className="good">{pct(p.wins / p.matches)}</span> <small className="muted">win in {compact(p.matches)} games</small>
              </span>
            </button>
          )
        })}
      </div>
      <p className="muted small">The heroes that win most for {versusLabel} that you've played fewer than 3 games on in this time window. Click one for its build.</p>
    </>
  )
}

/** When and how the player wins: time of day, weekday, game length, games into a session and right after a loss. */
function Habits({ rows }: { rows: MatchRow[] }) {
  if (rows.length < 20) return null
  const wins = rows.filter(won).length
  const base = wins / rows.length
  const after = afterResult(rows)
  const tilt = after[2].games >= 10 && wilson(after[2].wins, after[2].games)[1] < base
  return (
    <>
      <h3>Habits</h3>
      <p className="small">
        From all {rows.length} uploaded games (any time), overall win rate <b>{pct(base)}</b>. The line on each bar is that overall rate; green or red only when clearly above or below it.
        {tilt && (
          <>
            {' '}
            <b className="bad">After two losses in a row you win only {pct(after[2].wins / after[2].games, 0)}: taking a break there would likely help.</b>
          </>
        )}
      </p>
      <div className="bargrid">
        <Bars title="Time of day" buckets={byHour(rows)} base={base} note="Your computer's local time." />
        <Bars title="Day of the week" buckets={byDay(rows)} base={base} />
        <Bars title="Game length" buckets={byLength(rows)} base={base} />
        <Bars title="Games into a session" buckets={bySessionGame(rows)} base={base} note="A break of an hour or more starts a new session." />
        <Bars title="Right after" buckets={after} base={base} note="The next game in the same session." />
      </div>
    </>
  )
}

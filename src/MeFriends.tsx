import { useMemo, useState } from 'react'
import { RankLadder } from './PlayerCompare'
import { RankTimeline } from './RankTimeline'
import { useLoad } from './BuildExplorer'
import type { Assets, Filters } from './data'
import { knownPlayer } from './known'
import {
  byHero,
  enemyRecord,
  heroDamage,
  ingestStatus,
  inScope,
  mateStats,
  matchHistory,
  meId,
  normalGames,
  parseAccount,
  playerRank,
  saveCurrent,
  savedPlayers,
  searchPlayers,
  setMe,
  summarize,
  vanityName,
  won,
  type MatchRow,
  type SavedPlayer,
} from './me'
import { steamProfiles, type SteamProfile } from './players'
import type { Scope } from './queries'
import { compact, pct, wilson } from './stats'
import { GroupBuild, RankBadge } from './TopPlayers'
import { form } from './habits'
import { Calendar, FormStrip, Records, Weeks } from './HabitsView'

const timeAgo = (unix: number) => {
  const d = (Date.now() / 1000 - unix) / 86400
  return d < 1 ? 'today' : d < 2 ? 'yesterday' : `${Math.floor(d)} days ago`
}

export function MeFriends({ assets, filters, player, setPlayer }: { assets: Assets; filters: Filters; player: number; setPlayer: (id: number) => void }) {
  const [list, setList] = useState<SavedPlayer[]>(savedPlayers)
  const [me, setMeState] = useState(meId)
  const update = (next: SavedPlayer[]) => {
    saveCurrent(next)
    setList(next)
  }
  const add = (p: SavedPlayer) => {
    if (!list.some((x) => x.accountId === p.accountId)) update([...list, p])
    if (!me) {
      setMe(p.accountId)
      setMeState(p.accountId)
    }
    setPlayer(p.accountId)
  }
  const current = list.find((p) => p.accountId === player)

  return (
    <section>
      <div className="people">
        {[...list]
          .sort((a, b) => (b.accountId === me ? 1 : 0) - (a.accountId === me ? 1 : 0))
          .map((p) => (
            <button key={p.accountId} className={`person ${p.accountId === player ? 'on' : ''}`} onClick={() => setPlayer(p.accountId === player ? 0 : p.accountId)}>
              {p.avatar && <img src={p.avatar} alt="" />}
              {p.name}
              {p.accountId === me && <span className="kind kind-mine">me</span>}
            </button>
          ))}
        <AddPlayer onAdd={add} />
      </div>

      {current ? (
        <PlayerPage
          key={current.accountId}
          assets={assets}
          filters={filters}
          player={current}
          isMe={current.accountId === me}
          friends={list}
          onMakeMe={() => {
            setMe(current.accountId)
            setMeState(current.accountId)
          }}
          onRemove={() => {
            update(list.filter((x) => x.accountId !== current.accountId))
            setPlayer(0)
          }}
          onOpen={setPlayer}
        />
      ) : list.length ? (
        <Overview assets={assets} filters={filters} list={list} me={me} onOpen={setPlayer} />
      ) : (
        <div className="empty">
          <p>
            Add yourself and your friends by Steam name, Steam profile link or account ID. The list stays in this browser; nobody needs to sign
            in.
          </p>
          <p className="muted small">
            Stats only include matches the Deadlock API has. To make sure all of yours are there, each person can run the{' '}
            <a href="https://deadlock-api.com/ingest-cache" target="_blank" rel="noreferrer">
              match uploader
            </a>
            .
          </p>
        </div>
      )}
    </section>
  )
}

function AddPlayer({ onAdd }: { onAdd: (p: SavedPlayer) => void }) {
  const [text, setText] = useState('')
  const [results, setResults] = useState<SteamProfile[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const go = async () => {
    const t = text.trim()
    if (!t) return
    setBusy(true)
    setMsg('')
    setResults(null)
    try {
      const id = parseAccount(t)
      if (id) {
        const prof = (await steamProfiles([id])).get(id)
        onAdd({ accountId: id, name: prof?.personaname ?? `Player ${id}`, avatar: prof?.avatar ?? '' })
        setText('')
      } else {
        const found = await searchPlayers(vanityName(t) || t)
        setResults(found)
        if (!found.length) setMsg('No Deadlock players found with that name.')
      }
    } catch (e) {
      setMsg((e as Error).message)
    }
    setBusy(false)
  }

  return (
    <div className="addplayer">
      <input
        placeholder="Add player: Steam name, profile link or ID"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && go()}
      />
      <button className="btn" onClick={go} disabled={busy}>
        {busy ? '…' : 'Add'}
      </button>
      {msg && <span className="error small">{msg}</span>}
      {results && results.length > 0 && (
        <div className="results">
          <span className="muted small">Pick one (most active Deadlock players first):</span>
          {results.map((r) => (
            <button
              key={r.account_id}
              className="person"
              onClick={() => {
                onAdd({ accountId: r.account_id, name: r.personaname, avatar: r.avatar })
                setResults(null)
                setText('')
              }}
            >
              {r.avatar && <img src={r.avatar} alt="" />}
              {r.personaname}
              <span className="muted small">#{r.account_id}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/* ---------------- Everyone at a glance ---------------- */

function Overview({ assets, filters, list, me, onOpen }: { assets: Assets; filters: Filters; list: SavedPlayer[]; me: number; onOpen: (id: number) => void }) {
  const data = useLoad(
    () =>
      Promise.all(
        list.map(async (p) => {
          const [hist, rank] = await Promise.all([matchHistory(p.accountId).catch(() => [] as MatchRow[]), playerRank(p.accountId).catch(() => null)])
          const rows = inScope(hist, filters, assets)
          const f = form(rows)
          return { p, s: summarize(rows), heroes: byHero(rows).slice(0, 3), rank, streak: f.current, rows }
        }),
      ),
    [list.map((p) => p.accountId).join(','), filters],
  )
  // playing together: my record with each saved friend (my own mate stats)
  const together = useLoad(async () => {
    if (!me || list.length < 2) return []
    const mates = await mateStats(me, filters, assets)
    return mates.filter((m) => list.some((p) => p.accountId === m.mate_id && p.accountId !== me))
  }, [me, list.map((p) => p.accountId).join(','), filters])
  if (!data.data) return <p className="muted">Loading everyone's games…</p>
  const active = data.data.filter((x) => x.s.games >= 5)
  const leader = (label: string, f: (x: (typeof active)[number]) => number, show: (x: (typeof active)[number]) => string, sub: (x: (typeof active)[number]) => string) => {
    const x = [...active].sort((a, b) => f(b) - f(a))[0]
    return x ? { label, x, value: show(x), sub: sub(x) } : null
  }
  const leaders = [
    leader('Best win rate', (x) => wilson(x.s.wins, x.s.games)[0], (x) => pct(x.s.wins / x.s.games), (x) => `${x.s.wins}-${x.s.games - x.s.wins}`),
    leader('Best KDA', (x) => x.s.kda, (x) => x.s.kda.toFixed(2), (x) => `${x.s.games} games`),
    leader('Most souls per minute', (x) => x.s.soulsPerMin, (x) => Math.round(x.s.soulsPerMin).toLocaleString(), (x) => `${x.s.games} games`),
    leader('Most games', (x) => x.s.games, (x) => String(x.s.games), (x) => `last ${timeAgo(x.s.lastPlayed)}`),
    leader('Hottest streak', (x) => (x.streak?.won ? x.streak.n : 0), (x) => (x.streak?.won ? `${x.streak.n} wins` : '–'), () => 'in a row right now'),
    leader('Most heroes played', (x) => byHero(x.rows).length, (x) => String(byHero(x.rows).length), () => 'different heroes'),
  ].filter((l): l is NonNullable<typeof l> => l !== null)
  const meRow = data.data.find((x) => x.p.accountId === me)
  const meWr = meRow && meRow.s.games ? meRow.s.wins / meRow.s.games : 0.5
  return (
    <div>
      {active.length > 1 && (
        <>
          <h3>Who's best</h3>
          <div className="bestof">
            {leaders.map((l) => (
              <button key={l.label} className="record" onClick={() => onOpen(l.x.p.accountId)}>
                <small className="muted">{l.label}</small>
                <b>{l.value}</b>
                <span className="small">
                  {l.x.p.avatar && <img className="av" src={l.x.p.avatar} alt="" />}
                  {l.x.p.name}
                </span>
                <small className="muted">{l.sub}</small>
              </button>
            ))}
          </div>
          <p className="muted small">Among players with 5+ games in the time window. Win rate counts how sure it is, so a lucky 4-1 doesn't win.</p>
        </>
      )}
      {me > 0 && (together.data?.length ?? 0) > 0 && (
        <>
          <h3>Playing together</h3>
          <div className="bestof">
            {together.data!
              .sort((a, b) => b.matches_played - a.matches_played)
              .map((m) => {
                const p = list.find((x) => x.accountId === m.mate_id)!
                const wr = m.wins / m.matches_played
                const [lo, hi] = wilson(m.wins, m.matches_played)
                return (
                  <button key={m.mate_id} className="record" onClick={() => onOpen(m.mate_id)}>
                    <small className="muted">You and {p.name}</small>
                    <b className={lo > meWr ? 'good' : hi < meWr ? 'bad' : ''}>{pct(wr, 0)}</b>
                    <span className="small">
                      {p.avatar && <img className="av" src={p.avatar} alt="" />}
                      {m.wins}-{m.matches_played - m.wins} together
                    </span>
                    <small className="muted">your overall: {pct(meWr, 0)}</small>
                  </button>
                )
              })}
          </div>
        </>
      )}
      <Squad assets={assets} players={data.data} onOpen={onOpen} />
      <h3>Everyone</h3>
      <div className="tablewrap">
      <table className="items players">
        <thead>
          <tr>
            <th>Player</th>
            <th>Rank</th>
            <th>Games</th>
            <th>Win rate</th>
            <th>KDA</th>
            <th>Souls/min</th>
            <th>Main heroes</th>
            <th>Last game</th>
          </tr>
        </thead>
        <tbody>
          {[...data.data]
            .sort((a, b) => (b.p.accountId === me ? 1 : 0) - (a.p.accountId === me ? 1 : 0) || b.s.games - a.s.games)
            .map(({ p, s, heroes, rank }) => (
              <tr key={p.accountId} onClick={() => onOpen(p.accountId)}>
                <td className="who">
                  {p.avatar && <img src={p.avatar} alt="" />}
                  {p.name}
                </td>
                <td>{rank && rank.rank > 0 ? <RankBadge assets={assets} tier={rank.rank} subrank={rank.subrank} /> : <span className="muted">–</span>}</td>
                <td>{s.games}</td>
                <td>{s.games ? pct(s.wins / s.games) : '–'}</td>
                <td>{s.games ? s.kda.toFixed(2) : '–'}</td>
                <td>{s.games ? Math.round(s.soulsPerMin).toLocaleString() : '–'}</td>
                <td>
                  {heroes.map((h) => {
                    const hero = assets.heroById.get(h.heroId)
                    return hero ? <img key={h.heroId} className="mini" src={hero.icon} alt={hero.name} title={`${hero.name}: ${h.s.games} games`} /> : null
                  })}
                </td>
                <td className="muted">{s.lastPlayed ? timeAgo(s.lastPlayed) : '–'}</td>
              </tr>
            ))}
        </tbody>
      </table>
      </div>
      <p className="muted small">Time window and ranked/unranked come from the filters above. Click a player for the full breakdown.</p>
    </div>
  )
}

/* ---------------- One player ---------------- */

function PlayerPage(props: {
  assets: Assets
  filters: Filters
  player: SavedPlayer
  isMe: boolean
  friends: SavedPlayer[]
  onMakeMe: () => void
  onRemove: () => void
  onOpen: (id: number) => void
}) {
  const { assets, filters, player, isMe, friends, onMakeMe, onRemove, onOpen } = props
  const id = player.accountId
  const [hero, setHero] = useState(0)
  const hist = useLoad(() => matchHistory(id), [id])
  const extra = useLoad(
    () => Promise.all([playerRank(id).catch(() => null), ingestStatus(id).catch(() => null), heroDamage(id, filters, assets).catch(() => [])]),
    [id, filters],
  )
  // Ranked vs unranked always compares both, whatever the mode filter says.
  const allModes = useMemo(() => ({ ...filters, mode: 'all' as const }), [filters])
  const rows = useMemo(() => (hist.data ? inScope(hist.data, filters, assets) : []), [hist.data, filters, assets])
  const both = useMemo(() => (hist.data ? inScope(hist.data, allModes, assets) : []), [hist.data, allModes, assets])
  const known = knownPlayer(id, player.name)
  const [rank, ingest, dmg] = extra.data ?? [null, null, []]
  const dmgByHero = new Map(dmg.map((d) => [d.hero_id, d.damage_per_min]))

  const s = summarize(rows)
  const ranked = summarize(both.filter((m) => m.match_mode === 4))
  const unranked = summarize(both.filter((m) => m.match_mode === 1))
  const heroes = byHero(rows)

  return (
    <div className="playerpage">
      <h2 className="who">
        {player.avatar && <img src={player.avatar} alt="" />}
        {player.name}
        {known && <span className="known">({known.name})</span>}
        {rank && rank.rank > 0 && <RankBadge assets={assets} tier={rank.rank} subrank={rank.subrank} />}
        <span className="small actions">
          {!isMe && (
            <button className="link" onClick={onMakeMe}>
              this is me
            </button>
          )}
          <button className="link" onClick={onRemove}>
            remove
          </button>
        </span>
      </h2>
      {ingest && !ingest.active && (
        <p className="small muted">
          {ingest.friend_active ? 'A Steam friend uploads matches that include this player, but ' : ''}
          {ingest.friend_active ? 'their own' : 'Their'} games may be missing: they don't run the{' '}
          <a href="https://deadlock-api.com/ingest-cache" target="_blank" rel="noreferrer">
            match uploader
          </a>
          .
        </p>
      )}
      {hist.error && <p className="error">Couldn't load match history: {hist.error}</p>}
      {!hist.data && !hist.error && <p className="muted">Loading match history…</p>}

      {hist.data && (
        <>
          <div className="cards">
            <Card label="Games" value={String(s.games)} />
            <Card label="Win rate" value={s.games ? pct(s.wins / s.games) : '–'} sub={s.games ? `${s.wins}-${s.games - s.wins}` : ''} />
            <Card label="KDA" value={s.games ? s.kda.toFixed(2) : '–'} />
            <Card label="Souls/min" value={s.games ? Math.round(s.soulsPerMin).toLocaleString() : '–'} />
            <Card label="Ranked" value={ranked.games ? pct(ranked.wins / ranked.games) : '–'} sub={`${ranked.games} games · KDA ${ranked.kda.toFixed(1)}`} />
            <Card label="Unranked" value={unranked.games ? pct(unranked.wins / unranked.games) : '–'} sub={`${unranked.games} games · KDA ${unranked.kda.toFixed(1)}`} />
          </div>

          <h3>Form</h3>
          <FormStrip rows={rows} assets={assets} />
          <RankTrend rows={both} assets={assets} />
          <h3>Week by week</h3>
          <Weeks rows={hist.data ? normalGames(hist.data) : []} />
          <h3>When they play</h3>
          <Calendar rows={hist.data ? normalGames(hist.data) : []} />
          <h3>Personal records</h3>
          <Records rows={rows} assets={assets} />
          <h3>Compared with every rank</h3>
          <RankLadder assets={assets} filters={filters} accountId={id} />
          <h3>Every part of the game vs every rank</h3>
          <RankTimeline assets={assets} filters={filters} accountId={id} />

          <h3>Heroes</h3>
          {!heroes.length && <p className="muted">No games in this time window.</p>}
          {heroes.length > 0 && (
            <div className="tablewrap">
              <table className="items">
                <thead>
                  <tr>
                    <th>Hero</th>
                    <th>Games</th>
                    <th>Win rate</th>
                    <th>KDA</th>
                    <th>Souls/min</th>
                    <th>Dmg/min</th>
                    <th>Last played</th>
                  </tr>
                </thead>
                <tbody>
                  {heroes.map(({ heroId, s: h }) => {
                    const info = assets.heroById.get(heroId)
                    const [lo, hi] = wilson(h.wins, h.games)
                    const base = s.games ? s.wins / s.games : 0.5
                    return (
                      <tr key={heroId} className={heroId === hero ? 'on' : ''} onClick={() => setHero(heroId === hero ? 0 : heroId)} title="Show builds and matchups">
                        <td className="who">
                          {info?.icon && <img src={info.icon} alt="" />}
                          {info?.name ?? heroId}
                        </td>
                        <td>{h.games}</td>
                        <td className={lo > base ? 'good' : hi < base ? 'bad' : ''}>{pct(h.wins / h.games)}</td>
                        <td>{h.kda.toFixed(2)}</td>
                        <td>{Math.round(h.soulsPerMin).toLocaleString()}</td>
                        <td>{dmgByHero.get(heroId) ? Math.round(dmgByHero.get(heroId)!).toLocaleString() : '–'}</td>
                        <td className="muted">{timeAgo(h.lastPlayed)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {hero > 0 && <HeroDetail assets={assets} filters={filters} accountId={id} heroId={hero} games={heroes.find((h) => h.heroId === hero)?.s.games ?? 0} />}

          <div className="split">
            <div>
              <h3>Against each enemy hero{hero ? ` (as ${assets.heroById.get(hero)?.name})` : ''}</h3>
              <Enemies assets={assets} filters={filters} accountId={id} heroId={hero} baseWr={s.games ? s.wins / s.games : 0.5} />
            </div>
            <div>
              <h3>Teammates</h3>
              <Mates assets={assets} filters={filters} accountId={id} friends={friends} onOpen={onOpen} />
            </div>
          </div>

          <h3>Recent games</h3>
          <Recent rows={rows} assets={assets} />
        </>
      )}
    </div>
  )
}

function Card({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card">
      <div className="muted small">{label}</div>
      <div className="big">{value}</div>
      {sub && <div className="muted small">{sub}</div>}
    </div>
  )
}

/** Rank badge after each ranked game, as a line. Badge = tier * 10 + subrank. */
function RankTrend({ rows, assets }: { rows: MatchRow[]; assets: Assets }) {
  const pts = rows
    .filter((m) => m.match_mode === 4 && m.ranked_display_badge)
    .sort((a, b) => a.start_time - b.start_time)
    .map((m) => ({ t: m.start_time, b: m.ranked_display_badge as number }))
  if (pts.length < 2) return null
  const W = 600
  const H = 70
  const lo = Math.min(...pts.map((p) => p.b)) - 1
  const hi = Math.max(...pts.map((p) => p.b)) + 1
  const x = (i: number) => (i / (pts.length - 1)) * W
  const y = (b: number) => H - ((b - lo) / (hi - lo)) * H
  const name = (b: number) => `${assets.ranks.find((r) => r.tier === Math.floor(b / 10))?.name ?? ''} ${b % 10}`
  const first = pts[0].b
  const last = pts[pts.length - 1].b
  return (
    <div className="trend">
      <div className="muted small">
        Rank over {pts.length} ranked games: {name(first)} → <b className={last > first ? 'good' : last < first ? 'bad' : ''}>{name(last)}</b>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <polyline fill="none" stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" points={pts.map((p, i) => `${x(i)},${y(p.b)}`).join(' ')} />
      </svg>
    </div>
  )
}

function HeroDetail({ assets, filters, accountId, heroId, games }: { assets: Assets; filters: Filters; accountId: number; heroId: number; games: number }) {
  const scope = useMemo<Scope>(() => ({ assets, filters: { ...filters, minTier: 0, maxTier: 11 }, heroId, have: [], enemy: 0 }), [assets, filters, heroId])
  const ids = useMemo(() => [accountId], [accountId])
  return (
    <div className="detailbox">
      <h3>
        {assets.heroById.get(heroId)?.name}: what they build (win rate in games they bought it)
      </h3>
      <GroupBuild scope={scope} ids={ids} games={games} />
    </div>
  )
}

function Enemies({ assets, filters, accountId, heroId, baseWr }: { assets: Assets; filters: Filters; accountId: number; heroId: number; baseWr: number }) {
  const data = useLoad(() => enemyRecord(accountId, filters, assets, heroId), [accountId, filters, heroId])
  if (data.error) return <p className="error small">{data.error}</p>
  if (!data.data) return <p className="muted">Loading…</p>
  if (!data.data.length) return <p className="muted small">No games.</p>
  const rows = data.data.filter((e) => assets.heroById.has(e.enemyId))
  const tough = [...rows].filter((e) => e.matches >= 10).sort((a, b) => a.wins / a.matches - b.wins / b.matches)[0]
  return (
    <>
      {tough && (
        <p className="small">
          Toughest: <b>{assets.heroById.get(tough.enemyId)?.name}</b> ({pct(tough.wins / tough.matches, 0)} in {tough.matches} games)
        </p>
      )}
      <div className="matchups">
        {rows.map((e) => {
          const h = assets.heroById.get(e.enemyId)!
          const [lo, hi] = wilson(e.wins, e.matches)
          return (
            <div key={e.enemyId} className={`mu ${e.matches < 5 ? 'faded' : ''}`} title={`${h.name}: ${e.wins}-${e.matches - e.wins}`}>
              <img src={h.icon} alt={h.name} />
              <div className={lo > baseWr ? 'good' : hi < baseWr ? 'bad' : ''}>{pct(e.wins / e.matches, 0)}</div>
              <div className="muted small">{e.matches} games</div>
            </div>
          )
        })}
      </div>
      <p className="muted small">Green/red: clearly better/worse than their overall win rate. Faded: under 5 games.</p>
    </>
  )
}

function Mates({ assets, filters, accountId, friends, onOpen }: { assets: Assets; filters: Filters; accountId: number; friends: SavedPlayer[]; onOpen: (id: number) => void }) {
  const data = useLoad(async () => {
    const mates = (await mateStats(accountId, filters, assets)).sort((a, b) => b.matches_played - a.matches_played).slice(0, 12)
    const profiles = await steamProfiles(mates.map((m) => m.mate_id))
    return mates.map((m) => ({ ...m, profile: profiles.get(m.mate_id) }))
  }, [accountId, filters])
  if (data.error) return <p className="error small">{data.error}</p>
  if (!data.data) return <p className="muted">Loading…</p>
  if (!data.data.length) return <p className="muted small">No games with the same teammates in this window.</p>
  const saved = new Set(friends.map((f) => f.accountId))
  return (
    <table className="items">
      <tbody>
        {data.data.map((m) => (
          <tr key={m.mate_id} className={saved.has(m.mate_id) ? '' : 'plain'} onClick={() => saved.has(m.mate_id) && onOpen(m.mate_id)}>
            <td className="who">
              {m.profile?.avatar && <img src={m.profile.avatar} alt="" />}
              {m.profile?.personaname ?? m.mate_id}
              {saved.has(m.mate_id) && <span className="kind kind-mine">friend</span>}
            </td>
            <td>{m.matches_played} games</td>
            <td>{pct(m.wins / m.matches_played, 0)} win</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Recent({ rows, assets }: { rows: MatchRow[]; assets: Assets }) {
  const [n, setN] = useState(15)
  const sorted = [...rows].sort((a, b) => b.start_time - a.start_time)
  if (!sorted.length) return <p className="muted small">No games.</p>
  return (
    <>
      <div className="tablewrap">
        <table className="items recent">
          <tbody>
            {sorted.slice(0, n).map((m) => {
              const h = assets.heroById.get(m.hero_id)
              const w = won(m)
              return (
                <tr key={m.match_id} className="plain">
                  <td className={`result ${w ? 'good' : 'bad'}`}>{w ? 'Win' : 'Loss'}</td>
                  <td className="who">
                    {h?.icon && <img src={h.icon} alt="" />}
                    {h?.name}
                  </td>
                  <td>
                    {m.player_kills}/{m.player_deaths}/{m.player_assists}
                  </td>
                  <td>{compact(m.net_worth)} souls</td>
                  <td>{Math.round(m.match_duration_s / 60)} min</td>
                  <td className="muted">{m.match_mode === 4 ? 'Ranked' : 'Unranked'}</td>
                  <td className={m.ranked_delta ? (m.ranked_delta > 0 ? 'good' : 'bad') : 'muted'}>
                    {m.match_mode === 4 && m.ranked_delta ? `${m.ranked_delta > 0 ? '+' : ''}${m.ranked_delta}` : ''}
                  </td>
                  <td className="muted">{timeAgo(m.start_time)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {sorted.length > n && (
        <button className="link" onClick={() => setN(n + 30)}>
          Show more ({sorted.length - n} left)
        </button>
      )}
    </>
  )
}


/** Games two or more saved players played on the same team: record by squad size and the latest games with everyone's hero. */
function Squad({ assets, players, onOpen }: { assets: Assets; players: { p: SavedPlayer; rows: MatchRow[] }[]; onOpen: (id: number) => void }) {
  const [n, setN] = useState(10)
  const games = useMemo(() => {
    const by = new Map<number, { p: SavedPlayer; m: MatchRow }[]>()
    for (const { p, rows } of players) for (const m of rows) by.set(m.match_id, [...(by.get(m.match_id) ?? []), { p, m }])
    return [...by.values()]
      .map((g) => {
        // only teammates: the biggest group on one team
        const teams = new Map<number, typeof g>()
        for (const x of g) teams.set(x.m.player_team, [...(teams.get(x.m.player_team) ?? []), x])
        return [...teams.values()].sort((a, b) => b.length - a.length)[0]
      })
      .filter((g) => g.length >= 2)
      .sort((a, b) => b[0].m.start_time - a[0].m.start_time)
  }, [players])
  if (!games.length) return null
  const sizes = [2, 3, 4, 5, 6]
    .map((k) => {
      const g = games.filter((x) => x.length === k)
      return { k, games: g.length, wins: g.filter((x) => won(x[0].m)).length }
    })
    .filter((x) => x.games)
  return (
    <>
      <h3>Squad games</h3>
      <div className="bestof">
        {sizes.map((s) => (
          <div key={s.k} className="record">
            <small className="muted">{s.k} of you together</small>
            <b className={s.games >= 5 ? (s.wins / s.games > 0.55 ? 'good' : s.wins / s.games < 0.45 ? 'bad' : '') : ''}>{pct(s.wins / s.games, 0)}</b>
            <span className="small">
              {s.wins}-{s.games - s.wins}
            </span>
          </div>
        ))}
      </div>
      <div className="tablewrap">
        <table className="items recent squad">
          <tbody>
            {games.slice(0, n).map((g) => {
              const w = won(g[0].m)
              return (
                <tr key={g[0].m.match_id} className="plain">
                  <td className={`result ${w ? 'good' : 'bad'}`}>{w ? 'Win' : 'Loss'}</td>
                  <td>
                    {g.map(({ p, m }) => {
                      const h = assets.heroById.get(m.hero_id)
                      return (
                        <button key={p.accountId} className="link squadwho" onClick={() => onOpen(p.accountId)} title={`${p.name} on ${h?.name}: ${m.player_kills}/${m.player_deaths}/${m.player_assists}, ${compact(m.net_worth)} souls`}>
                          {h?.icon && <img className="mini" src={h.icon} alt="" />}
                          {p.name} <span className="muted small">{m.player_kills}/{m.player_deaths}/{m.player_assists}</span>
                        </button>
                      )
                    })}
                  </td>
                  <td>{Math.round(g[0].m.match_duration_s / 60)} min</td>
                  <td className="muted">{g[0].m.match_mode === 4 ? 'Ranked' : 'Unranked'}</td>
                  <td className="muted">{timeAgo(g[0].m.start_time)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {games.length > n && (
        <button className="link" onClick={() => setN(n + 20)}>
          Show more ({games.length - n} left)
        </button>
      )}
    </>
  )
}

import { useMemo, useState } from 'react'
import { CompareStats, TypicalPath } from './PlayerCompare'
import { Bar, ItemCell, MIN_SAMPLE, Seg, Th, useLoad } from './BuildExplorer'
import type { Assets } from './data'
import { abilityOrders, bestHeroes, leaderboardStatus, maxOrder, playerItems, playerMatchups, REGIONS, SCORE_WEIGHTS, scoreWith, topPlayers, type AbilityOrder, type Region, type TopPlayer } from './players'
import { useWeights, WeightsPanel } from './Weights'
import { knownPlayer, PRO_CIRCLE_MIN, setLabel, shortEvent } from './known'
import type { Scope } from './queries'
import { compact, pct, wilson } from './stats'

type SortKey = 'score' | 'fairWinRate' | 'matches' | 'damagePerMin' | 'kda' | 'leaderboardRank'

const ago = (t: number) => {
  const h = (Date.now() - t) / 3600_000
  return h < 24 ? `${Math.max(1, Math.round(h))} h ago` : `${Math.round(h / 24)} days ago`
}

export function TopPlayers({ scope, player, setPlayer, openHelper }: { scope: Scope; player: number; setPlayer: (id: number) => void; openHelper: () => void }) {
  const { assets } = scope
  const [region, setRegion] = useState<Region>(() => (localStorage.getItem('lockr:region') as Region) || 'NAmerica')
  const [sort, setSort] = useState<SortKey>('score')
  const [count, setCount] = useState(10)
  const plain = useMemo<Scope>(() => ({ ...scope, have: [], enemy: 0 }), [scope.assets, scope.filters, scope.heroId]) // eslint-disable-line react-hooks/exhaustive-deps
  const raw = useLoad(() => topPlayers(plain, region), [plain, region])
  const weights = useWeights('lockr:top-weights', SCORE_WEIGHTS)
  const list = useMemo(
    () => ({ ...raw, data: raw.data?.map((p) => ({ ...p, score: scoreWith(p.parts, weights.w) })) ?? null }),
    [raw, weights.w],
  )

  const shown = useMemo(() => {
    if (!list.data) return []
    const key = (p: TopPlayer) => (sort === 'leaderboardRank' ? (p.leaderboardRank ? -p.leaderboardRank : -1e9) : p[sort])
    return [...list.data].sort((a, b) => key(b) - key(a)).slice(0, count)
  }, [list.data, sort, count])
  const topIds = useMemo(() => shown.slice(0, 10).map((p) => p.accountId), [shown])
  const selected = list.data?.find((p) => p.accountId === player)

  const changeRegion = (r: Region) => {
    localStorage.setItem('lockr:region', r)
    setRegion(r)
  }

  return (
    <section>
      <div className="toolbar">
        <label>
          Leaderboard
          <Seg value={region} onChange={changeRegion} options={REGIONS.map((r) => [r, r === 'NAmerica' ? 'NA' : r === 'SAmerica' ? 'SA' : r === 'Europe' ? 'EU' : r])} />
        </label>
        <Seg value={count} onChange={setCount} options={[[10, 'Top 10'], [25, 'Top 25']]} />
      </div>
      <p className="muted small">
        Score mixes the player's rank, win rate (pulled toward average when games are few), damage, KDA, souls, games played and the hero leaderboard place.
        Players need at least 15 games on the hero in the chosen time window. Click a column to rank by it instead.
      </p>
      <WeightsPanel defs={SCORE_WEIGHTS} weights={weights} title="Change how the score is weighted" />
      {list.data && !leaderboardStatus.failed && leaderboardStatus.oldCopyAt > 0 && (
        <p className="muted small">Valve's leaderboards didn't load just now, so places and tags come from the copy saved {ago(leaderboardStatus.oldCopyAt)}.</p>
      )}
      {list.data && leaderboardStatus.failed && (
        <p className="error small">Valve's leaderboards didn't load (the data source couldn't reach Steam), so leaderboard places and tags are missing. Try again in a few minutes.</p>
      )}
      {list.error && <p className="error">Couldn't load players: {list.error}</p>}
      {!list.data && !list.error && <p className="muted">Finding the best players… (first load takes a few seconds)</p>}
      {list.data && !list.data.length && <p className="muted">No players with enough games. Try a longer time window or a wider rank range.</p>}
      {shown.length > 0 && (
        <div className="tablewrap">
          <table className="items players">
            <thead>
              <tr>
                <th>#</th>
                <th>Player</th>
                <th>Rank</th>
                <Th k="score" sort={sort} setSort={setSort} title="Combined score">
                  Score
                </Th>
                <Th k="fairWinRate" sort={sort} setSort={setSort} title="Win rate; sorting uses the version pulled toward average for few games">
                  Win rate
                </Th>
                <Th k="matches" sort={sort} setSort={setSort}>
                  Games
                </Th>
                <Th k="kda" sort={sort} setSort={setSort} title="(Kills + assists) / deaths">
                  KDA
                </Th>
                <Th k="damagePerMin" sort={sort} setSort={setSort} title="Player damage per minute">
                  Dmg/min
                </Th>
                <th title="Souls per minute">Souls/min</th>
                <Th k="leaderboardRank" sort={sort} setSort={setSort} title={`Place on the ${region} leaderboard for this hero`}>
                  Leaderboard
                </Th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p, i) => (
                <tr key={p.accountId} className={p.accountId === player ? 'on' : ''} onClick={() => setPlayer(p.accountId === player ? 0 : p.accountId)}>
                  <td className="muted">{i + 1}</td>
                  <td className="who">
                    {p.avatar && <img src={p.avatar} alt="" />}
                    <span>{p.name}</span>
                    <KnownTag player={p} region={region} heroName={assets.heroById.get(scope.heroId)?.name ?? ''} />
                  </td>
                  <td>
                    <RankBadge assets={assets} tier={p.tier} subrank={p.subrank} />
                  </td>
                  <td>{p.score.toFixed(2)}</td>
                  <td>{pct(p.winRate)}</td>
                  <td>{p.matches}</td>
                  <td>{p.kda.toFixed(2)}</td>
                  <td>{Math.round(p.damagePerMin).toLocaleString()}</td>
                  <td>{Math.round(p.soulsPerMin).toLocaleString()}</td>
                  <td>{p.leaderboardRank ? `#${p.leaderboardRank}` : <span className="muted">–</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && <PlayerDetail scope={plain} player={selected} region={region} openHelper={openHelper} />}

      {topIds.length > 0 && !selected && (
        <>
          <h2>What the top {topIds.length} build</h2>
          <GroupBuild scope={plain} ids={topIds} games={shown.slice(0, 10).reduce((a, p) => a + p.matches, 0)} />
        </>
      )}
    </section>
  )
}

export function RankBadge({ assets, tier, subrank }: { assets: Assets; tier: number; subrank: number }) {
  const r = assets.ranks.find((x) => x.tier === tier)
  if (!r) return <span className="muted">–</span>
  return (
    <span className="rank" title={`${r.name} ${subrank}`}>
      {r.icon && <img src={r.icon} alt="" />}
      {r.name} {subrank || ''}
    </span>
  )
}

/** Items and ability orders for a group of players (the top list) or one player. */
export function GroupBuild({ scope, ids, games }: { scope: Scope; ids: number[]; games: number }) {
  const { assets } = scope
  const data = useLoad(() => Promise.all([playerItems(scope, ids), abilityOrders(scope, ids), abilityOrders(scope)]), [scope, ids.join(',')])
  if (data.error) return <p className="error">Couldn't load builds: {data.error}</p>
  if (!data.data) return <p className="muted">Loading builds…</p>
  const [items, orders, everyone] = data.data
  const rows = items
    .filter((r) => assets.itemById.has(r.item_id))
    .sort((a, b) => b.matches - a.matches)
    .slice(0, 18)
  return (
    <div className="split">
      <div>
        <h3>Items, most bought first</h3>
        <table className="items">
          <thead>
            <tr>
              <th>Item</th>
              <th title="Share of their games on this hero">Bought in</th>
              <th>Win rate</th>
              <th title="Average buy time">At</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const share = games ? Math.min(1, r.matches / games) : 0
              return (
                <tr key={r.item_id} className={r.matches < 5 ? 'faded' : ''}>
                  <ItemCell item={assets.itemById.get(r.item_id)!} />
                  <td>
                    <Bar value={share} />
                    {pct(share, 0)}
                  </td>
                  <td title={`${r.matches} games`}>{pct(r.wins / r.matches, 0)}</td>
                  <td className="muted">{r.avg_buy_time_s ? `${Math.floor(r.avg_buy_time_s / 60)}m` : ''}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div>
        <h3>Ability order</h3>
        <AbilityOrders assets={assets} orders={orders} />
        <h3 className="muted">Everyone on this hero</h3>
        <AbilityOrders assets={assets} orders={everyone} limit={3} />
      </div>
    </div>
  )
}

export function AbilityOrders({ assets, orders, limit = 5 }: { assets: Assets; orders: AbilityOrder[]; limit?: number }) {
  // Group full sequences by the order abilities were maxed: that's the decision players actually make.
  const groups = new Map<string, { max: number[]; seq: number[]; wins: number; matches: number }>()
  for (const o of orders) {
    const max = maxOrder(o.abilities)
    const key = max.join(',')
    const g = groups.get(key) ?? { max, seq: o.abilities, wins: 0, matches: 0 }
    g.wins += o.wins
    g.matches += o.matches
    groups.set(key, g)
  }
  const total = [...groups.values()].reduce((a, g) => a + g.matches, 0)
  const top = [...groups.values()].sort((a, b) => b.matches - a.matches).slice(0, limit)
  if (!top.length) return <p className="muted small">No ability data.</p>
  return (
    <div className="orders">
      {top.map((g) => (
        <div key={g.max.join(',')} className="order">
          <div className="maxorder" title="Order the abilities were maxed">
            {g.max.map((id, i) => {
              const a = assets.abilityById.get(id)
              return (
                <span key={id}>
                  {i > 0 && <span className="muted"> › </span>}
                  {a?.icon ? <img src={a.icon} alt={a.name} title={a.name} /> : (a?.name ?? '?')}
                </span>
              )
            })}
          </div>
          <div className="muted small">
            {pct(g.matches / total, 0)} of games · {pct(g.wins / g.matches, 0)} win · {compact(g.matches)} games
          </div>
          <div className="seq" title="Most common full point order in this group">
            {g.seq.map((id, i) => {
              const a = assets.abilityById.get(id)
              return a?.icon ? <img key={i} src={a.icon} alt="" title={`${i + 1}: ${a.name}`} /> : null
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

function PlayerDetail({ scope, player, region, openHelper }: { scope: Scope; player: TopPlayer; region: Region; openHelper: () => void }) {
  const { assets } = scope
  const [cmp, setCmp] = useState(false)
  const ids = useMemo(() => [player.accountId], [player.accountId])
  const matchups = useLoad(() => playerMatchups(scope, player.accountId), [scope, player.accountId])
  const rows = useMemo(
    () => (matchups.data ?? []).filter((m) => assets.heroById.has(m.enemyId)).sort((a, b) => b.matches - a.matches),
    [matchups.data, assets],
  )
  return (
    <div className="detailbox">
      <h2 className="who">
        {player.avatar && <img src={player.avatar} alt="" />}
        {player.name}
        <KnownTag player={player} region={region} heroName={assets.heroById.get(scope.heroId)?.name ?? ''} />
        {player.profileUrl && (
          <a className="small" href={player.profileUrl} target="_blank" rel="noreferrer">
            Steam profile
          </a>
        )}
      </h2>
      <LabelEditor player={player} />
      <p className="muted">
        {player.matches} games on {assets.heroById.get(scope.heroId)?.name}, {pct(player.winRate)} win rate, KDA {player.kda.toFixed(2)}.
      </p>
      <div className="pd-actions">
        <button className={cmp ? 'on' : ''} onClick={() => setCmp(!cmp)}>
          {cmp ? 'Hide comparison' : 'Compare your stats to theirs'}
        </button>
      </div>
      {cmp && <CompareStats assets={assets} filters={scope.filters} heroId={scope.heroId} them={player.accountId} themName={player.name} />}
      <TypicalPath scope={scope} accountId={player.accountId} name={player.name} games={player.matches} openHelper={openHelper} />
      <BestHeroes scope={scope} accountId={player.accountId} region={region} />
      <GroupBuild scope={scope} ids={ids} games={player.matches} />
      <h3>Against each enemy hero</h3>
      {matchups.error && <p className="error">{matchups.error}</p>}
      {!matchups.data && !matchups.error && <p className="muted">Loading matchups…</p>}
      <div className="matchups">
        {rows.map((m) => {
          const h = assets.heroById.get(m.enemyId)!
          const [lo, hi] = wilson(m.wins, m.matches)
          const cls = m.matches < MIN_SAMPLE / 20 ? 'faded' : ''
          const tone = lo > player.winRate ? 'good' : hi < player.winRate ? 'bad' : ''
          return (
            <div key={m.enemyId} className={`mu ${cls}`} title={`${h.name}: ${m.wins}-${m.matches - m.wins}`}>
              <img src={h.icon} alt={h.name} />
              <div className={tone}>{pct(m.wins / m.matches, 0)}</div>
              <div className="muted small">{m.matches} games</div>
            </div>
          )
        })}
      </div>
      <p className="muted small">Green/red: clearly better/worse than their overall win rate on this hero. Faded: under 5 games.</p>
    </div>
  )
}

const REGION_SHORT: Record<Region, string> = { NAmerica: 'NA', Europe: 'EU', Asia: 'Asia', SAmerica: 'SA', Oceania: 'OCE' }

/** Who they are: (known name), overall leaderboard place, Pro/Streamer, team, main event, Twitch, pro friends. */
function KnownTag({ player, region, heroName }: { player: TopPlayer; region: Region; heroName: string }) {
  const k = knownPlayer(player.accountId, player.name, player.proFriends)
  const saysStreamer = !k && /\b(ttv|twitch|yt|kick)\b|twitch\.tv/i.test(player.name)
  const circle = !k && player.proFriends.length >= PRO_CIRCLE_MIN
  return (
    <span className="tags">
      {k && k.name.toLowerCase() !== player.name.toLowerCase() && <span className="known">({k.name})</span>}
      {player.overallRank > 0 && (
        <span className={`kind kind-rank${player.overallRank <= 10 ? ' top' : ''}`} title={`Place on the overall ${region} leaderboard`}>
          #{player.overallRank} {REGION_SHORT[region]}
        </span>
      )}
      {player.leaderboardRank > 0 && (
        <span className={`kind kind-rank${player.leaderboardRank <= 10 ? ' top' : ''}`} title={`Place on the ${region} ${heroName} leaderboard`}>
          #{player.leaderboardRank} {heroName}
        </span>
      )}
      {k && (
        <span className={`kind kind-${k.kind}`} title={k.how}>
          {k.kind === 'pro' ? 'Pro player' : k.kind === 'streamer' ? 'Streamer' : 'Your tag'}
        </span>
      )}
      {k?.team && (
        <span className="kind kind-team" title={`Team at their latest tournament (${k.teamDate})`}>
          {k.team}
        </span>
      )}
      {k?.events?.[0] && (
        <span className="kind kind-event" title={'Tournaments played: ' + k.events.map(([e, n]) => `${e} ×${n}`).join(', ')}>
          plays {shortEvent(k.events[0][0])}
        </span>
      )}
      {k?.twitch && (
        <a className="twitch" href={`https://twitch.tv/${k.twitch}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
          twitch
        </a>
      )}
      {saysStreamer && (
        <span className="kind kind-streamer" title="Their Steam name mentions a streaming site">
          Streamer
        </span>
      )}
      {circle && (
        <span className="circle" title={`Steam friends with: ${player.proFriends.join(', ')}`}>
          knows {player.proFriends.length} pros
        </span>
      )}
    </span>
  )
}

function LabelEditor({ player }: { player: TopPlayer }) {
  const [, redraw] = useState(0)
  const k = knownPlayer(player.accountId, player.name, player.proFriends)
  if (k && k.how !== 'Your label')
    return (
      <p className="muted small">
        Known as {k.name}: {k.how}.{' '}
        {k.page && (
          <a href={`https://liquipedia.net/deadlock/${encodeURIComponent(k.page.replace(/ /g, '_'))}`} target="_blank" rel="noreferrer">
            Liquipedia
          </a>
        )}
      </p>
    )
  return (
    <p className="small">
      <button
        className="link"
        onClick={() => {
          const name = prompt('Label this player (e.g. a streamer name). Leave empty to remove.', k?.name ?? '')
          if (name === null) return
          setLabel(player.accountId, name)
          redraw((n) => n + 1)
          dispatchEvent(new Event('lockr:labels'))
        }}
      >
        {k ? 'Edit your label' : 'Know who this is? Add a label'}
      </button>
      <span className="muted"> (saved in this browser only)</span>
    </p>
  )
}

function BestHeroes({ scope, accountId, region }: { scope: Scope; accountId: number; region: Region }) {
  const { assets } = scope
  const data = useLoad(() => bestHeroes(scope, accountId, region), [scope, accountId, region])
  if (!data.data?.length) return null
  return (
    <>
      <h3>Most played heroes</h3>
      <div className="matchups">
        {data.data.map((h) => {
          const hero = assets.heroById.get(h.heroId)
          if (!hero) return null
          return (
            <div key={h.heroId} className="mu" title={`${hero.name}: ${h.wins}-${h.matches - h.wins}`}>
              <img src={hero.icon} alt={hero.name} />
              <div>{pct(h.wins / h.matches, 0)}</div>
              <div className="muted small">{h.matches} games</div>
              {h.leaderboardRank > 0 && <div className="kind kind-rank">#{h.leaderboardRank}</div>}
            </div>
          )
        })}
      </div>
    </>
  )
}

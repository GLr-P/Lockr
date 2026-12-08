import { useEffect, useState } from 'react'
import { BuildExplorer, Seg } from './BuildExplorer'
import { Upload } from './Upload'
import { Analysis } from './Analysis'
import { BuildHelper, MAX_ENEMIES } from './BuildHelper'
import { MeFriends } from './MeFriends'
import { TopPlayers } from './TopPlayers'
import { defaultFilters, loadAssets, type Assets, type Filters } from './data'

interface Route {
  heroId: number
  have: number[]
  enemy: number
  tab: Tab
  player: number
  friend: number
  enemies: number[] // build helper
  analysed: number // analysis tab's player
}
type Tab = 'builds' | 'helper' | 'top' | 'me' | 'analysis' | 'upload'

// The hero and chosen items live in the address (#hero=1&have=2,3) so a build can be shared as a link.
function readRoute(): Route {
  const q = new URLSearchParams(location.hash.slice(1))
  return {
    heroId: Number(q.get('hero')) || 0,
    have: (q.get('have') ?? '').split(',').map(Number).filter(Boolean),
    enemy: Number(q.get('vs')) || 0,
    tab: (['helper', 'top', 'me', 'analysis', 'upload'] as const).find((t) => t === q.get('tab')) ?? 'builds',
    enemies: (q.get('en') ?? '').split(',').map(Number).filter(Boolean).slice(0, MAX_ENEMIES),
    analysed: Number(q.get('a')) || 0,
    friend: Number(q.get('f')) || 0,
    player: Number(q.get('p')) || 0,
  }
}
function writeRoute(r: Route) {
  const q = new URLSearchParams()
  if (r.tab !== 'builds') q.set('tab', r.tab)
  if (r.heroId) q.set('hero', String(r.heroId))
  if (r.have.length) q.set('have', r.have.join(','))
  if (r.enemy) q.set('vs', String(r.enemy))
  if (r.player) q.set('p', String(r.player))
  if (r.friend) q.set('f', String(r.friend))
  if (r.tab === 'helper' && r.enemies.length) q.set('en', r.enemies.join(','))
  if (r.analysed) q.set('a', String(r.analysed))
  history.replaceState(null, '', `#${q.toString().replace(/%2C/g, ',')}`)
}

const FILTERS_KEY = 'lockr:filters'
function loadFilters(): Filters {
  try {
    return { ...defaultFilters, ...JSON.parse(localStorage.getItem(FILTERS_KEY) ?? '{}') }
  } catch {
    return defaultFilters
  }
}

export default function App() {
  const [assets, setAssets] = useState<Assets | null>(null)
  const [error, setError] = useState('')
  const [route, setRoute] = useState<Route>(readRoute)
  const [filters, setFilters] = useState<Filters>(loadFilters)

  useEffect(() => {
    loadAssets().then(setAssets, (e: Error) => setError(e.message))
  }, [])
  useEffect(() => writeRoute(route), [route])
  useEffect(() => {
    const onHash = () => setRoute(readRoute())
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => localStorage.setItem(FILTERS_KEY, JSON.stringify(filters)), [filters])

  const setF = <K extends keyof Filters>(k: K) => (v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v }))

  if (error) return <p className="error page">Couldn't reach the Deadlock API: {error}</p>
  if (!assets) return <p className="muted page">Loading heroes and items…</p>

  const hero = assets.heroById.get(route.heroId)

  return (
    <div className="page">
      <header>
        <h1>Lockr</h1>
        <span className="muted">Deadlock build research</span>
        <nav>
          <Seg value={route.tab} onChange={(tab) => setRoute({ ...route, tab })} options={[['builds', 'Builds'], ['helper', 'Build helper'], ['top', 'Top players'], ['me', 'Me & friends'], ['analysis', 'Analysis'], ['upload', 'Upload']]} />
        </nav>
      </header>

      {route.tab !== 'me' && route.tab !== 'analysis' && route.tab !== 'upload' && (
      <div className="heroes">
        {assets.heroes.map((h) => (
          <button
            key={h.id}
            className={h.id === route.heroId ? 'hero on' : 'hero'}
            title={h.name}
            onClick={() => setRoute({ ...route, heroId: h.id, have: h.id === route.heroId ? route.have : [], enemy: h.id === route.enemy ? 0 : route.enemy, player: h.id === route.heroId ? route.player : 0 })}
          >
            <img src={h.icon} alt={h.name} />
          </button>
        ))}
      </div>

      )}

      {route.tab !== 'upload' && (
      <div className="toolbar filters">
        <Seg value={filters.window} onChange={setF('window')} options={[['7d', '7 days'], ['14d', '2 weeks'], ['30d', 'Month'], ['patch', 'Since update']]} />
        <Seg value={filters.mode} onChange={setF('mode')} options={[['all', 'All'], ['ranked', 'Ranked'], ['unranked', 'Unranked']]} />
        {route.tab !== 'me' && route.tab !== 'analysis' && (
        <label>
          Rank
          <select value={filters.minTier} onChange={(e) => setF('minTier')(Number(e.target.value))}>
            {assets.ranks.map((r) => (
              <option key={r.tier} value={r.tier} disabled={r.tier > filters.maxTier}>
                {r.name}
              </option>
            ))}
          </select>
          to
          <select value={filters.maxTier} onChange={(e) => setF('maxTier')(Number(e.target.value))}>
            {assets.ranks.map((r) => (
              <option key={r.tier} value={r.tier} disabled={r.tier < filters.minTier}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        )}
      </div>
      )}

      {route.tab === 'upload' ? (
        <Upload />
      ) : route.tab === 'analysis' ? (
        <Analysis assets={assets} filters={filters} player={route.analysed} setPlayer={(analysed) => setRoute({ ...route, analysed })} />
      ) : hero && route.tab === 'helper' ? (
        <BuildHelper
          scope={{ assets, filters, heroId: hero.id, have: [], enemy: 0 }}
          enemies={route.enemies.filter((e) => e !== hero.id)}
          setEnemies={(enemies) => setRoute({ ...route, enemies })}
        />
      ) : route.tab === 'me' ? (
        <MeFriends assets={assets} filters={filters} player={route.friend} setPlayer={(friend) => setRoute({ ...route, friend })} />
      ) : hero && route.tab === 'top' ? (
        <TopPlayers
          scope={{ assets, filters, heroId: hero.id, have: [], enemy: 0 }}
          player={route.player}
          setPlayer={(player) => setRoute({ ...route, player })}
        />
      ) : hero ? (
        <BuildExplorer
          assets={assets}
          filters={filters}
          heroId={hero.id}
          have={route.have}
          setHave={(have) => setRoute({ ...route, have })}
          enemy={route.enemy}
          setEnemy={(enemy) => setRoute({ ...route, enemy })}
        />
      ) : (
        <p className="muted">Pick a hero.</p>
      )}

      <footer className="muted small">
        Data: <a href="https://deadlock-api.com">Deadlock API</a> (community, not Valve). Pro players from <a href="https://liquipedia.net/deadlock">Liquipedia</a> (CC BY-SA). Only matches someone uploaded are counted.
      </footer>
    </div>
  )
}

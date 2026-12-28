import { useEffect, useRef, useState } from 'react'
import { BuildExplorer, Seg } from './BuildExplorer'
import { Coaching } from './Coaching'
import { Sidebar, TABS, type Tab } from './Sidebar'
import { DataPicker } from './DataPicker'
import { Heroes } from './Heroes'
import type { Source } from './helperData'
import { Upload } from './Upload'
import { Patches } from './Patches'
import { Analysis } from './Analysis'
import { BuildHelper, MAX_ENEMIES, prefetchHero } from './BuildHelper'
import { MeFriends } from './MeFriends'
import { TopPlayers } from './TopPlayers'
import { defaultFilters, loadAssets, type Assets, type Filters, type Hero } from './data'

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

// The hero and chosen items live in the address (#hero=1&have=2,3) so a build can be shared as a link.
function readRoute(): Route {
  const q = new URLSearchParams(location.hash.slice(1))
  return {
    heroId: Number(q.get('hero')) || 0,
    have: (q.get('have') ?? '').split(',').map(Number).filter(Boolean),
    enemy: Number(q.get('vs')) || 0,
    // no tab: old shared item links (have/vs) open the item stats, everything else the build helper
    tab: (['builds', 'helper', 'heroes', 'top', 'me', 'analysis', 'coach', 'upload', 'patches'] as const).find((t) => t === q.get('tab')) ?? (q.get('have') || q.get('vs') ? 'builds' : 'helper'),
    enemies: (q.get('en') ?? '').split(',').map(Number).filter(Boolean).slice(0, MAX_ENEMIES),
    analysed: Number(q.get('a')) || 0,
    friend: Number(q.get('f')) || 0,
    player: Number(q.get('p')) || 0,
  }
}
function writeRoute(r: Route) {
  const q = new URLSearchParams()
  if (r.tab !== 'helper') q.set('tab', r.tab)
  if (r.heroId) q.set('hero', String(r.heroId))
  if (r.have.length) q.set('have', r.have.join(','))
  if (r.enemy) q.set('vs', String(r.enemy))
  if (r.player) q.set('p', String(r.player))
  if (r.friend) q.set('f', String(r.friend))
  if (r.tab === 'helper' && r.enemies.length) q.set('en', r.enemies.join(','))
  if (r.analysed) q.set('a', String(r.analysed))
  history.replaceState(null, '', `#${q.toString().replace(/%2C/g, ',')}`)
}

const FILTERS_KEY = 'lockr:filters2' // v0.8.0: Oracle+ became the default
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
  const [source, setSourceState] = useState<Source>(() => (localStorage.getItem('lockr:source') as Source) || 'ranks')
  const setSource = (s: Source) => (localStorage.setItem('lockr:source', s), setSourceState(s))

  useEffect(() => {
    loadAssets().then(setAssets, (e: Error) => setError(e.message))
  }, [])
  useEffect(() => writeRoute(route), [route])
  // tab title: the hero and page, so several open tabs are easy to tell apart
  useEffect(() => {
    const h = assets?.heroById.get(route.heroId)
    const page = TABS.find((t) => t.id === route.tab)?.label ?? ''
    document.title = h && (route.tab === 'helper' || route.tab === 'builds' || route.tab === 'top') ? `${h.name} · ${page} · Lockr` : `${page} · Lockr`
  }, [assets, route.heroId, route.tab])
  useEffect(() => {
    const onHash = () => setRoute(readRoute())
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => localStorage.setItem(FILTERS_KEY, JSON.stringify(filters)), [filters])

  const setF = <K extends keyof Filters>(k: K) => (v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v }))

  if (error) return <p className="error loading">Couldn't reach the Deadlock API: {error}</p>
  if (!assets) return <p className="muted loading">Loading heroes and items…</p>

  const hero = assets.heroById.get(route.heroId)
  const heroTab = route.tab === 'builds' || route.tab === 'helper' || route.tab === 'top'
  const prosTab = route.tab === 'heroes' || route.tab === 'builds' // pages with a Pros choice besides ranks
  const tab = TABS.find((t) => t.id === route.tab)!
  const pickHero = (id: number) =>
    setRoute({ ...route, heroId: id, have: id === route.heroId ? route.have : [], enemy: id === route.enemy ? 0 : route.enemy, player: id === route.heroId ? route.player : 0 })

  return (
    <div className="shell">
      <Sidebar tab={route.tab} setTab={(t) => setRoute({ ...route, tab: t })} hero={heroTab ? hero : undefined} />
      <main className="main">
        <div className="topbar">
          <div>
            <h1>{tab.label}</h1>
            <p className="muted small">{tab.blurb}</p>
          </div>
          {route.tab !== 'upload' && route.tab !== 'patches' && (
            <div className="toolbar filters">
              <Seg value={filters.window} onChange={setF('window')} options={[['7d', '7 days'], ['14d', '2 weeks'], ['30d', 'Month'], ['patch', 'Since update'], ['hero', 'Since hero changed']]} />
              <Seg value={filters.mode} onChange={setF('mode')} options={[['all', 'All'], ['ranked', 'Ranked'], ['unranked', 'Unranked']]} />
            </div>
          )}
        </div>

        {(heroTab || route.tab === 'heroes' || route.tab === 'coach') && (
          <DataPicker
            assets={assets}
            filters={filters}
            setRanks={(minTier, maxTier) => setFilters((f) => ({ ...f, minTier, maxTier }))}
            source={route.tab === 'helper' ? source : prosTab && source === 'pros' ? 'pros' : 'ranks'}
            setSource={route.tab === 'helper' || prosTab ? setSource : undefined /* coaching: ranks only */}
            people={prosTab ? ['pros'] : undefined}
          />
        )}
        {heroTab && <HeroPicker assets={assets} heroId={route.heroId} onPick={pickHero} onRest={route.tab === 'helper' && source !== 'stars' ? (id) => prefetchHero({ assets, filters, heroId: id, source }) : undefined} />}
        {heroTab && hero && <HeroBanner hero={hero} />}

        {route.tab === 'upload' ? (
          <Upload />
        ) : route.tab === 'patches' ? (
          <Patches assets={assets} heroId={route.heroId} openHero={(id) => setRoute({ ...route, tab: 'helper', heroId: id })} />
        ) : route.tab === 'heroes' ? (
          <Heroes assets={assets} filters={filters} prosOnly={source === 'pros'} openHero={(id) => setRoute({ ...route, tab: 'helper', heroId: id })} />
        ) : route.tab === 'analysis' ? (
          <Analysis assets={assets} filters={filters} player={route.analysed} setPlayer={(analysed) => setRoute({ ...route, analysed })} openHero={(id) => setRoute({ ...route, tab: 'helper', heroId: id })} />
        ) : route.tab === 'coach' ? (
          <Coaching assets={assets} filters={filters} player={route.analysed} setPlayer={(analysed) => setRoute({ ...route, analysed })} />
        ) : route.tab === 'me' ? (
          <MeFriends assets={assets} filters={filters} player={route.friend} setPlayer={(friend) => setRoute({ ...route, friend })} />
        ) : !hero ? (
          <div className="empty">
            <p>Pick a hero above to start.</p>
            <p className="muted small">
              Not sure who to play?{' '}
              <button className="link" onClick={() => setRoute({ ...route, tab: 'heroes' })}>
                See the hero tier list
              </button>
            </p>
          </div>
        ) : route.tab === 'helper' ? (
          <BuildHelper
            assets={assets}
            ctx={{ assets, filters, heroId: hero.id, source }}
            enemies={route.enemies.filter((e) => e !== hero.id)}
            setEnemies={(enemies) => setRoute({ ...route, enemies })}
          />
        ) : route.tab === 'top' ? (
          <TopPlayers
            scope={{ assets, filters, heroId: hero.id, have: [], enemy: 0 }}
            player={route.player}
            setPlayer={(player) => setRoute({ ...route, player })}
            openHelper={() => setRoute({ ...route, tab: 'helper' })}
          />
        ) : (
          <BuildExplorer
            assets={assets}
            filters={filters}
            heroId={hero.id}
            have={route.have}
            setHave={(have) => setRoute({ ...route, have })}
            enemy={route.enemy}
            setEnemy={(enemy) => setRoute({ ...route, enemy })}
            prosOnly={source === 'pros'}
          />
        )}

        <footer className="muted small">
          Data: <a href="https://deadlock-api.com">Deadlock API</a> (community, not Valve). Pro players from <a href="https://liquipedia.net/deadlock">Liquipedia</a> (CC
          BY-SA). Only matches someone uploaded are counted.
        </footer>
      </main>
    </div>
  )
}

function HeroPicker({ assets, heroId, onPick, onRest }: { assets: Assets; heroId: number; onPick: (id: number) => void; onRest?: (id: number) => void }) {
  const [q, setQ] = useState('')
  const rest = useRef<number | undefined>(undefined)
  const shown = q ? assets.heroes.filter((h) => h.name.toLowerCase().includes(q.toLowerCase())) : assets.heroes
  return (
    <div className="heropicker">
      <input
        className="herosearch"
        placeholder="Find hero…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && shown[0] && (onPick(shown[0].id), setQ(''))}
      />
      <div className="heroes">
        {shown.map((h) => (
          <button key={h.id} className={h.id === heroId ? 'hero on' : 'hero'} title={h.name} onPointerEnter={() => onRest && h.id !== heroId && (rest.current = window.setTimeout(() => onRest(h.id), 250))} onPointerLeave={() => clearTimeout(rest.current)} onClick={() => onPick(h.id)} style={{ '--hc': h.color } as React.CSSProperties}>
            <img src={h.icon} alt={h.name} />
          </button>
        ))}
      </div>
    </div>
  )
}

function HeroBanner({ hero }: { hero: Hero }) {
  return (
    <div className="herobanner" style={{ '--hc': hero.color, backgroundImage: hero.background ? `url(${hero.background})` : undefined } as React.CSSProperties}>
      {hero.card && <img src={hero.card} alt="" />}
      <h2>{hero.name}</h2>
    </div>
  )
}

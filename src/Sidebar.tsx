import { refreshAll } from './api'
// Left navigation: logo, the tabs with icons, and a small footer.
import type { Hero } from './data'

export type Tab = 'helper' | 'heroes' | 'builds' | 'top' | 'me' | 'analysis' | 'coach' | 'upload' | 'patches'

const icon = (d: string) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
)

export const TABS: { id: Tab; label: string; blurb: string; icon: React.ReactNode; group: string }[] = [
  {
    id: 'helper',
    label: 'Build helper',
    blurb: 'What to buy, in what order, from everyone, high ranks or pros, plus the in-game builds that win.',
    icon: icon('M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z'),
    group: 'Builds',
  },
  {
    id: 'heroes',
    label: 'Hero tier list',
    blurb: 'Every hero ranked by Score this patch, from S to D. Click one for its build.',
    icon: icon('M3 6h18M3 12h12M3 18h6'),
    group: 'Builds',
  },
  {
    id: 'builds',
    label: 'Item stats',
    blurb: 'Every item for a hero: win rate, buy time, combos and what to buy next.',
    icon: icon('M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'),
    group: 'Builds',
  },
  {
    id: 'top',
    label: 'Top players',
    blurb: 'The best players on each hero, pros tagged, and what they build.',
    icon: icon('M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM17 6h3v2a3 3 0 0 1-3 3M7 6H4v2a3 3 0 0 0 3 3'),
    group: 'Players',
  },
  {
    id: 'me',
    label: 'Me & friends',
    blurb: 'Your and your friends’ games, heroes, matchups and teammates.',
    icon: icon('M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8'),
    group: 'Players',
  },
  {
    id: 'analysis',
    label: 'Analysis',
    blurb: 'How you compare with players at your rank: strengths, weak spots and items.',
    icon: icon('M3 3v18h18M7 15l4-4 3 3 5-6'),
    group: 'Players',
  },
  {
    id: 'coach',
    label: 'Coaching',
    blurb: 'Where in the game you fall behind higher ranks, game by game, hero by hero and overall, and what to work on.',
    icon: icon('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4'),
    group: 'Players',
  },
  {
    id: 'patches',
    label: 'Patches',
    blurb: 'Recent updates sorted into heroes, items and general, and when each hero last changed.',
    icon: icon('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5'),
    group: 'More',
  },
  {
    id: 'upload',
    label: 'Upload matches',
    blurb: 'Send your matches so your stats are complete.',
    icon: icon('M12 16V4M7 9l5-5 5 5M4 20h16'),
    group: 'More',
  },
]

export function Sidebar({ tab, setTab, hero }: { tab: Tab; setTab: (t: Tab) => void; hero?: Hero }) {
  const groups = [...new Set(TABS.map((t) => t.group))]
  return (
    <aside className="sidebar">
      <a className="brand" href="#" onClick={(e) => (e.preventDefault(), setTab('helper'))}>
        <span className="logo">L</span>
        <span>
          <b>Lockr</b>
          <small>Deadlock builds &amp; stats</small>
        </span>
      </a>
      <nav>
        {groups.map((g) => (
          <div key={g} className="navgroup">
            <div className="navlabel">{g}</div>
            {TABS.filter((t) => t.group === g).map((t) => (
              <button key={t.id} className={t.id === tab ? 'navitem on' : 'navitem'} onClick={() => setTab(t.id)} title={t.blurb}>
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>
      {hero && (
        <div className="sidehero" style={{ '--hc': hero.color } as React.CSSProperties}>
          <img src={hero.icon} alt="" />
          <span>{hero.name}</span>
        </div>
      )}
      <button className="btn refreshbtn" onClick={refreshAll} title="Fetch everything again now: new games show as soon as the stats site has them">
        Refresh data
      </button>
      <div className="sidefoot small muted">
        {window.lockrDesktop ? (
          'Lockr for Windows'
        ) : (
          <a href="https://github.com/GLr-P/Lockr/releases/latest" target="_blank" rel="noreferrer">
            Get the Windows app
          </a>
        )}
        <br />
        Free and open source ·{' '}
        <a href="https://github.com/GLr-P/Lockr" target="_blank" rel="noreferrer">
          GitHub
        </a>
      </div>
    </aside>
  )
}

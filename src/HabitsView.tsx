// Display pieces for habits.ts: win-rate bars per bucket, the form strip, personal records and the week-by-week cards.
import type { Assets } from './data'
import { form, records, weeks, type Bucket } from './habits'
import { won, type MatchRow } from './me'
import { pct, wilson } from './stats'

const MIN_BAR = 5 // games before a bucket counts (faded below)

/** Win rate per bucket as bars. Green/red only when clearly above/below the player's own overall win rate. */
export function Bars({ title, buckets, base, note }: { title: string; buckets: Bucket[]; base: number; note?: string }) {
  const best = buckets.filter((b) => b.games >= MIN_BAR).sort((a, b) => wilson(b.wins, b.games)[0] - wilson(a.wins, a.games)[0])[0]
  return (
    <div className="bars">
      <h4>{title}</h4>
      {buckets.map((b) => {
        const wr = b.games ? b.wins / b.games : 0
        const [lo, hi] = wilson(b.wins, b.games)
        const cls = b.games < MIN_BAR ? '' : lo > base ? 'good' : hi < base ? 'bad' : ''
        return (
          <div key={b.label} className={`barrow${b.games < MIN_BAR ? ' faded' : ''}`} title={`${b.label}${b.hint ? ` (${b.hint})` : ''}: ${b.wins}-${b.games - b.wins}`}>
            <span className="barlabel">
              {b.label}
              {best === b && buckets.filter((x) => x.games >= MIN_BAR).length > 1 && <span className="barbest">best</span>}
            </span>
            <span className="bartrack">
              <span className={`barfill ${cls}`} style={{ width: `${b.games ? Math.max(2, wr * 100) : 0}%` }} />
              <span className="barmid" style={{ left: `${base * 100}%` }} />
            </span>
            <b className={cls}>{b.games ? pct(wr, 0) : '–'}</b>
            <small className="muted">{b.games}</small>
          </div>
        )
      })}
      {note && <p className="muted small">{note}</p>}
    </div>
  )
}

/** Last 20 results as dots, plus current and longest streaks. */
export function FormStrip({ rows, assets }: { rows: MatchRow[]; assets: Assets }) {
  const f = form(rows)
  if (!f.last.length) return null
  const lastN = f.last.filter(won).length
  return (
    <div className="formstrip">
      <div className="formdots">
        {f.last.map((m) => {
          const h = assets.heroById.get(m.hero_id)
          return (
            <span
              key={m.match_id}
              className={`formdot ${won(m) ? 'win' : 'loss'}`}
              title={`${won(m) ? 'Win' : 'Loss'} · ${h?.name ?? ''} · ${m.player_kills}/${m.player_deaths}/${m.player_assists} · ${new Date(m.start_time * 1000).toLocaleString()}`}
            >
              {h?.icon ? <img src={h.icon} alt="" /> : won(m) ? 'W' : 'L'}
            </span>
          )
        })}
      </div>
      <div className="formfacts small">
        <span>
          Last {f.last.length}: <b>{lastN}-{f.last.length - lastN}</b>
        </span>
        {f.current && (
          <span>
            Now: <b className={f.current.won ? 'good' : 'bad'}>{f.current.n} {f.current.won ? (f.current.n === 1 ? 'win' : 'wins') : f.current.n === 1 ? 'loss' : 'losses'}</b> in a row
          </span>
        )}
        <span>
          Longest: <b className="good">{f.longestWin} wins</b> · <b className="bad">{f.longestLoss} losses</b>
        </span>
      </div>
    </div>
  )
}

/** Personal bests with the hero and when. */
export function Records({ rows, assets }: { rows: MatchRow[]; assets: Assets }) {
  const rs = records(rows)
  if (!rs.length) return <p className="muted small">No games.</p>
  return (
    <div className="records">
      {rs.map((r) => {
        const h = assets.heroById.get(r.m.hero_id)
        return (
          <div key={r.key} className="record" title={`${r.m.player_kills}/${r.m.player_deaths}/${r.m.player_assists}, ${Math.round(r.m.match_duration_s / 60)} min, match ${r.m.match_id}`}>
            <small className="muted">{r.label}</small>
            <b>{r.value(r.m)}</b>
            <span className="small">
              {h?.icon && <img src={h.icon} alt="" />}
              {h?.name} · <span className={won(r.m) ? 'good' : 'bad'}>{won(r.m) ? 'won' : 'lost'}</span>
            </span>
            <small className="muted">{new Date(r.m.start_time * 1000).toLocaleDateString()}</small>
          </div>
        )
      })}
    </div>
  )
}

/** Eight weeks, newest first: win rate, games, KDA and rank points gained. */
export function Weeks({ rows }: { rows: MatchRow[] }) {
  const ws = weeks(rows)
  if (!ws.some((x) => x.games)) return <p className="muted small">No games in the last 8 weeks.</p>
  return (
    <div className="weeks">
      {ws.map((x) => (
        <div key={x.w} className={`card${x.games ? '' : ' faded'}`}>
          <div className="muted small">{x.w === 0 ? 'This week' : x.w === 1 ? 'Last week' : `${x.w} weeks ago`}</div>
          <div className={`big ${x.games >= 5 ? (x.wins / x.games > 0.55 ? 'good' : x.wins / x.games < 0.45 ? 'bad' : '') : ''}`}>{x.games ? pct(x.wins / x.games, 0) : '–'}</div>
          <div className="muted small">
            {x.games} games{x.games ? ` · KDA ${x.kda.toFixed(1)}` : ''}
          </div>
          {x.ranked && (
            <div className={`small ${x.rank > 0 ? 'good' : x.rank < 0 ? 'bad' : 'muted'}`}>
              rank points {x.rank > 0 ? '+' : ''}
              {x.rank}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

// Display pieces for habits.ts: win-rate bars per bucket, the form strip, personal records and the week-by-week cards.
import type { Assets } from './data'
import { calendar, form, learning, records, weeks, winsVsLosses, type Bucket } from './habits'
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

/** What changes between wins and losses, per game. */
export function WinsLosses({ rows }: { rows: MatchRow[] }) {
  const r = winsVsLosses(rows)
  if (r.wins < 5 || r.losses < 5) return null
  // the stat that drops the most in losses (ignoring game length)
  const worst = [...r.rows].filter((x) => x.key !== 'len').sort((a, b) => (b.low ? b.gap : -b.gap) - (a.low ? a.gap : -a.gap))[0]
  return (
    <>
      <p className="small">
        Biggest change when you lose: <b className="bad">{worst.label.toLowerCase()}</b> ({worst.fmt(worst.win)} in wins, {worst.fmt(worst.loss)} in losses).
      </p>
      <div className="tablewrap">
        <table className="items compare">
          <thead>
            <tr>
              <th>Per game</th>
              <th>Wins ({r.wins})</th>
              <th>Losses ({r.losses})</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map((x) => {
              const bad = x.key !== 'len' && (x.low ? x.gap >= 0.15 : x.gap <= -0.15)
              return (
                <tr key={x.key}>
                  <td>{x.label}</td>
                  <td>{x.fmt(x.win)}</td>
                  <td>{x.fmt(x.loss)}</td>
                  <td className={bad ? 'bad' : 'muted'}>
                    {x.gap >= 0 ? '+' : ''}
                    {Math.round(x.gap * 100)}%
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}

/** First half vs second half of the games on each hero. */
export function Learning({ rows, assets }: { rows: MatchRow[]; assets: Assets }) {
  const ls = learning(rows).slice(0, 12)
  if (!ls.length) return <p className="muted small">No hero with 10+ games yet.</p>
  return (
    <>
      <div className="tablewrap">
        <table className="items compare">
          <thead>
            <tr>
              <th>Hero</th>
              <th>Games</th>
              <th>Win rate: first half → last half</th>
              <th>KDA: first half → last half</th>
            </tr>
          </thead>
          <tbody>
            {ls.map((l) => {
              const h = assets.heroById.get(l.heroId)
              const dw = l.secondWr - l.firstWr
              const dk = l.secondKda - l.firstKda
              return (
                <tr key={l.heroId} className="plain">
                  <td className="who">
                    {h?.icon && <img src={h.icon} alt="" />}
                    {h?.name}
                  </td>
                  <td>{l.games}</td>
                  <td>
                    {pct(l.firstWr, 0)} → <b className={dw >= 0.08 ? 'good' : dw <= -0.08 ? 'bad' : ''}>{pct(l.secondWr, 0)}</b>
                  </td>
                  <td>
                    {l.firstKda.toFixed(1)} → <b className={dk >= 0.5 ? 'good' : dk <= -0.5 ? 'bad' : ''}>{l.secondKda.toFixed(1)}</b>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small">Your 12 most played heroes with 10+ games, each one's games split in two by date. Green or red when the later half is clearly better or worse.</p>
    </>
  )
}

/** Activity calendar: one square per day, darker = more games, border colour = won or lost more that day. */
export function Calendar({ rows }: { rows: MatchRow[] }) {
  const cols = calendar(rows)
  const max = Math.max(1, ...cols.flat().map((c) => c.games))
  const days = cols.flat().filter((c) => c.games)
  if (!days.length) return <p className="muted small">No games in the last 16 weeks.</p>
  const busiest = [...days].sort((a, b) => b.games - a.games)[0]
  return (
    <>
      <div className="calendar">
        <div className="calrows">
          {['Mon', '', 'Wed', '', 'Fri', '', 'Sun'].map((d, i) => (
            <small key={i} className="muted">
              {d}
            </small>
          ))}
        </div>
        {cols.map((col, w) => (
          <div key={w} className="calcol">
            {col.map((c) => {
              const wr = c.games ? c.wins / c.games : 0
              return (
                <span
                  key={c.day.getTime()}
                  className={`calday${c.future ? ' future' : ''}${c.games ? (wr > 0.5 ? ' up' : wr < 0.5 ? ' down' : ' even') : ''}`}
                  style={c.games ? { opacity: 0.35 + 0.65 * (c.games / max) } : undefined}
                  title={`${c.day.toLocaleDateString()}: ${c.games ? `${c.games} games, ${c.wins}-${c.games - c.wins}` : 'no games'}`}
                />
              )
            })}
          </div>
        ))}
      </div>
      <p className="muted small">
        {days.length} days played in 16 weeks · busiest: {busiest.day.toLocaleDateString()} ({busiest.games} games). Green: won more than lost that day, red: lost more. Brighter: more games.
      </p>
    </>
  )
}

// Habits, form and records from a player's match history (no extra API calls): streaks, personal bests, win rate by
// time of day, weekday, game length and how deep into a play session, and how they do right after a win or a loss.
import { won, type MatchRow } from './me'

export interface Bucket {
  label: string
  hint?: string
  games: number
  wins: number
}

const byTime = (rows: MatchRow[]) => [...rows].sort((a, b) => a.start_time - b.start_time)

/** Current streak, longest win and loss streaks, and the last `n` results (oldest first). */
export function form(rows: MatchRow[], n = 20) {
  const s = byTime(rows)
  let longestWin = 0
  let longestLoss = 0
  let run = 0
  let prev: boolean | null = null
  for (const m of s) {
    const w = won(m)
    run = w === prev ? run + 1 : 1
    prev = w
    if (w) longestWin = Math.max(longestWin, run)
    else longestLoss = Math.max(longestLoss, run)
  }
  return { current: prev === null ? null : { won: prev, n: run }, longestWin, longestLoss, last: s.slice(-n) }
}

/** Personal bests in the rows. */
export function records(rows: MatchRow[]) {
  if (!rows.length) return []
  const top = (f: (m: MatchRow) => number) => rows.reduce((a, m) => (f(m) > f(a) ? m : a))
  const kda = (m: MatchRow) => (m.player_kills + m.player_assists) / Math.max(1, m.player_deaths)
  return [
    { key: 'kills', label: 'Most kills', m: top((m) => m.player_kills), value: (m: MatchRow) => String(m.player_kills) },
    { key: 'assists', label: 'Most assists', m: top((m) => m.player_assists), value: (m: MatchRow) => String(m.player_assists) },
    { key: 'kda', label: 'Best KDA', m: top(kda), value: (m: MatchRow) => kda(m).toFixed(1) },
    { key: 'souls', label: 'Most souls', m: top((m) => m.net_worth), value: (m: MatchRow) => `${Math.round(m.net_worth / 1000)}k` },
    { key: 'spm', label: 'Most souls per minute', m: top((m) => m.net_worth / Math.max(60, m.match_duration_s)), value: (m: MatchRow) => String(Math.round((m.net_worth / m.match_duration_s) * 60)) },
    { key: 'long', label: 'Longest game', m: top((m) => m.match_duration_s), value: (m: MatchRow) => `${Math.round(m.match_duration_s / 60)} min` },
  ]
}

function count(rows: MatchRow[], labels: { label: string; hint?: string }[], at: (m: MatchRow) => number): Bucket[] {
  const out = labels.map((l) => ({ ...l, games: 0, wins: 0 }))
  for (const m of rows) {
    const i = at(m)
    if (i < 0 || i >= out.length) continue
    out[i].games++
    if (won(m)) out[i].wins++
  }
  return out
}

/** Win rate by local time of day the game started. */
export const byHour = (rows: MatchRow[]) =>
  count(
    rows,
    [
      { label: 'Morning', hint: '6 am to noon' },
      { label: 'Afternoon', hint: 'noon to 6 pm' },
      { label: 'Evening', hint: '6 pm to midnight' },
      { label: 'Night', hint: 'midnight to 6 am' },
    ],
    (m) => {
      const h = new Date(m.start_time * 1000).getHours()
      return h >= 6 && h < 12 ? 0 : h >= 12 && h < 18 ? 1 : h >= 18 ? 2 : 3
    },
  )

/** Win rate by weekday (Monday first). */
export const byDay = (rows: MatchRow[]) =>
  count(
    rows,
    ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((label) => ({ label })),
    (m) => (new Date(m.start_time * 1000).getDay() + 6) % 7,
  )

/** Win rate by game length. */
export const byLength = (rows: MatchRow[]) =>
  count(
    rows,
    [
      { label: 'Under 25 min', hint: 'quick stomps either way' },
      { label: '25 to 35 min' },
      { label: '35 to 45 min' },
      { label: '45+ min', hint: 'long late games' },
    ],
    (m) => {
      const min = m.match_duration_s / 60
      return min < 25 ? 0 : min < 35 ? 1 : min < 45 ? 2 : 3
    },
  )

const SESSION_GAP = 60 * 60 // a break of an hour or more starts a new session

/** Each game with its place in the play session (1 = first game after a break) and the result of the game before it. */
export function sessions(rows: MatchRow[]) {
  const s = byTime(rows)
  const out: { m: MatchRow; pos: number; prev: MatchRow | null; lossRun: number }[] = []
  for (let i = 0; i < s.length; i++) {
    const p = i > 0 ? s[i - 1] : null
    const fresh = !p || s[i].start_time - (p.start_time + p.match_duration_s) >= SESSION_GAP
    const pos = fresh ? 1 : out[i - 1].pos + 1
    const prev = fresh ? null : p
    // losses in a row right before this game, in the same session
    const lossRun = prev && !won(prev) ? out[i - 1].lossRun + 1 : 0
    out.push({ m: s[i], pos, prev, lossRun })
  }
  return out
}

/** Win rate by how many games into the session. */
export function bySessionGame(rows: MatchRow[]) {
  const pos = new Map(sessions(rows).map((x) => [x.m, x.pos]))
  return count(rows, [{ label: '1st game' }, { label: '2nd game' }, { label: '3rd game' }, { label: '4th or later' }], (m) => Math.min(4, pos.get(m)!) - 1)
}

/** Win rate of the next game in the same session after a win, after a loss and after two or more losses in a row. */
export function afterResult(rows: MatchRow[]) {
  const ss = sessions(rows).filter((x) => x.prev)
  const pick = (f: (x: (typeof ss)[number]) => boolean) => {
    const g = ss.filter(f)
    return { games: g.length, wins: g.filter((x) => won(x.m)).length }
  }
  return [
    { label: 'After a win', ...pick((x) => won(x.prev!)) },
    { label: 'After a loss', ...pick((x) => !won(x.prev!)) },
    { label: 'After 2+ losses in a row', hint: 'the classic tilt check', ...pick((x) => x.lossRun >= 2) },
  ]
}

/** Week by week (newest first): games, wins and rank points gained in ranked games. */
export function weeks(rows: MatchRow[], n = 8, now = Date.now() / 1000) {
  const WEEK = 7 * 86400
  return Array.from({ length: n }, (_, w) => {
    const g = rows.filter((m) => m.start_time > now - (w + 1) * WEEK && m.start_time <= now - w * WEEK)
    const k = g.reduce((a, m) => a + m.player_kills, 0)
    const d = g.reduce((a, m) => a + m.player_deaths, 0)
    const as = g.reduce((a, m) => a + m.player_assists, 0)
    return {
      w,
      games: g.length,
      wins: g.filter(won).length,
      kda: (k + as) / Math.max(1, d),
      rank: g.reduce((a, m) => a + (m.match_mode === 4 ? (m.ranked_delta ?? 0) : 0), 0),
      ranked: g.some((m) => m.match_mode === 4 && m.ranked_delta != null),
    }
  })
}

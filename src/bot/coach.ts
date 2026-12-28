// One match reviewed in words, for the Discord bot's DMs: the Coaching tab's own findings (src/coach.ts), nothing separate.
// Bundled by scripts/bot-coach.mjs into Loungr (server/vendor/lockr-coach.mjs), with ./api.ts in place of ../api.ts.
import { AREAS, areaScore, benchmark, buyTimes, deathReviewFindings, fullMatch, gameScore, grade, highlights, leadFindings, likeThisGame, matchFindings, recentGames, sourceFindings, spanRates, SOURCE_KEYS, type Bench, type Finding } from '../coach'
import { defaultFilters, loadAssets, type Filters } from '../data'

const PEERS: Filters = { ...defaultFilters, window: '30d' } // Oracle+, like the Coaching tab
const VERSUS = 'Oracle+ players'

export interface Line {
  text: string
  tip?: string
}
export interface Review {
  match: number
  hero: { id: number; name: string; icon: string; color: string }
  win: boolean
  ranked: boolean
  minutes: number
  k: number
  d: number
  a: number
  souls: number
  score: { grade: string; percent: number } | null // vs Oracle+ on the hero
  grades: { label: string; grade: string }[]
  good: Line[]
  bad: Line[]
  items: Line[] // bought clearly later or earlier than they do
  usual: string // next to the player's own games on the hero
  site: { coaching: string; build: string }
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
const SITE = 'https://glr-p.github.io/Lockr/'

/** Null while the match's details aren't on the stats site yet. Throws when the site itself can't be reached. */
export async function reviewMatch(matchId: number, accountId: number): Promise<Review | null> {
  const assets = await loadAssets()
  const full = await fullMatch(matchId, accountId, assets).catch((e: Error) => {
    if (/ (400|404)$/.test(e.message)) return null // nobody uploaded it yet
    throw e
  })
  if (!full?.game.snaps.length) return null
  const g = full.game
  const hero = assets.heroById.get(g.hero)
  const me = full.players.find((p) => p.slot === full.slot)
  if (!hero || !me) return null
  const [curve, peers, recent] = await Promise.all([
    benchmark(g.hero, PEERS, assets), // a review without the comparison isn't worth sending: fail, and be tried again later
    buyTimes(g.hero, PEERS, assets).catch(() => null),
    recentGames(accountId, 40, defaultFilters, assets).catch(() => []),
  ])
  const bench: Bench = (h) => (h === g.hero && curve.size >= 3 ? curve : undefined)
  const known = !!bench(g.hero)
  const findings: Finding[] = [
    ...(known ? [...matchFindings(full, bench, VERSUS), ...sourceFindings(spanRates([g], bench, SOURCE_KEYS), VERSUS, 1)] : []),
    ...deathReviewFindings(full.deaths ?? [], 1),
    ...leadFindings(full),
  ]
  const { good, bad } = highlights(findings)
  const line = (f: Finding): Line => ({ text: f.text, tip: f.tip })

  // real items (1,250+) bought 3+ minutes off their average time; only the ones enough of them buy
  const seen = new Set<number>()
  const items = g.buys
    .filter((b) => !seen.has(b.id) && seen.add(b.id) && (assets.itemById.get(b.id)?.cost ?? 0) >= 1250 && (peers?.get(b.id)?.matches ?? 0) >= 50)
    .map((b) => ({ b, gap: b.t - peers!.get(b.id)!.t, peer: peers!.get(b.id)!.t }))
    .filter((x) => x.gap >= 180)
    .sort((a, b) => b.gap - a.gap)
    .slice(0, 2)
    .map(({ b, gap, peer }): Line => ({ text: `${assets.itemById.get(b.id)!.name} at ${clock(b.t)}, ${Math.round(gap / 60)} min later than ${VERSUS} (${clock(peer)}).` }))

  const others = recent.filter((x) => x.hero === g.hero && x.id !== g.id && x.start < g.start)
  const like = likeThisGame(g, others)
  const usual = others.length >= 4 && like.counted >= 3 ? `Closer to your ${like.likeLosses * 2 > like.counted ? 'losses' : 'wins'} than your ${like.likeLosses * 2 > like.counted ? 'wins' : 'losses'} on ${hero.name} (${like.likeLosses * 2 > like.counted ? like.likeLosses : like.counted - like.likeLosses} of ${like.counted} numbers, last ${others.length} games).` : ''

  const score = known ? gameScore(g, bench) : null
  return {
    match: g.id,
    hero: { id: hero.id, name: hero.name, icon: hero.icon, color: hero.color },
    win: g.win,
    ranked: g.ranked,
    minutes: Math.round(g.dur / 60),
    k: me.k,
    d: me.d,
    a: me.a,
    souls: me.souls,
    score: score == null ? null : { grade: grade(score), percent: Math.round(score * 100) },
    grades: known ? AREAS.flatMap((a) => { const v = areaScore([g], bench, a, 1); return v && isFinite(v.v) ? [{ label: a.label, grade: grade(v.v) }] : [] }) : [],
    good: good.map(line),
    bad: bad.map(line),
    items,
    usual,
    site: { coaching: `${SITE}#tab=coach&a=${accountId}&m=${g.id}`, build: `${SITE}#hero=${hero.id}` },
  }
}

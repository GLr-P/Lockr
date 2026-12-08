// Build helper: a suggested build for a hero, stage by stage, tuned to the enemy heroes you pick.
// Each item is scored on its sure win rate, popularity, fair rating (WPA) and how much better it does against the chosen
// enemies than usual; the weights are adjustable.
import { useMemo } from 'react'
import { MIN_SAMPLE, useLoad } from './BuildExplorer'
import { get } from './api'
import { filterParams, type Assets, type Item } from './data'
import { abilityOrders } from './players'
import { baseStats, itemStats, wpaStats, type Scope } from './queries'
import { clock, compact, pct, signedPct, toItemRows, type ItemRow, type RawItemStat } from './stats'
import { AbilityOrders } from './TopPlayers'
import { useWeights, WeightsPanel } from './Weights'

const WEIGHTS = [
  { key: 'winRate', label: 'Win rate', hint: 'Low end of the win rate range minus the hero average: items that surely win more', def: 40 },
  { key: 'popular', label: 'Popularity', hint: 'How many players on this hero buy it', def: 25 },
  { key: 'fair', label: 'Fair rating', hint: 'Win chance added compared to players in the same game state (WPA)', def: 25 },
  { key: 'vs', label: 'Vs your enemies', hint: 'How much better the item does against the picked enemies than usual', def: 50 },
] as const
type Key = (typeof WEIGHTS)[number]['key']

export const MAX_ENEMIES = 6
const STAGES = [
  { name: 'Lane', to: 8 * 60 },
  { name: 'Early', to: 16 * 60 },
  { name: 'Mid game', to: 26 * 60 },
  { name: 'Late game', to: Infinity },
]
const PER_STAGE = 4
const MIN_PICK = 0.05 // main picks need at least this share of the hero's games; rarer items go to "also good"
const stageOf = (s: number) => STAGES.findIndex((st) => s < st.to)
const VS_PRIOR = 150 // matches: how strongly a small vs-enemy sample is pulled to "no difference"

interface Suggestion extends ItemRow {
  item: Item
  wpa: number | null
  vs: number | null // win rate change vs the enemies beyond the item's usual effect
  vsMatches: number
  parts: Record<Key, number>
  score: number
}

interface VsRow extends RawItemStat {
  bucket: number // enemy hero id
}

async function load(scope: Scope, enemies: number[]) {
  const p = filterParams(scope.filters, scope.assets)
  const [base, items, wpa, vs, counters, orders] = await Promise.all([
    baseStats(scope),
    itemStats(scope),
    wpaStats(scope).catch(() => []),
    enemies.length
      ? get<VsRow[]>('/v1/analytics/item-stats', { ...p, hero_id: scope.heroId, bucket: 'enemy_hero', min_matches: 1 })
      : Promise.resolve([] as VsRow[]),
    enemies.length
      ? get<{ hero_id: number; enemy_hero_id: number; wins: number; matches_played: number }[]>('/v1/analytics/hero-counter-stats', { ...p, same_lane_filter: false })
      : Promise.resolve([]),
    abilityOrders(scope).catch(() => []),
  ])
  return { base, items, wpa, vs, counters, orders }
}

export function BuildHelper({ scope, enemies, setEnemies }: { scope: Scope; enemies: number[]; setEnemies: (ids: number[]) => void }) {
  const { assets } = scope
  const hero = assets.heroById.get(scope.heroId)
  const plain = useMemo<Scope>(() => ({ ...scope, have: [], enemy: 0 }), [scope.assets, scope.filters, scope.heroId]) // eslint-disable-line react-hooks/exhaustive-deps
  const data = useLoad(() => load(plain, enemies), [plain, enemies.join(',')])
  const weights = useWeights('lockr:helper-weights', WEIGHTS)

  const suggestions = useMemo(() => {
    if (!data.data) return null
    return suggest(data.data, assets, scope.heroId, enemies, weights.w)
  }, [data.data, assets, scope.heroId, enemies, weights.w])

  const toggleEnemy = (id: number) =>
    setEnemies(enemies.includes(id) ? enemies.filter((e) => e !== id) : enemies.length < MAX_ENEMIES ? [...enemies, id] : enemies)

  return (
    <section className="helper">
      <h2>Build helper{hero && `: ${hero.name}`}</h2>
      <p className="muted small">
        A suggested build from what wins on this hero in the chosen time window and ranks, split by when players buy each item. Pick the
        enemy heroes to tune it to the match.
      </p>

      <div className="enemypick">
        <span className="small">Enemies ({enemies.length}/{MAX_ENEMIES}):</span>
        {assets.heroes
          .filter((h) => h.id !== scope.heroId)
          .map((h) => (
            <button key={h.id} className={enemies.includes(h.id) ? 'mini on' : 'mini'} title={h.name} onClick={() => toggleEnemy(h.id)}>
              <img src={h.icon} alt={h.name} />
            </button>
          ))}
        {enemies.length > 0 && (
          <button className="link small" onClick={() => setEnemies([])}>
            clear
          </button>
        )}
      </div>

      <WeightsPanel defs={WEIGHTS} weights={weights} title="Change what the suggestions favour" />

      {data.error && <p className="error">Couldn't load: {data.error}</p>}
      {!data.data && !data.error && <p className="muted">Working out a build…</p>}
      {suggestions && <Suggestions s={suggestions} enemies={enemies} assets={assets} />}
      {data.data && (
        <>
          <h3>Ability order (most played)</h3>
          <AbilityOrders assets={assets} orders={data.data.orders} limit={2} />
        </>
      )}
    </section>
  )
}

function suggest(d: Awaited<ReturnType<typeof load>>, assets: Assets, heroId: number, enemies: number[], w: Record<Key, number>) {
  const baseWr = d.base.matches ? d.base.wins / d.base.matches : 0.5
  const minMatches = Math.max(MIN_SAMPLE, d.base.matches * 0.005)
  const rows = toItemRows(d.items, d.base.wins, d.base.matches).filter((r) => r.matches >= minMatches && assets.itemById.has(r.itemId))
  const wpa = new Map(d.wpa.map((x) => [x.item_id, x.wpa]))

  // The hero's win rate against each enemy, and each item's record against each enemy.
  const heroVs = new Map(d.counters.filter((c) => c.hero_id === heroId).map((c) => [c.enemy_hero_id, c.matches_played ? c.wins / c.matches_played : baseWr]))
  const vsByItem = new Map<number, VsRow[]>()
  for (const r of d.vs) if (enemies.includes(r.bucket)) vsByItem.set(r.item_id, [...(vsByItem.get(r.item_id) ?? []), r])

  const list = rows.map((r) => {
    let vs: number | null = null
    let vsMatches = 0
    if (enemies.length) {
      let sum = 0
      for (const e of enemies) {
        const row = vsByItem.get(r.itemId)?.find((x) => x.bucket === e)
        if (!row) continue
        // the item's win rate against this enemy, beyond what the hero does vs them and what the item does anyway
        const lift = row.wins / row.matches - (heroVs.get(e) ?? baseWr) - r.delta
        sum += lift * (row.matches / (row.matches + VS_PRIOR))
        vsMatches += row.matches
      }
      vs = sum / enemies.length
    }
    return { ...r, item: assets.itemById.get(r.itemId)!, wpa: wpa.get(r.itemId) ?? null, vs, vsMatches }
  })

  const z = (vals: number[]) => {
    const mean = vals.reduce((a, v) => a + v, 0) / (vals.length || 1)
    const sd = Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / (vals.length || 1)) || 1
    return vals.map((v) => (v - mean) / sd)
  }
  // Items bought late win more just because the game went long, so each item is compared with the items bought in the same
  // stage (their average win rate, weighted by games), not with the hero's overall win rate.
  const stageWr = STAGES.map((_, i) => {
    const inStage = list.filter((r) => stageOf(r.avgBuyS) === i)
    const n = inStage.reduce((a, r) => a + r.matches, 0)
    return n ? inStage.reduce((a, r) => a + r.wins, 0) / n : baseWr
  })
  const zWin = z(list.map((r) => r.ci[0] - stageWr[stageOf(r.avgBuyS)]))
  const zPop = z(list.map((r) => Math.sqrt(r.pickRate)))
  const zFair = z(list.map((r) => r.wpa ?? 0))
  const zVs = z(list.map((r) => r.vs ?? 0))
  const scored: Suggestion[] = list.map((r, i) => {
    const parts = { winRate: zWin[i], popular: zPop[i], fair: r.wpa === null ? 0 : zFair[i], vs: enemies.length ? zVs[i] : 0 }
    const sw = stageWr[stageOf(r.avgBuyS)]
    const significant: -1 | 0 | 1 = r.ci[0] > sw ? 1 : r.ci[1] < sw ? -1 : 0 // against items bought at the same time
    return { ...r, significant, parts, score: (Object.keys(parts) as Key[]).reduce((a, k) => a + (w[k] / 100) * parts[k], 0) }
  })

  const stages = STAGES.map((st, i) => {
    const from = i ? STAGES[i - 1].to : 0
    const inStage = scored.filter((r) => stageOf(r.avgBuyS) === i).sort((a, b) => b.score - a.score)
    const picks = inStage.filter((r) => r.pickRate >= MIN_PICK).slice(0, PER_STAGE)
    return { ...st, from, picks, more: inStage.filter((r) => !picks.includes(r)).slice(0, 5), stageWr: stageWr[i] }
  })
  const counters = enemies.length
    ? scored.filter((r) => r.vs !== null && r.vs > 0.003 && r.pickRate >= 0.03 && r.vsMatches >= 500).sort((a, b) => b.vs! - a.vs!).slice(0, 8)
    : []
  return { baseWr, matches: d.base.matches, stages, counters }
}

function Suggestions({ s, enemies, assets }: { s: ReturnType<typeof suggest>; enemies: number[]; assets: Assets }) {
  if (!s.matches) return <p className="muted">No games for this hero with these filters.</p>
  const souls = (list: Suggestion[]) => list.reduce((a, r) => a + r.item.cost, 0)
  return (
    <>
      <p className="muted small">
        Based on {compact(s.matches)} games, hero win rate {pct(s.baseWr)}. Win rates are compared with other items bought at the same time (late items win more just because the game went long). Hover an item for all its numbers.
      </p>
      <div className="stages">
        {s.stages.map((st) => (
          <div key={st.name} className="stage">
            <h4>
              {st.name} <span className="muted small">{st.to === Infinity ? `${clock(st.from)}+` : `${clock(st.from)}–${clock(st.to)}`}</span>
            </h4>
            {st.picks.length === 0 && <p className="muted small">Nothing with enough games.</p>}
            {st.picks.map((r) => (
              <Pick key={r.itemId} r={r} enemies={enemies.length > 0} />
            ))}
            {st.picks.length > 0 && <p className="muted small">{souls(st.picks).toLocaleString()} souls</p>}
            {st.more.length > 0 && (
              <div className="alts">
                <span className="muted small">Also good: </span>
                {st.more.map((r) => (
                  <img key={r.itemId} src={r.item.icon} alt={r.item.name} title={tip(r)} className={`slot-${r.item.slot}`} />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      {enemies.length > 0 && (
        <>
          <h3>
            Strong against{' '}
            {enemies.map((e) => (
              <img key={e} className="inlinehero" src={assets.heroById.get(e)?.icon} alt={assets.heroById.get(e)?.name} title={assets.heroById.get(e)?.name} />
            ))}
          </h3>
          {s.counters.length === 0 && <p className="muted small">No item stands out against these heroes.</p>}
          <div className="counterlist">
            {s.counters.map((r) => (
              <Pick key={r.itemId} r={r} enemies />
            ))}
          </div>
        </>
      )}
    </>
  )
}

const tip = (r: Suggestion) =>
  `${r.item.name}: win rate ${pct(r.winRate)} (${signedPct(r.delta)} vs hero), bought in ${pct(r.pickRate, 0)} of games at ${clock(r.avgBuyS)}` +
  (r.wpa !== null ? `, fair rating ${r.wpa >= 0 ? '+' : ''}${r.wpa.toFixed(1)}` : '') +
  (r.vs !== null ? `, vs your enemies ${signedPct(r.vs)}% beyond its usual effect` : '') +
  ` · ${compact(r.matches)} games`

function Pick({ r, enemies }: { r: Suggestion; enemies: boolean }) {
  return (
    <div className={`pick slot-${r.item.slot}`} title={tip(r)}>
      <img src={r.item.icon} alt="" />
      <div>
        <div>{r.item.name}</div>
        <div className="small muted">
          <span className={r.significant > 0 ? 'good' : r.significant < 0 ? 'bad' : ''}>{pct(r.winRate)}</span> win · {pct(r.pickRate, 0)} buy ·{' '}
          {clock(r.avgBuyS)}
          {enemies && r.vs !== null && <span className={r.vs > 0.003 ? 'good' : r.vs < -0.003 ? 'bad' : ''}> · vs enemies {signedPct(r.vs)}%</span>}
        </div>
      </div>
    </div>
  )
}

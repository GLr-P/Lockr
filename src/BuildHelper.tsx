// Build helper, the main page. One long page: design your own build, the suggested build, counters for the enemy team,
// power spikes, every item's stats, the in-game builds people win with (pros too) and ability order. Every number comes
// from the chosen data (ranks, pros, top players or you), the chosen playstyle and, by default, games since the hero last changed.
import { useEffect, useMemo, useState } from 'react'
import { Seg, useLoad } from './BuildExplorer'
import { heroSince, type Assets } from './data'
import {
  abilitySeqs,
  authors,
  buildAbilityOrder,
  buildDetails,
  buildUse,
  heroItems,
  itemFlow,
  itemsVsEnemies,
  itemTiming,
  LANGUAGES,
  PHASES,
  type AbilitySeq,
  type BuildUse,
  type Ctx,
  type Flow,
  type PublishedBuild,
  type Source,
  refStats,
} from './helperData'
import { AllItems } from './helper/AllItems'
import { AbilityGrid, ItemsByStage } from './helper/BuildSheet'
import { BuildEditor } from './helper/BuildEditor'
import { buildItems, emptyBuild, fromCode, fromSheet, loadBuild, putItem, saveBuild, type Build } from './helper/build'
import { NextItems } from './helper/Designer'
import { situationalByPhase, spikeRoutes, type Route } from './helper/sheet'
import { styleEffects, suggestFull } from './helper/suggest'
import { buyWindows, fullSample, gameSample, openingFrom, type Game, styleGames, itemsByWorth, itemsStyle, soulClock, STYLE_HINT, STYLE_LABEL, styleAbilities, styleInputs, styleShares, worthInputs, type StyleId } from './helper/engine'
import { clearShared, sharedFor } from './helper/shareBuild'
import { Movers } from './helper/Movers'
import { AbilityIcons, Card, ItemIcon, ItemInfoBox, ItemRowBtn, MIN_GAMES, rate, ScoreBadge, topAbilityOrders, WEIGHTS, type Rated, type RatedSet } from './helper/shared'
import { Spikes } from './helper/Spikes'
import { knownPlayer, loadScene } from './known'
import { leaderboardStatus } from './players'
import { wpaStats } from './queries'
import { clock, compact, pct, signedPct, wilson } from './stats'
import { SCORE_PARTS } from './score'
import { useWeights, WeightsPanel } from './Weights'

export const MAX_ENEMIES = 6
export const SOURCE_LABEL: Record<Source, string> = { ranks: 'players in the chosen ranks', pros: 'known pros', stars: 'the top 25 players on this hero', me: 'your games' }

const SECTIONS = [
  ['build', 'Build'],
  ['suggested', 'By phase'],
  ['changes', 'Since patch'],
  ['counters', 'Counters'],
  ['spikes', 'Power spikes'],
  ['items', 'All items'],
  ['builds', 'Builds to import'],
  ['stages', 'Items by stage'],
] as const

const styleOf = (b: PublishedBuild, assets: Assets) => itemsStyle(b.hero_build.details.mod_categories.flatMap((c) => c.mods.map((m) => m.ability_id)), assets)

export function BuildHelper(props: { assets: Assets; ctx: Ctx; enemies: number[]; setEnemies: (ids: number[]) => void }) {
  const { assets, enemies, setEnemies } = props
  const base = props.ctx
  const hero = assets.heroById.get(base.heroId)!
  const [open, setOpen] = useState(0) // item in the detail panel
  const weights = useWeights('lockr:score-weights2', WEIGHTS)
  const [styleId, setStyleState] = useState<StyleId>(() => (localStorage.getItem('lockr:style') as StyleId) || 'any')
  const setStyle = (s: StyleId) => (localStorage.setItem('lockr:style', s), setStyleState(s))
  const [custom, setCustomState] = useState<Build | null>(() => loadBuild(hero))
  const toBuild = (x: ReturnType<typeof sharedFor>): Build | null => (x?.code ? fromCode(x.code, assets) : x?.sheet ? fromSheet(x.sheet, hero) : null)
  const [shared, setShared] = useState<Build | null>(() => toBuild(sharedFor(base.heroId)))
  useEffect(() => setShared(toBuild(sharedFor(base.heroId))), [base.heroId])
  useEffect(() => setCustomState(loadBuild(hero)), [base.heroId])
  const setCustom = (b: Build | null) => (saveBuild(base.heroId, b), setCustomState(b))

  // whose games, and the soul clock (Oracle+ average souls by minute) that sets the phases and budgets
  const ctx: Ctx = base
  const key = [base.heroId, base.source, JSON.stringify(base.filters)].join('|')
  const [sample, allGames, sampleError] = useSample(ctx, assets, key) // first: the slowest request, and playstyles wait for it
  const all = useLoad(() => heroItems(base), [key])
  const clockQ = useLoad(() => soulClock(assets, base.filters, base.heroId), [base.heroId + JSON.stringify(base.filters)])
  const worth = useLoad(() => itemsByWorth(ctx), [key])
  const flow = useLoad(() => itemFlow(ctx), [key])
  const vs = useLoad(() => (enemies.length ? itemsVsEnemies(ctx) : Promise.resolve(null)), [key, enemies.length > 0])
  const wpa = useLoad(() => (ctx.source === 'ranks' ? wpaStats({ assets, filters: ctx.filters, heroId: ctx.heroId, have: [], enemy: 0 }).catch(() => []) : Promise.resolve([])), [key])
  const abilAll = useLoad(() => abilitySeqs(ctx).catch(() => [] as AbilitySeq[]), [key])
  const timing = useLoad(() => itemTiming(ctx).catch(() => []), [key])

  // playstyles from where each sample game's souls went
  const shares = useMemo(() => styleShares(sample.data ?? [], assets), [sample.data, assets])
  const style: StyleId = styleId !== 'any' && shares.some((x) => x.id === styleId) ? styleId : 'any'
  const styleShare = shares.find((x) => x.id === style)
  const abilData = useMemo(() => (style === 'any' ? abilAll.data : styleAbilities(sample.data ?? [], style, assets)), [style, abilAll.data, sample.data, assets])
  const abil = { data: abilData }

  // pros and Oracle+ on this hero, for the Score (same time window, whatever the data source)
  const ref = useLoad(() => refStats(assets, base.filters, base.heroId).catch(() => null), [base.heroId + JSON.stringify(base.filters)])
  const allIn = useMemo(
    () => (worth.data && clockQ.data && all.data ? worthInputs(worth.data, clockQ.data, all.data.games, all.data.games ? all.data.wins / all.data.games : 0.5) : null),
    [worth.data, clockQ.data, all.data],
  )
  const inputs = useMemo(() => (allIn && clockQ.data ? styleInputs(allIn, sample.data ?? [], style, assets, clockQ.data) : null), [allIn, clockQ.data, sample.data, style, assets])
  const effects = useMemo(() => (allIn && allGames && allGames.length >= 500 ? styleEffects(allGames, style, allIn, assets) : null), [allIn, allGames, style, assets])
  const rated = useMemo(
    () => (inputs ? rate(inputs, assets, enemies, vs.data, style === 'any' ? (wpa.data ?? []) : [], weights.w, ctx.source, ref.data ?? null, effects) : null),
    [inputs, assets, enemies, vs.data, wpa.data, weights.w, ctx.source, ref.data, style, effects],
  )
  // the lane comes before a playstyle is chosen: its opening and paths use every game
  const ratedAll = useMemo(
    () => (style === 'any' ? rated : allIn ? rate(allIn, assets, enemies, vs.data, wpa.data ?? [], weights.w, ctx.source, ref.data ?? null) : null),
    [style, rated, allIn, assets, enemies, vs.data, wpa.data, weights.w, ctx.source, ref.data],
  )
  const soulClockV = clockQ.data ?? null
  // the lane opening and buy-time ranges from the real buy order of this playstyle's games
  const styleG = useMemo(() => styleGames(sample.data ?? [], style, assets), [sample.data, style, assets])
  const opening = useMemo(() => openingFrom(sample.data ?? []), [sample.data])
  const windows = useMemo(() => buyWindows(styleG), [styleG])
  const openIds = useMemo(() => opening.map((p) => p.choices[0].id), [opening])
  const routes = useMemo((): Route[][] => {
    if (!ratedAll || !soulClockV || !openIds.length) return []
    const minN = ctx.source !== 'ranks' ? MIN_GAMES.few : ratedAll.minN
    return (['weapon', 'spirit', 'vitality'] as const).map((sl) => spikeRoutes(sl, openIds, ratedAll, assets, soulClockV, minN))
  }, [ratedAll, soulClockV, openIds, assets, ctx.source])
  const situ = useMemo(() => (rated ? situationalByPhase(rated, assets, new Set()) : null), [rated, assets])
  if (import.meta.env.DEV) (window as unknown as { __lockr: unknown }).__lockr = { rated, effects, inputs, clock: clockQ.data, games: sample.data, assets, style }
  const empty = useMemo(() => emptyBuild(hero), [hero])
  const build = custom ?? empty
  const taken = useMemo(() => new Set(buildItems(build)), [build])
  const inSheet = (id: number) => taken.has(id)
  /** Adds an item to the build: the first main category for its stage (or the last category). */
  const addToSheet = (id: number, phase = rated?.byId.get(id)?.phase ?? 3) => {
    if (inSheet(id) || !build.cats.length) return
    const c = build.cats.find((x) => !x.optional && x.phase === phase) ?? build.cats.find((x) => x.phase === phase) ?? build.cats[build.cats.length - 1]
    setCustom(putItem(build, id, c.key))
  }
  const toggleEnemy = (id: number) =>
    setEnemies(enemies.includes(id) ? enemies.filter((e) => e !== id) : enemies.length < MAX_ENEMIES ? [...enemies, id] : enemies)
  const topOrder = useMemo(() => topAbilityOrders(abil.data ?? []), [abil.data])
  const tierName = (t: number) => assets.ranks.find((r) => r.tier === t)?.name ?? ''
  const { minTier: lo, maxTier: hi } = ctx.filters
  const rankGames = lo === 0 && hi === 11 ? 'games of all ranks' : hi === 11 ? `${tierName(lo)}+ games` : lo === hi ? `${tierName(lo)} games` : `${tierName(lo)} to ${tierName(hi)} games`
  const ready = !!allGames && !!allIn && !!clockQ.data && (!enemies.length || !!vs.data || !!vs.error)
  const suggest = () =>
    allGames && clockQ.data
      ? suggestFull({
          assets,
          hero,
          clock: clockQ.data,
          games: allGames,
          agg: allIn,
          style,
          source: ctx.source === 'ranks' ? rankGames : `games of ${SOURCE_LABEL[ctx.source]}`,
          counters: rated?.counters.map((r) => ({
            id: r.item.id,
            vs: [...r.vsEach].filter(([, v]) => v > 0.005).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([e]) => assets.heroById.get(e)?.name ?? ''),
          })),
        })
      : null
  const vsLoading = enemies.length > 0 && !vs.data && !vs.error
  const onOpen = setOpen

  const b = flow.data?.baseline
  const since = heroSince(assets, hero.id)
  const change = assets.heroChanges.get(hero.id)
  return (
    <section className="helper">
      <nav className="sectionnav">
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} onClick={(e) => (e.preventDefault(), document.getElementById(`sec-${id}`)?.scrollIntoView({ behavior: 'smooth' }))}>
            {label}
          </a>
        ))}
      </nav>

      {change && <HeroChangeNote change={change} heroName={hero.name} usingSince={ctx.filters.window === 'hero' && since.why === 'hero'} />}

      <div className="stylepick">
        <span className="dplabel">Playstyle</span>
        <Seg
          value={style}
          onChange={setStyle}
          options={[['any', 'Any'] as [StyleId, string], ...shares.map((o) => [o.id, `${STYLE_LABEL[o.id]} ${pct(o.share, 0)}`] as [StyleId, string])]}
        />
        <span className="muted small">
          {sampleError
            ? `Couldn't read recent games: ${sampleError}. Reload the page then.`
            : !sample.data
            ? 'Reading recent games for the playstyles…'
            : style === 'any'
              ? `All games. Playstyles come from where each of ${sample.data.length} recent games' souls went, not from one key item.`
              : `${STYLE_HINT[style]} ${styleShare ? `${styleShare.games} of ${sample.data.length} recent games, ${pct(styleShare.wr)} win.` : ''} Item numbers are from these games, blended with all games for items seen only a few times.`}
        </span>
      </div>

      {flow.error && <p className="error">Couldn't load: {flow.error}</p>}
      {!flow.data && !flow.error && <p className="muted">Reading games from {SOURCE_LABEL[ctx.source]}…{ctx.source === 'stars' ? " Finding the top players first can take up to a minute when Valve's leaderboards are slow." : ''}</p>}
      {flow.data && ctx.source === 'stars' && leaderboardStatus.failed && (
        <p className="muted small">Valve's leaderboards didn't load just now, so the top players were picked from game stats only (no leaderboard places).</p>
      )}
      {b && b.matches === 0 && (
        <p className="warn small">
          No games in this data.{' '}
          {false ? (
            <button className="link" onClick={() => setStyle('any')}>Show all playstyles</button>
          ) : (
            'Try a longer time window or wider data.'
          )}
        </p>
      )}
      {b && b.matches > 0 && (
        <div className="cards">
          <Card label="Games" value={compact(b.matches)} sub={`${compact(b.players)} players · ${SOURCE_LABEL[ctx.source]}`} />
          <Card label="Win rate" value={pct(b.wins / b.matches)} sub={hero.name + (style !== 'any' && styleShare ? ` · ${STYLE_LABEL[style].toLowerCase()} ${pct(styleShare.wr)}` : '')} />
          <Card label="KDA" value={((b.total_kills + b.total_assists) / Math.max(1, b.total_deaths)).toFixed(2)} />
          <Card label="Game length" value={clock(b.avg_duration_s)} sub={`${compact(b.avg_net_worth)} souls at the end`} />
        </div>
      )}
      {b && b.matches > 0 && b.matches < 300 && (
        <p className="warn small">Only {b.matches} games: popularity is a good guide here, win rates are rough. A longer time window or wider data gives more.</p>
      )}

      <div className="enemypick">
        <span className="small muted">Enemy team:</span>
        {assets.heroes
          .filter((h) => h.id !== ctx.heroId)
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

      {shared && (
        <div className="sharedbar">
          <span>
            <b>Someone shared a {hero.name} build with you</b>{' '}
            <span className="muted small">
              ({buildItems(shared).length} items, {shared.cats.length} categories)
            </span>
          </span>
          <button onClick={() => (setCustom(shared), setShared(null), clearShared(), document.getElementById('sec-build')?.scrollIntoView({ behavior: 'smooth' }))}>
            Use it{custom ? ' (replaces yours)' : ''}
          </button>
          <button className="link" onClick={() => (setShared(null), clearShared())}>
            dismiss
          </button>
        </div>
      )}

      <Section id="build" title="Your build" sub="The whole build in the order of the game, like the in-game build page: lane, power spike, mid and late core, optional and situational items, ability order.">
        <BuildEditor
          assets={assets}
          hero={hero}
          rated={rated}
          clock={soulClockV}
          build={build}
          saved={!!custom}
          setBuild={setCustom}
          suggest={suggest}
          ready={ready}
          failed={sampleError || all.error || worth.error || clockQ.error || ''}
          opening={opening}
          routes={routes}
          windows={windows}
          situ={situ}
          few={ctx.source !== 'ranks'}
          abilityChoices={topOrder[0]?.max ?? []}
          commonAbilities={topOrder[0]?.seq ?? []}
          endSouls={b?.avg_net_worth ?? 0}
          onOpen={onOpen}
        />
        <h3 className="sheeth">Most played ability orders</h3>
        {abil.data ? <AbilityGrid assets={assets} orders={topOrder} baseWr={rated?.baseWr ?? 0.5} /> : <p className="muted small">Loading…</p>}
        <h3 className="sheeth">Best next items for this build</h3>
        <NextItems assets={assets} ctx={ctx} build={build.cats.filter((c) => !c.optional).flatMap((c) => c.items.map((i) => i.id))} rated={rated} onAdd={(id) => addToSheet(id)} onOpen={onOpen} />
      </Section>

      <Section id="suggested" title="Best items by phase" sub="The top items for each phase of the game, with the other good options.">
        {rated ? (
          <Suggested
            rated={rated}
            assets={assets}
            heroName={hero.name}
            ctx={ctx}
            enemies={enemies}
            abilities={abil.data}
            weights={<WeightsPanel defs={WEIGHTS} weights={weights} title="Change how the Score is weighted" />}
            onOpen={onOpen}
            vsLoading={vsLoading}
          />
        ) : (
          <p className="muted small">Loading…</p>
        )}
      </Section>

      <Section id="changes" title="Since the patch" sub="What got better or worse on this hero after its last change, and what players switched to.">
        <Movers assets={assets} filters={ctx.filters} heroId={ctx.heroId} onOpen={onOpen} />
      </Section>

      <Section id="counters" title="Counter items" sub="Items that do better than usual against the enemy heroes you pick above.">
        {enemies.length === 0 && <p className="muted small">Pick enemy heroes above to see what counters them.</p>}
        {rated && enemies.length > 0 && <Counters rated={rated} assets={assets} enemies={enemies} vsLoading={vsLoading} onOpen={onOpen} />}
      </Section>

      <Section id="spikes" title="Power spikes and timing" sub="When each core item pays off, and the soul investment bonuses.">
        {rated ? <Spikes assets={assets} ctx={ctx} hero={hero} rated={rated} timing={timing.data} onOpen={onOpen} /> : <p className="muted small">Loading…</p>}
      </Section>

      <Section id="items" title="Every item on this hero" sub="Sort and filter: meta picks, off-meta gems, traps, support, utility, slot and phase.">
        <AllItems assets={assets} ctx={ctx} rated={rated} onOpen={onOpen} />
      </Section>

      <Section
        id="builds"
        title="Builds to import"
        sub={ctx.source === 'pros' ? 'In-game builds the pros played.' : 'In-game builds people actually play and win with. Pick “Pros” at the top for builds the pros play.'}
      >
        <PlayerBuilds assets={assets} ctx={base} rated={rated} baseWr={b ? b.wins / b.matches : 0.5} onOpen={onOpen} style={style} />
      </Section>


      <Section id="stages" title="Every item by game stage" sub="All shop items in the stage players buy them on this hero, best rated first. + adds one to your build as an option.">
        <ItemsByStage assets={assets} rated={rated} taken={taken} onOpen={onOpen} onAdd={addToSheet} />
      </Section>

      {open > 0 && rated && flow.data && (
        <ItemPanel
          itemId={open}
          heroId={ctx.heroId}
          rated={rated}
          flow={flow.data}
          assets={assets}
          onClose={() => setOpen(0)}
          onOpen={setOpen}
          inBuild={inSheet(open)}
          onAdd={() => addToSheet(open)}
        />
      )}
    </section>
  )
}

/** The hero's recent games: the first page as soon as it's in, then all pages together. */
function useSample(ctx: Ctx, assets: Assets, key: string): [{ data: Game[] | null }, Game[] | null, string] {
  const [s, setS] = useState<{ key: string; some: Game[] | null; full: Game[] | null; error?: string }>({ key: '', some: null, full: null })
  useEffect(() => {
    let live = true
    const load = async () => {
      const all = fullSample(ctx, assets)
      all.catch(() => {}) // handled below
      const first = await gameSample(ctx, assets).catch(() => null)
      if (live && first) setS((s) => (s.key === key && s.full ? s : { key, some: first, full: null }))
      try {
        const full = await all
        if (live) setS({ key, some: full, full })
      } catch (e) {
        if (live) setS({ key, some: [], full: null, error: (e as Error).message })
      }
    }
    void load()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  // data of the hero picked before never shows under the new one
  const mine = s.key === key
  return [{ data: mine ? s.some : null }, mine ? s.full : null, (mine && s.error) || '']
}

/** Starts loading a hero's playstyles before it's clicked (while the pointer rests on its picture). Only the small first
 *  page: the stats site limits how much a connection can read an hour. */
export function prefetchHero(ctx: Ctx) {
  void gameSample(ctx, ctx.assets).catch(() => {})
}

function Section({ id, title, sub, children }: { id: string; title: string; sub: string; children: React.ReactNode }) {
  return (
    <section id={`sec-${id}`} className="hsection">
      <h2>{title}</h2>
      <p className="muted small">{sub}</p>
      {children}
    </section>
  )
}

function HeroChangeNote({ change, heroName, usingSince }: { change: { t: number; title: string; link: string; lines: string[] }; heroName: string; usingSince: boolean }) {
  const [all, setAll] = useState(false)
  const days = Math.round((Date.now() / 1000 - change.t) / 86400)
  const lines = all ? change.lines : change.lines.slice(0, 4)
  return (
    <div className="heronote">
      <div>
        <b>
          {heroName} last changed {days <= 0 ? 'today' : `${days} days ago`}
        </b>{' '}
        <a className="small" href={change.link} target="_blank" rel="noreferrer">
          {change.title}
        </a>
        <span className="small muted">{usingSince ? ' · all stats below are from games since then' : ''}</span>
      </div>
      <ul className="plain small">
        {lines.map((l, i) => (
          <li key={i}>{l.replace(new RegExp(`^${heroName}:\\s*`, 'i'), '')}</li>
        ))}
      </ul>
      {change.lines.length > 4 && (
        <button className="link small" onClick={() => setAll(!all)}>
          {all ? 'show less' : `show all ${change.lines.length} changes`}
        </button>
      )}
    </div>
  )
}

function Counters({ rated, assets, enemies, vsLoading, onOpen }: { rated: RatedSet; assets: Assets; enemies: number[]; vsLoading: boolean; onOpen: (id: number) => void }) {
  return (
    <>
        <div className="panel">
          <h3>
            Against this enemy team{' '}
            {enemies.map((e) => (
              <img key={e} className="inlinehero" src={assets.heroById.get(e)?.icon} alt="" title={assets.heroById.get(e)?.name} />
            ))}
          </h3>
          {vsLoading && <p className="muted small">Loading matchups…</p>}
          {!vsLoading && rated.counters.length === 0 && <p className="muted small">No item does clearly better than usual against these heroes.</p>}
          <div className="counterlist">
            {rated.counters.map((r) => (
              <ItemRowBtn key={r.item.id} r={r} onOpen={onOpen} showVs />
            ))}
          </div>
        </div>

      {enemies.length > 1 && !vsLoading && (
        <div className="vsgrid">
          {enemies.map((e) => {
            const best = rated.items
              .filter((r) => (r.vsEach.get(e) ?? 0) > 0.005 && r.pick >= 0.03)
              .sort((a, b) => b.vsEach.get(e)! - a.vsEach.get(e)!)
              .slice(0, 4)
            const h = assets.heroById.get(e)
            return (
              <div key={e} className="vscol">
                <span className="small">
                  <img className="inlinehero" src={h?.icon} alt="" /> vs {h?.name}
                </span>
                <div>
                  {best.length ? best.map((r) => <ItemIcon key={r.item.id} r={r} onOpen={onOpen} />) : <span className="muted small">nothing stands out</span>}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}

/* ---------- suggested build ---------- */

function Suggested(props: {
  rated: RatedSet
  assets: Assets
  heroName: string
  ctx: Ctx
  enemies: number[]
  abilities: AbilitySeq[] | null
  weights: React.ReactNode
  onOpen: (id: number) => void
  vsLoading: boolean
}) {
  const { rated, assets, heroName, ctx, enemies, abilities, weights, onOpen } = props
  const [copied, setCopied] = useState(false)
  const topOrder = useMemo(() => topAbilityOrders(abilities ?? []), [abilities])

  const asText = () => {
    const lines = [`${heroName} build from ${SOURCE_LABEL[ctx.source]} (Lockr)`]
    for (const p of rated.phases) if (p.core.length) lines.push(`${p.name}: ${p.core.map((r) => r.item.name).join(' > ')}`)
    if (rated.counters.length) lines.push(`Vs the enemy team: ${rated.counters.slice(0, 4).map((r) => r.item.name).join(', ')}`)
    if (topOrder[0]) lines.push(`Max order: ${topOrder[0].max.map((id) => assets.abilityById.get(id)?.name ?? '?').join(' > ')}`)
    lines.push(location.href)
    return lines.join('\n')
  }
  const total = rated.phases.reduce((a, p) => a + p.core.reduce((s, r) => s + r.item.cost, 0), 0)

  return (
    <>
      <div className="suggesthead">
        <p className="muted small">
          Core items per phase in the order players buy them, picked by win rate against other items bought at the same time and
          popularity. Click any item for details. {compact(total)} souls in total.
        </p>
        <button onClick={() => navigator.clipboard.writeText(asText()).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
          {copied ? 'Copied' : 'Copy build'}
        </button>
      </div>
      {weights}

      <div className="phases">
        {rated.phases.map((p, i) => (
          <div key={p.name} className="phase">
            <div className="phasehead">
              <span className="phasenum">{i + 1}</span>
              <div>
                <b>{p.name}</b>
                <small className="muted">
                  {p.range} · {p.core.reduce((a, r) => a + r.item.cost, 0).toLocaleString()} souls
                </small>
              </div>
            </div>
            {p.core.length === 0 && <p className="muted small">Not enough games.</p>}
            <ol className="corelist">
              {p.core.map((r) => (
                <li key={r.item.id}>
                  <ItemRowBtn r={r} onOpen={onOpen} showVs={enemies.length > 0} />
                </li>
              ))}
            </ol>
            {p.options.length > 0 && (
              <div className="options">
                <span className="muted small">Options</span>
                <div>
                  {p.options.map((r) => (
                    <ItemIcon key={r.item.id} r={r} onOpen={onOpen} />
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

    </>
  )
}

/* ---------- player-made builds ---------- */

type BuildSort = 'used' | 'winrate' | 'players'

function PlayerBuilds({ assets, ctx, rated, baseWr, onOpen, style }: { assets: Assets; ctx: Ctx; rated: RatedSet | null; baseWr: number; onOpen: (id: number) => void; style: StyleId }) {
  const [sort, setSort] = useState<BuildSort>('used')
  const [english, setEnglish] = useState(() => localStorage.getItem('lockr:builds-english') === '1')
  const key = [ctx.heroId, ctx.source, JSON.stringify(ctx.filters)].join('|')
  const use = useLoad(() => buildUse(ctx), [key])

  const ranked = useMemo(() => {
    if (!use.data?.length) return []
    const minN = Math.max(...use.data.map((b) => b.matches)) * 0.02
    const val = (b: BuildUse) => (sort === 'used' ? b.matches : sort === 'players' ? b.players : b.matches >= minN ? wilson(b.wins, b.matches)[0] : -1)
    return [...use.data].sort((a, b) => val(b) - val(a)).slice(0, 60) // extra, since out-of-date builds are dropped below
  }, [use.data, sort])

  const details = useLoad(async () => {
    const list = await Promise.all(ranked.map((b) => buildDetails(b.hero_build_id)))
    const found = list.filter((b): b is PublishedBuild => !!b)
    const [profiles] = await Promise.all([authors(found.map((b) => b.hero_build.author_account_id)), loadScene()])
    return { byId: new Map(found.map((b) => [b.hero_build.hero_build_id, b])), profiles }
  }, [ranked.map((b) => b.hero_build_id).join(',')])

  // only builds updated since the hero last changed (or the last big update): older ones are out of date
  const since = heroSince(assets, ctx.heroId)
  const current = (d: PublishedBuild) => d.hero_build.last_updated_timestamp >= since.t
  const outdated = ranked.filter((b) => {
    const d = details.data?.byId.get(b.hero_build_id)
    return d && !current(d)
  }).length
  const usable = ranked.filter((b) => {
    const d = details.data?.byId.get(b.hero_build_id)
    return d && current(d) && (!english || d.hero_build.language === 0)
  })
  const ofStyle = usable.filter((b) => style === 'any' || styleOf(details.data!.byId.get(b.hero_build_id)!, assets) === style)
  const noneOfStyle = style !== 'any' && ofStyle.length === 0 && usable.length > 0
  const shown = (noneOfStyle ? usable : ofStyle).slice(0, 10)

  return (
    <>
      <div className="toolbar">
        <Seg
          value={sort}
          onChange={setSort}
          options={[
            ['used', 'Most used'],
            ['winrate', 'Best win rate'],
            ['players', 'Most players'],
          ]}
        />
        <label className="check inline">
          <input
            type="checkbox"
            checked={english}
            onChange={(e) => (setEnglish(e.target.checked), localStorage.setItem('lockr:builds-english', e.target.checked ? '1' : '0'))}
          />{' '}
          English only
        </label>
      </div>
      <p className="muted small">
        {style !== 'any' && (noneOfStyle ? `None of the most played builds is mainly ${STYLE_LABEL[style].toLowerCase()}, so all are shown. ` : `Only ${STYLE_LABEL[style].toLowerCase()} builds. `)}Builds from the in-game build browser, ranked by how {SOURCE_LABEL[ctx.source]} actually played them (the build picked at the
        start of each game). Dots: green = item wins more than others bought at that time, red = less. To use one, open Builds in game
        and search its name.
      </p>
      {details.data && outdated > 0 && (
        <p className="muted small">
          {outdated} older build{outdated > 1 ? 's' : ''} hidden: not updated since {since.why === 'hero' ? 'this hero last changed' : 'the last big update'} ({new Date(since.t * 1000).toLocaleDateString()}).
        </p>
      )}
      {use.error && <p className="error">Couldn't load builds: {use.error}</p>}
      {(!use.data || (!details.data && !details.error)) && !use.error && <p className="muted">Loading builds…</p>}
      {use.data && details.data && shown.length === 0 && <p className="muted">No builds with enough games. Try a longer time window or wider data.</p>}
      <div className="buildlist">
        {details.data &&
          shown.map((b, i) => (
            <BuildCard
              key={b.hero_build_id}
              rank={i + 1}
              use={b}
              build={details.data!.byId.get(b.hero_build_id)!}
              profiles={details.data!.profiles}
              assets={assets}
              rated={rated}
              baseWr={baseWr}
              onOpen={onOpen}
            />
          ))}
      </div>
    </>
  )
}

function BuildCard(props: {
  rank: number
  use: BuildUse
  build: PublishedBuild
  profiles: Map<number, { personaname: string; avatar: string }>
  assets: Assets
  rated: RatedSet | null
  baseWr: number
  onOpen: (id: number) => void
}) {
  const { rank, use, build, profiles, assets, rated, baseWr, onOpen } = props
  const [all, setAll] = useState(rank === 1)
  const [copied, setCopied] = useState(false)
  const hb = build.hero_build
  const wr = use.wins / use.matches
  const [lo, hi] = wilson(use.wins, use.matches)
  const style = styleOf(build, assets)
  const author = profiles.get(hb.author_account_id)
  const known = knownPlayer(hb.author_account_id, author?.personaname)
  const order = buildAbilityOrder(build)
  const cats = hb.details.mod_categories.filter((c) => c.mods.some((m) => assets.itemById.has(m.ability_id)))
  const shownCats = all ? cats : cats.slice(0, 3)
  const days = Math.round((Date.now() / 1000 - hb.last_updated_timestamp) / 86400)

  return (
    <article className="buildcard">
      <header>
        <span className="buildrank">#{rank}</span>
        <div className="buildtitle">
          <b>
            {hb.name || 'Untitled build'} <span className="styletag">{STYLE_LABEL[style]}</span>
          </b>
          <small className="muted">
            by {author?.personaname ?? `player ${hb.author_account_id}`}
            {known && (
              <span className="known">
                {' '}
                ({known.name}
                {known.kind === 'pro' ? ', pro' : ''})
              </span>
            )}{' '}
            · updated {days <= 0 ? 'today' : `${days} days ago`} · v{hb.version}
            {hb.language !== 0 && ` · ${LANGUAGES[hb.language] ?? 'other language'}`}
          </small>
        </div>
        <div className="buildstats">
          <div>
            <b className={lo > baseWr ? 'good' : hi < baseWr ? 'bad' : ''}>{pct(wr)}</b>
            <small>win</small>
          </div>
          <div>
            <b>{compact(use.matches)}</b>
            <small>games</small>
          </div>
          <div>
            <b>{compact(use.players)}</b>
            <small>players</small>
          </div>
        </div>
      </header>
      <div className="buildbody">
        {shownCats.map((c, i) => (
          <div key={i} className="buildcat">
            <div className="catname" title={c.description ?? ''}>
              {sectionName(c.name)}
              {c.optional && <small className="muted"> optional</small>}
            </div>
            <div className="caticons">
              {c.mods
                .filter((m) => assets.itemById.has(m.ability_id))
                .map((m, j) => {
                  const it = assets.itemById.get(m.ability_id)!
                  const r = rated?.byId.get(it.id)
                  return r ? (
                    <ItemIcon key={j} r={r} onOpen={onOpen} dot />
                  ) : (
                    <span key={j} className={`itemicon slot-${it.slot}`} title={`${it.name}${m.annotation ? `: ${m.annotation}` : ''}`}>
                      <img src={it.icon} alt={it.name} />
                    </span>
                  )
                })}
            </div>
          </div>
        ))}
        {cats.length > 3 && (
          <button className="link small" onClick={() => setAll(!all)}>
            {all ? 'show less' : `show all ${cats.length} sections`}
          </button>
        )}
      </div>
      <footer>
        {order.max.length > 0 && (
          <span className="small">
            <span className="muted">Max order </span>
            <AbilityIcons assets={assets} ids={order.max} />
          </span>
        )}
        <span className="small muted">
          ID {hb.hero_build_id}{' '}
          <button className="link" onClick={() => navigator.clipboard.writeText(hb.name).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
            {copied ? 'name copied' : 'copy name'}
          </button>
        </span>
      </footer>
    </article>
  )
}

/* ---------- item detail panel ---------- */

function ItemPanel(props: {
  itemId: number
  heroId: number
  rated: RatedSet
  flow: Flow
  assets: Assets
  onClose: () => void
  onOpen: (id: number) => void
  inBuild: boolean
  onAdd: () => void
}) {
  const { itemId, heroId, rated, flow, assets, onClose, onOpen, inBuild, onAdd } = props
  const r = rated.byId.get(itemId)
  const it = assets.itemById.get(itemId)
  if (!it) return null
  const out = flow.edges.filter((e) => e.from_item_id === itemId && assets.itemById.has(e.to_item_id))
  const into = flow.edges.filter((e) => e.to_item_id === itemId && assets.itemById.has(e.from_item_id))
  const sumBy = (list: typeof out, k: 'to_item_id' | 'from_item_id') => {
    const m = new Map<number, { wins: number; matches: number }>()
    for (const e of list) {
      const x = m.get(e[k]) ?? { wins: 0, matches: 0 }
      x.wins += e.wins
      x.matches += e.matches
      m.set(e[k], x)
    }
    return [...m].sort((a, b) => b[1].matches - a[1].matches).slice(0, 6)
  }
  const next = sumBy(out, 'to_item_id')
  const before = sumBy(into, 'from_item_id')
  const nOut = out.reduce((a, e) => a + e.matches, 0)
  const nIn = into.reduce((a, e) => a + e.matches, 0)

  return (
    <aside className="itempanel">
      <button className="close" onClick={onClose} title="Close">
        ×
      </button>
      <div className={`ipanelhead slot-${it.slot}`}>
        <img src={it.icon} alt="" />
        <div>
          <b>{it.name}</b>
          <small className="muted">
            {it.cost.toLocaleString()} souls · tier {it.tier} · {it.slot}
          </small>
        </div>
      </div>
      <ItemInfoBox item={it} />
      <button className="addbuild" onClick={onAdd} disabled={inBuild}>
        {inBuild ? 'In your build' : '+ Add to my build'}
      </button>
      {!r && <p className="muted small">Too few games with this item in the chosen data.</p>}
      {r && (
        <>
          <ScoreBreakdown r={r} />
          <div className="cards small3">
            <Card label="Win rate" value={pct(r.wins / r.matches)} sub={`${signedPct(r.lift)}% vs ${PHASES[r.phase].name.toLowerCase()} items`} />
            <Card label="Bought by" value={pct(r.pick, 0)} sub={`mostly in ${PHASES[r.phase].name.toLowerCase()}`} />
            <Card label="Souls at buy" value={compact(r.soulsAtBuy)} sub={`${compact(r.matches)} games`} />
          </div>
          {r.vs !== null && (
            <p className="small">
              Against your enemy team: <span className={r.vs > 0.003 ? 'good' : r.vs < -0.003 ? 'bad' : ''}>{signedPct(r.vs)}%</span> beyond its usual effect.
            </p>
          )}
          {r.wpa !== null && (
            <p className="small muted">
              Fair rating (win chance added in the same game state): {r.wpa >= 0 ? '+' : ''}
              {r.wpa.toFixed(1)}
            </p>
          )}
          <h4>When it’s bought</h4>
          <div className="phasebars">
            {PHASES.map((ph, c) => {
              const x = r.byPhase.find((b) => b.phase === c)
              return (
                <div key={c} className="pbar">
                  <span className="small">{ph.name}</span>
                  <span className="track">
                    <span className="fill" style={{ width: `${Math.min(100, (x?.pick ?? 0) * 100)}%` }} />
                  </span>
                  <span className="small">{x ? `${pct(x.pick, 0)} · ${pct(x.wr, 0)} win` : '–'}</span>
                </div>
              )
            })}
          </div>
        </>
      )}
      {next.length > 0 && (
        <>
          <h4>Bought next</h4>
          <MiniList list={next} total={nOut} assets={assets} onOpen={onOpen} rated={rated} />
        </>
      )}
      {before.length > 0 && (
        <>
          <h4>Bought before</h4>
          <MiniList list={before} total={nIn} assets={assets} onOpen={onOpen} rated={rated} />
        </>
      )}
      <p className="small">
        <a href={`#tab=builds&hero=${heroId}&have=${itemId}`}>What wins with it (Item stats)</a>
      </p>
    </aside>
  )
}

function MiniList(props: { list: [number, { wins: number; matches: number }][]; total: number; assets: Assets; onOpen: (id: number) => void; rated: RatedSet }) {
  const { list, total, assets, onOpen, rated } = props
  return (
    <div className="minilist">
      {list.map(([id, x]) => {
        const it = assets.itemById.get(id)!
        return (
          <button key={id} className={`itemrow slot-${it.slot}`} onClick={() => rated.byId.has(id) && onOpen(id)}>
            <img src={it.icon} alt="" />
            <span className="itemname">
              {it.name}
              <small className="muted">
                {pct(x.matches / (total || 1), 0)} · {pct(x.wins / x.matches, 0)} win
              </small>
            </span>
          </button>
        )
      })}
    </div>
  )
}


/** What the Score is made of: each statistic as better or worse than the other items here. */
function ScoreBreakdown({ r }: { r: Rated }) {
  return (
    <div className="scorebox">
      <div>
        <ScoreBadge points={r.points} /> <b>Score {r.points}/100</b> <span className="muted small">· 50 = average item on this hero here</span>
      </div>
      {SCORE_PARTS.filter((p) => r.parts[p.key] !== undefined).map((p) => {
        const z = r.parts[p.key]!
        return (
          <div key={p.key} className="scorepart small" title={p.hint}>
            <span>{p.label}</span>
            <span className="scorebar">
              <span className={z >= 0 ? 'pos' : 'neg'} style={{ width: `${Math.min(50, (Math.abs(z) / 3) * 50)}%`, [z >= 0 ? 'left' : 'right']: '50%' }} />
            </span>
            <span className={z > 0.3 ? 'good' : z < -0.3 ? 'bad' : 'muted'}>{z > 0.3 ? 'better' : z < -0.3 ? 'worse' : 'average'}</span>
          </div>
        )
      })}
    </div>
  )
}

/** Build sections named with the game's own text keys (e.g. "#Citadel_HeroBuilds_EarlyGame") shown as plain words. */
function sectionName(name: string | null | undefined): string {
  if (!name) return 'Items'
  const m = name.match(/^#Citadel_HeroBuilds_(\w+)$/)
  if (!m) return name
  const known: Record<string, string> = { EarlyGame: 'Early game', MidGame: 'Mid game', LateGame: 'Late game', Situational: 'Situational', Core: 'Core' }
  return known[m[1]] ?? m[1].replace(/([a-z])([A-Z])/g, '$1 $2')
}

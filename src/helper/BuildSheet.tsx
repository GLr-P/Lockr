// The build sheet: the whole build step by step, laid out like Deadlock's in-game build page. Each part of the game has a
// main build (bought in order, counted for souls, investment and spikes) and options to mix in. Starts as the suggested
// build; everything can be edited: any item added anywhere, items moved between parts, parts renamed, added or removed
// (saved per hero).
import { useMemo, useState } from 'react'
import type { Assets, Hero, Item } from '../data'
import type { Ctx } from '../helperData'
import { compact, pct } from '../stats'
import { NextItems, SLOT_INFO } from './Designer'
import { nextPaths, ownership, paid, situational, situWhy, SLOTS, SPIKE_AT, type Clock, type Group, type SheetSteps, type SituPick, type SpikePlan, type Route } from './sheet'
import type { BuyWindow, OpeningPick } from './engine'
import { shareLink } from './shareBuild'
import { itemDesc, ScoreBadge, tip, type Rated, type RatedSet } from './shared'

export interface SheetPart {
  id: string
  name: string
  main: number[] // bought in this order
  options: number[] // to mix in
  situ?: number[] // situational answers for this stage
}
export interface Sheet {
  parts: SheetPart[]
}
export type Where = 'main' | 'options' | 'situ'

// the built-in parts; custom parts (id "c…") cover the whole game
const META: Record<string, { range: string; phases: number[]; hint: string }> = {
  lane: { range: '0–12 min', phases: [0], hint: 'The best lane items you can afford by 12 minutes. Items that later upgrade into your core cost nothing extra.' },
  early: { range: '12–20 min', phases: [1], hint: 'Finish the power spike first, then the best items you can afford by 20 minutes.' },
  mid: { range: '20–26 min', phases: [2], hint: 'The best mid-game items for the souls you have by 26 minutes.' },
  late: { range: '26 min+', phases: [3], hint: 'The big items that win long games, up to a full 12 slots.' },
  extra: { range: 'any time', phases: [0, 1, 2, 3], hint: 'Situational picks: counters and answers you buy when the game calls for it.' },
}
const meta = (id: string) => META[id] ?? { range: 'your own section', phases: [0, 1, 2, 3], hint: '' }
export const PHASE_PART = ['lane', 'early', 'mid', 'late'] // where an item of each phase goes
const OPTIONS_PER_PART = 4

/** The suggested sheet: auto build as the main items, the next best items of each part as options. */
export function suggestedSheet(steps: SheetSteps, rated: RatedSet, situ: SituPick[][]): Sheet {
  const used = new Set([...steps.lane, ...steps.early, ...steps.mid, ...steps.late, ...situ.flat().map((x) => x.id)])
  const opts = (phases: number[]) => {
    const out = rated.items
      .filter((r) => phases.includes(r.phase) && !used.has(r.item.id) && r.matches >= 40) // enough games to trust
      .sort((a, b) => b.score - a.score)
      .slice(0, OPTIONS_PER_PART)
      .map((r) => r.item.id)
    out.forEach((id) => used.add(id))
    return out
  }
  return {
    parts: [
      { id: 'lane', name: 'Lane', main: steps.lane, options: opts([0]), situ: situ[0].map((x) => x.id) },
      { id: 'early', name: 'Early game', main: steps.early, options: opts([1]), situ: situ[1].map((x) => x.id) },
      { id: 'mid', name: 'Mid game', main: steps.mid, options: opts([2]), situ: situ[2].map((x) => x.id) },
      { id: 'late', name: 'Late game', main: steps.late, options: opts([3]), situ: situ[3].map((x) => x.id) },
      { id: 'extra', name: 'Situational', main: [], options: [] },
    ],
  }
}

export const sheetKey = (heroId: number) => `lockr:sheet:${heroId}`
export function loadSheet(heroId: number): Sheet | null {
  try {
    const s = JSON.parse(localStorage.getItem(sheetKey(heroId)) ?? 'null')
    if (s && Array.isArray(s.parts)) return s as Sheet
    // saved by v0.4.0: four lists, no options
    if (s && Array.isArray(s.lane))
      return {
        parts: [
          { id: 'lane', name: 'Lane', main: s.lane, options: [] },
          { id: 'mid', name: 'Mid-game core', main: s.mid ?? [], options: [] },
          { id: 'late', name: 'Late-game core', main: s.late ?? [], options: [] },
          { id: 'extra', name: 'Situational', main: s.extra ?? [], options: [] },
        ],
      }
  } catch {
    /* unreadable: suggested */
  }
  return null
}
export const sheetItems = (s: Sheet) => s.parts.flatMap((p) => [...p.main, ...p.options, ...(p.situ ?? [])])

/* ---------- editing (each returns a new sheet) ---------- */

const without = (s: Sheet, id: number): Sheet => ({ parts: s.parts.map((p) => ({ ...p, main: p.main.filter((x) => x !== id), options: p.options.filter((x) => x !== id), situ: (p.situ ?? []).filter((x) => x !== id) })) })
/** Put an item in a part (moving it if it's already elsewhere). */
export const placeItem = (s: Sheet, id: number, partId: string, where: Where): Sheet => ({
  parts: without(s, id).parts.map((p) => (p.id === partId ? { ...p, [where]: [...(p[where] ?? []), id] } : p)),
})

export interface Moment {
  id: number
  part: string
  paidSouls: number // souls spent so far (this item included)
  minute: number
  consumedBy?: number
  upgradesFrom: number[]
  sold?: boolean
  spike?: Item['slot'] // this buy reaches 4,800 in that slot
  invest: Record<Item['slot'], number>
}

/** Walk the main items in buy order: souls spent, upgrade paths, sells, investment after each buy and where spikes land. */
export function timeline(sheet: Sheet, assets: Assets, clock: Clock, value: (id: number) => number): Moment[] {
  const order = sheet.parts.flatMap((p) => p.main.map((id) => ({ id, part: p.id })))
  const owned = ownership(
    order.map((o) => o.id),
    assets,
    value,
  )
  const out: Moment[] = []
  let souls = 0
  const held: number[] = []
  const invest = { weapon: 0, vitality: 0, spirit: 0 }
  const spiked = new Set<string>()
  order.forEach((o, i) => {
    const it = assets.itemById.get(o.id)
    if (!it) return
    const from = it.components.filter((c) => held.includes(c))
    souls += paid(o.id, held, assets)
    for (const c of from) {
      held.splice(held.indexOf(c), 1)
      invest[assets.itemById.get(c)!.slot] -= assets.itemById.get(c)!.cost
    }
    held.push(o.id)
    invest[it.slot] += it.cost
    // over 12 slots: sell what ownership() marked (half the cost back)
    while (held.length > SLOTS) {
      const k = held.findIndex((h) => order.some((x, j) => x.id === h && owned[j].sold))
      if (k < 0) break
      const gone = assets.itemById.get(held[k])!
      held.splice(k, 1)
      invest[gone.slot] -= gone.cost
      souls -= gone.cost / 2
    }
    let spike: Item['slot'] | undefined
    if (invest[it.slot] >= SPIKE_AT && !spiked.has(it.slot)) {
      spiked.add(it.slot)
      spike = it.slot
    }
    out.push({ id: o.id, part: o.part, paidSouls: souls, minute: clock.minuteAt(souls), consumedBy: owned[i].consumedBy, upgradesFrom: from, sold: owned[i].sold, spike, invest: { ...invest } })
  })
  return out
}

export function BuildSheet(props: {
  assets: Assets
  ctx: Ctx
  hero: Hero
  rated: RatedSet | null
  clock: Clock | null
  sheet: Sheet | null // shown build (custom or suggested)
  custom: boolean
  spike: SpikePlan | null
  spikes: SpikePlan[]
  opening: OpeningPick[]
  routes: Route[][]
  windows: Map<number, BuyWindow>
  setSheet: (s: Sheet | null) => void
  enemies: number[]
  onOpen: (id: number) => void
  abilities: React.ReactNode
  endSouls: number
}) {
  const { assets, ctx, hero, rated, clock, sheet, custom, spike, spikes: spikeAlts, opening, routes, windows, setSheet, enemies, onOpen, abilities, endSouls } = props
  const [adding, setAdding] = useState<{ part: string; where: Where } | null>(null)
  const [copied, setCopied] = useState(false)
  const [linked, setLinked] = useState(false)

  const times = useMemo(() => (sheet && clock ? timeline(sheet, assets, clock, (id) => rated?.byId.get(id)?.score ?? -9) : []), [sheet, clock, assets, rated])
  const all = sheet ? sheetItems(sheet) : []
  const groups = useMemo(() => (rated ? situational(rated, assets, new Set(all), enemies) : []), [rated, assets, all.join(','), enemies])

  if (!rated || !sheet || !clock) return <p className="muted small">Working out the build…</p>

  const setPart = (id: string, change: Partial<SheetPart>) => setSheet({ parts: sheet.parts.map((p) => (p.id === id ? { ...p, ...change } : p)) })
  const remove = (id: number) => setSheet(without(sheet, id))
  const place = (id: number, part: string, where: Where) => setSheet(placeItem(sheet, id, part, where))
  const shift = (part: SheetPart, where: Where, i: number, d: -1 | 1) => {
    const ids = [...(part[where] ?? [])]
    const j = i + d
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    setPart(part.id, { [where]: ids })
  }
  const shiftPart = (i: number, d: -1 | 1) => {
    const parts = [...sheet.parts]
    const j = i + d
    if (j < 0 || j >= parts.length) return
    ;[parts[i], parts[j]] = [parts[j], parts[i]]
    setSheet({ parts })
  }
  const addPart = () => setSheet({ parts: [...sheet.parts, { id: `c${Date.now()}`, name: 'My section', main: [], options: [] }] })
  const deletePart = (id: string) => setSheet({ parts: sheet.parts.filter((p) => p.id !== id) })

  const mainCount = sheet.parts.reduce((a, p) => a + p.main.length, 0)
  const optCount = all.length - mainCount
  const held = times.filter((t) => !t.consumedBy && !t.sold).length
  const spikes = times.filter((t) => t.spike)
  const last = times[times.length - 1]
  const total = last?.paidSouls ?? 0
  const name = (id: number) => assets.itemById.get(id)?.name ?? '?'
  const partChoices = sheet.parts.map((p) => ({ id: p.id, name: p.name }))

  const asText = () => {
    const lines = [`${hero.name} build (Lockr)`]
    for (const p of sheet.parts) {
      if (p.main.length) lines.push(`${p.name}: ${p.main.map(name).join(' > ')}`)
      if (p.options.length) lines.push(`  options: ${p.options.map(name).join(', ')}`)
      if (p.situ?.length) lines.push(`  situational: ${p.situ.map((id) => `${name(id)} (${situWhy(assets.itemById.get(id))})`).join(', ')}`)
    }
    for (const t of spikes) lines.push(`${SLOT_INFO[t.spike!].label} ${SPIKE_AT.toLocaleString()} spike at about ${Math.round(t.minute)} min (${name(t.id)})`)
    lines.push(location.href)
    return lines.join('\n')
  }

  return (
    <div className="sheet">
      <div className="designbar">
        <span>
          <b>{mainCount}</b> main items{optCount ? ` + ${optCount} options` : ''} · <b>{held}</b>/{SLOTS} slots at the end · <b>{compact(total)}</b> souls
          {last && <span className="muted"> · done at about {Math.round(last.minute)} min</span>}
        </span>
        <button onClick={() => navigator.clipboard.writeText(asText()).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>{copied ? 'Copied' : 'Copy build'}</button>
        <button
          onClick={() => navigator.clipboard.writeText(shareLink(hero.id, sheet)).then(() => (setLinked(true), setTimeout(() => setLinked(false), 1800)))}
          title="Copy a link that opens this exact build (sections, order and options) for anyone"
        >
          {linked ? 'Link copied' : 'Share link'}
        </button>
        <button onClick={addPart}>Add section</button>
        {custom ? (
          <button className="link" onClick={() => setSheet(null)}>
            back to suggested
          </button>
        ) : (
          <span className="muted small">Suggested from this data. Change anything: it's saved for this hero.</span>
        )}
      </div>
      <details className="scorehelp">
        <summary className="small">
          What do the coloured numbers mean? <ScoreBadge points={90} /> <ScoreBadge points={65} /> <ScoreBadge points={50} /> <ScoreBadge points={30} /> <ScoreBadge points={10} />
        </summary>
        <p className="small">
          That's the item's <b>Score</b> (0–100): every statistic weighed together. It compares the item's win rate with other items bought at the same time and
          with the hero's average, how proven that win rate is (lots of games, not luck), how many players buy it, how often pros and Ascendant+ players buy it
          and win, the fair rating (win chance added in the same game state) and, if you pick enemies, how it does against them. 50 is an average item here; gold
          (75+) is among the very best, red (under 25) among the worst. Click an item to see its breakdown; change the weights under Best items by phase.
        </p>
      </details>
      <p className="muted small">
        Main items are bought in order and count for souls, investment and spikes. Options are items to mix in or swap in. + adds any item; ⇄ on a card moves it to
        another section or between main and options; click a section's name to rename it.
      </p>
      {total > endSouls * 1.15 && (
        <p className="warn small">
          The main build costs {compact(total)} souls; games here end at about {compact(endSouls)} on average, so the last items often don't get bought.
        </p>
      )}

      <SpikeBox assets={assets} hero={hero} spikes={spikes} plan={custom ? null : spike} alts={custom ? [] : spikeAlts.filter((x) => x !== spike)} />

      {sheet.parts.map((p, si) => {
        const m = meta(p.id)
        const mine = times.filter((t) => t.part === p.id)
        const end = mine[mine.length - 1]
        const start = times[times.indexOf(mine[0]) - 1]
        const souls = end ? end.paidSouls - (start?.paidSouls ?? 0) : 0
        const open = adding?.part === p.id ? adding.where : null
        return (
          <div key={p.id} className="sheetstep">
            <div className="phasehead">
              <span className="phasenum">{si + 1}</span>
              <div>
                <PartName name={p.name} onRename={(n) => setPart(p.id, { name: n })} />
                <small className="muted">
                  {m.range}
                  {end ? ` · ${compact(souls)} souls · done at about ${Math.round(end.minute)} min` : ''}
                </small>
              </div>
              <span className="muted small sheethint">{m.hint}</span>
              <span className="partbtns">
                <button onClick={() => shiftPart(si, -1)} title="Move section up">
                  ↑
                </button>
                <button onClick={() => shiftPart(si, 1)} title="Move section down">
                  ↓
                </button>
                <button onClick={() => (p.main.length + p.options.length + (p.situ?.length ?? 0) === 0 || confirm(`Remove the section "${p.name}" and its items?`)) && deletePart(p.id)} title="Remove section">
                  ×
                </button>
              </span>
            </div>
            {p.id === 'lane' && <LaneGuide assets={assets} opening={opening} routes={routes} rated={rated} onOpen={onOpen} />}
            <div className="sheetitems">
              {mine.map((t, i) => (
                <SheetCard
                  key={t.id}
                  win={windows.get(t.id)}
                  t={t}
                  r={rated.byId.get(t.id)}
                  assets={assets}
                  onOpen={onOpen}
                  onRemove={() => remove(t.id)}
                  onMove={(d) => shift(p, 'main', i, d)}
                  parts={partChoices}
                  here={{ part: p.id, where: 'main' }}
                  onPlace={(part, where) => place(t.id, part, where)}
                />
              ))}
              <button className={`sheetadd${open === 'main' ? ' on' : ''}`} onClick={() => setAdding(open === 'main' ? null : { part: p.id, where: 'main' })} title="Add any item to the main build">
                +
              </button>
            </div>
            <div className="mixin">
              <span className="muted small mixlabel">Options to mix in</span>
              {p.options.map((id, i) => (
                <OptionCard
                  key={id}
                  item={assets.itemById.get(id)}
                  r={rated.byId.get(id)}
                  onOpen={onOpen}
                  onMain={() => place(id, p.id, 'main')}
                  onRemove={() => remove(id)}
                  onMove={(d) => shift(p, 'options', i, d)}
                  parts={partChoices}
                  here={{ part: p.id, where: 'options' }}
                  onPlace={(part, where) => place(id, part, where)}
                />
              ))}
              <button className={`optadd${open === 'options' ? ' on' : ''}`} onClick={() => setAdding(open === 'options' ? null : { part: p.id, where: 'options' })} title="Add any item as an option">
                + option
              </button>
            </div>
            {p.situ !== undefined && (
              <div className="mixin situ">
                <span className="muted small mixlabel">Situational: buy when the game calls for it</span>
                {p.situ.map((id, i) => (
                  <OptionCard
                    key={id}
                    item={assets.itemById.get(id)}
                    r={rated.byId.get(id)}
                    why={situWhy(assets.itemById.get(id))}
                    onOpen={onOpen}
                    onMain={() => place(id, p.id, 'main')}
                    onRemove={() => remove(id)}
                    onMove={(d) => shift(p, 'situ', i, d)}
                    parts={partChoices}
                    here={{ part: p.id, where: 'situ' }}
                    onPlace={(part, where) => place(id, part, where)}
                  />
                ))}
                <button className={`optadd${open === 'situ' ? ' on' : ''}`} onClick={() => setAdding(open === 'situ' ? null : { part: p.id, where: 'situ' })} title="Add any item as a situational pick">
                  + situational
                </button>
              </div>
            )}
            {open && <ItemPicker assets={assets} rated={rated} phases={m.phases} taken={new Set(all)} target={open} onPick={(id) => place(id, p.id, open)} onClose={() => setAdding(null)} />}
            {end && <InvestLine hero={hero} invest={end.invest} />}
          </div>
        )
      })}

      <h3 className="sheeth">Situational</h3>
      <p className="muted small">Buy these when the game calls for it. Click an item for details, + adds it as an option under Situational.</p>
      <div className="sitgrid">
        {groups.map((g) => (
          <SitGroup key={g.id} g={g} onOpen={onOpen} onAdd={(id) => place(id, sheet.parts.find((x) => x.id === 'extra')?.id ?? sheet.parts[sheet.parts.length - 1].id, 'options')} />
        ))}
      </div>

      <h3 className="sheeth">Ability order</h3>
      {abilities}

      <h3 className="sheeth">What to buy next</h3>
      <NextPaths assets={assets} hero={hero} rated={rated} clock={clock} sheet={sheet} few={ctx.source !== 'ranks'} onOpen={onOpen} />

      <h3 className="sheeth">Best next items for this build</h3>
      <NextItems assets={assets} ctx={ctx} build={sheet.parts.flatMap((p) => p.main)} rated={rated} onAdd={(id) => place(id, PHASE_PART[rated.byId.get(id)?.phase ?? 3], 'options')} onOpen={onOpen} />
    </div>
  )
}

function PartName({ name, onRename }: { name: string; onRename: (n: string) => void }) {
  const [edit, setEdit] = useState(false)
  if (!edit)
    return (
      <b className="partname" onClick={() => setEdit(true)} title="Click to rename">
        {name}
      </b>
    )
  return (
    <input
      className="partinput"
      autoFocus
      defaultValue={name}
      maxLength={40}
      onBlur={(e) => (onRename(e.target.value.trim() || name), setEdit(false))}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  )
}

/** Move an item to any section, as main or option. */
function MoveSelect({ parts, here, onPlace }: { parts: { id: string; name: string }[]; here: { part: string; where: Where }; onPlace: (part: string, where: Where) => void }) {
  return (
    <select
      className="movesel"
      value={`${here.part}|${here.where}`}
      title="Move to another section, or between main and options"
      onChange={(e) => {
        const [part, where] = e.target.value.split('|')
        onPlace(part, where as Where)
      }}
    >
      {parts.flatMap((p) => [
        <option key={p.id + 'm'} value={`${p.id}|main`}>
          {p.name}: main
        </option>,
        <option key={p.id + 'o'} value={`${p.id}|options`}>
          {p.name}: option
        </option>,
        <option key={p.id + 's'} value={`${p.id}|situ`}>
          {p.name}: situational
        </option>,
      ])}
    </select>
  )
}

function SheetCard(props: {
  t: Moment
  win?: BuyWindow
  r?: Rated
  assets: Assets
  onOpen: (id: number) => void
  onRemove: () => void
  onMove: (d: -1 | 1) => void
  parts: { id: string; name: string }[]
  here: { part: string; where: Where }
  onPlace: (part: string, where: Where) => void
}) {
  const { t, win, r, assets, onOpen, onRemove, onMove, parts, here, onPlace } = props
  const it = assets.itemById.get(t.id)!
  const into = t.consumedBy ? assets.itemById.get(t.consumedBy)?.name : undefined
  return (
    <div className={`sheetcard slot-${it.slot}${t.sold || t.consumedBy ? ' gone' : ''}${t.spike ? ' spikecard' : ''}`} title={r ? tip(r) : `${it.name}\n\n${itemDesc(it)}`}>
      <img src={it.icon} alt={it.name} onClick={() => onOpen(it.id)} />
      <span className="sheetname" onClick={() => onOpen(it.id)}>
        {it.name}
      </span>
      <small className="muted">
        {r && <ScoreBadge points={r.points} />} {compact(it.cost)}
        {r && (
          <>
            {' · '}
            <span className={r.sure > 0 ? 'good' : r.sure < 0 ? 'bad' : ''}>{pct(r.wins / r.matches, 0)}</span>
          </>
        )}{' '}
        {' · '}
        <span title={win ? `Half of these players buy it between ${Math.round(win.lo)} and ${Math.round(win.hi)} min (${win.n} buys)` : 'When this build gets it on an average soul curve'}>
          {win ? `${Math.round(win.lo)}–${Math.round(win.hi)}m` : `~${Math.round(t.minute)}m`}
        </span>
      </small>
      {t.upgradesFrom.length > 0 && <small className="tag up">from {t.upgradesFrom.map((c) => assets.itemById.get(c)?.name).join(' + ')}</small>}
      {into && <small className="tag up">→ {into}</small>}
      {t.sold && <small className="tag bad">sell later</small>}
      {t.spike && <small className="tag spike">{SLOT_INFO[t.spike].label} spike</small>}
      <div className="slotbtns">
        <button onClick={() => onMove(-1)} title="Earlier">
          ‹
        </button>
        <button onClick={onRemove} title="Remove">
          ×
        </button>
        <button onClick={() => onMove(1)} title="Later">
          ›
        </button>
        <span className="movewrap" title="Move to another section">
          ⇄
          <MoveSelect parts={parts} here={here} onPlace={onPlace} />
        </span>
      </div>
    </div>
  )
}

function OptionCard(props: {
  item?: Item
  r?: Rated
  why?: string
  onOpen: (id: number) => void
  onMain: () => void
  onRemove: () => void
  onMove: (d: -1 | 1) => void
  parts: { id: string; name: string }[]
  here: { part: string; where: Where }
  onPlace: (part: string, where: Where) => void
}) {
  const { item, r, why, onOpen, onMain, onRemove, onMove, parts, here, onPlace } = props
  if (!item) return null
  return (
    <div className={`optcard slot-${item.slot}`} title={r ? tip(r) : `${item.name}\n\n${itemDesc(item)}`}>
      <img src={item.icon} alt={item.name} onClick={() => onOpen(item.id)} />
      <span className="itemname" onClick={() => onOpen(item.id)}>
        {item.name}
        {why && <small className="tag situtag">{why}</small>}
        <small className="muted">
          {r && <ScoreBadge points={r.points} />} {compact(item.cost)}
          {r ? (
            <>
              {' · '}
              <span className={r.sure > 0 ? 'good' : r.sure < 0 ? 'bad' : ''}>{pct(r.wins / r.matches, 0)}</span> · {pct(r.pick, 0)} buy
            </>
          ) : (
            ' · rare here'
          )}
        </small>
      </span>
      <span className="optbtns">
        <button onClick={() => onMove(-1)} title="Earlier">
          ‹
        </button>
        <button onClick={onMain} title="Make it a main item">
          ↑
        </button>
        <button onClick={onRemove} title="Remove">
          ×
        </button>
        <button onClick={() => onMove(1)} title="Later">
          ›
        </button>
        <span className="movewrap" title="Move to another section">
          ⇄
          <MoveSelect parts={parts} here={here} onPlace={onPlace} />
        </span>
      </span>
    </div>
  )
}

const TIERS = [1, 2, 3, 4, 5]
/** Pick any item in the shop: search, slot and tier filters; items that fit this part of the game come first. */
function ItemPicker({ assets, rated, phases, taken, target, onPick, onClose }: { assets: Assets; rated: RatedSet; phases: number[]; taken: Set<number>; target: Where; onPick: (id: number) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [slot, setSlot] = useState<Item['slot'] | ''>('')
  const [tier, setTier] = useState(0)
  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    const fits = (it: Item) => {
      const r = rated.byId.get(it.id)
      return r && phases.includes(r.phase) ? 1 : 0
    }
    return assets.items
      .filter((it) => (!s || it.name.toLowerCase().includes(s)) && (!slot || it.slot === slot) && (!tier || it.tier === tier))
      .sort((a, b) => fits(b) - fits(a) || (rated.byId.get(b.id)?.score ?? -9) - (rated.byId.get(a.id)?.score ?? -9) || a.cost - b.cost)
  }, [assets, rated, phases, q, slot, tier])
  return (
    <div className="picker">
      <div className="pickerbar">
        <input autoFocus placeholder="Search any item…" value={q} onChange={(e) => setQ(e.target.value)} />
        {(['', 'weapon', 'vitality', 'spirit'] as const).map((sl) => (
          <button key={sl} className={slot === sl ? 'on' : ''} onClick={() => setSlot(sl)}>
            {sl ? SLOT_INFO[sl].label : 'All'}
          </button>
        ))}
        <span className="muted small">Tier</span>
        {[0, ...TIERS].map((t) => (
          <button key={t} className={tier === t ? 'on' : ''} onClick={() => setTier(t)}>
            {t || 'All'}
          </button>
        ))}
        <button className="link" onClick={onClose}>
          done
        </button>
      </div>
      <p className="muted small">
        Click to add as {target === 'main' ? 'a main item' : target === 'situ' ? 'a situational pick' : 'an option'}. Items that fit this part of the game come first, best rated first. Faded = already on the
        sheet (clicking moves it here).
      </p>
      <div className="pickergrid">
        {list.map((it) => {
          const r = rated.byId.get(it.id)
          return (
            <button key={it.id} className={`pickitem slot-${it.slot}${taken.has(it.id) ? ' taken' : ''}`} onClick={() => onPick(it.id)} title={r ? tip(r) : `${it.name} (${it.cost.toLocaleString()} souls): rarely bought on this hero\n\n${itemDesc(it)}`}>
              <img src={it.icon} alt="" />
              <span>{it.name}</span>
              <small className="muted">
                {r && <ScoreBadge points={r.points} />} {compact(it.cost)}
                {r ? ` · ${pct(r.wins / r.matches, 0)}` : ''}
              </small>
            </button>
          )
        })}
        {!list.length && <span className="muted small">No items match.</span>}
      </div>
    </div>
  )
}

function InvestLine({ hero, invest }: { hero: Hero; invest: Record<Item['slot'], number> }) {
  return (
    <div className="investline small">
      <span className="muted">Investment after this step:</span>
      {(['weapon', 'vitality', 'spirit'] as const).map((slot) => {
        const tiers = hero.investments[slot]
        const reached = tiers.filter((t) => invest[slot] >= t.at).pop()
        const next = tiers.find((t) => invest[slot] < t.at)
        return (
          <span key={slot} className={`investchip chip-${slot}`} title={next ? `${compact(next.at - invest[slot])} more for ${SLOT_INFO[slot].unit(next.bonus)}` : ''}>
            <b>{SLOT_INFO[slot].label}</b> {compact(invest[slot])}
            {reached ? ` · ${SLOT_INFO[slot].unit(reached.bonus)}` : ''}
            {invest[slot] >= SPIKE_AT && ' ★'}
          </span>
        )
      })}
    </div>
  )
}

function SpikeBox({ assets, hero, spikes, plan, alts }: { assets: Assets; hero: Hero; spikes: Moment[]; plan: SpikePlan | null; alts: SpikePlan[] }) {
  if (!spikes.length && !plan) return null
  return (
    <div className="spikebox">
      <b>Power spikes</b>
      {spikes.length === 0 && <span className="small muted"> · this sheet never reaches {SPIKE_AT.toLocaleString()} souls in one slot</span>}
      {spikes.map((t) => {
        const tier = hero.investments[t.spike!].find((x) => x.at >= SPIKE_AT)
        return (
          <div key={t.id} className="small">
            <span className={`investchip chip-${t.spike}`}>{SLOT_INFO[t.spike!].label}</span> {SPIKE_AT.toLocaleString()} souls at about <b>{Math.round(t.minute)} min</b> (with{' '}
            {assets.itemById.get(t.id)?.name}){tier ? `: ${SLOT_INFO[t.spike!].unit(tier.bonus)} in total` : ''}
          </div>
        )
      })}
      {plan && (
        <p className="muted small">
          How: {plan.items.map((id) => assets.itemById.get(id)?.name).join(' + ')} ({compact(plan.cost)} souls). {plan.why}
        </p>
      )}
      {alts.length > 0 && (
        <p className="muted small">
          Other spikes from the same lane:{' '}
          {alts.map((a, i) => (
            <span key={a.slot}>
              {i > 0 && '; '}
              {SLOT_INFO[a.slot].label} at about {Math.round(a.minute)} min ({a.items.map((id) => assets.itemById.get(id)?.name).join(' + ')})
            </span>
          ))}
          .
        </p>
      )}
    </div>
  )
}

function SitGroup({ g, onOpen, onAdd }: { g: Group; onOpen: (id: number) => void; onAdd: (id: number) => void }) {
  return (
    <div className="panel sitgroup">
      <b>{g.label}</b>
      <p className="muted small">{g.hint}</p>
      {g.items.map(({ item, r }) => (
        <div key={item.id} className={`nextitem slot-${item.slot}`}>
          <img src={item.icon} alt="" onClick={() => onOpen(item.id)} />
          <span className="itemname" onClick={() => onOpen(item.id)} title={r ? tip(r) : `${item.name}\n\n${itemDesc(item)}`}>
            {item.name}
            <small className="muted">
              {r && <ScoreBadge points={r.points} />} {compact(item.cost)}
              {r ? (
                <>
                  {' · '}
                  <span className={r.sure > 0 ? 'good' : r.sure < 0 ? 'bad' : ''}>{pct(r.wins / r.matches)}</span> · {pct(r.pick, 0)} buy
                  {r.vs !== null && <span className={r.vs > 0.003 ? 'good' : r.vs < -0.003 ? 'bad' : ''}> · vs team {r.vs > 0 ? '+' : ''}{(r.vs * 100).toFixed(1)}%</span>}
                </>
              ) : (
                ' · rarely bought on this hero'
              )}
            </small>
          </span>
          <button className="add" onClick={() => onAdd(item.id)} title="Add under Optional">
            +
          </button>
        </div>
      ))}
    </div>
  )
}

/** Ability order like the in-game build page: one row per ability, one column per point spent; the number is its rank. */
export function AbilityGrid({ assets, orders, baseWr }: { assets: Assets; orders: { max: number[]; seq: number[]; wr: number; share: number; matches: number }[]; baseWr: number }) {
  // recommended: the best win rate among orders at least 15% of players use
  const best = orders.reduce((b, x, i) => (x.share >= 0.15 && x.wr > orders[b].wr ? i : b), 0)
  const [pick, setPick] = useState<number | null>(null)
  const o = orders[Math.min(pick ?? best, orders.length - 1)]
  if (!o) return <p className="muted small">Not enough games for an ability order.</p>
  const rows = [...new Set(o.seq)]
  const seq = o.seq.slice(0, 16)
  const rank = new Map<number, number>()
  const cells = seq.map((id) => {
    rank.set(id, (rank.get(id) ?? 0) + 1)
    return { id, n: rank.get(id)! }
  })
  return (
    <div className="abilgrid">
      {orders.length > 1 && (
        <div className="abiltabs">
          {orders.map((x, i) => (
            <button key={i} className={i === (pick ?? best) ? 'on' : ''} onClick={() => setPick(i)}>
              {i === best ? 'Recommended' : i === 0 ? 'Most played' : `Option ${i + 1}`} · <span className={x.wr > baseWr + 0.01 ? 'good' : x.wr < baseWr - 0.01 ? 'bad' : ''}>{pct(x.wr)}</span> · {pct(x.share, 0)}
            </button>
          ))}
        </div>
      )}
      {best !== 0 && <p className="small">Recommended wins more than the most played order and enough players use it to trust it.</p>}
      <p className="muted small">
        Max order: {o.max.map((id) => assets.abilityById.get(id)?.name ?? '?').join(' › ')} · {compact(o.matches)} games. Each row is an ability, each column the next point you spend (1 =
        unlock).
      </p>
      <table className="abiltable">
        <tbody>
          {rows.map((id) => {
            const a = assets.abilityById.get(id)
            return (
              <tr key={id}>
                <th title={a?.desc ? `${a.name}: ${a.desc}` : a?.name}>
                  {a?.icon ? <img src={a.icon} alt="" /> : null}
                  <span className="small">{a?.name ?? '?'}</span>
                </th>
                {cells.map((c, i) => (
                  <td key={i} className={c.id === id ? (c.n === 1 ? 'on unlock' : 'on') : ''}>
                    {c.id === id ? c.n : ''}
                  </td>
                ))}
              </tr>
            )
          })}
          <tr className="muted">
            <th className="small">Point</th>
            {cells.map((_, i) => (
              <td key={i} className="small">
                {i + 1}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  )
}

const STAGES = ['Lane', 'Early', 'Mid game', 'Late game']
/** Every shop item in columns by the game stage players buy it in; + adds it to the matching section as an option. */
export function ItemsByStage({ assets, rated, taken, onOpen, onAdd }: { assets: Assets; rated: RatedSet | null; taken: Set<number>; onOpen: (id: number) => void; onAdd: (id: number, phase: number) => void }) {
  const [slot, setSlot] = useState<Item['slot'] | ''>('')
  if (!rated) return <p className="muted small">Loading…</p>
  const cols = STAGES.map((_, c) =>
    rated.items
      .filter((r) => r.phase === c && (!slot || r.item.slot === slot))
      .sort((a, b) => b.score - a.score)
      .map((r) => ({ item: r.item, r: r as Rated | undefined })),
  )
  const rare = assets.items
    .filter((it) => !rated.byId.has(it.id) && (!slot || it.slot === slot))
    .sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name))
    .map((item) => ({ item, r: undefined as Rated | undefined }))
  const titles = [...STAGES, 'Rarely bought here']
  return (
    <>
      <div className="pickerbar">
        {(['', 'weapon', 'vitality', 'spirit'] as const).map((sl) => (
          <button key={sl} className={slot === sl ? 'on' : ''} onClick={() => setSlot(sl)}>
            {sl ? SLOT_INFO[sl].label : 'All slots'}
          </button>
        ))}
      </div>
      <div className="stagecols">
        {[...cols, rare].map((list, c) => (
          <div key={c} className="stagecol">
            <b>
              {titles[c]} <span className="muted small">{list.length}</span>
            </b>
            {list.map(({ item, r }) => (
              <div key={item.id} className={`stageitem slot-${item.slot}${taken.has(item.id) ? ' taken' : ''}`} title={r ? tip(r) : `${item.name}: rarely bought on this hero\n\n${itemDesc(item)}`}>
                <img src={item.icon} alt="" onClick={() => onOpen(item.id)} />
                <span className="itemname" onClick={() => onOpen(item.id)}>
                  {item.name}
                  <small className="muted">
                    {r && <ScoreBadge points={r.points} />} {compact(item.cost)}
                    {r && (
                      <>
                        {' · '}
                        <span className={r.sure > 0 ? 'good' : r.sure < 0 ? 'bad' : ''}>{pct(r.wins / r.matches, 0)}</span> · {pct(r.pick, 0)}
                      </>
                    )}
                  </small>
                </span>
                {!taken.has(item.id) && (
                  <button className="add" onClick={() => onAdd(item.id, r ? r.phase : item.tier >= 4 ? 3 : item.tier >= 3 ? 1 : 0)} title="Add to your build as an option">
                    +
                  </button>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
    </>
  )
}

/** From the items you have after a section: each slot's spike, plus roam, sustain and safety picks, with cost and timing. */
function NextPaths({ assets, hero, rated, clock, sheet, few, onOpen }: { assets: Assets; hero: Hero; rated: RatedSet; clock: Clock; sheet: Sheet; few: boolean; onOpen: (id: number) => void }) {
  const withMain = sheet.parts.filter((p) => p.main.length)
  const [after, setAfter] = useState(withMain[0]?.id ?? '')
  const upTo = Math.max(0, withMain.findIndex((p) => p.id === after))
  const owned = withMain.slice(0, upTo + 1).flatMap((p) => p.main)
  const paths = useMemo(() => nextPaths(owned, rated, assets, hero, clock, few), [owned.join(','), rated, assets, hero, clock, few])
  if (!withMain.length) return null
  return (
    <div className="nextpaths">
      <p className="small">
        After{' '}
        <select value={after} onChange={(e) => setAfter(e.target.value)}>
          {withMain.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>{' '}
        you have {owned.length} items ({compact(owned.reduce((s, id, i) => s + paid(id, owned.slice(0, i), assets), 0))} souls). From there:
      </p>
      <div className="sitgrid">
        {paths.map((p) => (
          <div key={p.id} className="panel sitgroup">
            <b>{p.label}</b>
            <p className="muted small">
              {p.hint} · {compact(p.cost)} souls · about {Math.round(p.minute)} min
            </p>
            {p.items.map((id) => {
              const it = assets.itemById.get(id)
              const r = rated.byId.get(id)
              if (!it) return null
              return (
                <div key={id} className={`nextitem slot-${it.slot}`}>
                  <img src={it.icon} alt="" onClick={() => onOpen(id)} />
                  <span className="itemname" onClick={() => onOpen(id)} title={r ? tip(r) : it.name}>
                    {it.name}
                    <small className="muted">
                      {r && <ScoreBadge points={r.points} />} {compact(paid(id, owned, assets))}
                      {it.components.some((c) => owned.includes(c)) && ' · upgrade'}
                    </small>
                  </span>
                </div>
              )
            })}
            {p.spike && p.spike.have > 0 && <p className="muted small">You already have {compact(p.spike.have)} in this slot.</p>}
          </div>
        ))}
      </div>
    </div>
  )
}

/** The lane as players really play it: an opening of three buys (with the common alternatives), then a choice of paths. */
export function LaneGuide({ assets, opening, routes, rated, onOpen, onRoute }: { assets: Assets; opening: OpeningPick[]; routes: Route[][]; rated: RatedSet; onOpen: (id: number) => void; onRoute?: (ids: number[]) => void }) {
  if (!opening.length) return null
  const icon = (id: number) => {
    const it = assets.itemById.get(id)
    return it ? <img key={id} src={it.icon} alt={it.name} title={it.name} onClick={(e) => (e.stopPropagation(), onOpen(id))} /> : null
  }
  const PATH: Record<string, string> = { weapon: 'Gun spike', spirit: 'Spirit spike', vitality: 'Vitality spike' }
  return (
    <div className="laneguide">
      <div className="lgrow">
        <span className="muted small lglabel">Opening</span>
        {opening.map((p) => (
          <div key={p.pos} className="lgcol">
            <small className="muted">{['1st', '2nd', '3rd'][p.pos - 1]} buy</small>
            {p.choices.map((c, i) => {
              const it = assets.itemById.get(c.id)
              if (!it) return null
              return (
                <div key={c.id} className={`lgchoice${i === 0 ? ' best' : ''}`} onClick={() => onOpen(c.id)} title={`${it.name}: ${pct(c.share, 0)} of these players buy it ${['first', 'second', 'third'][p.pos - 1]}, ${pct(c.wr, 0)} win (${c.matches} games)`}>
                  <img src={it.icon} alt={it.name} />
                  <span>
                    {i > 0 && <span className="muted">or </span>}
                    {it.name}
                    <small className="muted">
                      {' '}
                      {pct(c.share, 0)} · <span className={c.wr >= rated.baseWr ? 'good' : 'bad'}>{pct(c.wr, 0)}</span>
                    </small>
                  </span>
                </div>
              )
            })}
          </div>
        ))}
      </div>
      {routes.some((r) => r.length) && (
        <div className="lgrow">
          <span className="muted small lglabel">Then pick a path</span>
          {routes.map((rs, k) =>
            rs.length ? (
              <div key={k} className={`lgcol path-${rs[0].slot}`}>
                <small>
                  <span className={`investchip chip-${rs[0].slot}`}>{PATH[rs[0].slot]}</span>
                </small>
                {rs.map((r) => (
                  <div key={r.items.join()} className={`lgroute${onRoute ? ' pick' : ''}`} onClick={() => onRoute?.(r.items)} title={`${r.items.map((id) => assets.itemById.get(id)?.name).join(' + ')}: ${compact(r.cost)} more souls, spike at about ${Math.round(r.minute)} min`}>
                    <span className="lgicons">{r.items.map(icon)}</span>
                    <small className="muted">
                      {r.items.map((id) => assets.itemById.get(id)?.name).join(' + ')} · {compact(r.cost)} · ~{Math.round(r.minute)}m
                    </small>
                  </div>
                ))}
              </div>
            ) : null,
          )}
        </div>
      )}
    </div>
  )
}

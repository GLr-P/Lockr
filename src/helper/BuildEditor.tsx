// "Your build": an editor shaped like Deadlock's in-game build editor (named categories, optional ones in blue, items with
// notes, ability order) with Lockr's helper beside it. The helper follows the category you're working on: lane opening and
// spike paths, what to buy next from the items so far, the best items and situational answers of that part of the game,
// and a shop of every item with its Score. "Suggest a full build" fills it all in; "Copy for game" gives the in-game code.
import { useEffect, useMemo, useState } from 'react'
import type { Assets, Hero, Item } from '../data'
import { compact } from '../stats'
import { buildItems, cat, emptyBuild, fromCode, mainItems, PHASE_NAMES, PHASE_RANGE, putItem, toCode, withoutItem, type BCat, type Build } from './build'
import { LaneGuide, timeline } from './BuildSheet'
import { SLOT_INFO } from './Designer'
import { STYLE_LABEL, type BuyWindow, type Clock, type OpeningPick } from './engine'
import type { Suggested } from './suggest'
import { buildMessage, decodeBuild, encodeBuild, MAX_CODE_BYTES } from './gameCode'
import { nextPaths, situWhy, SLOTS, type Route, type SituPick } from './sheet'
import { ScoreBadge, tip, type RatedSet } from './shared'

const DRAG = 'application/x-lockr-item'
const SLOT_ORDER: Item['slot'][] = ['weapon', 'vitality', 'spirit']

export function BuildEditor(props: {
  assets: Assets
  hero: Hero
  rated: RatedSet | null
  clock: Clock | null
  build: Build
  saved: boolean
  setBuild: (b: Build | null) => void
  suggest: () => Suggested | null
  ready: boolean // every game is in, a suggestion can be made
  failed: string // why it can't be
  opening: OpeningPick[]
  routes: Route[][]
  windows: Map<number, BuyWindow>
  situ: SituPick[][] | null
  few: boolean
  abilityChoices: number[]
  commonAbilities: number[]
  endSouls: number
  onOpen: (id: number) => void
}) {
  const { assets, hero, rated, clock, build, saved, setBuild, suggest, ready, failed, opening, routes, windows, situ, few, abilityChoices, commonAbilities, endSouls, onOpen } = props
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [paste, setPaste] = useState<string | null>(null)
  const [waiting, setWaiting] = useState(false)
  const active = build.cats.find((c) => c.key === activeKey) ?? build.cats.find((c) => !c.optional) ?? build.cats[0]
  const activeIdx = build.cats.indexOf(active)

  const taken = useMemo(() => new Set(buildItems(build)), [build])
  const sheetLike = useMemo(() => ({ parts: build.cats.filter((c) => !c.optional).map((c) => ({ id: c.key, name: c.name, main: c.items.map((i) => i.id), options: [] })) }), [build])
  const times = useMemo(() => (clock ? timeline(sheetLike, assets, clock, (id) => rated?.byId.get(id)?.score ?? -9) : []), [sheetLike, clock, assets, rated])
  const momentOf = useMemo(() => new Map(times.map((t) => [t.id, t])), [times])
  const held = times.filter((t) => !t.consumedBy && !t.sold).length
  const total = times[times.length - 1]?.paidSouls ?? 0
  const spikes = times.filter((t) => t.spike)
  const bytes = useMemo(() => buildMessage(toCode(build, hero.id)).length, [build, hero.id])

  const flash = (m: string) => (setMsg(m), setTimeout(() => setMsg((x) => (x === m ? null : x)), 9000))
  const update = (b: Build) => setBuild(b)
  const setCat = (key: string, change: Partial<BCat>) => update({ ...build, cats: build.cats.map((c) => (c.key === key ? { ...c, ...change } : c)) })
  const add = (id: number, key = active?.key) => key && update(putItem(build, id, key))
  const addMany = (ids: number[]) => {
    let b = build
    for (const id of ids) if (!b.cats.some((c) => c.items.some((i) => i.id === id))) b = putItem(b, id, active.key)
    update(b)
  }
  const moveCat = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= build.cats.length) return
    const cats = [...build.cats]
    ;[cats[i], cats[j]] = [cats[j], cats[i]]
    update({ ...build, cats })
  }
  const addCat = (optional: boolean) => {
    const c = cat(optional ? `${PHASE_NAMES[active?.phase ?? 0]} options` : 'New category', active?.phase ?? 0, optional)
    const cats = [...build.cats]
    cats.splice(activeIdx + 1, 0, c)
    update({ ...build, cats })
    setActiveKey(c.key)
  }
  const onDrop = (e: React.DragEvent, key: string, at?: number) => {
    const raw = e.dataTransfer.getData(DRAG)
    if (!raw) return
    e.preventDefault()
    e.stopPropagation()
    update(putItem(build, Number(raw), key, at))
    setActiveKey(key)
  }
  const drag = (id: number) => (e: React.DragEvent) => {
    e.dataTransfer.setData(DRAG, String(id))
    e.dataTransfer.effectAllowed = 'move'
  }

  const doSuggest = () => {
    if (saved && buildItems(build).length && !confirm('Replace your build with a full suggested build?')) return
    setWaiting(true) // runs below as soon as every game is in
  }
  useEffect(() => {
    if (!waiting) return
    if (failed) {
      setWaiting(false)
      flash(`Couldn't load the games: ${failed}`)
      return
    }
    if (!ready) return
    setWaiting(false)
    const s = suggest()
    if (!s) {
      flash('Not enough games in this data for a full build. Try a longer time window or wider ranks.')
      return
    }
    update(s.build)
    setActiveKey(s.build.cats[0]?.key ?? null)
    const why = s.auto ? `${STYLE_LABEL[s.auto.id]} is the best bet on ${hero.name} (${Math.round(s.auto.share * 100)}% play it, ${Math.round(s.auto.wr * 100)}% win). Pick a playstyle above for another. ` : ''
    flash(`${why}Built from ${s.games.toLocaleString()} games. Change anything, then Copy for game.`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, ready, failed])
  useEffect(() => setWaiting(false), [hero.id])
  const copyGame = () => {
    if (bytes > MAX_CODE_BYTES) return flash(`Too big for the game (${bytes.toLocaleString()} of ${MAX_CODE_BYTES.toLocaleString()} bytes): shorten notes or remove items.`)
    navigator.clipboard.writeText(encodeBuild(toCode(build, hero.id))).then(() => flash('Copied. In game: shop → Browse Builds → Create New Build → Paste Build, then save.'))
  }
  const doPaste = () => {
    try {
      const c = decodeBuild(paste ?? '')
      if (c.heroId !== hero.id) {
        const other = assets.heroById?.get(c.heroId)?.name ?? `hero ${c.heroId}`
        return flash(`That code is a ${other} build. Open ${other} first, then paste it.`)
      }
      const b = fromCode(c, assets)
      update(b)
      setActiveKey(b.cats[0]?.key ?? null)
      setPaste(null)
      flash(`Loaded "${b.name}".`)
    } catch {
      flash("That isn't a Deadlock build code. In game: open the build, Copy Build, then paste it here.")
    }
  }
  const shareLink = () => {
    const link = `${location.origin}${location.pathname}#hero=${hero.id}&code=${encodeURIComponent(encodeBuild(toCode(build, hero.id)))}`
    navigator.clipboard.writeText(link).then(() => flash('Link copied: it opens this exact build for anyone.'))
  }
  const copyText = () => {
    const name = (id: number) => assets.itemById.get(id)?.name ?? '?'
    const lines = [build.name]
    for (const c of build.cats) if (c.items.length) lines.push(`${c.name}${c.optional ? ' (optional)' : ''}: ${c.items.map((i) => name(i.id) + (i.note ? ` (${i.note})` : '')).join(', ')}`)
    if (build.abilities.length) lines.push(`Abilities: ${build.abilities.map((id) => assets.abilityById.get(id)?.name ?? '?').join(' > ')}`)
    navigator.clipboard.writeText(lines.join('\n')).then(() => flash('Copied as text.'))
  }

  const selItem = sel != null ? build.cats.flatMap((c) => c.items).find((i) => i.id === sel) : undefined
  const setNote = (id: number, note: string) => update({ ...build, cats: build.cats.map((c) => ({ ...c, items: c.items.map((i) => (i.id === id ? { ...i, note: note || undefined } : i)) })) })

  return (
    <div className="geditor">
      <div className="gbar">
        <input className="gbuildname" value={build.name} maxLength={60} onChange={(e) => update({ ...build, name: e.target.value })} title="Build name (shown in game)" />
        <button className="primary" onClick={doSuggest} disabled={waiting} title="Fill every category with Lockr's best build for this data">
          {waiting ? 'Reading games…' : 'Suggest a full build'}
        </button>
        <button onClick={copyGame} title="Copy the in-game build code">
          Copy for game
        </button>
        <button onClick={() => setPaste(paste == null ? '' : null)} title="Load a build code copied in game">
          Paste from game
        </button>
        <button onClick={shareLink}>Share link</button>
        <button onClick={copyText}>Copy as text</button>
        <button className="link" onClick={() => (!buildItems(build).length || confirm('Start over with an empty build?')) && (setBuild(null), setActiveKey(null))}>
          Clear
        </button>
      </div>
      {paste != null && (
        <div className="gpaste">
          <input autoFocus placeholder="Paste a build code from the game (in game: Copy Build)" value={paste} onChange={(e) => setPaste(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && doPaste()} />
          <button onClick={doPaste}>Load</button>
        </div>
      )}
      {msg && <p className="gmsg small">{msg}</p>}
      <p className="small gsum">
        <b>{mainItems(build).length}</b> main items · <b>{held}</b>/{SLOTS} slots at the end · <b>{compact(total)}</b> souls
        {spikes.map((t) => (
          <span key={t.id}>
            {' · '}
            <span className={`investchip chip-${t.spike}`}>{SLOT_INFO[t.spike!].label}</span> spike ~{Math.round(t.minute)}m
          </span>
        ))}
        {total > endSouls * 1.15 && endSouls > 0 && <span className="warn"> · games here end at about {compact(endSouls)} souls</span>}
      </p>

      <div className="ggrid">
        <div className="gcats">
          {build.cats.map((c, ci) => {
            const on = c.key === active?.key
            return (
              <div
                key={c.key}
                className={`gcat${c.optional ? ' optional' : ''}${on ? ' active' : ''}`}
                onClick={() => setActiveKey(c.key)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => onDrop(e, c.key)}
              >
                <div className="gcathead">
                  <input className="gcatname" value={c.name} maxLength={40} onChange={(e) => setCat(c.key, { name: e.target.value })} />
                  {c.optional && <span className="opttag">OPTIONAL</span>}
                  <span className="gcatctl">
                    <select value={c.phase} onChange={(e) => setCat(c.key, { phase: Number(e.target.value) })} title="Which part of the game the helper suggests items for">
                      {PHASE_NAMES.map((n, i) => (
                        <option key={i} value={i}>
                          {n}
                        </option>
                      ))}
                    </select>
                    <label title="Optional categories show in blue in game and don't count as the main path">
                      <input type="checkbox" checked={c.optional} onChange={(e) => setCat(c.key, { optional: e.target.checked })} /> optional
                    </label>
                    <button onClick={(e) => (e.stopPropagation(), moveCat(ci, -1))} title="Move up">
                      ↑
                    </button>
                    <button onClick={(e) => (e.stopPropagation(), moveCat(ci, 1))} title="Move down">
                      ↓
                    </button>
                    <button
                      onClick={(e) => (e.stopPropagation(), (!c.items.length || confirm(`Remove "${c.name}" and its items?`)) && update({ ...build, cats: build.cats.filter((x) => x.key !== c.key) }))}
                      title="Remove category"
                    >
                      ×
                    </button>
                  </span>
                </div>
                <input className="gcatdesc" placeholder="Description (optional)" value={c.desc} maxLength={200} onChange={(e) => setCat(c.key, { desc: e.target.value })} />
                <div className="gitems">
                  {c.items.map((x, i) => {
                    const it = assets.itemById.get(x.id)
                    if (!it) return null
                    const r = rated?.byId.get(x.id)
                    const m = momentOf.get(x.id)
                    const w = windows.get(x.id)
                    return (
                      <div
                        key={x.id}
                        className={`gitem slot-${it.slot}${sel === x.id ? ' sel' : ''}${m?.consumedBy || m?.sold ? ' gone' : ''}${m?.spike ? ' spike' : ''}`}
                        draggable
                        onDragStart={drag(x.id)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => onDrop(e, c.key, i)}
                        onClick={(e) => (e.stopPropagation(), setActiveKey(c.key), setSel(sel === x.id ? null : x.id))}
                        title={r ? tip(r) : it.name}
                      >
                        <img src={it.icon} alt="" draggable={false} />
                        <span className="gname">{it.name}</span>
                        <small className="muted">
                          {r && <ScoreBadge points={r.points} />} {compact(it.cost)}
                          {w && ` · ${Math.round(w.lo)}–${Math.round(w.hi)}m`}
                        </small>
                        {x.note && <small className="gnote">{x.note}</small>}
                        {m?.consumedBy && <small className="gtag">→ {assets.itemById.get(m.consumedBy)?.name}</small>}
                        <button className="gx" onClick={(e) => (e.stopPropagation(), update(withoutItem(build, x.id)), sel === x.id && setSel(null))} title="Remove">
                          ×
                        </button>
                      </div>
                    )
                  })}
                  <div className="gdrop muted small">{c.items.length ? 'drop here' : on ? 'Click items in the helper or the shop, or drag them here' : 'Empty: click to fill it'}</div>
                </div>
                {selItem && c.items.some((i) => i.id === sel) && (
                  <div className="gselbar" onClick={(e) => e.stopPropagation()}>
                    <b className="small">{assets.itemById.get(selItem.id)?.name}</b>
                    <input autoFocus placeholder="Note (shown in game)" maxLength={200} value={selItem.note ?? ''} onChange={(e) => setNote(selItem.id, e.target.value)} />
                    <button onClick={() => onOpen(selItem.id)}>Details</button>
                    <button className="link" onClick={() => setSel(null)}>
                      done
                    </button>
                  </div>
                )}
              </div>
            )
          })}
          <div className="gaddcat">
            <button onClick={() => addCat(false)}>+ Category</button>
            <button onClick={() => addCat(true)}>+ Optional category</button>
          </div>
          <Abilities assets={assets} build={build} update={update} choices={abilityChoices} common={commonAbilities} />
        </div>

        <div className="gside">
          {rated && clock && active ? (
            <Guide
              assets={assets}
              hero={hero}
              rated={rated}
              clock={clock}
              build={build}
              active={active}
              activeIdx={activeIdx}
              taken={taken}
              opening={opening}
              routes={routes}
              situ={situ}
              few={few}
              add={add}
              addMany={addMany}
              drag={drag}
            />
          ) : (
            <p className="muted small">Working out the helper…</p>
          )}
          {rated && <Shop assets={assets} rated={rated} taken={taken} target={active?.name ?? ''} add={add} drag={drag} />}
        </div>
      </div>
    </div>
  )
}

/** Item chip used across the helper: icon, name, Score; click adds to the active category, drag drops anywhere. */
function Chip({ id, assets, rated, taken, add, drag, note }: { id: number; assets: Assets; rated: RatedSet; taken: Set<number>; add: (id: number) => void; drag: (id: number) => (e: React.DragEvent) => void; note?: string }) {
  const it = assets.itemById.get(id)
  if (!it) return null
  const r = rated.byId.get(id)
  return (
    <span className={`gchip slot-${it.slot}${taken.has(id) ? ' have' : ''}`} draggable onDragStart={drag(id)} onClick={() => add(id)} title={(r ? tip(r) : it.name) + (taken.has(id) ? '\n\nAlready in your build (click moves it here)' : '\n\nClick to add')}>
      <img src={it.icon} alt="" draggable={false} />
      <span>
        {it.name}
        {note && <small className="muted"> {note}</small>}
      </span>
      {r && <ScoreBadge points={r.points} />}
    </span>
  )
}

function Guide(props: {
  assets: Assets
  hero: Hero
  rated: RatedSet
  clock: Clock
  build: Build
  active: BCat
  activeIdx: number
  taken: Set<number>
  opening: OpeningPick[]
  routes: Route[][]
  situ: SituPick[][] | null
  few: boolean
  add: (id: number) => void
  addMany: (ids: number[]) => void
  drag: (id: number) => (e: React.DragEvent) => void
}) {
  const { assets, hero, rated, clock, build, active, activeIdx, taken, opening, routes, situ, few, add, addMany, drag } = props
  const p = active.phase
  // what you own by the end of this category (main path only)
  const owned = build.cats
    .slice(0, activeIdx + 1)
    .filter((c) => !c.optional)
    .flatMap((c) => c.items.map((i) => i.id))
  const paths = useMemo(() => nextPaths(owned, rated, assets, hero, clock, few), [owned.join(','), rated, assets, hero, clock, few])
  const best = rated.items
    .filter((r) => r.phase === p && r.matches >= 40 && !taken.has(r.item.id))
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
  const chip = (id: number, note?: string) => <Chip key={id} id={id} note={note} assets={assets} rated={rated} taken={taken} add={add} drag={drag} />
  return (
    <div className="gguide">
      <div className="gguidehead">
        <b>Helper: {active.name}</b>
        <small className="muted">
          {' '}
          {PHASE_NAMES[p]} · {PHASE_RANGE[p]} · click to add here, or drag
        </small>
      </div>
      {p === 0 && (
        <>
          <h4>How the lane is played</h4>
          <LaneGuide assets={assets} opening={opening} routes={routes} rated={rated} onOpen={add} onRoute={addMany} />
          <p className="muted small">Click an item to add it, or a whole route to add every item of it.</p>
        </>
      )}
      {owned.length > 0 && (
        <>
          <h4>
            What next ({owned.length} items, {compact(owned.reduce((s, id) => s + (assets.itemById.get(id)?.cost ?? 0), 0))} souls so far)
          </h4>
          {paths.map((x) => (
            <div key={x.id} className="gpath">
              <small>
                <b>{x.label}</b> <span className="muted">· {compact(x.cost)} · ~{Math.round(x.minute)}m</span>{' '}
                <button className="link" onClick={() => addMany(x.items)}>
                  add all
                </button>
              </small>
              <div className="gchips">{x.items.map((id) => chip(id))}</div>
            </div>
          ))}
        </>
      )}
      <h4>Best {PHASE_NAMES[p].toLowerCase()} items</h4>
      <div className="gchips">{best.map((r) => chip(r.item.id))}</div>
      {situ?.[p]?.length ? (
        <>
          <h4>Situational</h4>
          <div className="gchips">{situ[p].map((s) => chip(s.id, situWhy(assets.itemById.get(s.id))))}</div>
        </>
      ) : null}
    </div>
  )
}

/** Every item like the in-game shop: weapon / vitality / spirit, by tier, best Score first. */
function Shop({ assets, rated, taken, target, add, drag }: { assets: Assets; rated: RatedSet; taken: Set<number>; target: string; add: (id: number) => void; drag: (id: number) => (e: React.DragEvent) => void }) {
  const [slot, setSlot] = useState<Item['slot']>('weapon')
  const [q, setQ] = useState('')
  const items = assets.items.filter((i) => (q ? i.name.toLowerCase().includes(q.toLowerCase()) : i.slot === slot))
  const score = (id: number) => rated.byId.get(id)?.score ?? -9
  return (
    <div className="gshop">
      <div className="gshophead">
        <b>Shop</b>
        {SLOT_ORDER.map((s) => (
          <button key={s} className={`tab slot-${s}${s === slot && !q ? ' on' : ''}`} onClick={() => (setSlot(s), setQ(''))}>
            {SLOT_INFO[s].label}
          </button>
        ))}
        <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <p className="muted small">Adds to: {target}</p>
      <div className="gtiers">
        {[1, 2, 3, 4].map((t) => (
          <div key={t} className="gtier">
            <small className="muted">Tier {t}</small>
            {items
              .filter((i) => i.tier === t)
              .sort((a, b) => score(b.id) - score(a.id))
              .map((i) => {
                const r = rated.byId.get(i.id)
                return (
                  <div key={i.id} className={`gshopitem slot-${i.slot}${taken.has(i.id) ? ' have' : ''}`} draggable onDragStart={drag(i.id)} onClick={() => add(i.id)} title={r ? tip(r) : i.name}>
                    <img src={i.icon} alt="" draggable={false} />
                    <span>{i.name}</span>
                    {r ? <ScoreBadge points={r.points} /> : <small className="muted">–</small>}
                  </div>
                )
              })}
          </div>
        ))}
      </div>
    </div>
  )
}

/** Ability point order: click abilities in the order you spend points (1st = unlock, up to 3 upgrades). */
function Abilities({ assets, build, update, choices, common }: { assets: Assets; build: Build; update: (b: Build) => void; choices: number[]; common: number[] }) {
  const set = (abilities: number[]) => update({ ...build, abilities })
  const count = (id: number) => build.abilities.filter((x) => x === id).length
  return (
    <div className="gabil">
      <div className="gabilhead">
        <b>Ability order</b>
        <small className="muted"> click in the order you spend points (unlock, then 3 upgrades each)</small>
      </div>
      <div className="gabilpick">
        {choices.map((id) => {
          const a = assets.abilityById.get(id)
          return (
            <button key={id} disabled={count(id) >= 4} onClick={() => set([...build.abilities, id])} title={a?.name}>
              {a?.icon ? <img src={a.icon} alt="" /> : null} {a?.name} <small className="muted">{count(id)}/4</small>
            </button>
          )
        })}
        <button className="link" onClick={() => set(build.abilities.slice(0, -1))} disabled={!build.abilities.length}>
          undo
        </button>
        <button className="link" onClick={() => set(common)} disabled={!common.length}>
          most played order
        </button>
        <button className="link" onClick={() => set([])} disabled={!build.abilities.length}>
          clear
        </button>
      </div>
      {build.abilities.length > 0 && (
        <div className="gabilseq">
          {build.abilities.map((id, i) => {
            const a = assets.abilityById.get(id)
            return (
              <span key={i} className="gabilstep" title={`${i + 1}. ${a?.name}`}>
                {a?.icon ? <img src={a.icon} alt={a.name} /> : '?'}
                <small>{i + 1}</small>
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

export { emptyBuild }

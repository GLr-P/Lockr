// The build sheet: the whole build step by step, laid out like Deadlock's in-game build page. 1 Lane, 2 Mid-game core,
// 3 Late-game core, 4 Optional, then situational groups and the ability order. Starts as the suggested build; every step
// can be edited (saved per hero). Investment and power spikes are worked out for whatever is on the sheet.
import { useMemo, useState } from 'react'
import type { Assets, Hero, Item } from '../data'
import type { Ctx } from '../helperData'
import { compact, pct } from '../stats'
import { NextItems, SLOT_INFO } from './Designer'
import { ownership, paid, situational, SLOTS, SPIKE_AT, type Clock, type Group, type SheetSteps, type SpikePlan } from './sheet'
import { tip, type Rated, type RatedSet } from './shared'

export type StepKey = keyof SheetSteps | 'extra'
export type Sheet = SheetSteps & { extra: number[] }

const STEPS: { key: StepKey; name: string; range: string; phases: number[]; hint: string }[] = [
  { key: 'lane', name: 'Lane', range: '0–9 min', phases: [0], hint: 'Cheap items for the laning phase. Items that later upgrade into your core cost nothing extra.' },
  { key: 'mid', name: 'Mid-game core', range: '9–30 min', phases: [1, 2], hint: 'Finish the power spike first, then the core items in the order players buy them.' },
  { key: 'late', name: 'Late-game core', range: '30 min+', phases: [3], hint: 'The big items that win long games.' },
  { key: 'extra', name: 'Optional', range: 'any time', phases: [0, 1, 2, 3], hint: 'Your own picks: add situational items from below, or any item with +.' },
]

export const sheetKey = (heroId: number) => `lockr:sheet:${heroId}`
export function loadSheet(heroId: number): Sheet | null {
  try {
    const s = JSON.parse(localStorage.getItem(sheetKey(heroId)) ?? 'null')
    return s && Array.isArray(s.lane) ? { lane: s.lane, mid: s.mid ?? [], late: s.late ?? [], extra: s.extra ?? [] } : null
  } catch {
    return null
  }
}

interface Moment {
  id: number
  step: StepKey
  paidSouls: number // souls spent so far (this item included)
  minute: number
  consumedBy?: number
  upgradesFrom: number[]
  sold?: boolean
  spike?: Item['slot'] // this buy reaches 4,800 in that slot
  invest: Record<Item['slot'], number>
}

/** Walk the sheet in buy order: souls spent, upgrade paths, sells, investment after each buy and where the spikes land. */
function timeline(sheet: Sheet, assets: Assets, clock: Clock, value: (id: number) => number): Moment[] {
  const order: { id: number; step: StepKey }[] = (['lane', 'mid', 'late', 'extra'] as StepKey[]).flatMap((k) => sheet[k].map((id) => ({ id, step: k })))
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
    out.push({ id: o.id, step: o.step, paidSouls: souls, minute: clock.minuteAt(souls), consumedBy: owned[i].consumedBy, upgradesFrom: from, sold: owned[i].sold, spike, invest: { ...invest } })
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
  setSheet: (s: Sheet | null) => void
  enemies: number[]
  onOpen: (id: number) => void
  abilities: React.ReactNode
  endSouls: number
}) {
  const { assets, ctx, hero, rated, clock, sheet, custom, spike, setSheet, enemies, onOpen, abilities, endSouls } = props
  const [adding, setAdding] = useState<StepKey | null>(null)
  const [copied, setCopied] = useState(false)

  const times = useMemo(() => (sheet && clock ? timeline(sheet, assets, clock, (id) => rated?.byId.get(id)?.score ?? -9) : []), [sheet, clock, assets, rated])
  const all = sheet ? [...sheet.lane, ...sheet.mid, ...sheet.late, ...sheet.extra] : []
  const groups = useMemo(() => (rated ? situational(rated, assets, new Set(all), enemies) : []), [rated, assets, all.join(','), enemies])

  if (!rated || !sheet || !clock) return <p className="muted small">Working out the build…</p>

  const edit = (k: StepKey, ids: number[]) => setSheet({ ...sheet, [k]: ids })
  const remove = (id: number) => setSheet({ lane: sheet.lane.filter((x) => x !== id), mid: sheet.mid.filter((x) => x !== id), late: sheet.late.filter((x) => x !== id), extra: sheet.extra.filter((x) => x !== id) })
  const add = (k: StepKey, id: number) => !all.includes(id) && edit(k, [...sheet[k], id])
  const move = (k: StepKey, i: number, d: -1 | 1) => {
    const ids = [...sheet[k]]
    const j = i + d
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    edit(k, ids)
  }

  const held = times.filter((t) => !t.consumedBy && !t.sold).length
  const spikes = times.filter((t) => t.spike)
  const last = times[times.length - 1]
  const total = last?.paidSouls ?? 0
  const name = (id: number) => assets.itemById.get(id)?.name ?? '?'

  const asText = () => {
    const lines = [`${hero.name} build (Lockr)`]
    for (const s of STEPS) if (sheet[s.key].length) lines.push(`${s.name}: ${sheet[s.key].map(name).join(' > ')}`)
    for (const t of spikes) lines.push(`${SLOT_INFO[t.spike!].label} ${SPIKE_AT.toLocaleString()} spike at about ${Math.round(t.minute)} min (${name(t.id)})`)
    lines.push(location.href)
    return lines.join('\n')
  }

  return (
    <div className="sheet">
      <div className="designbar">
        <span>
          <b>{all.length}</b> items · <b>{held}</b>/{SLOTS} slots at the end · <b>{compact(total)}</b> souls
          {last && <span className="muted"> · done at about {Math.round(last.minute)} min</span>}
        </span>
        <button onClick={() => navigator.clipboard.writeText(asText()).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>{copied ? 'Copied' : 'Copy build'}</button>
        {custom ? (
          <button className="link" onClick={() => setSheet(null)}>
            back to suggested
          </button>
        ) : (
          <span className="muted small">Suggested from {compact(rated.items.reduce((a, r) => Math.max(a, r.matches), 0))}+ games. Edit anything: it's saved for this hero.</span>
        )}
      </div>
      {total > endSouls * 1.15 && (
        <p className="warn small">
          The full sheet costs {compact(total)} souls; games here end at about {compact(endSouls)} on average, so the last items often don't get bought.
        </p>
      )}

      <SpikeBox assets={assets} hero={hero} spikes={spikes} plan={custom ? null : spike} />

      {STEPS.map((s, si) => {
        const mine = times.filter((t) => t.step === s.key)
        const options = rated.items
          .filter((r) => s.phases.includes(r.phase) && !all.includes(r.item.id))
          .sort((a, b) => b.score - a.score)
          .slice(0, 12)
        const end = mine[mine.length - 1]
        const start = times[times.indexOf(mine[0]) - 1]
        const souls = end ? end.paidSouls - (start?.paidSouls ?? 0) : 0
        return (
          <div key={s.key} className="sheetstep">
            <div className="phasehead">
              <span className="phasenum">{si + 1}</span>
              <div>
                <b>{s.name}</b>
                <small className="muted">
                  {s.range}
                  {end ? ` · ${compact(souls)} souls · done at about ${Math.round(end.minute)} min` : ''}
                </small>
              </div>
              <span className="muted small sheethint">{s.hint}</span>
            </div>
            <div className="sheetitems">
              {mine.map((t, i) => (
                <SheetCard key={t.id} t={t} r={rated.byId.get(t.id)} assets={assets} onOpen={onOpen} onRemove={() => remove(t.id)} onMove={(d) => move(s.key, i, d)} />
              ))}
              <button className="sheetadd" onClick={() => setAdding(adding === s.key ? null : s.key)} title="Add an item to this step">
                +
              </button>
            </div>
            {adding === s.key && (
              <div className="sheetpicker">
                <span className="muted small">Best items for this step that aren't on the sheet (click to add):</span>
                <div>
                  {options.map((r) => (
                    <button key={r.item.id} className={`itemicon slot-${r.item.slot}`} title={tip(r)} onClick={() => add(s.key, r.item.id)}>
                      <img src={r.item.icon} alt={r.item.name} />
                    </button>
                  ))}
                  {!options.length && <span className="muted small">No more items with enough games.</span>}
                </div>
              </div>
            )}
            {end && <InvestLine hero={hero} invest={end.invest} />}
          </div>
        )
      })}

      <h3 className="sheeth">Situational</h3>
      <p className="muted small">Buy these when the game calls for it. Click an item for details, + puts it under Optional.</p>
      <div className="sitgrid">
        {groups.map((g) => (
          <SitGroup key={g.id} g={g} onOpen={onOpen} onAdd={(id) => add('extra', id)} />
        ))}
      </div>

      <h3 className="sheeth">Ability order</h3>
      {abilities}

      <h3 className="sheeth">Best next items for this sheet</h3>
      <NextItems assets={assets} ctx={ctx} build={all} rated={rated} onAdd={(id) => add('extra', id)} onOpen={onOpen} />
    </div>
  )
}

function SheetCard({ t, r, assets, onOpen, onRemove, onMove }: { t: Moment; r?: Rated; assets: Assets; onOpen: (id: number) => void; onRemove: () => void; onMove: (d: -1 | 1) => void }) {
  const it = assets.itemById.get(t.id)!
  const into = t.consumedBy ? assets.itemById.get(t.consumedBy)?.name : undefined
  return (
    <div className={`sheetcard slot-${it.slot}${t.sold || t.consumedBy ? ' gone' : ''}${t.spike ? ' spikecard' : ''}`} title={r ? tip(r) : it.name}>
      <img src={it.icon} alt={it.name} onClick={() => onOpen(it.id)} />
      <span className="sheetname" onClick={() => onOpen(it.id)}>
        {it.name}
      </span>
      <small className="muted">
        {compact(it.cost)}
        {r && (
          <>
            {' · '}
            <span className={r.sure > 0 ? 'good' : r.sure < 0 ? 'bad' : ''}>{pct(r.wins / r.matches, 0)}</span>
          </>
        )}{' '}
        · {Math.round(t.minute)}m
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

function SpikeBox({ assets, hero, spikes, plan }: { assets: Assets; hero: Hero; spikes: Moment[]; plan: SpikePlan | null }) {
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
          <span className="itemname" onClick={() => onOpen(item.id)} title={r ? tip(r) : item.name}>
            {item.name}
            <small className="muted">
              {compact(item.cost)}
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
                <th>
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

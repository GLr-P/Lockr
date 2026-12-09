// Design your own build: pick items into 12 slots, see souls per slot and the investment bonuses they unlock, and get
// the best next items for what you already have (from games where players bought the same items).
import { useMemo, useState } from 'react'
import { useLoad } from '../BuildExplorer'
import type { Assets, Hero, Item } from '../data'
import { heroItems, minGames, type Ctx, type TimingRow } from '../helperData'
import { compact, pct, signedPct, wilson } from '../stats'
import type { RatedSet } from './shared'
import { binBase, spikeEnd } from './Spikes'

export const SLOTS = 12
const NEXT_FROM = 3 // the next-item search uses the last few items you added (more would leave too few games)

export const SLOT_INFO: Record<Item['slot'], { label: string; unit: (b: number) => string }> = {
  weapon: { label: 'Weapon', unit: (b) => `+${b}% weapon damage` },
  vitality: { label: 'Vitality', unit: (b) => `+${b}% base health` },
  spirit: { label: 'Spirit', unit: (b) => `+${b} spirit power` },
}

export function Designer(props: {
  assets: Assets
  ctx: Ctx
  hero: Hero
  rated: RatedSet | null
  timing: TimingRow[] | null
  build: number[]
  setBuild: (ids: number[]) => void
  onOpen: (id: number) => void
  endSouls: number
}) {
  const { assets, ctx, hero, rated, timing, build, setBuild, onOpen, endSouls } = props
  const [copied, setCopied] = useState(false)
  const items = build.map((id) => assets.itemById.get(id)).filter((i): i is Item => !!i)
  const total = items.reduce((a, i) => a + i.cost, 0)
  const timingBase = useMemo(() => (timing ? binBase(timing) : null), [timing])
  const suggested = rated?.phases.flatMap((p) => p.core.map((r) => r.item.id)).slice(0, SLOTS) ?? []

  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= build.length) return
    const next = [...build]
    ;[next[i], next[j]] = [next[j], next[i]]
    setBuild(next)
  }
  const add = (id: number) => !build.includes(id) && setBuild([...build, id])
  const copy = () => {
    const text = `${hero.name} build (Lockr): ${items.map((i) => i.name).join(' > ')}\n${location.href}`
    void navigator.clipboard.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))
  }

  const warnings: string[] = []
  if (items.length > SLOTS) warnings.push(`${items.length} items but only ${SLOTS} slots: you'll have to sell some.`)
  if (items.length >= 6 && total > endSouls * 1.15)
    warnings.push(`The full build costs ${compact(total)} souls; games here end at about ${compact(endSouls)} on average, so the last items often don't get bought.`)
  const bySlot = { weapon: 0, vitality: 0, spirit: 0 }
  for (const i of items) bySlot[i.slot] += i.cost
  if (items.length >= 5 && bySlot.vitality === 0) warnings.push('No vitality items: little survivability.')

  return (
    <div className="designer">
      <div className="slots">
        {Array.from({ length: Math.max(SLOTS, items.length) }, (_, i) => {
          const it = items[i]
          if (!it) return <div key={i} className="slot empty" />
          const end = timing ? spikeEnd(timing, it.id, minGames(ctx, 100, 5), timingBase ?? undefined) : null
          return (
            <div key={it.id} className={`slot slot-${it.slot}`} title={`${it.name} · ${it.cost.toLocaleString()} souls${end ? ` · best bought by ${end} min` : ''}`}>
              <img src={it.icon} alt={it.name} onClick={() => onOpen(it.id)} />
              <small>{i + 1}</small>
              <div className="slotbtns">
                <button onClick={() => move(i, -1)} title="Earlier">
                  ‹
                </button>
                <button onClick={() => setBuild(build.filter((x) => x !== it.id))} title="Remove">
                  ×
                </button>
                <button onClick={() => move(i, 1)} title="Later">
                  ›
                </button>
              </div>
            </div>
          )
        })}
      </div>
      <div className="designbar">
        <span>
          <b>{items.length}</b>/{SLOTS} items · <b>{compact(total)}</b> souls
        </span>
        <button onClick={() => setBuild(suggested)} disabled={!suggested.length}>
          Start from suggested build
        </button>
        <button onClick={copy} disabled={!items.length}>
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button className="link" onClick={() => setBuild([])} disabled={!items.length}>
          clear
        </button>
        <span className="muted small">Click items anywhere on this page to see them; use “+” to add.</span>
      </div>
      {warnings.map((w) => (
        <p key={w} className="warn small">
          {w}
        </p>
      ))}

      <Investment hero={hero} bySlot={bySlot} />

      <h4>Best next items {items.length > 0 ? 'for your build' : ''}</h4>
      <NextItems assets={assets} ctx={ctx} build={build} rated={rated} onAdd={add} onOpen={onOpen} />
    </div>
  )
}

/** Souls spent per slot and the investment bonuses reached; 4,800 is the big jump for every slot. */
export function Investment({ hero, bySlot }: { hero: Hero; bySlot: Record<Item['slot'], number> }) {
  return (
    <div className="invest">
      {(['weapon', 'vitality', 'spirit'] as const).map((slot) => {
        const tiers = hero.investments[slot]
        if (!tiers.length) return null
        const spent = bySlot[slot]
        const reached = tiers.filter((t) => spent >= t.at).pop()
        const next = tiers.find((t) => spent < t.at)
        const max = tiers[Math.min(tiers.length - 1, 7)].at // the bar runs to 16,000; past that it's just full
        return (
          <div key={slot} className={`investrow slot-${slot}`}>
            <span className="investlabel">{SLOT_INFO[slot].label}</span>
            <span className="investtrack">
              <span className="investfill" style={{ width: `${Math.min(100, (spent / max) * 100)}%` }} />
              {tiers
                .filter((t) => t.at <= max)
                .map((t) => (
                  <span key={t.at} className={`tick ${t.at === 4800 ? 'big' : ''}`} style={{ left: `${(t.at / max) * 100}%` }} title={`${t.at.toLocaleString()} souls: ${SLOT_INFO[slot].unit(t.bonus)}`} />
                ))}
            </span>
            <span className="small">
              {compact(spent)} · {reached ? SLOT_INFO[slot].unit(reached.bonus) : 'no bonus yet'}
              {next && (
                <span className="muted">
                  {' '}
                  · {compact(next.at - spent)} more for {SLOT_INFO[slot].unit(next.bonus)}
                  {next.at === 4800 && ' (big spike)'}
                </span>
              )}
            </span>
          </div>
        )
      })}
    </div>
  )
}

export function NextItems({ assets, ctx, build, rated, onAdd, onOpen }: { assets: Assets; ctx: Ctx; build: number[]; rated: RatedSet | null; onAdd: (id: number) => void; onOpen: (id: number) => void }) {
  const have = build.slice(-NEXT_FROM)
  const key = [ctx.heroId, ctx.source, JSON.stringify(ctx.filters), JSON.stringify(ctx.style), have.join(',')].join('|')
  const data = useLoad(() => heroItems(ctx, have), [key])

  const list = useMemo(() => {
    if (!data.data || !data.data.games) return []
    const base = data.data.wins / data.data.games
    const minN = minGames(ctx, 100, 3)
    const rows = data.data.rows
      .filter((r) => !build.includes(r.item_id) && assets.itemById.has(r.item_id) && r.matches >= minN)
      .map((r) => {
        const [lo] = wilson(r.wins, r.matches)
        return { item: assets.itemById.get(r.item_id)!, wr: r.wins / r.matches, sureLift: lo - base, pick: r.matches / data.data!.games, matches: r.matches, buy: r.avg_buy_time_s ?? 0 }
      })
    const z = (v: number[]) => {
      const m = v.reduce((a, x) => a + x, 0) / (v.length || 1)
      const sd = Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length || 1)) || 1
      return v.map((x) => (x - m) / sd)
    }
    const zl = z(rows.map((r) => r.sureLift))
    const zp = z(rows.map((r) => Math.sqrt(r.pick)))
    return rows
      .map((r, i) => ({ ...r, score: 0.55 * zl[i] + 0.45 * zp[i], base }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)
  }, [data.data, build, assets, ctx])

  if (data.error) return <p className="error small">Couldn't load: {data.error}</p>
  if (!data.data) return <p className="muted small">Finding what fits…</p>
  if (!list.length) return <p className="muted small">Too few games with these items to suggest more. Remove one or widen the data.</p>
  return (
    <>
      <p className="muted small">
        From {compact(data.data.games)} games {have.length ? `where players bought ${have.map((id) => assets.itemById.get(id)?.name).join(' + ')}` : 'on this hero'}. Win rate
        against {pct(list[0].base)} for all those games.
      </p>
      <div className="nextlist">
        {list.map((r) => {
          const phase = rated?.byId.get(r.item.id)?.phase
          return (
            <div key={r.item.id} className={`nextitem slot-${r.item.slot}`}>
              <img src={r.item.icon} alt="" onClick={() => onOpen(r.item.id)} />
              <span className="itemname" onClick={() => onOpen(r.item.id)}>
                {r.item.name}
                <small className="muted">
                  <span className={r.sureLift > 0 ? 'good' : r.wr < r.base ? 'bad' : ''}>
                    {pct(r.wr)} ({signedPct(r.wr - r.base)})
                  </span>{' '}
                  · {pct(r.pick, 0)} buy{phase !== undefined ? ` · ${['lane', 'early', 'mid game', 'late game'][phase]}` : ''}
                </small>
              </span>
              <button className="add" onClick={() => onAdd(r.item.id)} title="Add to your build">
                +
              </button>
            </div>
          )
        })}
      </div>
    </>
  )
}

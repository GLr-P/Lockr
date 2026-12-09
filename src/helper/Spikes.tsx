// Power spikes and timing: how an item's win rate changes with the minute it was bought, and the investment jumps.
import { useMemo } from 'react'
import type { Assets, Hero } from '../data'
import { minGames, type Ctx, type TimingRow } from '../helperData'
import { compact, pct } from '../stats'
import { SLOT_INFO } from './Designer'
import type { RatedSet } from './shared'

const BIN = 5 // minutes per bar
const BINS = 9 // 0–45 min

interface Bin {
  from: number
  wins: number
  matches: number
}

function bins(timing: TimingRow[], itemId: number): Bin[] {
  const out: Bin[] = Array.from({ length: BINS }, (_, i) => ({ from: i * BIN, wins: 0, matches: 0 }))
  for (const r of timing) {
    if (r.item_id !== itemId) continue
    const b = out[Math.min(BINS - 1, Math.floor(r.bucket / BIN))]
    b.wins += r.wins
    b.matches += r.matches
  }
  return out
}

/** Win rate of all items bought in each time bin: buying anything late wins less (you're behind), so items are compared with that. */
export function binBase(timing: TimingRow[]): number[] {
  const out = bins(timing, -1)
  for (const r of timing) {
    const b = out[Math.min(BINS - 1, Math.floor(r.bucket / BIN))]
    b.wins += r.wins
    b.matches += r.matches
  }
  return out.map((b) => (b.matches ? b.wins / b.matches : 0.5))
}

/** The minute an item stops winning at least `base` when bought (null if it never does or too few games). */
export function spikeEnd(timing: TimingRow[], itemId: number, minN: number, base: number[] = binBase(timing)): number | null {
  let end: number | null = null
  let i = -1
  // end of the first run of strong bins: past it, buying the item no longer wins (sparse bins are skipped)
  for (const b of bins(timing, itemId)) {
    i++
    if (b.matches < minN) continue
    if (b.wins / b.matches >= base[i]) end = b.from + BIN
    else if (end !== null) break
  }
  return end
}

export function Spikes(props: { assets: Assets; ctx: Ctx; hero: Hero; rated: RatedSet; timing: TimingRow[] | null; onOpen: (id: number) => void }) {
  const { ctx, hero, rated, timing, onOpen } = props
  const minN = minGames(ctx, 60, 3)
  const base = useMemo(() => (timing ? binBase(timing) : []), [timing])
  const rows = useMemo(() => {
    if (!timing) return []
    const items = rated.phases.flatMap((p) => p.core.map((r) => r.item))
    return items.map((item) => {
      const bs = bins(timing, item.id)
      const end = spikeEnd(timing, item.id, minN, base)
      return { item, bs, end }
    })
  }, [timing, rated, minN, base])

  return (
    <>
      <p className="muted small">
        Win rate by the minute the item was bought, for the suggested core items. Each bar is 5 minutes (0 to 45). Green bars win more than other items
        bought in the same minutes, red bars less: the item is strongest while the bars stay green. Faded bars have few games.
      </p>
      {!timing && <p className="muted small">Loading timings…</p>}
      <div className="spikes">
        {rows.map(({ item, bs, end }) => {
          const max = Math.max(...bs.map((b) => b.matches), 1)
          return (
            <div key={item.id} className={`spikerow slot-${item.slot}`}>
              <img src={item.icon} alt="" onClick={() => onOpen(item.id)} />
              <span className="itemname" onClick={() => onOpen(item.id)}>
                {item.name}
                <small className="muted">{end ? `strong if bought by ${end} min` : 'no clear window'}</small>
              </span>
              <span className="spikebars">
                {bs.map((b, i) => {
                  const wr = b.matches ? b.wins / b.matches : 0
                  const ok = b.matches >= minN
                  const avg = base[i]
                  return (
                    <span
                      key={b.from}
                      className={`sbar ${!ok ? 'few' : wr >= avg ? 'good' : 'bad'}`}
                      style={{ height: `${ok ? Math.max(8, Math.min(100, 50 + (wr - avg) * 500)) : 8}%`, opacity: ok ? 0.35 + 0.65 * Math.sqrt(b.matches / max) : 0.2 }}
                      title={`Bought ${b.from}–${b.from + BIN} min: ${b.matches ? pct(wr) : '–'} win vs ${pct(avg)} for any item bought then · ${compact(b.matches)} games`}
                    />
                  )
                })}
              </span>
            </div>
          )
        })}
      </div>
      <div className="spikeaxis small muted">
        {Array.from({ length: BINS }, (_, i) => (
          <span key={i}>{i * BIN}</span>
        ))}
      </div>
      <h4>Investment spikes</h4>
      <p className="muted small">
        Spending souls on one slot's items gives {hero.name} a bonus on top of the items. The biggest jump is at 4,800 souls in a slot:
      </p>
      <ul className="plain small">
        {(['weapon', 'vitality', 'spirit'] as const).map((slot) => {
          const t = hero.investments[slot]
          const before = t.filter((x) => x.at < 4800).pop()
          const at = t.find((x) => x.at === 4800)
          if (!at) return null
          return (
            <li key={slot}>
              <b>{SLOT_INFO[slot].label}</b>: {before ? SLOT_INFO[slot].unit(before.bonus) : 'nothing'} → {SLOT_INFO[slot].unit(at.bonus)} at 4,800 souls
            </li>
          )
        })}
      </ul>
    </>
  )
}

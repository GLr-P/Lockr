import { useEffect, useMemo, useState } from 'react'
import { get } from './api'
import { filterParams, type Assets, type Filters, type Item } from './data'
import { clock, compact, pct, signedPct, toItemRows, type ItemRow, type RawItemStat } from './stats'

interface HeroStat {
  hero_id: number
  wins: number
  matches: number
}

type SortKey = 'pickRate' | 'winRate' | 'delta' | 'confident' | 'avgBuyS' | 'matches'
type SlotFilter = 'all' | Item['slot']

const MIN_SAMPLE = 100 // rows with fewer matches are shown faded

export function BuildExplorer({
  assets,
  filters,
  heroId,
  have,
  setHave,
}: {
  assets: Assets
  filters: Filters
  heroId: number
  have: number[]
  setHave: (ids: number[]) => void
}) {
  const [rows, setRows] = useState<ItemRow[] | null>(null)
  const [base, setBase] = useState<{ wins: number; matches: number } | null>(null)
  const [error, setError] = useState('')
  const [sort, setSort] = useState<SortKey>('pickRate')
  const [slot, setSlot] = useState<SlotFilter>('all')
  const [tier, setTier] = useState(0)
  const [search, setSearch] = useState('')

  useEffect(() => {
    let live = true
    setRows(null)
    setError('')
    const p = filterParams(filters, assets)
    const include = have.length ? have : undefined
    Promise.all([
      get<HeroStat[]>('/v1/analytics/hero-stats', { ...p, include_item_ids: include }),
      get<RawItemStat[]>('/v1/analytics/item-stats', { ...p, hero_id: heroId, include_item_ids: include, min_matches: 20 }),
    ])
      .then(([heroStats, items]) => {
        if (!live) return
        const h = heroStats.find((s) => s.hero_id === heroId) ?? { wins: 0, matches: 0 }
        setBase({ wins: h.wins, matches: h.matches })
        const known = items.filter((i) => assets.itemById.has(i.item_id) && !have.includes(i.item_id))
        setRows(toItemRows(known, h.wins, h.matches))
      })
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [assets, filters, heroId, have])

  const shown = useMemo(() => {
    if (!rows) return []
    const q = search.trim().toLowerCase()
    const out = rows.filter((r) => {
      const it = assets.itemById.get(r.itemId)!
      return (slot === 'all' || it.slot === slot) && (!tier || it.tier === tier) && (!q || it.name.toLowerCase().includes(q))
    })
    const key = (r: ItemRow) =>
      sort === 'confident' ? r.ci[0] - (r.winRate - r.delta) : sort === 'avgBuyS' ? -r.avgBuyS : r[sort]
    return out.sort((a, b) => key(b) - key(a))
  }, [rows, slot, tier, search, sort, assets])

  const baseWr = base && base.matches ? base.wins / base.matches : 0
  const heroName = assets.heroById.get(heroId)?.name ?? ''

  return (
    <section>
      <div className="have">
        <span className="label">{have.length ? 'Already bought:' : 'Click an item to see what to buy with it.'}</span>
        {have.map((id) => {
          const it = assets.itemById.get(id)
          return (
            <button key={id} className={`chip slot-${it?.slot}`} onClick={() => setHave(have.filter((x) => x !== id))} title="Remove">
              {it?.icon && <img src={it.icon} alt="" />}
              {it?.name ?? id} ✕
            </button>
          )
        })}
        {have.length > 0 && (
          <button className="link" onClick={() => setHave([])}>
            clear
          </button>
        )}
      </div>

      {base && (
        <p className="summary">
          <b>{heroName}</b>
          {have.length ? ' with these items' : ''}: <b>{pct(baseWr)}</b> win rate over <b>{compact(base.matches)}</b> matches.
          {have.length > 0 && ' Pick rate and win delta below are among those matches.'}
        </p>
      )}

      <div className="toolbar">
        <Seg value={slot} onChange={setSlot} options={[['all', 'All'], ['weapon', 'Weapon'], ['vitality', 'Vitality'], ['spirit', 'Spirit']]} />
        <Seg value={tier} onChange={setTier} options={[[0, 'Any tier'], [1, '800'], [2, '1.6k'], [3, '3.2k'], [4, '6.4k']]} />
        <input placeholder="Find item" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {error && <p className="error">Couldn't load stats: {error}</p>}
      {!rows && !error && <p className="muted">Loading…</p>}
      {rows && (
        <table className="items">
          <thead>
            <tr>
              <th>Item</th>
              <Th k="pickRate" sort={sort} setSort={setSort} title="Share of matches that bought it">
                Pick
              </Th>
              <Th k="winRate" sort={sort} setSort={setSort} title="Win rate of matches that bought it, with 95% range">
                Win rate
              </Th>
              <Th k="delta" sort={sort} setSort={setSort} title="Win rate minus the hero's base win rate">
                Delta
              </Th>
              <Th k="confident" sort={sort} setSort={setSort} title="Worst-case delta: the low end of the 95% range minus base. Sorts out lucky small samples">
                Sure delta
              </Th>
              <Th k="avgBuyS" sort={sort} setSort={setSort} title="Average game time it was bought">
                Bought at
              </Th>
              <Th k="matches" sort={sort} setSort={setSort}>
                Matches
              </Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const it = assets.itemById.get(r.itemId)!
              return (
                <tr key={r.itemId} className={r.matches < MIN_SAMPLE ? 'faded' : ''} onClick={() => setHave([...have, r.itemId])}>
                  <td className={`item slot-${it.slot}`}>
                    <img src={it.icon} alt="" loading="lazy" />
                    <span>{it.name}</span>
                    <small>{it.cost.toLocaleString()}</small>
                  </td>
                  <td>
                    <Bar value={r.pickRate} />
                    {pct(r.pickRate)}
                  </td>
                  <td title={`95% range ${pct(r.ci[0])} – ${pct(r.ci[1])}`}>{pct(r.winRate)}</td>
                  <td className={r.significant > 0 ? 'good' : r.significant < 0 ? 'bad' : ''}>{signedPct(r.delta)}</td>
                  <td className="muted">{signedPct(r.ci[0] - baseWr)}</td>
                  <td>{clock(r.avgBuyS)}</td>
                  <td className="muted">{compact(r.matches)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {rows && (
        <p className="muted small">
          Green/red delta: the whole 95% range is above/below the base win rate (not just luck). Faded rows have under {MIN_SAMPLE}{' '}
          matches. Items bought late show higher win rates partly because winning teams get rich; compare items bought at similar times.
        </p>
      )}
    </section>
  )
}

function Th({ k, sort, setSort, title, children }: { k: SortKey; sort: SortKey; setSort: (k: SortKey) => void; title?: string; children: React.ReactNode }) {
  return (
    <th className={`sortable ${sort === k ? 'active' : ''}`} onClick={() => setSort(k)} title={title}>
      {children}
    </th>
  )
}

function Bar({ value }: { value: number }) {
  return <span className="bar" style={{ width: `${Math.min(100, value * 100) * 0.5}px` }} />
}

export function Seg<T extends string | number>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="seg">
      {options.map(([v, label]) => (
        <button key={String(v)} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  )
}

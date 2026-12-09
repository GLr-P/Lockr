// "Data from": one simple picker for whose games the stats come from. Rank presets work everywhere; pros, the top
// players on the hero and your own games are extra choices where the page supports them.
import { useState } from 'react'
import type { Assets, Filters } from './data'
import type { Source } from './helperData'

const PRESETS = [
  { id: 'all', label: 'Everyone', sub: 'all ranks', min: 0, max: 11 },
  { id: 'oracle', label: 'Oracle+', sub: 'Oracle and up (default)', min: 8, max: 11 },
  { id: 'phantom', label: 'Phantom+', sub: 'Phantom and up', min: 9, max: 11 },
  { id: 'high', label: 'Ascendant+', sub: 'Ascendant & Eternus', min: 10, max: 11 },
  { id: 'top', label: 'Eternus', sub: 'highest rank only', min: 11, max: 11 },
] as const

const PEOPLE: { id: Exclude<Source, 'ranks'>; label: string; sub: string }[] = [
  { id: 'pros', label: 'Pros', sub: 'known pro players' },
  { id: 'stars', label: 'Top players', sub: 'best 25 on this hero' },
  { id: 'me', label: 'Just me', sub: 'your own games' },
]

export function DataPicker(props: {
  assets: Assets
  filters: Filters
  setRanks: (min: number, max: number) => void
  source?: Source
  setSource?: (s: Source) => void
  people?: Source[] // which people choices this page supports (default all)
}) {
  const { assets, filters, setRanks, source = 'ranks', setSource, people } = props
  const preset = PRESETS.find((p) => p.min === filters.minTier && p.max === filters.maxTier)
  const [custom, setCustom] = useState(!preset)
  const byRank = source === 'ranks'
  const customOn = byRank && (custom || !preset)

  const pickPreset = (p: (typeof PRESETS)[number]) => {
    setCustom(false)
    setRanks(p.min, p.max)
    setSource?.('ranks')
  }
  const clickRank = (t: number) => {
    const { minTier: lo, maxTier: hi } = filters
    if (t < lo) setRanks(t, hi)
    else if (t > hi) setRanks(lo, t)
    else if (t - lo <= hi - t) setRanks(t, hi)
    else setRanks(lo, t)
  }

  return (
    <div className="datapicker">
      <span className="dplabel">Data from</span>
      <div className="dpchips">
        {PRESETS.map((p) => (
          <button key={p.id} className={byRank && !customOn && preset?.id === p.id ? 'dpchip on' : 'dpchip'} onClick={() => pickPreset(p)}>
            <b>{p.label}</b>
            <small>{p.sub}</small>
          </button>
        ))}
        <button
          className={customOn ? 'dpchip on' : 'dpchip'}
          onClick={() => {
            setCustom(true)
            setSource?.('ranks')
          }}
        >
          <b>Pick ranks</b>
          <small>{customOn ? `${assets.ranks.find((r) => r.tier === filters.minTier)?.name} – ${assets.ranks.find((r) => r.tier === filters.maxTier)?.name}` : 'choose a range'}</small>
        </button>
        {setSource &&
          PEOPLE.filter((p) => !people || people.includes(p.id)).map((p) => (
            <button key={p.id} className={source === p.id ? 'dpchip people on' : 'dpchip people'} onClick={() => setSource(p.id)}>
              <b>{p.label}</b>
              <small>{p.sub}</small>
            </button>
          ))}
      </div>
      {customOn && (
        <div className="rankstrip">
          {assets.ranks.map((r) => {
            const inside = r.tier >= filters.minTier && r.tier <= filters.maxTier
            const end = r.tier === filters.minTier || r.tier === filters.maxTier
            return (
              <button key={r.tier} className={`rk ${inside ? 'in' : ''} ${end ? 'end' : ''}`} onClick={() => clickRank(r.tier)} title={r.name}>
                {r.icon ? <img src={r.icon} alt="" /> : <span className="rkdot" />}
                <small>{r.name}</small>
              </button>
            )
          })}
          <span className="muted small">Click a rank to move the lowest or highest end.</span>
        </div>
      )}
    </div>
  )
}

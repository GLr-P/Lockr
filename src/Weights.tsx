// Adjustable score weights: sliders saved in the browser, with a reset to the defaults.
import { useState } from 'react'

export interface WeightDef<K extends string> {
  key: K
  label: string
  hint?: string
  def: number // default, 0-100
}

export function useWeights<K extends string>(storageKey: string, defs: readonly WeightDef<K>[]) {
  const defaults = Object.fromEntries(defs.map((d) => [d.key, d.def])) as Record<K, number>
  const [w, setW] = useState<Record<K, number>>(() => {
    try {
      return { ...defaults, ...JSON.parse(localStorage.getItem(storageKey) ?? '{}') }
    } catch {
      return defaults
    }
  })
  const update = (next: Record<K, number>) => {
    setW(next)
    localStorage.setItem(storageKey, JSON.stringify(next))
  }
  const isDefault = defs.every((d) => w[d.key] === d.def)
  return { w, set: (k: K, v: number) => update({ ...w, [k]: v }), reset: () => update(defaults), isDefault }
}

export function WeightsPanel<K extends string>({
  defs,
  weights,
  title = 'Weights',
}: {
  defs: readonly WeightDef<K>[]
  weights: ReturnType<typeof useWeights<K>>
  title?: string
}) {
  const { w, set, reset, isDefault } = weights
  return (
    <details className="weights">
      <summary className="small">
        {title}
        {!isDefault && <span className="muted"> (changed)</span>}
      </summary>
      <div className="weightgrid">
        {defs.map((d) => (
          <label key={d.key} title={d.hint}>
            <span>{d.label}</span>
            <input type="range" min={0} max={100} step={5} value={w[d.key]} onChange={(e) => set(d.key, Number(e.target.value))} />
            <span className="num">{w[d.key]}</span>
          </label>
        ))}
      </div>
      <p className="small muted">
        0 ignores a stat; higher counts it more. Saved in this browser.{' '}
        {!isDefault && (
          <button className="link" onClick={reset}>
            reset to defaults
          </button>
        )}
      </p>
    </details>
  )
}

// Patches tab: every recent update with its changes sorted into heroes, items and general, plus when each hero last changed.
import { useMemo, useState } from 'react'
import type { Assets, Patch } from './data'

interface Parsed {
  patch: Patch
  t: number
  heroes: Map<number, string[]>
  items: Map<number, string[]>
  general: string[]
}

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')

function parse(p: Patch, assets: Assets): Parsed {
  const lines = decode(p.content.replace(/<[^>]+>/g, '\n'))
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('-'))
    .map((l) => l.replace(/^-\s*/, ''))
  const heroByName = new Map(assets.heroes.map((h) => [h.name.toLowerCase(), h.id]))
  const itemByName = new Map([...assets.itemById.values()].map((i) => [i.name.toLowerCase(), i.id]))
  const out: Parsed = { patch: p, t: Date.parse(p.pub_date) / 1000, heroes: new Map(), items: new Map(), general: [] }
  for (const l of lines) {
    const name = l.split(':')[0].trim().toLowerCase()
    const h = heroByName.get(name)
    const i = itemByName.get(name)
    const rest = l.slice(l.indexOf(':') + 1).trim()
    if (h) out.heroes.set(h, [...(out.heroes.get(h) ?? []), rest])
    else if (i) out.items.set(i, [...(out.items.get(i) ?? []), rest])
    else out.general.push(l)
  }
  return out
}

export function Patches({ assets, heroId, openHero }: { assets: Assets; heroId: number; openHero: (id: number) => void }) {
  const parsed = useMemo(() => assets.patches.map((p) => parse(p, assets)), [assets])
  const [only, setOnly] = useState(0) // hero filter
  const [q, setQ] = useState('')
  const now = Date.now() / 1000
  const ago = (t: number) => {
    const d = Math.round((now - t) / 86400)
    return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`
  }
  const lastChange = [...assets.heroes]
    .map((h) => ({ h, c: assets.heroChanges.get(h.id) }))
    .sort((a, b) => (b.c?.t ?? 0) - (a.c?.t ?? 0))

  const needle = q.trim().toLowerCase()
  const match = (s: string) => !needle || s.toLowerCase().includes(needle)
  const shown = parsed.filter((p) => p.heroes.size + p.items.size + p.general.length > 0 || !only)

  return (
    <section className="patches">
      <h2>When each hero last changed</h2>
      <p className="muted small">Click a hero to see only its changes. Build helper stats start from each hero's last change by default.</p>
      <div className="herochanges">
        {lastChange.map(({ h, c }) => (
          <button key={h.id} className={only === h.id ? 'hc on' : 'hc'} onClick={() => setOnly(only === h.id ? 0 : h.id)} title={c ? c.title : 'No changes in the recent notes'}>
            <img src={h.icon} alt="" />
            <span>{h.name}</span>
            <small className="muted">{c ? ago(c.t) : 'not recently'}</small>
          </button>
        ))}
      </div>

      <div className="toolbar">
        <input className="herosearch" placeholder="Search the notes (item, ability, word)…" value={q} onChange={(e) => setQ(e.target.value)} />
        {only > 0 && (
          <>
            <span className="small">
              Only <b>{assets.heroById.get(only)?.name}</b>
            </span>
            <button className="link small" onClick={() => openHero(only)}>
              open its build helper
            </button>
            <button className="link small" onClick={() => setOnly(0)}>
              show all
            </button>
          </>
        )}
      </div>

      {shown.map((p) => {
        const heroes = [...p.heroes].filter(([id, ls]) => (!only || id === only) && ls.some(match))
        const items = only ? [] : [...p.items].filter(([id, ls]) => ls.some(match) || match(assets.itemById.get(id)?.name ?? ''))
        const general = only ? [] : p.general.filter(match)
        const total = p.heroes.size + p.items.size + p.general.length
        if ((only || needle) && !heroes.length && !items.length && !general.length) return null
        return (
          <article key={p.patch.link} className="patch">
            <header>
              <b>{p.patch.title.trim()}</b>
              <small className="muted">
                {new Date(p.t * 1000).toLocaleDateString()} · {ago(p.t)}
                {total > 0 && ` · ${p.heroes.size} heroes, ${p.items.size} items, ${p.general.length} other changes`}
              </small>
              <a className="small" href={p.patch.link} target="_blank" rel="noreferrer">
                full notes
              </a>
            </header>
            {total === 0 && <p className="muted small">The notes for this update are only on the website.</p>}
            {p.heroes.size > 0 && !only && (
              <div className="patchheroes">
                {[...p.heroes.keys()].map((id) => (
                  <img key={id} src={assets.heroById.get(id)?.icon} alt="" title={assets.heroById.get(id)?.name} onClick={() => setOnly(id)} />
                ))}
              </div>
            )}
            <PatchGroup title="Heroes" rows={heroes.map(([id, ls]) => ({ id, icon: assets.heroById.get(id)?.icon, name: assets.heroById.get(id)?.name ?? '', lines: ls.filter(match) }))} />
            <PatchGroup title="Items" rows={items.map(([id, ls]) => ({ id, icon: assets.itemById.get(id)?.icon, name: assets.itemById.get(id)?.name ?? '', lines: ls }))} />
            {general.length > 0 && (
              <details>
                <summary className="small">General ({general.length})</summary>
                <ul className="plain small">
                  {general.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </details>
            )}
          </article>
        )
      })}
      {heroId > 0 && null}
    </section>
  )
}

function PatchGroup({ title, rows }: { title: string; rows: { id: number; icon?: string; name: string; lines: string[] }[] }) {
  const [open, setOpen] = useState(rows.length <= 6)
  if (!rows.length) return null
  return (
    <div className="patchgroup">
      <button className="link small" onClick={() => setOpen(!open)}>
        {open ? '▾' : '▸'} {title} ({rows.length})
      </button>
      {open &&
        rows.map((r) => (
          <div key={r.id} className="patchrow">
            <span className="patchname">
              {r.icon && <img src={r.icon} alt="" />}
              {r.name}
            </span>
            <ul className="plain small">
              {r.lines.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          </div>
        ))}
    </div>
  )
}

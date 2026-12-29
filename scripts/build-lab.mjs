// Runs "Suggest a full build" for every hero and playstyle on live data and checks that each result makes sense
// and fits the in-game build screen.   node scripts/build-lab.mjs            all heroes, problems only
//                                      node scripts/build-lab.mjs Haze:gun   print whole builds ("Haze" = its best playstyle)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'

const here = path.dirname(fileURLToPath(import.meta.url))
const cache = path.join(here, '../node_modules/.cache/build-lab')
fs.mkdirSync(cache, { recursive: true })
const store = () => {
  const m = new Map()
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size } }
}
Object.assign(globalThis, { localStorage: store(), sessionStorage: store(), location: { hash: '', origin: '', pathname: '/', href: '' } })
globalThis.addEventListener ??= () => {}

const bundle = await rolldown({ input: path.join(here, 'lab/entry.ts'), platform: 'node', external: [/scene\.json/] })
const file = path.join(cache, 'lab.mjs')
await bundle.write({ file, format: 'esm', codeSplitting: false })
const L = await import(pathToFileURL(file).href + '?' + Date.now())
const assets = await L.loadAssets()

const KEEP = 14 * 24 * 3600_000
const MAX_DOWNLOADS = 3
let downloads = 0
async function dataOf(hero) {
  const f = path.join(cache, `${hero.id}.json`)
  if (fs.existsSync(f) && Date.now() - fs.statSync(f).mtimeMs < KEEP) return JSON.parse(fs.readFileSync(f, 'utf8'))
  // the stats site allows 65,000 MB read an hour for the whole house, the owner's Lockr and the Discord bot included
  if (++downloads > MAX_DOWNLOADS) {
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8')) // old games are fine for checking builds
    throw new Error(`not downloaded: ${MAX_DOWNLOADS} heroes a run is the cap, run again in an hour`)
  }
  const ctx = { assets, filters: L.defaultFilters, heroId: hero.id, source: 'ranks' }
  const [games, rows, clock] = await Promise.all([L.fullSample(ctx, assets), L.itemsByWorth(ctx).catch(() => null), L.soulClock(assets, L.defaultFilters, hero.id)])
  const d = { games, rows, points: clock.points }
  fs.writeFileSync(f, JSON.stringify(d))
  return d
}
async function make(hero, style) {
  const { games, rows, points } = await dataOf(hero)
  const clock = L.makeClock(points.slice(1).map(([m, s]) => ({ game_time: m * 60, net_worth_avg: s, samples: 100 })))
  const wins = games.filter((g) => g.win).length
  const agg = rows && L.worthInputs(rows, clock, games.length, wins / (games.length || 1))
  return { games, clock, s: L.suggestFull({ assets, hero, clock, games, agg, style, source: 'Oracle+ games' }) }
}

/** Everything that would make a build wrong, confusing, or broken in the game's screen. */
function problems(hero, s) {
  const out = []
  const bad = (ok, text) => ok || out.push(text)
  const it = (id) => assets.itemById.get(id)
  const { build, plan } = s
  const main = plan.phases.flat().map((p) => p.id)
  const all = build.cats.flatMap((c) => c.items)
  const code = L.toCode(build, hero.id)
  const sizes = L.layout(code.categories)
  const back = L.decodeBuild(L.encodeBuild(code))
  const shape = (c) => JSON.stringify([c.name, c.abilities, c.categories.map((k) => [k.name, k.desc ?? '', !!k.optional, k.items.map((i) => [i.id, i.note ?? '', i.imbue ?? 0, i.sell ?? 0])])])
  bad(shape(back) === shape(code), 'code does not survive a round trip')
  bad(L.buildMessage(code).length < L.MAX_CODE_BYTES, 'too big for the game')
  bad(new Set(all.map((i) => i.id)).size === all.length, 'item twice')
  bad(new Set(build.cats.map((c) => c.name)).size === build.cats.length, 'two tabs with one name')
  plan.phases.forEach((p, i) => bad(p.length, `nothing to buy in part ${i + 1}`))
  bad(plan.phases[0].length >= 4 && plan.phases[0].length <= 12, `${plan.phases[0].length} lane items`)
  main.forEach((id, i) => it(id).components.forEach((c) => bad(!main.includes(c) || main.indexOf(c) < i, `${it(id).name} before its component`)))
  const held = L.ownership(main, assets).filter((o) => !o.consumedBy)
  bad(held.length - plan.sell.length <= L.PLAN_SLOTS, `${held.length} items at the end, only ${plan.sell.length} to sell`)
  bad(held.filter((o) => it(o.id).active).length <= 4, 'more than 4 actives')
  for (const p of plan.phases.flat()) bad(p.share >= 0.08, `${it(p.id).name} at ${Math.round(p.share * 100)}%`)
  bad(build.abilities.length >= 12 && build.abilities.length <= 16, `${build.abilities.length} ability points`)
  const abilities = new Set(build.abilities)
  bad(abilities.size === 4, `${abilities.size} abilities`)
  let last = 0
  build.cats.forEach((c, i) => {
    bad(c.items.length, `empty tab ${c.name}`)
    bad(c.items.length <= 12, `${c.items.length} items in ${c.name}`)
    bad(c.name.length <= 40, `long name ${c.name}`)
    bad(sizes[i].width <= 1060 && sizes[i].width >= 93, `${c.name} is ${sizes[i].width} wide`)
    for (const x of c.items) {
      bad(x.note && x.note.length <= 150, `note on ${it(x.id).name}`)
      bad(!/undefined|NaN|null/.test(x.note ?? ''), `broken note: ${x.note}`)
      bad(!x.imbue || abilities.has(x.imbue), `${it(x.id).name} goes on an ability that isn't in the build`)
    }
  })
  for (const n of ['GUN', 'SPIRIT', 'VITALITY']) bad(all.filter((i) => i.note.includes(n + ' SPIKE')).length <= 1, n + ' spike twice')
  const t = all.flatMap((i) => (i.note.match(/^#(\d+), ~(\d+) min/) ? [i.note.match(/^#(\d+), ~(\d+) min/).slice(1).map(Number)] : [])).sort((a, b) => a[0] - b[0])
  for (const [, m] of t) (bad(m >= last, 'minutes go backwards'), (last = m))
  bad(t.length === main.length, 'main item without its number')
  return out
}

function print(hero, s) {
  const code = L.toCode(s.build, hero.id)
  const sizes = L.layout(code.categories)
  console.log(`\n### ${s.build.name} (${s.games} games) ${L.buildMessage(code).length} bytes\n${s.build.desc}`)
  s.build.cats.forEach((c, i) => {
    console.log(`[${c.optional ? 'blue' : 'MAIN'}] ${c.name} ${c.desc && `(${c.desc})`} ${sizes[i].width}x${Math.round(sizes[i].height)}`)
    for (const x of c.items) console.log('    ', assets.itemById.get(x.id).name.padEnd(22), x.note, x.sell ? `{sell ${x.sell}}` : '')
  })
  console.log('abilities', s.build.abilities.map((id) => assets.abilityById.get(id).name).join(' > '))
}

const missing = assets.items.filter((i) => i.tier <= 4 && !L.known(i)).map((i) => i.name)
if (missing.length) console.log('No guide text for:', missing.join(', '))
const wanted = process.argv.slice(2)
if (wanted.length) {
  for (const w of wanted) {
    const [name, style = 'any'] = w.split(':')
    const hero = assets.heroes.find((h) => h.name.toLowerCase() === name.toLowerCase())
    const { s } = await make(hero, style)
    print(hero, s)
    console.log('problems:', problems(hero, s))
  }
} else {
  const queue = [...assets.heroes]
  let builds = 0
  let found = 0
  const work = async () => {
    for (let hero; (hero = queue.shift()); ) {
      try {
        const { games } = await dataOf(hero)
        const shares = L.styleShares(games, assets).filter((s) => s.games >= 60)
        const line = []
        for (const style of ['any', ...shares.map((s) => s.id)]) {
          const { s } = await make(hero, style)
          builds++
          const p = s ? problems(hero, s) : ['no build']
          found += p.length
          if (p.length) line.push(`  ${style}: ${p.join('; ')}`)
        }
        console.log(`${hero.name}: ${games.length} games, ${shares.map((s) => `${s.id} ${Math.round(s.share * 100)}%/${(s.wr * 100).toFixed(1)}`).join(', ')} -> ${L.bestStyle(shares, games)?.id}${line.length ? '\n' + line.join('\n') : ''}`)
      } catch (e) {
        found++
        console.log(`${hero.name}: ${e.stack}`)
      }
    }
  }
  await Promise.all([work(), work(), work()])
  console.log(`${builds} builds, ${found} problems`)
}

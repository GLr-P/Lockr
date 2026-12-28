// The in-game build code (Build Browser → Create New Build → Copy Build / Paste Build): base64 of a Zstandard frame that
// holds the build as a protobuf message (Valve's CMsgHeroBuild). Field numbers worked out by the community (see
// JoniSmiff/Deadlock-Browser-Build-Maker, MIT) and matching deadlock-api's /v1/builds JSON. We write uncompressed
// ("raw block") frames, which are valid Zstandard; codes copied from the game are compressed and read with fzstd.
import { decompress } from 'fzstd'

export interface CodeItem {
  id: number
  note?: string
  imbue?: number // ability id the item is imbued on
  sell?: number // the game's own sell order: 100 = sell first, 0/none = keep
}
export interface CodeCategory {
  name: string
  desc: string
  optional: boolean
  width?: number
  height?: number
  items: CodeItem[]
}
export interface CodeBuild {
  heroId: number
  name: string
  desc: string
  categories: CodeCategory[]
  abilities: number[] // one ability id per ability point spend, in order (1st = unlock, then upgrades)
}

/* ---------- protobuf ---------- */

const te = new TextEncoder()
const td = new TextDecoder()

class Writer {
  a: number[] = []
  varint(v: number | bigint) {
    let x = BigInt.asUintN(64, BigInt(v))
    while (x > 0x7fn) {
      this.a.push(Number(x & 0x7fn) | 0x80)
      x >>= 7n
    }
    this.a.push(Number(x))
    return this
  }
  v(f: number, v: number) {
    return this.varint(f << 3).varint(v)
  }
  b(f: number, bytes: Uint8Array) {
    this.varint((f << 3) | 2).varint(bytes.length)
    for (const x of bytes) this.a.push(x)
    return this
  }
  s(f: number, str: string) {
    return this.b(f, te.encode(str))
  }
  f32(f: number, x: number) {
    this.varint((f << 3) | 5)
    const b = new Uint8Array(4)
    new DataView(b.buffer).setFloat32(0, x, true)
    for (const y of b) this.a.push(y)
    return this
  }
  bytes() {
    return Uint8Array.from(this.a)
  }
}

interface Field {
  f: number
  wt: number
  n: bigint // varint value
  bytes?: Uint8Array // length-delimited
  f32?: number
}
function fields(buf: Uint8Array): Field[] {
  const out: Field[] = []
  let i = 0
  const varint = () => {
    let x = 0n
    let shift = 0n
    for (;;) {
      if (i >= buf.length) throw new Error('cut off')
      const b = buf[i++]
      x |= BigInt(b & 0x7f) << shift
      if (!(b & 0x80)) return x
      shift += 7n
    }
  }
  while (i < buf.length) {
    const key = Number(varint())
    const f = key >> 3
    const wt = key & 7
    if (wt === 0) out.push({ f, wt, n: varint() })
    else if (wt === 2) {
      const len = Number(varint())
      out.push({ f, wt, n: 0n, bytes: buf.subarray(i, i + len) })
      i += len
    } else if (wt === 5) {
      out.push({ f, wt, n: 0n, f32: new DataView(buf.buffer, buf.byteOffset + i, 4).getFloat32(0, true) })
      i += 4
    } else if (wt === 1) i += 8
    else throw new Error('bad wire type')
  }
  return out
}
const signed = (n: bigint) => Number(BigInt.asIntN(64, n))

/* ---------- Zstandard frame with one raw block ---------- */

function zstdRaw(p: Uint8Array): Uint8Array {
  const n = p.length
  if (n > 120000) throw new Error('Build is too large')
  const head = n <= 255 ? [0x20, n] : n <= 65791 ? [0x60, (n - 256) & 255, (n - 256) >> 8] : [0xa0, n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]
  const bh = (n << 3) | 1 // last block, raw, size n
  const out = new Uint8Array(4 + head.length + 3 + n)
  out.set([0x28, 0xb5, 0x2f, 0xfd], 0)
  out.set(head, 4)
  out.set([bh & 255, (bh >> 8) & 255, (bh >> 16) & 255], 4 + head.length)
  out.set(p, 7 + head.length)
  return out
}

const toB64 = (b: Uint8Array) => {
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s)
}
const fromB64 = (s: string) => {
  const t = s.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '')
  const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

/* ---------- build ---------- */

// In-game panel layout, measured from an in-game screenshot of a pasted build: a category box is 12 + 81.75 per item wide,
// one row of items is 178.5 tall, the page fits about 1,060 across. A box narrower than its title + description wraps
// the header and pushes the items out of view, so every box is at least as wide as its header. Boxes share a line as long
// as they fit (popular in-game builds have up to five on one); each line is stretched to the full width.
const ROW_W = 1060
const GAP = 12
const PAD = 12
const ITEM_W = 81.75
const MAX_PER_LINE = 4
const itemsW = (n: number) => PAD + ITEM_W * Math.max(n, 1)
const headerW = (c: { name: string; desc?: string; optional?: boolean }) => 40 + 10 * c.name.length + (c.optional ? 90 : 0) + 7.5 * (c.desc ?? '').length
const heightFor = (n: number, w: number) => {
  const perRow = Math.max(1, Math.floor((w - PAD) / ITEM_W))
  return 178.5 + 112.125 * (Math.ceil(Math.max(n, 1) / perRow) - 1)
}
/** Width and height for every category, in order. */
export function layout(cats: { name: string; desc?: string; optional?: boolean; items: unknown[] }[]): { width: number; height: number }[] {
  const natural = cats.map((c) => Math.min(ROW_W, Math.max(itemsW(c.items.length), headerW(c))))
  const out: { width: number; height: number }[] = []
  for (let i = 0; i < cats.length; ) {
    let j = i + 1
    let w = natural[i]
    while (j < cats.length && j - i < MAX_PER_LINE && w + GAP + natural[j] <= ROW_W) w += GAP + natural[j++]
    const gaps = GAP * (j - i - 1)
    const sum = w - gaps
    // a line that's mostly empty (the last one) keeps its natural size
    const full = w >= ROW_W * 0.6 ? ROW_W : w
    const widths = natural.slice(i, j).map((n) => Math.floor((n * (full - gaps)) / sum))
    widths[widths.length - 1] += Math.round(full - gaps - widths.reduce((a, b) => a + b, 0))
    const h = Math.max(...widths.map((x, k) => heightFor(cats[i + k].items.length, x)))
    for (const x of widths) out.push({ width: x, height: h })
    i = j
  }
  return out
}
// k-th point spent on one ability: unlock (type 2) then upgrades costing 1, 2 and 5 points (type 1)
const STEPS = [
  { t: 2, d: -1 },
  { t: 1, d: -1 },
  { t: 1, d: -2 },
  { t: 1, d: -5 },
]
/** Largest build message the game will publish (protobuf bytes). */
export const MAX_CODE_BYTES = 16000

export function buildMessage(b: CodeBuild): Uint8Array {
  const details = new Writer()
  const sizes = layout(b.categories)
  b.categories.forEach((c, ci) => {
    const cw = new Writer()
    for (const it of c.items) {
      const mw = new Writer().v(1, it.id)
      if (it.note || it.imbue || it.sell) mw.s(2, it.note ?? '').v(4, it.sell ?? 0)
      if (it.imbue) mw.v(5, it.imbue)
      cw.b(1, mw.bytes())
    }
    cw.s(2, c.name).s(3, c.desc ?? '').f32(4, c.width ?? sizes[ci].width)
    cw.f32(5, c.height ?? sizes[ci].height)
    if (c.optional) cw.v(6, 1)
    details.b(1, cw.bytes())
  })
  if (b.abilities.length) {
    const aw = new Writer()
    const count = new Map<number, number>()
    for (const id of b.abilities) {
      const k = count.get(id) ?? 0
      if (k >= STEPS.length) continue
      count.set(id, k + 1)
      aw.b(1, new Writer().v(1, id).v(2, STEPS[k].t).v(3, STEPS[k].d).bytes())
    }
    details.b(2, aw.bytes())
  }
  return new Writer().v(1, 1).v(2, b.heroId).s(5, b.name).s(6, b.desc).v(7, 0).v(8, 0).b(10, details.bytes()).bytes()
}

/** The code to paste in game. */
export const encodeBuild = (b: CodeBuild) => toB64(zstdRaw(buildMessage(b)))

/** Read a code copied from the game (or from here). Throws on anything that isn't a build code. */
export function decodeBuild(code: string): CodeBuild {
  const frame = fromB64(code.trim())
  if (frame[0] !== 0x28 || frame[1] !== 0xb5 || frame[2] !== 0x2f || frame[3] !== 0xfd) throw new Error('Not a Deadlock build code')
  const msg = decompress(frame)
  const top = fields(msg)
  const out: CodeBuild = { heroId: 0, name: '', desc: '', categories: [], abilities: [] }
  for (const f of top) {
    if (f.f === 2) out.heroId = Number(f.n)
    else if (f.f === 5 && f.bytes) out.name = td.decode(f.bytes)
    else if (f.f === 6 && f.bytes) out.desc = td.decode(f.bytes)
    else if (f.f === 10 && f.bytes)
      for (const d of fields(f.bytes)) {
        if (d.f === 1 && d.bytes) {
          const c: CodeCategory = { name: '', desc: '', optional: false, items: [] }
          for (const cf of fields(d.bytes)) {
            if (cf.f === 1 && cf.bytes) {
              const it: CodeItem = { id: 0 }
              for (const mf of fields(cf.bytes)) {
                if (mf.f === 1) it.id = Number(mf.n)
                else if (mf.f === 2 && mf.bytes) it.note = td.decode(mf.bytes) || undefined
                else if (mf.f === 4) it.sell = Number(mf.n) || undefined
                else if (mf.f === 5) it.imbue = Number(mf.n) || undefined
              }
              c.items.push(it)
            } else if (cf.f === 2 && cf.bytes) c.name = td.decode(cf.bytes)
            else if (cf.f === 3 && cf.bytes) c.desc = td.decode(cf.bytes)
            else if (cf.f === 4) c.width = cf.f32
            else if (cf.f === 5) c.height = cf.f32
            else if (cf.f === 6) c.optional = cf.n !== 0n
          }
          out.categories.push(c)
        } else if (d.f === 2 && d.bytes)
          for (const s of fields(d.bytes))
            if (s.f === 1 && s.bytes) {
              let id = 0
              let delta = 0
              for (const sf of fields(s.bytes)) {
                if (sf.f === 1) id = Number(sf.n)
                else if (sf.f === 3) delta = signed(sf.n)
              }
              if (id && delta < 0) out.abilities.push(id) // points spent (refunds skipped)
            }
      }
  }
  if (!out.heroId) throw new Error('Not a Deadlock build code')
  return out
}

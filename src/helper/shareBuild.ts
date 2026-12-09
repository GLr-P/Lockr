// Share a build sheet as a link: #hero=14&b=<sections>. Each section is "name:main ids/option ids", sections joined by
// ";". The link is read once when the page opens (the app rewrites the address right after), and on later address changes.
import type { Sheet } from './BuildSheet'
import { decodeBuild, type CodeBuild } from './gameCode'

const clean = (name: string) => name.replace(/[;:/,]/g, ' ').trim().slice(0, 40) || 'Section'

export function encodeSheet(s: Sheet): string {
  return s.parts.map((p) => `${clean(p.name)}:${p.main.join(',')}/${p.options.join(',')}`).join(';')
}

export function decodeSheet(text: string): Sheet | null {
  const ids = (t: string) => t.split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0)
  const parts = text
    .split(';')
    .map((chunk, i) => {
      const [name, lists = ''] = chunk.split(':')
      const [main = '', options = ''] = lists.split('/')
      const id = ['lane', 'mid', 'late', 'extra'][i] ?? `c${i}`
      return { id, name: (name || 'Section').slice(0, 40), main: ids(main), options: ids(options) }
    })
    .filter((p) => p.main.length || p.options.length || p.name)
  return parts.length ? { parts: parts.slice(0, 12) } : null
}

/** Link to the current hero with this sheet in it. */
export function shareLink(heroId: number, s: Sheet): string {
  return `${location.origin}${location.pathname}#hero=${heroId}&b=${encodeURIComponent(encodeSheet(s))}`
}

// a shared build waiting to be offered: an in-game code (#code=, current links) or an old sheet (#b=)
export interface SharedBuild {
  heroId: number
  sheet?: Sheet
  code?: CodeBuild
}
let pending: SharedBuild | null = null
const grab = () => {
  const q = new URLSearchParams(location.hash.slice(1))
  const b = q.get('b')
  const code = q.get('code')
  const hero = Number(q.get('hero'))
  if (code) {
    try {
      const c = decodeBuild(code)
      pending = { heroId: c.heroId, code: c }
    } catch {
      /* not a build code */
    }
  } else if (b && hero) {
    const sheet = decodeSheet(b)
    if (sheet) pending = { heroId: hero, sheet }
  }
}
grab()
addEventListener('hashchange', grab)

/** The shared build for this hero, if the page was opened with one (until it's used or dismissed). */
export const sharedFor = (heroId: number) => (pending?.heroId === heroId ? pending : null)
export const clearShared = () => (pending = null)

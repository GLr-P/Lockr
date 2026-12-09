// Who's who: the pro scene from Liquipedia (src/scene.json, built by scripts/known-players.mjs), a hand-checked extra
// list (src/known-extra.json) and labels the user adds themselves (this browser only).
import extra from './known-extra.json'

interface ScenePerson {
  name: string
  page?: string
  twitch?: string
  team?: string
  teamDate?: string
  events?: [string, number][]
}
type SceneEntry = ScenePerson | { alias: string }
let people: Record<string, SceneEntry> = {}
let accounts: Record<string, string> = {}
let loading: Promise<void> | null = null

/** The scene list is large, so it loads on first use (the Top players tab) instead of with the page. */
export function loadScene(): Promise<void> {
  loading ??= import('./scene.json').then((m) => {
    const scene = m.default as unknown as { people: Record<string, SceneEntry>; accounts: Record<string, string> }
    people = scene.people
    accounts = scene.accounts
  })
  return loading
}

export interface Known {
  name: string
  kind: 'pro' | 'streamer' | 'mine'
  twitch?: string
  team?: string
  teamDate?: string
  events?: [string, number][]
  page?: string // Liquipedia page title
  how: string // why we think so, shown on hover
}

export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
export const PRO_CIRCLE_MIN = 5 // this many pro friends earns the "knows N pros" badge
const NAME_MATCH_MIN_FRIENDS = 3 // a name match counts only with this many known pros as Steam friends

function lookup(key: string): ScenePerson | undefined {
  const e = people[key]
  if (!e) return undefined
  return 'alias' in e ? (people[e.alias] as ScenePerson | undefined) : e
}

function fromScene(p: ScenePerson, how: string): Known {
  return { name: p.name, kind: 'pro', twitch: p.twitch, team: p.team, teamDate: p.teamDate, events: p.events, page: p.page, how }
}

const LABELS_KEY = 'lockr:labels'
function labels(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(LABELS_KEY) ?? '{}')
  } catch {
    return {}
  }
}
export function setLabel(accountId: number, name: string) {
  const all = labels()
  if (name.trim()) all[accountId] = name.trim()
  else delete all[accountId]
  localStorage.setItem(LABELS_KEY, JSON.stringify(all))
}

/** Known pros/streamers among a player's Steam friends (only accounts Liquipedia confirms). */
export function proFriends(friendIds: number[]): string[] {
  return friendIds.map((id) => accounts[id] && lookup(accounts[id])?.name).filter((n): n is string => !!n)
}

/**
 * Identify a player. Order: your own label, Liquipedia's Steam ID, the hand-checked list, then a name match (Steam
 * name or old in-game name on Liquipedia) backed by at least 3 confirmed pros among their Steam friends, which catches
 * second accounts.
 */
export function knownPlayer(accountId: number, steamName = '', friends: string[] = []): Known | undefined {
  const own = labels()[accountId]
  if (own) {
    const p = lookup(norm(own))
    return p ? { ...fromScene(p, 'Your label'), kind: 'pro' } : { name: own, kind: 'mine', how: 'Your label' }
  }
  const byId = accounts[accountId] && lookup(accounts[accountId])
  if (byId) return fromScene(byId, 'Steam account listed on Liquipedia')
  const hand = (extra as Record<string, { name: string; kind: 'pro' | 'streamer'; source: string }>)[accountId]
  if (hand) {
    const p = lookup(norm(hand.name))
    return p ? { ...fromScene(p, hand.source), kind: hand.kind } : { name: hand.name, kind: hand.kind, how: hand.source }
  }
  if (steamName && friends.length >= NAME_MATCH_MIN_FRIENDS) {
    // Pros often put a team tag around their name ("C9 Lomein", "Saiah | MC"), so also try without the first/last word.
    const words = steamName.split(/[\s|/]+/).filter(Boolean)
    const tries = [steamName, ...(words.length > 1 ? [words.slice(1).join(' '), words.slice(0, -1).join(' ')] : [])]
    for (const t of tries) {
      const p = norm(t).length >= 3 ? lookup(norm(t)) : undefined
      if (p) return fromScene(p, `Steam name "${steamName}" matches ${p.name} on Liquipedia, and Steam friends with ${friends.length} known pros`)
    }
  }
  return undefined
}

/** "Deadlock Night Shift" → "Night Shift" for compact tags. */
export const shortEvent = (s: string) => s.replace(/^Deadlock\s+/i, '')

/** Steam accounts of known pros (Liquipedia-confirmed plus hand-checked pros), for "pros only" stats. */
export async function proAccountIds(): Promise<number[]> {
  await loadScene()
  const hand = Object.entries(extra as Record<string, { kind: string }>)
    .filter(([, v]) => v.kind === 'pro')
    .map(([k]) => Number(k))
  return [...new Set([...Object.keys(accounts).map(Number), ...hand])].sort((a, b) => a - b)
}

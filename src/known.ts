// Known pros and streamers: Liquipedia (scripts/known-players.mjs), a hand-checked extra list, and labels the user
// adds themselves (kept in this browser only).
import extra from './known-extra.json'
import liquipedia from './known-players.json'

export interface Known {
  name: string
  twitch?: string
  source: string
  kind: 'pro' | 'streamer' | 'mine'
  mine?: boolean // added by the user
}

// Everyone on Liquipedia plays competitively; the extra list says what each person is.
const bundled: Record<string, Known> = {
  ...Object.fromEntries(Object.entries(liquipedia).map(([id, k]) => [id, { ...k, kind: 'pro' as const }])),
  ...(extra as Record<string, Known>),
}
const LABELS_KEY = 'lockr:labels'

function labels(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(LABELS_KEY) ?? '{}')
  } catch {
    return {}
  }
}

export function knownPlayer(accountId: number): Known | undefined {
  const own = labels()[accountId]
  if (own) return { name: own, source: 'Your label', kind: 'mine', mine: true }
  return bundled[accountId]
}

export function setLabel(accountId: number, name: string) {
  const all = labels()
  if (name.trim()) all[accountId] = name.trim()
  else delete all[accountId]
  localStorage.setItem(LABELS_KEY, JSON.stringify(all))
}

/** Names of known pros/streamers among a player's Steam friends: a strong hint they're in that circle too. */
export function proFriends(friendIds: number[]): string[] {
  return friendIds.map((id) => bundled[id]?.name).filter((n): n is string => !!n)
}

export const PRO_CIRCLE_MIN = 5 // this many pro friends earns the "knows N pros" badge

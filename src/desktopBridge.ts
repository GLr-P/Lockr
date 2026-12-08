// What the Lockr Windows app adds to the page (window.lockrDesktop). Types only; the website has none of it.

export interface UploaderStatus {
  version: string
  autoUpload: boolean
  startWithWindows: boolean
  cacheDir: string
  cacheFound: boolean
  scanning: boolean
  /** When the cache was last read (ms), 0 = never. */
  lastScan: number
  /** Matches sent from this PC, all time. */
  matchesSent: number
  /** The last upload that sent something. */
  lastSend?: { at: number; matches: number[] }
  error?: string
  /** A newer release on GitHub. */
  update?: { version: string; url: string }
}

export type UploaderSetting = 'autoUpload' | 'startWithWindows'

export interface LockrDesktop {
  status(): Promise<UploaderStatus>
  set(key: UploaderSetting, value: boolean): Promise<UploaderStatus>
  scanNow(): Promise<UploaderStatus>
  chooseFolder(): Promise<UploaderStatus>
  onStatus(cb: (s: UploaderStatus) => void): () => void
}

declare global {
  interface Window {
    lockrDesktop?: LockrDesktop
  }
}

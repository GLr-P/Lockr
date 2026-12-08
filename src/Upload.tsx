import { useEffect, useState } from 'react'
import type { UploaderStatus } from './desktopBridge'
import { saltsIn, saltsInFiles, sendSalts, sentBefore, uniqueSalts, type Salt } from './salts'

const CACHE_PATH = 'C:\\Program Files (x86)\\Steam\\appcache\\httpcache'
const APP_DOWNLOAD = 'https://github.com/GLr-P/Lockr/releases/latest'
const SETUP_EXE = 'https://github.com/deadlock-api/deadlock-api-ingest/releases/latest/download/deadlock-api-ingest-setup.exe'

type State =
  | { step: 'idle' }
  | { step: 'reading'; done: number; total: number }
  | { step: 'sending'; found: number }
  | { step: 'done'; files: number; matches: number[]; fresh: number; sent: number; error?: string }

export function Upload() {
  const [state, setState] = useState<State>({ step: 'idle' })
  const [pasted, setPasted] = useState('')
  const [copied, setCopied] = useState(false)

  async function send(salts: Salt[], files: number) {
    const before = sentBefore()
    const matches = [...new Set(salts.map((s) => s.match_id))].sort((a, b) => b - a)
    setState({ step: 'sending', found: matches.length })
    const { sent, error } = salts.length ? await sendSalts(salts) : { sent: 0, error: undefined }
    setState({ step: 'done', files, matches, fresh: matches.filter((m) => !before.has(m)).length, sent, error })
  }

  async function pickFolder(list: FileList | null) {
    if (!list?.length) return
    const files = [...list]
    setState({ step: 'reading', done: 0, total: files.length })
    const salts = await saltsInFiles(files, (done) => setState({ step: 'reading', done, total: files.length }))
    await send(salts, files.length)
  }

  const busy = state.step === 'reading' || state.step === 'sending'

  return (
    <div className="upload">
      <h2>Upload your matches</h2>
      <p>
        Lockr's numbers come from matches people upload to the community Deadlock API. Uploading yours makes your own stats complete
        (Me &amp; friends) and adds them to everyone's build data. Only match ids and their download keys are sent: nothing from your
        account or PC.
      </p>

      {window.lockrDesktop ? (
        <DesktopUploader />
      ) : (
        <section className="detailbox">
          <h3>Lockr for Windows (recommended)</h3>
          <p className="muted small">
            The same site as an app, with a built-in uploader: it sits in the tray and sends every match Steam saves, with no extra
            steps. It only reads Steam's download cache, nothing from the game or your Steam login.
          </p>
          <p>
            <a className="button" href={APP_DOWNLOAD} target="_blank" rel="noreferrer">
              Download Lockr for Windows
            </a>{' '}
            <span className="muted small">Lockr-Setup.exe. Not code-signed: if SmartScreen appears, More info, then Run anyway.</span>
          </p>
        </section>
      )}

      <section className="detailbox">
        <h3>{window.lockrDesktop ? 'Also catch friends' : 'Automatic, from the community project'}</h3>
        <p className="muted small">A small background program from the same community project uploads every match you play or watch.</p>
        <ol>
          <li>
            Download <a href={SETUP_EXE}>deadlock-api-ingest-setup.exe</a> and run it (no admin needed). If SmartScreen appears: More info,
            then Run anyway.
          </li>
          <li>It starts with Windows and uploads in the background. Remove it any time in Settings, Apps, Installed apps.</li>
        </ol>
        <p className="muted small">
          Besides Steam's cache it also reads match keys from the game's memory while Deadlock runs (read-only), and every 30 minutes
          asks Steam for your friends' recent matches using your saved Steam login. More on the{' '}
          <a href="https://deadlock-api.com/ingest-cache" target="_blank" rel="noreferrer">
            project page
          </a>{' '}
          and{' '}
          <a href="https://github.com/deadlock-api/deadlock-api-ingest" target="_blank" rel="noreferrer">
            source code
          </a>
          .
        </p>
      </section>

      <section className="detailbox">
        <h3>Manual, from this page</h3>
        <p className="muted small">
          Steam keeps a link for every match you open in the game (your match history, replays). This reads those links in your browser
          and sends only the match ids and keys. Open your recent matches in the game first so Steam has them.
        </p>
        <ol>
          <li>
            Copy the cache folder:{' '}
            <code>{CACHE_PATH}</code>{' '}
            <button
              className="link"
              onClick={() => navigator.clipboard.writeText(CACHE_PATH).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}
            >
              {copied ? 'copied' : 'copy'}
            </button>
          </li>
          <li>
            Click{' '}
            <label className={busy ? 'button disabled' : 'button'}>
              Choose folder
              <input
                type="file"
                webkitdirectory=""
                multiple
                hidden
                disabled={busy}
                onChange={(e) => (pickFolder(e.target.files), (e.target.value = ''))}
              />
            </label>
            , paste the path into the address bar of the window that opens, and select the httpcache folder. Your browser asks to "upload"
            the files: they stay on your PC, only the links found in them are sent.
          </li>
        </ol>
        <details>
          <summary className="muted small">Or paste replay links</summary>
          <textarea
            rows={4}
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder="http://replay404.valve.net/1422450/12345678_987654321.meta.bz2"
          />
          <button disabled={busy || !pasted.trim()} onClick={() => send(uniqueSalts(saltsIn(pasted)), 0)}>
            Send links
          </button>
        </details>

        {state.step === 'reading' && (
          <p className="muted">
            Reading files… {state.done} of {state.total}
          </p>
        )}
        {state.step === 'sending' && <p className="muted">Sending {state.found} matches…</p>}
        {state.step === 'done' && <Result {...state} />}
      </section>
    </div>
  )
}

function Result({ files, matches, fresh, sent, error }: { files: number; matches: number[]; fresh: number; sent: number; error?: string }) {
  if (!matches.length)
    return (
      <p className="error small">
        {files ? `No Deadlock matches in ${files} files.` : 'No replay links found.'} Pick the httpcache folder itself, and open a few
        matches from your match history in the game first.
      </p>
    )
  return (
    <div>
      <p className={error ? 'error small' : 'good'}>
        {sent ? `Sent ${matches.length} matches (${fresh} new from this browser).` : `Couldn't send ${matches.length} matches.`}
        {error && ` Error: ${error}`}
      </p>
      {sent > 0 && (
        <p className="muted small">The data source fetches them from Valve within a few minutes; they then show up in your stats and the build data.</p>
      )}
      <p className="muted small">Match ids: {matches.slice(0, 30).join(', ')}{matches.length > 30 && ` and ${matches.length - 30} more`}</p>
    </div>
  )
}

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`
}

/** In the Windows app: the background uploader's state and switches. */
function DesktopUploader() {
  const desk = window.lockrDesktop!
  const [s, setS] = useState<UploaderStatus>()
  const [, tick] = useState(0)
  useEffect(() => {
    void desk.status().then(setS)
    const off = desk.onStatus(setS)
    const t = setInterval(() => tick((n) => n + 1), 30_000) // keeps "x min ago" current
    return () => (off(), clearInterval(t))
  }, [desk])
  if (!s) return null

  return (
    <section className="detailbox">
      <h3>Automatic upload (this app)</h3>
      {s.update && (
        <p className="good small">
          Lockr {s.update.version} is out.{' '}
          <a href={s.update.url} target="_blank" rel="noreferrer">
            Download it
          </a>
        </p>
      )}
      <label className="check">
        <input type="checkbox" checked={s.autoUpload} onChange={(e) => void desk.set('autoUpload', e.target.checked)} /> Upload new matches
        in the background (keeps running in the tray when the window is closed)
      </label>
      <label className="check">
        <input type="checkbox" checked={s.startWithWindows} onChange={(e) => void desk.set('startWithWindows', e.target.checked)} /> Start
        with Windows
      </label>
      <p className={s.error ? 'error small' : 'muted small'}>
        {s.scanning
          ? 'Reading the Steam cache…'
          : s.error
            ? s.error
            : s.lastScan
              ? `Last checked ${ago(s.lastScan)}. ${s.matchesSent} matches sent from this PC.`
              : 'Not checked yet.'}{' '}
        {s.lastSend && !s.scanning && `Last upload: ${s.lastSend.matches.length} match${s.lastSend.matches.length === 1 ? '' : 'es'}, ${ago(s.lastSend.at)}.`}
      </p>
      <p>
        <button disabled={s.scanning} onClick={() => void desk.scanNow().then(setS)}>
          Upload now
        </button>{' '}
        <button className="link" onClick={() => void desk.chooseFolder().then(setS)}>
          change folder
        </button>{' '}
        <span className="muted small">
          <code>{s.cacheDir}</code>
        </span>
      </p>
      <p className="muted small">
        Steam saves a link for every Deadlock match you open in the game (your match history, replays). The app checks for new ones
        when Steam writes them and every 10 minutes, and sends only the match ids and keys. Open your recent matches in the game so
        Steam has them. Lockr {s.version}.
      </p>
    </section>
  )
}

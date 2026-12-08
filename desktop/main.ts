// Lockr for Windows: the website in its own window, plus a background uploader that lives in the tray.
import { BrowserWindow, Menu, Tray, app, dialog, ipcMain, nativeImage, net, protocol, shell } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { UploaderSetting, UploaderStatus } from '../src/desktopBridge'
import { Uploader, steamCacheDir, type UploaderState } from './uploader'

const SCHEME = 'lockr'
const HOME = `${SCHEME}://app/`
const RELEASES = 'https://api.github.com/repos/GLr-P/Lockr/releases/latest'

interface Settings {
  autoUpload: boolean
  startWithWindows: boolean
  cacheDir?: string
}

protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])

if (!app.requestSingleInstanceLock()) app.quit()

const data = (name: string) => path.join(app.getPath('userData'), name)
const resources = () => (app.isPackaged ? path.join(process.resourcesPath, 'resources') : path.join(app.getAppPath(), 'resources'))
const rendererDir = path.join(__dirname, '..', 'renderer')

async function readJson<T>(name: string, fallback: T): Promise<T> {
  try {
    return { ...fallback, ...JSON.parse(await fs.readFile(data(name), 'utf8')) }
  } catch {
    return fallback
  }
}
async function writeJson(name: string, value: unknown) {
  await fs.mkdir(app.getPath('userData'), { recursive: true })
  const tmp = data(name + '.tmp')
  await fs.writeFile(tmp, JSON.stringify(value))
  await fs.rename(tmp, data(name))
}

let win: BrowserWindow | undefined
let tray: Tray | undefined
let quitting = false
let settings: Settings = { autoUpload: true, startWithWindows: true }
let uploader: Uploader
let update: UploaderStatus['update']

function status(): UploaderStatus {
  return {
    version: app.getVersion(),
    autoUpload: settings.autoUpload,
    startWithWindows: settings.startWithWindows,
    cacheDir: uploader.dir,
    cacheFound: uploader.cacheFound,
    scanning: uploader.scanning,
    lastScan: uploader.state.lastScan,
    matchesSent: uploader.state.matchIds.length,
    lastSend: uploader.state.lastSend,
    error: uploader.error,
    update,
  }
}

function pushStatus() {
  win?.webContents.send('lockr:status', status())
  tray?.setToolTip(`Lockr: ${settings.autoUpload ? `uploading matches (${uploader.state.matchIds.length} sent)` : 'upload paused'}`)
}

function applyStartup() {
  if (!app.isPackaged) return // a dev build must not register itself
  app.setLoginItemSettings({ openAtLogin: settings.startWithWindows, args: ['--hidden'] })
}

function serveApp() {
  protocol.handle(SCHEME, (req) => {
    const { pathname } = new URL(req.url)
    const file = path.normalize(path.join(rendererDir, decodeURIComponent(pathname)))
    const inside = file.startsWith(rendererDir + path.sep)
    return net.fetch(pathToFileURL(inside && path.extname(file) ? file : path.join(rendererDir, 'index.html')).toString())
  })
}

function createWindow(show: boolean) {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#121212',
    title: 'Lockr',
    icon: path.join(resources(), 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true },
  })
  win.setMenu(null)
  // links to other sites open in the normal browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(HOME)) return
    e.preventDefault()
    if (/^https?:/.test(url)) void shell.openExternal(url)
  })
  win.on('close', (e) => {
    if (quitting || !settings.autoUpload) return
    e.preventDefault() // keep uploading from the tray
    win?.hide()
  })
  win.on('closed', () => (win = undefined))
  if (show) win.once('ready-to-show', () => win?.show())
  void win.loadURL(HOME + (process.env.LOCKR_SHOT_HASH ?? ''))

  const shot = process.env.LOCKR_SHOT // tests: save a screenshot and quit
  if (shot) {
    win.setBounds({ x: -3000, y: 0, width: 1400, height: 900 })
    win.showInactive()
    win.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, Number(process.env.LOCKR_SHOT_WAIT ?? 6000)))
      await fs.writeFile(shot, (await win!.webContents.capturePage()).toPNG())
      quitting = true
      app.quit()
    })
  }
}

function showWindow() {
  if (!win) createWindow(true)
  else {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(resources(), 'tray.png')))
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Lockr', click: showWindow },
      { label: 'Upload matches now', click: () => void uploader.scan() },
      { type: 'separator' },
      { label: 'Quit', click: () => ((quitting = true), app.quit()) },
    ]),
  )
  tray.on('click', showWindow)
}

async function checkUpdate() {
  try {
    const res = await net.fetch(RELEASES, { headers: { Accept: 'application/vnd.github+json' } })
    if (!res.ok) return
    const rel = (await res.json()) as { tag_name: string; html_url: string }
    const latest = rel.tag_name.replace(/^v/, '')
    if (newer(latest, app.getVersion())) {
      update = { version: latest, url: rel.html_url }
      pushStatus()
    }
  } catch {
    /* offline: try again next start */
  }
}
const newer = (a: string, b: string) => {
  const pa = a.split(/[.-]/).map(Number)
  const pb = b.split(/[.-]/).map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0)
  return false
}

ipcMain.handle('lockr:status', () => status())
ipcMain.handle('lockr:set', async (_e, key: UploaderSetting, value: boolean) => {
  if (key !== 'autoUpload' && key !== 'startWithWindows') return status()
  settings[key] = !!value
  await writeJson('settings.json', settings)
  if (key === 'autoUpload') (settings.autoUpload ? uploader.start() : uploader.stop())
  if (key === 'startWithWindows') applyStartup()
  pushStatus()
  return status()
})
ipcMain.handle('lockr:scan', async () => {
  await uploader.scan()
  return status()
})
ipcMain.handle('lockr:folder', async () => {
  const pick = await dialog.showOpenDialog(win!, { title: 'Steam httpcache folder', defaultPath: uploader.dir, properties: ['openDirectory'] })
  if (!pick.canceled && pick.filePaths[0]) {
    settings.cacheDir = pick.filePaths[0]
    await writeJson('settings.json', settings)
    uploader.setDir(settings.cacheDir)
    void uploader.scan()
  }
  return status()
})

app.on('second-instance', showWindow)
app.on('before-quit', () => (quitting = true))
app.on('window-all-closed', () => {
  if (!settings.autoUpload) app.quit()
})

void app.whenReady().then(async () => {
  app.setAppUserModelId('com.glr-p.lockr')
  settings = await readJson('settings.json', settings)
  const state = await readJson<UploaderState>('uploader.json', { sent: [], matchIds: [], lastScan: 0 })
  const dir = process.env.LOCKR_CACHE_DIR || settings.cacheDir || (await steamCacheDir())
  uploader = new Uploader(dir, state, (s) => writeJson('uploader.json', s), pushStatus)
  serveApp()
  applyStartup()
  createTray()
  createWindow(!process.argv.includes('--hidden') && !process.env.LOCKR_SHOT)
  if (settings.autoUpload) uploader.start()
  void checkUpdate()
  pushStatus()
})

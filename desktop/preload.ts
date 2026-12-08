// Gives the page a small, fixed set of calls into the app (window.lockrDesktop). Nothing else from Node is exposed.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { LockrDesktop, UploaderSetting, UploaderStatus } from '../src/desktopBridge'

const bridge: LockrDesktop = {
  status: () => ipcRenderer.invoke('lockr:status'),
  set: (key: UploaderSetting, value: boolean) => ipcRenderer.invoke('lockr:set', key, value),
  scanNow: () => ipcRenderer.invoke('lockr:scan'),
  chooseFolder: () => ipcRenderer.invoke('lockr:folder'),
  onStatus(cb) {
    const handler = (_e: IpcRendererEvent, s: UploaderStatus) => cb(s)
    ipcRenderer.on('lockr:status', handler)
    return () => ipcRenderer.off('lockr:status', handler)
  },
}

contextBridge.exposeInMainWorld('lockrDesktop', bridge)

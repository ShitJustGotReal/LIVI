import { contextBridge, ipcRenderer } from 'electron'

const ALLOWED = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape'])

contextBridge.exposeInMainWorld('__liviKey', {
  send: (key: string) => {
    if (ALLOWED.has(key)) ipcRenderer.send('youtube:key', key)
  }
})

const { contextBridge, ipcRenderer } = require('electron');
const on = (ch) => (cb) => { const f = (_e, ...a) => cb(...a); ipcRenderer.on(ch, f); return () => ipcRenderer.removeListener(ch, f); };
contextBridge.exposeInMainWorld('api', {
  chooseSession: () => ipcRenderer.invoke('session:choose'),
  loadSession: (dir) => ipcRenderer.invoke('session:load', dir),
  chooseMedia: () => ipcRenderer.invoke('media:choose'),
  exportClip: (job) => ipcRenderer.invoke('export:run', job),
  peaks: (f) => ipcRenderer.invoke('peaks:get', f),
  showFile: (f) => ipcRenderer.invoke('shell:show', f),
  onOpenSession: on('open-session'), onMenu: on('menu'), onProgress: on('export:progress'),
});

const { contextBridge, ipcRenderer } = require('electron');
const on = (ch) => (cb) => { const f = (_e, ...a) => cb(...a); ipcRenderer.on(ch, f); return () => ipcRenderer.removeListener(ch, f); };
contextBridge.exposeInMainWorld('api', {
  chooseSession: () => ipcRenderer.invoke('session:choose'),
  loadSession: (dir) => ipcRenderer.invoke('session:load', dir),
  chooseMedia: () => ipcRenderer.invoke('media:choose'),
  exportClip: (job) => ipcRenderer.invoke('export:run', job),
  peaks: (f) => ipcRenderer.invoke('peaks:get', f),
  saveProject: (dir, p) => ipcRenderer.invoke('project:save', dir, p), newProjectDir: () => ipcRenderer.invoke('project:new'), discardSave: (dir) => ipcRenderer.invoke('project:discard-save', dir),
  proxy: (f) => ipcRenderer.invoke('proxy:get', f),
  recOpen: (o) => ipcRenderer.invoke('rec:open', o), recChunk: (id, buf) => ipcRenderer.send('rec:chunk', id, buf), recClose: (id) => ipcRenderer.invoke('rec:close', id),
  showFile: (f) => ipcRenderer.invoke('shell:show', f),
  onOpenSession: on('open-session'), onMenu: on('menu'), onProgress: on('export:progress'),
});

'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');
const { spawn, spawnSync } = require('child_process');
const { readManifest, buildProject, videoFiles } = require('../core/session');
const { buildExportArgs, FORMATS } = require('../core/export');

const SRC = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.mkv': 'video/x-matroska', '.webm': 'video/webm', '.mov': 'video/quicktime', '.wav': 'audio/wav', '.flac': 'audio/flac', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
protocol.registerSchemesAsPrivileged([{ scheme: 'ce', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

function findFfmpeg() {
  try { const p = require('ffmpeg-static'); if (p) return p.replace('app.asar', 'app.asar.unpacked'); } catch (e) { /* fall through */ }
  return 'ffmpeg';
}
const ffmpegPath = findFfmpeg();

let win = null;
let pendingSession = null;

function serveFile(file, request) {
  let stat;
  try { stat = fs.statSync(file); } catch (e) { return new Response('Not found', { status: 404 }); }
  if (!stat.isFile()) return new Response('Not found', { status: 404 });
  const headers = { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
  const range = request.headers.get('range');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m && m[1] ? parseInt(m[1], 10) : 0;
    let end = m && m[2] ? parseInt(m[2], 10) : stat.size - 1;
    if (m && !m[1] && m[2]) { start = Math.max(0, stat.size - parseInt(m[2], 10)); end = stat.size - 1; }
    end = Math.min(end, stat.size - 1);
    if (start > end || start >= stat.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } });
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`; headers['Content-Length'] = String(end - start + 1);
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status: 206, headers });
  }
  headers['Content-Length'] = String(stat.size);
  return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers });
}

// Duration in seconds, read from ffmpeg's banner (no ffprobe is bundled).
function probe(file) {
  const r = spawnSync(ffmpegPath, ['-hide_banner', '-i', file], { encoding: 'utf8' });
  const m = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(r.stderr || '');
  const dur = m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : 0;
  const size = /Video: .*?, (\d{2,5})x(\d{2,5})/.exec(r.stderr || '');
  return { duration: dur, hasVideo: !!size, width: size ? +size[1] : 0, height: size ? +size[2] : 0, hasAudio: /Audio:/.test(r.stderr || '') };
}

function loadSession(dir) {
  const manifest = readManifest(dir);
  const durations = {};
  for (const f of videoFiles(dir, manifest)) { try { durations[f] = probe(f).duration; } catch (e) { durations[f] = 0; } }
  return buildProject(dir, manifest, durations);
}

function sessionFromUrl(arg) {
  try {
    if (/^cue-edit:/i.test(arg)) return new URL(arg).searchParams.get('session');
    if (fs.existsSync(arg) && fs.statSync(arg).isDirectory()) return arg;
    if (/session\.json$/i.test(arg)) return path.dirname(arg);
  } catch (e) { /* ignore */ }
  return null;
}
function openSession(dir) {
  if (!dir) return;
  if (win && !win.webContents.isLoading()) { win.webContents.send('open-session', dir); if (win.isMinimized()) win.restore(); win.focus(); } else pendingSession = dir;
}

function createWindow() {
  win = new BrowserWindow({ width: 1440, height: 900, minWidth: 1100, minHeight: 700, backgroundColor: '#121822', title: 'Cue Edit', webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false, autoplayPolicy: 'no-user-gesture-required' } });
  win.loadURL('ce://app/index.html');
  win.webContents.on('did-finish-load', () => { if (pendingSession) { win.webContents.send('open-session', pendingSession); pendingSession = null; } });
  win.on('closed', () => { win = null; });
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', (_e, argv) => { for (const a of argv.slice(1)) { const d = sessionFromUrl(a); if (d) { openSession(d); return; } } if (win) win.focus(); });
app.on('open-url', (e, url) => { e.preventDefault(); openSession(sessionFromUrl(url)); });
app.on('open-file', (e, p) => { e.preventDefault(); openSession(sessionFromUrl(p)); });
app.on('window-all-closed', () => app.quit());

app.whenReady().then(() => {
  if (process.defaultApp) app.setAsDefaultProtocolClient('cue-edit', process.execPath, [path.resolve(process.argv[1] || '.')]);
  else app.setAsDefaultProtocolClient('cue-edit');
  protocol.handle('ce', (request) => {
    const url = new URL(request.url);
    if (url.host === 'app') {
      const file = path.normalize(path.join(SRC, 'renderer', decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html'));
      if (!file.startsWith(path.join(SRC, 'renderer'))) return new Response('Forbidden', { status: 403 });
      return serveFile(file, request);
    }
    if (url.host === 'file') { const p = url.searchParams.get('p'); return p ? serveFile(p, request) : new Response('Bad request', { status: 400 }); }
    if (url.host === 'core') return serveFile(path.normalize(path.join(SRC, 'core', decodeURIComponent(url.pathname))), request);
    return new Response('Not found', { status: 404 });
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [{ label: 'Open Recording Session…', accelerator: 'CmdOrCtrl+O', click: () => win && win.webContents.send('menu', 'open') }, { label: 'Add Video, Image or Audio…', accelerator: 'CmdOrCtrl+I', click: () => win && win.webContents.send('menu', 'add') }, { label: 'Export…', accelerator: 'CmdOrCtrl+E', click: () => win && win.webContents.send('menu', 'export') }, { type: 'separator' }, { role: 'quit' }] },
    { role: 'editMenu' }, { role: 'viewMenu' },
  ]));

  ipcMain.handle('session:choose', async () => { const r = await dialog.showOpenDialog(win, { title: 'Choose a Cue Stream recording session (the “… Stems” folder)', properties: ['openDirectory'] }); return r.canceled ? null : r.filePaths[0]; });
  ipcMain.handle('session:load', (_e, dir) => { try { return { ok: true, project: loadSession(dir) }; } catch (e) { return { ok: false, error: e.message }; } });
  ipcMain.handle('media:choose', async () => { const r = await dialog.showOpenDialog(win, { title: 'Add video, image or audio', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Media', extensions: ['mp4', 'mkv', 'mov', 'webm', 'png', 'jpg', 'jpeg', 'wav', 'flac', 'mp3', 'm4a', 'aac', 'ogg'] }] }); return r.canceled ? [] : r.filePaths.map((f) => { const ext = path.extname(f).toLowerCase(); const image = ['.png', '.jpg', '.jpeg'].includes(ext); const info = image ? { duration: 5, hasVideo: true } : probe(f); return { src: f, kind: image ? 'image' : info.hasVideo ? 'video' : 'audio', dur: info.duration || 5, label: path.basename(f) }; }); });
  ipcMain.handle('export:run', async (_e, { view, range, opts, name }) => {
    const f = FORMATS[opts.format || 'mp4'];
    const r = await dialog.showSaveDialog(win, { title: 'Export', defaultPath: `${name || 'clip'}.${f.ext}`, filters: [{ name: f.ext.toUpperCase(), extensions: [f.ext] }] });
    if (r.canceled) return { ok: false, canceled: true };
    let args; try { args = buildExportArgs(view, range, r.filePath, opts); } catch (e) { return { ok: false, error: e.message }; }
    const len = range[1] - range[0];
    return new Promise((resolve) => {
      const p = spawn(ffmpegPath, args, { windowsHide: true });
      let err = '';
      p.stderr.on('data', (d) => { const s = d.toString(); err = (err + s).slice(-4000); const m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s); if (m && win) win.webContents.send('export:progress', Math.min(1, ((+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3])) / len)); });
      p.on('error', (e) => resolve({ ok: false, error: e.message }));
      p.on('exit', (c) => resolve(c === 0 ? { ok: true, file: r.filePath } : { ok: false, error: err.split('\n').filter(Boolean).slice(-3).join(' ') }));
    });
  });
  // Loudness outline of an audio file (4 values a second, 0..255) for drawing waveforms.
  const peakCache = new Map();
  ipcMain.handle('peaks:get', (_e, file) => {
    if (peakCache.has(file)) return peakCache.get(file);
    const job = new Promise((resolve) => {
      const p = spawn(ffmpegPath, ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '4000', '-f', 's16le', '-'], { windowsHide: true });
      const peaks = []; let carry = Buffer.alloc(0); let max = 0; let n = 0;
      p.stdout.on('data', (b) => {
        const buf = carry.length ? Buffer.concat([carry, b]) : b; const cnt = buf.length >> 1;
        for (let i = 0; i < cnt; i++) { const v = Math.abs(buf.readInt16LE(i * 2)); if (v > max) max = v; if (++n === 1000) { peaks.push(Math.min(255, max >> 7)); max = 0; n = 0; } }
        carry = buf.subarray(cnt * 2);
      });
      p.on('error', () => resolve([]));
      p.on('exit', () => { if (n) peaks.push(Math.min(255, max >> 7)); resolve(peaks); });
    });
    peakCache.set(file, job);
    return job;
  });
  ipcMain.handle('shell:show', (_e, f) => shell.showItemInFolder(f));
  createWindow();
  for (const a of process.argv.slice(1)) { const d = sessionFromUrl(a); if (d) { pendingSession = d; break; } }
});

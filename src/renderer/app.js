const T = window.T;
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (k === 'style') e.style.cssText = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v); } for (const k of kids.flat()) if (k != null) e.append(k); return e; };
const fileUrl = (p) => 'ce://file/?p=' + encodeURIComponent(p);
const fmt = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };
const COLORS = { h: '#5aa9ff', v: '#b48cff' };

const S = { project: null, view: 'h', tool: 'select', sel: null, selClip: null, t: 0, zoom: 2, playing: false, undo: [], peaks: new Map(), media: [] };
const view = () => S.project.views[S.view];
const total = () => (S.project ? Math.max(T.duration(S.project.views.h), T.duration(S.project.views.v), 1) : 1);

function toast(msg, kind = '', ms = 5000) { const t = el('div', { class: `toast ${kind}` }, msg); $('#toasts').append(t); setTimeout(() => t.remove(), ms); }

// ---------- undo ----------
function snap() { if (!S.project) return; S.undo.push(JSON.stringify({ views: S.project.views, link: S.project.link })); if (S.undo.length > 60) S.undo.shift(); }
function undo() { const j = S.undo.pop(); if (!j) return; const o = JSON.parse(j); S.project.views = o.views; S.project.link = o.link; S.selClip = null; render(); }
function edit(fn) { if (!S.project) return; snap(); fn(); render(); }

// ---------- loading ----------
async function openSession(dir) {
  if (!dir) return;
  const r = await window.api.loadSession(dir);
  if (!r.ok) return toast(`Couldn’t open that recording: ${r.error}`, 'err', 9000);
  stop(); S.project = r.project; S.undo = []; S.sel = null; S.selClip = null; S.t = 0; S.media = [];
  $('#sessionName').textContent = S.project.name;
  fitZoom(); render(); toast('Recording opened. Every audio source is on its own track.', 'ok');
}
function fitZoom() { const w = $('#tlScroll').clientWidth - 190; S.zoom = Math.max(0.2, Math.min(12, w / total())); $('#zoom').value = S.zoom; }

// ---------- drawing ----------
function setView(v) { S.view = v; document.body.classList.toggle('vert', v === 'v'); $('#tabH').className = 'tab' + (v === 'h' ? ' on-h' : ''); $('#tabV').className = 'tab' + (v === 'v' ? ' on-v' : ''); S.selClip = null; render(); }

function drawWave(canvas, c, color) {
  const pk = S.peaks.get(c.src);
  const w = canvas.width = Math.min(16000, Math.max(1, Math.round(c.dur * S.zoom))); const h = canvas.height = 36;
  const g = canvas.getContext('2d'); g.fillStyle = color; g.globalAlpha = 0.8;
  if (!pk) { g.fillRect(0, h / 2 - 1, w, 2); return; }
  for (let x = 0; x < w; x++) { const i = Math.floor((c.srcIn + (x / w) * c.dur) * 4); const a = Math.max(1, (pk[i] || 0) / 255 * (h / 2)); g.fillRect(x, h / 2 - a, 1, a * 2); }
}
async function loadPeaks(c) { if (S.peaks.has(c.src) || c.kind === 'image') return; S.peaks.set(c.src, null); const p = await window.api.peaks(c.src); S.peaks.set(c.src, p); renderTracks(); }

function render() {
  const has = !!S.project;
  $('#empty').hidden = has; $('#btnLink').className = 'pill' + (has && S.project.link ? ' on' : '');
  $('#btnLink').textContent = has && !S.project.link ? 'Unlinked: edits are independent' : 'Linked: edits apply to both';
  if (!has) return;
  renderBin(); renderTracks(); renderMixer(); renderFades(); renderMarks(); syncMedia(true);
  $('#timeTotal').textContent = fmt(total());
}
function renderBin() {
  const item = (color, name, sub) => el('div', { class: 'item' }, el('i', { style: `background:${color}` }), el('b', {}, name), el('span', {}, sub));
  const base = S.project.views.h.tracks.filter((t) => !t.extra);
  const vv = S.project.views.v.tracks.find((t) => t.kind === 'video' && !t.extra);
  const items = base.map((t) => item(t.color, t.kind === 'video' ? 'Horizontal video' : t.name, t.kind === 'video' ? t.sub : 'own file'));
  if (vv) items.splice(1, 0, item(vv.color, 'Vertical video', vv.sub));
  $('#binSession').replaceChildren(...items);
  $('#binExtra').replaceChildren(...S.media.map((m) => item('#f2b84b', m.label, m.kind)));
}
function renderTracks() {
  if (!S.project) return;
  const w = Math.ceil(total() * S.zoom) + 200;
  $('#tlInner').style.width = (150 + w) + 'px';
  const ruler = $('#ruler'); ruler.style.width = w + 'px'; ruler.replaceChildren();
  const step = S.zoom >= 6 ? 10 : S.zoom >= 2 ? 30 : S.zoom >= 0.8 ? 60 : 300;
  for (let s = 0; s <= total() + step; s += step) ruler.append(el('i', { style: `left:${s * S.zoom}px` }, fmt(s).replace(/\.0$/, '')));
  const rows = view().tracks.map((t) => {
    const lane = el('div', { class: 'tlane', style: `width:${w}px` });
    lane.dataset.track = t.id;
    for (const c of t.clips) {
      const col = t.color;
      const node = el('div', { class: 'clip' + (S.selClip && S.selClip.clipId === c.id ? ' sel' : ''), style: `left:${c.start * S.zoom}px;width:${Math.max(2, c.dur * S.zoom)}px;border-color:${col};background:${col}${c.kind === 'audio' ? '33' : '55'}` });
      node.dataset.clip = c.id; node.dataset.track = t.id;
      if (c.kind === 'audio') { const cv = el('canvas'); node.append(cv); drawWave(cv, c, col); loadPeaks(c); }
      if (c.fadeIn > 0) node.append(el('div', { class: 'fi', style: `left:0;width:${c.fadeIn * S.zoom}px;background:linear-gradient(90deg,rgba(0,0,0,.6),transparent)` }));
      if (c.fadeOut > 0) node.append(el('div', { class: 'fo', style: `right:0;width:${c.fadeOut * S.zoom}px;background:linear-gradient(270deg,rgba(0,0,0,.6),transparent)` }));
      node.append(el('span', {}, c.label || t.name));
      lane.append(node);
    }
    return el('div', { class: 'trow' }, el('div', { class: 'thead' }, el('div', {}, el('i', { style: `background:${t.color}` }), t.name), el('small', {}, t.sub || '')), lane);
  });
  $('#tracks').replaceChildren(...rows);
  renderMarks();
}
function renderMarks() {
  $('#head').style.left = (150 + S.t * S.zoom) + 'px';
  const b = $('#selBox');
  if (S.sel) { b.hidden = false; b.style.left = (150 + S.sel.a * S.zoom) + 'px'; b.style.width = ((S.sel.b - S.sel.a) * S.zoom) + 'px'; } else b.hidden = true;
  $('#timeNow').textContent = fmt(S.t);
}
function renderMixer() {
  const rows = view().tracks.filter((t) => t.kind === 'audio').map((t) => {
    const db = t.gain <= 0.001 ? '−∞' : (20 * Math.log10(t.gain)).toFixed(1);
    const input = el('input', { type: 'range', min: 0, max: 1.5, step: 0.01, value: t.gain, 'aria-label': `${t.name} volume`, onInput: (e) => { setGain(t, parseFloat(e.target.value)); dbl.textContent = (t.gain <= 0.001 ? '−∞' : (20 * Math.log10(t.gain)).toFixed(1)) + ' dB'; } });
    input.addEventListener('change', () => { snap(); });
    const dbl = el('div', { class: 'db' }, db + ' dB');
    return el('div', { class: 'fader' }, input, el('div', {}, t.name), dbl, el('button', { class: t.muted ? 'on' : '', onClick: () => { snap(); setMute(t, !t.muted); render(); } }, 'Mute'));
  });
  $('#mixer').replaceChildren(...rows);
}
const twin = (t) => S.project.link ? ['h', 'v'].map((v) => S.project.views[v].tracks.find((x) => x.id.slice(2) === t.id.slice(2))).filter(Boolean) : [t];
function setGain(t, g) { for (const x of twin(t)) x.gain = g; syncMedia(); }
function setMute(t, m) { for (const x of twin(t)) x.muted = m; }

function selectedClip() { if (!S.selClip || !S.project) return null; const t = view().tracks.find((x) => x.id === S.selClip.trackId); const c = t && t.clips.find((x) => x.id === S.selClip.clipId); return c ? { t, c } : null; }
function renderFades() {
  const box = $('#fades'); const sc = selectedClip();
  if (!sc || sc.t.kind === 'video' && !sc.t.extra) { box.className = 'muted'; box.textContent = sc ? 'Fades apply to audio clips.' : 'Click a clip on the timeline.'; return; }
  box.className = ''; const { t, c } = sc;
  const curves = (cur, on) => el('select', { 'aria-label': 'Curve', onChange: (e) => edit(() => on(e.target.value)) }, ...T.FADE_CURVES.map((k) => el('option', { value: k, selected: k === cur }, { scurve: 'S-curve', linear: 'Linear', 'fast-start': 'Fast start', 'slow-start': 'Slow start' }[k])));
  const num = (v, on) => el('input', { type: 'number', min: 0, max: 60, step: 0.1, value: v, onChange: (e) => edit(() => on(parseFloat(e.target.value) || 0)) });
  box.replaceChildren(
    el('label', {}, 'Fade in (s)', num(c.fadeIn, (v) => T.setFade(S.project, S.view, t.id, c.id, { fadeIn: v }))), el('label', {}, 'Curve', curves(c.fadeInCurve, (k) => T.setFade(S.project, S.view, t.id, c.id, { fadeInCurve: k }))),
    el('label', {}, 'Fade out (s)', num(c.fadeOut, (v) => T.setFade(S.project, S.view, t.id, c.id, { fadeOut: v }))), el('label', {}, 'Curve', curves(c.fadeOutCurve, (k) => T.setFade(S.project, S.view, t.id, c.id, { fadeOutCurve: k }))),
    el('div', { class: 'muted' }, `${c.label || t.name} · ${fmt(c.dur)} long`));
}

// ---------- playback ----------
const players = new Map(); // track id -> media element
const vid = $('#vid'), img = $('#img');
function syncMedia(force) {
  if (!S.project) return;
  let showVideo = false, showImg = null;
  for (const t of view().tracks) {
    if (t.kind === 'video') {
      const c = T.clipAt(t, S.t);
      if (c && c.kind === 'image') { showImg = c.src; } else if (c && c.kind === 'video' && !showVideo) {
        showVideo = true; const url = fileUrl(c.src); if (vid.dataset.src !== url) { vid.dataset.src = url; vid.src = url; }
        const want = c.srcIn + (S.t - c.start); vid.muted = !t.extra; vid.volume = Math.min(1, T.clipGainAt(c, S.t) * t.gain);
        if (force || Math.abs(vid.currentTime - want) > 0.3) vid.currentTime = want;
        if (S.playing && vid.paused) vid.play().catch(() => {}); else if (!S.playing && !vid.paused) vid.pause();
      }
      if (t.kind === 'video' && !c) continue;
      if (t.extra && c && c.kind === 'video') continue;
      continue;
    }
    let a = players.get(t.id);
    if (!a) { a = new Audio(); a.preload = 'auto'; players.set(t.id, a); }
    const c = t.muted ? null : T.clipAt(t, S.t);
    if (!c) { if (!a.paused) a.pause(); continue; }
    const url = fileUrl(c.src); if (a.dataset.src !== url) { a.dataset.src = url; a.src = url; }
    const want = c.srcIn + (S.t - c.start);
    a.volume = Math.max(0, Math.min(1, T.clipGainAt(c, S.t) * t.gain));
    if (force || Math.abs(a.currentTime - want) > 0.25) { try { a.currentTime = want; } catch (e) { /* not loaded yet */ } }
    if (S.playing && a.paused) a.play().catch(() => {}); else if (!S.playing && !a.paused) a.pause();
  }
  vid.hidden = !showVideo; img.hidden = !showImg; if (showImg) img.src = fileUrl(showImg);
  if (!showVideo && !vid.paused) vid.pause();
  for (const [id, a] of players) if (!view().tracks.some((t) => t.id === id) && !a.paused) a.pause();
}
let last = 0;
function loop(now) { if (!S.playing) return; const dt = (now - last) / 1000; last = now; S.t += dt; if (S.t >= total()) { S.t = total(); stop(); } syncMedia(); renderMarks(); const sc = $('#tlScroll'); const x = 150 + S.t * S.zoom; if (x > sc.scrollLeft + sc.clientWidth - 40) sc.scrollLeft = x - 200; requestAnimationFrame(loop); }
function play() { if (!S.project) return; if (S.t >= total() - 0.05) S.t = 0; S.playing = true; $('#btnPlay').textContent = 'Pause'; last = performance.now(); syncMedia(true); requestAnimationFrame(loop); }
function stop() { S.playing = false; $('#btnPlay').textContent = 'Play'; vid.pause(); for (const a of players.values()) a.pause(); }
function seek(t) { S.t = Math.max(0, Math.min(total(), t)); syncMedia(true); renderMarks(); }

// ---------- timeline mouse ----------
const timeAt = (e) => { const r = $('#tracks').getBoundingClientRect(); return Math.max(0, (e.clientX - r.left - 150) / S.zoom); };
const snapT = (t) => Math.round(t * 10) / 10;
$('#ruler').addEventListener('mousedown', (e) => { seek(snapT((e.clientX - $('#ruler').getBoundingClientRect().left) / S.zoom)); });
$('#tracks').addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !S.project || e.target.closest('.thead')) return;
  const lane = e.target.closest('.tlane'); if (!lane) return;
  const t0 = snapT(timeAt(e)); const x0 = e.clientX; let dragged = false;
  if (S.tool === 'razor') { edit(() => T.razor(S.project, S.view, t0, [lane.dataset.track])); return; }
  const clipNode = e.target.closest('.clip');
  const move = (m) => { if (!dragged && Math.abs(m.clientX - x0) < 4) return; dragged = true; const t1 = snapT(timeAt(m)); S.sel = { a: Math.min(t0, t1), b: Math.max(t0, t1) }; renderMarks(); };
  const up = () => {
    removeEventListener('mousemove', move); removeEventListener('mouseup', up);
    if (!dragged) { S.sel = null; S.selClip = clipNode ? { trackId: clipNode.dataset.track, clipId: clipNode.dataset.clip } : null; seek(t0); renderTracks(); renderFades(); }
    else if (S.sel && S.sel.b - S.sel.a < 0.05) S.sel = null;
    renderMarks();
  };
  addEventListener('mousemove', move); addEventListener('mouseup', up);
});

// ---------- editing commands ----------
function range() { if (S.sel) return [S.sel.a, S.sel.b]; const sc = selectedClip(); return sc ? [sc.c.start, sc.c.start + sc.c.dur] : null; }
function cutRange(ripple) { const r = range(); if (!r) return toast('Drag across the timeline to select a part, or click a clip.'); edit(() => { T.deleteRange(S.project, S.view, r[0], r[1], { ripple }); S.sel = null; S.selClip = null; if (S.t > total()) S.t = total(); }); }
function splitAtPlayhead() { edit(() => T.razor(S.project, S.view, S.t)); }
async function addMedia() {
  if (!S.project) return toast('Open a recording first.');
  const files = await window.api.chooseMedia();
  if (!files.length) return;
  edit(() => { for (const f of files) { T.addMedia(S.project, S.view, { src: f.src, kind: f.kind, dur: f.dur, start: S.t, label: f.label }); S.media.push(f); } });
}

// ---------- context menu ----------
function showMenu(x, y, items) {
  const m = $('#menu'); m.replaceChildren(...items.map((i) => i === '-' ? el('hr') : el('button', { disabled: !!i.off, onClick: () => { hideMenu(); i.run(); } }, el('span', {}, i.label), el('span', { class: 'muted' }, i.key || ''))));
  m.hidden = false; m.style.left = Math.min(x, innerWidth - 280) + 'px'; m.style.top = Math.min(y, innerHeight - m.offsetHeight - 8) + 'px';
}
const hideMenu = () => { $('#menu').hidden = true; };
$('#tracks').addEventListener('contextmenu', (e) => {
  e.preventDefault(); if (!S.project) return;
  const cn = e.target.closest('.clip'); const t = timeAt(e);
  if (cn && !(S.sel && t >= S.sel.a && t <= S.sel.b)) { S.sel = null; S.selClip = { trackId: cn.dataset.track, clipId: cn.dataset.clip }; renderTracks(); renderMarks(); }
  const has = !!range();
  showMenu(e.clientX, e.clientY, [
    { label: 'Export clip as MP4…', key: 'Ctrl+E', off: !has, run: () => exportDialog({ format: 'mp4', publish: false }) },
    { label: 'Publish clip…', off: !has, run: () => exportDialog({ format: 'mp4', publish: true }) },
    { label: 'Export audio as MP3…', off: !has, run: () => exportDialog({ format: 'mp3', audio: true }) },
    { label: 'Export audio only (WAV, FLAC, AAC)…', off: !has, run: () => exportDialog({ format: 'wav', audio: true }) },
    '-',
    { label: 'Split here', key: 'S', run: () => edit(() => T.razor(S.project, S.view, snapT(t))) },
    { label: S.project.link ? 'Delete selection (both edits)' : 'Delete selection', key: 'Del', off: !has, run: () => cutRange(true) },
    { label: 'Delete and leave a gap', key: 'Shift+Del', off: !has, run: () => cutRange(false) },
  ]);
});
addEventListener('mousedown', (e) => { if (!e.target.closest('#menu')) hideMenu(); });

// ---------- export ----------
function exportDialog(pre = {}) {
  if (!S.project) return toast('Open a recording first.');
  const r = range() || [0, total()];
  const o = { format: pre.format || 'mp4', quality: 'high', both: false, mp3Kbps: 256 };
  const sel = (opts, cur, on) => el('select', { onChange: (e) => on(e.target.value) }, ...opts.map(([v, l]) => el('option', { value: v, selected: v === cur }, l)));
  const prog = el('progress', { max: 1, value: 0, hidden: true }); const err = el('div', { class: 'muted' });
  const go = el('button', { class: 'btn primary', onClick: async () => {
    go.disabled = true; prog.hidden = false; err.textContent = '';
    const jobs = o.both ? ['h', 'v'] : [S.view];
    for (const v of jobs) {
      const base = `${S.project.name} ${fmt(r[0]).replace(':', 'm')}-${fmt(r[1]).replace(':', 'm')}${jobs.length > 1 ? (v === 'h' ? ' Horizontal' : ' Vertical') : ''}`;
      const res = await window.api.exportClip({ view: S.project.views[v], range: r, name: base, opts: { format: o.format, quality: o.quality, view: v, mp3Kbps: o.mp3Kbps } });
      if (res.canceled) { go.disabled = false; prog.hidden = true; return; }
      if (!res.ok) { err.textContent = `Export failed: ${res.error}`; go.disabled = false; return; }
      toast(`Saved ${res.file}`, 'ok', 9000);
    }
    closeModal();
  } }, 'Export');
  window.api.onProgress && (S.offProgress && S.offProgress(), S.offProgress = window.api.onProgress((p) => { prog.value = p; }));
  const audioFmts = [['mp3', 'MP3'], ['wav', 'WAV · 24-bit'], ['flac', 'FLAC'], ['aac', 'AAC (.m4a)']];
  const videoFmts = [['mp4', 'MP4 · H.264 + AAC'], ['mov', 'MOV'], ['mkv', 'MKV'], ...audioFmts];
  $('#modal').replaceChildren(el('div', { class: 'modal' },
    el('h2', {}, `Export ${S.sel || S.selClip ? 'clip' : 'whole edit'} · ${fmt(r[0])} to ${fmt(r[1])} (${fmt(r[1] - r[0])})`),
    el('div', { class: 'row' }, 'Version', sel([['one', `This tab (${S.view === 'h' ? 'Horizontal 16:9' : 'Vertical 9:16'})`], ['both', 'Both, horizontal and vertical']], 'one', (v) => { o.both = v === 'both'; })),
    el('div', { class: 'row' }, 'Format', sel(pre.audio ? audioFmts : videoFmts, o.format, (v) => { o.format = v; })),
    el('div', { class: 'row' }, 'MP3 bitrate', sel([[128, '128 kbps'], [192, '192 kbps'], [256, '256 kbps'], [320, '320 kbps (best)']], o.mp3Kbps, (v) => { o.mp3Kbps = Number(v); })),
    el('div', { class: 'row' }, 'Video quality', sel([['high', 'High'], ['medium', 'Medium'], ['small', 'Small file']], 'high', (v) => { o.quality = v; })),
    pre.publish ? el('div', {}, el('div', { class: 'muted', style: 'margin-top:12px' }, 'THEN PUBLISH TO'), el('div', { class: 'chips' }, ...['YouTube / Shorts', 'Facebook / Instagram', 'TikTok'].map((n) => el('span', { class: 'chip' }, `${n} · coming soon`))), el('div', { class: 'muted' }, 'Posting to social sites isn’t built yet. For now the clip is saved as a file you can upload.')) : null,
    prog, err,
    el('div', { class: 'actions' }, el('button', { class: 'btn', onClick: closeModal }, 'Cancel'), go)));
  $('#modal').hidden = false;
}
const closeModal = () => { $('#modal').hidden = true; };

// ---------- wiring ----------
$('#tabH').onclick = () => setView('h'); $('#tabV').onclick = () => setView('v');
$('#btnOpen').onclick = async () => openSession(await window.api.chooseSession());
$('#btnAdd').onclick = addMedia; $('#btnQuick').onclick = () => exportDialog({ format: 'mp4' }); $('#btnExport').onclick = () => exportDialog({ format: 'mp4' });
$('#btnPlay').onclick = () => (S.playing ? stop() : play());
$('#btnRipple').onclick = () => cutRange(true); $('#btnGap').onclick = () => cutRange(false); $('#btnUndo').onclick = undo;
$('#btnLink').onclick = () => { if (!S.project) return; snap(); S.project.link = !S.project.link; if (S.project.link) toast('Linked: cuts now apply to both edits. Make sure both start out the same.', '', 6000); render(); };
$('#zoom').oninput = (e) => { S.zoom = parseFloat(e.target.value); renderTracks(); };
document.querySelectorAll('.tool').forEach((b) => { b.onclick = () => { S.tool = b.dataset.tool; document.body.classList.toggle('razor', S.tool === 'razor'); document.querySelectorAll('.tool').forEach((x) => x.classList.toggle('on', x === b)); }; });
addEventListener('keydown', (e) => {
  if (e.target.matches('input,select,textarea')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (e.code === 'Space') { e.preventDefault(); S.playing ? stop() : play(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') cutRange(!e.shiftKey);
  else if (mod && e.key === 'z') undo();
  else if (mod && e.key === 'e') exportDialog({ format: 'mp4' });
  else if (e.key === 's' && !mod) splitAtPlayhead();
  else if (e.key === 'ArrowLeft') seek(S.t - (e.shiftKey ? 5 : 1)); else if (e.key === 'ArrowRight') seek(S.t + (e.shiftKey ? 5 : 1));
  else if (e.key === 'Escape') { closeModal(); hideMenu(); S.sel = null; renderMarks(); }
});
window.api.onOpenSession((dir) => openSession(dir));
window.api.onMenu((m) => { if (m === 'open') $('#btnOpen').click(); else if (m === 'add') addMedia(); else if (m === 'export') exportDialog({ format: 'mp4' }); });
window.__ce = S; // for tests
render();

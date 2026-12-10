const T = window.T;
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (k === 'style') e.style.cssText = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v); } for (const k of kids.flat()) if (k != null) e.append(k); return e; };
const fileUrl = (p) => 'ce://file/?p=' + encodeURIComponent(p);
const fmt = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };
const COLORS = { h: '#5aa9ff', v: '#b48cff' };

const S = { project: null, view: 'h', tool: 'select', sel: null, selClip: null, t: 0, zoom: 2, playing: false, undo: [], peaks: new Map(), media: [], proxy: new Map(), rec: null, test: null };
const store = { get: (k, d) => { try { return localStorage.getItem('ce-' + k) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem('ce-' + k, v); } catch (e) { /* ignore */ } } };
const view = () => S.project.views[S.view];
const total = () => (S.project ? Math.max(T.duration(S.project.views.h), T.duration(S.project.views.v), 1) : 1);

function toast(msg, kind = '', ms = 5000) { const t = el('div', { class: `toast ${kind}` }, msg); $('#toasts').append(t); setTimeout(() => t.remove(), ms); }

// ---------- undo ----------
function snap() { if (!S.project) return; S.undo.push(JSON.stringify({ views: S.project.views, link: S.project.link })); if (S.undo.length > 60) S.undo.shift(); }
function undo() { const j = S.undo.pop(); if (!j) return; const o = JSON.parse(j); S.project.views = o.views; S.project.link = o.link; S.selClip = null; render(); dirty(); }
let saveTimer = null;
function dirty() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { if (S.project && S.project.sessionDir) window.api.saveProject(S.project.sessionDir, S.project); }, 800); }
function edit(fn) { if (!S.project) return; snap(); fn(); render(); dirty(); }

// ---------- loading ----------
async function openSession(dir) {
  if (!dir) return;
  const r = await window.api.loadSession(dir);
  if (!r.ok) return toast(`Couldn’t open that recording: ${r.error}`, 'err', 9000);
  stop(); S.project = r.project; S.undo = []; S.sel = null; S.selClip = null; S.t = 0; S.media = []; S.proxy.clear();
  $('#sessionName').textContent = S.project.name;
  fitZoom(); render(); wantProxies();
  const hasVideo = ['h', 'v'].some((v) => S.project.views[v].tracks.some((t) => t.kind === 'video' && t.clips.length));
  toast(hasVideo ? 'Recording opened. Video and every audio source are on their own tracks.' : 'Recording opened, but no video was found for it. Audio is on its own tracks.', hasVideo ? 'ok' : 'err', 8000);
  if (S.project.note) toast(S.project.note, '', 12000);
}
async function newProject() {
  const dir = await window.api.newProjectDir();
  stop(); S.project = T.makeProject({ name: 'New project', sessionDir: dir, link: true }); S.undo = []; S.sel = null; S.selClip = null; S.t = 0; S.media = [];
  S.view = 'h'; T.addTrack(S.project, 'h', { kind: 'video', name: 'Video 1' }); T.addTrack(S.project, 'h', { kind: 'audio', name: 'Audio 1' });
  $('#sessionName').textContent = S.project.name; render();
}
// Small copies of the videos that play smoothly in the editor.
function wantProxies() {
  if (!S.project) return;
  for (const v of ['h', 'v']) for (const t of S.project.views[v].tracks) for (const c of t.clips) {
    if (c.kind !== 'video' || S.proxy.has(c.src)) continue;
    S.proxy.set(c.src, null);
    $('#vmsg').hidden = false; $('#vmsg').textContent = 'Preparing video preview…';
    window.api.proxy(c.src).then((p) => { S.proxy.set(c.src, p || false); if (![...S.proxy.values()].includes(null)) $('#vmsg').hidden = true; if (!p) toast('Couldn’t prepare a preview of ' + (c.label || 'a video') + '. It will still export.', 'err'); vid.dataset.src = ''; syncMedia(true); });
  }
}
const mediaSrc = (c) => { const p = S.proxy.get(c.src); return p ? p : c.src; };
function fitZoom() { const w = $('#tlScroll').clientWidth - 190; S.zoom = Math.max(0.2, Math.min(12, w / total())); $('#zoom').value = S.zoom; }

// ---------- drawing ----------
function setView(v) { S.view = v; document.body.classList.toggle('vert', v === 'v'); $('#tabH').className = 'tab' + (v === 'h' ? ' on-h' : ''); $('#tabV').className = 'tab' + (v === 'v' ? ' on-v' : ''); S.selClip = null; render(); }

function drawWave(canvas, c, color) {
  const pk = S.peaks.get(c.src);
  const w = canvas.width = Math.min(16000, Math.max(1, Math.round(c.dur * S.zoom))); const h = canvas.height = 36;
  const g = canvas.getContext('2d'); g.fillStyle = color; g.globalAlpha = 0.8;
  if (!pk) g.fillRect(0, h / 2 - 1, w, 2);
  else for (let x = 0; x < w; x++) { const i = Math.floor((c.srcIn + (x / w) * c.dur) * 4); const a = Math.max(1, (pk[i] || 0) / 255 * (h / 2)); g.fillRect(x, h / 2 - a, 1, a * 2); }
  // the fade shapes, drawn as a line over the sound
  g.globalAlpha = 0.95; g.strokeStyle = '#fff'; g.lineWidth = 1.2;
  const env = (x0, x1, fn) => { g.beginPath(); for (let x = x0; x <= x1; x++) { const y = (1 - fn(x)) * (h - 3) + 1; if (x === x0) g.moveTo(x, y); else g.lineTo(x, y); } g.stroke(); };
  if (c.fadeIn > 0) { const fw = Math.min(w, c.fadeIn * S.zoom); env(0, Math.floor(fw), (x) => T.fadeGain(c.fadeInCurve, x / fw)); }
  if (c.fadeOut > 0) { const fw = Math.min(w, c.fadeOut * S.zoom); env(Math.floor(w - fw), w, (x) => T.fadeGain(c.fadeOutCurve, (w - x) / fw)); }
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
  const anySolo = view().tracks.some((x) => x.solo);
  const rows = view().tracks.map((t) => {
    const lane = el('div', { class: 'tlane', style: `width:${w}px` });
    lane.dataset.track = t.id;
    for (const c of t.clips) {
      const col = t.color;
      const node = el('div', { class: 'clip' + (S.selClip && S.selClip.clipId === c.id ? ' sel' : ''), style: `left:${c.start * S.zoom}px;width:${Math.max(2, c.dur * S.zoom)}px;border-color:${col};background:${col}${c.kind === 'audio' ? '33' : '55'}` });
      node.dataset.clip = c.id; node.dataset.track = t.id;
      if (c.kind === 'audio') { const cv = el('canvas'); node.append(cv); drawWave(cv, c, col); loadPeaks(c); }
      if (c.fadeIn > 0) node.append(el('div', { class: 'fi', style: `left:0;width:${c.fadeIn * S.zoom}px;background:linear-gradient(90deg,rgba(0,0,0,.5),transparent)` }));
      if (c.fadeOut > 0) node.append(el('div', { class: 'fo', style: `right:0;width:${c.fadeOut * S.zoom}px;background:linear-gradient(270deg,rgba(0,0,0,.5),transparent)` }));
      node.append(el('span', {}, c.label || t.name));
      if (c.kind === 'audio') {
        const fi = el('div', { class: 'fh fi-h', title: 'Drag to fade in', style: `left:${Math.min(c.fadeIn * S.zoom, c.dur * S.zoom - 10)}px` }); fi.dataset.fade = 'in';
        const fo = el('div', { class: 'fh fo-h', title: 'Drag to fade out', style: `right:${Math.min(c.fadeOut * S.zoom, c.dur * S.zoom - 10)}px` }); fo.dataset.fade = 'out';
        node.append(fi, fo);
      }
      node.append(el('div', { class: 'eh l', title: 'Drag to trim' }), el('div', { class: 'eh r', title: 'Drag to trim' }));
      lane.append(node);
    }
    const b = (txt, on, cls, tip, fn) => el('button', { class: on ? cls : '', title: tip, 'aria-pressed': String(!!on), onClick: (e) => { e.stopPropagation(); fn(); } }, txt);
    const mute = b('M', t.muted, 'on-m', 'Mute', () => { snap(); for (const x of twin(t)) x.muted = !t.muted; render(); dirty(); });
    const solo = b('S', t.solo, 'on-s', 'Solo', () => { snap(); for (const x of twin(t)) x.solo = !t.solo; render(); dirty(); });
    const arm = t.kind === 'audio' ? b('R', t.arm, 'on-r', 'Record arm: Record puts the new take on this track', () => { const on = !t.arm; for (const x of view().tracks) x.arm = false; t.arm = on; render(); }) : null;
    const rm = el('button', { class: 'x', title: 'Remove this track', 'aria-label': `Remove ${t.name}`, onClick: (e) => { e.stopPropagation(); removeTrack(t); } }, '×');
    const head = el('div', { class: 'thead' }, el('div', { class: 'nm' }, el('i', { style: `background:${t.color}` }), el('span', { ondblclick: () => {} }, t.name)), el('div', { class: 'tb' }, mute, solo, arm, rm));
    head.dataset.track = t.id;
    head.querySelector('.nm span').addEventListener('dblclick', () => renameTrack(t, head));
    const row = el('div', { class: 'trow' + (t.arm ? ' armed' : '') + (anySolo && !t.solo ? ' dim' : '') }, head, lane);
    return row;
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
    input.addEventListener('pointerdown', () => snap()); input.addEventListener('change', () => dirty());
    const dbl = el('div', { class: 'db' }, db + ' dB');
    return el('div', { class: 'fader' }, input, el('div', {}, t.name), dbl, el('button', { class: t.muted ? 'on' : '', onClick: () => { snap(); setMute(t, !t.muted); render(); dirty(); } }, 'Mute'));
  });
  $('#mixer').replaceChildren(...rows);
}
function removeTrack(t) { edit(() => { T.removeTrack(S.project, S.view, t.id); S.selClip = null; }); }
function renameTrack(t, head) {
  const span = head.querySelector('.nm span'); const inp = el('input', { value: t.name, 'aria-label': 'Track name' });
  span.replaceWith(inp); inp.focus(); inp.select();
  const done = (ok) => { if (ok && inp.value.trim()) edit(() => T.renameTrack(S.project, S.view, t.id, inp.value.trim())); else renderTracks(); };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); e.stopPropagation(); }); inp.addEventListener('blur', () => done(true));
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
  const anySolo = view().tracks.some((x) => x.solo);
  for (const t of view().tracks) {
    if (t.kind === 'video') {
      const c = T.clipAt(t, S.t);
      if (c && c.kind === 'image') { showImg = c.src; } else if (c && c.kind === 'video' && !showVideo) {
        showVideo = true; const url = fileUrl(mediaSrc(c)); if (vid.dataset.src !== url) { vid.dataset.src = url; vid.src = url; }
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
    const c = (t.muted || (anySolo && !t.solo)) ? null : T.clipAt(t, S.t);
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
// Snap to the playhead and clip edges when close, else to a tenth of a second.
function snapT(t, skipId) {
  const cands = [0, S.t];
  if (S.project) for (const tr of view().tracks) for (const c of tr.clips) if (c.id !== skipId) cands.push(c.start, c.start + c.dur);
  let best = null; for (const x of cands) if (Math.abs(x - t) * S.zoom < 8 && (best == null || Math.abs(x - t) < Math.abs(best - t))) best = x;
  return best != null ? best : Math.round(t * 10) / 10;
}
let raf = 0; const soon = (fn) => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; fn(); }); };
function drag(onMove, onUp) { const mv = (m) => onMove(m); const up = (m) => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); onUp && onUp(m); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); }

$('#ruler').addEventListener('mousedown', (e) => { const go = (m) => seek(snapT((m.clientX - $('#ruler').getBoundingClientRect().left) / S.zoom)); go(e); drag(go); });
$('#tracks').addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !S.project || e.target.closest('.thead')) return;
  const lane = e.target.closest('.tlane'); if (!lane) return;
  const clipNode = e.target.closest('.clip');
  const trackId = lane.dataset.track;
  // drag a fade handle
  if (clipNode && e.target.classList.contains('fh')) {
    const f = T.findClip(S.project, S.view, clipNode.dataset.track, clipNode.dataset.clip); if (!f) return;
    snap(); const isIn = e.target.dataset.fade === 'in';
    S.selClip = { trackId: f.t.id, clipId: f.c.id };
    drag((m) => { const t = timeAt(m) - f.c.start; const len = isIn ? t : f.c.dur - t; soon(() => { T.setFade(S.project, S.view, f.t.id, f.c.id, isIn ? { fadeIn: Math.max(0, len) } : { fadeOut: Math.max(0, len) }); renderTracks(); renderFades(); }); }, () => { dirty(); renderTracks(); });
    return;
  }
  // trim an edge
  if (clipNode && e.target.classList.contains('eh') && S.tool !== 'razor') {
    const f = T.findClip(S.project, S.view, clipNode.dataset.track, clipNode.dataset.clip); if (!f) return;
    snap(); const side = e.target.classList.contains('l') ? 'left' : 'right';
    f.c.maxDur = f.c.kind === 'image' ? 0 : (S.peaks.get(f.c.src) ? S.peaks.get(f.c.src).length / 4 : 0);
    drag((m) => soon(() => { T.trimClip(S.project, S.view, f.t.id, f.c.id, side, snapT(timeAt(m), f.c.id)); renderTracks(); }), () => { delete f.c.maxDur; dirty(); render(); });
    return;
  }
  const t0 = snapT(timeAt(e)); const x0 = e.clientX;
  if (S.tool === 'razor') { edit(() => T.razor(S.project, S.view, t0, [lane.dataset.track])); return; }
  // move a clip
  if (S.tool === 'move' && clipNode) {
    const f = T.findClip(S.project, S.view, clipNode.dataset.track, clipNode.dataset.clip); if (!f) return;
    snap(); S.selClip = { trackId: f.t.id, clipId: f.c.id }; S.sel = null; const grab = timeAt(e) - f.c.start; let moved = false;
    drag((m) => { moved = true; soon(() => { let ns = timeAt(m) - grab; const a = snapT(ns, f.c.id); const bb = snapT(ns + f.c.dur, f.c.id); ns = Math.abs(a - ns) <= Math.abs(bb - ns - f.c.dur) ? a : bb - f.c.dur; T.moveClip(S.project, S.view, f.t.id, f.c.id, ns); renderTracks(); }); }, () => { if (!moved) S.undo.pop(); dirty(); render(); });
    return;
  }
  // select a range, or click a clip
  let dragged = false;
  drag((m) => { if (!dragged && Math.abs(m.clientX - x0) < 4) return; dragged = true; const t1 = snapT(timeAt(m)); S.sel = { a: Math.min(t0, t1), b: Math.max(t0, t1) }; renderMarks(); }, () => {
    if (!dragged) { S.sel = null; S.selClip = clipNode ? { trackId: clipNode.dataset.track, clipId: clipNode.dataset.clip } : null; seek(t0); renderTracks(); renderFades(); }
    else if (S.sel && S.sel.b - S.sel.a < 0.05) S.sel = null;
    renderMarks();
  });
});
$('#tracks').addEventListener('mousemove', (e) => { const n = e.target.closest('.clip'); if (n) n.style.cursor = e.target.classList.contains('eh') ? 'ew-resize' : ''; });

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
$('#tracks').addEventListener('contextmenu', (e) => {
  const head = e.target.closest('.thead'); if (!head || !S.project) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const t = view().tracks.find((x) => x.id === head.dataset.track); if (!t) return;
  showMenu(e.clientX, e.clientY, [
    { label: 'Rename track', run: () => renameTrack(t, head) },
    { label: 'Remove track', run: () => removeTrack(t) },
    '-', { label: 'Add audio track', run: () => addTrack('audio') }, { label: 'Add video track', run: () => addTrack('video') },
  ]);
}, true);
addEventListener('mousedown', (e) => { if (!e.target.closest('#menu')) hideMenu(); });
function addTrack(kind) { edit(() => { T.addTrack(S.project, S.view, { kind }); }); }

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

// ---------- recording from an input device ----------
async function refreshDevices() {
  try {
    const tmp = await navigator.mediaDevices.getUserMedia({ audio: true }); tmp.getTracks().forEach((x) => x.stop());   // asks permission so device names show
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
    const sel = $('#inputDev'); const want = store.get('input', '');
    sel.replaceChildren(el('option', { value: '' }, 'Default input'), ...devs.filter((d) => d.deviceId !== 'default').map((d) => el('option', { value: d.deviceId, selected: d.deviceId === want }, d.label || 'Input')));
  } catch (e) { toast('Couldn’t reach an audio input. Check the microphone permission.', 'err', 8000); }
}
async function openInput() {
  const id = $('#inputDev').value;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: id ? { exact: id } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } });
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser(); an.fftSize = 512; src.connect(an);
  return { stream, ctx, src, an };
}
function meterLoop(inp) {
  const buf = new Float32Array(inp.an.fftSize);
  const tick = () => { if (!inp.live) return; inp.an.getFloatTimeDomainData(buf); let m = 0; for (const x of buf) m = Math.max(m, Math.abs(x)); $('#inMeter').value = Math.min(1, m); requestAnimationFrame(tick); };
  inp.live = true; tick();
}
async function closeInput(inp) { if (!inp) return; inp.live = false; try { inp.stream.getTracks().forEach((x) => x.stop()); await inp.ctx.close(); } catch (e) { /* ignore */ } $('#inMeter').value = 0; }
async function toggleTest() { if (S.test) { await closeInput(S.test); S.test = null; $('#btnTest').classList.remove('on'); return; } try { S.test = await openInput(); meterLoop(S.test); $('#btnTest').classList.add('on'); } catch (e) { toast(`Couldn’t open that input: ${e.message}`, 'err'); } }

async function startRecord() {
  if (!S.project) return;
  if (S.rec) return;
  if (S.test) await toggleTest();
  let inp; try { inp = await openInput(); } catch (e) { return toast(`Couldn’t open that input: ${e.message}`, 'err', 8000); }
  await inp.ctx.audioWorklet.addModule('rec-worklet.js');
  const node = new AudioWorkletNode(inp.ctx, 'ce-rec', { numberOfInputs: 1, numberOfOutputs: 0 });
  inp.src.connect(node);
  // Onto the armed track, or a brand new one.
  snap();
  let tr = view().tracks.find((x) => x.arm && x.kind === 'audio');
  if (!tr) { tr = T.addTrack(S.project, S.view, { kind: 'audio', name: 'Recording' }); render(); }
  const take = await window.api.recOpen({ dir: S.project.sessionDir, name: tr.name.replace(/[\\/:*?"<>|]/g, '_'), rate: inp.ctx.sampleRate, channels: 2 });
  node.port.onmessage = (e) => window.api.recChunk(take.id, e.data);
  S.rec = { inp, node, take, trackId: tr.id, start: S.t, wall: performance.now(), ghost: null };
  store.set('input', $('#inputDev').value);
  meterLoop(inp); $('#btnRec').classList.add('on'); $('#btnRec').textContent = '■ Stop';
  if (!S.playing) { S.rec.startedPlay = true; play(); }
  ghostLoop();
}
function ghostLoop() {
  if (!S.rec) return;
  const lane = document.querySelector(`.tlane[data-track="${S.rec.trackId}"]`);
  if (lane) { if (!S.rec.ghost || !S.rec.ghost.isConnected) { S.rec.ghost = el('div', { class: 'ghost' }); lane.append(S.rec.ghost); } const d = (performance.now() - S.rec.wall) / 1000; S.rec.ghost.style.left = (S.rec.start * S.zoom) + 'px'; S.rec.ghost.style.width = Math.max(2, d * S.zoom) + 'px'; }
  requestAnimationFrame(ghostLoop);
}
async function stopRecord() {
  const r = S.rec; if (!r) return; S.rec = null;
  r.node.port.postMessage('stop'); await new Promise((res) => setTimeout(res, 250));
  const done = await window.api.recClose(r.take.id);
  await closeInput(r.inp);
  if (r.startedPlay) stop();
  $('#btnRec').classList.remove('on'); $('#btnRec').textContent = '● Record';
  if (!done || done.seconds <= 0.05) { toast('Nothing was recorded.', 'err'); render(); return; }
  const lat = (parseFloat($('#latency').value) || 0) / 1000;
  const label = r.take.file.split(/[\\/]/).pop().replace(/\.wav$/i, '');
  // The take goes on the armed/new track in this edit, and its twin in the other when linked.
  for (const v of (S.project.link ? ['h', 'v'] : [S.view])) {
    const t = S.project.views[v].tracks.find((x) => x.id.slice(2) === r.trackId.slice(2)); if (!t) continue;
    T.addClip(S.project, v, t.id, T.makeClip({ kind: 'audio', src: done.file, start: Math.max(0, r.start - lat), srcIn: 0, dur: done.seconds, label }), { replace: true });
  }
  render(); dirty(); toast(`Recorded ${fmt(done.seconds)} onto “${label.replace(/ \d+$/, '')}”.`, 'ok');
}
const toggleRecord = () => (S.rec ? stopRecord() : startRecord());

// ---------- wiring ----------
$('#tabH').onclick = () => setView('h'); $('#tabV').onclick = () => setView('v');
$('#btnOpen').onclick = async () => openSession(await window.api.chooseSession());
$('#btnAdd').onclick = addMedia; $('#btnQuick').onclick = () => exportDialog({ format: 'mp4' }); $('#btnExport').onclick = () => exportDialog({ format: 'mp4' });
$('#btnPlay').onclick = () => (S.playing ? stop() : play());
$('#btnRec').onclick = toggleRecord; $('#btnTest').onclick = toggleTest; $('#btnAddTrack').onclick = (e) => { const r = e.target.getBoundingClientRect(); showMenu(r.left, r.top - 90, [{ label: 'Add audio track', run: () => addTrack('audio') }, { label: 'Add video track', run: () => addTrack('video') }]); };
$('#inputDev').onchange = () => store.set('input', $('#inputDev').value); $('#latency').value = store.get('latency', '0'); $('#latency').onchange = (e) => store.set('latency', e.target.value);
$('#btnRipple').onclick = () => cutRange(true); $('#btnGap').onclick = () => cutRange(false); $('#btnUndo').onclick = undo;
$('#btnLink').onclick = () => { if (!S.project) return; snap(); S.project.link = !S.project.link; if (S.project.link) toast('Linked: cuts now apply to both edits. Make sure both start out the same.', '', 6000); render(); };
$('#zoom').oninput = (e) => { S.zoom = parseFloat(e.target.value); renderTracks(); };
document.querySelectorAll('.tool').forEach((b) => { b.onclick = () => { S.tool = b.dataset.tool; document.body.classList.toggle('razor', S.tool === 'razor'); document.body.classList.toggle('move', S.tool === 'move'); document.querySelectorAll('.tool').forEach((x) => x.classList.toggle('on', x === b)); }; });
addEventListener('keydown', (e) => {
  if (e.target.matches('input,select,textarea')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (e.code === 'Space') { e.preventDefault(); S.playing ? stop() : play(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') cutRange(!e.shiftKey);
  else if (mod && e.key === 'z') undo();
  else if (mod && e.key === 'e') exportDialog({ format: 'mp4' });
  else if (e.key === 's' && !mod) splitAtPlayhead();
  else if (e.key === 'r' && !mod) toggleRecord();
  else if (!mod && ['v', 'm', 'c'].includes(e.key)) document.querySelector(`.tool[data-tool="${{ v: 'select', m: 'move', c: 'razor' }[e.key]}"]`).click();
  else if (e.key === 'ArrowLeft') seek(S.t - (e.shiftKey ? 5 : 1)); else if (e.key === 'ArrowRight') seek(S.t + (e.shiftKey ? 5 : 1));
  else if (e.key === 'Escape') { closeModal(); hideMenu(); S.sel = null; renderMarks(); }
});
window.api.onOpenSession((dir) => { S.opening = true; openSession(dir); });
window.api.onMenu((m) => { if (m === 'open') $('#btnOpen').click(); else if (m === 'add') addMedia(); else if (m === 'export') exportDialog({ format: 'mp4' }); });
window.__ce = S; // for tests
render();
refreshDevices();
if (!window.__noAutoProject) setTimeout(() => { if (!S.project && !S.opening) newProject(); }, 600);

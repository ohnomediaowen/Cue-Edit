// The editing model. No UI and no Electron in here so it can be tested on its own.
// A project holds two edits ("views": h = horizontal, v = vertical). Each has its own tracks and
// clips, so with the link OFF they are fully independent. With the link ON, every edit made in one
// view is repeated in the other.
'use strict';

const VIEWS = ['h', 'v'];
let nextId = 1;
const uid = (p) => `${p}${nextId++}`;
const EPS = 1e-6;
const SILENCE_DB = -60;

// The same fade shapes Cueline uses, and the same rule: fades run in dB with -60 dB as silence.
const FADE_CURVES = ['scurve', 'linear', 'fast-start', 'slow-start'];
function curveProgress(curve, t) {
  const x = Math.min(1, Math.max(0, t));
  switch (curve) {
    case 'linear': return x;
    case 'fast-start': return 1 - (1 - x) * (1 - x);
    case 'slow-start': return x * x;
    default: return x * x * (3 - 2 * x);
  }
}
// Gain (0..1) a fade has reached after x (0..1) of its length. x = 1 is full volume.
function fadeGain(curve, x) {
  if (x >= 1) return 1;
  if (x <= 0) return 0;
  const db = SILENCE_DB + (0 - SILENCE_DB) * curveProgress(curve, x);
  return db <= SILENCE_DB ? 0 : Math.pow(10, db / 20);
}

function makeClip(o) {
  return { id: uid('c'), kind: 'audio', src: '', srcIn: 0, start: 0, dur: 0, fadeIn: 0, fadeOut: 0, fadeInCurve: 'scurve', fadeOutCurve: 'scurve', gain: 1, label: '', ...o };
}
function makeProject(o = {}) {
  return { name: 'Untitled', link: true, views: { h: { tracks: [] }, v: { tracks: [] } }, ...o };
}
const end = (c) => c.start + c.dur;
const duration = (view) => view.tracks.reduce((m, t) => t.clips.reduce((n, c) => Math.max(n, end(c)), m), 0);

// Split a clip at timeline time t. Returns [left, right] or null if t is not inside it.
function splitClip(c, t) {
  if (t <= c.start + EPS || t >= end(c) - EPS) return null;
  const left = { ...c, dur: t - c.start, fadeOut: 0 };
  const right = { ...c, id: uid('c'), start: t, srcIn: c.srcIn + (t - c.start), dur: end(c) - t, fadeIn: 0 };
  return [left, right];
}

function splitTrackAt(track, t) {
  const out = [];
  for (const c of track.clips) { const s = splitClip(c, t); if (s) out.push(...s); else out.push(c); }
  track.clips = out;
}

// Which views does an edit made in `view` touch?
const targets = (p, view) => (p.link ? VIEWS : [view]);

function razor(p, view, t, trackIds) {
  for (const v of targets(p, view)) for (const tr of p.views[v].tracks) if (!trackIds || trackIds.includes(tr.id) || (p.link && trackIds.some((id) => id.slice(2) === tr.id.slice(2)))) splitTrackAt(tr, t);
}

// Remove [a, b). ripple = close the gap on every track of that view so edits stay in sync.
function deleteRange(p, view, a, b, { ripple = true } = {}) {
  if (b - a < EPS) return;
  for (const v of targets(p, view)) {
    for (const tr of p.views[v].tracks) {
      splitTrackAt(tr, a); splitTrackAt(tr, b);
      const keep = [];
      for (const c of tr.clips) {
        if (c.start >= a - EPS && end(c) <= b + EPS) continue;
        if (ripple && c.start >= b - EPS) keep.push({ ...c, start: c.start - (b - a) }); else keep.push(c);
      }
      tr.clips = keep;
    }
  }
}

// Sets fades on one clip. With the link on, the matching clip in the other edit (same source, same
// place) gets the same fade, so the two mixes stay alike.
function setFade(p, view, trackId, clipId, { fadeIn, fadeOut, fadeInCurve, fadeOutCurve }) {
  const apply = (c) => {
    if (fadeIn != null) c.fadeIn = Math.max(0, Math.min(fadeIn, c.dur - c.fadeOut));
    if (fadeOut != null) c.fadeOut = Math.max(0, Math.min(fadeOut, c.dur - c.fadeIn));
    if (FADE_CURVES.includes(fadeInCurve)) c.fadeInCurve = fadeInCurve;
    if (FADE_CURVES.includes(fadeOutCurve)) c.fadeOutCurve = fadeOutCurve;
  };
  const tr = p.views[view].tracks.find((x) => x.id === trackId);
  const c = tr && tr.clips.find((x) => x.id === clipId);
  if (!c) return;
  apply(c);
  if (p.link) {
    const other = p.views[view === 'h' ? 'v' : 'h'].tracks.find((x) => x.id.slice(2) === trackId.slice(2));
    const m = other && other.clips.find((x) => x.src === c.src && Math.abs(x.start - c.start) < 0.01 && Math.abs(x.dur - c.dur) < 0.01);
    if (m) apply(m);
  }
}

// Add a stand-alone file (video, image or audio) as a new clip on a (new) track.
function addMedia(p, view, { src, kind, dur, start = 0, label }) {
  const views = targets(p, view);
  const tid = uid('t');
  for (const v of views) {
    p.views[v].tracks.push({ id: `${v}-${tid}`, kind: kind === 'audio' ? 'audio' : 'video', name: label || 'Added', sub: kind, color: kind === 'audio' ? '#ff8fa3' : '#f2b84b', gain: 1, muted: false, extra: true, extraKey: tid, clips: [makeClip({ src, kind, start, dur: kind === 'image' ? (dur || 5) : dur, label })] });
  }
}

// Volume (0..1) of a clip at timeline time t: fades only; the track fader is applied by the caller.
// ---------- tracks and clip moves ----------
const TRACK_COLORS = ['#4fd1a5', '#f2b84b', '#ff8fa3', '#6ee0f0', '#c0c8d6', '#9be564', '#ffa86b', '#8fa8ff'];
// A track made by the user. With the link on it appears in both edits (same key, so they stay twins).
function addTrack(p, view, { kind = 'audio', name } = {}) {
  const key = uid('t');
  const n = p.views[view].tracks.filter((t) => t.kind === kind).length + 1;
  const color = kind === 'video' ? '#f2b84b' : TRACK_COLORS[(p.views[view].tracks.length) % TRACK_COLORS.length];
  const made = [];
  for (const v of targets(p, view)) {
    const t = { id: `${v}-${key}`, kind, name: name || (kind === 'video' ? `Video ${n}` : `Audio ${n}`), sub: 'added', color, gain: 1, muted: false, solo: false, arm: false, extra: true, extraKey: key, clips: [] };
    p.views[v].tracks.push(t); made.push(t);
  }
  return made.find((t) => t.id.startsWith(view)) || made[0];
}
function removeTrack(p, view, trackId) {
  for (const v of targets(p, view)) p.views[v].tracks = p.views[v].tracks.filter((t) => t.id.slice(2) !== trackId.slice(2) || (!p.link && v !== view));
}
function renameTrack(p, view, trackId, name) {
  for (const v of targets(p, view)) for (const t of p.views[v].tracks) if (t.id.slice(2) === trackId.slice(2) && (p.link || v === view)) t.name = name;
}
// The same clip in the other edit (same track key, source and place), when the link is on.
function twinClips(p, view, trackId, clip) {
  if (!p.link) return [];
  const ov = view === 'h' ? 'v' : 'h';
  const tr = p.views[ov].tracks.find((x) => x.id.slice(2) === trackId.slice(2));
  const m = tr && tr.clips.find((x) => x.src === clip.src && Math.abs(x.start - clip.start) < 0.01 && Math.abs(x.dur - clip.dur) < 0.01 && Math.abs(x.srcIn - clip.srcIn) < 0.01);
  return m ? [m] : [];
}
function findClip(p, view, trackId, clipId) {
  const t = p.views[view].tracks.find((x) => x.id === trackId); const c = t && t.clips.find((x) => x.id === clipId);
  return c ? { t, c } : null;
}
function moveClip(p, view, trackId, clipId, start) {
  const f = findClip(p, view, trackId, clipId); if (!f) return;
  const twins = twinClips(p, view, trackId, f.c);
  const s = Math.max(0, start);
  f.c.start = s; for (const m of twins) m.start = s;
}
// Pull one edge of a clip in or out. Fades stay inside the new length.
function trimClip(p, view, trackId, clipId, side, t) {
  const f = findClip(p, view, trackId, clipId); if (!f) return;
  const twins = twinClips(p, view, trackId, f.c);
  const apply = (c, ref) => {
    if (side === 'left') {
      const lo = Math.max(ref.start - ref.srcIn, 0);                 // can't reveal before the file starts
      const ns = Math.min(Math.max(t, lo), ref.start + ref.dur - 0.05);
      c.srcIn = ref.srcIn + (ns - ref.start); c.dur = ref.start + ref.dur - ns; c.start = ns;
    } else {
      c.dur = Math.max(0.05, t - ref.start);
      if (ref.maxDur) c.dur = Math.min(c.dur, ref.maxDur - ref.srcIn);
    }
    c.fadeIn = Math.min(c.fadeIn, c.dur); c.fadeOut = Math.min(c.fadeOut, c.dur - c.fadeIn);
  };
  const ref = { ...f.c };
  apply(f.c, ref); for (const m of twins) apply(m, { ...m });
}
// Make room on one track for new material (used when recording over something).
function clearRange(track, a, b) {
  splitTrackAt(track, a); splitTrackAt(track, b);
  track.clips = track.clips.filter((c) => !(c.start >= a - EPS && end(c) <= b + EPS));
}
function addClip(p, view, trackId, clip, { replace = false } = {}) {
  const t = p.views[view].tracks.find((x) => x.id === trackId); if (!t) return null;
  if (replace) clearRange(t, clip.start, end(clip));
  t.clips.push(clip); return clip;
}

function clipGainAt(c, t) {
  if (t < c.start || t > end(c)) return 0;
  let g = c.gain;
  if (c.fadeIn > 0 && t < c.start + c.fadeIn) g *= fadeGain(c.fadeInCurve, (t - c.start) / c.fadeIn);
  if (c.fadeOut > 0 && t > end(c) - c.fadeOut) g *= fadeGain(c.fadeOutCurve, (end(c) - t) / c.fadeOut);
  return Math.max(0, g);
}
const clipAt = (track, t) => track.clips.find((c) => t >= c.start - EPS && t < end(c) - EPS) || null;

module.exports = { addTrack, removeTrack, renameTrack, twinClips, findClip, moveClip, trimClip, clearRange, addClip, FADE_CURVES, curveProgress, fadeGain, VIEWS, makeClip, makeProject, splitClip, razor, deleteRange, setFade, addMedia, clipGainAt, clipAt, duration, end };

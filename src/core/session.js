// Reads a Cue Stream recording session (the "<timestamp> Stems" folder with session.json) into a
// project: one set of tracks for the Horizontal edit and one for the Vertical edit.
'use strict';
const fs = require('fs');
const path = require('path');
const { makeProject, makeClip, VIEWS } = require('./timeline');

const COLORS = ['#4fd1a5', '#f2b84b', '#ff8fa3', '#6ee0f0', '#c0c8d6', '#9be564', '#ffa86b', '#8fa8ff'];

function readManifest(dir) {
  const f = path.join(dir, 'session.json');
  const m = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (m.kind !== 'recording-session') throw new Error('That folder is not a Cue Stream recording session.');
  return m;
}

// "2026-12-09 21-30-14" (local time) from a recording or session folder name, in seconds.
function stampSeconds(name) {
  const m = /(\d{4})-(\d{2})-(\d{2}) (\d{2})-(\d{2})-(\d{2})/.exec(name);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() / 1000 : null;
}

// Sessions recorded by older Cue Stream builds don't list their videos. Look for the Horizontal and
// Vertical files recorded next to the session folder, starting closest to when the session began.
function findVideos(dir, manifest) {
  const have = new Set((manifest.videos || []).map((v) => v.canvas));
  const out = (manifest.videos || []).map((v) => ({ ...v, abs: path.join(path.dirname(dir), v.file) }));
  const recDir = path.dirname(dir);
  const t0 = stampSeconds(path.basename(dir));
  if (t0 == null) return out;
  let names = []; try { names = fs.readdirSync(recDir); } catch (e) { return out; }
  for (const canvas of ['horizontal', 'vertical']) {
    if (have.has(canvas)) continue;
    const label = canvas === 'vertical' ? 'Vertical' : 'Horizontal';
    const best = names.filter((n) => n.includes(` ${label}.`) && /\.(mkv|mp4)$/i.test(n)).map((n) => ({ n, dt: stampSeconds(n) - t0 })).filter((x) => Number.isFinite(x.dt) && Math.abs(x.dt) <= 600).sort((a, b) => Math.abs(a.dt) - Math.abs(b.dt))[0];
    if (best) out.push({ canvas, file: best.n, abs: path.join(recDir, best.n), guessedOffset: best.dt });
  }
  return out;
}

// durations: { [absoluteFile]: seconds } for videos (the editor asks ffmpeg for these)
function buildProject(dir, manifest, durations = {}) {
  const p = makeProject({ name: path.basename(dir).replace(/ Stems$/, ''), sessionDir: dir });
  p.sampleRate = manifest.sampleRate;
  p.events = manifest.events || [];
  const vids = findVideos(dir, manifest);
  // Timeline zero is the earliest thing recorded; the video can start before the audio files do.
  const rel = (v) => (v.guessedOffset != null ? v.guessedOffset : ((v.startWall || manifest.startWall) - manifest.startWall) / 1000);
  const origin = Math.min(0, ...vids.map(rel));
  p.note = vids.some((v) => v.guessedOffset != null) ? 'Video found by file name. If sound and picture are a little apart, slide the audio or video clip with the Move tool.' : '';
  for (const view of VIEWS) {
    const canvas = view === 'h' ? 'horizontal' : 'vertical';
    const v = vids.find((x) => x.canvas === canvas);
    const tracks = p.views[view].tracks;
    if (v) {
      const dur = durations[v.abs] || 0;
      tracks.push({ id: `${view}-video`, kind: 'video', name: view === 'h' ? 'Video H' : 'Video V', sub: view === 'h' ? '1920×1080' : '1080×1920', color: view === 'h' ? '#5aa9ff' : '#b48cff', gain: 1, muted: false, solo: false, arm: false, clips: dur ? [makeClip({ src: v.abs, kind: 'video', start: rel(v) - origin, dur, srcIn: 0, label: path.basename(v.abs) })] : [] });
    }
    (manifest.stems || []).forEach((s, i) => {
      const file = path.join(dir, s.file);
      tracks.push({ id: `${view}-a${i}`, kind: 'audio', stem: s.id, name: s.name, sub: s.kind || '', color: COLORS[i % COLORS.length], gain: 1, muted: false, solo: false, arm: false, clips: s.seconds > 0 ? [makeClip({ src: file, kind: 'audio', start: Math.max(0, (s.offsetMs || 0) / 1000) - origin, dur: s.seconds, srcIn: 0, label: s.name })] : [] });
    });
  }
  return p;
}

function videoFiles(dir, manifest) { return findVideos(dir, manifest).map((v) => v.abs); }

module.exports = { readManifest, buildProject, videoFiles, findVideos, stampSeconds };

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

// durations: { [absoluteFile]: seconds } for videos (the editor asks ffmpeg for these)
function buildProject(dir, manifest, durations = {}) {
  const recDir = path.dirname(dir);
  const p = makeProject({ name: path.basename(dir).replace(/ Stems$/, ''), sessionDir: dir });
  p.sampleRate = manifest.sampleRate;
  p.events = manifest.events || [];
  for (const view of VIEWS) {
    const canvas = view === 'h' ? 'horizontal' : 'vertical';
    const v = (manifest.videos || []).find((x) => x.canvas === canvas);
    const tracks = p.views[view].tracks;
    if (v) {
      const file = path.join(recDir, v.file);
      const off = Math.max(0, ((v.startWall || manifest.startWall) - manifest.startWall) / 1000);
      const dur = durations[file] || 0;
      tracks.push({ id: `${view}-video`, kind: 'video', name: view === 'h' ? 'Video H' : 'Video V', sub: view === 'h' ? '1920×1080' : '1080×1920', color: view === 'h' ? '#5aa9ff' : '#b48cff', gain: 1, muted: false, clips: dur ? [makeClip({ src: file, kind: 'video', start: off, dur, srcIn: 0, label: path.basename(file) })] : [] });
    }
    (manifest.stems || []).forEach((s, i) => {
      const file = path.join(dir, s.file);
      tracks.push({ id: `${view}-a${i}`, kind: 'audio', stem: s.id, name: s.name, sub: s.kind || '', color: COLORS[i % COLORS.length], gain: 1, muted: false, clips: s.seconds > 0 ? [makeClip({ src: file, kind: 'audio', start: Math.max(0, (s.offsetMs || 0) / 1000), dur: s.seconds, srcIn: 0, label: s.name })] : [] });
    });
  }
  return p;
}

function videoFiles(dir, manifest) {
  const recDir = path.dirname(dir);
  return (manifest.videos || []).map((v) => path.join(recDir, v.file));
}

module.exports = { readManifest, buildProject, videoFiles };

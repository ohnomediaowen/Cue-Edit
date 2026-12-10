const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('child_process');
const T = require('../src/core/timeline');
const { buildExportArgs } = require('../src/core/export');
const { buildProject, readManifest } = require('../src/core/session');

let bundled = null; try { bundled = require('ffmpeg-static'); } catch (e) { /* not installed */ }
const ff = [bundled, '/usr/local/bin/ffmpeg', 'ffmpeg'].filter(Boolean).find((f) => spawnSync(f, ['-version']).status === 0);

function makeSession() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-'));
  const dir = path.join(root, '2026-12-10 00-00-00 Stems'); fs.mkdirSync(dir);
  const run = (a) => assert.equal(spawnSync(ff, ['-y', '-loglevel', 'error', ...a]).status, 0);
  run(['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', path.join(root, '2026-12-10 00-00-00 Horizontal.mkv')]);
  run(['-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=30:duration=6', '-c:v', 'libx264', path.join(root, '2026-12-10 00-00-00 Vertical.mkv')]);
  run(['-f', 'lavfi', '-i', 'sine=frequency=330:duration=6', '-ar', '48000', '-c:a', 'pcm_s24le', path.join(dir, 'Mic.wav')]);
  run(['-f', 'lavfi', '-i', 'sine=frequency=550:duration=6', '-ar', '48000', '-c:a', 'pcm_s24le', path.join(dir, 'Music.wav')]);
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ app: 'Cue Stream', version: 1, kind: 'recording-session', startWall: 1000, sampleRate: 48000, bitDepth: 24, format: 'wav24',
    videos: [{ canvas: 'horizontal', file: '2026-12-10 00-00-00 Horizontal.mkv', startWall: 1000 }, { canvas: 'vertical', file: '2026-12-10 00-00-00 Vertical.mkv', startWall: 1000 }],
    stems: [{ id: 'mic', name: 'Mic', kind: 'input', file: 'Mic.wav', channels: 2, offsetMs: 0, seconds: 6 }, { id: 'music', name: 'Music', kind: 'media', file: 'Music.wav', channels: 2, offsetMs: 0, seconds: 6 }], events: [], scenes: [], complete: true }));
  return { root, dir };
}

test('session loads into two edits with a video and a track per stem', { skip: !ff }, () => {
  const { dir } = makeSession();
  const p = buildProject(dir, readManifest(dir), { [path.join(path.dirname(dir), '2026-12-10 00-00-00 Horizontal.mkv')]: 6, [path.join(path.dirname(dir), '2026-12-10 00-00-00 Vertical.mkv')]: 6 });
  assert.equal(p.views.h.tracks.length, 3); assert.equal(p.views.v.tracks[0].clips[0].dur, 6);
});

test('export args cover cuts, fades and the mix', () => {
  const p = T.makeProject({ link: false });
  p.views.h.tracks.push({ id: 'h-video', kind: 'video', gain: 1, clips: [T.makeClip({ kind: 'video', src: 'v.mkv', dur: 60 })] });
  p.views.h.tracks.push({ id: 'h-a0', kind: 'audio', gain: 0.5, clips: [T.makeClip({ kind: 'audio', src: 'a.wav', dur: 60, fadeIn: 2 })] });
  const a = buildExportArgs(p.views.h, [10, 20], 'out.mp4');
  const s = a.join(' ');
  assert.match(s, /trim=start=10:duration=10/); assert.match(s, /volume=0.5/); assert.match(s, /amix=inputs=1/); assert.ok(!/afade/.test(s));
  assert.throws(() => buildExportArgs(p.views.h, [5, 5], 'x.mp4'));
});

test('a real clip export produces a playable MP4 with sound (needs ffmpeg)', { skip: !ff }, () => {
  const { dir, root } = makeSession();
  const rec = path.dirname(dir);
  const p = buildProject(dir, readManifest(dir), { [path.join(rec, '2026-12-10 00-00-00 Horizontal.mkv')]: 6, [path.join(rec, '2026-12-10 00-00-00 Vertical.mkv')]: 6 });
  p.link = false;
  T.setFade(p, 'h', 'h-a0', p.views.h.tracks[1].clips[0].id, { fadeIn: 1, fadeOut: 1 });
  for (const view of ['h', 'v']) {
    const out = path.join(root, `clip-${view}.mp4`);
    const r = spawnSync(ff, buildExportArgs(p.views[view], [1, 4], out, { view, quality: 'small' }), { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const info = spawnSync(ff, ['-i', out], { encoding: 'utf8' }).stderr;
    assert.match(info, /Duration: 00:00:03\.0/); assert.match(info, /Video: h264/); assert.match(info, /Audio: aac/);
    assert.match(info, view === 'h' ? /1920x1080/ : /1080x1920/);
  }
  const mp3 = path.join(root, 'mix.mp3');
  const m = spawnSync(ff, buildExportArgs(p.views.h, [0, 5], mp3, { format: 'mp3', mp3Kbps: 320 }), { encoding: 'utf8' });
  assert.equal(m.status, 0, m.stderr);
  const mi = spawnSync(ff, ['-i', mp3], { encoding: 'utf8' }).stderr;
  assert.match(mi, /Audio: mp3/); assert.match(mi, /Duration: 00:00:05/); assert.match(mi, /320 kb\/s/);
  const wav = path.join(root, 'mix.flac');
  const r = spawnSync(ff, buildExportArgs(p.views.h, [0, 5], wav, { format: 'flac' }), { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('an older session with no videos listed still finds its video by file name', () => {
  const { dir } = makeSession();
  const m = readManifest(dir); m.videos = [];
  fs.renameSync(path.join(path.dirname(dir), '2026-12-10 00-00-00 Horizontal.mkv'), path.join(path.dirname(dir), '2026-12-09 23-59-58 Horizontal.mkv'));
  const p = buildProject(dir, m, { [path.join(path.dirname(dir), '2026-12-09 23-59-58 Horizontal.mkv')]: 6 });
  const v = p.views.h.tracks[0].clips[0];
  assert.equal(v.start, 0);                                   // video starts 2 s before the audio, so the audio is pushed later
  assert.equal(p.views.h.tracks[1].clips[0].start, 2);
  assert.match(p.note, /found by file name/);
  assert.equal(p.views.v.tracks[0].clips.length, 0);          // no vertical file was recorded
});

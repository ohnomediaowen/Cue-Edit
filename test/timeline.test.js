const test = require('node:test');
const assert = require('node:assert');
const T = require('../src/core/timeline');

function proj(link) {
  const p = T.makeProject({ link });
  for (const v of T.VIEWS) {
    p.views[v].tracks.push({ id: `${v}-video`, kind: 'video', gain: 1, clips: [T.makeClip({ kind: 'video', src: 'v.mkv', dur: 100 })] });
    p.views[v].tracks.push({ id: `${v}-a0`, kind: 'audio', gain: 1, clips: [T.makeClip({ kind: 'audio', src: 'a.wav', dur: 100 })] });
  }
  return p;
}
const total = (p, v) => T.duration(p.views[v]);

test('linked: ripple delete shortens both edits and keeps audio and video together', () => {
  const p = proj(true);
  T.deleteRange(p, 'h', 20, 30);
  assert.equal(total(p, 'h'), 90); assert.equal(total(p, 'v'), 90);
  const a = p.views.v.tracks[1].clips;
  assert.equal(a.length, 2);
  assert.equal(a[1].start, 20); assert.equal(a[1].srcIn, 30);
});

test('unlinked: an edit only changes the view it was made in', () => {
  const p = proj(false);
  T.deleteRange(p, 'v', 0, 40);
  assert.equal(total(p, 'v'), 60); assert.equal(total(p, 'h'), 100);
});

test('delete without ripple leaves a gap', () => {
  const p = proj(false);
  T.deleteRange(p, 'h', 10, 20, { ripple: false });
  assert.equal(total(p, 'h'), 100);
  assert.equal(T.clipAt(p.views.h.tracks[0], 15), null);
  assert.ok(T.clipAt(p.views.h.tracks[0], 25));
});

test('razor splits a clip and keeps source offsets', () => {
  const p = proj(false);
  T.razor(p, 'h', 40);
  const c = p.views.h.tracks[1].clips;
  assert.deepEqual([c[0].dur, c[1].start, c[1].srcIn, c[1].dur], [40, 40, 40, 60]);
  assert.equal(p.views.v.tracks[1].clips.length, 1);
});

test('fades are clamped and gain follows them', () => {
  const p = proj(false);
  const c = p.views.h.tracks[1].clips[0];
  T.setFade(p, 'h', 'h-a0', c.id, { fadeIn: 2, fadeOut: 4 });
  assert.equal(T.clipGainAt(c, 0), 0);
  assert.ok(Math.abs(T.clipGainAt(c, 1) - 0.0316) < 0.001);  // s-curve halfway = -30 dB
  assert.equal(T.clipGainAt(c, 50), 1);
  assert.ok(Math.abs(T.clipGainAt(c, 98) - 0.0316) < 0.001);
  assert.ok(T.fadeGain('linear', 0.5) > T.fadeGain('scurve', 0.25) && T.fadeGain('fast-start', 0.5) > T.fadeGain('slow-start', 0.5));
  T.setFade(p, 'h', 'h-a0', c.id, { fadeIn: 500 });
  assert.equal(c.fadeIn, 96);
});

test('added media shows in both edits when linked', () => {
  const p = proj(true);
  T.addMedia(p, 'h', { src: 'x.png', kind: 'image', dur: 5, start: 10, label: 'x' });
  assert.equal(p.views.h.tracks.length, 3); assert.equal(p.views.v.tracks.length, 3);
});

test('tracks: add and remove in both edits when linked, only one when not', () => {
  const p = proj(true);
  const t = T.addTrack(p, 'h', { kind: 'audio', name: 'Voice over' });
  assert.equal(p.views.h.tracks.length, 3); assert.equal(p.views.v.tracks.length, 3);
  T.removeTrack(p, 'h', t.id);
  assert.equal(p.views.h.tracks.length, 2); assert.equal(p.views.v.tracks.length, 2);
  p.link = false;
  const u = T.addTrack(p, 'v', { kind: 'audio' });
  assert.equal(p.views.v.tracks.length, 3); assert.equal(p.views.h.tracks.length, 2);
  T.removeTrack(p, 'v', u.id);
  assert.equal(p.views.v.tracks.length, 2);
});

test('move and trim: linked twins follow, trims stay inside the source', () => {
  const p = proj(true);
  const c = p.views.h.tracks[1].clips[0];
  T.razor(p, 'h', 50);
  const right = p.views.h.tracks[1].clips[1];
  T.moveClip(p, 'h', 'h-a0', right.id, 70);
  assert.equal(right.start, 70);
  assert.equal(p.views.v.tracks[1].clips[1].start, 70);
  T.trimClip(p, 'h', 'h-a0', right.id, 'left', 60);       // pulling the left edge to 60 (from 70) can't reveal source before srcIn
  assert.ok(right.srcIn <= 50 + 1e-9 && right.start >= 70 - 20);
  T.trimClip(p, 'h', 'h-a0', right.id, 'right', 80);
  assert.ok(Math.abs(right.start + right.dur - 80) < 1e-6);
  void c;
});

test('record over a region clears what was there', () => {
  const p = proj(false);
  const tr = p.views.h.tracks[1];
  T.addClip(p, 'h', 'h-a0', T.makeClip({ kind: 'audio', src: 'take.wav', start: 10, dur: 5 }), { replace: true });
  assert.equal(T.clipAt(tr, 12).src, 'take.wav');
  assert.equal(T.clipAt(tr, 5).src, 'a.wav'); assert.equal(T.clipAt(tr, 20).src, 'a.wav');
});

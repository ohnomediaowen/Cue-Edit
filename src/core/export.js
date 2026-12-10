// Builds ffmpeg command lines for exporting a clip (range) of one edit. Pure functions, no I/O.
'use strict';
const { end } = require('./timeline');

const num = (n) => Number(n.toFixed(4));
const FORMATS = {
  mp4: { ext: 'mp4', v: ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'], a: ['-c:a', 'aac', '-b:a', '192k'] },
  mov: { ext: 'mov', v: ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'], a: ['-c:a', 'aac', '-b:a', '192k'] },
  mkv: { ext: 'mkv', v: ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'], a: ['-c:a', 'aac', '-b:a', '192k'] },
  wav: { ext: 'wav', a: ['-c:a', 'pcm_s24le'] },
  flac: { ext: 'flac', a: ['-c:a', 'flac'] },
  mp3: { ext: 'mp3', a: ['-c:a', 'libmp3lame', '-b:a', '256k'] },
  aac: { ext: 'm4a', a: ['-c:a', 'aac', '-b:a', '256k'] },
};
// Cueline's fade shapes in ffmpeg's names (close, not identical: ffmpeg fades in amplitude, Cueline in dB)
const AFADE = { scurve: 'hsin', linear: 'tri', 'fast-start': 'ipar', 'slow-start': 'qua' };
const QUALITY = { high: ['-crf', '18'], medium: ['-crf', '22'], small: ['-crf', '27'] };
const SIZE = { h: [1920, 1080], v: [1080, 1920] };

// view: { tracks }, range: [a, b] in timeline seconds, opts: { format, quality, audioOnly, solo: [trackIds], mutedTracks }
function buildExportArgs(view, [a, b], out, opts = {}) {
  const fmt = FORMATS[opts.format || 'mp4'];
  if (!fmt) throw new Error(`Unknown format ${opts.format}`);
  const audioOnly = !fmt.v || opts.audioOnly;
  const len = b - a;
  if (!(len > 0)) throw new Error('Nothing selected to export.');
  const inputs = [];
  const idx = (src, pre = []) => { inputs.push(...pre, '-i', src); return inputs.filter((x) => x === '-i').length - 1; };
  const filters = [];
  const [W, H] = SIZE[opts.view || 'h'];

  let vlabel = null;
  if (!audioOnly) {
    const vt = view.tracks.filter((t) => t.kind === 'video');
    // Bottom track first, higher tracks drawn over it.
    filters.push(`color=c=black:s=${W}x${H}:r=30:d=${num(len)}[base]`);
    let last = 'base'; let n = 0;
    for (const t of vt) for (const c of t.clips) {
      const s = Math.max(c.start, a), e = Math.min(end(c), b);
      if (e - s <= 0) continue;
      const i = c.kind === 'image' ? idx(c.src, ['-loop', '1', '-t', String(num(e - s))]) : idx(c.src);
      const lbl = `v${n}`;
      const trim = c.kind === 'image' ? `trim=duration=${num(e - s)}` : `trim=start=${num(c.srcIn + (s - c.start))}:duration=${num(e - s)}`;
      filters.push(`[${i}:v]${trim},setpts=PTS-STARTPTS+${num(s - a)}/TB,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1[${lbl}]`);
      filters.push(`[${last}][${lbl}]overlay=eof_action=pass[o${n}]`);
      last = `o${n}`; n++;
    }
    vlabel = last;
  }

  const alabels = [];
  let k = 0;
  const hasSolo = opts.solo && opts.solo.length;
  for (const t of view.tracks) {
    if (t.muted || (hasSolo && !opts.solo.includes(t.id))) continue;
    if (t.kind === 'video' && !t.clips.some((c) => c.kind === 'video')) continue;
    for (const c of t.clips) {
      if (c.kind === 'image') continue;
      const s = Math.max(c.start, a), e = Math.min(end(c), b);
      if (e - s <= 0) continue;
      // video tracks carry sound only when the user keeps it (stems are the real mix)
      if (t.kind === 'video' && !t.extra && !opts.videoAudio) continue;
      const i = idx(c.src);
      const lbl = `a${k++}`;
      const f = [`atrim=start=${num(c.srcIn + (s - c.start))}:duration=${num(e - s)}`, 'asetpts=PTS-STARTPTS', 'aformat=sample_rates=48000:channel_layouts=stereo'];
      const g = c.gain * t.gain;
      if (Math.abs(g - 1) > 1e-6) f.push(`volume=${num(g)}`);
      // fades are measured on the clip; only apply the part that is inside the exported range
      if (c.fadeIn > 0 && s - c.start < c.fadeIn) f.push(`afade=t=in:st=0:d=${num(c.fadeIn - (s - c.start))}:curve=${AFADE[c.fadeInCurve] || 'hsin'}`);
      if (c.fadeOut > 0 && end(c) - e < c.fadeOut) { const d = c.fadeOut - (end(c) - e); f.push(`afade=t=out:st=${num(Math.max(0, (e - s) - d))}:d=${num(Math.min(d, e - s))}:curve=${AFADE[c.fadeOutCurve] || 'hsin'}`); }
      f.push(`adelay=${Math.round((s - a) * 1000)}|${Math.round((s - a) * 1000)}`);
      filters.push(`[${i}:a]${f.join(',')}[${lbl}]`);
      alabels.push(`[${lbl}]`);
    }
  }
  let amap = null;
  if (alabels.length) {
    filters.push(`${alabels.join('')}amix=inputs=${alabels.length}:normalize=0:duration=longest,atrim=duration=${num(len)}[aout]`);
    amap = '[aout]';
  }
  if (audioOnly && !amap) throw new Error('There is no audio in that selection.');

  const args = ['-hide_banner', '-y', ...inputs, '-filter_complex', filters.join(';')];
  if (!audioOnly) args.push('-map', `[${vlabel}]`, ...fmt.v, ...(QUALITY[opts.quality || 'high'] || QUALITY.high));
  if (amap) {
    args.push('-map', amap, ...fmt.a);
    if (opts.format === 'mp3' && opts.mp3Kbps) args.push('-b:a', `${opts.mp3Kbps}k`);   // later -b:a wins over the 256k default
  } else args.push('-an');
  args.push('-t', String(num(len)), out);
  return args;
}

module.exports = { buildExportArgs, FORMATS };

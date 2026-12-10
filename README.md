# Cue Edit

Post-production editor for [Cue Stream](https://github.com/ohnomediaowen/Streambuddy) recordings. A separate program with its own installer.

- Opens a Cue Stream session (`<date> Stems` folder): the horizontal and vertical videos plus **every audio source as its own track**.
- **Horizontal edit** and **Vertical edit** tabs. **Link** on: cuts apply to both. Link off: independent.
- Quick clips: right-click a selection, export as MP4 (or MP3, WAV, FLAC, AAC).
- Fade in / fade out with Cueline's curves (S-curve, linear, fast start, slow start).
- Add your own video, image and audio files to the timeline.
- Tracks: add, remove, rename, mute, solo and **record-arm** any audio track.
- **Record** from any input device onto the armed track (or a new track) while the video plays; set input latency to line it up.
- Drag the white handles at a clip's top corners to **fade in / out**; drag clip edges to **trim**; the Move tool slides clips.
- Video plays from a small preview copy made when a recording opens; exports always use the original files.
- Edits are saved automatically next to the recording and come back when you reopen it.

Cue Stream opens sessions here through a `cue-edit://open?session=<folder>` link, which the installer registers.

Shortcuts: R record, V select, M move/trim, C razor, Space play, S split, Delete ripple delete, Shift+Delete delete leaving a gap, Ctrl/Cmd+Z undo, Ctrl/Cmd+E export.

`npm install`, `npm start`, `npm test`, `npm run dist`.

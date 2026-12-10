# Cue Edit

Post-production editor for [Cue Stream](https://github.com/ohnomediaowen/Streambuddy) recordings. A separate program with its own installer.

- Opens a Cue Stream session (`<date> Stems` folder): the horizontal and vertical videos plus **every audio source as its own track**.
- **Horizontal edit** and **Vertical edit** tabs. **Link** on: cuts apply to both. Link off: independent.
- Quick clips: right-click a selection, export as MP4 (or MP3, WAV, FLAC, AAC).
- Fade in / fade out with Cueline's curves (S-curve, linear, fast start, slow start).
- Add your own video, image and audio files to the timeline.

Cue Stream opens sessions here through a `cue-edit://open?session=<folder>` link, which the installer registers.

Shortcuts: Space play, S split, Delete ripple delete, Shift+Delete delete leaving a gap, Ctrl/Cmd+Z undo, Ctrl/Cmd+E export.

`npm install`, `npm start`, `npm test`, `npm run dist`.

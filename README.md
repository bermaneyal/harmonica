# מפוחית מקשיבה

A web app for a 10-hole diatonic harmonica: play, and it tells you the hole and direction (blow/draw). All detection runs in the browser (YIN pitch + spectrum for chords).

Live: https://harp.matzatiapp.co.il

## Features
- Free play: lit holes, note name, cents, pitch graph
- Practice: exercises and songs; either wait-for-me or tempo mode with hit/miss score
- Forgiving mode: a step counts when the right hole and direction are more than half of the sound
- Line loop: a line repeats until it is played cleanly; tap any line to start from it
- Progress per song (best score, times played), a drill built from the holes you miss, and a long-note breath exercise
- Bright, rounded design with a big "blow / draw hole N" instruction, song progress bar and a day streak
- Short home menu; songs open in a searchable list filtered by level; separate practice, free play, tuner and settings screens
- Whole-song view: all the tabs in large type, landscape, following along (words optional)
- Practice log, kept only on the phone (`harp.practiceSessions.v1`): one summary per visit, weekly totals, copy or download as JSON
- Optional Google sign-in (allow list only) with sync between devices, and a token-protected practice summary (`server/`)
- Light and dark mode (follows the phone by default)
- Practice stand: landscape screen with the harmonica and only the current and next line in large text; opens by button or by turning the phone
- Tuner, all keys G to F, adjustable A4
- Installable on the phone and works offline

## Files
- `public/index.html`: the app. The detection engine sits between `ENGINE-START` / `ENGINE-END`; songs are in the `EXERCISES` array.
- `public/sw.js`, `public/manifest.json`, icons: the installable app
- `test/engine.test.mjs`: runs the engine on synthetic signals: `node --test test/engine.test.mjs`

## Deploy
Static, served by Caddy from `/srv/harp`: `rsync -a --delete public/ /srv/harp/`

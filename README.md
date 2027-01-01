# מפוחית מקשיבה

A web app for a 10-hole diatonic harmonica: play, and it tells you the hole and direction (blow/draw). All detection runs in the browser (YIN pitch + spectrum for chords).

Live: https://harp.matzatiapp.co.il

## Features
- Free play: lit holes, note name, cents, pitch graph
- Practice: exercises and songs; either wait-for-me or tempo mode with hit/miss score
- Forgiving mode: a step counts when the right hole and direction are more than half of the sound
- Rhythm: note width shows its length; listening and tempo mode follow it
- Line loop: a line repeats until it is played cleanly; tap any line to start from it
- Progress per song (best score, times played), a drill built from the holes you miss, and a long-note breath exercise
- Bright, rounded design with a big "blow / draw hole N" instruction, song progress bar and a day streak
- Short home menu; songs open in a searchable list filtered by level; separate practice, free play, tuner and settings screens
- Whole-song view: all the tabs in large type, landscape, following along (words optional)
- Practice log, kept only on the phone (`harp.practiceSessions.v1`): one summary per visit, weekly totals, copy or download as JSON
- Optional Google sign-in (allow list only) with sync between devices, and a token-protected practice summary (`server/`)
- Light and dark mode (follows the phone by default)
- Songs added through the API (by an assistant): drafts wait for approval, published ones join the list, with optional syllables under each note, and work offline
- Practice stand: landscape screen with the harmonica and only the current and next line in large text; opens by button or by turning the phone
- Tuner, all keys G to F, adjustable A4
- Installable on the phone and works offline

## Files
- `public/index.html`: the app. The detection engine sits between `ENGINE-START` / `ENGINE-END`; songs are in the `EXERCISES` array.
- `public/sw.js`, `public/manifest.json`, icons: the installable app
- `server/`: sign-in, sync, practice summary and the songs store (`songs.mjs`)
- `test/`: the engine on synthetic signals, and the server: `node --test test/*.test.mjs`

## Songs API
Uses the same personal token as the practice summary (`Authorization: Bearer <token>`).

| Request | |
| --- | --- |
| `POST /api/songs` | `title`, `tab` required; `artist`, `harmonicaKey` (default C), `lines`, `syllables`, `beats`, `difficulty` 1-3, `sourceUrl`, `sourceLabel`, `status` `draft` (default) or `published`. Honors `Idempotency-Key`. `201`, `409` (exists), `422` (problems), `429` (20 a day) |
| `GET /api/songs?status=draft\|published\|all` | built-in and added songs |
| `GET /api/songs/:id` | one song |
| `PATCH /api/songs/:id` | change fields or `status` |
| `DELETE /api/songs/:id` | archives; practice history stays |

Tab: `4` blow, `-4` draw, `-3'` `-3''` `-3'''` bends the hole allows, `(123)` / `(-123)` chords, new line or `|` between lines.
`_` in the tab is a rest. `syllables` has one string or `null` per note, with a trailing `-` inside a word.
`beats` has one length per note and rest, in quarter-note beats (0.25-8); notes are then drawn wider or narrower and played and scored in rhythm.

## Deploy
Static, served by Caddy from `/srv/harp`: `rsync -a --delete public/ /srv/harp/`

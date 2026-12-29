# מפוחית מקשיבה

A single-file web app: play a 10-hole diatonic harmonica and it tells you the hole and direction (blow/draw), with practice exercises and a tuner. All detection runs in the browser (YIN pitch + spectrum for chords).

- `public/index.html`: the whole app. The detection engine sits between `ENGINE-START` / `ENGINE-END`.
- `test/engine.test.mjs`: runs the engine on synthetic signals: `node --test test/engine.test.mjs`
- Live: https://harp.matzatiapp.co.il (static, served by Caddy from `/srv/harp`)
- Deploy: `rsync -a --delete public/ /srv/harp/`

// node --test test/songs.test.mjs
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

Object.assign(process.env, {
  ORIGIN: 'https://harp.test', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', ALLOWED_EMAILS: 'me@example.com',
  SESSION_KEY: 'ab'.repeat(32), DB_PATH: ':memory:', PORT: '0', APP_HTML: fileURLToPath(new URL('../public/index.html', import.meta.url)),
})
const S = await import('../server/server.mjs')
await new Promise((r) => (S.server.listening ? r() : S.server.once('listening', r)))
const url = `http://127.0.0.1:${S.server.address().port}`
after(() => S.server.close())

const cookie = { cookie: `harp_session=${S.sessionCookie('me@example.com')}`, Origin: 'https://harp.test', 'Content-Type': 'application/json' }
const { token } = await (await fetch(`${url}/api/token`, { method: 'POST', headers: cookie, body: '{}' })).json()
const muse = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
const call = async (method, path, body, headers = muse) => {
  const r = await fetch(url + path, { method, headers, body: body && JSON.stringify(body) })
  return { status: r.status, body: await r.json() }
}
const love = {
  title: 'Love Me Do', artist: 'The Beatles', harmonicaKey: 'C', tab: '-5 5 -4 3 3 3 3 3 -5 -5 -5 5 5 5 -4 3 3 3 3',
  lines: ['-5 5 -4', '3 3 3 3 3', '-5 -5 -5', '5 5 5 -4', '3 3 3 3'], difficulty: 1,
  sourceUrl: 'https://www.instagram.com/reel/DhQymwnhrm-/', sourceLabel: 'kuper.harmonica',
}

test('a draft is created once, and the token is required', async () => {
  assert.equal((await call('POST', '/api/songs', love, { 'Content-Type': 'application/json' })).status, 401)
  assert.equal((await call('GET', '/api/songs', null, {})).status, 401)
  const first = await call('POST', '/api/songs', love, { ...muse, 'Idempotency-Key': 'k1' })
  assert.equal(first.status, 201)
  assert.deepEqual(first.body, { id: 'song-love-me-do', status: 'draft', url: 'https://harp.test/#song/song-love-me-do' })
  const again = await call('POST', '/api/songs', love, { ...muse, 'Idempotency-Key': 'k1' })
  assert.deepEqual([again.status, again.body], [201, first.body])
  const dup = await call('POST', '/api/songs', love)
  assert.deepEqual([dup.status, dup.body.song.id], [409, 'song-love-me-do'])
  const list = (await call('GET', '/api/songs')).body.songs
  assert.equal(list.filter((s) => s.id === 'song-love-me-do').length, 1)
  assert.equal(list.filter((s) => s.builtIn).length, 18)
  assert.equal((await call('POST', '/api/songs', { title: 'למרי היה כבש', tab: '5 4 3 4' })).status, 409)
})

test('a bad tab is rejected and not saved', async () => {
  const bad = await call('POST', '/api/songs', { title: 'Broken', tab: "4 11 abc -5' 4" })
  assert.equal(bad.status, 422)
  assert.deepEqual(bad.body.problems.map((p) => p.position), [2, 3, 4])
  assert.equal((await call('GET', '/api/songs/song-broken')).status, 404)
  assert.equal((await call('POST', '/api/songs', { title: 'x', tab: '4 5' })).status, 422)
  assert.equal((await call('POST', '/api/songs', { ...love, title: 'y', sourceUrl: 'javascript:alert(1)' })).status, 422)
  assert.equal((await call('POST', '/api/songs', { ...love, title: 'z', lines: ['4 4'] })).status, 422)
  const chords = await call('POST', '/api/songs', { title: 'Chords', tab: "(123) (-123) -3'' 6" })
  assert.equal(chords.status, 201)
  assert.equal((await call('GET', `/api/songs/${chords.body.id}`)).body.tab, "1~3 -1~3 -3'' 6")
})

test('publish, and delete only archives', async () => {
  assert.equal((await call('PATCH', '/api/songs/song-love-me-do', { status: 'published' }, cookie)).body.status, 'published')
  assert.equal((await call('PATCH', '/api/songs/song-love-me-do', { status: 'published' }, { ...cookie, Origin: 'https://evil.test' })).status, 403)
  assert.equal((await call('DELETE', '/api/songs/song-love-me-do')).body.status, 'archived')
  assert.equal((await call('GET', '/api/songs/song-love-me-do')).body.title, 'Love Me Do')
  assert.equal((await call('GET', '/api/songs')).body.songs.some((s) => s.id === 'song-love-me-do'), false)
  assert.equal((await call('DELETE', '/api/songs/song-mary')).status, 403)
})

test('syllables are one per note', async () => {
  const sung = ['Love', 'love', 'me', 'do', null, null, null, null, 'You', 'know', 'I', 'love', 'you', null, "I'll", 'al-', 'ways', 'be', 'true']
  const short = await call('POST', '/api/songs', { ...love, title: 'Sung', syllables: sung.slice(1) })
  assert.equal(short.status, 422)
  assert.deepEqual([short.body.problems[0].syllables, short.body.problems[0].notes], [18, 19])
  assert.equal((await call('POST', '/api/songs', { ...love, title: 'Sung', syllables: ['<b>', ...sung.slice(1)] })).status, 422)
  assert.equal((await call('POST', '/api/songs', { ...love, title: 'Sung', syllables: sung })).status, 201)
  assert.deepEqual((await call('GET', '/api/songs/song-sung')).body.syllables, sung)
  assert.equal((await call('PATCH', '/api/songs/song-sung', { lines: love.lines })).status, 200)
  assert.equal((await call('PATCH', '/api/songs/song-sung', { syllables: ['a'] })).status, 422)
  assert.equal((await call('PATCH', '/api/songs/song-sung', { tab: '4 4 4 4' })).body.syllables, undefined)
})

test('beats and rests', async () => {
  const song = { title: 'Timed', tab: '4 -4 _ 5 5', beats: [1, 0.5, 0.5, 2, 4] }
  assert.equal((await call('POST', '/api/songs', { ...song, beats: [1, 1] })).status, 422)
  assert.equal((await call('POST', '/api/songs', { ...song, beats: [1, 0, 1, 1, 1.1] })).body.problems.length, 2)
  assert.equal((await call('POST', '/api/songs', { title: 'Rests', tab: '4 _ _ _' })).status, 422)
  assert.equal((await call('POST', '/api/songs', song)).status, 201)
  assert.deepEqual((await call('GET', '/api/songs/song-timed')).body.beats, song.beats)
  assert.equal((await call('PATCH', '/api/songs/song-timed', { tab: '4 4 4 4' })).body.beats, undefined)
})

test('twenty new songs a day at most', async () => {
  let last
  for (let i = 0; i < 20; i++) last = await call('POST', '/api/songs', { title: `n${i}`, tab: '4 4 4 4' })
  assert.equal(last.status, 429)
})

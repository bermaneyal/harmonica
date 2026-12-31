// node --test test/server.test.mjs
import { test, after } from 'node:test'
import assert from 'node:assert/strict'

Object.assign(process.env, {
  ORIGIN: 'https://harp.test', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret',
  ALLOWED_EMAILS: 'me@example.com', SESSION_KEY: 'ab'.repeat(32), DB_PATH: ':memory:', PORT: '0',
})
const S = await import('../server/server.mjs')
await new Promise((r) => (S.server.listening ? r() : S.server.once('listening', r)))
const url = `http://127.0.0.1:${S.server.address().port}`
after(() => S.server.close())

const me = { cookie: `harp_session=${S.sessionCookie('me@example.com')}` }
const post = (path, body, headers = {}) => fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://harp.test', ...me, ...headers }, body: JSON.stringify(body) })
const now = new Date().toISOString()
const session = (id, extra = {}) => ({ schemaVersion: 1, id, startedAt: now, endedAt: now, activeSeconds: 120, activityType: 'song', activityId: 'song-mary', activityTitle: 'Mary', attempts: 10, correct: 8, holeErrors: { 4: 3 }, ...extra })

test('only allowed, signed-in users get in', async () => {
  assert.equal((await fetch(`${url}/api/me`)).status, 401)
  assert.equal((await fetch(`${url}/api/me`, { headers: { cookie: `harp_session=${S.sessionCookie('other@example.com')}` } })).status, 401)
  assert.equal((await fetch(`${url}/api/me`, { headers: { cookie: 'harp_session=abc.def' } })).status, 401)
  assert.deepEqual(await (await fetch(`${url}/api/me`, { headers: me })).json(), { email: 'me@example.com' })
  assert.equal((await post('/api/sync', {}, { Origin: 'https://evil.test' })).status, 403)
  const login = await fetch(`${url}/auth/login`, { redirect: 'manual' })
  assert.match(login.headers.get('location'), /^https:\/\/accounts\.google\.com\/.*redirect_uri=https%3A%2F%2Fharp\.test%2Fauth%2Fcallback/)
})

test('two devices are merged, not overwritten', async () => {
  const item = (v, t) => ({ v: JSON.stringify(v), t })
  await post('/api/sync', { items: { 'harp-progress': item({ mary: { best: 90, times: 2, last: 5 } }, 10), 'harp-bpm': { v: '80', t: 10 }, 'evil': { v: 'x', t: 1 } }, sessions: [session('a')] })
  const res = await (await post('/api/sync', { items: { 'harp-progress': item({ mary: { best: 60, times: 3, last: 9 }, ode: { best: 50, times: 1, last: 9 } }, 5), 'harp-bpm': { v: '100', t: 4 } }, sessions: [session('a'), session('b')] })).json()
  assert.deepEqual(JSON.parse(res.items['harp-progress'].v), { mary: { best: 90, times: 3, last: 9 }, ode: { best: 50, times: 1, last: 9 } })
  assert.equal(res.items['harp-bpm'].v, '80')
  assert.equal(res.items.evil, undefined)
  assert.deepEqual(res.sessions.map((s) => s.id).sort(), ['a', 'b'])
})

test('the summary needs the token, and repeated sends do not duplicate', async () => {
  assert.equal((await fetch(`${url}/api/practice/summary?days=7`)).status, 401)
  const { token } = await (await post('/api/token', {})).json()
  const auth = { Authorization: `Bearer ${token}` }
  for (let i = 0; i < 2; i++) await post('/api/practice/sessions', session('c'), auth)
  const s = await (await fetch(`${url}/api/practice/summary?days=7`, { headers: auth })).json()
  assert.equal(s.sessionsCount, 3)
  assert.equal(s.totalActiveMinutes, 6)
  assert.equal(s.byActivity[0].accuracy, 0.8)
  assert.deepEqual(s.hardHoles, [4])
  const { token: next } = await (await post('/api/token', {})).json()
  assert.notEqual(next, token)
  assert.equal((await fetch(`${url}/api/practice/summary`, { headers: auth })).status, 401)
})

test('clearing the history removes it everywhere', async () => {
  const res = await (await post('/api/sync', { cleared: Date.now(), sessions: [session('a')] })).json()
  assert.equal(res.sessions.length, 0)
})

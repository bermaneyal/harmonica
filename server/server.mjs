// Accounts and sync for harp.matzatiapp.co.il. Listens on localhost only; the web
// server forwards /auth/* and /api/* here. No dependencies beyond Node itself.
//
// Configuration (environment): ORIGIN, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET,
// ALLOWED_EMAILS (comma separated), SESSION_KEY (64 hex chars), DB_PATH, PORT,
// APP_HTML (the deployed app, for its built-in songs).
import { createServer } from 'node:http'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { songStore } from './songs.mjs'

const need = (name) => {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is not set`)
  return v
}
const ORIGIN = need('ORIGIN')
const GOOGLE = { id: need('GOOGLE_CLIENT_ID'), secret: need('GOOGLE_CLIENT_SECRET') }
const ALLOWED = need('ALLOWED_EMAILS').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
const KEY = Buffer.from(need('SESSION_KEY'), 'hex')
if (KEY.length < 32) throw new Error('SESSION_KEY is too short')

const SESSION_COOKIE = 'harp_session'
const STATE_COOKIE = 'harp_state'
const SESSION_DAYS = 90
const MAX_BODY = 2 * 1024 * 1024
// What may be synced: progress, records, the user's own tab and words, settings.
const ITEM = /^harp-(progress|breath|days|weak|mytab|key|a4|theme|easy|loop|flow|bpm|sheetwords|words-[\p{L}\p{N}-]{1,80})$/u

// ---------------------------------------------------------------- storage

const db = new DatabaseSync(need('DB_PATH'))
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS items (email TEXT, key TEXT, value TEXT, t INTEGER, PRIMARY KEY (email, key));
  CREATE TABLE IF NOT EXISTS sessions (email TEXT, id TEXT, started INTEGER, ended INTEGER, data TEXT, PRIMARY KEY (email, id));
  CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY, cleared INTEGER NOT NULL DEFAULT 0, token_hash TEXT);
`)
const q = (sql) => db.prepare(sql)
// What the personal token may do; a column so that it can be narrowed later.
const SCOPES = 'practice:read songs:write'
if (!q('PRAGMA table_info(users)').all().some((c) => c.name === 'scopes')) db.exec(`ALTER TABLE users ADD COLUMN scopes TEXT NOT NULL DEFAULT '${SCOPES}'`)
const songs = songStore(db, { appHtml: process.env.APP_HTML || '/srv/harp/index.html', origin: ORIGIN })
const user = (email) => {
  q('INSERT OR IGNORE INTO users (email) VALUES (?)').run(email)
  return q('SELECT * FROM users WHERE email = ?').get(email)
}

const parse = (s) => { try { return JSON.parse(s) || {} } catch { return {} } }
const max = (a, b) => Math.max(Number(a) || 0, Number(b) || 0)

/** Records that only grow are combined; everything else: the newest change wins. */
export function mergeItem(key, have, got) {
  if (!have) return got
  const newest = got.t > have.t ? got : have
  const a = parse(have.value), b = parse(got.value)
  const t = newest.t
  if (key === 'harp-progress') {
    const out = { ...a }
    for (const [id, v] of Object.entries(b)) {
      const u = out[id]
      out[id] = u ? { best: max(u.best, v.best), times: max(u.times, v.times), last: max(u.last, v.last) } : v
    }
    return { value: JSON.stringify(out), t }
  }
  if (key === 'harp-breath') {
    const out = { ...a }
    for (const [dir, v] of Object.entries(b)) out[dir] = max(out[dir], v)
    return { value: JSON.stringify(out), t }
  }
  if (key === 'harp-days') {
    const day = (x) => String(x.last || '')
    const win = day(a) === day(b) ? ((a.n || 0) >= (b.n || 0) ? a : b) : day(a) > day(b) ? a : b
    return { value: JSON.stringify(win), t }
  }
  return newest
}

const validSession = (s) => s && typeof s.id === 'string' && s.id.length <= 64 && Number.isFinite(Date.parse(s.startedAt))
  && Number.isFinite(Date.parse(s.endedAt)) && Number.isFinite(s.activeSeconds) && JSON.stringify(s).length <= 4000

function storeSessions(email, list) {
  const { cleared } = user(email)
  const put = q(`INSERT INTO sessions (email, id, started, ended, data) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (email, id) DO UPDATE SET ended = excluded.ended, data = excluded.data WHERE excluded.ended >= sessions.ended`)
  let stored = 0
  for (const s of list) {
    if (!validSession(s) || Date.parse(s.startedAt) < cleared) continue
    put.run(email, s.id, Date.parse(s.startedAt), Date.parse(s.endedAt), JSON.stringify(s))
    stored++
  }
  return stored
}

const readSessions = (email, since = 0) => q('SELECT data FROM sessions WHERE email = ? AND started >= ? ORDER BY started DESC LIMIT 500')
  .all(email, since).map((r) => JSON.parse(r.data)).reverse()

export function sync(email, body) {
  const cleared = Math.max(user(email).cleared, Math.min(Number(body.cleared) || 0, Date.now()))
  q('UPDATE users SET cleared = ? WHERE email = ?').run(cleared, email)
  q('DELETE FROM sessions WHERE email = ? AND started < ?').run(email, cleared)
  for (const [key, got] of Object.entries(body.items || {})) {
    if (!ITEM.test(key) || typeof got?.v !== 'string' || got.v.length > 20000) continue
    const have = q('SELECT value, t FROM items WHERE email = ? AND key = ?').get(email, key)
    const next = mergeItem(key, have, { value: got.v, t: Math.min(Number(got.t) || 0, Date.now()) })
    q('INSERT OR REPLACE INTO items (email, key, value, t) VALUES (?, ?, ?, ?)').run(email, key, next.value, next.t)
  }
  storeSessions(email, Array.isArray(body.sessions) ? body.sessions.slice(-500) : [])
  const items = {}
  for (const r of q('SELECT key, value, t FROM items WHERE email = ?').all(email)) items[r.key] = { v: r.value, t: r.t }
  return { items, sessions: readSessions(email), cleared }
}

// ---------------------------------------------------------------- the summary for an assistant

const today = (ago = 0) => new Date(Date.now() - ago * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })

export function summary(email, days) {
  const sessions = readSessions(email, Date.now() - days * 864e5)
  const by = new Map(), holes = {}
  for (const s of sessions) {
    const a = by.get(s.activityId) || { activityId: s.activityId, activityTitle: s.activityTitle, seconds: 0, attempts: 0, correct: 0 }
    a.seconds += s.activeSeconds
    a.attempts += s.attempts || 0
    a.correct += s.correct || 0
    by.set(s.activityId, a)
    for (const [h, n] of Object.entries(s.holeErrors || {})) holes[h] = (holes[h] || 0) + n
  }
  // The date part of startedAt is the day on the phone that recorded it.
  const practised = new Set(readSessions(email).map((s) => s.startedAt.slice(0, 10)))
  let streak = 0
  for (let ago = practised.has(today()) ? 0 : 1; practised.has(today(ago)); ago++) streak++
  return {
    days,
    totalActiveMinutes: Math.round(sessions.reduce((n, s) => n + s.activeSeconds, 0) / 60),
    sessionsCount: sessions.length,
    practiceDays: new Set(sessions.map((s) => s.startedAt.slice(0, 10))).size,
    currentStreakDays: streak,
    byActivity: [...by.values()].map(({ seconds, ...a }) => {
      const scored = /^(song|exercise)-/.test(a.activityId) && a.attempts
      return { ...a, minutes: Math.round(seconds / 60), ...(scored && { accuracy: Math.round((100 * a.correct) / a.attempts) / 100 }) }
    }),
    hardHoles: Object.entries(holes).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).map(([h]) => Number(h)),
    lastSessionAt: sessions.at(-1)?.endedAt || null,
    sessions,
  }
}

// ---------------------------------------------------------------- signing in

const b64u = (b) => Buffer.from(b).toString('base64url')
const sign = (data) => createHmac('sha256', KEY).update(data).digest('base64url')
const hash = (s) => createHash('sha256').update(s).digest('hex')
const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b))
  return x.length === y.length && timingSafeEqual(x, y)
}
const cookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(';').map((p) => p.trim().split('=')).filter((p) => p.length === 2))
const cookie = (name, value, seconds) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`

export function sessionCookie(email) {
  const data = b64u(JSON.stringify({ email, exp: Date.now() + SESSION_DAYS * 864e5 }))
  return `${data}.${sign(data)}`
}

function sessionEmail(req) {
  const [data, mac] = String(cookies(req)[SESSION_COOKIE] || '').split('.')
  if (!data || !mac || !same(mac, sign(data))) return null
  const s = parse(Buffer.from(data, 'base64url').toString())
  return s.exp > Date.now() && ALLOWED.includes(s.email) ? s.email : null
}

function tokenEmail(req, scope = 'practice:read') {
  const m = /^Bearer ([\w-]{20,})$/.exec(req.headers.authorization || '')
  if (!m) return null
  const u = q('SELECT email, scopes FROM users WHERE token_hash = ?').get(hash(m[1]))
  return u && ALLOWED.includes(u.email) && u.scopes.split(' ').includes(scope) ? u.email : null
}

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
  res.end(body === undefined ? '' : JSON.stringify(body))
}
const redirect = (res, location, set = []) => {
  res.writeHead(302, { Location: location, 'Set-Cookie': set, 'Cache-Control': 'no-store' })
  res.end()
}

function login(res) {
  const state = b64u(randomBytes(24))
  const params = new URLSearchParams({ client_id: GOOGLE.id, redirect_uri: `${ORIGIN}/auth/callback`, response_type: 'code', scope: 'openid email', state, prompt: 'select_account' })
  redirect(res, `https://accounts.google.com/o/oauth2/v2/auth?${params}`, [cookie(STATE_COOKIE, state, 600)])
}

async function callback(req, res, url) {
  const done = (result, extra = []) => redirect(res, `/?login=${result}`, [cookie(STATE_COOKIE, '', 0), ...extra])
  const state = url.searchParams.get('state')
  if (url.searchParams.get('error')) return done('cancelled')
  if (!state || !same(state, cookies(req)[STATE_COOKIE] || '')) return done('error')
  // Server to server over TLS, so the id_token in the answer comes from Google.
  const answer = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: url.searchParams.get('code') || '', client_id: GOOGLE.id, client_secret: GOOGLE.secret, redirect_uri: `${ORIGIN}/auth/callback`, grant_type: 'authorization_code' }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null)
  if (!answer?.ok) return done('error')
  const { id_token: idToken } = await answer.json()
  const claims = parse(Buffer.from(String(idToken).split('.')[1] || '', 'base64url').toString())
  const email = String(claims.email || '').toLowerCase()
  const fromGoogle = ['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss) && claims.aud === GOOGLE.id
  if (!fromGoogle || !claims.email_verified || !email) return done('error')
  if (!ALLOWED.includes(email)) return done('forbidden')
  done('ok', [cookie(SESSION_COOKIE, sessionCookie(email), SESSION_DAYS * 86400)])
}

// ---------------------------------------------------------------- routes

// Another site cannot send JSON here with the user's cookie.
const fromApp = (req) => req.headers.origin === ORIGIN && String(req.headers['content-type']).startsWith('application/json')

/** /api/songs and /api/songs/:id, for the token or the signed-in owner. */
async function songRoute(req, res, url) {
  const writes = req.method !== 'GET'
  const byToken = !!req.headers.authorization
  const email = byToken ? tokenEmail(req, writes ? 'songs:write' : 'practice:read') : sessionEmail(req)
  if (!email) return send(res, 401, { error: 'unauthorized' })
  if (writes && !byToken && !fromApp(req)) return send(res, 403, { error: 'forbidden' })
  const who = byToken ? 'muse' : 'eyal'
  let id
  try { id = decodeURIComponent(url.pathname.slice('/api/songs/'.length)) } catch { return send(res, 404, { error: 'not found' }) }
  const root = url.pathname === '/api/songs'
  if (root && req.method === 'GET') return send(res, 200, { songs: songs.list(email, url.searchParams.get('status')) })
  if (root && req.method === 'POST') return send(res, 201, songs.create(email, who, await readBody(req), req.headers['idempotency-key']))
  if (!root && req.method === 'GET') return send(res, 200, songs.get(email, id))
  if (!root && req.method === 'PATCH') return send(res, 200, songs.update(email, who, id, await readBody(req)))
  if (!root && req.method === 'DELETE') return send(res, 200, songs.update(email, who, id, { status: 'archived' }))
  return send(res, 404, { error: 'not found' })
}

async function readBody(req) {
  const parts = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw Object.assign(new Error('too large'), { status: 413 })
    parts.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(parts).toString() || '{}') } catch { throw Object.assign(new Error('bad JSON'), { status: 400 }) }
}

async function route(req, res) {
  const url = new URL(req.url, ORIGIN)
  const at = `${req.method} ${url.pathname}`
  if (at === 'GET /auth/login') return login(res)
  if (at === 'GET /auth/callback') return callback(req, res, url)
  if (url.pathname === '/api/songs' || url.pathname.startsWith('/api/songs/')) return songRoute(req, res, url)

  // For an assistant holding the personal token.
  if (at === 'GET /api/practice/summary') {
    const email = tokenEmail(req)
    if (!email) return send(res, 401, { error: 'unauthorized' })
    return send(res, 200, summary(email, Math.min(90, Math.max(1, Math.floor(Number(url.searchParams.get('days')) || 7)))))
  }
  if (at === 'POST /api/practice/sessions') {
    const email = tokenEmail(req)
    if (!email) return send(res, 401, { error: 'unauthorized' })
    const body = await readBody(req)
    return send(res, 201, { stored: storeSessions(email, (Array.isArray(body) ? body : [body]).slice(0, 500)) })
  }

  // For the app itself, signed in by cookie.
  const email = sessionEmail(req)
  if (!email) return send(res, 401, { error: 'signed out' })
  if (at === 'GET /api/me') return send(res, 200, { email })
  if (req.method !== 'POST') return send(res, 404, { error: 'not found' })
  if (!fromApp(req)) return send(res, 403, { error: 'forbidden' })
  if (url.pathname === '/auth/logout') return send(res, 204, undefined, { 'Set-Cookie': cookie(SESSION_COOKIE, '', 0) })
  if (url.pathname === '/api/sync') return send(res, 200, sync(email, await readBody(req)))
  if (url.pathname === '/api/token') {
    // A new token replaces the old one; only its hash is kept.
    const token = b64u(randomBytes(32))
    user(email)
    q('UPDATE users SET token_hash = ? WHERE email = ?').run(hash(token), email)
    return send(res, 200, { token })
  }
  return send(res, 404, { error: 'not found' })
}

export const server = createServer((req, res) => {
  route(req, res).catch((e) => {
    if (!e.status) console.error(e)
    if (!res.headersSent) send(res, e.status || 500, e.body || { error: e.status ? e.message : 'server error' })
  })
})
server.listen(Number(process.env.PORT ?? 8804), '127.0.0.1')

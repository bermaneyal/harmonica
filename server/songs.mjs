// Songs added from outside the app (by the owner, or by an assistant holding
// the personal token). They start as drafts and are only ever soft deleted.
import { readFileSync } from 'node:fs'

const KEYS = ['G', 'A♭', 'A', 'B♭', 'B', 'C', 'D♭', 'D', 'E♭', 'E', 'F']
// Deepest bend (in semitones) each hole allows; must match the app.
const BENDS = { d: { 1: 1, 2: 2, 3: 3, 4: 1, 6: 1 }, b: { 8: 1, 9: 1, 10: 2 } }
const STATUS = ['draft', 'published', 'archived']
const DAILY_LIMIT = 20

const fail = (status, body) => Object.assign(new Error(body.error), { status, body })

/** "(123)" and "(-123)" become the app's "1~3" and "-1~3". Null if not neighbouring holes. */
function chord(token) {
  const m = /^\((-?)((?:10|[1-9])+)\)$/.exec(token)
  if (!m) return null
  const holes = m[2].match(/10|[1-9]/g).map(Number)
  if (holes.length < 2 || holes.some((h, i) => i && h !== holes[i - 1] + 1)) return null
  return `${m[1]}${holes[0]}~${holes.at(-1)}`
}

/** One tab word in the app's notation, or null if it cannot be played. */
export function normaliseToken(word) {
  const t = String(word).replace(/[’‘`´׳]/g, "'").replace(/״/g, "''")
  if (t === '_') return t // a rest
  if (t.startsWith('(')) return chord(t)
  const m = /^(-?)(\d{1,2})(?:~(\d{1,2}))?('{0,3})$/.exec(t)
  if (!m) return null
  const dir = m[1] ? 'd' : 'b', from = Number(m[2]), to = m[3] ? Number(m[3]) : 0, bend = m[4].length
  if (from < 1 || from > 10 || (m[3] && (bend || to <= from || to > 10))) return null
  if (bend && !(BENDS[dir][from] >= bend)) return null
  return t
}

const words = (text) => String(text).split(/[\s|]+/).filter(Boolean)

/** The tab with each word normalised, keeping its line breaks as " | ". */
function readTab(tab, problems) {
  if (typeof tab !== 'string') return problems.push({ field: 'tab', problem: 'required string' })
  let position = 0
  const lines = tab.split(/\n|\|/).map((line) => line.trim().split(/\s+/).filter(Boolean).map((w) => {
    position++
    const t = normaliseToken(w)
    if (!t) problems.push({ field: 'tab', position, token: w.slice(0, 20), problem: 'not a playable note: holes 1-10, "-" for draw, \' for bends the hole allows, (123) for chords' })
    return t || w
  })).filter((l) => l.length)
  if (lines.flat().filter((w) => w !== '_').length < 4) problems.push({ field: 'tab', problem: 'at least 4 notes' })
  if (position > 500) problems.push({ field: 'tab', problem: 'at most 500 notes' })
  return lines.map((l) => l.join(' ')).join(' | ')
}

const FIELDS = ['title', 'artist', 'harmonicaKey', 'tab', 'lines', 'syllables', 'beats', 'difficulty', 'sourceUrl', 'sourceLabel', 'status']

/** Checks the given fields and returns them cleaned up; 422 with every problem otherwise. */
export function validate(body, have) {
  const partial = !!have
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(422, { error: 'invalid', problems: [{ problem: 'expected a JSON object' }] })
  const problems = [], out = {}
  const has = (f) => body[f] !== undefined && body[f] !== null
  const text = (field, max, required) => {
    if (!has(field)) { if (required) problems.push({ field, problem: 'required' }); return }
    const v = typeof body[field] === 'string' ? body[field].trim() : ''
    if (!v || v.length > max) problems.push({ field, problem: `a string of 1-${max} characters` })
    else out[field] = v
  }
  text('title', 120, !partial)
  text('artist', 120)
  text('sourceLabel', 120)
  text('sourceUrl', 500)
  if (out.sourceUrl && !/^https?:\/\/\S+$/i.test(out.sourceUrl)) problems.push({ field: 'sourceUrl', problem: 'an http(s) address' })
  if (has('harmonicaKey')) {
    const key = String(body.harmonicaKey).trim().replace(/^([A-G])b$/i, '$1♭').replace(/^[a-g]/, (c) => c.toUpperCase())
    if (KEYS.includes(key)) out.harmonicaKey = key
    else problems.push({ field: 'harmonicaKey', problem: `one of ${KEYS.join(' ')}` })
  } else if (!partial) out.harmonicaKey = 'C'
  if (has('difficulty')) {
    if ([1, 2, 3].includes(body.difficulty)) out.difficulty = body.difficulty
    else problems.push({ field: 'difficulty', problem: '1, 2 or 3' })
  }
  if (has('status')) {
    if (STATUS.includes(body.status)) out.status = body.status
    else problems.push({ field: 'status', problem: STATUS.join(', ') })
  }
  if (has('tab') || !partial) out.tab = readTab(body.tab, problems)
  if (has('lines')) {
    const lines = Array.isArray(body.lines) && body.lines.every((l) => typeof l === 'string') ? body.lines : null
    const flat = (list) => list.map((w) => normaliseToken(w) || w).join(' ')
    const tab = out.tab ?? have?.tab
    if (!lines || typeof tab !== 'string' || flat(lines.flatMap(words)) !== flat(words(tab))) problems.push({ field: 'lines', problem: 'must hold exactly the notes of tab, split into lines' })
    else out.lines = lines.map((l) => words(l).map((w) => normaliseToken(w)).join(' ')).filter(Boolean)
  }
  if (has('syllables')) {
    const list = body.syllables
    const tab = out.tab ?? have?.tab
    const notes = typeof tab === 'string' ? words(tab).length : 0
    if (!Array.isArray(list)) problems.push({ field: 'syllables', problem: 'an array with one string or null per note' })
    else if (list.length !== notes) problems.push({ field: 'syllables', syllables: list.length, notes, problem: `${list.length} syllables for ${notes} notes; send null for a note without a new syllable` })
    else {
      list.forEach((v, i) => {
        if (v !== null && (typeof v !== 'string' || v.length > 20 || /[<>]/.test(v))) problems.push({ field: 'syllables', position: i + 1, problem: 'null or up to 20 characters without HTML' })
      })
      out.syllables = list.map((v) => (typeof v === 'string' && v.trim()) || null)
    }
  }
  if (has('beats')) {
    const list = body.beats
    const tab = out.tab ?? have?.tab
    const notes = typeof tab === 'string' ? words(tab).length : 0
    if (!Array.isArray(list)) problems.push({ field: 'beats', problem: 'an array with one number per note' })
    else if (list.length !== notes) problems.push({ field: 'beats', beats: list.length, notes, problem: `${list.length} beats for ${notes} notes and rests` })
    else {
      list.forEach((v, i) => {
        if (!(typeof v === 'number' && v >= 0.25 && v <= 8 && Number.isInteger(v * 4))) problems.push({ field: 'beats', position: i + 1, problem: 'a number of quarter-note beats: 0.25 to 8, in steps of 0.25' })
      })
      out.beats = list
    }
  }
  if (partial && !FIELDS.some(has)) problems.push({ problem: `nothing to change; fields: ${FIELDS.join(', ')}` })
  if (problems.length) throw fail(422, { error: 'invalid', problems })
  return out
}

const slug = (title) => title.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60)
const sameSong = (a, b) => slug(a.title) === slug(b.title) && slug(a.artist || '') === slug(b.artist || '')

/** The songs built into the app, read from its page so there is one list to check against. */
export function builtIn(htmlPath) {
  let html = ''
  try { html = readFileSync(htmlPath, 'utf8') } catch { return [] }
  const found = html.matchAll(/\{ id: '(\w+)', name: '([^'\n]+)', song: true, level: (\d), tab: (['"])(.*?)\4 \}/g)
  return [...found].map(([, id, title, level, , tab]) => ({ id: `song-${id}`, title, harmonicaKey: 'C', tab, difficulty: Number(level), addedBy: 'eyal', status: 'published', builtIn: true }))
}

export function songStore(db, { appHtml, origin }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS songs (email TEXT, id TEXT, data TEXT, PRIMARY KEY (email, id));
    CREATE TABLE IF NOT EXISTS idempotency (email TEXT, key TEXT, answer TEXT, at INTEGER, PRIMARY KEY (email, key));
    CREATE TABLE IF NOT EXISTS audit (email TEXT, at INTEGER, who TEXT, action TEXT, song TEXT);
  `)
  const q = (sql) => db.prepare(sql)
  const added = (email) => q('SELECT data FROM songs WHERE email = ?').all(email).map((r) => JSON.parse(r.data))
  const one = (email, id) => added(email).find((s) => s.id === id) || builtIn(appHtml).find((s) => s.id === id)
  const log = (email, who, action, id) => q('INSERT INTO audit VALUES (?, ?, ?, ?, ?)').run(email, Date.now(), who, action, id)
  const write = (email, song) => q('INSERT OR REPLACE INTO songs VALUES (?, ?, ?)').run(email, song.id, JSON.stringify(song))
  const answer = (song) => ({ id: song.id, status: song.status, url: `${origin}/#song/${encodeURIComponent(song.id)}` })

  return {
    list(email, status) {
      const all = [...builtIn(appHtml), ...added(email)]
      if (status === 'all') return all
      if (STATUS.includes(status)) return all.filter((s) => s.status === status)
      return all.filter((s) => s.status !== 'archived')
    },
    get(email, id) {
      const song = one(email, id)
      if (!song) throw fail(404, { error: 'not found' })
      return song
    },
    create(email, who, body, idempotencyKey) {
      const key = String(idempotencyKey || '').slice(0, 100)
      if (key) {
        const seen = q('SELECT answer FROM idempotency WHERE email = ? AND key = ?').get(email, key)
        if (seen) return JSON.parse(seen.answer)
      }
      const fields = validate(body)
      if (fields.status === 'archived') throw fail(422, { error: 'invalid', problems: [{ field: 'status', problem: 'draft or published' }] })
      const id = `song-${slug(fields.title)}`
      if (id === 'song-') throw fail(422, { error: 'invalid', problems: [{ field: 'title', problem: 'needs letters or digits' }] })
      const existing = [...builtIn(appHtml), ...added(email)].find((s) => s.id === id || sameSong(s, fields))
      if (existing) throw fail(409, { error: 'already exists', song: existing })
      const recent = q("SELECT COUNT(*) AS n FROM audit WHERE email = ? AND who = ? AND action = 'create' AND at > ?").get(email, who, Date.now() - 864e5).n
      if (who === 'muse' && recent >= DAILY_LIMIT) throw fail(429, { error: `limit of ${DAILY_LIMIT} new songs a day` })
      const now = new Date().toISOString()
      const song = { id, difficulty: 2, ...fields, status: fields.status || 'draft', addedBy: who, createdAt: now, updatedAt: now }
      write(email, song)
      log(email, who, 'create', id)
      if (key) q('INSERT INTO idempotency VALUES (?, ?, ?, ?)').run(email, key, JSON.stringify(answer(song)), Date.now())
      return answer(song)
    },
    update(email, who, id, body) {
      const have = added(email).find((s) => s.id === id)
      if (!have) throw fail(builtIn(appHtml).some((s) => s.id === id) ? 403 : 404, { error: 'only added songs can be changed' })
      const fields = validate(body, have)
      const song = { ...have, ...fields, updatedAt: new Date().toISOString() }
      // A new tab without new lines or syllables makes the old ones stale.
      if (fields.tab && !fields.lines) delete song.lines
      if (fields.tab && fields.tab !== have.tab) for (const f of ['syllables', 'beats']) if (!fields[f]) delete song[f]
      write(email, song)
      log(email, who, fields.status && fields.status !== have.status ? fields.status : 'update', id)
      return song
    },
  }
}

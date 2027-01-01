// Runs the detection engine from public/index.html on synthetic signals.
// node test/engine.test.mjs
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
const code = html.slice(html.indexOf('/* ENGINE-START'), html.indexOf('/* ENGINE-END */'))
const E = new Function(`${code}; return { yin, hear, holesFor, parseTab, midiOf, BENDS, mostly, findChord }`)()

const FS = 48000, N = 8192, A4 = 440

// --- a spectrum like AnalyserNode's: Blackman window, |FFT|/N in dB
function fft(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a)
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k]
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr
        re[i + k] = ur + vr; im[i + k] = ui + vi
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t
      }
    }
  }
}
function spectrum(sig) {
  const re = new Float64Array(N), im = new Float64Array(N)
  for (let i = 0; i < N; i++) {
    const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / N) + 0.08 * Math.cos(4 * Math.PI * i / N)
    re[i] = sig[i] * w
  }
  fft(re, im)
  const out = new Float32Array(N / 2)
  for (let i = 0; i < N / 2; i++) out[i] = 20 * Math.log10(Math.hypot(re[i], im[i]) / N + 1e-12)
  return out
}

// Harmonic tone(s): amplitude 1/k for 6 harmonics, plus a little noise.
let seed = 7
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
function tone(freqs, { noise = 0.002 } = {}) {
  const s = new Float32Array(N)
  for (const f of freqs) {
    const ph = rnd() * Math.PI
    for (let k = 1; k <= 6; k++) {
      if (f * k > FS / 2) break
      for (let i = 0; i < N; i++) s[i] += (0.15 / k) * Math.sin(2 * Math.PI * f * k * i / FS + ph * k)
    }
  }
  for (let i = 0; i < N; i++) s[i] += noise * rnd()
  return s
}
const listen = (sig, base = 60) => E.hear(sig.subarray(N - 4096), spectrum(sig), FS / N, FS, base, A4)
const f = (m) => A4 * 2 ** ((m - 69) / 12)

test('C5 on a C harp: blow 4, about 0 cents', () => {
  const r = listen(tone([523.25]))
  assert.equal(r.type, 'note')
  assert.deepEqual(r.opts, [{ dir: 'b', hole: 4, bend: 0 }])
  assert.ok(Math.abs(r.cents) < 2, `cents ${r.cents}`)
})

test('D5: draw 4', () => {
  const r = listen(tone([587.33]))
  assert.deepEqual(r.opts, [{ dir: 'd', hole: 4, bend: 0 }])
})

test('G4: blow 3 or draw 2', () => {
  const r = listen(tone([392]))
  assert.equal(r.type, 'note')
  assert.deepEqual(r.opts.map((o) => `${o.dir}${o.hole}`).sort(), ['b3', 'd2'])
})

test('C♯4: draw 1, half-step bend', () => {
  const r = listen(tone([277.18]))
  assert.deepEqual(r.opts, [{ dir: 'd', hole: 1, bend: 1 }])
})

test('C4+E4+G4: blow chord, holes 1–3', () => {
  const r = listen(tone([f(60), f(64), f(67)]))
  assert.equal(r.type, 'chord')
  assert.equal(r.dir, 'b')
  assert.deepEqual(r.holes, [1, 2, 3])
})

test('D4+G4+B4: draw chord, holes 1–3', () => {
  const r = listen(tone([f(62), f(67), f(71)]))
  assert.equal(r.type, 'chord')
  assert.equal(r.dir, 'd')
  assert.deepEqual(r.holes, [1, 2, 3])
})

test('C5+E5+G5: blow chord, holes 4–6', () => {
  const r = listen(tone([f(72), f(76), f(79)]))
  assert.equal(r.type, 'chord')
  assert.equal(r.dir, 'b')
  assert.deepEqual(r.holes, [4, 5, 6])
})

test('C5 ten cents sharp: hole 4, +8 to +12 cents', () => {
  const r = listen(tone([523.25 * 2 ** (10 / 1200)]))
  assert.deepEqual(r.opts, [{ dir: 'b', hole: 4, bend: 0 }])
  assert.ok(r.cents > 8 && r.cents < 12, `cents ${r.cents}`)
})

test('white noise: nothing', () => {
  const s = new Float32Array(N)
  for (let i = 0; i < N; i++) s[i] = 0.1 * rnd()
  assert.equal(listen(s), null)
})

test('G harp, G3: blow 1', () => {
  const r = listen(tone([196]), 55)
  assert.deepEqual(r.opts, [{ dir: 'b', hole: 1, bend: 0 }])
})

test('every hole of every key, both directions, is found', () => {
  for (let base = 55; base <= 65; base++) {
    for (const [dir, offs] of [['b', [0, 4, 7, 12, 16, 19, 24, 28, 31, 36]], ['d', [2, 7, 11, 14, 17, 21, 23, 26, 29, 33]]]) {
      offs.forEach((o, i) => {
        const r = listen(tone([f(base + o)]), base)
        assert.equal(r?.type, 'note', `key ${base} ${dir}${i + 1}`)
        assert.ok(r.opts.some((x) => x.dir === dir && x.hole === i + 1 && !x.bend), `key ${base} ${dir}${i + 1}: ${JSON.stringify(r.opts)}`)
      })
    }
  }
})

test('YIN alone: accurate on a pure sine, null on silence-ish noise', () => {
  const s = new Float32Array(4096)
  for (let i = 0; i < s.length; i++) s[i] = Math.sin(2 * Math.PI * 440 * i / FS)
  const y = E.yin(s, FS, 60, 2500)
  assert.ok(Math.abs(y.f - 440) < 0.5, `f ${y.f}`)
  const n = new Float32Array(4096).map(() => rnd())
  assert.equal(E.yin(n, FS, 60, 2500), null)
})

test('tab parsing', () => {
  const [l1, l2] = E.parseTab("4 -4 -3' -3'' | -1~3 x 11 -5'", 60)
  assert.deepEqual(l1.map((s) => s.midi), [72, 74, 70, 69])
  assert.equal(l2[0].type, 'chord'); assert.equal(l2[0].dir, 'd'); assert.deepEqual(l2[0].holes, [1, 2, 3])
  assert.deepEqual(l2.slice(1).map((s) => s.ok), [false, false, false])
  // Hebrew geresh counts as a bend mark.
  assert.equal(E.parseTab('-2׳', 60)[0][0].midi, 66)
})

test('all built-in exercises parse cleanly', () => {
  const tabs = [...html.matchAll(/tab: (['"])(.*?)\1 \}/g)].map((m) => m[2])
  assert.ok(tabs.length >= 9)
  for (const t of tabs) for (const s of E.parseTab(t, 60).flat()) assert.ok(s.ok, `${t}: ${s.tok}`)
})

test('forgiving: the hole must be more than half of what sounds', () => {
  const r = { type: 'chord', dir: 'b', holes: [3, 4], share: [0.3, 0.7] }
  const step = (tok) => E.parseTab(tok, 60)[0][0]
  assert.equal(E.mostly(r, step('4')), true)
  assert.equal(E.mostly(r, step('3')), false)
  assert.equal(E.mostly(r, step('-4')), false)
  assert.equal(E.mostly(r, step('5')), false)
})

test('forgiving: a louder target hole with a leaking neighbour passes, the neighbour does not', () => {
  const strong = tone([523.25]), weak = tone([392]) // holes 4 and 3 blow on a C harp
  const mix = strong.map((v, i) => v + 0.45 * weak[i])
  const r = E.hear(mix.subarray(N - 4096), spectrum(mix), FS / N, FS, 60, A4)
  const step = (tok) => E.parseTab(tok, 60)[0][0]
  assert.equal(r.type, 'chord')
  assert.equal(E.mostly(r, step('4')), true)
  assert.equal(E.mostly(r, step('3')), false)
})

test('every built-in song with lengths has one per note, line by line', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  const code = html.match(/const EIGHT = [\s\S]*?\n};\n/)[0]
  const BEATS = Function(`${code} return BEATS`)()
  for (const [id, beats] of Object.entries(BEATS)) {
    const tab = html.match(new RegExp(`\\{ id: '${id}', name: .*?tab: (['"])(.*?)\\1 \\}`))[2]
    const count = (text) => text.split('|').map((l) => l.trim().split(/\s+/).length)
    assert.deepEqual(count(beats), count(tab), id)
  }
})

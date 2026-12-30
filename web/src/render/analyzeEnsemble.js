// Offline score estimation. The caller owns the onset table. Spectral peaks
// can sustain a role, but cannot create an additional event.
import { fftInPlace } from './analyzeBands.js'
import { activitySpans } from './ensembleActivity.js'
import { ENSEMBLE_VERSION } from './ensembleLives.js'

const step = 20
const clamp = x => Math.min(1, Math.max(0, x))
function spectrum(n, sr) {
  const re = new Float32Array(n), im = new Float32Array(n)
  const window = Float32Array.from(re, (_, i) => 0.5 - 0.5 * Math.cos(i * 2 * Math.PI / n))
  const bins = new Float32Array(Math.min(n / 2, Math.ceil(2600 * n / sr)))
  return (pcm, center) => {
    im.fill(0)
    for (let i = 0; i < n; i++) re[i] = (pcm[center - n / 2 + i] || 0) * window[i]
    fftInPlace(re, im)
    for (let i = 0; i < bins.length; i++) bins[i] = Math.hypot(re[i], im[i]) / n
    return bins
  }
}

export function analyzeEnsemble(pcm, sr, grid) {
  if (!pcm?.length || !(sr >= 8000) || !grid?.length) throw Error('没有有效音频或起音')
  const n = 2 ** Math.round(Math.log2(sr * 0.093))
  const long = spectrum(n, sr), short = spectrum(n / 4, sr)
  const frames = [], pitches = []
  let peak = 0
  for (let i = 0; i * step * sr < pcm.length * 1000; i++) {
    const center = Math.round(i * step * sr / 1000)
    const bins = long(pcm, center), candidates = []
    let max = 0
    for (let j = 1; j < bins.length; j++) max = Math.max(max, bins[j])
    peak = Math.max(peak, max)
    for (let j = Math.ceil(48 * n / sr); j < bins.length - 1; j++) {
      const v = bins[j], l = bins[j - 1], r = bins[j + 1]
      if (v < max * 0.10 || v < 1e-6 || v <= l || v < r) continue
      const hz = (j + 0.5 * (l - r) / (l + r - 2 * v)) * sr / n
      // Suppress partials that rise with a stronger fundamental.
      if (candidates.some(p => p.v >= 0.55 * v && Math.abs(hz / p.hz - Math.round(hz / p.hz)) < 0.045 && hz > p.hz * 1.9)) continue
      candidates.push({ hz, v })
    }
    candidates.sort((a, b) => b.v - a.v)
    const tones = candidates.slice(0, 6)
    if (tones.length) pitches.push(tones[0].hz)
    frames.push({ tones, transient: short(pcm, center).slice() })
  }
  if (peak < 1e-5 || !pitches.length) throw Error('没有可辨认的声部')
  pitches.sort((a, b) => a - b)
  const pivot = Math.max(125, Math.min(390, Math.sqrt(pitches[Math.floor(pitches.length * .25)] * pitches[Math.floor(pitches.length * .75)])))
  const previous = [0, 0], levels = [[], []]
  for (const f of frames) {
    f.energy = [0, 0]
    f.flux = [0, 0]
    f.pitch = [0, 0]
    for (const p of f.tones) {
      const continuity = previous.map(hz => hz ? Math.exp(-4 * Math.abs(Math.log2(p.hz / hz))) : 0)
      const band = Math.log2(p.hz / pivot) + .33 * (continuity[0] - continuity[1])
      const k = band >= 0 ? 0 : 1
      if (!f.energy[k]) {
        f.energy[k] = p.v
        f.pitch[k] = p.hz
      }
    }
    for (let k = 0; k < 2; k++) {
      if (f.energy[k] > peak * .04) previous[k] = f.pitch[k]
      levels[k].push(clamp(Math.sqrt(f.energy[k] / (peak * .12))))
    }
  }
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i], before = frames[i - 3]
    for (let k = 0; k < 2; k++) {
      if (!f.pitch[k]) continue
      const j = Math.round(f.pitch[k] * n / (4 * sr))
      const attack = Math.max(0, f.transient[j] - (before?.transient[j] || 0))
      const rise = Math.max(0, f.energy[k] - (before?.energy[k] || 0))
      f.flux[k] = rise + attack * .7 + .08 * f.energy[k]
    }
  }
  const spans = levels.map(scores => activitySpans(scores, { stepMs: step }))
  const events = grid.map(({ t, s }, sourceIndex) => {
    const tMs = Math.round(t * 1000), i = Math.round(tMs / step)
    const around = frames.slice(Math.max(0, i - 2), i + 5)
    const scores = levels.map((_, k) => Math.max(0, ...around.map(f => f.flux[k])))
    // Bass transients are spread over a longer window. Give repeated
    // fundamentals more weight than the many higher partials in a mix.
    const bass = around.find(f => f.pitch[1])?.pitch[1]
    const repeated = bass && frames.slice(Math.max(0, i - 100), Math.max(0, i - 15))
      .some(f => Math.abs(f.pitch[1] / bass - 1) < .04)
    scores[1] *= repeated ? 2.9 : 2.15
    const lead = (scores[0] + 1e-9) / (scores[0] + scores[1] + 2e-9)
    const roleScores = [+lead.toFixed(3), +(1 - lead).toFixed(3)]
    return { eventId: 'o' + sourceIndex, tMs, sourceIndex, strength: s, roleScores,
      confidence: +Math.abs(2 * lead - 1).toFixed(3), candidate: lead >= .5 ? 0 : 1 }
  })
  // A weak, isolated overtone in a solo cannot establish a second voice.
  // Look in both directions so a confirmed phrase includes its first attack.
  let role = events.find(e => e.confidence >= .35)?.candidate ?? events[0].candidate
  for (const [i, e] of events.entries()) {
    const k = e.candidate
    const support = events.slice(Math.max(0, i - 4), i + 5).some(p =>
      p !== e && Math.abs(p.tMs - e.tMs) < 1600 && p.candidate === k && p.confidence > .24)
    const sustained = spans[k].some(a => a.startMs <= e.tMs + 100 && a.endMs >= e.tMs + 300)
    const fresh = sustained && spans[k].some(a => Math.abs(a.startMs - e.tMs) <= 100)
    const nearPhrase = events.slice(Math.max(0, i - 12), i + 13).some(p =>
      p !== e && p.candidate === k && p.confidence >= .35 && Math.abs(p.tMs - e.tMs) <= 3500)
    if ((support && e.confidence > .16) || (sustained && e.confidence >= .35) ||
        (nearPhrase && e.confidence > (fresh ? .1 : .16) && sustained)) role = k
    else if (role !== k) e.confidence = 0
    e.trackId = role ? 'backing' : 'lead'
    delete e.candidate
  }
  return { version: ENSEMBLE_VERSION, events, spans,
    envelope: levels.map(v => v.filter((_, i) => i % 5 === 0).map(a => Math.round(a * 100))) }
}

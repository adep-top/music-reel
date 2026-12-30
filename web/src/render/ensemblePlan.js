import { applyEnsembleEdits } from './ensembleEdits.js'
import { buildEnsembleLives, ENSEMBLE_AIR_MS, ENSEMBLE_SUSTAIN_MS, ENSEMBLE_VERSION } from './ensembleLives.js'
import { simpleHash } from './layoutCache.js'

export const roles = [
  ['lead', '主旋律', '#efa815', 'ring'],
  ['backing', '伴奏', '#3074e6', 'stripe'],
  ['harmony', '和声', '#19b9af', 'double'],
  ['drums', '打击乐', '#e4596d', 'rib'],
].map(([trackId, name, color, pattern], order) => ({ trackId, name, color, pattern, order }))
const order = id => roles.findIndex(r => r.trackId === id)
const compare = (a, b) => a.tMs - b.tMs || order(a.trackId) - order(b.trackId) ||
  (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0)

// Keep the visual grid untouched. The optional sound uses measured onset
// strength before grid accenting, with the same fallback as rhythm storage.
export function ensembleBeats(beats, rhythm) {
  const strength = new Map((rhythm?.beats || []).map((ms, i) => [Math.round(ms), rhythm.strength?.[i]]))
  const grid = beats.grid.map(({ t }) => {
    const v = strength.get(Math.round(t * 1000))
    return { t, s: Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : .5 }
  })
  return { duration: beats.duration, uniformFallback: beats.uniformFallback, grid }
}

export function ensembleIdentity(song, beats) {
  return { audioId: String(song.id || song.audioUrl), onsetKey: simpleHash(JSON.stringify([beats.duration, beats.grid.map(p => [p.t, p.s])])) }
}

export function normalizeScore(input, durationMs) {
  if (!Array.isArray(input) || !input.length || input.length > 10000) throw Error('请提供 1–10000 条轨道事件')
  const unknown = [...new Set(input.map(e => e?.trackId).filter(id => order(id) < 0))]
  if (unknown.length) throw Error('未导入轨道 ' + unknown.map(id => String(id ?? '未命名')).join('、') + '。请先分组或选择展示轨。')
  const ids = new Set(), result = []
  for (const [i, e] of input.entries()) {
    const { trackId, tMs, strength = .7, eventId = 'e' + i } = e || {}
    const endMs = e?.endMs ?? Math.min(durationMs + 1, tMs + 320)
    if (!Number.isSafeInteger(tMs) || tMs < 0 || tMs > durationMs ||
        !Number.isSafeInteger(endMs) || endMs <= tMs || endMs > durationMs + 1 ||
        !Number.isFinite(strength) || strength < 0 || strength > 1 ||
        typeof eventId !== 'string' || !eventId.trim() || eventId.length > 100 || ids.has(eventId))
      throw Error('第 ' + (i + 1) + ' 条事件的轨道、时间、力度或编号无效。可用轨道为 lead、backing、harmony、drums，请先合并或选择展示轨。')
    ids.add(eventId)
    result.push({ trackId, eventId, tMs, endMs, strength, source: 'author', confidence: 1 })
  }
  const merged = []
  for (const e of result.sort(compare)) {
    const prev = merged.at(-1)
    if (prev && prev.trackId === e.trackId && prev.tMs === e.tMs) {
      prev.endMs = Math.max(prev.endMs, e.endMs)
      prev.strength = Math.max(prev.strength, e.strength)
      prev.chordIds ||= [prev.eventId]
      prev.chordIds.push(e.eventId)
    } else merged.push(e)
  }
  return merged
}

function mergeSpans(ranges) {
  const spans = []
  for (const s of ranges.sort((a, b) => a.startMs - b.startMs)) {
    const last = spans.at(-1)
    if (last && s.startMs <= last.endMs) last.endMs = Math.max(last.endMs, s.endMs)
    else spans.push({ ...s })
  }
  return spans
}

// The estimated activity of a band is not a voice. A low pedal, a room
// rumble or a decaying chord can keep one band "active" for the whole
// first half of a song, and a ball bound to that span then hangs in the
// air for many seconds without a single attack. Bound the visible
// sustain by the attacks instead: a voice may ring out for at most
// ENSEMBLE_SUSTAIN_MS after the last attack of a phrase, then the
// instance exits and the next attack brings a new one in.
function sustainBounds(own) {
  const phrases = [], phraseOf = new Map()
  for (const e of own) {
    const last = phrases.at(-1)
    if (last && e.tMs - last.lastMs < ENSEMBLE_AIR_MS) {
      last.events.push(e)
      last.lastMs = e.tMs
      phraseOf.set(e.eventId, phrases.length - 1)
    } else {
      phrases.push({ events: [e], lastMs: e.tMs })
      phraseOf.set(e.eventId, phrases.length - 1)
    }
  }
  const ends = phrases.map((phrase, i) => {
    const next = phrases[i + 1]
    const gap = next ? next.events[0].tMs - phrase.lastMs : Infinity
    return phrase.lastMs + Math.max(0, Math.min(ENSEMBLE_SUSTAIN_MS, gap - ENSEMBLE_AIR_MS))
  })
  return { ends, phraseOf }
}

// Only this compact, deterministic plan crosses the iframe boundary. The
// original grid remains intact even for author-confirmed simultaneous attacks.
export function ensemblePlan({ analysis, identity, settings, sections, durationMs, beats }) {
  // A visual duet is available even on a solo recording. The original
  // grid remains authoritative, and any manual voice edits stay separate.
  const relay = settings.relay === true
  const exact = settings.input === 'score'
  let report = { sections: [], invalidSections: [], invalidEvents: [] }, events, input = 'mix'
  if (relay) {
    if (!beats || beats.uniformFallback || beats.grid.length < 2) throw Error('双球合奏需要至少两个真实起音')
    input = 'relay'
    events = beats.grid.map(({ t, s }, i) => {
      const tMs = Math.round(t * 1000)
      return { eventId: 'o' + i, trackId: roles[i % 2].trackId, tMs, strength: s,
        endMs: Math.max(tMs + 1, Math.min(durationMs, tMs + 480)), source: 'relay', confidence: 1 }
    })
  } else if (exact) {
    if (settings.identity?.audioId !== identity.audioId) throw Error('曲目已改变，请重新导入事件表')
    events = normalizeScore(settings.score, durationMs)
    input = 'score'
  } else {
    const corrected = applyEnsembleEdits({ events: analysis.events, identity, edits: settings.edits, sections })
    events = corrected.events
    report = corrected.report
    if (!report.staleIdentity) {
      const dual = new Set(settings.edits?.dual || [])
      for (const e of events.slice()) if (dual.has(e.eventId)) {
        input = 'confirmed'
        e.source = 'confirmed'
        events.push({ ...e, eventId: e.eventId + '-dual', trackId: e.trackId === 'lead' ? 'backing' : 'lead' })
      }
      events.sort(compare)
    }
  }
  const tracks = roles.slice(0, exact && !relay ? 4 : 2).map(role => {
    const own = events.filter(e => e.trackId === role.trackId)
    const { ends: sustainEnds, phraseOf } = relay || exact ? { ends: [], phraseOf: new Map() } : sustainBounds(own)
    const swaps = report.sections.filter(m => settings.edits.sections.some(s =>
      s.startMs === m.anchorMs && s.action === 'swap')).map(m => ({
      start: m.matchedStartMs, end: sections.find(s => s.startMs > m.matchedStartMs)?.startMs ?? Infinity,
    }))
    const channel = ms => swaps.some(s => ms >= s.start && ms < s.end) ? 1 - role.order : role.order
    const ranges = own.map(e => {
      const span = !relay && !exact && analysis.spans[channel(e.tMs)].find(s => s.startMs <= e.tMs + 100 && s.endMs > e.tMs)
      if (relay || exact) {
        return { startMs: e.tMs, endMs: e.endMs ?? Math.max(e.tMs + 1, Math.min(durationMs, e.tMs + 220)) }
      }
      // The estimated span is an upper bound only. The phrase bound keeps
      // the ball on screen for the ring-out of a real attack, no longer.
      const bound = span ? span.endMs : Math.min(durationMs, e.tMs + 220)
      const endMs = Math.min(sustainEnds[phraseOf.get(e.eventId)] ?? bound, bound, durationMs)
      return { startMs: e.tMs, endMs: e.endMs ?? Math.max(e.tMs + 1, endMs) }
    })
    // Apply section intent to the sustained sound as well as the attacks.
    if (!exact) for (const match of report.sections) {
      const action = settings.edits.sections.find(e => e.startMs === match.anchorMs).action
      if (action === 'swap' || action === role.trackId) continue
      for (const r of ranges) if (r.startMs < match.matchedStartMs) r.endMs = Math.min(r.endMs, match.matchedStartMs)
    }
    const confidence = own.length ? own.reduce((a, e) => a + e.confidence, 0) / own.length : 0
    return { ...role, name: relay ? ['金球', '蓝球'][role.order] : role.name,
      confidence, activeSpans: mergeSpans(ranges), envelope: exact || relay ? [] : analysis.envelope[role.order].map((v, i) => analysis.envelope[channel(i * 100)][i]) }
  })
  const lives = buildEnsembleLives(tracks, events)
  if (relay) for (const life of lives) {
    if (life.firstHitMs <= 1600 && life.lifeId.endsWith('#1')) {
      life.enterMs = -950
      life.opening = true
    }
  }
  const byId = new Map(lives.flatMap(l => l.eventIds.map(id => [id, l.lifeId])))
  events = events.map(e => ({ ...e, lifeId: byId.get(e.eventId) }))
  return { version: ENSEMBLE_VERSION, input, tracks, lives, events, report, identity }
}

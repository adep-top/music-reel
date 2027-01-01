import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { assertEnsembleStage } from '../../web/src/render/marbleDrop.js'
import { LEVEL_VERSION } from '../../public/marble-drop/js/level.js'
import { buildEnsembleLives, ensembleLifeAt, ENSEMBLE_AIR_MS, ENSEMBLE_SUSTAIN_MS } from '../../web/src/render/ensembleLives.js'

const tracks = [
  { trackId: 'lead', activeSpans: [{ startMs: 0, endMs: 10000 }] },
  { trackId: 'backing', activeSpans: [{ startMs: 2000, endMs: 4000 }, { startMs: 8000, endMs: 10000 }] },
]
const events = [0, 1000, 2000, 3600, 8000, 9000].map((tMs, i) => ({ eventId: `L${i}`, trackId: 'lead', tMs }))
events.push(...[2000, 3600, 8000].map((tMs, i) => ({ eventId: `B${i}`, trackId: 'backing', tMs })))
const lives = buildEnsembleLives(tracks, events)
const backing = lives.filter(l => l.trackId === 'backing')
assert.deepEqual(backing.map(l => [l.lifeId, l.enterMs, l.releaseMs, l.exitMs]), [['backing#1', 1400, 4000, 4650], ['backing#2', 7400, 10000, 10650]])
assert.equal(ensembleLifeAt(lives, 4650).some(l => l.trackId === 'backing'), false)
assert.equal(ensembleLifeAt(lives, 7399).some(l => l.trackId === 'backing'), false)
assert.deepEqual(ensembleLifeAt(lives, 8000).find(l => l.trackId === 'backing'), { lifeId: 'backing#2', trackId: 'backing', phase: 'active' })
assert.deepEqual(lives.flatMap(l => l.eventIds).sort(), events.map(e => e.eventId).sort())
assert.deepEqual(buildEnsembleLives(tracks, [...events].reverse()), lives)
const short = buildEnsembleLives([{ trackId: 'a', activeSpans: [{ startMs: 0, endMs: 500 }, { startMs: 1000, endMs: 1300 }] }], [{ eventId: '1', trackId: 'a', tMs: 100 }, { eventId: '2', trackId: 'a', tMs: 1000 }])
assert.equal(short.length, 1)
assert.throws(() => buildEnsembleLives(tracks, [...events, events[0]]), /Invalid event/)
assert.throws(() => buildEnsembleLives(tracks, [{ eventId: 'x', trackId: 'backing', tMs: 5000 }]), /outside activity/)
assert.deepEqual(ensembleLifeAt([], 5000), [])
console.log('verify:ensemble: 10 checks passed')

const { buildEnsemblePrototype, sampleEnsemblePrototype } = await import('../../web/src/render/ensemblePrototype.js')
const stage = buildEnsemblePrototype(tracks, events)
assert.deepEqual(sampleEnsemblePrototype(stage, 8000), sampleEnsemblePrototype(buildEnsemblePrototype(tracks, [...events].reverse()), 8000))
assert.equal(sampleEnsemblePrototype(stage, 4650).balls.some(b => b.trackId === 'backing'), false)
assert.equal(sampleEnsemblePrototype(stage, 8000).balls.find(b => b.trackId === 'backing').lifeId, 'backing#2')
assert.equal(sampleEnsemblePrototype(stage, 8000).balls.find(b => b.trackId === 'backing').spin, 0)
for (const event of events) {
  const ball = sampleEnsemblePrototype(stage, event.tMs).balls.find(b => b.trackId === event.trackId)
  assert.ok(ball, `event ${event.eventId} has visible owner`)
  assert.ok(Math.abs(ball.y + event.tMs / 2000) < 1e-9, `event ${event.eventId} is on reference wall`)
}
for (let t = 2000; t < 3600; t += 1000 / 30) {
  const frame = sampleEnsemblePrototype(stage, t)
  assert.equal(frame.balls.length, 2)
  assert.ok(frame.balls.every(b => Math.abs(b.x - frame.camera.x) < 1.5 && Math.abs(b.y - frame.camera.y) < 1))
}
assert.deepEqual(sampleEnsemblePrototype(stage, 8000), sampleEnsemblePrototype(stage, 8000))
console.log('verify:ensemble prototype: synthetic anchor, separation and seek checks passed')

const { applyEnsembleEdits } = await import('../../web/src/render/ensembleEdits.js')
const identity = { audioId: 'song-a', onsetKey: 'table-1' }
const editable = [{ eventId: 'a', tMs: 1000, trackId: 'lead' }, { eventId: 'b', tMs: 5100, trackId: 'backing' }, { eventId: 'c', tMs: 6000, trackId: 'lead' }]
const corrections = { identity, sections: [{ startMs: 4800, action: 'swap' }], events: [{ eventId: 'c', trackId: 'lead' }] }
const edited = applyEnsembleEdits({ events: editable, sections: [{ startMs: 0 }, { startMs: 5000 }], identity, edits: corrections })
assert.deepEqual(edited.events.map(e => e.trackId), ['lead', 'lead', 'lead'])
assert.deepEqual(edited.events.map(e => [e.eventId, e.tMs]), editable.map(e => [e.eventId, e.tMs]))
assert.equal(edited.report.sections[0].affected, 2)
assert.deepEqual(editable.map(e => e.trackId), ['lead', 'backing', 'lead'])
const stale = applyEnsembleEdits({ events: editable, sections: [{ startMs: 0 }], identity: { ...identity, onsetKey: 'changed' }, edits: corrections })
assert.equal(stale.report.staleIdentity, true)
assert.deepEqual(stale.events, editable)
const invalid = applyEnsembleEdits({ events: editable, sections: [{ startMs: 0 }], identity, edits: { identity, sections: [{ startMs: 4001, action: 'lead' }], events: [{ eventId: 'missing', trackId: 'lead' }] } })
assert.equal(invalid.report.invalidSections[0].reason, 'unmatched')
assert.equal(invalid.report.invalidEvents.length, 1)
assert.throws(() => applyEnsembleEdits({ events: editable, sections: [{ startMs: 0 }, { startMs: 0 }], identity }), /Duplicate/)
console.log('verify:ensemble edits: identity, anchoring and unchanged times passed')

const { activitySpans } = await import('../../web/src/render/ensembleActivity.js')
assert.deepEqual(activitySpans([...Array(6).fill(0.8), ...Array(18).fill(0.1)]), [{ startMs: 0, endMs: 120 }])
assert.deepEqual(activitySpans([...Array(5).fill(0.8), ...Array(20).fill(0.1)]), [])
assert.deepEqual(activitySpans([...Array(6).fill(0.8), ...Array(17).fill(0.1), 0.5, ...Array(3).fill(0.8)]), [{ startMs: 0, endMs: 540 }])
assert.deepEqual(activitySpans([...Array(10).fill(0), ...Array(6).fill(0.8)], { startMs: 100 }), [{ startMs: 300, endMs: 420 }])
assert.throws(() => activitySpans([NaN]), /Invalid activity score/)
console.log('verify:ensemble activity: hysteresis and boundary checks passed')

import { checkMoonlight, checkShelves } from './ensemble-wall.mjs'
import { scoreFixture, audioFixture, stageFixture, projector } from './ensemble-fixture.mjs'
import { normalizeScore, ensemblePlan } from '../../web/src/render/ensemblePlan.js'
import { ensembleSounds } from '../../web/src/render/ensembleSound.js'
import { ensembleSignature } from '../../web/src/render/layoutCache.js'
import { attach, serialize, R } from '../../public/marble-drop/js/level.js'
import { buildExportReport } from '../../web/src/render/exportReport.js'

async function checkStage(options, seed, expectedOverlap = []) {
  const { lv, ensemble } = await stageFixture(options, seed)
  const plan = { ensemble, balls: lv.ballCount }
  const info = { levelVersion: LEVEL_VERSION, ensemble: lv.ensemble, hits: lv.hits.length,
    balls: lv.ballCount, ballHits: lv.balls.map(b => b.n) }
  assertEnsembleStage(plan, info, LEVEL_VERSION)
  assertEnsembleStage({}, {}, LEVEL_VERSION)
  for (const mismatch of [{ ensemble: null }, { levelVersion: undefined }, { hits: info.hits - 1 },
    { ballHits: info.ballHits.map((n, i) => n + (i === 0 ? 1 : i === 1 ? -1 : 0)) }]) {
    assert.throws(() => assertEnsembleStage(plan, { ...info, ...mismatch }, LEVEL_VERSION), { code: 'ENSEMBLE_MISMATCH' })
  }
  assert.throws(() => assertEnsembleStage(plan, info, LEVEL_VERSION + 1), { code: 'ENSEMBLE_MISMATCH' })
  const locked = (await stageFixture(options, seed, lv.build.version)).lv
  assert.equal(locked.build.locked, true)
  assert.equal(locked.build.used, 1)
  assert.deepEqual(locked.hits, lv.hits)
  const restored = attach(JSON.parse(serialize(lv)))
  const cam = projector(lv)
  assert.equal(lv.penCross, 0)
  checkShelves(lv)
  assert.deepEqual(lv.hits.map(h => [h.eventId, Math.round(h.t * 1000)]), ensemble.events.map(e => [e.eventId, e.tMs]))
  for (const h of lv.hits) {
    const b = lv.balls[h.ball], p = b.sampleAt(h.t)
    assert.equal(b.trackId, ensemble.events[h.id].trackId)
    assert.equal(p.lifeId, h.lifeId)
    assert.ok(Math.hypot(p.x - h.x, p.y - h.y) < 1e-7)
    cam.frame(h.t)
    assert.ok(cam.visible(p.x,p.y,p.z))
    for (const side of [-1,0,1]) {
      const off = (h.off+side)*h.cr
      assert.ok(cam.at(h.x-h.nx*R+h.ny*off,h.y-h.ny*R-h.nx*off).every(n => Math.abs(n) < 1))
    }
  }
  let overlap = 0, both = 0
  for (let i = 0; i < lv.T1 * 120; i++) {
    const t = i / 120, positions = []
    cam.frame(t)
    for (const b of lv.balls) {
      const p = b.sampleAt(t)
      if (!(i % 4)) {
        assert.deepEqual(p, restored.balls[b.id].sampleAt(t))
        assert.deepEqual(p, locked.balls[b.id].sampleAt(t))
      }
      if (!p) continue
      for (const h of lv.hits) if (h.ball !== b.id) {
        // Stronger than just checking the props visible at this instant.
        assert.ok(Math.abs(h.x - p.x) > h.reach + R)
      }
      if (p.phase === 'enter' || p.phase === 'exit') continue
      assert.ok(cam.visible(p.x, p.y, p.z))
      const [x] = cam.at(p.x, p.y, p.z)
      const radius = Math.abs(cam.at(p.x + R, p.y, p.z)[0] - x)
      assert.ok(positions.every(q => Math.abs(q.x - x) > q.radius + radius))
      positions.push({ x, radius })
    }
    if (!(i % 4) && expectedOverlap.some(([a,b]) => t >= a && t < b)) {
      overlap++
      if (positions.length === 2) both++
    }
  }
  if (expectedOverlap.length) assert.ok(overlap && both / overlap >= .95)
  assert.deepEqual(ensembleSounds(ensemble, {}), [])
  assert.equal(ensembleSounds(ensemble, { sound: true }).length, lv.hits.length)
  const rep = buildExportReport({ ensemble: { ...lv.ensemble, sound: true } })
  assert.equal(rep.json.ensemble.events, lv.hits.length)
  assert.ok(rep.markdown.includes('动态合奏') && !/NaN|undefined/.test(rep.markdown))
  console.log({ seed, hits: lv.hits.length, perTrack: lv.balls.map(b => b.n), lives: lv.ensemble.lives, both, overlap, buildMs: lv.build.ms })
  return lv
}

await checkMoonlight()

// A band that never quiets down must not keep a ball on screen. The
// estimated activity is an upper bound only: a voice may ring out for
// ENSEMBLE_SUSTAIN_MS after its last attack, then that instance exits
// and the next attack brings a new instance in. This is the guard for
// the "the second ball hangs in the air" defect.
const phantom = {
  identity: { audioId: 'phantom', onsetKey: 'phantom-1' },
  sections: [{ startMs: 0 }],
  durationMs: 30000,
  settings: {},
  rhythm: {
    version: 2,
    beats: [500, 1000, 1500, 2500, 3500, 4500, 5500, 8000],
    strength: [.5, .5, .5, .5, .5, .5, .5, .5],
    fast: [0, 0, 0, 0, 0, 0, 0, 0],
  },
  analysis: {
    events: [
      { eventId: 'e0', tMs: 500, trackId: 'lead', strength: .7, confidence: .9, roleScores: [.9, .1] },
      { eventId: 'e1', tMs: 1000, trackId: 'backing', strength: .6, confidence: .8, roleScores: [.1, .9] },
      { eventId: 'e2', tMs: 1500, trackId: 'lead', strength: .7, confidence: .9, roleScores: [.9, .1] },
      { eventId: 'e3', tMs: 2500, trackId: 'lead', strength: .7, confidence: .9, roleScores: [.9, .1] },
      { eventId: 'e4', tMs: 3500, trackId: 'lead', strength: .7, confidence: .9, roleScores: [.9, .1] },
      { eventId: 'e5', tMs: 4500, trackId: 'lead', strength: .7, confidence: .9, roleScores: [.9, .1] },
      { eventId: 'e6', tMs: 5500, trackId: 'lead', strength: .7, confidence: .9, roleScores: [.9, .1] },
      { eventId: 'e7', tMs: 8000, trackId: 'backing', strength: .6, confidence: .8, roleScores: [.1, .9] },
    ],
    spans: [[{ startMs: 0, endMs: 30000 }], [{ startMs: 0, endMs: 30000 }]],
    envelope: [[], []],
  },
}
const phantomPlan = ensemblePlan(phantom)
const phantomBacking = phantomPlan.lives.filter(l => l.trackId === 'backing')
assert.equal(phantomBacking.length, 2)
assert.deepEqual(phantomBacking.map(l => [l.lifeId, l.enterMs, l.firstHitMs, l.releaseMs, l.exitMs]),
  [['backing#1', 400, 1000, 3000, 3650], ['backing#2', 7400, 8000, 10000, 10650]])
assert.ok(phantomPlan.tracks.find(t => t.trackId === 'backing').activeSpans
  .every(s => s.endMs - s.startMs <= ENSEMBLE_SUSTAIN_MS))
assert.equal(phantomPlan.lives.filter(l => l.trackId === 'lead').length, 1)
const phantomStage = await stageFixture(phantom, 1)
for (const b of phantomStage.lv.balls) for (const l of b.lives) {
  const times = l.hitIds.map(i => phantomStage.lv.hits[i].t)
  for (let i = 1; i < times.length; i++) {
    assert.ok(times[i] - times[i - 1] < ENSEMBLE_AIR_MS,
      `one ball waited ${(times[i] - times[i - 1]).toFixed(2)}s between two hits`)
  }
  assert.ok(l.end - times.at(-1) <= ENSEMBLE_SUSTAIN_MS / 1000 + .66,
    'a ball stayed on screen after its last hit')
}
console.log('verify:ensemble sustain: estimated activity cannot keep a ball on screen')

// The reported case: the built-in demo. Decode it and make sure the
// second ball never waits in the air between two attacks. Needs ffmpeg,
// so it is skipped where ffmpeg is missing.
const hasFfmpeg = (() => {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true } catch { return false }
})()
const demoAudio = fileURLToPath(new URL('../../public/assets/audio/piano-slow-fast.m4a', import.meta.url))
if (!hasFfmpeg || !existsSync(demoAudio)) {
  console.log('verify:ensemble demo sustain: skipped —', hasFfmpeg ? 'demo audio missing' : 'ffmpeg missing')
} else {
  const demo = audioFixture(demoAudio)
  const demoPlan = ensemblePlan(demo)
  const demoBacking = demoPlan.lives.filter(l => l.trackId === 'backing')
  assert.ok(demoBacking.length >= 2, 'the demo backing voice must leave and come back')
  assert.equal(demoPlan.events.length, 52)
  for (const l of demoPlan.lives) {
    assert.ok(l.releaseMs - l.lastHitMs <= ENSEMBLE_SUSTAIN_MS,
      `${l.lifeId} stayed on screen ${l.releaseMs - l.lastHitMs}ms after its last hit`)
  }
  const demoStage = await stageFixture(demo, 1)
  assert.equal(demoStage.lv.hits.length, 52)
  for (const b of demoStage.lv.balls) for (const l of b.lives) {
    const times = l.hitIds.map(i => demoStage.lv.hits[i].t)
    for (let i = 1; i < times.length; i++) {
      assert.ok(times[i] - times[i - 1] < ENSEMBLE_AIR_MS,
        `${b.trackId} waited ${(times[i] - times[i - 1]).toFixed(2)}s between two hits`)
    }
    assert.ok(l.end - times.at(-1) <= ENSEMBLE_SUSTAIN_MS / 1000 + .66,
      `${b.trackId} stayed on screen after its last hit`)
  }
  console.log('verify:ensemble demo sustain:',
    demoPlan.lives.map(l => `${l.lifeId}[${l.enterMs},${l.releaseMs}]`).join(' '))
}

const scene = await checkStage(scoreFixture(), 1, [[2,4],[8,10]])
assert.equal(scene.balls[1].lives.length, 2)
for (let ms = 4650; ms < 7400; ms += 5) assert.equal(scene.balls[1].sampleAt(ms / 1000), null)
assert.equal(scene.balls[1].sampleAt(8).lifeId, 'backing#2')
assert.equal(scene.groupAt(8).hitIds.length, 2)
assert.equal(scene.cup.ball, 0)
const chord = ['backing','lead','lead','harmony','drums'].map((trackId, i) => ({ tMs: 2000, trackId, eventId: String(i) }))
chord.push({ tMs: 2030, trackId: 'backing', eventId: 'last' })
assert.equal(normalizeScore(chord, 10000).length, 5)
assert.throws(() => normalizeScore([...chord,chord[0]], 10000))
assert.throws(() => normalizeScore([{ trackId: 'unknown', tMs: 1 }], 10000))
const four = await checkStage(scoreFixture(chord), 2)
assert.equal(four.groupAt(2).hitIds.length, 4)
assert.equal(four.hits.at(-1).t, 2.03)
assert.equal(four.cup.ball, 1)
assert.ok(four.balls.every(b => b.sampleAt(5) === null))

// A long sustain must move relative to the lens, even if the other
// voice takes dozens of steps down the wall. It must not add a strike.
const sustain = await checkStage(scoreFixture([
  ...Array.from({length: 40}, (_,i)=>({trackId:'lead',tMs:i*240,endMs:(i+1)*240})),
  {trackId:'backing',tMs:0,endMs:9000}, {trackId:'backing',tMs:9000,endMs:10000},
]), 3)
const bass = sustain.balls[1]
assert.equal(bass.n,2)
const height = t => bass.sampleAt(t).y-sustain.camAt(t)[1]
assert.ok(height(4.5)>Math.max(height(1),height(8))+.5)

const mock = { identity, sections: [{startMs:0}], settings: {}, durationMs: 6500,
  analysis: { events: editable.map(e => ({ ...e, confidence: .5, strength: .8 })), spans: [[],[]], envelope: [[],[]] } }
const original = ensemblePlan(mock)
const dual = ensemblePlan({ ...mock, settings: { edits: { identity, dual: ['a'] } } })
assert.equal(dual.events.length, original.events.length + 1)
assert.notEqual(ensembleSignature(dual), ensembleSignature(original))
assert.equal(ensemblePlan({ ...mock, settings: { edits: { identity: {}, dual: ['a'] } } }).events.length, original.events.length)
if (process.env.ENSEMBLE_HX) {
  const hx = audioFixture(process.env.ENSEMBLE_HX)
  const parts = hx.analysis.events.filter(e => e.tMs >= 6000 && e.tMs < 16000)
  assert.equal(new Set(parts.map(e => e.trackId)).size, 2)
  assert.equal(hx.analysis.events.length, 236)
  for (let seed = 1; seed <= 5; seed++) await checkStage(hx, seed)
}
console.log('verify:ensemble production engine, projection, 120Hz clearance, exact groups, lock and sound checks passed')

// Independent, non-musical signal fixtures exercise the worker algorithm
// without requiring a desktop audio file.
const { analyzeEnsemble } = await import('../../web/src/render/analyzeEnsemble.js')
const sr = 16000
const samples = Float32Array.from({ length: sr * 5 }, (_, i) => {
  const t = i / sr
  return (t < 2 || t >= 4 ? .6 * Math.sin(t * 2 * Math.PI * 440) : 0)
    + (t > 1 && t < 1.02 ? .014 * Math.sin(t * 2 * Math.PI * 90) : 0)
})
const pureGrid = [.1,.6,1,1.5,4,4.5].map(t => ({t,s:.7}))
const pure = analyzeEnsemble(samples, sr, pureGrid)
assert.equal(new Set(pure.events.map(e => e.trackId)).size, 1)
assert.equal(pure.spans[0].length, 2)
assert.throws(() => analyzeEnsemble(new Float32Array(sr), sr, pureGrid))
const longEvents = Array.from({ length:312 }, (_,i) => ({
  trackId:i%3 ? 'lead' : 'backing', tMs: 150+i*570, endMs: 150+(i+1)*570,
}))
const long = await stageFixture({ ...scoreFixture(longEvents), durationMs: 180000 })
assert.equal(long.lv.build.tries,6)
assert.equal(long.lv.hits.length,312)
assert.ok(long.lv.build.used <= 6 && !long.lv.violations)
console.log('312-event budget', long.lv.build)

const { evaluateReviews } = await import('./ensemble-review.mjs')
const syntheticReview = { onsetKey: 'synthetic', events: { e0:'lead', e1:'backing' },
  lead:[[0,10000]], backing:[[2000,4000],[8000,10000]], uncertain:[], transition:[] }
const reviewOptions = { ...scoreFixture(), audioKey:'synthetic-audio', analysis: { events: ensemblePlan(scoreFixture()).events } }
const review = evaluateReviews(reviewOptions, scene, syntheticReview, { ...syntheticReview, events: { e0:'lead',e1:'lead' } })
assert.equal(review.agreed,1)
assert.equal(review.both,120)
assert.equal(review.visibility,1)
assert.equal(review.meanF1,1)
assert.throws(() => evaluateReviews(reviewOptions,scene,syntheticReview,{ ...syntheticReview,onsetKey:'wrong' }))
console.log('independent review denominators and disagreement exclusion passed')

// The framing is independent of sampling history, including long gaps and
// the 600 ms anticipation. The pre-pan is complete before the new attack.
assert.ok(scene.framingAt(5.8).distance < scene.framingAt(2).distance)
assert.ok(Math.abs(scene.framingAt(5.8).x) > .5)
assert.equal(scene.framingAt(7.4).x, 0)
assert.ok(four.framingAt(2).distance > 1 && four.framingAt(2).punchScale < 1)
for (const lv of [scene, four]) {
  const restored = attach(JSON.parse(serialize(lv)))
  for (let i = -120; i <= 1200; i++) {
    const t = i / 120, f = lv.framingAt(t), prev = lv.framingAt(t - 1/120)
    assert.deepEqual(restored.framingAt(t), f)
    assert.deepEqual(lv.camAt(t), [f.x, f.y])
    assert.ok(f.distance >= .91 && f.distance <= 1.141)
    assert.ok(Math.abs(f.x - prev.x) < .06 && Math.abs(f.distance - prev.distance) < .025)
  }
}
const { validEnsembleAnalysis } = await import('../../web/src/render/ensembleClient.js')
assert.equal(validEnsembleAnalysis(pure, pureGrid), true)
for (const alter of [
  a => delete a.events[0].strength, a => a.events[0].roleScores[1] = -1,
  a => a.events[0].sourceIndex++, a => a.envelope[0][0] = 110,
  a => a.spans[0][0].endMs = 0, a => a.envelope[1] = [],
]) {
  const corrupt = structuredClone(pure)
  alter(corrupt)
  assert.equal(validEnsembleAnalysis(corrupt, pureGrid), false)
}
const { exportVideo, EXPORT_CANCELLED } = await import('../../web/src/render/exporter.js')
await assert.rejects(exportVideo({signal:AbortSignal.abort()}), err => err.code === EXPORT_CANCELLED)
console.log('adaptive framing, analysis cache integrity and early export cancellation passed')

// A delayed PUT must not overwrite a later gain adjustment, and a failed
// snapshot must never displace a newer one waiting for its debounce.
const { dropSaveQueue } = await import('../../web/src/render/dropSave.js')
{
  const calls = [], states = []
  const config = { ensemble: { enabled: true, gains: { lead: .5 } } }
  let release, fail = false
  const first = new Promise(resolve => { release = resolve })
  const q = dropSaveQueue(async patch => {
    calls.push(patch)
    if (calls.length === 1) await first
    if (fail) throw Error('offline')
  }, state => states.push(state))
  q.schedule(() => config)
  const one = q.flush()
  await Promise.resolve()
  config.ensemble.gains.lead = .7
  q.schedule(() => config)
  config.ensemble.gains.lead = .8
  q.schedule(() => config)
  const two = q.flush()
  const duration = q.write({ exportDurationMs: 12345 })
  await Promise.resolve()
  assert.equal(calls.length,1)
  assert.equal(calls[0].drop.ensemble.gains.lead,.5)
  release()
  await Promise.all([one,two,duration])
  assert.equal(calls.length,3)
  assert.equal(calls[1].drop.ensemble.gains.lead,.8)
  assert.equal(calls[2].exportDurationMs,12345)
  assert.equal(states.filter(s => s === 'saved').length,1)
  fail = true
  q.schedule(() => config)
  const stale = q.flush()
  q.schedule(() => config)
  await stale
  assert.equal(states.at(-1),'pending')
  await q.flush()
  assert.equal(states.at(-1),'failed')
  fail = false
  await q.flush()
  assert.equal(states.at(-1),'saved')
  assert.deepEqual(calls.at(-1),{stage:'drop',drop:config})
}
console.log('drop save ordering, coalescing, failure and retry passed')

// Device output settings must not choose the FFT sample rate.
const { decodeEnsembleAudio } = await import('../../web/src/render/ensembleClient.js')
const buffer = new ArrayBuffer(16)
assert.equal(await decodeEnsembleAudio(buffer, class {
  constructor(...args) { assert.deepEqual(args, [1, 1, 44100]) }
  async decodeAudioData(data) { assert.equal(data, buffer); return 44100 }
}), 44100)
assert.throws(()=>decodeEnsembleAudio(buffer,null), /离线音频/)
assert.equal(validEnsembleAnalysis({...pure,version:2},pureGrid),false)

// Exercise the real sticker manifest and wall lyric placement, including
// sustained, short, and two-line phrases. Test entire sticker envelopes.
const { readFileSync } = await import('node:fs')
const { themes } = JSON.parse(readFileSync(new URL('../../public/marble-drop/icons/index.json',import.meta.url)))
const { DROP_STYLES } = await import('../../web/src/render/mdPlan.js')
const lines = ['一颗星落在手心','风来了','风又走了','长长的回声沿着山间小路飘向远方'].map((text,i)=>({
  text, startMs:[800,3100,3700,5400][i],
}))
async function checkDecorations({key,theme},lines,seed) {
  const decorated = { ...scoreFixture(), title:'星夜', artist:'测试', lines,
    style:key, manifest:{[theme]:themes[theme].icons} }
  const {lv} = await stageFixture(decorated,seed)
  assert.ok(lv.stickers.length)
  for (const s of lv.stickers) for (const h of lv.hits) {
    // 原版风味定稿：贴纸不再为整条球道让位，按真实障碍圆间距避让（decorate clearAt 口径）
    const clear = Math.hypot(s.x - h.cx, s.y - h.cy) - h.cr
    assert.ok(clear >= 0.42 - 1e-6, `贴纸压到原版道具：clear=${clear.toFixed(3)}`)
  }
  const labels = lv.decals.filter(d=>d.kind==='lyric')
  assert.equal(labels.map(d=>d.text).join(''),lines.map(l=>l.text).join(''))
  assert.ok(labels.every(d=>d.tEnd>d.t))
  const cam = projector(lv)
  for(let f=0;f<300;f++){
    const t=f/30
    cam.frame(t)
    const {x,y} = lv.framingAt(t)
    const visible = labels.filter(d=>d.t<=t && t<d.tEnd)
    assert.ok(visible.length<=2)
    if(visible.length===2) assert.ok(Math.abs(visible[0].dy-visible[1].dy)>visible[0].hh+visible[1].hh)
    for(const d of visible) {
      for(const dx of [-d.hw,d.hw]) for(const dy of [-d.hh,d.hh]) {
        const [u,v]=cam.at(x+dx,y+d.dy+dy,1.12)
        assert.ok(Math.abs(u)<1 && v>-.6 && v<.84,'歌词越过上下安全区')
        for(const b of lv.balls){
          const p=b.sampleAt(t)
          if(p && p.phase!=='exit') assert.ok(cam.at(p.x,p.y-R,p.z)[1]>v)
        }
      }
    }
  }
  return lv.hits.map(h=>[h.t,lv.balls[h.ball].trackId,h.lifeId,h.eventId])
}
const styles=DROP_STYLES.filter(s=>s.key!=='auto')
const denseLines=lines.map((l,i)=>i===1 ? {...l,text:'沿着小路穿过松林看见远处的灯火一点点亮起'} : l)
assert.equal(denseLines[1].text.length,20)
for (const seed of [1,2,3,4,5]) {
  const hits=await checkDecorations(styles.find(s=>s.key==='cosmic'),lines,seed)
  for (const style of styles) {
    const actual=await checkDecorations(style,denseLines,seed)
    assert.deepEqual(actual,hits,style.key+' 画风或长句改变了合奏起音')
  }
}
console.log('Fixed 44.1 kHz decode, rotating sticker bounds and wall captions passed:',styles.length,'styles × 5 seeds')

// Label and scoring regressions use only the synthetic timeline.
const { reviewSheet, validateSheet, mergeRange } = await import('./ensemble-labels.js')
const gold=reviewSheet(reviewOptions,'A')
assert.deepEqual(gold.events,{})
gold.events=Object.fromEntries(reviewOptions.analysis.events.map(e=>[e.eventId,e.trackId]))
Object.assign(gold,{lead:syntheticReview.lead,backing:syntheticReview.backing,intervalsReviewed:true})
const second={...gold, reviewer:'B'}
const scored=other=>evaluateReviews(reviewOptions,scene,gold,other)
assert.equal(scored(second).status,'met')
assert.equal(scored({...second,reviewer:'A'}).status,'incomplete')
assert.equal(scored({...second,reviewer:' A '}).status,'incomplete')
assert.equal(scored({...second,reviewer:12}).status,'incomplete')
assert.equal(scored({...second,schema:undefined,audioKey:undefined}).status,'incomplete')
assert.throws(()=>scored({...second,audioKey:undefined}),/音频/)
assert.throws(()=>validateSheet({...gold,schema:undefined},gold),/版本/)
assert.throws(()=>validateSheet({...gold,durationMs:undefined},gold),/时长/)
assert.throws(()=>validateSheet({...gold,intervalsReviewed:'false'},gold),/区间/)
assert.equal(scored({...second,intervalsReviewed:false}).status,'incomplete')
assert.equal(scored({...second,events:{e0:'lead'}}).status,'incomplete')
assert.equal(scored({...second,events:{e0:'lead'}}).unreviewed.length,30)
assert.equal(scored({...second,events:{...second.events,e0:'?'}}).uncertain.length,1)
assert.equal(scored({...second,events:{...second.events,e0:'backing'}}).disagree.length,1)
assert.equal(scored({...second,transition:[[0,10000]]}).status,'incomplete')
assert.equal(scored({...second,transition:[[2000,3000]]}).both,90)
const reversed=structuredClone(reviewOptions)
for (const e of reversed.analysis.events) e.trackId=e.trackId==='lead'?'backing':'lead'
const incorrect=evaluateReviews(reversed,scene,gold,second)
assert.equal(incorrect.status,'below-target')
assert.equal(incorrect.errors.length,31)
assert.deepEqual(incorrect.missed,['accuracy'])
assert.throws(()=>validateSheet(gold,second),/席位/)
assert.throws(()=>validateSheet({...gold,times:{...gold.times,e0:1}},gold),/时间表/)
assert.throws(()=>validateSheet({...gold,backing:[[1,10001]]},gold),/区间/)
assert.throws(()=>validateSheet(gold,{...gold,audioKey:'other'}),/音频/)
assert.deepEqual(mergeRange([[100,500],[600,800]],450,600),[[100,800]])
console.log('Blind review: completeness, seat isolation, timeline binding and negative controls passed')

const { pairWindow, measureFrames }=await import('./ensemble-measure.js')
assert.equal(pairWindow(scene.balls),null)
const overlap=pairWindow([{lives:[{first:1,release:44}]},{lives:[{first:2,release:3},{first:5,release:43}]}])
assert.deepEqual(overlap,{start:5,end:43})
for (const hz of [20,30,60]) {
  const run=measureFrames(overlap)
  for(let i=0;i<=hz*30;i++){
    run.record(i*1000/hz,6+i/hz,i===1?123:100)
    run.record(i*1000/hz,6+i/hz,100)
  }
  assert.ok(run.finished())
  const r=run.summary()
  assert.equal(r.fps,hz)
  assert.equal(r.meetsFps,hz>=30)
  assert.equal(r.heapBytes.peak,123)
  run.invalidate('页面进入后台')
  assert.equal(run.summary().valid,false)
}
const jump=measureFrames(overlap)
jump.record(0,6);jump.record(15,16)
assert.equal(jump.summary().valid,false)
assert.equal(jump.summary().heapBytes.peak,null)
console.log('Double-ball 30s probe: overlap, threshold, background, repeat and seek controls passed')

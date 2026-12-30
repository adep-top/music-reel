import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { PerspectiveCamera, Vector3 } from 'three'
import { analyzeRhythm } from '../../web/src/render/marbleRun.js'
import { analyzeEnsemble } from '../../web/src/render/analyzeEnsemble.js'
import { ensembleBeats, ensembleIdentity, ensemblePlan } from '../../web/src/render/ensemblePlan.js'
import { buildDropData, toDropBeats } from '../../web/src/render/mdPlan.js'
import { buildLevel, R, ZB } from '../../public/marble-drop/js/level.js'

export const sceneScore = [
  ...Array.from({ length: 25 }, (_, i) => ({ trackId: 'lead', tMs: i * 400, endMs: (i + 1) * 400 })),
  ...[2000, 2800, 3600, 8000, 8800, 9600].map(tMs => ({ trackId: 'backing', tMs, endMs: Math.min(tMs + 800, tMs < 8000 ? 4000 : 10000) })),
]
export const fixtureIdentity = { audioId: 'fixture', onsetKey: 'synthetic' }
export function scoreFixture(score = sceneScore) {
  return { durationMs: 10000, identity: fixtureIdentity, settings: { input: 'score', identity: fixtureIdentity, score } }
}
export function audioFixture(file, { peaks = 0 } = {}) {
  const audioKey = createHash('sha256').update(readFileSync(file)).digest('hex')
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '44100', '-f', 'f32le', '-'], { maxBuffer: 128 << 20 })
  const pcm = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4)
  const durationMs = Math.round(pcm.length / 44.1)
  const rhythm = analyzeRhythm(pcm, 44100)
  const beats = ensembleBeats(toDropBeats(rhythm, durationMs), rhythm)
  const identity = ensembleIdentity({ id: 'local' }, beats)
  const start = performance.now()
  const analysis = analyzeEnsemble(pcm, 44100, beats.grid)
  console.error('Worker algorithm (Node, ms)', Math.round(performance.now() - start))
  const waveform = peaks ? Array.from({length:peaks},(_,i)=>{
    let max=0
    for (let j=Math.floor(i*pcm.length/peaks);j<Math.floor((i+1)*pcm.length/peaks);j++)
      max=Math.max(max,Math.abs(pcm[j]))
    return Math.min(255,Math.round(255*Math.sqrt(max)))
  }) : undefined
  return { durationMs, rhythm, analysis, identity, waveform, audioKey, settings: {}, sections: [{ startMs: 0 }] }
}
export async function stageFixture(options, seed = 1, lockVersion) {
  const ensemble = ensemblePlan(options)
  const d = buildDropData({ ...options, ensemble, seed })
  if (lockVersion != null) d.plan.lockVersion = lockVersion
  const lv = await buildLevel(d.plan, d.beats, options.manifest || null, d.lyrics, d.pics)
  return { lv, ensemble }
}

// Same wall, view, recoil and lens as Stage.render(), default 9:16 camera.
// Project a cube enclosing the entire ball rather than testing its centre.
export function projector(lv) {
  const cam = new PerspectiveCamera(30, 9/16, 1, 120), v = new Vector3()
  const at = (x, y, z = ZB) => {
    v.set(x, y, z).project(cam)
    return [v.x, v.y]
  }
  function frame(t) {
    const { x, y: cy, distance, punchScale } = lv.framingAt(t), y = cy - .9, c = lv.meta.camera
    const yaw = c.yaw * Math.sin(.23 * t + .4)
    const pitch = c.pitch + c.pitchSway * Math.sin(.15 * t + 1.3)
    const roll = c.roll * Math.sin(.19 * t + 2.2)
    const group = lv.groupAt(t)
    const punch = group ? c.punch * group.acc * Math.exp(-(t - group.tMs / 1000) / .11) : 0
    const dist = 6.7 / cam.aspect / (2 * Math.tan(Math.PI / 12)) * (1 - punch * punchScale) * distance
    cam.position.set(x + dist * Math.sin(yaw) * Math.cos(pitch), y + dist * Math.sin(pitch), .5 + dist * Math.cos(yaw) * Math.cos(pitch))
    cam.up.set(Math.sin(roll), Math.cos(roll), 0)
    cam.lookAt(x, y, .5)
    cam.updateMatrixWorld()
  }
  function visible(x,y,z=ZB) {
    for (const dx of [-R,R]) for (const dy of [-R,R]) for (const dz of [-R,R])
      if (at(x+dx,y+dy,z+dz).some(n => !(Math.abs(n) <= 1))) return false
    return true
  }
  return { frame, at, visible }
}

// The product's built-in paper wall, with its own grid and sticker pack.
export async function moonlightFixture() {
  const { DEMO_DURATION_MS:durationMs, DEMO_RHYTHM:rhythm, DEMO_TITLE:title, DEMO_LYRICS:lines } = await import('../../web/src/demo.js')
  const { themes } = JSON.parse(readFileSync(new URL('../../public/marble-drop/icons/index.json',import.meta.url)))
  const beats = ensembleBeats(toDropBeats(rhythm,durationMs),rhythm)
  return { title, durationMs, rhythm, lines, beats, identity:ensembleIdentity({id:'moonlight'},beats),
    manifest:{night:themes.night.icons.map(i=>({...i,file:'icons/'+i.file}))}, settings:{relay:true} }
}

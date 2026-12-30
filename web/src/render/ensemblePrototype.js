/** Experimental, deterministic 2D staging model for manually annotated events.
 * Coordinates are illustrative wall units, not the production physics engine.
 * No audio analysis or automatic event assignment is performed here.
 */
import { buildEnsembleLives } from './ensembleLives.js'

const clamp01 = n => Math.max(0, Math.min(1, n))
const smooth = n => { const x = clamp01(n); return x * x * (3 - 2 * x) }

/** Precompute separate tracks and lives without joining trajectories across silence. */
export function buildEnsemblePrototype(tracks, events) {
  if (tracks.length > 2) throw new RangeError('Prototype supports at most two tracks')
  const lives = buildEnsembleLives(tracks, events)
  const trackIndex = new Map(tracks.map((t, i) => [t.trackId, i]))
  const eventById = new Map(events.map(e => [e.eventId, e]))
  const stages = lives.map(life => ({
    ...life,
    lane: trackIndex.get(life.trackId) === 0 ? -1 : 1,
    hits: life.eventIds.map(id => eventById.get(id)).sort((a, b) => a.tMs - b.tMs || (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0)),
  }))
  return { lives: stages }
}

// One shared downward reference height makes the two roles readable in one frame.
const wallY = tMs => -tMs / 2000

/** Pure time lookup. A new life starts with its own phase and no inherited spin. */
export function sampleEnsemblePrototype(stage, tMs) {
  if (!Number.isFinite(tMs)) throw new TypeError('Invalid query time')
  const balls = []
  for (const life of stage.lives) {
    if (tMs < life.enterMs || tMs >= life.exitMs) continue
    let x = life.lane * 1.1
    let y = wallY(tMs)
    let phase = 'active'
    let spin = 0
    if (tMs < life.firstHitMs) {
      phase = 'enter'
      const u = clamp01((tMs - life.enterMs) / (life.firstHitMs - life.enterMs))
      y += 2 * (1 - u) * (1 - u)
    } else if (tMs >= life.releaseMs) {
      phase = 'exit'
      const u = clamp01((tMs - life.releaseMs) / (life.exitMs - life.releaseMs))
      y -= 4 * u * u
    } else {
      // Adjacent hits are interpolated only inside this life. This visual arc is
      // not a new hit and does not claim physical collision or obstacle clearance.
      let i = 0
      while (i + 1 < life.hits.length && life.hits[i + 1].tMs <= tMs) i++
      const a = life.hits[i], b = life.hits[i + 1]
      if (b && b.tMs > a.tMs) {
        const u = clamp01((tMs - a.tMs) / (b.tMs - a.tMs))
        const ax = life.lane * 1.1 + (i % 2 ? 0.2 : -0.2)
        const bx = life.lane * 1.1 + ((i + 1) % 2 ? 0.2 : -0.2)
        x = ax + (bx - ax) * smooth(u)
        y += Math.min(0.45, (b.tMs - a.tMs) / 2000) * 4 * u * (1 - u)
        spin = i * 0.4 + u * 0.4
      } else {
        x = life.lane * 1.1 + (i % 2 ? 0.2 : -0.2)
        spin = i * 0.4
      }
    }
    balls.push({ lifeId: life.lifeId, trackId: life.trackId, phase, x, y, spin })
  }
  // Exit balls do not steer the camera. When all roles rest, the next anchor
  // is on the same reference wall, so seeking needs no previous-frame state.
  const targets = balls.filter(b => b.phase !== 'exit')
  const camera = { x: targets.length ? (Math.min(...targets.map(b => b.x)) + Math.max(...targets.map(b => b.x))) / 2 : 0, y: wallY(tMs) }
  return { balls, camera }
}

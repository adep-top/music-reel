/** Deterministic life schedule for manually assigned, real onset events.
 * Times are integer milliseconds on the audio timeline; spans are [startMs, endMs).
 * This module does not infer voices or alter onset times.
 */
export const ENSEMBLE_VERSION = 3

// One exit plus one entry plus an empty screen between them. A voice that
// pauses for at least this long is played by two instances, not one.
export const ENSEMBLE_ENTER_MS = 600
export const ENSEMBLE_EXIT_MS = 650
export const ENSEMBLE_EMPTY_MS = 500
export const ENSEMBLE_AIR_MS = ENSEMBLE_ENTER_MS + ENSEMBLE_EXIT_MS + ENSEMBLE_EMPTY_MS
// How long a voice may ring out on screen after its last attack. The
// estimate must never keep a ball alive longer than this on its own.
export const ENSEMBLE_SUSTAIN_MS = 2000

export function buildEnsembleLives(tracks, events, options = {}) {
  const enterDuration = options.enterMs ?? ENSEMBLE_ENTER_MS
  const exitDuration = options.exitMs ?? ENSEMBLE_EXIT_MS
  const emptyDuration = options.emptyMs ?? ENSEMBLE_EMPTY_MS
  for (const value of [enterDuration, exitDuration, emptyDuration]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new TypeError('Invalid life duration')
  }
  if (!Array.isArray(tracks) || !Array.isArray(events)) throw new TypeError('Expected tracks and events')
  const ids = new Set()
  const trackIds = new Set()
  for (const track of tracks) {
    if (!track || typeof track.trackId !== 'string' || !track.trackId || trackIds.has(track.trackId)) throw new TypeError('Invalid track ID')
    trackIds.add(track.trackId)
    if (!Array.isArray(track.activeSpans)) throw new TypeError('Missing activity spans')
    let end = -Infinity
    for (const span of track.activeSpans) {
      if (!Number.isSafeInteger(span.startMs) || !Number.isSafeInteger(span.endMs) || span.startMs < 0 || span.endMs <= span.startMs || span.startMs < end) throw new TypeError('Invalid activity span')
      end = span.endMs
    }
  }
  for (const event of events) {
    if (!event || typeof event.eventId !== 'string' || !event.eventId || ids.has(event.eventId) || !trackIds.has(event.trackId) || !Number.isSafeInteger(event.tMs) || event.tMs < 0) throw new TypeError('Invalid event')
    ids.add(event.eventId)
  }
  const lives = []
  for (const track of tracks) {
    const own = events.filter(e => e.trackId === track.trackId).slice().sort((a, b) => a.tMs - b.tMs || (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0))
    let current = null
    for (const event of own) {
      const span = track.activeSpans.find(s => s.startMs <= event.tMs && event.tMs < s.endMs)
      if (!span) throw new RangeError(`Event ${event.eventId} outside activity spans`)
      if (current && event.tMs - current.releaseMs >= enterDuration + exitDuration + emptyDuration) {
        lives.push(current)
        current = null
      }
      if (!current) {
        current = { trackId: track.trackId, firstHitMs: event.tMs, lastHitMs: event.tMs, enterMs: event.tMs - enterDuration, releaseMs: span.endMs, eventIds: [] }
      }
      current.lastHitMs = event.tMs
      current.releaseMs = Math.max(current.releaseMs, span.endMs)
      current.eventIds.push(event.eventId)
    }
    if (current) lives.push(current)
  }
  const counts = new Map()
  return lives.map(life => {
    const number = (counts.get(life.trackId) || 0) + 1
    counts.set(life.trackId, number)
    return { ...life, lifeId: `${life.trackId}#${number}`, exitMs: life.releaseMs + exitDuration }
  })
}

/** Query is stateless: seeking and sequential playback produce the same result. */
export function ensembleLifeAt(lives, tMs) {
  if (!Number.isFinite(tMs)) throw new TypeError('Invalid query time')
  return lives.filter(life => life.enterMs <= tMs && tMs < life.exitMs).map(life => ({
    lifeId: life.lifeId,
    trackId: life.trackId,
    phase: tMs < life.firstHitMs ? 'enter' : tMs < life.releaseMs ? 'active' : 'exit',
  }))
}

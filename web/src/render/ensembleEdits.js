/** Manual corrections to an estimated two-role assignment. Never changes time.
 * Callers must supply identifiers tied to the audio and exact onset table.
 */
export const ENSEMBLE_ANCHOR_TOLERANCE_MS = 4000
const ROLES = new Set(['lead', 'backing'])

function sameIdentity(a, b) {
  return !!a && !!b && typeof a.audioId === 'string' && !!a.audioId &&
    typeof a.onsetKey === 'string' && !!a.onsetKey &&
    a.audioId === b.audioId && a.onsetKey === b.onsetKey
}

/** Apply section overrides by nearest start time, then individual overrides.
 * A stale identity or missing event is reported rather than silently reused.
 * Segment ranges are [start, next start); ties choose the earlier start.
 */
export function applyEnsembleEdits({ events, sections, identity, edits = {} }) {
  if (!Array.isArray(events) || !Array.isArray(sections)) throw new TypeError('Expected events and sections')
  if (!sameIdentity(identity, identity)) throw new TypeError('Missing audio or onset identity')
  const ids = new Set()
  for (const event of events) {
    if (!event || typeof event.eventId !== 'string' || !event.eventId || ids.has(event.eventId) || !Number.isSafeInteger(event.tMs) || event.tMs < 0 || !ROLES.has(event.trackId)) throw new TypeError('Invalid event')
    ids.add(event.eventId)
  }
  const sorted = sections.map(section => {
    if (!Number.isSafeInteger(section.startMs) || section.startMs < 0) throw new TypeError('Invalid section')
    return section.startMs
  }).sort((a, b) => a - b)
  if (sorted.some((start, i) => i > 0 && start === sorted[i - 1])) throw new TypeError('Duplicate section start')
  const result = events.map(e => ({ ...e }))
  const report = { staleIdentity: false, invalidSections: [], invalidEvents: [], sections: [] }
  const sectionEdits = Array.isArray(edits.sections) ? edits.sections : []
  const eventEdits = Array.isArray(edits.events) ? edits.events : []
  if ((sectionEdits.length || eventEdits.length || edits.dual?.length) && !sameIdentity(identity, edits.identity)) {
    report.staleIdentity = true
    return { events: result, report }
  }
  // One edit per matched section; duplicates are ambiguous and rejected.
  const claimed = new Set()
  for (const edit of sectionEdits) {
    if (!edit || !Number.isSafeInteger(edit.startMs) || !['swap', 'lead', 'backing'].includes(edit.action)) {
      report.invalidSections.push({ edit, reason: 'invalid' }); continue
    }
    let index = -1, distance = Infinity
    for (let i = 0; i < sorted.length; i++) {
      const d = Math.abs(sorted[i] - edit.startMs)
      if (d < distance) { index = i; distance = d }
    }
    if (index < 0 || distance > ENSEMBLE_ANCHOR_TOLERANCE_MS) {
      report.invalidSections.push({ edit, reason: 'unmatched' }); continue
    }
    if (claimed.has(index)) { report.invalidSections.push({ edit, reason: 'duplicate' }); continue }
    claimed.add(index)
    const start = sorted[index], end = sorted[index + 1] ?? Infinity
    let affected = 0
    for (const event of result) if (event.tMs >= start && event.tMs < end) {
      event.trackId = edit.action === 'swap' ? (event.trackId === 'lead' ? 'backing' : 'lead') : edit.action
      affected++
    }
    report.sections.push({ anchorMs: edit.startMs, matchedStartMs: start, affected })
  }
  for (const id of edits.dual || []) if (!ids.has(id)) report.invalidEvents.push({ eventId: id })
  const claimedEvents = new Set()
  for (const edit of eventEdits) {
    if (!edit || typeof edit.eventId !== 'string' || !ROLES.has(edit.trackId) || !ids.has(edit.eventId) || claimedEvents.has(edit.eventId)) {
      report.invalidEvents.push(edit); continue
    }
    claimedEvents.add(edit.eventId)
    result.find(event => event.eventId === edit.eventId).trackId = edit.trackId
  }
  return { events: result, report }
}

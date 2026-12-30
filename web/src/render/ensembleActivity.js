/** Turn an independently estimated activity score into half-open intervals.
 * Scores are sampled at fixed, integer millisecond intervals. This function
 * applies hysteresis only; it does not infer a voice or separate instruments.
 */
export function activitySpans(scores, { stepMs = 20, startMs = 0, high = 0.65, low = 0.30, attackMs = 120, releaseMs = 350 } = {}) {
  if (!scores || typeof scores.length !== 'number' || !Number.isSafeInteger(stepMs) || stepMs <= 0 || !Number.isSafeInteger(startMs) || startMs < 0 || !Number.isFinite(high) || !Number.isFinite(low) || low < 0 || high > 1 || low >= high || !Number.isSafeInteger(attackMs) || attackMs <= 0 || !Number.isSafeInteger(releaseMs) || releaseMs <= 0) throw new TypeError('Invalid activity parameters')
  const spans = []
  let active = false, candidate = -1, start = -1
  for (let i = 0; i < scores.length; i++) {
    const value = scores[i]
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new TypeError('Invalid activity score')
    if (!active) {
      if (value > high) {
        if (candidate < 0) candidate = i
        if ((i - candidate + 1) * stepMs >= attackMs) { active = true; start = candidate; candidate = -1 }
      } else candidate = -1
    } else if (value < low) {
      if (candidate < 0) candidate = i
      if ((i - candidate + 1) * stepMs >= releaseMs) {
        spans.push({ startMs: startMs + start * stepMs, endMs: startMs + candidate * stepMs })
        active = false; start = -1; candidate = -1
      }
    } else candidate = -1
  }
  if (active) spans.push({ startMs: startMs + start * stepMs, endMs: startMs + scores.length * stepMs })
  return spans
}

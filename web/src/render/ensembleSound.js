// Times are always relative to the original audio. Only the exporter adds
// the single pre-roll offset when placing a note in its output buffer.
export function ensembleSounds(plan, settings) {
  if (!plan || !settings.sound) return []
  return plan.events.map(e => ({
    tMs: e.tMs, eventId: e.eventId, trackId: e.trackId,
    gain: Math.max(0, Math.min(1, settings.gains?.[e.trackId] ?? .55)) * e.strength,
  })).filter(e => e.gain > 0)
}

export function strikeBus(ctx) {
  const bus = ctx.createDynamicsCompressor()
  bus.threshold.value = -18
  bus.ratio.value = 16
  bus.attack.value = .001
  bus.release.value = .09
  bus.connect(ctx.destination)
  return bus
}

export function strike(ctx, bus, note, at) {
  const tone = ctx.createOscillator(), amp = ctx.createGain()
  const freq = { lead: 1320, backing: 440, harmony: 880, drums: 165 }[note.trackId]
  tone.frequency.setValueAtTime(freq, at)
  tone.frequency.exponentialRampToValueAtTime(freq * .96, at + .09)
  amp.gain.setValueAtTime(0, at)
  amp.gain.linearRampToValueAtTime(.093 * note.gain, at + .002)
  amp.gain.exponentialRampToValueAtTime(.00001, at + .15)
  tone.connect(amp).connect(bus)
  tone.start(at)
  tone.stop(at + .16)
}

// One short look-ahead queue per uninterrupted play interval. Stop disconnects
// its entire graph, including any attacks already queued in Web Audio.
export function strikePreview() {
  let ctx, bus, timer, token = 0
  function stop() {
    token++
    clearInterval(timer)
    bus?.disconnect()
    bus = null
  }
  async function start(notes, time) {
    stop()
    if (!notes.length) return
    const current = token
    const from = time()
    ctx ||= new (window.AudioContext || window.webkitAudioContext)()
    await ctx.resume()
    if (current !== token) return
    bus = strikeBus(ctx)
    let i = 0
    while (i < notes.length && Number.isFinite(from) && notes[i].tMs < from) i++
    const tick = () => {
      const t = time()
      if (!Number.isFinite(t)) return
      while (i < notes.length && notes[i].tMs <= t + 120) {
        const e = notes[i++]
        if (e.tMs >= t - 45) strike(ctx, bus, e, ctx.currentTime + Math.max(0, e.tMs - t) / 1000)
      }
    }
    tick()
    timer = setInterval(tick, 25)
  }
  return { start, stop, close() { stop(); ctx?.close().catch(() => {}) } }
}

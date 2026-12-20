// 拨片命中音效：WebAudio 合成短促拨弦/钢琴音，按五声音阶映射，避免刺耳。
let ctx = null
let master = null

// C 大调五声音阶，跨两个八度
const SCALE = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0]

export function ensureAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return null
    ctx = new AC()
    master = ctx.createGain()
    master.gain.value = 0.45
    master.connect(ctx.destination)
  }
  return ctx
}

/** 用户手势里调用，解锁并异步恢复音频上下文（自动播放策略）。 */
export async function resumeAudio() {
  const c = ensureAudio()
  if (c && c.state === 'suspended') {
    try { await c.resume() } catch { /* 忽略 */ }
  }
  return c
}

/**
 * 命中拨片时播放一声拨弦。
 * @param {number} index 节点序号（映射音阶，循环取用）
 * @param {{velocity?:number}} opts 力度 0~1
 */
export function playPluck(index, opts = {}) {
  try {
    ensureAudio()
    if (!ctx) return
    if (ctx.state === 'suspended') { ctx.resume().catch(() => {}) }
    if (ctx.state !== 'running') return
    const freq = SCALE[((index % SCALE.length) + SCALE.length) % SCALE.length]
    const t = ctx.currentTime

    const osc = ctx.createOscillator()
    const osc2 = ctx.createOscillator()
    const g = ctx.createGain()
    const g2 = ctx.createGain()

    osc.type = 'triangle'
    osc.frequency.value = freq
    osc2.type = 'sine'
    osc2.frequency.value = freq * 2
    g2.gain.value = 0.25

    const vel = opts.velocity ?? 0.5
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(vel, t + 0.008)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7)

    osc.connect(g)
    osc2.connect(g2)
    g2.connect(g)
    g.connect(master)

    osc.start(t)
    osc2.start(t)
    osc.stop(t + 0.75)
    osc2.stop(t + 0.75)
  } catch {
    /* 音频不可用时静默忽略 */
  }
}

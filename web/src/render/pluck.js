// 命中音效：WebAudio 模态合成的"玻璃瓷/瓷片"清脆叮当声。
// 同一套合成函数既用于预览实时播放（playChime），也用于导出时 OfflineAudioContext 离线混音（scheduleChime）。
// 非谐波泛音列模拟瓷片/玻璃的受击振动模态：高次泛音衰减更快，叠一层低频腔体共鸣"当"声与极短敲击瞬态。

// C 大调五声音阶，C5 ~ C7 两个八度（瓷片音色明亮清脆）
const SCALE = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98, 1760.0, 2093.0]

// 受击模态：比例 r（相对基频）、振幅 a、衰减时长 d（秒）
const PARTIALS = [
  { r: 0.5, a: 0.17, d: 1.15, soft: true }, // 瓷腔低频“当”声
  { r: 1.0, a: 1.0, d: 1.25 }, // 基频“叮”
  { r: 2.01, a: 0.34, d: 0.72 },
  { r: 2.76, a: 0.42, d: 0.56 }, // 非谐波泛音：玻璃/瓷片的标志性亮色
  { r: 4.1, a: 0.18, d: 0.34 },
  { r: 5.4, a: 0.16, d: 0.26 },
  { r: 6.63, a: 0.09, d: 0.18 },
  { r: 8.93, a: 0.06, d: 0.12 },
]

const NOISE = new WeakMap()

function prand(n) {
  const x = Math.sin(n * 127.1) * 43758.5453
  return x - Math.floor(x)
}

/** 每次 AudioContext 缓存一小段确定性白噪声，用于敲击瞬态。 */
function noiseBuffer(ac) {
  let buf = NOISE.get(ac)
  if (!buf) {
    const len = Math.max(1, Math.floor(ac.sampleRate * 0.03))
    buf = ac.createBuffer(1, len, ac.sampleRate)
    const d = buf.getChannelData(0)
    let seed = 0x9e3779b9
    for (let i = 0; i < len; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      d[i] = (seed / 0xffffffff) * 2 - 1
    }
    NOISE.set(ac, buf)
  }
  return buf
}

/** 由碰撞速度（px/s）映射到响度/亮度 0~1。 */
export function velocityFromSpeed(speed) {
  return Math.min(1, Math.max(0.45, 0.5 + (speed - 500) / 1600))
}

/** 带限幅压缩的总线：多声叠在一起也不破音。 */
export function createChimeBus(ac) {
  const bus = ac.createGain()
  bus.gain.value = 0.9
  const comp = ac.createDynamicsCompressor()
  comp.threshold.value = -16
  comp.knee.value = 18
  comp.ratio.value = 5
  comp.attack.value = 0.002
  comp.release.value = 0.15
  bus.connect(comp)
  comp.connect(ac.destination)
  return bus
}

/**
 * 在指定时刻给音频上下文排一声瓷片叮当（实时与离线通用）。
 * @param {BaseAudioContext} ac
 * @param {AudioNode} out 目标总线
 * @param {number} t 起始时刻（秒， AudioContext 时间轴）
 * @param {number} index 节点序号（映射五声音阶）
 * @param {{velocity?:number, pan?:number}} opts
 */
export function scheduleChime(ac, out, t, index, opts = {}) {
  const vel = Math.max(0.05, Math.min(1, opts.velocity ?? 0.6))
  const pan = Math.max(-1, Math.min(1, opts.pan ?? 0))
  const idx = ((Math.round(index) % SCALE.length) + SCALE.length) % SCALE.length
  const freq = SCALE[idx]
  // 每声轻微失谐（±6 音分），避免连续命中听感机械
  const detune = 1 + (prand(index * 3.7 + 1) - 0.5) * 0.012
  const f0 = freq * detune
  const bright = 0.45 + 0.65 * vel

  const panner = ac.createStereoPanner ? ac.createStereoPanner() : null
  const bus = ac.createGain()
  bus.gain.value = 0.92
  if (panner) {
    panner.pan.value = pan
    bus.connect(panner)
    panner.connect(out)
  } else {
    bus.connect(out)
  }

  // 模态泛音：每个泛音一个正弦振荡器，独立指数衰减
  PARTIALS.forEach((p, k) => {
    const osc = ac.createOscillator()
    osc.type = 'sine'
    const ratio = p.r * (k > 1 ? 1 + (prand(index * 11 + k) - 0.5) * 0.004 : 1)
    const f = f0 * ratio
    if (f > ac.sampleRate * 0.45) return
    osc.frequency.value = f
    const g = ac.createGain()
    const peak = p.a * vel * 0.2 * (p.soft ? 1 : p.r > 1.5 ? bright : 1)
    const decay = p.d * (0.72 + 0.42 * vel)
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(peak, t + 0.0025)
    g.gain.exponentialRampToValueAtTime(0.00008, t + decay)
    osc.connect(g)
    g.connect(bus)
    osc.start(t)
    osc.stop(t + decay + 0.03)
  })

  // 敲击瞬态：一小段高通噪声，给"叮"的起音颗粒
  try {
    const noise = ac.createBufferSource()
    noise.buffer = noiseBuffer(ac)
    const hp = ac.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 2400
    const ng = ac.createGain()
    ng.gain.setValueAtTime(0.13 * vel, t)
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.028)
    noise.connect(hp)
    hp.connect(ng)
    ng.connect(bus)
    noise.start(t)
    noise.stop(t + 0.04)
  } catch { /* 噪声瞬态失败不影响主体音色 */ }
}

// ---------- 预览实时播放 ----------

let ctx = null
let master = null

export function ensureAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return null
    ctx = new AC()
    master = createChimeBus(ctx)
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
 * 命中拨片时播放一声清脆叮当。
 * @param {number} index 节点序号（映射五声音阶）
 * @param {{velocity?:number, pan?:number}} opts
 */
export function playChime(index, opts = {}) {
  try {
    ensureAudio()
    if (!ctx) return
    if (ctx.state === 'suspended') { ctx.resume().catch(() => {}) }
    if (ctx.state !== 'running') return
    scheduleChime(ctx, master, ctx.currentTime + 0.004, index, opts)
  } catch {
    /* 音频不可用时静默忽略 */
  }
}

export { playChime as playPluck }
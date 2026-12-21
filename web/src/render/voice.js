// 单字念白：每次弹珠命中拨片时朗读该拨片对应的歌词字（原视频效果：弹一下、念一个字）。
// 音频来源：/api/tts?ch=字（云函数代理百度/有道公开发音）；云函数出网受限时回退到 /baidutts、/dictvoice（Vite dev 代理）。
// 同一份字节缓存既用于预览实时播放，也交给 exporter 在 OfflineAudioContext 里按命中时刻混入成片音轨。
import { createChimeBus } from './pluck.js'

const rawCache = new Map() // ch -> Promise<Uint8Array>
const bufCache = new WeakMap() // AudioContext -> Map<ch, Promise<AudioBuffer>>
let vctx = null
let vmaster = null

export const DEFAULT_VOICE_GAIN = 0.8

export function firstChar(text) {
  const s = String(text ?? '').replace(/\s/g, '')
  return Array.from(s)[0] || ''
}

/**
 * T4 多音字发音纠正：把「原字=同音字」列表（空格/逗号/分号分隔）解析为映射表。
 * 单字 TTS 脱离上下文会读错多音字（长/重/行/了…），用同音字替换送 TTS 即可得到目标读音。
 */
export function parseVoiceOverrides(input) {
  const out = {}
  if (!input) return out
  if (typeof input === 'object') {
    for (const [k, v] of Object.entries(input)) {
      const a = firstChar(k); const b = firstChar(v)
      if (a && b && a !== b) out[a] = b
    }
    return out
  }
  for (const item of String(input).split(/[\s,，;；/]+/)) {
    const m = /^([^=＝]+)[=＝](.+)$/.exec(item.trim())
    if (!m) continue
    const a = firstChar(m[1]); const b = firstChar(m[2])
    if (a && b && a !== b) out[a] = b
  }
  return out
}

/** 某个歌词字实际送给 TTS 的字（命中纠正表则用同音字，否则原字）。 */
export function ttsCharFor(text, overrides) {
  const ch = firstChar(text)
  if (!ch) return ''
  const map = typeof overrides === 'string' ? parseVoiceOverrides(overrides) : overrides
  return (map && map[ch]) || ch
}

/** 归一化声音偏好（config.voice）：旧作品缺省 = 开启、音量 0.8、无纠正。 */
export function normalizeVoicePrefs(voice) {
  const v = voice || {}
  const gain = Number(v.gain ?? DEFAULT_VOICE_GAIN)
  return {
    enabled: v.enabled !== false,
    gain: Math.max(0, Math.min(1.5, Number.isFinite(gain) ? gain : DEFAULT_VOICE_GAIN)),
    overrides: parseVoiceOverrides(v.overrides),
  }
}

function b64ToBytes(b64) {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

// TTS 网关并发/速率有界：自动氛围歌词可能含 70+ 不同字，一次性并发请求会触发 429（控制台报错且丢字音）。
// 统一排队限流（最多 4 路并发、相邻请求间隔 90ms），preload 与导出离线混音共用；失败仍静默降级。
const TTS_MAX_INFLIGHT = 4
const TTS_MIN_GAP_MS = 90
let ttsActive = 0
let ttsLastStart = 0
const ttsQueue = []

function pumpTtsQueue() {
  if (!ttsQueue.length || ttsActive >= TTS_MAX_INFLIGHT) return
  const wait = Math.max(0, ttsLastStart + TTS_MIN_GAP_MS - Date.now())
  if (wait > 0) {
    if (!pumpTtsQueue.timer) {
      pumpTtsQueue.timer = setTimeout(() => { pumpTtsQueue.timer = 0; pumpTtsQueue() }, wait)
    }
    return
  }
  const job = ttsQueue.shift()
  ttsActive++
  ttsLastStart = Date.now()
  Promise.resolve().then(job.run).then(job.resolve, job.reject).finally(() => {
    ttsActive--
    pumpTtsQueue()
  })
  pumpTtsQueue()
}

function scheduleTts(run) {
  return new Promise((resolve, reject) => {
    ttsQueue.push({ run, resolve, reject })
    pumpTtsQueue()
  })
}

async function fetchFromApi(ch) {
  return scheduleTts(async () => {
    const res = await fetch(`/api/tts?ch=${encodeURIComponent(ch)}`)
    if (!res.ok) throw new Error(`tts api ${res.status}`)
    const j = await res.json()
    if (!j?.ok || !j.b64) throw new Error(j?.error || 'tts api empty')
    return b64ToBytes(j.b64)
  })
}

async function fetchFromProxy(ch) {
  const urls = [
    `/baidutts?lan=zh&text=${encodeURIComponent(ch)}&spd=3&source=web`,
    `/dictvoice?audio=${encodeURIComponent(ch)}&le=zh`,
  ]
  let lastErr = null
  for (const url of urls) {
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`${url.split('?')[0]} ${res.status}`)
      const ct = res.headers.get('content-type') || ''
      if (ct && !ct.includes('audio')) throw new Error('not audio')
      const buf = await res.arrayBuffer()
      if (buf.byteLength < 200) throw new Error('empty')
      return new Uint8Array(buf)
    } catch (err) { lastErr = err }
  }
  throw lastErr || new Error('no tts source')
}

/** 取单字发音字节（带缓存；失败会清缓存允许下次重试）。overrides 为纠正映射（见 parseVoiceOverrides）。 */
export function fetchVoiceBytes(text, overrides) {
  const ch = ttsCharFor(text, overrides)
  if (!ch) return Promise.reject(new Error('empty char'))
  let p = rawCache.get(ch)
  if (!p) {
    p = fetchFromApi(ch)
      .catch(() => fetchFromProxy(ch))
      .catch((err) => { rawCache.delete(ch); throw err })
    rawCache.set(ch, p)
  }
  return p
}

/** 预取一批歌词字的发音（不阻塞、不抛错），进入页面/开始播放前调用，命中时即可瞬时发声。 */
export function preloadVoices(texts, overrides) {
  const chars = new Set()
  for (const t of texts || []) {
    const ch = ttsCharFor(t, overrides)
    if (ch) chars.add(ch)
  }
  return Promise.allSettled(Array.from(chars).map((ch) => fetchVoiceBytes(ch)))
}

/** 把字节解码成指定上下文的 AudioBuffer（decodeAudioData 会 detach，传入独立副本）。 */
export async function decodeVoice(ac, text, bytes, overrides) {
  const ch = ttsCharFor(text, overrides)
  if (!ch) return null
  let m = bufCache.get(ac)
  if (!m) { m = new Map(); bufCache.set(ac, m) }
  let p = m.get(ch)
  if (!p) {
    const src = bytes || (await fetchVoiceBytes(ch))
    const copy = src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength)
    p = new Promise((resolve, reject) => {
      try {
        const r = ac.decodeAudioData(copy, resolve, reject)
        if (r && typeof r.then === 'function') r.then(resolve, reject)
      } catch (err) { reject(err) }
    })
    m.set(ch, p)
    p.catch(() => m.delete(ch))
  }
  return p
}

/**
 * 在指定时刻排入单字念白（实时/离线通用）。
 * @param {BaseAudioContext} ac
 * @param {AudioNode} out
 * @param {number} t 秒
 * @param {AudioBuffer} buffer
 * @param {{pan?:number, gain?:number}} opts
 */
export function scheduleVoice(ac, out, t, buffer, opts = {}) {
  if (!buffer) return
  const pan = Math.max(-1, Math.min(1, opts.pan ?? 0))
  const g = ac.createGain()
  g.gain.value = opts.gain ?? 0.8
  const panner = ac.createStereoPanner ? ac.createStereoPanner() : null
  if (panner) {
    panner.pan.value = pan
    g.connect(panner)
    panner.connect(out)
  } else {
    g.connect(out)
  }
  const src = ac.createBufferSource()
  src.buffer = buffer
  src.connect(g)
  src.start(Math.max(0, t))
}

function ensureVoiceCtx() {
  if (!vctx) {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return null
    vctx = new AC()
    vmaster = createChimeBus(vctx)
  }
  return vctx
}

/** 预览实时播放：命中时念出该字；音频未就绪或环境不支持时静默忽略（不影响叮当声与画面）。 */
export function playVoice(text, opts = {}) {
  const ch = firstChar(text)
  if (!ch) return
  try {
    const ac = ensureVoiceCtx()
    if (!ac) return
    if (ac.state === 'suspended') ac.resume().catch(() => {})
    decodeVoice(ac, ch, null, opts.overrides)
      .then((buffer) => {
        if (!buffer || ac !== vctx) return
        if (ac.state !== 'running') { ac.resume().catch(() => {}) }
        scheduleVoice(ac, vmaster, ac.currentTime + 0.004, buffer, opts)
      })
      .catch(() => { /* 无发音资源时保持静默 */ })
  } catch { /* 忽略 */ }
}

/** 预览入口需要用户手势解锁念白上下文时调用。 */
export function resumeVoice() {
  const ac = ensureVoiceCtx()
  if (ac && ac.state === 'suspended') ac.resume().catch(() => {})
}

// 单字念白：每次弹珠命中拨片时朗读该拨片对应的歌词字（原视频效果：弹一下、念一个字）。
// 音频来源：/api/tts?ch=字（云函数代理百度/有道公开发音）；云函数出网受限时回退到 /baidutts、/dictvoice（Vite dev 代理）。
// 同一份字节缓存既用于预览实时播放，也交给 exporter 在 OfflineAudioContext 里按命中时刻混入成片音轨。
import { createChimeBus } from './pluck.js'

const rawCache = new Map() // ch -> Promise<Uint8Array>
const bufCache = new WeakMap() // AudioContext -> Map<ch, Promise<AudioBuffer>>
let vctx = null
let vmaster = null

export function firstChar(text) {
  const s = String(text ?? '').replace(/\s/g, '')
  return Array.from(s)[0] || ''
}

function b64ToBytes(b64) {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function fetchFromApi(ch) {
  const res = await fetch(`/api/tts?ch=${encodeURIComponent(ch)}`)
  if (!res.ok) throw new Error(`tts api ${res.status}`)
  const j = await res.json()
  if (!j?.ok || !j.b64) throw new Error(j?.error || 'tts api empty')
  return b64ToBytes(j.b64)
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

/** 取单字发音字节（带缓存；失败会清缓存允许下次重试）。 */
export function fetchVoiceBytes(text) {
  const ch = firstChar(text)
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
export function preloadVoices(texts) {
  const chars = new Set()
  for (const t of texts || []) {
    const ch = firstChar(t)
    if (ch) chars.add(ch)
  }
  return Promise.allSettled(Array.from(chars).map((ch) => fetchVoiceBytes(ch)))
}

/** 把字节解码成指定上下文的 AudioBuffer（decodeAudioData 会 detach，传入独立副本）。 */
export async function decodeVoice(ac, text, bytes) {
  const ch = firstChar(text)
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
    decodeVoice(ac, ch)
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

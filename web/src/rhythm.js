// R8：节拍预分析 + 入库缓存（前端共用逻辑）
//   · Composer 选音频后立即用本地 File 的 ArrayBuffer 解码并调用 analyzeRhythm（与编辑器同一算法/参数），
//     结果 { version, beats, fast, beatPeriod } 随上传请求一起入库（songs.rhythm_json）；
//   · Editor 打开歌曲时若 song.rhythm 存在且 version 匹配，直接使用——零整段音频下载；
//     否则回退「下载整段音频 → 解码 → analyzeRhythm」，成功后尽力 POST /api/songs/rhythm 回写缓存（失败静默）。
//   · 算法版本不匹配（或缓存非法）视为无缓存：重新分析并覆盖。
import { analyzeRhythm, RHYTHM_VERSION } from './render/marbleRun.js'

export { RHYTHM_VERSION }
export const RHYTHM_MAX_BYTES = 32 * 1024
export const RHYTHM_MAX_BEATS = 10000
export const RHYTHM_MAX_MS = 30 * 60 * 1000
// 本地预分析（选音频后并行）：超时视为失败，静默不阻断上传（回退编辑器旧链路）
export const RHYTHM_PREANALYZE_TIMEOUT_MS = 20_000

/** 校验并归一化节拍表（与 functions/_shared/rhythm.ts 规则一致）：非法 / 版本不匹配返回 null。 */
export function sanitizeRhythm(raw) {
  if (raw === null || raw === undefined || raw === '') return null
  let obj = raw
  if (typeof raw === 'string') {
    if (raw.length > RHYTHM_MAX_BYTES * 2) return null
    try { obj = JSON.parse(raw) } catch { return null }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  if (obj.version !== RHYTHM_VERSION) return null
  const beatsRaw = obj.beats
  if (!Array.isArray(beatsRaw) || beatsRaw.length < 1 || beatsRaw.length > RHYTHM_MAX_BEATS) return null
  const beats = []
  let prev = -Infinity
  for (const b of beatsRaw) {
    if (typeof b !== 'number' || !Number.isFinite(b) || b < 0 || b > RHYTHM_MAX_MS || b < prev) return null
    prev = b
    beats.push(b)
  }
  let fast
  if (obj.fast === undefined || obj.fast === null) {
    fast = new Array(beats.length).fill(0)
  } else {
    if (!Array.isArray(obj.fast) || obj.fast.length !== beats.length) return null
    fast = []
    for (const f of obj.fast) {
      if (f === 1 || f === true) fast.push(1)
      else if (f === 0 || f === false) fast.push(0)
      else return null
    }
  }
  const bp = obj.beatPeriod
  const beatPeriod = typeof bp === 'number' && Number.isFinite(bp) && bp >= 80 && bp <= 5000 ? bp : 650
  // v2：逐拍起音强度（0..1）。缺失/长度不符的老缓存一律退回 0.5（保守：不伪造强弱），不判非法
  let strength
  if (Array.isArray(obj.strength) && obj.strength.length === beats.length) {
    strength = obj.strength.map((v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1 ? v : 0.5))
  } else {
    strength = new Array(beats.length).fill(0.5)
  }
  const out = { version: RHYTHM_VERSION, beats, fast, beatPeriod, strength }
  try {
    if (JSON.stringify(out).length > RHYTHM_MAX_BYTES) return null
  } catch { return null }
  return out
}

/** 传输 / 入库用精简载荷（不带 sourceUrl）：非法返回 null。 */
export function rhythmPayload(raw) {
  return sanitizeRhythm(raw)
}

/**
 * 解码后的 AudioBuffer → 单声道 PCM（最多取前 2 声道平均，与旧编辑器逻辑一致）→ analyzeRhythm。
 * 返回带算法版本的完整节拍表 { version, beats, fast, beatPeriod }；与旧编辑器路径逐位一致。
 */
export function analyzeAudioBuffer(audioBuf, analyze = analyzeRhythm) {
  const n = audioBuf.length
  const mono = new Float32Array(n)
  const chs = Math.min(audioBuf.numberOfChannels || 1, 2)
  for (let c = 0; c < chs; c++) {
    const data = audioBuf.getChannelData(c)
    for (let i = 0; i < n; i++) mono[i] += data[i] / chs
  }
  const r = analyze(mono, audioBuf.sampleRate)
  return {
    version: RHYTHM_VERSION,
    beats: Array.from(r?.beats || []),
    fast: Array.from(r?.fast || []),
    beatPeriod: Number(r?.beatPeriod) || 650,
    strength: Array.from(r?.strength || []),
  }
}

/** ArrayBuffer → decodeAudioData → analyzeAudioBuffer（Editor 回退路径与 Composer 预分析共用）。 */
export async function decodeAndAnalyzeRhythm(bytes, { AudioCtx, analyze = analyzeRhythm } = {}) {
  const AC = AudioCtx || (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext))
  if (!AC) throw new Error('WebAudio unavailable')
  const ac = new AC()
  try {
    const audioBuf = await ac.decodeAudioData(bytes)
    return analyzeAudioBuffer(audioBuf, analyze)
  } finally {
    try { ac.close?.() } catch { /* 忽略 */ }
  }
}

/** 歌曲是否带有可用的入库节拍缓存（版本匹配 + beats 合法非空）；命中直接可用，不下载音频。 */
export function cachedRhythmForSong(song) {
  const r = sanitizeRhythm(song?.rhythm)
  if (!r) return null
  return { ...r, sourceUrl: song?.audioUrl || '' }
}

/**
 * 解析一首歌的节拍表：
 *   · 有合法缓存且未 force → { rhythm: {...,sourceUrl}, from:'cache', wroteBack:false }，完全不调用 fetchBytes；
 *   · 无缓存 / 版本不匹配 / force → fetchBytes(song) → 解码分析 → 尽力 writeBack(songId, payload)（失败不抛）→ from:'analyzed'；
 *   · 音频无节拍（beats 为空）→ { rhythm:null, from:'analyzed', empty:true }。
 * deps 可注入（单测用）：fetchBytes / decodeAndAnalyze / writeBack。
 */
export async function resolveSongRhythm(song, { force = false, fetchBytes, decodeAndAnalyze, writeBack } = {}) {
  if (!force) {
    const cached = cachedRhythmForSong(song)
    if (cached) return { rhythm: cached, from: 'cache', wroteBack: false }
  }
  if (!song?.audioUrl) throw new Error('缺少音频地址')
  if (typeof fetchBytes !== 'function') throw new Error('缺少音频读取实现')
  const bytes = await fetchBytes(song)
  const decode = decodeAndAnalyze || decodeAndAnalyzeRhythm
  const raw = await decode(bytes)
  const clean = sanitizeRhythm(raw)
  if (!clean || !clean.beats.length) return { rhythm: null, from: 'analyzed', wroteBack: false, empty: true }
  const full = { ...clean, sourceUrl: song.audioUrl }
  let wroteBack = false
  if (typeof writeBack === 'function' && song.id) {
    try {
      await writeBack(song.id, rhythmPayload(clean))
      wroteBack = true
    } catch (err) {
      console.warn('[rhythm] 回写节拍缓存失败（已忽略）：', err?.message || err)
    }
  }
  return { rhythm: full, from: 'analyzed', wroteBack }
}

/** 本地 File 预分析（Composer）：超时 / 解码失败 / 无节拍一律返回 null（静默，不阻断上传）。 */
export async function preanalyzeAudioFile(file, { timeoutMs = RHYTHM_PREANALYZE_TIMEOUT_MS, AudioCtx, analyze } = {}) {
  if (!file || typeof file.arrayBuffer !== 'function') return null
  let timer = null
  try {
    const task = (async () => {
      const buf = await file.arrayBuffer()
      const res = await decodeAndAnalyzeRhythm(buf, { AudioCtx, analyze })
      return sanitizeRhythm(res)
    })()
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs) })
    const out = await Promise.race([task.catch(() => null), timeout])
    return out || null
  } catch {
    return null
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}
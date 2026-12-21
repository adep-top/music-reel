// R7-04：超大无损 WAV 客户端 16-bit 重打包
// 背景：平台存储单对象上限 50MiB，直传阈值 49MiB；48kHz / 24bit 立体声 180s WAV ≈51.8MB、32bit float ≈69MB 会被挡在直传外，
// 只能走 3MB 分片 + /api/audio 128KB 代理逐片拼回（慢路径）。
// 策略：仅当音频文件 > limit 且为 .wav 时，浏览器 decodeAudioData 解码 → 按原采样率 / 声道数重编码为 16-bit PCM WAV
// （纯 JS 写 RIFF 头 + 交错 Int16，保持原时长与声道；体积约为 24bit 的 2/3、32bit 的 1/2）→ 新 Blob 走直传单文件。
// 重打包后仍 > limit（如 ≥96kHz）或解码失败 / 非 WAV → 原样走分片并提示「大文件改用分片上传」。

export const WAV_HEADER_BYTES = 44

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i) & 0xff)
}

/**
 * 把已解码的多声道浮点 PCM 编码成 16-bit PCM WAV（RIFF/WAVE，44 字节标准头 + 交错 Int16 小端）。
 * @param {Float32Array[]} channels 每个声道一条 [-1, 1] 浮点样本
 * @param {number} sampleRate 采样率（Hz）
 * @returns {ArrayBuffer}
 */
export function encodeWav16(channels, sampleRate) {
  const list = Array.isArray(channels) ? channels.filter((c) => c && typeof c.length === 'number') : []
  const numChannels = Math.max(1, list.length)
  const frames = list.length ? list[0].length : 0
  const rate = Math.max(1, Math.round(Number(sampleRate) || 44100))
  const blockAlign = numChannels * 2
  const dataSize = frames * blockAlign
  const buf = new ArrayBuffer(WAV_HEADER_BYTES + dataSize)
  const view = new DataView(buf)
  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true) // fmt 块长度
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, numChannels, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * blockAlign, true) // byteRate
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 16, true) // bitsPerSample
  writeAscii(view, 36, 'data')
  view.setUint32(40, dataSize, true)
  let off = WAV_HEADER_BYTES
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const ch = list[c]
      let s = ch ? ch[i] || 0 : 0
      if (s > 1) s = 1
      else if (s < -1) s = -1
      // 非对称量化：正值 0x7FFF，负值 0x8000（避免 +1 溢出成 -32768）
      view.setInt16(off, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true)
      off += 2
    }
  }
  return buf
}

/** 仅当音频 > limit 且扩展名为 .wav 时才触发 16-bit 重打包。 */
export function shouldRepackWav(file, limit) {
  const name = String(file?.name || '')
  const size = Number(file?.size) || 0
  return size > limit && /\.wav$/i.test(name)
}

/**
 * 读 WAV 头（RIFF fmt 块）取原采样率 / 声道数：浏览器 decodeAudioData 会把音频重采样到 AudioContext.sampleRate，
 * 所以必须用原采样率构造 OfflineAudioContext，才能保证「按原采样率 / 声道编码」（48kHz 不会被降成 44.1kHz）。
 */
export function probeWavHeader(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || [])
  if (u8.length < 44) return null
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  const tag = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3])
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null
  let off = 12
  let format = 0
  let channels = 0
  let sampleRate = 0
  let bits = 0
  while (off + 8 <= u8.length) {
    const id = tag(off)
    const size = dv.getUint32(off + 4, true)
    if (id === 'fmt ' && off + 8 + 16 <= u8.length) {
      format = dv.getUint16(off + 8, true)
      channels = dv.getUint16(off + 10, true)
      sampleRate = dv.getUint32(off + 12, true)
      bits = dv.getUint16(off + 22, true)
      break
    }
    off += 8 + size + (size % 2)
  }
  if (!channels || !sampleRate) return null
  return { format, channels, sampleRate, bits }
}

/** 浏览器解码：file → AudioBuffer（用 OfflineAudioContext.decodeAudioData，按原采样率解码：不重采样；不播放、不依赖用户手势）。 */
async function defaultDecode(file) {
  const Ctx = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext || globalThis.AudioContext || globalThis.webkitAudioContext
  if (typeof Ctx !== 'function') throw new Error('当前环境不支持音频解码')
  let head = null
  try { head = probeWavHeader(await file.slice(0, 4096).arrayBuffer()) } catch { /* 忽略，按默认采样率 */ }
  const rate = head?.sampleRate && head.sampleRate >= 8000 && head.sampleRate <= 96000 ? head.sampleRate : 44100
  const ctx = new Ctx(1, 1, rate)
  const ab = await file.arrayBuffer()
  return await new Promise((resolve, reject) => {
    let settled = false
    const ok = (b) => { if (!settled) { settled = true; resolve(b) } }
    const bad = (e) => { if (!settled) { settled = true; reject(e || new Error('音频解码失败')) } }
    try {
      const ret = ctx.decodeAudioData(ab, ok, bad)
      if (ret && typeof ret.then === 'function') ret.then(ok, bad)
    } catch (e) { bad(e) }
  })
}

/**
 * 把 WAV 解码后重编码为 16-bit PCM WAV。
 * 返回：{ ok:true, blob, name, size, sampleRate, channels, frames, durationSec, tooBig:false }
 *      | { ok:false, tooBig:true, size, sampleRate, channels }（预计体积仍 > maxBytes，不实际编码）
 * 解码失败直接抛错（由调用方回退分片）。
 */
export async function repackWav16(file, { decode = defaultDecode, maxBytes = Infinity } = {}) {
  const audio = await decode(file)
  const channels = Math.max(1, Number(audio?.numberOfChannels) || 1)
  const sampleRate = Math.max(1, Math.round(Number(audio?.sampleRate) || 44100))
  const frames = Math.max(0, Number(audio?.length) || 0)
  const expected = WAV_HEADER_BYTES + frames * channels * 2
  if (expected > maxBytes) return { ok: false, tooBig: true, size: expected, sampleRate, channels, frames }
  const arrays = []
  for (let c = 0; c < channels; c++) {
    const data = typeof audio.getChannelData === 'function' ? audio.getChannelData(c) : null
    arrays.push(data || new Float32Array(frames))
  }
  const buf = encodeWav16(arrays, sampleRate)
  const name = /\.wav$/i.test(String(file?.name || '')) ? String(file.name) : `${String(file?.name || 'audio').replace(/\.[^.]+$/, '')}.wav`
  const blob = new Blob([buf], { type: 'audio/wav' })
  return { ok: true, tooBig: false, blob, name, size: blob.size, sampleRate, channels, frames, durationSec: sampleRate ? frames / sampleRate : 0 }
}

/** 体积格式化（1 位小数 MB），用于「无损大文件已转为 16-bit WAV 直传（34.6 MB）」文案。 */
export function mbText(bytes) {
  return `${((Number(bytes) || 0) / (1024 * 1024)).toFixed(1)} MB`
}
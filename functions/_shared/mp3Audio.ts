// MP3 帧解析与音频魔数 / 时长校验（纯 JS，不引 npm 依赖）。
// 用途：AI 音乐生成回存前，确认下载体确实是音频、并按帧实测时长（不信服务商 feed 回显的 duration——
// 实测该值只是请求值的回声，可能与真实音频相差一个数量级）。
// 口径：仅解析 MP3（桥接 Suno 兼容形状返回 audio/mpeg）；WAV/OGG/FLAC 能识别魔数但本模块不测时长。

/** MPEG 版本码 → 表名。versionBits: 3=MPEG1, 2=MPEG2, 0=MPEG2.5 */
type MpegVersion = 'v1' | 'v2' | 'v25'
type LayerKey = 'l1' | 'l2' | 'l3'

const BITRATES: Record<MpegVersion, Record<LayerKey, number[]>> = {
  v1: {
    l1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0],
    l2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0],
    l3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0],
  },
  v2: {
    l1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0],
    l2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
    l3: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
  },
  v25: {
    l1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0],
    l2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
    l3: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
  },
}

const SAMPLE_RATES: Record<MpegVersion, number[]> = {
  v1: [44100, 48000, 32000, 0],
  v2: [22050, 24000, 16000, 0],
  v25: [11025, 12000, 8000, 0],
}

/** 识别出的音频魔数类型。 */
export type AudioMagic = 'mp3' | 'wav' | 'ogg' | 'flac' | null

/** 探测 buffer 头部魔数；空体 / 未知返回 null。 */
export function detectAudioMagic(buf: Uint8Array): AudioMagic {
  if (!buf || buf.length < 4) return null
  const b = buf
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'mp3' // ID3
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'ogg' // OggS
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'wav' // RIFF
  if (b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43) return 'flac' // fLaC
  // 无 ID3 标签：检查前 1KB 内是否存在 MPEG 帧同步（0xFF + 11 位同步字）。
  const limit = Math.min(b.length, 1024)
  for (let i = 0; i + 1 < limit; i++) {
    if (b[i] === 0xff && (b[i + 1] & 0xe0) === 0xe0) return 'mp3'
  }
  return null
}

/** 跳过 ID3v2 头，返回首个音频帧偏移；无 ID3 头返回 0。 */
function skipId3v2(buf: Uint8Array): number {
  if (buf.length < 10 || buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return 0
  //  synchsafe size：4 字节，每字节低 7 位有效
  const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f)
  const tagSize = 10 + size
  return tagSize <= buf.length ? tagSize : 0
}

export interface Mp3Duration {
  durationSec: number
  frames: number
  bitrateKbps: number
}

/**
 * 逐帧累加实测 MP3 时长；解析不出任何合法帧返回 null。
 * 不追求精修 Xing/VBR 标签：按各帧 bitrate/采样率累加，CBR 实测误差在毫秒级。
 */
/** 读取首个 MPEG 帧头的版本 / 层 / 采样率 / 每帧采样数；找不到返回 null。 */
function readFirstFrame(buf: Uint8Array, start: number) {
  const len = buf.length
  let pos = start
  while (pos + 4 <= len) {
    if (buf[pos] !== 0xff || (buf[pos + 1] & 0xe0) !== 0xe0) { pos++; continue }
    const b1 = buf[pos + 1]
    const versionBits = (b1 >> 3) & 3
    const layerBits = (b1 >> 1) & 3
    const version: MpegVersion | null = versionBits === 3 ? 'v1' : versionBits === 2 ? 'v2' : versionBits === 0 ? 'v25' : null
    const layer: LayerKey | null = layerBits === 1 ? 'l3' : layerBits === 2 ? 'l2' : layerBits === 3 ? 'l1' : null
    if (!version || !layer) return null
    const b2 = buf[pos + 2]
    const bitrateIdx = (b2 >> 4) & 0x0f
    const srIdx = (b2 >> 2) & 0x03
    const bitrate = BITRATES[version][layer][bitrateIdx]
    const sampleRate = SAMPLE_RATES[version][srIdx]
    if (!bitrate || !sampleRate) return null
    const samplesPerFrame = layer === 'l1' ? 384 : version === 'v1' ? 1152 : 576
    return { pos, version, layer, sampleRate, samplesPerFrame, bitrateKbps: bitrate }
  }
  return null
}

/** Xing/VBR 头：签名后 flags 4 字节，flag 0x1 即帧计数（BE 32 位）；存在则帧计数比逐帧扫描更准。 */
function readXingFrameCount(buf: Uint8Array, firstFrame: number): number | null {
  const limit = Math.min(buf.length, firstFrame + 4096)
  for (let i = firstFrame; i + 15 <= limit; i++) {
    const isXing = buf[i] === 0x58 && buf[i + 1] === 0x69 && buf[i + 2] === 0x6e && buf[i + 3] === 0x67 // 'Xing'
    const isInfo = buf[i] === 0x49 && buf[i + 1] === 0x6e && buf[i + 2] === 0x66 && buf[i + 3] === 0x6f // 'Info'
    if (!isXing && !isInfo) continue
    const flags = (buf[i + 4] << 24) | (buf[i + 5] << 16) | (buf[i + 6] << 8) | buf[i + 7]
    if (flags & 0x01) {
      const fc = (buf[i + 8] << 24) | (buf[i + 9] << 16) | (buf[i + 10] << 8) | buf[i + 11]
      if (fc > 0) return fc
    }
    return null
  }
  return null
}

export function parseMp3Duration(buf: Uint8Array): Mp3Duration | null {
  if (!buf || buf.length < 4) return null
  const len = buf.length
  const start = skipId3v2(buf)
  const first = readFirstFrame(buf, start)
  if (!first) return null

  // 优先 Xing/VBR 帧计数（VBR 文件逐帧扫描会因载荷内偶发同步字多计 1–2 帧）。
  const xingFrames = readXingFrameCount(buf, first.pos)
  if (xingFrames !== null) {
    return {
      durationSec: (xingFrames * first.samplesPerFrame) / first.sampleRate,
      frames: xingFrames,
      bitrateKbps: first.bitrateKbps,
    }
  }

  let pos = first.pos
  let frames = 0
  let totalMs = 0
  let bitrateKbps = first.bitrateKbps

  while (pos + 4 <= len) {
    if (buf[pos] !== 0xff || (buf[pos + 1] & 0xe0) !== 0xe0) { pos++; continue }
    const b1 = buf[pos + 1]
    const versionBits = (b1 >> 3) & 3
    const layerBits = (b1 >> 1) & 3
    const version: MpegVersion | null = versionBits === 3 ? 'v1' : versionBits === 2 ? 'v2' : versionBits === 0 ? 'v25' : null
    const layer: LayerKey | null = layerBits === 1 ? 'l3' : layerBits === 2 ? 'l2' : layerBits === 3 ? 'l1' : null
    if (!version || !layer) { pos++; continue }

    const b2 = buf[pos + 2]
    const bitrateIdx = (b2 >> 4) & 0x0f
    const srIdx = (b2 >> 2) & 0x03
    const padding = (b2 >> 1) & 0x01
    const bitrate = BITRATES[version][layer][bitrateIdx]
    const sampleRate = SAMPLE_RATES[version][srIdx]
    if (!bitrate || !sampleRate) { pos++; continue }

    const samplesPerFrame = layer === 'l1' ? 384 : version === 'v1' ? 1152 : 576
    const frameLen = layer === 'l1'
      ? Math.floor((12 * bitrate * 1000) / sampleRate + padding) * 4
      : Math.floor((144 * bitrate * 1000) / sampleRate + padding)
    if (frameLen <= 0 || pos + frameLen > len) { pos++; continue }

    totalMs += (samplesPerFrame / sampleRate) * 1000
    frames++
    bitrateKbps = bitrate
    pos += frameLen
  }

  if (frames === 0) return null
  return { durationSec: totalMs / 1000, frames, bitrateKbps }
}

function le16(buf: Uint8Array, o: number): number { return buf[o] | (buf[o + 1] << 8) }
function le32(buf: Uint8Array, o: number): number { return buf[o] | (buf[o + 1] << 8) | (buf[o + 2] << 16) | (buf[o + 3] << 24) }

/**
 * 解析 PCM WAV 时长：扫 `fmt ` 块取 byteRate（字节/秒），`data` 块取样本字节数，
 * duration = dataSize / byteRate。非 PCM / 缺块返回 null。
 */
export function parseWavDuration(buf: Uint8Array): number | null {
  if (buf.length < 12) return null
  if (buf[0] !== 0x52 || buf[1] !== 0x49 || buf[2] !== 0x46 || buf[3] !== 0x46) return null // RIFF
  if (buf[8] !== 0x57 || buf[9] !== 0x41 || buf[10] !== 0x56 || buf[11] !== 0x45) return null // WAVE
  let byteRate = 0
  let dataSize = 0
  let pos = 12
  while (pos + 8 <= buf.length) {
    const id = String.fromCharCode(buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3])
    const size = le32(buf, pos + 4)
    const body = pos + 8
    if (body + size > buf.length) break
    if (id === 'fmt ') {
      // audioFormat(2) channels(2) sampleRate(4) byteRate(4) ...
      byteRate = le32(buf, body + 8)
    } else if (id === 'data') {
      dataSize = size
    }
    pos = body + (size + (size % 2))
  }
  if (!byteRate || dataSize <= 0) return null
  return dataSize / byteRate
}

export interface AudioValidationOk {
  ok: true
  durationSec: number | null
  magic: AudioMagic
}
export interface AudioValidationFail {
  ok: false
  reason: string
}

/**
 * 校验下载体：content-type 必须 audio/*，魔数必须是可识别音频；MP3 还要帧解析出时长。
 * 失败原因是中文可读归因，不透出堆栈。
 */
export function validateAudioBuffer(contentType: string | null | undefined, buf: Uint8Array): AudioValidationOk | AudioValidationFail {
  const ct = String(contentType || '').toLowerCase()
  if (!buf || buf.length === 0) return { ok: false, reason: '服务商返回的音频为空（0 字节）' }
  if (!/^audio\//.test(ct)) {
    return { ok: false, reason: `返回内容不是音频（content-type=${ct || '未知'}，应为 audio/*），可能是错误页或接口元数据` }
  }
  const magic = detectAudioMagic(buf)
  if (!magic) return { ok: false, reason: '音频内容无法识别（魔数校验未通过，不是有效的音频文件）' }
  if (magic === 'mp3') {
    const parsed = parseMp3Duration(buf)
    if (!parsed) return { ok: false, reason: 'MP3 帧解析失败：文件损坏或不是有效的 MP3 音频' }
    return { ok: true, durationSec: parsed.durationSec, magic }
  }
  if (magic === 'wav') {
    const sec = parseWavDuration(buf)
    if (sec === null) return { ok: false, reason: 'WAV 音频解析失败：文件损坏或不是有效的 PCM WAV' }
    return { ok: true, durationSec: sec, magic }
  }
  // OGG / FLAC：当前只校验 mp3/wav 的实测时长，fail-closed 不放行。
  return {
    ok: false,
    reason: `服务商返回的是 ${magic === 'ogg' ? 'OGG' : 'FLAC'} 音频，当前只能校验 MP3 / WAV 的时长；请重试，或在 AI 配置里换回输出 MP3 的服务商`,
  }
}

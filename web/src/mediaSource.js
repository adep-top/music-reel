// 媒体取字节 / 可播放地址 / 下载（R3-01 / R3-02 统一入口）。
// 线上项目存储直链在平台存储域名（https://adep.top/api/v1/projects/<uuid>/files/...），与站点不同源且无 CORS 头：
//   · 播放（<audio>/<video>）不需要 CORS，单文件直链可直接作为 src；
//   · 取原始字节（节拍分析 / 离线混音 / 分片拼装下载）必须同源：走云函数分片代理
//     GET /api/audio?path=<对象路径>&offset=&len=（服务端按 Range 从公开直链取 2MB 分片，JSON+base64 返回）；
//   · 大文件（>3MB）上传/成片都是分片对象（songs/up_<id>.part0..N、videos/<id>.res.part0..N），
//     清单存在记录的 audioParts / resultParts = { mime, urls: [...] }；播放/下载前按片取回拼成 Blob URL。
const PROXY_CHUNK = 128 * 1024 // 实测线上平台对大响应体耗时超线性增长：128KB ≈0.2–0.7s/片，1MB ≈8–10s 且易撞 10s 函数超时
const PROXY_CONCURRENCY = 6 // 并发 6 路实测无 502，再高会排队反慢
const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\]|::1)$/
const blobCache = new Map() // key(parts) -> Promise<{ url, size, blob }>
const blobListeners = new Map() // key(parts) -> Set<onProgress>（R4-05：下载进度订阅；同一清单的组装可能由悬停触发、下载时复用）
const bytesCache = new Map() // key -> Promise<ArrayBuffer>（同一份字节在一次会话内复用：节拍分析 / 离线混音 / 播放 / 下载）
const BYTES_CACHE_LIMIT = 24 * 1024 * 1024 // 超过 24MB 的字节不进缓存，避免长曲占内存

/** 从存储直链解析出对象路径（songs/id_x.m4a / songs/up_x.part0）；不是项目存储地址返回 null。 */
export function storagePathOf(url) {
  try {
    const u = new URL(url, location.href)
    const m = u.pathname.match(/\/api\/v1\/projects\/[^/]+\/files\/(.+)$/)
    return m ? decodeURIComponent(m[1]) : null
  } catch {
    return null
  }
}

/** 归一化分片清单：接受 null / 数组 / { mime, urls }；空返回 null。 */
export function partsInfo(parts) {
  if (!parts) return null
  const urls = Array.isArray(parts) ? parts : parts.urls
  if (!Array.isArray(urls) || !urls.length) return null
  const clean = urls.filter((u) => typeof u === 'string' && u)
  if (!clean.length) return null
  return { mime: Array.isArray(parts) ? '' : (parts.mime || ''), urls: clean }
}

function concatBytes(chunks, total) {
  const out = new Uint8Array(total)
  let pos = 0
  for (const c of chunks) { out.set(c, pos); pos += c.length }
  return out.buffer
}

function b64ToBytes(b64) {
  const bin = atob(b64 || '')
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** 取一个代理分片（带 2 次重试，容忍偶发 502/504 / 网络抖动）。 */
async function fetchProxyChunk(path, offset, len) {
  let lastErr = null
  const delays = [400, 1200, 3000]
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`/api/audio?path=${encodeURIComponent(path)}&offset=${offset}&len=${len}`)
      if (!res.ok) throw new Error(`音频获取失败（HTTP ${res.status}）`)
      const j = await res.json()
      if (!j?.ok) throw new Error(j?.error || 'AUDIO_PROXY_FAILED')
      return { total: j.total, bytes: b64ToBytes(j.b64) }
    } catch (err) {
      lastErr = err
      if (attempt < 3) await new Promise((r) => setTimeout(r, delays[attempt]))
    }
  }
  throw lastErr || new Error('AUDIO_PROXY_FAILED')
}

/** 跨域项目存储直链：经 /api/audio 128KB 分片代理 + 并发 8 路拼回完整字节（支持任意大小对象）。 */
async function fetchViaProxy(path) {
  const first = await fetchProxyChunk(path, 0, PROXY_CHUNK)
  const total = Number(first.total) || first.bytes.length
  if (first.bytes.length >= total) return concatBytes([first.bytes], first.bytes.length)
  // 划分剩余分片：[PROXY_CHUNK, 2*PROXY_CHUNK, ...]
  const ranges = []
  for (let off = PROXY_CHUNK; off < total; off += PROXY_CHUNK) ranges.push({ off, idx: ranges.length })
  const results = new Array(ranges.length)
  let cursor = 0
  const worker = async () => {
    while (cursor < ranges.length) {
      const { off, idx } = ranges[cursor++]
      const len = Math.min(PROXY_CHUNK, total - off)
      const got = await fetchProxyChunk(path, off, len)
      results[idx] = got.bytes
    }
  }
  await Promise.all(Array.from({ length: Math.min(PROXY_CONCURRENCY, ranges.length) }, worker))
  return concatBytes([first.bytes, ...results], total)
}

/** 取单个存储地址 / 同源静态资源的字节。 */
export async function fetchStorageBytes(url) {
  const u = new URL(url, location.href)
  const sameOrigin = u.origin === location.origin || LOOPBACK.test(u.hostname)
  if (sameOrigin) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`音频获取失败（${res.status}）`)
    return res.arrayBuffer()
  }
  const path = storagePathOf(url)
  if (path) return fetchViaProxy(path)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`音频获取失败（${res.status}）`)
  return res.arrayBuffer()
}

/** 取媒体完整字节：单文件或分片清单（逐片取回拼接）；结果按清单/地址缓存（≤24MB），节拍分析 / 离线混音 / 播放 / 下载不重复拉取。
 *  onProgress({ done, total, bytes, complete })：分片按「已取回片数」回报，供下载进度展示（R4-05）。 */
export async function fetchBytes(url, parts = null, onProgress = null) {
  const p = partsInfo(parts)
  const key = p ? `p:${p.urls.join('|')}` : `u:${url || ''}`
  if (!key || key === 'u:') throw new Error('缺少音频地址')
  const emit = (prog) => { try { onProgress?.(prog) } catch { /* 忽略回调异常 */ } }
  if (bytesCache.has(key)) {
    // 命中缓存也返回独立拷贝：decodeAudioData 会 detach 传入的 ArrayBuffer
    const cached = await bytesCache.get(key)
    const out = cached.slice(0)
    if (onProgress) emit({ done: 1, total: 1, bytes: out.byteLength, complete: true, cached: true })
    return out
  }
  const promise = (async () => {
    if (p) {
      const bufs = []
      let total = 0
      for (let i = 0; i < p.urls.length; i++) {
        const buf = await fetchStorageBytes(p.urls[i])
        bufs.push(new Uint8Array(buf))
        total += buf.byteLength
        if (onProgress) emit({ done: i + 1, total: p.urls.length, bytes: total, complete: i + 1 >= p.urls.length })
      }
      return concatBytes(bufs, total)
    }
    const buf = await fetchStorageBytes(url)
    if (onProgress) emit({ done: 1, total: 1, bytes: buf.byteLength, complete: true })
    return buf
  })()
  bytesCache.set(key, promise)
  try {
    const buf = await promise
    if (buf.byteLength > BYTES_CACHE_LIMIT) {
      bytesCache.delete(key)
      return buf
    }
    // decodeAudioData 会 detach 传入的 ArrayBuffer：缓存保留原始副本，每次调用返回独立拷贝
    return buf.slice(0)
  } catch (err) {
    bytesCache.delete(key)
    throw err
  }
}

/**
 * 取音频字节：可传歌曲/视频记录（含 audioParts / resultParts）或地址字符串。
 * Editor 节拍分析、exporter 离线混音统一用它。
 */
export async function fetchAudioBytes(input) {
  if (typeof input === 'string') return fetchBytes(input)
  const url = input?.audioUrl || input?.resultUrl || ''
  const parts = input?.audioParts || input?.resultParts || input?.parts || null
  if (!url && !partsInfo(parts)) throw new Error('缺少音频地址')
  return fetchBytes(url, parts)
}

/**
 * 生成可直接赋给 <audio>/<video> src 的地址：
 * 单文件直链原样返回（跨域播放不需要 CORS）；分片记录按片取回后拼成 Blob URL（同一清单缓存复用）。
 */
function emitBlobProgress(key, prog) {
  const set = blobListeners.get(key)
  if (!set) return
  for (const fn of [...set]) { try { fn(prog) } catch { /* 忽略 */ } }
}

async function blobFor(url, parts, onProgress) {
  const p = partsInfo(parts)
  if (!p) return null
  const key = p.urls.join('|')
  if (onProgress) {
    if (!blobListeners.has(key)) blobListeners.set(key, new Set())
    blobListeners.get(key).add(onProgress)
  }
  try {
    if (!blobCache.has(key)) {
      const promise = (async () => {
        const buf = await fetchBytes(url, p, (prog) => emitBlobProgress(key, prog))
        const blob = new Blob([buf], { type: p.mime || 'application/octet-stream' })
        return { url: URL.createObjectURL(blob), size: blob.size, blob }
      })()
      blobCache.set(key, promise)
      promise.catch(() => blobCache.delete(key))
    }
    const got = await blobCache.get(key)
    if (onProgress) { try { onProgress({ done: p.urls.length, total: p.urls.length, bytes: got.size, complete: true }) } catch { /* 忽略 */ } }
    return got
  } finally {
    if (onProgress) {
      blobListeners.get(key)?.delete(onProgress)
      if (blobListeners.get(key)?.size === 0) blobListeners.delete(key)
    }
  }
}

export async function playableUrl(url, parts = null) {
  if (!partsInfo(parts)) return url
  const got = await blobFor(url, parts)
  return got.url
}

/** 下载媒体：单文件同源直下 / 跨域或分片记录 → 取回字节拼 Blob 后触发浏览器下载。
 *  onProgress({ done, total, bytes, complete }) 透传组装进度（R4-05：分片成片下载显示百分比）。 */
export async function downloadMedia(url, parts = null, filename = 'media', onProgress = null) {
  const p = partsInfo(parts)
  if (!p) {
    // 同源地址可直接触发下载；跨域单文件 fetch 可能被 CORS 拦，交给新窗口打开
    const u = new URL(url, location.href)
    if (u.origin === location.origin) {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`下载失败（${res.status}）`)
      const blob = await res.blob()
      onProgress?.({ done: 1, total: 1, bytes: blob.size, complete: true })
      triggerDownload(blob, filename)
      return
    }
    window.open(url, '_blank', 'noopener')
    return
  }
  // 分片：优先复用已组装好的 Blob（作品库悬停预览后点下载无需再拉一遍 14MB+ 分片）；没组装过则带进度组装
  const got = await blobFor(url, p, onProgress)
  triggerDownload(got.blob, filename)
}

function triggerDownload(blob, filename) {
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 30000)
}

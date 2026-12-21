// 媒体取字节 / 可播放地址 / 下载（R3-01 / R3-02 统一入口；R5 直传直取）。
// 线上项目存储直链在平台存储域名（https://adep.top/api/v1/projects/<uuid>/files/...），与站点不同源：
//   · R5（平台 ST-125）起存储路由带 CORS（ACAO *、expose content-range/accept-ranges/content-length/content-type）：
//     - 取原始字节（节拍分析 / 离线混音 / 下载）优先直接 fetch 直链，失败再回退云函数 /api/audio 128KB 分片代理；
//     - 播放（<audio>/<video>）单文件直链直接作为 src，浏览器原生 Range 流式播放，不拼 Blob；
//     - 下载走 fetch(直链) → Blob 保存（带流式进度），秒级；
//   · 旧的大文件分片记录（audioParts / resultParts = { mime, urls: [...] }）继续按片取回拼成 Blob URL 兼容。
const PROXY_CHUNK = 128 * 1024 // 实测线上平台对大响应体耗时超线性增长：128KB ≈0.2–0.7s/片，1MB ≈8–10s 且易撞 10s 函数超时
const PROXY_CONCURRENCY = 6 // 并发 6 路实测无 502，再高会排队反慢
const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\]|::1)$/
const blobCache = new Map() // key(parts) -> Promise<{ url, size, blob }>
const blobListeners = new Map() // key(parts) -> Set<onProgress>（R4-05：下载进度订阅；同一清单的组装可能由悬停触发、下载时复用）
const bytesCache = new Map() // key -> Promise<ArrayBuffer>（同一份字节在一次会话内复用：节拍分析 / 离线混音 / 播放 / 下载）
const BYTES_CACHE_LIMIT = 24 * 1024 * 1024 // 超过 24MB 的字节不进缓存，避免长曲占内存

// ---------- R8-04：Composer→Editor 同会话原始音频交接（单条，内存上限保护） ----------
// 刚上传成功的本地 File/Blob（≤40MiB，如 16-bit 重打包后的 32.9MB WAV）在本会话按 audioUrl 暂存一份：
// 编辑器导出离线混音（exporter → fetchAudioBytes({ audioUrl })）命中则零网络下载；上传新歌 / 离开编辑器时释放。
// 不缓存已解码 PCM（内存翻数倍），只保留 Blob 引用（浏览器可能仍持有本地文件句柄，几乎零拷贝）。
export const SESSION_AUDIO_MAX_BYTES = 40 * 1024 * 1024
const sessionAudio = new Map() // audioUrl -> File|Blob（单条）

export function rememberSessionAudio(url, blob) {
  if (!url || !blob || typeof blob.arrayBuffer !== 'function' || !(blob.size > 0)) return false
  sessionAudio.clear()
  if (blob.size > SESSION_AUDIO_MAX_BYTES) return false
  sessionAudio.set(String(url), blob)
  return true
}

export function sessionAudioFor(url) {
  return sessionAudio.get(String(url || '')) || null
}

export function releaseSessionAudio(url) {
  if (url) sessionAudio.delete(String(url))
  else sessionAudio.clear()
}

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

/** 取单个存储地址 / 同源静态资源的字节。R5：跨域项目存储直链优先直接 fetch（平台存储路由已有 CORS），失败回退 /api/audio 分片代理。 */
export async function fetchStorageBytes(url) {
  const u = new URL(url, location.href)
  const sameOrigin = u.origin === location.origin || LOOPBACK.test(u.hostname)
  if (sameOrigin) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`音频获取失败（${res.status}）`)
    return res.arrayBuffer()
  }
  const path = storagePathOf(url)
  if (path) {
    // R5：直传单文件直链优先直接 fetch（平台存储路由 CORS 已通，整文件一次取回，10MB 级比 128KB 代理快一个数量级）；
    // 旧分片对象（*.partN）维持现状直接走 /api/audio 分片代理；直链被拦 / 非 2xx 再回退代理。
    if (!/\.part\d+$/.test(path)) {
      try {
        const res = await fetch(url)
        if (res.ok) return await res.arrayBuffer()
      } catch (err) {
        console.warn('[media] 存储直链 fetch 失败，回退 /api/audio 代理：', err?.message || err)
      }
    }
    return fetchViaProxy(path)
  }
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
  // R8-04：同会话刚上传的原始音频（按歌曲 audioUrl 记录；分片歌曲的 audioUrl 即 part0 地址）优先，零网络下载：
  // 单文件直传与分片上传（本地 dev）都整份复用已上传文件，导出离线混音不再逐片/整段回源。
  {
    const local = sessionAudio.get(String(url || ''))
    if (local) {
      try {
        const out = await local.arrayBuffer()
        if (onProgress) emit({ done: 1, total: 1, bytes: out.byteLength, complete: true, local: true })
        return out
      } catch { sessionAudio.delete(String(url || '')) }
    }
  }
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

/** fetch 单文件并报告下载进度（有 content-length 时按已读字节回报百分比；≤24MB 不缓存，直接给 Blob）。 */
async function fetchBlobWithProgress(url, onProgress) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`下载失败（${res.status}）`)
  const total = Number(res.headers.get('content-length')) || 0
  const type = res.headers.get('content-type') || ''
  if (!res.body || typeof res.body.getReader !== 'function') {
    const blob = await res.blob()
    try { onProgress?.({ done: 1, total: 1, pct: 100, bytes: blob.size, complete: true }) } catch { /* 忽略 */ }
    return blob
  }
  const reader = res.body.getReader()
  const chunks = []
  let loaded = 0
  let lastPct = -1
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    chunks.push(value)
    loaded += value.byteLength
    const pct = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0
    if (pct !== lastPct) {
      lastPct = pct
      try { onProgress?.({ done: 1, total: 1, pct, bytes: loaded, complete: false }) } catch { /* 忽略 */ }
    }
  }
  const blob = new Blob(chunks, type ? { type } : undefined)
  try { onProgress?.({ done: 1, total: 1, pct: 100, bytes: blob.size, complete: true }) } catch { /* 忽略 */ }
  return blob
}

/** 下载媒体：单文件（R5）fetch 直链（已带 CORS）→ Blob 保存并回报进度，失败回退新窗口；分片记录仍按片组装 Blob。
 *  onProgress({ done, total, pct, bytes, complete }) 透传下载进度（R4-05 分片下载 / R5 单文件下载）。 */
export async function downloadMedia(url, parts = null, filename = 'media', onProgress = null) {
  const p = partsInfo(parts)
  if (!p) {
    // 单文件：fetch 直链 → Blob（同源 / 跨域 CORS 均已通）；跨域旧环境被 CORS 拦时回退新窗口打开
    const u = new URL(url, location.href)
    try {
      const blob = await fetchBlobWithProgress(url, onProgress)
      triggerDownload(blob, filename)
      return
    } catch (err) {
      if (u.origin !== location.origin) {
        console.warn('[media] 直链下载失败，回退新窗口打开：', err?.message || err)
        window.open(url, '_blank', 'noopener')
        return
      }
      throw err
    }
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

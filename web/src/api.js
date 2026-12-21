// 云函数调用封装：前缀 /api，与 functions/ 下文件名对齐。
const BASE = '/api'

// ---------- 匿名访客标识（R1-01） ----------
// 首次访问生成并持久化在 localStorage；每次请求随 x-visitor-id 头上送，云函数按它隔离歌曲 / 作品 / 素材。
export const VISITOR_ID_KEY = 'music-reel-visitor-id'
const VISITOR_ID_RE = /^[A-Za-z0-9_-]{8,64}$/
let memoryVisitorId = ''

function newVisitorId() {
  const bytes = new Uint8Array(12)
  const c = globalThis.crypto
  if (c?.getRandomValues) c.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  return 'v_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function getVisitorId() {
  let id = ''
  try { id = localStorage.getItem(VISITOR_ID_KEY) || '' } catch { /* 忽略隐私模式 */ }
  if (!VISITOR_ID_RE.test(id)) {
    id = memoryVisitorId || newVisitorId()
    memoryVisitorId = id
    try { localStorage.setItem(VISITOR_ID_KEY, id) } catch { /* 忽略 */ }
  }
  return id
}

// 模块加载即生成并落盘，保证页面脚本 / 同源请求在首次 API 调用前就能读到同一个访客 id
export const visitorId = getVisitorId()

async function request(fn, opts = {}) {
  const { method = 'GET', json, form, query } = opts
  let url = `${BASE}/${fn}`
  if (query && Object.keys(query).length) {
    url += (url.includes('?') ? '&' : '?') + new URLSearchParams(query).toString()
  }
  const init = { method, headers: { 'x-visitor-id': getVisitorId() } }
  if (form) init.body = form
  else if (json) {
    init.body = JSON.stringify(json)
    init.headers['content-type'] = 'application/json'
  }
  let resp
  try {
    resp = await fetch(url, init)
  } catch (cause) {
    // 网络层失败（断网 / 连接被重置 / DNS）：统一带 code，页面经 friendlyError 转成中文提示（原文留在 cause）
    const err = new Error(cause?.message || 'Failed to fetch')
    err.code = 'NETWORK_ERROR'
    err.cause = cause
    throw err
  }
  let data = {}
  let parsed = false
  try { data = await resp.json(); parsed = true } catch { /* 非 JSON 响应 / 响应体中途断开 */ }
  if (!resp.ok || data?.ok === false) {
    const err = new Error(data?.message || data?.error || `HTTP ${resp.status}`)
    err.code = data?.code || data?.error || `HTTP_${resp.status}`
    err.status = resp.status
    throw err
  }
  if (!parsed) {
    // 2xx 但响应体不是 JSON（多为传输中断 / 网关截断）：不能当成功处理，否则上层拿到空对象继续跑
    const err = new Error('服务响应异常，请稍后重试')
    err.code = 'BAD_RESPONSE'
    err.status = resp.status
    throw err
  }
  return data
}

// ---------- 大文件分片上传（R3-01 / R3-02）----------
// 线上云函数单次请求 >~6MB 会撞平台 8MB RPC 帧上限 / 128MB OOM：前端把 >3MB 的文件按 3MB 切片上传，
// 全部成功后调合并接口建记录；≤3MB 仍走原来的单次 multipart 上传（与旧记录完全兼容）。
export const UPLOAD_CHUNK_SIZE = 3 * 1024 * 1024
const SINGLE_UPLOAD_LIMIT = 3 * 1024 * 1024

// ---------- 直传优先（R5，平台 ST-125）----------
// 平台存储路由已支持 CORS + 公开签名上传（单对象 ≤50MiB）：
//   · ≤45MB 文件先请云函数签发直传 URL（POST songs/upload-url 或 videos/:id/upload-url）→ XHR PUT 直传存储
//     （带上传字节进度）→ 云函数凭 uploadId 登记（直传前后端只有签发 + 登记两次小 JSON 请求）；
//   · 直传任一步失败（本地旧运行时不支持 / CORS / 403 / 405 / 网络抖动…）自动回退旧的单次 multipart / 3MB 分片；
//   · >45MB（如 180s 长曲 ~78MB 超平台 50MiB 单对象上限）直接走分片。
export const DIRECT_UPLOAD_LIMIT = 45 * 1024 * 1024

// R6-01：直传 PUT 有界重试（第 6 轮真实网络切换暴露：一次 ERR_NETWORK_CHANGED 就让 14MB 成片永久降级 5 片 parts）。
// 仅对可重试错误（NETWORK_ERROR / TIMEOUT / HTTP 5xx）重试，最多 2 次（退避 1s / 2s）；每次重试都重新 POST upload-url
// 拿新凭证（新 uploadId + 新签名 URL）；4xx 确定性拒绝不重试直接回退；ABORTED 不重试也不回退。
export const DIRECT_UPLOAD_MAX_RETRIES = 2
const DIRECT_RETRY_DELAYS = [1000, 2000]

function canDirectUpload(size) {
  return size >= 0 && size <= DIRECT_UPLOAD_LIMIT && typeof XMLHttpRequest !== 'undefined'
}

function nameExt(name) {
  const s = String(name || '')
  const i = s.lastIndexOf('.')
  return i >= 0 ? s.slice(i + 1).toLowerCase() : ''
}

function directUnavailable(message = '当前环境不支持直传') {
  const err = new Error(message)
  err.code = 'DIRECT_UPLOAD_UNAVAILABLE'
  return err
}

function sleepMs(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/** R6-01：哪些直传/签发错误值得重试？NETWORK_ERROR / TIMEOUT / HTTP 5xx 重试；4xx 与 ABORTED 不重试。 */
export function isRetryableDirectError(err) {
  if (!err) return false
  if (err.code === 'ABORTED' || err.code === 'DIRECT_UPLOAD_UNAVAILABLE') return false
  if (err.code === 'NETWORK_ERROR' || err.code === 'TIMEOUT') return true
  const st = Number(err.status) || 0
  return st >= 500 || err.code === 'HTTP_502' || err.code === 'HTTP_503' || err.code === 'HTTP_504'
}

/**
 * 直传 PUT 有界重试（R6-01）：每次尝试都重新调 issue() 签发新凭证（新 uploadId + 新签名 URL）。
 * 进度保持单调不打回 0；重试等待/重试中回报 info.retry = { attempt, max }（UI 显示「· 网络波动重试 1/2」）。
 * 成功返回本次签发的 info；可重试错误耗尽或不可重试错误抛出（由上层决定回退）。
 */
async function directPutWithRetry(issue, blob, onProgress) {
  let lastPct = 0
  let lastErr = null
  for (let attempt = 0; attempt <= DIRECT_UPLOAD_MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      // 等待退避期间保持上一次百分比并标注重试次数（文案不归零、不静默）
      onProgress?.(lastPct, 100, { phase: 'direct', pct: lastPct, retry: { attempt, max: DIRECT_UPLOAD_MAX_RETRIES }, waiting: true })
      await sleepMs(DIRECT_RETRY_DELAYS[attempt - 1] || DIRECT_RETRY_DELAYS[DIRECT_RETRY_DELAYS.length - 1])
    }
    const retry = attempt > 0 ? { attempt, max: DIRECT_UPLOAD_MAX_RETRIES } : undefined
    try {
      const info = await issue(attempt)
      if (!info?.ok || !info.uploadUrl || !info.uploadId) throw directUnavailable()
      await xhrPut(info.uploadUrl, blob, (pct) => {
        lastPct = Math.max(lastPct, Math.min(99, Number(pct) || 0))
        const info2 = { phase: 'direct', pct: lastPct }
        if (retry) info2.retry = retry
        onProgress?.(lastPct, 100, info2)
      })
      if (attempt > 0) onProgress?.(Math.max(lastPct, 99), 100, { phase: 'direct', pct: Math.max(lastPct, 99) })
      return info
    } catch (err) {
      lastErr = err
      if (!isRetryableDirectError(err) || attempt >= DIRECT_UPLOAD_MAX_RETRIES) throw err
      console.warn(`[direct-upload] 第 ${attempt + 1}/${DIRECT_UPLOAD_MAX_RETRIES + 1} 次直传失败（${err?.code || err?.message || err}），重新签发凭证后重试`)
    }
  }
  throw lastErr
}

/** 直传失败回退分片前，先通知 UI「改用分片上传 i/n」（避免文案从「上传成片 44%」突然跳到「上传成片 1/5」）。 */
function announceFallback(size, onProgress) {
  if (size > SINGLE_UPLOAD_LIMIT) {
    const total = Math.max(1, Math.ceil(size / UPLOAD_CHUNK_SIZE))
    try { onProgress?.(0, total, { phase: 'chunks', fallback: true, pct: 0 }) } catch { /* 忽略回调异常 */ }
  }
}

/** XHR PUT 直传到平台存储（不带自定义头，只带 content-type 触发平台允许的 CORS 预检；onProgress 回报 0–99 百分比）。 */
function xhrPut(url, blob, onProgress) {
  return new Promise((resolve, reject) => {
    let xhr
    try { xhr = new XMLHttpRequest() } catch (e) { reject(directUnavailable()); return }
    if (!xhr?.upload) { reject(directUnavailable()); return }
    xhr.open('PUT', url, true)
    if (blob?.type) xhr.setRequestHeader('content-type', blob.type)
    xhr.timeout = 180000
    xhr.upload.onprogress = (e) => {
      if (e && e.lengthComputable && e.total > 0) {
        const pct = Math.min(99, Math.round((e.loaded / e.total) * 100))
        try { onProgress?.(pct) } catch { /* 忽略回调异常 */ }
      }
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) { resolve({ status: xhr.status }); return }
      const err = new Error(`HTTP ${xhr.status}`)
      err.code = `HTTP_${xhr.status}`
      err.status = xhr.status
      reject(err)
    }
    xhr.onerror = () => { const err = new Error('Failed to fetch'); err.code = 'NETWORK_ERROR'; reject(err) }
    xhr.ontimeout = () => { const err = new Error('Upload timeout'); err.code = 'TIMEOUT'; reject(err) }
    xhr.onabort = () => { const err = new Error('上传已取消'); err.code = 'ABORTED'; reject(err) }
    try { xhr.send(blob) } catch (e) {
      const err = new Error(e?.message || 'Failed to fetch')
      err.code = 'NETWORK_ERROR'
      reject(err)
    }
  })
}

/** 尝试直传歌曲：签发 → XHR PUT → upload-complete 登记（不带 total = 直传单文件登记）。 */
async function tryDirectSongUpload(file, meta = {}, onProgress) {
  const issue = () => request('songs/upload-url', {
    method: 'POST',
    json: { filename: file.name || 'song.m4a', ext: nameExt(file.name), mime: file.type || '' },
  })
  const info = await directPutWithRetry(issue, file, onProgress)
  onProgress?.(99, 100, { phase: 'direct', pct: 99 })
  const res = await request('songs/upload-complete', {
    method: 'POST',
    json: {
      uploadId: info.uploadId,
      path: info.path,
      filename: file.name,
      mime: file.type || 'audio/mpeg',
      title: meta.title || '',
      lyrics: meta.lyrics || '',
      durationMs: meta.durationMs || 0,
    },
  })
  onProgress?.(100, 100, { phase: 'direct', pct: 100 })
  return res
}

/** 尝试直传成片：签发 → XHR PUT 成片（可带封面）→ result 登记（直链由云函数 getUrl 生成）。 */
async function tryDirectVideoUpload(id, { blob, ext = 'webm', cover = null, mime }, onProgress) {
  const issue = () => request(`videos/${id}/upload-url`, {
    method: 'POST',
    json: { ext, withCover: !!cover },
  })
  const info = await directPutWithRetry(issue, blob, onProgress)
  onProgress?.(99, 100, { phase: 'direct', pct: 99 })
  let coverUploadId = ''
  let coverBlob = null
  if (cover && info.cover?.uploadUrl && info.cover?.uploadId) {
    try {
      coverBlob = cover instanceof Blob ? cover : new Blob([await cover.arrayBuffer()], { type: cover.type || 'image/jpeg' })
      await xhrPut(info.cover.uploadUrl, coverBlob, null)
      coverUploadId = info.cover.uploadId
    } catch (e) {
      // 封面是可选增强：上传失败不阻塞成片登记（成片仍按单文件直链播放/下载）
      console.warn('[direct-upload] 封面上传失败，已跳过封面：', e?.message || e)
    }
  }
  const res = await request(`videos/${id}/result`, {
    method: 'POST',
    json: {
      uploadId: info.uploadId,
      path: info.path,
      ...(coverUploadId ? { coverUploadId, coverPath: info.cover?.path } : {}),
    },
  })
  onProgress?.(100, 100, { phase: 'direct', pct: 100 })
  return res
}

function newUploadId() {
  const bytes = new Uint8Array(12)
  const c = globalThis.crypto
  if (c?.getRandomValues) c.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

// R4-04：分片并发 3 路（服务端按 index 落独立对象，完成顺序无关）；单片失败最多重试 2 次（退避 0.5s / 1.5s）
export const UPLOAD_CONCURRENCY = 3
const CHUNK_RETRY_DELAYS = [500, 1500]

/**
 * 并发上传 total 个分片。send(i, total) 发第 i 片；onProgress(done, total) 按「已完成片数」回报（单调递增）。
 * 4xx 业务错误（校验失败等）不重试直接抛；网络错误 / 5xx / 429 / 408 重试。
 */
async function uploadParts(total, send, onProgress) {
  let cursor = 0
  let done = 0
  const worker = async () => {
    while (cursor < total) {
      const i = cursor++
      let lastErr = null
      for (let attempt = 0; attempt <= CHUNK_RETRY_DELAYS.length; attempt++) {
        try {
          await send(i, total)
          lastErr = null
          break
        } catch (err) {
          lastErr = err
          const st = Number(err?.status) || 0
          const retryable = !st || st >= 500 || st === 429 || st === 408 || err?.code === 'NETWORK_ERROR'
          if (!retryable || attempt >= CHUNK_RETRY_DELAYS.length) break
          await new Promise((r) => setTimeout(r, CHUNK_RETRY_DELAYS[attempt]))
        }
      }
      if (lastErr) throw lastErr
      done++
      onProgress?.(done, total)
    }
  }
  const settled = await Promise.allSettled(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, total) }, worker))
  const failed = settled.find((s) => s.status === 'rejected')
  if (failed) throw failed.reason
}

async function uploadChunks(fnPath, file, onProgress) {
  const uploadId = newUploadId()
  const total = Math.max(1, Math.ceil(file.size / UPLOAD_CHUNK_SIZE))
  await uploadParts(total, (i, n) => {
    const fd = new FormData()
    const chunk = file.slice(i * UPLOAD_CHUNK_SIZE, Math.min(file.size, (i + 1) * UPLOAD_CHUNK_SIZE))
    fd.append('chunk', chunk, 'chunk.bin')
    fd.append('uploadId', uploadId)
    fd.append('index', String(i))
    fd.append('total', String(n))
    return request(fnPath, { method: 'POST', form: fd })
  }, (done, n) => onProgress?.(done, n, { phase: 'chunks', pct: Math.round((done / Math.max(1, n)) * 100) }))
  return { uploadId, total }
}

/** 旧路径：≤3MB 单次 multipart；>3MB 按 3MB 分片 → upload-complete 合并（R3-02；直传不可用 / >45MB 时使用）。 */
async function legacySongUpload(file, meta = {}, onProgress) {
  if (file.size <= SINGLE_UPLOAD_LIMIT) {
    const fd = new FormData()
    fd.append('file', file)
    if (meta.title !== undefined) fd.append('title', meta.title)
    if (meta.lyrics !== undefined) fd.append('lyrics', meta.lyrics)
    if (meta.durationMs !== undefined) fd.append('durationMs', String(meta.durationMs))
    onProgress?.(1, 1, { phase: 'single', pct: 100 })
    return request('songs/upload', { method: 'POST', form: fd })
  }
  const { uploadId, total } = await uploadChunks('songs/upload-chunk', file, onProgress)
  return request('songs/upload-complete', {
    method: 'POST',
    json: {
      uploadId,
      total,
      filename: file.name,
      mime: file.type || 'audio/mpeg',
      title: meta.title || '',
      lyrics: meta.lyrics || '',
      durationMs: meta.durationMs || 0,
    },
  })
}

/** 旧路径：≤3MB 单次 multipart；>3MB 按 3MB 分片 → upload-result-complete 合并（R3-01）。 */
async function legacyVideoUpload(id, { blob, ext = 'webm', cover = null, mime }, onProgress) {
  if (blob.size <= SINGLE_UPLOAD_LIMIT) {
    const fd = new FormData()
    fd.append('file', blob, `reel.${ext}`)
    if (cover) fd.append('cover', cover, 'cover.jpg')
    onProgress?.(1, 1, { phase: 'single', pct: 100 })
    return request(`videos/${id}/upload-result`, { method: 'POST', form: fd })
  }
  const total = Math.max(1, Math.ceil(blob.size / UPLOAD_CHUNK_SIZE))
  const uploadId = newUploadId()
  // R4-04：成片分片同样并发 3 路上传（按 index 落 videos/<id>.res.partN，完成顺序无关）
  await uploadParts(total, (i, n) => {
    const fd = new FormData()
    fd.append('chunk', blob.slice(i * UPLOAD_CHUNK_SIZE, Math.min(blob.size, (i + 1) * UPLOAD_CHUNK_SIZE)), 'chunk.bin')
    fd.append('uploadId', uploadId)
    fd.append('index', String(i))
    fd.append('total', String(n))
    return request(`videos/${id}/upload-result-chunk`, { method: 'POST', form: fd })
  }, (done, n) => onProgress?.(done, n, { phase: 'chunks', pct: Math.round((done / Math.max(1, n)) * 100) }))
  const fd = new FormData()
  fd.append('uploadId', uploadId)
  fd.append('total', String(total))
  fd.append('mime', mime)
  if (cover) fd.append('cover', cover, 'cover.jpg')
  return request(`videos/${id}/upload-result-complete`, { method: 'POST', form: fd })
}

function logDirectFallback(kind, err) {
  if (err?.code === 'DIRECT_UPLOAD_UNAVAILABLE') {
    console.info(`[upload] 当前环境不支持直传（${kind}），使用兼容上传`)
  } else {
    console.warn(`[upload] ${kind}直传失败，回退兼容上传：`, err?.message || err)
  }
}

export const api = {
  songs: {
    list: () => request('songs'),
    get: (id) => request('songs', { query: { id } }),
    generate: (body) => request('songs/generate', { method: 'POST', json: body }),
    poll: (id, aiConfig) => request('songs/status', { method: 'POST', json: { id, aiConfig } }),
    testProvider: (aiConfig) => request('songs/provider-test', { method: 'POST', json: { aiConfig } }),
    upload: (form) => request('songs/upload', { method: 'POST', form }),
    /** 智能上传（R5）：≤45MB 优先直传（签发 → XHR PUT 带百分比进度 → 登记），直传失败自动回退单次 / 分片；>45MB 走分片。
     *  onProgress(done, total, info)：info.phase = 'direct'（done=pct,total=100）| 'chunks' | 'single'。 */
    uploadFile: async (file, meta = {}, onProgress) => {
      if (canDirectUpload(file.size)) {
        try {
          return await tryDirectSongUpload(file, meta, onProgress)
        } catch (err) {
          if (err?.code === 'ABORTED') throw err
          logDirectFallback('歌曲', err)
          announceFallback(file.size, onProgress)
        }
      }
      return legacySongUpload(file, meta, onProgress)
    },
    create: (body) => request('songs', { method: 'POST', json: body }),
    remove: (id) => request('songs', { method: 'DELETE', query: { id } }),
  },
  videos: {
    list: () => request('videos'),
    get: (id) => request('videos', { query: { id } }),
    create: (body) => request('videos', { method: 'POST', json: body }),
    update: (id, body) => request(`videos/${id}`, { method: 'PUT', json: body }),
    remove: (id) => request(`videos/${id}`, { method: 'DELETE' }),
    result: (id, body) => request(`videos/${id}/result`, { method: 'POST', json: body }),
    uploadResult: (id, form) => request(`videos/${id}/upload-result`, { method: 'POST', form }),
    /** 智能上传成片（R5）：≤45MB 优先直传（签发 → XHR PUT 带百分比进度 → result 登记）；直传失败回退单次 / 分片；>45MB 走分片。 */
    uploadResultFile: async (id, { blob, ext = 'webm', cover = null }, onProgress) => {
      const mime = blob.type || (ext === 'mp4' ? 'video/mp4' : 'video/webm')
      if (canDirectUpload(blob.size)) {
        try {
          return await tryDirectVideoUpload(id, { blob, ext, cover, mime }, onProgress)
        } catch (err) {
          if (err?.code === 'ABORTED') throw err
          logDirectFallback('成片', err)
          announceFallback(blob.size, onProgress)
        }
      }
      return legacyVideoUpload(id, { blob, ext, cover, mime }, onProgress)
    },
  },
  assets: {
    list: (kind) => request('assets', { query: kind ? { kind } : {} }),
    upload: (form) => request('assets', { method: 'POST', form }),
  },
  lyrics: {
    parse: (body) => request('lyrics/parse', { method: 'POST', json: body }),
  },
}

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

// ---------- 大文件分片上传（R3-01 / R3-02） ----------
// 线上云函数单次请求 >~6MB 会撞平台 8MB RPC 帧上限 / 128MB OOM：前端把 >3MB 的文件按 3MB 切片顺序上传，
// 全部成功后调合并接口建记录；≤3MB 仍走原来的单次 multipart 上传（与旧记录完全兼容）。
export const UPLOAD_CHUNK_SIZE = 3 * 1024 * 1024
const SINGLE_UPLOAD_LIMIT = 3 * 1024 * 1024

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
  }, onProgress)
  return { uploadId, total }
}

export const api = {
  songs: {
    list: () => request('songs'),
    get: (id) => request('songs', { query: { id } }),
    generate: (body) => request('songs/generate', { method: 'POST', json: body }),
    poll: (id, aiConfig) => request('songs/status', { method: 'POST', json: { id, aiConfig } }),
    testProvider: (aiConfig) => request('songs/provider-test', { method: 'POST', json: { aiConfig } }),
    upload: (form) => request('songs/upload', { method: 'POST', form }),
    /** 智能上传：≤3MB 单次 multipart；>3MB 按 3MB 分片 → upload-complete 合并（R3-02）。 */
    uploadFile: async (file, meta = {}, onProgress) => {
      if (file.size <= SINGLE_UPLOAD_LIMIT) {
        const fd = new FormData()
        fd.append('file', file)
        if (meta.title !== undefined) fd.append('title', meta.title)
        if (meta.lyrics !== undefined) fd.append('lyrics', meta.lyrics)
        if (meta.durationMs !== undefined) fd.append('durationMs', String(meta.durationMs))
        onProgress?.(1, 1)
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
    /** 智能上传成片：≤3MB 单次 multipart；>3MB 按 3MB 分片 → upload-result-complete 合并（R3-01）。 */
    uploadResultFile: async (id, { blob, ext = 'webm', cover = null }, onProgress) => {
      const mime = blob.type || (ext === 'mp4' ? 'video/mp4' : 'video/webm')
      if (blob.size <= SINGLE_UPLOAD_LIMIT) {
        const fd = new FormData()
        fd.append('file', blob, `reel.${ext}`)
        if (cover) fd.append('cover', cover, 'cover.jpg')
        onProgress?.(1, 1)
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
      }, onProgress)
      const fd = new FormData()
      fd.append('uploadId', uploadId)
      fd.append('total', String(total))
      fd.append('mime', mime)
      if (cover) fd.append('cover', cover, 'cover.jpg')
      return request(`videos/${id}/upload-result-complete`, { method: 'POST', form: fd })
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

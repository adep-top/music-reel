// 云函数调用封装：前缀 /api，与 functions/ 下文件名对齐。
import { shouldRepackWav, repackWav16, mbText } from './audioRepack.js'
import { rhythmPayload } from './rhythm.js'
import { rememberSessionAudio } from './mediaSource.js'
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

/** 退出登录后轮换本地访客 id：旧访客绑定已归并到账号，新访客不再复用旧标识，避免残留他人数据 / 误触发旧绑定。 */
export function rotateVisitorId() {
  const id = newVisitorId()
  try { localStorage.setItem(VISITOR_ID_KEY, id) } catch { /* 忽略隐私模式 */ }
  memoryVisitorId = id
  return id
}

// ---------- PAY-09 账号会话（localStorage 保存 token；服务端只存 sha256 摘要） ----------
export const ACCOUNT_TOKEN_KEY = 'music-reel-account-token'
let memoryAccountToken = ''

export function getAccountToken() {
  try { return localStorage.getItem(ACCOUNT_TOKEN_KEY) || memoryAccountToken } catch { return memoryAccountToken }
}

export function setAccountToken(token) {
  memoryAccountToken = token || ''
  try { localStorage.setItem(ACCOUNT_TOKEN_KEY, memoryAccountToken) } catch { /* 忽略隐私模式 */ }
}

export function clearAccountToken() {
  memoryAccountToken = ''
  try { localStorage.removeItem(ACCOUNT_TOKEN_KEY) } catch { /* 忽略 */ }
}

// 会话失效订阅：401 SESSION_INVALID 时清 token 并通知账号状态层复位（不回落游客态信任旧访客）。
const sessionInvalidListeners = new Set()
export function onSessionInvalid(cb) {
  sessionInvalidListeners.add(cb)
  return () => sessionInvalidListeners.delete(cb)
}
function notifySessionInvalid() {
  clearAccountToken()
  sessionInvalidListeners.forEach((cb) => { try { cb() } catch { /* 忽略回调异常 */ } })
}

// R7-05：幂等请求（GET / PUT / DELETE）遇网络层失败或网关瞬时 5xx（502/503/504）自动重试 1 次（延迟 600ms）；
// POST 不自动重试（避免重复创建；直传登记走 R7-01 的专门重试 + 幂等恢复）。
const REQUEST_RETRY_DELAY_MS = 600

/** R7-05：哪些请求方法 / 错误值得在 request() 层自动重试 1 次。 */
export function isRetryableRequestMethod(method) {
  const m = String(method || 'GET').toUpperCase()
  return m === 'GET' || m === 'PUT' || m === 'DELETE'
}

export function isRetryableRequestError(err) {
  if (!err) return false
  if (err.code === 'NETWORK_ERROR') return true
  const st = Number(err.status) || 0
  if (st === 502 || st === 503 || st === 504) return true
  return err.code === 'HTTP_502' || err.code === 'HTTP_503' || err.code === 'HTTP_504'
}

async function requestOnce(fn, opts = {}) {
  const { method = 'GET', json, form, query, timeoutMs = 0, signal: externalSignal } = opts
  let url = `${BASE}/${fn}`
  if (query && Object.keys(query).length) {
    url += (url.includes('?') ? '&' : '?') + new URLSearchParams(query).toString()
  }
  const init = { method, headers: { 'x-visitor-id': getVisitorId() } }
  if (opts.headers && typeof opts.headers === 'object') {
    for (const [k, v] of Object.entries(opts.headers)) if (v !== undefined && v !== null) init.headers[k] = String(v)
  }
  const sessionToken = getAccountToken()
  if (sessionToken) init.headers['x-adep-session'] = sessionToken
  if (form) init.body = form
  else if (json) {
    init.body = JSON.stringify(json)
    init.headers['content-type'] = 'application/json'
  }
  // 单请求超时（分片上传用）：一条卡住的连接不会自己报错，没有超时就会把「上传成片 89%」永久挂住
  let timer = null
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null
  if (externalSignal && ctrl) {
    if (externalSignal.aborted) ctrl.abort()
    else externalSignal.addEventListener('abort', () => ctrl.abort(), { once: true })
  }
  if (timeoutMs > 0 && ctrl) {
    timer = setTimeout(() => {
      try { ctrl.abort(new DOMException('request timeout', 'TimeoutError')) } catch { ctrl.abort() }
    }, timeoutMs)
  }
  if (ctrl) init.signal = ctrl.signal
  let resp
  try {
    resp = await fetch(url, init)
  } catch (cause) {
    // 网络层失败（断网 / 连接被重置 / DNS）：统一带 code，页面经 friendlyError 转成中文提示（原文留在 cause）
    // 主动取消（AbortError）保留 ABORTED，不被当作网络错误自动重试；超时（TimeoutError）算可重试的瞬时失败
    const timedOut = cause?.name === 'TimeoutError' || cause?.code === 'TIMEOUT'
    const aborted = !timedOut && (cause?.name === 'AbortError' || cause?.code === 'ABORTED')
    const err = new Error(timedOut ? `请求超时（${Math.round(timeoutMs / 1000)}s）` : (cause?.message || 'Failed to fetch'))
    err.code = aborted ? 'ABORTED' : 'NETWORK_ERROR'
    err.timedOut = timedOut
    err.cause = cause
    throw err
  } finally {
    if (timer) clearTimeout(timer)
  }
  let data = {}
  let parsed = false
  try { data = await resp.json(); parsed = true } catch { /* 非 JSON 响应 / 响应体中途断开 */ }
  if (resp.status === 401 && data?.error === 'SESSION_INVALID') notifySessionInvalid()
  if (!resp.ok || data?.ok === false) {
    const err = new Error(data?.message || data?.error || `HTTP ${resp.status}`)
    err.code = data?.code || data?.error || `HTTP_${resp.status}`
    err.status = resp.status
    // 402 等业务错误把额度/所需积分等结构化字段透传给页面（Composer 据此拼可读归因）。
    err.needed = data?.needed
    err.balance = data?.balance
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

async function request(fn, opts = {}) {
  const maxAttempts = isRetryableRequestMethod(opts.method) ? 2 : 1
  let lastErr = null
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) await sleepMs(REQUEST_RETRY_DELAY_MS)
    try {
      return await requestOnce(fn, opts)
    } catch (err) {
      lastErr = err
      if (attempt >= maxAttempts - 1 || !isRetryableRequestError(err)) throw err
      console.warn(`[api] ${String(opts.method || 'GET').toUpperCase()} ${fn} 瞬时失败（${err?.code || err?.message || err}），${REQUEST_RETRY_DELAY_MS}ms 后重试 1 次`)
    }
  }
  throw lastErr
}

// ---------- 大文件分片上传（R3-01 / R3-02）----------
// 线上云函数单次请求 >~6MB 会撞平台 8MB RPC 帧上限 / 128MB OOM：前端把 >3MB 的文件按 3MB 切片上传，
// 全部成功后调合并接口建记录；≤3MB 仍走原来的单次 multipart 上传（与旧记录完全兼容）。
export const UPLOAD_CHUNK_SIZE = 3 * 1024 * 1024
const SINGLE_UPLOAD_LIMIT = 3 * 1024 * 1024

// ---------- 直传优先（R5，平台 ST-125）----------
// 平台存储路由已支持 CORS + 公开签名上传（单对象 ≤50MiB）：
//   · ≤49MiB（R7-02：45MiB → 49MiB，平台 50MiB 上限内留 1MiB 余量）文件先请云函数签发直传 URL（POST songs/upload-url 或 videos/:id/upload-url）
//     → XHR PUT 直传存储（带上传字节进度）→ 云函数凭 uploadId 登记（直传前后端只有签发 + 登记两次小 JSON 请求）；
//   · 直传任一步失败（本地旧运行时不支持 / CORS / 403 / 405 / 网络抖动…）自动回退旧的单次 multipart / 3MB 分片；
//   · >49MiB 的 .wav（无损 24/32bit 大文件）先尝试客户端 16-bit 重打包（R7-04）再直传；其余 >49MiB 直接走分片。
export const DIRECT_UPLOAD_LIMIT = 49 * 1024 * 1024

// R6-01：直传 PUT 有界重试（第 6 轮真实网络切换暴露：一次 ERR_NETWORK_CHANGED 就让 14MB 成片永久降级 5 片 parts）。
// 仅对可重试错误（NETWORK_ERROR / TIMEOUT / HTTP 5xx）重试，最多 2 次（退避 1s / 2s）；每次重试都重新 POST upload-url
// 拿新凭证（新 uploadId + 新签名 URL）；4xx 确定性拒绝不重试直接回退；ABORTED 不重试也不回退。
export const DIRECT_UPLOAD_MAX_RETRIES = 2
const DIRECT_RETRY_DELAYS = [1000, 2000]
// R7-02：xhrPut 不再设固定总超时（180s 总超时会把 33–49MiB 弱网上传逼进「超时重传死循环」），改为进度看门狗：
// 连续 45s 没有任何 upload.onprogress 才 abort（code=TIMEOUT，走既有重试）；只要持续有进度就永不超时。
export const DIRECT_STALL_TIMEOUT_MS = 45_000
// R7-01：登记请求（songs/upload-complete、videos/:id/result，小 JSON）同样有界重试：最多 2 次，退避 1s / 2s；
// 只重发同一 uploadId 的登记 POST，绝不重传文件本体。4xx（含 409 UPLOAD_USED）不重试，409 走回读恢复。
export const DIRECT_REGISTER_MAX_RETRIES = 2
const DIRECT_REGISTER_DELAYS = [1000, 2000]
// R7-03：封面 PUT 复用同一个 cover URL 有界重试（不重发成片 PUT、不重新签发）：最多 2 次，退避 500ms / 1000ms。
const COVER_RETRY_DELAYS = [500, 1000]
// v3.87：直传签发（upload-url）与登记（result/upload-complete）都是小 JSON POST，
// 但此前没带超时——连接被代理挂起不响应时 fetch 永久 pending，导出 Promise 永不落定、失败面板出不来。
// 给这两类请求 30s 硬超时（TIMEOUT 走既有网络分类 / 重试），分片/合片沿用 45s/120s 既有超时。
export const DIRECT_API_TIMEOUT_MS = 30_000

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

// R8：上传请求携带节拍预分析缓存（meta.rhythm 可以是结果对象 / Promise / 返回 Promise 的函数）。
// 最多等待 RHYTHM_META_WAIT_MS（本地分析超时 / 失败 / 非法 → 不携带 rhythm，服务端按 null 入库，静默回退旧链路）。
// 关键：等待只发生在「登记 / 合并」阶段（直传 PUT 完成后、分片全部传完后）——预分析在上传字节阶段并行推进，
// 大文件上传耗时远超 3s 时慢设备也能在登记前拿到结果；uploadFile 开始时不再提前消费 Promise（否则 >3s 的分析会被丢弃）。
export const RHYTHM_META_WAIT_MS = 3000
async function waitAtMost(p, ms) {
  let timer = null
  try {
    return await Promise.race([
      Promise.resolve(p).catch(() => null),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms) }),
    ])
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}
async function resolveRhythmMeta(meta) {
  if (!meta || meta.rhythm === undefined || meta.rhythm === null) return null
  let r = meta.rhythm
  try { if (typeof r === 'function') r = r() } catch { return null }
  if (r && typeof r.then === 'function') r = await waitAtMost(r, RHYTHM_META_WAIT_MS)
  try { return rhythmPayload(r) } catch { return null }
}

/**
 * 直传 PUT 有界重试（R6-01）：每次尝试都重新调 issue() 签发新凭证（新 uploadId + 新签名 URL）。
 * 进度保持单调不打回 0；重试等待/重试中回报 info.retry = { attempt, max }（UI 显示「· 网络波动重试 1/2」）。
 * 成功返回本次签发的 info；可重试错误耗尽或不可重试错误抛出（由上层决定回退）。
 */
async function directPutWithRetry(issue, blob, onProgress, signal) {
  let lastPct = 0
  let lastErr = null
  for (let attempt = 0; attempt <= DIRECT_UPLOAD_MAX_RETRIES; attempt++) {
    if (signal?.aborted) {
      const err = new Error('上传已取消'); err.code = 'ABORTED'; throw err
    }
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
      }, signal)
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
function announceFallback(size, onProgress, extra = {}) {
  if (size > SINGLE_UPLOAD_LIMIT) {
    const total = Math.max(1, Math.ceil(size / UPLOAD_CHUNK_SIZE))
    try { onProgress?.(0, total, { phase: 'chunks', fallback: true, pct: 0, ...extra }) } catch { /* 忽略回调异常 */ }
  }
}

/**
 * XHR PUT 直传到平台存储（不带自定义头，只带 content-type 触发平台允许的 CORS 预检；onProgress 回报 0–99 百分比）。
 * R7-02：不设固定总超时（xhr.timeout = 0），改用进度看门狗——连续 DIRECT_STALL_TIMEOUT_MS(45s) 没有任何 upload.onprogress
 * 才 abort 并以 code=TIMEOUT 拒绝（走既有重试）；只要持续有进度，总耗时再长也不会被误杀。
 */
function xhrPut(url, blob, onProgress, signal) {
  return new Promise((resolve, reject) => {
    let xhr
    try { xhr = new XMLHttpRequest() } catch (e) { reject(directUnavailable()); return }
    if (!xhr?.upload) { reject(directUnavailable()); return }
    let settled = false
    let stalled = false
    let stallTimer = null
    const cancelErr = () => { const err = new Error('上传已取消'); err.code = 'ABORTED'; finish(reject, err) }
    const clearStall = () => { if (stallTimer !== null) { try { clearTimeout(stallTimer) } catch { /* 忽略 */ } stallTimer = null } }
    const finish = (fn, value) => { if (settled) return; settled = true; clearStall(); fn(value) }
    if (signal?.aborted) { cancelErr(); return }
    if (signal) signal.addEventListener('abort', () => {
      if (settled) return
      try { xhr.abort?.() } catch { /* 忽略 abort 异常 */ }
      cancelErr()
    }, { once: true })
    const armStall = () => {
      clearStall()
      stallTimer = setTimeout(() => {
        if (settled) return
        stalled = true
        const err = new Error('Upload stalled')
        err.code = 'TIMEOUT'
        finish(reject, err)
        try { xhr.abort?.() } catch { /* 忽略 abort 异常 */ }
      }, DIRECT_STALL_TIMEOUT_MS)
    }
    xhr.open('PUT', url, true)
    if (blob?.type) xhr.setRequestHeader('content-type', blob.type)
    xhr.timeout = 0 // 停滞看门狗取代总超时
    xhr.upload.onprogress = (e) => {
      if (e && e.lengthComputable && e.total > 0) {
        const pct = Math.min(99, Math.round((e.loaded / e.total) * 100))
        if (!settled) armStall()
        try { onProgress?.(pct) } catch { /* 忽略回调异常 */ }
      }
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) { finish(resolve, { status: xhr.status }); return }
      const err = new Error(`HTTP ${xhr.status}`)
      err.code = `HTTP_${xhr.status}`
      err.status = xhr.status
      finish(reject, err)
    }
    xhr.onerror = () => { const err = new Error('Failed to fetch'); err.code = 'NETWORK_ERROR'; finish(reject, err) }
    xhr.ontimeout = () => { const err = new Error('Upload timeout'); err.code = 'TIMEOUT'; finish(reject, err) }
    xhr.onabort = () => {
      if (stalled) return // 看门狗触发的 abort：已按 TIMEOUT 拒绝
      const err = new Error('上传已取消'); err.code = 'ABORTED'; finish(reject, err)
    }
    try {
      xhr.send(blob)
      armStall()
    } catch (e) {
      const err = new Error(e?.message || 'Failed to fetch')
      err.code = 'NETWORK_ERROR'
      finish(reject, err)
    }
  })
}

/**
 * R7-01：登记请求有界重试（只重发同一个 uploadId 的登记 POST，不重传文件本体）。
 * send() 执行一次登记 POST；可重试错误（NETWORK_ERROR / TIMEOUT / HTTP 5xx）最多重试 2 次（退避 1s / 2s）。
 * 等待重试期间回报 info = { phase:'direct', pct, saving:true, retry:{attempt,max} }，UI 显示「保存中… · 网络波动重试 i/2」。
 * 4xx（含 409 UPLOAD_USED）不重试，原样抛出由上层做回读恢复 / 回退。
 */
async function registerWithRetry(send, onProgress, signal) {
  let lastErr = null
  for (let attempt = 0; attempt <= DIRECT_REGISTER_MAX_RETRIES; attempt++) {
    if (signal?.aborted) { const err = new Error('上传已取消'); err.code = 'ABORTED'; throw err }
    if (attempt > 0) {
      const retry = { attempt, max: DIRECT_REGISTER_MAX_RETRIES }
      onProgress?.(99, 100, { phase: 'direct', pct: 99, saving: true, retry, waiting: true })
      await sleepMs(DIRECT_REGISTER_DELAYS[attempt - 1] || DIRECT_REGISTER_DELAYS[DIRECT_REGISTER_DELAYS.length - 1])
    }
    try {
      return await send(attempt)
    } catch (err) {
      lastErr = err
      if (!isRetryableDirectError(err) || attempt >= DIRECT_REGISTER_MAX_RETRIES) throw err
      console.warn(`[direct-upload] 登记请求第 ${attempt + 1}/${DIRECT_REGISTER_MAX_RETRIES + 1} 次失败（${err?.code || err?.message || err}），${DIRECT_REGISTER_DELAYS[attempt] || 1000}ms 后用同一 uploadId 重发登记`)
    }
  }
  throw lastErr
}

/** R7-01：登记返回 409 UPLOAD_USED（首次登记其实已成功、只是响应丢失 / 旧服务端语义）→ 回读确认已建记录。 */
async function recoverSongByUploadId(uploadId) {
  try {
    const res = await request('songs')
    const rows = Array.isArray(res?.songs) ? res.songs : []
    const tag = `up_${uploadId}`
    return rows.find((s) => String(s?.audioUrl || '').includes(tag)) || null
  } catch { return null }
}

async function recoverVideoByPath(id, path) {
  try {
    const res = await request(`videos/${id}`)
    const v = res?.video
    if (!v?.resultUrl) return null
    const decode = (u) => { try { return decodeURIComponent(String(u)) } catch { return String(u) } }
    return decode(v.resultUrl).includes(path) ? v : null
  } catch { return null }
}

/** R7-03：封面上传有界重试（复用同一个 cover URL，不重新签发、不重发成片 PUT）；仍失败返回 false 跳过封面。 */
async function putCoverWithRetry(coverUrl, coverBlob) {
  let lastErr = null
  for (let attempt = 0; attempt <= 2; attempt++) {
    if (attempt > 0) await sleepMs(COVER_RETRY_DELAYS[attempt - 1] || 1000)
    try {
      await xhrPut(coverUrl, coverBlob, null)
      return true
    } catch (err) {
      lastErr = err
      if (!isRetryableDirectError(err) || attempt >= 2) break
      console.warn(`[direct-upload] 封面上传第 ${attempt + 1}/3 次失败（${err?.code || err?.message || err}），复用同一封面 URL 重试`)
    }
  }
  console.warn('[direct-upload] 封面上传失败，已跳过封面：', lastErr?.message || lastErr)
  return false
}

/** 尝试直传歌曲：签发 → XHR PUT → upload-complete 登记（不带 total = 直传单文件登记；R7-01 登记有界重试 + 幂等回读）。 */
async function tryDirectSongUpload(file, meta = {}, onProgress, repack = null, rhythmPromise = null) {
  const issue = () => request('songs/upload-url', {
    method: 'POST',
    json: { filename: file.name || 'song.m4a', ext: nameExt(file.name), mime: file.type || '' },
    timeoutMs: DIRECT_API_TIMEOUT_MS,
  })
  const info = await directPutWithRetry(issue, file, onProgress)
  onProgress?.(99, 100, { phase: 'direct', pct: 99, saving: true, ...(repack ? { repack } : {}) })
  // R8：本地预分析结果（若已就绪；等待有界，不阻塞上传字节阶段）
  const rhythm = rhythmPromise ? await rhythmPromise() : null
  const payload = {
    uploadId: info.uploadId,
    path: info.path,
    filename: file.name,
    mime: file.type || 'audio/mpeg',
    title: meta.title || '',
    lyrics: meta.lyrics || '',
    durationMs: meta.durationMs || 0,
    ...(rhythm ? { rhythm } : {}),
  }
  let res
  try {
    res = await registerWithRetry((attempt) => {
      if (attempt === 0) onProgress?.(99, 100, { phase: 'direct', pct: 99, saving: true, ...(repack ? { repack } : {}) })
      return request('songs/upload-complete', { method: 'POST', json: payload, timeoutMs: DIRECT_API_TIMEOUT_MS })
    }, onProgress)
  } catch (err) {
    if (err?.code === 'UPLOAD_USED') {
      const song = await recoverSongByUploadId(info.uploadId)
      if (song) {
        onProgress?.(100, 100, { phase: 'direct', pct: 100, already: true })
        return { ok: true, song, via: 'direct', already: true }
      }
    }
    throw err
  }
  onProgress?.(100, 100, { phase: 'direct', pct: 100 })
  return res
}

/** 尝试直传成片：签发 → XHR PUT 成片（封面有界重试，R7-03）→ result 登记（R7-01 登记有界重试 + 幂等回读）。 */
async function tryDirectVideoUpload(id, { blob, ext = 'webm', cover = null, mime }, onProgress, signal) {
  const issue = () => request(`videos/${id}/upload-url`, {
    method: 'POST',
    json: { ext, withCover: !!cover },
    timeoutMs: DIRECT_API_TIMEOUT_MS,
  })
  const info = await directPutWithRetry(issue, blob, onProgress, signal)
  onProgress?.(99, 100, { phase: 'direct', pct: 99, saving: true })
  let coverUploadId = ''
  let coverBlob = null
  if (cover && info.cover?.uploadUrl && info.cover?.uploadId) {
    try {
      coverBlob = cover instanceof Blob ? cover : new Blob([await cover.arrayBuffer()], { type: cover.type || 'image/jpeg' })
      // R7-03：封面 PUT 复用同一个 cover URL 做有界重试（NETWORK_ERROR/TIMEOUT/5xx 最多 2 次，退避 500ms/1000ms）；仍失败才跳过
      if (await putCoverWithRetry(info.cover.uploadUrl, coverBlob)) coverUploadId = info.cover.uploadId
    } catch (e) {
      console.warn('[direct-upload] 封面上传失败，已跳过封面：', e?.message || e)
    }
  }
  const payload = {
    uploadId: info.uploadId,
    path: info.path,
    ...(coverUploadId ? { coverUploadId, coverPath: info.cover?.path } : {}),
  }
  let res
  try {
    res = await registerWithRetry((attempt) => {
      if (attempt === 0) onProgress?.(99, 100, { phase: 'direct', pct: 99, saving: true })
      return request(`videos/${id}/result`, { method: 'POST', json: payload, signal, timeoutMs: DIRECT_API_TIMEOUT_MS })
    }, onProgress, signal)
  } catch (err) {
    if (err?.code === 'UPLOAD_USED') {
      const video = await recoverVideoByPath(id, info.path)
      if (video) {
        onProgress?.(100, 100, { phase: 'direct', pct: 100, already: true })
        return { ok: true, video, via: 'direct', already: true }
      }
    }
    throw err
  }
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
 * signal 中止：worker 在下一片前检查，已上传分片是 uploadId 作用域临时对象，随取消作废、不登记成片。
 */
async function uploadParts(total, send, onProgress, signal) {
  let cursor = 0
  let done = 0
  const worker = async () => {
    while (cursor < total) {
      if (signal?.aborted) {
        const err = new Error('上传已取消')
        err.code = 'EXPORT_CANCELLED'
        throw err
      }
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
async function legacySongUpload(file, meta = {}, onProgress, rhythmPromise = null) {
  if (file.size <= SINGLE_UPLOAD_LIMIT) {
    const rhythm = rhythmPromise ? await rhythmPromise() : null
    const fd = new FormData()
    fd.append('file', file)
    if (meta.title !== undefined) fd.append('title', meta.title)
    if (meta.lyrics !== undefined) fd.append('lyrics', meta.lyrics)
    if (meta.durationMs !== undefined) fd.append('durationMs', String(meta.durationMs))
    if (rhythm) fd.append('rhythm', JSON.stringify(rhythm))
    onProgress?.(1, 1, { phase: 'single', pct: 100 })
    return request('songs/upload', { method: 'POST', form: fd })
  }
  const { uploadId, total } = await uploadChunks('songs/upload-chunk', file, onProgress)
  // R8：分片全部传完后再取本地预分析结果（等待有界），随合并请求入库
  const rhythm = rhythmPromise ? await rhythmPromise() : null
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
      ...(rhythm ? { rhythm } : {}),
    },
  })
}

/** 旧路径：≤3MB 单次 multipart；>3MB 按 3MB 分片 → upload-result-complete 合并（R3-01）。 */
async function legacyVideoUpload(id, { blob, ext = 'webm', cover = null, mime }, onProgress, signal) {
  if (blob.size <= SINGLE_UPLOAD_LIMIT) {
    const fd = new FormData()
    fd.append('file', blob, `reel.${ext}`)
    if (cover) fd.append('cover', cover, 'cover.jpg')
    onProgress?.(1, 1, { phase: 'single', pct: 100 })
    return request(`videos/${id}/upload-result`, { method: 'POST', form: fd, timeoutMs: 90000, signal })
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
    return request(`videos/${id}/upload-result-chunk`, { method: 'POST', form: fd, timeoutMs: 45000, signal })
  }, (done, n) => onProgress?.(done, n, { phase: 'chunks', pct: Math.round((done / Math.max(1, n)) * 100) }), signal)
  const fd = new FormData()
  fd.append('uploadId', uploadId)
  fd.append('total', String(total))
  fd.append('mime', mime)
  if (cover) fd.append('cover', cover, 'cover.jpg')
  return request(`videos/${id}/upload-result-complete`, { method: 'POST', form: fd, timeoutMs: 120000, signal })
}

/**
 * R7-04：超大 .wav 上传前处理。仅当 file.size > limit 且扩展名 .wav 时尝试 16-bit 重打包（decodeAudioData → encodeWav16）。
 * 返回 { file, repack, notice, failed?, tooBig? }：
 *   · 重打包成功且 ≤ limit → file = 新 16-bit WAV File，notice = 「无损大文件已转为 16-bit WAV 直传（xx MB）」，repack 供 UI 识别；
 *   · 重打包后仍 > limit（如 ≥96kHz）或解码失败 / 非 WAV → file 保持原文件，notice = 「大文件改用分片上传」，由上层走分片。
 */
export async function prepareLargeWavUpload(file, onProgress, { limit = DIRECT_UPLOAD_LIMIT, repack = repackWav16 } = {}) {
  if (!shouldRepackWav(file, limit)) return { file, repack: null, notice: '' }
  try { onProgress?.(0, 100, { phase: 'repack', pct: 0 }) } catch { /* 忽略回调异常 */ }
  try {
    const r = await repack(file, { maxBytes: limit })
    if (r?.ok && r.blob && r.size <= limit) {
      const name = r.name || file.name
      const out = typeof File === 'function'
        ? new File([r.blob], name, { type: 'audio/wav', lastModified: Date.now() })
        : r.blob
      const toMB = mbText(r.size)
      return {
        file: out,
        repack: { fromSize: file.size, toSize: r.size, toMB, sampleRate: r.sampleRate, channels: r.channels },
        notice: `无损大文件已转为 16-bit WAV 直传（${toMB}）`,
      }
    }
    return { file, repack: null, notice: '大文件改用分片上传', tooBig: true, size: r?.size || 0 }
  } catch (err) {
    console.warn('[upload] 无损大文件重打包失败，改用分片上传：', err?.message || err)
    return { file, repack: null, notice: '大文件改用分片上传', failed: true }
  }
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
    /** 智能上传（R5/R7）：≤49MiB 优先直传（签发 → XHR PUT 带百分比进度 → 登记），直传失败自动回退单次 / 分片；
     *  >49MiB 的 .wav 先尝试客户端 16-bit 重打包（R7-04）再直传，其余 >49MiB 走分片。
     *  onProgress(done, total, info)：info.phase = 'repack' | 'direct'（done=pct,total=100）| 'chunks' | 'single'；
     *  info.retry = {attempt,max}（PUT/登记重试中）、info.saving（登记中）、info.repack = {toMB,…}（重打包提示）。 */
    uploadFile: async (file, meta = {}, onProgress) => {
      let upFile = file
      let repack = null
      // R8：延迟取本地预分析结果（惰性、记忆化；直到登记 / 合并阶段才等待，最多 3s，不阻塞上传字节阶段）。
      // 先给已传入的 Promise 挂一个空 catch（不消费结果、不计时），避免预分析在上传期间 reject 触发 unhandledrejection。
      if (meta?.rhythm && typeof meta.rhythm.then === 'function') { try { meta.rhythm.catch(() => null) } catch { /* 忽略 */ } }
      let rhythmTask = null
      const rhythmPromise = () => { if (!rhythmTask) rhythmTask = resolveRhythmMeta(meta); return rhythmTask }
      if (!canDirectUpload(file.size) && shouldRepackWav(file, DIRECT_UPLOAD_LIMIT)) {
        const prep = await prepareLargeWavUpload(file, onProgress)
        if (prep.repack) {
          upFile = prep.file
          repack = prep.repack
        } else {
          // 重打包失败 / 重打包后仍超限：明示「大文件改用分片上传」后原样分片
          announceFallback(file.size, onProgress, { repackNotice: prep.notice, repackFailed: !!prep.failed, repackTooBig: !!prep.tooBig })
        }
      }
      // 重打包成功的提示随每次直传进度事件带给 UI（不依赖某个阶段是否回调）
      const emit = repack
        ? (done, total, info) => onProgress?.(done, total, { ...(info || {}), repack })
        : onProgress
      // R8-04：上传成功后把本地原始音频（重打包则为 16-bit 新文件）留在本会话，编辑器导出离线混音零下载
      const finish = (res) => { try { rememberSessionAudio(res?.song?.audioUrl, upFile) } catch { /* 忽略 */ } return res }
      if (canDirectUpload(upFile.size)) {
        try {
          return finish(await tryDirectSongUpload(upFile, meta, emit, repack, rhythmPromise))
        } catch (err) {
          if (err?.code === 'ABORTED') throw err
          logDirectFallback('歌曲', err)
          // 重打包成功但直传不可用（如本地 dev 无存储直传）：回退分片时保留 repack 提示（UI 仍显示 16-bit WAV 体积）
          announceFallback(upFile.size, onProgress, repack ? { repack } : {})
        }
      }
      return finish(await legacySongUpload(upFile, meta, onProgress, rhythmPromise))
    },
    /** R8：回写节拍预分析缓存（旧歌 / 回退路径分析成功后尽力调用；POST 不自动重试，失败由调用方静默） */
    rhythm: (id, rhythm) => request('songs/rhythm', { method: 'POST', json: { id, rhythm } }),
    /** v3.25：回写人声起音缓存（起音表 + 量化波形缩略；首次分析成功后尽力调用，失败静默） */
    onsets: (id, onsets) => request('songs/onsets', { method: 'POST', json: { id, onsets } }),
    /** P2-78：回写多球声部归属缓存（紧凑 assign + 每带统计；失败静默） */
    bands: (id, bands) => request('songs/bands', { method: 'POST', json: { id, bands } }),
    create: (body) => request('songs', { method: 'POST', json: body }),
    remove: (id) => request('songs', { method: 'DELETE', query: { id } }),
  },
  videos: {
    list: (params) => request('videos', { query: params || {} }),
    get: (id) => request('videos', { query: { id } }),
    create: (body) => request('videos', { method: 'POST', json: body }),
    update: (id, body, { timeoutMs } = {}) => request(`videos/${id}`, { method: 'PUT', json: body, timeoutMs }),
    remove: (id) => request(`videos/${id}`, { method: 'DELETE' }),
    /** P2-83 批量删除：一次最多 20 个 id，返回 { deleted, failed, warnings }；前端按 10 条分批串行调用。 */
    batchDelete: (ids) => request('videos/batch-delete', { method: 'POST', json: { ids }, timeoutMs: 60000 }),
    result: (id, body) => request(`videos/${id}/result`, { method: 'POST', json: body }),
    uploadResult: (id, form) => request(`videos/${id}/upload-result`, { method: 'POST', form }),
    /** 智能上传成片（R5/R7）：≤49MiB 优先直传（签发 → XHR PUT 带百分比进度 → result 登记，R7-01 登记有界重试、R7-03 封面重试）；直传失败回退单次 / 分片；>49MiB 走分片。signal 中止：已传分片为 uploadId 临时对象，随取消作废、不登记成片。 */
    uploadResultFile: async (id, { blob, ext = 'webm', cover = null }, onProgress, signal) => {
      const mime = blob.type || (ext === 'mp4' ? 'video/mp4' : 'video/webm')
      if (canDirectUpload(blob.size)) {
        try {
          return await tryDirectVideoUpload(id, { blob, ext, cover, mime }, onProgress, signal)
        } catch (err) {
          if (err?.code === 'ABORTED' || err?.code === 'EXPORT_CANCELLED') throw err
          logDirectFallback('成片', err)
          announceFallback(blob.size, onProgress)
        }
      }
      return legacyVideoUpload(id, { blob, ext, cover, mime }, onProgress, signal)
    },
  },
  assets: {
    list: (kind) => request('assets', { query: kind ? { kind } : {} }),
    upload: (form) => request('assets', { method: 'POST', form }),
  },
  // P2-57 布局结论服务端缓存：读 ≤1200ms 硬上限（失败/超时/非 2xx 静默回落本地 + 重建）；写 ≤2500ms fire-and-forget
  layouts: {
    get: (key, videoId) => request('layouts', { method: 'GET', query: { key, ...(videoId ? { videoId } : {}) }, timeoutMs: 1200 }),
    put: (body) => request('layouts', { method: 'PUT', json: body, timeoutMs: 2500 }),
  },
  // P2-59 作品分享：作者侧开启 / 关闭 / 状态；公开只读页在 /api/share/<code>（无需登录）。
  shares: {
    byVideo: (videoId) => request(`share/by-video/${videoId}`),
    open: (videoId) => request('share/open', { method: 'POST', json: { videoId } }),
    close: (code) => request('share/close', { method: 'POST', json: { code } }),
    cover: (code, form) => request(`share/${code}/cover`, { method: 'POST', form }),
    remixInfo: (code) => request(`share/${code}/remix-info`),
    remix: (code, body) => request(`share/${code}/remix`, { method: 'POST', json: body }),
    /** E-26 创作者主页：当前访客的公开作品列表（服务端按访客隔离，只返回主动公开且成片可用的作品）。 */
    publicWorks: (params) => request('share/public-works', { query: params }),
  },
  challenges: {
    /** E-29 每周主题挑战：当前主题 + 近期主题（公开读，无需登录）。 */
    list: () => request('challenges'),
    /** 某主题的公开投稿列表（按访客聚合，只回公开可见作品摘要）。 */
    submissions: (themeId) => request(`challenges/${themeId}/submissions`),
    /** 当前访客投稿一个主动公开作品（仅归属访客；不自动公开草稿）。 */
    submit: (themeId, code) => request(`challenges/submit/${themeId}`, { method: 'POST', json: { code } }),
  },
  templates: {
    /** E-30 社区模板：已发布模板列表（公开；不泄露归属）。 */
    community: () => request('templates'),
    /** 我发布的模板（含已下架；仅归属）。 */
    mine: () => request('templates/mine'),
    /** 发布一个只含视觉 / 编排白名单字段的模板。 */
    publish: (body) => request('templates', { method: 'POST', json: body }),
    /** 更新模板（改配置即版本 +1；仅归属）。 */
    update: (id, body) => request(`templates/${id}`, { method: 'PUT', json: body }),
    /** 下架模板（作者本人；软删除）。 */
    remove: (id) => request(`templates/${id}`, { method: 'DELETE' }),
    /** 举报模板（同人同模板去重）。 */
    report: (id, body) => request(`templates/${id}/report`, { method: 'POST', json: body }),
  },
  lyrics: {
    parse: (body) => request('lyrics/parse', { method: 'POST', json: body }),
  },
  points: {
    me: () => request('points'),
    createOrder: (packageId, channel) => request('points/order', { method: 'POST', json: channel ? { packageId, channel } : { packageId } }),
    // 查单可能触发平台向支付渠道刷新；设前端超时，避免请求悬挂让支付浮层永久停在「查询中…」
    syncOrder: (orderId) => request('points/order-status', { method: 'POST', json: { orderId }, timeoutMs: 20000 }),
    /** 充值订单分页/筛选（严格按访客隔离）：{ limit, offset, status? } */
    orders: (params) => request('points/orders', { query: params }),
    /** 主动关闭本人待支付订单；关闭前后端先向平台核验，已支付则按正常入账返回 paid。 */
    closeOrder: (orderId) => request('points/order-close', { method: 'POST', json: { orderId } }),
    /** 分页流水：{ reason?, from?, to?, limit, offset } */
    ledger: (params) => request('points/ledger', { query: params }),
    /** 流水区间/类型汇总（后端聚合）：{ reason?, from?, to? } */
    ledgerSummary: (params) => request('points/ledger-summary', { query: params }),
    /** 兑换码兑换：{ code }；同访客同码幂等，重复返回 already:true。 */
    redeem: (code) => request('points/redeem', { method: 'POST', json: { code } }),
    /** 免费领积分（公众号关注奖励 / 每日签到；仅登录账号可领，奖励绑定账号）。 */
    mpStatus: () => request('points/mp-status', { method: 'POST', json: {} }),
    mpQrcode: () => request('points/mp-qrcode', { method: 'POST', json: {} }),
    mpClaimFollow: () => request('points/mp-claim-follow', { method: 'POST', json: {} }),
    mpCheckin: () => request('points/mp-checkin', { method: 'POST', json: {} }),
    /** PAY-12 高清导出：预扣（幂等 attemptId）/ 成功结算 / 失败或取消退款。 */
    exportHold: (videoId, attemptId) => request('points/export-hold', { method: 'POST', json: { videoId, attemptId } }),
    exportSettle: (videoId, attemptId) => request('points/export-settle', { method: 'POST', json: { videoId, attemptId } }),
    exportRefund: (videoId, attemptId) => request('points/export-refund', { method: 'POST', json: { videoId, attemptId } }),
  },
  /**
   * 关页/卸载路径的退款兜底：身份走自定义 header（x-visitor-id / x-adep-session），
   * sendBeacon 带不了自定义 header，故用 keepalive fetch——卸载后请求仍可继续完成；失败静默不抛错。
   * 与 `exportRefund` 同一条幂等退款接口，重复调用不会重复加积分。
   */
  exportRefundBeacon(videoId, attemptId) {
    if (!videoId || !attemptId) return
    try {
      const headers = { 'content-type': 'application/json', 'x-visitor-id': getVisitorId() }
      const token = getAccountToken()
      if (token) headers['x-adep-session'] = token
      fetch(`${BASE}/points/export-refund`, {
        method: 'POST',
        keepalive: true,
        headers,
        body: JSON.stringify({ videoId, attemptId }),
      }).catch(() => undefined)
    } catch { /* 卸载路径静默 */ }
  },
  // PAY-09 账号登录：会话查询 / 授权发起 / 换票归并 / 退出；项目 Key 只在服务端，前端只持有会话 token。
  auth: {
    /** 当前会话身份（未登录 / 已登录；失效 401 SESSION_INVALID）。 */
    me: () => request('auth/me'),
    /** 生成平台授权跳转 URL：{ redirectUri, state } → { url, state }；Key 不进入 URL。 */
    start: (params) => request('auth/adep/start', { query: params }),
    /** 一次性 code 换票并归并游客资产：{ code, mode? } → { token, account, merged }。 */
    callback: (code, mode = '') => request('auth/adep/callback', { method: 'POST', json: mode ? { code, mode } : { code } }),
    /** 撤销当前会话（幂等）；all=true 撤销该账号全部会话（退出全部设备）。 */
    logout: (all = false) => request('auth/logout', { method: 'POST', ...(all ? { json: { all: true } } : {}) }),
  },
  // PAY-05 发票：服务端代理平台发票 API，项目 Key 不下发前端；访客隔离由服务端 x-visitor-id 强制。
  invoices: {
    /** 发票抬头列表 */
    titles: () => request('invoices/titles'),
    /** 新增抬头：{ titleType, title, taxId, email, phone, address, bankName, bankAccount, isDefault } */
    createTitle: (body) => request('invoices/titles', { method: 'POST', json: body }),
    /** 修改抬头 */
    updateTitle: (titleId, body) => request(`invoices/titles/${titleId}`, { method: 'PUT', json: body }),
    /** 删除抬头 */
    deleteTitle: (titleId) => request(`invoices/titles/${titleId}`, { method: 'DELETE' }),
    /** 可开票订单（本人已支付且未开票）：{ limit, offset } */
    eligibleOrders: (params) => request('invoices/eligible-orders', { query: params }),
    /** 提交开票申请：{ titleId, orderIds, note } */
    apply: (body) => request('invoices', { method: 'POST', json: body }),
    /** 申请记录列表：{ limit, offset } */
    applications: (params) => request('invoices', { query: params }),
    /** 申请详情 */
    detail: (id) => request(`invoices/${id}`),
    /** 下载电子发票（JSON + base64：{ fileName, fileSize, contentType, dataBase64 }） */
    download: (id) => request(`invoices/${id}/file`),
  },
  // PAY-14 运营后台：所有请求必须携带管理密钥 x-ops-secret（仅本标签页 sessionStorage 保存，不落 localStorage/仓库）。
  ops: {
    dashboard: (params, secret) => request('points-ops/dashboard', { query: params, headers: { 'x-ops-secret': secret } }),
    audit: (params, secret) => request('points-ops/audit', { query: params, headers: { 'x-ops-secret': secret } }),
    createVouchers: (body, secret, actor) => request('points-ops/vouchers', { method: 'POST', json: body, headers: { 'x-ops-secret': secret, 'x-ops-actor': encodeURIComponent(actor || 'ops-admin') } }),
    setVoucherStatus: (id, status, secret, actor) => request(`points-ops/vouchers/${id}/status`, { method: 'POST', json: { status }, headers: { 'x-ops-secret': secret, 'x-ops-actor': encodeURIComponent(actor || 'ops-admin') } }),
    grant: (body, secret, actor) => request('points-ops/grants', { method: 'POST', json: body, headers: { 'x-ops-secret': secret, 'x-ops-actor': encodeURIComponent(actor || 'ops-admin') } }),
  },
  // E-29 主题挑战（管理员写接口需 x-ops-secret；公开读无需鉴权）。
  challengeOps: {
    createTheme: (body, secret) => request('challenges', { method: 'POST', json: body, headers: { 'x-ops-secret': secret } }),
    endTheme: (id, secret) => request(`challenges/${id}`, { method: 'DELETE', headers: { 'x-ops-secret': secret } }),
  },
}

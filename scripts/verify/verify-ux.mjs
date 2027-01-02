// 第 4 轮体验/性能单测（不联网、不启动浏览器）：
//   R4-01 friendlyError：英文/技术错误 → 中文友好文案；中文业务 message 原样保留；HTTP 状态码映射
//   R4-04 分片并发上传：并发 2–3 路、乱序完成、单片失败重试、4xx 不重试、onProgress 单调递增、合并接口收到全部 index
// 运行：bun run verify:ux
import { friendlyError, fmtBytes } from '../../web/src/ui.js'
import { classifyStageError } from '../../web/src/stageError.js'
import { classifyExportError, EXPORT_ERROR_TEXT } from '../../web/src/exportError.js'
import { readLayoutCache, layoutMissReason, writeLayoutCache } from '../../web/src/layoutCache.js'
import { api, UPLOAD_CHUNK_SIZE, UPLOAD_CONCURRENCY, DIRECT_UPLOAD_LIMIT, DIRECT_STALL_TIMEOUT_MS, DIRECT_REGISTER_MAX_RETRIES, prepareLargeWavUpload } from '../../web/src/api.js'
import { encodeWav16, shouldRepackWav, repackWav16, mbText, WAV_HEADER_BYTES, probeWavHeader } from '../../web/src/audioRepack.js'
import { analyzeRhythm, RHYTHM_VERSION } from '../../web/src/render/marbleRun.js'
import { RHYTHM_VERSION as SERVER_RHYTHM_VERSION, sanitizeRhythm as serverSanitizeRhythm } from '../../functions/_shared/rhythm.ts'
import {
  sanitizeRhythm, rhythmPayload, analyzeAudioBuffer, decodeAndAnalyzeRhythm, preanalyzeAudioFile,
  cachedRhythmForSong, resolveSongRhythm, RHYTHM_PREANALYZE_TIMEOUT_MS,
} from '../../web/src/rhythm.js'
import {
  fetchAudioBytes, rememberSessionAudio, releaseSessionAudio, sessionAudioFor, SESSION_AUDIO_MAX_BYTES,
} from '../../web/src/mediaSource.js'
import { DEMO_RHYTHM, DEMO_AUDIO_URL } from '../../web/src/demo.js'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const MB = 1024 * 1024
const jsonResp = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } })

// P1（审计）：共享假时钟——退避/看门狗等纯定时逻辑用虚拟时间驱动（真实墙钟零空等），
// 真实媒体、帧率、性能与网络计时保持真实。advance(ms) 按虚拟时间依次触发到期定时器；
// 用完必须 restore()，避免污染后续用例。6.8 停滞看门狗用例同此口径。
function installFakeClock() {
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  const realNow = Date.now
  let now = 0
  let seq = 0
  const timers = new Map()
  globalThis.setTimeout = (fn, ms = 0, ...args) => { const id = ++seq; timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn: () => fn(...args) }); return id }
  globalThis.clearTimeout = (id) => { timers.delete(id) }
  Date.now = () => now
  const flush = async () => { for (let i = 0; i < 300; i++) await Promise.resolve() }
  async function advance(ms) {
    const target = now + ms
    for (;;) {
      let nextId = null
      let nextAt = Infinity
      for (const [id, t] of timers) if (t.at < nextAt) { nextAt = t.at; nextId = id }
      if (nextId === null || nextAt > target) break
      now = nextAt
      const t = timers.get(nextId)
      timers.delete(nextId)
      try { t.fn() } catch { /* 忽略 */ }
      await flush()
    }
    now = target
    await flush()
  }
  return { advance, get now() { return now }, restore() { globalThis.setTimeout = realSetTimeout; globalThis.clearTimeout = realClearTimeout; Date.now = realNow } }
}

// 屏蔽被测代码里刻意的 console.warn，保持测试输出干净（同时验证技术原文确实只进了 warn）
const realWarn = console.warn
let warnCount = 0
console.warn = (...a) => { warnCount++; if (process.env.VERIFY_UX_VERBOSE) realWarn(...a) }

console.log('\n== 1. friendlyError（R4-01：原始英文错误不外泄） ==')
{
  const NET = '网络开小差了，请检查网络后重试'
  ok(friendlyError(new TypeError('Failed to fetch')) === NET, 'TypeError: Failed to fetch → 中文网络提示')
  ok(friendlyError(new TypeError('Load failed')) === NET, 'TypeError: Load failed（Safari）→ 中文网络提示')
  ok(friendlyError(Object.assign(new Error('NetworkError when attempting to fetch resource.'), { name: 'NetworkError' })) === NET, 'NetworkError → 中文网络提示')
  ok(friendlyError(Object.assign(new Error('fetch failed'), { code: 'NETWORK_ERROR' })) === NET, 'code=NETWORK_ERROR → 中文网络提示')
  ok(friendlyError(new Error('HTTP 502')) === '服务暂时不可用，请稍后重试', 'HTTP 502 → 服务暂时不可用')
  ok(friendlyError(new Error('音频获取失败（HTTP 503）')) === '服务暂时不可用，请稍后重试', '「音频获取失败（HTTP 503）」→ 服务暂时不可用')
  ok(friendlyError(new Error('HTTP 500')) === '服务暂时不可用，请稍后重试', 'HTTP 500 → 服务暂时不可用')
  ok(friendlyError(new Error('HTTP 429')) === '操作太频繁了，请稍后再试', 'HTTP 429 → 操作太频繁')
  ok(friendlyError(new Error('HTTP 404')) === '内容不存在或已被删除', 'HTTP 404 → 内容不存在或已被删除')
  ok(friendlyError(new Error('HTTP 403')) === '没有权限执行此操作，请刷新页面后重试', 'HTTP 403 → 没有权限')
  ok(friendlyError(new Error('HTTP 400')) === '请求没有成功，请稍后重试', 'HTTP 400 → 请求没有成功')
  ok(friendlyError(Object.assign(new Error('signal timed out'), { name: 'TimeoutError' })) === '请求超时了，请检查网络后重试', 'TimeoutError → 请求超时')
  ok(friendlyError(new Error('缺少第 2/5 片，请重新上传')) === '缺少第 2/5 片，请重新上传', '中文业务 message 原样保留（分片缺失）')
  ok(friendlyError(new Error('当前作品还没有关联音频')) === '当前作品还没有关联音频', '中文业务 message 原样保留（无音频）')
  ok(friendlyError(new Error('把 3 个字删掉 1 个')) === '把 3 个字删掉 1 个', '含数字的中文业务 message 不被误判为状态码')
  ok(friendlyError(new Error('AUDIO_PROXY_FAILED')) === '操作失败，请稍后重试', '纯英文未知错误 → 中文兜底（不透出原文）')
  ok(friendlyError('Failed to fetch') === NET, '字符串 "Failed to fetch" → 中文网络提示')
  ok(friendlyError(null) === '操作失败，请稍后重试', '空值 → 兜底文案')
  ok(friendlyError(new Error('boom'), '连接失败，请检查地址与密钥后重试') === '连接失败，请检查地址与密钥后重试', '自定义兜底文案生效')
  // 不泄漏英文原文：常见技术错误输出必须含中文且不含英文原句
  const leaks = ['Failed to fetch', 'Load failed', 'NetworkError', 'AUDIO_PROXY_FAILED', 'HTTP 502', 'Unexpected token <'].filter((raw) => {
    const out = friendlyError(new Error(raw))
    return /Failed to fetch|Load failed|NetworkError|AUDIO_PROXY_FAILED|HTTP 502|Unexpected token/.test(out)
  })
  ok(leaks.length === 0, `任何常见技术错误输出都不含英文原文：${JSON.stringify(leaks)}`)
  ok(warnCount >= 20, `技术原文仍写入 console.warn 供排查（${warnCount} 次）`)
  ok(fmtBytes(512) === '512 B' && fmtBytes(2048) === '2 KB' && fmtBytes(3 * MB) === '3.0 MB', 'fmtBytes 字节格式化')
}

// ---------- 2. 分片并发上传（R4-04） ----------
const realFetch = globalThis.fetch
// 极简 mock：记录每次分片请求的 index / uploadId / size，按 index 注入延迟 / 失败，统计并发峰值
function setupMock({ delays = {}, failures = {}, onComplete } = {}) {
  const log = { chunkCalls: [], completeCalls: [], inflight: 0, maxInflight: 0, endOrder: [], attempts: {} }
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    if (u.includes('-chunk')) {
      const fd = init.body
      const index = Number(fd.get('index'))
      const total = Number(fd.get('total'))
      const uploadId = String(fd.get('uploadId'))
      const size = fd.get('chunk')?.size || 0
      log.chunkCalls.push({ index, total, uploadId, size })
      log.attempts[index] = (log.attempts[index] || 0) + 1
      log.inflight++
      log.maxInflight = Math.max(log.maxInflight, log.inflight)
      try {
        await sleep(delays[index] ?? 20)
        const plan = failures[index]
        if (plan && log.attempts[index] <= plan.times) {
          if (plan.kind === 'http') return jsonResp({ ok: false, error: plan.error || 'UPSTREAM', message: plan.message }, plan.status)
          throw new TypeError(plan.error || 'Failed to fetch')
        }
        return jsonResp({ ok: true, index, total, uploadId, size })
      } finally {
        log.inflight--
        log.endOrder.push(index)
      }
    }
    log.completeCalls.push({ url: u, body: init.body })
    await sleep(10)
    return onComplete ? onComplete(u, init) : jsonResp({ ok: true })
  }
  return log
}

console.log('\n== 2. 分片并发上传：乱序完成 + 进度（R4-04） ==')
{
  const size = UPLOAD_CHUNK_SIZE * 2 + 1 * MB // 7MB → 3 片（3MB / 3MB / 1MB）
  const file = new File([new Uint8Array(size)], 'big-song.wav', { type: 'audio/wav' })
  const log = setupMock({
    // 故意让 index 0 最慢、index 2 较快：完成顺序 2 → 1 → 0，检验与 index 顺序无关
    delays: { 0: 140, 1: 60, 2: 25 },
    onComplete: (u, init) => {
      const body = JSON.parse(init.body)
      log.parsedComplete = body
      const got = new Set(log.chunkCalls.map((c) => c.index))
      log.allBeforeComplete = [0, 1, 2].every((i) => got.has(i))
      log.sameUploadId = log.chunkCalls.every((c) => c.uploadId === body.uploadId)
      return jsonResp({ ok: true, song: { id: 'id_mock_song', title: '大文件', audioParts: { mime: 'audio/wav', urls: ['p0', 'p1', 'p2'] } } })
    },
  })
  const progress = []
  const res = await api.songs.uploadFile(file, { title: '大文件', durationMs: 60000 }, (done, total) => progress.push([done, total]))
  ok(res.song?.id === 'id_mock_song', 'uploadFile 分片上传 → upload-complete 成功返回 song')
  ok(log.chunkCalls.length === 3, `7MB 切成 3 片（每片 ≤ 3MB）：${log.chunkCalls.map((c) => c.size).join('/')}`)
  ok(log.chunkCalls.every((c) => c.size <= UPLOAD_CHUNK_SIZE), '每片大小 ≤ UPLOAD_CHUNK_SIZE（3MB）')
  ok(log.chunkCalls.map((c) => c.index).sort().join(',') === '0,1,2' && log.sameUploadId, '3 片 index 0/1/2 齐全且共用同一 uploadId')
  ok(log.maxInflight >= 2 && log.maxInflight <= UPLOAD_CONCURRENCY, `并发上传（峰值 ${log.maxInflight} 路，上限 ${UPLOAD_CONCURRENCY}）`)
  ok(log.endOrder.join(',') !== '0,1,2', `乱序完成也能正确合并（完成顺序 ${log.endOrder.join('→')}）`)
  ok(log.allBeforeComplete && log.parsedComplete?.total === 3 && log.parsedComplete?.filename === 'big-song.wav', 'upload-complete 在全部 3 片落存储后才调用，且带 total/filename')
  ok(progress.length === 3 && progress.every(([d, t], i) => t === 3 && d === i + 1), `onProgress 单调回报已完成片数：${JSON.stringify(progress)}`)
  ok(log.completeCalls.length === 1, '合并接口只调用一次')
}

console.log('\n== 3. 成片并发上传：失败重试 / 4xx 不重试（R4-04） ==')
{
  const blob = new Blob([new Uint8Array(UPLOAD_CHUNK_SIZE * 2 + 1024)], { type: 'video/webm' }) // 3 片
  const log = setupMock({
    delays: { 0: 80, 1: 40, 2: 20 },
    failures: { 1: { times: 2, kind: 'http', status: 502, error: 'UPSTREAM' } }, // 第 1 片前两次 502，第 3 次成功
    onComplete: (u, init) => {
      log.completeForm = init.body
      return jsonResp({ ok: true, video: { id: 'id_mock_video', status: 'exported', resultParts: { mime: 'video/webm', urls: ['r0', 'r1', 'r2'] } } })
    },
  })
  const progress = []
  const cover = new File([new Uint8Array(64)], 'cover.jpg', { type: 'image/jpeg' })
  const res = await api.videos.uploadResultFile('id_mock_video', { blob, ext: 'webm', cover }, (done, total) => progress.push([done, total]))
  ok(res.video?.status === 'exported', 'uploadResultFile 分片上传成功 → 返回 exported 记录')
  ok(log.attempts[1] === 3, `第 1 片 502 两次后第 3 次成功（attempts=${JSON.stringify(log.attempts)}）`)
  ok(log.chunkCalls.length === 5 && log.chunkCalls.filter((c) => c.index === 1).length === 3 && log.chunkCalls.filter((c) => c.index !== 1).length === 2, '重试只重发失败的那一片（成功 3 片 + 第 1 片重试 2 次 = 5 次分片请求）')
  ok(progress.length === 3 && progress[2][0] === 3 && progress[2][1] === 3, `onProgress 只在成功片完成时递增：${JSON.stringify(progress)}`)
  ok(String(log.completeForm?.get('uploadId') || '').length >= 8 && log.completeForm?.get('mime') === 'video/webm' && !!log.completeForm?.get('cover'), 'upload-result-complete 带 uploadId / mime / cover')
  ok(log.maxInflight <= UPLOAD_CONCURRENCY, `重试期间并发不超过 ${UPLOAD_CONCURRENCY} 路（峰值 ${log.maxInflight}）`)
}
{
  const blob = new Blob([new Uint8Array(UPLOAD_CHUNK_SIZE * 2 + 1024)], { type: 'video/webm' })
  const log = setupMock({
    delays: { 0: 20, 1: 20, 2: 20 },
    failures: { 2: { times: 9, kind: 'http', status: 400, error: 'CHUNK_TOO_LARGE', message: '分片超过 4MB 上限' } },
  })
  let caught = null
  try { await api.videos.uploadResultFile('id_x', { blob, ext: 'webm' }, () => {}) } catch (e) { caught = e }
  ok(caught && caught.message === '分片超过 4MB 上限' && caught.status === 400, `4xx 业务错误直接抛给上层：${caught?.message}`)
  ok(log.attempts[2] === 1 && log.completeCalls.length === 0, '4xx 不重试、不调用合并接口')
  ok(friendlyError(caught) === '分片超过 4MB 上限', '抛出的业务错误经 friendlyError 原样展示中文')
}

console.log('\n== 4. 小文件仍走单次上传（≤3MB 兼容路径） ==')
{
  let calls = []
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), isForm: init.body instanceof FormData })
    return jsonResp({ ok: true, song: { id: 'id_small', audioParts: null } })
  }
  const small = new File([new Uint8Array(1024)], 'small.m4a', { type: 'audio/mp4' })
  const progress = []
  const res = await api.songs.uploadFile(small, { title: '小文件' }, (d, t) => progress.push([d, t]))
  ok(res.song?.id === 'id_small' && calls.length === 1 && /\/api\/songs\/upload$/.test(calls[0].url) && calls[0].isForm, '≤3MB 歌曲走单次 POST /api/songs/upload')
  ok(progress.length === 1 && progress[0][0] === 1 && progress[0][1] === 1, '单次上传也回报 onProgress(1,1)')
  calls = []
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), isForm: init.body instanceof FormData })
    return jsonResp({ ok: true, video: { id: 'id_v', status: 'exported', resultParts: null } })
  }
  const smallV = new Blob([new Uint8Array(2048)], { type: 'video/webm' })
  await api.videos.uploadResultFile('id_v', { blob: smallV, ext: 'webm', cover: null }, () => {})
  ok(calls.length === 1 && /\/api\/videos\/id_v\/upload-result$/.test(calls[0].url) && calls[0].isForm, '≤3MB 成片走单次 POST /api/videos/:id/upload-result')
}

console.log('\n== 5. request 层网络错误 / 响应异常归一（R4-01） ==')
{
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
  let e1 = null
  try { await api.videos.list() } catch (e) { e1 = e }
  ok(e1?.code === 'NETWORK_ERROR' && e1?.message === 'Failed to fetch', '网络层异常 → code=NETWORK_ERROR（保留原始 message 供 console）')
  ok(friendlyError(e1) === '网络开小差了，请检查网络后重试', '经 friendlyError 转成中文网络提示')

  globalThis.fetch = async () => new Response('<html>502 Bad Gateway</html>', { status: 200, headers: { 'content-type': 'text/html' } })
  let e2 = null
  try { await api.videos.list() } catch (e) { e2 = e }
  ok(e2?.code === 'BAD_RESPONSE' && /服务响应异常/.test(e2?.message || ''), '2xx 但非 JSON 响应 → BAD_RESPONSE（不再当成功返回空对象）')
  ok(friendlyError(e2) === e2.message, 'BAD_RESPONSE 的中文文案原样展示')

  globalThis.fetch = async () => jsonResp({ ok: false, error: 'HTTP_502', message: 'HTTP 502' }, 502)
  let e3 = null
  try { await api.videos.list() } catch (e) { e3 = e }
  ok(e3?.status === 502 && friendlyError(e3) === '服务暂时不可用，请稍后重试', 'HTTP 502 响应 → friendlyError 中文提示')
}

// ---------- 6. R5 直传优先（平台 ST-125）：XHR PUT 进度 / 登记 / 失败回退 / >49MiB 重打包或分片 ----------
const realXHR = globalThis.XMLHttpRequest
function installMockXHR(handler) {
  const calls = []
  class MockXHR {
    constructor() { this.headers = {}; this.upload = {}; this.status = 0; this.timeout = 0 }
    open(method, url) { this.method = method; this.url = url }
    setRequestHeader(k, v) { this.headers[String(k).toLowerCase()] = v }
    send(body) {
      const rec = { method: this.method, url: this.url, headers: { ...this.headers }, body }
      calls.push(rec)
      const plan = handler(rec, calls.length - 1) || {}
      const steps = plan.steps || [25, 60, 100]
      let i = 0
      const tick = () => {
        if (i < steps.length) {
          const pct = steps[i++]
          try { this.upload.onprogress?.({ lengthComputable: true, loaded: pct, total: 100 }) } catch { /* 忽略 */ }
          setTimeout(tick, 4)
          return
        }
        // R6-01：支持 abort / timeout 注入（除 networkError / HTTP status 之外）
        if (plan.abort) { this.onabort?.(); return }
        if (plan.timeout) { this.ontimeout?.(); return }
        if (plan.networkError) { this.onerror?.(); return }
        this.status = plan.status ?? 201
        this.onload?.()
      }
      setTimeout(tick, 4)
    }
  }
  globalThis.XMLHttpRequest = MockXHR
  return { calls, restore: () => { if (realXHR === undefined) delete globalThis.XMLHttpRequest; else globalThis.XMLHttpRequest = realXHR } }
}

console.log('\n== 6. R5 直传优先：≤45MB 签发 → XHR PUT（带进度）→ 登记（R5） ==')
{
  const putUrl = 'https://adep.top/api/v1/projects/0e8976ca/files/songs%2Fup_up_abcdef0123456789.m4a?x-expires=999&x-signature=abc&x-prefix=songs%2F&x-visibility=public'
  const fetches = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    fetches.push({ url: u, method: init.method || 'GET', body: init.body })
    if (u === '/api/songs/upload-url') return jsonResp({ ok: true, uploadId: 'up_abcdef0123456789', path: 'songs/up_up_abcdef0123456789.m4a', uploadUrl: putUrl, expiresAt: '2026-12-21T00:00:00Z', mime: 'audio/mp4' })
    if (u === '/api/songs/upload-complete') return jsonResp({ ok: true, song: { id: 'id_direct', audioUrl: 'https://adep.top/api/v1/projects/0e8976ca/files/songs%2Fup_up_abcdef0123456789.m4a', audioParts: null } })
    throw new Error('意外的 fetch：' + u)
  }
  const xhr = installMockXHR(() => ({ status: 201, steps: [10, 45, 88, 100] }))
  const file = new File([new Uint8Array(10 * MB)], '夜曲.m4a', { type: 'audio/mp4' })
  const progress = []
  const res = await api.songs.uploadFile(file, { title: '直传歌曲', durationMs: 30000 }, (done, total, info) => progress.push({ done, total, ...info }))
  xhr.restore()
  ok(res.song?.id === 'id_direct', '10MB 歌曲直传成功返回 song（不经云函数字节上传）')
  ok(fetches.length === 2 && fetches[0].url === '/api/songs/upload-url' && fetches[1].url === '/api/songs/upload-complete', `直传只发 2 次 JSON 请求（签发 + 登记），无分片请求：${fetches.map((f) => f.url).join(' → ')}`)
  ok(xhr.calls.length === 1 && xhr.calls[0].method === 'PUT' && xhr.calls[0].url === putUrl && xhr.calls[0].body === file, 'XHR PUT 直接发到签名 uploadUrl（字节不过云函数）')
  ok(xhr.calls[0].headers['content-type'] === 'audio/mp4' && !('x-visitor-id' in xhr.calls[0].headers), 'PUT 只带 content-type（不携带 x-visitor-id 等触发平台预检拒绝的额外头）')
  const putQuery = new URL(putUrl).searchParams
  ok(putQuery.get('x-visibility') === 'public' && putQuery.get('x-prefix') === 'songs/' && putQuery.get('x-signature') === 'abc', 'PUT URL 原样保留 x-visibility=public / x-prefix / x-signature')
  const dirProg = progress.filter((p) => p.phase === 'direct')
  ok(dirProg.length >= 3 && dirProg.some((p) => p.pct === 10) && dirProg.some((p) => p.pct === 88) && dirProg.at(-1).pct === 100, `直传 onProgress 回报字节百分比（0→100）：${dirProg.map((p) => p.pct).join(',')}`)
  const completeBody = JSON.parse(fetches[1].body)
  ok(completeBody.uploadId === 'up_abcdef0123456789' && completeBody.path === 'songs/up_up_abcdef0123456789.m4a' && completeBody.total === undefined && completeBody.title === '直传歌曲', 'upload-complete 带 uploadId/path 且不带 total（直传单文件登记）')
}
{
  // 成片 + 封面：14MB 直传单文件（不再分片）
  const mk = (p) => `https://adep.top/api/v1/projects/0e8976ca/files/${encodeURIComponent(p)}?x-expires=999&x-signature=abc&x-prefix=videos%2F&x-visibility=public`
  const fetches = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    fetches.push({ url: u, init })
    if (u === '/api/videos/id_v/upload-url') {
      return jsonResp({
        ok: true, uploadId: 'vidup_0123456789', path: 'videos/id_v.webm', uploadUrl: mk('videos/id_v.webm'), mime: 'video/webm',
        cover: { uploadId: 'covup_0123456789', path: 'videos/id_v-cover.jpg', uploadUrl: mk('videos/id_v-cover.jpg') },
      })
    }
    if (u === '/api/videos/id_v/result') return jsonResp({ ok: true, video: { id: 'id_v', status: 'exported', resultUrl: 'https://adep.top/api/v1/projects/0e8976ca/files/videos%2Fid_v.webm', resultParts: null } })
    throw new Error('意外的 fetch：' + u)
  }
  const xhr = installMockXHR(() => ({ status: 201, steps: [20, 50, 100] }))
  const blob = new Blob([new Uint8Array(14 * MB)], { type: 'video/webm' })
  const cover = new Blob([new Uint8Array(1024)], { type: 'image/jpeg' })
  const progress = []
  const res = await api.videos.uploadResultFile('id_v', { blob, ext: 'webm', cover }, (done, total, info) => progress.push({ done, total, ...info }))
  xhr.restore()
  ok(res.video?.status === 'exported' && res.video.resultParts === null, '14MB 成片直传登记成功（单文件，无 resultParts）')
  ok(xhr.calls.length === 2 && xhr.calls[0].body === blob && xhr.calls[1].body === cover && xhr.calls.every((c) => c.method === 'PUT'), '成片 + 封面各自一次 XHR PUT 直传（不发分片请求）')
  const resultBody = JSON.parse(fetches.find((f) => f.url === '/api/videos/id_v/result').init.body)
  ok(resultBody.uploadId === 'vidup_0123456789' && resultBody.coverUploadId === 'covup_0123456789' && resultBody.coverPath === 'videos/id_v-cover.jpg' && resultBody.resultUrl === undefined, 'result 登记带 uploadId + coverUploadId + coverPath（不传客户端 URL）')
  ok(progress.at(-1).pct === 100 && progress.some((p) => p.phase === 'direct' && p.pct === 50), `成片直传 onProgress 百分比：${progress.map((p) => p.pct).join(',')}`)
}
{
  // 回退 1：PUT 403（CORS / 签名失效）→ 自动回退旧的单次 multipart 上传（小文件）
  const fetches = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    fetches.push(u)
    if (u === '/api/songs/upload-url') return jsonResp({ ok: true, uploadId: 'up_abcdef0123456789', path: 'songs/up_up_abcdef0123456789.m4a', uploadUrl: 'https://adep.top/put', expiresAt: '' })
    if (u === '/api/songs/upload') return jsonResp({ ok: true, song: { id: 'id_legacy_small', audioParts: null } })
    throw new Error('意外的 fetch：' + u)
  }
  const xhr = installMockXHR(() => ({ status: 403 }))
  const file = new File([new Uint8Array(2 * MB)], 'small.m4a', { type: 'audio/mp4' })
  const res = await api.songs.uploadFile(file, { title: '回退' }, () => {})
  xhr.restore()
  ok(res.song?.id === 'id_legacy_small' && fetches.join(',') === '/api/songs/upload-url,/api/songs/upload', `PUT 403 → 自动回退单次 multipart 上传：${fetches.join(' → ')}`)
  ok(xhr.calls.length === 1, 'R6-01：PUT 403 是确定性拒绝 → 不重试（只发 1 次 PUT、只签发 1 次）')
}
{
  // 回退 2：运行时不支持直传（DIRECT_UPLOAD_UNAVAILABLE，本地旧环境）→ 10MB 走 3MB 分片
  const log = setupMock({ delays: { 0: 5, 1: 5, 2: 5, 3: 5 } })
  // 覆盖 upload-url 响应：返回 DIRECT_UPLOAD_UNAVAILABLE（不计入 completeCalls）
  const inner = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).endsWith('/upload-url')) return jsonResp({ ok: false, code: 'DIRECT_UPLOAD_UNAVAILABLE', message: '当前运行环境暂不支持直传' })
    return inner(url, init)
  }
  const xhr = installMockXHR(() => ({ status: 201 }))
  const file = new File([new Uint8Array(10 * MB)], 'song10m.wav', { type: 'audio/wav' })
  const res = await api.songs.uploadFile(file, { title: '回退分片' }, () => {})
  xhr.restore()
  ok(res.ok === true && xhr.calls.length === 0 && log.chunkCalls.length === 4, `直传不可用 → 自动回退 3MB 分片上传（${log.chunkCalls.length} 片，无 PUT）`)
}
{
  // 回退 3：登记失败（对象缺失等 4xx）→ 自动回退旧路径
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    calls.push(u)
    if (u === '/api/songs/upload-url') return jsonResp({ ok: true, uploadId: 'up_abcdef0123456789', path: 'songs/up_up_abcdef0123456789.m4a', uploadUrl: 'https://adep.top/put', expiresAt: '' })
    if (u === '/api/songs/upload-complete') return jsonResp({ ok: false, error: 'UPLOAD_OBJECT_MISSING', message: '未在存储中找到已上传的文件，请重新上传' }, 400)
    if (u === '/api/songs/upload') return jsonResp({ ok: true, song: { id: 'id_after_reg_fail', audioParts: null } })
    throw new Error('意外的 fetch：' + u)
  }
  const xhr = installMockXHR(() => ({ status: 201, steps: [100] }))
  const file = new File([new Uint8Array(1 * MB)], 'regfail.m4a', { type: 'audio/mp4' })
  const res = await api.songs.uploadFile(file, { title: '登记失败回退' }, () => {})
  xhr.restore()
  ok(res.song?.id === 'id_after_reg_fail' && calls.join(',') === '/api/songs/upload-url,/api/songs/upload-complete,/api/songs/upload', `登记失败 → 回退兼容上传：${calls.join(' → ')}`)
}
{
  // >49MiB 的 .wav（R7-04）：先尝试客户端 16-bit 重打包；当前 bun 环境无音频解码器 → 解码失败回退分片并明示「大文件改用分片上传」
  const bigSize = DIRECT_UPLOAD_LIMIT + 1 * MB // 50MiB → 17 片
  const log = setupMock({ delays: {} })
  const inner = globalThis.fetch
  let uploadUrlAsked = 0
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).endsWith('/upload-url')) { uploadUrlAsked++; return jsonResp({ ok: false, code: 'DIRECT_UPLOAD_UNAVAILABLE' }) }
    return inner(url, init)
  }
  const xhr = installMockXHR(() => ({ status: 201 }))
  const file = new File([new Uint8Array(bigSize)], 'long-180s.wav', { type: 'audio/wav' })
  const progress = []
  const res = await api.songs.uploadFile(file, { title: '超限走分片' }, (d, t, info) => progress.push({ ...info }))
  xhr.restore()
  const expectParts = Math.ceil(bigSize / UPLOAD_CHUNK_SIZE)
  ok(res.ok === true && uploadUrlAsked === 0 && xhr.calls.length === 0, '>49MiB 的 .wav：重打包不可用时不请求 upload-url、不尝试 PUT（直接走分片）')
  ok(log.chunkCalls.length === expectParts && log.maxInflight <= UPLOAD_CONCURRENCY, `50MiB 切成 ${expectParts} 片并发上传（峰值 ${log.maxInflight} 路）`)
  ok(progress.some((p) => p.phase === 'repack') && progress.some((p) => p.fallback === true && p.repackNotice === '大文件改用分片上传'), '重打包失败 → 先提示 phase=repack，再发布 fallback + repackNotice「大文件改用分片上传」')
}

console.log('\n== 6.5 R6-01 直传 PUT 有界重试（网络波动 / 5xx / 403 / ABORTED / 回退分片） ==')
{
  // 6.5.1 网络错误后重试成功：每次重试都重新 POST upload-url（新 uploadId + 新签名 URL），只登记 1 次，进度不归零
  // P1（审计）：本 case 刻意保留真实时钟——与假时钟用例互为对照，证明真实 setTimeout 路径下退避同样成立（不虚拟化全部）。
  let issueSeq = 0
  const fetches = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    fetches.push({ url: u, body: init.body ? JSON.parse(init.body) : null })
    if (u === '/api/songs/upload-url') {
      issueSeq++
      const id = `up_retry_${String(issueSeq).padStart(4, '0')}`
      return jsonResp({ ok: true, uploadId: id, path: `songs/${id}.m4a`, uploadUrl: `https://adep.top/put/${id}?x-visibility=public`, expiresAt: '', mime: 'audio/mp4' })
    }
    if (u === '/api/songs/upload-complete') return jsonResp({ ok: true, song: { id: 'id_retry_ok', audioParts: null } })
    throw new Error('意外的 fetch：' + u)
  }
  const xhr = installMockXHR((rec, i) => (i === 0 ? { networkError: true, steps: [44] } : { status: 201, steps: [60, 100] }))
  const file = new File([new Uint8Array(8 * MB)], 'retry.m4a', { type: 'audio/mp4' })
  const progress = []
  const t0 = Date.now()
  const res = await api.songs.uploadFile(file, { title: '重试成功' }, (done, total, info) => progress.push({ done, total, ...info }))
  const elapsed = Date.now() - t0
  xhr.restore()
  ok(res.song?.id === 'id_retry_ok', '网络错误后重试成功：仍走直传返回 song')
  const issueCalls = fetches.filter((f) => f.url === '/api/songs/upload-url')
  const completeCalls = fetches.filter((f) => f.url === '/api/songs/upload-complete')
  ok(issueCalls.length === 2 && completeCalls.length === 1, `重试前重新 POST upload-url（签发 2 次），登记只发 1 次：签发 ${issueCalls.length} / 登记 ${completeCalls.length}`)
  ok(xhr.calls.length === 2 && xhr.calls[0].url !== xhr.calls[1].url && xhr.calls[0].url.includes('up_retry_0001') && xhr.calls[1].url.includes('up_retry_0002'), '第 2 次 PUT 使用重新签发的新 uploadId / 新 URL（不复用旧凭证）')
  ok(completeCalls[0].body.uploadId === 'up_retry_0002' && completeCalls[0].body.path === 'songs/up_retry_0002.m4a', '登记使用最后一次签发的 uploadId / path')
  ok(elapsed >= 900 && elapsed < 3000, `首次重试退避约 1s（实测 ${elapsed}ms）`)
  const retryProg = progress.filter((p) => p.retry)
  ok(retryProg.length >= 1 && retryProg.some((p) => p.retry.attempt === 1 && p.retry.max === 2 && p.pct === 44), `重试期间进度保持上一次 44% 并带 retry={attempt:1,max:2}（不归零）：${JSON.stringify(retryProg.slice(0, 3).map((p) => ({ pct: p.pct, retry: p.retry })))}`)
  const directPcts = progress.filter((p) => p.phase === 'direct').map((p) => p.pct)
  ok(directPcts.every((v, i) => i === 0 || v >= directPcts[i - 1]), `直传进度单调不回升：${directPcts.join(',')}`)
  ok(progress.at(-1).pct === 100 && progress.at(-1).phase === 'direct', '最终回报 100%')
}
{
  // 6.5.2 TIMEOUT 可重试：超时一次后重试成功
  let n = 0
  const fetches = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    fetches.push(u)
    if (u === '/api/songs/upload-url') { n++; return jsonResp({ ok: true, uploadId: `up_to_${n}`, path: `songs/up_to_${n}.m4a`, uploadUrl: `https://adep.top/put/to-${n}` }) }
    if (u === '/api/songs/upload-complete') return jsonResp({ ok: true, song: { id: 'id_timeout_retry', audioParts: null } })
    throw new Error('意外的 fetch：' + u)
  }
  const xhr = installMockXHR((rec, i) => (i === 0 ? { timeout: true, steps: [30] } : { status: 201, steps: [100] }))
  const file = new File([new Uint8Array(2 * MB)], 'timeout.m4a', { type: 'audio/mp4' })
  const res = await api.songs.uploadFile(file, { title: '超时重试' }, () => {})
  xhr.restore()
  ok(res.song?.id === 'id_timeout_retry' && xhr.calls.length === 2 && fetches.filter((u) => u === '/api/songs/upload-url').length === 2, 'TIMEOUT 属于可重试错误：重新签发后重试成功（2 次 PUT / 2 次签发）')
}
{
  // 6.5.3 HTTP 5xx 可重试：503 一次后成功
  let n = 0
  globalThis.fetch = async (url) => {
    const u = String(url)
    if (u === '/api/songs/upload-url') { n++; return jsonResp({ ok: true, uploadId: `up_5xx_${n}`, path: `songs/up_5xx_${n}.m4a`, uploadUrl: `https://adep.top/put/5xx-${n}` }) }
    if (u === '/api/songs/upload-complete') return jsonResp({ ok: true, song: { id: 'id_5xx_retry', audioParts: null } })
    throw new Error('意外的 fetch：' + u)
  }
  const xhr = installMockXHR((rec, i) => (i === 0 ? { status: 503, steps: [50] } : { status: 201, steps: [100] }))
  const file = new File([new Uint8Array(2 * MB)], 's5xx.m4a', { type: 'audio/mp4' })
  const res = await api.songs.uploadFile(file, { title: '5xx 重试' }, () => {})
  xhr.restore()
  ok(res.song?.id === 'id_5xx_retry' && xhr.calls.length === 2 && n === 2, 'HTTP 503 属于可重试错误：重新签发后重试成功（2 次 PUT / 2 次签发）')
}
{
  // 6.5.4 连续 3 次网络错误（首次 + 2 次重试）→ 回退 3MB 分片；退避 1s + 2s；回退前发布「改用分片上传」提示（不静默跳变）
  const fetchLog = []
  const log = setupMock({
    delays: { 0: 5, 1: 5, 2: 5, 3: 5 },
    onComplete: (u, init) => { log.completeBody = JSON.parse(init.body); return jsonResp({ ok: true, song: { id: 'id_fallback_chunks', audioParts: { mime: 'audio/wav', urls: ['p0', 'p1', 'p2', 'p3'] } } }) },
  })
  const inner = globalThis.fetch
  let issueCount = 0
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    if (u === '/api/songs/upload-url') {
      issueCount++
      fetchLog.push(`issue${issueCount}`)
      return jsonResp({ ok: true, uploadId: `up_net_${issueCount}`, path: `songs/up_net_${issueCount}.wav`, uploadUrl: `https://adep.top/put/net-${issueCount}` })
    }
    fetchLog.push(u)
    return inner(url, init)
  }
  const xhr = installMockXHR(() => ({ networkError: true, steps: [44] }))
  const file = new File([new Uint8Array(10 * MB)], 'net3.wav', { type: 'audio/wav' })
  const progress = []
  // P1（审计）：退避 1s + 2s 走假时钟（虚拟 ~3s，真实墙钟零空等），请求次数/幂等/回退证据不变
  const clock = installFakeClock()
  let res = null, err = null, done = false
  api.songs.uploadFile(file, { title: '三次网络错误' }, (done_, total, info) => progress.push({ done: done_, total, ...info })).then((r) => { res = r }, (e) => { err = e }).then(() => { done = true })
  for (let k = 0; k < 800 && !done; k++) await clock.advance(500)
  const elapsed = clock.now
  clock.restore()
  xhr.restore()
  ok(!err, `三次网络错误最终回退分片成功${err ? '（' + err.message + '）' : ''}`)
  ok(issueCount === 3 && xhr.calls.length === 3, `首次 + 最多重试 2 次 = 3 次 PUT，每次都重新签发（签发 ${issueCount} / PUT ${xhr.calls.length}）`)
  ok(new Set(xhr.calls.map((c) => c.url)).size === 3, '3 次 PUT 分别用 3 个新 uploadId 的签名 URL')
  ok(elapsed >= 2800 && elapsed < 6000, `退避 1s + 2s 后放弃（实测 ${elapsed}ms）`)
  ok(!err && res?.ok === true && res.song?.id === 'id_fallback_chunks' && log.chunkCalls.length === 4, `全部失败才回退：10MB 切成 4 片走分片上传并成功${err ? '（' + err.message + '）' : ''}`)
  const fb = progress.find((p) => p.phase === 'chunks' && p.fallback === true)
  ok(!!fb && fb.pct === 0 && fb.total === 4, `回退分片前发布 fallback 事件（phase=chunks, fallback=true, total=4）→ UI 显示「改用分片上传 1/4」：${JSON.stringify(fb)}`)
  const lastIssued = progress.filter((p) => p.phase === 'direct').map((p) => p.pct)
  ok(lastIssued.includes(44) && lastIssued.every((v, i) => i === 0 || v >= lastIssued[i - 1]), `重试期间进度停在 44% 不归零：${lastIssued.join(',')}`)
  ok(progress.at(-1).phase === 'chunks' && progress.at(-1).total === 4 && progress.at(-1).done === 4, '回退后回报分片进度（done/total）')
}
{
  // 6.5.5 ABORTED（用户取消）不重试也不回退
  const fetches = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    fetches.push(u)
    if (u === '/api/songs/upload-url') return jsonResp({ ok: true, uploadId: 'up_abort_0001', path: 'songs/up_abort_0001.m4a', uploadUrl: 'https://adep.top/put/abort-1' })
    throw new Error('意外的 fetch（ABORTED 后不应回退）：' + u)
  }
  const xhr = installMockXHR(() => ({ abort: true, steps: [20] }))
  const file = new File([new Uint8Array(2 * MB)], 'abort.m4a', { type: 'audio/mp4' })
  let caught = null
  try { await api.songs.uploadFile(file, { title: '取消' }, () => {}) } catch (e) { caught = e }
  xhr.restore()
  ok(caught?.code === 'ABORTED', 'ABORTED 原样抛给上层（用户主动取消）')
  ok(xhr.calls.length === 1 && fetches.join(',') === '/api/songs/upload-url', 'ABORTED 不重试（1 次 PUT / 1 次签发）也不回退兼容上传')
}
{
  // 6.5.6 成片直传同样有界重试（封面 PUT 失败仍不影响成片登记）
  let n = 0
  const fetches = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    fetches.push({ u, body: init.body ? JSON.parse(init.body) : null })
    if (u === '/api/videos/id_r6/upload-url') {
      n++
      return jsonResp({
        ok: true, uploadId: `vr6_${n}`, path: 'videos/id_r6.webm', uploadUrl: `https://adep.top/put/vr6-${n}`, mime: 'video/webm',
        cover: { uploadId: `cr6_${n}`, path: 'videos/id_r6-cover.jpg', uploadUrl: `https://adep.top/put/cr6-${n}` },
      })
    }
    if (u === '/api/videos/id_r6/result') return jsonResp({ ok: true, video: { id: 'id_r6', status: 'exported', resultParts: null } })
    throw new Error('意外的 fetch：' + u)
  }
  // PUT 0（成片）网络错误 → 重试；PUT 1（成片重试成功）；PUT 2（封面）403 → 跳过封面但成片照常登记
  const xhr = installMockXHR((rec, i) => (i === 0 ? { networkError: true, steps: [44] } : i === 1 ? { status: 201, steps: [100] } : { status: 403, steps: [10] }))
  const blob = new Blob([new Uint8Array(14 * MB)], { type: 'video/webm' })
  const cover = new Blob([new Uint8Array(1024)], { type: 'image/jpeg' })
  const progress = []
  const res = await api.videos.uploadResultFile('id_r6', { blob, ext: 'webm', cover }, (done, total, info) => progress.push({ done, total, ...info }))
  xhr.restore()
  const reg = fetches.find((f) => f.u === '/api/videos/id_r6/result')
  ok(res.video?.status === 'exported' && n === 2 && xhr.calls.filter((c) => c.body === blob).length === 2, '成片直传网络错误后重试成功（成片 PUT 2 次 / 签发 2 次）')
  ok(reg.body.uploadId === 'vr6_2' && reg.body.coverUploadId === undefined, '登记使用重试后新凭证 vr6_2；封面 PUT 403 时跳过封面（coverUploadId 缺省）')
  ok(progress.filter((p) => p.retry && p.retry.attempt === 1).length >= 1 && progress.filter((p) => p.phase === 'direct').every((v, i, a) => i === 0 || v.pct >= a[i - 1].pct), '成片重试进度同样保持单调并带 retry 信息（「上传成片 44% · 网络波动重试 1/2」）')
}

console.log('\n== 6.6 R6-04 导出码率按曲长自适应（目标单文件 ≤42MiB） ==')
{
  const { pickVideoBitrate, EXPORT_TARGET_BYTES, EXPORT_AUDIO_BPS, EXPORT_MIN_VIDEO_BPS, EXPORT_MAX_VIDEO_BPS } = await import('../../web/src/render/exporter.js')
  const b30 = pickVideoBitrate(30)
  const b60 = pickVideoBitrate(60)
  const b120 = pickVideoBitrate(120)
  const b180 = pickVideoBitrate(180)
  const b600 = pickVideoBitrate(600)
  ok(EXPORT_TARGET_BYTES === 42 * 1024 * 1024 && EXPORT_AUDIO_BPS === 128_000, '目标单文件 42MiB、音频 128kbps 常量')
  ok(b30 === 6_000_000, `30s 仍封顶 6Mbps（不回归）：${b30}`)
  ok(b60 === Math.floor(EXPORT_TARGET_BYTES * 8 / 60 - EXPORT_AUDIO_BPS) && b60 === 5_744_025, `60s 按预算自适应：${b60} bps`)
  ok(b180 === Math.floor(EXPORT_TARGET_BYTES * 8 / 180 - EXPORT_AUDIO_BPS) && b180 > 1_800_000 && b180 < 1_900_000, `180s ≈1.83Mbps：${b180} bps`)
  ok(b600 === EXPORT_MIN_VIDEO_BPS, `600s 触底 1.5Mbps：${b600}`)
  ok(b30 >= b60 && b60 >= b120 && b120 >= b180 && b180 >= b600, '码率随曲长单调不增')
  ok((b180 + EXPORT_AUDIO_BPS) * 180 / 8 <= EXPORT_TARGET_BYTES, `180s 预计大小 ≤42MiB：${(((b180 + EXPORT_AUDIO_BPS) * 180 / 8) / 1048576).toFixed(2)}MiB`)
  ok(b120 > b180, `120s 仍高于 180s 档（120s=${b120}）`)
  ok([0, -5, NaN, undefined].every((d) => pickVideoBitrate(d) === 6_000_000), '非法曲长回落 30s 档（6Mbps）')
}

console.log('\n== 6.7 R7-01 直传登记有界重试 + 幂等回读恢复 ==')
{
  // 6.7.1 歌曲：PUT 成功后登记第 1 次 NETWORK_ERROR，退避 1s 后第 2 次成功 → 仍直传单文件、不重传文件本体
  let n = 0
  const completes = []
  const fetches = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    const body = init.body ? JSON.parse(init.body) : null
    fetches.push({ u, method: init.method || 'GET', body })
    if (u === '/api/songs/upload-url') {
      n++
      return jsonResp({ ok: true, uploadId: `up_reg_${n}`, path: `songs/up_reg_${n}.m4a`, uploadUrl: `https://adep.top/put/reg-${n}`, expiresAt: '', mime: 'audio/mp4' })
    }
    if (u === '/api/songs/upload-complete') {
      completes.push(body)
      if (completes.length === 1) throw new TypeError('Failed to fetch')
      return jsonResp({ ok: true, song: { id: 'id_reg_ok', audioParts: null }, via: 'direct' })
    }
    throw new Error('意外的 fetch：' + u)
  }
  const xhr = installMockXHR(() => ({ status: 201, steps: [40, 100] }))
  const file = new File([new Uint8Array(5 * MB)], 'reg-retry.m4a', { type: 'audio/mp4' })
  const progress = []
  // P1（审计）：登记退避 ~1s 走假时钟
  const clock = installFakeClock()
  let res = null, err = null, done = false
  api.songs.uploadFile(file, { title: '登记重试' }, (done_, total, info) => progress.push({ done: done_, total, ...info })).then((r) => { res = r }, (e) => { err = e }).then(() => { done = true })
  for (let k = 0; k < 400 && !done; k++) await clock.advance(500)
  const elapsed = clock.now
  clock.restore()
  xhr.restore()
  ok(!err && res?.song?.id === 'id_reg_ok' && res.via === 'direct', `登记第 1 次网络错误、第 2 次成功 → 仍走直传返回 song（不落分片）${err ? '（' + err.message + '）' : ''}`)
  ok(xhr.calls.length === 1 && fetches.filter((f) => f.u === '/api/songs/upload-url').length === 1, '登记重试不重传文件本体（PUT 仍只 1 次、签发 1 次）')
  ok(completes.length === 2 && completes[0].uploadId === completes[1].uploadId && completes[0].path === completes[1].path, '登记 POST 重发 2 次，使用同一 uploadId / path')
  ok(elapsed >= 900 && elapsed < 3000, `登记重试退避约 1s（实测 ${elapsed}ms）`)
  const savingRetry = progress.find((p) => p.saving && p.retry)
  ok(DIRECT_REGISTER_MAX_RETRIES === 2 && !!savingRetry && savingRetry.retry.attempt === 1 && savingRetry.retry.max === 2 && savingRetry.phase === 'direct', '重试期间回报 saving:true + retry={attempt:1,max:2}（UI 显示「保存中… · 网络波动重试 1/2」）')
  ok(!progress.some((p) => p.phase === 'chunks' || p.fallback), '全程未回退分片')
  ok(progress.at(-1).pct === 100 && progress.at(-1).phase === 'direct', '最终回报 100%')
}
{
  // 6.7.2 歌曲：PUT 成功后登记第 1 次 409 UPLOAD_USED（首次登记其实已成功、响应丢失）→ 不重传文件、回读确认成功
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    calls.push({ u, method: (init.method || 'GET').toUpperCase(), body: init.body ? JSON.parse(init.body) : null })
    if (u === '/api/songs/upload-url') return jsonResp({ ok: true, uploadId: 'used0001abcd', path: 'songs/up_used0001abcd.m4a', uploadUrl: 'https://adep.top/put/used-1', expiresAt: '' })
    if (u === '/api/songs/upload-complete') return jsonResp({ ok: false, error: 'UPLOAD_USED', message: '该上传凭证已使用，请勿重复登记' }, 409)
    if (u === '/api/songs') return jsonResp({ ok: true, songs: [{ id: 'id_existing_song', title: '已建歌曲', audioUrl: 'https://adep.top/api/v1/projects/x/files/songs%2Fup_used0001abcd.m4a', audioParts: null }] })
    throw new Error('意外的 fetch：' + u)
  }
  const xhr = installMockXHR(() => ({ status: 201, steps: [50, 100] }))
  const file = new File([new Uint8Array(5 * MB)], 'used.m4a', { type: 'audio/mp4' })
  const progress = []
  const res = await api.songs.uploadFile(file, { title: '响应丢失' }, (done, total, info) => progress.push({ ...info }))
  xhr.restore()
  ok(res.song?.id === 'id_existing_song' && res.already === true && res.via === 'direct', '登记遇 409 UPLOAD_USED → 回读 GET /api/songs 找到已建记录（already:true），不落分片')
  ok(xhr.calls.length === 1, '回读恢复不重传文件本体（PUT 仍只 1 次）')
  ok(calls.filter((c) => c.u === '/api/songs/upload-complete').length === 1, '409 属确定性 4xx：登记不重试（只发 1 次）')
  ok(calls.some((c) => c.method === 'GET' && c.u === '/api/songs') && !calls.some((c) => c.u.includes('upload-chunk') || c.u === '/api/songs/upload'), '走 GET /api/songs 回读确认，无分片 / 单次上传请求')
  ok(!progress.some((p) => p.fallback || p.phase === 'chunks'), '全程未触发回退')
}
{
  // 6.7.3 成片：登记第 1 次网络错误、第 2 次成功（封面只传 1 次，成片 PUT 只 1 次）
  let issueN = 0
  const resultCalls = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    const body = init.body ? JSON.parse(init.body) : null
    if (u === '/api/videos/id_r7v/upload-url') {
      issueN++
      return jsonResp({
        ok: true, uploadId: 'vr7_0001', path: 'videos/id_r7v.webm', uploadUrl: 'https://adep.top/put/vr7', mime: 'video/webm',
        cover: { uploadId: 'cr7_0001', path: 'videos/id_r7v-cover.jpg', uploadUrl: 'https://adep.top/put/cr7' },
      })
    }
    if (u === '/api/videos/id_r7v/result') {
      resultCalls.push(body)
      if (resultCalls.length === 1) throw new TypeError('Failed to fetch')
      return jsonResp({ ok: true, video: { id: 'id_r7v', status: 'exported', resultParts: null }, via: 'direct' })
    }
    throw new Error('意外的 fetch：' + u)
  }
  const xhr = installMockXHR(() => ({ status: 201, steps: [50, 100] }))
  const blob = new Blob([new Uint8Array(14 * MB)], { type: 'video/webm' })
  const cover = new Blob([new Uint8Array(1024)], { type: 'image/jpeg' })
  const progress = []
  // P1（审计）：成片登记退避 ~1s 走假时钟
  const clock = installFakeClock()
  let res = null, err = null, done = false
  api.videos.uploadResultFile('id_r7v', { blob, ext: 'webm', cover }, (done, total, info) => progress.push({ ...info })).then((r) => { res = r }, (e) => { err = e }).then(() => { done = true })
  for (let k = 0; k < 400 && !done; k++) await clock.advance(500)
  const elapsed = clock.now
  clock.restore()
  xhr.restore()
  ok(!err && res?.video?.status === 'exported' && resultCalls.length === 2 && resultCalls[0].uploadId === resultCalls[1].uploadId && resultCalls[0].coverUploadId === 'cr7_0001', `成片登记网络错误重试成功（同一 uploadId + coverUploadId 重发 2 次）${err ? '（' + err.message + '）' : ''}`)
  ok(issueN === 1 && xhr.calls.filter((c) => c.body === blob).length === 1 && xhr.calls.filter((c) => c.body === cover).length === 1, '登记重试不重传文件本体（成片 PUT 1 次、封面 PUT 1 次、签发 1 次）')
  ok(elapsed >= 900 && elapsed < 3000 && progress.some((p) => p.saving && p.retry?.attempt === 1), '成片登记重试退避约 1s 并回报 saving+retry')
}
{
  // 6.7.4 成片：登记 409 UPLOAD_USED → GET /api/videos/:id 回读 resultUrl 含本凭证 path → already:true
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    calls.push({ u, method: (init.method || 'GET').toUpperCase() })
    if (u === '/api/videos/id_r7v2/upload-url') return jsonResp({ ok: true, uploadId: 'vr7_0002', path: 'videos/id_r7v2.webm', uploadUrl: 'https://adep.top/put/vr7b', mime: 'video/webm', cover: null })
    if (u === '/api/videos/id_r7v2/result') return jsonResp({ ok: false, error: 'UPLOAD_USED', message: '该上传凭证已使用，请勿重复登记' }, 409)
    if (u === '/api/videos/id_r7v2') return jsonResp({ ok: true, video: { id: 'id_r7v2', status: 'exported', resultUrl: 'https://adep.top/api/v1/projects/x/files/videos%2Fid_r7v2.webm', resultParts: null } })
    throw new Error('意外的 fetch：' + u)
  }
  const xhr = installMockXHR(() => ({ status: 201, steps: [100] }))
  const blob = new Blob([new Uint8Array(5 * MB)], { type: 'video/webm' })
  const res = await api.videos.uploadResultFile('id_r7v2', { blob, ext: 'webm', cover: null }, () => {})
  xhr.restore()
  ok(res.video?.id === 'id_r7v2' && res.already === true && res.via === 'direct' && xhr.calls.length === 1, '成片登记 409 → 回读 GET /api/videos/:id 确认结果已是本凭证 path（already:true），不重传')
  ok(calls.filter((c) => c.u === '/api/videos/id_r7v2/result').length === 1 && !calls.some((c) => c.u.includes('upload-result')), '成片 409 不重试、不回退分片 / 单次上传')
}

console.log('\n== 6.8 R7-02 xhrPut 停滞看门狗（无固定总超时）+ 49MiB 直传阈值 ==')
{
  function installTimedXHR(handler) {
    const calls = []
    class TimedXHR {
      constructor() { this.headers = {}; this.upload = {}; this.status = 0; this.timeout = 0; this._done = false }
      open(method, url) { this.method = method; this.url = url }
      setRequestHeader(k, v) { this.headers[String(k).toLowerCase()] = v }
      abort() { if (this._done) return; this._done = true; this.onabort?.() }
      send(body) {
        const rec = { method: this.method, url: this.url, body }
        calls.push(rec)
        const plan = handler(rec, calls.length - 1) || {}
        for (const st of plan.steps || []) {
          setTimeout(() => { if (!this._done) this.upload.onprogress?.({ lengthComputable: true, loaded: st.loaded, total: st.total }) }, st.at)
        }
        if (plan.finishAt != null) {
          setTimeout(() => {
            if (this._done) return
            this._done = true
            if (plan.networkError) { this.onerror?.(); return }
            this.status = plan.status ?? 201
            this.onload?.()
          }, plan.finishAt)
        }
      }
    }
    globalThis.XMLHttpRequest = TimedXHR
    return { calls }
  }
  ok(DIRECT_STALL_TIMEOUT_MS === 45000, '停滞看门狗阈值 45s（DIRECT_STALL_TIMEOUT_MS）')
  ok(DIRECT_UPLOAD_LIMIT === 49 * MB, `DIRECT_UPLOAD_LIMIT 提升到 49MiB（平台 50MiB 内留 1MiB 余量）：${DIRECT_UPLOAD_LIMIT}`)

  // 6.8.1 持续有进度、虚拟总耗时 200s（> 旧固定 180s 总超时）→ 不超时、不重传，直传成功
  {
    const clock = installFakeClock()
    const fetches = []
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url)
      fetches.push(u)
      if (u === '/api/songs/upload-url') return jsonResp({ ok: true, uploadId: 'up_slow_1', path: 'songs/up_slow_1.wav', uploadUrl: 'https://adep.top/put/slow-1', expiresAt: '' })
      if (u === '/api/songs/upload-complete') return jsonResp({ ok: true, song: { id: 'id_slow_200s', audioParts: null } })
      throw new Error('意外的 fetch：' + u)
    }
    const steps = []
    for (let i = 1; i <= 40; i++) steps.push({ at: i * 5000, loaded: i * 100, total: 4000 })
    const xhr = installTimedXHR(() => ({ steps, finishAt: 200001, status: 201 }))
    const file = new File([new Uint8Array(8 * MB)], 'slow-200s.wav', { type: 'audio/wav' })
    const progress = []
    let res = null, err = null, done = false
    api.songs.uploadFile(file, { title: '200s 慢速' }, (d, t, info) => progress.push({ ...info })).then((r) => { res = r; done = true }, (e) => { err = e; done = true })
    for (let k = 0; k < 120 && !done; k++) await clock.advance(5000)
    const elapsed = clock.now
    clock.restore()
    ok(!err && res?.song?.id === 'id_slow_200s', `持续有进度、虚拟总耗时 200s：不触发停滞超时，直传成功${err ? '（' + err.message + '）' : ''}`)
    ok(elapsed >= 205000 && elapsed < 215000 && xhr.calls.length === 1 && fetches.filter((u) => u === '/api/songs/upload-url').length === 1, `总耗时 ${elapsed}ms > 旧固定 180s 上限，仍只有 1 次签发 / 1 次 PUT（不重传、不回退）`)
    ok(!progress.some((p) => p.retry || p.fallback), '无重试 / 无回退事件')
  }
  // 6.8.2 进度停在 44% 后 45s 无进度 → 看门狗 abort（TIMEOUT）→ 1s 后重新签发重试成功；进度不归零
  {
    const clock = installFakeClock()
    let issueN = 0
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url)
      if (u === '/api/songs/upload-url') { issueN++; return jsonResp({ ok: true, uploadId: `up_stall_${issueN}`, path: `songs/up_stall_${issueN}.wav`, uploadUrl: `https://adep.top/put/stall-${issueN}`, expiresAt: '' }) }
      if (u === '/api/songs/upload-complete') return jsonResp({ ok: true, song: { id: 'id_stall_ok', audioParts: null } })
      throw new Error('意外的 fetch：' + u)
    }
    const steps2 = []
    for (let i = 1; i <= 20; i++) steps2.push({ at: i * 5000, loaded: i * 50, total: 1000 })
    const xhr = installTimedXHR((rec, idx) => (idx === 0 ? { steps: [{ at: 1000, loaded: 44, total: 100 }] } : { steps: steps2, finishAt: 100001, status: 201 }))
    const file = new File([new Uint8Array(8 * MB)], 'stall.wav', { type: 'audio/wav' })
    const progress = []
    let res = null, err = null, done = false
    api.songs.uploadFile(file, { title: '停滞重试' }, (d, t, info) => progress.push({ ...info })).then((r) => { res = r; done = true }, (e) => { err = e; done = true })
    let stalledAt = 0
    for (let k = 0; k < 220 && !done; k++) {
      await clock.advance(1000)
      if (!stalledAt && progress.some((p) => p.retry?.attempt === 1)) stalledAt = clock.now
    }
    const elapsed = clock.now
    clock.restore()
    ok(!err && res?.song?.id === 'id_stall_ok', `进度停 44% 后 45s 看门狗 abort → 重新签发重试成功${err ? '（' + err.message + '）' : ''}`)
    ok(issueN === 2 && xhr.calls.length === 2 && xhr.calls[0].url !== xhr.calls[1].url, `看门狗命中后重试：2 次签发 / 2 次 PUT，第 2 次用新 uploadId 的签名 URL`)
    ok(stalledAt >= 46000 && stalledAt <= 48000, `停滞约 45s（+ 首秒进度）后才 abort 进入重试：t=${stalledAt}ms`)
    ok(elapsed >= 47000 + 100000 && elapsed < 160000, `虚拟总耗时 ${elapsed}ms ≈ 停滞 46s + 退避 1s + 第二次上传 ~100s`)
    const pcts = progress.filter((p) => p.phase === 'direct').map((p) => p.pct)
    ok(pcts.includes(44) && pcts.every((v, i) => i === 0 || v >= pcts[i - 1]), `重试期间进度不归零（单调、保持 ≥44%）：${pcts.join(',')}`)
    const wait = progress.find((p) => p.retry?.attempt === 1 && p.retry?.max === 2)
    ok(!!wait && wait.pct === 44 && wait.waiting === true, '停滞重试回报 retry={attempt:1,max:2} 且 pct 停在 44%（UI「上传中 44% · 网络波动重试 1/2」）')
    ok(progress.at(-1).pct === 100 && progress.at(-1).phase === 'direct', '最终回报 100%')
  }
  // 6.8.3 49MiB 边界：= 上限仍直传；> 上限的 .wav 走重打包尝试后回退分片且提示「大文件改用分片上传」
  {
    let asked = 0
    globalThis.fetch = async (url) => {
      const u = String(url)
      if (u === '/api/songs/upload-url') { asked++; return jsonResp({ ok: true, uploadId: 'up_49m', path: 'songs/up_49m.wav', uploadUrl: 'https://adep.top/put/49m', expiresAt: '' }) }
      if (u === '/api/songs/upload-complete') return jsonResp({ ok: true, song: { id: 'id_49m', audioParts: null } })
      throw new Error('意外的 fetch：' + u)
    }
    const xhr = installMockXHR(() => ({ status: 201, steps: [100] }))
    const file = new File([new Uint8Array(DIRECT_UPLOAD_LIMIT)], 'exact-49m.wav', { type: 'audio/wav' })
    const res = await api.songs.uploadFile(file, { title: '49MiB 整' }, () => {})
    xhr.restore()
    ok(res.song?.id === 'id_49m' && asked === 1 && xhr.calls.length === 1 && xhr.calls[0].body.size === DIRECT_UPLOAD_LIMIT, '49MiB 整（= 上限）：仍走直传单文件（1 次 PUT，不被 45MiB 旧阈值挡在直传外）')
  }
  {
    const bigSize = DIRECT_UPLOAD_LIMIT + 1
    const log = setupMock({ delays: {} })
    const inner = globalThis.fetch
    let asked = 0
    globalThis.fetch = async (url, init = {}) => {
      if (String(url).endsWith('/upload-url')) { asked++; return jsonResp({ ok: false, code: 'DIRECT_UPLOAD_UNAVAILABLE' }) }
      return inner(url, init)
    }
    const xhr = installMockXHR(() => ({ status: 201, steps: [100] }))
    const file = new File([new Uint8Array(bigSize)], 'over-49m.mp3', { type: 'audio/mpeg' })
    const progress = []
    const res = await api.songs.uploadFile(file, { title: '超限非 WAV' }, (d, t, info) => progress.push({ ...info }))
    xhr.restore()
    const expectParts = Math.ceil(bigSize / UPLOAD_CHUNK_SIZE)
    ok(res.ok === true && asked === 0 && xhr.calls.length === 0 && log.chunkCalls.length === expectParts, `>49MiB 非 .wav（${(bigSize / MB).toFixed(2)}MB）：不尝试直传也不重打包，直接 ${expectParts} 片分片`)
    ok(!progress.some((p) => p.phase === 'repack' || p.repackNotice), '非 .wav 不触发重打包')
  }
}

console.log('\n== 6.9 R7-03 封面 PUT 有界重试（复用同一 cover URL，不重发成片、不重新签发） ==')
{
  // 6.9.1 封面第 1 次网络错误、第 2 次成功 → result 带 coverUploadId；成片 PUT 仅 1 次
  let issueN = 0
  const resultCalls = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    if (u === '/api/videos/id_cov1/upload-url') {
      issueN++
      return jsonResp({
        ok: true, uploadId: 'vcov_0001', path: 'videos/id_cov1.webm', uploadUrl: 'https://adep.top/put/vcov1', mime: 'video/webm',
        cover: { uploadId: 'ccov_0001', path: 'videos/id_cov1-cover.jpg', uploadUrl: 'https://adep.top/put/ccov1' },
      })
    }
    if (u === '/api/videos/id_cov1/result') {
      resultCalls.push(JSON.parse(init.body))
      return jsonResp({ ok: true, video: { id: 'id_cov1', status: 'exported', resultParts: null }, via: 'direct' })
    }
    throw new Error('意外的 fetch：' + u)
  }
  const xhr = installMockXHR((rec, i) => (i === 0 ? { status: 201, steps: [50, 100] } : i === 1 ? { networkError: true, steps: [10] } : { status: 201, steps: [60, 100] }))
  const blob = new Blob([new Uint8Array(14 * MB)], { type: 'video/webm' })
  const cover = new Blob([new Uint8Array(1024)], { type: 'image/jpeg' })
  // P1（审计）：封面退避 ~500ms 走假时钟
  const clock = installFakeClock()
  let res = null, err = null, done = false
  api.videos.uploadResultFile('id_cov1', { blob, ext: 'webm', cover }, () => {}).then((r) => { res = r }, (e) => { err = e }).then(() => { done = true })
  for (let k = 0; k < 400 && !done; k++) await clock.advance(300)
  const elapsed = clock.now
  clock.restore()
  xhr.restore()
  ok(!err && res?.video?.status === 'exported' && resultCalls.length === 1, `封面重试成功：成片照常登记${err ? '（' + err.message + '）' : ''}`)
  ok(xhr.calls.filter((c) => c.body === blob).length === 1 && issueN === 1, '成片 PUT 仅 1 次，且不重新签发 upload-url（签发 1 次）')
  const coverCalls = xhr.calls.filter((c) => c.body === cover)
  ok(coverCalls.length === 2 && coverCalls[0].url === 'https://adep.top/put/ccov1' && coverCalls[1].url === 'https://adep.top/put/ccov1', '封面 PUT 复用同一个 cover URL 重试 1 次（共 2 次）')
  ok(resultCalls[0].coverUploadId === 'ccov_0001' && resultCalls[0].coverPath === 'videos/id_cov1-cover.jpg', 'result 登记带 coverUploadId + coverPath')
  ok(elapsed >= 450 && elapsed < 2000, `封面重试退避约 500ms（实测 ${elapsed}ms）`)
}
{
  // 6.9.2 封面 403 确定性拒绝 → 不重试、跳过封面（成片仍登记成功）
  const resultCalls = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    if (u === '/api/videos/id_cov2/upload-url') {
      return jsonResp({
        ok: true, uploadId: 'vcov_0002', path: 'videos/id_cov2.webm', uploadUrl: 'https://adep.top/put/vcov2', mime: 'video/webm',
        cover: { uploadId: 'ccov_0002', path: 'videos/id_cov2-cover.jpg', uploadUrl: 'https://adep.top/put/ccov2' },
      })
    }
    if (u === '/api/videos/id_cov2/result') {
      resultCalls.push(JSON.parse(init.body))
      return jsonResp({ ok: true, video: { id: 'id_cov2', status: 'exported', resultParts: null }, via: 'direct' })
    }
    throw new Error('意外的 fetch：' + u)
  }
  const xhr = installMockXHR((rec, i) => (i === 0 ? { status: 201, steps: [100] } : { status: 403, steps: [10] }))
  const blob = new Blob([new Uint8Array(8 * MB)], { type: 'video/webm' })
  const cover = new Blob([new Uint8Array(1024)], { type: 'image/jpeg' })
  const res = await api.videos.uploadResultFile('id_cov2', { blob, ext: 'webm', cover }, () => {})
  xhr.restore()
  const coverCalls = xhr.calls.filter((c) => c.body === cover)
  ok(res.video?.status === 'exported' && coverCalls.length === 1 && xhr.calls.filter((c) => c.body === blob).length === 1, '封面 403 → 不重试（仅 1 次封面 PUT），跳过封面但成片照常登记')
  ok(resultCalls.length === 1 && resultCalls[0].coverUploadId === undefined && resultCalls[0].coverPath === undefined, '封面被跳过时 result 不带 coverUploadId / coverPath')
}

console.log('\n== 6.10 R7-04 超大无损 WAV 客户端 16-bit 重打包 ==')
{
  // encodeWav16：RIFF/WAVE 头字段 + 16-bit 小端交错样本
  const ch0 = new Float32Array([0, 0.5, -0.5, 1, -1, 0.25])
  const ch1 = new Float32Array([0.1, -0.1, 0.9, -0.9, 0, 1])
  const ab = encodeWav16([ch0, ch1], 44100)
  const dv = new DataView(ab)
  const ascii = (o, n) => String.fromCharCode(...new Uint8Array(ab, o, n))
  ok(WAV_HEADER_BYTES === 44 && ab.byteLength === 44 + 6 * 2 * 2, `encodeWav16 头 44 字节 + 交错 16-bit 数据：${ab.byteLength} 字节（6 帧 × 2 声道 × 2B）`)
  ok(ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE' && ascii(12, 4) === 'fmt ' && ascii(36, 4) === 'data', 'RIFF / WAVE / fmt / data 块标识正确')
  ok(dv.getUint32(4, true) === ab.byteLength - 8 && dv.getUint16(20, true) === 1 && dv.getUint16(22, true) === 2, 'RIFF 长度 = 文件长 - 8；PCM 格式 1；声道数 2')
  ok(dv.getUint32(24, true) === 44100 && dv.getUint32(28, true) === 44100 * 4 && dv.getUint16(32, true) === 4 && dv.getUint16(34, true) === 16 && dv.getUint32(40, true) === 24, '采样率 44100 / byteRate 176400 / blockAlign 4 / 16-bit / dataSize 24')
  const sample = (frame, ch) => dv.getInt16(44 + (frame * 2 + ch) * 2, true)
  ok(sample(0, 0) === 0 && sample(3, 0) === 32767 && sample(4, 0) === -32768 && sample(2, 0) === -16384 && sample(1, 0) === 16384, '样本量化：0→0、+1→32767、-1→-32768、±0.5→∓16384/16384')
  ok(sample(0, 1) === Math.round(0.1 * 32767) && sample(5, 1) === 32767 && sample(2, 1) === Math.round(0.9 * 32767), '第二声道交错写入（帧 0 ch1=0.1→3277、帧 5 ch1=+1→32767、帧 2 ch1=0.9）')
  const mono = encodeWav16([new Float32Array(100)], 48000)
  const mdv = new DataView(mono)
  ok(mono.byteLength === 44 + 200 && mdv.getUint16(22, true) === 1 && mdv.getUint32(24, true) === 48000 && mdv.getUint32(28, true) === 96000 && mdv.getUint16(32, true) === 2, '单声道 48kHz：blockAlign 2 / byteRate 96000 / dataSize 200')
  ok(mbText(34.6 * MB) === '34.6 MB', 'mbText(34.6MB) = 34.6 MB（重打包提示文案用）')
  // probeWavHeader：从 RIFF fmt 块读原采样率 / 声道 / 位深（decode 时用原采样率构造 OfflineAudioContext，避免被重采样到 44.1kHz）
  const hd = probeWavHeader(new Uint8Array(ab))
  ok(hd && hd.format === 1 && hd.channels === 2 && hd.sampleRate === 44100 && hd.bits === 16, 'probeWavHeader 解析 encodeWav16 产物：PCM / 2 声道 / 44100Hz / 16-bit')
  ok(probeWavHeader(new Uint8Array(mono))?.sampleRate === 48000 && probeWavHeader(new Uint8Array(mono))?.channels === 1, 'probeWavHeader 解析单声道 48kHz 产物')
  ok(probeWavHeader(new Uint8Array(16)) === null && probeWavHeader(new Uint8Array(64)) === null, 'probeWavHeader 非 WAV / 空数据返回 null')
}
{
  // shouldRepackWav 触发条件：仅 > limit 且 .wav
  const L = 1000
  ok(shouldRepackWav({ name: 'a.wav', size: L + 1 }, L) === true && shouldRepackWav({ name: 'a.WAV', size: L + 1 }, L) === true, '> limit 且 .wav（大小写不敏感）→ 触发重打包')
  ok(shouldRepackWav({ name: 'a.wav', size: L }, L) === false, '= limit 不触发（可直传）')
  ok(shouldRepackWav({ name: 'a.mp3', size: L + 1 }, L) === false && shouldRepackWav({ name: 'a.flac', size: L + 1 }, L) === false, '> limit 但非 .wav → 不触发（原样分片）')
  ok(shouldRepackWav(null, L) === false && shouldRepackWav({ name: 'a.wav' }, L) === false, '空值 / 无 size → 不触发')

  // repackWav16（注入假 decode）：编码 16-bit WAV；预计超限返回 tooBig 不实际编码
  const fakeAudio = { numberOfChannels: 2, sampleRate: 48000, length: 4, getChannelData: (c) => (c === 0 ? new Float32Array([0, 0.5, -0.5, 1]) : new Float32Array([0.25, -0.25, 0.75, -0.75])) }
  const rep = await repackWav16({ name: 'x.wav', size: 10 }, { decode: async () => fakeAudio, maxBytes: 1000 })
  ok(rep.ok === true && rep.size === 44 + 4 * 2 * 2 && rep.blob?.type === 'audio/wav' && rep.name === 'x.wav', 'repackWav16：按原采样率/声道编码 16-bit WAV（44 + 4 帧 × 2 声道 × 2B = 60 字节）')
  ok(rep.sampleRate === 48000 && rep.channels === 2 && Math.abs(rep.durationSec - 4 / 48000) < 1e-9, '保持原采样率 48000 / 声道 2 / 时长不变')
  const repBuf = new DataView(await rep.blob.arrayBuffer())
  ok(repBuf.getUint32(24, true) === 48000 && repBuf.getUint16(22, true) === 2 && repBuf.getInt16(44 + 3 * 4, true) === 32767, '产物为合法 48kHz 立体声 16-bit WAV（帧 3 ch0=+1→32767）')
  const tooBig = await repackWav16({ name: 'y.wav', size: 10 }, { decode: async () => fakeAudio, maxBytes: 50 })
  ok(tooBig.ok === false && tooBig.tooBig === true && tooBig.size === 60, '预计重打包体积仍 > limit → tooBig:true 且不实际编码')
  let decodeErr = null
  try { await repackWav16({ name: 'z.wav', size: 10 }, { decode: async () => { throw new Error('DECODE_FAIL') }, maxBytes: 1000 }) } catch (e) { decodeErr = e }
  ok(decodeErr?.message === 'DECODE_FAIL', '解码失败直接抛出（由调用方回退分片）')
}
{
  // prepareLargeWavUpload：触发条件 / 成功 / tooBig / 解码失败 / 非 WAV
  let repackCalls = 0
  const small = { name: 'small.wav', size: 500 }
  const p1 = await prepareLargeWavUpload(small, () => {}, { limit: 1000, repack: async () => { repackCalls++; return { ok: false } } })
  ok(p1.file === small && p1.notice === '' && p1.repack === null && repackCalls === 0, '≤ limit 的 .wav：不调用重打包（原样返回，无提示）')
  const nonWav = { name: 'big.mp3', size: 5000 }
  const p2 = await prepareLargeWavUpload(nonWav, () => {}, { limit: 1000, repack: async () => { repackCalls++; return { ok: false } } })
  ok(p2.file === nonWav && p2.notice === '' && repackCalls === 0, '> limit 但非 .wav：不调用重打包，原样返回')
  const big = { name: 'lossless.wav', size: 5000 }
  const events = []
  const p3 = await prepareLargeWavUpload(big, (d, t, info) => events.push({ ...info }), { limit: 1000, repack: async () => ({ ok: true, blob: new Blob([new Uint8Array(600)], { type: 'audio/wav' }), name: 'lossless.wav', size: 600, sampleRate: 48000, channels: 2 }) })
  // 600 字节 → mbText '0.0 MB'；用 1.2MB 检验 MB 文案
  ok(p3.file !== big && p3.file.name === 'lossless.wav' && p3.file.size === 600 && p3.repack?.toMB === '0.0 MB' && /^无损大文件已转为 16-bit WAV 直传（0\.0 MB）$/.test(p3.notice), '重打包成功：返回新 16-bit WAV File 且 notice =「无损大文件已转为 16-bit WAV 直传（xx MB）」')
  ok(events.length === 1 && events[0].phase === 'repack', '重打包开始回报 phase=repack（UI「转换中…」）')
  const big2 = { name: 'lossless.wav', size: 3000000 }
  const p3b = await prepareLargeWavUpload(big2, () => {}, { limit: 2000000, repack: async () => ({ ok: true, blob: new Blob([new Uint8Array(1200000)], { type: 'audio/wav' }), name: 'lossless.wav', size: 1200000, sampleRate: 48000, channels: 2 }) })
  ok(p3b.repack?.toMB === '1.1 MB' && p3b.notice === '无损大文件已转为 16-bit WAV 直传（1.1 MB）', `1.2MB 重打包文案带 MB：${p3b.notice}`)
  const p4 = await prepareLargeWavUpload(big, () => {}, { limit: 1000, repack: async () => ({ ok: false, tooBig: true, size: 200000000 }) })
  ok(p4.file === big && p4.repack === null && p4.tooBig === true && p4.notice === '大文件改用分片上传', '重打包后仍 > limit（如 ≥96kHz）→ 原样返回 + notice「大文件改用分片上传」')
  const p5 = await prepareLargeWavUpload(big, () => {}, { limit: 1000, repack: async () => { throw new Error('bad wav') } })
  ok(p5.file === big && p5.repack === null && p5.failed === true && p5.notice === '大文件改用分片上传', '解码失败 → 原样返回 + notice「大文件改用分片上传」')
}
{
  // uploadFile 集成：>49MiB .wav + 可用解码器 → 重打包为小 16-bit WAV 后走直传单文件（PUT 的是重打包产物，不是 51MB 原件）
  const origAC = globalThis.AudioContext
  const origOAC = globalThis.OfflineAudioContext
  const ctxRates = []
  function FakeAudioCtx(ch, len, rate) {
    ctxRates.push(rate)
    return {
      decodeAudioData(ab, okCb) {
        const audio = { numberOfChannels: 2, sampleRate: rate || 48000, length: 1000, getChannelData: (c) => new Float32Array(1000).fill(c ? -0.25 : 0.25) }
        okCb?.(audio)
        return Promise.resolve(audio)
      },
    }
  }
  globalThis.OfflineAudioContext = FakeAudioCtx
  delete globalThis.AudioContext
  const fetches = []
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    fetches.push({ u, body: init.body ? JSON.parse(init.body) : null })
    if (u === '/api/songs/upload-url') return jsonResp({ ok: true, uploadId: 'up_repack_1', path: 'songs/up_repack_1.wav', uploadUrl: 'https://adep.top/put/repack-1', expiresAt: '', mime: 'audio/wav' })
    if (u === '/api/songs/upload-complete') return jsonResp({ ok: true, song: { id: 'id_repacked', audioParts: null, audioUrl: 'https://adep.top/api/v1/projects/x/files/songs%2Fup_repack_1.wav' }, via: 'direct' })
    throw new Error('意外的 fetch：' + u)
  }
  let xhr
  try {
    xhr = installMockXHR(() => ({ status: 201, steps: [30, 60, 100] }))
    // 首部写入合法 48kHz WAV 头：defaultDecode 应按原采样率 48000 构造解码上下文（不重采样到 44.1kHz）
    const bigBytes = new Uint8Array(DIRECT_UPLOAD_LIMIT + 1)
    bigBytes.set(new Uint8Array(encodeWav16([new Float32Array(1), new Float32Array(1)], 48000)), 0)
    const file = new File([bigBytes], 'lossless-180s.wav', { type: 'audio/wav' })
    const progress = []
    const res = await api.songs.uploadFile(file, { title: '无损大文件' }, (d, t, info) => progress.push({ ...info }))
    ok(res.song?.id === 'id_repacked' && res.via === 'direct', '>49MiB .wav 重打包后走直传单文件（不再分片）')
    ok(xhr.calls.length === 1 && xhr.calls[0].body.size === 44 + 1000 * 2 * 2 && xhr.calls[0].body.size !== file.size, `PUT 的是重打包后的 16-bit WAV（${xhr.calls[0].body.size} 字节），不是 ${file.size} 字节原件`)
    ok(ctxRates.length === 1 && ctxRates[0] === 48000, `解码上下文按 WAV 头原采样率 48000Hz 构造（不重采样）：${JSON.stringify(ctxRates)}`)
    const issueBody = fetches.find((f) => f.u === '/api/songs/upload-url')?.body
    ok(issueBody?.filename === 'lossless-180s.wav' && issueBody?.ext === 'wav' && issueBody?.mime === 'audio/wav', '签发请求 filename 保持原名、ext=wav、mime=audio/wav')
    ok(progress.some((p) => p.phase === 'repack') && progress.some((p) => p.repack?.toMB === '0.0 MB') && progress.at(-1).pct === 100, '进度事件带 phase=repack 与 repack 信息（UI 显示重打包提示）')
    ok(!progress.some((p) => p.phase === 'chunks' || p.fallback), '全程未回退分片')
  } finally {
    xhr?.restore()
    if (origAC !== undefined) globalThis.AudioContext = origAC
    if (origOAC === undefined) delete globalThis.OfflineAudioContext
    else globalThis.OfflineAudioContext = origOAC
  }
}

console.log('\n== 6.11 R7-05 幂等请求（GET/PUT/DELETE）遇 5xx / 断网自动重试 1 次；POST 不重试 ==')
{
  // GET 504 → 重试 1 次成功（2 次 fetch，间隔约 600ms；P1：退避走假时钟）
  let n = 0
  globalThis.fetch = async () => {
    n++
    if (n === 1) return jsonResp({ ok: false, error: 'HTTP_504', message: '网关超时' }, 504)
    return jsonResp({ ok: true, videos: [{ id: 'id_retry_get' }] })
  }
  const clock = installFakeClock()
  let r = null, err = null, done = false
  api.videos.list().then((v) => { r = v }, (e) => { err = e }).then(() => { done = true })
  for (let k = 0; k < 200 && !done; k++) await clock.advance(200)
  const elapsed = clock.now
  clock.restore()
  ok(!err && r?.videos?.[0]?.id === 'id_retry_get' && n === 2, `GET 504 → 自动重试 1 次成功（共 2 次请求）${err ? '（' + err.message + '）' : ''}`)
  ok(elapsed >= 550 && elapsed < 2000, `重试延迟约 600ms（虚拟 ${elapsed}ms）`)
}
{
  // PUT 503 → 重试 1 次成功且只发 2 次（同一 body）
  let n = 0
  const bodies = []
  globalThis.fetch = async (url, init = {}) => {
    n++
    bodies.push({ method: init.method, body: init.body })
    if (n === 1) return jsonResp({ ok: false, error: 'HTTP_503', message: '服务暂不可用' }, 503)
    return jsonResp({ ok: true, video: { id: 'id_put', title: '新标题' } })
  }
  const r = await api.videos.update('id_put', { title: '新标题' })
  ok(r.video?.title === '新标题' && n === 2 && bodies.every((b) => b.method === 'PUT' && b.body === bodies[0].body), 'PUT 503 → 自动重试 1 次成功，只发 2 次且 body 相同')
}
{
  // DELETE 502 → 重试成功
  let n = 0
  globalThis.fetch = async () => { n++; return n === 1 ? jsonResp({ ok: false, error: 'HTTP_502', message: 'HTTP 502' }, 502) : jsonResp({ ok: true }) }
  const r = await api.videos.remove('id_del')
  ok(r.ok === true && n === 2, 'DELETE 502 → 自动重试 1 次成功（共 2 次）')
}
{
  // POST 504 → 不自动重试（1 次即抛）
  let n = 0
  globalThis.fetch = async () => { n++; return jsonResp({ ok: false, error: 'HTTP_504', message: 'HTTP 504' }, 504) }
  let caught = null
  try { await api.videos.create({ title: 'x' }) } catch (e) { caught = e }
  ok(n === 1 && caught?.status === 504 && caught?.code === 'HTTP_504', 'POST 504 → 不自动重试（只发 1 次）')
  ok(friendlyError(caught) === '服务暂时不可用，请稍后重试', 'POST 504 最终错误经 friendlyError 仍映射为中文提示')
}
{
  // POST 网络错误 → 不重试
  let n = 0
  globalThis.fetch = async () => { n++; throw new TypeError('Failed to fetch') }
  let caught = null
  try { await api.songs.generate({ prompt: 'x' }) } catch (e) { caught = e }
  ok(n === 1 && caught?.code === 'NETWORK_ERROR', 'POST 网络错误 → 不自动重试（避免重复创建），只发 1 次')
}
{
  // GET 连续网络错误：重试 1 次后仍失败 → 按原错误抛，friendlyError 正常（P1：退避走假时钟）
  let n = 0
  globalThis.fetch = async () => { n++; throw new TypeError('Failed to fetch') }
  let caught = null
  const clock = installFakeClock()
  let done = false
  api.videos.list().catch((e) => { caught = e }).then(() => { done = true })
  for (let k = 0; k < 200 && !done; k++) await clock.advance(200)
  const elapsed = clock.now
  clock.restore()
  ok(n === 2 && caught?.code === 'NETWORK_ERROR' && elapsed >= 550, `GET 连续 2 次网络失败：重试 1 次后仍失败按原错误抛出（共 2 次请求，虚拟 ${elapsed}ms）`)
  ok(friendlyError(caught) === '网络开小差了，请检查网络后重试', '重试仍失败后 friendlyError 正常映射中文网络提示')
}
{
  // 4xx（404）与 ABORTED 不重试
  let n = 0
  globalThis.fetch = async () => { n++; return jsonResp({ ok: false, error: 'NOT_FOUND', message: '内容不存在' }, 404) }
  let e404 = null
  try { await api.songs.get('id_missing') } catch (e) { e404 = e }
  ok(n === 1 && e404?.status === 404, 'GET 404（确定性 4xx）→ 不重试（只发 1 次）')
  n = 0
  globalThis.fetch = async () => { n++; throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }) }
  let eAbort = null
  try { await api.videos.list() } catch (e) { eAbort = e }
  ok(n === 1 && eAbort?.code === 'ABORTED', 'ABORTED（主动取消）→ 不重试（只发 1 次），code=ABORTED 原样抛出')
  ok(friendlyError(eAbort) === '请求超时了，请检查网络后重试', 'ABORTED 经 friendlyError 映射为中文超时提示')
}

console.log('\n== 7. mediaSource 直链优先 fetch + /api/audio 代理回退（R5） ==')
{
  const realLoc = globalThis.location
  globalThis.location = { href: 'https://music-reel.adep.top/', origin: 'https://music-reel.adep.top' }
  const { fetchStorageBytes } = await import('../../web/src/mediaSource.js')
  const DIRECT = 'https://adep.top/api/v1/projects/0e8976ca/files/songs%2Fid_x.m4a'
  let calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    if (String(url) === DIRECT) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })
    throw new Error('意外的 fetch：' + url)
  }
  const buf = await fetchStorageBytes(DIRECT)
  ok(buf.byteLength === 4 && calls.length === 1 && calls[0] === DIRECT, 'adep.top 存储直链直接 fetch 取字节（不再走 /api/audio 128KB 代理）')
  calls = []
  const B64 = btoa(String.fromCharCode(9, 8, 7, 6))
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    if (String(url) === DIRECT) throw new TypeError('Failed to fetch')
    if (String(url).startsWith('/api/audio?')) return new Response(JSON.stringify({ ok: true, total: 4, via: 'range', b64: B64 }), { status: 200, headers: { 'content-type': 'application/json' } })
    throw new Error('意外的 fetch：' + url)
  }
  const buf2 = await fetchStorageBytes(DIRECT)
  ok(buf2.byteLength === 4 && calls.length === 2 && calls[0] === DIRECT && calls[1].startsWith('/api/audio?'), '直链 fetch 失败（CORS 被拦 / 旧环境）自动回退 /api/audio 代理')
  calls = []
  const PART = 'https://adep.top/api/v1/projects/0e8976ca/files/videos%2Fid_x.res.part0'
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    if (String(url).startsWith('/api/audio?')) return new Response(JSON.stringify({ ok: true, total: 4, via: 'range', b64: B64 }), { status: 200, headers: { 'content-type': 'application/json' } })
    throw new Error('分片对象不应先直链 fetch：' + url)
  }
  const buf3 = await fetchStorageBytes(PART)
  ok(buf3.byteLength === 4 && calls.length === 1 && calls[0].startsWith('/api/audio?'), '旧分片对象（*.partN）维持现状直接走 /api/audio 分片代理')
  if (realLoc === undefined) delete globalThis.location
  else globalThis.location = realLoc
}


console.log('\n== 8. R8 节拍预分析 + 入库缓存（零整段下载）+ 同会话音频交接（R8-04） ==')
{
  const eqArr = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i])
  const eqRhythm = (a, b) => !!a && !!b && a.version === b.version && a.beatPeriod === b.beatPeriod && eqArr(a.beats, b.beats) && eqArr(a.fast, b.fast) && eqArr(a.strength || [], b.strength || [])

  // 8.1 假 AudioBuffer：8kHz / 4s / 双声道（每 250ms 一个 20ms 脉冲 → 有明显节拍）
  function fakeAudioBuf(sr = 8000, seconds = 4, channels = 2) {
    const n = Math.floor(sr * seconds)
    const chans = Array.from({ length: channels }, (_, c) => {
      const a = new Float32Array(n)
      const period = Math.floor(sr * 0.25), burst = Math.floor(sr * 0.02)
      for (let i = 0; i < n; i++) {
        const inBurst = (i % period) < burst
        a[i] = inBurst ? Math.sin(2 * Math.PI * (440 + c * 160) * i / sr) * 0.8 : Math.sin(2 * Math.PI * 110 * i / sr) * 0.03
      }
      return a
    })
    return { length: n, sampleRate: sr, numberOfChannels: channels, getChannelData: (c) => chans[c] }
  }
  // 旧编辑器路径（R8 前 Editor.vue 原样逻辑）：mono 混音 → analyzeRhythm
  function legacyAnalyze(audioBuf) {
    const n = audioBuf.length
    const mono = new Float32Array(n)
    const chs = Math.min(audioBuf.numberOfChannels, 2)
    for (let c = 0; c < chs; c++) {
      const data = audioBuf.getChannelData(c)
      for (let i = 0; i < n; i++) mono[i] += data[i] / chs
    }
    return analyzeRhythm(mono, audioBuf.sampleRate)
  }
  const buf = fakeAudioBuf()
  const legacy = legacyAnalyze(buf)
  const next = analyzeAudioBuffer(buf)
  ok(legacy.beats.length > 0, `夹具音频可检出节拍：${legacy.beats.length} 拍`)
  ok(eqArr(legacy.beats, next.beats) && eqArr(legacy.fast, next.fast) && legacy.beatPeriod === next.beatPeriod, 'R8 封装 analyzeAudioBuffer 与旧编辑器路径对同一音频产出 beats/fast/beatPeriod/strength 逐值一致')
  ok(next.version === RHYTHM_VERSION && RHYTHM_VERSION === SERVER_RHYTHM_VERSION && RHYTHM_VERSION === 2, `算法版本常量导出且前后端一致：RHYTHM_VERSION=${RHYTHM_VERSION}`)
  const payload = rhythmPayload(next)
  ok(!!payload && eqRhythm(payload, next) && !('sourceUrl' in payload), 'rhythmPayload 输出精简载荷（version/beats/fast/beatPeriod/strength，无 sourceUrl）')
  const srv = serverSanitizeRhythm(payload)
  ok(!!srv && eqRhythm(srv, payload), '客户端预分析载荷经服务端 sanitizeRhythm 校验：beats/fast/beatPeriod/strength/version 逐值一致（入库不丢精度）')
  ok(serverSanitizeRhythm(JSON.stringify(payload)) && eqRhythm(serverSanitizeRhythm(JSON.stringify(payload)), payload), '服务端 JSON 字符串 → 对象解析同样一致')
  ok(sanitizeRhythm({ ...payload, version: RHYTHM_VERSION + 1 }) === null && serverSanitizeRhythm({ ...payload, version: RHYTHM_VERSION + 1 }) === null, '版本不匹配：前后端校验均拒绝')
  ok(sanitizeRhythm({ ...payload, beats: [10, NaN] }) === null && serverSanitizeRhythm({ ...payload, beats: [10, NaN] }) === null, 'beats 含非有限数：前后端校验均拒绝')

  // 8.2 decodeAndAnalyzeRhythm：注入 AudioCtx（Node 无 WebAudio），返回带 version 的完整节拍表
  let acClosed = 0
  class FakeAC {
    async decodeAudioData() { return fakeAudioBuf() }
    close() { acClosed++ }
  }
  const bytes = new ArrayBuffer(16)
  const viaDecode = await decodeAndAnalyzeRhythm(bytes, { AudioCtx: FakeAC })
  ok(eqRhythm(viaDecode, next) && acClosed === 1, 'decodeAndAnalyzeRhythm：decodeAudioData → 单声道混音 → analyzeRhythm（返回当前 version，AudioContext 正常 close）')
  class BadAC { async decodeAudioData() { throw new Error('DECODE_FAILED') } close() {} }
  let decErr = null
  try { await decodeAndAnalyzeRhythm(bytes, { AudioCtx: BadAC }) } catch (e) { decErr = e }
  ok(decErr && /DECODE_FAILED/.test(decErr.message), 'decodeAndAnalyzeRhythm：解码失败按异常抛（由 ensureRhythm 走 error 兜底）')

  // 8.3 本地预分析 preanalyzeAudioFile：成功 / 解码失败 / 超时 → 静默 null（不阻断上传）
  const fakeFile = { name: 'song.wav', size: 16, async arrayBuffer() { return new ArrayBuffer(16) } }
  const pre = await preanalyzeAudioFile(fakeFile, { AudioCtx: FakeAC })
  ok(!!pre && eqRhythm(pre, next), 'preanalyzeAudioFile：本地 File.arrayBuffer → 解码 → analyzeRhythm，结果与编辑器算法逐值一致（同一音频 beats 一致断言）')
  ok(await preanalyzeAudioFile(fakeFile, { AudioCtx: BadAC }) === null, '预分析解码失败 → 返回 null（静默，不阻断上传）')
  class HangAC { decodeAudioData() { return new Promise(() => {}) } close() {} }
  const tHang = Date.now()
  const hang = await preanalyzeAudioFile(fakeFile, { AudioCtx: HangAC, timeoutMs: 40 })
  ok(hang === null && Date.now() - tHang < 1000, `预分析超时（注入 40ms）→ 返回 null 不挂起（默认超时 ${RHYTHM_PREANALYZE_TIMEOUT_MS}ms）`)
  ok(await preanalyzeAudioFile({ name: 'bad', size: 1 }, { AudioCtx: FakeAC }) === null && await preanalyzeAudioFile(null) === null, '预分析无 arrayBuffer / 空文件 → null')

  // 8.4 cachedRhythmForSong + resolveSongRhythm：命中缓存零字节请求；缺失 / 版本不匹配回退并回写
  const songUrl = 'https://adep.top/api/v1/projects/0e8976ca/files/songs%2Fup_cache.wav'
  const cached = cachedRhythmForSong({ id: 's1', audioUrl: songUrl, rhythm: payload })
  ok(!!cached && eqRhythm(cached, payload) && cached.sourceUrl === songUrl, 'cachedRhythmForSong：合法缓存（版本匹配）附带 sourceUrl 可直接使用')
  ok(cachedRhythmForSong({ audioUrl: songUrl, rhythm: { ...payload, version: RHYTHM_VERSION - 1 } }) === null, 'cachedRhythmForSong：版本不匹配 → 视为无缓存')
  ok(cachedRhythmForSong({ audioUrl: songUrl, rhythm: null }) === null && cachedRhythmForSong({ audioUrl: songUrl }) === null, 'cachedRhythmForSong：老歌 rhythm=null / 无字段 → 无缓存')

  {
    // 有缓存：fetchBytes 绝不能被调用（零整段下载）
    let fetchCalls = 0, wbCalls = 0
    const res = await resolveSongRhythm({ id: 's1', audioUrl: songUrl, rhythm: payload }, {
      fetchBytes: async () => { fetchCalls++; throw new Error('有缓存时不应下载音频字节') },
      decodeAndAnalyze: async () => { throw new Error('有缓存时不应解码') },
      writeBack: async () => { wbCalls++ },
    })
    ok(res.from === 'cache' && fetchCalls === 0 && wbCalls === 0 && eqRhythm(res.rhythm, payload) && res.rhythm.sourceUrl === songUrl, 'Editor 打开有缓存歌曲：直接命中 song.rhythm，fetchBytes / 解码 / 回写 0 次（零整段音频下载）')
  }
  {
    // 无缓存：下载 → 解码 → 回写（载荷无 sourceUrl）
    let fetchCalls = 0, decodeCalls = 0
    const wb = []
    const res = await resolveSongRhythm({ id: 's2', audioUrl: songUrl, rhythm: null }, {
      fetchBytes: async (s) => { fetchCalls++; return bytes },
      decodeAndAnalyze: async (b) => { decodeCalls++; return next },
      writeBack: async (id, r) => { wb.push({ id, r }) },
    })
    ok(res.from === 'analyzed' && fetchCalls === 1 && decodeCalls === 1 && res.wroteBack === true && eqRhythm(res.rhythm, payload) && res.rhythm.sourceUrl === songUrl, '无缓存旧歌：回退下载+分析一次，得到完整节拍表（sourceUrl 指向歌曲）')
    ok(wb.length === 1 && wb[0].id === 's2' && eqRhythm(wb[0].r, payload) && !('sourceUrl' in wb[0].r), '分析成功后回写 POST /api/songs/rhythm 载荷（{ id, rhythm }，无 sourceUrl）')
  }
  {
    // 版本不匹配：重新分析并覆盖缓存
    let fetchCalls = 0
    const wb = []
    const stale = { ...payload, version: RHYTHM_VERSION - 1, beats: [1, 2, 3], fast: [0, 0, 0] }
    const res = await resolveSongRhythm({ id: 's3', audioUrl: songUrl, rhythm: stale }, {
      fetchBytes: async () => { fetchCalls++; return bytes },
      decodeAndAnalyze: async () => next,
      writeBack: async (id, r) => { wb.push({ id, r }) },
    })
    ok(res.from === 'analyzed' && fetchCalls === 1 && res.wroteBack === true && eqRhythm(wb[0]?.r, payload) && !eqArr(res.rhythm.beats, stale.beats), '算法版本不匹配：丢弃旧缓存 → 重新分析 → 回写覆盖为当前版本节拍表')
  }
  {
    // 回写失败：静默，不影响编辑器使用节拍
    const res = await resolveSongRhythm({ id: 's4', audioUrl: songUrl }, {
      fetchBytes: async () => bytes,
      decodeAndAnalyze: async () => next,
      writeBack: async () => { throw new Error('HTTP 500') },
    })
    ok(res.wroteBack === false && res.from === 'analyzed' && eqRhythm(res.rhythm, payload), '回写失败（网络/服务端异常）：静默忽略，仍返回节拍表（无提示不阻断）')
  }
  {
    // 重新分析（force）：即使有缓存也走下载+分析并回写
    let fetchCalls = 0, wbCalls = 0
    const res = await resolveSongRhythm({ id: 's5', audioUrl: songUrl, rhythm: payload }, {
      force: true,
      fetchBytes: async () => { fetchCalls++; return bytes },
      decodeAndAnalyze: async () => next,
      writeBack: async () => { wbCalls++ },
    })
    ok(res.from === 'analyzed' && fetchCalls === 1 && wbCalls === 1, '「重新分析节拍」force：绕过缓存重新下载分析并回写')
  }
  {
    // 音频无节拍（beats 为空）：返回 empty，不回写
    let wbCalls = 0
    const res = await resolveSongRhythm({ id: 's6', audioUrl: songUrl }, {
      fetchBytes: async () => bytes,
      decodeAndAnalyze: async () => ({ version: RHYTHM_VERSION, beats: [], fast: [], beatPeriod: 650 }),
      writeBack: async () => { wbCalls++ },
    })
    ok(res.empty === true && res.rhythm === null && wbCalls === 0, '分析结果无节拍（空 beats）：返回 empty 走歌词均分兜底，不回写缓存')
  }

  // 8.5 api.songs.uploadFile：本地预分析结果随上传登记入库（直传 / 单次 / 分片），失败静默不阻断
  {
    const putUrl = 'https://adep.top/api/v1/projects/0e8976ca/files/songs%2Fup_rhythm_0001.wav?x-visibility=public'
    const fetches = []
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url)
      fetches.push({ url: u, method: init.method || 'GET', body: init.body })
      if (u === '/api/songs/upload-url') return jsonResp({ ok: true, uploadId: 'up_rhythm_0001', path: 'songs/up_up_rhythm_0001.wav', uploadUrl: putUrl, expiresAt: '' })
      if (u === '/api/songs/upload-complete') return jsonResp({ ok: true, song: { id: 'id_rhythm', audioUrl: 'https://adep.top/api/v1/projects/0e8976ca/files/songs%2Fup_rhythm_0001.wav', audioParts: null, rhythm: JSON.parse(init.body).rhythm || null } })
      throw new Error('意外的 fetch：' + u)
    }
    const xhr = installMockXHR(() => ({ status: 201, steps: [50, 100] }))
    const file = new File([new Uint8Array(5 * MB)], '带节拍.wav', { type: 'audio/wav' })
    const rhythmPromise = sleep(15).then(() => payload)
    const res = await api.songs.uploadFile(file, { title: '带节拍', durationMs: 30000, rhythm: rhythmPromise })
    xhr.restore()
    const complete = JSON.parse(fetches.find((f) => f.url === '/api/songs/upload-complete').body)
    const issue = JSON.parse(fetches.find((f) => f.url === '/api/songs/upload-url').body)
    ok(res.song?.id === 'id_rhythm' && res.song?.rhythm && eqRhythm(res.song.rhythm, payload), '直传上传携带本地预分析 rhythm：歌曲记录带入库节拍表（编辑器可直接命中缓存）')
    ok(!!complete.rhythm && eqRhythm(complete.rhythm, payload) && !('sourceUrl' in complete.rhythm), 'upload-complete 登记请求体含 rhythm（version/beats/fast/beatPeriod，无 sourceUrl）')
    ok(!issue.rhythm && fetches.length === 2 && xhr.calls.length === 1, 'upload-url 签发不携带 rhythm；仍只有 签发 → PUT → 登记（不额外发请求、不重传）')
  }
  {
    // R8 补漏：预分析结果延迟到登记阶段才读取——大文件上传期间预分析并行推进，慢设备 >3s 的分析结果也不会被提前丢弃
    const putUrl = 'https://adep.top/api/v1/projects/0e8976ca/files/songs%2Fup_rhythm_0004.wav?x-visibility=public'
    const fetches = []
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url)
      fetches.push({ url: u, method: init.method || 'GET', body: init.body })
      if (u === '/api/songs/upload-url') return jsonResp({ ok: true, uploadId: 'up_rhythm_0004', path: 'songs/up_up_rhythm_0004.wav', uploadUrl: putUrl, expiresAt: '' })
      if (u === '/api/songs/upload-complete') return jsonResp({ ok: true, song: { id: 'id_lazy_rhythm', audioParts: null, rhythm: JSON.parse(init.body).rhythm || null } })
      throw new Error('意外的 fetch：' + u)
    }
    const xhr = installMockXHR(() => ({ status: 201, steps: [40, 100] }))
    let metaCalls = 0
    let putsWhenRead = -1
    let xhrRef = null
    const rhythmFn = () => { metaCalls++; putsWhenRead = xhrRef.calls.length; return Promise.resolve(payload) }
    const file = new File([new Uint8Array(5 * MB)], '延迟取节拍.wav', { type: 'audio/wav' })
    // 保留 xhr 引用：rhythmFn 被调用时应已完成 PUT（calls.length === 1），而不是 uploadFile 一开始就调用（旧实现为 0）
    xhrRef = xhr
    const res = await api.songs.uploadFile(file, { title: '延迟取节拍', durationMs: 30000, rhythm: rhythmFn })
    xhr.restore()
    const complete = JSON.parse(fetches.find((f) => f.url === '/api/songs/upload-complete').body)
    ok(!!complete.rhythm && eqRhythm(complete.rhythm, payload) && res.song?.id === 'id_lazy_rhythm', '慢预分析：PUT 完成后登记前才取 rhythm，结果仍随登记入库（不因上传耗时长而丢弃）')
    ok(metaCalls === 1 && putsWhenRead === 1, '预分析函数/ Promise 延迟到 PUT 完成后才消费且只消费 1 次（上传字节阶段并行推进、不阻塞）')
  }
  {
    // R8 补漏：内置示例曲节拍常量（demo.js）合法且随 POST /api/songs 入库（示例作品打开零整段下载）
    const clean = sanitizeRhythm(DEMO_RHYTHM)
    ok(DEMO_AUDIO_URL === '/assets/audio/piano-slow-fast.m4a' && !!clean && clean.beats.length === 52 && clean.beatPeriod === 790, 'DEMO_RHYTHM：示例曲 52 拍 / beatPeriod 790，通过 sanitizeRhythm（version 匹配、fast 等长）')
    ok(JSON.stringify(rhythmPayload(DEMO_RHYTHM)) === JSON.stringify(clean), 'DEMO_RHYTHM 为精简载荷（无 sourceUrl），可原样随 POST /api/songs 入库')
  }
  {
    // 预分析失败（Promise reject）：上传照常成功，登记请求不带 rhythm 字段
    const fetches = []
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url)
      fetches.push({ url: u, body: init.body })
      if (u === '/api/songs/upload-url') return jsonResp({ ok: true, uploadId: 'up_rhythm_0002', path: 'songs/up_up_rhythm_0002.wav', uploadUrl: 'https://adep.top/put2', expiresAt: '' })
      if (u === '/api/songs/upload-complete') return jsonResp({ ok: true, song: { id: 'id_no_rhythm', audioParts: null } })
      throw new Error('意外的 fetch：' + u)
    }
    const xhr = installMockXHR(() => ({ status: 201, steps: [100] }))
    const file = new File([new Uint8Array(4 * MB)], '分析失败.wav', { type: 'audio/wav' })
    const failed = Promise.reject(new Error('DECODE_FAILED'))
    const res = await api.songs.uploadFile(file, { title: '分析失败', durationMs: 30000, rhythm: failed })
    xhr.restore()
    const complete = JSON.parse(fetches.find((f) => f.url === '/api/songs/upload-complete').body)
    ok(res.song?.id === 'id_no_rhythm' && !('rhythm' in complete), '本地预分析失败（reject）：不阻断上传，登记请求不带 rhythm（服务端静默按 null 入库，编辑器回退旧链路）')
  }
  {
    // rhythm 非法（版本不匹配 / 结构损坏）：同样静默忽略，不进登记请求
    const fetches = []
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url)
      fetches.push({ url: u, body: init.body })
      if (u === '/api/songs/upload-url') return jsonResp({ ok: true, uploadId: 'up_rhythm_0003', path: 'songs/up_up_rhythm_0003.wav', uploadUrl: 'https://adep.top/put3', expiresAt: '' })
      if (u === '/api/songs/upload-complete') return jsonResp({ ok: true, song: { id: 'id_bad_rhythm', audioParts: null } })
      throw new Error('意外的 fetch：' + u)
    }
    const xhr = installMockXHR(() => ({ status: 201, steps: [100] }))
    const file = new File([new Uint8Array(4 * MB)], '损坏节拍.wav', { type: 'audio/wav' })
    const res = await api.songs.uploadFile(file, { rhythm: { version: 99, beats: [1, 2], fast: [0, 0], beatPeriod: 650 } })
    xhr.restore()
    const complete = JSON.parse(fetches.find((f) => f.url === '/api/songs/upload-complete').body)
    ok(res.song?.id === 'id_bad_rhythm' && !('rhythm' in complete), 'rhythm 非法（版本不匹配）：不阻断上传，登记省略 rhythm')
  }
  {
    // 旧单次 multipart（≤3MB，无 XHR → 非直传）：FormData 带 rhythm 字段（JSON 字符串），且上传成功后进入同会话交接缓存
    if (globalThis.XMLHttpRequest !== undefined) delete globalThis.XMLHttpRequest
    let form = null, uploadedUrl = ''
    globalThis.fetch = async (url, init = {}) => {
      if (String(url) === '/api/songs/upload') {
        form = init.body
        uploadedUrl = 'https://adep.top/api/v1/projects/0e8976ca/files/songs%2Fsmall_song.m4a'
        return jsonResp({ ok: true, song: { id: 'id_small_rhythm', audioUrl: uploadedUrl, audioParts: null } })
      }
      throw new Error('意外的 fetch：' + url)
    }
    const file = new File([new Uint8Array(1 * MB)], '小节拍.m4a', { type: 'audio/mp4' })
    const res = await api.songs.uploadFile(file, { title: '小节拍', durationMs: 30000, rhythm: Promise.resolve(payload) })
    const formRhythm = JSON.parse(String(form?.get('rhythm') || 'null'))
    ok(res.song?.id === 'id_small_rhythm' && !!formRhythm && eqRhythm(formRhythm, payload), '≤3MB 单次 multipart 上传：FormData 携带 rhythm JSON 字符串（与预分析一致）')
    ok(sessionAudioFor(uploadedUrl) === file, '上传成功后本地 File 进入同会话音频交接缓存（按 audioUrl 登记）')
  }
  {
    // 分片上传（4MB，无 XHR → 回退 3MB 分片）：upload-complete JSON 带 rhythm；分片请求本身不携带
    let completeBody = null
    let chunkHasRhythm = false
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url)
      if (u === '/api/songs/upload-chunk') {
        if (init.body?.get?.('rhythm')) chunkHasRhythm = true
        return jsonResp({ ok: true })
      }
      if (u === '/api/songs/upload-complete') {
        completeBody = JSON.parse(init.body)
        return jsonResp({ ok: true, song: { id: 'id_chunk_rhythm', audioUrl: 'https://adep.top/chunked', audioParts: { mime: 'audio/wav', urls: ['a', 'b'] } } })
      }
      throw new Error('意外的 fetch：' + u)
    }
    const file = new File([new Uint8Array(4 * MB)], '大节拍.wav', { type: 'audio/wav' })
    const res = await api.songs.uploadFile(file, { title: '大节拍', durationMs: 30000, rhythm: payload })
    ok(res.song?.id === 'id_chunk_rhythm' && !!completeBody?.rhythm && eqRhythm(completeBody.rhythm, payload) && chunkHasRhythm === false, '分片上传（>3MB）：rhythm 只随 upload-complete 合并请求入库，分片请求不带')
  }

  // 8.6 R8-04 同会话原始音频交接（mediaSource）：单条、上限 40MiB、释放后回退网络
  {
    const realLoc = globalThis.location
    globalThis.location = { href: 'https://music-reel.adep.top/', origin: 'https://music-reel.adep.top' }
    releaseSessionAudio()
    const url = 'https://adep.top/api/v1/projects/0e8976ca/files/songs%2Fup_local_handoff.wav'
    const blob = new Blob([new Uint8Array([9, 8, 7, 6, 5])], { type: 'audio/wav' })
    ok(rememberSessionAudio(url, blob) === true && sessionAudioFor(url) === blob, 'rememberSessionAudio：上传成功的本地音频按 audioUrl 记入交接缓存（单条）')
    let netCalls = 0
    globalThis.fetch = async () => { netCalls++; throw new Error('命中交接缓存时不应访问网络') }
    const b1 = await fetchAudioBytes({ audioUrl: url, audioParts: null })
    const b2 = await fetchAudioBytes({ audioUrl: url })
    const b3parts = await fetchAudioBytes({ audioUrl: url, audioParts: { mime: 'audio/wav', urls: [url, 'https://adep.top/part1', 'https://adep.top/part2'] } })
    ok(b1.byteLength === 5 && new Uint8Array(b1)[0] === 9 && b2.byteLength === 5 && netCalls === 0, '同会话导出离线混音 / 再次读取命中交接缓存：零网络下载、字节一致（Blob 可重复读取）')
    ok(b3parts.byteLength === 5 && netCalls === 0, '分片歌曲（audioUrl=part0，带 audioParts）：同样命中同会话交接整份音频，零网络下载')
    releaseSessionAudio(url)
    globalThis.fetch = async (u) => { netCalls++; if (String(u) === url) return new Response(new Uint8Array([1, 2, 3]), { status: 200 }); throw new Error('意外的 fetch：' + u) }
    const b3 = await fetchAudioBytes({ audioUrl: url })
    ok(b3.byteLength === 3 && netCalls === 1, '释放 / 切换后（releaseSessionAudio）回退直链网络 fetch')
    const big = { size: SESSION_AUDIO_MAX_BYTES + 1, async arrayBuffer() { return new ArrayBuffer(0) } }
    rememberSessionAudio(url, blob)
    ok(rememberSessionAudio(url, big) === false && sessionAudioFor(url) === null, '超过 40MiB 的音频不缓存，并清掉旧单条（内存上限保护）')
    const bA = new Blob([new Uint8Array([1])]), bB = new Blob([new Uint8Array([2, 2])])
    rememberSessionAudio('https://adep.top/a.wav', bA)
    rememberSessionAudio('https://adep.top/b.wav', bB)
    ok(sessionAudioFor('https://adep.top/a.wav') === null && sessionAudioFor('https://adep.top/b.wav') === bB, '只保留单条：新上传替换旧歌曲，避免多条长曲占内存')
    releaseSessionAudio()
    ok(sessionAudioFor('https://adep.top/b.wav') === null, 'releaseSessionAudio() 清空交接缓存')
    if (realLoc === undefined) delete globalThis.location
    else globalThis.location = realLoc
  }
}


console.log('\n== 9. 错误分类纯函数（P2 Drop.vue 拆分：classifyStageError / classifyExportError） ==')
{
  // 建台错误：六类归因 + 兜底 + ctx 尾注
  const cases = [
    [{ code: 'ENSEMBLE_MISMATCH', message: 'ensemble mismatch' }, { version: 2, tries: 3, elapsedSec: 45 }, 'ensemble', '合奏舞台需要重新加载'],
    [{ code: 'BUILD_TIMEOUT' }, {}, 'build-timeout', '3D 引擎建台超时'],
    [{ message: '建台超时：engine' }, { version: 1, tries: 2, elapsedSec: 130 }, 'build-timeout', '3D 引擎建台超时'],
    [{ message: '引擎加载超时：60s' }, {}, 'loader-timeout', '3D 引擎加载超时'],
    [{ message: 'engine load timeout' }, {}, 'resource', '引擎资源加载失败'],
    [{ message: 'WebGL not available' }, {}, 'webgl', '当前设备无法启用 3D 渲染'],
    [{ code: 'RENDER_BLACK', message: '预览画面持续黑屏（渲染无输出）' }, {}, 'render-black', '预览画面一直黑屏'],
    [{ message: 'Failed to fetch' }, {}, 'resource', '引擎资源加载失败'],
    [{ message: 'net::ERR_TIMED_OUT' }, {}, 'build', '3D 舞台搭建失败'],
    [{ message: '普通未知错误' }, {}, 'build', '3D 舞台搭建失败'],
    [null, {}, 'build', '3D 舞台搭建失败'],
  ]
  for (const [err, ctx, kind, title] of cases) {
    const c = classifyStageError(err, ctx)
    ok(c.kind === kind && c.title === title && c.canRetry === true, `classifyStageError(${JSON.stringify(err).slice(0, 40)}) → ${kind}/${title}`)
  }
  const withCtx = classifyStageError({ code: 'BUILD_TIMEOUT' }, { version: 3, tries: 5, elapsedSec: 120 })
  ok(withCtx.reason.includes('第 3/5 版') && withCtx.reason.includes('120 秒'), 'ctx 尾注（第 x/y 版，已用 n 秒）')
  const noCtx = classifyStageError({ code: 'BUILD_TIMEOUT' }, {})
  ok(!noCtx.reason.includes('第 '), '无 ctx 不拼尾注')

  // 导出错误：取消/配额/网络/5xx/兜底编码
  const exp = [
    [{ code: 'EXPORT_CANCELLED' }, 'cancelled'],
    [{ code: 'ABORTED' }, 'cancelled'],
    [{ code: 'STORAGE_QUOTA_EXCEEDED' }, 'quota'],
    [{ status: 413 }, 'quota'],
    [{ status: 507 }, 'quota'],
    [{ message: 'storage quota exceeded' }, 'quota'],
    [{ code: 'NETWORK_ERROR' }, 'network'],
    [{ code: 'TIMEOUT' }, 'network'],
    [{ status: 408 }, 'network'],
    [{ status: 429 }, 'network'],
    [{ status: 502 }, 'server'],
    [{ status: 500 }, 'server'],
    [{ message: '编码器崩溃' }, 'encode'],
    [null, 'encode'],
  ]
  for (const [err, kind] of exp) {
    ok(classifyExportError(err) === kind, `classifyExportError(${JSON.stringify(err)}) → ${kind}`)
  }
  for (const [kind, meta] of Object.entries(EXPORT_ERROR_TEXT)) {
    ok(meta && typeof meta.title === 'string' && meta.title.length > 0 && typeof meta.reason === 'string' && meta.reason.length > 0, `EXPORT_ERROR_TEXT[${kind}] 标题+归因齐全`)
  }
  ok(EXPORT_ERROR_TEXT.cancelled.reason.includes('积分已退回'), '取消归因写明积分退回')
}


console.log('\n== 10. 布局缓存纯函数（P2 Drop.vue 拆分第二步：readLayoutCache / layoutMissReason / writeLayoutCache） ==')
{
  const mkStore = () => {
    const m = new Map()
    return {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, v),
      key: (i) => ([...m.keys()][i] ?? null),
      get length() { return m.size },
    }
  }
  const store = mkStore()
  // 写 → 读回：seed/version 整数校验
  writeLayoutCache('k1', 5, 9, store)
  const e = readLayoutCache('k1', store)
  ok(e && e.seed === 5 && e.version === 9, 'writeLayoutCache → readLayoutCache 回读 seed/version')
  // 坏数据（缺字段/非整数）→ null
  store.setItem('bad1', JSON.stringify({ seed: 'x', version: 2 }))
  store.setItem('bad2', JSON.stringify({ seed: 1 }))
  ok(readLayoutCache('bad1', store) === null && readLayoutCache('bad2', store) === null, '坏条目（seed 非整数/缺 version）判 null')
  ok(readLayoutCache('missing', store) === null, '缺失判 null')
  // 失效归因：song-mismatch（同引擎命中）/ engine-version（仅旧引擎版）/ none（无条目）
  const P = 'mr-drop-layout:'
  store.setItem(P + 'id:v12:x', '{}')
  store.setItem(P + 'id:v11:y', '{}')
  ok(layoutMissReason('id', 12, store) === 'song-mismatch', '同作品当前引擎版条目存在 → song-mismatch（歌词/配置变了）')
  ok(layoutMissReason('id', 11, store) === 'song-mismatch', '任一命中当前版条目 → song-mismatch')
  ok(layoutMissReason('id', 13, store) === 'engine-version', '只有旧引擎版条目 → engine-version')
  ok(layoutMissReason('other', 12, store) === 'none', '无该作品条目 → none')
  // localStorage 抛错（禁用存储）→ unavailable / null，不崩
  const throwing = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') }, key: () => null, get length() { throw new Error('denied') } }
  ok(layoutMissReason('id', 12, throwing) === 'unavailable', '存储抛错 → unavailable（仍可建台）')
  ok(readLayoutCache('k1', throwing) === null, '存储抛错读 → null 不崩')
  ok(writeLayoutCache('k2', 1, 1, throwing) === undefined, '存储抛错写 → 静默忽略不崩')
}

globalThis.fetch = realFetch
console.warn = realWarn

if (fails) {
  console.error(`\n✗ verify:ux 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:ux 全部通过')
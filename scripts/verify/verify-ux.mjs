// 第 4 轮体验/性能单测（不联网、不启动浏览器）：
//   R4-01 friendlyError：英文/技术错误 → 中文友好文案；中文业务 message 原样保留；HTTP 状态码映射
//   R4-04 分片并发上传：并发 2–3 路、乱序完成、单片失败重试、4xx 不重试、onProgress 单调递增、合并接口收到全部 index
// 运行：bun run verify:ux
import { friendlyError, fmtBytes } from '../../web/src/ui.js'
import { api, UPLOAD_CHUNK_SIZE, UPLOAD_CONCURRENCY, DIRECT_UPLOAD_LIMIT } from '../../web/src/api.js'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const MB = 1024 * 1024
const jsonResp = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } })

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

// ---------- 6. R5 直传优先（平台 ST-125）：XHR PUT 进度 / 登记 / 失败回退 / >45MB 分片 ----------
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
  // >45MB：不尝试直传，直接走分片（180s 长曲 ~78MB 超平台 50MiB/对象上限）
  const bigSize = DIRECT_UPLOAD_LIMIT + 1 * MB // 46MB → 16 片
  const log = setupMock({ delays: {} })
  const inner = globalThis.fetch
  let uploadUrlAsked = 0
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).endsWith('/upload-url')) { uploadUrlAsked++; return jsonResp({ ok: false, code: 'DIRECT_UPLOAD_UNAVAILABLE' }) }
    return inner(url, init)
  }
  const xhr = installMockXHR(() => ({ status: 201 }))
  const file = new File([new Uint8Array(bigSize)], 'long-180s.wav', { type: 'audio/wav' })
  const res = await api.songs.uploadFile(file, { title: '超限走分片' }, () => {})
  xhr.restore()
  const expectParts = Math.ceil(bigSize / UPLOAD_CHUNK_SIZE)
  ok(res.ok === true && uploadUrlAsked === 0 && xhr.calls.length === 0, '>45MB 文件不请求 upload-url、不尝试 PUT（直接走分片）')
  ok(log.chunkCalls.length === expectParts && log.maxInflight <= UPLOAD_CONCURRENCY, `46MB 切成 ${expectParts} 片并发上传（峰值 ${log.maxInflight} 路）`)
}

console.log('\n== 6.5 R6-01 直传 PUT 有界重试（网络波动 / 5xx / 403 / ABORTED / 回退分片） ==')
{
  // 6.5.1 网络错误后重试成功：每次重试都重新 POST upload-url（新 uploadId + 新签名 URL），只登记 1 次，进度不归零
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
  const t0 = Date.now()
  const res = await api.songs.uploadFile(file, { title: '三次网络错误' }, (done, total, info) => progress.push({ done, total, ...info }))
  const elapsed = Date.now() - t0
  xhr.restore()
  ok(issueCount === 3 && xhr.calls.length === 3, `首次 + 最多重试 2 次 = 3 次 PUT，每次都重新签发（签发 ${issueCount} / PUT ${xhr.calls.length}）`)
  ok(new Set(xhr.calls.map((c) => c.url)).size === 3, '3 次 PUT 分别用 3 个新 uploadId 的签名 URL')
  ok(elapsed >= 2800 && elapsed < 6000, `退避 1s + 2s 后放弃（实测 ${elapsed}ms）`)
  ok(res.ok === true && res.song?.id === 'id_fallback_chunks' && log.chunkCalls.length === 4, '全部失败才回退：10MB 切成 4 片走分片上传并成功')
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

globalThis.fetch = realFetch
console.warn = realWarn

if (fails) {
  console.error(`\n✗ verify:ux 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:ux 全部通过')
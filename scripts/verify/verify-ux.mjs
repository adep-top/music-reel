// 第 4 轮体验/性能单测（不联网、不启动浏览器）：
//   R4-01 friendlyError：英文/技术错误 → 中文友好文案；中文业务 message 原样保留；HTTP 状态码映射
//   R4-04 分片并发上传：并发 2–3 路、乱序完成、单片失败重试、4xx 不重试、onProgress 单调递增、合并接口收到全部 index
// 运行：bun run verify:ux
import { friendlyError, fmtBytes } from '../../web/src/ui.js'
import { api, UPLOAD_CHUNK_SIZE, UPLOAD_CONCURRENCY } from '../../web/src/api.js'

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

globalThis.fetch = realFetch
console.warn = realWarn

if (fails) {
  console.error(`\n✗ verify:ux 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:ux 全部通过')
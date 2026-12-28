// 歌曲：AI 生成 / 上传 / 列表 / 详情
//   GET  /api/songs            列表（?id= 时取详情；running 条目会向后端续查一次状态）
//   POST /api/songs/generate   建 AI 生成任务（异步：先落 running，前端轮询续查）
//   POST /api/songs/status     轮询详情（body: { id, aiConfig? }；带用户自带 AI 配置时用它续查）
//   POST /api/songs/provider-test  测试用户填写的 AI 服务地址是否可达 / 鉴权是否通过
//   POST /api/songs/upload     multipart 上传音频
//   POST /api/songs/upload-url 签发直传 URL（R5：ST-125 public 直传；returns uploadId/uploadUrl/path/expiresAt）
//   POST /api/songs/upload-chunk / upload-complete  分片上传（>45MB）或直传后登记（不带 total，凭 uploadId）
//   POST /api/songs/rhythm     回写节拍预分析缓存（R8：body { id, rhythm }；只允许归属访客改自己的歌）
//   POST /api/songs/onsets     回写人声起音缓存（v3.25：body { id, onsets }；同上）
//   POST /api/songs/bands      回写多球声部归属缓存（P2-78：body { id, bands }；同上）
//   POST /api/songs            登记一条已解析条目（audioUrl 由前端/上游给出）
/** 真实音乐桥接下载音频可能较慢：给单次状态/生成调用预留更长墙钟，避免平台默认 10s 超时。 */
export const timeoutMs = 120000

import {
  genId, now, extOf, normalizeText, jsonParseSafe, parseLyrics, pathSegments, externalFetch, withTimeout,
  visitorRequiredResp, notFoundResp, toStoredUrl, fromStoredUrl,
} from './_shared/util'
import { resolveIdentity, SESSION_INVALID, sessionInvalidResp } from './_shared/identity'
import {
  resolveMusicConfig,
  resolveAiMusicCost,
  resolveMusicDurationLimits,
  clampProviderSeconds,
  friendlyMusicHttpError,
  type MusicRuntimeConfig,
  type MusicConfigError,
} from './_shared/aiConfig'
import { validateAudioBuffer, type AudioMagic } from './_shared/mp3Audio'
import {
  getBalance,
  holdPoints,
  settleHold,
  refundHold,
  PointsBalanceError,
} from './_shared/points'
import {
  genUploadId, safeAudioExt, audioMimeOf, issueDirectUpload, claimDirectUpload, markUploadUsed, UPLOAD_ID_RE, DIRECT_UPLOAD_TTL_SECONDS,
  sweepUploads, storagePathOfUrl, removeStoragePaths, findUploads, deleteUploadRows,
} from './_shared/uploads'
import { parseRhythmJson, serializeRhythm } from './_shared/rhythm'
import { parseOnsetsJson, serializeOnsets } from './_shared/onsets'
import { parseBandsJson, serializeBands } from './_shared/bands'
import { calcAiProgress, providerProgressFromFeed, type AiProviderProgressLike } from './_shared/aiProgress'

/** 分片清单 { mime, urls } → 归一化 url；非法 / 空返回 null。 */
function parseParts(raw: unknown): { mime: string; urls: string[] } | null {
  if (raw === null || raw === undefined || raw === '') return null
  try {
    const o = typeof raw === 'string' ? JSON.parse(raw) : raw
    const urls = Array.isArray(o) ? o : (Array.isArray(o?.urls) ? o.urls : [])
    const clean = urls.map((u: unknown) => fromStoredUrl(u)).filter((u: unknown): u is string => typeof u === 'string' && !!u)
    if (!clean.length) return null
    return { mime: typeof o?.mime === 'string' ? o.mime : '', urls: clean }
  } catch {
    return null
  }
}

function rowToSong(r: Record<string, unknown>) {
  return {
    id: r.id,
    title: r.title,
    source: r.source,
    prompt: r.prompt,
    externalId: r.external_id ?? null,
    audioUrl: fromStoredUrl(r.audio_url),
    // R3-02：大文件分片清单（>3MB 上传时由 upload-chunk + upload-complete 写入）；旧单文件记录为 null
    audioParts: parseParts(r.parts_json),
    durationMs: r.duration_ms,
    lyrics: jsonParseSafe<{ lines: { startMs: number; text: string }[] }>(r.lyrics_json, { lines: [] }),
    // R8：节拍预分析缓存（上传前本地分析随歌入库）；老歌 / AI 生成歌 / 示例歌无缓存为 null，编辑器回退旧链路
    rhythm: parseRhythmJson(r.rhythm_json),
    // v3.25：人声起音表缓存（含量化波形缩略）；NULL / 版本不匹配 → null，工作台回退现场分析
    onsets: parseOnsetsJson(r.onsets_json),
    // P2-78：多球声部归属缓存；NULL / 版本不匹配 → null，纸墙回退现算
    bands: parseBandsJson(r.bands_json),
    status: r.status,
    error: r.error,
    createdAt: r.created_at,
  }
}

// ---------- 外部音乐服务适配层（Suno 兼容形状 / MiniMax Music3 桥接） ----------
// 配置来源（优先级从高到低）：
//   1) 前端「AI 配置」弹窗保存在用户浏览器的配置，随请求体 aiConfig 传入（不落库、不写日志）；
//   2) 站点项目 env（MUSIC_PROVIDER / MUSIC_API_BASE / MUSIC_API_KEY / MUSIC_MODEL / MUSIC_STYLE_DEFAULT）。
// 解析规则见 functions/_shared/aiConfig.ts（纯函数，有单测 verify:ai）。

type TaskStatus = 'running' | 'succeeded' | 'failed'

/** 可选幂等键（PAY-02）：8–64 位字母 / 数字 / - / _；作为歌曲 id 或重复提交兜底。 */
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/
/** 积分业务类型（PAY-01/PAY-02）：站点统一 AI 音乐生成。 */
const POINTS_BIZ_TYPE = 'ai_music'

/** 归一化各服务状态词到内部三态。 */
function normalizeStatus(raw: unknown): TaskStatus {
  const s = String(raw || '').toLowerCase()
  if (['complete', 'completed', 'succeeded', 'success'].includes(s)) return 'succeeded'
  if (['failed', 'error', 'failure'].includes(s)) return 'failed'
  return 'running' // queued / processing / in_progress / pending 等一律视为进行中
}

/** 鉴权头：未填、或填了占位值时不带 Bearer。 */
function authHeader(key: string): Record<string, string> {
  if (!key || key === 'not-needed' || key === 'none') return {}
  return { authorization: `Bearer ${key}` }
}

/** 把“连不上 / 超时”这类网络异常翻译成可读中文（不透出密钥、不糊一长串堆栈）。 */
function friendlyNetworkError(e: unknown, base: string, timeoutSec?: number): string {
  const msg = e instanceof Error ? e.message : String(e)
  if (msg === 'TIMEOUT') {
    return `连接 AI 音乐服务超时：${base}${timeoutSec ? ` 在 ${timeoutSec} 秒内没有响应` : ' 没有响应'}`
  }
  if (/abort|timeout/i.test(msg)) return `连接 AI 音乐服务超时：${base} 没有响应`
  return `无法连接 AI 音乐服务（${base}）：请检查 API 地址是否正确、服务是否在线、网络是否可达`
}

/** 向桥接创建音乐任务，返回外部任务 ID。 */
async function createMusicTask(
  ctx: AdepContext,
  cfg: MusicRuntimeConfig,
  opts: { prompt: string; lyrics: string; makeInstrumental: boolean; durationSec?: number },
): Promise<string> {
  let resp
  try {
    resp = await withTimeout(externalFetch(ctx, `${cfg.base}/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authHeader(cfg.key) },
      body: JSON.stringify({
        prompt: opts.prompt,
        lyrics: opts.lyrics || undefined,
        make_instrumental: opts.makeInstrumental,
        duration: opts.durationSec || undefined,
        model: cfg.model,
      }),
    }), 15000)
  } catch (e) {
    throw new Error(friendlyNetworkError(e, `${cfg.base}/generate`, 15))
  }
  if (!resp.ok) throw new Error(friendlyMusicHttpError(resp.status, '创建任务'))
  const data = (await resp.json()) as Record<string, unknown>
  const externalId = String(data.id || data.task_id || '')
  if (!externalId) throw new Error('音乐服务未返回任务 ID：请确认 API 地址指向 Suno 兼容桥接（/generate 返回 id）')
  return externalId
}

interface MusicTaskInfo {
  status: TaskStatus
  audioUrl: string | null
  title: string | null
  durationSec: number | null
  lyrics: string
  progress: AiProviderProgressLike
}

/** 轮询任务状态；完成后回查原生路径补歌词（feed 形状常不带歌词）。 */
async function fetchMusicTask(ctx: AdepContext, cfg: MusicRuntimeConfig, externalId: string): Promise<MusicTaskInfo> {
  let resp
  try {
    resp = await withTimeout(externalFetch(ctx, `${cfg.base}/feed/${externalId}`, {
      headers: authHeader(cfg.key),
    }), 12000)
  } catch (e) {
    throw new Error(friendlyNetworkError(e, `${cfg.base}/feed/${externalId}`, 12))
  }
  if (!resp.ok) throw new Error(friendlyMusicHttpError(resp.status, '查询任务状态'))
  const feed = (await resp.json()) as Record<string, unknown>
  const status = normalizeStatus(feed.status)
  const audioUrl = (feed.audio_url || feed.audioUrl || feed.url) as string | undefined
  const title = (feed.title as string | undefined) || null
  const durationSec = feed.duration ?? feed.seconds
  let lyrics = (feed.lyrics as string | undefined) || ''

  // 完成态且 feed 未带歌词时，回原生路径补一次。
  if (status === 'succeeded' && !lyrics && cfg.base) {
    try {
      const origin = new URL(cfg.base).origin
      const r2 = await withTimeout(externalFetch(ctx, `${origin}/v1/audio/music/${externalId}`, {
        headers: authHeader(cfg.key),
      }), 8000)
      if (r2.ok) {
        const native = (await r2.json()) as Record<string, unknown>
        lyrics = (native.lyrics as string | undefined) || lyrics
      }
    } catch { /* 补歌词失败不阻塞主流程 */ }
  }

  return {
    status,
    audioUrl: audioUrl || null,
    title,
    durationSec: typeof durationSec === 'number' && isFinite(durationSec) ? durationSec : null,
    lyrics,
    progress: providerProgressFromFeed(feed),
  }
}

/** 歌曲响应附带生成进度快照（P2-82）：不改 schema、不阻塞既有 rowToSong 调用方。 */
function songWithProgress(r: Record<string, unknown>, provider?: AiProviderProgressLike | null) {
  return {
    ...rowToSong(r),
    progress: calcAiProgress(r, Date.now(), provider || null),
  }
}

/** 下载结果：回存后的项目存储 URL + 实测音频时长（秒，解析不出为 null）+ 字节数。 */
interface DownloadedAudio {
  url: string
  durationSec: number | null
  magic: AudioMagic
  bytes: number
}

/**
 * 把桥接内网地址的音频下载下来，校验后回存项目存储，返回稳定可读的项目存储 URL 与实测时长。
 * 校验口径（P2-66）：content-type 必须 audio/*；魔数必须是可识别音频；MP3/WAV 要实测出时长。
 * 超时：保底 90s，按体积 ~10KB/s 估算，但封顶在函数自身预算内（timeoutMs - 12s），不允许超过函数墙钟。
 */
async function downloadAudioToStorage(
  ctx: AdepContext,
  externalId: string,
  audioUrl: string,
): Promise<DownloadedAudio> {
  // 兼容两种 headers 形态：生产为 Headers（.get）；本地沙箱归一化为普通记录对象。
  const getHeader = (h: unknown, name: string): string => {
    const hh = h as Record<string, unknown> | undefined
    if (!hh) return ''
    if (typeof hh.get === 'function') return hh.get(name) || ''
    return String(hh[name.toLowerCase()] ?? hh[name] ?? '')
  }
  // 先探响应头拿 content-length。桥接 /content 不支持 HEAD（404 + JSON 体），
  // 只有 HEAD 成功且 content-type 以 audio/ 开头时才采信体积，否则一律按 0 走保底超时。
  let contentLength = 0
  try {
    const head = await withTimeout(externalFetch(ctx, audioUrl, { method: 'HEAD' }), 10000)
    const headCt = getHeader(head.headers, 'content-type')
    if (head.ok && /^audio\//.test(headCt)) {
      contentLength = Number(getHeader(head.headers, 'content-length')) || 0
    }
  } catch { /* 桥接不支持 HEAD 时忽略，按保底超时走 */ }

  // 体积估算（10KB/s 保底吞吐）；超时封顶函数预算减去 12s 余量，避免被平台先杀成 502。
  const estimateMs = contentLength > 0 ? Math.ceil(contentLength / 10000) * 1000 + 20000 : 90000
  const downloadTimeoutMs = Math.min(Math.max(90000, estimateMs), timeoutMs - 12000)
  let resp
  try {
    resp = await withTimeout(externalFetch(ctx, audioUrl), downloadTimeoutMs)
  } catch (e) {
    const mb = contentLength > 0 ? `${(contentLength / 1048576).toFixed(1)} MB` : '未知大小'
    const estimateSec = contentLength > 0 ? Math.round(contentLength / 10000) : 0
    throw new Error(
      contentLength > 0
        ? `音频 ${mb}，已等待 ${Math.round(downloadTimeoutMs / 1000)} 秒仍未下完（按带宽估算需要约 ${estimateSec} 秒）：桥接带宽不足，请重试或换更短的时长`
        : `下载音频超时：已等待 ${Math.round(downloadTimeoutMs / 1000)} 秒仍未下完，请重试或换更短的时长`,
    )
  }
  if (!resp.ok) throw new Error(friendlyMusicHttpError(resp.status, '下载音频'))

  const ct = getHeader(resp.headers, 'content-type')
  const buf = new Uint8Array(await resp.arrayBuffer())
  const v = validateAudioBuffer(ct, buf)
  if (!v.ok) throw new Error(v.reason)

  const path = `songs/${externalId}.mp3`
  const storedType = /^audio\//.test(ct) ? ct : 'audio/mpeg'
  await ctx.cloud.storage.upload(path, buf, { visibility: 'public', contentType: storedType })
  // R1-02：只落库与 origin 无关的相对路径
  const url = toStoredUrl((await ctx.cloud.storage.getUrl(path)).url) as string
  return { url, durationSec: v.durationSec, magic: v.magic, bytes: buf.length }
}

/** 任务完成：下载回存并落库 succeeded。标题 / 歌词仅在原条目为空、且服务端返回了内容时才补，不覆盖用户已填内容。 */
async function settleSucceeded(
  ctx: AdepContext,
  db: AdepCloudDbTable,
  songId: string,
  externalId: string,
  info: MusicTaskInfo,
  opts: { requestedSec: number | undefined; minSec: number },
) {
  if (!info.audioUrl) throw new Error('音乐服务显示已完成，但未返回音频地址（audio_url）')
  const old = await db.where('id', songId).first()
  const downloaded = await downloadAudioToStorage(ctx, externalId, info.audioUrl)

  // 实测时长不足建台下限：判失败并落可读归因；不留 succeeded 空壳。
  // minSec 口径同 `web/src/render/marbleLimits.js` 的 `minDurationMs`（改动两侧必须同步，
  // 见 verify:ai-music-flow 的同源断言），避免「AI 放行、进纸墙再被打回」。
  if (downloaded.durationSec !== null && downloaded.durationSec < opts.minSec) {
    const reqText = opts.requestedSec ? `（请求 ${opts.requestedSec} 秒）` : ''
    throw new Error(
      `服务商这次只生成了 ${downloaded.durationSec.toFixed(1)} 秒${reqText}，不足建台所需（最少 ${opts.minSec} 秒）；可重试、换自己上传的音频，或改用纯音乐氛围模式`,
    )
  }
  // 时长必须来自音频实测；解析不出时长一律按失败处理，绝不采用 feed 回显的回声值。
  if (downloaded.durationSec === null) {
    throw new Error('音频时长无法实测（文件可能已损坏），按失败处理；可重试或换自己上传的音频')
  }
  const durationMs = Math.round(downloaded.durationSec * 1000)
  const update: Record<string, AdepSqlValue> = {
    audio_url: downloaded.url,
    duration_ms: durationMs,
    status: 'succeeded',
    error: null,
  }
  if (info.lyrics) {
    update.lyrics_json = JSON.stringify({ lines: parseLyrics(info.lyrics, durationMs ?? undefined) })
  }
  if (info.title && !old?.title) update.title = normalizeText(info.title)
  await db.where('id', songId).update(update)
}

/**
 * 取歌曲详情；若仍是 running 且有外部任务，就向后端续查一次（完成回存 / 失败落 failed）。
 * 续查用本次请求解析出的音乐服务配置（用户自带配置或站点 env）。
 */
async function getSongDetail(
  ctx: AdepContext,
  db: AdepCloudDbTable,
  id: string,
  cfg: MusicRuntimeConfig,
  owner: string,
): Promise<{ row: Record<string, unknown>; provider: AiProviderProgressLike | null } | null> {
  let row = await db.where('id', id).first()
  // R1-01：只允许归属访客读取（无主历史数据 / 别人的歌曲一律视为不存在）
  if (!row || !owner || row.visitor_id !== owner) return null
  let provider: AiProviderProgressLike | null = null

  if (row.status === 'running' && row.external_id && cfg.enabled && cfg.base) {
    try {
      const info = await fetchMusicTask(ctx, cfg, String(row.external_id))
      provider = info.progress
      if (info.status === 'succeeded') {
        try {
          const limits = resolveMusicDurationLimits(ctx.env)
          await settleSucceeded(ctx, db, id, String(row.external_id), info, { requestedSec: undefined, minSec: limits.minSec })
          // PAY-02：成功结算预扣单（只翻状态不动余额；重复结算幂等）。
          await settleHold(ctx, { owner, bizType: POINTS_BIZ_TYPE, bizId: id })
        } catch (e) {
          await db.where('id', id).update({ status: 'failed', error: e instanceof Error ? e.message : String(e) })
          await refundHold(ctx, { owner, bizType: POINTS_BIZ_TYPE, bizId: id, memo: 'AI 音乐生成失败退款' })
        }
        row = await db.where('id', id).first()
      } else if (info.status === 'failed') {
        await db.where('id', id).update({ status: 'failed', error: '音乐生成失败（服务商返回 failed）' })
        // PAY-02：服务商明确失败 → 幂等退款；重复轮询不会重复加余额。
        await refundHold(ctx, { owner, bizType: POINTS_BIZ_TYPE, bizId: id, memo: 'AI 音乐生成失败退款' })
        row = await db.where('id', id).first()
      }
    } catch (e) {
      // 续查容错：保留 running，下一次轮询再试；错误信息写回条目便于前端展示。
      await db.where('id', id).update({ error: e instanceof Error ? e.message : String(e) })
      row = await db.where('id', id).first()
    }
  }
  // 失败终态自愈：若预扣单仍为 held（例如上次退款途中函数被 OOM / 重启打断），
  // 后续任意一次详情查询都幂等补退，避免用户被静静吞掉积分。
  if (row.status === 'failed') {
    try {
      await refundHold(ctx, { owner, bizType: POINTS_BIZ_TYPE, bizId: id, memo: 'AI 音乐生成失败退款' })
    } catch (e) {
      // 本次补退失败不阻塞查询，下次轮询继续；记录原因便于排查。
      console.error('[songs] refund self-heal failed', id, e instanceof Error ? e.message : String(e))
    }
    row = await db.where('id', id).first()
  }
  return { row, provider }
}

const PROVIDER_NONE_MESSAGE =
  '还没有配置 AI 音乐服务。请点击「配置 AI 服务」填入你自己的 API 地址与密钥，或直接载入示例作品体验完整流程。'

export default async function songs(ctx: AdepContext) {
  const segs = pathSegments(ctx, 'songs')
  const sub = segs[0] || ''
  const db = ctx.cloud.db.table('songs')
  const identity = await resolveIdentity(ctx)
  if (identity === SESSION_INVALID) return sessionInvalidResp()
  const owner = identity.owner

  // ---------- 列表 / 详情 ----------
  if (ctx.method === 'GET') {
    const id = typeof ctx.query.id === 'string' ? ctx.query.id : ''
    if (id) {
      const { config: cfg } = resolveMusicConfig(ctx.env, null)
      const detail = await getSongDetail(ctx, db, id, cfg, owner)
      if (!detail) return notFoundResp()
      return { ok: true, song: songWithProgress(detail.row, detail.provider) }
    }
    if (!owner) return { ok: true, songs: [] }
    const rows = await db.where('visitor_id', owner).orderBy('created_at', 'desc').limit(50).get()
    return { ok: true, songs: rows.map(rowToSong) }
  }

  // ---------- 轮询详情（带用户自带 AI 配置续查；GET ?id= 仍兼容站点 env 配置） ----------
  if (ctx.method === 'POST' && sub === 'status') {
    const body = (ctx.body ?? {}) as { id?: string; aiConfig?: unknown }
    const id = typeof body.id === 'string' ? body.id : ''
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
    const { config: cfg, error } = resolveMusicConfig(ctx.env, body.aiConfig)
    if (error) return { __adepHttp: { status: 400, body: { ok: false, code: error.code, message: error.message } } }
    const detail = await getSongDetail(ctx, db, id, cfg, owner)
    if (!detail) return notFoundResp()
    return { ok: true, song: songWithProgress(detail.row, detail.provider) }
  }

  // ---------- 测试 AI 服务配置（可达性 + 鉴权初判，不创建生成任务、不扣费） ----------
  if (ctx.method === 'POST' && sub === 'provider-test') {
    const body = (ctx.body ?? {}) as { aiConfig?: unknown }
    const { config: cfg, error } = resolveMusicConfig(ctx.env, body.aiConfig)
    if (error) return { __adepHttp: { status: 400, body: { ok: false, code: error.code, message: error.message } } }
    if (!cfg.enabled || !cfg.base) {
      return { ok: false, code: 'PROVIDER_NONE', message: '还没有填写 API 地址与服务商' }
    }
    try {
      // 对 base 发一个 GET：Suno 兼容桥接根路径通常返回 404/405，只要拿到 HTTP 响应就说明地址可达。
      const resp = await withTimeout(externalFetch(ctx, cfg.base, { method: 'GET', headers: authHeader(cfg.key) }), 9000)
      if (resp.status === 401 || resp.status === 403) {
        return { ok: false, code: 'AUTH_FAILED', status: resp.status, message: friendlyMusicHttpError(resp.status, '连接测试') }
      }
      if (resp.status >= 500) {
        return { ok: false, code: 'UPSTREAM_ERROR', status: resp.status, message: friendlyMusicHttpError(resp.status, '连接测试') }
      }
      const authHint = resp.status === 404 || resp.status === 405 || resp.status === 400
        ? '地址可达（根路径无 GET 路由属于正常，生成时走 /generate 与 /feed）'
        : '地址可达'
      return { ok: true, reachable: true, status: resp.status, message: `${authHint} · HTTP ${resp.status}` }
    } catch (e) {
      return { ok: false, code: 'UNREACHABLE', message: friendlyNetworkError(e, cfg.base, 9) }
    }
  }

  // ---------- AI 生成 ----------
  if (ctx.method === 'POST' && sub === 'generate') {
    const body = (ctx.body ?? {}) as {
      title?: string
      prompt?: string
      mood?: string
      style?: string
      vocal?: string
      durationSec?: number
      lyrics?: string
      aiConfig?: unknown
      requestId?: string
    }
    const { config: cfg, error } = resolveMusicConfig(ctx.env, body.aiConfig)
    if (error) {
      return { __adepHttp: { status: 400, body: { ok: false, code: error.code, message: error.message } } }
    }

    const styleDefault = cfg.styleDefault || ''
    const prompt = normalizeText(
      [body.prompt, body.mood, body.style, styleDefault].filter(Boolean).join('，'),
    )
    if (!prompt) return { __adepHttp: { status: 400, body: { ok: false, error: '请先填写主题或选择情绪 / 风格' } } }

    if (!cfg.enabled) {
      return { ok: false, code: 'PROVIDER_NONE', message: PROVIDER_NONE_MESSAGE }
    }
    if (!cfg.base) {
      return { __adepHttp: { status: 400, body: { ok: false, code: 'AI_CONFIG_INVALID', message: '缺少 API 地址（MUSIC_API_BASE / 前端 AI 配置）' } } }
    }

    // 时长门槛：实测下限 / 防御上限；下发给 provider 的 seconds 夹到 [5,120]。
    const limits = resolveMusicDurationLimits(ctx.env)
    const requestedRaw = Number(body.durationSec)
    const requestedSec = Number.isFinite(requestedRaw) && requestedRaw > 0 ? requestedRaw : undefined
    if (requestedSec !== undefined && requestedSec > limits.maxSec) {
      return { __adepHttp: { status: 400, body: { ok: false, code: 'DURATION_TOO_LONG', message: `请求时长 ${requestedSec} 秒超出上限（最多 ${limits.maxSec} 秒）` } } }
    }
    const providerSeconds = clampProviderSeconds(body.durationSec)
    // 请求期下限（P2-66 补）：下限口径同 `marbleLimits.minDurationMs`。放在预扣之前 → 低于下限当场 400，
    // 不建任务、不预扣、不等 provider 生成完再失败（旧行为是生成完在回存阶段才判 failed，用户白等一次）。
    if (providerSeconds !== undefined && providerSeconds < limits.minSec) {
      return {
        __adepHttp: {
          status: 400,
          body: {
            ok: false,
            code: 'DURATION_TOO_SHORT',
            message: `请求时长 ${providerSeconds} 秒低于下限（最少 ${limits.minSec} 秒）：更短的成片不足以建台会被纸墙守卫拦下，请选 ${limits.minSec} 秒及以上`,
          },
        },
      }
    }

    if (!owner) return visitorRequiredResp()

    // PAY-02：仅站点统一配置（source=env）扣积分；用户自带 Key（source=user）不扣；站点未配置不扣；单价 0 为免费。
    const cost = resolveAiMusicCost(ctx.env)
    const charge = cfg.source === 'env' && cost > 0

    // 可选幂等键：合法字符 8–64；作为歌曲 id 或重复提交兜底；未传沿用 genId。
    const requestIdRaw = typeof body.requestId === 'string' ? body.requestId.trim() : ''
    if (requestIdRaw && !REQUEST_ID_RE.test(requestIdRaw)) {
      return { __adepHttp: { status: 400, body: { ok: false, code: 'BAD_REQUEST_ID', message: '请求标识格式不正确（8–64 位字母 / 数字 / - / _）' } } }
    }

    const makeInstrumental = body.vocal === 'instrumental'
    const externalLyrics = makeInstrumental ? '' : (body.lyrics || '')
    const title = normalizeText(body.title || prompt.slice(0, 20)) || '未命名歌曲'

    // 同访客同 requestId 重复提交 → 返回既有歌曲，不再次扣费 / 不建任务；跨访客撞 id → 409。
    let id = genId()
    if (requestIdRaw) {
      const existing = await db.where('id', requestIdRaw).first()
      if (existing) {
        if (existing.visitor_id !== owner) {
          return { __adepHttp: { status: 409, body: { ok: false, code: 'SONG_ID_CONFLICT', message: '歌曲标识已被占用' } } }
        }
        const row = await db.where('id', requestIdRaw).first()
        return {
          ok: true,
          song: songWithProgress(row!),
          already: true,
          points: { cost: 0, charged: false, balance: await getBalance(ctx, owner) },
        }
      }
      id = requestIdRaw
    }

    // 预扣：余额不足直接 402，不落歌曲 / 任务，不产生负余额或消费流水。
    let held = false
    if (charge) {
      try {
        const hold = await holdPoints(ctx, { owner, bizType: POINTS_BIZ_TYPE, bizId: id, amount: cost, memo: `AI 音乐生成 · ${title}` })
        held = hold.held
      } catch (e) {
        if (e instanceof PointsBalanceError) {
          const balance = await getBalance(ctx, owner)
          return {
            __adepHttp: {
              status: 402,
              body: {
                ok: false,
                code: 'INSUFFICIENT_POINTS',
                message: `积分余额不足：本次需要 ${cost} 积分，当前余额 ${balance}`,
                needed: cost,
                balance,
              },
            },
          }
        }
        throw e
      }
    }

    await db.insert({
      id,
      visitor_id: owner,
      title,
      source: 'ai',
      prompt,
      external_id: null,
      audio_url: null,
      duration_ms: null,
      lyrics_json: externalLyrics ? JSON.stringify({ lines: parseLyrics(externalLyrics) }) : null,
      rhythm_json: null,
      status: 'running',
      error: null,
      created_at: now(),
    })

    let lastInfo: MusicTaskInfo | null = null
    try {
      // 1) 建外部任务，回写 external_id。
      const externalId = await createMusicTask(ctx, cfg, {
        prompt,
        lyrics: externalLyrics,
        makeInstrumental,
        durationSec: providerSeconds,
      })
      await db.where('id', id).update({ external_id: externalId })

      // 2) 本次请求内短轮询若干轮；未完成则保持 running，交前端轮询续查。
      const MAX_ROUNDS = 5
      for (let round = 0; round < MAX_ROUNDS; round++) {
        await new Promise((r) => setTimeout(r, 1500))
        const info = await fetchMusicTask(ctx, cfg, externalId)
        lastInfo = info
        if (info.status === 'succeeded') {
          await settleSucceeded(ctx, db, id, externalId, info, { requestedSec, minSec: limits.minSec })
          // PAY-02：成功结算预扣单（只翻状态不动余额；重复结算幂等）。
          await settleHold(ctx, { owner, bizType: POINTS_BIZ_TYPE, bizId: id })
          break
        }
        if (info.status === 'failed') {
          await db.where('id', id).update({ status: 'failed', error: '音乐生成失败（服务商返回 failed）' })
          // PAY-02：服务商明确失败 → 幂等退款；重复轮询不会重复加余额。
          await refundHold(ctx, { owner, bizType: POINTS_BIZ_TYPE, bizId: id, memo: 'AI 音乐生成失败退款' })
          break
        }
      }
    } catch (e) {
      await db.where('id', id).update({ status: 'failed', error: e instanceof Error ? e.message : String(e) })
      // PAY-02：创建任务失败 / 异常失败 → 幂等退款（未预扣过则不动余额）。
      await refundHold(ctx, { owner, bizType: POINTS_BIZ_TYPE, bizId: id, memo: 'AI 音乐生成失败退款' })
    }

    const row = await db.where('id', id).first()
    return {
      ok: true,
      song: songWithProgress(row!, lastInfo?.progress),
      points: { cost: charge ? cost : 0, charged: held, balance: await getBalance(ctx, owner) },
    }
  }

  // ---------- 上传音频 ----------
  if (ctx.method === 'POST' && sub === 'upload') {
    const file = ctx.files[0]
    if (!file) return { __adepHttp: { status: 400, body: { ok: false, error: 'FILE_REQUIRED' } } }
    if (!owner) return visitorRequiredResp()

    const id = genId()
    const ext = extOf(file.name)
    const path = `songs/${id}.${ext}`
    await ctx.cloud.storage.upload(path, file.data, {
      visibility: 'public',
      contentType: file.type || 'audio/*',
    })
    // R1-02：只落库与 origin 无关的相对路径
    const url = toStoredUrl((await ctx.cloud.storage.getUrl(path)).url)

    const body = (ctx.body ?? {}) as { title?: string; lyrics?: string; durationMs?: number; rhythm?: unknown; onsets?: unknown }
    const title = normalizeText(body.title || file.name.replace(/\.[^.]+$/, '')) || '未命名歌曲'
    const lines = body.lyrics ? parseLyrics(body.lyrics, body.durationMs ? Number(body.durationMs) : undefined) : []
    const durationMs = body.durationMs ? Number(body.durationMs) : null
    // R8：可选节拍预分析缓存（非法 / 版本不匹配 / 超大 → 静默忽略，不影响上传成功）
    const rhythmJson = serializeRhythm(body.rhythm)
    // v3.25：可选人声起音缓存（非法 / 超大 → 静默忽略，不影响上传成功）
    const onsetsJson = serializeOnsets(body.onsets)

    await db.insert({
      id,
      visitor_id: owner,
      title,
      source: 'upload',
      prompt: null,
      external_id: null,
      audio_url: url,
      duration_ms: durationMs,
      lyrics_json: JSON.stringify({ lines }),
      rhythm_json: rhythmJson,
      onsets_json: onsetsJson,
      status: 'succeeded',
      error: null,
      created_at: now(),
    })

    const row = await db.where('id', id).first()
    return { ok: true, song: rowToSong(row!) }
  }

  // ---------- 直传签发（R5）：POST /api/songs/upload-url → { uploadId, uploadUrl, path, expiresAt } ----------
  // 浏览器拿 uploadUrl 直接 PUT 存储（≤50MiB 单对象），完成后 POST /api/songs/upload-complete 凭 uploadId 登记。
  if (ctx.method === 'POST' && sub === 'upload-url') {
    if (!owner) return visitorRequiredResp()
    await sweepUploads(ctx) // R6-03：惰性清扫过期凭证（异常吞掉，不阻塞签发）
    const body = (ctx.body ?? {}) as { filename?: string; ext?: string; mime?: string }
    const ext = safeAudioExt(body.ext || (body.filename ? extOf(body.filename) : ''))
    const mime = audioMimeOf(ext, body.mime)
    const uploadId = genUploadId()
    const path = `songs/up_${uploadId}.${ext}`
    const issued = await issueDirectUpload({ ctx, uploadId, owner, kind: 'song', videoId: null, path, ext, mime, prefix: 'songs/' })
    if (!issued.ok) return issued
    return {
      ok: true, uploadId: issued.uploadId, uploadUrl: issued.uploadUrl, path: issued.path,
      expiresAt: issued.expiresAt, expiresIn: DIRECT_UPLOAD_TTL_SECONDS, mime,
    }
  }

  // ---------- 分片上传（R3-02）：线上云函数单次请求 >~6MB 会撞平台 8MB RPC 帧上限 / 128MB OOM ----------
  // 前端把 >3MB 的音频按 3MB 切片：每片 POST /api/songs/upload-chunk（multipart: chunk, uploadId, index, total）
  // 存到 songs/up_<uploadId>.part<index>；全部传完再 POST /api/songs/upload-complete（JSON）建歌曲记录。
  if (ctx.method === 'POST' && sub === 'upload-chunk') {
    if (!owner) return visitorRequiredResp()
    const body = (ctx.body ?? {}) as { uploadId?: string; index?: number | string; total?: number | string }
    const uploadId = String(body.uploadId || '')
    const index = Number(body.index)
    const total = Number(body.total)
    if (!/^[a-z0-9]{8,40}$/.test(uploadId)) return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_UPLOAD_ID' } } }
    if (!Number.isInteger(index) || index < 0 || index >= 400) return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_INDEX' } } }
    if (!Number.isInteger(total) || total < 1 || total > 400 || index >= total) return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_TOTAL' } } }
    const chunk = ctx.files[0]
    if (!chunk) return { __adepHttp: { status: 400, body: { ok: false, error: 'CHUNK_REQUIRED' } } }
    if (chunk.data.length > 4 * 1024 * 1024) return { __adepHttp: { status: 413, body: { ok: false, error: 'CHUNK_TOO_LARGE' } } }
    const path = `songs/up_${uploadId}.part${index}`
    await ctx.cloud.storage.upload(path, chunk.data, { visibility: 'public', contentType: 'application/octet-stream' })
    return { ok: true, uploadId, index, size: chunk.data.length, total }
  }

  if (ctx.method === 'POST' && sub === 'upload-complete') {
    if (!owner) return visitorRequiredResp()
    const body = (ctx.body ?? {}) as { uploadId?: string; total?: number | string; path?: string; filename?: string; title?: string; lyrics?: string; durationMs?: number | string; mime?: string; rhythm?: unknown; onsets?: unknown }
    const uploadId = String(body.uploadId || '')
    const hasTotal = body.total !== undefined && body.total !== null && body.total !== ''
    const filename = String(body.filename || '')
    const mime = String(body.mime || 'audio/mpeg')
    const title = normalizeText(body.title || filename.replace(/\.[^.]+$/, '')) || '未命名歌曲'
    const durationMs = body.durationMs ? Number(body.durationMs) : null
    const lines = body.lyrics ? parseLyrics(String(body.lyrics), durationMs ?? undefined) : []
    // R8：可选节拍预分析缓存（非法静默忽略为 null）
    const rhythmJson = serializeRhythm(body.rhythm)
    const onsetsJson = serializeOnsets(body.onsets)

    // R5 直传单文件登记：不带 total、凭 uploadId（uploads 表签发凭证）登记；校验归属 / 路径一致 / 对象已上传
    // R7-01 幂等：凭证已消费且同访客同 uploadId 的歌曲已在库（audio_url 含 up_<uploadId>）→ 直接返回已建记录（already:true），不重复插入
    if (!hasTotal) {
      const claim = await claimDirectUpload({
        ctx, uploadId, owner, kind: 'song', videoId: null,
        path: body.path ? String(body.path) : undefined,
      })
      if (!claim.ok) return claim.resp
      if (claim.already && claim.artifact) {
        return { ok: true, song: rowToSong(claim.artifact), via: 'direct', already: true }
      }
      await markUploadUsed(ctx, claim.row, owner)
      const id = genId()
      await db.insert({
        id,
        visitor_id: owner,
        title,
        source: 'upload',
        prompt: null,
        external_id: null,
        audio_url: claim.url,
        parts_json: null,
        duration_ms: durationMs,
        lyrics_json: JSON.stringify({ lines }),
        rhythm_json: rhythmJson,
        onsets_json: onsetsJson,
        status: 'succeeded',
        error: null,
        created_at: now(),
      })
      const row = await db.where('id', id).first()
      return { ok: true, song: rowToSong(row!), via: 'direct' }
    }

    const total = Number(body.total)
    if (!UPLOAD_ID_RE.test(uploadId) || !Number.isInteger(total) || total < 1 || total > 400) {
      return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_UPLOAD_META' } } }
    }
    const prefix = `songs/up_${uploadId}.part`
    const files = await ctx.cloud.storage.list(prefix)
    const byIndex = new Map<number, string>()
    for (const f of files) {
      const name = (f as { path?: string; key?: string }).path || (f as { key?: string }).key || ''
      const m = String(name).match(/\.part(\d+)$/)
      if (m) byIndex.set(Number(m[1]), String(name))
    }
    const urls: string[] = []
    for (let i = 0; i < total; i++) {
      const p = byIndex.get(i)
      if (!p) return { __adepHttp: { status: 400, body: { ok: false, error: 'CHUNK_MISSING', message: `缺少第 ${i + 1}/${total} 片，请重新上传` } } }
      urls.push(toStoredUrl((await ctx.cloud.storage.getUrl(p)).url) as string)
    }
    const id = genId()
    await db.insert({
      id,
      visitor_id: owner,
      title,
      source: 'upload',
      prompt: null,
      external_id: null,
      audio_url: urls[0],
      parts_json: JSON.stringify({ mime, urls }),
      duration_ms: durationMs,
      lyrics_json: JSON.stringify({ lines }),
      rhythm_json: rhythmJson,
      status: 'succeeded',
      error: null,
      created_at: now(),
    })
    const row = await db.where('id', id).first()
    return { ok: true, song: rowToSong(row!) }
  }

  // ---------- 回写节拍预分析缓存（R8）----------
  // 旧歌 / 回退路径（编辑器下载音频重新分析）成功后尽力回写，下次打开秒出节拍；只允许归属访客更新自己的歌。
  if (ctx.method === 'POST' && sub === 'rhythm') {
    if (!owner) return visitorRequiredResp()
    const body = (ctx.body ?? {}) as { id?: string; rhythm?: unknown }
    const id = typeof body.id === 'string' ? body.id : ''
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
    const row = await db.where('id', id).first()
    // 跨访客 / 不存在 / 无主历史数据统一 404（不泄露归属）
    if (!row || row.visitor_id !== owner) return notFoundResp()
    const rhythm = serializeRhythm(body.rhythm)
    if (!rhythm) return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_RHYTHM' } } }
    await db.where('id', id).where('visitor_id', owner).update({ rhythm_json: rhythm })
    const fresh = await db.where('id', id).first()
    return { ok: true, rhythm: parseRhythmJson(fresh?.rhythm_json ?? rhythm) }
  }

  // ---------- 回写人声起音缓存（v3.25）----------
  // 工作台首次分析完人声后尽力回写（含量化波形缩略），下次打开直接命中；只允许归属访客更新自己的歌。
  if (ctx.method === 'POST' && sub === 'onsets') {
    if (!owner) return visitorRequiredResp()
    const body = (ctx.body ?? {}) as { id?: string; onsets?: unknown }
    const id = typeof body.id === 'string' ? body.id : ''
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
    const row = await db.where('id', id).first()
    // 跨访客 / 不存在 / 无主历史数据统一 404（不泄露归属）
    if (!row || row.visitor_id !== owner) return notFoundResp()
    const onsets = serializeOnsets(body.onsets)
    if (!onsets) return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_ONSETS' } } }
    await db.where('id', id).where('visitor_id', owner).update({ onsets_json: onsets })
    const fresh = await db.where('id', id).first()
    return { ok: true, onsets: parseOnsetsJson(fresh?.onsets_json ?? onsets) }
  }

  // ---------- 回写多球声部归属缓存（P2-78）----------
  // 纸墙首次算完 analyzeBands 后尽力回写，下次打开零下载复用；只允许归属访客更新自己的歌。
  if (ctx.method === 'POST' && sub === 'bands') {
    if (!owner) return visitorRequiredResp()
    const body = (ctx.body ?? {}) as { id?: string; bands?: unknown }
    const id = typeof body.id === 'string' ? body.id : ''
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
    const row = await db.where('id', id).first()
    if (!row || row.visitor_id !== owner) return notFoundResp()
    const bands = serializeBands(body.bands)
    if (!bands) return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_BANDS' } } }
    await db.where('id', id).where('visitor_id', owner).update({ bands_json: bands })
    const fresh = await db.where('id', id).first()
    return { ok: true, bands: parseBandsJson(fresh?.bands_json ?? bands) }
  }

  // ---------- 登记条目（前端解析后直接入库） ----------
  if (ctx.method === 'POST') {
    const body = (ctx.body ?? {}) as {
      title?: string
      audioUrl?: string
      durationMs?: number
      lyrics?: { lines: { startMs: number; text: string }[] }
      source?: 'ai' | 'upload'
      rhythm?: unknown
      onsets?: unknown
    }
    if (!body.audioUrl) return { __adepHttp: { status: 400, body: { ok: false, error: 'AUDIO_URL_REQUIRED' } } }
    if (!owner) return visitorRequiredResp()
    const id = genId()
    const title = normalizeText(body.title || '未命名歌曲')
    await db.insert({
      id,
      visitor_id: owner,
      title,
      source: body.source || 'upload',
      prompt: null,
      external_id: null,
      audio_url: toStoredUrl(body.audioUrl),
      duration_ms: body.durationMs ? Number(body.durationMs) : null,
      lyrics_json: JSON.stringify({ lines: body.lyrics?.lines ?? [] }),
      rhythm_json: serializeRhythm(body.rhythm),
      onsets_json: serializeOnsets(body.onsets),
      status: 'succeeded',
      error: null,
      created_at: now(),
    })
    const row = await db.where('id', id).first()
    return { ok: true, song: rowToSong(row!) }
  }

  // ---------- 删除 ----------
  if (ctx.method === 'DELETE') {
    const id = typeof ctx.query.id === 'string' ? ctx.query.id : ''
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
    if (!owner) return notFoundResp()
    const row = await db.where('id', id).first()
    if (!row || row.visitor_id !== owner) return notFoundResp()
    await db.where('id', id).where('visitor_id', owner).delete()
    // R6-02：删行后 best-effort 清理存储对象（单文件 / 全部分片）与关联 uploads 凭证行；站内 /assets/... 不可删；失败不阻断响应
    try {
      const paths: Array<string | null> = [storagePathOfUrl(row.audio_url)]
      const parts = parseParts(row.parts_json)
      if (parts) for (const u of parts.urls) paths.push(storagePathOfUrl(u))
      const known = paths.filter((x): x is string => !!x)
      const uploads = await findUploads(ctx, { paths: known })
      for (const u of uploads) paths.push(storagePathOfUrl((u as { url?: string }).url || ''), (u as { path?: string }).path || null)
      await removeStoragePaths(ctx, paths)
      await deleteUploadRows(ctx, uploads)
    } catch (e) {
      console.warn('[songs] 删除存储对象失败（已忽略）：', (e as Error)?.message || e)
    }
    return { ok: true }
  }

  return { __adepHttp: { status: 405, body: { ok: false, error: 'METHOD_NOT_ALLOWED' } } }
}

export type { MusicConfigError }
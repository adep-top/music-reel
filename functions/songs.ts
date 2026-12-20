// 歌曲：AI 生成 / 上传 / 列表 / 详情
//   GET  /api/songs            列表（?id= 时取详情；running 条目会向后端续查一次状态）
//   POST /api/songs/generate   建 AI 生成任务（异步：先落 running，前端轮询续查）
//   POST /api/songs/upload     multipart 上传音频
//   POST /api/songs            登记一条已解析条目（audioUrl 由前端/上游给出）
import { genId, now, extOf, normalizeText, jsonParseSafe, parseLyrics, pathSegments } from './_shared/util'

function rowToSong(r: Record<string, unknown>) {
  return {
    id: r.id,
    title: r.title,
    source: r.source,
    prompt: r.prompt,
    externalId: r.external_id ?? null,
    audioUrl: r.audio_url,
    durationMs: r.duration_ms,
    lyrics: jsonParseSafe<{ lines: { startMs: number; text: string }[] }>(r.lyrics_json, { lines: [] }),
    status: r.status,
    error: r.error,
    createdAt: r.created_at,
  }
}

// ---------- 外部音乐服务适配层（Suno 兼容形状 / MiniMax Music3 桥接） ----------

type TaskStatus = 'running' | 'succeeded' | 'failed'

/** 归一化各服务状态词到内部三态。 */
function normalizeStatus(raw: unknown): TaskStatus {
  const s = String(raw || '').toLowerCase()
  if (['complete', 'completed', 'succeeded', 'success'].includes(s)) return 'succeeded'
  if (['failed', 'error', 'failure'].includes(s)) return 'failed'
  return 'running' // queued / processing / in_progress / pending 等一律视为进行中
}

/** 鉴权头：桥接默认不校验；填了真实 token（且不是占位值）才带 Bearer。 */
function authHeader(key: string): Record<string, string> {
  if (!key || key === 'not-needed' || key === 'none') return {}
  return { authorization: `Bearer ${key}` }
}

interface BridgeConfig {
  enabled: boolean
  base: string
  key: string
  model: string
}

function readBridgeConfig(env: Readonly<Record<string, string>> | undefined): BridgeConfig {
  const e = env || {}
  const provider = (e.MUSIC_PROVIDER || 'none').trim()
  return {
    enabled: provider !== '' && provider !== 'none',
    base: (e.MUSIC_API_BASE || '').replace(/\/+$/, ''),
    key: e.MUSIC_API_KEY || '',
    model: e.MUSIC_MODEL || 'minimax-music-3',
  }
}

/** 向桥接创建音乐任务，返回外部任务 ID。 */
async function createMusicTask(
  ctx: AdepContext,
  cfg: BridgeConfig,
  opts: { prompt: string; lyrics: string; makeInstrumental: boolean; durationSec?: number },
): Promise<string> {
  const resp = await ctx.cloud.fetch(`${cfg.base}/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeader(cfg.key) },
    body: JSON.stringify({
      prompt: opts.prompt,
      lyrics: opts.lyrics || undefined,
      make_instrumental: opts.makeInstrumental,
      duration: opts.durationSec || undefined,
      model: cfg.model,
    }),
  })
  if (!resp.ok) throw new Error(`音乐服务响应异常：HTTP ${resp.status}`)
  const data = (await resp.json()) as Record<string, unknown>
  const externalId = String(data.id || data.task_id || '')
  if (!externalId) throw new Error('音乐服务未返回任务 ID')
  return externalId
}

interface MusicTaskInfo {
  status: TaskStatus
  audioUrl: string | null
  title: string | null
  durationSec: number | null
  lyrics: string
}

/** 轮询任务状态；完成后回查原生路径补歌词（feed 形状常不带歌词）。 */
async function fetchMusicTask(ctx: AdepContext, cfg: BridgeConfig, externalId: string): Promise<MusicTaskInfo> {
  const resp = await ctx.cloud.fetch(`${cfg.base}/feed/${externalId}`, {
    headers: authHeader(cfg.key),
  })
  if (!resp.ok) throw new Error(`任务状态查询失败：HTTP ${resp.status}`)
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
      const r2 = await ctx.cloud.fetch(`${origin}/v1/audio/music/${externalId}`, {
        headers: authHeader(cfg.key),
      })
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
  }
}

/** 把桥接内网地址的音频下载下来，回存项目存储，返回稳定可读的项目存储 URL。 */
async function downloadAudioToStorage(
  ctx: AdepContext,
  externalId: string,
  audioUrl: string,
): Promise<string> {
  const resp = await ctx.cloud.fetch(audioUrl)
  if (!resp.ok) throw new Error(`音频下载失败：HTTP ${resp.status}`)
  const buf = await resp.arrayBuffer()
  const path = `songs/${externalId}.mp3`
  await ctx.cloud.storage.upload(path, buf, { visibility: 'public', contentType: 'audio/mpeg' })
  return (await ctx.cloud.storage.getUrl(path)).url
}

/** 任务完成：下载回存并落库 succeeded。标题 / 歌词仅在原条目为空、且服务端返回了内容时才补，不覆盖用户已填内容。 */
async function settleSucceeded(
  ctx: AdepContext,
  db: AdepCloudDbTable,
  songId: string,
  externalId: string,
  info: MusicTaskInfo,
) {
  if (!info.audioUrl) throw new Error('音乐服务完成但未返回音频地址')
  const old = await db.where('id', songId).first()
  const audioUrl = await downloadAudioToStorage(ctx, externalId, info.audioUrl)
  const durationMs = info.durationSec ? Math.round(info.durationSec * 1000) : null
  const update: Record<string, unknown> = {
    audio_url: audioUrl,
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

export default async function songs(ctx: AdepContext) {
  const segs = pathSegments(ctx, 'songs')
  const sub = segs[0] || ''
  const db = ctx.cloud.db.table('songs')
  const cfg = readBridgeConfig(ctx.env)

  // ---------- 列表 / 详情 ----------
  if (ctx.method === 'GET') {
    const id = typeof ctx.query.id === 'string' ? ctx.query.id : ''
    if (id) {
      let row = await db.where('id', id).first()
      if (!row) return { __adepHttp: { status: 404, body: { ok: false, error: 'NOT_FOUND' } } }

      // running 且有外部任务：向后端续查一次状态（完成则回存，失败则落 failed）。
      if (row.status === 'running' && row.external_id && cfg.enabled) {
        try {
          const info = await fetchMusicTask(ctx, cfg, String(row.external_id))
          if (info.status === 'succeeded') {
            await settleSucceeded(ctx, db, id, String(row.external_id), info)
            row = await db.where('id', id).first()
          } else if (info.status === 'failed') {
            await db.where('id', id).update({ status: 'failed', error: '音乐生成失败' })
            row = await db.where('id', id).first()
          }
        } catch (e) {
          // 续查容错：保留 running，下一次轮询再试。
          await db.where('id', id).update({ error: e instanceof Error ? e.message : String(e) })
        }
      }
      return { ok: true, song: rowToSong(row!) }
    }
    const rows = await db.select().orderBy('created_at', 'desc').limit(50).get()
    return { ok: true, songs: rows.map(rowToSong) }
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
    }
    const styleDefault = ctx.env?.MUSIC_STYLE_DEFAULT || ''
    const prompt = normalizeText(
      [body.prompt, body.mood, body.style, styleDefault].filter(Boolean).join('，'),
    )
    if (!prompt) return { __adepHttp: { status: 400, body: { ok: false, error: 'PROMPT_REQUIRED' } } }

    if (!cfg.enabled) {
      return {
        ok: false,
        code: 'PROVIDER_NONE',
        message: '未配置 AI 音乐服务商，请切换到「上传音乐」模式，或在项目环境变量中配置 MUSIC_PROVIDER / MUSIC_API_BASE。',
      }
    }
    if (!cfg.base) return { __adepHttp: { status: 400, body: { ok: false, error: 'MUSIC_API_BASE 未配置' } } }

    const makeInstrumental = body.vocal === 'instrumental'
    const externalLyrics = makeInstrumental ? '' : (body.lyrics || '')
    const id = genId()
    const title = normalizeText(body.title || prompt.slice(0, 20)) || '未命名歌曲'
    await db.insert({
      id,
      title,
      source: 'ai',
      prompt,
      external_id: null,
      audio_url: null,
      duration_ms: body.durationSec ? body.durationSec * 1000 : null,
      lyrics_json: externalLyrics ? JSON.stringify({ lines: parseLyrics(externalLyrics) }) : null,
      status: 'running',
      error: null,
      created_at: now(),
    })

    try {
      // 1) 建外部任务，回写 external_id。
      const externalId = await createMusicTask(ctx, cfg, {
        prompt,
        lyrics: externalLyrics,
        makeInstrumental,
        durationSec: body.durationSec || undefined,
      })
      await db.where('id', id).update({ external_id: externalId })

      // 2) 本次请求内短轮询若干轮；未完成则保持 running，交前端轮询续查。
      const MAX_ROUNDS = 5
      for (let round = 0; round < MAX_ROUNDS; round++) {
        await new Promise((r) => setTimeout(r, 1500))
        const info = await fetchMusicTask(ctx, cfg, externalId)
        if (info.status === 'succeeded') {
          await settleSucceeded(ctx, db, id, externalId, info)
          break
        }
        if (info.status === 'failed') {
          await db.where('id', id).update({ status: 'failed', error: '音乐生成失败' })
          break
        }
      }
    } catch (e) {
      await db.where('id', id).update({ status: 'failed', error: e instanceof Error ? e.message : String(e) })
    }

    const row = await db.where('id', id).first()
    return { ok: true, song: rowToSong(row!) }
  }

  // ---------- 上传音频 ----------
  if (ctx.method === 'POST' && sub === 'upload') {
    const file = ctx.files[0]
    if (!file) return { __adepHttp: { status: 400, body: { ok: false, error: 'FILE_REQUIRED' } } }

    const id = genId()
    const ext = extOf(file.name)
    const path = `songs/${id}.${ext}`
    await ctx.cloud.storage.upload(path, file.data, {
      visibility: 'public',
      contentType: file.type || 'audio/*',
    })
    const { url } = await ctx.cloud.storage.getUrl(path)

    const body = (ctx.body ?? {}) as { title?: string; lyrics?: string; durationMs?: number }
    const title = normalizeText(body.title || file.name.replace(/\.[^.]+$/, '')) || '未命名歌曲'
    const lines = body.lyrics ? parseLyrics(body.lyrics, body.durationMs ? Number(body.durationMs) : undefined) : []
    const durationMs = body.durationMs ? Number(body.durationMs) : null

    await db.insert({
      id,
      title,
      source: 'upload',
      prompt: null,
      external_id: null,
      audio_url: url,
      duration_ms: durationMs,
      lyrics_json: JSON.stringify({ lines }),
      status: 'succeeded',
      error: null,
      created_at: now(),
    })

    const row = await db.where('id', id).first()
    return { ok: true, song: rowToSong(row!) }
  }

  // ---------- 登记条目（前端解析后直接入库） ----------
  if (ctx.method === 'POST') {
    const body = (ctx.body ?? {}) as {
      title?: string
      audioUrl?: string
      durationMs?: number
      lyrics?: { lines: { startMs: number; text: string }[] }
      source?: 'ai' | 'upload'
    }
    if (!body.audioUrl) return { __adepHttp: { status: 400, body: { ok: false, error: 'AUDIO_URL_REQUIRED' } } }
    const id = genId()
    const title = normalizeText(body.title || '未命名歌曲')
    await db.insert({
      id,
      title,
      source: body.source || 'upload',
      prompt: null,
      external_id: null,
      audio_url: body.audioUrl,
      duration_ms: body.durationMs ? Number(body.durationMs) : null,
      lyrics_json: JSON.stringify({ lines: body.lyrics?.lines ?? [] }),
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
    await db.where('id', id).delete()
    return { ok: true }
  }

  return { __adepHttp: { status: 405, body: { ok: false, error: 'METHOD_NOT_ALLOWED' } } }
}

// 歌曲：AI 生成 / 上传 / 列表 / 详情
//   GET  /api/songs            列表（?id= 时取详情）
//   POST /api/songs/generate   AI 生成任务
//   POST /api/songs/upload     multipart 上传音频
//   POST /api/songs            登记一条已解析条目（audioUrl 由前端/上游给出）
import { genId, now, extOf, normalizeText, jsonParseSafe, parseLyrics, pathSegments } from './_shared/util'

interface SongRow {
  id: string
  title: string
  source: 'ai' | 'upload'
  prompt: string | null
  audio_url: string | null
  duration_ms: number | null
  lyrics_json: string | null
  status: 'queued' | 'running' | 'succeeded' | 'failed'
  error: string | null
  created_at: number
}

function rowToSong(r: Record<string, unknown>) {
  return {
    id: r.id,
    title: r.title,
    source: r.source,
    prompt: r.prompt,
    audioUrl: r.audio_url,
    durationMs: r.duration_ms,
    lyrics: jsonParseSafe<{ lines: { startMs: number; text: string }[] }>(r.lyrics_json, { lines: [] }),
    status: r.status,
    error: r.error,
    createdAt: r.created_at,
  }
}

/** AI 音乐服务商适配层：按 env.MUSIC_PROVIDER 分派，返回外部音频地址与可选元数据。 */
async function callMusicProvider(
  ctx: AdepContext,
  prompt: string,
): Promise<{ audioUrl: string; title?: string; lyrics?: string; durationMs?: number } | null> {
  const env = ctx.env || {}
  const provider = env.MUSIC_PROVIDER || 'none'
  if (provider === 'none') return null

  const base = (env.MUSIC_API_BASE || '').replace(/\/+$/, '')
  const key = env.MUSIC_API_KEY || ''
  if (!base) throw new Error('MUSIC_API_BASE 未配置')

  const resp = await ctx.cloud.fetch(`${base}/api/generate`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify({ prompt, provider }),
  })

  if (!resp.ok) throw new Error(`音乐服务响应异常：HTTP ${resp.status}`)
  const data = (await resp.json()) as Record<string, unknown>
  const audioUrl = (data.audioUrl || data.audio_url || data.url) as string | undefined
  if (!audioUrl) throw new Error('音乐服务未返回音频地址')
  return {
    audioUrl,
    title: data.title as string | undefined,
    lyrics: data.lyrics as string | undefined,
    durationMs: typeof data.durationMs === 'number' ? data.durationMs : undefined,
  }
}

export default async function songs(ctx: AdepContext) {
  const segs = pathSegments(ctx, 'songs')
  const sub = segs[0] || ''
  const db = ctx.cloud.db.table('songs')

  // ---------- 列表 / 详情 ----------
  if (ctx.method === 'GET') {
    const id = typeof ctx.query.id === 'string' ? ctx.query.id : ''
    if (id) {
      const row = await db.where('id', id).first()
      if (!row) return { __adepHttp: { status: 404, body: { ok: false, error: 'NOT_FOUND' } } }
      return { ok: true, song: rowToSong(row) }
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
    const env = ctx.env || {}
    const styleDefault = env.MUSIC_STYLE_DEFAULT || ''
    const prompt = normalizeText(
      [body.prompt, body.mood, body.style, body.vocal, styleDefault].filter(Boolean).join('，'),
    )
    if (!prompt) return { __adepHttp: { status: 400, body: { ok: false, error: 'PROMPT_REQUIRED' } } }

    const provider = env.MUSIC_PROVIDER || 'none'
    if (provider === 'none') {
      return {
        ok: false,
        code: 'PROVIDER_NONE',
        message: '未配置 AI 音乐服务商，请切换到「上传音乐」模式，或在项目环境变量中配置 MUSIC_PROVIDER / MUSIC_API_BASE。',
      }
    }

    const id = genId()
    const title = normalizeText(body.title || prompt.slice(0, 20)) || '未命名歌曲'
    await db.insert({
      id,
      title,
      source: 'ai',
      prompt,
      audio_url: null,
      duration_ms: body.durationSec ? body.durationSec * 1000 : null,
      lyrics_json: body.lyrics ? JSON.stringify({ lines: parseLyrics(body.lyrics) }) : null,
      status: 'running',
      error: null,
      created_at: now(),
    })

    // 异步适配：外部返回音频则落 succeeded，否则保持 running 供前端轮询。
    try {
      const res = await callMusicProvider(ctx, prompt)
      if (res) {
        const lines = res.lyrics ? parseLyrics(res.lyrics, res.durationMs) : []
        await db.where('id', id).update({
          audio_url: res.audioUrl,
          duration_ms: res.durationMs ?? null,
          lyrics_json: JSON.stringify({ lines }),
          status: 'succeeded',
          error: null,
        })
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

  return { __adepHttp: { status: 405, body: { ok: false, error: 'METHOD_NOT_ALLOWED' } } }
}

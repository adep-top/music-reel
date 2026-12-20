// 歌词解析：POST /api/lyrics/parse
// body: { raw: string, durationMs?: number }  →  { lines: [{ startMs, text }] }
import { parseLyrics } from './_shared/util'

export default async function lyrics(ctx: AdepContext) {
  if (ctx.method !== 'POST') {
    return { __adepHttp: { status: 405, body: { ok: false, error: 'METHOD_NOT_ALLOWED' } } }
  }

  const body = (ctx.body ?? {}) as { raw?: string; durationMs?: number }
  const raw = typeof body.raw === 'string' ? body.raw : ''
  const durationMs = typeof body.durationMs === 'number' ? body.durationMs : undefined

  const lines = parseLyrics(raw, durationMs)
  return { ok: true, lines }
}

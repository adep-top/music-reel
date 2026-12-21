// 音频分片代理：GET /api/audio?path=songs%2Fid_xxx.m4a&offset=0&len=1048576
// 线上项目存储的直链在平台存储域名（https://adep.top/api/v1/projects/<uuid>/files/...），与站点不同源且不带 CORS 头，
// 浏览器 fetch 不到字节（节拍分析 / 离线混音导出都需要原始 PCM 数据）；播放走 <audio> 不受影响。
// 这里由云函数用 storage.get 读出分片，以 JSON + base64 返回（每次默认 1MB，避免触碰网关响应体上限），
// 前端 web/src/audioSource.js 负责按分片拼回完整 ArrayBuffer；本地同源（/api/... 或 /assets/...）不走本代理。
const CHUNK_DEFAULT = 1024 * 1024
const CHUNK_MAX = 1536 * 1024
const MIME: Record<string, string> = {
  m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac',
  webm: 'video/webm', mp4: 'video/mp4', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
}

function b64(bytes: Uint8Array): string {
  let s = ''
  const CH = 0x8000
  for (let i = 0; i < bytes.length; i += CH) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH) as unknown as number[])
  }
  return btoa(s)
}

function extOfPath(p: string): string {
  const m = p.match(/\.([A-Za-z0-9]+)$/)
  return m ? m[1].toLowerCase() : ''
}

export default async function audio(ctx: AdepContext) {
  const http = (status: number, body: unknown) => ({ __adepHttp: { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=300' }, body } })
  if (ctx.method !== 'GET') return http(405, { ok: false, error: 'METHOD_NOT_ALLOWED' })
  const raw = typeof ctx.query.path === 'string' ? ctx.query.path : ''
  let path = ''
  try { path = decodeURIComponent(raw) } catch { path = raw }
  // 只允许项目自己的公开媒体对象：songs/ videos/ assets/ 下的单层文件名
  if (!/^(songs|videos|assets)\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(path)) return http(400, { ok: false, error: 'BAD_PATH' })
  const offset = Math.max(0, Math.floor(Number(ctx.query.offset ?? 0) || 0))
  const len = Math.min(CHUNK_MAX, Math.max(1, Math.floor(Number(ctx.query.len ?? CHUNK_DEFAULT) || CHUNK_DEFAULT)))
  try {
    const all = await ctx.cloud.storage.get(path)
    const total = all.length
    if (offset >= total) return http(200, { ok: true, path, mime: MIME[extOfPath(path)] || 'application/octet-stream', total, offset, len: 0, b64: '' })
    const part = all.subarray(offset, Math.min(total, offset + len))
    return http(200, { ok: true, path, mime: MIME[extOfPath(path)] || 'application/octet-stream', total, offset, len: part.length, b64: b64(part) })
  } catch (e) {
    const msg = String((e as Error)?.message || e)
    if (/not.?found/i.test(msg)) return http(404, { ok: false, error: 'NOT_FOUND' })
    return http(500, { ok: false, error: 'READ_FAILED' })
  }
}

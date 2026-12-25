// 走查 / 巡检数据清理：按访客 id 通过 API 删除该访客的全部作品与歌曲。
// R6-02 起 DELETE /api/videos/:id 与 DELETE /api/songs 会同步 best-effort 清理存储对象与关联 uploads 行，
// 所以走查/巡检结束后调用本模块即可把线上数据恢复到巡检前状态（不触碰历史无主 visitor_id IS NULL 数据）。
// 用法：import { cleanupVisitor, cleanupVisitors } from './cleanup.mjs'

const normBase = (base) => String(base || '').replace(/\/$/, '')

export async function cleanupVisitor(base, visitorId) {
  const url = normBase(base)
  const headers = { 'x-visitor-id': visitorId }
  const out = { visitorId, videos: 0, songs: 0, failed: [] }
  try {
    // P2-68：列表已改游标分页（单页 ≤50），清理必须翻完所有页，不能只删第一页残留
    let cursor = ''
    for (let page = 0; page < 20; page++) {
      const q = new URLSearchParams()
      if (cursor) q.set('cursor', cursor)
      const vr = await fetch(`${url}/api/videos?${q}`, { headers }).then((r) => r.json())
      for (const v of vr.videos || []) {
        if (!v?.id) continue
        const r = await fetch(`${url}/api/videos/${encodeURIComponent(v.id)}`, { method: 'DELETE', headers })
        if (r.ok) out.videos++
        else out.failed.push(`video ${v.id} HTTP ${r.status}`)
      }
      cursor = vr.nextCursor || ''
      if (!vr.hasMore) break
    }
  } catch (e) {
    out.failed.push('videos: ' + (e?.message || String(e)))
  }
  try {
    const sr = await fetch(`${url}/api/songs`, { headers }).then((r) => r.json())
    for (const s of sr.songs || []) {
      if (!s?.id) continue
      const r = await fetch(`${url}/api/songs?id=${encodeURIComponent(s.id)}`, { method: 'DELETE', headers })
      if (r.ok) out.songs++
      else out.failed.push(`song ${s.id} HTTP ${r.status}`)
    }
  } catch (e) {
    out.failed.push('songs: ' + (e?.message || String(e)))
  }
  return out
}

export async function cleanupVisitors(base, visitorIds) {
  const ids = [...new Set((visitorIds || []).filter(Boolean))]
  const results = []
  for (const vid of ids) results.push(await cleanupVisitor(base, vid))
  return {
    visitors: ids.length,
    videosDeleted: results.reduce((a, r) => a + r.videos, 0),
    songsDeleted: results.reduce((a, r) => a + r.songs, 0),
    failed: results.flatMap((r) => r.failed.map((f) => `${r.visitorId}: ${f}`)),
    detail: results,
  }
}
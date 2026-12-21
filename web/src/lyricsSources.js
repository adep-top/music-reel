// 歌词来源：LRC / SRT / VTT 解析 + lrclib 在线检索（免 key、免登录）。
// 解析与检索都是纯函数（fetch 可注入），可以直接在 node 里跑单测。

const TS_LRC = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
const TAG_STRIP = /<\d{1,2}:\d{1,2}(?:[.:]\d{1,3})?>|<\/?[a-zA-Z][^>]*>|\{\\[^}]*\}/g
const META = /^\[(ar|ti|al|by|offset|length|re|ve):(.*)\]$/i

function clean(line) {
  return String(line || '')
    .replace(TAG_STRIP, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** LRC 文本 → { lines:[{startMs,text}], meta:{ar,ti,al,offsetMs} } */
export function parseLrc(text) {
  const meta = {}
  const rows = []
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const m = META.exec(line)
    if (m) { meta[m[1].toLowerCase()] = m[2].trim(); continue }
    TS_LRC.lastIndex = 0
    const stamps = []
    let mm
    while ((mm = TS_LRC.exec(line))) {
      const min = Number(mm[1]) || 0
      const sec = Number(mm[2]) || 0
      const fracRaw = mm[3] || '0'
      const frac = Number(fracRaw.padEnd(3, '0').slice(0, 3)) || 0
      stamps.push(Math.round((min * 60 + sec) * 1000 + frac))
    }
    if (!stamps.length) continue
    const body = clean(line.replace(TS_LRC, ''))
    if (!body) continue
    for (const t of stamps) rows.push({ startMs: t, text: body })
  }
  // [offset:+500] 表示「歌词整体提前 500ms」，换算成时间戳要减掉
  const off = Number(meta.offset)
  if (Number.isFinite(off) && off) for (const r of rows) r.startMs = Math.max(0, r.startMs - off)
  rows.sort((a, b) => a.startMs - b.startMs)
  return { lines: dedupe(rows), meta }
}

function tcToMs(tc) {
  const str = String(tc || '')
  // SRT 用 hh:mm:ss,mmm；VTT 允许省略小时（mm:ss.mmm），两种都认
  let m = /(\d{1,2}):(\d{2}):(\d{2})[.,](\d{1,3})/.exec(str)
  if (m) return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4].padEnd(3, '0'))
  m = /(\d{1,3}):(\d{2})[.,](\d{1,3})/.exec(str)
  if (m) return (Number(m[1]) * 60 + Number(m[2])) * 1000 + Number(m[3].padEnd(3, '0'))
  return null
}

/** SRT / VTT → { lines:[{startMs,text}], cues:[{startMs,endMs,text}] } */
export function parseSrt(text, { vtt = false } = {}) {
  const body = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const blocks = body.split(/\n{2,}/)
  const cues = []
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() && !/^WEBVTT/i.test(l.trim()))
    if (!lines.length) continue
    const arrowIdx = lines.findIndex((l) => l.includes('-->'))
    if (arrowIdx < 0) continue
    const [a, b] = lines[arrowIdx].split('-->')
    const startMs = tcToMs(a)
    const endMs = tcToMs((b || '').split(/\s+/).filter(Boolean).find((t) => /\d{1,2}:\d{2}/.test(t)) || b)
    if (startMs === null) continue
    const txt = clean(lines.slice(arrowIdx + 1).join(' '))
    if (!txt) continue
    cues.push({ startMs, endMs: endMs ?? startMs + 2000, text: txt })
  }
  cues.sort((x, y) => x.startMs - y.startMs)
  void vtt
  return { lines: dedupe(cues.map((c) => ({ startMs: c.startMs, text: c.text }))), cues }
}

export function parseVtt(text) {
  return parseSrt(text, { vtt: true })
}

/** 自动识别格式并解析；返回 { format, lines, cues? } */
export function parseLyricsAny(text) {
  const s = String(text || '')
  if (/^\s*WEBVTT/i.test(s)) return { format: 'vtt', ...parseVtt(s) }
  if (/-->/.test(s)) return { format: 'srt', ...parseSrt(s) }
  if (TS_LRC.test(s) || /\[\d{1,3}:\d{1,2}/.test(s)) { TS_LRC.lastIndex = 0; return { format: 'lrc', ...parseLrc(s) } }
  // 纯文本：一行一句，按固定间隔铺（没有时间信息，交给编排台再校准）
  const lines = s.split(/\r?\n/).map(clean).filter(Boolean)
  return { format: 'text', lines: lines.map((line, i) => ({ startMs: Math.round((i * 4 + 1) * 1000), text: line })), cues: [] }
}

/** 去掉相邻重复与空行（同一句被 LRC 重复标记多次） */
function dedupe(rows) {
  const out = []
  for (const r of rows) {
    const prev = out[out.length - 1]
    if (prev && prev.text === r.text && Math.abs(prev.startMs - r.startMs) < 400) continue
    out.push(r)
  }
  return out
}

export const LRCLIB_BASE = 'https://lrclib.net'

function normTrack(r) {
  return {
    id: r.id,
    title: r.trackName || r.name || '',
    artist: r.artistName || '',
    album: r.albumName || '',
    durationMs: Math.round((Number(r.duration) || 0) * 1000),
    instrumental: !!r.instrumental,
    synced: r.syncedLyrics || '',
    plain: r.plainLyrics || '',
  }
}

/**
 * 在 lrclib 上找歌词（免 key）。先按「歌名 + 歌手」精确查，查不到再放宽成关键词搜索。
 * @param {{title:string, artist?:string, durationMs?:number, fetchImpl?:Function, limit?:number}} q
 * @returns {Promise<Array<{id,title,artist,album,durationMs,instrumental,synced,plain}>>}
 */
export async function searchLrclib({ title, artist = '', durationMs = 0, fetchImpl, limit = 8 } = {}) {
  const f = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null)
  if (!f) throw new Error('NO_FETCH')
  const name = String(title || '').replace(/[（(][^）)]*[）)]/g, '').trim()
  if (!name) return []
  const dur = Math.round((Number(durationMs) || 0) / 1000)

  const tries = []
  if (artist) tries.push({ track_name: name, artist_name: artist })
  tries.push({ q: `${name} ${artist}`.trim() })
  if (dur > 0) tries.push({ track_name: name, artist_name: artist || undefined, duration: String(dur) })
  tries.push({ q: name })

  const seen = new Map()
  for (const params of tries) {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''))
    if (!qs.get('q') && !qs.get('track_name')) continue
    let list = []
    try {
      const res = await f(`${LRCLIB_BASE}/api/search?${qs.toString()}`, { headers: { Accept: 'application/json' } })
      if (!res.ok) continue
      list = await res.json()
    } catch { continue }
    for (const r of Array.isArray(list) ? list : []) {
      if (!r || !r.id) continue
      const item = normTrack(r)
      if (!item.synced && !item.plain) continue
      if (!seen.has(item.id)) seen.set(item.id, item)
    }
    if (seen.size >= limit) break
  }
  // 有逐行时间轴的优先，其次时长最接近的
  return [...seen.values()]
    .sort((a, b) => {
      if (!!b.synced !== !!a.synced) return b.synced ? 1 : -1
      const da = Math.abs((a.durationMs || 0) - (Number(durationMs) || 0))
      const db = Math.abs((b.durationMs || 0) - (Number(durationMs) || 0))
      return da - db
    })
    .slice(0, limit)
}

/** 把一条检索结果转成本项目歌词行：有同步歌词用同步，没有就按纯文本铺时间。 */
export function linesFromResult(item) {
  if (!item) return { format: 'text', lines: [] }
  if (item.synced) {
    const r = parseLrc(item.synced)
    return { format: 'lrc', lines: r.lines }
  }
  const rows = String(item.plain || '').split(/\r?\n/).map(clean).filter(Boolean)
  return { format: 'text', lines: rows.map((text, i) => ({ startMs: (i * 4 + 1) * 1000, text })) }
}

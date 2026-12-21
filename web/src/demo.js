// 内置示例作品：一键创建「弹珠落片 · 霜玻风铃」完整案例（30s / 5 句 / 36 字 / 粉紫配色），
// 让没有配置 AI 服务的访客也能直接跑通「预览 → 调参数 → 导出」全流程。
import { api } from './api.js'

export const DEMO_VIDEO_ID_KEY = 'music-reel-demo-video-id'

export const DEMO_TITLE = '示例作品 · 月光落在旧窗台'

export const DEMO_LYRICS = [
  { startMs: 400, text: '月光落在旧窗台' },
  { startMs: 6000, text: '风把思念轻轻吹来' },
  { startMs: 13200, text: '夜色慢慢白' },
  { startMs: 17600, text: '雨滴敲醒沉睡的街' },
  { startMs: 22800, text: '月光还是那么温柔' },
]

export const DEMO_AUDIO_URL = '/assets/audio/piano-slow-fast.m4a'
export const DEMO_DURATION_MS = 30000

export const DEMO_VIDEO_CONFIG = {
  template: 'marbleFrost',
  palette: 'pink',
  background: { kind: 'gradient', color: '#2b2740', mist: 0.55 },
  particles: { enabled: true, kind: 'leaf', count: 18, speed: 1 },
  card: { radius: 22, alpha: 0.28, rotate: 6, layout: 'stagger', swing: 5 },
  text: { size: 44, color: '#ffffff', stroke: true, scatter: true },
  ball: { enabled: true, size: 160 },
  physics: { gravity: 680, restitution: 0.56, springHz: 1.5, springZeta: 0.1 },
  lyricMode: 'cards',
  voice: { enabled: true, gain: 0.8, overrides: '' },
  overrideLines: DEMO_LYRICS,
}

function looksLikeDemo(video) {
  const lines = video?.config?.overrideLines
  return video?.config?.template === 'marbleFrost'
    && Array.isArray(lines)
    && lines.length === DEMO_LYRICS.length
    && lines.every((l, i) => l?.text === DEMO_LYRICS[i].text)
}

/** 复用当前访客已有的示例作品（先看本机缓存 id，再看名下有无比对一致的示例）；否则新建一条，并把 id 记在本机。返回 video id。 */
export async function openDemoProject() {
  const available = async (id) => {
    if (!id) return false
    try {
      const { video } = await api.videos.get(id)
      if (looksLikeDemo(video) && video.songId) {
        const { song } = await api.songs.get(video.songId)
        return !!(song?.audioUrl)
      }
    } catch { /* 已删除或不可用 */ }
    return false
  }
  const remember = (id) => { try { localStorage.setItem(DEMO_VIDEO_ID_KEY, id) } catch { /* 忽略 */ } }

  let cachedId = ''
  try { cachedId = localStorage.getItem(DEMO_VIDEO_ID_KEY) || '' } catch { /* 忽略 */ }
  if (await available(cachedId)) return cachedId

  // 同访客复用一条：本机缓存被清过（或换了标签页）也先找自己名下已有的示例作品（R1-01）
  try {
    const { videos } = await api.videos.list()
    const mine = (videos || []).find((v) => looksLikeDemo(v) && v.songId)
    if (mine && await available(mine.id)) {
      remember(mine.id)
      return mine.id
    }
  } catch { /* 离线或接口异常：继续新建 */ }

  const { song } = await api.songs.create({
    title: DEMO_TITLE,
    audioUrl: DEMO_AUDIO_URL,
    durationMs: DEMO_DURATION_MS,
    source: 'upload',
    lyrics: { lines: DEMO_LYRICS },
  })
  const { video } = await api.videos.create({
    title: DEMO_TITLE,
    songId: song.id,
    config: DEMO_VIDEO_CONFIG,
  })
  remember(video.id)
  return video.id
}
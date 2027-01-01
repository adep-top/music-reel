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

// R8：示例曲钢琴 30s 的节拍预分析结果（与编辑器 analyzeRhythm 同算法/同版本；离线用 ffmpeg 解码 + analyzeRhythm 计算，
// 44.1kHz / 48kHz 解码结果一致：52 拍 / beatPeriod 790）。随 POST /api/songs 入库，示例作品打开即命中缓存零整段下载。
export const DEMO_RHYTHM = {"version":2,"beats":[410,1210,2010,2810,3620,4300,4500,5210,6010,6810,7610,8410,9210,10010,10810,11620,12410,13210,14010,14810,15610,16410,17210,17610,17850,18090,18330,18580,18800,19050,19290,19530,19770,20010,20260,20490,20730,20970,21210,21450,21690,21930,22170,22810,23610,24410,25210,26010,26820,27610,28410,29210],"fast":[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,0,0,0,0,0,0,0,0,0,0],"beatPeriod":790,"strength":[0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5]}

export const DEMO_VIDEO_CONFIG = {
  template: 'marbleFrost',
  // v3.37：默认编排台是 3D 纸墙 → 作品库卡面也要走纸墙那一套视觉（DraftThumb 看 stage 判定）
  stage: 'drop',
  palette: 'pink',
  background: { kind: 'gradient', color: '#2b2740', mist: 0.55 },
  particles: { enabled: true, kind: 'leaf', count: 18, speed: 1 },
  card: { radius: 22, alpha: 0.28, rotate: 6, layout: 'stagger', swing: 5 },
  text: { size: 44, color: '#ffffff', stroke: true, scatter: true },
  ball: { enabled: true, size: 160 },
  physics: { gravity: 680, restitution: 0.56, springHz: 1.5, springZeta: 0.1 },
  lyricMode: 'cards',
  overrideLines: DEMO_LYRICS,
}

function looksLikeDemo(video) {
  const lines = video?.config?.overrideLines
  return video?.config?.template === 'marbleFrost'
    && Array.isArray(lines)
    && lines.length === DEMO_LYRICS.length
    && lines.every((l, i) => l?.text === DEMO_LYRICS[i].text)
}

// Upgrade only an uncustomized built-in demo that explicitly selects multi-ball mode.
// Classic mode stays single-ball; saved split/voice choices also win in multi mode.
export function useDemoDuet(video) {
  const d = video?.config?.drop || {}
  return d.renderMode === 'multi' && video?.title === DEMO_TITLE && looksLikeDemo(video) && !d.ensemble &&
    (!d.split || d.split === 'auto') && d.balls == null && !d.disabledBands?.length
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
    rhythm: DEMO_RHYTHM,
  })
  const { video } = await api.videos.create({
    title: DEMO_TITLE,
    songId: song.id,
    config: DEMO_VIDEO_CONFIG,
  })
  remember(video.id)
  return video.id
}

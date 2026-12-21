// 浏览器验证公共夹具：在本地 dev 环境为「当前浏览器的访客」创建一份样板作品（30s / 5 句 / 36 字 / marbleFrost）。
// R1-01 访客隔离后，本地库里历史无主的 id_demo_frost 不再对访客可见，验证脚本改为现建一份归自己的副本。
import { DEMO_LINES } from './fixtures/demo.mjs'

export const DEMO_FIXTURE_CONFIG = {
  template: 'marbleFrost',
  palette: 'pink',
  background: { kind: 'gradient', color: '#2b2740', mist: 0.55 },
  particles: { enabled: true, kind: 'leaf', count: 18, speed: 1 },
  card: { radius: 22, alpha: 0.28, rotate: 6, layout: 'stagger', swing: 5 },
  text: { size: 44, color: '#ffffff', stroke: true, scatter: true },
  ball: { enabled: true, size: 160 },
  physics: { gravity: 680, restitution: 0.56, springHz: 1.5, springZeta: 0.1 },
  lyricMode: 'cards',
  voice: { enabled: false, gain: 0.8, overrides: '' },
  overrideLines: DEMO_LINES,
}

export const VISITOR_ID_KEY = 'music-reel-visitor-id'

/** 在当前页面上下文里读取访客 id（页面 app 启动时 api.js 已写入 localStorage）。 */
export async function currentVisitorId(page) {
  return page.evaluate((key) => {
    try { return localStorage.getItem(key) || '' } catch { return '' }
  }, VISITOR_ID_KEY)
}

/** 创建一份归当前浏览器访客所有的样板作品，返回 videoId。page 需已打开 dev 站点（同源）。 */
export async function ensureDemoVideo(page) {
  const visitorId = await currentVisitorId(page)
  if (!visitorId) throw new Error('未能读取访客 id（music-reel-visitor-id），页面可能尚未完成初始化')
  const id = await page.evaluate(async ({ visitorId, cfg, lines }) => {
    const headers = { 'content-type': 'application/json', 'x-visitor-id': visitorId }
    const songRes = await fetch('/api/songs', {
      method: 'POST', headers,
      body: JSON.stringify({ title: '霜玻风铃 · 验收夹具', audioUrl: '/assets/audio/piano-slow-fast.m4a', durationMs: 30000, source: 'upload', lyrics: { lines } }),
    }).then((r) => r.json())
    if (!songRes?.song?.id) throw new Error('创建夹具歌曲失败：' + JSON.stringify(songRes).slice(0, 200))
    const videoRes = await fetch('/api/videos', {
      method: 'POST', headers,
      body: JSON.stringify({ title: '霜玻风铃 · 按字落片（验收夹具）', songId: songRes.song.id, config: { ...cfg, overrideLines: lines } }),
    }).then((r) => r.json())
    if (!videoRes?.video?.id) throw new Error('创建夹具作品失败：' + JSON.stringify(videoRes).slice(0, 200))
    return videoRes.video.id
  }, { visitorId, cfg: DEMO_FIXTURE_CONFIG, lines: DEMO_LINES })
  return id
}
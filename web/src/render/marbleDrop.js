// 小球坠落舞台桥：把内置的 3D 引擎（web/public/marble-drop，MIT，来自 GordenSun/marble-drop-mv）
// 放进同源 iframe，父页面用 render(t) 逐帧驱动它，再把它的画布画到自己的画布上。
//
// 为什么要 iframe：引擎用 importmap 引 three，并且自带一套静态资源（三个 JS 模块 + vendor three + 手写体），
// 放 iframe 里按原样跑最稳，也不污染主应用的打包与全局。
// 为什么能逐帧取画面：引擎的画面是时间 t 的纯函数（stage.render(t)），渲染后同一任务内 drawImage 即可拿到像素。

import { HOST_BY_MODE, normalizeRenderMode } from './renderMode.js'

const DEFAULTS = { w: 1080, h: 1920, shadowSize: 2048 }
// P2-53：引擎建台（buildLevel + Stage 构造 + setLevel）无响应超时。今天 host.build 没有超时可无限挂，
// 这里给一道可读超时；120s 覆盖长曲 312 拍首建（实测 ~9s）与慢机余量，超时归因「3D 引擎建台超时」。
const BUILD_TIMEOUT_MS = 120000

// 换版时父页和同源 iframe 可能来自不同缓存。写布局和编码前核对实际建出的球。
export function assertEnsembleStage(plan, info, expectedVersion) {
  const score = plan.ensemble
  if (!score) return
  const counts = new Map(score.tracks.map(t => [t.trackId, 0]))
  for (const event of score.events) counts.set(event.trackId, counts.get(event.trackId) + 1)
  const active = [...counts.values()].filter(n => n > 0)
  const actual = info?.ensemble
  if (info?.levelVersion >= 10 && (!expectedVersion || info.levelVersion === expectedVersion)
      && actual?.input === score.input && actual.lives === score.lives.length
      && actual.events === score.events.length && info.hits === score.events.length
      && info.balls === plan.balls && info.balls === active.length
      && info.ballHits?.length === active.length && active.every((n, i) => n === info.ballHits[i])) return
  const err = new Error('合奏舞台与当前编排不一致，请刷新页面后重试。')
  err.code = 'ENSEMBLE_MISMATCH'
  throw err
}

function waitFor(check, { timeout = 60000, interval = 60 } = {}) {
  const t0 = performance.now()
  return new Promise((resolve, reject) => {
    const tick = () => {
      let ok = false
      try { ok = check() } catch { ok = false }
      if (ok) return resolve(ok)
      if (performance.now() - t0 > timeout) return reject(new Error('小球坠落引擎加载超时'))
      setTimeout(tick, interval)
    }
    tick()
  })
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * v3.58 默认轻量埋点：把 stageMs 拆成 iframeBoot / libParse / glInit / levelBuild / setLevel / other。
 * 注意：每个 iframe 有自己的 performance.timeOrigin，iframe 内部时间戳（navigation/resource/readyAt）
 * 只能在 iframe 时钟内相减；父页只量「append→宿主就绪」与「build 调用」两段，跨时钟缝隙落 other。
 * 取不到的字段写 null（禁止 0/NaN）；子段之和与 stageMs 对账，残差落在 other。
 * profile 逐版明细另走 host.info.profile，不并入这里。
 */
function buildStageSegment({ info, t0, readyAtParent, readyAtIframe, bs, be, nav }) {
  try {
    const docEnd = nav && typeof nav.responseEnd === 'number' ? nav.responseEnd : null
    const bootSpan = Math.max(0, readyAtParent - t0)
    const buildSpan = Math.max(0, be - bs)
    // iframeBoot / libParse 都在 iframe 时钟内相减（文档装载 → 模块求值就绪）
    const iframeBoot = docEnd != null ? Math.max(0, docEnd) : null
    const libParse = docEnd != null && typeof readyAtIframe === 'number' ? Math.max(0, readyAtIframe - docEnd) : null
    const glInit = num(info?.stageCtorMs)
    const levelBuild = num(info?.levelBuildMs) ?? num(info?.levelBuild?.ms)
    const setLevel = num(info?.setLevelMs)
    const accounted = [glInit, levelBuild, setLevel].reduce((a, b) => a + (b || 0), 0)
    const bootAccounted = (iframeBoot || 0) + (libParse || 0)
    const other = Math.max(0, bootSpan - bootAccounted + buildSpan - accounted)
    const segments = { iframeBoot, libParse, glInit, levelBuild, setLevel, other }
    const sum = Object.values(segments).reduce((a, b) => a + (b || 0), 0)
    return {
      ...segments,
      buildMs: Math.round(buildSpan),
      bootMs: Math.round(bootSpan),
      totalMs: Math.round(be - t0),
      accountedMs: Math.round(sum),
      setLevelDetail: info?.setLevelDetail || null,
      bootRes: info?.boot?.resources || null,
    }
  } catch {
    return null
  }
}

export class DropStage {
  constructor(iframe, win, host, size, stage) {
    this.iframe = iframe
    this.win = win
    this.host = host
    this.size = size
    this.T0 = host.info.T0
    this.T1 = host.info.T1
    this.ensemble = host.info.ensemble
    this.hits = host.info.hits
    this.hitTimes = host.info.hitTimes || []
    this.secs = host.info.secs
    // P2-78 多球：球数与每颗球的外观/碰撞数（__dropTiming 观测用）
    this.ballCount = host.info.balls || 1
    this.balls = host.info.ballInfo || []
    this.camShift = host.info.camShift || 0
    this.levelBuild = host.info.levelBuild || null
    this.violations = host.info.violations ?? null
    this.stickersTiming = host.info.stickers || null
    this.stickerFiles = host.info.stickerFiles || []
    this.profile = host.info.profile || null
    this.stage = stage || null
  }

  /** 建舞台：plan/beats/lyrics 见 mdPlan.buildDropData；stickerAll=A/B 强制旧行为（全解后才首帧）；
   *  onProgress 接收引擎逐版进度（{phase,version,tries,used,violations,ms,locked}），异常静默。 */
  static async create({ plan, beats, lyrics = null, manifest = {}, pics = {}, w = DEFAULTS.w, h = DEFAULTS.h, shadowSize = DEFAULTS.shadowSize, stickerAll = false, profile = false, onProgress = null, renderMode = 'classic' }) {
    const iframe = document.createElement('iframe')
    iframe.src = HOST_BY_MODE[normalizeRenderMode(renderMode)]
    iframe.setAttribute('aria-hidden', 'true')
    iframe.tabIndex = -1
    // 放到视口外，但保持渲染尺寸（WebGL 需要真实尺寸；display:none / 0 尺寸会让渲染变成空白）
    Object.assign(iframe.style, {
      position: 'fixed', left: '-20000px', top: '0',
      width: `${w}px`, height: `${h}px`, border: '0',
      opacity: '0', pointerEvents: 'none',
    })
    document.body.appendChild(iframe)
    let detachProgress = null
    try {
      const t0 = performance.now()
      const host = await waitFor(() => iframe.contentWindow && iframe.contentWindow.__host)
      const readyAtParent = performance.now()
      const win = iframe.contentWindow
      // P2-53 进度通道：iframe 同源 postMessage → onProgress；只认本 iframe 的 source，异常静默
      if (typeof onProgress === 'function') {
        const onMsg = (e) => {
          try {
            if (e.source !== win) return
            const d = e.data
            if (d && d.type === 'marble-drop:progress') onProgress(d)
          } catch { /* 进度通道异常静默，不影响建台 */ }
        }
        window.addEventListener('message', onMsg)
        detachProgress = () => window.removeEventListener('message', onMsg)
      }
      let readyAtIframe = null
      try { readyAtIframe = win.performance.now() } catch { readyAtIframe = null }
      let nav = null
      try { nav = win.performance.getEntriesByType('navigation')[0] || null } catch { nav = null }
      const bs = performance.now()
      // 带可读超时的建台：host.build 挂住不再无限等，超时抛 BUILD_TIMEOUT（Drop.vue 归因为建台超时）
      let timer = 0
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          const e = new Error('3D 引擎建台超时')
          e.code = 'BUILD_TIMEOUT'
          reject(e)
        }, BUILD_TIMEOUT_MS)
      })
      try {
        await Promise.race([
          host.build({ plan, beats, lyrics, manifest, pics, w, h, shadowSize, stickerAll, profile }),
          timeoutPromise,
        ])
      } finally {
        clearTimeout(timer)
      }
      const be = performance.now()
      if (!host.ready) throw new Error(host.error || '小球坠落引擎初始化失败')
      const stage = buildStageSegment({ info: host.info, t0, readyAtParent, readyAtIframe, bs, be, nav })
      return new DropStage(iframe, win, host, { w, h, shadowSize }, stage)
    } catch (err) {
      iframe.remove()
      throw err
    } finally {
      detachProgress?.()
    }
  }

  get canvas() { return this.host.canvas }

  /** 只读关卡引用：用于渲染前视觉异常检测（同源 iframe 的 __debugLevel，失败安全回落）。 */
  getLevel() {
    try { return this.win?.__debugLevel || null } catch { return null }
  }

  /** 逐帧渲染（t 为关卡时间，秒；片头导入段可能为负） */
  render(t) { this.host.draw(t) }

  /** 等贴纸全解完（v3.50 两级解码：一级首帧可见集合已随建台解完，二级后台补）；导出/预检/自动导出抽帧前必调 */
  async ensureStickers() { await this.host.ensureStickers() }

  /** 把某一帧画到目标 2D 画布（同一任务内完成取像素，WebGL 缓冲不会被清空） */
  drawTo(ctx, t, w = this.size.w, h = this.size.h) {
    this.host.draw(t)
    ctx.drawImage(this.host.canvas, 0, 0, w, h)
  }

  async resize(w, h) {
    if (w === this.size.w && h === this.size.h) return
    this.host.resize(w, h)
    this.size = { ...this.size, w, h }
    Object.assign(this.iframe.style, { width: `${w}px`, height: `${h}px` })
  }

  dispose() {
    try { this.host.dispose() } catch { /* 忽略 */ }
    this.iframe.remove()
  }
}

/**
 * 导出接口适配：exporter/preciseExport 的引擎接口是 `render(tMs)`（毫秒、从成片第 0 帧算起），
 * 而 3D 舞台的时间是秒、且从片头预卷 T0 开始（可能为负）。这里做单位与原点换算，
 * 成片第 i 帧 = 舞台时间 T0 + i/fps。
 */
export function asExportEngine(stage, ctx, w, h, startSec = stage.T0, { loopFadeMs = 0, durationMs = 0 } = {}) {
  // 首尾无缝循环：把片头那一帧缓存下来，最后 loopFadeMs 内按平方曲线叠回去，
  // 循环播放时首尾不会「跳一下」（抖音/Reels 的循环位很显眼）
  let head = null
  const headFrame = () => {
    if (head) return head
    head = document.createElement('canvas')
    head.width = w
    head.height = h
    stage.drawTo(head.getContext('2d'), startSec, w, h)
    return head
  }
  return {
    canvas: ctx.canvas,
    render(tMs) {
      const ms = Number(tMs) || 0
      stage.drawTo(ctx, startSec + ms / 1000, w, h)
      if (loopFadeMs > 0 && durationMs > 0) {
        const left = durationMs - ms
        if (left <= loopFadeMs) {
          const k = Math.min(1, Math.max(0, 1 - left / loopFadeMs))
          ctx.save()
          ctx.globalAlpha = k * k
          ctx.drawImage(headFrame(), 0, 0, w, h)
          ctx.restore()
        }
      }
    },
  }
}

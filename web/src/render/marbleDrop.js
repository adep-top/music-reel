// 小球坠落舞台桥：把内置的 3D 引擎（web/public/marble-drop，MIT，来自 GordenSun/marble-drop-mv）
// 放进同源 iframe，父页面用 render(t) 逐帧驱动它，再把它的画布画到自己的画布上。
//
// 为什么要 iframe：引擎用 importmap 引 three，并且自带一套静态资源（三个 JS 模块 + vendor three + 手写体），
// 放 iframe 里按原样跑最稳，也不污染主应用的打包与全局。
// 为什么能逐帧取画面：引擎的画面是时间 t 的纯函数（stage.render(t)），渲染后同一任务内 drawImage 即可拿到像素。

const HOST_SRC = '/marble-drop/host.html'
const DEFAULTS = { w: 1080, h: 1920, shadowSize: 2048 }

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

export class DropStage {
  constructor(iframe, win, host, size) {
    this.iframe = iframe
    this.win = win
    this.host = host
    this.size = size
    this.T0 = host.info.T0
    this.T1 = host.info.T1
    this.hits = host.info.hits
    this.secs = host.info.secs
    this.camShift = host.info.camShift || 0
    this.levelBuild = host.info.levelBuild || null
    this.violations = host.info.violations ?? null
    this.stickersTiming = host.info.stickers || null
    this.stickerFiles = host.info.stickerFiles || []
    this.profile = host.info.profile || null
  }

  /** 建舞台：plan/beats/lyrics 见 mdPlan.buildDropData；stickerAll=A/B 强制旧行为（全解后才首帧） */
  static async create({ plan, beats, lyrics = null, manifest = {}, pics = {}, w = DEFAULTS.w, h = DEFAULTS.h, shadowSize = DEFAULTS.shadowSize, stickerAll = false, profile = false }) {
    const iframe = document.createElement('iframe')
    iframe.src = HOST_SRC
    iframe.setAttribute('aria-hidden', 'true')
    iframe.tabIndex = -1
    // 放到视口外，但保持渲染尺寸（WebGL 需要真实尺寸；display:none / 0 尺寸会让渲染变成空白）
    Object.assign(iframe.style, {
      position: 'fixed', left: '-20000px', top: '0',
      width: `${w}px`, height: `${h}px`, border: '0',
      opacity: '0', pointerEvents: 'none',
    })
    document.body.appendChild(iframe)
    try {
      const host = await waitFor(() => iframe.contentWindow && iframe.contentWindow.__host)
      const win = iframe.contentWindow
      await host.build({ plan, beats, lyrics, manifest, pics, w, h, shadowSize, stickerAll, profile })
      if (!host.ready) throw new Error(host.error || '小球坠落引擎初始化失败')
      return new DropStage(iframe, win, host, { w, h, shadowSize })
    } catch (err) {
      iframe.remove()
      throw err
    }
  }

  get canvas() { return this.host.canvas }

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

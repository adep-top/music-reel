// 帧合成器：按某一时刻 ms 在竖屏画布上绘制背景、粒子、歌词卡片。
import { PALETTES } from './themes.js'
import { ParticleSystem } from './particles.js'
import { buildMarbleNodes, nodeGeometry } from './marbleLayout.js'
import { buildRunNodes } from './marbleRun.js'
import { buildAmbientLines } from '../autoLyrics.js'

// 节拍对象身份编号：分析结果替换对象即视为变化，避免逐帧序列化整张节拍表
const RHYTHM_IDS = new WeakMap()
let rhythmIdSeq = 0
function rhythmId(r) {
  if (!r || typeof r !== 'object') return 'none'
  let id = RHYTHM_IDS.get(r)
  if (id == null) { id = ++rhythmIdSeq; RHYTHM_IDS.set(r, id) }
  return id
}
import { MarbleSimulation, PHYS_DEFAULTS, normalizePhysOptions } from './marblePhysics.js'
import { MarbleGlassRenderer } from './marbleGlass.js'
import { FROST_FX, spawnSparkBurst, sparkPoint } from './marbleFx.js'

const W = 1080
const H = 1920

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

export class ReelEngine {
  constructor(canvas, { song = null, config = {} } = {}) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d', { willReadFrequently: true })
    this.canvas.width = W
    this.canvas.height = H
    this.song = song
    this.config = config
    this.bgImage = null
    this.particles = null
    this._sim = null
    this._simSig = ''
    this._hitCursor = 0
    this._pendingHits = []
    this._lastRenderMs = null
    this.lastMarble = null
    this._marbleBlocked = false
    this._loadBg()
    this._rebuildParticles()
  }

  setSong(song) { this.song = song; this._loadBg() }

  setConfig(config) {
    this.config = config
    this._loadBg()
    this._rebuildParticles()
  }

  /** 霜玻风铃输入校验未通过时置 true：不布局、不建物理（背景/粒子照常展示）。 */
  setMarbleBlocked(blocked) {
    const next = !!blocked
    if (this._marbleBlocked === next) return
    this._marbleBlocked = next
    if (next) {
      this._runNodesCache = null
      this._sim = null
      this._simSig = ''
      this._hitCursor = 0
      this._pendingHits = []
      this._lastRenderMs = null
      this.lastMarble = null
    }
  }

  _loadBg() {
    const bg = this.config?.background
    if (bg?.kind === 'image' && bg.imageUrl) {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => { this.bgImage = img }
      img.src = bg.imageUrl
    } else {
      this.bgImage = null
    }
    // 霜玻风铃模板默认底图：结霜窗玻璃写实纹理（public/assets/bg/frost-glass.jpg）
    if (this.config?.template === 'marbleFrost' && !(bg?.kind === 'image' && bg.imageUrl) && !this.frostBg && !this._frostLoading) {
      this._frostLoading = true
      const img = new Image()
      img.onload = () => { this.frostBg = img }
      img.onerror = () => { this._frostLoading = false }
      img.src = '/assets/bg/frost-glass.jpg'
    }
  }

  _rebuildParticles() {
    const p = this.config?.particles
    if (p?.enabled) {
      this.particles = new ParticleSystem(p.kind || 'leaf', p.count || 16, p.speed || 1, W, H)
    } else {
      this.particles = null
    }
  }

  _lines() {
    const override = this.config?.overrideLines
    if (Array.isArray(override) && override.length) return override
    return this.song?.lyrics?.lines ?? []
  }

  _currentIndex(ms) {
    const lines = this._lines()
    let idx = -1
    for (let i = 0; i < lines.length; i++) if (lines[i].startMs <= ms) idx = i
    return idx
  }

  render(ms) {
    const ctx = this.ctx
    const cfg = this.config || {}
    const palette = PALETTES[cfg.palette] || PALETTES.pink
    const tpl = cfg.template || 'mist'

    const isFrost = tpl === 'marbleFrost'
    // ---- 背景 ----
    ctx.clearRect(0, 0, W, H)
    if (this.bgImage) {
      ctx.drawImage(this.bgImage, 0, 0, W, H)
    } else if (isFrost) {
      if (this.frostBg) {
        ctx.drawImage(this.frostBg, 0, 0, W, H)
      } else {
        const g = ctx.createLinearGradient(0, 0, 0, H)
        g.addColorStop(0, '#8791a2')
        g.addColorStop(1, '#4d5666')
        ctx.fillStyle = g
        ctx.fillRect(0, 0, W, H)
      }
      // 霜面冷调 + 斜射柔光
      const tone = ctx.createLinearGradient(0, 0, W, H)
      tone.addColorStop(0, 'rgba(168,186,212,0.18)')
      tone.addColorStop(0.5, 'rgba(72,86,110,0.14)')
      tone.addColorStop(1, 'rgba(22,30,46,0.36)')
      ctx.fillStyle = tone
      ctx.fillRect(0, 0, W, H)
    } else if (tpl === 'wind' || tpl === 'marble' || tpl === 'marbleGlass') {
      // 风铃 / 弹珠模板：灰蓝紫雾感底，比通用底色更亮，衬托 pastel 挂卡
      const g = ctx.createLinearGradient(0, 0, 0, H)
      g.addColorStop(0, '#6b6582')
      g.addColorStop(1, '#46415e')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, W, H)
    } else {
      const [c1, c2] = palette.bg
      const g = ctx.createLinearGradient(0, 0, 0, H)
      g.addColorStop(0, cfg.background?.color || c1)
      g.addColorStop(1, c2)
      ctx.fillStyle = g
      ctx.fillRect(0, 0, W, H)
    }
    // 雾感蒙层
    const mist = (cfg.background?.mist ?? 0.55) * ((tpl === 'wind' || tpl === 'marble' || tpl === 'marbleGlass') ? 0.65 : isFrost ? 0.38 : 1)
    const mistG = ctx.createLinearGradient(0, 0, 0, H)
    mistG.addColorStop(0, `rgba(30,26,48,${0.35 * mist})`)
    mistG.addColorStop(0.5, `rgba(30,26,48,${0.15 * mist})`)
    mistG.addColorStop(1, `rgba(20,18,34,${0.45 * mist})`)
    ctx.fillStyle = mistG
    ctx.fillRect(0, 0, W, H)

    // ---- 模板氛围光效（粒子之前） ----
    this._drawBackdrop(tpl, ms)
    if (tpl === 'wind') {
      this._drawBranchSilhouette(ms)
      this._drawGlassGrid()
    }

    // ---- 粒子 ----
    // 霜玻风铃的枫叶/气泡在拨片之上单独绘制（见 _drawMarbleGlass），这里跳过通用粒子
    if (this.particles && !isFrost) {
      this.particles.update(16, ms)
      this.particles.draw(ctx)
    }

    // ---- 歌词 / 拨片 ----
    const mode = cfg.lyricMode || 'cards'
    const lines = this._lines()
    // v3.17：关闭「渲染歌词」或没有歌词 → 纯音乐氛围画面（不建拨片/弹珠，不会出现球卡在空中）
    const renderLyrics = cfg.renderLyrics !== false
    const hasLyrics = renderLyrics && lines.some((l) => String(l?.text || '').trim())
    if (tpl === 'marbleFrost' && !hasLyrics) {
      // v3.19：纯音乐 / 关闭歌词渲染时仍保留玻璃球 + 钢琴拨片的弹跳画面（无任何可见文字）
      const ambient = this._ambientMarbleLines()
      if (ambient.length) this._drawMarble(ms, palette, ambient)
      else {
        this.lastMarble = null
        this._drawFrostAmbient(ms)
      }
    } else if ((tpl === 'marble' || tpl === 'marbleGlass') && !hasLyrics) {
      this.lastMarble = null
      this._drawMarbleWall(0, 0)
      this._drawMarbleBackdrop(0, 0, palette.cardColors.concat(['#c6f7e3', '#f7c6dd', '#b7d6f5']), [])
    } else if (tpl === 'marble' || tpl === 'marbleGlass' || tpl === 'marbleFrost') {
      this._drawMarble(ms, palette, lines)
    } else if (hasLyrics && mode !== 'none') {
      const idx = this._currentIndex(ms)
      if (tpl === 'wind') {
        this._drawWind(ms, palette, lines, idx)
      } else if (idx >= 0) {
        const shown = mode === 'cards' ? [idx, idx + 1] : [idx]
        shown.forEach((lineIdx, order) => {
          if (lineIdx < 0 || lineIdx >= lines.length) return
          this._drawLine(lines[lineIdx], {
            order,
            palette,
            tpl,
            isCurrent: order === 0,
            ms,
          })
        })
      }
    }

    // ---- 模板叠层（暗角 / 颗粒，压在最上层） ----
    this._drawOverlay(tpl, ms)

    // ---- 曲名角标 ----
    if (this.song?.title) {
      ctx.save()
      ctx.globalAlpha = 0.75
      ctx.fillStyle = '#ffffff'
      ctx.font = '30px -apple-system, "PingFang SC", sans-serif'
      ctx.textAlign = 'left'
      ctx.fillText(this.song.title, 60, H - 80)
      ctx.restore()
    }
  }

  _drawLine(line, { order, palette, tpl, isCurrent }) {
    const ctx = this.ctx
    const cfg = this.config || {}
    const card = cfg.card || {}
    const text = cfg.text || {}
    const size = (text.size || 44) * (isCurrent ? 1 : 0.82)
    const color = palette.cardColors[(line.text.length + order) % palette.cardColors.length]

    // 折行
    const maxW = W * 0.74
    ctx.font = `${size}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
    const wrap = []
    let cur = ''
    for (const ch of line.text) {
      if (ctx.measureText(cur + ch).width > maxW && cur) { wrap.push(cur); cur = ch }
      else cur += ch
    }
    if (cur) wrap.push(cur)

    const lineH = size * 1.35
    const padX = 34
    const padY = 26
    let bw = 0
    for (const wline of wrap) bw = Math.max(bw, ctx.measureText(wline).width)
    bw += padX * 2
    const bh = wrap.length * lineH + padY * 2

    // 位置：错落 / 居中（舞台模板强制居中）
    const centered = card.layout === 'center' || tpl === 'stage'
    let cx = W / 2
    let cy = H * (isCurrent ? 0.42 : 0.58)
    if (!centered) cx = W / 2 + (isCurrent ? -40 : 60)
    const x = cx - bw / 2
    const y = cy - bh / 2

    ctx.save()
    if (!centered) {
      ctx.translate(cx, cy)
      ctx.rotate(((card.rotate || 6) * (isCurrent ? 1 : -1) * Math.PI) / 180)
      ctx.translate(-cx, -cy)
    }
    ctx.globalAlpha = isCurrent ? 1 : 0.45

    // 卡片底
    if (tpl === 'neon' || tpl === 'stage') {
      ctx.shadowColor = color
      ctx.shadowBlur = 26
    }
    const radius = tpl === 'film' ? Math.round((card.radius ?? 22) * 0.55) : (card.radius ?? 22)
    ctx.fillStyle = this._hexA(color, card.alpha ?? 0.28)
    roundRect(ctx, x, y, bw, bh, radius)
    ctx.fill()
    ctx.shadowBlur = 0

    // 高光边框
    ctx.strokeStyle = tpl === 'film' ? 'rgba(120,78,40,0.5)' : 'rgba(255,255,255,0.35)'
    ctx.lineWidth = 1.5
    roundRect(ctx, x, y, bw, bh, radius)
    ctx.stroke()

    // 文字
    ctx.fillStyle = text.color || '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    if (text.stroke) {
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'
      ctx.lineWidth = 4
    }
    wrap.forEach((wline, i) => {
      const ty = y + padY + lineH * i + lineH / 2
      if (text.stroke) ctx.strokeText(wline, cx, ty)
      ctx.fillText(wline, cx, ty)
    })
    ctx.restore()
  }

  // ---------- 弹珠落片模板（marble） ----------

  /** 由歌词构建拨片节点（布局算法见 marbleLayout.js，渲染与物理共用）。 */
  _marbleNodes(lines) {
    const total = this.song?.durationMs || 30000
    // 霜玻风铃：按字落片——每个歌词字一片固定拨片，时刻吸附到节拍；
    // 拨片样式/角度/排布按句轮换（横排阵 / 斜向阶梯 / 自由散落 / 拱形弧线 / 快段台阶）
    if (this.config?.template === 'marbleFrost') {
      if (this._marbleBlocked) return []
      const ballRadius = ((this.config?.ball?.size || 200) / 2) * 0.62
      const gravity = Number(this.config?.physics?.gravity) || 680
      const rhythm = this.config?.rhythm || null
      // 逐帧渲染时不要重算布局：歌词 / 时长 / 球径 / 重力 / 节拍对象任一变化才重建（内容键见 RUN_MEMO 同款序列化）
      const key = JSON.stringify([lines.map((l) => [Number(l.startMs) || 0, String(l.text || '')]), total, ballRadius, gravity]) + '|' + rhythmId(rhythm)
      const c = this._runNodesCache
      if (c && c.key === key) return c.nodes
      const nodes = buildRunNodes(lines, total, rhythm, { ballRadius, gravity })
      this._runNodesCache = { key, nodes }
      return nodes
    }
    return buildMarbleNodes(lines, total)
  }

  /** 物理模拟实例：歌词 / 球大小 / 摆动幅度变化时重建（planck.js 刚体世界）。 */
  _ensureMarbleSim(lines) {
    const nodes = this._marbleNodes(lines)
    const ballRadius = ((this.config?.ball?.size || 200) / 2) * 0.62
    const swing = this.config?.card?.swing ?? 5
    // 物理参数：编辑器「弹珠物理」滑杆写入 config.physics，缺省回落到默认值
    const phys = normalizePhysOptions(this.config?.physics || PHYS_DEFAULTS)
    const runStyle = this.config?.template === 'marbleFrost'
    const c = this._runNodesCache
    const sig = JSON.stringify([ballRadius, swing, phys, runStyle ? 1 : 0, c && c.nodes === nodes ? c.key : nodes.map((n) => [n.tMs, n.text, Math.round(n.wx * 10), Math.round(n.wy * 10), Math.round(n.tilt * 1000), Math.round(n.geom?.cw || 0), Math.round(n.geom?.ch || 0), n.mode || '']), nodes.filter((n) => n.rail).map((n) => [n.rail.nodeIndex, Math.round(n.rail.wx * 10), Math.round(n.rail.wy * 10), Math.round(n.rail.tilt * 1000), Math.round(n.rail.tMs), n.rail.geom.cw, n.rail.geom.ch])])
    if (!this._sim || this._simSig !== sig) {
      this._sim = new MarbleSimulation({ nodes, ballRadius, swing, runStyle, ...phys })
      this._simSig = sig
      this._hitCursor = 0
      this._pendingHits = []
      this._lastRenderMs = null
      this._cam = null
    }
    return this._sim
  }

  /**
   * 推进物理到 ms；倒退（重播/回绕/拖动）时重置模拟后重放，保证确定性。
   * 时间大跳（拖动进度、改参数重播、空闲切播放）时只保留落在目标时刻附近的命中声，
   * 避免把跳过的整段命中事件一次性同时播放；逐帧播放（间隔 < 400ms）则逐个入队。
   */
  _advanceSim(sim, ms) {
    const last = this._lastRenderMs
    const jumped = last == null || ms < last - 1e-6 || ms - last > 400
    if (ms < sim.simMs - 1e-6) {
      sim.reset()
      this._hitCursor = 0
    }
    sim.advanceTo(ms)
    while (this._hitCursor < sim.hits.length) {
      const h = sim.hits[this._hitCursor++]
      if (jumped && h.tMs < ms - 150) continue
      this._pendingHits.push(h)
    }
    this._lastRenderMs = ms
  }

  /** 取走自上次调用以来新产生的命中事件（预览播放音效用）。 */
  takeHits() {
    const out = this._pendingHits
    this._pendingHits = []
    return out
  }

  /** v3.19：纯音乐霜玻模式的不可见氛围拨片（无可见文字，只保留球与拨片）；非霜玻或仍有歌词渲染时返回 null。 */
  _ambientMarbleLines() {
    const cfg = this.config || {}
    const tpl = cfg.template || 'mist'
    if (tpl !== 'marbleFrost') return []
    if (cfg.renderLyrics !== false && this._lines().some((l) => String(l?.text || '').trim())) return []
    const total = Number(this.song?.durationMs) || 30000
    const ballRadius = ((Number(cfg.ball?.size) || 200) / 2) * 0.62
    const gravity = Number(cfg.physics?.gravity) || 680
    const rhythm = cfg.rhythm || null
    const key = `${total}|${ballRadius.toFixed(2)}|${gravity}|${rhythmId(rhythm)}`
    if (this._ambientCache?.key === key) return this._ambientCache.lines
    let lines = []
    try {
      lines = buildAmbientLines({ durationMs: total, rhythm, ballRadius, gravity }).lines
    } catch { lines = [] }
    this._ambientCache = { key, lines }
    return lines
  }

  /** 预先跑完整条时间轴，返回全部命中事件（导出时离线合成叮当声用）；跑完后复位准备逐帧渲染。 */
  simulateAll(totalMs) {
    const ambient = this._ambientMarbleLines()
    const sim = this._ensureMarbleSim(ambient.length ? ambient : this._lines())
    sim.reset()
    if (totalMs > 0) sim.advanceTo(totalMs)
    const hits = sim.hits.map((h) => ({ ...h }))
    sim.reset()
    this._hitCursor = 0
    this._pendingHits = []
    this._lastRenderMs = null
    this._cam = null
    this.lastMarble = null
    return hits
  }

  /**
   * 拟人镜头跟随（替代原来的刚性钉死机位）：
   * - 相机位姿是带速度的弹簧-阻尼云台（二阶系统），球加速时镜头被甩在后面，球慢下来／折返时追上并略微过冲；
   * - 先对球速做低通（模拟人眼/云台的感知延迟），再按平滑速度做前视预判，往球运动方向多看一点；
   * - 叠加低频手持微晃（摇得越快手越不稳），命中瞬间加一点"被吓到"的轻抖；
   * - 安全框软弹簧：球快贴到画面边缘时镜头会慌忙加速追上去，保证球始终留在画面内；
   * - 固定 1/120s 子步积分 + 基于时间戳的确定性推进，预览 60fps / 导出 30fps / 重播都一致可复现。
   */
  _updateMarbleCamera(st, ms, sim) {
    const ANCHOR_Y = 0.36 // 弹珠纵向锚点（画面上三分之一处，符合人眼构图习惯）
    const STEP = 1 / 120
    const bx = st.bx
    const by = st.by
    const bvx = st.vx || 0
    const bvy = st.vy || 0
    let cam = this._cam
    const jumped = !cam || ms < cam.lastMs - 1e-6 || ms - cam.lastMs > 400
    if (jumped) {
      cam = this._cam = {
        x: bx - W * 0.5,
        y: by - H * ANCHOR_Y,
        vx: bvx * 0.45,
        vy: bvy * 0.45,
        svx: bvx * 0.45,
        svy: bvy * 0.45,
        lastMs: ms,
        t: 0,
        hitSeen: sim ? sim.hits.length : 0,
      }
      return { camX: cam.x, camY: cam.y }
    }
    const dtRaw = (ms - cam.lastMs) / 1000
    cam.lastMs = ms
    if (dtRaw <= 0) return { camX: cam.x, camY: cam.y }
    const dt = Math.min(dtRaw, 0.25)
    // 命中瞬间：云台操作员被"吓"一下的小抖动（确定性地加一点随机速度）
    if (sim) {
      while (cam.hitSeen < sim.hits.length) {
        const h = sim.hits[cam.hitSeen++]
        const r1 = this._prand(h.index * 7 + 1) - 0.5
        const r2 = this._prand(h.index * 11 + 3) - 0.5
        cam.vx += r1 * 110
        cam.vy += r2 * 70 + 26
      }
    }
    // 帧内球位置按匀速近似插值（当前 st 是帧末状态，回推到帧首逐子步推进）
    let el = 0
    let remain = dt
    while (remain > 1e-6) {
      const h = Math.min(STEP, remain)
      remain -= h
      el += h
      cam.t += h
      const tx0 = el - dt // ≤ 0：相对于帧末时刻的偏移
      const px = bx + bvx * tx0
      const py = by + bvy * tx0
      // 1) 感知延迟：对球速做一阶低通（τ≈150ms）
      const sm = 1 - Math.exp(-h / 0.15)
      cam.svx += (bvx - cam.svx) * sm
      cam.svy += (bvy - cam.svy) * sm
      // 2) 机位目标 = 球位置 + 前视预判 + 手持微晃（摇得越快手越不稳）
      const lookX = Math.max(-150, Math.min(150, cam.svx * 0.11))
      const lookY = Math.max(-110, Math.min(110, cam.svy * 0.075))
      const sp = Math.hypot(cam.vx, cam.vy)
      const wob = 1 + Math.min(1.15, sp / 620)
      const t = cam.t
      const handX = (8.5 * Math.sin(t * 1.7 + 0.4) + 5.2 * Math.sin(t * 3.1 + 1.3) + 3.0 * Math.sin(t * 5.7 + 2.2)) * wob
      const handY = (6.5 * Math.sin(t * 1.3 + 1.9) + 4.2 * Math.sin(t * 2.6 + 0.2) + 2.6 * Math.sin(t * 4.9 + 2.8)) * wob
      const cx = cam.x + W * 0.5
      const cy = cam.y + H * ANCHOR_Y
      const aimX = px + lookX + handX
      const aimY = py + lookY + handY
      // 3) 弹簧-阻尼云台：略微欠阻尼（0.9Hz / ζ≈0.6）→ 追球时有滞后、有追赶、停住时有一点回弹过冲
      const wn = 2 * Math.PI * 0.9
      const zeta = 0.6
      let ax = wn * wn * (aimX - cx) - 2 * zeta * wn * cam.vx
      let ay = wn * wn * (aimY - cy) - 2 * zeta * wn * cam.vy
      // 4) 安全框：球快贴边时相机慌忙加速追回（软弹簧，不是硬钳制）
      const sx = px - cam.x
      const sy = py - cam.y
      const MX = 125
      const MY_TOP = 125
      const MY_BOT = H * 0.54
      if (sx < MX) ax -= (MX - sx) * 24
      else if (sx > W - MX) ax += (sx - (W - MX)) * 24
      if (sy < MY_TOP) ay -= (MY_TOP - sy) * 28
      else if (sy > MY_BOT) ay += (sy - MY_BOT) * 28
      cam.vx += ax * h
      cam.vy += ay * h
      // 人手摇镜头的速度上限（球越快上限越高；尾段自由落体时也保证镜头追得上、球不出画）
      const bSp = Math.hypot(bvx, bvy)
      const MAXV = Math.max(2100, bSp * 1.35 + 300)
      if (cam.vx > MAXV) cam.vx = MAXV
      else if (cam.vx < -MAXV) cam.vx = -MAXV
      if (cam.vy > MAXV) cam.vy = MAXV
      else if (cam.vy < -MAXV) cam.vy = -MAXV
      cam.x += cam.vx * h
      cam.y += cam.vy * h
    }
    return { camX: cam.x, camY: cam.y }
  }

  _drawMarble(ms, palette, lines) {
    const ctx = this.ctx
    const cfg = this.config || {}
    const card = cfg.card || {}
    const text = cfg.text || {}
    const colors = palette.cardColors.concat(['#c6f7e3', '#f7c6dd', '#b7d6f5'])

    // 真实刚体模拟：弹珠飞行受重力支配，拨片绕枢轴铰接，命中由引擎 begin-contact 判定
    const sim = this._ensureMarbleSim(lines)
    this._advanceSim(sim, ms)
    const st = sim.state()
    // 人拍跟随：弹簧阻尼云台 + 预判前视 + 手持微晃 + 安全框，球快时镜头被甩开、球慢时追上去
    const cam = this._updateMarbleCamera(st, ms, sim)
    st.camX = cam.camX
    st.camY = cam.camY
    this.lastMarble = st
    const nodes = sim.nodes
    // 霜玻风铃：每片拨片一个专属色（不再几色循环）——从主题主色出发按黄金角步进色相 + 饱和度/明度微差，片片不同
    const runColors = cfg.template === 'marbleFrost' ? this._frostRunColors(palette, Math.max(48, nodes.length)) : colors

    // 玻璃折射 / 霜玻风铃：物理与 2D 版完全一致，仅把拨片/弹珠换成 Three.js 真折射玻璃渲染
    if ((cfg.template === 'marbleGlass' || cfg.template === 'marbleFrost') && this._ensureGlass()) {
      this._drawMarbleGlass(ms, palette, cfg, sim, this._marbleVisualState(st), runColors)
      return
    }

    // 霜玻风铃（无 WebGL 回退）：专属 2D 画法，同样按暗/亮状态绘制
    if (cfg.template === 'marbleFrost') {
      this._drawMarbleRun2D(ms, palette, cfg, sim, this._marbleVisualState(st), runColors)
      return
    }

    // 无限墙面：玻璃分格 + 淡枝剪影，随相机平移
    this._drawMarbleWall(st.camX, st.camY)

    // 背景散布空拨片：满墙氛围层，不绑定歌词
    this._drawMarbleBackdrop(st.camX, st.camY, colors, nodes)

    // 命中接触点火花：画在拨片下层，透过半透明玻璃瓷散射出来，不遮挡歌词
    this._drawHitSparkles(sim.hits, ms, st.camX, st.camY)

    // 拨片节点（世界坐标 → 屏幕；姿态来自物理刚体）
    nodes.forEach((n, i) => {
      const pose = st.paddles[i] || { x: n.wx, y: n.wy, angle: n.tilt }
      const sx = pose.x - st.camX
      const sy = pose.y - st.camY
      if (sy < -260 || sy > H + 260 || sx < -260 || sx > W + 260) return

      // 命中脉冲：按物理引擎回填的真实命中时刻衰减
      const since = n.hitAtMs == null ? -1 : ms - n.hitAtMs
      const hit = since >= 0 ? Math.exp(-since / 170) : 0
      const passed = since > 260
      const color = colors[i % colors.length]
      const { isLand, cw, ch } = nodeGeometry(n, i)
      let alpha = passed ? 0.46 : hit > 0.25 ? 0.92 : 0.78
      // 远近层次：远层压暗、近层提亮
      if (n.layer === 'far') alpha *= 0.84
      else if (n.layer === 'near') alpha = Math.min(alpha + 0.06, 1)

      ctx.save()
      ctx.translate(sx, sy)
      ctx.rotate(pose.angle)
      // 挂点黑珠 + 短吊杆（卡片以质心为原点，吊杆向上接枢轴）
      ctx.strokeStyle = 'rgba(20,18,30,0.5)'
      ctx.lineWidth = 2.5
      ctx.beginPath(); ctx.moveTo(0, -ch / 2 - 26); ctx.lineTo(0, -ch / 2); ctx.stroke()
      ctx.fillStyle = 'rgba(20,18,30,0.78)'
      ctx.beginPath(); ctx.arc(0, -ch / 2 - 26, 6, 0, Math.PI * 2); ctx.fill()

      // 玻璃瓷拨片：命中瞬间釉面提亮泛光
      this._drawMarbleCard(-cw / 2, -ch / 2, cw, ch, color, alpha, hit > 0.2)

      // 绑定歌词文字：横卡横排一行，竖卡竖排三行，字号自适应卡片
      if (text.scatter !== false && n.text) {
        const chs = Array.from(n.text.replace(/\s/g, ''))
        ctx.fillStyle = text.color || '#ffffff'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.shadowColor = 'rgba(18,12,40,0.55)'
        ctx.shadowBlur = 8
        ctx.shadowOffsetY = 1.5
        const font = (fs) => `${Math.round(fs)}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
        if (isLand) {
          const shown = chs.slice(0, 4)
          const fs = Math.min((text.size || 44) * 0.8, ch / 1.15, cw / (shown.length * 1.05))
          ctx.font = font(fs)
          const str = shown.join('')
          if (text.stroke) { ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = Math.max(3, fs * 0.09); ctx.strokeText(str, 0, 0) }
          ctx.fillText(str, 0, 0)
        } else {
          const shown = chs.slice(0, 3)
          const fs = Math.min((text.size || 44) * 0.86, cw * 0.6)
          ctx.font = font(fs)
          shown.forEach((c, k) => {
            const ty = (k - (shown.length - 1) / 2) * fs * 1.1
            if (text.stroke) { ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = Math.max(3, fs * 0.09); ctx.strokeText(c, 0, ty) }
            ctx.fillText(c, 0, ty)
          })
        }
        ctx.shadowColor = 'transparent'
        ctx.shadowBlur = 0
        ctx.shadowOffsetY = 0
      }

      // 命中瞬间外发光环，随命中脉冲衰减
      if (hit > 0.2) {
        ctx.save()
        ctx.strokeStyle = `rgba(255,255,255,${(0.65 * hit).toFixed(3)})`
        ctx.lineWidth = 2.5
        ctx.shadowColor = this._mixWhite(color, 0.5)
        ctx.shadowBlur = 26 * hit
        roundRect(ctx, -cw / 2 - 5, -ch / 2 - 5, cw + 10, ch + 10, 18)
        ctx.stroke()
        ctx.restore()
      }
      ctx.restore()
    })

    // 弹珠：沿物理轨迹滚动的虹彩玻璃球，命中时轻微脉冲
    const lastHit = sim.hits.length ? sim.hits[sim.hits.length - 1] : null
    const ballPulse = lastHit ? Math.exp(-Math.max(ms - lastHit.tMs, 0) / 150) : 0
    this._drawMarbleBall(st, ms, cfg, ballPulse)
  }

  /**
   * 渲染用姿态：物理 state() 保持静态 OBB（穿透/时序验收口径不变），
   * 这里把霜玻风铃拨片的弹簧击退回弹偏移（pose.recoil）与停在片上的弹珠偏移叠到画面坐标上。
   */
  _marbleVisualState(st) {
    if (!st?.paddles?.some((p) => p.recoil)) return st
    const paddles = st.paddles.map((p) => {
      const r = p.recoil || 0
      if (!r) return p
      return { ...p, x: p.x - Math.sin(p.angle) * r, y: p.y + Math.cos(p.angle) * r }
    })
    const br = st.ballRecoil || { dx: 0, dy: 0 }
    return { ...st, paddles, bx: st.bx + br.dx, by: st.by + br.dy - (st.ballBob || 0) }
  }

  /** 懒加载 WebGL 玻璃渲染器；环境不支持（无 WebGL）时返回 false，回退 Canvas 2D 玻璃瓷绘制。 */
  _ensureGlass() {
    if (this._glass) return true
    if (this._glassFailed) return false
    try {
      this._glass = new MarbleGlassRenderer(W, H)
      this._glassBg = document.createElement('canvas')
      this._glassBg.width = W
      this._glassBg.height = H
      this._glassBgCtx = this._glassBg.getContext('2d')
      return true
    } catch (err) {
      console.warn('[marble] WebGL 玻璃渲染不可用，回退 2D 玻璃瓷：', err)
      this._glassFailed = true
      return false
    }
  }

  /**
   * 玻璃折射版绘制：2D 层先画墙面/背景拨片/火花作为折射环境，Three.js 渲染真玻璃拨片与弹珠，
   * 合成回主画布后再叠歌词文字与命中光环（与 2D 版同一套排版与物理姿态）。
   */
  _drawMarbleGlass(ms, palette, cfg, sim, st, colors) {
    const ctx = this.ctx
    const text = cfg.text || {}
    const nodes = sim.nodes
    const geoms = sim.geoms
    const bgCtx = this._glassBgCtx
    const frost = cfg.template === 'marbleFrost'

    // 背景层：拷贝主画布已有底图+粒子，再叠墙面、背景拨片、命中火花
    bgCtx.drawImage(this.canvas, 0, 0)
    this.ctx = bgCtx
    if (frost) {
      // 霜玻璃墙（分格缝 + 冷光）→ 弧形金属挂轨 → 已点亮拨片的柔光晕（不再有背景空白拨片）
      this._drawFrostWall(st.camX, st.camY)
      this._drawFrostRacks(st.camX, st.camY, nodes)
      this._drawFrostRails(nodes, st.camX, st.camY)
      this._drawFrostSmokeTrail(sim, ms, st)
      this._drawFrostLitGlow(nodes, ms, colors, st.camX, st.camY)
    } else {
      this._drawMarbleWall(st.camX, st.camY)
      this._drawMarbleBackdrop(st.camX, st.camY, colors, nodes)
    }
    this._drawHitSparkles(sim.hits, ms, st.camX, st.camY)
    this.ctx = ctx

    const lastHit = sim.hits.length ? sim.hits[sim.hits.length - 1] : null
    const ballPulse = lastHit ? Math.exp(-Math.max(ms - lastHit.tMs, 0) / 150) : 0
    const ballRadius = ((cfg.ball?.size || 200) / 2) * 0.62
    const glass = this._glass
    glass.syncNodes(nodes, geoms, colors, cfg.card?.radius ?? 22, frost ? 'frost' : 'glass', frost ? { run: true } : null)
    glass.render({
      bgCanvas: this._glassBg,
      camX: st.camX,
      camY: st.camY,
      paddles: st.paddles,
      nodes,
      ms,
      ballRadius,
      ball: { x: st.bx, y: st.by },
      pulse: ballPulse,
      ballTint: frost ? null : palette.cardColors[0],
      bubble: frost,
    })
    ctx.drawImage(glass.canvas, 0, 0)

    if (frost) {
      // 肥皂泡虹彩膜边缘 + 漂浮小气泡（叠在 GL 之上保证彩虹圈清晰）
      this._drawFrostBubbles(ms)
      this._drawFrostBallRing(st, ms, cfg, ballPulse)
    }

    // 玻璃命中特效先画（位于歌词文字下层，不遮字）
    this._drawGlassHitFx(sim.hits, ms, st, geoms)
    if (frost) this._drawFrostSparks(sim, ms, st, geoms)

    // 叠加层：歌词文字 + 命中泛光环（玻璃本体由 WebGL 画，文字保持 2D 清晰锐利）
    nodes.forEach((n, i) => {
      const pose = st.paddles[i] || { x: n.wx, y: n.wy, angle: n.tilt }
      const sx = pose.x - st.camX
      const sy = pose.y - st.camY
      if (sy < -260 || sy > H + 260 || sx < -260 || sx > W + 260) return
      const since = n.hitAtMs == null ? -1 : ms - n.hitAtMs
      const hit = since >= 0 ? Math.exp(-since / 170) : 0
      const color = colors[i % colors.length]
      const { isLand, cw, ch } = geoms[i]
      if (frost) {
        // 霜玻风铃：一片一个字，字直接叠在拨片中央；未命中偏暗，命中后随拨片一起亮起
        this._drawFrostChars(n, i, color, { isLand, cw, ch }, hit, text, ms, sx, sy)
      } else {
        ctx.save()
        ctx.translate(sx, sy)
        ctx.rotate(pose.angle)
        this._drawMarbleLabel(n, color, { isLand, cw, ch }, hit, text)
        ctx.restore()
      }
    })

    // 前景：成列飘落的橙色枫叶（视频里最靠前的一层）
    if (frost) this._drawFrostLeaves(ms)
  }

  // ---------- 霜玻风铃（marbleFrost）视觉层 ----------

  /** 霜玻璃墙：玻璃分格缝（错缝排列，深缝+亮边）+ 斜向冷光 + 暗角。 */
  _drawFrostWall(camX, camY) {
    const ctx = this.ctx
    ctx.save()
    // 斜向冷白光带
    const beam = ctx.createLinearGradient(0, 0, W * 0.75, H * 0.8)
    beam.addColorStop(0, 'rgba(214,228,246,0.20)')
    beam.addColorStop(0.45, 'rgba(214,228,246,0.04)')
    beam.addColorStop(1, 'rgba(214,228,246,0)')
    ctx.fillStyle = beam
    ctx.fillRect(0, 0, W, H)

    // 玻璃分格缝：横向每 400px 一道，竖向每 360px 一道且逐行错缝
    const bandH = 400
    const colW = 360
    const y0 = Math.floor((camY - 40) / bandH)
    const y1 = Math.floor((camY + H + 40) / bandH)
    const x0 = Math.floor((camX - 80) / colW)
    const x1 = Math.floor((camX + W + 80) / colW)
    const seam = (x0a, y0a, x1a, y1a) => {
      ctx.strokeStyle = 'rgba(20,28,42,0.5)'
      ctx.lineWidth = 3.2
      ctx.beginPath(); ctx.moveTo(x0a, y0a); ctx.lineTo(x1a, y1a); ctx.stroke()
      ctx.strokeStyle = 'rgba(255,255,255,0.2)'
      ctx.lineWidth = 1.3
      ctx.beginPath(); ctx.moveTo(x0a + 2.4, y0a + 2.4); ctx.lineTo(x1a + 2.4, y1a + 2.4); ctx.stroke()
    }
    for (let by = y0; by <= y1; by++) {
      const sy = by * bandH - camY
      seam(0, sy, W, sy)
      const offset = (by & 1) ? colW / 2 : 0
      for (let bx = x0; bx <= x1 + 1; bx++) {
        const sx = bx * colW + offset - camX
        seam(sx, Math.max(-10, sy), sx, Math.min(H + 10, sy + bandH))
      }
    }
    // 暗角
    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.32, W / 2, H / 2, H * 0.78)
    vg.addColorStop(0, 'rgba(14,20,34,0)')
    vg.addColorStop(1, 'rgba(14,20,34,0.46)')
    ctx.fillStyle = vg
    ctx.fillRect(0, 0, W, H)
    ctx.restore()
  }

  /** 弧形不锈钢挂轨：沿歌词段间交替分布，轨上带一排圆头挂钩，衬托霜玻璃窗的工业感。 */
  _drawFrostRacks(camX, camY, nodes) {
    // 第九轮：场景里只保留必被撞的钢琴片，撤掉原先挂在弧轨上的镀铬挂钩/圆头（避免「多余拨片」误读）；
    // 仅留若隐若现的暗色弧线做墙面工业纹理。
    const ctx = this.ctx
    ctx.save()
    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i]
      const b = nodes[i + 1]
      const side = i % 2 ? 1 : -1
      const wx = (a.wx + b.wx) / 2 + side * 150 + (this._prand(i * 31 + 3) - 0.5) * 40
      const wy = (a.wy + b.wy) / 2 - 40 + (this._prand(i * 17 + 9) - 0.5) * 40
      const sx = wx - camX
      const sy = wy - camY
      if (sy < -360 || sy > H + 360 || sx < -400 || sx > W + 400) continue
      const R = 160 + this._prand(i * 7 + 2) * 46
      const rot = (this._prand(i * 53 + 1) - 0.5) * 1.0 + (side > 0 ? Math.PI - 0.35 : 0.35)
      ctx.save()
      ctx.translate(sx, sy)
      ctx.rotate(rot)
      ctx.strokeStyle = 'rgba(16,22,34,0.16)'
      ctx.lineWidth = 3
      ctx.lineCap = 'round'
      ctx.beginPath(); ctx.arc(0, 0, R, Math.PI - 1.22, Math.PI + 1.22); ctx.stroke()
      ctx.restore()
    }
    ctx.restore()
  }

  /**
   * P1-7 金属轨道支架：固定在墙面上的蓝色斜纹微弧胶囊长条（与演示视频一致），只改球轨迹；
   * 静态绘制、无弹簧/无位移/无回弹（球撞上它不会被它「击退」）。
   */
  _drawFrostRails(nodes, camX, camY) {
    const ctx = this.ctx
    for (const n of nodes) {
      const rl = n.rail
      if (!rl) continue
      const sx = rl.wx - camX
      const sy = rl.wy - camY
      if (sx < -140 || sx > W + 140 || sy < -140 || sy > H + 140) continue
      const cw = rl.geom.cw, ch = rl.geom.ch
      const k = Math.max(0.6, ch / 9)
      const rad = ch / 2
      ctx.save()
      ctx.translate(sx, sy)
      ctx.rotate(rl.tilt)
      // 贴墙阴影 + 深色钢托边（黑色金属轨道支架的底托）
      ctx.save()
      ctx.translate(1.5 * k, 3.5 * k)
      ctx.fillStyle = 'rgba(4,8,14,0.28)'
      roundRect(ctx, -cw / 2, -ch / 2, cw, ch, rad)
      ctx.fill()
      ctx.restore()
      ctx.fillStyle = '#0e131b'
      roundRect(ctx, -cw / 2 - 1.4 * k, -ch / 2 - 1.4 * k, cw + 2.8 * k, ch + 2.8 * k, rad + 1.4 * k)
      ctx.fill()
      // 浅蓝胶囊主体 + 蓝白斜条纹
      ctx.save()
      roundRect(ctx, -cw / 2, -ch / 2, cw, ch, rad)
      ctx.clip()
      const g = ctx.createLinearGradient(0, -ch / 2, 0, ch / 2)
      g.addColorStop(0, '#eaf6ff')
      g.addColorStop(0.45, '#b9dcfa')
      g.addColorStop(1, '#7fb4e6')
      ctx.fillStyle = g
      ctx.fillRect(-cw / 2, -ch / 2, cw, ch)
      ctx.strokeStyle = 'rgba(44,110,214,0.62)'
      ctx.lineWidth = 3.0 * k
      const step = 7.2 * k
      for (let x = -cw / 2 - ch; x < cw / 2 + ch; x += step) {
        ctx.beginPath()
        ctx.moveTo(x, ch / 2 + 1)
        ctx.lineTo(x + ch, -ch / 2 - 1)
        ctx.stroke()
      }
      // 弧形暗面（微弯香蕉形观感）
      const bow = ctx.createLinearGradient(0, -ch / 2, 0, ch / 2)
      bow.addColorStop(0, 'rgba(255,255,255,0.34)')
      bow.addColorStop(0.55, 'rgba(255,255,255,0)')
      bow.addColorStop(1, 'rgba(10,30,70,0.24)')
      ctx.fillStyle = bow
      ctx.fillRect(-cw / 2, -ch / 2, cw, ch)
      ctx.restore()
      // 内高光描边
      ctx.strokeStyle = 'rgba(255,255,255,0.72)'
      ctx.lineWidth = 1.2 * k
      roundRect(ctx, -cw / 2 + 0.9 * k, -ch / 2 + 0.9 * k, cw - 1.8 * k, ch - 1.8 * k, Math.max(1, rad - 0.9 * k))
      ctx.stroke()
      // 两端螺丝/铆钉（固定件，锁死在墙上）
      for (const ex of [-cw / 2 + rad * 0.75, cw / 2 - rad * 0.75]) {
        ctx.fillStyle = '#243244'
        ctx.beginPath(); ctx.arc(ex, 0, Math.max(1.2, 1.55 * k), 0, Math.PI * 2); ctx.fill()
        ctx.fillStyle = 'rgba(235,246,255,0.85)'
        ctx.beginPath(); ctx.arc(ex - 0.35 * k, -0.35 * k, Math.max(0.5, 0.55 * k), 0, Math.PI * 2); ctx.fill()
      }
      ctx.restore()
    }
  }

  /** P1-7 弹珠烟雾尾迹：球飞行路径上的淡青蓝柔和烟团（约 0.95s 淡出），叠加少量亮点。 */
  _drawFrostSmokeTrail(sim, ms, st) {
    const trail = sim.trail
    if (!trail || !trail.length) return
    const ctx = this.ctx
    const R = sim.ballRadius || 49.6
    const LIFE = FROST_FX.SMOKE_LIFE
    ctx.save()
    ctx.globalCompositeOperation = 'screen'
    let cnt = 0
    for (let i = trail.length - 1; i >= 0; i -= 2) {
      const p = trail[i]
      const age = ms - p.t
      if (age < 0) continue
      if (age > LIFE) break
      const u = age / LIFE
      const sx = p.x - st.camX
      const sy = p.y - st.camY
      if (sx < -120 || sx > W + 120 || sy < -120 || sy > H + 120) continue
      const seed = Math.round(p.t * 3) + i * 7
      const jx = (this._prand(seed) - 0.5) * R * 0.55
      const jy = (this._prand(seed + 3) - 0.5) * R * 0.55
      const rad = R * (0.55 + 1.05 * u)
      const a = (1 - u) * (1 - u) * 0.27
      const g = ctx.createRadialGradient(sx + jx, sy + jy, rad * 0.08, sx + jx, sy + jy, rad)
      g.addColorStop(0, `rgba(188,238,255,${a.toFixed(3)})`)
      g.addColorStop(0.42, `rgba(108,198,255,${(a * 0.55).toFixed(3)})`)
      g.addColorStop(1, 'rgba(80,160,255,0)')
      ctx.fillStyle = g
      ctx.beginPath(); ctx.arc(sx + jx, sy + jy, rad, 0, Math.PI * 2); ctx.fill()
      // 少量提亮亮点（烟中星屑）
      if (++cnt % 3 === 0) {
        const sa = (1 - u) * 0.7
        ctx.fillStyle = `rgba(225,248,255,${(sa * 0.75).toFixed(3)})`
        ctx.beginPath(); ctx.arc(sx + (this._prand(seed + 5) - 0.5) * R, sy + (this._prand(seed + 9) - 0.5) * R, Math.max(1, R * 0.055), 0, Math.PI * 2); ctx.fill()
      }
    }
    ctx.restore()
  }

  /**
   * P1-7 拨片碰撞火花：撞到钢琴拨片后从拨片背缘迸出紫粉发光粒子，四散、随重力下落，
   * 在落地前随寿命淡出（不落到地面弹跳）。纯确定性：同一时刻重绘结果一致。
   */
  _drawFrostSparks(sim, ms, st, geoms) {
    const hits = sim.hits
    if (!hits || !hits.length) return
    const ctx = this.ctx
    const R = sim.ballRadius || 49.6
    const gSp = sim.gravity || FROST_FX.SPARK_GRAVITY
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.lineCap = 'round'
    for (let k = hits.length - 1; k >= 0; k--) {
      const h = hits[k]
      const ageMs = ms - h.tMs
      if (ageMs < 0) continue
      if (ageMs > FROST_FX.SPARK_LIFE_MAX) break
      const pose = st.paddles?.[h.index]
      const geom = geoms?.[h.index]
      if (!pose || !geom) continue
      const parts = spawnSparkBurst(h, pose, geom, R)
      const age = ageMs / 1000
      for (const p of parts) {
        const sp = sparkPoint(p, age, gSp)
        if (sp.dead || sp.alpha < 0.02) continue
        const x = sp.x - st.camX, y = sp.y - st.camY
        if (x < -40 || x > W + 40 || y < -40 || y > H + 40) continue
        const hue = p.hue.toFixed(0)
        // 短拖尾
        ctx.strokeStyle = `hsla(${hue},100%,72%,${(sp.alpha * 0.5).toFixed(3)})`
        ctx.lineWidth = Math.max(0.8, sp.size * 0.9)
        ctx.beginPath(); ctx.moveTo(x - sp.streakX, y - sp.streakY); ctx.lineTo(x, y); ctx.stroke()
        // 光晕
        const hr = sp.size * 4.4
        const gr = ctx.createRadialGradient(x, y, 0, x, y, hr)
        gr.addColorStop(0, `hsla(${hue},100%,90%,${(sp.alpha * 0.55).toFixed(3)})`)
        gr.addColorStop(0.4, `hsla(${hue},100%,66%,${(sp.alpha * 0.26).toFixed(3)})`)
        gr.addColorStop(1, `hsla(${hue},100%,60%,0)`)
        ctx.fillStyle = gr
        ctx.beginPath(); ctx.arc(x, y, hr, 0, Math.PI * 2); ctx.fill()
        // 白芯
        ctx.fillStyle = `rgba(255,255,255,${(sp.alpha * p.white).toFixed(3)})`
        ctx.beginPath(); ctx.arc(x, y, sp.size * 0.7, 0, Math.PI * 2); ctx.fill()
      }
    }
    ctx.restore()
  }

  /** 背景挂着的空白磨砂拨片：按网格确定性分布，带粉彩辉光与镀铬挂钉，衬托主拨片。 */
  /** 单片背景空白磨砂拨片：粉彩辉光 + 奶白磨砂玻璃体 + 镀铬挂钉。 */
  /** 肥皂泡弹珠的虹彩膜边缘：多段彩弧 + 柔光 + 左上镜面高光弧。 */
  _drawFrostBallRing(st, ms, cfg, pulse = 0) {
    const ctx = this.ctx
    const r = ((cfg.ball?.size || 200) / 2) * 0.62
    const sx = st.bx - st.camX
    const sy = st.by - st.camY
    const breathe = 1 + 0.04 * Math.sin(ms / 500) + 0.08 * pulse
    const R = r * breathe
    ctx.save()
    // 外围柔光
    const glow = ctx.createRadialGradient(sx, sy, R * 0.5, sx, sy, R * 1.8)
    glow.addColorStop(0, 'rgba(215,236,255,0.26)')
    glow.addColorStop(0.5, 'rgba(228,205,255,0.13)')
    glow.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = glow
    ctx.beginPath(); ctx.arc(sx, sy, R * 1.8, 0, Math.PI * 2); ctx.fill()
    // 虹彩膜：12 段渐变彩色弧 + 内圈淡弧
    ctx.lineCap = 'round'
    const spin = ms / 1400
    for (let k = 0; k < 12; k++) {
      const a0 = spin + (k / 12) * Math.PI * 2 + 0.03
      const a1 = a0 + (Math.PI * 2) / 12 - 0.06
      ctx.strokeStyle = `hsla(${(188 + k * 29) % 360}, 92%, 78%, 0.62)`
      ctx.lineWidth = 5
      ctx.beginPath(); ctx.arc(sx, sy, R * 1.01, a0, a1); ctx.stroke()
      ctx.strokeStyle = `hsla(${(300 + k * 23) % 360}, 95%, 86%, 0.4)`
      ctx.lineWidth = 2.2
      ctx.beginPath(); ctx.arc(sx, sy, R * 0.93, a0 + 0.12, a1 - 0.08); ctx.stroke()
    }
    // 左上镜面高光弧 + 小亮点
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'
    ctx.lineWidth = 5.5
    ctx.beginPath(); ctx.arc(sx, sy, R * 0.78, -2.55, -1.95); ctx.stroke()
    ctx.fillStyle = 'rgba(255,255,255,0.7)'
    ctx.beginPath(); ctx.arc(sx + R * 0.34, sy + R * 0.42, R * 0.07, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }

  /** 漂浮小气泡：缓慢上升的薄环。 */
  _drawFrostBubbles(ms) {
    const ctx = this.ctx
    ctx.save()
    for (let i = 0; i < 12; i++) {
      const sp = 16 + this._prand(i * 3 + 1) * 26
      const span = H + 140
      const y = H + 50 - ((ms * 0.001 * sp + this._prand(i * 5 + 4) * span) % span)
      const x = this._prand(i * 7 + 2) * W + Math.sin(ms / 950 + i * 1.4) * 34
      const rr = 5 + this._prand(i * 11 + 5) * 11
      const alpha = 0.34 + this._prand(i * 13 + 6) * 0.3
      const g = ctx.createLinearGradient(x - rr, y - rr, x + rr, y + rr)
      g.addColorStop(0, `rgba(255,255,255,${alpha})`)
      g.addColorStop(0.55, `rgba(190,225,255,${alpha * 0.7})`)
      g.addColorStop(1, `rgba(240,205,255,${alpha})`)
      ctx.strokeStyle = g
      ctx.lineWidth = 1.6
      ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.stroke()
      ctx.fillStyle = 'rgba(255,255,255,0.75)'
      ctx.beginPath(); ctx.arc(x - rr * 0.32, y - rr * 0.34, Math.max(1.1, rr * 0.16), 0, Math.PI * 2); ctx.fill()
    }
    ctx.restore()
  }

  /**
   * 按字落片：一个拨片配一个字，字悬在卡片正上方外侧（沿卡片自身「上」方向偏移），
   * 像参考图那样单字浮在玻璃片旁；字始终屏幕正向。未命中是偏暗的冷字，命中后随拨片一起亮起、放大并带配色柔光。
   */
  _drawFrostChars(n, i, color, { isLand, cw, ch }, hit, text, ms, sx, sy) {
    if (text.scatter === false || !n.text) return
    const glyph = Array.from(n.text.replace(/\s/g, ''))[0]
    if (!glyph || glyph === '\u200b') return
    const ctx = this.ctx
    const litAt = n.hitAtMs
    const since = litAt == null ? -1 : ms - litAt
    const lit = since < 0 ? 0 : Math.min(1, since / 150)
    const flash = since >= 0 ? Math.exp(-since / 220) : 0
    // 原视频样式：字不刻在拨片上，而是白色衬线字浮在拨片上方/侧边（保持正立可读）
    // 未撞：白字 + 暗色描边阴影；命中：随拨片闪亮、轻微上弹并加彩色柔光
    const fs = Math.max(26, Math.min(46, Math.max((text.size || 44) * 0.8, ch * 0.9)))
    const tilt = n.tilt || 0
    // 拨片局部 -y 方向的世界向量 = (sin tilt, -cos tilt)，偏移到拨片外缘之外
    const gap = ch * 0.5 + fs * 0.74
    const tx = sx + Math.sin(tilt) * gap
    const ty = sy - Math.cos(tilt) * gap - flash * 4
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `600 ${Math.round(fs)}px "Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", serif`
    ctx.translate(tx, ty)
    ctx.rotate(tilt * 0.18)
    const sc = 1 + 0.16 * flash
    ctx.scale(sc, sc)
    // 暗色描边 + 柔和投影：亮/暗背景上都清晰
    ctx.lineJoin = 'round'
    ctx.lineWidth = Math.max(3, fs * 0.1)
    ctx.strokeStyle = 'rgba(10,16,30,0.62)'
    ctx.shadowColor = 'rgba(6,10,22,0.55)'
    ctx.shadowBlur = 6
    ctx.shadowOffsetY = 2
    ctx.strokeText(glyph, 0, 0)
    if (lit > 0.05) {
      ctx.globalAlpha = 0.88 + 0.12 * lit
      ctx.shadowColor = this._mixHex(color, '#ffffff', 0.25)
      ctx.shadowBlur = 10 + 20 * lit + 12 * flash
      ctx.shadowOffsetY = 0
      ctx.fillStyle = text.color || '#ffffff'
    } else {
      ctx.globalAlpha = 0.94
      ctx.shadowColor = 'rgba(6,10,22,0.0)'
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      ctx.fillStyle = '#f4f8ff'
    }
    ctx.fillText(glyph, 0, 0)
    ctx.restore()
  }

  /** HSL(0–360, 0–100, 0–100) → #rrggbb（不依赖 THREE，供 2D 层与 GL 层共用色值）。 */
  _hslHex(h, s, l) {
    h = ((h % 360) + 360) % 360
    s = Math.min(1, Math.max(0, s / 100))
    l = Math.min(1, Math.max(0, l / 100))
    const a = s * Math.min(l, 1 - l)
    const f = (n) => {
      const k = (n + h / 30) % 12
      return l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))
    }
    const to = (v) => Math.round(v * 255).toString(16).padStart(2, '0')
    return '#' + to(f(0)) + to(f(8)) + to(f(4))
  }

  /**
   * 霜玻风铃·按字落片：每片拨片一个专属色。从主题主色取出色相，按黄金角 137.5° 步进色相，
   * 饱和度 62–80%、明度 70–78% 微差——36 片 36 个不同色相，相邻两片色差明显（晶莹剔透的彩玻感）。
   */
  _frostRunColors(palette, count) {
    const seedHex = (palette && palette.cardColors && palette.cardColors[0]) || '#f7c6dd'
    const r = parseInt(seedHex.slice(1, 3), 16) / 255, g = parseInt(seedHex.slice(3, 5), 16) / 255, b = parseInt(seedHex.slice(5, 7), 16) / 255
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
    let h0 = 0
    if (d > 1e-6) h0 = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
    h0 *= 60
    const out = []
    for (let i = 0; i < count; i++) {
      const h = h0 + 44 + i * 137.508
      const sat = 62 + 18 * this._prand(i * 13 + 5)
      const lig = 70 + 8 * this._prand(i * 17 + 9)
      out.push(this._hslHex(h, sat, lig))
    }
    return out
  }

  /** 已点亮拨片的柔光晕：画在玻璃层下方的背景画布上，透过半透明霜玻散射出来，让「亮/暗」对比更明显。 */
  _drawFrostLitGlow(nodes, ms, colors, camX, camY) {
    const ctx = this.ctx
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]
      if (n.hitAtMs == null) continue
      const since = ms - n.hitAtMs
      if (since < 0) continue
      const sx = n.wx - camX
      const sy = n.wy - camY
      if (sx < -220 || sx > W + 220 || sy < -220 || sy > H + 220) continue
      const ramp = Math.min(1, since / 150)
      const steady = ramp * (0.6 + 0.4 * Math.exp(-since / 600))
      const r = (118 + 30 * Math.exp(-since / 280)) * Math.max(0.5, (n.geom?.ch || 28) / 28)
      const color = colors[i % colors.length]
      const glowHex = this._mixHex(color, '#ffffff', 0.2)
      const g = ctx.createRadialGradient(sx, sy - 4, 6, sx, sy - 4, r)
      g.addColorStop(0, this._hexA(glowHex, 0.5 * steady))
      g.addColorStop(0.55, this._hexA(glowHex, 0.2 * steady))
      g.addColorStop(1, this._hexA(glowHex, 0))
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(sx, sy - 4, r, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  /** 霜玻风铃 2D 回退：无 WebGL 时按同一套暗/亮状态机画拨片、字与弹珠。 */
  _drawMarbleRun2D(ms, palette, cfg, sim, st, colors) {
    const ctx = this.ctx
    const text = cfg.text || {}
    const nodes = sim.nodes
    const camX = st.camX
    const camY = st.camY
    this._drawFrostWall(camX, camY)
    this._drawFrostRacks(camX, camY, nodes)
    this._drawFrostRails(nodes, camX, camY)
    this._drawFrostSmokeTrail(sim, ms, st)
    this._drawFrostLitGlow(nodes, ms, colors, camX, camY)
    this._drawHitSparkles(sim.hits, ms, camX, camY)
    nodes.forEach((n, i) => {
      const pose = st.paddles[i] || { x: n.wx, y: n.wy, angle: n.tilt }
      const sx = pose.x - camX
      const sy = pose.y - camY
      if (sy < -200 || sy > H + 200 || sx < -200 || sx > W + 200) return
      const color = colors[i % colors.length]
      const { cw, ch } = nodeGeometry(n, i)
      const litAt = n.hitAtMs
      const since = litAt == null ? -1 : ms - litAt
      const lit = since < 0 ? 0 : Math.min(1, since / 150)
      const flash = since >= 0 ? Math.exp(-since / 220) : 0
      ctx.save()
      ctx.translate(sx, sy)
      ctx.rotate(pose.angle)
      ctx.scale(1 + 0.05 * flash, 1 + 0.05 * flash)
      // F 形金属架（2D 回退，与 WebGL 层同一套几何比例）：竖脊在拨片左后方、底端插墙带法兰；
      // 上/中两道横臂上套螺旋弹簧，末端以螺丝锁进拨片正面。弹簧随击退位移（pose.recoil）压缩/回弹。
      const k = ch / 28
      const spineX = -(cw / 2 + 16 * k)
      const yTop = -ch / 2 - 4 * k
      const yBot = ch / 2 + 34 * k
      const armEndX = cw * 0.18
      const armYs = [-ch * 0.32, ch * 0.22]
      const rec = Math.max(-3.75, Math.min(7.5, pose.recoil || 0))
      const u = rec / 7.5
      const springR = 6 * k
      ctx.lineCap = 'round'
      // 贴墙法兰（F 底端入墙锚点）
      ctx.fillStyle = '#080a0e'
      ctx.beginPath(); ctx.ellipse(spineX, yBot, 8.2 * k, 3.6 * k, 0, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = 'rgba(150,165,185,0.35)'
      ctx.beginPath(); ctx.ellipse(spineX, yBot - 0.8 * k, 3.2 * k, 1.3 * k, 0, 0, Math.PI * 2); ctx.fill()
      // 竖脊
      ctx.strokeStyle = '#0f1319'
      ctx.lineWidth = 6.0 * k
      ctx.beginPath(); ctx.moveTo(spineX, yTop); ctx.lineTo(spineX, yBot); ctx.stroke()
      ctx.strokeStyle = 'rgba(150,165,185,0.32)'
      ctx.lineWidth = 1.3 * k
      ctx.beginPath(); ctx.moveTo(spineX - 1.2 * k, yTop + 2 * k); ctx.lineTo(spineX - 1.2 * k, yBot - 3 * k); ctx.stroke()
      // 两道横臂 + 螺旋弹簧
      const springX0 = spineX + 4 * k
      const springLen0 = Math.min(15 * k, (armEndX - spineX) * 0.4)
      const springLen = springLen0 * (1 - 0.36 * u)
      const bulge = 1 + 0.16 * Math.max(0, u)
      for (const ay of armYs) {
        ctx.strokeStyle = '#12161d'
        ctx.lineWidth = 4.6 * k
        ctx.beginPath(); ctx.moveTo(spineX, ay); ctx.lineTo(armEndX, ay); ctx.stroke()
        ctx.strokeStyle = '#93a0b0'
        ctx.lineWidth = 1.45 * k
        ctx.beginPath()
        const seg = 36, loops = 3.2
        for (let q = 0; q <= seg; q++) {
          const t = q / seg
          const px = springX0 + t * springLen
          const py = ay + Math.sin(t * Math.PI * 2 * loops) * springR * bulge
          if (q === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py)
        }
        ctx.stroke()
      }
      // 钢琴片本体：未撞＝不发光的玉瓷玻璃，撞后＝配色发光玻璃
      ctx.beginPath()
      const rr2 = Math.min(9 * k, cw / 2, ch / 2)
      ctx.roundRect(-cw / 2, -ch / 2, cw, ch, rr2)
      if (lit > 0.02) {
        const g = ctx.createLinearGradient(0, -ch / 2, 0, ch / 2)
        const c1 = this._mixHex(color, '#ffffff', 0.3)
        g.addColorStop(0, this._hexA(this._mixHex(color, '#ffffff', 0.62), 0.92))
        g.addColorStop(0.5, this._hexA(c1, 0.9 + 0.1 * lit))
        g.addColorStop(1, this._hexA(this._mixHex(color, '#ffffff', 0.55), 0.9))
        ctx.fillStyle = g
        ctx.shadowColor = this._hexA(this._mixHex(color, '#ffffff', 0.3), 0.55 + 0.35 * flash)
        ctx.shadowBlur = 26 + 26 * flash
        ctx.fill()
        ctx.shadowBlur = 0
      } else {
        const g = ctx.createLinearGradient(0, -ch / 2, 0, ch / 2)
        g.addColorStop(0, 'rgba(236,244,240,0.62)')
        g.addColorStop(0.5, 'rgba(214,228,222,0.52)')
        g.addColorStop(1, 'rgba(190,210,202,0.6)')
        ctx.fillStyle = g
        ctx.fill()
      }
      ctx.strokeStyle = lit > 0.02 ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.7)'
      ctx.lineWidth = Math.max(1, 1.4 * k)
      ctx.stroke()
      // 玉瓷高光斜带
      ctx.save()
      ctx.clip()
      const hl = ctx.createLinearGradient(-cw / 2, -ch / 2, cw / 2, ch / 2)
      hl.addColorStop(0, 'rgba(255,255,255,0)')
      hl.addColorStop(0.38, 'rgba(255,255,255,0)')
      hl.addColorStop(0.46, 'rgba(255,255,255,0.5)')
      hl.addColorStop(0.56, 'rgba(255,255,255,0)')
      hl.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = hl
      ctx.fillRect(-cw / 2, -ch / 2, cw, ch)
      ctx.restore()
      // 螺丝接口：横臂末端两颗内六角金属螺丝（压在拨片正面，锁紧拨片）
      for (const ay of armYs) {
        // 深色垫圈 + 亮钢螺丝头 + 内六角孔
        ctx.fillStyle = '#0d1015'
        ctx.beginPath(); ctx.arc(armEndX, ay, 5.2 * k, 0, Math.PI * 2); ctx.fill()
        const sg = ctx.createRadialGradient(armEndX - 1.4 * k, ay - 1.4 * k, 0.3 * k, armEndX, ay, 4.4 * k)
        sg.addColorStop(0, '#f2f6fb'); sg.addColorStop(0.55, '#9fa9b6'); sg.addColorStop(1, '#4c545e')
        ctx.fillStyle = sg
        ctx.beginPath(); ctx.arc(armEndX, ay, 4.0 * k, 0, Math.PI * 2); ctx.fill()
        ctx.fillStyle = '#14181e'
        ctx.beginPath(); ctx.arc(armEndX, ay, 1.9 * k, 0, Math.PI * 2); ctx.fill()
      }
      ctx.restore()
      this._drawFrostChars(n, i, color, { isLand: true, cw, ch }, 0, text, ms, sx, sy)
    })
    this._drawFrostSparks(sim, ms, st, sim.geoms)
    const lastHit = sim.hits.length ? sim.hits[sim.hits.length - 1] : null
    const ballPulse = lastHit ? Math.exp(-Math.max(ms - lastHit.tMs, 0) / 150) : 0
    this._drawFrostBubbles(ms)
    this._drawMarbleBall(st, ms, cfg, ballPulse)
    this._drawFrostBallRing(st, ms, cfg, ballPulse)
    this._drawFrostLeaves(ms)
  }

  /** v3.17 纯音乐模式（不渲染歌词）：霜玻璃墙 + 漂浮气泡 + 枫叶氛围层，无拨片无弹珠。 */
  _drawFrostAmbient(ms) {
    this._drawFrostWall(0, 0)
    // 柔和的呼吸冷光，随时间缓慢明暗（让纯音乐画面不显得静止）
    const ctx = this.ctx
    const pulse = 0.5 + 0.5 * Math.sin(ms * 0.0012)
    const g = ctx.createRadialGradient(W * 0.5, H * 0.42, 40, W * 0.5, H * 0.42, H * 0.62)
    g.addColorStop(0, `rgba(190,224,255,${0.10 + 0.10 * pulse})`)
    g.addColorStop(1, 'rgba(190,224,255,0)')
    ctx.save()
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
    ctx.restore()
    this._drawFrostBubbles(ms)
    this._drawFrostLeaves(ms)
  }

  /** 前景橙色枫叶：成列从上方飘落，越往下越淡（参考视频里的秋叶雨）。 */
  _drawFrostLeaves(ms) {
    const ctx = this.ctx
    const COLS = 7
    const PER = 5
    const speedMul = this.config?.particles?.speed ?? 1
    ctx.save()
    for (let c = 0; c < COLS; c++) {
      const baseX = (c + 0.5) * (W / COLS) + (this._prand(c * 13 + 1) - 0.5) * 76
      for (let k = 0; k < PER; k++) {
        const id = c * 31 + k * 7
        const off = this._prand(id + 2)
        const sp = (60 + this._prand(id + 3) * 54) * speedMul
        const span = H + 260
        const y = ((ms * 0.001 * sp + off * span) % span) - 130
        const fall = 1 - y / H
        const alpha = Math.max(0, Math.min(1, fall * 1.55 + 0.12)) * (0.72 + this._prand(id + 4) * 0.28)
        if (alpha <= 0.03) continue
        const x = baseX + Math.sin(ms * 0.0011 + k * 1.3 + c) * 20 + (this._prand(id + 5) - 0.5) * 36
        const rot = Math.sin(ms * 0.0013 + k * 0.8 + c * 2.1) * 0.75 + (this._prand(id + 6) - 0.5) * 0.8
        const size = 24 + this._prand(id + 7) * 14
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(rot)
        ctx.globalAlpha = alpha
        ctx.shadowColor = 'rgba(255,120,40,0.35)'
        ctx.shadowBlur = 8
        const grad = ctx.createLinearGradient(-size / 2, -size / 2, size / 2, size / 2)
        grad.addColorStop(0, '#ffb347')
        grad.addColorStop(0.55, '#f07a26')
        grad.addColorStop(1, '#c9401a')
        ctx.fillStyle = grad
        this._mapleLeafPath(ctx, size)
        ctx.fill()
        ctx.shadowBlur = 0
        // 叶脉
        ctx.strokeStyle = 'rgba(120,40,10,0.4)'
        ctx.lineWidth = Math.max(1, size * 0.045)
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(0, size * 0.56); ctx.lineTo(0, -size * 0.42)
        ctx.moveTo(0, size * 0.1); ctx.lineTo(-size * 0.3, -size * 0.05)
        ctx.moveTo(0, size * 0.1); ctx.lineTo(size * 0.3, -size * 0.05)
        ctx.stroke()
        ctx.restore()
      }
    }
    ctx.restore()
  }

  /** 五裂枫叶轮廓，s 为叶宽。 */
  _mapleLeafPath(ctx, s) {
    ctx.beginPath()
    ctx.moveTo(0, 0.58 * s)
    ctx.lineTo(0, 0.36 * s)
    ctx.lineTo(-0.22 * s, 0.42 * s)
    ctx.lineTo(-0.16 * s, 0.22 * s)
    ctx.lineTo(-0.42 * s, 0.24 * s)
    ctx.lineTo(-0.3 * s, 0.02 * s)
    ctx.lineTo(-0.56 * s, -0.08 * s)
    ctx.lineTo(-0.28 * s, -0.2 * s)
    ctx.lineTo(-0.34 * s, -0.46 * s)
    ctx.lineTo(-0.12 * s, -0.32 * s)
    ctx.lineTo(0, -0.62 * s)
    ctx.lineTo(0.12 * s, -0.32 * s)
    ctx.lineTo(0.34 * s, -0.46 * s)
    ctx.lineTo(0.28 * s, -0.2 * s)
    ctx.lineTo(0.56 * s, -0.08 * s)
    ctx.lineTo(0.3 * s, 0.02 * s)
    ctx.lineTo(0.42 * s, 0.24 * s)
    ctx.lineTo(0.16 * s, 0.22 * s)
    ctx.lineTo(0.22 * s, 0.42 * s)
    ctx.lineTo(0, 0.36 * s)
    ctx.closePath()
  }

  /**
   * 玻璃折射版命中特效（约 680ms 生命周期）：
   * - 回摆残影：被打拨片朝摆动方向拖出两道玻璃轮廓重影（前 320ms）；
   * - 细裂：从物理接触点以确定性折线向四周扩展 9 道裂纹 + 两道弧形裂环，深色折射边垫底再叠白亮丝；
   * - 折射波纹：接触点向外的扩散细环 + 中心闪光。
   */
  _drawGlassHitFx(hits, ms, st, geoms) {
    if (!hits?.length) return
    const ctx = this.ctx
    const LIFE = 680
    for (let k = hits.length - 1; k >= 0; k--) {
      const h = hits[k]
      const age = ms - h.tMs
      if (age < 0) continue
      if (age > LIFE) break // 命中按时间升序，更早的只会更旧
      const pose = st.paddles[h.index]
      const g = geoms[h.index]
      if (!pose || !g) continue
      const sx = pose.x - st.camX
      const sy = pose.y - st.camY
      if (sx < -280 || sx > W + 280 || sy < -280 || sy > H + 280) continue
      const { cw, ch } = g
      const t = age / LIFE
      const fade = Math.pow(1 - t, 1.5)
      const grow = 1 - Math.pow(1 - Math.min(1, age / 120), 2)

      // 接触点 → 拨片本地坐标
      const dx = h.x - pose.x
      const dy = h.y - pose.y
      const c = Math.cos(-pose.angle)
      const s = Math.sin(-pose.angle)
      const lx = Math.max(-cw / 2 + 12, Math.min(cw / 2 - 12, dx * c - dy * s))
      const ly = Math.max(-ch / 2 + 12, Math.min(ch / 2 - 12, dx * s + dy * c))

      ctx.save()
      ctx.translate(sx, sy)
      ctx.rotate(pose.angle)

      // 1) 回摆玻璃残影（朝角冲量方向拖影）；按字落片模式拨片固定不摆，不画残影
      const ghost = h.fixed ? 0 : Math.max(0, 1 - age / 320)
      if (ghost > 0) {
        const dir = h.omega ? Math.sign(h.omega) : 1
        for (let gi = 1; gi <= 2; gi++) {
          ctx.save()
          ctx.rotate(dir * 0.07 * gi * Math.min(1, age / 90))
          ctx.scale(1 + 0.012 * gi, 1 + 0.012 * gi)
          ctx.strokeStyle = `rgba(255,255,255,${(0.26 * ghost * (gi === 1 ? 1 : 0.55)).toFixed(3)})`
          ctx.lineWidth = gi === 1 ? 2.4 : 1.6
          roundRect(ctx, -cw / 2, -ch / 2, cw, ch, 14)
          ctx.stroke()
          ctx.restore()
        }
      }

      // 2) 拨片表面裂纹 + 波纹：裁剪在圆角玻璃片内
      ctx.save()
      roundRect(ctx, -cw / 2 + 2, -ch / 2 + 2, cw - 4, ch - 4, 13)
      ctx.clip()

      // 中心闪光
      const flashA = Math.max(0, 1 - age / 260)
      if (flashA > 0) {
        const fr = 16 + 34 * grow
        const fg = ctx.createRadialGradient(lx, ly, 0, lx, ly, fr)
        fg.addColorStop(0, `rgba(255,255,255,${(0.95 * flashA).toFixed(3)})`)
        fg.addColorStop(0.4, `rgba(245,235,255,${(0.45 * flashA).toFixed(3)})`)
        fg.addColorStop(1, 'rgba(255,255,255,0)')
        ctx.fillStyle = fg
        ctx.beginPath(); ctx.arc(lx, ly, fr, 0, Math.PI * 2); ctx.fill()
      }

      // 折射波纹细环
      const ripple = Math.min(1, age / 420)
      if (ripple < 1) {
        ctx.strokeStyle = `rgba(255,255,255,${(0.5 * (1 - ripple)).toFixed(3)})`
        ctx.lineWidth = 1.8
        ctx.beginPath()
        ctx.arc(lx, ly, 10 + 56 * (1 - Math.pow(1 - ripple, 2)), 0, Math.PI * 2)
        ctx.stroke()
      }

      // 裂纹折线：确定性伪随机
      const seed = (h.index * 7919 + Math.round(h.tMs) * 31) >>> 0
      const rnd = (n) => {
        const x = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453
        return x - Math.floor(x)
      }
      const Rmax = (Math.max(cw, ch) * 0.62 + 26) * grow
      const rays = []
      const N = 9
      for (let r = 0; r < N; r++) {
        const ang = (r / N) * Math.PI * 2 + (rnd(r) - 0.5) * 0.5
        const len = Rmax * (0.58 + 0.62 * rnd(r + 20)) * (r % 3 === 0 ? 1.15 : 1)
        const segs = 4
        const pts = [[lx, ly]]
        let px = lx, py = ly
        for (let si = 1; si <= segs; si++) {
          const step = (len / segs) * (si / segs) // 越往外每段越短——和现实裂纹一样先疏后密
          const zig = (rnd(r * 11 + si) - 0.5) * 13
          const nx = px + Math.cos(ang) * step - Math.sin(ang) * zig
          const ny = py + Math.sin(ang) * step + Math.cos(ang) * zig
          pts.push([nx, ny])
          px = nx; py = ny
        }
        rays.push(pts)
      }
      // 弧形裂环
      const arcs = [
        { rr: Rmax * 0.3, a0: rnd(40) * Math.PI * 2, span: 1.1 + rnd(41) * 0.5 },
        { rr: Rmax * 0.46, a0: rnd(42) * Math.PI * 2, span: 0.7 + rnd(43) * 0.5 },
      ]
      // 两遍描边：深色折射边垫底 → 白亮裂丝在上
      const passes = [
        { color: `rgba(30,22,52,${(0.42 * fade).toFixed(3)})`, lw: 3.4, ox: 1.2, oy: 1.2 },
        { color: `rgba(255,255,255,${(0.86 * fade).toFixed(3)})`, lw: 1.4, ox: 0, oy: 0 },
      ]
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      for (const p of passes) {
        ctx.strokeStyle = p.color
        ctx.lineWidth = p.lw
        for (const pts of rays) {
          ctx.beginPath()
          pts.forEach(([x, y], i) => (i ? ctx.lineTo(x + p.ox, y + p.oy) : ctx.moveTo(x + p.ox, y + p.oy)))
          ctx.stroke()
        }
        for (const a of arcs) {
          ctx.beginPath()
          ctx.arc(lx + p.ox, ly + p.oy, a.rr, a.a0, a.a0 + a.span)
          ctx.stroke()
        }
      }
      ctx.restore() // 结束裁剪
      ctx.restore()
    }
  }

  /** 拨片上的歌词文字与命中泛光环（2D / 玻璃折射两版共用，调用前 ctx 已平移到拨片原点并旋转）。 */
  _drawMarbleLabel(n, color, { isLand, cw, ch }, hit, text) {
    const ctx = this.ctx
    if (text.scatter !== false && n.text) {
      const chs = Array.from(n.text.replace(/\s/g, ''))
      ctx.fillStyle = text.color || '#ffffff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.shadowColor = 'rgba(18,12,40,0.55)'
      ctx.shadowBlur = 8
      ctx.shadowOffsetY = 1.5
      const font = (fs) => `${Math.round(fs)}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
      if (isLand) {
        const shown = chs.slice(0, 4)
        const fs = Math.min((text.size || 44) * 0.8, ch / 1.15, cw / (shown.length * 1.05))
        ctx.font = font(fs)
        const str = shown.join('')
        if (text.stroke) { ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = Math.max(3, fs * 0.09); ctx.strokeText(str, 0, 0) }
        ctx.fillText(str, 0, 0)
      } else {
        const shown = chs.slice(0, 3)
        const fs = Math.min((text.size || 44) * 0.86, cw * 0.6)
        ctx.font = font(fs)
        shown.forEach((c, k) => {
          const ty = (k - (shown.length - 1) / 2) * fs * 1.1
          if (text.stroke) { ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = Math.max(3, fs * 0.09); ctx.strokeText(c, 0, ty) }
          ctx.fillText(c, 0, ty)
        })
      }
      ctx.shadowColor = 'transparent'
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
    }
    if (hit > 0.2) {
      ctx.save()
      ctx.strokeStyle = `rgba(255,255,255,${(0.65 * hit).toFixed(3)})`
      ctx.lineWidth = 2.5
      ctx.shadowColor = this._mixWhite(color, 0.5)
      ctx.shadowBlur = 26 * hit
      roundRect(ctx, -cw / 2 - 5, -ch / 2 - 5, cw + 10, ch + 10, 18)
      ctx.stroke()
      ctx.restore()
    }
  }

  /** 命中火花：最近一次命中在接触点处放出一圈闪光 + 6 道星芒，约 320ms 衰减完。 */
  _drawHitSparkles(hits, ms, camX, camY) {
    if (!hits?.length) return
    const ctx = this.ctx
    const LIFE = 320
    for (let k = hits.length - 1; k >= 0; k--) {
      const h = hits[k]
      const age = ms - h.tMs
      if (age < 0) continue
      if (age > LIFE) break // 事件按时间升序，更早的只会更旧
      const t = age / LIFE
      const fade = 1 - t
      const ease = 1 - Math.pow(1 - t, 3)
      const px = h.x - camX
      const py = h.y - camY
      if (px < -120 || px > W + 120 || py < -120 || py > H + 120) continue
      ctx.save()
      // 中心闪光
      const glowR = 14 + 44 * ease
      const gr = ctx.createRadialGradient(px, py, 0, px, py, glowR)
      gr.addColorStop(0, `rgba(255,255,255,${(0.95 * fade).toFixed(3)})`)
      gr.addColorStop(0.35, `rgba(255,240,252,${(0.5 * fade).toFixed(3)})`)
      gr.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = gr
      ctx.beginPath(); ctx.arc(px, py, glowR, 0, Math.PI * 2); ctx.fill()
      // 扩散细环
      ctx.strokeStyle = `rgba(255,255,255,${(0.7 * fade).toFixed(3)})`
      ctx.lineWidth = 2
      ctx.beginPath(); ctx.arc(px, py, 10 + 58 * ease, 0, Math.PI * 2); ctx.stroke()
      // 放射星芒
      ctx.strokeStyle = `rgba(255,255,255,${(0.78 * fade).toFixed(3)})`
      ctx.lineWidth = 2.2
      ctx.lineCap = 'round'
      const base = (h.index * 0.7) % (Math.PI * 2)
      for (let s = 0; s < 6; s++) {
        const ang = base + (s / 6) * Math.PI * 2
        const r0 = 10 + 30 * ease
        const r1 = 22 + 56 * ease
        ctx.beginPath()
        ctx.moveTo(px + Math.cos(ang) * r0, py + Math.sin(ang) * r0)
        ctx.lineTo(px + Math.cos(ang) * r1, py + Math.sin(ang) * r1)
        ctx.stroke()
      }
      ctx.restore()
    }
  }

  /** 无限墙玻璃分格与枝影，按相机偏移平铺覆盖整屏。 */
  _drawMarbleWall(camX, camY) {
    const ctx = this.ctx
    ctx.save()
    // 玻璃分格细线
    ctx.strokeStyle = 'rgba(255,255,255,0.06)'
    ctx.lineWidth = 2
    const gw = W / 3
    const gh = H / 3
    const x0 = Math.floor(camX / gw) * gw
    const y0 = Math.floor(camY / gh) * gh
    for (let x = x0 - gw; x <= x0 + W + gw; x += gw) {
      const sx = x - camX
      ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, H); ctx.stroke()
    }
    for (let y = y0 - gh; y <= y0 + H + gh; y += gh) {
      const sy = y - camY
      ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(W, sy); ctx.stroke()
    }
    // 枝影：世界空间确定性分叉枝干，随相机平移（轻微视差）
    ctx.lineCap = 'round'
    const trees = 4
    for (let k = 0; k < trees; k++) {
      const baseX = (k + 0.5) * (W / trees) + (this._prand(k + 21) - 0.5) * 160
      const topY = -120 - this._prand(k + 22) * 260
      this._branchSeg(baseX - camX * 0.35, topY - camY * 0.35, Math.PI / 2 + (this._prand(k + 23) - 0.5) * 0.5, 300, 4, k)
    }
    ctx.restore()
  }

  /** 递归分叉枝干：确定性伪随机分叉角，depth 控制粗细与递归层数。 */
  _branchSeg(x, y, angle, len, depth, seed) {
    if (depth <= 0 || len < 36) return
    const ctx = this.ctx
    const nx = x + Math.cos(angle) * len
    const ny = y + Math.sin(angle) * len
    ctx.strokeStyle = `rgba(226,220,240,${(0.15 * depth / 4).toFixed(3)})`
    ctx.lineWidth = depth * 2.6
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(nx, ny); ctx.stroke()
    const j1 = this._prand(seed * 31 + depth * 7)
    const j2 = this._prand(seed * 17 + depth * 11)
    this._branchSeg(nx, ny, angle + 0.32 + j1 * 0.18, len * 0.72, depth - 1, seed)
    this._branchSeg(nx, ny, angle - 0.32 - j2 * 0.18, len * 0.7, depth - 1, seed)
  }

  /** 颜色向白色混合 t，得到更明亮的 pastel。 */
  _mixWhite(hex, t) {
    const m = String(hex).replace('#', '')
    const f = (v) => Math.round(v + (255 - v) * t)
    return `rgb(${f(parseInt(m.slice(0, 2), 16))},${f(parseInt(m.slice(2, 4), 16))},${f(parseInt(m.slice(4, 6), 16))})`
  }

  /** 颜色向白色混合 t 后带 alpha，返回 rgba()。 */
  _mixWhiteA(hex, t, alpha) {
    const m = String(hex).replace('#', '')
    const f = (i) => Math.round(parseInt(m.slice(i, i + 2), 16) + (255 - parseInt(m.slice(i, i + 2), 16)) * t)
    return `rgba(${f(0)},${f(2)},${f(4)},${alpha})`
  }

  /** 两个 hex 颜色按 t 混合，返回 hex（供渐变节点使用）。 */
  _mixHex(a, b, t) {
    const pa = String(a).replace('#', '')
    const pb = String(b).replace('#', '')
    const ch = (i) => Math.round(parseInt(pa.slice(i, i + 2), 16) * (1 - t) + parseInt(pb.slice(i, i + 2), 16) * t)
    const h = (v) => v.toString(16).padStart(2, '0')
    return `#${h(ch(0))}${h(ch(2))}${h(ch(4))}`
  }

  /**
   * 玻璃瓷拨片：半透明瓷胎 + 釉面高光 + 菲涅尔亮边 + 底部透光聚光。
   * 纯 Canvas 2D 分层合成（不依赖 WebGL），在预览与逐帧导出中保持一致。
   * @param {boolean} [glow] 命中瞬间加强外发光
   * @param {boolean} [rich] 是否绘制柔影/外发光（歌词拨片用完整效果，背景装饰片用轻量效果省 GPU）
   */
  _drawMarbleCard(x, y, w, h, color, alpha, glow = false, rich = true) {
    const ctx = this.ctx
    const r = Math.max(4, Math.min(16, h / 2 - 1, w / 2 - 1))
    const cx = x + w / 2
    const cy = y + h / 2
    const m = Math.max(w, h)

    // 1) 贴墙柔影：玻璃片离墙悬浮的厚度感
    if (rich) {
      ctx.save()
      ctx.globalAlpha = 0.34 * alpha
      ctx.fillStyle = 'rgba(10,8,26,1)'
      ctx.shadowColor = 'rgba(10,8,26,0.95)'
      ctx.shadowBlur = 20
      ctx.shadowOffsetY = 12
      roundRect(ctx, x + 4, y + 5, w - 8, h - 8, r)
      ctx.fill()
      ctx.restore()
    }

    // 2) 半透明瓷胎：顶部奶白高光 → 彩色玻璃体 → 底部沉色（透出背景）
    roundRect(ctx, x, y, w, h, r)
    ctx.save()
    ctx.clip()
    const a = Math.min(1, alpha)
    const body = ctx.createLinearGradient(x + w * 0.15, y, x + w * 0.35, y + h)
    body.addColorStop(0, this._mixWhiteA(color, 0.34, 0.92 * a))
    body.addColorStop(0.38, this._hexA(color, 0.78 * a))
    body.addColorStop(0.8, this._hexA(this._mixHex(color, '#4a3a85', 0.3), 0.8 * a))
    body.addColorStop(1, this._hexA(this._mixHex(color, '#3a2f6b', 0.5), 0.86 * a))
    ctx.fillStyle = body
    ctx.fillRect(x, y, w, h)

    // 3) 底部透光聚光：光穿过玻璃在底缘堆出的亮带（caustic）
    const caustic = ctx.createRadialGradient(cx, y + h * 1.05, 1, cx, y + h * 0.92, m * 0.66)
    caustic.addColorStop(0, this._mixWhiteA(color, 0.72, 0.6 * a))
    caustic.addColorStop(0.42, this._mixWhiteA(color, 0.35, 0.22 * a))
    caustic.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = caustic
    ctx.fillRect(x, y, w, h)

    // 4) 左上釉面柔光
    const sheen = ctx.createRadialGradient(x + w * 0.26, y + h * 0.16, 1, x + w * 0.26, y + h * 0.16, m * 0.58)
    sheen.addColorStop(0, 'rgba(255,255,255,0.36)')
    sheen.addColorStop(0.45, 'rgba(255,255,255,0.08)')
    sheen.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = sheen
    ctx.fillRect(x, y, w, h)

    // 5) 斜向折射光带 + 一道锐利细反光（玻璃内部的通透感）
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(-0.52)
    const band = ctx.createLinearGradient(-w * 0.34, 0, -w * 0.02, 0)
    band.addColorStop(0, 'rgba(255,255,255,0)')
    band.addColorStop(0.55, 'rgba(255,255,255,0.16)')
    band.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = band
    ctx.fillRect(-w * 0.4, -m, w * 0.34, m * 2)
    ctx.fillStyle = 'rgba(255,255,255,0.3)'
    ctx.fillRect(-w * 0.06, -m, Math.max(1.6, w * 0.032), m * 2)
    ctx.restore()

    // 6) 底缘内阴影：瓷胎厚度与体积
    const shade = ctx.createLinearGradient(0, y + h * 0.72, 0, y + h)
    shade.addColorStop(0, 'rgba(18,12,46,0)')
    shade.addColorStop(1, 'rgba(18,12,46,0.24)')
    ctx.fillStyle = shade
    ctx.fillRect(x, y, w, h)
    ctx.restore()

    // 7) 菲涅尔釉边：外发光 + 渐变亮边
    ctx.save()
    if (rich) {
      ctx.shadowColor = this._mixWhiteA(color, 0.45, glow ? 0.95 : 0.75)
      ctx.shadowBlur = glow ? 24 : 11
    }
    const rim = ctx.createLinearGradient(x, y, x + w, y + h)
    rim.addColorStop(0, 'rgba(255,255,255,0.95)')
    rim.addColorStop(0.32, 'rgba(255,255,255,0.42)')
    rim.addColorStop(0.64, this._mixWhiteA(color, 0.78, 0.9))
    rim.addColorStop(1, 'rgba(255,255,255,0.58)')
    ctx.strokeStyle = rim
    ctx.lineWidth = 2.4
    roundRect(ctx, x + 1.2, y + 1.2, w - 2.4, h - 2.4, r)
    ctx.stroke()
    ctx.restore()

    // 8) 内圈倒角细线：瓷釉边缘的内折射
    ctx.strokeStyle = 'rgba(255,255,255,0.2)'
    ctx.lineWidth = 1
    roundRect(ctx, x + 4.5, y + 4.5, w - 9, h - 9, Math.max(r - 4, 2))
    ctx.stroke()

    // 9) 釉面高光：顶部宽亮条 + 左上角高光点（瓷器釉面镜面反射）
    const hlW = w * 0.58
    const hlH = Math.max(2.5, Math.min(5.5, h * 0.09))
    const topHl = ctx.createLinearGradient(x + w * 0.1, 0, x + w * 0.1 + hlW, 0)
    topHl.addColorStop(0, 'rgba(255,255,255,0.85)')
    topHl.addColorStop(0.6, 'rgba(255,255,255,0.55)')
    topHl.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = topHl
    roundRect(ctx, x + w * 0.1, y + Math.max(3, hlH * 0.75), hlW, hlH, hlH / 2)
    ctx.fill()
    const dotR = Math.max(3, Math.min(w, h) * 0.1)
    const dot = ctx.createRadialGradient(x + w * 0.17, y + h * 0.3, 0, x + w * 0.17, y + h * 0.3, dotR * 2.2)
    dot.addColorStop(0, 'rgba(255,255,255,0.92)')
    dot.addColorStop(0.4, 'rgba(255,255,255,0.35)')
    dot.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = dot
    ctx.beginPath()
    ctx.arc(x + w * 0.17, y + h * 0.3, dotR * 2.2, 0, Math.PI * 2)
    ctx.fill()
  }

  /** 背景散布空拨片：按世界网格确定性平铺，作为满墙氛围层。 */
  _drawMarbleBackdrop(camX, camY, colors, nodes = []) {
    const ctx = this.ctx
    const cellW = 360
    const cellH = 330
    const x0 = Math.floor((camX - 160) / cellW)
    const x1 = Math.floor((camX + W + 160) / cellW)
    const y0 = Math.floor((camY - 160) / cellH)
    const y1 = Math.floor((camY + H + 160) / cellH)
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const r = this._prand(cx * 733 + cy * 131)
        if (r < 0.34) continue
        const wx = cx * cellW + this._prand(cx * 51 + cy * 97) * cellW
        const wy = cy * cellH + this._prand(cx * 29 + cy * 61) * cellH
        // 避开主拨片位置，避免背景空卡与歌词卡片叠放
        if (nodes.some((n) => Math.hypot(n.wx - wx, n.wy - wy) < 170)) continue
        const sx = wx - camX
        const sy = wy - camY
        if (sy < -180 || sy > H + 180 || sx < -180 || sx > W + 180) continue
        const color = colors[Math.floor(r * 100) % colors.length]
        const isLand = this._prand(cx * 17 + cy * 31) > 0.45
        const jitter = this._prand(cx * 11 + cy * 23)
        const cw = isLand ? 92 + 26 * jitter : 52 + 12 * jitter
        const ch = isLand ? 52 + 18 * jitter : 100 + 30 * jitter
        const tilt = (this._prand(cx * 13 + cy * 7) - 0.5) * 0.5
        const alpha = 0.56 + 0.14 * this._prand(cx * 3 + cy * 5)
        ctx.save()
        ctx.translate(sx, sy)
        ctx.rotate(tilt)
        this._drawMarbleCard(-cw / 2, -ch / 2, cw, ch, color, alpha, false, false)
        ctx.restore()
      }
    }
  }

  /** 弹珠本体：世界坐标定位的虹彩玻璃球，命中时轻微脉冲放大。 */
  _drawMarbleBall(st, ms, cfg, pulse = 0) {
    const ctx = this.ctx
    const r = ((cfg.ball?.size || 200) / 2) * 0.62
    const sx = st.bx - st.camX
    const sy = st.by - st.camY
    const breathe = 1 + 0.04 * Math.sin(ms / 500) + 0.08 * pulse
    const R = r * breathe

    ctx.save()
    // 球下投影：贴在墙面上的一小片柔影
    const shadow = ctx.createRadialGradient(sx + R * 0.28, sy + R * 0.42, R * 0.1, sx + R * 0.28, sy + R * 0.42, R * 1.05)
    shadow.addColorStop(0, 'rgba(12,8,30,0.34)')
    shadow.addColorStop(1, 'rgba(12,8,30,0)')
    ctx.fillStyle = shadow
    ctx.beginPath(); ctx.arc(sx + R * 0.28, sy + R * 0.42, R * 1.05, 0, Math.PI * 2); ctx.fill()

    // 球体（玻璃）：通透底 + 底部折射聚光
    const g = ctx.createRadialGradient(sx - R * 0.3, sy - R * 0.34, R * 0.08, sx, sy, R)
    g.addColorStop(0, 'rgba(255,255,255,0.42)')
    g.addColorStop(0.36, 'rgba(247,198,221,0.16)')
    g.addColorStop(0.68, 'rgba(198,220,247,0.15)')
    g.addColorStop(0.9, 'rgba(170,150,230,0.28)')
    g.addColorStop(1, 'rgba(255,255,255,0.42)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.arc(sx, sy, R, 0, Math.PI * 2); ctx.fill()

    // 底部月牙透光
    const caustic = ctx.createRadialGradient(sx + R * 0.12, sy + R * 0.72, 1, sx + R * 0.12, sy + R * 0.68, R * 0.62)
    caustic.addColorStop(0, 'rgba(255,255,255,0.5)')
    caustic.addColorStop(0.5, 'rgba(247,214,255,0.16)')
    caustic.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = caustic
    ctx.beginPath(); ctx.arc(sx, sy, R, 0, Math.PI * 2); ctx.fill()

    // 虹彩边缘环
    const rim = ctx.createLinearGradient(sx - R, sy - R, sx + R, sy + R)
    rim.addColorStop(0, 'rgba(247,158,199,0.9)')
    rim.addColorStop(0.5, 'rgba(158,200,247,0.9)')
    rim.addColorStop(1, 'rgba(200,168,247,0.9)')
    ctx.strokeStyle = rim
    ctx.lineWidth = 3
    ctx.shadowColor = 'rgba(230,190,255,0.6)'
    ctx.shadowBlur = 12 + 16 * pulse
    ctx.beginPath(); ctx.arc(sx, sy, R, 0, Math.PI * 2); ctx.stroke()
    ctx.shadowBlur = 0

    // 左上主高光
    ctx.save()
    ctx.translate(sx - R * 0.34, sy - R * 0.38)
    ctx.rotate(-0.5)
    ctx.fillStyle = 'rgba(255,255,255,0.78)'
    ctx.beginPath(); ctx.ellipse(0, 0, R * 0.25, R * 0.115, 0, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
    // 右下小反光点
    ctx.fillStyle = 'rgba(255,255,255,0.5)'
    ctx.beginPath(); ctx.arc(sx + R * 0.36, sy + R * 0.36, R * 0.075, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }

  // ---------- 风铃挂卡模板（wind） ----------

  /** 弧形挂杆在归一化位置 x(0..1) 处的 y 坐标：中部略下垂。 */
  _rodY(xN) {
    const y0 = H * 0.24
    const drop = H * 0.035
    return y0 + drop * (1 - Math.pow(2 * xN - 1, 2))
  }

  _drawWind(ms, palette, lines, idx) {
    const ctx = this.ctx
    const cfg = this.config || {}
    const card = cfg.card || {}
    const text = cfg.text || {}
    const colors = palette.cardColors.concat(['#c6f7e3', '#f7c6dd', '#b7d6f5'])

    const line = idx >= 0 ? lines[idx] : null
    const chars = line ? Array.from(line.text.replace(/\s/g, '')) : []

    // 弧形挂杆
    this._drawHangerRod(ms)

    // 主排：弧杆悬挂的歌词卡
    const mainN = Math.min(Math.max(chars.length, 5), 8)
    this._drawMainHangCards(ms, chars, mainN, colors, card, text)

    // 上缘横排装饰卡
    this._drawTopRowCards(ms, colors, card)

    // 环绕散卡群（绕球 + 下半部）+ 游离单字
    this._drawLooseCards(ms, colors, card, text, chars)

    // 中部虹彩气泡球
    if (cfg.ball?.enabled !== false) this._drawBubbleBall(ms)

    // 顶部垂挂橙黄叶簇（前景层）
    this._drawLeafClusters(ms)
  }

  /** 主排：沿弧杆悬挂的竖长歌词卡，带吊杆、顶珠、底珠与摇摆。 */
  _drawMainHangCards(ms, chars, n, colors, card, text) {
    const ctx = this.ctx
    const swingBase = (card.swing ?? 5) * Math.PI / 180
    const scatter = text.scatter !== false
    for (let i = 0; i < n; i++) {
      const xN = n === 1 ? 0.5 : 0.13 + 0.74 * (i / (n - 1))
      const hx = xN * W
      const hy = this._rodY(xN)
      const phase = i * 0.7
      const swing = swingBase * Math.sin(ms / 600 + phase)
      const tilt = (this._prand(i + 31) - 0.5) * 0.18
      const floatY = 10 * Math.sin(ms / 800 + i * 1.1)

      const len = 50 + 26 * this._prand(i + 1)
      const cw = 68 + 20 * this._prand(i + 9)
      const ch = 150 + 70 * this._prand(i + 3)
      const topY = hy + len + floatY
      const color = colors[i % colors.length]

      ctx.save()
      // 吊杆 + 挂点黑珠
      ctx.strokeStyle = 'rgba(20,18,30,0.5)'
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.moveTo(hx, hy)
      ctx.lineTo(hx, topY)
      ctx.stroke()
      ctx.fillStyle = 'rgba(20,18,30,0.75)'
      ctx.beginPath(); ctx.arc(hx, hy, 6, 0, Math.PI * 2); ctx.fill()

      // 卡片（绕挂点摇摆）
      ctx.translate(hx, topY)
      ctx.rotate(tilt + swing)
      this._drawWindCard(-cw / 2, 0, cw, ch, color, Math.max(card.alpha ?? 0.3, 0.55))
      // 卡底黑珠
      ctx.fillStyle = 'rgba(20,18,30,0.7)'
      ctx.beginPath(); ctx.arc(0, ch, 5, 0, Math.PI * 2); ctx.fill()

      const ch2 = chars[i]
      if (scatter && ch2) {
        const fontSize = Math.min((text.size || 44) * 0.92, cw * 0.62)
        ctx.fillStyle = text.color || '#ffffff'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.font = `${Math.round(fontSize)}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
        if (text.stroke) {
          ctx.strokeStyle = 'rgba(0,0,0,0.3)'
          ctx.lineWidth = 4
          ctx.strokeText(ch2, 0, ch / 2)
        }
        ctx.fillText(ch2, 0, ch / 2)
      }
      ctx.restore()
    }
  }

  /** 上缘：紧贴画面顶部的扁宽横排装饰卡。 */
  _drawTopRowCards(ms, colors, card) {
    const ctx = this.ctx
    const n = 4
    for (let i = 0; i < n; i++) {
      const xN = 0.12 + 0.76 * (i / (n - 1))
      const hx = xN * W
      const len = 34 + 22 * this._prand(i + 51)
      const cw = 118 + 40 * this._prand(i + 52)
      const ch = 64 + 26 * this._prand(i + 53)
      const phase = i * 1.3
      const swing = 0.06 * Math.sin(ms / 700 + phase)
      const color = colors[(i + 1) % colors.length]
      const hy = H * 0.05
      ctx.save()
      ctx.strokeStyle = 'rgba(20,18,30,0.45)'
      ctx.lineWidth = 2
      ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx, hy + len); ctx.stroke()
      ctx.fillStyle = 'rgba(20,18,30,0.7)'
      ctx.beginPath(); ctx.arc(hx, hy, 5, 0, Math.PI * 2); ctx.fill()
      ctx.translate(hx, hy + len)
      ctx.rotate(swing + (this._prand(i + 54) - 0.5) * 0.16)
      this._drawWindCard(-cw / 2, 0, cw, ch, color, 0.4)
      ctx.restore()
    }
  }

  /** 弧形挂杆 + 等距黑珠。 */
  _drawHangerRod(ms) {
    const ctx = this.ctx
    ctx.save()
    ctx.strokeStyle = 'rgba(28,24,38,0.6)'
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.moveTo(W * 0.08, this._rodY(0))
    ctx.quadraticCurveTo(W * 0.5, this._rodY(0.5) + H * 0.02, W * 0.92, this._rodY(1))
    ctx.stroke()
    // 杆上黑珠
    const beads = 11
    for (let i = 0; i < beads; i++) {
      const xN = 0.08 + 0.84 * (i / (beads - 1))
      ctx.fillStyle = 'rgba(20,18,30,0.8)'
      ctx.beginPath()
      ctx.arc(xN * W, this._rodY(xN), 7, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  /** 单张竖窄渐变挂卡：顶部高明度、底部稍深，白边高光。 */
  _drawWindCard(x, y, w, h, color, alpha) {
    const ctx = this.ctx
    const g = ctx.createLinearGradient(0, y, 0, y + h)
    g.addColorStop(0, this._hexA(color, Math.min(alpha + 0.18, 0.86)))
    g.addColorStop(0.5, this._hexA(color, Math.min(alpha, 0.64)))
    g.addColorStop(1, this._hexA(color, Math.max(alpha - 0.12, 0.3)))
    const r = 16
    ctx.beginPath()
    ctx.moveTo(x + r, y)
    ctx.arcTo(x + w, y, x + w, y + h, r)
    ctx.arcTo(x + w, y + h, x, y + h, r)
    ctx.arcTo(x, y + h, x, y, r)
    ctx.arcTo(x, y, x + w, y, r)
    ctx.closePath()
    ctx.fillStyle = g
    ctx.fill()
    // 磨砂白罩层，轻微提亮不压掉色相
    ctx.fillStyle = 'rgba(255,255,255,0.06)'
    roundRect(ctx, x, y, w, h, r)
    ctx.fill()
    // 顶部窄条白色高光（不洗掉色相）
    const hl = ctx.createLinearGradient(0, y, 0, y + h * 0.25)
    hl.addColorStop(0, 'rgba(255,255,255,0.22)')
    hl.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = hl
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'
    ctx.lineWidth = 1.5
    ctx.stroke()
  }

  /** 环绕散卡群：绕气泡球一圈 + 下半部锚点，竖横混排、大倾角漂浮；附游离单字。 */
  _drawLooseCards(ms, colors, card, text, chars) {
    const ctx = this.ctx
    const R = (this.config?.ball?.size || 200) / 2
    const bcx = W * 0.5 + 30 * Math.sin(ms / 1600)
    const bcy = H * 0.52 + 20 * Math.cos(ms / 1300)
    const n = 14
    for (let i = 0; i < n; i++) {
      let xN, yN
      if (i < 6) {
        // 绕球环带
        const ang = (i / 6) * Math.PI * 2 + this._prand(i + 72) * 0.6
        const rr = R + 95 + 60 * this._prand(i + 73)
        xN = (bcx + Math.cos(ang) * rr) / W
        yN = (bcy + Math.sin(ang) * rr * 1.15) / H
      } else {
        // 下半部锚点（覆盖中腰到底部）
        xN = 0.1 + 0.8 * this._prand(i + 74)
        yN = 0.55 + 0.35 * this._prand(i + 75)
      }
      xN = Math.min(Math.max(xN, 0.06), 0.94)
      yN = Math.min(Math.max(yN, 0.16), 0.9)
      const dx = 14 * Math.sin(ms / 1000 + i * 1.3)
      const dy = 12 * Math.cos(ms / 900 + i * 0.9)
      const isLand = this._prand(i + 76) > 0.5
      const cw = isLand ? 110 + 40 * this._prand(i + 77) : 58 + 18 * this._prand(i + 7)
      const ch = isLand ? 62 + 22 * this._prand(i + 78) : 100 + 50 * this._prand(i + 11)
      const rot = (this._prand(i + 5) - 0.5) * 0.9 + 0.05 * Math.sin(ms / 1200 + i)
      const color = colors[(i + 2) % colors.length]
      ctx.save()
      ctx.translate(xN * W + dx, yN * H + dy)
      ctx.rotate(rot)
      ctx.globalAlpha = 0.85
      this._drawWindCard(-cw / 2, -ch / 2, cw, ch, color, 0.44)
      ctx.restore()
    }

    // 游离单字：主排没放下的字符，散落在散卡旁（不压卡）
    if (text.scatter !== false && chars.length > 8) {
      ctx.save()
      ctx.fillStyle = text.color || '#ffffff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const fontSize = Math.round((text.size || 44) * 0.8)
      ctx.font = `${fontSize}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
      const rest = chars.slice(8)
      rest.forEach((ch2, k) => {
        const xN = 0.18 + 0.64 * this._prand(91 + k)
        const yN = 0.3 + 0.5 * this._prand(92 + k)
        ctx.globalAlpha = 0.85
        if (text.stroke) {
          ctx.strokeStyle = 'rgba(0,0,0,0.3)'
          ctx.lineWidth = 4
          ctx.strokeText(ch2, xN * W, yN * H)
        }
        ctx.fillText(ch2, xN * W, yN * H)
      })
      ctx.restore()
    }
  }

  /** 中部虹彩透明气泡球：径向渐变 + 高光 + 虹彩边缘，缓慢漂移呼吸。 */
  _drawBubbleBall(ms) {
    const ctx = this.ctx
    const cfg = this.config || {}
    const r = (cfg.ball?.size || 200) / 2
    const cx = W * 0.5 + 30 * Math.sin(ms / 1600)
    const cy = H * 0.52 + 20 * Math.cos(ms / 1300)
    const breathe = 1 + 0.04 * Math.sin(ms / 1400)
    const R = r * breathe

    ctx.save()
    // 球体体积（带粉蓝紫虹彩，整体更通透）
    const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R)
    g.addColorStop(0, 'rgba(255,255,255,0.32)')
    g.addColorStop(0.38, 'rgba(247,198,221,0.13)')
    g.addColorStop(0.7, 'rgba(198,220,247,0.13)')
    g.addColorStop(1, 'rgba(170,150,230,0.22)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill()

    // 虹彩边缘环
    const rim = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R)
    rim.addColorStop(0, 'rgba(247,158,199,0.85)')
    rim.addColorStop(0.5, 'rgba(158,200,247,0.85)')
    rim.addColorStop(1, 'rgba(200,168,247,0.85)')
    ctx.strokeStyle = rim
    ctx.lineWidth = 3
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke()

    // 左上高光
    ctx.save()
    ctx.translate(cx - R * 0.32, cy - R * 0.36)
    ctx.rotate(-0.5)
    ctx.fillStyle = 'rgba(255,255,255,0.7)'
    ctx.beginPath(); ctx.ellipse(0, 0, R * 0.24, R * 0.12, 0, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
    // 右侧反光小弧
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'
    ctx.lineWidth = 2.5
    ctx.beginPath(); ctx.arc(cx + R * 0.3, cy + R * 0.2, R * 0.35, -0.4, 0.7); ctx.stroke()
    ctx.restore()
  }

  /** 背景玻璃分格细线：竖三横二，极淡白。 */
  _drawGlassGrid() {
    const ctx = this.ctx
    ctx.save()
    ctx.strokeStyle = 'rgba(255,255,255,0.06)'
    ctx.lineWidth = 2
    for (const x of [0.25, 0.5, 0.75]) {
      ctx.beginPath(); ctx.moveTo(x * W, 0); ctx.lineTo(x * W, H); ctx.stroke()
    }
    for (const y of [0.33, 0.66]) {
      ctx.beginPath(); ctx.moveTo(0, y * H); ctx.lineTo(W, y * H); ctx.stroke()
    }
    ctx.restore()
  }

  /** 顶部垂挂橙黄叶簇：一排成串下垂，两侧缘补长串，轻微摆动。 */
  _drawLeafClusters(ms) {
    const topN = 8
    for (let i = 0; i < topN; i++) {
      const x = (0.04 + 0.92 * (i / (topN - 1))) * W
      const drop = 150 + 70 * this._prand(i + 102)
      const leaves = 3 + Math.floor(2 * this._prand(i + 103))
      this._leafString(x, -10, drop, leaves, i, ms)
    }
    // 左右缘垂落的长串
    this._leafString(0.05 * W, H * 0.06, 200, 4, 21, ms)
    this._leafString(0.95 * W, H * 0.08, 180, 4, 22, ms)
  }

  /** 画一串垂挂叶：挂线 + 交替椭圆小叶。 */
  _leafString(x, y, drop, leaves, seed, ms) {
    const ctx = this.ctx
    const sway = 0.08 * Math.sin(ms / 900 + seed)
    const palette = ['#e8863a', '#d96b2f', '#f0a24a']
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(sway)
    ctx.strokeStyle = 'rgba(60,50,40,0.3)'
    ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, drop); ctx.stroke()
    for (let k = 0; k < leaves; k++) {
      const ly = (drop / leaves) * k
      const lx = k % 2 ? 9 : -9
      ctx.save()
      ctx.translate(lx, ly)
      ctx.rotate(0.6 * (k % 2 ? 1 : -1) + this._prand(seed * 10 + k) * 0.4)
      ctx.fillStyle = palette[(seed + k) % palette.length]
      ctx.globalAlpha = 0.85
      ctx.beginPath(); ctx.ellipse(0, 0, 15, 7, 0, 0, Math.PI * 2); ctx.fill()
      ctx.restore()
    }
    ctx.restore()
  }

  /** 灰紫树枝剪影（背景层）：从顶/两侧伸入的粗干与分叉，确定性伪随机。 */
  _drawBranchSilhouette(ms) {
    const ctx = this.ctx
    ctx.save()
    ctx.lineCap = 'round'
    const branches = [
      { sx: -20, sy: 0.2, ex: 0.42, ey: 0.36, w: 11 },
      { sx: W + 20, sy: 0.18, ex: 0.6, ey: 0.32, w: 10 },
      { sx: -20, sy: 0.5, ex: 0.34, ey: 0.62, w: 8 },
      { sx: W + 20, sy: 0.52, ex: 0.68, ey: 0.6, w: 8 },
    ]
    branches.forEach((b, bi) => {
      ctx.strokeStyle = 'rgba(228,222,240,0.12)'
      ctx.lineWidth = b.w
      ctx.beginPath()
      ctx.moveTo(b.sx, b.sy * H)
      ctx.quadraticCurveTo(((b.sx + b.ex * W) / 2), H * 0.24, b.ex * W, b.ey * H)
      ctx.stroke()
      // 分叉小枝
      ctx.lineWidth = b.w * 0.5
      for (let k = 0; k < 2; k++) {
        const t = 0.45 + 0.3 * k
        const bx = b.sx + (b.ex * W - b.sx) * t
        const by = b.sy * H + (b.ey * H - b.sy * H) * t
        ctx.beginPath()
        ctx.moveTo(bx, by)
        ctx.lineTo(bx + (this._prand(bi * 5 + k) - 0.5) * 160, by - 60 - 60 * this._prand(bi + k))
        ctx.stroke()
      }
    })
    ctx.restore()
  }

  _hexA(hex, alpha) {
    const m = hex.replace('#', '')
    const r = parseInt(m.slice(0, 2), 16)
    const g = parseInt(m.slice(2, 4), 16)
    const b = parseInt(m.slice(4, 6), 16)
    return `rgba(${r},${g},${b},${alpha})`
  }

  // 确定性伪随机，供颗粒/光斑复用，避免每帧剧烈跳动。
  _prand(n) {
    const x = Math.sin(n * 127.1) * 43758.5453
    return x - Math.floor(x)
  }

  /** 模板背光：舞台聚光锥与地面反光。 */
  _drawBackdrop(tpl, ms) {
    if (tpl !== 'stage') return
    const ctx = this.ctx
    ctx.save()
    const beams = [W * 0.3, W * 0.7]
    beams.forEach((bx, i) => {
      const topW = 90
      const botW = 340
      const g = ctx.createLinearGradient(0, 0, 0, H * 0.85)
      g.addColorStop(0, 'rgba(255,246,220,0.28)')
      g.addColorStop(1, 'rgba(255,246,220,0)')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.moveTo(bx - topW, 0)
      ctx.lineTo(bx + topW, 0)
      ctx.lineTo(bx + botW, H * 0.85)
      ctx.lineTo(bx - botW, H * 0.85)
      ctx.closePath()
      ctx.fill()
    })
    // 地面反光带
    const floor = ctx.createLinearGradient(0, H * 0.78, 0, H)
    floor.addColorStop(0, 'rgba(255,246,220,0)')
    floor.addColorStop(1, 'rgba(255,246,220,0.12)')
    ctx.fillStyle = floor
    ctx.fillRect(0, H * 0.78, W, H * 0.22)
    ctx.restore()
  }

  /** 模板叠层：胶片暗角与颗粒。 */
  _drawOverlay(tpl, ms) {
    if (tpl !== 'film') return
    const ctx = this.ctx
    ctx.save()
    // 暗角
    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.75)
    vg.addColorStop(0, 'rgba(40,22,12,0)')
    vg.addColorStop(1, 'rgba(40,22,12,0.5)')
    ctx.fillStyle = vg
    ctx.fillRect(0, 0, W, H)
    // 颗粒：按帧轻微抖动的细小噪点
    const frame = Math.floor(ms / 120)
    ctx.fillStyle = 'rgba(255,235,200,0.10)'
    for (let i = 0; i < 130; i++) {
      const x = this._prand(i + frame * 0.13) * W
      const y = this._prand(i * 1.7 + frame * 0.29) * H
      ctx.fillRect(x, y, 2, 2)
    }
    ctx.restore()
  }

  /** 导出封面帧 dataURL。 */
  snapshot() {
    return this.canvas.toDataURL('image/jpeg', 0.85)
  }
}

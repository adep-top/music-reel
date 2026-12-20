// 帧合成器：按某一时刻 ms 在竖屏画布上绘制背景、粒子、歌词卡片。
import { PALETTES } from './themes.js?v=11'
import { ParticleSystem } from './particles.js?v=11'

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
    this._loadBg()
    this._rebuildParticles()
  }

  setSong(song) { this.song = song; this._loadBg() }

  setConfig(config) {
    this.config = config
    this._loadBg()
    this._rebuildParticles()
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

    // ---- 背景 ----
    ctx.clearRect(0, 0, W, H)
    if (this.bgImage) {
      ctx.drawImage(this.bgImage, 0, 0, W, H)
    } else if (tpl === 'wind' || tpl === 'marble') {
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
    const mist = (cfg.background?.mist ?? 0.55) * ((tpl === 'wind' || tpl === 'marble') ? 0.65 : 1)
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
    if (this.particles) {
      this.particles.update(16, ms)
      this.particles.draw(ctx)
    }

    // ---- 歌词 / 拨片 ----
    const mode = cfg.lyricMode || 'cards'
    const lines = this._lines()
    if (tpl === 'marble') {
      this._drawMarble(ms, palette, lines)
    } else if (mode !== 'none') {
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

  /** 由歌词构建拨片节点：绑定节奏时刻与世界坐标（无限墙内纵向排布，横向蜿蜒）。 */
  _marbleNodes(lines) {
    const total = this.song?.durationMs || 30000
    const nodes = (lines || []).map((l, i) => ({
      tMs: Number(l.startMs) || 0,
      text: String(l.text || ''),
      wx: 0,
      wy: 0,
      seed: i,
    }))
    const hasTime = nodes.some((n) => n.tMs > 0)
    if (!hasTime && nodes.length) {
      nodes.forEach((n, i) => { n.tMs = (total * i) / nodes.length })
    }
    nodes.sort((a, b) => a.tMs - b.tMs)
    // 纵向间距按节奏间隔加权：密则近、疏则远，并夹紧在球可逐片接住的范围内
    const minGap = H * 0.16
    const maxGap = H * 0.42
    let acc = 0
    nodes.forEach((n, i) => {
      const prev = i ? nodes[i - 1].tMs : 0
      const span = Math.max(n.tMs - prev, 1) / total
      const gap = Math.min(Math.max(span * H * 1.7, minGap), maxGap)
      acc += gap
      n.wy = acc
    })
    // 横向递推游走：每片相对前一片小幅左右摆动，相邻横向差受限，保证球能逐片弹射接住
    const maxDx = W * 0.16
    nodes.forEach((n, i) => {
      if (i === 0) {
        n.wx = W / 2 + (this._prand(3) - 0.5) * W * 0.1
        return
      }
      const prev = nodes[i - 1]
      const dir = Math.sin(i * 0.9 + this._prand(3) * Math.PI) >= 0 ? 1 : -1
      const step = dir * (W * 0.08 + this._prand(i + 11) * W * 0.06)
      n.wx = Math.min(Math.max(prev.wx + step, W * 0.2), W * 0.8)
      n.wx = Math.min(Math.max(n.wx, prev.wx - maxDx), prev.wx + maxDx)
    })
    // 拨片倾角：轻微跟随相邻段方向，幅度收敛，避免挡板大幅偏转脱离轨迹
    for (let i = 0; i < nodes.length; i++) {
      const cur = nodes[i]
      const next = nodes[i + 1]
      if (next) {
        const dx = next.wx - cur.wx
        const dy = Math.max(next.wy - cur.wy, 1)
        const ang = Math.atan2(dx, dy) // 相对竖直向下的偏角
        cur.tilt = Math.max(-0.22, Math.min(0.22, ang * 0.4)) + (this._prand(i + 5) - 0.5) * 0.06
      } else {
        cur.tilt = (this._prand(i + 5) - 0.5) * 0.12
      }
    }
    // 段落与强弱编排：段首 / 句子时长 / 歌词字数 → 强弱 weight；近中远分层
    const spans = nodes.map((n, i) => i ? Math.max(n.tMs - nodes[i - 1].tMs, 1) : Math.max(n.tMs, 1))
    const avgSpan = spans.slice(1).reduce((a, b) => a + b, 0) / ((spans.length - 1) || 1) || 1
    nodes.forEach((n, i) => {
      const span = spans[i]
      const isSection = i === 0 || span > avgSpan * 1.4 || span > total * 0.12
      const len = Array.from(n.text.replace(/\s/g, '')).length
      const spanW = Math.min(span / (total * 0.35), 1)
      const lenW = Math.min(len / 6, 1)
      n.weight = Math.min(Math.max(0.42 + (isSection ? 0.26 : 0) + 0.18 * spanW + 0.12 * lenW, 0.35), 1)
      n.layer = n.weight > 0.72 ? 'near' : n.weight > 0.52 ? 'mid' : 'far'
    })
    return nodes
  }

  /** 由当前 ms 推导弹珠世界坐标与相机偏移（纯函数，便于导出逐帧复现）。 */
  _marbleState(nodes, ms) {
    const empty = { bx: W / 2, by: H * 0.34, camX: 0, camY: 0, hit: -1, p: 0 }
    if (!nodes.length) return empty
    let i = 0
    for (let k = 0; k < nodes.length; k++) if (ms >= nodes[k].tMs) i = k
    const cur = nodes[i]
    const next = nodes[i + 1] || null
    let bx = cur.wx
    let by = cur.wy
    let p = 0
    if (next) {
      const span = Math.max(next.tMs - cur.tMs, 1)
      p = Math.min(Math.max((ms - cur.tMs) / span, 0), 1)
      const dx = next.wx - cur.wx
      const dy = Math.max(next.wy - cur.wy, 1)
      bx = cur.wx + dx * p
      // 垂直方向：两端严格落在相邻拨片中心，中段向上拱起成弹射抛物线
      const baseY = cur.wy + dy * p
      const arcH = Math.min(Math.max(dy * 0.3, 70), 150)
      const arc = arcH * 4 * p * (1 - p)
      by = baseY - arc
    } else if (ms > cur.tMs) {
      // 末节点之后继续沿墙下滑
      by = cur.wy + ((ms - cur.tMs) / 1000) * 300
    }
    return { bx, by, camX: bx - W / 2, camY: by - H * 0.34, hit: i, p, nodes }
  }

  _drawMarble(ms, palette, lines) {
    const ctx = this.ctx
    const cfg = this.config || {}
    const card = cfg.card || {}
    const text = cfg.text || {}
    const colors = palette.cardColors.concat(['#c6f7e3', '#f7c6dd', '#b7d6f5'])

    const nodes = this._marbleNodes(lines)
    const st = this._marbleState(nodes, ms)
    this.lastMarble = st

    // 无限墙面：玻璃分格 + 淡枝剪影，随相机平移
    this._drawMarbleWall(st.camX, st.camY)

    // 背景散布空拨片：满墙氛围层，不绑定歌词
    this._drawMarbleBackdrop(st.camX, st.camY, colors, nodes)

    // 拨片节点（世界坐标 → 屏幕）
    nodes.forEach((n, i) => {
      const sx = n.wx - st.camX
      const sy = n.wy - st.camY
      if (sy < -220 || sy > H + 220 || sx < -220 || sx > W + 220) return

      const hit = Math.exp(-Math.abs(ms - n.tMs) / 170)
      const passed = ms > n.tMs + 260
      const color = colors[i % colors.length]
      // 命中回弹角：脉冲随时间衰减；基础倾角由段方向编排
      const kick = hit * (card.swing ?? 5) * Math.PI / 180
      const tilt = n.tilt ?? 0

      const isLand = this._prand(i + 76) > 0.45
      // 强弱缩放：强拍/段首拨片更大更近，弱句更小更远
      const s = n.weight
      const scale = 0.82 + 0.30 * s
      const cw = (isLand ? 112 + 30 * this._prand(i + 9) : 62 + 14 * this._prand(i + 9)) * scale
      const ch = (isLand ? 60 + 22 * this._prand(i + 3) : 128 + 40 * this._prand(i + 3)) * scale
      let alpha = passed ? 0.46 : hit > 0.25 ? 0.88 : 0.74
      // 远近层次：远层压暗、近层提亮
      if (n.layer === 'far') alpha *= 0.82
      else if (n.layer === 'near') alpha = Math.min(alpha + 0.06, 1)

      ctx.save()
      ctx.translate(sx, sy)
      ctx.rotate(tilt + kick)
      // 挂点黑珠 + 短吊杆（卡片以中心为原点，吊杆向上）
      ctx.strokeStyle = 'rgba(20,18,30,0.5)'
      ctx.lineWidth = 2.5
      ctx.beginPath(); ctx.moveTo(0, -ch / 2 - 26); ctx.lineTo(0, -ch / 2); ctx.stroke()
      ctx.fillStyle = 'rgba(20,18,30,0.75)'
      ctx.beginPath(); ctx.arc(0, -ch / 2 - 26, 6, 0, Math.PI * 2); ctx.fill()

      this._drawMarbleCard(-cw / 2, -ch / 2, cw, ch, color, alpha)

      // 绑定歌词文字：横卡横排一行，竖卡竖排三行，字号自适应卡片
      if (text.scatter !== false && n.text) {
        const chs = Array.from(n.text.replace(/\s/g, ''))
        ctx.fillStyle = text.color || '#ffffff'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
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

    // 弹珠：沿轨迹滚动的虹彩气泡球，命中节点时轻微放大弹跳
    this._drawMarbleBall(st, ms, cfg)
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

  /** marble 专用明亮磨砂卡：保留 pastel 本色，顶部提高光，不铺白底片。 */
  _drawMarbleCard(x, y, w, h, color, alpha) {
    const ctx = this.ctx
    const r = 16
    ctx.save()
    roundRect(ctx, x, y, w, h, r)
    ctx.clip()
    const g = ctx.createLinearGradient(0, y, 0, y + h)
    g.addColorStop(0, this._mixWhite(color, 0.12))
    g.addColorStop(1, this._mixWhite(color, 0.0))
    ctx.globalAlpha = alpha
    ctx.fillStyle = g
    ctx.fillRect(x, y, w, h)
    const hl = ctx.createLinearGradient(0, y, 0, y + h * 0.3)
    hl.addColorStop(0, 'rgba(255,255,255,0.28)')
    hl.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.globalAlpha = 1
    ctx.fillStyle = hl
    ctx.fillRect(x, y, w, h)
    ctx.restore()
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'
    ctx.lineWidth = 1.5
    roundRect(ctx, x, y, w, h, r)
    ctx.stroke()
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
        this._drawMarbleCard(-cw / 2, -ch / 2, cw, ch, color, alpha)
        ctx.restore()
      }
    }
  }

  /** 弹珠本体：世界坐标定位的虹彩气泡球，命中呼吸放大。 */
  _drawMarbleBall(st, ms, cfg) {
    const ctx = this.ctx
    const r = (cfg.ball?.size || 200) / 2 * 0.62
    const sx = st.bx - st.camX
    const sy = st.by - st.camY
    const breathe = 1 + 0.05 * Math.sin(ms / 500)
    const R = r * breathe

    ctx.save()
    const g = ctx.createRadialGradient(sx - R * 0.3, sy - R * 0.3, R * 0.1, sx, sy, R)
    g.addColorStop(0, 'rgba(255,255,255,0.34)')
    g.addColorStop(0.38, 'rgba(247,198,221,0.14)')
    g.addColorStop(0.7, 'rgba(198,220,247,0.14)')
    g.addColorStop(1, 'rgba(170,150,230,0.24)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.arc(sx, sy, R, 0, Math.PI * 2); ctx.fill()

    const rim = ctx.createLinearGradient(sx - R, sy - R, sx + R, sy + R)
    rim.addColorStop(0, 'rgba(247,158,199,0.85)')
    rim.addColorStop(0.5, 'rgba(158,200,247,0.85)')
    rim.addColorStop(1, 'rgba(200,168,247,0.85)')
    ctx.strokeStyle = rim
    ctx.lineWidth = 3
    ctx.beginPath(); ctx.arc(sx, sy, R, 0, Math.PI * 2); ctx.stroke()

    ctx.save()
    ctx.translate(sx - R * 0.32, sy - R * 0.36)
    ctx.rotate(-0.5)
    ctx.fillStyle = 'rgba(255,255,255,0.7)'
    ctx.beginPath(); ctx.ellipse(0, 0, R * 0.24, R * 0.12, 0, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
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

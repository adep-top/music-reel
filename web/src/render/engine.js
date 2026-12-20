// 帧合成器：按某一时刻 ms 在竖屏画布上绘制背景、粒子、歌词卡片。
import { PALETTES } from './themes.js'
import { ParticleSystem } from './particles.js'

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
    } else if (tpl === 'wind') {
      // 风铃模板：灰蓝紫雾感底，比通用底色更亮，衬托 pastel 挂卡
      const g = ctx.createLinearGradient(0, 0, 0, H)
      g.addColorStop(0, '#5a5570')
      g.addColorStop(1, '#383449')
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
    const mist = (cfg.background?.mist ?? 0.55) * (tpl === 'wind' ? 0.65 : 1)
    const mistG = ctx.createLinearGradient(0, 0, 0, H)
    mistG.addColorStop(0, `rgba(30,26,48,${0.35 * mist})`)
    mistG.addColorStop(0.5, `rgba(30,26,48,${0.15 * mist})`)
    mistG.addColorStop(1, `rgba(20,18,34,${0.45 * mist})`)
    ctx.fillStyle = mistG
    ctx.fillRect(0, 0, W, H)

    // ---- 模板氛围光效（粒子之前） ----
    this._drawBackdrop(tpl, ms)
    if (tpl === 'wind') this._drawBranchSilhouette(ms)

    // ---- 粒子 ----
    if (this.particles) {
      this.particles.update(16, ms)
      this.particles.draw(ctx)
    }

    // ---- 歌词 ----
    const mode = cfg.lyricMode || 'cards'
    if (mode !== 'none') {
      const idx = this._currentIndex(ms)
      const lines = this._lines()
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

  // ---------- 风铃挂卡模板（wind） ----------

  /** 弧形挂杆在归一化位置 x(0..1) 处的 y 坐标：中部略下垂。 */
  _rodY(xN) {
    const y0 = H * 0.27
    const drop = H * 0.035
    return y0 + drop * (1 - Math.pow(2 * xN - 1, 2))
  }

  _drawWind(ms, palette, lines, idx) {
    const ctx = this.ctx
    const cfg = this.config || {}
    const card = cfg.card || {}
    const text = cfg.text || {}
    const colors = palette.cardColors.concat(['#c6f7e3', '#ffffff'])

    const line = idx >= 0 ? lines[idx] : null
    const chars = line ? Array.from(line.text.replace(/\s/g, '')) : []
    const n = Math.min(chars.length, 9)

    // 弧形挂杆
    this._drawHangerRod(ms)

    // 挂卡 + 悬浮单字
    for (let i = 0; i < n; i++) {
      const xN = n === 1 ? 0.5 : 0.14 + 0.72 * (i / (n - 1))
      const hx = xN * W
      const hy = this._rodY(xN)
      const phase = i * 0.7
      const swing = (card.swing ?? 5) * Math.sin(ms / 600 + phase) * (Math.PI / 180)
      const floatY = 10 * Math.sin(ms / 800 + i * 1.1)

      const len = 46 + 10 * this._prand(i + 1)
      const cw = 66 + 16 * this._prand(i + 9)
      const ch = 120 + 85 * this._prand(i + 3)
      const topY = hy + len + floatY
      const color = colors[i % colors.length]

      // 吊杆 + 挂点黑珠
      ctx.save()
      ctx.strokeStyle = 'rgba(20,18,30,0.55)'
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.moveTo(hx, hy)
      ctx.lineTo(hx, topY)
      ctx.stroke()
      ctx.fillStyle = 'rgba(20,18,30,0.75)'
      ctx.beginPath(); ctx.arc(hx, hy, 6, 0, Math.PI * 2); ctx.fill()

      // 卡片（绕挂点摇摆）
      ctx.translate(hx, topY)
      ctx.rotate(swing)
      this._drawWindCard(-cw / 2, 0, cw, ch, color, Math.max(card.alpha ?? 0.3, 0.55))
      // 卡底黑珠
      ctx.fillStyle = 'rgba(20,18,30,0.7)'
      ctx.beginPath(); ctx.arc(0, ch, 5, 0, Math.PI * 2); ctx.fill()

      // 单字（散字开关关闭时只留装饰挂卡）
      if (text.scatter !== false) {
        const fontSize = Math.min((text.size || 44) * 0.92, cw * 0.62)
        ctx.fillStyle = text.color || '#ffffff'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.font = `${Math.round(fontSize)}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
        if (text.stroke) {
          ctx.strokeStyle = 'rgba(0,0,0,0.3)'
          ctx.lineWidth = 4
          ctx.strokeText(chars[i], 0, ch / 2)
        }
        ctx.fillText(chars[i], 0, ch / 2)
      }
      ctx.restore()
    }

    // 下半部散落装饰卡（空白渐变窄条）
    this._drawLooseCards(ms, colors)

    // 中部虹彩气泡球
    if (cfg.ball?.enabled !== false) this._drawBubbleBall(ms)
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
    // 顶部窄条白色高光（不洗掉色相）
    const hl = ctx.createLinearGradient(0, y, 0, y + h * 0.25)
    hl.addColorStop(0, 'rgba(255,255,255,0.18)')
    hl.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = hl
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'
    ctx.lineWidth = 1.5
    ctx.stroke()
  }

  /** 画面下半部缓慢漂移的空白装饰卡。 */
  _drawLooseCards(ms, colors) {
    const ctx = this.ctx
    const count = 4
    for (let i = 0; i < count; i++) {
      const xN = 0.18 + 0.64 * this._prand(i + 21)
      const yN = 0.56 + 0.3 * this._prand(i + 33)
      const dx = 14 * Math.sin(ms / 1000 + i * 1.3)
      const dy = 12 * Math.cos(ms / 900 + i * 0.9)
      const rot = (this._prand(i + 5) - 0.5) * 0.7 + 0.05 * Math.sin(ms / 1200 + i)
      const cw = 58 + 18 * this._prand(i + 7)
      const ch = 100 + 50 * this._prand(i + 11)
      const color = colors[(i + 2) % colors.length]
      ctx.save()
      ctx.translate(xN * W + dx, yN * H + dy)
      ctx.rotate(rot)
      ctx.globalAlpha = 0.85
      this._drawWindCard(-cw / 2, -ch / 2, cw, ch, color, 0.36)
      ctx.restore()
    }
  }

  /** 中部虹彩透明气泡球：径向渐变 + 高光 + 虹彩边缘。 */
  _drawBubbleBall(ms) {
    const ctx = this.ctx
    const cfg = this.config || {}
    const r = (cfg.ball?.size || 200) / 2
    const cx = W * 0.36
    const cy = H * 0.52
    const breathe = 1 + 0.04 * Math.sin(ms / 1400)
    const R = r * breathe

    ctx.save()
    // 球体体积（带粉蓝紫虹彩）
    const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R)
    g.addColorStop(0, 'rgba(255,255,255,0.4)')
    g.addColorStop(0.38, 'rgba(247,198,221,0.2)')
    g.addColorStop(0.7, 'rgba(198,220,247,0.2)')
    g.addColorStop(1, 'rgba(170,150,230,0.32)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill()

    // 虹彩边缘环
    const rim = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R)
    rim.addColorStop(0, 'rgba(247,158,199,0.95)')
    rim.addColorStop(0.5, 'rgba(158,200,247,0.95)')
    rim.addColorStop(1, 'rgba(200,168,247,0.95)')
    ctx.strokeStyle = rim
    ctx.lineWidth = 3.5
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke()

    // 左上高光
    ctx.save()
    ctx.translate(cx - R * 0.32, cy - R * 0.36)
    ctx.rotate(-0.5)
    ctx.fillStyle = 'rgba(255,255,255,0.85)'
    ctx.beginPath(); ctx.ellipse(0, 0, R * 0.24, R * 0.12, 0, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
    // 右侧反光小弧
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'
    ctx.lineWidth = 2.5
    ctx.beginPath(); ctx.arc(cx + R * 0.3, cy + R * 0.2, R * 0.35, -0.4, 0.7); ctx.stroke()
    ctx.restore()
  }

  /** 淡灰树枝剪影（背景层），确定性伪随机避免每帧跳动。 */
  _drawBranchSilhouette(ms) {
    const ctx = this.ctx
    ctx.save()
    ctx.strokeStyle = 'rgba(58,52,72,0.24)'
    ctx.lineWidth = 3
    ctx.lineCap = 'round'
    for (let b = 0; b < 4; b++) {
      const sx = W * (0.15 + 0.7 * this._prand(b + 40))
      const sy = -20
      const ex = sx + (this._prand(b + 41) - 0.5) * W * 0.4
      const ey = H * (0.35 + 0.3 * this._prand(b + 42))
      ctx.beginPath()
      ctx.moveTo(sx, sy)
      ctx.quadraticCurveTo((sx + ex) / 2, (sy + ey) / 2, ex, ey)
      ctx.stroke()
      // 分叉小枝
      for (let k = 0; k < 2; k++) {
        const t = 0.4 + 0.3 * k
        const bx = sx + (ex - sx) * t
        const by = sy + (ey - sy) * t
        ctx.beginPath()
        ctx.moveTo(bx, by)
        ctx.lineTo(bx + (this._prand(b * 5 + k) - 0.5) * 120, by + 60)
        ctx.stroke()
      }
    }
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

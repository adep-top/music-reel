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
    } else {
      const [c1, c2] = palette.bg
      const g = ctx.createLinearGradient(0, 0, 0, H)
      g.addColorStop(0, cfg.background?.color || c1)
      g.addColorStop(1, c2)
      ctx.fillStyle = g
      ctx.fillRect(0, 0, W, H)
    }
    // 雾感蒙层
    const mist = cfg.background?.mist ?? 0.55
    const mistG = ctx.createLinearGradient(0, 0, 0, H)
    mistG.addColorStop(0, `rgba(30,26,48,${0.35 * mist})`)
    mistG.addColorStop(0.5, `rgba(30,26,48,${0.15 * mist})`)
    mistG.addColorStop(1, `rgba(20,18,34,${0.45 * mist})`)
    ctx.fillStyle = mistG
    ctx.fillRect(0, 0, W, H)

    // ---- 模板氛围光效（粒子之前） ----
    this._drawBackdrop(tpl, ms)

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
      if (idx >= 0) {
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

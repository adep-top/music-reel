// 卡面歌词模板渲染层（mist / neon / film / stage / clean / wind）。
// 与引擎共用主画布与配色 / 粒子 / 背景配置；每个模板提供 backdrop（歌词后景）、lyrics（歌词）、overlay（叠层）三段，
// 全部为确定性 Canvas 2D 绘制：同一时刻 ms 重绘结果一致，导出逐帧可复现。

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const clamp01 = (v) => clamp(v, 0, 1)
const lerp = (a, b, t) => a + (b - a) * t
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3)
const easeOutBack = (t) => {
  const c1 = 1.70158
  const c3 = c1 + 1
  const x = clamp01(t) - 1
  return 1 + c3 * x * x * x + c1 * x * x
}

function prand(n) {
  const x = Math.sin(n * 127.1) * 43758.5453
  return x - Math.floor(x)
}

function hexToRgb(hex) {
  const h = String(hex || '').replace('#', '')
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0').slice(0, 6)
  const n = parseInt(full, 16)
  if (!Number.isFinite(n)) return [255, 255, 255]
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function hexA(hex, a) {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a)).toFixed(3)})`
}

function mixHex(a, b, t) {
  const [r1, g1, b1] = hexToRgb(a)
  const [r2, g2, b2] = hexToRgb(b)
  const to = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')
  return '#' + to(lerp(r1, r2, t)) + to(lerp(g1, g2, t)) + to(lerp(b1, b2, t))
}

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex)
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}

/** 把浅粉彩配色提纯成高饱和霓虹色（用于霓虹描边 / 胶片高光等强调色）。 */
function vivid(hex, s = 0.92, l = 58) {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255)
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
  const L = (mx + mn) / 2
  const d = mx - mn
  let h = 0
  if (d > 1e-6) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  h *= 60
  const S = s
  const LL = clamp(l / 100, 0.05, 0.95)
  const a = S * Math.min(LL, 1 - LL)
  const f = (n) => {
    const k = (n + h / 30) % 12
    const c = LL - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))
    return Math.round(clamp(c, 0, 1) * 255).toString(16).padStart(2, '0')
  }
  return '#' + f(0) + f(8) + f(4)
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(Math.max(0, r), Math.abs(w) / 2, Math.abs(h) / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

/** 歌词折行：CJK 逐字折行，含空格的拉丁文本优先按词折行。 */
function wrapText(ctx, text, maxWidth) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim()
  if (!raw) return []
  const hasSpaces = /\s/.test(raw)
  const tokens = hasSpaces ? raw.split(' ') : Array.from(raw)
  const sep = hasSpaces ? ' ' : ''
  const out = []
  let cur = ''
  for (const tok of tokens) {
    const next = cur ? cur + sep + tok : tok
    if (cur && ctx.measureText(next).width > maxWidth) {
      out.push(cur)
      cur = tok
    } else {
      cur = next
    }
  }
  if (cur) out.push(cur)
  return out
}

/** 当前歌词句状态（与引擎 _currentIndex 同口径：最后一句 startMs <= ms）。 */
export function lyricState(env, ms) {
  const raw = Array.isArray(env.lines) ? env.lines : []
  const lines = raw.filter((l) => String(l?.text || '').trim())
  if (!lines.length) return null
  const total = Number(env.totalMs) || 30000
  let idx = -1
  for (let i = 0; i < lines.length; i++) {
    if ((Number(lines[i].startMs) || 0) <= ms) idx = i
  }
  if (idx < 0) return null
  const start = Number(lines[idx].startMs) || 0
  const end = idx + 1 < lines.length ? (Number(lines[idx + 1].startMs) || total) : total
  const duration = Math.max(300, end - start)
  return {
    idx,
    lines,
    start,
    end,
    duration,
    progress: clamp01((ms - start) / duration),
    elapsed: ms - start,
    total,
  }
}

function beatPulse(rhythm, ms) {
  const beats = rhythm?.beats
  if (!Array.isArray(beats) || !beats.length) return 0
  let lo = 0, hi = beats.length - 1, at = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (beats[mid] <= ms) { at = mid; lo = mid + 1 } else hi = mid - 1
  }
  if (at < 0) return 0
  const since = ms - beats[at]
  if (since > 600) return 0
  return Math.exp(-since / 210)
}

function widthOf(ctx, str) {
  return ctx.measureText(str).width
}

function defaultTextColor(cfg) {
  const c = cfg.text?.color
  if (!c) return true
  return luminance(c) > 0.94
}

function isNearWhite(cfg) {
  return defaultTextColor(cfg)
}

function templateAccents(palette) {
  const cols = palette?.cardColors?.length ? palette.cardColors : ['#f7c6dd', '#d9c6f7', '#c6dcf7', '#f7e2c6']
  const a = vivid(cols[0], 0.9, 62)
  const b = vivid(cols[2] || cols[1] || cols[0], 0.88, 62)
  const warm = vivid(cols[3] || cols[0], 0.72, 78)
  return { a, b, warm, cols }
}

function drawTextLines(ctx, lines, cx, y0, lineH, color, { weight = 600, size = 48, family = 'sans' } = {}) {
  const fam = family === 'serif'
    ? '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", serif'
    : '-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif'
  ctx.font = `${weight} ${Math.round(size)}px ${fam}`
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  lines.forEach((l, i) => ctx.fillText(l, cx, y0 + i * lineH))
}

// ============================================================
// mist 雾感毛玻璃
// ============================================================

let _mistSnap = null
function getMistSnap(W, H) {
  if (typeof document === 'undefined') return null
  if (!_mistSnap) _mistSnap = document.createElement('canvas')
  const sw = Math.round(W / 4), sh = Math.round(H / 4)
  if (_mistSnap.width !== sw || _mistSnap.height !== sh) {
    _mistSnap.width = sw
    _mistSnap.height = sh
  }
  return _mistSnap
}

function mistBackdrop(ctx, ms, env) {
  const { W, H, palette } = env
  const { cols } = templateAccents(palette)
  ctx.save()
  for (let i = 0; i < 8; i++) {
    const bx = (0.08 + 0.84 * prand(i * 7 + 1)) * W + Math.sin(ms / 4300 + i * 1.7) * 64
    const by = (0.08 + 0.78 * prand(i * 11 + 3)) * H + Math.cos(ms / 5300 + i * 2.1) * 48
    const r = H * 0.17 * (0.7 + prand(i * 5 + 2) * 0.95)
    const c = mixHex(cols[i % cols.length], '#ffffff', 0.18)
    const g = ctx.createRadialGradient(bx, by, 0, bx, by, r)
    g.addColorStop(0, hexA(c, 0.26))
    g.addColorStop(0.5, hexA(c, 0.09))
    g.addColorStop(1, hexA(c, 0))
    ctx.fillStyle = g
    ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill()
  }
  // 斜向柔光带
  const sweepX = ((ms * 0.028) % (W + 900)) - 450
  const sw = ctx.createLinearGradient(sweepX - 260, 0, sweepX + 260, H * 0.5)
  sw.addColorStop(0, 'rgba(255,255,255,0)')
  sw.addColorStop(0.5, 'rgba(255,255,255,0.05)')
  sw.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = sw
  ctx.fillRect(0, 0, W, H)
  ctx.restore()
}

function mistLyrics(ctx, ms, env) {
  const { W, H, cfg, palette } = env
  const mode = cfg.lyricMode || 'cards'
  const st = lyricState(env, ms)
  if (!st) return
  const { cols } = templateAccents(palette)
  const size = clamp((cfg.text?.size || 44) + 14, 42, 72)
  const weight = 600
  const fam = '-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif'
  const maxW = mode === 'plain' ? W * 0.84 : W * 0.72
  const lineH = size * 1.34
  ctx.save()
  ctx.font = `${weight} ${size}px ${fam}`
  const wrapped = wrapText(ctx, st.lines[st.idx].text, maxW)
  let bw = 0
  for (const l of wrapped) bw = Math.max(bw, widthOf(ctx, l))
  const cx = W / 2
  const cy = H * 0.5
  const enter = easeOutCubic(clamp01(st.elapsed / 420))
  const padX = 56, padY = 46
  const cardW = Math.min(W * 0.9, bw + padX * 2)
  const cardH = wrapped.length * lineH + padY * 2
  const tint = cols[st.idx % cols.length]
  const tintLight = mixHex(tint, '#ffffff', 0.35)
  const textColor = cfg.text?.color || '#ffffff'
  const hasCard = mode === 'cards'

  // 上 / 下一句预览
  const previewSize = Math.round(size * 0.56)
  ctx.font = `${500} ${previewSize}px ${fam}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (st.idx > 0) {
    const prev = wrapText(ctx, st.lines[st.idx - 1].text, W * 0.8)
    ctx.fillStyle = `rgba(255,255,255,${0.30})`
    ctx.fillText(prev[0] + (prev.length > 1 ? '…' : ''), cx, cy - (hasCard ? cardH / 2 : 160) - 72)
  }
  if (st.idx + 1 < st.lines.length) {
    const next = wrapText(ctx, st.lines[st.idx + 1].text, W * 0.8)
    ctx.fillStyle = `rgba(255,255,255,${0.46})`
    ctx.fillText(next[0] + (next.length > 1 ? '…' : ''), cx, cy + (hasCard ? cardH / 2 : 160) + 78)
  }

  ctx.save()
  ctx.translate(0, (1 - enter) * 38)
  ctx.globalAlpha = enter

  if (hasCard) {
    const x = cx - cardW / 2
    const y = cy - cardH / 2
    const radius = clamp(cfg.card?.radius ?? 22, 14, 44)
    const cardAlpha = clamp(0.2 + (cfg.card?.alpha ?? 0.28) * 0.55, 0.22, 0.42)
    // 投影
    ctx.save()
    ctx.shadowColor = 'rgba(8,6,20,0.42)'
    ctx.shadowBlur = 46
    ctx.shadowOffsetY = 18
    roundRect(ctx, x, y, cardW, cardH, radius)
    ctx.fillStyle = `rgba(255,255,255,${cardAlpha})`
    ctx.fill()
    ctx.restore()
    // 真实毛玻璃：取当前画面缩略 + 模糊后在卡内放大（GPU 上也只多一次小画布绘制）
    const snap = getMistSnap(W, H)
    if (snap) {
      const sctx = snap.getContext('2d')
      sctx.clearRect(0, 0, snap.width, snap.height)
      try { sctx.filter = 'blur(5px)' } catch { /* 忽略 */ }
      sctx.drawImage(ctx.canvas, 0, 0, W, H, 0, 0, snap.width, snap.height)
      try { sctx.filter = 'none' } catch { /* 忽略 */ }
      ctx.save()
      roundRect(ctx, x, y, cardW, cardH, radius)
      ctx.clip()
      ctx.globalAlpha = 0.92
      ctx.drawImage(snap, 0, 0, snap.width, snap.height, 0, 0, W, H)
      ctx.restore()
    }
    // 玻璃体：竖向高光 + 主题染色
    roundRect(ctx, x, y, cardW, cardH, radius)
    const body = ctx.createLinearGradient(x, y, x, y + cardH)
    body.addColorStop(0, 'rgba(255,255,255,0.20)')
    body.addColorStop(0.45, 'rgba(255,255,255,0.06)')
    body.addColorStop(1, 'rgba(255,255,255,0.12)')
    ctx.fillStyle = body
    ctx.fill()
    ctx.save()
    roundRect(ctx, x, y, cardW, cardH, radius)
    ctx.clip()
    const tintG = ctx.createLinearGradient(x, y, x + cardW, y + cardH)
    tintG.addColorStop(0, hexA(tint, 0.30))
    tintG.addColorStop(0.55, hexA(tint, 0.10))
    tintG.addColorStop(1, hexA(mixHex(tint, '#ffffff', 0.3), 0.20))
    ctx.fillStyle = tintG
    ctx.fillRect(x, y, cardW, cardH)
    // 磨砂颗粒（确定性细点）
    for (let i = 0; i < 26; i++) {
      const px = x + prand(i * 3 + 1) * cardW
      const py = y + prand(i * 7 + 2) * cardH
      ctx.fillStyle = `rgba(255,255,255,${0.03 + prand(i * 5 + 3) * 0.05})`
      ctx.beginPath(); ctx.arc(px, py, 1.2 + prand(i) * 1.8, 0, Math.PI * 2); ctx.fill()
    }
    // 斜向奶油高光
    const sheen = ctx.createLinearGradient(x, y, x + cardW, y + cardH)
    sheen.addColorStop(0, 'rgba(255,255,255,0)')
    sheen.addColorStop(0.36, 'rgba(255,255,255,0)')
    sheen.addColorStop(0.46, 'rgba(255,255,255,0.22)')
    sheen.addColorStop(0.54, 'rgba(255,255,255,0.02)')
    sheen.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = sheen
    ctx.fillRect(x, y, cardW, cardH)
    ctx.restore()
    // 边框（上亮下柔）
    const edge = ctx.createLinearGradient(0, y, 0, y + cardH)
    edge.addColorStop(0, 'rgba(255,255,255,0.68)')
    edge.addColorStop(0.5, 'rgba(255,255,255,0.28)')
    edge.addColorStop(1, 'rgba(255,255,255,0.42)')
    ctx.strokeStyle = edge
    ctx.lineWidth = 2
    roundRect(ctx, x + 1, y + 1, cardW - 2, cardH - 2, radius - 1)
    ctx.stroke()
  }

  // 逐字卡拉 OK 点亮
  ctx.font = `${weight} ${size}px ${fam}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const chars = Array.from(wrapped.join(''))
  const totalChars = Math.max(1, chars.length)
  const litCount = Math.floor(st.progress * totalChars + 0.0001)
  let charIdx = 0
  const y0 = cy - ((wrapped.length - 1) * lineH) / 2
  wrapped.forEach((wl, li) => {
    const lw = widthOf(ctx, wl)
    let px = cx - lw / 2
    const ty = y0 + li * lineH
    for (const ch of Array.from(wl)) {
      const cw = widthOf(ctx, ch)
      const lit = charIdx < litCount
      if (lit) {
        ctx.shadowColor = hexA(tintLight, 0.85)
        ctx.shadowBlur = 16
        ctx.fillStyle = mixHex(tint, '#ffffff', 0.42)
      } else {
        ctx.shadowColor = 'rgba(8,6,20,0.55)'
        ctx.shadowBlur = 8
        ctx.shadowOffsetY = 2
        ctx.fillStyle = textColor
      }
      ctx.globalAlpha = enter * (lit ? 1 : 0.82)
      ctx.fillText(ch, px, ty)
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      px += cw
      charIdx++
    }
  })
  ctx.restore()
  ctx.restore()
}

// ============================================================
// neon 霓虹描边
// ============================================================

function neonBackdrop(ctx, ms, env) {
  const { W, H, palette } = env
  const { a, b } = templateAccents(palette)
  ctx.save()
  // 压暗底图，拉出夜色
  const dark = ctx.createLinearGradient(0, 0, 0, H)
  dark.addColorStop(0, 'rgba(5,5,16,0.78)')
  dark.addColorStop(0.55, 'rgba(7,6,20,0.68)')
  dark.addColorStop(1, 'rgba(4,4,12,0.86)')
  ctx.fillStyle = dark
  ctx.fillRect(0, 0, W, H)

  // 背景霓虹光晕
  const halo = ctx.createRadialGradient(W * 0.5, H * 0.42, 40, W * 0.5, H * 0.42, H * 0.5)
  halo.addColorStop(0, hexA(a, 0.20))
  halo.addColorStop(0.5, hexA(b, 0.09))
  halo.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = halo
  ctx.fillRect(0, 0, W, H)

  // 地平线与透视网格（合成波）
  const horizon = H * 0.66
  const hg = ctx.createLinearGradient(0, horizon - 60, 0, horizon + 10)
  hg.addColorStop(0, 'rgba(0,0,0,0)')
  hg.addColorStop(0.85, hexA(b, 0.26))
  hg.addColorStop(1, hexA(a, 0.34))
  ctx.fillStyle = hg
  ctx.fillRect(0, horizon - 60, W, 70)
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, horizon, W, H - horizon)
  ctx.clip()
  ctx.strokeStyle = hexA(b, 0.28)
  ctx.lineWidth = 2
  for (let i = 1; i <= 11; i++) {
    const t = i / 11
    const y = horizon + (H - horizon) * Math.pow(t, 1.9)
    ctx.globalAlpha = 0.25 + 0.55 * t
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke()
  }
  ctx.globalAlpha = 0.6
  for (let i = -7; i <= 7; i++) {
    const xb = W / 2 + i * (W / 7)
    ctx.strokeStyle = hexA(i % 2 ? a : b, 0.24)
    ctx.beginPath(); ctx.moveTo(W / 2 + i * 26, horizon); ctx.lineTo(xb, H); ctx.stroke()
  }
  ctx.restore()

  // 扫描线
  ctx.fillStyle = 'rgba(0,0,0,0.10)'
  for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 2)
  ctx.restore()
}

function neonStrokeText(ctx, str, x, y, size, fam, a, b, alpha, strength = 1) {
  ctx.save()
  ctx.font = `800 ${Math.round(size)}px ${fam}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.globalAlpha = alpha
  // 1) 管外大光晕
  ctx.shadowColor = a
  ctx.shadowBlur = 42 * strength
  ctx.strokeStyle = hexA(a, 0.75)
  ctx.lineWidth = 11
  ctx.strokeText(str, x, y)
  // 2) 内层彩光
  ctx.shadowColor = b
  ctx.shadowBlur = 20 * strength
  ctx.strokeStyle = hexA(b, 0.85)
  ctx.lineWidth = 5.5
  ctx.strokeText(str, x, y)
  // 3) 灯管亮芯
  ctx.shadowColor = '#ffffff'
  ctx.shadowBlur = 10 * strength
  ctx.fillStyle = '#ffffff'
  ctx.fillText(str, x, y)
  ctx.shadowBlur = 0
  ctx.strokeStyle = mixHex(a, '#ffffff', 0.35)
  ctx.lineWidth = 2.4
  ctx.strokeText(str, x, y)
  ctx.restore()
}

function neonLyrics(ctx, ms, env) {
  const { W, H, cfg, palette } = env
  const mode = cfg.lyricMode || 'cards'
  const st = lyricState(env, ms)
  if (!st) return
  const { a, b } = templateAccents(palette)
  const fam = '-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif'
  const size = clamp((cfg.text?.size || 44) + 24, 48, 82)
  const lineH = size * 1.28
  const maxW = mode === 'cards' ? W * 0.74 : W * 0.84
  ctx.save()
  ctx.font = `800 ${size}px ${fam}`
  const wrapped = wrapText(ctx, st.lines[st.idx].text, maxW)
  let bw = 0
  for (const l of wrapped) bw = Math.max(bw, widthOf(ctx, l))
  const cx = W / 2
  const cy = H * 0.43
  const enter = easeOutCubic(clamp01(st.elapsed / 260))
  // 入场闪烁（确定性序列，约 0.7s 稳定）
  let flick = 1
  if (st.elapsed < 720) {
    const step = Math.floor(st.elapsed / 62)
    const seq = [0.28, 0.92, 0.45, 1, 0.62, 1, 0.85]
    flick = seq[step % seq.length]
  }
  const blockW = bw + 120
  const blockH = wrapped.length * lineH + 96

  // 上 / 下一句
  ctx.font = `600 ${Math.round(size * 0.5)}px ${fam}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (st.idx > 0) {
    ctx.save()
    ctx.globalAlpha = 0.3
    ctx.shadowColor = a; ctx.shadowBlur = 14
    ctx.fillStyle = mixHex(a, '#ffffff', 0.55)
    ctx.fillText(st.lines[st.idx - 1].text, cx, cy - blockH / 2 - 78)
    ctx.restore()
  }
  if (st.idx + 1 < st.lines.length) {
    ctx.save()
    ctx.globalAlpha = 0.42
    ctx.shadowColor = b; ctx.shadowBlur = 14
    ctx.fillStyle = mixHex(b, '#ffffff', 0.6)
    ctx.fillText(st.lines[st.idx + 1].text, cx, cy + blockH / 2 + 86)
    ctx.restore()
  }

  ctx.save()
  ctx.globalAlpha = enter * flick
  // 霓虹边框（卡片模式）
  if (mode === 'cards') {
    const x = cx - blockW / 2, y = cy - blockH / 2
    const r = clamp(cfg.card?.radius ?? 22, 18, 40) + 8
    ctx.save()
    ctx.shadowColor = a; ctx.shadowBlur = 34
    ctx.strokeStyle = hexA(a, 0.9)
    ctx.lineWidth = 4
    roundRect(ctx, x, y, blockW, blockH, r)
    ctx.stroke()
    ctx.shadowColor = b; ctx.shadowBlur = 16
    ctx.strokeStyle = hexA(b, 0.55)
    ctx.lineWidth = 1.6
    roundRect(ctx, x + 12, y + 12, blockW - 24, blockH - 24, Math.max(6, r - 10))
    ctx.stroke()
    // 角标亮点
    ctx.shadowBlur = 10
    ctx.fillStyle = '#ffffff'
    for (const [px, py] of [[x, y], [x + blockW, y], [x, y + blockH], [x + blockW, y + blockH]]) {
      ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fill()
    }
    ctx.restore()
  }
  // 主句
  const y0 = cy - ((wrapped.length - 1) * lineH) / 2
  ctx.restore()
  wrapped.forEach((wl, li) => {
    neonStrokeText(ctx, wl, cx, y0 + li * lineH, size, fam, a, b, enter * flick, 1)
  })
  ctx.save()
  ctx.globalAlpha = enter * flick

  // 底部进度灯管
  const barY = cy + blockH / 2 + 14
  const barW = Math.max(220, Math.min(blockW - 120, 560))
  ctx.save()
  ctx.lineCap = 'round'
  ctx.strokeStyle = 'rgba(255,255,255,0.14)'
  ctx.lineWidth = 5
  ctx.beginPath(); ctx.moveTo(cx - barW / 2, barY); ctx.lineTo(cx + barW / 2, barY); ctx.stroke()
  ctx.shadowColor = a; ctx.shadowBlur = 16
  ctx.strokeStyle = mixHex(a, '#ffffff', 0.35)
  ctx.beginPath(); ctx.moveTo(cx - barW / 2, barY); ctx.lineTo(cx - barW / 2 + barW * st.progress, barY); ctx.stroke()
  ctx.restore()
  ctx.restore()
  ctx.restore()
}

// ============================================================
// film 胶片怀旧
// ============================================================

function filmBackdrop(ctx, ms, env) {
  const { W, H, palette } = env
  const { warm } = templateAccents(palette)
  ctx.save()
  // 暖棕怀旧罩层
  ctx.fillStyle = 'rgba(32,18,8,0.42)'
  ctx.fillRect(0, 0, W, H)
  // 漏光
  const leak = ctx.createRadialGradient(W * 0.88, H * 0.1, 20, W * 0.88, H * 0.1, H * 0.46)
  leak.addColorStop(0, 'rgba(255,168,92,0.30)')
  leak.addColorStop(0.5, 'rgba(255,140,70,0.10)')
  leak.addColorStop(1, 'rgba(255,140,70,0)')
  ctx.fillStyle = leak
  ctx.fillRect(0, 0, W, H)
  const leak2 = ctx.createRadialGradient(W * 0.08, H * 0.86, 10, W * 0.08, H * 0.86, H * 0.34)
  leak2.addColorStop(0, hexA(warm, 0.16))
  leak2.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = leak2
  ctx.fillRect(0, 0, W, H)

  // 两侧胶片齿孔带
  const stripW = 76
  for (const side of [0, 1]) {
    const sx = side ? W - stripW : 0
    const g = ctx.createLinearGradient(sx, 0, sx + stripW, 0)
    if (side) {
      g.addColorStop(0, 'rgba(12,8,5,0.62)')
      g.addColorStop(1, 'rgba(8,5,3,0.92)')
    } else {
      g.addColorStop(0, 'rgba(8,5,3,0.92)')
      g.addColorStop(1, 'rgba(12,8,5,0.62)')
    }
    ctx.fillStyle = g
    ctx.fillRect(sx, 0, stripW, H)
  }
  // 齿孔：向下缓慢滚动（像胶片走带）
  const spacing = 108
  const offset = (ms * 0.022) % spacing
  for (let y = -spacing + offset; y < H + spacing; y += spacing) {
    for (const hx of [stripW / 2, W - stripW / 2]) {
      roundRect(ctx, hx - 17, y - 24, 34, 48, 8)
      ctx.fillStyle = 'rgba(244,226,190,0.20)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(0,0,0,0.45)'
      ctx.lineWidth = 2
      ctx.stroke()
    }
  }
  // 内框线与四角定位线
  const fx = 96, fy = 66, fw = W - 192, fh = H - 132
  ctx.strokeStyle = 'rgba(255,224,170,0.20)'
  ctx.lineWidth = 2.5
  ctx.strokeRect(fx, fy, fw, fh)
  ctx.strokeStyle = 'rgba(255,226,176,0.42)'
  ctx.lineWidth = 3
  const tick = 34
  for (const [cx, cy, dx, dy] of [[fx, fy, 1, 1], [fx + fw, fy, -1, 1], [fx, fy + fh, 1, -1], [fx + fw, fy + fh, -1, -1]]) {
    ctx.beginPath()
    ctx.moveTo(cx + dx * tick, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy + dy * tick)
    ctx.stroke()
  }

  // 帧号 + REC 指示
  const st = lyricState(env, ms)
  const frameNo = st ? st.idx + 1 : 1
  ctx.font = '600 24px "SF Mono", Menlo, Consolas, monospace'
  ctx.fillStyle = 'rgba(255,226,176,0.62)'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(`FRAME ${String(frameNo).padStart(2, '0')}`, fx + 26, fy + 34)
  const blink = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(ms / 380))
  ctx.fillStyle = `rgba(235,72,60,${blink.toFixed(3)})`
  ctx.beginPath(); ctx.arc(fx + fw - 92, fy + fh - 34, 9, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = 'rgba(255,226,176,0.62)'
  ctx.textAlign = 'right'
  ctx.fillText('REC', fx + fw - 26, fy + fh - 34)
  ctx.restore()
}

function filmLyrics(ctx, ms, env) {
  const { W, H, cfg, palette } = env
  const mode = cfg.lyricMode || 'cards'
  const st = lyricState(env, ms)
  if (!st) return
  const { a, cols } = templateAccents(palette)
  const fam = '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", serif'
  const size = clamp((cfg.text?.size || 44) + 10, 44, 74)
  const textColor = isNearWhite(cfg) ? '#ffedd2' : (cfg.text?.color || '#ffedd2')
  const lineH = size * 1.42
  const maxW = mode === 'cards' ? W * 0.66 : W * 0.78
  ctx.save()
  // 轻微片门晃动
  ctx.translate(Math.sin(ms / 1100) * 1.4, Math.sin(ms / 760) * 1.0)

  ctx.font = `600 ${Math.round(size)}px ${fam}`
  const wrapped = wrapText(ctx, st.lines[st.idx].text, maxW)
  let bw = 0
  for (const l of wrapped) bw = Math.max(bw, widthOf(ctx, l))
  const cx = W / 2
  const cy = H * 0.5
  const enter = easeOutCubic(clamp01(st.elapsed / 300))
  const bh = wrapped.length * lineH
  const padX = 64, padY = 50

  ctx.globalAlpha = enter
  if (mode === 'cards') {
    const x = cx - bw / 2 - padX, y = cy - bh / 2 - padY
    const w = bw + padX * 2, h = bh + padY * 2
    ctx.fillStyle = 'rgba(18,10,5,0.46)'
    roundRect(ctx, x, y, w, h, clamp(cfg.card?.radius ?? 22, 4, 14))
    ctx.fill()
    // 上下金线
    ctx.strokeStyle = hexA(mixHex(a, '#ffd9a0', 0.5), 0.55)
    ctx.lineWidth = 1.6
    ctx.beginPath(); ctx.moveTo(x + 22, y + 8); ctx.lineTo(x + w - 22, y + 8); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(x + 22, y + h - 8); ctx.lineTo(x + w - 22, y + h - 8); ctx.stroke()
    // 边角装饰
    ctx.strokeStyle = hexA(mixHex(a, '#ffd9a0', 0.5), 0.75)
    ctx.lineWidth = 3
    const ct = 18
    for (const [qx, qy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
      ctx.beginPath(); ctx.moveTo(qx + dx * ct, qy); ctx.lineTo(qx, qy); ctx.lineTo(qx, qy + dy * ct); ctx.stroke()
    }
  }
  // 上一句 / 下一句
  ctx.font = `500 ${Math.round(size * 0.56)}px ${fam}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const y0 = cy - ((wrapped.length - 1) * lineH) / 2
  if (st.idx > 0) {
    ctx.fillStyle = 'rgba(255,236,208,0.34)'
    ctx.fillText(st.lines[st.idx - 1].text, cx, y0 - lineH - 72)
  }
  if (st.idx + 1 < st.lines.length) {
    ctx.fillStyle = 'rgba(255,236,208,0.42)'
    ctx.fillText(st.lines[st.idx + 1].text, cx, y0 + bh + 78)
  }
  // 打字机逐字显现
  ctx.font = `600 ${Math.round(size)}px ${fam}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const chars = Array.from(wrapped.join(''))
  const revealed = Math.min(chars.length, Math.floor(st.elapsed / 44) + 1)
  let shown = 0
  let caret = null
  wrapped.forEach((wl, li) => {
    const lw = widthOf(ctx, wl)
    let px = cx - lw / 2
    const ty = y0 + li * lineH
    for (const ch of Array.from(wl)) {
      if (shown >= revealed) { caret = caret || { x: px, y: ty }; break }
      ctx.shadowColor = 'rgba(0,0,0,0.7)'
      ctx.shadowBlur = 10
      ctx.shadowOffsetY = 3
      ctx.fillStyle = textColor
      ctx.fillText(ch, px, ty)
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      px += widthOf(ctx, ch)
      shown++
    }
  })
  if (shown >= revealed) caret = { x: cx + widthOf(ctx, wrapped[wrapped.length - 1]) / 2 + 10, y: y0 + (wrapped.length - 1) * lineH }
  if (caret && st.elapsed < 1800) {
    const on = st.elapsed < 1000 || Math.floor(st.elapsed / 380) % 2 === 0
    if (on && shown < chars.length) {
      ctx.fillStyle = hexA(mixHex(a, '#ffe6b8', 0.4), 0.85)
      ctx.fillRect(caret.x, caret.y - size * 0.42, Math.max(6, size * 0.08), size * 0.84)
    }
  }
  ctx.restore()
}

function filmOverlay(ctx, ms, env) {
  const { W, H } = env
  ctx.save()
  // 暗角
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.28, W / 2, H / 2, H * 0.78)
  vg.addColorStop(0, 'rgba(26,14,6,0)')
  vg.addColorStop(1, 'rgba(26,14,6,0.58)')
  ctx.fillStyle = vg
  ctx.fillRect(0, 0, W, H)
  // 颗粒
  const frame = Math.floor(ms / 110)
  for (let i = 0; i < 320; i++) {
    const x = prand(i * 1.31 + frame * 0.17) * W
    const y = prand(i * 2.73 + frame * 0.31) * H
    const al = 0.04 + prand(i * 0.7 + frame * 0.11) * 0.11
    ctx.fillStyle = prand(i + frame) > 0.45 ? `rgba(255,236,204,${al.toFixed(3)})` : `rgba(20,12,6,${al.toFixed(3)})`
    ctx.fillRect(x, y, 2 + prand(i * 5 + frame) * 1.6, 2 + prand(i * 9 + frame) * 1.6)
  }
  // 胶片划痕（每 180ms 跳一次位置）
  const sf = Math.floor(ms / 180)
  for (let k = 0; k < 2; k++) {
    const sx = (0.12 + 0.76 * prand(sf * 3 + k * 17)) * W
    ctx.strokeStyle = `rgba(255,240,210,${0.05 + 0.05 * prand(sf + k)})`
    ctx.lineWidth = 1.2
    ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx + (prand(sf * 7 + k) - 0.5) * 8, H); ctx.stroke()
  }
  ctx.restore()
}

// ============================================================
// stage 舞台聚光
// ============================================================

function stageBackdrop(ctx, ms, env) {
  const { W, H, palette } = env
  const { a, b, warm } = templateAccents(palette)
  ctx.save()
  // 压暗舞台，拉出中心亮区
  const dark = ctx.createRadialGradient(W / 2, H * 0.42, 120, W / 2, H * 0.42, H * 0.72)
  dark.addColorStop(0, 'rgba(8,8,18,0.32)')
  dark.addColorStop(0.6, 'rgba(6,6,14,0.66)')
  dark.addColorStop(1, 'rgba(2,2,8,0.88)')
  ctx.fillStyle = dark
  ctx.fillRect(0, 0, W, H)

  // 地面反光
  const floorY = H * 0.72
  ctx.save()
  ctx.translate(W / 2, floorY)
  ctx.scale(1, 0.28)
  const fl = ctx.createRadialGradient(0, 0, 10, 0, 0, W * 0.62)
  fl.addColorStop(0, hexA(warm, 0.34))
  fl.addColorStop(0.55, hexA(a, 0.14))
  fl.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = fl
  ctx.beginPath(); ctx.arc(0, 0, W * 0.62, 0, Math.PI * 2); ctx.fill()
  ctx.restore()

  // 三束追光（缓慢摇摆，球/歌词方向）
  ctx.save()
  ctx.globalCompositeOperation = 'screen'
  const sources = [[0.16, a], [0.5, warm], [0.84, b]]
  sources.forEach(([sxN, col], i) => {
    const sx = sxN * W
    const sway = Math.sin(ms / 2300 + i * 1.6) * (110 + i * 46)
    const tx = W / 2 + sway + (i - 1) * 34
    const ty = H * 0.68
    const g = ctx.createLinearGradient(sx, 0, tx, ty)
    g.addColorStop(0, hexA(mixHex(col, '#ffffff', 0.35), 0.34))
    g.addColorStop(0.45, hexA(col, 0.12))
    g.addColorStop(1, hexA(col, 0))
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.moveTo(sx - 22, -20)
    ctx.lineTo(sx + 22, -20)
    ctx.lineTo(tx + 190 + i * 22, ty)
    ctx.lineTo(tx - 190 - i * 22, ty)
    ctx.closePath()
    ctx.fill()
  })
  // 浮尘
  for (let i = 0; i < 34; i++) {
    const drift = ((ms * (0.012 + prand(i * 7 + 1) * 0.02) + prand(i * 3 + 2) * H) % (H * 0.72))
    const x = W * 0.5 + Math.sin(ms / 3100 + i * 1.3) * (120 + prand(i * 5 + 3) * 300)
    const y = H * 0.12 + drift
    const rr = 1.6 + prand(i * 11 + 4) * 2.6
    const al = 0.10 + 0.26 * prand(i * 13 + 5) * (0.6 + 0.4 * Math.sin(ms / 900 + i))
    ctx.fillStyle = `rgba(255,244,220,${Math.max(0, al).toFixed(3)})`
    ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fill()
  }
  ctx.restore()
  ctx.restore()
}

function stageLyrics(ctx, ms, env) {
  const { W, H, cfg, palette } = env
  const mode = cfg.lyricMode || 'cards'
  const st = lyricState(env, ms)
  if (!st) return
  const { a, warm } = templateAccents(palette)
  const fam = '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", serif'
  const size = clamp((cfg.text?.size || 44) + 18, 48, 78)
  const textColor = isNearWhite(cfg) ? '#fff6e4' : (cfg.text?.color || '#fff6e4')
  const lineH = size * 1.36
  const maxW = mode === 'cards' ? W * 0.7 : W * 0.82
  ctx.save()
  ctx.font = `700 ${size}px ${fam}`
  const wrapped = wrapText(ctx, st.lines[st.idx].text, maxW)
  let bw = 0
  for (const l of wrapped) bw = Math.max(bw, widthOf(ctx, l))
  const cx = W / 2
  const cy = H * 0.44
  const enter = easeOutCubic(clamp01(st.elapsed / 480))
  const bh = wrapped.length * lineH
  const padX = 62, padY = 46

  // 聚光圈（文字背后）
  ctx.save()
  ctx.globalCompositeOperation = 'screen'
  const pool = ctx.createRadialGradient(cx, cy, 10, cx, cy, Math.max(340, bw * 0.82))
  pool.addColorStop(0, hexA(warm, 0.26))
  pool.addColorStop(0.5, hexA(a, 0.10))
  pool.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = pool
  ctx.beginPath(); ctx.arc(cx, cy, Math.max(340, bw * 0.82), 0, Math.PI * 2); ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.translate(0, (1 - enter) * 26)
  ctx.globalAlpha = enter
  const scale = 0.96 + 0.04 * enter
  ctx.translate(cx, cy); ctx.scale(scale, scale); ctx.translate(-cx, -cy)

  if (mode === 'cards') {
    const x = cx - bw / 2 - padX, y = cy - bh / 2 - padY
    const w = bw + padX * 2, h = bh + padY * 2
    const r = clamp(cfg.card?.radius ?? 22, 14, 36)
    roundRect(ctx, x, y, w, h, r)
    const g = ctx.createLinearGradient(0, y, 0, y + h)
    g.addColorStop(0, 'rgba(18,14,26,0.52)')
    g.addColorStop(1, 'rgba(12,10,20,0.32)')
    ctx.fillStyle = g
    ctx.fill()
    ctx.strokeStyle = hexA(mixHex(warm, '#ffffff', 0.35), 0.42)
    ctx.lineWidth = 1.8
    roundRect(ctx, x + 1, y + 1, w - 2, h - 2, r - 1)
    ctx.stroke()
    // 顶部光边
    const topEdge = ctx.createLinearGradient(x, y, x + w, y)
    topEdge.addColorStop(0, 'rgba(255,255,255,0)')
    topEdge.addColorStop(0.5, hexA(mixHex(warm, '#ffffff', 0.5), 0.75))
    topEdge.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.strokeStyle = topEdge
    ctx.lineWidth = 2.4
    ctx.beginPath(); ctx.moveTo(x + r, y + 1.5); ctx.lineTo(x + w - r, y + 1.5); ctx.stroke()
  }

  // 上一句 / 下一句
  ctx.font = `500 ${Math.round(size * 0.52)}px ${fam}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (st.idx > 0) {
    ctx.fillStyle = 'rgba(255,246,228,0.30)'
    ctx.fillText(st.lines[st.idx - 1].text, cx, cy - bh / 2 - padY - 78)
  }
  if (st.idx + 1 < st.lines.length) {
    ctx.fillStyle = 'rgba(255,246,228,0.42)'
    ctx.fillText(st.lines[st.idx + 1].text, cx, cy + bh / 2 + padY + 84)
  }

  // 主句（暖光 + 扫光）
  const y0 = cy - ((wrapped.length - 1) * lineH) / 2
  ctx.font = `700 ${size}px ${fam}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = hexA(mixHex(warm, a, 0.4), 0.8)
  ctx.shadowBlur = 30
  ctx.fillStyle = textColor
  wrapped.forEach((wl, li) => ctx.fillText(wl, cx, y0 + li * lineH))
  ctx.shadowBlur = 0
  // 扫光带
  const sweepP = ((ms % 3200) / 3200)
  const sweepX = cx - bw / 2 - 160 + sweepP * (bw + 320)
  ctx.save()
  ctx.beginPath()
  ctx.rect(cx - bw / 2 - 10, cy - bh / 2 - 10, bw + 20, bh + 20)
  ctx.clip()
  const sw = ctx.createLinearGradient(sweepX - 90, 0, sweepX + 90, 0)
  sw.addColorStop(0, 'rgba(255,255,255,0)')
  sw.addColorStop(0.5, 'rgba(255,255,255,0.16)')
  sw.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = sw
  ctx.fillRect(cx - bw / 2 - 10, cy - bh / 2 - 10, bw + 20, bh + 20)
  ctx.restore()

  // 进度金线
  const lineY = cy + bh / 2 + padY + 22
  const lineW = Math.max(240, Math.min(bw + 40, 620))
  ctx.save()
  ctx.lineCap = 'round'
  ctx.strokeStyle = 'rgba(255,246,228,0.16)'
  ctx.lineWidth = 4
  ctx.beginPath(); ctx.moveTo(cx - lineW / 2, lineY); ctx.lineTo(cx + lineW / 2, lineY); ctx.stroke()
  ctx.shadowColor = warm; ctx.shadowBlur = 14
  ctx.strokeStyle = hexA(warm, 0.9)
  ctx.beginPath(); ctx.moveTo(cx - lineW / 2, lineY); ctx.lineTo(cx - lineW / 2 + lineW * st.progress, lineY); ctx.stroke()
  ctx.restore()

  ctx.restore()
  ctx.restore()
}

function stageOverlay(ctx, ms, env) {
  const { W, H } = env
  ctx.save()
  // 幕布两侧压暗 + 竖褶
  const l = ctx.createLinearGradient(0, 0, 200, 0)
  l.addColorStop(0, 'rgba(2,2,8,0.72)')
  l.addColorStop(1, 'rgba(2,2,8,0)')
  ctx.fillStyle = l
  ctx.fillRect(0, 0, 200, H)
  const r = ctx.createLinearGradient(W, 0, W - 200, 0)
  r.addColorStop(0, 'rgba(2,2,8,0.72)')
  r.addColorStop(1, 'rgba(2,2,8,0)')
  ctx.fillStyle = r
  ctx.fillRect(W - 200, 0, 200, H)
  for (let i = 0; i < 4; i++) {
    ctx.strokeStyle = `rgba(0,0,0,${0.16 - i * 0.02})`
    ctx.lineWidth = 8
    ctx.beginPath()
    ctx.moveTo(18 + i * 34, 0)
    ctx.quadraticCurveTo(34 + i * 34, H / 2, 20 + i * 36, H)
    ctx.stroke()
  }
  // 暗角
  const vg = ctx.createRadialGradient(W / 2, H * 0.45, H * 0.3, W / 2, H / 2, H * 0.78)
  vg.addColorStop(0, 'rgba(0,0,0,0)')
  vg.addColorStop(1, 'rgba(0,0,0,0.5)')
  ctx.fillStyle = vg
  ctx.fillRect(0, 0, W, H)
  ctx.restore()
}

// ============================================================
// clean 极简卡片
// ============================================================

function cleanBackdrop(ctx, ms, env) {
  const { W, H, palette } = env
  const { a, cols } = templateAccents(palette)
  ctx.save()
  // 大留白几何：右上巨型圆环 + 左下点阵 + 左侧细线
  ctx.strokeStyle = hexA(mixHex(cols[0], '#ffffff', 0.2), 0.16)
  ctx.lineWidth = 2
  ctx.beginPath(); ctx.arc(W * 0.92, H * 0.14, 250 + Math.sin(ms / 5200) * 6, 0, Math.PI * 2); ctx.stroke()
  ctx.strokeStyle = hexA(mixHex(cols[2] || cols[0], '#ffffff', 0.2), 0.12)
  ctx.beginPath(); ctx.arc(W * 0.92, H * 0.14, 180, 0, Math.PI * 2); ctx.stroke()
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      ctx.fillStyle = hexA(mixHex(cols[1] || cols[0], '#ffffff', 0.3), 0.22)
      ctx.beginPath(); ctx.arc(104 + gx * 26, H * 0.8 + gy * 26, 3, 0, Math.PI * 2); ctx.fill()
    }
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.12)'
  ctx.lineWidth = 1.5
  ctx.beginPath(); ctx.moveTo(74, H * 0.16); ctx.lineTo(74, H * 0.84); ctx.stroke()
  ctx.fillStyle = hexA(a, 0.75)
  ctx.beginPath(); ctx.arc(74, H * 0.16, 5, 0, Math.PI * 2); ctx.fill()
  ctx.restore()
}

function cleanLyrics(ctx, ms, env) {
  const { W, H, cfg, palette } = env
  const mode = cfg.lyricMode || 'cards'
  const st = lyricState(env, ms)
  if (!st) return
  const { cols, a } = templateAccents(palette)
  const fam = '-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif'
  const size = clamp((cfg.text?.size || 44) + 22, 48, 78)
  const lineH = size * 1.28
  const cx = W / 2
  const cy = H * 0.46
  const enter = easeOutCubic(clamp01(st.elapsed / 400))
  const maxW = mode === 'cards' ? W * 0.68 : W * 0.76
  ctx.save()
  ctx.font = `800 ${size}px ${fam}`
  const wrapped = wrapText(ctx, st.lines[st.idx].text, maxW)
  let bw = 0
  for (const l of wrapped) bw = Math.max(bw, widthOf(ctx, l))
  const bh = wrapped.length * lineH
  const padX = 58, padY = 54
  const cardW = mode === 'cards' ? Math.max(bw + padX * 2, 420) : bw
  const cardH = mode === 'cards' ? bh + padY * 2 + 76 : bh
  const cardX = cx - cardW / 2
  const cardY = cy - cardH / 2
  const ink = defaultTextColor(cfg) ? '#241f36' : (cfg.text?.color || '#241f36')
  const paper = mixHex(cols[st.idx % cols.length], '#ffffff', 0.28)
  const accent = a
  const radius = clamp(cfg.card?.radius ?? 22, 12, 36)

  ctx.save()
  ctx.translate(0, (1 - enter) * 32)
  ctx.globalAlpha = enter

  if (mode === 'cards') {
    // 柔和投影
    ctx.save()
    ctx.shadowColor = 'rgba(6,4,18,0.5)'
    ctx.shadowBlur = 52
    ctx.shadowOffsetY = 24
    roundRect(ctx, cardX, cardY, cardW, cardH, radius)
    ctx.fillStyle = paper
    ctx.fill()
    ctx.restore()
    // 纸面（轻微渐变 + 淡纹理）
    roundRect(ctx, cardX, cardY, cardW, cardH, radius)
    const pg = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH)
    pg.addColorStop(0, mixHex(paper, '#ffffff', 0.35))
    pg.addColorStop(1, paper)
    ctx.fillStyle = pg
    ctx.fill()
    ctx.save()
    roundRect(ctx, cardX, cardY, cardW, cardH, radius)
    ctx.clip()
    ctx.fillStyle = 'rgba(255,255,255,0.35)'
    ctx.fillRect(cardX, cardY, cardW, 3)
    // 左侧色条
    ctx.fillStyle = hexA(accent, 0.9)
    ctx.fillRect(cardX, cardY, 10, cardH)
    ctx.restore()
    // 编号
    ctx.font = '700 24px "SF Mono", Menlo, Consolas, monospace'
    ctx.fillStyle = hexA(ink, 0.5)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(`${String(st.idx + 1).padStart(2, '0')} / ${String(st.lines.length).padStart(2, '0')}`, cardX + padX, cardY + 40)
    // 进度条
    const barY = cardY + cardH - 34
    const barX = cardX + padX, barW = cardW - padX * 2
    ctx.fillStyle = hexA(ink, 0.14)
    roundRect(ctx, barX, barY, barW, 5, 3)
    ctx.fill()
    ctx.fillStyle = hexA(accent, 0.95)
    roundRect(ctx, barX, barY, Math.max(6, barW * st.progress), 5, 3)
    ctx.fill()
  } else {
    // 纯文字模式：底色深，用浅色墨；进度条放在文字下方
    const barW = Math.min(420, Math.max(220, bw))
    ctx.fillStyle = 'rgba(255,255,255,0.15)'
    roundRect(ctx, cx - barW / 2, cy + bh / 2 + 44, barW, 5, 3)
    ctx.fill()
    ctx.fillStyle = hexA(accent, 0.95)
    roundRect(ctx, cx - barW / 2, cy + bh / 2 + 44, Math.max(6, barW * st.progress), 5, 3)
    ctx.fill()
  }

  // 上一句 / 下一句（卡片外浅色小字）
  ctx.font = `500 ${Math.round(size * 0.5)}px ${fam}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (st.idx > 0) {
    ctx.fillStyle = 'rgba(255,255,255,0.28)'
    ctx.fillText(st.lines[st.idx - 1].text, cx, cardY - 68)
  }
  if (st.idx + 1 < st.lines.length) {
    ctx.fillStyle = 'rgba(255,255,255,0.46)'
    ctx.fillText(st.lines[st.idx + 1].text, cx, cardY + cardH + 72)
  }

  // 逐字点亮（卡片模式用深色墨，纯文字模式用浅色字）
  ctx.font = `800 ${size}px ${fam}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const plainColor = cfg.text?.color || '#ffffff'
  const chars = Array.from(wrapped.join(''))
  const totalChars = Math.max(1, chars.length)
  const litCount = Math.floor(st.progress * totalChars + 0.0001)
  const textX = cx - bw / 2
  const y0 = cy + (mode === 'cards' ? 22 : 0) - ((wrapped.length - 1) * lineH) / 2
  let ci = 0
  wrapped.forEach((wl, li) => {
    let px = textX
    const ty = y0 + li * lineH
    for (const ch of Array.from(wl)) {
      const lit = ci < litCount
      ctx.fillStyle = mode === 'cards' ? hexA(ink, lit ? 1 : 0.28) : hexA(plainColor, lit ? 1 : 0.32)
      ctx.fillText(ch, px, ty)
      px += widthOf(ctx, ch)
      ci++
    }
  })
  ctx.restore()
  ctx.restore()
}

// ============================================================
// wind 风铃挂卡
// ============================================================

const windRodY = (xN, H) => H * 0.255 + H * 0.03 * (1 - Math.pow(2 * xN - 1, 2))

function windBackdrop(ctx, ms, env) {
  const { W, H, palette, cfg } = env
  const { cols } = templateAccents(palette)
  ctx.save()
  // 柔光雾团（比 mist 更克制）
  for (let i = 0; i < 5; i++) {
    const bx = (0.14 + 0.72 * prand(i * 9 + 2)) * W + Math.sin(ms / 5200 + i * 1.4) * 46
    const by = (0.2 + 0.62 * prand(i * 13 + 5)) * H + Math.cos(ms / 6100 + i) * 36
    const r = H * 0.15 * (0.8 + prand(i * 3 + 1) * 0.7)
    const c = mixHex(cols[i % cols.length], '#ffffff', 0.22)
    const g = ctx.createRadialGradient(bx, by, 0, bx, by, r)
    g.addColorStop(0, hexA(c, 0.20))
    g.addColorStop(0.55, hexA(c, 0.06))
    g.addColorStop(1, hexA(c, 0))
    ctx.fillStyle = g
    ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill()
  }

  // 弧形黄铜挂杆
  ctx.save()
  ctx.lineCap = 'round'
  const x0 = W * 0.065, x1 = W * 0.935
  const rodPath = () => {
    ctx.beginPath()
    ctx.moveTo(x0, windRodY(0.065, H))
    ctx.quadraticCurveTo(W * 0.5, H * 0.255 + H * 0.03 + H * 0.018, x1, windRodY(0.935, H))
  }
  ctx.shadowColor = 'rgba(0,0,0,0.45)'
  ctx.shadowBlur = 14
  ctx.shadowOffsetY = 6
  ctx.strokeStyle = '#a9793a'
  ctx.lineWidth = 11
  rodPath(); ctx.stroke()
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0
  const brass = ctx.createLinearGradient(0, H * 0.24, 0, H * 0.3)
  brass.addColorStop(0, '#f8e2ad')
  brass.addColorStop(0.5, '#d3a45a')
  brass.addColorStop(1, '#9c6f33')
  ctx.strokeStyle = brass
  ctx.lineWidth = 8
  rodPath(); ctx.stroke()
  ctx.strokeStyle = 'rgba(255,255,255,0.5)'
  ctx.lineWidth = 2
  rodPath(); ctx.stroke()
  // 两端圆头
  for (const ex of [x0, x1]) {
    const ey = windRodY(ex / W, H)
    ctx.fillStyle = '#c0914a'
    ctx.beginPath(); ctx.arc(ex, ey, 11, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = 'rgba(255,240,200,0.6)'
    ctx.beginPath(); ctx.arc(ex - 3, ey - 3, 4, 0, Math.PI * 2); ctx.fill()
  }
  ctx.restore()

  // 虹彩气泡球
  if (cfg.ball?.enabled !== false) {
    const R = clamp(((cfg.ball?.size || 160) / 2) * 1.08, 50, 124)
    const cx = W * 0.5 + Math.sin(ms / 1700) * 22
    const cy = H * 0.745 + Math.cos(ms / 1400) * 12
    const breathe = 1 + 0.035 * Math.sin(ms / 1500)
    const rr = R * breathe
    ctx.save()
    const glow = ctx.createRadialGradient(cx, cy, rr * 0.4, cx, cy, rr * 1.9)
    glow.addColorStop(0, hexA(mixHex(cols[0], '#ffffff', 0.3), 0.22))
    glow.addColorStop(0.55, hexA(cols[2] || cols[1], 0.10))
    glow.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = glow
    ctx.beginPath(); ctx.arc(cx, cy, rr * 1.9, 0, Math.PI * 2); ctx.fill()
    const g = ctx.createRadialGradient(cx - rr * 0.32, cy - rr * 0.34, rr * 0.08, cx, cy, rr)
    g.addColorStop(0, 'rgba(255,255,255,0.45)')
    g.addColorStop(0.4, 'rgba(255,240,250,0.12)')
    g.addColorStop(0.75, 'rgba(190,220,255,0.14)')
    g.addColorStop(1, 'rgba(200,170,240,0.28)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.fill()
    const rim = ctx.createLinearGradient(cx - rr, cy - rr, cx + rr, cy + rr)
    rim.addColorStop(0, hexA(vivid(cols[0], 0.8, 70), 0.9))
    rim.addColorStop(0.5, hexA(vivid(cols[2] || cols[1], 0.8, 72), 0.85))
    rim.addColorStop(1, hexA(vivid(cols[1] || cols[0], 0.8, 70), 0.9))
    ctx.strokeStyle = rim
    ctx.lineWidth = 3
    ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.stroke()
    ctx.save()
    ctx.translate(cx - rr * 0.34, cy - rr * 0.38)
    ctx.rotate(-0.5)
    ctx.fillStyle = 'rgba(255,255,255,0.78)'
    ctx.beginPath(); ctx.ellipse(0, 0, rr * 0.24, rr * 0.11, 0, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
    ctx.strokeStyle = 'rgba(255,255,255,0.4)'
    ctx.lineWidth = 2
    ctx.beginPath(); ctx.arc(cx + rr * 0.28, cy + rr * 0.22, rr * 0.36, -0.3, 0.9); ctx.stroke()
    ctx.restore()
  }
  ctx.restore()
}

function drawHangingCharCard(ctx, { hx, hy, len, angle, cw, ch, color, ch2, textColor, fontSize, radius, pulse, alpha }) {
  ctx.save()
  ctx.translate(hx, hy)
  ctx.rotate(angle)
  ctx.globalAlpha = alpha
  // 吊线
  ctx.strokeStyle = 'rgba(18,14,28,0.55)'
  ctx.lineWidth = 2.5
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, len); ctx.stroke()
  // 挂点黑珠 + 顶珠
  ctx.fillStyle = 'rgba(20,16,30,0.82)'
  ctx.beginPath(); ctx.arc(0, 0, 6.5, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = 'rgba(255,255,255,0.35)'
  ctx.beginPath(); ctx.arc(0, len, 4, 0, Math.PI * 2); ctx.fill()

  const r = radius
  const y = len
  if (pulse > 0.02) {
    ctx.shadowColor = hexA(mixHex(color, '#ffffff', 0.3), 0.85 * pulse)
    ctx.shadowBlur = 26 * pulse
  }
  roundRect(ctx, -cw / 2, y, cw, ch, r)
  const g = ctx.createLinearGradient(0, y, 0, y + ch)
  g.addColorStop(0, hexA(mixHex(color, '#ffffff', 0.4), 0.95))
  g.addColorStop(0.48, hexA(color, 0.88))
  g.addColorStop(1, hexA(mixHex(color, '#1a1228', 0.22), 0.8))
  ctx.fillStyle = g
  ctx.fill()
  ctx.shadowBlur = 0
  // 玻璃高光斜带
  ctx.save()
  roundRect(ctx, -cw / 2, y, cw, ch, r)
  ctx.clip()
  const hl = ctx.createLinearGradient(-cw / 2, y, cw / 2, y + ch)
  hl.addColorStop(0, 'rgba(255,255,255,0)')
  hl.addColorStop(0.34, 'rgba(255,255,255,0)')
  hl.addColorStop(0.45, 'rgba(255,255,255,0.42)')
  hl.addColorStop(0.56, 'rgba(255,255,255,0.04)')
  hl.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = hl
  ctx.fillRect(-cw / 2, y, cw, ch)
  ctx.fillStyle = 'rgba(255,255,255,0.35)'
  ctx.fillRect(-cw / 2 + 4, y + 4, cw - 8, 2.5)
  ctx.restore()
  ctx.strokeStyle = 'rgba(255,255,255,0.62)'
  ctx.lineWidth = 1.8
  roundRect(ctx, -cw / 2 + 1, y + 1, cw - 2, ch - 2, Math.max(2, r - 1))
  ctx.stroke()
  // 卡底小珠
  ctx.fillStyle = 'rgba(20,16,30,0.75)'
  ctx.beginPath(); ctx.arc(0, y + ch + 10, 5.5, 0, Math.PI * 2); ctx.fill()

  // 单字
  if (ch2) {
    ctx.font = `700 ${Math.round(fontSize)}px -apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = 'rgba(16,10,34,0.6)'
    ctx.shadowBlur = 8
    ctx.shadowOffsetY = 2
    ctx.fillStyle = textColor
    ctx.fillText(ch2, 0, y + ch / 2 + 2)
  }
  ctx.restore()
}

function windLyrics(ctx, ms, env) {
  const { W, H, cfg, palette } = env
  const mode = cfg.lyricMode || 'cards'
  const st = lyricState(env, ms)
  if (!st) return
  const { cols } = templateAccents(palette)
  const textColor = cfg.text?.color || '#ffffff'
  const chars = Array.from(String(st.lines[st.idx].text || '').replace(/\s/g, ''))
  if (!chars.length) return
  const n = chars.length
  const availW = W * 0.86
  const gap = n <= 8 ? 16 : n <= 11 ? 11 : 7
  const cw = clamp((availW - gap * (n - 1)) / n, 42, 112)
  const ch = clamp(cw * 1.72, 104, 186)
  const totalW = n * cw + (n - 1) * gap
  const x0 = (W - totalW) / 2
  const radius = clamp(cfg.card?.radius ?? 22, 12, 26)
  const swingAmp = clamp(((cfg.card?.swing ?? 5) * Math.PI) / 180 * 1.5, 0.04, 0.24)
  const pulse = beatPulse(cfg.rhythm, ms)
  const enter = easeOutCubic(clamp01(st.elapsed / 540))
  const stringLen = H * 0.052
  const fontSize = Math.min(cw * 0.56, 58)
  const isCards = mode === 'cards'

  // 下一句预览
  if (st.idx + 1 < st.lines.length) {
    ctx.save()
    ctx.font = '500 30px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = 'rgba(255,255,255,0.4)'
    ctx.shadowColor = 'rgba(8,6,20,0.5)'
    ctx.shadowBlur = 8
    ctx.fillText(st.lines[st.idx + 1].text, W / 2, H * 0.87)
    ctx.restore()
  }

  // 超长句（>12 字 / 英文长句）：整句挂在宽横卡上，避免逐字窄卡挤成一条
  if (n > 12) {
    const fam = '-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif'
    const fontSize = clamp((cfg.text?.size || 44) * 0.92, 34, 46)
    ctx.save()
    ctx.font = `700 ${fontSize}px ${fam}`
    const wrapped = wrapText(ctx, st.lines[st.idx].text, W * 0.68)
    let tw = 0
    for (const l of wrapped) tw = Math.max(tw, widthOf(ctx, l))
    const cardW = Math.min(W * 0.84, tw + 104)
    const cardH = wrapped.length * fontSize * 1.38 + 92
    const hy = windRodY(0.5, H)
    const angle = swingAmp * Math.sin(ms / 640) * (0.75 + 0.45 * pulse)
    ctx.translate(W / 2, hy)
    ctx.rotate(angle)
    ctx.globalAlpha = Math.min(1, enter * 1.05)
    const len = stringLen * enter
    ctx.strokeStyle = 'rgba(18,14,28,0.55)'
    ctx.lineWidth = 2.5
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, len); ctx.stroke()
    ctx.fillStyle = 'rgba(20,16,30,0.82)'
    ctx.beginPath(); ctx.arc(0, 0, 6.5, 0, Math.PI * 2); ctx.fill()
    const rr = radius + 4
    if (pulse > 0.02) {
      ctx.shadowColor = hexA(cols[st.idx % cols.length], 0.85 * pulse)
      ctx.shadowBlur = 26 * pulse
    }
    roundRect(ctx, -cardW / 2, len, cardW, cardH, rr)
    const g = ctx.createLinearGradient(0, len, 0, len + cardH)
    g.addColorStop(0, 'rgba(255,255,255,0.26)')
    g.addColorStop(0.45, hexA(cols[st.idx % cols.length], 0.30))
    g.addColorStop(1, hexA(cols[(st.idx + 1) % cols.length], 0.24))
    ctx.fillStyle = g
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.strokeStyle = 'rgba(255,255,255,0.62)'
    ctx.lineWidth = 1.8
    roundRect(ctx, -cardW / 2 + 1, len + 1, cardW - 2, cardH - 2, Math.max(2, rr - 1))
    ctx.stroke()
    ctx.fillStyle = 'rgba(20,16,30,0.75)'
    ctx.beginPath(); ctx.arc(0, len + cardH + 10, 5.5, 0, Math.PI * 2); ctx.fill()
    ctx.font = `700 ${fontSize}px ${fam}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = 'rgba(16,10,34,0.6)'
    ctx.shadowBlur = 8
    ctx.shadowOffsetY = 2
    ctx.fillStyle = textColor
    const ty0 = len + cardH / 2 - ((wrapped.length - 1) * fontSize * 1.38) / 2 + 2
    wrapped.forEach((l, i) => ctx.fillText(l, 0, ty0 + i * fontSize * 1.38))
    ctx.restore()
    return
  }

  for (let i = 0; i < n; i++) {
    const cx = x0 + cw / 2 + i * (cw + gap)
    const hx = cx
    const hy = windRodY(hx / W, H)
    const phase = i * 0.66
    const swing = swingAmp * Math.sin(ms / 640 + phase) * (0.75 + 0.45 * pulse)
    const entrySwing = (1 - enter) * 0.22 * Math.sin(st.elapsed / 150 + i * 0.9)
    const angle = swing + entrySwing
    const len = stringLen * enter
    const color = cols[i % cols.length]
    const alpha = Math.min(1, enter * 1.05)
    if (isCards) {
      drawHangingCharCard(ctx, {
        hx, hy, len, angle, cw, ch, color, ch2: chars[i], textColor, fontSize, radius, pulse, alpha,
      })
    } else {
      // 纯文字模式：只有吊线与悬挂单字
      ctx.save()
      ctx.translate(hx, hy)
      ctx.rotate(angle)
      ctx.globalAlpha = alpha
      ctx.strokeStyle = 'rgba(18,14,28,0.55)'
      ctx.lineWidth = 2.5
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, len + ch * 0.4); ctx.stroke()
      ctx.fillStyle = 'rgba(20,16,30,0.8)'
      ctx.beginPath(); ctx.arc(0, 0, 6.5, 0, Math.PI * 2); ctx.fill()
      ctx.font = `700 ${Math.round(cw * 0.72)}px -apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.shadowColor = 'rgba(8,6,20,0.6)'
      ctx.shadowBlur = 10
      ctx.shadowOffsetY = 2
      ctx.fillStyle = textColor
      ctx.fillText(chars[i], 0, len + ch * 0.5)
      ctx.restore()
    }
  }
}

function windOverlay(ctx, ms, env) {
  const { W, H } = env
  ctx.save()
  const vg = ctx.createRadialGradient(W / 2, H * 0.5, H * 0.34, W / 2, H / 2, H * 0.8)
  vg.addColorStop(0, 'rgba(10,8,22,0)')
  vg.addColorStop(1, 'rgba(10,8,22,0.42)')
  ctx.fillStyle = vg
  ctx.fillRect(0, 0, W, H)
  ctx.restore()
}

// ============================================================
// 分发
// ============================================================

function neonOverlay(ctx, ms, env) {
  const { W, H } = env
  ctx.save()
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.34, W / 2, H / 2, H * 0.8)
  vg.addColorStop(0, 'rgba(0,0,0,0)')
  vg.addColorStop(1, 'rgba(0,0,0,0.46)')
  ctx.fillStyle = vg
  ctx.fillRect(0, 0, W, H)
  ctx.restore()
}


// ============================================================
// aurora 极光星轨（v3.110 / P2-74）
// 深空底 + 三层极光带 + 星点；歌词是发光的星座字，下方一串点连成星轨。
// ============================================================

function auroraBackdrop(ctx, ms, env) {
  const { W, H, palette } = env
  const { a, b, cols, warm } = templateAccents(palette)
  ctx.save()
  const sky = ctx.createLinearGradient(0, 0, 0, H)
  sky.addColorStop(0, mixHex('#070b1e', cols[0], 0.14))
  sky.addColorStop(0.55, '#0a1129')
  sky.addColorStop(1, mixHex('#090f22', cols[2] || cols[0], 0.1))
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, W, H)
  // 星点：位置固定，亮度按各自相位闪
  for (let i = 0; i < 120; i++) {
    const x = prand(i + 3) * W
    const y = prand(i + 71) * H * 0.88
    const tw = 0.5 + 0.5 * Math.sin(ms / (900 + prand(i + 5) * 1400) + i * 1.7)
    ctx.fillStyle = hexA('#ffffff', 0.18 + 0.55 * tw * (0.35 + prand(i + 11) * 0.65))
    ctx.beginPath(); ctx.arc(x, y, 0.8 + prand(i + 31) * 1.9, 0, Math.PI * 2); ctx.fill()
  }
  // 极光带：三条模糊的宽幅波浪（像发光的雾），再叠几条细亮丝
  ctx.globalCompositeOperation = 'lighter'
  const tints = [a, mixHex(b, '#7fe7ff', 0.35), warm]
  const waveY = (x, k, amp) => H * (0.3 + k * 0.075)
    + Math.sin(x / (190 + k * 52) + ms / (3000 + k * 820) + k * 1.9) * amp
    + Math.sin(x / 63 - ms / (4600 + k * 600)) * amp * 0.32
  for (let k = 0; k < 3; k++) {
    const amp = H * (0.05 + k * 0.016)
    const tint = tints[k]
    const baseY = H * (0.3 + k * 0.075)
    const g = ctx.createLinearGradient(0, baseY - amp * 4, 0, baseY + amp * 10)
    g.addColorStop(0, hexA(tint, 0))
    g.addColorStop(0.3, hexA(tint, 0.2))
    g.addColorStop(0.6, hexA(mixHex(tint, '#9ff2ff', 0.45), 0.1))
    g.addColorStop(1, hexA(tint, 0))
    ctx.fillStyle = g
    ctx.filter = 'blur(26px)'
    ctx.beginPath()
    ctx.moveTo(-12, H)
    for (let x = -12; x <= W + 12; x += 16) ctx.lineTo(x, waveY(x, k, amp))
    ctx.lineTo(W + 12, H)
    ctx.closePath(); ctx.fill()
    ctx.filter = 'none'
    // 细亮丝：同一波形的极高光
    ctx.strokeStyle = hexA(mixHex(tint, '#ffffff', 0.55), 0.5)
    ctx.lineWidth = 1.6
    ctx.beginPath()
    for (let x = -12; x <= W + 12; x += 16) {
      const y = waveY(x, k, amp) + amp * 0.55
      if (x === -12) ctx.moveTo(x, y); else ctx.lineTo(x, y)
    }
    ctx.stroke()
  }
  ctx.globalCompositeOperation = 'source-over'
  // 地平线光晕
  const hg = ctx.createRadialGradient(W * 0.5, H * 0.83, 8, W * 0.5, H * 0.83, H * 0.4)
  hg.addColorStop(0, hexA(mixHex(a, '#ffffff', 0.3), 0.2))
  hg.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = hg
  ctx.fillRect(0, H * 0.58, W, H * 0.42)
  ctx.restore()
}

function auroraLyrics(ctx, ms, env) {
  const { W, H, cfg, palette } = env
  const st = lyricState(env, ms)
  if (!st) return
  const { a, b, cols } = templateAccents(palette)
  const fam = '-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif'
  const size = clamp((cfg.text?.size || 44) + 26, 50, 86)
  const lineH = size * 1.3
  const maxW = W * 0.74
  ctx.save()
  ctx.font = `700 ${size}px ${fam}`
  const wrapped = wrapText(ctx, st.lines[st.idx].text, maxW)
  let bw = 0
  for (const l of wrapped) bw = Math.max(bw, widthOf(ctx, l))
  const cx = W / 2
  const cy = H * 0.6
  const totalChars = Math.max(1, wrapped.join('').length)
  const lit = Math.floor(st.progress * totalChars + 0.0001)
  const enter = easeOutCubic(clamp01(st.elapsed / 420))
  ctx.globalAlpha = enter
  // 文字底衬：一块被压暗的夜空，保证极光再亮歌词也读得清
  const scrimTop = cy - size * 2.2
  const scrimH = size * 5.4
  const scrim = ctx.createLinearGradient(0, scrimTop, 0, scrimTop + scrimH)
  scrim.addColorStop(0, 'rgba(5,10,24,0)')
  scrim.addColorStop(0.2, 'rgba(5,10,24,0.46)')
  scrim.addColorStop(0.62, 'rgba(5,10,24,0.46)')
  scrim.addColorStop(1, 'rgba(5,10,24,0)')
  ctx.fillStyle = scrim
  ctx.fillRect(0, scrimTop, W, scrimH)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  // 星座连线（字下方）：亮点数量跟着唱到的字走
  const railY = cy + ((wrapped.length - 1) * lineH) / 2 + size * 0.92
  const x0 = cx - bw / 2, x1 = cx + bw / 2
  ctx.strokeStyle = hexA(mixHex(a, '#ffffff', 0.25), 0.4)
  ctx.lineWidth = 1.6
  ctx.beginPath(); ctx.moveTo(x0, railY); ctx.lineTo(x1, railY); ctx.stroke()
  const dots = 18
  for (let i = 0; i < dots; i++) {
    const px = x0 + ((x1 - x0) * i) / (dots - 1)
    const on = i / (dots - 1) <= st.progress + 0.02
    const rad = on ? 2.6 + 1.4 * Math.sin(ms / 240 + i) : 1.5
    if (on) {
      ctx.shadowColor = hexA(mixHex(b, '#bfe9ff', 0.4), 0.9)
      ctx.shadowBlur = 14
    }
    ctx.fillStyle = hexA(on ? mixHex(b, '#ffffff', 0.35) : '#8ea0c8', on ? 0.95 : 0.3)
    ctx.beginPath(); ctx.arc(px, railY, rad, 0, Math.PI * 2); ctx.fill()
    ctx.shadowBlur = 0
  }
  // 正文：发光白字，逐字点亮
  let ci = 0
  wrapped.forEach((wl, li) => {
    let px = cx - bw / 2
    const ty = cy - ((wrapped.length - 1) * lineH) / 2 + li * lineH
    for (const ch of Array.from(wl)) {
      const isLit = ci < lit
      ctx.shadowColor = hexA(cols[0] || a, isLit ? 0.7 : 0.25)
      ctx.shadowBlur = isLit ? 28 : 8
      ctx.fillStyle = hexA(isLit ? '#ffffff' : '#c2d3f4', isLit ? 1 : 0.62)
      ctx.fillText(ch, px, ty)
      px += widthOf(ctx, ch)
      ci++
    }
  })
  ctx.shadowBlur = 0
  // 上一句 / 下一句
  ctx.textAlign = 'center'
  ctx.font = `500 ${Math.round(size * 0.46)}px ${fam}`
  if (st.idx > 0) {
    ctx.fillStyle = 'rgba(160,180,220,0.34)'
    ctx.fillText(st.lines[st.idx - 1].text, cx, cy - ((wrapped.length - 1) * lineH) / 2 - size * 0.86)
  }
  if (st.idx + 1 < st.lines.length) {
    ctx.fillStyle = 'rgba(190,210,245,0.46)'
    ctx.fillText(st.lines[st.idx + 1].text, cx, railY + size * 0.86)
  }
  ctx.restore()
}

function auroraOverlay(ctx, ms, env) {
  const { W, H } = env
  ctx.save()
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.28, W / 2, H / 2, H * 0.78)
  vg.addColorStop(0, 'rgba(0,0,0,0)')
  vg.addColorStop(1, 'rgba(2,4,14,0.55)')
  ctx.fillStyle = vg
  ctx.fillRect(0, 0, W, H)
  ctx.restore()
}

// ============================================================
// candy 糖果甜系（v3.110 / P2-74）
// 奶油底色 + 彩色圆点与软糖；歌词写在会轻微摇晃的糖果药丸卡上。
// ============================================================

function candyBackdrop(ctx, ms, env) {
  const { W, H, palette } = env
  const { cols, a, b, warm } = templateAccents(palette)
  ctx.save()
  const bg = ctx.createLinearGradient(0, 0, W * 0.35, H)
  bg.addColorStop(0, mixHex(cols[1] || cols[0], '#fffaf2', 0.4))
  bg.addColorStop(0.55, mixHex(cols[0], '#fff2f7', 0.34))
  bg.addColorStop(1, mixHex(cols[3] || cols[0], '#fff6e4', 0.32))
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)
  // 大块柔光
  for (const [gx, gy, gr, c, al] of [[W * 0.16, H * 0.14, W * 0.46, a, 0.34], [W * 0.88, H * 0.3, W * 0.4, b, 0.28], [W * 0.46, H * 0.9, W * 0.55, warm, 0.3]]) {
    const g = ctx.createRadialGradient(gx, gy, 4, gx, gy, gr)
    g.addColorStop(0, hexA(c, al))
    g.addColorStop(1, hexA(c, 0))
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
  }
  // 圆点阵（缓慢漂移）
  const dotCols = [a, b, warm, cols[2] || a]
  for (let r = 0; r < 14; r++) {
    for (let c = 0; c < 9; c++) {
      const off = (r % 2) * 32
      const x = ((c * (W / 8) + off + ms / 120) % (W + 120)) - 60
      const y = 60 + r * 62 + Math.sin(ms / 1500 + r + c) * 6
      ctx.fillStyle = hexA(dotCols[(r + c) % dotCols.length], 0.3)
      ctx.beginPath(); ctx.arc(x, y, 6 + ((r + c) % 3) * 2.4, 0, Math.PI * 2); ctx.fill()
    }
  }
  // 漂浮软糖：椭圆 + 高光 + 糖霜点
  for (let i = 0; i < 10; i++) {
    const x = prand(i + 21) * W
    const y = prand(i + 57) * H
    const rot = (prand(i + 9) - 0.5) * 0.7 + Math.sin(ms / 1600 + i) * 0.08
    const rw = 26 + prand(i + 3) * 26, rh = rw * 0.58
    const col = cols[i % cols.length]
    ctx.save()
    ctx.translate(x, y + Math.sin(ms / 900 + i) * 8)
    ctx.rotate(rot)
    ctx.globalAlpha = 0.95
    ctx.shadowColor = hexA(col, 0.5)
    ctx.shadowBlur = 22
    ctx.shadowOffsetY = 10
    const gg = ctx.createLinearGradient(0, -rh, 0, rh)
    gg.addColorStop(0, mixHex(col, '#ffffff', 0.18))
    gg.addColorStop(1, mixHex(col, '#7d2f5c', 0.28))
    ctx.fillStyle = gg
    roundRect(ctx, -rw / 2, -rh / 2, rw, rh, rh / 2)
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.shadowOffsetY = 0
    ctx.fillStyle = 'rgba(255,255,255,0.78)'
    roundRect(ctx, -rw * 0.3, -rh * 0.34, rw * 0.3, rh * 0.18, rh * 0.09)
    ctx.fill()
    // 糖针
    for (let k = 0; k < 5; k++) {
      const sx = -rw * 0.2 + prand(i * 7 + k) * rw * 0.44
      const sy = -rh * 0.1 + prand(i * 11 + k) * rh * 0.34
      ctx.fillStyle = 'rgba(255,255,255,0.85)'
      ctx.beginPath(); ctx.arc(sx, sy, 1.6, 0, Math.PI * 2); ctx.fill()
    }
    ctx.restore()
  }
  ctx.restore()
}

function candyLyrics(ctx, ms, env) {
  const { W, H, cfg, palette } = env
  const st = lyricState(env, ms)
  if (!st) return
  const { cols, a } = templateAccents(palette)
  const mode = cfg.lyricMode || 'cards'
  const fam = '-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif'
  const size = clamp((cfg.text?.size || 44) + 18, 44, 72)
  const lineH = size * 1.52
  const maxW = W * 0.7
  ctx.save()
  ctx.font = `800 ${size}px ${fam}`
  const wrapped = wrapText(ctx, st.lines[st.idx].text, maxW)
  let bw = 0
  for (const l of wrapped) bw = Math.max(bw, widthOf(ctx, l))
  const cy = H * 0.47
  const enter = easeOutCubic(clamp01(st.elapsed / 360))
  const totalChars = Math.max(1, wrapped.join('').length)
  const lit = Math.floor(st.progress * totalChars + 0.0001)
  const ink = '#43243c'
  let ci = 0
  wrapped.forEach((wl, li) => {
    const ty = cy + (li - (wrapped.length - 1) / 2) * lineH
    const cardW = Math.max(bw + 96, 320)
    const cardH = size * 1.3 + 34
    const rot = Math.sin(ms / 1400 + li * 1.1) * 0.012
    const col = cols[li % cols.length]
    ctx.save()
    ctx.globalAlpha = enter
    ctx.translate(W / 2, ty)
    ctx.rotate(rot)
    if (mode === 'cards') {
      ctx.save()
      ctx.shadowColor = hexA(col, 0.5)
      ctx.shadowBlur = 34
      ctx.shadowOffsetY = 14
      const g = ctx.createLinearGradient(0, -cardH / 2, 0, cardH / 2)
      g.addColorStop(0, mixHex(col, '#ffffff', 0.42))
      g.addColorStop(0.55, mixHex(col, '#ffffff', 0.16))
      g.addColorStop(1, mixHex(col, '#7b3f6b', 0.1))
      ctx.fillStyle = g
      roundRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, cardH / 2)
      ctx.fill()
      ctx.restore()
      // 高光 + 左侧糖纸拧结
      ctx.fillStyle = 'rgba(255,255,255,0.5)'
      roundRect(ctx, -cardW / 2 + 26, -cardH / 2 + 9, cardW * 0.24, cardH * 0.13, cardH * 0.07)
      ctx.fill()
      ctx.fillStyle = hexA(mixHex(col, '#ffffff', 0.15), 0.85)
      ctx.beginPath()
      ctx.moveTo(-cardW / 2 - 2, -12); ctx.lineTo(-cardW / 2 - 26, -26); ctx.lineTo(-cardW / 2 - 26, 2); ctx.closePath(); ctx.fill()
      ctx.beginPath()
      ctx.moveTo(cardW / 2 + 2, -12); ctx.lineTo(cardW / 2 + 26, -26); ctx.lineTo(cardW / 2 + 26, 2); ctx.closePath(); ctx.fill()
      // 糖霜小点
      for (let k = 0; k < 7; k++) {
        ctx.fillStyle = hexA('#ffffff', 0.6)
        ctx.beginPath(); ctx.arc(-cardW / 2 + 18 + prand(k + 40) * (cardW - 36), -cardH / 2 + 10 + prand(k + 61) * 10, 1.6, 0, Math.PI * 2); ctx.fill()
      }
    }
    // 逐字：未唱到的字半透明
    ctx.font = `800 ${size}px ${fam}`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    let px = -bw / 2
    for (const ch of Array.from(wl)) {
      const isLit = ci < lit
      ctx.fillStyle = hexA(ink, isLit ? 1 : 0.42)
      ctx.fillText(ch, px, 0)
      px += widthOf(ctx, ch)
      ci++
    }
    ctx.restore()
  })
  // 上一句 / 下一句
  ctx.globalAlpha = 1
  ctx.textAlign = 'center'
  ctx.font = `700 ${Math.round(size * 0.5)}px ${fam}`
  if (st.idx > 0) {
    ctx.fillStyle = hexA(ink, 0.28)
    ctx.fillText(st.lines[st.idx - 1].text, W / 2, cy - (wrapped.length * lineH) / 2 - 26)
  }
  if (st.idx + 1 < st.lines.length) {
    ctx.fillStyle = hexA(ink, 0.4)
    ctx.fillText(st.lines[st.idx + 1].text, W / 2, cy + (wrapped.length * lineH) / 2 + 30)
  }
  // 底部糖果进度条
  const barW = W * 0.5, barY = H * 0.9
  ctx.fillStyle = 'rgba(255,255,255,0.6)'
  roundRect(ctx, W / 2 - barW / 2, barY, barW, 9, 4.5); ctx.fill()
  const pg = ctx.createLinearGradient(W / 2 - barW / 2, 0, W / 2 + barW / 2, 0)
  pg.addColorStop(0, hexA(a, 0.95))
  pg.addColorStop(1, hexA(cols[2] || a, 0.95))
  ctx.fillStyle = pg
  roundRect(ctx, W / 2 - barW / 2, barY, Math.max(10, barW * st.progress), 9, 4.5); ctx.fill()
  ctx.restore()
}

function candyOverlay(ctx, ms, env) {
  const { W, H } = env
  ctx.save()
  const vg = ctx.createRadialGradient(W / 2, H * 0.45, H * 0.3, W / 2, H * 0.5, H * 0.85)
  vg.addColorStop(0, 'rgba(0,0,0,0)')
  vg.addColorStop(1, 'rgba(120,70,90,0.16)')
  ctx.fillStyle = vg
  ctx.fillRect(0, 0, W, H)
  ctx.restore()
}

// ============================================================
// bloom 花信手账（v3.110 / P2-74）
// 纸张底 + 水彩晕染 + 压花标本；歌词是一张撕边纸笺，末尾盖一枚小花章。
// ============================================================

function bloomBackdrop(ctx, ms, env) {
  const { W, H, palette } = env
  const { cols, a, b, warm } = templateAccents(palette)
  ctx.save()
  const bg = ctx.createLinearGradient(0, 0, W * 0.2, H)
  bg.addColorStop(0, mixHex(warm, '#fdfaf3', 0.6))
  bg.addColorStop(0.55, mixHex(cols[1] || cols[0], '#fdfaf1', 0.68))
  bg.addColorStop(1, mixHex(cols[0], '#fbf6ea', 0.66))
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)
  // 水彩晕染
  for (let i = 0; i < 5; i++) {
    const gx = prand(i + 13) * W
    const gy = prand(i + 47) * H
    const gr = W * (0.22 + prand(i + 5) * 0.2)
    const c = [a, b, warm, cols[2] || a][i % 4]
    const g = ctx.createRadialGradient(gx, gy, gr * 0.1, gx, gy, gr)
    g.addColorStop(0, hexA(c, 0.14))
    g.addColorStop(0.7, hexA(c, 0.05))
    g.addColorStop(1, hexA(c, 0))
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
  }
  // 压花：细茎 + 两片叶 + 小花（左上、右下各一株）
  const drawSprig = (x, y, s, rot, col) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(rot)
    ctx.strokeStyle = hexA(mixHex(col, '#6d7a4e', 0.5), 0.55)
    ctx.lineWidth = 2.2 * s
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(8 * s, -40 * s, 4 * s, -92 * s); ctx.stroke()
    for (const [lx, ly, ang] of [[2, -28, -0.7], [5, -52, 0.9], [4, -72, -0.5]]) {
      ctx.save()
      ctx.translate(lx * s, ly * s)
      ctx.rotate(ang)
      ctx.fillStyle = hexA(col, 0.5)
      ctx.beginPath(); ctx.ellipse(14 * s, 0, 16 * s, 7 * s, 0, 0, Math.PI * 2); ctx.fill()
      ctx.restore()
    }
    ctx.fillStyle = hexA(mixHex(col, '#f1b7c8', 0.4), 0.6)
    for (let p = 0; p < 5; p++) {
      const ang = (p / 5) * Math.PI * 2 + Math.sin(ms / 2400) * 0.03
      ctx.beginPath(); ctx.ellipse(4 * s + Math.cos(ang) * 8 * s, -96 * s + Math.sin(ang) * 8 * s, 7 * s, 4.4 * s, ang, 0, Math.PI * 2); ctx.fill()
    }
    ctx.restore()
  }
  drawSprig(W * 0.14, H * 0.3, 1.15, -0.25, a)
  drawSprig(W * 0.87, H * 0.74, 1.35, Math.PI + 0.2, b)
  // 纸纹横线（很淡的稿纸感）
  ctx.strokeStyle = 'rgba(90,74,52,0.05)'
  ctx.lineWidth = 1.4
  for (let y = H * 0.16; y < H * 0.9; y += 58) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke()
  }
  ctx.restore()
}

function bloomLyrics(ctx, ms, env) {
  const { W, H, cfg, palette } = env
  const st = lyricState(env, ms)
  if (!st) return
  const { cols, a, warm } = templateAccents(palette)
  const mode = cfg.lyricMode || 'cards'
  const fam = '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", serif'
  const size = clamp((cfg.text?.size || 44) + 16, 42, 70)
  const lineH = size * 1.42
  const maxW = W * 0.62
  ctx.save()
  ctx.font = `600 ${size}px ${fam}`
  const wrapped = wrapText(ctx, st.lines[st.idx].text, maxW)
  let bw = 0
  for (const l of wrapped) bw = Math.max(bw, widthOf(ctx, l))
  const padX = 64, padY = 56
  const cardW = Math.max(bw + padX * 2, 420)
  const cardH = wrapped.length * lineH + padY * 2
  const cx = W / 2
  const cy = H * 0.47
  const enter = easeOutCubic(clamp01(st.elapsed / 420))
  const ink = '#3c352a'
  const totalChars = Math.max(1, wrapped.join('').length)
  const lit = Math.floor(st.progress * totalChars + 0.0001)
  ctx.globalAlpha = enter
  if (mode === 'cards') {
    ctx.save()
    ctx.translate(cx, cy + (1 - enter) * 26)
    // 纸笺阴影
    ctx.save()
    ctx.shadowColor = 'rgba(60,45,30,0.28)'
    ctx.shadowBlur = 46
    ctx.shadowOffsetY = 18
    ctx.fillStyle = mixHex(cols[3] || cols[0], '#fffdf7', 0.72)
    roundRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 6)
    ctx.fill()
    ctx.restore()
    // 纸面渐变 + 撕边（底边小锯齿）
    const pg = ctx.createLinearGradient(0, -cardH / 2, 0, cardH / 2)
    pg.addColorStop(0, 'rgba(255,255,252,0.96)')
    pg.addColorStop(1, hexA(mixHex(cols[2] || cols[0], '#fdf7ea', 0.7), 0.96))
    ctx.fillStyle = pg
    roundRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 6)
    ctx.fill()
    // 顶部和纸胶带
    ctx.save()
    ctx.translate(-cardW * 0.26, -cardH / 2 - 4)
    ctx.rotate(-0.11)
    ctx.fillStyle = hexA(mixHex(a, '#ffffff', 0.2), 0.55)
    ctx.fillRect(-70, -13, 140, 26)
    ctx.fillStyle = hexA('#ffffff', 0.35)
    for (let i = -60; i < 70; i += 18) ctx.fillRect(i, -13, 6, 26)
    ctx.restore()
    // 高亮扫过的底色（跟着进度）
    const hlW = (cardW - padX * 2) * st.progress
    if (hlW > 14) {
      ctx.fillStyle = hexA(warm, 0.34)
      roundRect(ctx, -cardW / 2 + padX, -size * 0.72, hlW, cardH - padY * 2 + size * 0.5, 8)
      ctx.fill()
    }
    // 左下角小花章
    for (let p = 0; p < 5; p++) {
      const ang = (p / 5) * Math.PI * 2
      ctx.fillStyle = hexA(a, 0.32)
      ctx.beginPath(); ctx.ellipse(-cardW / 2 + 42 + Math.cos(ang) * 9, cardH / 2 - 34 + Math.sin(ang) * 9, 8, 5, ang, 0, Math.PI * 2); ctx.fill()
    }
    ctx.fillStyle = hexA(warm, 0.6)
    ctx.beginPath(); ctx.arc(-cardW / 2 + 42, cardH / 2 - 34, 3.4, 0, Math.PI * 2); ctx.fill()
    // 正文逐字
    ctx.font = `600 ${size}px ${fam}`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    let ci = 0
    wrapped.forEach((wl, li) => {
      let px = -bw / 2
      const ty = -cardH / 2 + padY + size * 0.7 + li * lineH
      for (const ch of Array.from(wl)) {
        const on = ci < lit
        ctx.fillStyle = hexA(ink, on ? 1 : 0.42)
        ctx.fillText(ch, px, ty)
        px += widthOf(ctx, ch)
        ci++
      }
    })
    // 底部细进度线
    ctx.fillStyle = hexA(ink, 0.12)
    roundRect(ctx, -cardW / 2 + padX, cardH / 2 - 34, cardW - padX * 2, 4, 2); ctx.fill()
    ctx.fillStyle = hexA(mixHex(a, '#8b6a3f', 0.3), 0.9)
    roundRect(ctx, -cardW / 2 + padX, cardH / 2 - 34, Math.max(6, (cardW - padX * 2) * st.progress), 4, 2); ctx.fill()
    ctx.restore()
  } else {
    // 纯文字：纸面不画卡，直接衬线字 + 高亮
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `600 ${size}px ${fam}`
    wrapped.forEach((wl, li) => {
      const ty = cy + (li - (wrapped.length - 1) / 2) * lineH
      const tw = widthOf(ctx, wl)
      ctx.fillStyle = hexA(warm, 0.35)
      roundRect(ctx, cx - tw / 2 - 10, ty - size * 0.7, (tw + 20) * st.progress, size * 1.4, 6); ctx.fill()
      ctx.fillStyle = hexA(ink, 0.95)
      ctx.fillText(wl, cx, ty)
    })
  }
  // 上一句 / 下一句
  ctx.globalAlpha = 1
  ctx.textAlign = 'center'
  ctx.font = `500 ${Math.round(size * 0.52)}px ${fam}`
  if (st.idx > 0) {
    ctx.fillStyle = hexA(ink, 0.3)
    ctx.fillText(st.lines[st.idx - 1].text, cx, cy - cardH / 2 - 38)
  }
  if (st.idx + 1 < st.lines.length) {
    ctx.fillStyle = hexA(ink, 0.4)
    ctx.fillText(st.lines[st.idx + 1].text, cx, cy + cardH / 2 + 44)
  }
  ctx.restore()
}

function bloomOverlay(ctx, ms, env) {
  const { W, H } = env
  ctx.save()
  // 纸面颗粒（固定位置，不闪）
  for (let i = 0; i < 260; i++) {
    const x = prand(i + 101) * W
    const y = prand(i + 211) * H
    ctx.fillStyle = `rgba(90,74,52,${(0.02 + prand(i + 7) * 0.03).toFixed(3)})`
    ctx.fillRect(x, y, 1.2, 1.2)
  }
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.34, W / 2, H / 2, H * 0.82)
  vg.addColorStop(0, 'rgba(0,0,0,0)')
  vg.addColorStop(1, 'rgba(70,52,30,0.2)')
  ctx.fillStyle = vg
  ctx.fillRect(0, 0, W, H)
  ctx.restore()
}

const RENDERERS = {
  mist: { backdrop: mistBackdrop, lyrics: mistLyrics, overlay: null },
  neon: { backdrop: neonBackdrop, lyrics: neonLyrics, overlay: neonOverlay },
  film: { backdrop: filmBackdrop, lyrics: filmLyrics, overlay: filmOverlay },
  stage: { backdrop: stageBackdrop, lyrics: stageLyrics, overlay: stageOverlay },
  clean: { backdrop: cleanBackdrop, lyrics: cleanLyrics, overlay: null },
  wind: { backdrop: windBackdrop, lyrics: windLyrics, overlay: windOverlay },
  aurora: { backdrop: auroraBackdrop, lyrics: auroraLyrics, overlay: auroraOverlay },
  candy: { backdrop: candyBackdrop, lyrics: candyLyrics, overlay: candyOverlay },
  bloom: { backdrop: bloomBackdrop, lyrics: bloomLyrics, overlay: bloomOverlay },
}

export const CARD_TEMPLATE_KEYS = Object.keys(RENDERERS)

export function hasCardTemplate(tpl) {
  return Object.prototype.hasOwnProperty.call(RENDERERS, tpl)
}

export function drawCardBackdrop(ctx, tpl, ms, env) {
  RENDERERS[tpl]?.backdrop?.(ctx, ms, env)
}

export function drawCardLyrics(ctx, tpl, ms, env) {
  if (env.cfg?.lyricMode === 'none') return
  if (env.cfg?.renderLyrics === false) return
  RENDERERS[tpl]?.lyrics?.(ctx, ms, env)
}

export function drawCardOverlay(ctx, tpl, ms, env) {
  RENDERERS[tpl]?.overlay?.(ctx, ms, env)
}
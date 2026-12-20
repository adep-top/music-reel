import { api } from '../api.js?v=16'
import { h, fmtTime, toast } from '../ui.js?v=16'
import { ReelEngine } from '../render/engine.js?v=16'
import { exportVideo } from '../render/exporter.js?v=16'
import { playPluck, resumeAudio } from '../render/pluck.js?v=16'
import { PALETTES, TEMPLATES, PARTICLE_KINDS } from '../render/themes.js?v=16'

function dataUrlToBlob(dataUrl) {
  const [head, base64] = dataUrl.split(',')
  const mime = /data:(.*?);/.exec(head)?.[1] || 'image/jpeg'
  const bin = atob(base64)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type: mime })
}

export async function renderEditor(container, params = []) {
  const videoId = params[0]
  if (!videoId) {
    container.append(h('div', { class: 'panel error' }, ['缺少作品 ID，请从音乐台或作品库进入。']))
    return
  }

  let video
  let song = null
  try {
    const res = await api.videos.get(videoId)
    video = res.video
    if (video.songId) {
      try { song = (await api.songs.get(video.songId)).song } catch { /* 歌曲缺失 */ }
    }
  } catch (err) {
    container.append(h('div', { class: 'panel error' }, [`加载作品失败：${err.message}`]))
    return
  }

  const config = JSON.parse(JSON.stringify(video.config || {}))
  let lines = (config.overrideLines?.length ? config.overrideLines : song?.lyrics?.lines ?? []).map((l) => ({ ...l }))

  const layout = h('div', { class: 'editor-layout' })
  container.append(layout)

  // ---------- 中部舞台 ----------
  const stage = h('div', { class: 'stage-wrap' }, [
    h('div', { class: 'stage' }, [h('canvas')]),
  ])
  const canvas = stage.querySelector('canvas')
  const audio = new Audio()
  audio.preload = 'auto'
  audio.loop = true // 循环播放，播完自动回到开头继续碰撞
  const durMs = song?.durationMs || 30000
  if (song?.audioUrl) audio.src = song.audioUrl
  audio.style.display = 'none'
  stage.append(audio)

  // 自定义迷你播放条（替代原生 audio 控件，与深色主题一致）
  const mpBtn = h('button', { class: 'mp-btn' }, ['▶'])
  const mpTime = h('span', { class: 'mp-time' }, ['0:00 / 0:00'])
  const mpBar = h('div', { class: 'mp-bar' }, [h('i')])
  const player = h('div', { class: 'mini-player' }, [mpBtn, mpTime, mpBar])
  stage.append(player)

  const refreshPlayer = () => {
    mpBtn.textContent = audio.paused ? '▶' : '⏸'
    const d = audio.duration || song?.durationMs ? (audio.duration || song?.durationMs / 1000) : 0
    mpTime.textContent = `${fmtTime((audio.currentTime || 0) * 1000)} / ${fmtTime((d || 0) * 1000)}`
    mpBar.firstChild.style.width = d ? `${(audio.currentTime / d) * 100}%` : '0%'
  }
  mpBtn.addEventListener('click', () => {
    resumeAudio()
    if (audio.paused) audio.play().catch(() => {})
    else audio.pause()
  })
  mpBar.addEventListener('click', (e) => {
    if (!audio.duration) return
    const rect = mpBar.getBoundingClientRect()
    audio.currentTime = ((e.clientX - rect.left) / rect.width) * audio.duration
  })
  audio.addEventListener('play', refreshPlayer)
  audio.addEventListener('pause', refreshPlayer)
  audio.addEventListener('timeupdate', refreshPlayer)
  audio.addEventListener('loadedmetadata', refreshPlayer)

  const engine = new ReelEngine(canvas, { song, config })
  engine.render(0)

  // 碰撞发声：球进入某拨片的时间窗 + 空间半径内，触发一次拨弦音（去抖）
  const fired = new Set()
  const PLUCK_RADIUS = 160
  const checkPluck = () => {
    if (!audio.src || audio.paused) return
    const st = engine.lastMarble
    if (!st || !st.nodes?.length) return
    const ms = audio.currentTime * 1000
    st.nodes.forEach((n, i) => {
      if (fired.has(i)) return
      const nearTime = Math.abs(ms - n.tMs) < 200
      const nearSpace = Math.hypot(st.bx - n.wx, st.by - n.wy) < PLUCK_RADIUS
      if (nearTime && nearSpace) {
        fired.add(i)
        playPluck(i, { velocity: 0.55 })
      }
    })
  }

  // 预览循环（页面切走后自动停止）
  // 播放中跟随音频进度；未播放/被自动播放策略拦截时，用空闲时钟叠加演示相位，
  // 两个相位都在曲目时长内循环，避免播完球脱轨直坠。
  let idleMs = 0
  let lastNow = performance.now()
  let lastAudioMs = -1

  // 重头播放：回到开头、清空已发声去抖、重新自动播放
  function restart() {
    idleMs = 0
    fired.clear()
    audio.currentTime = 0
    lastAudioMs = -1
    engine.render(0)
    audio.play().catch(() => {})
  }

  // 自动播放被浏览器策略拦截时，首次交互只解锁 WebAudio 上下文；
  // 不在这里调 audio.play()，避免与随后的按钮 click 切换竞态导致刚播放就被暂停。
  const unlock = () => { resumeAudio() }
  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)

  const loop = () => {
    if (!canvas.isConnected) {
      // 布局尚未把舞台插入文档：跳过本帧但继续调度，避免循环就此永久退出
      requestAnimationFrame(loop)
      return
    }
    const now = performance.now()
    const idleDelta = now - lastNow
    lastNow = now
    if (audio.src && !audio.paused) {
      const t = audio.currentTime * 1000
      // 音频循环回绕：清空去抖集合，从头重新依次碰撞发声
      if (lastAudioMs >= 0 && t < lastAudioMs - 500) { idleMs = 0; fired.clear() }
      lastAudioMs = t
      engine.render(t)
      checkPluck()
    } else {
      idleMs = (idleMs + idleDelta) % durMs // 空闲演示相位循环在曲目时长内
      engine.render(idleMs)
      mpTime.textContent = `${fmtTime(idleMs)} / ${fmtTime(durMs)}`
      mpBar.firstChild.style.width = `${(idleMs / durMs) * 100}%`
    }
    requestAnimationFrame(loop)
  }
  loop()
  restart() // 首次进入画布即自动从头播放
  audio.addEventListener('seeked', () => {
    idleMs = 0
    fired.clear()
    lastAudioMs = -1
    engine.render(audio.currentTime * 1000)
  })

  // ---------- 左侧：歌词 ----------
  const left = h('div', { class: 'panel' })
  layout.append(left, stage)
  renderLyrics()

  function renderLyrics() {
    left.innerHTML = ''
    left.append(h('h4', { style: 'margin:0 0 10px' }, ['歌词编排']))
    const list = h('div', { class: 'lyric-list' })
    lines.forEach((line, i) => {
      const item = h('div', { class: 'lyric-item' }, [
        h('span', { class: 't' }, [fmtTime(line.startMs)]),
        (() => {
          const inp = h('input', { type: 'text', value: line.text })
          inp.addEventListener('input', () => { line.text = inp.value; scheduleSave() })
          return inp
        })(),
        h('button', { class: 'btn ghost', title: '删除' }, ['✕']),
      ])
      item.querySelector('button').addEventListener('click', () => {
        lines.splice(i, 1)
        syncOverride()
        renderLyrics()
        scheduleSave()
      })
      list.append(item)
    })
    left.append(list)
    left.append(h('div', { style: 'margin-top:12px;display:flex;gap:8px' }, [
      h('button', { class: 'btn' }, ['＋ 添加一句']),
    ]))
    left.querySelector('button').addEventListener('click', () => {
      const last = lines[lines.length - 1]
      lines.push({ startMs: (last?.startMs ?? 0) + 4000, text: '新的一句' })
      syncOverride()
      renderLyrics()
    })
    if (!lines.length) left.append(h('p', { class: 'hint' }, ['无歌词：成片将只显示背景与粒子。']))
  }

  function syncOverride() {
    config.overrideLines = lines
  }

  // ---------- 右侧：视觉配置 ----------
  const right = h('div', { class: 'panel' })
  layout.append(right)
  renderControls()

  function bindConfig(patch) {
    Object.assign(config, patch)
    engine.setConfig(config)
    scheduleSave()
    restart() // 改参数后自动从头重播
  }

  function renderControls() {
    right.innerHTML = ''

    // 模板
    right.append(group('模板', selectFrom(TEMPLATES, config.template, (v) => bindConfig({ template: v }))))

    // 配色
    const dots = h('div', { class: 'palette-dots' })
    Object.entries(PALETTES).forEach(([key, p]) => {
      const d = h('div', { class: 'dot' + (config.palette === key ? ' active' : ''), title: p.name, style: `background:${p.cardColors[0]}` })
      d.addEventListener('click', () => { bindConfig({ palette: key }); renderControls() })
      dots.append(d)
    })
    right.append(group('配色主题', dots))

    // 背景
    const bgKind = h('select', {}, [
      h('option', { value: 'gradient' }, ['渐变底色']),
      h('option', { value: 'image' }, ['上传背景图']),
    ])
    bgKind.value = config.background.kind
    bgKind.addEventListener('change', () => bindConfig({ background: { ...config.background, kind: bgKind.value } }))
    const bgColor = colorField('底色', config.background.color || '#2b2740', (v) => bindConfig({ background: { ...config.background, color: v } }))
    const bgUpload = h('input', { type: 'file', accept: 'image/*', class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true' })
    const bgName = h('span', { class: 'file-name' }, [config.background.kind === 'image' ? '已载入图片' : '未选择'])
    const bgBtn = h('button', { class: 'btn ghost sm' }, ['上传背景图'])
    bgBtn.addEventListener('click', () => bgUpload.click())
    bgUpload.addEventListener('change', async () => {
      const f = bgUpload.files[0]
      if (!f) return
      try {
        const fd = new FormData()
        fd.append('file', f)
        const { asset } = await api.assets.upload(fd)
        bgName.textContent = f.name
        bindConfig({ background: { ...config.background, kind: 'image', imageUrl: asset.url } })
        toast('背景图已应用')
      } catch (err) { toast(err.message) }
    })
    const mist = range('雾感', 0, 1, 0.05, config.background.mist, (v) => bindConfig({ background: { ...config.background, mist: v } }))
    right.append(group('背景', [field('背景类型', bgKind), bgColor, h('div', { class: 'file-row' }, [bgBtn, bgName]), mist]))

    // 粒子
    const pEnabled = checkbox('启用粒子', config.particles.enabled, (v) => bindConfig({ particles: { ...config.particles, enabled: v } }))
    const pKind = field('粒子类型', selectFrom(PARTICLE_KINDS, config.particles.kind, (v) => bindConfig({ particles: { ...config.particles, kind: v } })))
    const pCount = range('数量', 0, 40, 1, config.particles.count, (v) => bindConfig({ particles: { ...config.particles, count: v } }))
    const pSpeed = range('速度', 0.3, 2, 0.1, config.particles.speed, (v) => bindConfig({ particles: { ...config.particles, speed: v } }))
    right.append(group('装饰粒子', [pEnabled, pKind, pCount, pSpeed]))

    // 卡片
    const cRadius = range('圆角', 0, 40, 1, config.card.radius, (v) => bindConfig({ card: { ...config.card, radius: v } }))
    const cAlpha = range('不透明度', 0, 0.6, 0.02, config.card.alpha, (v) => bindConfig({ card: { ...config.card, alpha: v } }))
    const cRotate = range('随机倾角', 0, 15, 1, config.card.rotate, (v) => bindConfig({ card: { ...config.card, rotate: v } }))
    const cSwing = range('摆动幅度', 0, 15, 1, config.card.swing ?? 5, (v) => bindConfig({ card: { ...config.card, swing: v } }))
    const cLayout = h('select', {}, [
      h('option', { value: 'stagger' }, ['错落旋转']),
      h('option', { value: 'center' }, ['居中横排']),
    ])
    cLayout.value = config.card.layout
    cLayout.addEventListener('change', () => bindConfig({ card: { ...config.card, layout: cLayout.value } }))
    right.append(group('歌词卡片', [cRadius, cAlpha, cRotate, cSwing, field('排布', cLayout)]))

    // 文字
    const tSize = range('字号', 28, 64, 1, config.text.size, (v) => bindConfig({ text: { ...config.text, size: v } }))
    const tColor = colorField('文字颜色', config.text.color || '#ffffff', (v) => bindConfig({ text: { ...config.text, color: v } }))
    const tStroke = checkbox('描边', config.text.stroke, (v) => bindConfig({ text: { ...config.text, stroke: v } }))
    const tScatter = checkbox('散落单字', config.text.scatter ?? true, (v) => bindConfig({ text: { ...config.text, scatter: v } }))
    right.append(group('文字', [tSize, tColor, tStroke, tScatter]))

    // 气泡球
    const ball = config.ball || { enabled: true, size: 200 }
    const bEnabled = checkbox('显示气泡球', ball.enabled !== false, (v) => bindConfig({ ball: { ...ball, enabled: v } }))
    const bSize = range('球大小', 80, 260, 5, ball.size, (v) => bindConfig({ ball: { ...ball, size: v } }))
    right.append(group('气泡球', [bEnabled, bSize]))

    // 歌词模式
    const mode = h('select', {}, [
      h('option', { value: 'cards' }, ['卡片歌词']),
      h('option', { value: 'plain' }, ['纯文字']),
      h('option', { value: 'none' }, ['隐藏歌词']),
    ])
    mode.value = config.lyricMode
    mode.addEventListener('change', () => bindConfig({ lyricMode: mode.value }))
    right.append(group('歌词显示', [field('显示方式', mode)]))
  }

  // ---------- 顶部操作 ----------
  const actions = h('div', { style: 'grid-column:1/-1;display:flex;gap:12px;align-items:center;flex-wrap:wrap' }, [
    h('input', { type: 'text', value: video.title, style: 'max-width:240px' }),
    h('button', { class: 'btn' }, ['💾 保存草稿']),
    h('button', { class: 'btn primary' }, ['🎬 导出视频']),
    h('div', { class: 'progress', style: 'flex:1;max-width:260px' }, [h('i')]),
    h('a', { class: 'btn ghost', download: 'reel.webm', style: 'display:none' }, ['⬇️ 下载成片']),
  ])
  layout.before(actions)

  const titleInput = actions.querySelector('input')
  const saveBtn = actions.querySelectorAll('button')[0]
  const exportBtn = actions.querySelectorAll('button')[1]
  const bar = actions.querySelector('.progress > i')
  const downloadLink = actions.querySelector('a')

  saveBtn.addEventListener('click', saveNow)
  titleInput.addEventListener('input', scheduleSave)

  exportBtn.addEventListener('click', async () => {
    if (!song?.audioUrl) { toast('当前作品还没有关联音频'); return }
    exportBtn.disabled = true
    audio.pause()
    try {
      const blob = await exportVideo({
        engine,
        audioUrl: song.audioUrl,
        durationMs: song.durationMs,
        onProgress: (p) => { bar.style.width = `${p * 100}%` },
      })
      const cover = dataUrlToBlob(engine.snapshot())
      const fd = new FormData()
      fd.append('file', blob, 'reel.webm')
      fd.append('cover', cover, 'cover.jpg')
      await api.videos.uploadResult(video.id, fd)
      const url = URL.createObjectURL(blob)
      downloadLink.href = url
      downloadLink.style.display = 'inline-flex'
      toast('成片已导出并保存')
    } catch (err) {
      toast(`导出失败：${err.message}`)
    } finally {
      exportBtn.disabled = false
    }
  })

  // ---------- 保存 ----------
  let saveTimer
  function scheduleSave() {
    syncOverride()
    engine.setConfig(config)
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveNow, 800)
  }
  async function saveNow() {
    try {
      await api.videos.update(video.id, { title: titleInput.value, config })
      toast('已保存')
    } catch (err) { toast(err.message) }
  }

  // 控件工厂
  function group(title, children) {
    const g = h('div', { class: 'ctrl-group' }, [h('h4', {}, [title])])
    ;[].concat(children).forEach((c) => g.append(c))
    return g
  }
  function field(label, control) {
    return h('div', { class: 'field' }, [h('span', { class: 'field-label' }, [label]), control])
  }
  function range(label, min, max, step, value, onInput) {
    const wrap = h('div', { class: 'range-field' })
    const head = h('div', { class: 'range-head' }, [h('span', {}, [label]), h('span', { class: 'range-val' }, [String(value)])])
    const r = h('input', { type: 'range', min, max, step, value })
    r.addEventListener('input', () => {
      onInput(Number(r.value))
      head.querySelector('.range-val').textContent = r.value
    })
    wrap.append(head, r)
    return wrap
  }
  function checkbox(label, checked, onChange) {
    const row = h('label', { class: 'check-row' })
    const c = h('input', { type: 'checkbox' })
    c.checked = !!checked
    c.addEventListener('change', () => onChange(c.checked))
    row.append(c, h('span', {}, [label]))
    return row
  }
  function colorField(label, value, onInput) {
    const row = h('div', { class: 'color-row' })
    const c = h('input', { type: 'color', value })
    c.addEventListener('input', () => onInput(c.value))
    row.append(h('span', { class: 'field-label' }, [label]), c)
    return row
  }
  function selectFrom(map, value, onChange) {
    const s = h('select')
    Object.entries(map).forEach(([k, v]) => s.append(h('option', { value: k }, [v.name || v])))
    s.value = value
    s.addEventListener('change', () => onChange(s.value))
    return s
  }
}

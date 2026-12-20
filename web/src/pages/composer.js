import { api } from '../api.js?v=11'
import { h, toast } from '../ui.js?v=11'

function hashParams() {
  const [, qs] = location.hash.split('?')
  return new URLSearchParams(qs || '')
}

function audioDuration(file) {
  return new Promise((resolve) => {
    const a = new Audio()
    a.preload = 'metadata'
    a.onloadedmetadata = () => resolve(Math.round(a.duration * 1000))
    a.onerror = () => resolve(0)
    a.src = URL.createObjectURL(file)
  })
}

export function renderComposer(container) {
  const mode0 = hashParams().get('mode') === 'upload' ? 'upload' : 'ai'
  let mode = mode0
  let currentSong = null
  let pollTimer = null

  const tabs = h('div', { class: 'tabs' }, [
    h('div', { class: 'tab' + (mode === 'ai' ? ' active' : ''), 'data-mode': 'ai' }, ['✨ AI 生成']),
    h('div', { class: 'tab' + (mode === 'upload' ? ' active' : ''), 'data-mode': 'upload' }, ['🎧 上传音乐']),
  ])
  const body = h('div', { class: 'panel' })
  container.append(tabs, body)

  tabs.addEventListener('click', (e) => {
    const t = e.target.closest('.tab')
    if (!t) return
    mode = t.dataset.mode
    Array.from(tabs.children).forEach((el) => el.classList.toggle('active', el === t))
    renderBody()
  })

  function renderBody() {
    body.innerHTML = ''
    if (mode === 'ai') body.append(...renderAi())
    else body.append(...renderUpload())
  }

  // ---------- AI 生成 ----------
  function renderAi() {
    const prompt = h('textarea', { placeholder: '想表达的主题或意象，例如：深夜街头一个人走，想念远方的人' })
    const mood = h('input', { type: 'text', placeholder: '情绪：忧伤 / 治愈 / 空灵 / 激昂' })
    const style = h('input', { type: 'text', placeholder: '风格：民谣 / 流行 / 电子 / 古典' })
    const vocal = h('select', {}, [
      h('option', { value: 'vocal' }, ['人声']),
      h('option', { value: 'instrumental' }, ['纯音乐']),
    ])
    const duration = h('input', { type: 'number', min: 30, max: 300, placeholder: '时长（秒），可选' })
    const title = h('input', { type: 'text', placeholder: '曲名（可选）' })
    const lyrics = h('textarea', { placeholder: '歌词（可选，纯文本或 LRC）', style: 'min-height:70px' })
    const status = h('div', { class: 'hint' })
    const btn = h('button', { class: 'btn primary' }, ['✨ 生成音乐'])
    const demoBtn = h('button', { class: 'btn ghost' }, ['🎵 没有配置 AI 服务？载入内置示例曲体验'])

    btn.addEventListener('click', async () => {
      btn.disabled = true
      status.textContent = '正在提交生成任务…'
      try {
        const res = await api.songs.generate({
          prompt: prompt.value,
          mood: mood.value,
          style: style.value,
          vocal: vocal.value,
          durationSec: Number(duration.value) || undefined,
          lyrics: lyrics.value,
          title: title.value,
        })
        if (res.code === 'PROVIDER_NONE') {
          status.className = 'error'
          status.textContent = res.message
          btn.disabled = false
          return
        }
        const song = res.song
        if (song.status === 'running') poll(song.id, status, btn)
        else showSong(song, status)
      } catch (err) {
        status.className = 'error'
        status.textContent = err.message
        btn.disabled = false
      }
    })

    demoBtn.addEventListener('click', () => loadDemo(status))

    return [
      h('div', {}, [
        h('label', {}, ['主题 / 意象']), prompt,
        h('div', { class: 'row' }, [h('div', {}, [h('label', {}, ['情绪']), mood]), h('div', {}, [h('label', {}, ['风格']), style])]),
        h('div', { class: 'row' }, [h('div', {}, [h('label', {}, ['演唱']), vocal]), h('div', {}, [h('label', {}, ['时长（秒）']), duration])]),
        h('label', {}, ['曲名']), title,
        h('label', {}, ['歌词（可选）']), lyrics,
        h('div', { style: 'margin-top:16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap' }, [btn, status]),
        h('div', { style: 'margin-top:10px' }, [demoBtn]),
      ]),
    ]
  }

  async function loadDemo(status) {
    try {
      status && (status.textContent = '正在载入示例曲…')
      const { song } = await api.songs.create({
        title: '示例曲 · 雾感夜色',
        audioUrl: '/assets/audio/demo.m4a',
        durationMs: 30000,
        source: 'upload',
      })
      showSong(song, status)
    } catch (err) {
      status && (status.className = 'error')
      status && (status.textContent = err.message)
    }
  }

  function poll(id, status, btn) {
    pollTimer = setInterval(async () => {
      try {
        const { song } = await api.songs.get(id)
        if (song.status === 'succeeded') { clearInterval(pollTimer); showSong(song, status) }
        else if (song.status === 'failed') { clearInterval(pollTimer); status.className = 'error'; status.textContent = song.error || '生成失败'; btn.disabled = false }
      } catch { /* 轮询容错 */ }
    }, 2000)
  }

  // ---------- 上传 ----------
  function renderUpload() {
    const fileInput = h('input', { type: 'file', accept: 'audio/*' })
    const title = h('input', { type: 'text', placeholder: '曲名（可选）' })
    const lyrics = h('textarea', { placeholder: '粘贴歌词（纯文本或 LRC，可选）' })
    const status = h('div', { class: 'hint' })
    const btn = h('button', { class: 'btn primary' }, ['🎧 上传并继续'])

    btn.addEventListener('click', async () => {
      const file = fileInput.files[0]
      if (!file) { status.className = 'error'; status.textContent = '请先选择音频文件'; return }
      btn.disabled = true
      status.textContent = '正在上传…'
      try {
        const durationMs = await audioDuration(file)
        const fd = new FormData()
        fd.append('file', file)
        fd.append('title', title.value)
        fd.append('lyrics', lyrics.value)
        fd.append('durationMs', String(durationMs))
        const { song } = await api.songs.upload(fd)
        showSong(song, status)
      } catch (err) {
        status.className = 'error'
        status.textContent = err.message
        btn.disabled = false
      }
    })

    return [
      h('div', {}, [
        h('label', {}, ['音频文件（mp3 / wav / m4a / ogg）']), fileInput,
        h('label', {}, ['曲名']), title,
        h('label', {}, ['歌词']), lyrics,
        h('div', { style: 'margin-top:16px;display:flex;gap:12px;align-items:center' }, [btn, status]),
      ]),
    ]
  }

  // ---------- 结果区 ----------
  function showSong(song, status) {
    currentSong = song
    if (status) { status.className = 'success'; status.textContent = `已就绪：${song.title}` }
    const box = h('div', { class: 'panel', style: 'margin-top:18px' }, [
      h('h3', {}, [song.title]),
      h('audio', { controls: true, src: song.audioUrl }),
      h('div', { style: 'margin-top:14px;display:flex;gap:12px' }, [
        h('button', { class: 'btn primary' }, ['🎬 去编排 MV →']),
      ]),
    ])
    box.querySelector('button').addEventListener('click', async () => {
      try {
        const res = await api.videos.create({ title: song.title, songId: song.id })
        location.hash = `#/editor/${res.video.id}`
      } catch (err) { toast(err.message) }
    })
    // 清掉旧结果区
    body.querySelectorAll('.panel').forEach((p) => p.remove())
    body.append(box)
  }

  renderBody()
}

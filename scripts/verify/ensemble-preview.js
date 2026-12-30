import { attach, R } from '../../public/marble-drop/js/level.js'
import { Stage } from '../../public/marble-drop/js/scene.js'
import { ensembleSounds, strikePreview } from '../../web/src/render/ensembleSound.js'
import { exportVideo } from '../../web/src/render/exporter.js'
import { rememberSessionAudio } from '../../web/src/mediaSource.js'

const lv = attach(__LEVEL__), plan = __SCORE__
const $ = s => document.querySelector(s)
const canvas = () => Object.assign(document.createElement('canvas'), { width: 360, height: 640 })
const gl = canvas(), view = $('#view').getContext('2d')
const notes = ensembleSounds(plan, { sound: true }), strikes = strikePreview()
let stage, raf, start, time = 8, initial = true
for (const b of lv.balls) {
  const label = document.createElement('strong'), lane = document.createElement('div')
  label.textContent = b.name + '　' + b.n + ' 撞'
  lane.className = 'lane'
  lane.style.color = b.color
  for (const s of b.activeSpans) {
    const span = document.createElement('i')
    span.style.left = s.startMs / 100 + '%'
    span.style.width = (s.endMs - s.startMs) / 100 + '%'
    lane.append(span)
  }
  for (const h of b.hits) {
    const dot = document.createElement('b')
    dot.style.left = h.t * 10 + '%'
    lane.append(dot)
  }
  lane.append(document.createElement('em'))
  $('#lanes').append(label, lane)
}
function render(ctx, t) {
  if (stage) {
    stage.render(t)
    ctx.drawImage(gl, 0, 0)
    return
  }
  // Fallback for machines without WebGL2, using the same sampled trajectories.
  const f = lv.framingAt(t), k = 360 / (6.7 * f.distance)
  const X = x => 180 + (x - f.x) * k, Y = y => 320 - (y - f.y + .9) * k
  const wall = ctx.createLinearGradient(0,0,360,640)
  wall.addColorStop(0,'#fff9e9')
  wall.addColorStop(1,'#dfdbcd')
  ctx.fillStyle = wall
  ctx.fillRect(0, 0, 360, 640)
  ctx.fillStyle = '#665c4626'
  const row = k*1.4
  for (let y = Y(0) % row; y < 640; y += row) for (let x = X(0) % row; x < 360; x += row) {
    ctx.beginPath()
    ctx.arc(x,y,1.5,0,Math.PI*2)
    ctx.fill()
  }
  for (const b of lv.balls) {
    const p = b.sampleAt(t)
    for (const h of b.hits) if (Math.abs(h.y - f.y) < 12) {
      ctx.save()
      ctx.translate(X(h.x),Y(h.y))
      ctx.rotate(Math.atan2(h.nx,h.ny))
      const x = (h.off-1)*h.cr*k, y = R*k
      ctx.fillStyle = '#30251524'
      ctx.fillRect(x + 3,y + 5,2*h.cr*k,7)
      ctx.fillStyle = b.color
      ctx.fillRect(x,y,2*h.cr*k,7)
      if (t >= h.t && t < h.t + .25) {
        const u = (t - h.t) / .25
        ctx.strokeStyle = b.color
        ctx.globalAlpha = 1 - u
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.ellipse(0,y, (u+.25)*k, (.1+u*.2)*k,0,0,Math.PI*2)
        ctx.stroke()
        ctx.globalAlpha = 1
      }
      ctx.restore()
    }
    if (!p) continue
    const x = X(p.x), y = Y(p.y), r = k*R
    const g = ctx.createRadialGradient(x-r*.4,y-r*.4,0,x,y,r)
    g.addColorStop(0,'#fff'); g.addColorStop(.45,b.color); g.addColorStop(1,'#263241')
    ctx.fillStyle = g
    ctx.save()
    ctx.shadowColor = '#33271655'
    ctx.shadowOffsetY = 7
    ctx.shadowBlur = 8
    ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill()
    ctx.restore()
    ctx.save()
    ctx.clip()
    ctx.translate(x,y)
    ctx.rotate(p.spin - .35)
    ctx.strokeStyle = b.melody ? '#fff2bc' : '#193768'
    ctx.lineWidth = b.melody ? 2 : 5
    ctx.beginPath()
    ctx.ellipse(0,0,r,r*.32,0,0,Math.PI)
    ctx.stroke()
    ctx.restore()
  }
}
function show(t) {
  time = t
  render(view,t)
  $('#seek').value = Math.round(t*1000)
  $('#clock').textContent = t.toFixed(2) + ' / 10 s'
  $('#state').textContent = t < 1.4 ? '金球独奏，蓝球尚未入场。' : t < 2 ? '蓝球 B1 从上方落下。' :
    t < 4 ? '金球和蓝球 B1 同屏，各走自己的节奏。' : t < 4.65 ? '蓝球 B1 脱离音片，向下离场。' :
    t < 7.4 ? '金球继续演奏，伴奏休止。' : t < 8 ? '新的蓝球 B2 正在入场。' : '蓝球 B2 在第八秒回归，与金球齐奏。'
  document.querySelectorAll('em').forEach(e => { e.style.left = t*10+'%' })
  document.querySelectorAll('[data-t]').forEach(b => b.setAttribute('aria-pressed', Number(b.dataset.t) === t))
}
const now = () => performance.now() - start
function sound() {
  strikes.stop()
  if (raf && $('#sound').checked) strikes.start(notes, now).catch(() => { $('#mode').textContent = '本机暂时无法播放碰撞音色' })
}
function stop() {
  cancelAnimationFrame(raf)
  raf = null
  strikes.stop()
  initial = false
  $('#play').textContent = time >= 10 ? '重新播放' : '播放'
}
function tick() {
  show(Math.min(10, now()/1000))
  if (time >= 10) stop()
  else raf = requestAnimationFrame(tick)
}
$('#play').onclick = () => {
  if (raf) return stop()
  $('#clip').pause()
  start = performance.now() - (initial || time >= 10 ? 0 : time*1000)
  $('#play').textContent = '暂停'
  raf = requestAnimationFrame(tick)
  sound()
}
$('#sound').onchange = sound
$('#seek').oninput = ev => { stop(); show(ev.target.value / 1000) }
for (const b of document.querySelectorAll('[data-t]')) b.onclick = () => { stop(); show(+b.dataset.t) }

// Silent PCM carrier. Only the production strike mixer produces any sound.
function silence() {
  const a = new DataView(new ArrayBuffer(44 + 32000))
  for (const [i,s] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])
    for (let j=0;j<s.length;j++) a.setUint8(i+j,s.charCodeAt(j))
  for (const [i,n] of [[4,32036],[16,16],[24,8000],[28,16000],[40,32000]]) a.setUint32(i,n,true)
  for (const [i,n] of [[20,1],[22,1],[32,2],[34,16]]) a.setUint16(i,n,true)
  return new Blob([a.buffer], {type:'audio/wav'})
}
async function check(force, from = 7300, durationMs = 1600) {
  stop()
  const clip = $('#clip')
  clip.pause()
  if (clip.src) URL.revokeObjectURL(clip.src)
  clip.removeAttribute('src')
  clip.hidden = true
  const inputs = document.querySelectorAll('button,input')
  inputs.forEach(e => { e.disabled = true })
  $('#result').textContent = '正在试编码…'
  window.__FORCE_RECORDER__ = force
  const ctx = canvas().getContext('2d')
  let info
  try {
    rememberSessionAudio('fixture',silence())
    const blob = await exportVideo({
      engine:{ canvas:ctx.canvas, render:ms => render(ctx,(from + ms)/1000) },
      audioUrl:'fixture', durationMs, ensemble:true, format:'webm', onPipeline:p => { info = p },
      hits:notes.filter(n => n.tMs >= from && n.tMs < from + durationMs).map(n => ({...n,tMs:n.tMs-from})),
    })
    $('#result').textContent = (info.pipeline === 'webcodecs' ? '精确编码' : '实时录制') +
      ' · 提交 ' + info.frames + ' 帧 · ' + blob.size + ' 字节'
    clip.src = URL.createObjectURL(blob)
    clip.hidden = false
  } catch (e) { $('#result').textContent = '试编码失败，' + e.message }
  finally {
    window.__FORCE_RECORDER__ = false
    inputs.forEach(e => { e.disabled = false })
    show(time)
  }
}
$('#precise').onclick = () => check(false)
$('#recorder').onclick = () => check(true)
$('#full').onclick = () => check(false,0,10000)
async function init() {
  try {
    const s = new Stage(gl,{capture:true,shadowSize:512})
    await s.setLevel(lv, '', {w:360,h:640})
    s.resize(360,640)
    s.render(time)
    stage = s
    $('#mode').textContent = 'Three.js 纸墙 · 360 × 640'
  } catch (err) {
    console.warn(err)
    $('#mode').textContent = '3D 引擎不可用，当前为二维轨迹示意'
  }
  show(time)

}
init()

import { createApp, h, ref as signal } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import '../../web/src/style.css'
import { DEMO_LYRICS, DEMO_RHYTHM, DEMO_TITLE, DEMO_VIDEO_CONFIG } from '../../web/src/demo.js'
import Drop from '../../web/src/pages/Drop.vue'
import { api } from '../../web/src/api.js'
import { RHYTHM_VERSION } from '../../web/src/rhythm.js'
import { pairWindow, measureFrames } from './ensemble-measure.js'
import videos from '../../functions/videos.ts'

const $ = q => document.querySelector(q)
const test = name => $('[data-testid="'+name+'"]')
const sample = __SONG__
const key = sample ? 'ensemble-workbench:'+sample.id : 'ensemble-workbench:fixture:2', visitor = 'v_ensemble_fixture'
let id, initial
let row, ref, volatile = false
async function readFixture() {
  if (volatile) return structuredClone(row)
  if (!ref) return JSON.parse(localStorage.getItem(key))
  const data = (await ref.get()).data()
  return data?.fixture ? JSON.parse(data.fixture) : null
}
function volatileStore() {
  volatile = true
  $('#storage').textContent = '此浏览器无法持久保存测试作品。可在本页重挂工作台，整页刷新将清空本次测试。'
}
async function loadRow() {
  try {
    const store = !sample && await window.claude?.use('db')
    if (store) ref = store.doc('fixtures/workbench')
    row = await readFixture()
  } catch { volatileStore() }
  initial = row ? '读取测试库' : '新建测试作品'
  if (!row && sample?.demo) await api.videos.create({title:DEMO_TITLE,songId:song.id,config:DEMO_VIDEO_CONFIG})
  else if (!row) await api.videos.create({title:sample ? '星夜' : '双球测试 · 三十秒',songId:song.id,config:{renderLyrics:true,drop:{snap:false,loop:false,...(sample ? {style:'cosmic', ensemble:{ enabled:true }} : {})}}})
  id = row.id
}
const saved = () => JSON.parse(row.config_json)
const log = msg => { $('#steps').textContent = msg }
let rejectSave = false, receipt
// Exercise the actual videos GET/PUT handler, backed by a private one-row table.
const db = {
  table(name) {
    if (name !== 'videos') throw Error(name)
    const filters = []
    return {
      async insert(data) { row = data },
      where(k,v) { filters.push([k,v]); return this },
      async first() { const r = row; return filters.every(([k,v])=>r[k]===v) ? r : null },
      async update(patch) {
        const r = await this.first()
        if (!r) throw Error('作品不属于测试访客')
        const next = {...r,...patch}
        if (!volatile) {
          try {
            if (ref) await ref.set({fixture:JSON.stringify(next)})
            else localStorage.setItem(key, JSON.stringify(next))
            if ((await readFixture())?.config_json!==next.config_json) volatileStore()
          } catch { volatileStore() }
        }
        row = next
      },
    }
  },
}
// Non-musical gated test tones, with a known 400ms onset grid.
function fixtureAudio() {
  const sr = 16000, n = sr*30
  const buf = new ArrayBuffer(44+n*2), d = new DataView(buf)
  for (const [at,str] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])
    for (let i=0;i<str.length;i++) d.setUint8(at+i,str.charCodeAt(i))
  for (const [at,v] of [[4,36+2*n],[16,16],[24,sr],[28,2*sr],[40,2*n]]) d.setUint32(at,v,true)
  for (const [at,v] of [[20,1],[22,1],[32,2],[34,16]]) d.setUint16(at,v,true)
  for (let i=0;i<n;i++) {
    const t = i/sr, x = t%.4
    d.setInt16(44+2*i, Math.sin(t*2*Math.PI*440)*Math.exp(-x*9)*4800,true)
  }
  return URL.createObjectURL(new Blob([buf],{type:'audio/wav'}))
}
const song = { id:'signal', durationMs:30000, audioUrl:fixtureAudio(),
  rhythm:{ version:RHYTHM_VERSION, beats:Array.from({length:75},(_,i)=>400*i), beatPeriod:400 },
  lyrics:{lines:[{startMs:1000,text:'主旋律'},{startMs:4000,text:'伴奏休止'},{startMs:8000,text:'合奏'}]} }
function bytes(s) { return Uint8Array.from(atob(s), c => c.charCodeAt(0)) }
if (sample) {
  window.songFrame = sample.frame
  URL.revokeObjectURL(song.audioUrl)
  Object.assign(song, { id:sample.id, durationMs:sample.durationMs ?? 30000, lyrics:{lines:sample.lines ?? DEMO_LYRICS},
    rhythm:{...(sample.rhythm ?? DEMO_RHYTHM), version:RHYTHM_VERSION},
    audioUrl:URL.createObjectURL(new Blob([bytes(sample.audio)],{type:sample.demo ? 'audio/mp4' : 'audio/mpeg'})) })
}
const realFetch = window.fetch.bind(window)
window.fetch = async (path,init={}) => {
  if (path === song.audioUrl) return realFetch(path,init)
  if (path === '/marble-drop/js/level.js') return new Response(__ENGINE__)
  if (sample && path === '/marble-drop/icons/index.json') return Response.json(sample.index)
  if (sample && Object.hasOwn(sample.assets,path)) {
    const a = sample.assets[path]
    return typeof a === 'string' ? new Response(bytes(a)) : Response.json(a)
  }
  const url = new URL(path,'http://localhost')
  if (/^\/api\/videos(?:\/|$)/.test(url.pathname)) {
    if (init.method==='PUT' && rejectSave) return Response.json({ok:false,error:'TEST'},{status:400})
    const result = await videos({ path:url.pathname, method:init.method, query:Object.fromEntries(url.searchParams),
      headers:{'x-visitor-id':visitor}, body:JSON.parse(init.body||'{}'), cloud:{db},env:{} })
    if (!result.ok) throw Error(JSON.stringify(result))
    return Response.json(result)
  }
  if (url.pathname === '/api/songs') return Response.json({ ok:true, song })
  return Response.json({ok:true,themes:{}})
}
api.videos.uploadResultFile = async (videoId,{blob}) => {
  if (videoId !== id || !blob?.size) throw Error('未收到编码产物')
  receipt = {size:blob.size}
  return {ok:true}
}
const router = createRouter({history:createMemoryHistory(),routes:[
  {path:'/',component:Drop,props:()=>({id})}, {path:'/:pathMatch(.*)*',component:{render:()=>h('p','离线复验仅包含工作台')}},
]})
const page = signal(0)
const app = createApp({render:()=>h(RouterView,{key:page.value})})
app.config.errorHandler = err => log('页面错误 · '+err.message)

function assert(value,msg){ if(!value) throw Error(msg) }
async function wait(predicate,ms=30000) {
  const until = performance.now()+ms
  while (!predicate()) {
    if (performance.now()>until) throw Error('等待超时 · '+($('#steps').textContent)+' '+($('.stage-mask')?.innerText||''))
    await new Promise(resolve=>setTimeout(resolve,80))
  }
}
const engine = () => [...document.querySelectorAll('iframe')].map(f=>f.contentWindow).find(w=>w?.__debugLevel)
const level = () => window.fixtureLevel || engine()?.__debugLevel
const currentHost = () => window.fixtureHost || engine()?.__host
const ready = () => level() && test('split-ensemble') && !test('split-ensemble').disabled && !$('.stage-mask')
const savedOK = () => test('drop-save-state')?.textContent.includes('已保存')
const events = () => level().hits.map(h=>[h.eventId, h.t, level().balls[h.ball].trackId])
async function replaceStage(trigger,check) {
  const prev = level()
  trigger()
  await wait(()=>ready() && level()!==prev && check())
}
function verify() {
  const e=saved().drop.ensemble, lv=level()
  assert(e?.enabled && !!lv.ensemble,'请先检查改派或导入测试表')
  assert(test('ensemble-sound').checked === e.sound,'音色设置不一致')
  if (e.input==='score') {
    assert(lv.ensemble.input==='score' && lv.hits.length===81 && lv.groupAt(8).hitIds.length===2,'齐奏组或事件数错误')
    const blue=lv.balls.find(b=>b.trackId==='backing')
    assert(!blue.sampleAt(5) && blue.sampleAt(8).lifeId==='backing#2','出场不一致')
  } else {
    const edit=e.edits?.events?.[0]
    assert(edit && events().find(v=>v[0]===edit.eventId)?.[2]===edit.trackId,'逐击覆盖未恢复')
  }
  assert(saved().renderLyrics && window.__dropTiming.lyrics>0,'顶层配置或歌词丢失')
  return lv.hits.length+' 撞 · '+window.__dropTiming.ensembleAnalysis.source+' · '+(e.sound?'音色开':'音色关')
}
async function run(task) {
  const buttons=document.querySelectorAll('#checks button')
  buttons.forEach(b=>b.disabled=true)
  try { await task() }
  catch(e){ log('未通过 · '+e.message) }
  finally { rejectSave=false; buttons.forEach(b=>b.disabled=false) }
}
$('#test').onclick=()=>run(async()=>{
  log('切回按数量分球')
  if (level().ensemble || test('split-count').getAttribute('aria-checked')!=='true')
    await replaceStage(()=>test('split-count').click(),()=>!level().ensemble)
  const times=events().map(e=>e[1])
  log('启用合奏与本地分析')
  await replaceStage(()=>test('split-ensemble').click(),()=>level().ensemble)
  if(level().ensemble.input!=='mix') await replaceStage(()=>[...test('ensemble-panel').querySelectorAll('button')].find(b=>b.innerText==='恢复自动').click(),()=>level().ensemble.input==='mix')
  assert(JSON.stringify(times)===JSON.stringify(events().map(e=>e[1])),'全曲起音发生变化')
  const first=events()[0]
  log('逐击改派')
  await replaceStage(()=>test('ensemble-other').click(),()=>events()[0][2]!==first[2])
  assert(JSON.stringify(times)===JSON.stringify(events().map(e=>e[1])),'改派导致移拍')
  await wait(savedOK)
  log('模拟保存失败与重试')
  const prev=level()
  rejectSave=true
  test('ensemble-sound').click()
  await wait(()=>test('drop-save-failed'))
  rejectSave=false
  test('drop-save-failed').querySelector('button').click()
  await wait(savedOK)
  assert(prev===level(),'切换音色意外重建')
  log('改派、保存失败与重试通过 · '+verify())
})
$('#score').onclick=()=>run(async()=>{
  log('正在校验测试表')
  if(!test('ensemble-panel')) await replaceStage(()=>test('split-ensemble').click(),()=>test('ensemble-panel'))
  const input=test('ensemble-panel').querySelector('input[type=file]')
  const dt=new DataTransfer()
  dt.items.add(new File([JSON.stringify(__SCORE__)],'fixture.json',{type:'application/json'}))
  input.files=dt.files
  input.closest('details').open=true
  input.dispatchEvent(new Event('change'))
  await wait(()=>test('ensemble-confirm-import'))
  assert(test('ensemble-confirm-import').parentNode.textContent.includes('81 个事件'),'导入计数不符')
  await replaceStage(()=>test('ensemble-confirm-import').click(),()=>level().ensemble?.input==='score')
  await wait(savedOK)
  log('测试表导入通过 · '+verify())
})
$('#check').onclick=()=>run(async()=>{
  verify()
  const stored = await readFixture()
  assert(stored?.config_json===row.config_json,'测试库读回结果不一致')
  row = stored
  const previous=level()
  page.value++
  await wait(()=>ready() && level()!==previous)
  log((volatile?'已核对会话内重挂 · ':'已核对存储和实际舞台 · ')+verify())
})
$('#encode').onclick=()=>run(async()=>{
  verify()
  assert(level().ensemble.input==='score','请先导入三十秒测试表')
  const results=[]
  const format=$('select[aria-label="格式"]')
  format.value='webm'
  format.dispatchEvent(new Event('change'))
  try {
    for(const force of [false,true]){
      window.__FORCE_RECORDER__=force
      receipt=null
      log('正在验证'+(force?'实时录制':'精确编码'))
      await wait(()=>!test('export-btn').disabled)
      test('export-btn').click()
      await wait(()=>window.__dropExport().phase==='error'||(receipt && window.__dropExport().phase==='done'),180000)
      const report=window.__dropReport()?.json
      assert(receipt && report?.export.bytes===receipt.size && report.export.frames>0,'导出失败或报告不一致 '+window.__dropExport().lastError)
      assert(report.export.pipeline===(force?'recorder':'webcodecs'),'实际编码通道与预期不符')
      assert(report.ensemble.events===81 && saved().exportDurationMs>0,'合奏报告或时长不一致')
      results.push(report.export.pipeline+' '+report.export.frames+' 帧 '+receipt.size+' B')
    }
    log('本机导出通过 · '+results.join(' · ')+' · '+verify())
  } finally { window.__FORCE_RECORDER__=false }
})
function verifySample() {
  const lv = level()
  assert(lv?.ensemble?.input === 'mix' && !test('ensemble-sound').checked,'请选择自动合奏，关闭音色')
  const beats = song.rhythm.beats
  assert(lv.hits.length === beats.length && lv.hits.every((h,i)=>Math.round(h.t*1000)===beats[i]),'起音与撞击不符')
  assert(lv.stickers.length && window.__dropTiming.lyrics===sample.lines.length,'贴纸或测试字幕缺失')
  return lv
}
if (sample && !sample.demo) {
  let playback, encoding, linkUrl, measuredLevel, preview
  function beginMeasurement(lv,mode) {
    if (linkUrl) URL.revokeObjectURL(linkUrl)
    linkUrl=undefined
    $('#timing').hidden=true
    $('#timing').removeAttribute('href')
    if (lv!==measuredLevel || mode==='playback') {
      playback=undefined
      $('#metrics').textContent=''
    }
    if (lv!==measuredLevel || mode==='encoding') {
      encoding=undefined
      $('#result').textContent=''
    }
    // Export builds a separate high-resolution stage and replaces __dropTiming.
    // Keep the original preview timing even if its rebuild finishes before download.
    const t=window.__dropTiming
    preview={analysis:{...t.ensembleAnalysis}, totalBuildMs:t.buildMs, stageMs:t.stageMs,
      pickMs:t.pickMs, previewSize:t.size, events:t.hits, tracks:t.balls}
    measuredLevel=lv
  }
  const writeReport=()=>{
    if (linkUrl) URL.revokeObjectURL(linkUrl)
    const report={ schema:1, song:sample.id, hardware:'unverified', ...preview, playback, encoding }
    linkUrl=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}))
    const link=$('#timing')
    link.href=linkUrl
    link.hidden=false
  }
  $('#measure').onclick=()=>run(async()=>{
    const levelAtStart=verifySample(), span=pairWindow(levelAtStart.balls)
    beginMeasurement(levelAtStart,'playback')
    assert(span,'此曲无足够长的连续双球区间，不能作为双球 30 秒测试')
    const btn=test('play-btn'), host=currentHost(), timing=window.__dropTiming
    assert(!btn.innerText.includes('暂停') && !btn.disabled,'请先暂停并等建台完成')
    assert(!timing.offsetMs,'请先将相位归零')
    const seek=$('.seek')
    const tick=Math.ceil(1000*(span.start+.12-levelAtStart.T0)/(levelAtStart.T1-levelAtStart.T0))
    seek.value=tick
    seek.dispatchEvent(new Event('input'))
    const draw=host.draw, stats=measureFrames(span), viewport=[innerWidth,innerHeight]
    const hide=()=>{ if(document.hidden) stats.invalidate('页面进入后台') }
    const resize=()=>stats.invalidate('视口尺寸变化')
    const moved=()=>stats.invalidate('手动调整了播放位置')
    seek.addEventListener('input',moved)
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('resize',resize)
    hide()
    host.draw=function(t){
      draw.call(this,t)
      stats.record(performance.now(),t,performance.memory?.usedJSHeapSize)
    }
    try {
      btn.click()
      log('正在测量双球连续播放，请保持前台，勿拖动或调整设置')
      await wait(()=>{
        if(host!==currentHost() || levelAtStart!==level() || timing.offsetMs) stats.invalidate('舞台或相位改变')
        return stats.finished()
      },45000)
      playback={...stats.summary(),viewport,devicePixelRatio}
      writeReport()
      assert(playback.valid,playback.reason)
      const {first,peak,last}=playback.heapBytes
      const mem=first ? [first,peak,last].map(v=>Math.round(v/1048576)).join(' / ')+' MiB' : '不可用'
      $('#metrics').textContent=viewport.join('×')+' · '+playback.frames+' 次画面提交 / '+Math.round(playback.elapsedMs)+' ms · '+playback.fps.toFixed(1)+' fps · P95 帧间隔 '+playback.p95GapMs.toFixed(1)+' ms · JS 堆首 / 峰 / 尾 '+mem
      log((playback.meetsFps?'达到':'低于')+' 30 fps 目标。仅记录当前浏览器，设备类型需人工确认。')
    } finally {
      host.draw=draw
      seek.removeEventListener('input',moved)
      document.removeEventListener('visibilitychange',hide)
      window.removeEventListener('resize',resize)
      if(btn.innerText.includes('暂停')) btn.click()
    }
  })
  $('#full').onclick=()=>run(async()=>{
    const lv=verifySample(), start=performance.now()
    beginMeasurement(lv,'encoding')
    assert($('select[aria-label="格式"]').value==='mp4','请选择 MP4')
    await wait(()=>!test('export-btn').disabled)
    receipt=null
    test('export-btn').click()
    await wait(()=>['error','cancelled'].includes(window.__dropExport().phase) || (receipt && window.__dropExport().phase==='done'),600000)
    const report=window.__dropReport()?.json, info=report?.export
    assert(receipt && info?.bytes===receipt.size && info.frames>0 && report.ensemble.events===lv.hits.length,'导出未完成或报告不符')
    encoding={elapsedMs:performance.now()-start, pipeline:info.pipeline, frames:info.frames, bytes:info.bytes,
      width:info.width, height:info.height, encodeMs:info.encodeMs}
    writeReport()
    $('#result').textContent=info.pipeline+' · '+info.frames+' 帧 · '+info.bytes+' B · '+Math.round(encoding.elapsedMs)+' ms · '
    const link=document.createElement('a')
    link.href=test('download-btn').href
    link.style.color='#9eead3'
    link.textContent='保存本地 MP4'
    link.download='ensemble-song.mp4'
    link.removeAttribute('data-testid')
    $('#result').append(link)
  })
}
run(async()=>{
  await loadRow()
  app.use(router).mount('#app')
  await wait(ready,90000)
  if (sample?.demo) {
    await currentHost().ensureStickers()
    const lv = level()
    if (lv.ensemble?.input === 'relay') {
      assert(lv.balls.length === 2 && lv.hits.length === 52 && lv.stickers.length, '示例场景不完整')
      assert(lv.balls.every(b => b.sampleAt(lv.T0)), '开场必须双球同屏')
    }
  } else if (sample) {
    const lv=verifySample(), t=window.__dropTiming
    await currentHost().ensureStickers()
    log([initial, t.ensembleAnalysis.source+' '+t.ensembleAnalysis.ms+' ms', '总建台 '+t.buildMs+' ms',
      t.hits+' 撞（'+lv.balls.map(b=>b.n).join(' / ')+'）', t.lyrics+' 句', lv.stickers.length+' 贴纸',
      '与离线参考分工差 '+lv.hits.filter((h,i)=>lv.balls[h.ball].trackId!==sample.reference[i]).length+' 击'].join(' · '))
  } else log('工作台就绪 · '+initial+' · '+level().hits.length+' 撞 · '+(level().ensemble?.input||'原模式'))
})

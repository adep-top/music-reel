import { lanes, roles, validateSheet, mergeRange } from './ensemble-labels.js'

const {sheet:initial,audio,waveform} = __FIXTURE__
const $ = id=>document.getElementById(id)
const player=$('audio'), wave=$('wave'), pen=wave.getContext('2d')
const ids=Object.keys(initial.times), times=Object.values(initial.times), duration=initial.durationMs
const colors=['#1c9f8d','#ed9b40','#758bbd','#9b74ba']
const history=[]
let sheet=structuredClone(initial), index=0, loop=null, raf, dirty=false, left=0, drag=null
const span=Math.min(6500,duration)
const seconds=t=>(t/1000).toFixed(3)
const clock=ms=>String(Math.floor(ms/60000)).padStart(2,'0')+':'+seconds(ms%60000).padStart(6,'0')
const clamp=t=>Math.max(0,Math.min(duration,Math.round(t)))
const now=()=>clamp(player.currentTime*1000)
const current=()=>ids[index]
const status=(message,error=false)=>{
  $('status').textContent=message
  $('status').classList.toggle('error',error)
}
function snapshot() {
  history.push({sheet:structuredClone(sheet),index})
  if(history.length>80) history.shift()
  dirty=true
  status('有未保存的标注，请在离开前下载文件。')
}
function stop(){
  cancelAnimationFrame(raf)
  player.pause()
  loop=null
  $('play').textContent='▶ 播放'
  $('repeat').textContent='循环此击'
  $('listen').textContent='试听区间'
}
function locate(t){
  if (player.readyState) player.currentTime=clamp(t)/1000
  paint(t)
}
function tick(){
  if (loop && (now()>=loop.end || player.ended)) {
    locate(loop.start)
    if(player.paused) player.play().catch(failAudio)
  } else if(player.ended) { stop(); return }
  paint(now())
  raf=requestAnimationFrame(tick)
}
function failAudio(e){stop();status('播放失败，请重新点播放。'+e.message,true)}
function play(range){
  stop()
  loop=range
  if(loop) {
    locate(loop.start)
    $(loop.button).textContent='停止循环'
  }
  $('play').textContent='Ⅱ 暂停'
  player.play().catch(e=>{if(e.name!=='AbortError') failAudio(e)})
  raf=requestAnimationFrame(tick)
}
function repeat(){
  const at=times[index]
  play({start:clamp(at-460),end:clamp(at+800),button:'repeat'})
}
function nearest(t) {
  let best=0
  for(let i=1;i<ids.length;i++) if(Math.abs(times[i]-t)<Math.abs(times[best]-t)) best=i
  return best
}
function select(i,at=times[i]){
  if(i<0 || i>=ids.length) return
  const replay=loop?.button==='repeat'
  stop()
  index=i
  locate(at)
  refresh()
  if(replay) repeat()
}
function range(){
  const a=Math.round($('start').valueAsNumber*1000), b=Math.round($('end').valueAsNumber*1000)
  if(!(a>=0 && b<=duration && a<b)) return null
  return [a,b]
}
function setRange(a,b){
  $('start').value=seconds(clamp(Math.min(a,b)))
  $('end').value=seconds(clamp(Math.max(a,b)))
}
function paint(t) {
  const w=wave.clientWidth, h=wave.clientHeight, scale=Math.min(devicePixelRatio,2)
  if(!w || !h) return
  const width=Math.round(w*scale),height=Math.round(h*scale)
  if(wave.width!==width || wave.height!==height) {wave.width=width;wave.height=height}
  pen.setTransform(scale,0,0,scale,0,0)
  pen.clearRect(0,0,w,h)
  if(!drag) left=Math.max(0,Math.min(duration-span,t-span*.45))
  const x=ms=>(ms-left)*w/span
  $('clock').textContent=clock(t)
  $('seek').value=t
  $('window').textContent=seconds(left)+' – '+seconds(left+span)+' 秒'
  for(let i=0;i<w;i++){
    const v=waveform[Math.floor((left+i*span/w)*waveform.length/duration)]/255
    pen.fillStyle=i<=x(t)?'#87e1ce':'#8ba3c7'
    const amplitude=Math.max(1,v*h*.34)
    pen.fillRect(i,h*.47-amplitude,1,amplitude*2)
  }
  const selection=range()
  if(selection) {
    pen.fillStyle='#b4eaf125'
    pen.fillRect(x(selection[0]),0,x(selection[1])-x(selection[0]),h-18)
  }
  for(let i=0;i<times.length;i++){
    const at=x(times[i])
    if(at<0 || at>w) continue
    const role=sheet.events[ids[i]]
    pen.fillStyle=i===index?'#fff':'#b8cde072'
    pen.fillRect(at-1,12,i===index?2:1,h-34)
    pen.fillStyle=role==='?'?'#ccabe7':colors[roles.indexOf(role)]||'#b5c7df'
    pen.beginPath();pen.arc(at,7,i===index?5:3,0,Math.PI*2);pen.fill()
    if(i===index){pen.strokeStyle='#fff';pen.lineWidth=2;pen.stroke()}
  }
  pen.fillStyle='#f9c471';pen.fillRect(x(t)-1,16,2,h-36)
  pen.font='11px ui-monospace,monospace'
  pen.fillStyle='#a8bfdc'
  for(let q=Math.ceil(left/1000); q*1000<left+span;q++) pen.fillText(q+'s',x(q*1000),h-3)
}
function refresh(){
  const values=Object.values(sheet.events), count=values.length, complete=count===ids.length && sheet.intervalsReviewed
  $('count').textContent=count+' / '+ids.length+' 已标'
  $('progress').max=ids.length; $('progress').value=count
  $('event').textContent='第 '+(index+1)+' 击　'+clock(times[index])
  $('summary').textContent=[...roles,'?'].map(key=>(lanes[key]||'听不清')+' '+values.filter(v=>v===key).length).join('　')
  $('prev').disabled=index===0
  $('next').disabled=index===ids.length-1
  $('skip').disabled=count===ids.length
  $('undo').disabled=!history.length
  $('confirmed').checked=sheet.intervalsReviewed
  $('save').textContent=complete?'下载标注':'保存草稿'
  for(const btn of document.querySelectorAll('[data-role]')) btn.setAttribute('aria-pressed',sheet.events[current()]===btn.dataset.role)
  $('ranges').replaceChildren();$('chips').replaceChildren()
  Object.keys(lanes).forEach((key,i)=>{
    const track=document.createElement('div')
    track.className='track'
    track.style.setProperty('--color',colors[i])
    track.innerHTML='<span>'+lanes[key]+'</span><div class="rail"></div>'
    $('ranges').append(track)
    sheet[key].forEach(([a,b],j)=>{
      const bar=document.createElement('b')
      bar.style.left=a*100/duration+'%';bar.style.width=(b-a)*100/duration+'%'
      track.lastChild.append(bar)
      const chip=document.createElement('button')
      chip.textContent=lanes[key]+' '+seconds(a)+' – '+seconds(b)+' ×'
      chip.title='删除此区间'
      chip.onclick=()=>{snapshot();sheet[key].splice(j,1);sheet.intervalsReviewed=false;refresh()}
      $('chips').append(chip)
    })
  })
  paint(player.readyState?now():times[index])
}
function label(role){
  snapshot()
  sheet.events[current()]=role
  if($('advance').checked && index<ids.length-1) select(index+1)
  else refresh()
}
$('play').onclick=()=>player.paused?play(null):stop()
$('repeat').onclick=()=>loop?.button==='repeat'?stop():repeat()
$('speed').onchange=()=>player.playbackRate=Number($('speed').value)
$('seek').oninput=e=>{const t=e.target.valueAsNumber;select(nearest(t),t)}
$('prev').onclick=()=>select(index-1)
$('next').onclick=()=>select(index+1)
$('skip').onclick=()=>{
  for(let i=1;i<=ids.length;i++){
    const n=(index+i)%ids.length
    if(!sheet.events[ids[n]]) return select(n)
  }
}
for(const btn of document.querySelectorAll('[data-role]')) btn.onclick=()=>label(btn.dataset.role)
for(const [key,name] of Object.entries(lanes)) $('lane').add(new Option(name,key))
$('in').onclick=()=>{$('start').value=seconds(now());paint(now())}
$('out').onclick=()=>{$('end').value=seconds(now());paint(now())}
for (const id of ['start','end']) {
  $(id).max=seconds(duration)
  $(id).oninput=()=>paint(now())
}
$('listen').onclick=()=>{
  if(loop?.button==='listen') return stop()
  const r=range()
  if(!r) return status('请输入曲内有效起止秒数。',true)
  play({start:r[0],end:r[1],button:'listen'})
}
$('add').onclick=()=>{
  const key=$('lane').value, r=range()
  if(!r) return status('请输入曲内有效起止秒数。',true)
  snapshot()
  sheet[key]=mergeRange(sheet[key],...r)
  sheet.intervalsReviewed=false
  refresh()
}
$('confirmed').onchange=e=>{snapshot();sheet.intervalsReviewed=e.target.checked;refresh()}
$('undo').onclick=()=>{
  const last=history.pop()
  if(!last) return
  sheet=last.sheet
  dirty=true
  select(last.index)
  status('已撤销上一步。')
}
const pointer=e=>clamp(left+span*(e.clientX-wave.getBoundingClientRect().left)/wave.clientWidth)
wave.onpointerdown=e=>{
  if(!e.isPrimary) return
  stop()
  wave.setPointerCapture(e.pointerId)
  drag={from:pointer(e),x:e.clientX}
}
wave.onpointermove=e=>{
  if(!drag || !e.isPrimary || Math.abs(e.clientX-drag.x)<4) return
  setRange(drag.from,pointer(e))
  paint(now())
}
wave.onpointercancel=()=>{drag=null}
wave.onpointerup=e=>{
  if(!drag || !e.isPrimary) return
  const t=pointer(e), start=drag
  drag=null
  if(Math.abs(e.clientX-start.x)<4) select(nearest(t))
  else {setRange(start.from,t);paint(now())}
}
$('save').onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify(sheet,null,2)],{type:'application/json'}))
  const link=document.createElement('a')
  link.href=url;link.download='review-'+initial.reviewer+'.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
  dirty=false
  status('已请求下载 '+link.download+'，请确认文件已保存。还剩 '+(ids.length-Object.keys(sheet.events).length)+' 击未标。')
}
$('load').onclick=()=>$('file').click()
$('file').onchange=async e=>{
  const file=e.target.files[0]
  e.target.value=''
  if(!file) return
  try{
    if(file.size>2*1024*1024) throw Error('请使用小于 2 MiB 的标注文件')
    const parsed=validateSheet(JSON.parse(await file.text()),initial)
    if(dirty && !confirm('用这份草稿替换当前进度？可撤销。')) return
    stop()
    snapshot()
    sheet=parsed
    select(Math.max(0,ids.findIndex(id=>!sheet.events[id])))
    dirty=false
    status('已载入本席位的标注，定位到首个未标起音。')
  }catch(err){ status(err instanceof SyntaxError?'文件不是有效 JSON':err.message,true) }
}
document.addEventListener('keydown',e=>{
  if(e.ctrlKey || e.metaKey || e.altKey || e.repeat || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return
  const action={'1':()=>label('lead'),'2':()=>label('backing'),'3':()=>label('?'),
    ArrowLeft:()=>$('prev').click(),ArrowRight:()=>$('next').click(),' ':()=>$('repeat').click()}[e.key]
  if(action) {e.preventDefault();action()}
})
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}})
window.addEventListener('resize',()=>paint(now()))
$('duration').textContent='/ '+clock(duration)
$('seek').max=duration
setRange(0,Math.min(duration,1000))
player.onloadedmetadata=()=>locate(times[index])
player.onerror=()=>status('浏览器无法解码这段音频。',true)
player.src='data:audio/mpeg;base64,'+audio
refresh()

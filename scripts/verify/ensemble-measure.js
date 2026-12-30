// Find a continuous overlap of two life intervals, excluding entry/exit.
// This describes render load. Human voice activity is evaluated separately.
export function pairWindow(balls, seconds=30) {
  if (balls.length!==2) return null
  const [a,b]=balls.map(ball=>ball.lives)
  let i=0,j=0,best=null
  while(i<a.length && j<b.length) {
    const start=Math.max(a[i].first,b[j].first), end=Math.min(a[i].release,b[j].release)
    if(end-start>=seconds+.5 && (!best || end-start>best.end-best.start)) best={start,end}
    if(a[i].release<=b[j].release) i++
    else j++
  }
  return best
}

export function measureFrames(window) {
  const gaps=[]
  let start, last, reason='', heapPeak=null
  function invalidate(message) { reason ||= message }
  function record(ms,t,heap) {
    if(!Number.isFinite(ms) || !Number.isFinite(t) || t<window.start || t>=window.end)
      return invalidate('播放超出双球区间')
    if(last && (ms<last.ms || t<last.t)) return invalidate('播放回退')
    if(Number.isFinite(heap)) heapPeak=Math.max(heapPeak||0,heap)
    if(last && t===last.t) return
    if(last && Math.abs((t-last.t)*1000-(ms-last.ms))>500) invalidate('播放位置跳变')
    if(last) gaps.push(ms-last.ms)
    last={ms,t,heap:heap??null}
    start ||= last
  }
  function summary() {
    if(!start || !gaps.length) throw Error('没有连续的有效画面')
    const ms=last.ms-start.ms, mediaMs=(last.t-start.t)*1000
    if(ms<30000 || mediaMs<30000 || Math.abs(ms-mediaMs)>500) invalidate('未连续播放 30 秒')
    const sorted=gaps.slice().sort((a,b)=>a-b)
    const fps=ms>0 ? gaps.length*1000/ms : 0
    return {valid:!reason,reason,meetsFps:!reason && fps>=30, fps, frames:gaps.length+1,
      elapsedMs:ms, mediaMs, firstSec:start.t, lastSec:last.t, maxGapMs:sorted.at(-1),
      p95GapMs:sorted[Math.ceil(sorted.length*.95)-1],
      heapBytes:{first:start.heap,peak:heapPeak,last:last.heap}}
  }
  return {record,invalidate,summary,
    finished:()=>!!reason || !!start && last.ms-start.ms>=30000 && last.t-start.t>=30}
}

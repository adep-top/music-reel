// Verify the default full-song export against the source and the real
// geometry. No role edits, no extra strike audio, zero phase, initial seed.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { audioFixture, projector, stageFixture, moonlightFixture } from './ensemble-fixture.mjs'

const [, , source, movie, frames, bytes] = process.argv
assert.ok(source && movie && +frames && +bytes, '需要原曲、成片和报告中的帧数与字节数')
const meta = JSON.parse(execFileSync('ffprobe',['-v','error','-of','json','-show_format','-show_streams',movie]))
const video = meta.streams.find(s=>s.codec_type==='video')
const audio = meta.streams.find(s=>s.codec_type==='audio')
assert.deepEqual([video.codec_name,audio.codec_name,video.width,video.height,video.r_frame_rate], ['h264','aac',1080,1920,'30/1'])
assert.equal(+meta.format.size,+bytes)
assert.ok(+video.start_time===0 && +audio.start_time===0)
const relay = process.argv.includes('--demo')
const options = relay ? await moonlightFixture() : audioFixture(source)
const {lv} = await stageFixture(options)
assert.ok(Math.abs(+meta.format.duration-(lv.T1-lv.T0))<.05)
const pad = -lv.T0

// Find the best local waveform correlation every ten seconds. Test for
// constant delay and progressive drift, independent of container timestamps.
function pcm(file) {
  const raw = execFileSync('ffmpeg',['-v','error','-i',file,'-vn','-ar','8000','-ac','1','-f','f32le','-'],{maxBuffer:32<<20})
  return new Float32Array(raw.buffer,raw.byteOffset,raw.length/4)
}
const src = pcm(source), dst = pcm(movie)
const shifts = []
for(let i=0;i+8000<src.length;i+=80000){
  let best = -1, offset
  for(let lag=-640;lag<=640;lag++){
    let xx=0,xy=0,yy=0
    for(let j=i;j<i+8000;j++){
      const a=src[j], b=dst[j+Math.round(pad*8000)+lag]
      xx+=a*a; yy+=b*b; xy+=a*b
    }
    if(xx<.0001) break
    const correlation=xy/Math.sqrt(xx*yy)
    if(correlation>best) { best=correlation; offset=lag/8 }
  }
  if(offset!=null) shifts.push({at:i/8000,ms:offset,correlation:+best.toFixed(4)})
}
console.log({shifts})
assert.ok(shifts.length>=3 && shifts.every(s=>Math.abs(s.ms)<=25 && s.correlation>=.9),'原曲采样窗口未对齐')

// Decode once and inspect the nearest frame to each strike. Stream rather
// than buffering gigabytes. Count every decoded frame even after the last hit.
const w=180,h=320, rgb=Buffer.alloc(w*h*3), cam=projector(lv)
const child=spawn('ffmpeg',['-v','error','-i',movie,'-an','-vf','scale=180:320','-fps_mode','passthrough',
  '-f','rawvideo','-pix_fmt','rgb24','-'],{stdio:['ignore','pipe','inherit']})
const done=once(child,'close')
let f=0, n=0, index=0, maxMs=0, active=0, two=0, matched=0
const missing=[]
function supporting(b,p) {
  const [x,y]=cam.at(p.x,p.y,p.z)
  const cx=Math.round((x+1)*w/2), cy=Math.round((1-y)*h/2)
  let count=0
  for(let j=cy-5;j<=cy+5;j++) for(let i=cx-5;i<=cx+5;i++){
    const at=(j*w+i)*3
    if((rgb[at]-rgb[at+2])*(b.melody?1:-1)>48) count++
  }
  return count
}
for await (const chunk of child.stdout) {
  for(let pos=0;pos<chunk.length;){
    const len=chunk.copy(rgb,n,pos,pos+rgb.length-n)
    n+=len; pos+=len
    if(n<rgb.length) continue
    const t=f/30-pad
    cam.frame(t)
    // This denominator describes rendering the predicted schedule only.
    // Human overlap and accuracy are scored separately in ensemble-review.
    let present=0
    for(const b of lv.balls) {
      const p=b.sampleAt(t)
      if(!p || (!relay && p.phase==='enter') || p.phase==='exit') continue
      present++
      active++
      if(cam.visible(p.x,p.y,p.z) && supporting(b,p)>=22) matched++
    }
    if(present===2) two++
    while(index<lv.hits.length && Math.round((lv.hits[index].t+pad)*30)===f) {
      const hit=lv.hits[index++], b=lv.balls[hit.ball], p=b.sampleAt(t)
      maxMs=Math.max(maxMs,1000*Math.abs(t-hit.t))
      assert.ok(p && cam.visible(p.x,p.y,p.z))
      const count=supporting(b,p)
      if(count<22) missing.push({f,role:b.trackId,count})
    }
    n=0; f++
  }
}
assert.equal((await done)[0],0)
assert.equal(n,0)
console.log({decoded:f,bytes:+meta.format.size,duration:+meta.format.duration,checked:index,maxMs,active,matched,two,missing:missing.slice(0,10)})
assert.equal(f,+frames)
assert.equal(index,relay ? options.beats.grid.length : options.analysis.events.length)
assert.ok(maxMs<=25)
assert.equal(missing.length,0)
assert.ok(active>0 && matched===active)

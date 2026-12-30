// Decode only the fixed 10s preview, its short probe or the 30s workbench fixture.
// Decode the file, count frames and detect both tones at the unison attacks.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { R, ZB } from '../../public/marble-drop/js/level.js'
import { sceneScore, projector, stageFixture, scoreFixture } from './ensemble-fixture.mjs'

const inputs = process.argv.slice(2)
assert.ok(inputs.length, '请传入预览 WebM 或离线工作台的精确编码 MP4')
for (const file of inputs) {
  const { streams, format } = JSON.parse(execFileSync('ffprobe', ['-v','error','-count_frames',
    '-show_entries','stream=codec_type,start_time,nb_read_frames,width,height,r_frame_rate:format=size,duration','-of','json',file]))
  if (/\.mp4$/i.test(file)) {
    checkWorkbench(file,streams,format)
    continue
  }
  const full = Number(format.duration) > 5
  const start = full ? 0 : 7300, end = full ? 10000 : 8900
  const expected = new Map()
  for (const { tMs, trackId } of sceneScore) if (start <= tMs && tMs < end) {
    const at = tMs - start
    if (!expected.has(at)) expected.set(at, [])
    expected.get(at).push(trackId)
  }
  const audio = streams.find(s => s.codec_type === 'audio'), video = streams.find(s => s.codec_type === 'video')
  assert.ok(audio && video && Number(video.nb_read_frames) > 0)
  const shift = 1000 * (audio.start_time - video.start_time)
  assert.ok(Math.abs(shift) <= 25 && Math.abs(format.duration - (end - start)/1000) <= .05)
  const raw = execFileSync('ffmpeg', ['-v','error','-i',file,'-vn','-ac','1','-ar','48000','-f','f32le','-'],{ maxBuffer: 3 << 20 })
  const pcm = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
  const peak = pcm.reduce((a,x) => Math.max(a,Math.abs(x)), 0)
  assert.ok(peak > .01 && peak < 1)
  // Detect at -46 dBFS, then require the expected spectral components.
  // The first Opus attack starts at sample zero without a pre-roll.
  const threshold = 10 ** (-46 / 20)
  const attacks = []
  let last = -Infinity
  for (let i = 0; i < pcm.length; i++) if (Math.abs(pcm[i]) > threshold) {
    if (i - last > 4800) attacks.push(i)
    last = i
  }
  assert.equal(attacks.length, expected.size)
  const errorsMs = [...expected].map(([ms,roles],i) => {
    const at = attacks[i]
    const error = Math.round(at/48 + shift - ms)
    assert.ok(Math.abs(error) <= 25)
    for (const [role,freq] of [['lead',1310],['backing',436]]) {
      let x = 0, y = 0
      for (let j=0;j<960;j++) {
        const phi = 2 * Math.PI * freq * j / 48000
        x += pcm[at+j] * Math.cos(phi)
        y += pcm[at+j] * Math.sin(phi)
      }
      assert.equal(Math.hypot(x,y) / 960 > .002, roles.includes(role), role + ' at ' + ms)
    }
    return error
  })
  if (full) await verifyPixels(file)
  console.log({ file, frames:video.nb_read_frames, bytes:format.size, shift, peak, errorsMs })
}

// Probe decoded pixels, not renderer state. The expected positions use the
// production projection. Check color support inside each projected sphere
// and search for a blue ball during rest outside the fixed enamel strips.
async function verifyPixels(file) {
  const w = 360, h = 640, stride = w*h*3
  const { lv } = await stageFixture(scoreFixture())
  const cam = projector(lv)
  const rgb = execFileSync('ffmpeg',['-v','error','-i',file,'-an','-fps_mode','passthrough',
    '-pix_fmt','rgb24','-f','rawvideo','-'],{ maxBuffer: stride*301 })
  assert.equal(rgb.length, stride*300)
  let both = 0, rest = 0
  for (let f=0;f<300;f++) {
    const t = f/30, pixels = rgb.subarray(f*stride,(f+1)*stride)
    cam.frame(t)
    const pair = (t>=2 && t<4) || t>=8
    if (pair) both++
    for (const b of lv.balls) {
      if (!pair && !b.melody) continue
      const p = b.sampleAt(t)
      assert.ok(cam.visible(p.x,p.y,p.z))
      const [x,y] = cam.at(p.x,p.y,p.z)
      const cx = Math.round((1+x)*w/2), cy = Math.round((1-y)*h/2)
      let supporting = 0
      for (let dx=-10;dx<=10;dx++) for (let dy=-10;dy<=10;dy++) {
        const i = ((cy+dy)*w+cx+dx)*3
        const diff = pixels[i] - pixels[i+2]
        if (b.melody ? diff > 48 : diff < -48) supporting++
      }
      assert.ok(supporting > 80, 'frame ' + f + ' ' + b.name + ' pixels ' + supporting)
    }
    if (t >= 4.65 && t < 7.4) {
      rest++
      // The blue plates stay in the wall when the blue ball exits. Project
      // just the enamel cuboid from wallShelf, with a 2px codec margin.
      const enamel = new Uint8Array(w*h)
      for (const b of lv.balls) if (!b.melody) for (const hit of b.hits) {
        const xs = [], ys = []
        for (const dx of [-hit.cr, hit.cr]) for (const dy of [-.202,-.086]) for (const dz of [-.317,.053]) {
          const [x,y] = cam.at(hit.x+dx, hit.y-R+dy, ZB+dz)
          xs.push((1+x)*w/2)
          ys.push((1-y)*h/2)
        }
        const left = Math.max(0,Math.floor(Math.min(...xs))-2), right = Math.min(w,Math.ceil(Math.max(...xs))+2)
        if (left >= right) continue
        for (let y=Math.max(0,Math.floor(Math.min(...ys))-2);y<Math.min(h,Math.ceil(Math.max(...ys))+2);y++)
          enamel.fill(1,y*w+left,y*w+right)
      }
      let blue = 0
      for (let i=0;i<pixels.length;i+=3) if (!enamel[i/3] && pixels[i+2]-pixels[i]>100) blue++
      assert.ok(blue < 50, 'frame ' + f + ' blue pixels ' + blue)
    }
  }
  assert.equal(both, 120)
  assert.equal(rest, 82)
  console.log({ both, rest })
}

// Recorded by the offline workbench with the 81-event test score and
// default role gains. The 440 Hz gated test pulse resets every 400 ms.
// Subtract a lead-only pulse to distinguish the overlapping backing tone.
function checkWorkbench(file, streams, format) {
  const audio = streams.find(s => s.codec_type === 'audio')
  const video = streams.find(s => s.codec_type === 'video')
  assert.deepEqual([video.width,video.height,video.r_frame_rate],[1080,1920,'30/1'])
  assert.equal(Number(video.nb_read_frames),979)
  assert.ok(Math.abs(audio.start_time-video.start_time) <= .025)
  assert.ok(Math.abs(format.duration - 979/30) < .05)
  const raw = execFileSync('ffmpeg',['-v','error','-i',file,'-vn','-ac','1','-ar','48000','-f','f32le','-'],{maxBuffer:8<<20})
  const pcm = new Float32Array(raw.buffer,raw.byteOffset,raw.byteLength/4)
  const peak = pcm.reduce((a,x)=>Math.max(a,Math.abs(x)),0)
  assert.ok(peak > .1 && peak < 1)
  const pad = 950
  const attacks = []
  let last = -Infinity
  for (let i=0;i<pcm.length;i++) if (Math.abs(pcm[i])>.05) {
    if (i-last>4800) attacks.push(i/48)
    last=i
  }
  assert.equal(attacks.length,75)
  const worstMs = Math.max(...attacks.map((t,i)=>Math.abs(t-pad-i*400)))
  assert.ok(worstMs<=25)
  function magnitude(ms,hz,subtract) {
    let a=0,b=0
    for(let j=0;j<960;j++) {
      const x=pcm[(ms+pad)*48+j]-(subtract ? pcm[pad*48+j] : 0)
      const phi=j*2*Math.PI*hz/48000
      a+=x*Math.cos(phi)
      b+=x*Math.sin(phi)
    }
    return Math.hypot(a,b)/960
  }
  const backing=[]
  for (let ms=0;ms<30000;ms+=400) {
    assert.ok(magnitude(ms,1310,false)>.005,'缺少主轨音色 '+ms)
    if (magnitude(ms,436,true)>.005) backing.push(ms)
  }
  assert.deepEqual(backing,sceneScore.filter(e=>e.trackId==='backing').map(e=>e.tMs))
  console.log({file,frames:video.nb_read_frames,bytes:format.size,peak,worstMs,attacks:attacks.length,backing})
}

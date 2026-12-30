// Local animatic for timing review without a browser. Reads the same production
// stage sampler and camera matrices. This deliberately does not emulate WebGL.
import { mkdirSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { audioFixture, scoreFixture, projector, stageFixture } from './ensemble-fixture.mjs'
import { R } from '../../public/marble-drop/js/level.js'
const dir = 'output/ensemble'
mkdirSync(dir, { recursive: true })
const w = 540, h = 960, fps = 30
const frame = Buffer.alloc(w*h*3), paper = Buffer.alloc(frame.length)
let state = 3
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  state = (1664525 * state + 1013904223) >>> 0
  const tone = (state/4294967296 - .5)*8 - 12*((x/w-.25)**2+(y/h-.27)**2)
  const k = (y*w+x)*3
  paper[k] = 247+tone
  paper[k+1] = 240+tone
  paper[k+2] = 225+tone
}
function paint(x, y, width, height, fn) {
  const x0 = Math.max(0, Math.floor(x-width)), x1 = Math.min(w, Math.ceil(x+width))
  const y0 = Math.max(0, Math.floor(y-height)), y1 = Math.min(h, Math.ceil(y+height))
  for (let j=y0;j<y1;j++) for (let i=x0;i<x1;i++) {
    const rgba = fn((i-x)/width, (j-y)/height)
    if (!rgba) continue
    const a = Math.min(1, Math.max(0, rgba[3] ?? 1)), k = (j*w+i)*3
    for (let c=0;c<3;c++) frame[k+c] = Math.min(255, Math.max(0, frame[k+c]*(1-a)+rgba[c]*a))
  }
}
function disc(x,y,r,c,alpha=1) {
  paint(x,y,r+1,r+1,(u,v) => [...c,alpha*(1-Math.hypot(u,v))*(r+1)])
}
const ink = [71,59,50]
function shadow(x,y,rx,ry) {
  paint(x,y,rx,ry,(u,v) => [47,35,23,.26*Math.max(0,1-u*u-v*v)**2])
}
function marble(x,y,r,b,p) {
  shadow(x+10,y+18,r*1.55,r*1.45)
  const base = b.melody ? [245,163,31] : [47,121,225]
  paint(x,y,r,r,(u,v) => {
    const a = 1-u*u-v*v
    if (a<0) return null
    const z = Math.sqrt(a)
    const lat = u*Math.sin(p.spin+.5)+v*Math.cos(p.spin+.5)
    const band = b.melody ? Math.abs(lat+.25*z)<.085 : Math.cos(12*(lat+.22*z))>.4
    const lamp = Math.max(0,z*.74-u*.32-v*.6)
    const spec = 185*Math.exp(-75*((u+.34)**2+(v+.48)**2)) + 44*(1-z)**3
    return base.map((c,i) => ((band ? [255,247,214][i] : c)*(.49+.56*lamp+.11*p.energy))+spec)
  })
}
function plate(x,y,r,b,age,alpha,slope) {
  const base = b.melody ? [213,126,22] : [32,93,169]
  shadow(x+6,y+21,r+16,24)
  for (let row=0; row<3; row++) {
    const scale = row===0?.65:row===1?1:1.35
    const height = 5 + Math.abs(slope*r)
    const color = [...base.map(c=>c*scale+Math.max(0,.16-Math.abs(age))*300),alpha]
    paint(x,y+16-row*6,r,height,(u,v) => {
      const dy = v*height - slope*u*r
      return Math.max(0,(Math.abs(u)-.95)*r)**2 + dy**2 < 25 ? color : null
    })
  }
}
async function render(options,name,from,length,file) {
  const {lv} = await stageFixture(options)
  const cam = projector(lv)
  const xy = (x,y,z) => { const [a,b]=cam.at(x,y,z); return [(a+1)*w/2,(1-b)*h/2] }
  const child = spawn('ffmpeg',['-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',w+'x'+h,'-r',String(fps),'-i','-',
    ...(file ? ['-ss',String(from),'-t',String(length),'-i',file,'-map','0:v','-map','1:a','-c:a','aac','-b:a','192k'] : []),
    '-c:v','libx264','-preset','fast','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart',dir+'/'+name+'.mp4'],{stdio:['pipe','ignore','inherit']})
  for (let n=0;n<fps*length;n++) {
    const t = from+n/fps
    cam.frame(t)
    paper.copy(frame)
    const [cx,cy]=lv.camAt(t)
    for(let j=Math.round(cy)-9;j<=cy+8;j++) for(let i=-6;i<=6;i++) {
      const [x,y]=xy(i*.85,j,0)
      disc(x,y,1.5,ink,.18)
    }
    for (const hit of lv.hits) {
      const b=lv.balls[hit.ball], age=t-hit.t
      if (Math.abs(hit.y-cy) < 12) {
        const edge = side => {
          const offset = (hit.off+side)*hit.cr
          return xy(hit.x-hit.nx*R+hit.ny*offset,hit.y-hit.ny*R-hit.nx*offset)
        }
        const [a,c] = edge(-1), [d,e] = edge(1)
        plate((a+d)/2,(c+e)/2,(d-a)/2,b,age,1,(e-c)/(d-a))
      }
      if (age<0 || age>.32) continue
      const [x,y]=xy(hit.x-hit.nx*R,hit.y-hit.ny*R)
      for(let i=0;i<10;i++) {
        const a=i*2.4, d=(28+age*240)*(.8+.2*Math.sin(i*4))
        disc(x+d*Math.sin(a),y+d*Math.cos(a)-age*130,3*(1-age/.32),b.melody?[237,157,0]:[28,125,240])
      }
    }
    for (const b of lv.balls) {
      const p=b.sampleAt(t)
      if(!p) continue
      const [x,y]=xy(p.x,p.y,p.z)
      marble(x,y,xy(p.x+R,p.y,p.z)[0]-x,b,p)
    }
    // Timeline with distinct event marks, so simultaneous attacks and empty
    // intervals can also be read while scrubbing a silent proof.
    for(const b of lv.balls) {
      const y=865+b.id*22, color=b.melody?[221,137,20]:[40,106,197]
      paint(w/2,y,212,1,()=>[...ink,.15])
      for(const hit of b.hits) if(Math.abs(hit.t-t)<2.5) disc(w/2+(hit.t-t)*85,y,4,color,hit.t<=t?.5:1)
    }
    paint(w/2,876,1,22,()=>[...ink,.9])
    if (!child.stdin.write(Buffer.from(frame))) await once(child.stdin,'drain')
  }
  child.stdin.end()
  if (await once(child,'close').then(([code])=>code)) throw Error('ffmpeg failed')
  console.log(name, length*fps)
}
await render(scoreFixture(),'return',0,10)
const file = process.env.ENSEMBLE_HX
if (file) {
  const hx = audioFixture(file)
  // Directorial trial cues for the local sample only. No new timing points,
  // no ground-truth claims and no use of these assignments in the analyzer.
  const events = hx.analysis.events.filter(e => e.tMs <= 6050 || e.tMs === 6790 ||
    [51050,54050,55550,58550,63050,66050,69050,75040,78050].includes(e.tMs))
    .map(e => ({eventId:e.eventId,trackId:e.tMs === 6790?'lead':'backing'}))
  hx.settings.edits = { identity:hx.identity, events }
  await render(hx,'hx-intro',0,16,file)
  await render(hx,'hx-bridge',50,32,file)
}

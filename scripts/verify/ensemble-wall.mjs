// Run Stage.render against real Three.js objects without allocating a GPU.
import assert from 'node:assert/strict'
import { Box3, Color, DirectionalLight, Group, PerspectiveCamera, Vector3 } from 'three'
import { Stage } from '../../public/marble-drop/js/scene.js'
import { makeProp } from '../../public/marble-drop/js/props.js'
import { R, ZB, G } from '../../public/marble-drop/js/level.js'
import { useDemoDuet, DEMO_TITLE, DEMO_VIDEO_CONFIG } from '../../web/src/demo.js'
import { moonlightFixture, stageFixture, projector } from './ensemble-fixture.mjs'

export function checkShelves(lv) {
  // Transform the sphere into each stationary shelf's local coordinates.
  // The inset badge is narrower than the plank and extends below the pins.
  for (const b of lv.balls) {
    for (const h of b.hits) {
      const p = b.sampleAt(h.t)
      assert.equal(p.z, ZB)
      assert.equal(p.y, h.y)
      assert.equal(p.x, h.x)
      assert.ok(Math.abs(Math.hypot(h.nx,h.ny)-1) < 1e-10 && h.ny>0)
      // Differentiate the actual playback, including seek and long sustains.
      const eps = 1e-6
      const before = b.sampleAt(h.t-eps), after = b.sampleAt(h.t+eps)
      const incoming = [(h.x-before.x)/eps,(h.y-before.y)/eps]
      const outgoing = [(after.x-h.x)/eps,(after.y-h.y)/eps]
      const dot = ([x,y]) => x*h.nx+y*h.ny
      assert.ok(dot(incoming)<0 && dot(outgoing)>0,'法向速度未反转 '+h.id)
      const slip = (outgoing[0]-incoming[0])*h.ny - (outgoing[1]-incoming[1])*h.nx
      assert.ok(Math.abs(slip)<.001*Math.hypot(...outgoing),'切向速度不连续 '+h.id)
    }
    for (let f = Math.ceil(lv.T0*120); f/120 < lv.T1; f++) {
      const p = b.sampleAt(f/120)
      if (!p) continue
      for (const h of b.hits) {
        if (Math.abs(h.y-p.y)>1.2) continue
        const x = Math.abs((p.x-h.x)*h.ny - (p.y-h.y)*h.nx - h.off*h.cr)
        const y = (p.x-h.x)*h.nx + (p.y-h.y)*h.ny + R
        const dz = Math.max(0,p.z-ZB-.1)
        const gap = (hw,depth) => Math.hypot(Math.max(0,x-hw),Math.max(0,y,-depth-y),dz)
        const dist = Math.min(gap(h.cr,.24), h.motif==='star' ? gap(Math.min(.25,h.cr),.49) : Infinity)
        assert.ok(dist >= R-1e-7, '穿过固定板 '+h.id+' at '+f/120+' '+JSON.stringify({p,h,dist}))
      }
    }
  }
}

function checkStageFrames(lv) {
  const props = lv.hits.map(h => {
    const p = makeProp(h,[h.color])
    p.cull = {obj:p.group,x:h.x,y:h.y,r:1.2,on:false}
    p.theta = Math.atan2(-h.nx,h.ny)
    assert.equal(p.group.rotation.z,p.theta)
    // Check the physical contact plane before rotating into wall space.
    p.group.rotation.z = 0
    const bounds = new Box3().setFromObject(p.group)
    assert.ok(bounds.min.z < 0 && bounds.max.z >= ZB, '支架没有嵌入墙面')
    assert.ok(Math.abs(bounds.max.y - h.y + R) < 1e-6)
    p.group.rotation.z = p.theta
    p.transforms = p.group.children.map(child=>child.matrix.clone())
    return p
  })
  const balls = lv.balls.map(spec=>({spec,id:spec.id,group:new Group(),spin:new Group(),mat:{}}))
  const stage = Object.assign(Object.create(Stage.prototype), {
    level:lv, props, balls, ballById:new Map(balls.map(b=>[b.id,b])),
    view:{dx:0,dy:0,zoom:1,pitch:0,yaw:0}, root:new Group(), wall:new Group(),
    wallCols:lv.secs.map(s=>new Color(s.wall)), tmpColor:new Color(),
    wallMat:{color:new Color()}, scene:{background:new Color()}, sun:new DirectionalLight(),
    camera:new PerspectiveCamera(30,9/16,1,120), dist:6.7*16/9/(2*Math.tan(Math.PI/12)),
    sway:[.23,.15,.19], hemi:{}, ballLight:{}, cull:props.map(p=>p.cull),
    ghosts:[],hitLights:[],glows:[],rings:[],sparks:[],afterglows:[],decals:[],
    stickers:[],ambient:{},splashes:[],lines:[],fxState:()=>({wind:1,bolt:0,wet:0}),
    renderer:{render(){}},
  })
  const pos = new Vector3()
  let entered = 0, first = 0
  const seen = new Set()
  for (const t of [lv.T0, ...lv.hits.flatMap(h=>[h.t-.25,h.t,h.t+.25]), lv.T1, 19, 2, lv.T0]) {
    stage.render(t)
    stage.camera.updateMatrixWorld()
    for (const p of props) {
      const h = p.hit
      pos.set(h.x-h.nx*R,h.y-h.ny*R,ZB).project(stage.camera)
      if (Math.abs(pos.x)>1 || Math.abs(pos.y)>1) continue
      assert.equal(p.group.parent,stage.root)
      assert.ok(p.group.visible && p.group.rotation.z===p.theta)
      assert.deepEqual(p.group.position.toArray(),[h.x,h.y,ZB])
      p.group.updateMatrixWorld()
      assert.ok(p.group.children.every((c,i)=>c.matrix.equals(p.transforms[i])))
      if (!seen.has(h.id)) {
        assert.ok(t < h.t, '挡板直到撞击才出现')
        if (t===lv.T0) first++
        else entered++
        seen.add(h.id)
      }
    }
  }
  assert.ok(first>=3 && entered+first===52)
  console.log('Moonlight wall: opening shelves',first,'entered before impact',entered)
}

function checkBounce(lv) {
  const angles = [], spans = []
  for (const b of lv.balls) {
    const steps = []
    for (let i=1;i<b.hits.length;i++) {
      const a=b.hits[i-1], h=b.hits[i], dt=h.t-a.t
      const at = u => b.sampleAt(a.t+dt*u)
      const p=at(.25), mid=at(.5), q=at(.75)
      const arc = 4*(mid.y-(a.y+h.y)/2)
      assert.ok(at(.01).y>a.y && q.y>h.y && arc>2,'击后未立即弹起')
      assert.ok(Math.abs(p.y-2*mid.y+q.y+arc/8)<1e-8,'飞行中重力不恒定')
      if (dt>.46 && dt<.51) assert.ok(Math.abs(2*arc/(dt*dt)-G)<1e-7)
      steps.push(h.x-a.x)
    }
    assert.ok(steps.some((dx,i)=>dx*steps[i-1]>0),'机械左右交替')
    assert.ok(steps.some((dx,i)=>dx*steps[i-1]<0),'缺少折返')
    const xs = b.hits.map(h=>h.x)
    spans.push(Math.max(...xs)-Math.min(...xs))
    angles.push(...b.hits.map(h=>Math.atan2(-h.nx,h.ny)*180/Math.PI))
  }
  assert.ok(Math.min(...spans)>1.25)
  assert.ok(Math.min(...angles)<-12 && Math.max(...angles)>12)
  assert.ok(new Set(angles.map(Math.round)).size>=15)
  console.log('Moonlight motion: x spans',spans.map(x=>x.toFixed(2)), 'tilts', Math.min(...angles).toFixed(1), Math.max(...angles).toFixed(1))
}

export async function checkMoonlight() {
  const classic = {title:DEMO_TITLE,config:DEMO_VIDEO_CONFIG}
  assert.equal(useDemoDuet(classic),false,'经典模式不得自动启用示例双球')
  assert.equal(useDemoDuet({...classic,config:{...classic.config,drop:{renderMode:'classic'}}}),false)
  const video = {title:DEMO_TITLE,config:{...DEMO_VIDEO_CONFIG,drop:{renderMode:'multi'}}}
  assert.ok(useDemoDuet(video))
  for (const drop of [{renderMode:'multi',split:'count'}, {renderMode:'multi',balls:1}, {renderMode:'multi',ensemble:{enabled:false}}, {renderMode:'multi',disabledBands:[1]}])
    assert.equal(useDemoDuet({...video,config:{...video.config,drop}}),false)
  const options = await moonlightFixture()
  for (let seed=1;seed<=5;seed++) {
    const {lv} = await stageFixture(options,seed)
    assert.deepEqual(lv.hits.map(h=>Math.round(h.t*1000)),options.rhythm.beats)
    assert.deepEqual(lv.balls.map(b=>b.n),[26,26])
    assert.equal(lv.secs[0].wall,'#d8d9ea')
    assert.ok(lv.stickers.every(s=>s.file.startsWith('icons/night/')))
    assert.ok(lv.stickers.length && lv.decals.some(d=>d.text==='月光落在旧窗台'))
    const cam = projector(lv)
    for (let f=0;f/30+lv.T0<=lv.hits.at(-1).t;f++) {
      const t = f/30+lv.T0
      cam.frame(t)
      for (const b of lv.balls) {
        const p = b.sampleAt(t)
        assert.ok(p && cam.visible(p.x,p.y,p.z),'示例双球未入镜 '+t)
      }
    }
    checkBounce(lv)
    checkShelves(lv)
    checkStageFrames(lv)
  }
}

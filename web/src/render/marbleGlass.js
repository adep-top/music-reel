// 弹珠落片 · 玻璃折射版（WebGL 渲染层）
// 物理仍由 marblePhysics.js（planck.js）负责；本模块只把同一份刚体姿态用 Three.js 画成
// 真正会折射背景的厚玻璃拨片与玻璃弹珠：MeshPhysicalMaterial.transmission + 室内环境反射 + 倒角挤出几何。
// 渲染结果画进 WebGL canvas，再由 engine.js 合成进 1080×1920 主画布，导出/预览管线不变。
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { prand } from './marbleLayout.js'

// 第十一轮：真实三维分层——墙面在 z=0，拨片连同钢筋悬在墙前 Z_CARD，弹珠在最前 Z_BALL；
// 透视相机架在 z=D，用 k=(D-z)/D 补偿让每层投影后与 2D 物理平面（1 世界单位 = 1 画布像素）严格对齐，
// 但保留真实的遮挡/视差/阴影偏移。
const Z_WALL = 0
const Z_CARD = 46
const Z_BALL = 120
const CAM_D = 1500
// 主光方向（从场景指向光源）：左上前方的斜射冷白光，阴影落向右下，让「离墙悬着」一眼可读
const KEY_DIR = { x: -0.52, y: 0.82, z: 1.05 }

function lighten(hex, t) {
  const c = new THREE.Color(hex)
  c.lerp(new THREE.Color(0xffffff), t)
  return c
}

/** 以原点为中心的圆角矩形 Shape（供 ExtrudeGeometry 做带倒角的厚玻璃片）。 */
function roundedRectShape(w, h, r) {
  const x = -w / 2
  const y = -h / 2
  const rr = Math.min(r, w / 2, h / 2)
  const s = new THREE.Shape()
  s.moveTo(x + rr, y)
  s.lineTo(x + w - rr, y)
  s.absarc(x + w - rr, y + rr, rr, -Math.PI / 2, 0, false)
  s.lineTo(x + w, y + h - rr)
  s.absarc(x + w - rr, y + h - rr, rr, 0, Math.PI / 2, false)
  s.lineTo(x + rr, y + h)
  s.absarc(x + rr, y + h - rr, rr, Math.PI / 2, Math.PI, false)
  s.lineTo(x, y + rr)
  s.absarc(x + rr, y + rr, rr, Math.PI, Math.PI * 1.5, false)
  return s
}

export class MarbleGlassRenderer {
  constructor(W, H) {
    this.W = W
    this.H = H
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(1)
    renderer.setSize(W, H, false)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.08
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.VSMShadowMap
    this.renderer = renderer
    this.canvas = renderer.domElement

    const scene = new THREE.Scene()
    this.scene = scene
    // 透视相机：架在 z=CAM_D，在 z=0 墙面上 1 世界单位 = 1 画布像素（fov 按 H/2/D 反算）
    const fov = (2 * Math.atan(H / 2 / CAM_D) * 180) / Math.PI
    const camera = new THREE.PerspectiveCamera(fov, W / H, 20, 8000)
    camera.position.set(0, 0, CAM_D)
    camera.lookAt(0, 0, 0)
    this.camera = camera
    this.kCard = (CAM_D - Z_CARD) / CAM_D
    this.kBall = (CAM_D - Z_BALL) / CAM_D

    // 室内环境反射：给玻璃边缘、倒角、金属钢筋提供柔和的高光与折射底色
    const pmrem = new THREE.PMREMGenerator(renderer)
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04)
    scene.environment = envRT.texture
    scene.environmentIntensity = 0.78
    pmrem.dispose()

    // 灯光：左上主光（唯一投影光）+ 右下暖色轮廓光 + 左侧冷色补光
    const key = new THREE.DirectionalLight(0xfff6ec, 2.5)
    key.position.set(KEY_DIR.x * 1500, KEY_DIR.y * 1500, KEY_DIR.z * 1500)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    const sc = key.shadow.camera
    sc.left = -W * 0.78; sc.right = W * 0.78; sc.top = H * 0.66; sc.bottom = -H * 0.66
    sc.near = 200; sc.far = 4200
    key.shadow.bias = -0.0002
    key.shadow.normalBias = 2.4
    key.shadow.radius = 7
    key.shadow.blurSamples = 14
    const rim = new THREE.DirectionalLight(0xffd9f2, 1.1)
    rim.position.set(0.8, -0.7, 0.6)
    const fill = new THREE.DirectionalLight(0xcfe2ff, 0.55)
    fill.position.set(-1, -0.2, 0.5)
    scene.add(key, rim, fill)
    this.keyLight = key

    // 墙面：2D 层画好的霜玻璃墙照片贴在 z=0 的实体墙板上（不参与色调映射，保持原有画面）
    this.bgTex = null
    this.bgMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(W, H),
      new THREE.MeshBasicMaterial({ toneMapped: false }),
    )
    this.bgMesh.position.z = Z_WALL
    scene.add(this.bgMesh)

    // 阴影接收层：贴在墙面前 0.6px 的 ShadowMaterial 平面，只叠世界上真实投下的影子
    this.shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(W, H),
      new THREE.ShadowMaterial({ color: 0x070b16, opacity: 0.44 }),
    )
    this.shadowPlane.position.z = Z_WALL + 0.6
    this.shadowPlane.receiveShadow = true
    scene.add(this.shadowPlane)

    // 拨片与弹珠挂在 root 下
    this.root = new THREE.Group()
    scene.add(this.root)
    this.paddleGroups = []
    this.bracketGroups = []
    this.geomCache = new Map()
    this.matCache = new Map()

    // 霜玻璃微纹理：细密噪声同时当 bumpMap 与 roughnessMap，让玉片表面有真实的磨砂颗粒与高光破碎
    const nc = document.createElement('canvas')
    nc.width = nc.height = 256
    const nctx = nc.getContext('2d')
    const nimg = nctx.createImageData(256, 256)
    let seed = 20261220
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
    for (let i = 0; i < 256 * 256; i++) {
      const v = 150 + Math.round((rnd() - 0.5) * 70 + (rnd() - 0.5) * 30)
      nimg.data[i * 4] = nimg.data[i * 4 + 1] = nimg.data[i * 4 + 2] = v
      nimg.data[i * 4 + 3] = 255
    }
    nctx.putImageData(nimg, 0, 0)
    const noiseTex = new THREE.CanvasTexture(nc)
    noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping
    noiseTex.repeat.set(3, 1.4)
    this.frostNoise = noiseTex

    // 弹珠：高透折射球（肥皂泡材质在 render() 里切换）
    this.ball = new THREE.Mesh(
      new THREE.SphereGeometry(1, 56, 36),
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        transmission: 0.92,
        thickness: 10,
        roughness: 0.03,
        metalness: 0,
        ior: 1.45,
        attenuationColor: new THREE.Color('#e6d6ff'),
        attenuationDistance: 170,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
        envMapIntensity: 1.6,
        specularIntensity: 1,
        iridescence: 0.75,
        iridescenceIOR: 1.35,
        iridescenceThicknessMinimum: 120,
        iridescenceThicknessMaximum: 520,
        dispersion: 3.2,
        emissive: new THREE.Color('#b9a8ff'),
        emissiveIntensity: 0.09,
      }),
    )
    this.ball.castShadow = true
    this.ball.visible = false
    this.root.add(this.ball)
  }

  _cardGeometry(cw, ch, radius) {
    const key = `${Math.round(cw)}x${Math.round(ch)}x${Math.round(radius)}`
    let g = this.geomCache.get(key)
    if (!g) {
      const shape = roundedRectShape(cw, ch, radius)
      // 厚度/倒角随片高比例缩放：样板片高 28 时保持 17 / 3.5 不变，小球/大球档位立体比例不塌不胖
      const k = Math.max(0.3, ch / 28)
      const depth = 17 * k
      const bevel = 3.5 * k
      g = new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: true,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 3,
        curveSegments: 10,
        steps: 1,
      })
      g.center()
      this.geomCache.set(key, g)
    }
    return g
  }

  _cardMaterial(hex, style = 'glass') {
    const key = `${style}:${hex}`
    let m = this.matCache.get(key)
    if (!m) {
      const base = new THREE.Color(hex)
      // frost：霜玻风铃样式——奶白磨砂半透玻璃 + 内部粉彩辉光，像视频里的背光磨砂拨片
      const frost = style === 'frost'
      m = new THREE.MeshPhysicalMaterial({
        // 第十二轮：晶莹剔透的彩玻——更清的透射（0.86）、更厚的厚度（22）+ 贴合本色的衰减（22），
        // 高频清漆 + 色散 1.1 + 微弱虹彩，未撞时由 render 的暗态“玉瓷”压成不发光的冷白半透
        color: lighten(hex, frost ? 0.42 : 0.58),
        transmission: frost ? 0.86 : 0.72,
        thickness: frost ? 22 : 13,
        roughness: frost ? 0.05 : 0.08,
        metalness: 0,
        ior: frost ? 1.52 : 1.5,
        attenuationColor: base,
        attenuationDistance: frost ? 22 : 42,
        clearcoat: frost ? 1 : 1,
        clearcoatRoughness: frost ? 0.04 : 0.04,
        envMapIntensity: frost ? 1.55 : 1.4,
        specularIntensity: frost ? 1 : 1,
        dispersion: frost ? 1.1 : 0.7,
        iridescence: frost ? 0.3 : 0,
        emissive: lighten(hex, frost ? 0.72 : 0.45),
        emissiveIntensity: frost ? 0.0 : 0.18,
        transparent: true,
      })
      if (frost && this.frostNoise) {
        // 玉片/霜玻璃的磨砂颗粒：法线扰动 + 粗糙度扰动（真实材质的高光破碎感）
        m.bumpMap = this.frostNoise
        m.bumpScale = 0.9
        m.roughnessMap = this.frostNoise
      }
      this.matCache.set(key, m)
    }
    return m
  }

  _rodMaterial(style = 'glass') {
    if (style === 'frost') {
      // 第九轮：黑色螺纹钢筋——粘在钢琴片背面长边，向下插入墙面
      if (!this._pinMat) {
        this._pinMat = new THREE.MeshStandardMaterial({ color: 0x15171c, metalness: 0.9, roughness: 0.34, envMapIntensity: 0.9 })
      }
      return this._pinMat
    }
    if (!this._rodMat) {
      this._rodMat = new THREE.MeshStandardMaterial({ color: 0x1b1728, roughness: 0.45, metalness: 0.2 })
    }
    return this._rodMat
  }

  /** 重建拨片网格（节点、配色或样式变化时调用）。style: 'glass' 透明玻璃瓷 | 'frost' 霜玻风铃。 */
  syncNodes(nodes, geoms, colors, radius = 16, style = 'glass', opts = null) {
    const run = style === 'frost' && !!opts?.run
    const key = nodes.map((n, i) => `${n.tMs}:${colors[i % colors.length]}:${Math.round(geoms[i].cw)}x${Math.round(geoms[i].ch)}`).join('|') + `#r${radius}#${style}#${run ? 'run' : 'plain'}`
    if (this._nodesKey === key) return
    this._nodesKey = key
    this.style = style
    this.runMode = run
    for (const g of this.paddleGroups) {
      this.root.remove(g)
      g.userData.card.material.dispose()
    }
    this.paddleGroups = []
    for (const bg of this.bracketGroups) if (bg) this.root.remove(bg)
    this.bracketGroups = []
    const rodMat = this._rodMaterial(style)
    const beadMat = rodMat
    const frost = style === 'frost'
    const sampleK = Math.max(28, Math.min(56, (geoms[0]?.ch || 28))) / 28
    const rr = frost ? Math.min(radius, 9 * sampleK) : radius
    // 共享小几何体（钢筋 / 入墙法兰 / 筋环 / 垫圈 / F 形金属架 / 螺旋弹簧），重建拨片时不重复创建
    if (!this._rodGeo) {
      this._rodGeo = new THREE.CylinderGeometry(4.0, 4.0, 1, 16)       // 单位长，按需 scale.y 拉长
      this._unitCyl = new THREE.CylinderGeometry(1, 1, 1, 12)          // 半径 1、长度 1 的单位圆柱（F 架/横臂/螺丝）
      this._collarGeo = new THREE.CylinderGeometry(9.5, 9.5, 3.2, 24)
      this._ribGeo = new THREE.CylinderGeometry(5.0, 5.0, 2.4, 18)
      this._washerGeo = new THREE.CylinderGeometry(8.2, 7.2, 2.2, 20)
      this._collarMat = new THREE.MeshStandardMaterial({ color: 0x0b0d10, metalness: 0.75, roughness: 0.42, envMapIntensity: 0.7 })
      this._ribMat = new THREE.MeshStandardMaterial({ color: 0x2a2e36, metalness: 0.95, roughness: 0.3, envMapIntensity: 1.0 })
      // F 形金属架：深枪灰钢架 + 深钢色弹簧（比架体略亮，线圈可读）+ 亮钢螺丝头
      this._bracketMat = new THREE.MeshStandardMaterial({ color: 0x171b22, metalness: 0.94, roughness: 0.32, envMapIntensity: 1.0 })
      this._springMat = new THREE.MeshStandardMaterial({ color: 0x46505c, metalness: 0.95, roughness: 0.26, envMapIntensity: 1.35 })
      this._screwMat = new THREE.MeshStandardMaterial({ color: 0xbcc5cf, metalness: 0.97, roughness: 0.2, envMapIntensity: 1.5 })
      // 单位螺旋弹簧：绕局部 y 轴，半径 1、长度 1；4.5 圈
      const pts = []
      const seg = 108, turns = 4.5
      for (let q = 0; q <= seg; q++) {
        const t = q / seg, a = t * Math.PI * 2 * turns
        pts.push(new THREE.Vector3(Math.cos(a), t - 0.5, Math.sin(a)))
      }
      this._springGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), seg, 0.25, 6, false)
    }
    nodes.forEach((n, i) => {
      const { cw, ch } = geoms[i]
      const group = new THREE.Group()
      // 每片独立材质实例：命中脉冲 / 已过淡化需要逐片改 opacity 与自发光
      const card = new THREE.Mesh(this._cardGeometry(cw, ch, rr), this._cardMaterial(colors[i % colors.length] || '#f7c6dd', style).clone())
      card.position.z = Z_CARD
      card.castShadow = true
      group.add(card)
      // 第十二轮：每片“插进墙里的深浅”确定性微差（±4.5px，人工一片片插进去的手感）；非霜玻模式为 0
      const zj = frost ? (prand(i * 23 + 11) * 2 - 1) * 4.5 : 0
      group.position.z = zj
      // 吊杆/销钉 + 端头圆珠：本地 +y 为屏幕下方（背面法线）
      if (frost) {
        // 霜玻风铃：每片拨片由一套「F 形金属架」挂在墙上（替代旧的单根钢筋）——
        //   竖脊在拨片左后方，底端弯折插入墙面（带法兰圈）；竖脊上、中两道横臂横穿拨片背后，
        //   每道横臂外段套一只螺旋弹簧（靠拨片左缘露出，透过霜玻璃也能看到），横臂末端以螺丝锁进拨片正面。
        // 拨片受击时由弹簧回弹（marblePhysics.frostRecoilOffset）；F 架固定在墙上，弹簧随击退位移压缩/回弹。
        const pk = ch / 28
        const bracket = new THREE.Group()
        const spineX = -(cw / 2 + 16 * pk)
        const spineZ = Z_CARD - 11.5 * pk
        const yTop = -ch / 2 - 4 * pk
        const yBot = ch / 2 + 34 * pk
        const spineLen = yBot - yTop
        const spine = new THREE.Mesh(this._unitCyl, this._bracketMat)
        spine.scale.set(3.0 * pk, spineLen, 3.0 * pk)
        spine.position.set(spineX, (yTop + yBot) / 2, spineZ)
        spine.castShadow = true
        bracket.add(spine)
        // F 底端：沿 -z 弯进墙面的一小段插脚 + 贴墙法兰
        const legLen = spineZ + 10 + zj
        const leg = new THREE.Mesh(this._unitCyl, this._bracketMat)
        leg.rotation.x = Math.PI / 2
        leg.scale.set(3.0 * pk, legLen, 3.0 * pk)
        leg.position.set(spineX, yBot, spineZ - legLen / 2)
        leg.castShadow = true
        const flange = new THREE.Mesh(this._collarGeo, this._collarMat)
        flange.rotation.x = Math.PI / 2
        flange.scale.set(1.0 * pk, 1, 1.0 * pk)
        flange.position.set(spineX, yBot, 1.6 - zj)
        flange.castShadow = true
        bracket.add(leg, flange)
        // 两道横臂 + 螺旋弹簧；横臂末端螺丝锁进拨片正面（随拨片移动）
        const armEndX = cw * 0.18
        const armYs = [-ch * 0.32, ch * 0.22]
        const armLen = armEndX - spineX
        const springLen = Math.min(15 * pk, armLen * 0.4)
        const springX0 = spineX + 4 * pk
        const springR = 6 * pk
        const springs = []
        for (const ay of armYs) {
          const arm = new THREE.Mesh(this._unitCyl, this._bracketMat)
          arm.rotation.z = Math.PI / 2
          arm.scale.set(2.4 * pk, armLen, 2.4 * pk)
          arm.position.set((spineX + armEndX) / 2, ay, spineZ)
          arm.castShadow = true
          bracket.add(arm)
          const coil = new THREE.Mesh(this._springGeo, this._springMat)
          coil.rotation.z = Math.PI / 2
          coil.scale.set(springR, springLen, springR)
          coil.position.set(springX0 + springLen / 2, ay, spineZ)
          coil.castShadow = true
          coil.userData.baseSpringR = springR
          bracket.add(coil)
          springs.push({ mesh: coil, x0: springX0, len0: springLen, r0: springR })
          // 螺丝接口（拨片正面两颗内六角金属螺丝：深色垫圈 + 亮钢螺丝头 + 内六角孔）
          const washer = new THREE.Mesh(this._unitCyl, this._collarMat)
          washer.rotation.x = Math.PI / 2
          washer.scale.set(5.2 * pk, 1.2 * pk, 5.2 * pk)
          washer.position.set(armEndX, ay, Z_CARD + 12.6 * pk)
          const screw = new THREE.Mesh(this._unitCyl, this._screwMat)
          screw.rotation.x = Math.PI / 2
          screw.scale.set(4.0 * pk, 2.2 * pk, 4.0 * pk)
          screw.position.set(armEndX, ay, Z_CARD + 13.4 * pk)
          screw.castShadow = true
          const socket = new THREE.Mesh(this._unitCyl, this._collarMat)
          socket.rotation.x = Math.PI / 2
          socket.scale.set(1.9 * pk, 0.7 * pk, 1.9 * pk)
          socket.position.set(armEndX, ay, Z_CARD + 14.6 * pk)
          group.add(washer, screw, socket)
        }
        bracket.visible = false
        this.root.add(bracket)
        this.bracketGroups.push(bracket)
        group.userData.springs = springs
        group.userData.pk = pk
      } else {
        this.bracketGroups.push(null)
        const rodLen = 26
        const rod = new THREE.Mesh(this._rodGeo, rodMat)
        rod.scale.set(0.55, rodLen, 0.55)
        rod.position.set(0, ch / 2 + rodLen / 2, Z_CARD)
        const bead = new THREE.Mesh(new THREE.SphereGeometry(6, 16, 12), beadMat)
        bead.position.set(0, ch / 2 + rodLen, Z_CARD + 8)
        rod.castShadow = true
        group.add(rod, bead)
      }
      group.userData = { card, cw, ch, zj, baseHex: colors[i % colors.length] || '#f7c6dd' }
      group.visible = false
      this.root.add(group)
      this.paddleGroups.push(group)
    })
  }

  /**
   * 渲染一帧。
   * @param {object} o
   * @param {HTMLCanvasElement} o.bgCanvas 已绘制墙面/背景拨片/火花的 2D 背景层
   * @param {number} o.camX 相机世界坐标 x
   * @param {number} o.camY 相机世界坐标 y
   * @param {Array} o.paddles 物理拨片姿态 [{x,y,angle}]
   * @param {Array} o.nodes 节点（含 hitAtMs）
   * @param {number} o.ms 当前时间
   * @param {number} o.ballRadius 弹珠半径
   * @param {{x:number,y:number}} o.ball 弹珠世界坐标
   * @param {number} o.pulse 弹珠命中脉冲 0~1
   * @param {string} [o.ballTint] 主题色（配色第一主色），给弹珠玻璃染色
   */
  render({ bgCanvas, camX, camY, paddles, nodes, ms, ballRadius, ball, pulse = 0, ballTint = null, bubble = false }) {
    // 肥皂泡弹珠 / 玻璃弹珠 材质切换
    if (bubble !== this._bubble) {
      this._bubble = bubble
      this._ballTint = null
      const bm = this.ball.material
      if (bubble) {
        bm.color.set(0xffffff)
        bm.transmission = 1
        bm.thickness = 3.5
        bm.roughness = 0.0
        bm.ior = 1.18
        bm.attenuationColor.set('#eef2ff')
        bm.attenuationDistance = 500
        bm.clearcoat = 1
        bm.clearcoatRoughness = 0
        bm.envMapIntensity = 2.0
        bm.iridescence = 1
        bm.iridescenceIOR = 1.75
        bm.iridescenceThicknessMinimum = 180
        bm.iridescenceThicknessMaximum = 620
        bm.dispersion = 1.2
        bm.emissive.set('#ffffff')
        bm.emissiveIntensity = 0.05
      } else {
        bm.color.set(0xf7f2ff)
        bm.transmission = 0.92
        bm.thickness = 10
        bm.roughness = 0.03
        bm.ior = 1.45
        bm.attenuationColor.set('#e6d6ff')
        bm.attenuationDistance = 170
        bm.envMapIntensity = 1.6
        bm.iridescence = 0.75
        bm.iridescenceIOR = 1.35
        bm.iridescenceThicknessMinimum = 120
        bm.iridescenceThicknessMaximum = 520
        bm.dispersion = 3.2
        bm.emissive.set('#b9a8ff')
        bm.emissiveIntensity = 0.09
      }
    }
    // 弹珠按配色染色：衰减色 / 自发光都随主题色走（肥皂泡不染色）
    if (!bubble && ballTint && ballTint !== this._ballTint) {
      this._ballTint = ballTint
      const bm = this.ball.material
      bm.attenuationColor.copy(lighten(ballTint, 0.22))
      bm.emissive.copy(lighten(ballTint, 0.35))
    }
    const { W, H } = this
    // 背景贴图每帧更新（玻璃折射需要看到最新画面）
    if (!this.bgTex) {
      this.bgTex = new THREE.CanvasTexture(bgCanvas)
      this.bgTex.colorSpace = THREE.SRGBColorSpace
      this.bgTex.minFilter = THREE.LinearFilter
      this.bgTex.magFilter = THREE.LinearFilter
      this.bgTex.generateMipmaps = false
      this.bgMesh.material.map = this.bgTex
      this.bgMesh.material.needsUpdate = true
    }
    this.bgTex.needsUpdate = true

    // 拨片：世界坐标 → 屏幕坐标 → GL 坐标（中心原点、y 向上）
    for (let i = 0; i < this.paddleGroups.length; i++) {
      const group = this.paddleGroups[i]
      const bgroup = this.bracketGroups[i]
      const pose = paddles[i]
      if (!pose) { group.visible = false; if (bgroup) bgroup.visible = false; continue }
      const sx = pose.x - camX
      const sy = pose.y - camY
      const { cw, ch } = group.userData
      if (sy < -260 || sy > H + 260 || sx < -260 || sx > W + 260) {
        group.visible = false
        if (bgroup) bgroup.visible = false
        continue
      }
      group.visible = true
      // 透视补偿：把 z=Z_CARD+zj 的拨片按 k=(D-Z-zj)/D 缩放并向画面中心收拢，使它的投影与 2D 物理平面逐像素重合
      const zj = group.userData.zj || 0
      const kc = (CAM_D - Z_CARD - zj) / CAM_D
      group.position.set((sx - W / 2) * kc, (H / 2 - sy) * kc, zj)
      group.scale.setScalar(kc)
      group.rotation.z = -pose.angle
      // F 形金属架固定在墙上（用节点基准位置，不随拨片击退移动）；弹簧随击退位移压缩、回弹时舒展
      if (bgroup && nodes[i]) {
        const n = nodes[i]
        const nsx = n.wx - camX
        const nsy = n.wy - camY
        bgroup.visible = true
        bgroup.position.set((nsx - W / 2) * kc, (H / 2 - nsy) * kc, zj)
        bgroup.scale.setScalar(kc)
        bgroup.rotation.z = -pose.angle
        const springs = group.userData.springs
        if (springs?.length) {
          // 沿背面法线（局部 +y）的有符号击退位移；负值为回弹过冲（弹簧反向微微拉伸）
          const rSigned = (pose.x - n.wx) * (-Math.sin(n.tilt)) + (pose.y - n.wy) * Math.cos(n.tilt)
          const u = Math.max(-0.5, Math.min(1, rSigned / 7.5))
          const lenK = 1 - 0.36 * u
          const bulgeK = 1 + 0.16 * Math.max(0, u)
          for (const sp of springs) {
            sp.mesh.scale.set(sp.r0 * bulgeK, sp.len0 * lenK, sp.r0 * bulgeK)
            sp.mesh.position.x = sp.x0 + (sp.len0 * lenK) / 2
          }
        }
      }
      const hitAt = nodes[i]?.hitAtMs
      const since = hitAt == null ? -1 : ms - hitAt
      const card = group.userData.card
      const mat = card.material
      const frost = this.style === 'frost'
      if (frost && this.runMode) {
        // 按字落片：暗（玉瓷）→ 亮（彩玻发光）状态机。未碰撞 = 不发光的半透玉片（磨砂、带一点自身色相）；
        // 命中后 150ms 内点亮成这片自己的颜色、晶莹剔透并常亮，命中瞬间有一次亮度/尺寸脉冲。
        const lit = since < 0 ? 0 : Math.min(1, since / 150)
        const flash = since >= 0 ? Math.exp(-since / 220) : 0
        const u = group.userData
        if (!u.palette) {
          const base = new THREE.Color(u.baseHex)
          u.palette = {
            litColor: lighten(u.baseHex, 0.3),
            litEmissive: lighten(u.baseHex, 0.12),
            litAtten: base.clone(),
            // 未撞：不发光的玉片/白瓷玻璃——淡玉色（掺 55% 本色，片片有色差但都很淡）、无自发光
            darkColor: new THREE.Color('#dcebe4'),
            darkEmissive: new THREE.Color('#0b1114'),
            darkAtten: new THREE.Color('#d5e8df').lerp(base, 0.45),
          }
        }
        const pal = u.palette
        mat.color.copy(pal.darkColor).lerp(pal.litColor, lit)
        mat.emissive.copy(pal.darkEmissive).lerp(pal.litEmissive, lit)
        mat.attenuationColor.copy(pal.darkAtten).lerp(pal.litAtten, lit)
        mat.transmission = 0.8 + 0.1 * lit
        mat.roughness = 0.16 - 0.12 * lit
        mat.bumpScale = 0.9 - 0.55 * lit
        mat.thickness = 18 + 6 * lit
        mat.attenuationDistance = 60 - 38 * lit
        mat.iridescence = 0.12 + 0.25 * lit
        mat.opacity = 1
        mat.emissiveIntensity = lit > 0 ? 0.62 * lit + 0.85 * flash : 0
        card.scale.setScalar(1 + 0.055 * flash)
      } else {
        // 命中脉冲：釉面提亮泛光 + 轻微放大
        const hit = since >= 0 ? Math.exp(-since / 170) : 0
        const passed = since > 260
        mat.emissiveIntensity = (frost ? 0.44 : 0.18) + 0.6 * hit
        mat.opacity = passed ? (frost ? 0.58 : 0.62) : hit > 0.25 ? 1 : frost ? 0.94 : 0.9
        card.scale.setScalar(1 + 0.035 * hit)
      }
    }

    // 弹珠
    if (ball) {
      const sx = ball.x - camX
      const sy = ball.y - camY
      const breathe = 1 + 0.04 * Math.sin(ms / 500) + 0.08 * pulse
      this.ball.visible = true
      // 透视补偿：球心按 kBall 收拢 + 半径按 kBall 缩放，投影半径才与物理半径一致（仍保留真实球面透视与近大远小）
      this.ball.position.set((sx - W / 2) * this.kBall, (H / 2 - sy) * this.kBall, Z_BALL)
      this.ball.scale.setScalar(ballRadius * breathe * this.kBall)
    } else {
      this.ball.visible = false
    }

    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    for (const g of this.geomCache.values()) g.dispose()
    for (const m of this.matCache.values()) m.dispose()
    this.geomCache.clear()
    this.matCache.clear()
    this.bgTex?.dispose()
    this.ball.geometry.dispose()
    this.ball.material.dispose()
    this.renderer.dispose()
  }
}
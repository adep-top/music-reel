// 弹珠落片 · 玻璃折射版（WebGL 渲染层）
// 物理仍由 marblePhysics.js（planck.js）负责；本模块只把同一份刚体姿态用 Three.js 画成
// 真正会折射背景的厚玻璃拨片与玻璃弹珠：MeshPhysicalMaterial.transmission + 室内环境反射 + 倒角挤出几何。
// 渲染结果画进 WebGL canvas，再由 engine.js 合成进 1080×1920 主画布，导出/预览管线不变。
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'

const Z_CARD = 0
const Z_BG = -600
const Z_BALL = 120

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
    this.renderer = renderer
    this.canvas = renderer.domElement

    const scene = new THREE.Scene()
    this.scene = scene
    // 正交相机：1 世界单位 = 1 画布像素，中心为原点，+x 向右、+y 向上
    const camera = new THREE.OrthographicCamera(-W / 2, W / 2, H / 2, -H / 2, 1, 4000)
    camera.position.set(0, 0, 1500)
    camera.lookAt(0, 0, 0)
    this.camera = camera

    // 室内环境反射：给玻璃边缘和倒角提供柔和的高光与折射底色
    const pmrem = new THREE.PMREMGenerator(renderer)
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04)
    scene.environment = envRT.texture
    scene.environmentIntensity = 0.85
    pmrem.dispose()

    // 灯光：左上主光 + 右下暖色轮廓光 + 左侧冷色补光
    const key = new THREE.DirectionalLight(0xffffff, 2.3)
    key.position.set(-0.55, 1, 1.1)
    const rim = new THREE.DirectionalLight(0xffd9f2, 1.3)
    rim.position.set(0.8, -0.7, 0.6)
    const fill = new THREE.DirectionalLight(0xcfe2ff, 0.8)
    fill.position.set(-1, -0.2, 0.5)
    scene.add(key, rim, fill)

    // 背景平面：承载 2D 层（墙面 + 背景拨片 + 火花 + 粒子），玻璃的 transmission 折射的就是它
    this.bgTex = null
    this.bgMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(W, H),
      new THREE.MeshBasicMaterial({ toneMapped: false, depthWrite: true }),
    )
    this.bgMesh.position.z = Z_BG
    scene.add(this.bgMesh)

    // 拨片与弹珠挂在 root 下
    this.root = new THREE.Group()
    scene.add(this.root)
    this.paddleGroups = []
    this.geomCache = new Map()
    this.matCache = new Map()

    // 弹珠：高透折射球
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
    this.ball.visible = false
    this.root.add(this.ball)
  }

  _cardGeometry(cw, ch, radius) {
    const key = `${Math.round(cw)}x${Math.round(ch)}x${Math.round(radius)}`
    let g = this.geomCache.get(key)
    if (!g) {
      const shape = roundedRectShape(cw, ch, radius)
      const depth = 14
      const bevel = 3.5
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

  _cardMaterial(hex) {
    let m = this.matCache.get(hex)
    if (!m) {
      const base = new THREE.Color(hex)
      m = new THREE.MeshPhysicalMaterial({
        color: lighten(hex, 0.58),
        transmission: 0.72,
        thickness: 13,
        roughness: 0.08,
        metalness: 0,
        ior: 1.5,
        attenuationColor: base,
        attenuationDistance: 42,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
        envMapIntensity: 1.4,
        specularIntensity: 1,
        dispersion: 0.7,
        emissive: lighten(hex, 0.45),
        emissiveIntensity: 0.18,
        transparent: true,
      })
      this.matCache.set(hex, m)
    }
    return m
  }

  _rodMaterial() {
    if (!this._rodMat) {
      this._rodMat = new THREE.MeshStandardMaterial({ color: 0x1b1728, roughness: 0.45, metalness: 0.2 })
    }
    return this._rodMat
  }

  /** 重建拨片网格（节点或配色变化时调用）。 */
  syncNodes(nodes, geoms, colors, radius = 16) {
    const key = nodes.map((n, i) => `${n.tMs}:${colors[i % colors.length]}:${Math.round(geoms[i].cw)}x${Math.round(geoms[i].ch)}`).join('|') + `#r${radius}`
    if (this._nodesKey === key) return
    this._nodesKey = key
    for (const g of this.paddleGroups) {
      this.root.remove(g)
      g.userData.card.material.dispose()
    }
    this.paddleGroups = []
    const rodMat = this._rodMaterial()
    const beadMat = rodMat
    nodes.forEach((n, i) => {
      const { cw, ch } = geoms[i]
      const group = new THREE.Group()
      // 玻璃瓷拨片：主片 + 略小的内嵌瓷胎（带色、低透），叠出温润的瓷器底色
      // 每片独立材质实例：命中脉冲 / 已过淡化需要逐片改 opacity 与自发光
      const card = new THREE.Mesh(this._cardGeometry(cw, ch, radius), this._cardMaterial(colors[i % colors.length] || '#f7c6dd').clone())
      card.position.z = Z_CARD
      group.add(card)
      // 短吊杆 + 挂点黑珠：本地 +y 为屏幕上方
      const rodLen = 26
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, rodLen, 8), rodMat)
      rod.position.set(0, ch / 2 + rodLen / 2, Z_CARD)
      const bead = new THREE.Mesh(new THREE.SphereGeometry(6, 16, 12), beadMat)
      bead.position.set(0, ch / 2 + rodLen, Z_CARD + 8)
      group.add(rod, bead)
      group.userData = { card, cw, ch }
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
  render({ bgCanvas, camX, camY, paddles, nodes, ms, ballRadius, ball, pulse = 0, ballTint = null }) {
    // 弹珠按配色染色：衰减色 / 自发光都随主题色走
    if (ballTint && ballTint !== this._ballTint) {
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
      const pose = paddles[i]
      if (!pose) { group.visible = false; continue }
      const sx = pose.x - camX
      const sy = pose.y - camY
      const { cw, ch } = group.userData
      if (sy < -260 || sy > H + 260 || sx < -260 || sx > W + 260) { group.visible = false; continue }
      group.visible = true
      group.position.set(sx - W / 2, H / 2 - sy, 0)
      group.rotation.z = -pose.angle
      // 命中脉冲：釉面提亮泛光 + 轻微放大
      const hitAt = nodes[i]?.hitAtMs
      const since = hitAt == null ? -1 : ms - hitAt
      const hit = since >= 0 ? Math.exp(-since / 170) : 0
      const passed = since > 260
      const card = group.userData.card
      const mat = card.material
      mat.emissiveIntensity = 0.18 + 0.55 * hit
      mat.opacity = passed ? 0.62 : hit > 0.25 ? 1 : 0.9
      card.scale.setScalar(1 + 0.035 * hit)
    }

    // 弹珠
    if (ball) {
      const sx = ball.x - camX
      const sy = ball.y - camY
      const breathe = 1 + 0.04 * Math.sin(ms / 500) + 0.08 * pulse
      this.ball.visible = true
      this.ball.position.set(sx - W / 2, H / 2 - sy, Z_BALL)
      this.ball.scale.setScalar(ballRadius * breathe)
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
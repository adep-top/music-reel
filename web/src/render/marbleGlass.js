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

  _cardMaterial(hex, style = 'glass') {
    const key = `${style}:${hex}`
    let m = this.matCache.get(key)
    if (!m) {
      const base = new THREE.Color(hex)
      // frost：霜玻风铃样式——奶白磨砂半透玻璃 + 内部粉彩辉光，像视频里的背光磨砂拨片
      const frost = style === 'frost'
      m = new THREE.MeshPhysicalMaterial({
        color: lighten(hex, frost ? 0.62 : 0.58),
        transmission: frost ? 0.7 : 0.72,
        thickness: frost ? 16 : 13,
        roughness: frost ? 0.12 : 0.08,
        metalness: 0,
        ior: frost ? 1.52 : 1.5,
        attenuationColor: base,
        attenuationDistance: frost ? 40 : 42,
        clearcoat: frost ? 1 : 1,
        clearcoatRoughness: frost ? 0.05 : 0.04,
        envMapIntensity: frost ? 1.35 : 1.4,
        specularIntensity: frost ? 1 : 1,
        dispersion: frost ? 0.5 : 0.7,
        iridescence: frost ? 0.12 : 0,
        emissive: lighten(hex, frost ? 0.72 : 0.45),
        emissiveIntensity: frost ? 0.0 : 0.18,
        transparent: true,
      })
      this.matCache.set(key, m)
    }
    return m
  }

  _rodMaterial(style = 'glass') {
    if (style === 'frost') {
      // 第九轮：黑色螺纹钢筋——粘在钢琴片背面长边，向下插入墙面
      if (!this._pinMat) {
        this._pinMat = new THREE.MeshStandardMaterial({ color: 0x121418, metalness: 0.82, roughness: 0.46, envMapIntensity: 0.55 })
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
    const rodMat = this._rodMaterial(style)
    const beadMat = rodMat
    const frost = style === 'frost'
    const rr = frost ? Math.min(radius, 9) : radius
    nodes.forEach((n, i) => {
      const { cw, ch } = geoms[i]
      const group = new THREE.Group()
      // 每片独立材质实例：命中脉冲 / 已过淡化需要逐片改 opacity 与自发光
      const card = new THREE.Mesh(this._cardGeometry(cw, ch, rr), this._cardMaterial(colors[i % colors.length] || '#f7c6dd', style).clone())
      card.position.z = Z_CARD
      group.add(card)
      // 吊杆/销钉 + 端头圆珠：本地 +y 为屏幕上方
      if (frost) {
        // 第九轮：钢琴片正面（长边朝上）朝向镜头；背面长边（下长边）正中粘一根黑色钢筋，向下插入墙面。
        const rodLen = 46
        const rod = new THREE.Mesh(new THREE.CylinderGeometry(4.0, 4.0, rodLen, 12), rodMat)
        rod.position.set(0, -ch / 2 + 5 - rodLen / 2, Z_CARD - 8)
        // 墙面入孔处的黑色法兰圈（贴墙、与钢筋同轴）
        const collar = new THREE.Mesh(new THREE.CylinderGeometry(8.6, 8.6, 2.6, 18), new THREE.MeshStandardMaterial({ color: 0x0b0d10, metalness: 0.6, roughness: 0.6 }))
        collar.rotation.x = Math.PI / 2
        collar.position.set(0, -ch / 2 + 5 - rodLen, Z_CARD - 9)
        // 钢筋表面的两道细环（螺纹筋的暗示）
        const ribMat = new THREE.MeshStandardMaterial({ color: 0x23272e, metalness: 0.9, roughness: 0.4 })
        for (let k = 1; k <= 2; k++) {
          const rib = new THREE.Mesh(new THREE.CylinderGeometry(4.9, 4.9, 2.4, 12), ribMat)
          rib.position.set(0, -ch / 2 + 5 - rodLen * (k / 3), Z_CARD - 8)
          group.add(rib)
        }
        group.add(rod, collar)
      } else {
        const rodLen = 26
        const rod = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, rodLen, 8), rodMat)
        rod.position.set(0, ch / 2 + rodLen / 2, Z_CARD)
        const bead = new THREE.Mesh(new THREE.SphereGeometry(6, 16, 12), beadMat)
        bead.position.set(0, ch / 2 + rodLen, Z_CARD + 8)
        group.add(rod, bead)
      }
      group.userData = { card, cw, ch, baseHex: colors[i % colors.length] || '#f7c6dd' }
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
      const pose = paddles[i]
      if (!pose) { group.visible = false; continue }
      const sx = pose.x - camX
      const sy = pose.y - camY
      const { cw, ch } = group.userData
      if (sy < -260 || sy > H + 260 || sx < -260 || sx > W + 260) { group.visible = false; continue }
      group.visible = true
      group.position.set(sx - W / 2, H / 2 - sy, 0)
      group.rotation.z = -pose.angle
      const hitAt = nodes[i]?.hitAtMs
      const since = hitAt == null ? -1 : ms - hitAt
      const card = group.userData.card
      const mat = card.material
      const frost = this.style === 'frost'
      if (frost && this.runMode) {
        // 按字落片：暗 → 亮 状态机。未碰撞 = 冷灰暗玻璃、不发光；命中后 150ms 内点亮成配色粉彩
        // 发光磨砂玻璃并保持常亮，命中瞬间有一次亮度/尺寸脉冲（之后缓慢回落到稳定亮态）。
        const lit = since < 0 ? 0 : Math.min(1, since / 150)
        const flash = since >= 0 ? Math.exp(-since / 220) : 0
        const u = group.userData
        if (!u.palette) {
          const base = new THREE.Color(u.baseHex)
          u.palette = {
            litColor: lighten(u.baseHex, 0.12),
            litEmissive: lighten(u.baseHex, 0.06),
            litAtten: base.clone(),
            // 未撞：不发光的玉片/白瓷玻璃——淡青玉色、高透半透明、无自发光
            darkColor: new THREE.Color('#dcebe4'),
            darkEmissive: new THREE.Color('#10161a'),
            darkAtten: new THREE.Color('#cfe0d6'),
          }
        }
        const pal = u.palette
        mat.color.copy(pal.darkColor).lerp(pal.litColor, lit)
        mat.emissive.copy(pal.darkEmissive).lerp(pal.litEmissive, lit)
        mat.attenuationColor.copy(pal.darkAtten).lerp(pal.litAtten, lit)
        mat.transmission = 0.82 - 0.42 * lit
        mat.roughness = 0.1 + 0.12 * lit
        mat.opacity = 1
        mat.emissiveIntensity = lit > 0 ? 0.72 * lit + 0.95 * flash : 0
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
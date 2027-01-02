// 弹珠落片物理：planck.js（Box2D 2D 刚体引擎）驱动的真实刚体模拟。
//
// 设计要点：
// - 弹珠是带连续碰撞检测（bullet CCD）的刚体圆，飞行段只受重力支配，抛物线由物理解算得到；
// - 每片歌词拨片是绕顶部黑珠铰接的刚体，命中时获得角冲量真实摆动，再由弹簧阻尼慢慢回正；
// - 命中瞬间由引擎 begin-contact 回调给出接触点/法线，物理引擎负责"球是否真的碰到了拨片"；
// - 每次命中后由拨片"弹射"给球下一段初速度（解算出的抛体初速度，使球在下一句时间点命中下一片）；
// - 固定步长 1/240s + 确定性布局，保证预览、重播、逐帧导出完全可复现。
import { World, Vec2, Circle, Box, RevoluteJoint, Settings } from 'planck'
import { nodeGeometry, prand } from './marbleLayout.js'

export const PHYS = {
  G: 680, // 重力加速度 px/s²（1080×1920 画布坐标系）
  DT: 1 / 240, // 固定物理步长（秒）
  VEL_ITER: 6,
  POS_ITER: 2,
  BALL_RESTITUTION: 0.56,
  BALL_FRICTION: 0.06,
  PADDLE_RESTITUTION: 0.25,
  PADDLE_FRICTION: 0.18,
  BALL_DENSITY: 0.0016,
  PADDLE_DENSITY: 0.0008,
  SPRING_HZ: 1.5, // 拨片回正弹簧固有频率
  SPRING_ZETA: 0.1, // 阻尼比（越小余摆越久）
  SWING_LIMIT: 0.55, // 铰链最大摆角 rad
  HANG_LEN: 26, // 黑珠到卡片上沿的吊杆长度
  // 每次命中给拨片的角速度（rad/s）：swing=5° 时约 1.7 rad/s，最大摆角 ≈ 1.7/ωn ≈ 10°
  SWING_OMEGA_PER_DEG: 0.34,
  HIT_LEAD_FACTOR: 1.4, // 命中提前量补偿系数：按球半径+拨片半厚估算接触提前量，再按实测接触偏差标定（见 README 时序误差）
}

// 霜玻风铃：拨片不是刚体摆动，而是「被击退一下 → 弹簧回弹复位」。
// F 形金属架把拨片锁在墙上，受击瞬间拨片沿背面法线（局部 +y，朝墙/下方）被推开，随后欠阻尼弹簧把它拉回，
// 带一点反向过冲后收敛。位移只作用在渲染姿态上（弹道解算与静态 OBB 防穿模/时序门槛不受影响），
// 由真实命中时刻 hitAtMs 解析求解，保证预览、重播、导出逐帧一致。
export const FROST_RECOIL = {
  PEAK: 7.5, // 样板片高 28 时的最大击退位移 px（随片高 pk=ch/28 等比，封顶 PEAK_MAX）
  PEAK_MAX: 8.5, // 上限 < 布局最小净空 10px，拨片后移也不会与相邻拨片重叠
  HZ: 3.4, // 弹簧固有频率 Hz
  ZETA: 0.28, // 阻尼比（<1 欠阻尼：回弹时有一次轻微反向过冲）
  SETTLE_MS: 1400, // 超过此时长位移归零（指数衰减后 <0.03px）
}
const _RC_W = 2 * Math.PI * FROST_RECOIL.HZ
const _RC_WD = _RC_W * Math.sqrt(1 - FROST_RECOIL.ZETA * FROST_RECOIL.ZETA)
const _RC_TPK = Math.atan(_RC_WD / (FROST_RECOIL.ZETA * _RC_W)) / _RC_WD
// 单位初速度下的峰值位移，用来把冲量标定到指定 PEAK
const _RC_UNIT_PEAK = (Math.exp(-FROST_RECOIL.ZETA * _RC_W * _RC_TPK) * Math.sin(_RC_WD * _RC_TPK)) / _RC_WD

/**
 * 拨片受击后的击退位移（px）。正值 = 沿背面法线被击退（局部 +y，世界方向 (-sin tilt, cos tilt)），
 * 负值 = 回弹过冲。tMs 为距命中时刻的毫秒数（<0 或超时返回 0）；pk 为片高比例（样板 28 → 1）。
 */
export function frostRecoilOffset(tMs, pk = 1) {
  if (!(tMs >= 0) || tMs >= FROST_RECOIL.SETTLE_MS) return 0
  const amp = Math.min(FROST_RECOIL.PEAK_MAX, FROST_RECOIL.PEAK * pk)
  const t = tMs / 1000
  const x = (amp * (Math.exp(-FROST_RECOIL.ZETA * _RC_W * t) * Math.sin(_RC_WD * t)) / _RC_WD) / _RC_UNIT_PEAK
  return Math.abs(x) < 0.005 ? 0 : x
}

// planck 默认单步最大位移 2（米/步），在 px 坐标系 + 1/240s 步长下会变成 480px/s 的速度钳制；
// 放宽到单步 200px，覆盖弹珠最高 ~5000px/s 的飞行速度，同时仍保留引擎的防穿透上限。
Settings.maxTranslation = 200

/** 可调物理参数默认值（编辑器「弹珠物理」滑杆写入 config.physics；缺省即默认值）。 */
export const PHYS_DEFAULTS = {
  gravity: PHYS.G, // 重力 px/s²
  restitution: PHYS.BALL_RESTITUTION, // 弹珠弹性 0~0.9
  springHz: PHYS.SPRING_HZ, // 拨片回摆频率 Hz（越大回正越快）
  springZeta: PHYS.SPRING_ZETA, // 回摆阻尼比（越小余摆越久）
}

/** 把外部传入（可能缺省/越界）的物理参数夹紧到安全范围。 */
export function normalizePhysOptions(opts = {}) {
  const num = (v, def) => (typeof v === 'number' && isFinite(v) ? v : def)
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
  return {
    gravity: clamp(num(opts.gravity, PHYS_DEFAULTS.gravity), 200, 2000),
    restitution: clamp(num(opts.restitution, PHYS_DEFAULTS.restitution), 0, 0.95),
    springHz: clamp(num(opts.springHz, PHYS_DEFAULTS.springHz), 0.4, 4),
    springZeta: clamp(num(opts.springZeta, PHYS_DEFAULTS.springZeta), 0.02, 0.5),
  }
}

const CAT_BALL = 0x0002
const CAT_PADDLE = 0x0004

const paddleFilter = (mask) => ({ categoryBits: CAT_PADDLE, maskBits: mask, groupIndex: 0 })

export class MarbleSimulation {
  /**
   * @param {object} opts
   * @param {Array} opts.nodes buildMarbleNodes 生成的节点（会被回填 hitAtMs）
   * @param {number} opts.ballRadius 弹珠半径 px
   * @param {number} [opts.swing] 拨片摆动幅度（度）
   * @param {number} [opts.gravity] 重力 px/s²
   * @param {number} [opts.restitution] 弹珠弹性 0~0.95
   * @param {number} [opts.springHz] 拨片回摆频率 Hz
   * @param {number} [opts.springZeta] 回摆阻尼比
   */
  constructor({ nodes, ballRadius, swing = 5, runStyle = false, ...physOpts }) {
    this.nodes = nodes
    this.ballRadius = ballRadius
    this.swing = swing
    this.runStyle = !!runStyle
    const phys = normalizePhysOptions(physOpts)
    // 按字落片模式（霜玻风铃）：拨片固定、按字弹射——重力取 80%（真实范围随编辑器 300–1400 → 240–1120，
    // P1-2 去掉 430–720 的 clamp；与 marbleRun.buildRunNodes 的 gEff 同一公式）
    this.gravity = this.runStyle ? phys.gravity * 0.8 : phys.gravity
    this.restitution = phys.restitution
    this.springHz = phys.springHz
    this.springZeta = phys.springZeta
    this.geoms = nodes.map((n, i) => nodeGeometry(n, i))
    this.hits = []
    this.reset()
  }

  reset() {
    const nodes = this.nodes
    this.hits = []
    this.railHits = []
    this.rails = []
    this.railTarget = null
    this.trail = []
    this._trailTick = 0
    this.started = false
    this.simMs = 0
    this.targetIndex = nodes.length ? 0 : -1
    this.pendingHit = null
    this.pendingKick = null
    this.runWait = null
    this.paceImpulse = null
    this.paceSpec = null
    this.parked = null
    this.runRest = null
    this.runRestIndex = -1
    this.runWait = null
    this.runWaitIndex = -1
    this.paddles = []
    this.ball = null
    this.world = null
    nodes.forEach((n) => { n.hitAtMs = null })
    if (!nodes.length) return

    const world = new World({ gravity: new Vec2(0, this.gravity) })
    world.setAllowSleeping(false)
    this.world = world
    this.ground = world.createBody({ type: 'static' })

    // 逐片创建：普通模板为铰接在顶部黑珠（枢轴）上的动态刚体拨片；
    // 按字落片模式为固定不动的静态拨片（碰一下就弹走，不左右摇摆）
    nodes.forEach((n, i) => {
      const g = this.geoms[i]
      if (this.runStyle) {
        const body = world.createBody({ type: 'static', position: new Vec2(n.wx, n.wy), angle: n.tilt })
        const fixture = body.createFixture(new Box(g.cw / 2, g.ch / 2), {
          filterCategoryBits: CAT_PADDLE,
          filterMaskBits: 0,
        })
        this.paddles.push({ body, fixture, geom: g, tilt: n.tilt })
        return
      }
      const body = world.createDynamicBody({ position: new Vec2(n.wx, n.wy), angle: n.tilt })
      const fixture = body.createFixture(new Box(g.cw / 2, g.ch / 2), {
        density: PHYS.PADDLE_DENSITY,
        friction: PHYS.PADDLE_FRICTION,
        restitution: PHYS.PADDLE_RESTITUTION,
        filterCategoryBits: CAT_PADDLE,
        filterMaskBits: 0,
      })
      // 枢轴：卡片局部坐标 (0, -(ch/2 + HANG_LEN))，随 tilt 旋转到世界坐标
      const localAnchor = new Vec2(0, -(g.ch / 2 + PHYS.HANG_LEN))
      const pivot = body.getWorldPoint(localAnchor)
      const joint = world.createJoint(new RevoluteJoint({
        enableLimit: true,
        lowerAngle: -PHYS.SWING_LIMIT,
        upperAngle: PHYS.SWING_LIMIT,
        collideConnected: false,
      }, this.ground, body, pivot))
      const mass = body.getMass()
      const inertia = body.getInertia() // 绕质心
      const d = localAnchor.length()
      const inertiaPivot = inertia + mass * d * d
      const wn = 2 * Math.PI * this.springHz
      this.paddles.push({
        body,
        fixture,
        joint,
        mass,
        inertia,
        springK: inertiaPivot * wn * wn,
        springC: 2 * this.springZeta * inertiaPivot * wn,
        geom: g,
        tilt: n.tilt,
      })
    })

    // P1-7：金属轨道支架（固定静态 OBB，受击不退、不回弹）——按 nodes[i].rail 建静态刚体，初始不参与碰撞
    if (this.runStyle) {
      nodes.forEach((n, i) => {
        if (!n.rail) return
        const rl = n.rail
        const body = world.createBody({ type: 'static', position: new Vec2(rl.wx, rl.wy), angle: rl.tilt })
        const fixture = body.createFixture(new Box(rl.geom.cw / 2, rl.geom.ch / 2), {
          filterCategoryBits: CAT_PADDLE,
          filterMaskBits: 0,
        })
        this.rails.push({ body, fixture, idx: this.rails.length, nodeIndex: i, wx: rl.wx, wy: rl.wy, tilt: rl.tilt, geom: rl.geom })
      })
    }

    // 弹珠：从第一片拨片上沿静止待发
    const r = this.ballRadius
    const first = this.paddles[0]
    let restPos
    if (this.runStyle) {
      // 固定拨片：球静止在首片最高棱上方一个半径处（倾斜托卡也不会压进卡面）
      restPos = this._topCenter(nodes[0], this.geoms[0], 0.6)
    } else {
      const restLocal = new Vec2(0, -(this.geoms[0].ch / 2 + r))
      const rp = first.body.getWorldPoint(restLocal)
      restPos = { x: rp.x, y: rp.y }
    }
    this.restPos = { x: restPos.x, y: restPos.y }
    const ball = world.createDynamicBody({
      position: new Vec2(restPos.x, restPos.y),
      bullet: true, // 连续碰撞检测，防止高速穿透薄拨片
      fixedRotation: true,
    })
    ball.createFixture(new Circle(r), {
      density: PHYS.BALL_DENSITY,
      friction: PHYS.BALL_FRICTION,
      restitution: this.restitution,
      filterCategoryBits: CAT_BALL,
      filterMaskBits: CAT_PADDLE,
    })
    this.ball = ball

    // 初始只对第一片开启与球的碰撞，命中后逐片"点亮"下一片，保证不会误碰其它拨片
    first.fixture.setFilterData(paddleFilter(CAT_BALL))

    world.on('begin-contact', (contact) => {
      const fa = contact.getFixtureA()
      const fb = contact.getFixtureB()
      const isA = fa.getBody() === ball
      const isB = fb.getBody() === ball
      if (!isA && !isB) return
      const idx = this.targetIndex
      if (idx < 0 || this.pendingHit) return
      const other = isA ? fb : fa
      let px = ball.getPosition().x
      let py = ball.getPosition().y
      try {
        const wm = contact.getWorldManifold(null)
        if (wm?.points?.length) {
          px = wm.points[0].x
          py = wm.points[0].y
        }
      } catch { /* 退化为球心坐标 */ }
      // 轨道支架接触：球先撞上轨道，再由轨道折向下一片拨片
      if (this.railTarget && other === this.rails[this.railTarget.railIndex].fixture) {
        this.pendingHit = { rail: true, index: idx, x: px, y: py }
        return
      }
      if (other !== this.paddles[idx].fixture) return
      this.pendingHit = { index: idx, x: px, y: py }
    })
  }

  /** 推进模拟到指定时刻（ms）。仅向前推进；倒退时由调用方 reset 后重放。 */
  advanceTo(ms) {
    if (!this.world) return
    if (ms < this.simMs - 1e-6) this.reset()
    const t0 = this.nodes[0].tMs
    if (!this.started) {
      if (ms < t0) { this.simMs = ms; return }
      // 第一句到点：拨片托着球弹射出去
      this.simMs = t0
      this.started = true
      this._onHit(0, { x: this.restPos.x, y: this.restPos.y }, { x: 0, y: 0 })
      if (this.simMs >= ms) return
    }
    const dtMs = PHYS.DT * 1000
    while (this.simMs + dtMs <= ms + 1e-6) {
      this._step()
      this.simMs += dtMs
      if (this.runStyle) this._recordTrail()
    }
  }

  /** 记录球飞行轨迹采样（每 4 个物理步 ≈ 16.7ms 一点），供烟雾尾迹做确定性渲染。 */
  _recordTrail() {
    if (this.runWait || this.runRest) return
    if (++this._trailTick % 4 !== 0) return
    const p = this.ball.getPosition()
    const last = this.trail[this.trail.length - 1]
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < 0.6) return
    this.trail.push({ t: this.simMs, x: p.x, y: p.y })
    if (this.trail.length > 700) this.trail.splice(0, 1)
  }

  _step() {
    const world = this.world
    const ball = this.ball
    // 按字落片模式：全部拨片被敲完，球静静停在最后一片表面
    if (this.runStyle && this.runRest) {
      ball.setPosition(new Vec2(this.runRest.x, this.runRest.y))
      ball.setLinearVelocity(new Vec2(0, 0))
      this.pendingHit = null
      return
    }
    // 按字落片模式：歌词停顿期间球先静静停在当前拨片最高棱上，到点前再轻弹去下一片
    if (this.runStyle && this.runWait) {
      ball.setPosition(new Vec2(this.runWait.x, this.runWait.y))
      ball.setLinearVelocity(new Vec2(0, 0))
      this.pendingHit = null
      if (this.pendingKick && this.simMs >= this.pendingKick.atMs - 1e-6) {
        const pk = this.pendingKick
        this.pendingKick = null
        this.runWait = null
        this.runWaitIndex = -1
        this.paddles[pk.index].fixture.setFilterData(paddleFilter(CAT_BALL))
        this.targetIndex = pk.index
        this._kickRun(pk.index, this.simMs)
      }
      return
    }
    // 逐片施加回正弹簧阻尼力矩（绕枢轴等效惯量折算）；按字落片模式拨片固定，没有弹簧
    if (!this.runStyle) {
      for (const p of this.paddles) {
        const angle = p.body.getAngle() - p.tilt
        const omega = p.body.getAngularVelocity()
        p.body.applyTorque(-p.springK * angle - p.springC * omega, true)
      }
    }
    // 飞行中段节奏脉冲：给球一次「冲刺加速」或「空气托慢」，让速度时快时慢（仍按原时刻命中）
    if (this.paceImpulse && this.simMs >= this.paceImpulse.atMs - 1e-6) {
      const v = ball.getLinearVelocity()
      ball.setLinearVelocity(new Vec2(v.x + this.paceImpulse.dvx, v.y + this.paceImpulse.dvy))
      this.paceImpulse = null
    }
    const preVel = ball.getLinearVelocity()
    this._preVel = { x: preVel.x, y: preVel.y }
    this.pendingHit = null
    world.step(PHYS.DT, PHYS.VEL_ITER, PHYS.POS_ITER)
    if (this.pendingHit) {
      if (this.pendingHit.rail) this._onRailHit(this.pendingHit)
      else this._onHit(this.pendingHit.index, this.pendingHit, this._preVel)
    }
    this.pendingHit = null
    // 停留弹跳结束：此刻再把球弹射向下一片（下一片的碰撞掩码在弹射时点亮）
    if (this.pendingKick && this.simMs >= this.pendingKick.atMs - 1e-6) {
      const pk = this.pendingKick
      this.pendingKick = null
      this.paddles[pk.index].fixture.setFilterData(paddleFilter(CAT_BALL))
      this.targetIndex = pk.index
      this._kickToward(this.nodes[pk.index], pk.atMs)
    }
  }

  /** 命中处理：记录事件、拨片获得角冲量真实摆动、并弹射球飞向下一片。 */
  _onHit(index, point, preVel) {
    const node = this.nodes[index]
    const paddle = this.paddles[index]
    const tMs = this.simMs
    const speed = Math.hypot(preVel.x, preVel.y)
    node.hitAtMs = tMs
    if (this.runStyle) {
      // 碰拨片就弹走：拨片固定不动，球被弹向下一片（时刻按节拍解算）
      this.hits.push({
        tMs, index, speed, x: point.x, y: point.y, omega: 0, fixed: true,
        text: node.text,
        pan: Math.max(-0.65, Math.min(0.65, ((node.wx - 540) / 540) * 0.65)),
      })
      paddle.fixture.setFilterData(paddleFilter(0))
      this.paceImpulse = null
      this.paceSpec = null
      const nextIndex = index + 1
      // 防穿模：先把球心推回本片最高棱上方一个半径处（球从卡棱被弹起），再从这里弹射
      const surf = this._topCenter(node, this.geoms[index])
      this.ball.setPosition(new Vec2(surf.x, surf.y))
      this.ball.setLinearVelocity(new Vec2(0, 0))
      if (nextIndex < this.nodes.length) {
        this._kickRun(nextIndex, tMs)
      } else {
        this.targetIndex = -1
        this.runRest = { x: surf.x, y: surf.y }
        this.runRestIndex = index
      }
      return
    }
    // 拨片摆动：真实角冲量（绕质心惯量 × 角速度增量），方向取来球水平方向/奇偶交替
    const swingDeg = Math.max(0, this.swing)
    const dir = Math.abs(preVel.x) > 40 ? Math.sign(preVel.x) : (index % 2 ? 1 : -1)
    const jitter = 0.78 + 0.44 * prand(index * 13 + 7)
    const omega = dir * swingDeg * PHYS.SWING_OMEGA_PER_DEG * jitter
    this.hits.push({
      tMs,
      index,
      speed,
      x: point.x,
      y: point.y,
      omega,
      pan: Math.max(-0.65, Math.min(0.65, ((node.wx - 540) / 540) * 0.65)),
    })
    paddle.body.applyAngularImpulse(paddle.inertia * omega, true)

    // 关闭当前拨片的碰撞，准备点亮下一片
    paddle.fixture.setFilterData(paddleFilter(0))
    this.paceImpulse = null
    this.paceSpec = null
    const nextIndex = index + 1
    if (nextIndex < this.nodes.length) {
      const next = this.nodes[nextIndex]
      const gapMs = next.tMs - tMs
      // 节奏编排：按段索引确定性决定这一段是「冲刺（快）」「托慢（慢）」还是「弹停（慢）」
      // 黄金比低差异序列让三种节奏均匀交替出现（不扎堆），参数再用确定性伪随机微调
      const gr = (index * 0.6180339887 + 0.17) % 1
      const r2 = prand(index * 47 + 11)
      const r3 = prand(index * 29 + 5)
      const sgn = index % 2 ? 1 : -1
      if (gapMs > 800 && gr >= 0.66) {
        // 弹停：球先在拨片上轻轻弹起、悬停片刻再折返落回，随后重新弹射出发
        const dwellMs = Math.min(gapMs * (0.09 + 0.11 * r2), 1000)
        const dwellS = dwellMs / 1000
        const pop = 0.5 * this.gravity * dwellS // 弹起再落回恰好用 dwellS
        const popVx = (r3 - 0.5) * 70
        this.ball.setLinearVelocity(new Vec2(popVx, -pop))
        this.targetIndex = -1
        this.pendingKick = { index: nextIndex, atMs: tMs + dwellMs }
      } else {
        if (gapMs > 800 && gr < 0.33) {
          // 冲刺（快）：起步慢悠悠飘出，飞行中段一次加速下冲，横向带一个反向甩尾
          this.paceSpec = {
            tau: 0.30 + 0.16 * r2,
            ky: 0.16 + 0.14 * r3,
            dvx: sgn * (120 + 140 * r2),
          }
        } else if (gapMs > 800) {
          // 托慢（慢）：先快弹出去，后半程像被空气托住一样缓缓飘落，横向同样甩尾
          this.paceSpec = {
            tau: 0.56 + 0.16 * r2,
            ky: -(0.16 + 0.14 * r3),
            dvx: -sgn * (120 + 120 * r2),
          }
        }
        this.paddles[nextIndex].fixture.setFilterData(paddleFilter(CAT_BALL))
        this.targetIndex = nextIndex
        this._kickToward(next, tMs)
      }
    } else {
      this.targetIndex = -1
    }
  }

  /** 轨道支架上的接触球心：正面（朝来球一侧）长边中点沿法线 n=(sin tilt, -cos tilt) 外推球半径。 */
  _railCenter(rail, pad = 0.5) {
    const c = Math.cos(rail.tilt), s = Math.sin(rail.tilt)
    const d = rail.geom.ch / 2 + this.ballRadius + pad
    return { x: rail.wx + s * d, y: rail.wy - c * d }
  }

  /** 球撞上金属轨道支架：轨道固定不动（不退、不回弹），球在轨道正面落点停靠一瞬后折向下一片拨片。 */
  _onRailHit(p) {
    const idx = p.index
    const tMs = this.simMs
    const rt = this.railTarget
    this.railTarget = null
    if (rt) {
      const rail = this.rails[rt.railIndex]
      rail.fixture.setFilterData(paddleFilter(0))
      const v = this._preVel || { x: 0, y: 0 }
      this.railHits.push({
        tMs, index: idx, railIndex: rail.idx, x: p.x, y: p.y, speed: Math.hypot(v.x, v.y),
        pan: Math.max(-0.65, Math.min(0.65, ((rail.wx - 540) / 540) * 0.65)),
      })
      const surf = this._railCenter(rail, 0.5)
      this.ball.setPosition(new Vec2(surf.x, surf.y))
      this.ball.setLinearVelocity(new Vec2(0, 0))
    }
    if (idx >= 0 && idx < this.nodes.length) this._kickRun(idx, tMs, { skipRail: true })
  }

  /**
   * 拨片上的接触球心：正面长边（局部上长边）中点沿法线外推一个球半径。
   * 片窄于球，球心永远落在长边正中，球体从两侧包过去，不会压进片角。
   */
  _topCenter(node, g, pad = 0.5) {
    const c = Math.cos(node.tilt), s = Math.sin(node.tilt)
    const d = g.ch / 2 + this.ballRadius + pad
    return { x: node.wx + s * d, y: node.wy - c * d }
  }

  /**
   * 按字落片模式的弹射：从球当前所在的拨片表面出发，在低重力下走一条微弧抛物线，
   * 于下一拍的 tMs 恰好贴到下一片拨片的表面（目标点是沿来向的接触点，而非圆心），
   * 这样既不会有冲刺/停顿，也不会把球送进拨片内部。
   */
  /** distPointOBB：球心到旋转矩形（拨片/轨道）的表面距离（px）。 */
  _distPointOBB(px, py, obb, g) {
    const dx = px - obb.wx, dy = py - obb.wy
    const c = Math.cos(obb.tilt), s = Math.sin(obb.tilt)
    const lx = dx * c + dy * s
    const ly = -dx * s + dy * c
    return Math.hypot(Math.max(Math.abs(lx) - g.cw / 2, 0), Math.max(Math.abs(ly) - g.ch / 2, 0))
  }

  /** T10：沿来向射线（1px 步进）求球心首次贴到 OBB 壳（distPointOBB < 球半径）的穿越点，
   * 再沿射线内退 2px 保证离散步进下必定触发碰撞；射线全程未穿壳返回 null（调用方退回原落点）。 */
  _shellEntryAlongRay(from, to, obb, g) {
    const r = this.ballRadius
    const dx = to.x - from.x, dy = to.y - from.y
    const len = Math.hypot(dx, dy)
    if (!(len > 1e-6)) return null
    const ux = dx / len, uy = dy / len
    let prevD = this._distPointOBB(from.x, from.y, obb, g)
    for (let d = 1; d <= len; d += 1) {
      const x = from.x + ux * d, y = from.y + uy * d
      const dist = this._distPointOBB(x, y, obb, g)
      if (dist < r) {
        // 落点即壳面穿越点本身（0px 嵌入）：离散步进的沿来向位移自带浅穿透（≤单步位移的法向分量），
        // 既保证 begin-contact 触发又把穿透压在半步量级（T10 实测 2px 门槛内）
        // 圆角区（球心落进盒角象限）：离散步会跳过弧形壳面造成深穿透（bass 实测 8.3px），
        // 沿壳面把落点滑到最近直面——直面区穿透 ≤ 单步位移的法向分量
        const c = Math.cos(obb.tilt), sn = Math.sin(obb.tilt)
        const ldx = x - obb.wx, ldy = y - obb.wy
        const lx = ldx * c + ldy * sn
        const ly = -ldx * sn + ldy * c
        if (Math.abs(lx) > g.cw / 2 && Math.abs(ly) > g.ch / 2) {
          const offX = Math.abs(lx) - g.cw / 2
          const offY = Math.abs(ly) - g.ch / 2
          let qlx, qly, nlx, nly
          if (offX >= offY) { qlx = Math.sign(lx) * g.cw / 2; qly = Math.max(-g.ch / 2, Math.min(g.ch / 2, ly)); nlx = Math.sign(lx); nly = 0 }
          else { qlx = Math.max(-g.cw / 2, Math.min(g.cw / 2, lx)); qly = Math.sign(ly) * g.ch / 2; nlx = 0; nly = Math.sign(ly) }
          const qwx = obb.wx + qlx * c - qly * sn
          const qwy = obb.wy + qlx * sn + qly * c
          const nwx = nlx * c - nly * sn
          const nwy = nlx * sn + nly * c
          return { x: qwx + nwx * r, y: qwy + nwy * r }
        }
        return { x, y }
      }
      prevD = dist
    }
    return null
  }

  _kickRun(nextIndex, fromMs, opts = {}) {
    const next = this.nodes[nextIndex]
    const g = this.geoms[nextIndex]
    const ball = this.ball
    const c = ball.getPosition()
    const gapS = Math.max(next.tMs - fromMs, 30) / 1000
    // 单次弹跳最长时间：句间停顿很长时，球先在当前拨片棱上歇一会儿，到点前 0.9s 再轻弹出去，
    // 这样每段弧线都保持同样的轻盈高度（不会因为长时间下落而划出巨大的抛物线穿过下面的拨片）
    const HOP_T = 0.9
    if (!opts.skipRail && next.rail && (next.rail.tMs - fromMs) > 50) {
      this._kickToRail(nextIndex, fromMs)
      return
    }
    if (gapS > HOP_T + 0.02) {
      this.runWait = { x: c.x, y: c.y, atMs: fromMs, untilMs: next.tMs - HOP_T * 1000 }
      this.runWaitIndex = nextIndex - 1
      this.pendingKick = { index: nextIndex, atMs: next.tMs - HOP_T * 1000 }
      this.paddles[nextIndex].fixture.setFilterData(paddleFilter(0))
      this.targetIndex = -1
      return
    }
    // 目标：下一片最高棱上方一点点「嵌进去」的球心（比刚贴上表面再低 2px），保证离散积分误差下也必定触发碰撞
    const target = this._topCenter(next, g, -2)
    const gAcc = this.gravity
    // 离散碰撞在球心刚贴上表面的那一步触发，留半步提前量让 begin-contact 落在拍点上
    const T = Math.max(Math.min(gapS, HOP_T) - 0.5 * PHYS.DT, 0.03)
    // T10（快歌时序）：来向与拨片法线夹角大时，瞄准「法线向嵌入点」会让球从侧面提前擦到
    // OBB 壳（真歌快歌实测提前 48–111ms，即 WARN 根因）。改沿来向射线求壳面首次穿越点作落点：
    // 球心恰好在拍点贴到壳面，首次接触即规划时刻。
    let land = this._shellEntryAlongRay(c, target, next, g)
    if (land && nextIndex > 0) {
      // 落点校验：从 c 到射线落点的解抛物线若穿「源片壳」>1.5px（相邻两片壳区重叠时直飞几何无解，
      // bass node6→7 实测 8.3px），退回法线向嵌入点（旧行为，该类段旧偏差 ≤~50ms 仍在观测线内）
      const dxl = land.x - c.x, dyl = land.y - c.y
      const vxs = dxl / T, vys = (dyl - 0.5 * gAcc * T * T) / T
      const src = this.nodes[nextIndex - 1], sg = this.geoms[nextIndex - 1]
      let deep = 0
      for (let t = 0; t <= T; t += 0.0005) {
        const x = c.x + vxs * t
        const y = c.y + vys * t + 0.5 * gAcc * t * t
        const d = this.ballRadius - this._distPointOBB(x, y, src, sg)
        if (d > deep) deep = d
      }
      if (deep > 1.5) land = null
    }
    const landFinal = land || target
    let ox = c.x, oy = c.y
    const dLen = Math.hypot(landFinal.x - c.x, landFinal.y - c.y)
    if (dLen > 1e-6 && nextIndex > 0) {
      // 抛物线感知的按需让位：起飞弧贴着「自己刚离开的源片壳」圆角区会几何穿透
      //（bass 实测 3–8px；源片碰撞掩码已关，无真实碰撞但度量判红）。沿射线挪起点，
      // 再沿解出的抛物线校验源片壳穿出深度（≤1.5px 即收），不改到达时刻。
      const src = this.nodes[nextIndex - 1], sg = this.geoms[nextIndex - 1]
      const ux = (landFinal.x - c.x) / dLen, uy = (landFinal.y - c.y) / dLen
      const maxShift = Math.min(dLen * 0.4, this.ballRadius * 1.1)
      let shift = 0
      for (let attempt = 0; attempt < 8; attempt++) {
        const sx = c.x + ux * shift, sy = c.y + uy * shift
        if (shift > 0 && this._distPointOBB(sx, sy, next, g) < this.ballRadius) break // 让位点落进目标壳：不再让
        const dxs = landFinal.x - sx, dys = landFinal.y - sy
        const vxs = dxs / T, vys = (dys - 0.5 * gAcc * T * T) / T
        let deep = 0
        for (let t = 0; t <= T; t += 0.0005) {
          const x = sx + vxs * t
          const y = sy + vys * t + 0.5 * gAcc * t * t
          const d = this.ballRadius - this._distPointOBB(x, y, src, sg)
          if (d > deep) deep = d
        }
        if (deep <= 1.5) { ox = sx; oy = sy; break }
        if (shift >= maxShift) break
        shift += 4
      }
    }
    const dx = landFinal.x - ox, dy = landFinal.y - oy
    let vx = dx / T
    let vy = (dy - 0.5 * gAcc * T * T) / T
    // 安全上限：单步位移远小于卡宽，杜绝高速穿透
    const vEnd = Math.hypot(vx, vy + gAcc * T)
    if (vEnd > 5200) { const k = 5200 / vEnd; vx *= k; vy *= k }
    ball.setLinearVelocity(new Vec2(vx, vy))
    ball.setAwake(true)
    this.paddles[nextIndex].fixture.setFilterData(paddleFilter(CAT_BALL))
    this.targetIndex = nextIndex
  }

  /** 经金属轨道支架的一级弹射：从当前位置飞向轨道正面（按轨道时刻 tMs 到达），随后在 _onRailHit 里折向下一片。 */
  _kickToRail(nextIndex, fromMs) {
    const next = this.nodes[nextIndex]
    const rail = this.rails.find((r) => r.nodeIndex === nextIndex)
    if (!rail) return this._kickRun(nextIndex, fromMs, { skipRail: true })
    const ball = this.ball
    const c = ball.getPosition()
    // 对准轨道正面内侧 2px：即便在顶棚式（法线朝下）轨道上，重力也不会让球擦边漏接
    const target = this._railCenter(rail, -2)
    const gapS = Math.max((next.rail.tMs - fromMs) / 1000, 0.03)
    const HOP_T = 0.9
    const gAcc = this.gravity
    const T = Math.max(Math.min(gapS, HOP_T) - 0.5 * PHYS.DT, 0.02)
    let railLand = this._shellEntryAlongRay(c, target, { wx: rail.wx, wy: rail.wy, tilt: rail.tilt }, rail.geom)
    if (railLand && nextIndex > 0) {
      const dxl = railLand.x - c.x, dyl = railLand.y - c.y
      const vxs = dxl / T, vys = (dyl - 0.5 * gAcc * T * T) / T
      const src = this.nodes[nextIndex - 1], sg = this.geoms[nextIndex - 1]
      let deep = 0
      for (let t = 0; t <= T; t += 0.0005) {
        const x = c.x + vxs * t
        const y = c.y + vys * t + 0.5 * gAcc * t * t
        const d = this.ballRadius - this._distPointOBB(x, y, src, sg)
        if (d > deep) deep = d
      }
      if (deep > 1.5) railLand = null
    }
    const land = railLand || target
    const dx = land.x - c.x, dy = land.y - c.y
    let vx = dx / T
    let vy = (dy - 0.5 * gAcc * T * T) / T
    const vEnd = Math.hypot(vx, vy + gAcc * T)
    if (vEnd > 5200) { const k = 5200 / vEnd; vx *= k; vy *= k }
    ball.setLinearVelocity(new Vec2(vx, vy))
    ball.setAwake(true)
    this.paddles[nextIndex].fixture.setFilterData(paddleFilter(0))
    rail.fixture.setFilterData(paddleFilter(CAT_BALL))
    this.railTarget = { nodeIndex: nextIndex, railIndex: rail.idx }
    this.targetIndex = nextIndex
  }

  /** 解算抛体初速度：球在 gravity 下从当前位置出发，于 (targetMs + 提前量) 到达下一片拨片中心。 */
  _kickToward(next, fromMs) {
    const ball = this.ball
    const p = ball.getPosition()
    const dx = next.wx - p.x
    const dy = next.wy - p.y
    let dt = (next.tMs - fromMs) / 1000
    if (!(dt > 0.05)) dt = 0.05
    const nextIdx = this.nodes.indexOf(next)
    const g = this.geoms[nextIdx] || { cw: 90, ch: 70 }
    // 提前量：接触发生在球心到达拨片中心之前（球半径 + 拨片沿来向半厚），
    // 按"到达中心时的落速"迭代折算，使 begin-contact 时刻贴合歌词时间点。
    const gap = (this.ballRadius + Math.min(g.cw, g.ch) / 2) * PHYS.HIT_LEAD_FACTOR
    // 节奏脉冲：在飞行进度 tau 处追加 (dvx, dvy)，既改变速度曲线也改变横向轨迹（S 形甩尾），
    // 解初速度时按脉冲后的剩余时间把脉冲位移从目标位移里扣除，保证仍按时落到同一片拨片上。
    const spec = this.paceSpec
    const tau = spec ? spec.tau : 0.5
    const dvx = spec ? spec.dvx : 0
    const dvy = spec ? spec.ky * this.gravity * dt : 0
    let T = dt
    let vx = dx / T
    let vy = 0
    for (let iter = 0; iter < 5; iter++) {
      const rem = (1 - tau) * T
      vx = (dx - dvx * rem) / T
      vy = (dy - 0.5 * this.gravity * T * T - dvy * rem) / T
      const vEnd = Math.hypot(vx + dvx, vy + dvy + this.gravity * T)
      T = dt + gap / Math.max(vEnd, 200)
    }
    ball.setLinearVelocity(new Vec2(vx, vy))
    ball.setAwake(true)
    this.paceImpulse = spec ? { atMs: fromMs + tau * T * 1000, dvx, dvy } : null
  }

  /** 当前状态快照：弹珠世界坐标 + 每片拨片姿态（供渲染）。 */
  state() {
    const n = this.nodes.length
    const out = {
      bx: 540, by: 600, camX: 0, camY: 0, paddles: [], targetIndex: this.targetIndex, simMs: this.simMs,
    }
    if (!n || !this.ball) return out
    const b = this.ball.getPosition()
    const v = this.ball.getLinearVelocity()
    out.bx = b.x
    out.by = b.y
    out.vx = v.x
    out.vy = v.y
    if (this.runStyle) {
      // 霜玻风铃：state() 只给物理姿态（静态 OBB，供穿透/时序验收），击退回弹作为渲染偏移单独给出：
      // recoil > 0 = 沿背面法线（局部 +y，世界 (-sin tilt, cos tilt)）被击退；< 0 = 回弹过冲。
      // 弹珠停在拨片上时（runWait/runRest）渲染层让球随拨片一起位移（ballRecoil）。
      out.paddles = this.nodes.map((n, i) => {
        const pk = (this.geoms[i]?.ch || 28) / 28
        const r = frostRecoilOffset(n.hitAtMs == null ? -1 : this.simMs - n.hitAtMs, pk)
        return { x: n.wx, y: n.wy, angle: n.tilt, omega: 0, recoil: r }
      })
      out.ballRecoil = { dx: 0, dy: 0 }
      out.ballBob = 0
      if (this.runWait) {
        // 句间等待时不再「冻结」：球在拨片棱上做轻微呼吸弹跳（仅渲染偏移，物理/时序/碰撞完全不变）
        const elapsed = Math.max(0, this.simMs - (this.runWait.atMs || 0))
        const remain = Math.max(0, (this.runWait.untilMs || 0) - this.simMs)
        const fade = Math.min(1, remain / 350)
        out.ballBob = Math.abs(Math.sin((elapsed / 1000) * Math.PI * 2.2)) * 10 * fade
      }
      out.railHits = this.railHits
      out.trail = this.trail
      const restIdx = this.runRest ? this.runRestIndex : this.runWait ? this.runWaitIndex : -1
      if (restIdx >= 0 && out.paddles[restIdx]) {
        const n = this.nodes[restIdx]
        const r = out.paddles[restIdx].recoil
        out.ballRecoil.dx = -Math.sin(n.tilt) * r
        out.ballRecoil.dy = Math.cos(n.tilt) * r
      }
    } else out.paddles = this.paddles.map((p) => {
        const pos = p.body.getPosition()
        return { x: pos.x, y: pos.y, angle: p.body.getAngle(), omega: p.body.getAngularVelocity() }
      })
    return out
  }
}
// E-13 弹珠视觉异常检测（渲染前提示层）。
// 纯函数、确定性、只读关卡：不修改拍点、弹道、碰撞数量、物理或渲染状态。
// 检测结果只进预检提示与自检报告，不阻断导出。

export const ANOMALY_VERSION = 1

export const ANOMALY_KEYS = {
  stall: 'ball-stall',
  overlap: 'ball-overlap',
  offscreen: 'off-camera',
  crowd: 'visual-crowd',
  camera: 'camera-jump',
  trajectory: 'abnormal-trajectory',
}

export const ANOMALY_LABELS = {
  [ANOMALY_KEYS.stall]: '悬空停滞',
  [ANOMALY_KEYS.overlap]: '球体遮挡',
  [ANOMALY_KEYS.offscreen]: '镜头丢球',
  [ANOMALY_KEYS.crowd]: '视觉拥挤',
  [ANOMALY_KEYS.camera]: '镜头突跳',
  [ANOMALY_KEYS.trajectory]: '异常弹道',
}

// 初版判据，按 1080×1920 标准画布与 30Hz 采样定义；真实样曲校准值见
// docs/requirements-marbleFrost.md v3.158。阈值集中在这里，修改必须同步门禁与文档。
export const ANOMALY_THRESHOLDS = {
  sampleHz: 30,
  maxSamples: 20000,
  stallSec: 1.5,
  stallStepPx: 1.5,
  stallNetPx: 16,
  sustainEnergy: 0.05,
  sustainAttackSec: 2.5,
  overlapSec: 0.4,
  overlapRatio: 0.85,
  offscreenNdc: 1.08,
  offscreenBallNdc: 1.16,
  crowdWindowSec: 0.8,
  crowdRadius: 1.7,
  crowdDecals: 1,
  crowdStickers: 2,
  crowdMinHits: 4,
  cameraSpeed: 18,
  cameraAccel: 220,
  cameraStep: 0.55,
  trajectorySpeed: 28,
  trajectoryTurnDeg: 125,
  trajectoryMinSpeed: 3,
  trajectoryGuardSec: 0.22,
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d)
const round = (v, digits = 2) => {
  const n = num(v)
  const k = 10 ** digits
  return Math.round(n * k) / k
}
const fmtPx = (v) => `${round(v, 1).toFixed(1)}px`
const fmtSec = (v) => `${round(v, 2).toFixed(2)}s`

const BASE_FOV = 30
const BASE_ASPECT = 9 / 16
const BASE_DIST = Math.max(6.7 / BASE_ASPECT, 9) / (2 * Math.tan(BASE_FOV * Math.PI / 360))

function cameraConfig(lv) {
  const c = lv?.meta?.camera || {}
  return {
    yaw: num(c.yaw, 0.17),
    pitch: num(c.pitch, 0.47),
    pitchSway: num(c.pitchSway, 0.08),
    roll: num(c.roll, 0.05),
    punch: num(c.punch, 0.014),
  }
}

function anchorAt(lv, t) {
  const anchors = Array.isArray(lv?.director?.anchors) ? lv.director.anchors : []
  let best = null
  for (const anchor of anchors) {
    if (typeof anchor?.t === 'number' && anchor.t <= t && (!best || anchor.t > best.t)) best = anchor
  }
  if (!best) return { pitch: 0, punch: 0 }
  const age = t - best.t
  const fade = age >= 0 && age <= 0.45 ? 1 - age / 0.45 : 0
  return {
    pitch: num(best.pitch) * fade,
    punch: num(best.punch) * fade,
  }
}

function hitNear(hits, t, guard = 0.2) {
  for (const h of hits) {
    if (Math.abs(num(h.t) - t) <= guard) return true
  }
  return false
}

function hitsForBall(hits, ball) {
  return hits.filter((h) => (h.ball === undefined ? true : Number(h.ball) === Number(ball)))
}

function lastHitAt(ballHits, t) {
  let lo = 0, hi = ballHits.length - 1, ans = -Infinity
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (num(ballHits[mid].t) <= t) { ans = num(ballHits[mid].t); lo = mid + 1 }
    else hi = mid - 1
  }
  return ans
}

/**
 * 近似 Stage.render() 的透视投影：用于确认球心 / 球体 / 接触点是否进入画面。
 * 不依赖 Three.js；用同一套 FOV、9:16、framingAt、运镜锚点与镜头参数。
 */
function createProjector(lv) {
  const co = cameraConfig(lv)
  const framing = typeof lv?.framingAt === 'function' ? lv.framingAt.bind(lv) : null
  const camAt = typeof lv?.camAt === 'function' ? lv.camAt.bind(lv) : null
  const ballCount = Math.max(1, lv?.ballCount || lv?.balls?.length || 1)
  const fallbackDist = 1 + 0.10 * (ballCount - 1)
  const groupAt = typeof lv?.groupAt === 'function' ? lv.groupAt.bind(lv) : null
  const hitBefore = typeof lv?.hitBefore === 'function' ? lv.hitBefore.bind(lv) : null
  const hits = Array.isArray(lv?.hits) ? lv.hits : []
  const balls = Array.isArray(lv?.balls) ? lv.balls : []

  const cameraAt = (t, useAnchors = true) => {
    let frame = null
    if (framing) frame = framing(t)
    let cx, cy
    if (frame) { cx = num(frame.x); cy = num(frame.y) }
    else if (camAt) { const c = camAt(t); cx = num(c?.[0]); cy = num(c?.[1]) }
    else { cx = 0; cy = 0 }
    const anchor = useAnchors ? anchorAt(lv, t) : { pitch: 0, punch: 0 }
    const yaw = co.yaw * Math.sin(0.23 * t + 0.4)
    const pitch = co.pitch + co.pitchSway * Math.sin(0.15 * t + 1.3) + anchor.pitch
    const roll = co.roll * Math.sin(0.19 * t + 2.2)
    const tx = cx
    const ty = cy - 0.9
    const tz = 0.5
    let punch = 0
    if (groupAt) {
      const group = groupAt(t)
      if (group) punch = num(frame?.punchScale, 1) * co.punch * num(group.acc, 0) * Math.exp(-(t - num(group.tMs) / 1000) / 0.11)
    } else if (hitBefore) {
      const hi = hitBefore(t)
      if (hi >= 0) {
        const h = hits[hi]
        if (h && h.acc > 0.45) {
          const ball = balls.find((b) => b.id === h.ball)
          const mul = ball?.melody ? 2 : 1
          const age = Math.max(0, t - num(h.t))
          punch = co.punch * h.acc * mul * Math.exp(-age / 0.11) + anchor.punch
        }
      }
    }
    if (anchor.punch && !groupAt) punch += anchor.punch
    const distance = num(frame?.distance, fallbackDist)
    const dist = BASE_DIST * Math.max(0.2, distance) * (1 - punch)
    const px = tx + dist * Math.sin(yaw) * Math.cos(pitch)
    const py = ty + dist * Math.sin(pitch)
    const pz = tz + dist * Math.cos(yaw) * Math.cos(pitch)
    const fx = tx - px, fy = ty - py, fz = tz - pz
    const fl = Math.hypot(fx, fy, fz) || 1
    const ux = fx / fl, uy = fy / fl, uz = fz / fl
    // 相机 lookAt 的基向量：与 Three.js 同向（X 向右、Y 向上、视线沿 +forward）
    const rx0 = -uz, ry0 = 0, rz0 = ux
    const rl = Math.hypot(rx0, ry0, rz0) || 1
    const rx = rx0 / rl, ry = ry0 / rl, rz = rz0 / rl
    const yx = ry * uz - rz * uy
    const yy = rz * ux - rx * uz
    const yz = rx * uy - ry * ux
    const cr = Math.cos(roll), sr = Math.sin(roll)
    const rightX = rx * cr - yx * sr
    const rightY = ry * cr - yy * sr
    const rightZ = rz * cr - yz * sr
    const upX = rx * sr + yx * cr
    const upY = ry * sr + yy * cr
    const upZ = rz * sr + yz * cr
    const tan = Math.tan(BASE_FOV * Math.PI / 360)

    const project = (x, y, z = 1) => {
      const ax = x - px, ay = y - py, az = z - pz
      const depth = ax * ux + ay * uy + az * uz
      const viewX = ax * rightX + ay * rightY + az * rightZ
      const viewY = ax * upX + ay * upY + az * upZ
      if (depth <= 0.001) return null
      const nx = viewX / (depth * tan * BASE_ASPECT)
      const ny = viewY / (depth * tan)
      return { nx, ny, px: (nx * 0.5 + 0.5) * 1080, py: (ny * 0.5 + 0.5) * 1920, depth }
    }
    return { project, px, py, pz, tx, ty, tz }
  }

  return { cameraAt, co }
}

function sampleAt(ball, lv, t) {
  try {
    if (typeof ball.sampleAt === 'function') {
      const s = ball.sampleAt(t)
      if (!s) return null
      return {
        x: num(s.x), y: num(s.y), z: num(s.z, 1), phase: String(s.phase || 'flight'),
        energy: num(s.energy, 0), id: s.id, lifeId: s.lifeId,
      }
    }
    if (typeof ball.posAt === 'function') {
      const p = ball.posAt(t)
      return p ? { x: num(p[0]), y: num(p[1]), z: 1, phase: 'flight', energy: 0 } : null
    }
    if (typeof lv?.posAt === 'function') {
      const p = lv.posAt(t)
      return p ? { x: num(p[0]), y: num(p[1]), z: 1, phase: 'flight', energy: 0 } : null
    }
  } catch {
    return null
  }
  return null
}

function visibleNdc(p, limit) {
  return !!p && Math.abs(p.nx) <= limit && Math.abs(p.ny) <= limit
}

function ballRadiusPx(project, center, radius) {
  const left = project(center.x - radius, center.y, center.z)
  const right = project(center.x + radius, center.y, center.z)
  if (!left || !right) return 0
  return Math.hypot(right.px - left.px, right.py - left.py) / 2
}

function pushEvent(events, key, event) {
  const list = events[key] || (events[key] = [])
  list.push(event)
}

function timeText(t) {
  return `${fmtSec(t)}`
}

function buildIssues(events, ignored) {
  const ignoredSet = new Set(ignored)
  const specs = [
    [ANOMALY_KEYS.stall, '悬空停滞', (list) => {
      const first = list[0]
      return `发现 ${list.length} 段非主动延音下的悬空停滞（首处 ${timeText(first.t)}，持续 ${fmtSec(first.span)}，球 ${first.ball + 1}），1.5 秒内屏幕位移过小`
    }],
    [ANOMALY_KEYS.overlap, '球体遮挡', (list) => {
      const first = list[0]
      return `发现 ${list.length} 段双球投影持续重叠（首处 ${timeText(first.t)}，持续 ${fmtSec(first.span)}），可能影响球体辨识`
    }],
    [ANOMALY_KEYS.offscreen, '镜头丢球', (list) => {
      const first = list[0]
      return `${list.length} 次撞击时有球体或接触点超出画面（首处 ${timeText(first.t)}，球 ${first.ball + 1}），建议检查运镜与安全区`
    }],
    [ANOMALY_KEYS.crowd, '视觉拥挤', (list) => {
      const first = list[0]
      return `发现 ${list.length} 处机关、歌词与粒子密集重叠（首处 ${timeText(first.t)}，附近 ${first.hits} 次撞击），可能遮挡歌词或机关反馈`
    }],
    [ANOMALY_KEYS.camera, '镜头突跳', (list) => {
      const first = list[0]
      return `发现 ${list.length} 处镜头速度或加速度异常（首处 ${timeText(first.t)}），相邻帧位移 ${fmtPx(first.stepPx)}`
    }],
    [ANOMALY_KEYS.trajectory, '异常弹道', (list) => {
      const first = list[0]
      return `发现 ${list.length} 处异常弹道（首处 ${timeText(first.t)}，球 ${first.ball + 1}，${first.reason}），建议核对轨迹连续性`
    }],
  ]
  const issues = []
  for (const [key, label, textOf] of specs) {
    const list = events[key] || []
    if (!list.length || ignoredSet.has(key)) continue
    const first = list[0]
    issues.push({
      level: 'warn', key, label, text: textOf(list), count: list.length,
      at: round(first.t, 2), until: round(list[list.length - 1].t, 2),
      samples: list.slice(0, 3).map((e) => ({
        t: round(e.t, 2),
        ...(Number.isFinite(e.ball) ? { ball: e.ball } : {}),
        ...(Number.isFinite(e.span) ? { span: round(e.span, 2) } : {}),
        ...(Number.isFinite(e.stepPx) ? { stepPx: round(e.stepPx, 1) } : {}),
        ...(e.reason ? { reason: String(e.reason) } : {}),
      })),
    })
  }
  return issues
}

/**
 * 对关卡做视觉异常检测。
 * @param {object} lv 由 level.js buildLevel/attach 产出的关卡（只读）
 * @param {{ignored?:string[], thresholds?:object}} [options]
 * @returns {{version:number, ran:boolean, ok:boolean, issues:Array, ignored:Array, stats:object}}
 */
export function checkAnomalies(lv, options = {}) {
  const th = { ...ANOMALY_THRESHOLDS, ...(options.thresholds || {}) }
  const ignoredKeys = [...new Set((options.ignored || []).map(String).filter(Boolean))]
  const emptyStats = {
    durationSec: 0, samples: 0, balls: 0, hits: 0,
    stallEvents: 0, overlapEvents: 0, offscreenHits: 0, crowdEvents: 0,
    cameraJumps: 0, trajectoryEvents: 0, total: 0,
  }
  if (!lv || typeof lv !== 'object' || !Number.isFinite(Number(lv.T0)) || !Number.isFinite(Number(lv.T1))) {
    return { version: ANOMALY_VERSION, ran: false, ok: true, issues: [], ignored: [], stats: emptyStats }
  }

  const T0 = Number(lv.T0), T1 = Number(lv.T1)
  const duration = Math.max(0, T1 - T0)
  const dt = 1 / Math.max(1, num(th.sampleHz, 30))
  const maxSamples = Math.max(1, Math.floor(num(th.maxSamples, 20000)))
  const sampleCount = Math.min(maxSamples, Math.max(2, Math.floor(duration / dt) + 1))
  const hits = Array.isArray(lv.hits) ? lv.hits.slice().sort((a, b) => num(a.t) - num(b.t)) : []
  const balls = (Array.isArray(lv.balls) && lv.balls.length
    ? lv.balls
    : [{ id: 0, posAt: lv.posAt }]).slice(0, 12).map((b, i) => ({ ...b, id: Number.isFinite(Number(b.id)) ? Number(b.id) : i }))
  const visibleBallCount = Math.max(1, balls.length)
  const projector = createProjector(lv)
  const events = {}
  const decals = Array.isArray(lv.decals) ? lv.decals : []
  const stickers = Array.isArray(lv.stickers) ? lv.stickers : []
  const secs = Array.isArray(lv.secs) ? lv.secs : []
  const secAt = typeof lv.secAt === 'function' ? lv.secAt.bind(lv) : null
  const ballHits = balls.map((b) => hitsForBall(hits, b.id))
  const hitTimesByBall = ballHits.map((list) => list.map((h) => num(h.t)))
  const samples = []
  for (let i = 0; i < sampleCount; i++) samples.push(T0 + i * dt)
  if (samples[samples.length - 1] < T1) samples.push(T1)

  let trajectoryEvents = 0
  let offscreenHits = 0
  const stallState = balls.map(() => ({ t: null, px: null, py: null, path: 0, flagged: false }))
  const overlapState = new Map()
  let camPrev = null, camPrevV = null, camAccStreak = 0
  const trajPrev = balls.map(() => null)
  const hitTimeCache = hitTimesByBall

  const isActiveSustain = (ballIndex, t, s) => {
    if (!(s.energy > th.sustainEnergy)) return false
    const times = hitTimeCache[ballIndex]
    let lo = 0, hi = times.length - 1, last = -Infinity
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (times[mid] <= t) { last = times[mid]; lo = mid + 1 } else hi = mid - 1
    }
    return t - last <= th.sustainAttackSec
  }

  for (const t of samples) {
    // 镜头突跳只看规划内的基础镜头轨迹；拍点运镜锚点是显式演出，不算意外突跳。
    const cam = projector.cameraAt(t, false)
    // 镜头突跳：看视点位移（px 口径由世界单位换算为 1080×1920 屏幕像素）与加速度。
    if (camPrev) {
      const stepX = cam.px - camPrev.px
      const stepY = cam.py - camPrev.py
      const step = Math.hypot(stepX, stepY)
      const speed = step / dt
      const acc = camPrevV ? Math.hypot((cam.px - camPrev.px) / dt - camPrevV[0], (cam.py - camPrev.py) / dt - camPrevV[1]) / dt : 0
      const edge = t <= T0 + 0.25 || t >= T1 - 0.25
      const stepPx = step * 185
      if (!edge && (step > th.cameraStep || speed > th.cameraSpeed)) {
        pushEvent(events, ANOMALY_KEYS.camera, { t, stepPx, reason: '镜头单帧跳变' })
      } else if (!edge && acc > th.cameraAccel) {
        camAccStreak++
        if (camAccStreak >= 2) {
          pushEvent(events, ANOMALY_KEYS.camera, { t, stepPx, reason: '镜头连续加速度异常' })
          camAccStreak = 0
        }
      } else camAccStreak = 0
      camPrevV = [(cam.px - camPrev.px) / dt, (cam.py - camPrev.py) / dt]
    }
    camPrev = cam

    const activeSamples = []
    for (let bi = 0; bi < balls.length; bi++) {
      const b = balls[bi]
      const s = sampleAt(b, lv, t)
      if (!s) {
        stallState[bi] = { t: null, px: null, py: null, path: 0, flagged: false }
        trajPrev[bi] = null
        continue
      }
      const projected = cam.project(s.x, s.y, s.z)
      const screenOk = !!projected && projected.depth > 0
      activeSamples.push({ bi, s, projected, screenOk })

      const flight = s.phase === 'flight' || s.phase === 'enter'
      const visible = screenOk && visibleNdc(projected, 1.15)

      // 悬空停滞：非主动延音、连续 1.5s 屏幕位移过小（按连续帧累计路径与首尾净位移双重判定）。
      if (flight && screenOk && !isActiveSustain(bi, t, s) && visible) {
        const st = stallState[bi]
        const step = st.px === null ? 0 : Math.hypot(projected.px - st.px, projected.py - st.py)
        if (step <= th.stallStepPx) {
          if (st.t === null) { st.t = t; st.px = projected.px; st.py = projected.py; st.path = 0 }
          else st.path += step
          const span = t - st.t
          const net = Math.hypot(projected.px - st.px, projected.py - st.py)
          if (!st.flagged && span >= th.stallSec && net <= th.stallNetPx) {
            pushEvent(events, ANOMALY_KEYS.stall, { t: st.t, ball: bi, span, netPx: net })
            st.flagged = true
          }
        } else {
          stallState[bi] = { t, px: projected.px, py: projected.py, path: 0, flagged: false }
        }
      } else {
        stallState[bi] = { t: null, px: null, py: null, path: 0, flagged: false }
      }

      // 异常弹道：单帧高速冲刺，或无撞击时的锐角折返。
      const prev = trajPrev[bi]
      if (prev && flight && s.phase === prev.phase && !(s.phase === 'enter' && prev.phase !== 'enter')) {
        const vx = (s.x - prev.x) / dt, vy = (s.y - prev.y) / dt
        const speed = Math.hypot(vx, vy)
        const stepPx = prev.projected && projected
          ? Math.hypot(projected.px - prev.projected.px, projected.py - prev.projected.py)
          : 0
        const nearHit = hitNear(ballHits[bi], t, th.trajectoryGuardSec)
        if (!nearHit && speed > th.trajectorySpeed) {
          pushEvent(events, ANOMALY_KEYS.trajectory, { t, ball: bi, stepPx, reason: '短距离冲刺' })
          trajectoryEvents++
        } else if (!nearHit && prev.vx !== undefined && prev.vx * vx < 0
          && Math.hypot(prev.vx, prev.vy) > th.trajectoryMinSpeed && speed > th.trajectoryMinSpeed) {
          const dot = (prev.vx * vx + prev.vy * vy) / (Math.hypot(prev.vx, prev.vy) * speed)
          const turn = Math.acos(clamp(dot, -1, 1)) * 180 / Math.PI
          if (turn >= th.trajectoryTurnDeg) {
            pushEvent(events, ANOMALY_KEYS.trajectory, { t, ball: bi, reason: `非预期折返 ${Math.round(turn)}°` })
            trajectoryEvents++
          }
        }
        trajPrev[bi] = { x: s.x, y: s.y, vx, vy, phase: s.phase, projected }
      } else {
        const vx = prev ? (s.x - prev.x) / dt : undefined
        const vy = prev ? (s.y - prev.y) / dt : undefined
        trajPrev[bi] = { x: s.x, y: s.y, vx, vy, phase: s.phase, projected }
      }
    }

    // 球体遮挡：两颗球在同一帧都入画且投影圆心距离小于半径和 × 0.85，持续 ≥0.4s。
    if (balls.length >= 2) {
      for (let i = 0; i < activeSamples.length; i++) {
        for (let j = i + 1; j < activeSamples.length; j++) {
          const A = activeSamples[i], B = activeSamples[j]
          if (!A.projected || !B.projected || !A.screenOk || !B.screenOk) continue
          if (!visibleNdc(A.projected, 1.12) || !visibleNdc(B.projected, 1.12)) continue
          const ra = ballRadiusPx(cam.project, A.s, 0.3)
          const rb = ballRadiusPx(cam.project, B.s, 0.3)
          const d = Math.hypot(A.projected.px - B.projected.px, A.projected.py - B.projected.py)
          const hit = d < (ra + rb) * th.overlapRatio
          const key = `${A.bi}:${B.bi}`
          let st = overlapState.get(key)
          if (!st) { st = { t: null, until: null, flagged: false }; overlapState.set(key, st) }
          if (hit) {
            if (st.t === null) st.t = t
            st.until = t
            if (!st.flagged && t - st.t >= th.overlapSec) {
              pushEvent(events, ANOMALY_KEYS.overlap, { t: st.t, span: t - st.t, ballA: A.bi, ballB: B.bi })
              st.flagged = true
            }
          } else if (st.flagged || t - (st.until ?? t) > 0.25) {
            st = { t: null, until: null, flagged: false }
            overlapState.set(key, st)
          }
        }
      }
    }
  }

  // 镜头丢球：真实撞击时，球心与接触点都应留在画面内（允许 8% 边缘余量）。
  const fb = projector.project
  for (const h of hits) {
    const t = num(h.t)
    const bi = balls.findIndex((b) => b.id === h.ball)
    const ball = bi >= 0 ? balls[bi] : balls[0]
    const s = sampleAt(ball, lv, t)
    if (!s) continue
    const cam = projector.cameraAt(t)
    const p = cam.project(s.x, s.y, s.z)
    const contact = cam.project(num(h.x, s.x), num(h.y, s.y), 1)
    const ballOk = visibleNdc(p, th.offscreenBallNdc)
    const contactOk = visibleNdc(contact, th.offscreenNdc)
    // 用球体四至点检查“整颗球入画”，而非只看球心。
    let bodyOk = ballOk
    if (ballOk) {
      for (const [dx, dy] of [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) {
        const edge = cam.project(s.x + dx, s.y + dy, s.z)
        if (!visibleNdc(edge, th.offscreenBallNdc)) { bodyOk = false; break }
      }
    }
    if (!bodyOk || !contactOk) {
      offscreenHits++
      pushEvent(events, ANOMALY_KEYS.offscreen, {
        t, ball: bi >= 0 ? bi : 0,
        ...(p && !bodyOk ? { stepPx: Math.abs(p.nx) * 1080 } : {}),
      })
    }
  }

  // 视觉拥挤：同一时刻附近，多次撞击落在小范围内，同时有歌詞 / 贴纸 / 氛围叠加。
  if (hits.length) {
    for (const h of hits) {
      const t = num(h.t)
      const nearHits = hits.filter((x) => Math.abs(num(x.t) - t) <= th.crowdWindowSec
        && Math.hypot(num(x.x) - num(h.x), num(yOf(x)) - num(yOf(h))) <= th.crowdRadius)
      if (nearHits.length < th.crowdMinHits) continue
      let activeDecals = 0
      for (const d of decals) {
        const dt0 = num(d.t, -Infinity)
        const dt1 = d.tEnd === undefined ? dt0 + 1.4 : num(d.tEnd, dt0 + 1.4)
        if (t < dt0 - 0.15 || t > dt1 + 0.15) continue
        const dist = Math.hypot(num(d.x) - num(h.x), num(d.y) - num(h.y))
        if (dist <= th.crowdRadius + Math.max(0.4, num(d.hw, 0.4))) activeDecals++
      }
      let nearStickers = 0
      for (const s of stickers) {
        if (Math.hypot(num(s.x) - num(h.x), num(s.y) - num(h.y)) <= th.crowdRadius + num(s.r, 0.5)) nearStickers++
      }
      const sec = secAt ? secs[secAt(t)] : secs[0]
      const fxAmt = sec ? num(sec.fxAmt, 0) : 0
      if (activeDecals >= th.crowdDecals && nearStickers >= th.crowdStickers && fxAmt >= 0.8) {
        pushEvent(events, ANOMALY_KEYS.crowd, { t, hits: nearHits.length, decals: activeDecals, stickers: nearStickers })
      }
    }
  }

  const issues = buildIssues(events, ignoredKeys)
  const allIssues = buildIssues(events, [])
  const ignored = ignoredKeys
    .map((key) => allIssues.find((issue) => issue.key === key))
    .filter(Boolean)
    .map((issue) => ({ key: issue.key, label: issue.label, text: issue.text, count: issue.count, at: issue.at }))
  const stats = {
    durationSec: round(duration, 2),
    samples: samples.length,
    balls: visibleBallCount,
    hits: hits.length,
    stallEvents: (events[ANOMALY_KEYS.stall] || []).length,
    overlapEvents: (events[ANOMALY_KEYS.overlap] || []).length,
    offscreenHits,
    crowdEvents: (events[ANOMALY_KEYS.crowd] || []).length,
    cameraJumps: (events[ANOMALY_KEYS.camera] || []).length,
    trajectoryEvents: (events[ANOMALY_KEYS.trajectory] || []).length,
    total: allIssues.reduce((sum, issue) => sum + issue.count, 0),
  }
  return {
    version: ANOMALY_VERSION,
    ran: true,
    ok: allIssues.length === 0,
    issues,
    ignored,
    stats,
  }
}

function yOf(h) {
  return h?.y
}

/** 忽略指定异常类别；被忽略项仍保留在 ignored 列表里，供导出报告记录。 */
export function filterAnomalies(result, ignoredKeys = []) {
  if (!result || typeof result !== 'object') {
    return { version: ANOMALY_VERSION, ran: false, ok: true, issues: [], ignored: [], stats: {} }
  }
  const known = new Set((result.issues || []).map((issue) => issue.key))
  for (const item of result.ignored || []) known.add(item.key)
  const ignored = [...new Set((ignoredKeys || []).map(String))].filter((key) => known.has(key))
  const set = new Set(ignored)
  const issues = (result.issues || []).filter((issue) => !set.has(issue.key))
  const entries = []
  for (const key of ignored) {
    const live = (result.issues || []).find((issue) => issue.key === key)
    if (live) entries.push({ key, label: live.label, text: live.text, count: live.count, at: live.at })
    else {
      const old = (result.ignored || []).find((issue) => issue.key === key)
      if (old) entries.push({ ...old })
    }
  }
  return { ...result, ok: issues.length === 0, issues, ignored: entries, ignoredKeys: ignored }
}

/** 组装诊断时间线：异常事件 + 低置信声部归属 + 歌词吸附偏差，供 E-12 诊断时间线使用。 */
export function anomalyTimeline(result, extras = {}) {
  const issues = Array.isArray(result?.issues) ? result.issues : []
  const events = []
  for (const issue of issues) {
    const samples = Array.isArray(issue.samples) ? issue.samples : []
    for (const sample of samples) {
      events.push({
        t: Number.isFinite(sample?.t) ? sample.t : issue.at,
        level: issue.level || 'warn',
        kind: issue.key,
        label: issue.label || '',
        text: issue.text || '',
        ball: Number.isFinite(sample?.ball) ? sample.ball : null,
        reason: sample?.reason || '',
      })
    }
  }
  const lowConfidence = (extras.lowConfidence || []).map((e) => ({
    t: Number.isFinite(e?.tMs) ? e.tMs / 1000 : null,
    level: 'info', kind: 'low-confidence', label: '低置信声部归属', text: `起音 ${(e.tMs / 1000).toFixed(2)}s 置信度 ${(e.confidence * 100).toFixed(0)}%`,
  })).filter((e) => e.t != null)
  const snapDrift = (extras.snapDrift || []).map((e) => ({
    t: Number.isFinite(e?.tMs) ? e.tMs / 1000 : null,
    level: 'info', kind: 'snap-drift', label: '歌词吸附偏差', text: `吸附偏差 ${Math.round(e.driftMs)}ms`,
  })).filter((e) => e.t != null)
  return [...events, ...lowConfidence, ...snapDrift].sort((a, b) => a.t - b.t)
}

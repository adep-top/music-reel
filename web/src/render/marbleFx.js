// 霜玻风铃（marbleFrost）P1-7 纯函数特效模块：碰撞火花粒子 + 烟雾尾迹常量。
// 不依赖 DOM / Three.js，物理与渲染层共用；所有随机数由确定性哈希给出，重播/拖动进度时粒子逐帧一致。

export const FROST_FX = {
  SMOKE_LIFE: 950, // 烟雾尾迹存活（ms）
  SMOKE_TICK: 4, // 物理步采样间隔（约 16.7ms 一点）
  SPARK_LIFE_MAX: 1450, // 火花寿命上界（ms）
  SPARK_GRAVITY: 620, // 火花下落加速度（px/s²）
  SPARK_COUNT: 18, // 单次碰撞迸发的火粒子数
  TRAIL_KEEP: 700, // sim.trail 最多保留的采样点数
}

function hash01(n) {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b)
  x ^= x >>> 13
  x = Math.imul(x, 0xc2b2ae35)
  x ^= x >>> 16
  return (x >>> 0) / 4294967296
}

/**
 * 生成一次拨片命中（或轨道命中）的火花爆发参数。
 * 火花从拨片背面（局部 +y 法线方向，与击退方向同侧）的背缘迸出，四散后随重力下落。
 * @param {{tMs:number,index:number,x?:number,y?:number}} hit 命中事件
 * @param {{x:number,y:number,angle:number}} pose 拨片物理姿态（wx, wy, tilt）
 * @param {{cw:number,ch:number}} geom 拨片几何尺寸
 * @param {number} R 弹珠半径（决定粒子尺寸）
 * @param {number} [seed] 额外种子（如轨道命中用 1，避免与同刻拨片火花同形）
 */
export function spawnSparkBurst(hit, pose, geom, R, seed = 0) {
  const count = FROST_FX.SPARK_COUNT
  const k = Math.max(0.5, (geom?.ch || 28) / 28)
  const cw = geom?.cw || 66
  const ch = geom?.ch || 28
  const tilt = pose?.angle || 0
  const nx = -Math.sin(tilt), ny = Math.cos(tilt) // 背面法线（局部 +y）
  const tx = Math.cos(tilt), ty = Math.sin(tilt) // 背面长边切向（局部 +x）
  const cx = pose?.x ?? hit.x ?? 0
  const cy = pose?.y ?? hit.y ?? 0
  const baseSeed = Math.round((hit?.tMs || 0) * 10) * 131 + (hit?.index || 0) * 977 + seed * 7919
  const parts = []
  for (let i = 0; i < count; i++) {
    const r1 = hash01(baseSeed + i * 17 + 1)
    const r2 = hash01(baseSeed + i * 17 + 2)
    const r3 = hash01(baseSeed + i * 17 + 3)
    const r4 = hash01(baseSeed + i * 17 + 4)
    const r5 = hash01(baseSeed + i * 17 + 5)
    const r6 = hash01(baseSeed + i * 17 + 6)
    // 落点：背缘长边（背面一侧）上散开
    const lx = (r1 - 0.5) * cw * 0.78
    const x0 = cx + tx * lx + nx * (ch / 2 + 1.5 * k)
    const y0 = cy + ty * lx + ny * (ch / 2 + 1.5 * k)
    // 速度：沿背面法线喷出（120–390·k），横向四散 ±230·k，略向上扬；少量粒子反向兜回形成散射球壳
    const out = (120 + r2 * 270) * k
    const lat = (r3 - 0.5) * 2 * 230 * k
    const vx = nx * out + tx * lat
    const vy = ny * out + ty * lat - (40 + r4 * 60) * k
    parts.push({
      x0, y0, vx, vy,
      life: (0.6 + r6 * 0.85) * 1000 * (0.86 + 0.14 * k), // 0.52–1.45s，落地前淡出
      size: (1.9 + r4 * 2.6) * k * Math.max(0.8, R / 49.6),
      // 主色紫粉（约 286°），少量青蓝（约 196°）点缀，与演示视频里紫粉发光点一致
      hue: r5 < 0.2 ? 196 + (r6 - 0.5) * 16 : 286 + (r1 - 0.5) * 26,
      white: 0.55 + r2 * 0.35,
      phase: r3 * Math.PI * 2,
      twinkle: 9 + r4 * 14,
      streak: 0.018 + r5 * 0.022,
      grow: 0.25 + r6 * 0.35,
    })
  }
  return parts
}

/**
 * 火花粒子在 age（秒）时的解析状态：位置含重力下落，透明度先快入后随寿命衰减并带闪烁，尺寸随寿命缩小。
 * @returns {{x:number,y:number,alpha:number,size:number,streakX:number,streakY:number,u:number,dead:boolean}}
 */
export function sparkPoint(p, age, gravity = FROST_FX.SPARK_GRAVITY) {
  const life = p.life / 1000 // 粒子寿命以 ms 存储，age 为秒
  const u = age / life
  if (!(u >= 0) || u >= 1) return { x: 0, y: 0, alpha: 0, size: 0, streakX: 0, streakY: 0, u: Math.max(0, Math.min(1, u || 0)), dead: true }
  const t = age
  const x = p.x0 + p.vx * t
  const y = p.y0 + p.vy * t + 0.5 * gravity * t * t
  const vy = p.vy + gravity * t
  const fadeIn = Math.min(1, u / 0.07)
  const fadeOut = Math.pow(1 - u, 1.35)
  const twinkle = 0.66 + 0.34 * Math.sin(p.phase + t * p.twinkle * Math.PI * 2)
  const alpha = Math.max(0, Math.min(1, fadeIn * fadeOut * twinkle))
  const size = p.size * (1 + p.grow * u) * Math.pow(1 - u * 0.55, 0.8)
  return { x, y, alpha, size, streakX: p.vx * p.streak, streakY: vy * p.streak, u, dead: false }
}
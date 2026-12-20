// 弹珠落片布局：歌词行 → 世界坐标拨片节点（确定性伪随机，渲染与物理共用）。
export const MARBLE_W = 1080
export const MARBLE_H = 1920

/** 确定性伪随机（0..1），保证同一份歌词在预览、重播、导出中生成完全一致的布局。 */
export function prand(n) {
  const x = Math.sin(n * 127.1) * 43758.5453
  return x - Math.floor(x)
}

/**
 * 由歌词构建拨片节点：绑定节奏时刻与世界坐标（无限墙内纵向排布，横向蜿蜒）。
 * @param {Array<{startMs:number,text:string}>} lines
 * @param {number} total 曲目总时长 ms
 */
export function buildMarbleNodes(lines, total = 30000) {
  const nodes = (lines || []).map((l, i) => ({
    tMs: Number(l.startMs) || 0,
    text: String(l.text || ''),
    wx: 0,
    wy: 0,
    seed: i,
  }))
  const hasTime = nodes.some((n) => n.tMs > 0)
  if (!hasTime && nodes.length) {
    nodes.forEach((n, i) => { n.tMs = (total * i) / nodes.length })
  }
  nodes.sort((a, b) => a.tMs - b.tMs)
  // 纵向间距按节奏间隔加权：密则近、疏则远，并夹紧在球可逐片接住的范围内
  const minGap = MARBLE_H * 0.16
  const maxGap = MARBLE_H * 0.42
  let acc = 0
  nodes.forEach((n, i) => {
    const prev = i ? nodes[i - 1].tMs : 0
    const span = Math.max(n.tMs - prev, 1) / total
    const gap = Math.min(Math.max(span * MARBLE_H * 1.7, minGap), maxGap)
    acc += gap
    n.wy = acc
  })
  // 横向递推游走：每片相对前一片小幅左右摆动，相邻横向差受限，保证球能逐片弹射接住
  const maxDx = MARBLE_W * 0.16
  nodes.forEach((n, i) => {
    if (i === 0) {
      n.wx = MARBLE_W / 2 + (prand(3) - 0.5) * MARBLE_W * 0.1
      return
    }
    const prev = nodes[i - 1]
    const dir = Math.sin(i * 0.9 + prand(3) * Math.PI) >= 0 ? 1 : -1
    const step = dir * (MARBLE_W * 0.08 + prand(i + 11) * MARBLE_W * 0.06)
    n.wx = Math.min(Math.max(prev.wx + step, MARBLE_W * 0.2), MARBLE_W * 0.8)
    n.wx = Math.min(Math.max(n.wx, prev.wx - maxDx), prev.wx + maxDx)
  })
  // 拨片倾角：轻微跟随相邻段方向，幅度收敛，避免挡板大幅偏转脱离轨迹
  for (let i = 0; i < nodes.length; i++) {
    const cur = nodes[i]
    const next = nodes[i + 1]
    if (next) {
      const dx = next.wx - cur.wx
      const dy = Math.max(next.wy - cur.wy, 1)
      const ang = Math.atan2(dx, dy) // 相对竖直向下的偏角
      cur.tilt = Math.max(-0.22, Math.min(0.22, ang * 0.4)) + (prand(i + 5) - 0.5) * 0.06
    } else {
      cur.tilt = (prand(i + 5) - 0.5) * 0.12
    }
  }
  // 段落与强弱编排：段首 / 句子时长 / 歌词字数 → 强弱 weight；近中远分层
  const spans = nodes.map((n, i) => i ? Math.max(n.tMs - nodes[i - 1].tMs, 1) : Math.max(n.tMs, 1))
  const avgSpan = spans.slice(1).reduce((a, b) => a + b, 0) / ((spans.length - 1) || 1) || 1
  nodes.forEach((n, i) => {
    const span = spans[i]
    const isSection = i === 0 || span > avgSpan * 1.4 || span > total * 0.12
    const len = Array.from(n.text.replace(/\s/g, '')).length
    const spanW = Math.min(span / (total * 0.35), 1)
    const lenW = Math.min(len / 6, 1)
    n.weight = Math.min(Math.max(0.42 + (isSection ? 0.26 : 0) + 0.18 * spanW + 0.12 * lenW, 0.35), 1)
    n.layer = n.weight > 0.72 ? 'near' : n.weight > 0.52 ? 'mid' : 'far'
    // 命中时刻由物理模拟回填（渲染脉冲/去抖用）
    n.hitAtMs = null
  })
  return nodes
}

/** 单节点视觉与碰撞共用的几何：横卡 / 竖卡、缩放、宽高。 */
export function nodeGeometry(n, i) {
  if (n.geom) return n.geom
  const isLand = prand(i + 76) > 0.45
  const scale = 0.82 + 0.30 * n.weight
  const cw = (isLand ? 112 + 30 * prand(i + 9) : 62 + 14 * prand(i + 9)) * scale
  const ch = (isLand ? 60 + 22 * prand(i + 3) : 128 + 40 * prand(i + 3)) * scale
  return { isLand, scale, cw, ch }
}
// 布局探针：打印样板 demo 每句的样式、逐字坐标/倾角与回退原因，用于排查排布问题。
// 用法：bun run verify:probe
import { buildRunNodes } from '../../web/src/render/marbleRun.js'
import { DEMO_RHYTHM, DEMO_LINES, DEMO_TOTAL_MS, DEMO_BALL_SIZE, DEMO_GRAVITY, countChars } from './fixtures/demo.mjs'

const dbg = []
const trialLog = []
const nodes = buildRunNodes(DEMO_LINES, DEMO_TOTAL_MS, DEMO_RHYTHM, {
  ballRadius: (DEMO_BALL_SIZE / 2) * 0.62, gravity: DEMO_GRAVITY, debug: dbg, debugAll: false, trialLog,
})
const byLine = {}
nodes.forEach((n) => {
  (byLine[n.line] = byLine[n.line] || []).push(`${n.text}(${n.wx.toFixed(0)},${n.wy.toFixed(0)},${n.tilt.toFixed(2)})`)
})
for (const k in byLine) {
  const st = nodes.find((n) => n.line == k)?._style
  console.log(`L${k} ${st} ${byLine[k].length} ${byLine[k].join(' ')}`)
}
console.log(`字数 ${countChars(DEMO_LINES)} 节点 ${nodes.length} | fallback ${dbg.filter((d) => d.fallback).length} fail ${dbg.filter((d) => d.fail).length} hard ${dbg.filter((d) => d.hard).length}`)
dbg.filter((d) => d.fallback).slice(0, 12).forEach((d) => console.log('  fb', d.text, String(d.why).slice(0, 140)))
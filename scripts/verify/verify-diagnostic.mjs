// E-12 音乐可视化诊断时间线：事件整合 / 缩放 / 局部循环 / 只看问题 / 不虚构 / 门禁串入。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  DIAGNOSTIC_VERSION, DIAGNOSTIC_ZOOMS, buildDiagnosticTimeline,
  zoomWindow, problemTimes, loopRange,
} from '../../web/src/render/diagnosticTimeline.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 版本与缩放档位 ==')
ok(DIAGNOSTIC_VERSION === 1, '诊断时间线版本号')
ok(DIAGNOSTIC_ZOOMS.length >= 3, '整曲 / 近景 / 逐击三档缩放')

console.log('\n== 2. 事件整合不虚构 ==')
const tl = buildDiagnosticTimeline({
  durationSec: 30,
  onsets: [{ t: 1, v: .8 }, { t: 2, v: .5 }],
  structure: [{ startSec: 0, endSec: 5, label: '副歌' }],
  sections: [{ t: 5 }],
  lines: [{ startMs: 1000, text: '你好' }],
  anomalies: [{ key: 'stall', label: '悬空停滞', text: 'x', level: 'warn', at: 3, samples: [{ t: 3 }] }],
  lowConfidence: [{ t: 4, confidence: .2 }],
  snapDrift: [{ t: 6, driftMs: 70 }],
  cameraAnchors: [{ t: 8, label: '推镜' }],
})
ok(tl.events.length >= 9, '整合起音 / 结构 / 分段 / 歌词 / 异常 / 低置信 / 偏差 / 运镜')
ok(tl.events.every((e) => e.t >= 0 && e.t <= 30), '事件落在曲长内')
ok(tl.events.every((e) => ['onset', 'structure', 'section', 'lyric', 'anomaly', 'low-confidence', 'snap-drift', 'camera'].includes(e.kind)), '事件类型合法')
ok(tl.events[0].t <= tl.events[tl.events.length - 1].t, '事件按时间排序')
ok(buildDiagnosticTimeline({ durationSec: 0 }).events.length === 0, '非法时长返回空')

console.log('\n== 3. 缩放窗口 ==')
const zoom = zoomWindow({ durationSec: 30, centerSec: 15, span: .25 })
ok(zoom.startSec >= 0 && zoom.endSec <= 30, '缩放窗口在曲长内')
ok(zoom.endSec - zoom.startSec > 0, '缩放窗口非空')
ok(zoomWindow({ durationSec: 30, centerSec: 100, span: 1 }).endSec === 30, '中心越界收敛到曲长')

console.log('\n== 4. 只看问题的地方 ==')
const problems = problemTimes(tl)
ok(problems.includes(3), '异常时间点被选中')
ok(problems.includes(4), '低置信时间点被选中')
ok(problems.includes(6), '吸附偏差时间点被选中')
ok(!problems.includes(1), '普通起音不被算作问题')

console.log('\n== 5. 局部循环 ==')
const loop = loopRange({ durationSec: 30, startSec: 5, endSec: 10 })
ok(loop.valid && loop.startSec === 5 && loop.endSec === 10, '合法循环区间')
ok(!loopRange({ durationSec: 30, startSec: 10, endSec: 5 }).valid, '终点早于起点拒绝')
ok(loopRange({ durationSec: 30, startSec: 29.9, endSec: 30 }).valid, '极短区间也合法')

console.log('\n== 6. Drop 集成与门禁 ==')
const drop = read('../../web/src/pages/Drop.vue')
ok(drop.includes('buildDiagnosticTimeline'), '纸墙调用诊断时间线')
ok(drop.includes('problemTimes'), '纸墙支持只看问题')
const diagPanel = read('../../web/src/components/drop/DiagnosticTimeline.vue')
ok(diagPanel.includes('data-testid="diagnostic-timeline"'), '诊断时间线可定位（已抽入 DiagnosticTimeline 组件）')
ok(diagPanel.includes('data-testid="diag-problems"'), '只看有问题的地方定位保留')
const module = read('../../web/src/render/diagnosticTimeline.js')
ok(!/Math\.random|Date\.now|performance\.now/.test(module), '诊断模块无随机 / 墙钟')

console.log('\n== 7. 门禁 ==')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:diagnostic'] === 'string', 'package.json 提供 verify:diagnostic')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-diagnostic.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:diagnostic 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:diagnostic 全部通过')

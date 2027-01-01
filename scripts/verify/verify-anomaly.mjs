// E-13 弹珠视觉异常检测：纯函数判据 / 六类覆盖 / 真实样曲与密集长曲校准 / 忽略与报告闭环。
// 不启动浏览器、不依赖 three/WebGL；关卡数据走 public/marble-drop/js/level.js 同一份纯模块。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  ANOMALY_KEYS, ANOMALY_LABELS, ANOMALY_THRESHOLDS, ANOMALY_VERSION,
  checkAnomalies, filterAnomalies,
} from '../../web/src/render/anomalyCheck.js'
import { buildExportReport } from '../../web/src/render/exportReport.js'
import { buildDropData } from '../../web/src/render/mdPlan.js'
import { buildLevel, LEVEL_VERSION } from '../../public/marble-drop/js/level.js'
import { moonlightFixture, scoreFixture, stageFixture } from './ensemble-fixture.mjs'

let pass = 0, fail = 0
const ok = (condition, message, detail = '') => {
  if (condition) { pass++; console.log(`  ✓ ${message}${detail ? ` ${detail}` : ''}`) }
  else { fail++; console.error(`  ✗ ${message}${detail ? ` ${detail}` : ''}`) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const stillCamera = {
  yaw: 0, pitch: 0, pitchSway: 0, roll: 0, punch: 0,
}
const baseLevel = (extra = {}) => ({
  T0: 0,
  T1: 4,
  meta: { camera: stillCamera },
  camAt: () => [0, 0],
  framingAt: () => ({ x: 0, y: 0, distance: 1, punchScale: 1 }),
  balls: [{ id: 0, posAt: () => [0, 0] }],
  hits: [],
  ...extra,
})
const keysOf = (result) => result.issues.map((issue) => issue.key)
const hasKey = (result, key) => keysOf(result).includes(key)

console.log('\n== 1. 版本、术语与纯函数约束 ==')
{
  ok(ANOMALY_VERSION === 1, '检测器版本号', `v${ANOMALY_VERSION}`)
  ok(Object.keys(ANOMALY_LABELS).length === 6, '六类异常均有中文标签')
  ok(ANOMALY_KEYS.stall === 'ball-stall' && ANOMALY_KEYS.overlap === 'ball-overlap', '稳定 key 覆盖停滞与遮挡')
  ok(ANOMALY_THRESHOLDS.stallSec === 1.5 && ANOMALY_THRESHOLDS.sampleHz === 30, '初版停滞窗口 1.5s / 30Hz 采样')
  const source = read('../../web/src/render/anomalyCheck.js')
  ok(!/Math\.random|Date\.now|performance\.now|setTimeout|new Date/.test(source), '检测模块无随机 / 墙钟 / 定时器（确定性纯函数）')
  const a = checkAnomalies(baseLevel())
  const b = checkAnomalies(baseLevel())
  ok(JSON.stringify(a) === JSON.stringify(b), '同一关卡两次检测逐字段一致')
  const empty = checkAnomalies(null)
  ok(empty.ran === false && empty.ok === true && empty.issues.length === 0, '空关卡安全回落为未执行')
}

console.log('\n== 2. 六类异常判据 ==')
{
  const stall = checkAnomalies(baseLevel({ T1: 4 }))
  ok(hasKey(stall, ANOMALY_KEYS.stall), '悬空停滞：静止球超过 1.5s 被检出')
  ok(stall.stats.stallEvents === 1 && stall.stats.samples >= 121, '停滞统计与采样数', `samples=${stall.stats.samples}`)
  ok(stall.issues.find((i) => i.key === ANOMALY_KEYS.stall)?.text.includes('1.5 秒'), '停滞文案说明窗口')

  const shortThreshold = checkAnomalies(baseLevel({ T1: 1 }), { thresholds: { stallSec: 0.5 } })
  ok(hasKey(shortThreshold, ANOMALY_KEYS.stall), '阈值可覆盖（校准入口）')

  const sustained = baseLevel({
    T1: 2.3,
    balls: [{ id: 0, sampleAt: () => ({ x: 0, y: 0, z: 1, phase: 'flight', energy: 0.8 }) }],
    hits: [{ t: 0, x: 0, y: 0, ball: 0 }],
  })
  ok(!hasKey(checkAnomalies(sustained), ANOMALY_KEYS.stall), '主动延音（近期有撞击且 energy>0）不误报停滞')
  const staleSustain = checkAnomalies({
    ...sustained, T1: 4.5,
  })
  ok(hasKey(staleSustain, ANOMALY_KEYS.stall), '超过 2.5s 无新撞击的“假延音”仍检出停滞')

  const overlap = checkAnomalies(baseLevel({
    T1: 2,
    balls: [
      { id: 0, posAt: () => [0, 0] },
      { id: 1, posAt: () => [0, 0] },
    ],
  }))
  ok(hasKey(overlap, ANOMALY_KEYS.overlap), '球体遮挡：两球投影持续重叠 ≥0.4s 被检出')
  ok(overlap.stats.overlapEvents === 1, '遮挡段数统计', `count=${overlap.stats.overlapEvents}`)

  const offscreen = checkAnomalies(baseLevel({
    T1: 2,
    balls: [{ id: 0, posAt: () => [99, 99] }],
    hits: [{ t: 0.5, x: 99, y: 99, ball: 0 }],
  }))
  ok(hasKey(offscreen, ANOMALY_KEYS.offscreen), '镜头丢球：撞击时球体或接触点出画被检出')
  ok(offscreen.stats.offscreenHits === 1, '丢球撞击计数', `hits=${offscreen.stats.offscreenHits}`)

  const crowded = baseLevel({
    T1: 2,
    hits: [0.2, 0.3, 0.4, 0.5, 0.6, 0.7].map((t) => ({ t, x: 0, y: 0, ball: 0 })),
    decals: [{ t: 0.3, tEnd: 1, x: 0, y: 0, hw: 1, text: '歌词', kind: 'lyric' }],
    stickers: [{ x: 0.2, y: 0, r: 0.5 }, { x: -0.2, y: 0.2, r: 0.5 }],
    secs: [{ fxAmt: 1 }],
  })
  ok(hasKey(checkAnomalies(crowded), ANOMALY_KEYS.crowd), '视觉拥挤：机关 / 歌词 / 贴纸 / 氛围短时叠加被检出')

  const camBase = baseLevel({
    T1: 3,
    camAt: (t) => (t < 1.5 ? [0, 0] : [5, 0]),
  })
  delete camBase.framingAt
  const cam = checkAnomalies(camBase)
  ok(hasKey(cam, ANOMALY_KEYS.camera), '镜头突跳：目标位置单帧大位移被检出')
  ok(!hasKey(cam, ANOMALY_KEYS.trajectory), '镜头突跳不误判为弹道异常')

  const dash = checkAnomalies(baseLevel({
    T1: 3,
    balls: [{ id: 0, posAt: (t) => (t < 1.5 ? [0, 0] : [5, 0]) }],
  }))
  ok(dash.issues.find((i) => i.key === ANOMALY_KEYS.trajectory)?.text.includes('短距离冲刺'), '异常弹道：单帧短距离冲刺被检出')

  const turnaround = checkAnomalies(baseLevel({
    T1: 3,
    balls: [{ id: 0, posAt: (t) => (t < 1.5 ? [t * 5, 0] : [15 - t * 5, 0]) }],
  }))
  ok(turnaround.issues.find((i) => i.key === ANOMALY_KEYS.trajectory)?.text.includes('非预期折返'), '异常弹道：无撞击锐角折返被检出')
}

console.log('\n== 3. 忽略与记录 ==')
{
  const raw = checkAnomalies(baseLevel({
    T1: 2,
    balls: [{ id: 0, posAt: () => [0, 0] }, { id: 1, posAt: () => [0, 0] }],
  }))
  const filtered = filterAnomalies(raw, [ANOMALY_KEYS.stall])
  ok(!hasKey(filtered, ANOMALY_KEYS.stall) && hasKey(filtered, ANOMALY_KEYS.overlap), '忽略单项只隐藏指定类别')
  ok(filtered.ignored.some((i) => i.key === ANOMALY_KEYS.stall && i.label === '悬空停滞'), '忽略项保留标签与说明')
  const allIgnored = filterAnomalies(raw, keysOf(raw))
  ok(allIgnored.issues.length === 0 && allIgnored.ok === true && allIgnored.ignored.length === raw.issues.length, '全部忽略后不再有活动提示')
}

console.log('\n== 4. 真实样曲 / 密集曲 / 长曲校准 ==')
{
  const moonOpts = await moonlightFixture()
  const { lv: moon } = await stageFixture(moonOpts, 1, 0)
  const t0 = performance.now()
  const moonResult = checkAnomalies(moon)
  const moonMs = performance.now() - t0
  ok(moonResult.ran && moonResult.ok && moonResult.issues.length === 0, '内置示例曲 0 误报', `issues=${keysOf(moonResult).join(',') || '—'}`)
  ok(moonResult.stats.balls === 2 && moonResult.stats.hits === 52, '示例曲双球 52 撞统计', `${moonResult.stats.balls} 球 / ${moonResult.stats.hits} 撞`)
  ok(moonResult.stats.durationSec > 30 && moonResult.stats.samples > 900, '示例曲 32s 采样完整', `${moonResult.stats.samples} 帧`)
  ok(moonMs < 1000, '示例曲检测耗时受控', `${Math.round(moonMs)}ms`)

  const { lv: dense } = await stageFixture(scoreFixture(), 1, 0)
  const denseResult = checkAnomalies(dense)
  ok(denseResult.ran && denseResult.ok, '密集曲 0 误报', `issues=${keysOf(denseResult).join(',') || '—'}`)
  ok(denseResult.stats.balls === 2 && denseResult.stats.hits === 31, '密集曲双球 31 撞统计')

  const beats = 312, durMs = 180000
  const lines = ['眼泪说再见想念你', '春天花开蝴蝶飞舞', '城市街头霓虹地铁', '梦想宇宙星空翅膀']
  const rhythm = { beats: Array.from({ length: beats }, (_, i) => Math.round(600 + i * (durMs / beats))), fast: [] }
  const lyrics = lines.map((text, i) => ({ startMs: Math.round((durMs / lines.length) * i), text }))
  const longData = buildDropData({ title: '长曲校准', lines: lyrics, rhythm, durationMs: durMs, seed: 3, split: 'count', balls: 1 })
  const longLv = await buildLevel(longData.plan, longData.beats, null, longData.lyrics, null)
  const longT0 = performance.now()
  const longResult = checkAnomalies(longLv)
  const longMs = performance.now() - longT0
  ok(longResult.ran && longResult.ok, '312 拍 / 183.8s 长曲 0 误报', `issues=${keysOf(longResult).join(',') || '—'}`)
  ok(longResult.stats.samples > 5000 && longResult.stats.hits === 311, '长曲采样与撞击统计', `${longResult.stats.samples} 帧 / ${longResult.stats.hits} 撞`)
  ok(longMs < 1000, '长曲检测耗时不拖慢建台', `${Math.round(longMs)}ms`)
}

console.log('\n== 5. 自检报告接入 ==')
{
  const anomaly = checkAnomalies(baseLevel({ T1: 4 }))
  const rep = buildExportReport({
    precheck: { ran: true, frames: 7, blank: 0, loopDiff: 3 },
    postCheck: { ran: true, ms: 10, stats: { frames: 120, expectedFrames: 120, durationSec: 4, fpsDetected: 30 } },
    anomaly,
  })
  ok(rep.json.anomaly?.ran === true, '报告 JSON 写入视觉异常块')
  ok(rep.json.anomaly.issues[0]?.key === ANOMALY_KEYS.stall, '报告保留异常类别')
  ok(rep.json.anomaly.stats?.stallEvents === 1, '报告保留异常统计')
  ok(rep.issues.some((i) => i.key === 'anomaly-ball-stall' && i.level === 'warn'), '异常提示并入报告结论')
  ok(rep.verdict === 'warn', '异常提示影响自检核对结论')
  ok(rep.markdown.includes('## 视觉异常提示') && rep.markdown.includes('不阻断导出'), 'Markdown 有视觉异常表并标明不阻断导出')
  ok(!/NaN|undefined|Infinity/.test(rep.markdown), '异常报告无 NaN / undefined')

  const ignored = filterAnomalies(anomaly, [ANOMALY_KEYS.stall])
  const clean = buildExportReport({
    precheck: { ran: true, frames: 7, blank: 0 },
    postCheck: { ran: true, stats: { frames: 120, expectedFrames: 120 } },
    anomaly: ignored,
  })
  ok(clean.verdict === 'ok' && clean.issues.some((i) => i.key === 'anomaly-ignored'), '忽略项不判红但写入报告')
  ok(clean.markdown.includes('已忽略') && clean.markdown.includes('悬空停滞'), 'Markdown 记录忽略类别')

  const skipped = buildExportReport({ precheck: { ran: true, frames: 7, blank: 0 } })
  ok(skipped.json.anomaly.ran === false && skipped.issues.some((i) => i.key === 'anomaly-skipped' && i.level === 'info'), '未执行检测只记 info，不误判失败')
  ok(skipped.verdict === 'ok', '未执行检测不判红')
}

console.log('\n== 6. 纸墙预检链路与门禁注册 ==')
{
  const drop = read('../../web/src/pages/Drop.vue')
  const precheckCard = read('../../web/src/components/drop/PrecheckCard.vue')
  const marble = read('../../web/src/render/marbleDrop.js')
  const report = read('../../web/src/render/exportReport.js')
  const sw = read('../../public/sw.js')
  ok(drop.includes("from '../render/anomalyCheck.js'") && drop.includes('checkAnomalies(lv)'), 'Drop 引入并调用异常检测')
  ok(drop.includes('stage?.getLevel?.()') && marble.includes('getLevel()') && marble.includes('__debugLevel'), '只读关卡从同源 iframe 获取')
  ok(drop.includes('precheck.anomaly = runStageAnomaly()') && drop.includes('precheck.ok = !items.some((i) => i.blank)'), '异常检测进预检且不参与空白帧阻断')
  ok(precheckCard.includes('data-testid="anomaly-panel"') && precheckCard.includes("emit('ignore', issue.key)") && precheckCard.includes("emit('restore', item.key)"), '预检卡展示异常并支持忽略 / 恢复')
  ok(drop.includes('filterAnomalies(anomaly, anomalyIgnored.value)') && drop.includes('anomaly: anomalyInfo') && drop.includes('makeExportReport({'), '导出报告按当前忽略项过滤并写入')
  ok(report.includes('anomaly-skipped') && report.includes('## 视觉异常提示'), '报告模块保留异常提示与未执行口径')
  ok(precheckCard.includes('视觉异常检测未执行（不影响导出）'), '预检卡写明未执行不影响导出')
  ok(LEVEL_VERSION === 13, '碰撞目标原版风味定稿，LEVEL_VERSION 升到 13')
  ok(sw.includes("CACHE_VERSION = 'md-v40'"), 'SW 缓存版本随原版风味定稿升到 md-v40')
  const pkg = JSON.parse(read('../../package.json'))
  ok(pkg.scripts['verify:anomaly'] === 'bun scripts/verify/verify-anomaly.mjs', 'package.json 注册 verify:anomaly')
  ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-anomaly.mjs'), 'verify:all 串入异常门禁')
}

console.log(`\nverify:anomaly ${fail ? `失败 ${fail} 项` : `全部通过（${pass} 项）`}`)
if (fail) process.exit(1)

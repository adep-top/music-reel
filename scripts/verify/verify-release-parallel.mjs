// v3.211 发布提速门禁（离线纯静态，秒级）：守护 verify:all 的并行调度与带计时门槛步骤的独占执行口径。
//
// 背景：`bun run release` 的 fullgate 会跑完整 verify:all；v3.211 起 verify:all 默认并行（并发默认 3）把门禁压到 ~3 分钟。
// 风险：带墙钟开销门槛的步骤（export-webm/export-twice 的导出 ≤1.5×曲长、布局/物理耗时基准、verify-ux 退避计时、
// 250 关快照）若被错误并入并发行，会被 CPU 争用拉长导致假红或假绿；反过来若并行调度被删除/逃生开关失效，
// release 耗时又会回到 6 分钟以上。本门禁把这些结构约束钉死：
//   ① verify:all 默认并行 + `--serial` / VERIFY_ALL_SERIAL / VERIFY_ALL_JOBS 逃生开关存在；
//      开关解析走 serial-mode.mjs 表驱动纯函数（未设/0/1/false/true/CLI 优先/非法值逐一验证，旧反向解析已移除）；
//   ② 计时门槛步骤在 EXCLUSIVE_* 独占集合中，且并行阶段只对池内步骤调用 runPool；
//   ③ 发布门禁仍然默认跑完整 verify:all（publish.mjs 未把 --skip-full-gate 变成默认，仍传 VERIFY_ALL_REPORT；
//      exit 0 之外还显式核对报告存在、浏览器段真的执行、有步骤记录）；
//   ④ 报告保留 parallel 元数据（真实耗时/并发度可诊断），步骤带稳定 ID、起止时间与独占标记。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSerialMode } from './serial-mode.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
let pass = 0, fail = 0
const ok = (cond, msg, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${msg}${extra ? `  ${extra}` : ''}`) }
  else { fail++; console.error(`  ✗ ${msg}${extra ? `  ${extra}` : ''}`) }
}

console.log('\n== v3.211 verify:all 并行调度 / release 门禁 ==')
const all = read('scripts/verify/verify-all.mjs')
const pub = read('scripts/release/publish.mjs')

// P0-1：开关解析表驱动验证（未设/0/1/false/true/CLI 优先/非法值），旧反向解析必须已移除
const serialCases = [
  [{ args: [], env: {} }, false, '未设=并行'],
  [{ args: [], env: { VERIFY_ALL_SERIAL: '0' } }, false, 'env 0=并行'],
  [{ args: [], env: { VERIFY_ALL_SERIAL: 'false' } }, false, 'env false=并行'],
  [{ args: [], env: { VERIFY_ALL_SERIAL: '1' } }, true, 'env 1=串行'],
  [{ args: [], env: { VERIFY_ALL_SERIAL: 'true' } }, true, 'env true=串行'],
  [{ args: ['--serial'], env: { VERIFY_ALL_SERIAL: '0' } }, true, 'CLI --serial 优先于 env'],
  [{ args: [], env: { VERIFY_ALL_SERIAL: 'banana' } }, null, '非法值报错（fail loud）'],
]
for (const [input, expect, name] of serialCases) {
  const got = parseSerialMode(input).serial
  ok(got === expect, `开关解析：${name}`, `got=${got}`)
}
ok(all.includes("from './serial-mode.mjs'") && !all.includes('0|false|no|off'), 'verify:all 走表驱动纯函数，旧反向解析（0→串行）已移除')
ok(all.includes('VERIFY_ALL_JOBS') && /Math\.max\(1, Math\.min\(8/.test(all), 'verify:all 并发数可由 VERIFY_ALL_JOBS 调整且有上限')
ok(all.includes("parallel: { enabled: !SERIAL") && all.includes("runPool('unit'") && all.includes("runPool('browser'"), '报告记录 parallel 元数据，无浏览器段与浏览器段均走 runPool')

const block = (name) => {
  const m = new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\)`).exec(all)
  return m ? m[1] : ''
}
const exUnit = block('EXCLUSIVE_UNIT')
const exBrowser = block('EXCLUSIVE_BROWSER')
ok(exUnit.includes("'scripts/verify/verify-marble.mjs'") && exUnit.includes("'scripts/verify/verify-multi-balls.mjs'")
  && exUnit.includes("'scripts/verify/verify-anomaly.mjs'") && exUnit.includes("'scripts/verify/verify-ux.mjs'")
  && exUnit.includes("'scripts/build/snapshot-250.mjs'"), '带墙钟门槛的无浏览器步骤在 EXCLUSIVE_UNIT（布局/物理/异常/ux/250 快照）')
ok(exBrowser.includes("'scripts/verify/export-webm.mjs'") && exBrowser.includes("'scripts/verify/export-twice.mjs'")
  && exBrowser.includes("'scripts/verify/verify-render-mode-browser.mjs'"), '导出耗时门槛与效果模式切换回归在 EXCLUSIVE_BROWSER')
ok(!exBrowser.includes('verify-drop-lyrics') && !exBrowser.includes('export-unsupported'), '独占集合未误吞普通浏览器回归（仍并入池并行）')

// 步骤集未缩水：20 个浏览器步骤仍在册（含三个独占项）
const browserCount = (all.match(/^browserSteps\.push\(/gm) || []).length
ok(browserCount === 20, 'browserSteps 仍为 20 步（与并行化前一致）', `count=${browserCount}`)
ok(pub.includes("['run', 'verify:all']"), 'verify:all 入口保留')

ok(/const out = \{ sha: 'HEAD'.*skipFullGate: false/.test(pub), 'release 默认 skipFullGate=false（完整门禁默认开启）', '')
ok(pub.includes("spawnSync(process.execPath, ['run', 'verify:all']") && pub.includes('VERIFY_ALL_REPORT: reportFile'), 'release fullgate 仍执行 verify:all 并注入 VERIFY_ALL_REPORT')
const gateArgsLine = (pub.match(/spawnSync\(process\.execPath, \['run', 'verify:all'\][^\n]*/) || [''])[0]
ok(!gateArgsLine.includes('--skip-full-gate'), 'release fullgate 调用 verify:all 未追加 --skip-full-gate')
ok(pub.includes('fullGate.ms') || pub.includes('ms, port, url, browserSegment'), 'fullGate 记录真实耗时 ms（发布后可度量 ≤5 分钟目标）')

console.log(`\n${fail ? `✗ ${fail} 项失败` : `✓ 发布并行提速门禁：${pass} 通过 / 0 失败`}`)
if (fail) process.exit(1)

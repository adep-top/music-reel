// 线上巡检入口（把人工评审判定变成常驻回归）：
//   bun run patrol:prod                 # 全量：functional + capture + prod-e2e --case=export
//   bun run patrol:prod -- --quick      # 快速：functional + capture + prod-e2e 建台观测判定（stage 子段）
// 用法：bun scripts/review/patrol.mjs [--quick] [--base=https://music-reel.adep.top] [--out=output/patrol/<时间戳>] [--tag=patrol] [--throttle=<kbps>]
// 规则：三步脚本都带 --cleanup（走查结束按访客 id 经 API 删除其作品/歌曲，R6-02 同步清存储对象与 uploads 行）；
//       任一子步骤非零退出、或报告 errors 非空 / overflow 非空 / functional 有 FAIL / prod-e2e ok!==true → 本脚本非零退出。
// v3.58 起 prod-e2e 也在 quick 档跑：editor-ready 阶段采集 ≥3 次 stage 子段样本，中位对基线出
//       「stage 子段：正常 / 退化（哪一段）/ 环境」判定，写进 patrol-summary 的 stageVerdict/stageSegments/stageSamples。
// v3.61 起：跑 functional 之前先做关键资源速率探测（three.module.min.js + 首屏 index-*.js）；
//       单资源 >8s 视为环境受限（envLimited:true，逐资源 bytes/s 写进 summary），step 标 skipped-by-env（完全没跑）；
//       以 0 退出且不记 PASS；带宽正常但真失败仍非零退出。--throttle=<kbps> 供本地复现弱网（CDP emulateNetworkConditions）。
// 报告输出到 output/patrol/<时间戳>/（不入库）：各步 *.log + 原始报告 json + patrol-summary.json。
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchBrowser } from '../verify/browser.mjs'
import { probeResources } from './nav.mjs'

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/)
    return m ? [m[1], m[2] ?? '1'] : [a, '1']
  })
)
const ROOT = resolve(import.meta.dir, '../..')
const BASE = (args.base || 'https://music-reel.adep.top').replace(/\/$/, '')
const QUICK = !!args.quick || args.quick === '1'
const TAG = args.tag || 'patrol'
const THROTTLE_KBPS = args.throttle ? Number(args.throttle) : null
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-')
const OUT = resolve(args.out || join(ROOT, 'output/patrol', stamp))
mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const summary = { base: BASE, quick: QUICK, out: OUT, startedAt: new Date().toISOString(), steps: [], reports: {}, envLimited: false, envProbe: null }

function runStep(name, script, extra, timeoutMs) {
  const t0 = Date.now()
  console.log(`\n[patrol] ▶ ${name}: ${script} ${extra.join(' ')}`)
  const r = spawnSync(process.execPath, [join(ROOT, script), ...extra], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 128 * 1024 * 1024,
    env: { ...process.env },
  })
  const sec = +((Date.now() - t0) / 1000).toFixed(1)
  const stdout = r.stdout || ''
  const stderr = r.stderr || ''
  writeFileSync(join(OUT, `${name}.log`), stdout + (stderr ? `\n--- stderr ---\n${stderr}` : ''))
  const tail = (stdout.trim().split('\n').slice(-3).join('\n') + (stderr.trim() ? '\n' + stderr.trim().split('\n').slice(-3).join('\n') : '')).slice(0, 900)
  console.log(`[patrol] ${r.status === 0 ? 'exit 0' : `exit ${r.status ?? 'null'}${r.signal ? ' signal ' + r.signal : ''}${r.error ? ' error ' + r.error.message : ''}`} · ${sec}s`)
  if (tail) console.log(tail.split('\n').map((l) => '  ' + l.slice(0, 300)).join('\n'))
  const step = { name, script, args: extra, exitCode: r.status, signal: r.signal || null, error: r.error ? String(r.error.message || r.error) : null, sec }
  summary.steps.push(step)
  return step
}

function skipStep(name, status, reason) {
  const step = { name, status, exitCode: null, sec: 0, ok: false, skipped: true, reason, errors: [] }
  summary.steps.push(step)
  summary.reports[name] = { skipped: true, status, reason }
  console.log(`[patrol] ${name} → ${status}：${reason}`)
  return step
}

function readJson(file) {
  try { return JSON.parse(readFileSync(join(OUT, file), 'utf8')) } catch { return null }
}

// 0a) 线上身份标记校验（P2-50）：纯 HTTP 只读，不依赖浏览器/带宽探测；envLimited 提前退出前先跑。
//     下载失败脚本记 unknown 退出 0；硬红（标记缺失/版本不符/缓存头不符）退出 1。
{
  const step = runStep('prod-markers', 'scripts/verify/verify-prod-markers.mjs', [`--base=${BASE}`], 5 * 60 * 1000)
  step.ok = step.exitCode === 0
  summary.reports.prodMarkers = { exitCode: step.exitCode, sec: step.sec }
}

// 0b) P2-51 lite 最小判活：纯 HTTP、无浏览器，受限/正常两档都跑。
//     lite 是显式判活档：任何一项拿不到确定结论都 exit 1；lite 硬红同样让巡检非零（即使 full 全 skipped）。
{
  const step = runStep('lite', 'scripts/review/patrol-lite.mjs', [`--base=${BASE}`, `--out=${join(OUT, 'lite')}`], 5 * 60 * 1000)
  const liteRep = readJson(join('lite', 'lite-report.json'))
  step.ok = step.exitCode === 0
  summary.reports.lite = {
    exitCode: step.exitCode, ok: step.ok, totalBytes: liteRep?.totalBytes ?? null, budget: liteRep?.budget ?? null,
    markers: liteRep?.markers?.length ?? null, headers: liteRep?.headers?.length ?? null, errors: liteRep?.errors ?? [],
    residue: liteRep?.residue ?? null,
  }
  summary.liteVerdict = step.ok ? 'pass' : 'fail'
}

// 0) 关键资源速率前置探测（v3.61）：环境受限直接出受限结论、0 退出，不把限速噪声跑成代码红。
//    探测本身失败（导航超时 / 浏览器异常）按受限处理：不能在没证明健康时放行真红判定（nav.mjs 同口径）。
{
  let probe = null
  try {
    const browser = await launchBrowser()
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
    const page = await ctx.newPage()
    probe = await probeResources(page, BASE, { throttleKbps: THROTTLE_KBPS })
    await browser.close()
  } catch (e) {
    summary.envProbe = { line: `资源探测异常：${e?.message || e}`, resources: [] }
    summary.envLimited = true
    console.log(`[patrol] 环境探测异常，按受限处理：${e?.message || e}`)
  }
  if (probe) {
    summary.envProbe = { thresholdSec: probe.thresholdSec, line: probe.line, resources: probe.resources, throttleKbps: THROTTLE_KBPS }
    summary.envLimited = probe.limited
    console.log(`[patrol] 环境探测：${probe.line}`)
    for (const r of probe.resources) {
      console.log(`  · ${r.name}: ${r.bytes ?? '?'}B · ${r.durationSec ?? '?'}s · ${r.bytesPerSec != null ? Math.round(r.bytesPerSec / 1024) + ' KB/s' : '未取到'}${r.error ? ' · ' + r.error : ''}`)
    }
  }
}

// 环境受限：跳过/降级各 step，0 退出，不记 PASS。
if (summary.envLimited) {
  skipStep('functional', 'skipped-by-env', summary.envProbe.line)
  skipStep('capture', 'skipped-by-env', summary.envProbe.line)
  skipStep('prod-e2e-export', 'skipped-by-env', summary.envProbe.line)
  summary.finishedAt = new Date().toISOString()
  summary.totalSec = +((new Date(summary.finishedAt) - new Date(summary.startedAt)) / 1000).toFixed(1)
  writeFileSync(join(OUT, 'patrol-summary.json'), JSON.stringify(summary, null, 2))
  const hardFail = summary.steps.some((s) => s.ok === false && !s.skipped)
  // 受限档两行判定：lite 判活结果独立报出；full 三个 step 记 skipped-by-env，受限档不记 PASS（H20 语义不变）。
  console.log(`\n[patrol] lite: ${summary.liteVerdict}（bytes=${summary.reports.lite.totalBytes ?? '?'} / 预算 ${summary.reports.lite.budget ?? '?'}）`)
  console.log(`[patrol] full: skipped-by-env（${summary.envProbe.line}）`)
  console.log(`[patrol] 环境受限：非代码失败，受限档不记 PASS；lite 硬红仍非零退出 · 总耗时 ${summary.totalSec}s · 报告 ${join(OUT, 'patrol-summary.json')}`)
  process.exit(hardFail ? 1 : 0)
}

// 1) functional（prod）
{
  const step = runStep('functional', 'scripts/review/functional.mjs', [`--base=${BASE}`, `--out=${OUT}`, `--tag=${TAG}`, '--cleanup'], 20 * 60 * 1000)
  const rep = readJson(`${TAG}-functional.json`)
  const results = rep?.results || []
  const pass = results.filter((r) => r.ok).length
  const fail = results.length - pass
  step.pass = pass
  step.fail = fail
  step.errors = rep?.errors || []
  step.cleanup = rep?.cleanup || null
  step.ok = step.exitCode === 0 && !!rep && fail === 0 && step.errors.length === 0
  summary.reports.functional = { results: { pass, fail, failed: results.filter((r) => !r.ok).map((r) => r.name) }, errors: step.errors, transient: rep?.transient || [], cleanup: step.cleanup }
  console.log(`[patrol] functional: ${pass} PASS / ${fail} FAIL · errors ${step.errors.length} · cleanup ${JSON.stringify(step.cleanup)} → ${step.ok ? 'OK' : 'FAIL'}`)
  await sleep(1500)
}

// 2) capture（prod）
{
  const step = runStep('capture', 'scripts/review/capture.mjs', [`--base=${BASE}`, `--out=${OUT}`, `--tag=${TAG}`, '--cleanup'], 15 * 60 * 1000)
  const rep = readJson(`${TAG}-report.json`)
  step.shots = rep?.shots?.length || 0
  step.errors = rep?.errors || []
  step.overflow = rep?.overflow || []
  step.cleanup = rep?.cleanup || null
  step.ok = step.exitCode === 0 && !!rep && step.errors.length === 0 && step.overflow.length === 0
  summary.reports.capture = { shots: step.shots, errors: step.errors, overflow: step.overflow, transient: rep?.transient || [], cleanup: step.cleanup }
  console.log(`[patrol] capture: ${step.shots} shots · errors ${step.errors.length} · overflow ${step.overflow.length} · cleanup ${JSON.stringify(step.cleanup)} → ${step.ok ? 'OK' : 'FAIL'}`)
  await sleep(1500)
}

// 3) prod-e2e --case=export（prod；quick 与 full 都跑，stage 子段判定进 summary）
{
  const step = runStep('prod-e2e-export', 'scripts/review/prod-e2e.mjs', [`--base=${BASE}`, '--case=export', `--out=${OUT}`, `--tag=${TAG}`, '--cleanup'], 20 * 60 * 1000)
  const rep = readJson(`${TAG}-e2e-export-report.json`)
  const m = rep?.measurements || {}
  step.ok = step.exitCode === 0 && !!rep && rep.ok === true && (rep.errors || []).length === 0
  step.errors = rep?.errors || []
  step.cleanup = rep?.cleanup || null
  step.metrics = {
    exportSec: m.exportSec ?? null,
    renderSec: m.exportPhases?.renderSec ?? null,
    uploadSec: m.exportPhases?.uploadSec ?? null,
    uploadMode: m.videoRecord?.uploadMode ?? null,
    hoverReadySec: m.galleryPlay?.hoverReadySec ?? null,
    downloadSec: m.galleryDownload?.sec ?? null,
    sizeMB: m.exportFile?.sizeMB ?? null,
    audioReqsOnOpen: m.galleryLazy?.audioReqsOnOpen ?? null,
    // v3.58 建台观测判定：levelBuild 变慢＝真回归；iframeBoot/glInit 抬升＝环境不报警
    stageVerdict: m.editorReady?.stageVerdict || null,
    stageSegments: m.editorReady?.timing?.stage || null,
    stageSamples: m.editorReady?.stageSamples || null,
  }
  summary.reports.prodE2eExport = { ...step.metrics, errors: step.errors, cleanup: step.cleanup }
  const stageLine = step.metrics.stageVerdict?.line || ''
  console.log(`[patrol] prod-e2e export: ok=${rep?.ok} export ${step.metrics.exportSec}s（upload ${step.metrics.uploadSec}s / ${step.metrics.uploadMode}）· hover ${step.metrics.hoverReadySec}s · download ${step.metrics.downloadSec}s · ${stageLine} · errors ${step.errors.length} · cleanup ${JSON.stringify(step.cleanup)} → ${step.ok ? 'OK' : 'FAIL'}`)
}

summary.finishedAt = new Date().toISOString()
summary.totalSec = +((new Date(summary.finishedAt) - new Date(summary.startedAt)) / 1000).toFixed(1)
summary.ok = summary.steps.every((s) => s.ok)
summary.steps = summary.steps.map((s) => ({ name: s.name, status: s.status || (s.ok ? 'ok' : 'failed'), ok: s.ok, exitCode: s.exitCode, sec: s.sec, ...(s.pass !== undefined ? { pass: s.pass, fail: s.fail } : {}), ...(s.shots !== undefined ? { shots: s.shots } : {}), ...(s.metrics ? { metrics: s.metrics } : {}), ...(s.cleanup ? { cleanup: s.cleanup } : {}), errors: s.errors || [] }))
writeFileSync(join(OUT, 'patrol-summary.json'), JSON.stringify(summary, null, 2))
console.log(`\n[patrol] ${summary.ok ? '✓ 巡检通过' : '✗ 巡检失败'} · ${summary.quick ? 'quick' : 'full'} · 总耗时 ${summary.totalSec}s · 报告 ${join(OUT, 'patrol-summary.json')}`)
process.exit(summary.ok ? 0 : 1)

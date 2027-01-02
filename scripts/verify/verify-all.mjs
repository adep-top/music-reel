// T9 一键验收：先跑无浏览器门槛（布局/物理/时序、无 TTS 念白、自动歌词、真实歌曲节拍、构建），
// dev server 在线时再追加浏览器抽帧与端到端导出；离线 CI 用 --fast 或 --no-browser 跳过浏览器段。
// 250 关排布快照的基线 output/bench/snapshot-baseline.json 在 output/ 下不入库：基线缺失时自动跳过
// （CI/新克隆不再 6 分钟白跑后必红），本地有基线照旧强制跑；--with-snapshot 可强制跑。
// v3.211（发布提速）：默认并行调度——无浏览器段里带实际耗时门槛的步骤（布局/物理基准、verify-ux、
// 250 关快照）与浏览器段里带导出时长门槛的步骤（export-webm / export-twice）和效果模式切换回归保持独占串行，
// 其余步骤用固定并发（默认 3）执行；步骤集合与失败判定与串行完全一致（不放宽任何门槛）。
// --serial（或 env VERIFY_ALL_SERIAL=1/true/yes/on）退回原来的逐步串行；VERIFY_ALL_SERIAL=0/false/no/off 或不设 = 并行（默认）；
// 非法取值直接 exit 2（解析口径见 serial-mode.mjs）。VERIFY_ALL_JOBS 可调并发数（1–8）。
// 增量续跑（本地迭代提速）：--resume=<上轮 VERIFY_ALL_REPORT 路径> 跳过上轮全绿的步骤（浏览器段要求上轮 browserSegment=run）；
// --only=<脚本名,...> 只跑指定步骤；--force 忽略续跑。发布门禁仍跑全量，续跑仅用于本地快速迭代。
// 用法：bun run verify:all [-- --fast | --no-browser | --with-snapshot | --serial | --resume=<file> | --only=<ids> | --force]
import { spawnSync, spawn } from 'node:child_process'
import { existsSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSerialMode } from './serial-mode.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const noBrowser = args.includes('--no-browser') || args.includes('--fast')
const DEV_URL = process.env.DEV_URL || 'http://127.0.0.1:5173'
// 审计 P0-1：开关解析走表驱动纯函数；非法取值显式报错退出，不静默当某一态。
const mode = parseSerialMode({ args, env: process.env })
if (mode.serial === null) {
  console.error(`\n✗ ${mode.error}`)
  process.exit(2)
}
const SERIAL = mode.serial
const JOBS = Math.max(1, Math.min(8, Number(process.env.VERIFY_ALL_JOBS || 3) || 3))

// 增量续跑：--resume=<报告> 跳过上轮全绿步骤；--only=<脚本名,...> 只跑指定步骤；--force 忽略续跑。
const argOf = (prefix) => { const a = args.find((x) => x.startsWith(prefix)); return a ? a.slice(prefix.length) : '' }
const RESUME_FILE = argOf('--resume=') || process.env.VERIFY_ALL_RESUME || ''
const FORCE = args.includes('--force') || process.env.VERIFY_ALL_FORCE === '1'
const ONLY_IDS = new Set((argOf('--only=') || process.env.VERIFY_ALL_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean))
const greenIds = new Set()
if (RESUME_FILE) {
  if (!existsSync(RESUME_FILE)) {
    console.error(`\n✗ --resume 报告不存在：${RESUME_FILE}（先跑一轮带 VERIFY_ALL_REPORT 的全量，或去掉 --resume）`)
    process.exit(2)
  }
  try {
    const prev = JSON.parse(readFileSync(RESUME_FILE, 'utf8'))
    const browserWasRun = prev.browserSegment === 'run'
    for (const st of prev.steps || []) {
      if (st.ok && st.id && !st.skipped && (!st.browser || browserWasRun)) greenIds.add(st.id)
    }
    console.log(`\n（增量续跑：上轮报告 ${RESUME_FILE.split('/').pop()} 全绿 ${greenIds.size} 步将跳过${FORCE ? '（--force 已忽略）' : ''}${ONLY_IDS.size ? `；--only 限定 ${ONLY_IDS.size} 步` : ''}）`)
  } catch {
    console.error(`\n✗ --resume 报告解析失败，按全量跑`)
  }
}
// 步骤是否被跳过（only-filter / resume-green）：被跳过的步骤记 skipped，不参与失败判定
const shouldSkip = (label, argv) => {
  const id = stepId(label, argv)
  if (ONLY_IDS.size && !ONLY_IDS.has(id)) return 'only-filter'
  if (!FORCE && greenIds.has(id)) return 'resume-green'
  return ''
}

// 可选机器可读报告（发布门禁 P1-6 用）：VERIFY_ALL_REPORT=<path> 时把每步真实耗时/结果落 JSON，
// 未设置时行为与之前完全一致（不写盘、不新增输出）。
const REPORT_FILE = process.env.VERIFY_ALL_REPORT || ''
const report = {
  startedAt: new Date().toISOString(), devUrl: DEV_URL, browserSegment: 'pending',
  parallel: { enabled: !SERIAL, jobs: SERIAL ? 1 : JOBS, phases: [] },
  steps: [], exitCode: null,
}
function writeReport() {
  try {
    if (REPORT_FILE) {
      mkdirSync(dirname(REPORT_FILE), { recursive: true })
      writeFileSync(REPORT_FILE, JSON.stringify(report, null, 2))
    }
    // 续跑基线（--resume 免记路径）：无论是否显式指定报告路径都留一份，VERIFY_ALL_RESUME=<此文件> 即增量续跑。
    const lastPath = join(ROOT, '.adep/verify-last.json')
    mkdirSync(dirname(lastPath), { recursive: true })
    writeFileSync(lastPath, JSON.stringify(report, null, 2))
  } catch { /* 报告落盘失败不影响门禁判定 */ }
}
function finish(code) {
  report.exitCode = code
  writeReport()
  process.exit(code)
}

// 步骤稳定 ID：取脚本名（无 argv 时用标签），供报告按 ID 聚合与跨轮对比。
const stepId = (label, argv) => (Array.isArray(argv) && argv[0] ? String(argv[0]).split('/').pop() : label)

function run(label, cmd, argv, optional = false, browser = false, exclusive = false, env = null) {
  const skip = shouldSkip(label, argv)
  if (skip) { skipStep(label, argv, exclusive, skip); return { code: 0, optional: true } }
  process.stdout.write(`\n━━━ ${label} ━━━\n`)
  const t0 = Date.now()
  const r = spawnSync(cmd, argv, { stdio: 'inherit', env: env || process.env })
  const code = r.status ?? 1
  const ms = Date.now() - t0
  report.steps.push({ id: stepId(label, argv), label, cmd, argv, optional, browser, exclusive, startedAt: new Date(t0).toISOString(), ms, ok: code === 0 })
  if (code !== 0 && !optional) {
    console.error(`\n✗ ${label} 失败（exit ${code}）`)
    finish(code)
  }
  return code === 0
}

// 带墙钟门槛的步骤必须独占运行（不能被并行 CPU 争用拉长导致假红）：
// - 无浏览器段：布局/物理耗时基准、异常检测耗时、verify-ux 退避计时、250 关快照；
// - 浏览器段：导出时长门槛（export-twice 首轮 ≤1.5×曲长，P0-2 起 export-webm 并入本入口）与效果模式切换（并发下曾见一次 waitMode 超时）。
const EXCLUSIVE_UNIT = new Set([
  'scripts/verify/verify-marble.mjs',
  'scripts/verify/verify-multi-balls.mjs',
  'scripts/verify/verify-anomaly.mjs',
  'scripts/verify/verify-ux.mjs',
  'scripts/build/snapshot-250.mjs',
])
const EXCLUSIVE_BROWSER = new Set([
  // P0-2（审计）：首轮默认 WebM 与同页 MP4 合并为本单入口；原单跑脚本保留为 verify:export CLI，不再进总门禁。
  'scripts/verify/export-twice.mjs',
  'scripts/verify/verify-render-mode-browser.mjs',
])

function runCaptured(label, cmd, argv, optional, browser, exclusive, env = null) {
  const skip = shouldSkip(label, argv)
  if (skip) { skipStep(label, argv, exclusive, skip); return Promise.resolve({ code: 0, optional: true }) }
  return new Promise((res) => {
    const t0 = Date.now()
    const startedAt = new Date(t0).toISOString()
    const chunks = []
    let spawnErr = null
    const child = spawn(cmd, argv, { env: env || process.env })
    child.stdout.on('data', (d) => chunks.push(d))
    child.stderr.on('data', (d) => chunks.push(d))
    child.on('error', (e) => { spawnErr = e })
    child.on('close', (code) => {
      const exit = spawnErr ? 1 : (code ?? 1)
      const ms = Date.now() - t0
      process.stdout.write(`\n━━━ ${label} ━━━\n`)
      const body = Buffer.concat(chunks).toString('utf8')
      if (body) process.stdout.write(body.endsWith('\n') ? body : body + '\n')
      if (spawnErr) process.stdout.write(`spawn error: ${spawnErr.message}\n`)
      if (exit !== 0 && !optional) console.error(`\n✗ ${label} 失败（exit ${exit}）`)
      report.steps.push({ id: stepId(label, argv), label, cmd, argv, optional, browser, exclusive, startedAt, ms, ok: exit === 0 })
      res({ code: exit, optional })
    })
  })
}

async function runPool(phaseName, items) {
  if (!items.length) return 0
  const t0 = Date.now()
  const phase = { name: phaseName, jobs: JOBS, steps: items.length, startedAt: new Date(t0).toISOString(), ms: 0, busyMs: 0, code: 0 }
  report.parallel.phases.push(phase)
  let next = 0
  let active = 0
  let failedCode = 0
  let busyMs = 0
  await new Promise((resolveDone) => {
    const launch = () => {
      if (failedCode) { if (active === 0) resolveDone(); return }
      while (active < JOBS && next < items.length) {
        const [label, cmd, argv, optional = false, browser = false, exclusive = false] = items[next++]
        active++
        const s = Date.now()
        runCaptured(label, cmd, argv, optional, browser).then(({ code, optional: opt }) => {
          active--
          busyMs += Date.now() - s
          if (code !== 0 && !opt && !failedCode) failedCode = code
          launch()
        })
      }
      if (next >= items.length && active === 0) resolveDone()
    }
    launch()
  })
  phase.ms = Date.now() - t0
  phase.busyMs = busyMs
  phase.code = failedCode
  return failedCode
}

async function devUp() {
  try {
    const res = await fetch(DEV_URL + '/', { signal: AbortSignal.timeout(2500) })
    return res.ok
  } catch { return false }
}

// 跳过提示（缺基线 / only-filter / resume-green）：按步骤顺序打印，不当作失败、不占退出码
function skipStep(label, argv, exclusive = false, reason = 'missing-baseline') {
  process.stdout.write(`\n━━━ ${label} ━━━\n[${reason}] ${argv[0] || label}\n`)
  report.steps.push({ id: stepId(label, argv), label, cmd: null, argv, optional: true, browser: false, exclusive, startedAt: new Date().toISOString(), ms: 0, ok: true, skipped: true, skipReason: reason })
}

const unitSteps = []
const browserSteps = []
unitSteps.push(['AI 音乐前端配置 + 云函数解析', 'bun', ['scripts/verify/verify-ai-config.mjs']])
unitSteps.push(['MP3 帧解析 / 音频魔数与时长校验', 'bun', ['scripts/verify/verify-mp3-duration.mjs']])
unitSteps.push(['访客归属隔离 + 存储 URL 归一化', 'bun', ['scripts/verify/verify-isolation.mjs']])
unitSteps.push(['积分流水底座 + 原子消费幂等', 'bun', ['scripts/verify/verify-points.mjs']])
unitSteps.push(['PAY-02 站点统一 AI 音乐生成扣费链路', 'bun', ['scripts/verify/verify-points-music.mjs']])
unitSteps.push(['P2-66 AI 音乐生成闭环：成功/失败 stub 真链路 + 实测时长落库 + 预扣退回', 'bun', ['scripts/verify/verify-ai-music-flow.mjs']])
unitSteps.push(['P2-82 AI 生成进度与预计剩余时间（假时钟/真值优先/边界）', 'bun', ['scripts/verify/verify-ai-progress.mjs']])
unitSteps.push(['P2-82 音乐台重设计（双栏一屏/常驻操作栏/控制台动画/续查）', 'bun', ['scripts/verify/verify-composer-ui.mjs']])
unitSteps.push(['PAY-12 高清导出付费档：定价/预扣/结算/退款/幂等/隔离/超时退款', 'bun', ['scripts/verify/verify-export-pay.mjs']])
unitSteps.push(['PAY-13 积分中心独立页：路由/深链/页签/账号归属/发票轮询', 'bun', ['scripts/verify/verify-points-page.mjs']])
unitSteps.push(['PAY-14 运营后台：鉴权/兑换码哈希/人工发放幂等/看板/审计/前端门禁', 'bun', ['scripts/verify/verify-points-ops.mjs']])
unitSteps.push(['P2-58 分片残留只读观测：真实对象计数/字节和/过滤/鉴权/自清理', 'bun', ['scripts/verify/verify-residue-local.mjs']])
unitSteps.push(['E-16 智能封面候选（真实碰撞/首尾避让/空碰撞回退）', 'node', ['scripts/verify/verify-cover.mjs']])
unitSteps.push(['E-14 智能精彩片段候选（真实起音/边界/短曲档位）', 'bun', ['scripts/verify/verify-highlight.mjs']])
unitSteps.push(['E-15 一首歌三方案（纯配置/拍点不受影响/报告溯源）', 'bun', ['scripts/verify/verify-scheme.mjs']])
unitSteps.push(['E-20 导出前预估（真实样本/样本不足不编造/导出链路）', 'bun', ['scripts/verify/verify-estimate.mjs']])
unitSteps.push(['E-17 作品版本管理（撤销重做/另存副本/导出状态三态/版本存取）', 'bun', ['scripts/verify/verify-versions.mjs']])
unitSteps.push(['E-24 个人模板收藏（白名单/本机存取/应用范围）', 'bun', ['scripts/verify/verify-preset.mjs']])
unitSteps.push(['E-25 同曲风格对比（当前舞台截图/单舞台约束/真实拍点）', 'bun', ['scripts/verify/verify-compare.mjs']])
unitSteps.push(['E-09 超丝滑慢动作预览（0.25x/0.5x/1x/音频原速/导出不慢放）', 'bun', ['scripts/verify/verify-slowmo.mjs']])
unitSteps.push(['E-01 智能电影运镜（真实拍点锚点/只影响镜头/缓存隔离）', 'bun', ['scripts/verify/verify-camera.mjs']])
unitSteps.push(['E-03 弹珠材质系统（档位/画风继承/只改外观/缓存隔离）', 'bun', ['scripts/verify/verify-material.mjs']])
unitSteps.push(['E-02 乐器机关与撞击演出（8 种机关/命中触发/声部映射/拍点守恒）', 'bun', ['scripts/verify/verify-instrument.mjs']])
unitSteps.push(['E-13 弹珠视觉异常检测（六类判据/样曲校准/忽略与报告）', 'bun', ['scripts/verify/verify-anomaly.mjs']])
unitSteps.push(['E-21 移动端自适应预览画质（档位决策/掉帧提示/预览开销/导出隔离）', 'bun', ['scripts/verify/verify-preview-quality.mjs']])
unitSteps.push(['E-18 多比例智能导出（比例白名单/画幅/配置持久化/导出重建/拍点隔离）', 'bun', ['scripts/verify/verify-export-ratios.mjs']])
unitSteps.push(['E-10 音乐结构识别（能量包络/真实起音候选/人工修正/不改拍点）', 'bun', ['scripts/verify/verify-structure.mjs']])
unitSteps.push(['E-11 MIDI 文件导入（解析/时刻不插值/同轨合并跨轨保留/两轨白名单）', 'bun', ['scripts/verify/verify-midi.mjs']])
unitSteps.push(['E-12 音乐可视化诊断时间线（事件整合/缩放/局部循环/只看问题/不虚构）', 'bun', ['scripts/verify/verify-diagnostic.mjs']])
unitSteps.push(['E-04 场景世界系统（首批两场景/只改视觉层/缓存隔离）', 'bun', ['scripts/verify/verify-scenes.mjs']])
unitSteps.push(['E-05 机关连锁反应（模式白名单/密度自适应/只由真实命中触发）', 'bun', ['scripts/verify/verify-chain.mjs']])
unitSteps.push(['E-06 弹珠个性化（拖尾/标签/颜色覆盖/只改外观）', 'bun', ['scripts/verify/verify-ball-identity.mjs']])
unitSteps.push(['E-07 音乐驱动环境（幅度上下限/低频不抖动/只读叠加）', 'bun', ['scripts/verify/verify-music-ambient.mjs']])
unitSteps.push(['E-08 创意片头片尾（档位白名单/只叠加视觉不改命中/缓存隔离/报告记录）', 'bun', ['scripts/verify/verify-intro-outro.mjs']])
unitSteps.push(['E-26/27/28 分享扩展（创作者主页/作品嵌入/音乐可视化海报）', 'bun', ['scripts/verify/verify-share-ext.mjs']])
unitSteps.push(['E-29 每周主题挑战（发布/结束/投稿/聚合/不泄露归属）', 'bun', ['scripts/verify/verify-challenges.mjs']])
unitSteps.push(['E-30 模板市场（精选模板白名单/本机收藏/应用生成新草稿）', 'bun', ['scripts/verify/verify-template-market.mjs']])
unitSteps.push(['E-30 社区模板（用户发布/版本/下架/举报去重/归属隔离）', 'bun', ['scripts/verify/verify-templates.mjs']])
unitSteps.push(['E-32 配置版本迁移（configVersion/读取兼容/新写入落库）', 'bun', ['scripts/verify/verify-config-migration.mjs']])
unitSteps.push(['E-31 拆分 Drop.vue 首步（报告卡抽纯展示组件）', 'bun', ['scripts/verify/verify-drop-split.mjs']])
unitSteps.push(['v3.206 转化漏斗埋点（事件白名单两端同源/UI 六处接线/尽力而为）', 'bun', ['scripts/verify/verify-funnel.mjs']])
unitSteps.push(['E-19 编码后媒体复核（报告字段/告警分级/导出链路）', 'bun', ['scripts/verify/verify-postcheck.mjs']])
unitSteps.push(['P2-59 作品分享闭环：三态页面/归属隔离/OG 口径/无泄漏', 'bun', ['scripts/verify/verify-share.mjs']])
unitSteps.push(['PAY-03 账单与消费记录：订单分页/关单/汇总/CSV', 'bun', ['scripts/verify/verify-points-bills.mjs']])
unitSteps.push(['PAY-05 发票：抬头 CRUD/可开票订单/申请记录/私有下载/访客隔离', 'bun', ['scripts/verify/verify-invoices.mjs']])
unitSteps.push(['PAY-07 运营风控：TTL/限流/批次 FIFO/过期/兑换码/退款逆向/告警', 'bun', ['scripts/verify/verify-points-risk.mjs']])
unitSteps.push(['PAY-09 账号登录绑定与资产归并：会话/迁移/冲突/越权/幂等', 'bun', ['scripts/verify/verify-account.mjs']])
unitSteps.push(['PAY-11 每日资金对账与补单：鉴权/锁/差异识别/告警去重/修复幂等/范围', 'bun', ['scripts/verify/verify-reconcile.mjs']])
unitSteps.push(['R4 体验/性能：friendlyError + 分片并发上传', 'bun', ['scripts/verify/verify-ux.mjs']])
unitSteps.push(['无 TTS 念白回归（纯音乐原声 + 叮当）', 'bun', ['scripts/verify/verify-no-tts.mjs']])
// P2-65 补：prod-markers 抓取假红反证（离线 stub：取不到记 unknown 不派生「不一致」红；真缺标记才红）
unitSteps.push(['prod-markers 抓取判定反证（取不到≠没有，离线 stub）', 'bun', ['scripts/verify/verify-prod-markers-env.mjs']])
// 运维11：release fake-ip DNS 兜底（离线决策矩阵 / NODE_OPTIONS 幂等注入 / node 子进程补丁语义）
unitSteps.push(['运维11 release fake-ip DNS 兜底（离线决策/注入/补丁语义）', 'bun', ['scripts/verify/verify-dns-patch.mjs']])
unitSteps.push(['v3.211 发布并行提速（并行调度/计时门槛独占/--serial 逃生/门禁不跳过）', 'bun', ['scripts/verify/verify-release-parallel.mjs']])
// P2-49 建台确定性离线探针：假时钟/锁版复现/旧 deadlineMs 忽略（不联网）
unitSteps.push(['建台确定性（假时钟/锁版/旧 deadlineMs 忽略）', 'bun', ['scripts/verify/verify-determinism.mjs']])
unitSteps.push(['P0/P1 布局·物理·时序·节拍夹具', 'bun', ['scripts/verify/verify-marble.mjs']])
unitSteps.push(['P2-73 纸墙碰撞点与真实拍点一一对应（无虚构半拍）', 'bun', ['scripts/verify/verify-drop-hits.mjs']])
unitSteps.push(['P2-74 纸墙画风模板（9 档锁主题/球色/墙色，拍点不变）', 'bun', ['scripts/verify/verify-drop-styles.mjs']])
unitSteps.push(['P2-78 声部分析与缓存', 'node', ['scripts/verify/verify-bands.mjs']])
unitSteps.push(['P2-78 原始起音到多球最终碰撞', 'node', ['scripts/verify/verify-multi-balls.mjs']])
unitSteps.push(['动态合奏与多轨齐奏', 'node', ['scripts/verify/verify-ensemble.mjs']])
unitSteps.push(['动态合奏设置跨连接保存', 'bun', ['scripts/verify/ensemble-storage.mjs']])
unitSteps.push(['v3.203 效果模式与双球碰撞目标隔离（默认经典 / 多球实验 / 引导标识）', 'node', ['scripts/verify/verify-render-mode.mjs']])
// 250 关离线排布一致性快照（H17：建台提速/布局改动后必须逐字段对基线；停止判据不依赖墙钟，纯 CPU ~162–296s）。
// 基线在 output/ 下不入库（.gitignore）：CI/新克隆没有基线时跳过，本地有基线照旧强制跑；
// --with-snapshot 可强制跑（无基线会 exit 2，属预期）。
const snapshotBaseline = process.env.MARBLE_SNAPSHOT_BASELINE || join(ROOT, 'output/bench/snapshot-baseline.json')
const snapshotArgs = ['scripts/build/snapshot-250.mjs']
if (process.env.MARBLE_SNAPSHOT_BASELINE) snapshotArgs.push('--baseline', snapshotBaseline)
if (existsSync(snapshotBaseline) || args.includes('--with-snapshot')) {
  unitSteps.push(['250 关排布一致性快照（marble:snapshot）', 'bun', snapshotArgs])
} else {
  unitSteps.push(['250 关排布一致性快照（marble:snapshot）', null, [`（未找到快照基线 ${snapshotBaseline}：output/ 不入库，CI/新克隆跳过 marble:snapshot；本地要跑先 bun run marble:snapshot --write 生成基线，或加 --with-snapshot 强制）`]])
}
unitSteps.push(['无歌词自动歌词（一键生成兜底）', 'bun', ['scripts/verify/verify-auto-lyrics.mjs']])
unitSteps.push(['快歌长句拦截可读提示 + 一键拆句', 'bun', ['scripts/verify/verify-fast-song-guard.mjs']])
unitSteps.push(['纸墙歌词链路（超长自动精简/自动生成/纯音乐切换）', 'node', ['scripts/verify/verify-drop-lyrics.mjs', '--unit']])
unitSteps.push(['小球坠落·对位纯函数（人声吸附/相位/歌词导入/分段）', 'bun', ['scripts/verify/align.mjs']])
if (spawnSync('ffmpeg', ['-version']).status === 0) {
  unitSteps.push(['T3 真实歌曲节拍回归', 'bun', ['scripts/verify/rhythm-samples.mjs', '--strict']])
} else {
  console.log('（本机无 ffmpeg，跳过 T3 真实歌曲节拍回归）')
}
// 生产构建走 npm `build` 脚本（pack-stickers + `vite build`，vite 由 node 执行），与 `bun run release` 的构建命令同一条：
// 同源同 runtime 才会得到同一份 chunk 名（`bunx --bun vite build` 是 bun runtime 的 minifier 输出，chunk 名不同，属另一套产物）。
unitSteps.push(['生产构建', 'bun', ['run', 'build']])

browserSteps.push(['浏览器抽帧（WebGL + 2D 回退 + night）', 'bun', ['scripts/verify/render-frames.mjs'], false, true])
browserSteps.push(['纸墙预览播完自动回开头循环（直到点暂停）', 'node', ['scripts/verify/verify-preview-loop.mjs'], false, true])
browserSteps.push(['纸墙歌词链路浏览器回归（hx 同型：自动生成/纯音乐/超长自动精简）', 'node', ['scripts/verify/verify-drop-lyrics.mjs', '--browser'], false, true])
browserSteps.push(['旧编排台导出合并回归（默认 WebM ≤45s → 同页 MP4，无终帧穿插）', 'bun', ['scripts/verify/export-twice.mjs'], false, true])
browserSteps.push(['小球坠落·校准台端到端（相位/吸附/拖拽/分段/预检/氛围底）', 'bun', ['scripts/verify/drop-calib.mjs'], false, true])
browserSteps.push(['P2-66 AI 生成音乐浏览器闭环（配置→生成→实测时长→纸墙→导出→分享可播 + 失败面板）', 'bun', ['scripts/verify/verify-ai-music-e2e.mjs'], false, true])
browserSteps.push(['贴纸按需解码回归（竞态/一级收敛/A-B 像素/导出前全解）', 'bun', ['scripts/verify/verify-sticker-lazy.mjs'], false, true])
browserSteps.push(['等待谓词跨页残留陷阱回归（H21：响应就绪 + 卡片数一致 + 0 条可读红）', 'bun', ['scripts/verify/verify-wait-predicates.mjs'], false, true])
browserSteps.push(['P2-67 作品库全生命周期（列表真值 + 删除闭环四项 + 错误态重试 + ≥30 规模）', 'bun', ['scripts/verify/verify-gallery.mjs'], false, true])
browserSteps.push(['P2-83 作品库批量删除（归属隔离/级联告警/10 条分批/诚实汇总）', 'bun', ['scripts/verify/verify-gallery-batch.mjs'], false, true])
browserSteps.push(['P2-65 补：顶栏窄屏分层（320 纯图标 / 360·375·390 显余额，无溢出）', 'bun', ['scripts/verify/verify-topbar.mjs'], false, true])
browserSteps.push(['微信登录交互（桌面弹窗握手/取消恢复/手机降级/微信内入口）', 'bun', ['scripts/verify/verify-wechat-login.mjs'], false, true])
browserSteps.push(['P2-10 移动端纸墙导出条吸底常驻（fixed 安全区/无溢出/末尾不遮挡/遮罩不压/桌面不变）', 'bun', ['scripts/verify/verify-mobile-sticky-export.mjs'], false, true])
browserSteps.push(['P2-65 补：canOps 页脚入口显隐（运营可见直达 #/ops，非运营不进 DOM）', 'bun', ['scripts/verify/verify-ops-entry.mjs'], false, true])
browserSteps.push(['P2-62 导出能力全不可用态：降级面板可读 + 按钮禁用 + 正常态恢复', 'bun', ['scripts/verify/verify-export-unsupported.mjs'], false, true])
browserSteps.push(['P2-74 卡面新模板渲染冒烟（极光/糖果/花信：有层次 + 有动画 + 无野键）', 'bun', ['scripts/verify/verify-card-templates.mjs'], false, true])
browserSteps.push(['E-01 多球墙面贴纸防压扁（强拍运镜俯仰不突增、像素纵横比稳定）', 'node', ['scripts/verify/verify-wall-stability.mjs'], false, true])
browserSteps.push(['v3.203 效果模式浏览器回归（经典默认 / 多球实验标识 / 三步出片引导）', 'node', ['scripts/verify/verify-render-mode-browser.mjs'], false, true])
browserSteps.push(['v3.200 编排台控制面板重设计（常驻播放坞 + 分组导航 + 漏迁样式补齐 + 紧凑排版）', 'node', ['scripts/verify/verify-control-panel.mjs'], false, true])
// AI 配置弹窗 + 示例作品全流程：断言旧编排台与静态站服务模型，dev server 模型下断言口径不同（历史实测 .song-card 不出现），
// 不硬塞进默认门禁——静态站（http://127.0.0.1:8787，bun run build && bun run serve）在场时自动纳入，否则跳过留痕（同 marble snapshot 模式）。
const STATIC_URL = process.env.VERIFY_ALL_STATIC_URL || 'http://127.0.0.1:8787'
const aiUiStep = ['AI 配置弹窗 + 示例作品全流程（静态站）', 'bun', ['scripts/verify/verify-ai-config-ui.mjs'], false, true, false, { BASE_URL: STATIC_URL }]

// 串行路径（--serial 或单测调试）：完全保持原顺序与逐步输出；串行即全部独占。
function runSerialUnitSteps() {
  for (const [label, cmd, argv] of unitSteps) {
    if (cmd === null) { skipStep(label, argv, true); continue }
    run(label, cmd, argv, false, false, true)
  }
}

function runSerialBrowserSteps() {
  for (const [label, cmd, argv] of browserSteps) run(label, cmd, argv, false, true, true)
}

function stepMatches(set, step) {
  const argv = Array.isArray(step[2]) ? step[2] : []
  return set.has(argv[0]) || (set === EXCLUSIVE_UNIT && String(step[0]).startsWith('250 关'))
}

async function main() {
  if (SERIAL) {
    runSerialUnitSteps()
  } else {
    // 并行：先独占串行跑带计时门槛的步骤，再并发跑其余步骤（各自失败时等已启动的子进程退出后中止）。
    const exclusiveUnit = []
    const pooledUnit = []
    for (const step of unitSteps) {
      if (step[1] === null) { skipStep(step[0], step[2], true); continue }
      if (stepMatches(EXCLUSIVE_UNIT, step)) exclusiveUnit.push(step)
      else pooledUnit.push(step)
    }
    for (const [label, cmd, argv] of exclusiveUnit) run(label, cmd, argv, false, false, true)
    const codeUnit = await runPool('unit', pooledUnit)
    if (codeUnit !== 0) {
      console.error(`\n✗ verify:all 并行无浏览器段有步骤失败（exit ${codeUnit}）`)
      finish(codeUnit)
    }
  }

  if (noBrowser) {
    report.browserSegment = 'disabled'
    console.log('\n✓ verify:all（--no-browser）通过：已跑完无浏览器门槛')
    finish(0)
  }
  if (!(await devUp())) {
    report.browserSegment = 'skipped-dev-down'
    console.log(`\n（dev server ${DEV_URL} 未启动，跳过浏览器段：verify:render / verify:export；先 bun run dev 再跑可覆盖）`)
    console.log('\n✓ verify:all 通过：无浏览器门槛全部通过')
    finish(0)
  }
  report.browserSegment = 'run'

  if (SERIAL) {
    runSerialBrowserSteps()
  } else {
    const exclusiveBrowser = []
    const pooledBrowser = []
    for (const step of browserSteps) {
      if (step === aiUiStep) {
        // 静态站预检：在场才跑，否则跳过留痕（不判红）
        try {
          const r = await fetch(STATIC_URL + '/', { signal: AbortSignal.timeout(2500) })
          if (r.ok) pooledBrowser.push(step)
          else skipStep(step[0], step[2], false, 'static-site-down')
        } catch { skipStep(step[0], step[2], false, 'static-site-down') }
        continue
      }
      if (stepMatches(EXCLUSIVE_BROWSER, step)) exclusiveBrowser.push(step)
      else pooledBrowser.push(step)
    }
    for (const [label, cmd, argv] of exclusiveBrowser) run(label, cmd, argv, false, true, true)
    const codeBrowser = await runPool('browser', pooledBrowser)
    if (codeBrowser !== 0) {
      console.error(`\n✗ verify:all 并行浏览器段有步骤失败（exit ${codeBrowser}）`)
      finish(codeBrowser)
    }
  }
  console.log('\n✓ verify:all 全量通过（含浏览器抽帧与端到端导出）')
  finish(0)
}

main().catch((e) => {
  console.error(`✗ verify:all 未处理异常：${e?.message || e}`)
  finish(1)
})

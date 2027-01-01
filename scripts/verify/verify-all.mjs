// T9 一键验收：先跑无浏览器门槛（布局/物理/时序、无 TTS 念白、自动歌词、真实歌曲节拍、构建），
// dev server 在线时再追加浏览器抽帧与端到端导出；离线 CI 用 --fast 或 --no-browser 跳过浏览器段。
// 250 关排布快照的基线 output/bench/snapshot-baseline.json 在 output/ 下不入库：基线缺失时自动跳过
// （CI/新克隆不再 6 分钟白跑后必红），本地有基线照旧强制跑；--with-snapshot 可强制跑。
// 用法：bun run verify:all [-- --fast | --no-browser | --with-snapshot]
import { spawnSync } from 'node:child_process'
import { existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const noBrowser = args.includes('--no-browser') || args.includes('--fast')
const DEV_URL = process.env.DEV_URL || 'http://127.0.0.1:5173'

// 可选机器可读报告（发布门禁 P1-6 用）：VERIFY_ALL_REPORT=<path> 时把每步真实耗时/结果落 JSON，
// 未设置时行为与之前完全一致（不写盘、不新增输出）。
const REPORT_FILE = process.env.VERIFY_ALL_REPORT || ''
const report = { startedAt: new Date().toISOString(), devUrl: DEV_URL, browserSegment: 'pending', steps: [], exitCode: null }
function writeReport() {
  if (!REPORT_FILE) return
  try {
    mkdirSync(dirname(REPORT_FILE), { recursive: true })
    writeFileSync(REPORT_FILE, JSON.stringify(report, null, 2))
  } catch { /* 报告落盘失败不影响门禁判定 */ }
}
function finish(code) {
  report.exitCode = code
  writeReport()
  process.exit(code)
}

function run(label, cmd, argv, optional = false, browser = false) {
  process.stdout.write(`\n━━━ ${label} ━━━\n`)
  const t0 = Date.now()
  const r = spawnSync(cmd, argv, { stdio: 'inherit', env: process.env })
  const code = r.status ?? 1
  const ms = Date.now() - t0
  report.steps.push({ label, cmd, argv, optional, browser, ms, ok: code === 0 })
  if (code !== 0 && !optional) {
    console.error(`\n✗ ${label} 失败（exit ${code}）`)
    finish(code)
  }
  return code === 0
}

async function devUp() {
  try {
    const res = await fetch(DEV_URL + '/', { signal: AbortSignal.timeout(2500) })
    return res.ok
  } catch { return false }
}

const steps = []
steps.push(['AI 音乐前端配置 + 云函数解析', 'bun', ['scripts/verify/verify-ai-config.mjs']])
steps.push(['MP3 帧解析 / 音频魔数与时长校验', 'bun', ['scripts/verify/verify-mp3-duration.mjs']])
steps.push(['访客归属隔离 + 存储 URL 归一化', 'bun', ['scripts/verify/verify-isolation.mjs']])
steps.push(['积分流水底座 + 原子消费幂等', 'bun', ['scripts/verify/verify-points.mjs']])
steps.push(['PAY-02 站点统一 AI 音乐生成扣费链路', 'bun', ['scripts/verify/verify-points-music.mjs']])
steps.push(['P2-66 AI 音乐生成闭环：成功/失败 stub 真链路 + 实测时长落库 + 预扣退回', 'bun', ['scripts/verify/verify-ai-music-flow.mjs']])
steps.push(['P2-82 AI 生成进度与预计剩余时间（假时钟/真值优先/边界）', 'bun', ['scripts/verify/verify-ai-progress.mjs']])
steps.push(['P2-82 音乐台重设计（双栏一屏/常驻操作栏/控制台动画/续查）', 'bun', ['scripts/verify/verify-composer-ui.mjs']])
steps.push(['PAY-12 高清导出付费档：定价/预扣/结算/退款/幂等/隔离/超时退款', 'bun', ['scripts/verify/verify-export-pay.mjs']])
steps.push(['PAY-13 积分中心独立页：路由/深链/页签/账号归属/发票轮询', 'bun', ['scripts/verify/verify-points-page.mjs']])
steps.push(['PAY-14 运营后台：鉴权/兑换码哈希/人工发放幂等/看板/审计/前端门禁', 'bun', ['scripts/verify/verify-points-ops.mjs']])
steps.push(['P2-58 分片残留只读观测：真实对象计数/字节和/过滤/鉴权/自清理', 'bun', ['scripts/verify/verify-residue-local.mjs']])
steps.push(['E-16 智能封面候选（真实碰撞/首尾避让/空碰撞回退）', 'node', ['scripts/verify/verify-cover.mjs']])
steps.push(['E-14 智能精彩片段候选（真实起音/边界/短曲档位）', 'bun', ['scripts/verify/verify-highlight.mjs']])
steps.push(['E-15 一首歌三方案（纯配置/拍点不受影响/报告溯源）', 'bun', ['scripts/verify/verify-scheme.mjs']])
steps.push(['E-20 导出前预估（真实样本/样本不足不编造/导出链路）', 'bun', ['scripts/verify/verify-estimate.mjs']])
steps.push(['E-17 作品版本管理（撤销重做/另存副本/导出状态三态/版本存取）', 'bun', ['scripts/verify/verify-versions.mjs']])
steps.push(['E-24 个人模板收藏（白名单/本机存取/应用范围）', 'bun', ['scripts/verify/verify-preset.mjs']])
steps.push(['E-25 同曲风格对比（当前舞台截图/单舞台约束/真实拍点）', 'bun', ['scripts/verify/verify-compare.mjs']])
steps.push(['E-09 超丝滑慢动作预览（0.25x/0.5x/1x/音频原速/导出不慢放）', 'bun', ['scripts/verify/verify-slowmo.mjs']])
steps.push(['E-01 智能电影运镜（真实拍点锚点/只影响镜头/缓存隔离）', 'bun', ['scripts/verify/verify-camera.mjs']])
steps.push(['E-03 弹珠材质系统（档位/画风继承/只改外观/缓存隔离）', 'bun', ['scripts/verify/verify-material.mjs']])
steps.push(['E-02 乐器机关与撞击演出（8 种机关/命中触发/声部映射/拍点守恒）', 'bun', ['scripts/verify/verify-instrument.mjs']])
steps.push(['E-13 弹珠视觉异常检测（六类判据/样曲校准/忽略与报告）', 'bun', ['scripts/verify/verify-anomaly.mjs']])
steps.push(['E-21 移动端自适应预览画质（档位决策/掉帧提示/预览开销/导出隔离）', 'bun', ['scripts/verify/verify-preview-quality.mjs']])
steps.push(['E-18 多比例智能导出（比例白名单/画幅/配置持久化/导出重建/拍点隔离）', 'bun', ['scripts/verify/verify-export-ratios.mjs']])
steps.push(['E-10 音乐结构识别（能量包络/真实起音候选/人工修正/不改拍点）', 'bun', ['scripts/verify/verify-structure.mjs']])
steps.push(['E-11 MIDI 文件导入（解析/时刻不插值/同轨合并跨轨保留/两轨白名单）', 'bun', ['scripts/verify/verify-midi.mjs']])
steps.push(['E-12 音乐可视化诊断时间线（事件整合/缩放/局部循环/只看问题/不虚构）', 'bun', ['scripts/verify/verify-diagnostic.mjs']])
steps.push(['E-04 场景世界系统（首批两场景/只改视觉层/缓存隔离）', 'bun', ['scripts/verify/verify-scenes.mjs']])
steps.push(['E-05 机关连锁反应（模式白名单/密度自适应/只由真实命中触发）', 'bun', ['scripts/verify/verify-chain.mjs']])
steps.push(['E-06 弹珠个性化（拖尾/标签/颜色覆盖/只改外观）', 'bun', ['scripts/verify/verify-ball-identity.mjs']])
steps.push(['E-07 音乐驱动环境（幅度上下限/低频不抖动/只读叠加）', 'bun', ['scripts/verify/verify-music-ambient.mjs']])
steps.push(['E-08 创意片头片尾（档位白名单/只叠加视觉不改命中/缓存隔离/报告记录）', 'bun', ['scripts/verify/verify-intro-outro.mjs']])
steps.push(['E-26/27/28 分享扩展（创作者主页/作品嵌入/音乐可视化海报）', 'bun', ['scripts/verify/verify-share-ext.mjs']])
steps.push(['E-29 每周主题挑战（发布/结束/投稿/聚合/不泄露归属）', 'bun', ['scripts/verify/verify-challenges.mjs']])
steps.push(['E-30 模板市场（精选模板白名单/本机收藏/应用生成新草稿）', 'bun', ['scripts/verify/verify-template-market.mjs']])
steps.push(['E-30 社区模板（用户发布/版本/下架/举报去重/归属隔离）', 'bun', ['scripts/verify/verify-templates.mjs']])
steps.push(['E-32 配置版本迁移（configVersion/读取兼容/新写入落库）', 'bun', ['scripts/verify/verify-config-migration.mjs']])
steps.push(['E-31 拆分 Drop.vue 首步（报告卡抽纯展示组件）', 'bun', ['scripts/verify/verify-drop-split.mjs']])
steps.push(['v3.206 转化漏斗埋点（事件白名单两端同源/UI 六处接线/尽力而为）', 'bun', ['scripts/verify/verify-funnel.mjs']])
steps.push(['E-19 编码后媒体复核（报告字段/告警分级/导出链路）', 'bun', ['scripts/verify/verify-postcheck.mjs']])
steps.push(['P2-59 作品分享闭环：三态页面/归属隔离/OG 口径/无泄漏', 'bun', ['scripts/verify/verify-share.mjs']])
steps.push(['PAY-03 账单与消费记录：订单分页/关单/汇总/CSV', 'bun', ['scripts/verify/verify-points-bills.mjs']])
steps.push(['PAY-05 发票：抬头 CRUD/可开票订单/申请记录/私有下载/访客隔离', 'bun', ['scripts/verify/verify-invoices.mjs']])
steps.push(['PAY-07 运营风控：TTL/限流/批次 FIFO/过期/兑换码/退款逆向/告警', 'bun', ['scripts/verify/verify-points-risk.mjs']])
steps.push(['PAY-09 账号登录绑定与资产归并：会话/迁移/冲突/越权/幂等', 'bun', ['scripts/verify/verify-account.mjs']])
steps.push(['PAY-11 每日资金对账与补单：鉴权/锁/差异识别/告警去重/修复幂等/范围', 'bun', ['scripts/verify/verify-reconcile.mjs']])
steps.push(['R4 体验/性能：friendlyError + 分片并发上传', 'bun', ['scripts/verify/verify-ux.mjs']])
steps.push(['无 TTS 念白回归（纯音乐原声 + 叮当）', 'bun', ['scripts/verify/verify-no-tts.mjs']])
// P2-65 补：prod-markers 抓取假红反证（离线 stub：取不到记 unknown 不派生「不一致」红；真缺标记才红）
steps.push(['prod-markers 抓取判定反证（取不到≠没有，离线 stub）', 'bun', ['scripts/verify/verify-prod-markers-env.mjs']])
// 运维11：release fake-ip DNS 兜底（离线决策矩阵 / NODE_OPTIONS 幂等注入 / node 子进程补丁语义）
steps.push(['运维11 release fake-ip DNS 兜底（离线决策/注入/补丁语义）', 'bun', ['scripts/verify/verify-dns-patch.mjs']])
// P2-49 建台确定性离线探针：假时钟/锁版复现/旧 deadlineMs 忽略（不联网）
steps.push(['建台确定性（假时钟/锁版/旧 deadlineMs 忽略）', 'bun', ['scripts/verify/verify-determinism.mjs']])
steps.push(['P0/P1 布局·物理·时序·节拍夹具', 'bun', ['scripts/verify/verify-marble.mjs']])
steps.push(['P2-73 纸墙碰撞点与真实拍点一一对应（无虚构半拍）', 'bun', ['scripts/verify/verify-drop-hits.mjs']])
steps.push(['P2-74 纸墙画风模板（9 档锁主题/球色/墙色，拍点不变）', 'bun', ['scripts/verify/verify-drop-styles.mjs']])
steps.push(['P2-78 声部分析与缓存', 'node', ['scripts/verify/verify-bands.mjs']])
steps.push(['P2-78 原始起音到多球最终碰撞', 'node', ['scripts/verify/verify-multi-balls.mjs']])
steps.push(['动态合奏与多轨齐奏', 'node', ['scripts/verify/verify-ensemble.mjs']])
steps.push(['动态合奏设置跨连接保存', 'bun', ['scripts/verify/ensemble-storage.mjs']])
steps.push(['v3.203 效果模式与双球碰撞目标隔离（默认经典 / 多球实验 / 引导标识）', 'node', ['scripts/verify/verify-render-mode.mjs']])
// 250 关离线排布一致性快照（H17：建台提速/布局改动后必须逐字段对基线；停止判据不依赖墙钟，纯 CPU ~162–296s）。
// 基线在 output/ 下不入库（.gitignore）：CI/新克隆没有基线时跳过，本地有基线照旧强制跑；
// --with-snapshot 可强制跑（无基线会 exit 2，属预期）。
const snapshotBaseline = process.env.MARBLE_SNAPSHOT_BASELINE || join(ROOT, 'output/bench/snapshot-baseline.json')
const snapshotArgs = ['scripts/build/snapshot-250.mjs']
if (process.env.MARBLE_SNAPSHOT_BASELINE) snapshotArgs.push('--baseline', snapshotBaseline)
if (existsSync(snapshotBaseline) || args.includes('--with-snapshot')) {
  steps.push(['250 关排布一致性快照（marble:snapshot）', 'bun', snapshotArgs])
} else {
  steps.push(['250 关排布一致性快照（marble:snapshot）', null, [`（未找到快照基线 ${snapshotBaseline}：output/ 不入库，CI/新克隆跳过 marble:snapshot；本地要跑先 bun run marble:snapshot --write 生成基线，或加 --with-snapshot 强制）`]])
}
steps.push(['无歌词自动歌词（一键生成兜底）', 'bun', ['scripts/verify/verify-auto-lyrics.mjs']])
steps.push(['快歌长句拦截可读提示 + 一键拆句', 'bun', ['scripts/verify/verify-fast-song-guard.mjs']])
steps.push(['纸墙歌词链路（超长自动精简/自动生成/纯音乐切换）', 'node', ['scripts/verify/verify-drop-lyrics.mjs', '--unit']])
steps.push(['小球坠落·对位纯函数（人声吸附/相位/歌词导入/分段）', 'bun', ['scripts/verify/align.mjs']])
if (spawnSync('ffmpeg', ['-version']).status === 0) {
  steps.push(['T3 真实歌曲节拍回归', 'bun', ['scripts/verify/rhythm-samples.mjs', '--strict']])
} else {
  console.log('（本机无 ffmpeg，跳过 T3 真实歌曲节拍回归）')
}
// 生产构建走 npm `build` 脚本（pack-stickers + `vite build`，vite 由 node 执行），与 `bun run release` 的构建命令同一条：
// 同源同 runtime 才会得到同一份 chunk 名（`bunx --bun vite build` 是 bun runtime 的 minifier 输出，chunk 名不同，属另一套产物）。
steps.push(['生产构建', 'bun', ['run', 'build']])

for (const [label, cmd, argv] of steps) {
  if (cmd === null) {
    // 缺基线时的跳过提示：按步骤顺序打印，不当作失败、不占退出码
    process.stdout.write(`\n━━━ ${label} ━━━\n${argv[0]}\n`)
    report.steps.push({ label, cmd: null, argv, optional: true, browser: false, ms: 0, ok: true, skipped: true })
    continue
  }
  run(label, cmd, argv)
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
if (!run('浏览器抽帧（WebGL + 2D 回退 + night）', 'bun', ['scripts/verify/render-frames.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:render 失败'); finish(1)
}
if (!run('纸墙预览播完自动回开头循环（直到点暂停）', 'node', ['scripts/verify/verify-preview-loop.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:preview-loop 失败'); finish(1)
}
if (!run('纸墙歌词链路浏览器回归（hx 同型：自动生成/纯音乐/超长自动精简）', 'node', ['scripts/verify/verify-drop-lyrics.mjs', '--browser'], true, true)) {
  console.error('\n✗ verify:all：verify-drop-lyrics 失败'); finish(1)
}
if (!run('端到端导出 WebM（≤45s）', 'bun', ['scripts/verify/export-webm.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:export 失败'); finish(1)
}
if (!run('同页连续导出回归（WebM→MP4，无终帧穿插）', 'bun', ['scripts/verify/export-twice.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:export2 失败'); finish(1)
}
if (!run('小球坠落·校准台端到端（相位/吸附/拖拽/分段/预检/氛围底）', 'bun', ['scripts/verify/drop-calib.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:drop:calib 失败'); finish(1)
}
if (!run('P2-66 AI 生成音乐浏览器闭环（配置→生成→实测时长→纸墙→导出→分享可播 + 失败面板）', 'bun', ['scripts/verify/verify-ai-music-e2e.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:ai-music-e2e 失败'); finish(1)
}
if (!run('贴纸按需解码回归（竞态/一级收敛/A-B 像素/导出前全解）', 'bun', ['scripts/verify/verify-sticker-lazy.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:stickers 失败'); finish(1)
}
if (!run('等待谓词跨页残留陷阱回归（H21：响应就绪 + 卡片数一致 + 0 条可读红）', 'bun', ['scripts/verify/verify-wait-predicates.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:wait-predicates 失败'); finish(1)
}
if (!run('P2-67 作品库全生命周期（列表真值 + 删除闭环四项 + 错误态重试 + ≥30 规模）', 'bun', ['scripts/verify/verify-gallery.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:gallery 失败'); finish(1)
}
if (!run('P2-83 作品库批量删除（归属隔离/级联告警/10 条分批/诚实汇总）', 'bun', ['scripts/verify/verify-gallery-batch.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:gallery-batch 失败'); finish(1)
}
if (!run('P2-65 补：顶栏窄屏分层（320 纯图标 / 360·375·390 显余额，无溢出）', 'bun', ['scripts/verify/verify-topbar.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:topbar 失败'); finish(1)
}
if (!run('微信登录交互（桌面弹窗握手/取消恢复/手机降级/微信内入口）', 'bun', ['scripts/verify/verify-wechat-login.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:wechat-login 失败'); finish(1)
}
if (!run('P2-10 移动端纸墙导出条吸底常驻（fixed 安全区/无溢出/末尾不遮挡/遮罩不压/桌面不变）', 'bun', ['scripts/verify/verify-mobile-sticky-export.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:mobile-sticky-export 失败'); finish(1)
}
if (!run('P2-65 补：canOps 页脚入口显隐（运营可见直达 #/ops，非运营不进 DOM）', 'bun', ['scripts/verify/verify-ops-entry.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:ops-entry 失败'); finish(1)
}
if (!run('P2-62 导出能力全不可用态：降级面板可读 + 按钮禁用 + 正常态恢复', 'bun', ['scripts/verify/verify-export-unsupported.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:export-unsupported 失败'); finish(1)
}
if (!run('P2-74 卡面新模板渲染冒烟（极光/糖果/花信：有层次 + 有动画 + 无野键）', 'bun', ['scripts/verify/verify-card-templates.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:card-templates 失败'); finish(1)
}
if (!run('E-01 多球墙面贴纸防压扁（强拍运镜俯仰不突增、像素纵横比稳定）', 'node', ['scripts/verify/verify-wall-stability.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:wall-stability 失败'); finish(1)
}
if (!run('v3.203 效果模式浏览器回归（经典默认 / 多球实验标识 / 三步出片引导）', 'node', ['scripts/verify/verify-render-mode-browser.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:render-mode:browser 失败'); finish(1)
}
if (!run('v3.200 编排台控制面板重设计（常驻播放坞 + 分组导航 + 漏迁样式补齐 + 紧凑排版）', 'node', ['scripts/verify/verify-control-panel.mjs'], true, true)) {
  console.error('\n✗ verify:all：verify:control-panel 失败'); finish(1)
}
console.log('\n✓ verify:all 全量通过（含浏览器抽帧与端到端导出）')
finish(0)

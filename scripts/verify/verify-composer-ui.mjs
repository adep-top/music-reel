// P2-82 音乐台重设计静态结构门禁（不联网）：
// 一屏双栏表单 + 常驻操作栏 + 生成控制台动画/进度/剩余时间 + 刷新续查 + 后端进度透出。
// 运行：bun run verify:composer-ui
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

let fails = 0
const ok = (c, m) => { if (c) console.log('  ✓', m); else { fails++; console.error('  ✗', m) } }
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const composer = read('../../web/src/pages/Composer.vue')
const songs = read('../../functions/songs.ts')
const progress = read('../../functions/_shared/aiProgress.ts')
const css = read('../../web/src/style.css')

console.log('\n== 1. 一屏双栏表单与常驻操作栏 ==')
for (const id of ['ai-prompt', 'ai-lyrics', 'ai-dur', 'ai-title']) {
  ok(composer.includes(`id="${id}"`), `保留表单字段 #${id}`)
}
ok(composer.includes('class="ai-form-grid"') && composer.includes('class="ai-form-col"'), '核心表单改双栏紧凑布局')
ok(composer.includes('class="gen-dock"') && composer.includes('position: sticky; top: calc(var(--topbar-h, 62px) + 10px)'), '生成操作栏吸顶常驻（按钮与提示词同屏可见）')
ok(composer.includes('data-testid="ai-generate-btn"') && composer.includes('class="btn-fill"'), '生成按钮内嵌进度填充条')
ok(composer.includes('data-testid="ai-gen-dock"') && composer.includes('data-testid="ai-gen-eta"'), '操作栏给出预计剩余与已用时间')
ok(composer.includes('position: sticky; top: auto; bottom: 10px'), '移动端改为吸底常驻（窄屏表单首屏可见按钮）')
ok(!composer.includes('setInterval(async'), '轮询继续串行 setTimeout，无并发 setInterval(async')

console.log('\n== 2. 生成控制台动画、进度与剩余时间 ==')
for (const token of ['data-testid="ai-gen-console"', 'class="gc-orbit"', 'class="gc-ring"', 'class="gc-arc"',
  'data-testid="ai-eta"', 'data-testid="ai-elapsed"', 'class="gc-bar"', 'class="gc-steps"', 'genRingOffset', 'genEtaText', 'genElapsedText']) {
  ok(composer.includes(token), `控制台包含 ${token}`)
}
ok(composer.includes('estimated') && composer.includes('进度与剩余时间按已用时间估算'), '估算进度明确标注「预计」，不冒充服务商真值')
ok(composer.includes('applyServerProgress') && composer.includes('tickGen') && composer.includes('startGenTicker'), '服务端真值优先 + 客户端每秒平滑推进')
ok(composer.includes('savePendingSong') && composer.includes('resumePendingSong') && composer.includes('clearPendingSong'), '刷新页面自动续查未完成任务')
ok(composer.includes('AI 正在谱曲') && composer.includes('串行轮询') && composer.includes('setTimeout(run, delay)'), '保留既有轮询文案与串行契约')
ok(composer.includes('AI 正在谱曲 · 预计还需${genEtaText.value}'), '轮询状态行实时带出剩余时间')

console.log('\n== 3. 后端进度字段（不改 DB schema） ==')
ok(progress.includes('export function calcAiProgress') && progress.includes('export function providerProgressFromFeed'), '进度纯函数与 provider feed 解析可单测')
ok(songs.includes("from './_shared/aiProgress'") && songs.includes('songWithProgress('), '生成与轮询响应统一透出 progress')
ok(songs.includes('calcAiProgress(r, Date.now(), provider || null)') && songs.includes('providerProgressFromFeed(feed)'), '按 created_at 与 provider 真值计算等待/剩余')
ok(!read('../../database/schema.sql').includes('progress_stage'), '未新增数据库列，无需线上迁移')

console.log('\n== 4. 设计系统兼容与占位文案 ==')
ok(css.includes('--grad') && css.includes('--topbar-h'), '沿用 Aurora Glass 变量与顶栏高度变量')
ok(composer.includes('@media (prefers-reduced-motion: reduce)'), '尊重系统减少动画偏好')
ok(composer.includes('gen.stage === \'idle\'') && composer.includes("return '1–3 分钟'"), '空闲态展示真实口径「1–3 分钟」而非具体倒计时')

if (fails) { console.error(`\n✗ verify:composer-ui 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:composer-ui 全部通过')

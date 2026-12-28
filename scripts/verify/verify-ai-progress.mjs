// P2-82 AI 生成进度与预计剩余时间：纯函数门禁（假时钟，不联网）。
// 运行：bun run verify:ai-progress
import { calcAiProgress, providerProgressFromFeed, AI_GEN_TARGET_SEC } from '../../functions/_shared/aiProgress.ts'

let fails = 0
const ok = (c, m) => { if (c) console.log('  ✓', m); else { fails++; console.error('  ✗', m) } }
const T0 = 1_700_000_000_000
const row = (status, extra = {}) => ({ status, created_at: T0, external_id: null, ...extra })
const at = (sec) => T0 + sec * 1000

console.log('\n== 1. 提交与谱曲阶段（provider 未给真值 → 诚实估算） ==')
const p0 = calcAiProgress(row('running'), at(0))
ok(p0.stage === 'submitting' && p0.pct === 6, `0s 提交阶段 pct=6（${p0.pct}）`)
ok(p0.estimated === true && p0.etaSec === AI_GEN_TARGET_SEC, `0s 标注估算且预计 ${p0.etaSec}s`)
const p30 = calcAiProgress(row('running', { external_id: 'ext_1' }), at(30))
ok(p30.stage === 'composing' && p30.pct > p0.pct && p30.pct < 90, `30s 谱曲阶段单调递增 pct=${p30.pct}`)
ok(p30.etaSec === 65 && p30.estimated === true, `30s 预计剩余 65s（${p30.etaSec}）`)
const p60 = calcAiProgress(row('running', { external_id: 'ext_1' }), at(60))
const p180 = calcAiProgress(row('running', { external_id: 'ext_1' }), at(180))
ok(p0.pct < p30.pct && p30.pct < p60.pct && p60.pct < p180.pct, '进度随已用时间单调前进')
ok(p180.pct <= 90 && p180.etaSec >= 5, `长等待仍不提前报 100%（pct=${p180.pct}, eta=${p180.etaSec}）`)
ok(p180.elapsedSec === 180, '已用秒数取真实墙钟差')

console.log('\n== 2. 终态与失败 ==')
const done = calcAiProgress(row('succeeded', { external_id: 'ext_1' }), at(45))
ok(done.stage === 'ready' && done.pct === 100 && done.etaSec === 0, '成功落定 100% / 0s')
const fail = calcAiProgress(row('failed', { external_id: 'ext_1' }), at(45))
ok(fail.stage === 'failed' && fail.etaSec === null, '失败不残留剩余时间')

console.log('\n== 3. provider 真值进度优先 ==')
const feed = providerProgressFromFeed({ status: 'processing', progress: 60, remaining_seconds: 22 })
ok(feed.progress === 60 && feed.etaSec === 22, '解析 feed progress / remaining_seconds')
const real = calcAiProgress(row('running', { external_id: 'ext_1' }), at(30), feed)
ok(real.pct > p30.pct && real.pct <= 92 && real.estimated === false, `provider 真值进度覆盖估算（pct=${real.pct}, estimated=${real.estimated}）`)
ok(real.etaSec === 22, 'provider 真值 ETA 透传')
const odd = providerProgressFromFeed({ progress: -10, eta: 99999 })
ok(odd.progress === 0 && odd.etaSec === 240, '异常进度/ETA 夹到合法范围')

console.log('\n== 4. 边界：缺 created_at / 零进度 ==')
const noTime = calcAiProgress({ status: 'running', external_id: null }, at(10))
ok(noTime.elapsedSec === 0 && Number.isFinite(noTime.pct) && Number.isFinite(noTime.etaSec), '缺 created_at 不产生 NaN')

if (fails) { console.error(`\n✗ verify:ai-progress 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:ai-progress 全部通过')

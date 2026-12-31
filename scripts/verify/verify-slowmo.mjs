// E-09 超丝滑慢动作预览：档位 / 预览时间缩放 / 音频与导出口径 / 移动端入口。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const drop = read('../../web/src/pages/Drop.vue')
const playback = read('../../web/src/components/drop/PlaybackControls.vue')

console.log('\n== 1. 播放档位 ==')
ok(drop.includes('const playbackSpeed = ref(1)'), '默认 1×')
ok(playback.includes('v-for="rate in [0.25, 0.5, 1]"'), '提供 0.25× / 0.5× / 1×（已抽入 PlaybackControls 组件）')
ok(drop.includes("rate === .25 || rate === .5 ? rate : 1"), '非法档位回落 1×')
ok(playback.includes('data-testid="speed-control"') && playback.includes(':data-testid="`speed-${rate}`"'), '慢放控件可定位（已抽入 PlaybackControls 组件）')

console.log('\n== 2. 预览时间与音频口径 ==')
ok(drop.includes('(performance.now() - clockStart) / 1000) * playbackSpeed.value'), '时钟只缩放预览画面')
ok(drop.includes('audio.currentTime = a'), '音频仍按原速对轨')
ok(drop.includes('audio.play().catch'), '音频失败时只用时钟，不伪装变调')
ok(!drop.includes('playbackRate'), '不改音频 playbackRate')
ok(playback.includes('0.25× / 0.5× 只慢放画面，不伪装变调原声'), '口径明示用户（已抽入 PlaybackControls 组件）')

console.log('\n== 3. 导出不慢放 ==')
ok(drop.includes('startSec + ms / 1000') || read('../../web/src/render/marbleDrop.js').includes('startSec + ms / 1000'), '导出仍逐帧原速')
ok(!drop.includes('exportFrameSpeed') && !drop.includes('playbackSpeed.value *'), '播放速度不进导出链路')

console.log('\n== 4. 移动端入口 ==')
ok(drop.includes('.speed-chip { min-height: 30px; padding: 3px 8px'), '触控目标合理')
ok(drop.includes('.speed-row { display: flex; flex-wrap: wrap'), '窄屏可换行')

console.log('\n== 5. 门禁串入 ==')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:slowmo'] === 'string', 'package.json 提供 verify:slowmo')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-slowmo.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:slowmo 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:slowmo 全部通过')

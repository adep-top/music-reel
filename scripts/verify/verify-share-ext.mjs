// E-26/E-27/E-28 分享扩展：创作者主页接口+路由 / 嵌入代码 / 海报本地生成 / 门禁串入。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. E-26 创作者主页 ==')
const share = read('../../functions/share.ts')
ok(share.includes("segs[0] === 'public-works'"), 'share.ts 提供 public-works 接口')
ok(share.includes('visitorRequiredResp'), '公开作品接口要求登录访客')
ok(share.includes('r.status === ') && share.includes("'active'"), '只返回主动公开作品')
ok(share.includes('currentMedia(video)'), '只返回成片可用作品')
const pubStart = share.indexOf('public-works')
const pubBlock = share.slice(pubStart, pubStart + 1700)
ok(!/account_ref|visitor_id/.test(pubBlock), '公开作品接口不泄露归属')
const router = read('../../web/src/router.js')
ok(router.includes("path: '/profile'"), '路由提供 /profile')
ok(router.includes("import('./pages/Profile.vue')"), 'Profile 懒加载')
const profile = read('../../web/src/pages/Profile.vue')
ok(profile.includes('publicWorks'), 'Profile 调用 publicWorks')
ok(profile.includes('RouterLink'), 'Profile 卡片跳作品')

console.log('\n== 2. E-27 作品嵌入 ==')
const dialog = read('../../web/src/components/ShareDialog.vue')
ok(dialog.includes('share-embed-code'), '分享弹层提供嵌入代码')
ok(dialog.includes('<iframe'), '嵌入代码为 iframe')
ok(dialog.includes('copyEmbed'), '可复制嵌入代码')

console.log('\n== 3. E-28 音乐可视化海报 ==')
ok(dialog.includes('downloadPoster'), '分享弹层提供海报下载')
ok(dialog.includes('composePoster'), '海报本地拼装')
ok(dialog.includes('drawQrToCanvas'), '海报使用本地二维码')
ok(dialog.includes('1080'), '海报竖版 1080 宽')

console.log('\n== 4. 门禁 ==')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:share-ext'] === 'string', 'package.json 提供 verify:share-ext')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-share-ext.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:share-ext 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:share-ext 全部通过')

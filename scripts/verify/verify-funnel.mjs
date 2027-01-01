// v3.206 转化漏斗埋点：事件白名单两端同源、UI 六处接线、服务端鉴权口径、schema 落库、门禁串入。
// 只做源码级断言（不发请求、不建真数据），本地/CI 均可跑。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 事件白名单两端同源 ==')
const client = read('../../web/src/funnel.js')
const server = read('../../functions/funnel.ts')
const clientEvs = (client.match(/FUNNEL_EVENTS = \[([^\]]+)\]/) || [])[1]?.replace(/[^A-Za-z_]/g, ' ').trim().split(/\s+/).filter(Boolean) || []
const serverEvs = (server.match(/ALLOWED = new Set\(\[([^\]]+)\]\)/) || [])[1]?.replace(/[^A-Za-z_]/g, ' ').trim().split(/\s+/).filter(Boolean) || []
ok(clientEvs.length >= 6 && serverEvs.length >= 6, `白名单已定义（client ${clientEvs.length} / server ${serverEvs.length} 项）`)
ok(JSON.stringify(clientEvs) === JSON.stringify(serverEvs), `两端事件一致：${clientEvs.join(' / ')}`)

console.log('\n== 2. 客户端：尽力而为 + 本地缓冲 + 离屏上送 ==')
ok(/export function trackFunnel/.test(client), '导出 trackFunnel')
ok(/FUNNEL_MAX/.test(client) && /FUNNEL_FLUSH_AT/.test(client), 'ring-buffer 上限与批量阀值')
ok(/localStorage/.test(client) && /pagehide/.test(client) && /visibilitychange/.test(client), '本地缓冲 + 页面隐藏/卸载上送')
ok(/\/api\/funnel/.test(client) && /keepalive/.test(client), '批量上送 POST /api/funnel（keepalive）')
ok(client.includes('.catch(() => undefined)'), '失败静默（不中断主流程）')

console.log('\n== 3. 服务端：鉴权口径 + 校验收口 ==')
ok(/resolveIdentity/.test(server) && /SESSION_INVALID/.test(server), 'visitor/owner 取自身份层，不信任请求体')
ok(/METHOD_NOT_ALLOWED/.test(server) && /BAD_EVENTS/.test(server) && /BAD_EVENT_NAME/.test(server), '方法/批量/事件名校验收口')
ok(/try \{/.test(server) && /catch/.test(server) && /ok: false, saved: 0/.test(server), '落库异常静默返回（不 500 阻断）')

console.log('\n== 4. UI 接线（六事件） ==')
const home = read('../../web/src/pages/Home.vue')
const composer = read('../../web/src/pages/Composer.vue')
const aiConfig = read('../../web/src/components/AiConfigDialog.vue')
const drop = read('../../web/src/pages/Drop.vue')
const gallery = read('../../web/src/pages/Gallery.vue')
ok(home.includes("trackFunnel('demo_open'"), 'Home：进入示例 demo_open')
ok(composer.includes("trackFunnel('demo_open'"), 'Composer：进入示例 demo_open')
ok(aiConfig.includes("trackFunnel('demo_open'"), 'AiConfigDialog：进入示例 demo_open')
ok(drop.includes("trackFunnel('play'"), 'Drop：播放 play')
ok(drop.includes("trackFunnel('rebuild'"), 'Drop：换一套 rebuild')
ok(drop.includes("trackFunnel('export_start'"), 'Drop：开始导出 export_start')
ok(drop.includes("trackFunnel('export_done'"), 'Drop：导出成功 export_done')
ok(drop.includes("trackFunnel('share_open'"), 'Drop：分享 share_open')
ok(gallery.includes("trackFunnel('share_open'"), 'Gallery：分享 share_open')

console.log('\n== 5. schema 落库 ==')
const schema = read('../../database/schema.sql')
ok(/CREATE TABLE IF NOT EXISTS funnel_events/.test(schema), 'funnel_events 表定义')
ok(/idx_funnel_events_owner/.test(schema) && /idx_funnel_events_visitor/.test(schema) && /idx_funnel_events_event/.test(schema), 'visitor/owner/event 三级索引')

console.log('\n== 6. 门禁 ==')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:funnel'] === 'string', 'package.json 提供 verify:funnel')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-funnel.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:funnel 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:funnel 全部通过')

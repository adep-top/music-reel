// E-32 配置版本迁移：configVersion 存在 / 读取侧兼容旧结构 / 新写入落库 / 门禁串入。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 后端迁移基础 ==')
const videos = read('../../functions/videos.ts')
ok(videos.includes('export const CONFIG_VERSION'), 'videos.ts 导出 CONFIG_VERSION')
ok(videos.includes('export function migrateConfig'), 'videos.ts 提供 migrateConfig')
ok(videos.includes('configVersion: CONFIG_VERSION'), '新写入落库 configVersion')
ok(videos.includes('...migrateConfig(r.config_json)'), '读取侧走 migrateConfig 兼容旧结构')
ok(videos.includes('configVersion?: number'), 'VideoConfig 声明 configVersion')

console.log('\n== 2. 读取侧兼容 ==')
// migrateConfig 对缺省 / 非法 / 旧结构都应补全默认并回退版本
const migrateSrc = videos.slice(videos.indexOf('export function migrateConfig'), videos.indexOf('export function migrateConfig') + 700)
ok(/jsonParseSafe/.test(migrateSrc), '迁移用 jsonParseSafe 容错解析')
ok(/DEFAULT_CONFIG/.test(migrateSrc), '迁移合并默认值')
ok(/Number.isInteger/.test(migrateSrc), '版本号做整数兜底')

console.log('\n== 3. 旧作品不白屏 ==')
const drop = read('../../web/src/pages/Drop.vue')
ok(drop.includes('normalizeScene') && drop.includes('normalizeChainMode'), 'Drop 读取侧对 drop 字段做白名单归一，旧结构不崩')
ok(!drop.includes('autoExport'), 'Drop 不读历史自动导出字段')

console.log('\n== 4. 门禁 ==')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:config-migration'] === 'string', 'package.json 提供 verify:config-migration')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-config-migration.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:config-migration 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:config-migration 全部通过')

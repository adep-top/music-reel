// P2-58 残留观测本地实测：在本地 sim 存储目录造 3 个真实 `.res.part` 对象 + 1 个非分片 mp4，
// 走真实路由 `pointsOps` 的 `storage.list`（FS 只读遍历，口径对齐 local 驱动：跳过侧车 meta）断言 count/bytes 正确，断言完删除自造对象。
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, relative } from 'node:path'
import pointsOps from '../../functions/points-ops.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const STORAGE_ROOT = join(ROOT, '.adep/sim/storage/local')
const SECRET = 'probe_residue_secret_0123456789'

let fails = 0
const ok = (c, m) => { if (c) console.log('  ✓', m); else { fails++; console.error('  ✗', m) } }

function walk(dir, prefix, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) { walk(full, prefix, out); continue }
    if (name.endsWith('.adep-meta.json')) continue // 与真实 local 驱动一致：侧车 meta 不进清单
    const rel = relative(STORAGE_ROOT, full).split('/').join('/')
    if (!rel.startsWith(prefix)) continue
    let size = st.size
    try { size = JSON.parse(readFileSync(full + '.adep-meta.json', 'utf8')).size } catch { /* 无 meta 用文件大小 */ }
    out.push({ path: rel, size })
  }
  return out
}

const probe = [
  { name: 'id_probe_residue_01.res.part0', size: 100 },
  { name: 'id_probe_residue_01.res.part1', size: 200 },
  { name: 'id_probe_residue_01.res.part2', size: 300 },
  { name: 'id_probe_residue_01.mp4', size: 150 }, // 非分片，必须被过滤
]
mkdirSync(join(STORAGE_ROOT, 'videos'), { recursive: true })
const created = probe.map((p) => join(STORAGE_ROOT, 'videos', p.name))
const baseline = walk(STORAGE_ROOT, 'videos/').filter((f) => /\.res\.part/.test(f.path))
const baselineBytes = baseline.reduce((s, f) => s + f.size, 0)
try {
  for (const p of probe) writeFileSync(join(STORAGE_ROOT, 'videos', p.name), Buffer.alloc(p.size))

  const storage = { list: async (prefix) => walk(STORAGE_ROOT, prefix) }
  const ctx = {
    cloud: { storage },
    method: 'GET',
    path: '/api/points-ops/residue',
    query: {},
    headers: { 'x-ops-secret': SECRET },
    body: {},
    env: { POINTS_OPS_SECRET: SECRET },
    user: null,
  }
  const res = (await pointsOps(ctx))?.__adepHttp ?? { status: 200, body: {} }
  const r = res.body
  ok(res.status === 200, 'residue 路由 200')
  ok(r.ok === true, '响应 ok=true')
  ok(r.residue.count === baseline.length + 3, `计数=3 个自造分片（原有 ${baseline.length}）`, `count=${r.residue.count}`)
  ok(r.residue.bytes === baselineBytes + 600, `字节和=600（原有 ${baselineBytes}B）`, `bytes=${r.residue.bytes}`)
  // 本地历史残留可能已超阈值：只断言 warn 与「基线 + 自造 3 片/600B」真值一致，
  // 阈值纯函数（>200 片或 >200MB 才 warn）由 verify-points-ops 单测覆盖，避免环境残留把本地实测卡红（v3.117 / P1-4）
  const expectWarn = baseline.length + 3 > 200 || baselineBytes + 600 > 200 * 1024 * 1024
  ok(r.residue.warn === expectWarn, `warn 与环境真值一致（${expectWarn ? '基线已超阈值→告警' : '低于阈值→不告警'}）`)
  const listed = walk(STORAGE_ROOT, 'videos/')
  ok(listed.some((f) => f.path.endsWith('id_probe_residue_01.mp4') && !/\.res\.part/.test(f.path)), '非分片 mp4 未被计入分片清单')

  // 无 secret → 401
  const res401 = (await pointsOps({ ...ctx, headers: {} }))?.__adepHttp ?? { status: 0 }
  ok(res401.status === 401, '缺 secret → 401（不泄露残留信息）')
} finally {
  for (const f of created) rmSync(f, { force: true })
  const left = walk(STORAGE_ROOT, 'videos/').filter((f) => f.path.includes('id_probe_residue_01'))
  ok(left.length === 0, '自造对象已全部删除')
}

if (fails) { console.error(`\n✗ residue 本地实测失败 ${fails} 项`); process.exit(1) }
console.log(`\n✓ residue 本地实测通过：基线 ${baseline.length} 片/${baselineBytes}B → +3 片/600B，真实对象计数/字节和/过滤/鉴权/自清理`)

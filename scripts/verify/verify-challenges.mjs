// E-29 每周主题挑战：主题发布/结束/投稿/投稿列表/归属隔离/不自动公开草稿/管理员鉴权。
// 运行：bun run verify:challenges（不联网，mock DB + storage）。
import challenges from '../../functions/challenges.ts'

let fails = 0
const ok = (c, m) => { if (c) console.log('  ✓', m); else { fails++; console.error('  ✗', m) } }

const SECRET = 'ops-secret-for-test'
const NOW = Date.now()

function makeDb(seed = {}) {
  const tables = new Map()
  const cmp = (r, [c, op, v]) => {
    const x = r[c]
    switch (op) {
      case '=': return x === v
      case '!=': return x !== v
      case '<': return x != null && Number(x) < Number(v)
      case '<=': return x != null && Number(x) <= Number(v)
      case '>': return x != null && Number(x) > Number(v)
      case '>=': return x != null && Number(x) >= Number(v)
      case 'in': return Array.isArray(v) && v.includes(x)
      default: return false
    }
  }
  const mk = (name) => {
    let filters = []
    const rows = tables.get(name) || tables.set(name, new Map()).get(name)
    const q = {
      where(col, a, b) { filters.push(arguments.length >= 3 ? [col, a, b] : [col, '=', a]); return q },
      orderBy() { return q },
      limit() { return q },
      async get() { const l = [...rows.values()].filter((r) => filters.every((f) => cmp(r, f))); return l.map((r) => ({ ...r })) },
      async first() { const l = [...rows.values()].filter((r) => filters.every((f) => cmp(r, f))); return l[0] ? { ...l[0] } : null },
      async update(patch) { for (const r of rows.values()) if (filters.every((f) => cmp(r, f))) Object.assign(r, patch); return 1 },
      async delete() { for (const k of [...rows.keys()]) { const r = rows.get(k); if (filters.every((f) => cmp(r, f))) rows.delete(k) } return 1 },
      async insert(row) { rows.set(row.id ?? row.code ?? `${name}_${rows.size + 1}`, { ...row }) },
      rows: () => [...rows.values()],
    }
    return q
  }
  const db = { table: (n) => mk(n) }
  for (const [name, rows] of Object.entries(seed)) for (const r of rows) db.table(name).insert(r)
  return db
}
const storage = { upload: async () => {}, getUrl: async (p) => ({ url: `https://adep.top/files/${encodeURIComponent(p)}` }), list: async () => [], remove: async () => {} }
function call(db, { method = 'GET', path = '/api/challenges', body = {}, headers = {}, query = {} } = {}) {
  return challenges({ cloud: { db, storage }, method, path, query, headers, body, env: { POINTS_OPS_SECRET: SECRET }, files: [], user: null })
}
const resp = (r) => r?.__adepHttp ?? { status: 200, headers: {}, body: r }

const OWNER = 'v_owner_aaa1111'
const OTHER = 'v_other_bbb2222'
const VIDEO = { id: 'id_video001', visitor_id: OWNER, title: '云端音乐盒 MV', config_json: JSON.stringify({ exportDurationMs: 30000 }), cover_url: 'videos/id_video001-cover.jpg', created_at: NOW, updated_at: NOW }
const SHARE = { code: 'ABCD1234', video_id: VIDEO.id, owner: OWNER, status: 'active', title_snapshot: VIDEO.title, meta_json: '{}', media_json: '{}', created_at: NOW, revoked_at: null }

async function seedTheme(db, { open = true } = {}) {
  const theme = await db.table('theme_challenges').insert({
    id: 'theme-1', title: '云端音乐盒', description: '围绕云端场景创作', start_at: NOW, end_at: open ? NOW + 7 * 86400000 : NOW - 10000000000000, scene: '云端音乐盒', cover_url: null, created_at: NOW, updated_at: NOW,
  })
  return theme
}

console.log('\n== 1. 管理员发布主题 ==')
{
  const db = makeDb()
  const r = resp(await call(db, { method: 'POST', path: '/api/challenges', body: { title: '云端音乐盒', description: '围绕云端场景创作', startAt: NOW, endAt: NOW + 86400000, scene: '云端音乐盒' }, headers: { 'x-ops-secret': SECRET } }))
  ok(r.status === 200 && r.body.ok === true && r.body.id, '发布主题 200 且返回 id')
  const row = db.table('theme_challenges').rows()[0]
  ok(row && row.title === '云端音乐盒' && row.start_at === NOW && row.end_at === NOW + 86400000, '主题落库：标题/起止时间')
  const bad = resp(await call(db, { method: 'POST', path: '/api/challenges', body: { title: 'x', startAt: NOW, endAt: NOW }, headers: { 'x-ops-secret': SECRET } }))
  ok(bad.status === 400 && bad.body.error === 'BAD_WINDOW', '结束须晚于开始 → 400 BAD_WINDOW')
  const noSecret = resp(await call(db, { method: 'POST', path: '/api/challenges', body: { title: 'x', startAt: NOW, endAt: NOW + 1000 }, headers: { 'x-ops-secret': 'wrong' } }))
  ok(noSecret.status === 401 && noSecret.body.error === 'OPS_UNAUTHORIZED', '错误密钥 → 401 OPS_UNAUTHORIZED')
}

console.log('\n== 2. 公开读：当前 + 近期主题 ==')
{
  const db = makeDb()
  await seedTheme(db, { open: true })
  await db.table('theme_challenges').insert({ id: 'theme-2', title: '赛博都市', description: '', start_at: NOW - 86400000, end_at: NOW - 1000, scene: '赛博都市', created_at: NOW, updated_at: NOW })
  const r = resp(await call(db, { method: 'GET', path: '/api/challenges' }))
  ok(r.status === 200 && r.body.ok === true, 'GET /api/challenges 200')
  ok(r.body.current && r.body.current.id === 'theme-1' && r.body.current.open === true, '当前主题 = 进行中的 theme-1')
  ok(r.body.recent.some((t) => t.id === 'theme-2' && t.open === false), '近期主题含已结束的 theme-2')
  ok(JSON.stringify(r.body).includes('owner') === false, '主题响应不含 owner 字段')
}

console.log('\n== 3. 投稿：归属校验 + 不自动公开草稿 ==')
{
  const db = makeDb({ videos: [VIDEO], video_shares: [SHARE] })
  await seedTheme(db)
  const ok1 = resp(await call(db, { method: 'POST', path: '/api/challenges/submit/theme-1', body: { code: 'ABCD1234' }, headers: { 'x-visitor-id': OWNER } }))
  ok(ok1.status === 200 && ok1.body.ok === true, '归属访客投稿自己的公开作品 200')
  const sub = db.table('theme_submissions').rows()[0]
  ok(sub && sub.theme_id === 'theme-1' && sub.owner === OWNER && sub.code === 'ABCD1234', '投稿行记录 theme/owner/code（不携带音频歌词）')

  const other = resp(await call(db, { method: 'POST', path: '/api/challenges/submit/theme-1', body: { code: 'ABCD1234' }, headers: { 'x-visitor-id': OTHER } }))
  ok(other.status === 404 && other.body.error === 'SHARE_NOT_FOUND', '跨访客投稿他人作品 → 404（不泄露存在性）')

  const noShare = resp(await call(db, { method: 'POST', path: '/api/challenges/submit/theme-1', body: { code: 'NOPE0000' }, headers: { 'x-visitor-id': OWNER } }))
  ok(noShare.status === 404 && noShare.body.error === 'SHARE_NOT_FOUND', '未公开分享的作品投稿 → 404')
}

console.log('\n== 4. 投稿列表：按访客聚合、不泄露归属 ==')
{
  const db = makeDb({ videos: [VIDEO], video_shares: [SHARE] })
  await seedTheme(db)
  await db.table('theme_submissions').insert({ id: 's1', theme_id: 'theme-1', owner: OWNER, code: 'ABCD1234', created_at: NOW })
  await db.table('theme_submissions').insert({ id: 's2', theme_id: 'theme-1', owner: OTHER, code: 'ABCD1234', created_at: NOW + 1 })
  const r = resp(await call(db, { method: 'GET', path: '/api/challenges/theme-1/submissions' }))
  ok(r.status === 200 && r.body.items.length === 2, '投稿列表返回两位访客各一件作品')
  ok(r.body.items.every((i) => i.code === 'ABCD1234'), '投稿摘要按 share code 聚合')
  ok(JSON.stringify(r.body).includes(OWNER) === false && JSON.stringify(r.body).includes(OTHER) === false, '投稿列表不泄露访客 id')
  ok(r.body.items[0].title === '云端音乐盒 MV', '投稿摘要含作品标题')
}

console.log('\n== 5. 主题结束：不再接受新投稿 ==')
{
  const db = makeDb({ videos: [VIDEO], video_shares: [SHARE] })
  await seedTheme(db, { open: false })
  const r = resp(await call(db, { method: 'POST', path: '/api/challenges/submit/theme-1', body: { code: 'ABCD1234' }, headers: { 'x-visitor-id': OWNER } }))
  ok(r.status === 400 && r.body.error === 'THEME_CLOSED', '已结束主题投稿 → 400 THEME_CLOSED')
  const end = resp(await call(db, { method: 'DELETE', path: '/api/challenges/theme-1', headers: { 'x-ops-secret': SECRET } }))
  ok(end.status === 200 && end.body.ok === true, '管理员结束主题 200')
  const closed = resp(await call(db, { method: 'POST', path: '/api/challenges/submit/theme-1', body: { code: 'ABCD1234' }, headers: { 'x-visitor-id': OWNER } }))
  ok(closed.status === 400 && closed.body.error === 'THEME_CLOSED', '手动结束后投稿 → 400 THEME_CLOSED')
}

console.log('\n== 6. 每访客投稿上限 ==')
{
  const db = makeDb({ videos: [VIDEO], video_shares: [SHARE] })
  await seedTheme(db)
  for (let i = 0; i < 3; i++) {
    await db.table('theme_submissions').insert({ id: `s${i}`, theme_id: 'theme-1', owner: OWNER, code: 'ABCD1234', created_at: NOW + i })
  }
  const r = resp(await call(db, { method: 'POST', path: '/api/challenges/submit/theme-1', body: { code: 'ABCD1234' }, headers: { 'x-visitor-id': OWNER } }))
  ok(r.status === 400 && r.body.error === 'SUBMIT_LIMIT', '每主题最多 3 次投稿 → 400 SUBMIT_LIMIT')
}

console.log('\n== 7. 门禁与静态约束 ==')
{
  const schema = (await import('node:fs')).readFileSync(new URL('../../database/schema.sql', import.meta.url), 'utf8')
  ok(schema.includes('CREATE TABLE IF NOT EXISTS theme_challenges'), 'schema 含 theme_challenges 表')
  ok(schema.includes('CREATE TABLE IF NOT EXISTS theme_submissions'), 'schema 含 theme_submissions 表')
  const src = (await import('node:fs')).readFileSync(new URL('../../functions/challenges.ts', import.meta.url), 'utf8')
  ok(src.includes('x-ops-secret'), '管理员写接口走 x-ops-secret')
  ok(src.includes("segs[0] === 'submit'"), '投稿路由挂在 challenges/submit/:id')
  ok(src.includes("segs[segs.length - 1] === 'submissions'"), '投稿列表路由挂在 challenges/:id/submissions')
  const router = (await import('node:fs')).readFileSync(new URL('../../web/src/router.js', import.meta.url), 'utf8')
  ok(router.includes("path: '/challenges'"), '前端路由提供 /challenges')
  ok(router.includes("import('./pages/Challenges.vue')"), 'Challenges 懒加载')
}

if (fails) { console.error(`\n✗ verify:challenges 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:challenges 全部通过')

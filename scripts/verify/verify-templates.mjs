// E-30 模板市场 · 社区模板：发布 / 白名单清洗 / 版本 / 下架 / 举报去重 / 归属隔离 / 不泄露归属。
// 运行：bun run verify:templates（不联网，mock DB）。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import templates from '../../functions/templates.ts'

let fails = 0
const ok = (c, m) => { if (c) console.log('  ✓', m); else { fails++; console.error('  ✗', m) } }
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const NOW = Date.now()
const OWNER = 'v_owner_aaa1111'
const OTHER = 'v_other_bbb2222'
const THIRD = 'v_third_ccc3333'

function makeDb(seed = {}) {
  const tables = new Map()
  const cmp = (r, [c, op, v]) => {
    const x = r[c]
    switch (op) {
      case '=': return x === v
      case '!=': return x !== v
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
      async get() { return [...rows.values()].filter((r) => filters.every((f) => cmp(r, f))).map((r) => ({ ...r })) },
      async first() { const l = [...rows.values()].filter((r) => filters.every((f) => cmp(r, f))); return l[0] ? { ...l[0] } : null },
      async update(patch) { for (const r of rows.values()) if (filters.every((f) => cmp(r, f))) Object.assign(r, patch); return 1 },
      async delete() { for (const k of [...rows.keys()]) { const r = rows.get(k); if (filters.every((f) => cmp(r, f))) rows.delete(k) } return 1 },
      async insert(row) { rows.set(row.id ?? `${name}_${rows.size + 1}`, { ...row }) },
    }
    return q
  }
  const db = { table: (n) => mk(n) }
  for (const [name, rows] of Object.entries(seed)) for (const r of rows) db.table(name).insert(r)
  return db
}

function call(db, { method = 'GET', path = '/api/templates', body = {}, headers = {}, query = {} } = {}) {
  return templates({ cloud: { db, storage: {} }, method, path, query, headers, body, env: {}, files: [] })
}
const resp = (r) => r?.__adepHttp ?? { status: 200, headers: {}, body: r }

const PRIVATE_CONFIG = {
  style: 'cosmic', material: 'crystal', camera: 'cinema',
  instrument: { mode: 'auto', map: { piano: 'blue' } },
  split: 'bands', balls: 2, disabledBands: [1, 1, 9],
  ensemble: { enabled: true, relay: false, input: 'mix', maxTracks: 4, sound: true, edits: { x: 1 }, gains: { x: 2 } },
  lyrics: '私有歌词不能进模板', sections: [{ startMs: 0 }], onsets: [1, 2, 3], owner: OWNER, songId: 'id_secret',
  audioUrl: '/uploads/private.m4a',
}

console.log('\n== 1. 发布：标题校验 + 白名单清洗 + 版本 1 ==')
{
  const db = makeDb()
  const bad = resp(await call(db, { method: 'POST', body: { title: '   ', config: PRIVATE_CONFIG }, headers: { 'x-visitor-id': OWNER } }))
  ok(bad.status === 400 && bad.body.error === 'BAD_TITLE', '空标题 → 400 BAD_TITLE')
  const badCfg = resp(await call(db, { method: 'POST', body: { title: 't', config: null }, headers: { 'x-visitor-id': OWNER } }))
  ok(badCfg.status === 400 && badCfg.body.error === 'BAD_CONFIG', '无效配置 → 400 BAD_CONFIG')
  const noId = resp(await call(db, { method: 'POST', body: { title: 't', config: PRIVATE_CONFIG } }))
  ok(noId.status === 401, '缺少归属 → 401')

  const pub = resp(await call(db, { method: 'POST', body: { title: '霓虹双球', description: '适合电子', config: PRIVATE_CONFIG }, headers: { 'x-visitor-id': OWNER } }))
  ok(pub.status === 200 && pub.body.ok === true && pub.body.version === 1, '发布成功且 version=1')
  const row = await db.table('community_templates').where('id', pub.body.id).first()
  const cfg = JSON.parse(row.config_json)
  ok(!('lyrics' in cfg) && !('sections' in cfg) && !('onsets' in cfg), '模板清洗掉歌词 / 分段 / 起音')
  ok(!('owner' in cfg) && !('songId' in cfg) && !('audioUrl' in cfg), '模板清洗掉归属 / 歌曲 / 音频私有字段')
  ok(cfg.style === 'cosmic' && cfg.material === 'crystal' && cfg.camera === 'cinema', '保留视觉白名单字段')
  ok(cfg.split === 'bands' && cfg.balls === 2, '保留分球白名单字段')
  ok(JSON.stringify(cfg.disabledBands) === JSON.stringify([1]), '禁用频段去重并过滤越界值')
  ok(cfg.ensemble.enabled === true && cfg.ensemble.maxTracks === 4 && cfg.ensemble.sound === true, '保留合奏白名单开关')
  ok(!('edits' in cfg.ensemble) && !('gains' in cfg.ensemble), '合奏清洗掉 edits / gains')
  ok(cfg.instrument.map.piano === 'blue', '保留乐器映射白名单')
}

console.log('\n== 2. 列表：只出已发布 + 不泄露归属 + mine 标记 ==')
{
  const db = makeDb()
  const a = resp(await call(db, { method: 'POST', body: { title: 'A', config: PRIVATE_CONFIG }, headers: { 'x-visitor-id': OWNER } }))
  const b = resp(await call(db, { method: 'POST', body: { title: 'B', config: PRIVATE_CONFIG }, headers: { 'x-visitor-id': OTHER } }))
  const list = resp(await call(db, { method: 'GET', headers: { 'x-visitor-id': OWNER } }))
  ok(list.status === 200 && list.body.items.length === 2, '公开列表返回全部已发布模板')
  const raw = JSON.stringify(list.body)
  ok(!raw.includes(OWNER) && !raw.includes(OTHER), '列表响应体不含 owner / visitor id')
  const mineA = list.body.items.find((x) => x.id === a.body.id)
  const mineB = list.body.items.find((x) => x.id === b.body.id)
  ok(mineA?.mine === true && mineB?.mine === false, '只有本人模板 mine=true')
  const anon = resp(await call(db, { method: 'GET' }))
  ok(anon.status === 200 && anon.body.items.every((x) => x.mine === false), '无身份读列表 mine 全 false')
}

console.log('\n== 3. 版本：改配置 +1，同配置不涨，非作者 404 ==')
{
  const db = makeDb()
  const pub = resp(await call(db, { method: 'POST', body: { title: 'A', config: PRIVATE_CONFIG }, headers: { 'x-visitor-id': OWNER } }))
  const id = pub.body.id
  const same = resp(await call(db, { method: 'PUT', path: `/api/templates/${id}`, body: { config: PRIVATE_CONFIG }, headers: { 'x-visitor-id': OWNER } }))
  ok(same.status === 200 && same.body.version === 1, '配置未变 → 版本不涨')
  const nextConfig = { ...PRIVATE_CONFIG, style: 'moon' }
  const bump = resp(await call(db, { method: 'PUT', path: `/api/templates/${id}`, body: { title: 'A2', config: nextConfig }, headers: { 'x-visitor-id': OWNER } }))
  ok(bump.status === 200 && bump.body.version === 2, '改配置 → 版本 +1')
  const row = await db.table('community_templates').where('id', id).first()
  ok(row.title === 'A2' && JSON.parse(row.config_json).style === 'moon', '更新标题与配置落库')
  const other = resp(await call(db, { method: 'PUT', path: `/api/templates/${id}`, body: { title: 'hack', config: PRIVATE_CONFIG }, headers: { 'x-visitor-id': OTHER } }))
  ok(other.status === 404, '非作者更新 → 404（不泄露存在性）')
}

console.log('\n== 4. 下架：作者软删除，公开列表隐藏，mine 仍可见 ==')
{
  const db = makeDb()
  const a = resp(await call(db, { method: 'POST', body: { title: 'A', config: PRIVATE_CONFIG }, headers: { 'x-visitor-id': OWNER } }))
  const id = a.body.id
  const other = resp(await call(db, { method: 'DELETE', path: `/api/templates/${id}`, headers: { 'x-visitor-id': OTHER } }))
  ok(other.status === 404, '非作者下架 → 404')
  const del = resp(await call(db, { method: 'DELETE', path: `/api/templates/${id}`, headers: { 'x-visitor-id': OWNER } }))
  ok(del.status === 200 && del.body.ok === true, '作者下架 200')
  const list = resp(await call(db, { method: 'GET', headers: { 'x-visitor-id': OWNER } }))
  ok(list.body.items.length === 0, '下架后公开列表不再展示')
  const mineList = resp(await call(db, { method: 'GET', path: '/api/templates/mine', headers: { 'x-visitor-id': OWNER } }))
  ok(mineList.body.items.length === 1 && mineList.body.items[0].status === 'removed', 'mine 仍返回已下架且 status=removed')
  const edit = resp(await call(db, { method: 'PUT', path: `/api/templates/${id}`, body: { config: PRIVATE_CONFIG }, headers: { 'x-visitor-id': OWNER } }))
  ok(edit.status === 400 && edit.body.error === 'TEMPLATE_REMOVED', '已下架模板不能编辑 → 400 TEMPLATE_REMOVED')
  const rep = resp(await call(db, { method: 'POST', path: `/api/templates/${id}/report`, body: { reason: 'x' }, headers: { 'x-visitor-id': THIRD } }))
  ok(rep.status === 404, '已下架模板不可举报 → 404')
}

console.log('\n== 5. 举报：同人同模板去重，不同人可分别举报 ==')
{
  const db = makeDb()
  const a = resp(await call(db, { method: 'POST', body: { title: 'A', config: PRIVATE_CONFIG }, headers: { 'x-visitor-id': OWNER } }))
  const id = a.body.id
  const r1 = resp(await call(db, { method: 'POST', path: `/api/templates/${id}/report`, body: { reason: '内容不当' }, headers: { 'x-visitor-id': OTHER } }))
  ok(r1.status === 200 && r1.body.already === false, '首次举报成功')
  const r2 = resp(await call(db, { method: 'POST', path: `/api/templates/${id}/report`, body: { reason: '重复' }, headers: { 'x-visitor-id': OTHER } }))
  ok(r2.status === 200 && r2.body.already === true, '同一人重复举报 → already=true（去重）')
  const r3 = resp(await call(db, { method: 'POST', path: `/api/templates/${id}/report`, body: { reason: '再次' }, headers: { 'x-visitor-id': THIRD } }))
  ok(r3.status === 200 && r3.body.already === false, '不同访客可分别举报')
  const rows = await db.table('template_reports').where('template_id', id).get()
  ok(rows.length === 2, '只落 2 条举报（同人去重）')
  const anon = resp(await call(db, { method: 'POST', path: `/api/templates/${id}/report`, body: { reason: 'x' } }))
  ok(anon.status === 401, '无归属举报 → 401')
  const missing = resp(await call(db, { method: 'POST', path: '/api/templates/not_exist/report', body: {}, headers: { 'x-visitor-id': OTHER } }))
  ok(missing.status === 404, '举报不存在的模板 → 404')
}

console.log('\n== 6. 静态约束与门禁 ==')
{
  const schema = read('../../database/schema.sql')
  ok(schema.includes('CREATE TABLE IF NOT EXISTS community_templates'), 'schema 含 community_templates 表')
  ok(schema.includes('CREATE TABLE IF NOT EXISTS template_reports'), 'schema 含 template_reports 表')
  const api = read('../../web/src/api.js')
  ok(api.includes('community: () => request(\'templates\')'), 'api.js 暴露 templates.community')
  ok(api.includes('publish: (body) => request(\'templates\''), 'api.js 暴露 templates.publish')
  ok(api.includes('templates/${id}/report'), 'api.js 暴露 templates.report')
  const page = read('../../web/src/pages/TemplateMarket.vue')
  ok(page.includes('api.templates.community'), '模板市场读取社区模板')
  ok(page.includes('api.templates.publish'), '模板市场支持发布到社区')
  ok(page.includes('api.templates.remove'), '模板市场支持下架')
  ok(page.includes('api.templates.report'), '模板市场支持举报')
  ok(page.includes('api.templates.mine'), '模板市场读取我发布的模板')
  const pkg = JSON.parse(read('../../package.json'))
  ok(typeof pkg.scripts['verify:templates'] === 'string', 'package.json 提供 verify:templates')
  ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-templates.mjs'), '验证串入 verify:all')
}

if (fails) { console.error(`\n✗ verify:templates 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:templates 全部通过')

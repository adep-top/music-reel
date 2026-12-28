// 第 1 轮评审 P0 回归（不联网）：匿名访客归属隔离（R1-01）+ 存储 URL 相对路径归一化（R1-02）。
// 运行：bun run verify:isolation
import videos from '../../functions/videos.ts'
import songs from '../../functions/songs.ts'
import { BAND_DEFS, BANDS_VERSION, bandBeatKey } from '../../web/src/render/analyzeBands.js'
import assets from '../../functions/assets.ts'
import layouts from '../../functions/layouts.ts'
import { toStoredUrl, fromStoredUrl } from '../../functions/_shared/util.ts'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

function makeDb() {
  const tables = new Map()
  const defaultRows = new Map()
  const cmp = (r, [c, op, v]) => {
    const x = r[c]
    switch (op) {
      case '=': return x === v
      case '!=': return x !== v
      case '<': return x !== null && x !== undefined && Number(x) < Number(v)
      case '<=': return x !== null && x !== undefined && Number(x) <= Number(v)
      case '>': return x !== null && x !== undefined && Number(x) > Number(v)
      case '>=': return x !== null && x !== undefined && Number(x) >= Number(v)
      case 'in': return Array.isArray(v) && v.includes(x)
      case 'not in': return Array.isArray(v) && !v.includes(x)
      case 'like': return typeof x === 'string' && new RegExp('^' + String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$').test(x)
      default: return false
    }
  }
  return {
    // P2-68：分页走参数化直通 ctx.cloud.db.query（平台 CLOUD_DB_SPEC 的 directMethods，挂在 db 根上）。
    // mock 只覆盖 videos 列表用到的两种 SQL 形状；形状一变就显式报错，避免静默走过场。
    async query(sql, params = []) {
      const text = String(sql).replace(/\s+/g, ' ').trim()
      const p = params || []
      const rowsOf = () => [...defaultRows.values()].filter((r) => r.visitor_id === p[0])
      if (/^SELECT COUNT\(\*\) AS c FROM videos WHERE visitor_id = \?/i.test(text)) return rowsOf().length
      const m = text.match(/^SELECT \* FROM videos WHERE visitor_id = \?(.*)$/i)
      if (!m) throw new Error(`[mock db.query] 未覆盖的 SQL 形状：${text}`)
      const rest = m[1].trim()
      const limit = Number(p[p.length - 1])
      let cond = () => true
      if (/^AND \(updated_at < \? OR \(updated_at = \? AND id < \?\)\) ORDER BY updated_at DESC, id DESC LIMIT \?$/i.test(rest)) {
        const [, cTs, cTs2, cId] = p
        cond = (r) => Number(r.updated_at) < Number(cTs) || (Number(r.updated_at) === Number(cTs2) && String(r.id) < String(cId))
      } else if (/^AND updated_at < \? ORDER BY updated_at DESC, id DESC LIMIT \?$/i.test(rest)) {
        cond = (r) => Number(r.updated_at) < Number(p[1])
      } else if (!/^ORDER BY updated_at DESC, id DESC LIMIT \?$/i.test(rest)) {
        throw new Error(`[mock db.query] 未覆盖的游标/排序形状：${rest}`)
      }
      return rowsOf()
        .filter(cond)
        .sort((a, b) => (Number(b.updated_at) - Number(a.updated_at)) || (String(a.id) < String(b.id) ? 1 : String(a.id) > String(b.id) ? -1 : 0))
        .slice(0, limit)
        .map((r) => ({ ...r }))
    },
    _rows: defaultRows,
    _table(name) { return name === 'videos' ? defaultRows : (tables.get(name) || tables.set(name, new Map()).get(name)) },
    table(name = 'default') {
      // 每个表独立存行；videos 默认表同时挂到 _rows 方便断言（songs/assets 各自独立）
      const rows = name === 'videos' ? defaultRows : (tables.get(name) || tables.set(name, new Map()).get(name))
      // 真实 adep 的 db.where(...) 每次返回独立查询（不累积条件到表句柄上）：mock 同样每次创建新查询对象
      const mkQuery = () => {
        let filters = []
        let sorts = []
        let limitN = Infinity
        const matched = () => {
          let list = [...rows.values()].filter((r) => filters.every((f) => cmp(r, f)))
          if (sorts.length) {
            list.sort((a, b) => {
              for (const [c, dir] of sorts) {
                const av = a[c] ?? 0, bv = b[c] ?? 0
                if (av === bv) continue
                const d = av > bv ? 1 : -1
                return dir === 'desc' ? -d : d
              }
              return 0
            })
          }
          return list.slice(0, limitN)
        }
        const q = {
          select() { return q },
          where(col, a, b) {
            // where(col, op, value) 支持 = != > >= < <= in 'not in' like；2 参 where(col, value) 等价 =
            if (arguments.length >= 3) filters.push([col, a, b])
            else filters.push([col, '=', a])
            return q
          },
          orderBy(col, dir = 'asc') { sorts.push([col, String(dir).toLowerCase() === 'desc' ? 'desc' : 'asc']); return q },
          limit(n) { limitN = n; return q },
          // P2-68：服务端 total 走 query builder 的 count() 终结器（与 points.ts 同口径）；count 不受 limit 影响
          async count() { return [...rows.values()].filter((r) => filters.every((f) => cmp(r, f))).length },
          async get() { return matched().map((r) => ({ ...r })) },
          async first() { const r = matched()[0]; return r ? { ...r } : null },
          async update(patch) {
            const list = matched()
            for (const r of list) {
              const k = r.id ?? r.cache_key ?? r.key ?? rows.size
              rows.set(k, { ...rows.get(k), ...patch })
            }
            return list.length
          },
          async delete() {
            const list = matched()
            for (const r of list) rows.delete(r.id ?? r.cache_key ?? r.key)
            return list.length
          },
        }
        return q
      }
      return {
        where(col, a, b) {
          const q = mkQuery()
          return arguments.length >= 3 ? q.where(col, a, b) : q.where(col, a)
        },
        orderBy(col, dir) { return mkQuery().orderBy(col, dir) },
        limit(n) { return mkQuery().limit(n) },
        select() { return mkQuery().select() },
        async get() { return mkQuery().get() },
        async first() { return mkQuery().first() },
        async insert(row) { rows.set(row.id ?? row.cache_key ?? row.key ?? rows.size, { ...row }) },
        async update(patch) { return mkQuery().update(patch) },
        async delete() { return mkQuery().delete() },
        async count() { return mkQuery().count() },
      }
    },
  }
}

const LEGACY_HOST = 'http://127.0.0.1:62069/api/v1/projects/local/files/'

// 同一 db 上以不同访客身份发请求（共享存储，模拟真实线上：所有访客共用一张表）
function makeClient(db, storage) {
  return ({ method = 'GET', path = '/api/videos', query = {}, body = {}, files = [], visitor = '' }) => ({
    method,
    path,
    query,
    headers: visitor ? { 'x-visitor-id': visitor } : {},
    body,
    files,
    env: {},
    user: null,
    cloud: {
      db,
      storage: storage || {
        async upload() {},
        // 模拟平台本地 serve 的真实返回：绑定当时 host:port 的绝对地址
        async getUrl(p) { return { url: `${LEGACY_HOST}${encodeURIComponent(p)}`, expiresAt: null } },
      },
    },
  })
}

const V_A = 'v_isolation_A_0001'
const V_B = 'v_isolation_B_0002'
const REL_SONG = '/api/v1/projects/local/files/songs%2Fabc.m4a'

console.log('\n== 1. URL 归一化工具（R1-02） ==')
{
  ok(toStoredUrl('http://127.0.0.1:60213/api/v1/projects/local/files/videos%2Fx.webm') === '/api/v1/projects/local/files/videos%2Fx.webm', 'toStoredUrl 本机回环地址剥离 host:port，只留相对路径')
  ok(toStoredUrl('http://localhost:8787/api/v1/projects/local/files/songs%2Fy.m4a') === '/api/v1/projects/local/files/songs%2Fy.m4a', 'toStoredUrl localhost 同样相对化')
  ok(toStoredUrl('https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/songs%2Fy.m4a') === 'https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/songs%2Fy.m4a', '线上平台存储域名（与前端不同源）保持绝对地址，不能相对化')
  ok(toStoredUrl('https://music-reel.adep.top/api/v1/projects/0e8976ca/files/x.m4a') === 'https://music-reel.adep.top/api/v1/projects/0e8976ca/files/x.m4a', '非回环绝对地址不擅自改写成相对路径')
  ok(toStoredUrl('/assets/audio/piano-slow-fast.m4a') === '/assets/audio/piano-slow-fast.m4a', '相对地址原样保留')
  ok(toStoredUrl('https://cdn.example.com/songs/ext.mp3') === 'https://cdn.example.com/songs/ext.mp3', '外部 CDN 绝对地址原样保留')
  ok(fromStoredUrl(`${LEGACY_HOST}videos%2Fid_old-cover.jpg`) === '/api/v1/projects/local/files/videos%2Fid_old-cover.jpg', '读取历史旧端口封面地址自动归一化为相对路径')
  ok(fromStoredUrl(null) === null && fromStoredUrl(undefined) === null, '空值保持 null')
}

console.log('\n== 2. 视频作品访客隔离（R1-01） ==')
{
  const db = makeDb()
  const req = makeClient(db)

  const created = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_A, body: { title: 'A 的作品', config: { template: 'marbleFrost' } } }))
  ok(created.ok === true && created.video?.id && db._rows.get(created.video.id).visitor_id === V_A, 'A 新建作品成功并写入归属 visitor_id')
  const vid = created.video.id

  const anonList = await videos(req({ method: 'GET', path: '/api/videos' }))
  ok(Array.isArray(anonList.videos) && anonList.videos.length === 0, '无访客头：列表为空（不泄露任何作品）')
  const anonCreate = await videos(req({ method: 'POST', path: '/api/videos', body: { title: 'x' } }))
  ok(anonCreate.__adepHttp?.status === 400 && anonCreate.__adepHttp.body.error === 'VISITOR_REQUIRED', '无访客头：新建返回 400 VISITOR_REQUIRED')

  // B 访问 A 的作品：列表、详情、更新、删除、成片登记全部拒绝（同一个 db！）
  const bList = await videos(req({ method: 'GET', path: '/api/videos', visitor: V_B }))
  ok(bList.videos.length === 0, 'B 的列表看不到 A 的作品')
  const bGet = await videos(req({ method: 'GET', path: `/api/videos/${vid}`, visitor: V_B }))
  ok(bGet.__adepHttp?.status === 404, 'B 读 A 的作品详情 → 404')
  const bGetQ = await videos(req({ method: 'GET', path: '/api/videos', query: { id: vid }, visitor: V_B }))
  ok(bGetQ.__adepHttp?.status === 404, 'B 用 ?id= 读 A 的作品详情 → 404')
  const bPut = await videos(req({ method: 'PUT', path: `/api/videos/${vid}`, visitor: V_B, body: { title: '被篡改' } }))
  ok(bPut.__adepHttp?.status === 404 && db._rows.get(vid).title === 'A 的作品', 'B 改 A 的作品 → 404 且库中数据未变')
  const bRes = await videos(req({ method: 'POST', path: `/api/videos/${vid}/result`, visitor: V_B, body: { resultUrl: '/x.webm' } }))
  ok(bRes.__adepHttp?.status === 404 && db._rows.get(vid).status === 'draft', 'B 给 A 的作品登记成片 → 404 且状态未变')
  const bUp = await videos(req({ method: 'POST', path: `/api/videos/${vid}/upload-result`, visitor: V_B, files: [{ name: 'a.webm', type: 'video/webm', data: new Uint8Array(4) }] }))
  ok(bUp.__adepHttp?.status === 404, 'B 给 A 的作品上传成片 → 404')
  const bDel = await videos(req({ method: 'DELETE', path: `/api/videos/${vid}`, visitor: V_B }))
  ok(bDel.__adepHttp?.status === 404 && db._rows.has(vid), 'B 删 A 的作品 → 404 且作品仍在')

  const aList = await videos(req({ method: 'GET', path: '/api/videos', visitor: V_A }))
  ok(aList.videos.length === 1 && aList.videos[0].id === vid, 'A 的列表可见自己的作品（B 的越权操作未生效）')
  const aPut = await videos(req({ method: 'PUT', path: `/api/videos/${vid}`, visitor: V_A, body: { title: 'A 改标题' } }))
  ok(aPut.ok === true && aPut.video.title === 'A 改标题', 'A 改自己的作品成功')
  const aDel = await videos(req({ method: 'DELETE', path: `/api/videos/${vid}`, visitor: V_A }))
  ok(aDel.ok === true && !db._rows.has(vid), 'A 删自己的作品成功')

  // 历史无主数据（visitor_id 为 NULL）不出现在任何列表 / 详情
  db._rows.set('id_legacy_orphan', { id: 'id_legacy_orphan', visitor_id: null, title: '无主历史作品', config_json: '{}', status: 'draft', created_at: 1, updated_at: 1 })
  const lList = await videos(req({ method: 'GET', path: '/api/videos', visitor: V_A }))
  ok(lList.videos.length === 0, '历史无主作品不出现在列表')
  const lGet = await videos(req({ method: 'GET', path: '/api/videos/id_legacy_orphan', visitor: V_A }))
  ok(lGet.__adepHttp?.status === 404, '历史无主作品详情按 404 处理')
  const lDel = await videos(req({ method: 'DELETE', path: '/api/videos/id_legacy_orphan', visitor: V_A }))
  ok(lDel.__adepHttp?.status === 404 && db._rows.has('id_legacy_orphan'), '历史无主作品不可被访客删除')
}

console.log('\n== 3. 视频成片登记相对路径落库与读取归一化（R1-02） ==')
{
  const db = makeDb()
  const req = makeClient(db)
  const { video } = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_A, body: { title: '导出' } }))
  const up = await videos(req({
    method: 'POST', path: `/api/videos/${video.id}/upload-result`, visitor: V_A,
    files: [
      { name: 'reel.webm', type: 'video/webm', data: new Uint8Array(4) },
      { name: 'cover.jpg', type: 'image/jpeg', data: new Uint8Array(4) },
    ],
  }))
  ok(up.ok === true && up.video.resultUrl === '/api/v1/projects/local/files/videos%2F' + encodeURIComponent(`${video.id}.webm`), 'upload-result 返回相对成片地址')
  ok(up.video.coverUrl?.startsWith('/api/v1/projects/local/files/videos%2F') && !up.video.coverUrl.includes('127.0.0.1'), 'upload-result 返回相对封面地址（不含 host:port）')

  const stored = db._rows.get(video.id)
  ok(String(stored.result_url).startsWith('/api/') && String(stored.cover_url).startsWith('/api/'), '数据库只落相对路径')

  // 历史旧端口绝对地址：读取时归一化
  db._rows.set(video.id, { ...stored, result_url: LEGACY_HOST + 'videos%2Flegacy.webm', cover_url: LEGACY_HOST + 'videos%2Flegacy-cover.jpg' })
  const got = await videos(req({ method: 'GET', path: `/api/videos/${video.id}`, visitor: V_A }))
  ok(got.ok === true && got.video.resultUrl === '/api/v1/projects/local/files/videos%2Flegacy.webm', '历史旧端口成片地址读取时归一化为相对路径')
  ok(got.video.coverUrl === '/api/v1/projects/local/files/videos%2Flegacy-cover.jpg', '历史旧端口封面地址读取时归一化为相对路径')
}

console.log('\n== 4. 歌曲 / 素材访客隔离与相对路径（R1-01 / R1-02） ==')
{
  const db = makeDb()
  const srows = db._table('songs')
  const req = makeClient(db)

  // A 登记歌曲（传入旧端口绝对地址 → 落库相对）
  const created = await songs(req({ method: 'POST', path: '/api/songs', visitor: V_A, body: { title: 'A 的歌', audioUrl: LEGACY_HOST + 'songs%2Fabc.m4a', durationMs: 30000 } }))
  ok(created.ok === true && created.song.audioUrl === REL_SONG, '歌曲登记：返回相对地址')
  ok(srows.get(created.song.id).audio_url === REL_SONG, '歌曲登记：库里只落相对路径')
  const sid = created.song.id

  // B 不可见 / 不可读 / 不可续查 / 不可删（同一个 db）
  const bList = await songs(req({ method: 'GET', path: '/api/songs', visitor: V_B }))
  ok(bList.songs.length === 0, 'B 的歌曲列表看不到 A 的歌')
  const bGet = await songs(req({ method: 'GET', path: '/api/songs', query: { id: sid }, visitor: V_B }))
  ok(bGet.__adepHttp?.status === 404, 'B 读 A 的歌曲详情 → 404')
  const bStatus = await songs(req({ method: 'POST', path: '/api/songs/status', visitor: V_B, body: { id: sid } }))
  ok(bStatus.__adepHttp?.status === 404, 'B 轮询 A 的歌曲状态 → 404')
  const bDel = await songs(req({ method: 'DELETE', path: '/api/songs', query: { id: sid }, visitor: V_B }))
  ok(bDel.__adepHttp?.status === 404 && srows.has(sid), 'B 删 A 的歌曲 → 404 且歌曲仍在')

  // A 上传音频：库里相对路径
  const upRes = await songs(req({ method: 'POST', path: '/api/songs/upload', visitor: V_A, files: [{ name: 'demo.m4a', type: 'audio/mp4', data: new Uint8Array(8) }], body: { title: '上传', durationMs: 30000 } }))
  ok(upRes.ok === true && upRes.song.audioUrl.startsWith('/api/v1/projects/local/files/songs%2F') && !upRes.song.audioUrl.includes('127.0.0.1'), '上传歌曲返回相对地址')
  ok(String(srows.get(upRes.song.id).audio_url).startsWith('/api/'), '上传歌曲库里只落相对路径')

  // 历史旧端口绝对地址：读取归一化
  srows.set(sid, { ...srows.get(sid), audio_url: LEGACY_HOST + 'songs%2Flegacy.m4a' })
  const g2 = await songs(req({ method: 'GET', path: '/api/songs', query: { id: sid }, visitor: V_A }))
  ok(g2.ok === true && g2.song.audioUrl === '/api/v1/projects/local/files/songs%2Flegacy.m4a', '历史旧端口歌曲地址读取时归一化为相对路径')

  // 无访客头：列表空、上传被拒
  const anonList = await songs(req({ method: 'GET', path: '/api/songs' }))
  ok(anonList.songs.length === 0, '无访客头：歌曲列表为空')
  const anonUp = await songs(req({ method: 'POST', path: '/api/songs/upload', files: [{ name: 'a.mp3', type: 'audio/mpeg', data: new Uint8Array(2) }] }))
  ok(anonUp.__adepHttp?.status === 400 && anonUp.__adepHttp.body.error === 'VISITOR_REQUIRED', '无访客头：上传歌曲返回 400 VISITOR_REQUIRED')

  // 素材隔离 + 相对路径
  const asRes = await assets(req({ method: 'POST', path: '/api/assets', visitor: V_A, files: [{ name: 'bg.jpg', type: 'image/jpeg', data: new Uint8Array(6) }], body: { kind: 'background' } }))
  ok(asRes.ok === true && asRes.asset.url.startsWith('/api/v1/projects/local/files/assets%2F') && !asRes.asset.url.includes('127.0.0.1'), '素材上传返回相对地址')
  const asB = await assets(req({ method: 'GET', path: '/api/assets', visitor: V_B }))
  ok(asB.assets.length === 0, 'B 的素材列表看不到 A 上传的背景图')
  const asA = await assets(req({ method: 'GET', path: '/api/assets', visitor: V_A }))
  ok(asA.assets.length === 1, 'A 能看到自己上传的背景图')
}

console.log('\n== 5. 大文件分片上传（R3-01 成片 / R3-02 歌曲） ==')
{
  // 内存对象存储 mock：upload / list / getUrl / get / remove
  function makeMemStorage() {
    const objs = new Map()
    return {
      objs,
      async upload(p, data) { objs.set(p, data instanceof Uint8Array ? data : new Uint8Array(data)) },
      async get(p) { if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND'); return objs.get(p) },
      async remove(p) { objs.delete(p) },
      async list(prefix = '') { return [...objs.keys()].filter((k) => k.startsWith(prefix)).map((path) => ({ path, size: objs.get(path).length })) },
      async getUrl(p) { return { url: `${LEGACY_HOST}${encodeURIComponent(p)}`, expiresAt: null } },
    }
  }
  const db = makeDb()
  const storage = makeMemStorage()
  const req = makeClient(db, storage)
  const UID = 'abc12345deadbeef'

  // ---- 歌曲分片上传 ----
  for (let i = 0; i < 3; i++) {
    const r = await songs(req({
      method: 'POST', path: '/api/songs/upload-chunk', visitor: V_A,
      body: { uploadId: UID, index: String(i), total: '3' },
      files: [{ name: 'chunk', type: 'application/octet-stream', data: new Uint8Array(10 + i) }],
    }))
    ok(r.ok === true && r.index === i && storage.objs.has(`songs/up_${UID}.part${i}`), `歌曲分片 ${i}/3 上传成功并落到 songs/up_<id>.part${i}`)
  }
  const noVisitor = await songs(req({ method: 'POST', path: '/api/songs/upload-chunk', body: { uploadId: UID, index: '0', total: '3' }, files: [{ name: 'chunk', type: 'application/octet-stream', data: new Uint8Array(2) }] }))
  ok(noVisitor.__adepHttp?.status === 400 && noVisitor.__adepHttp.body.error === 'VISITOR_REQUIRED', '无访客头分片上传 → 400 VISITOR_REQUIRED')
  const badId = await songs(req({ method: 'POST', path: '/api/songs/upload-chunk', visitor: V_A, body: { uploadId: '../../x', index: '0', total: '1' }, files: [{ name: 'chunk', type: 'application/octet-stream', data: new Uint8Array(2) }] }))
  ok(badId.__adepHttp?.status === 400 && badId.__adepHttp.body.error === 'BAD_UPLOAD_ID', '非法 uploadId → 400 BAD_UPLOAD_ID')

  const missing = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: UID, total: 4, filename: 'big.wav', title: '大文件' } }))
  ok(missing.__adepHttp?.status === 400 && missing.__adepHttp.body.error === 'CHUNK_MISSING', '缺少分片时 upload-complete → 400 CHUNK_MISSING（不建半成品记录）')

  const done = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: UID, total: 3, filename: 'big.wav', title: '大文件歌曲', lyrics: '第一句\n第二句', durationMs: 60000, mime: 'audio/wav' } }))
  ok(done.ok === true && done.song.audioParts?.urls?.length === 3, 'upload-complete 返回 audioParts 3 片清单')
  ok(done.song.audioParts.mime === 'audio/wav' && done.song.audioUrl === done.song.audioParts.urls[0], 'audioUrl = 第 0 片地址，mime 记录在清单里')
  ok(done.song.audioParts.urls.every((u) => u.startsWith('/api/v1/projects/local/files/songs%2Fup_')), '分片地址同样相对化（不含 host:port）')
  const srow = db._table('songs').get(done.song.id)
  ok(typeof srow.parts_json === 'string' && JSON.parse(srow.parts_json).urls.length === 3, '库里 parts_json 落盘 3 片清单')
  const g = await songs(req({ method: 'GET', path: '/api/songs', query: { id: done.song.id }, visitor: V_A }))
  ok(g.ok === true && g.song.audioParts?.urls?.length === 3, '详情读取返回 audioParts')
  const oldSong = await songs(req({ method: 'POST', path: '/api/songs/upload', visitor: V_A, files: [{ name: 'small.m4a', type: 'audio/mp4', data: new Uint8Array(8) }], body: { title: '小文件', durationMs: 30000 } }))
  ok(oldSong.ok === true && oldSong.song.audioParts === null, '旧的单文件上传记录 audioParts 为 null（兼容）')

  // ---- 成片分片上传 ----
  const { video } = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_A, body: { title: '大导出' } }))
  const VUID = 'ffeeddcc11223344'
  const bChunk = await videos(req({ method: 'POST', path: `/api/videos/${video.id}/upload-result-chunk`, visitor: V_B, body: { uploadId: VUID, index: '0', total: '2' }, files: [{ name: 'chunk', type: 'application/octet-stream', data: new Uint8Array(4) }] }))
  ok(bChunk.__adepHttp?.status === 404 && !storage.objs.has(`videos/${video.id}.res.part0`), 'B 给 A 的作品传成片分片 → 404 且不落对象')
  for (let i = 0; i < 2; i++) {
    const r = await videos(req({
      method: 'POST', path: `/api/videos/${video.id}/upload-result-chunk`, visitor: V_A,
      body: { uploadId: VUID, index: String(i), total: '2' },
      files: [{ name: 'chunk', type: 'application/octet-stream', data: new Uint8Array(20 + i) }],
    }))
    ok(r.ok === true && storage.objs.has(`videos/${video.id}.res.part${i}`), `成片分片 ${i}/2 上传成功`)
  }
  const bComplete = await videos(req({ method: 'POST', path: `/api/videos/${video.id}/upload-result-complete`, visitor: V_B, body: { uploadId: VUID, total: '2', mime: 'video/webm' } }))
  ok(bComplete.__adepHttp?.status === 404, 'B 调成片合并接口 → 404')
  const vDone = await videos(req({
    method: 'POST', path: `/api/videos/${video.id}/upload-result-complete`, visitor: V_A,
    body: { uploadId: VUID, total: '2', mime: 'video/webm' },
    files: [{ name: 'cover.jpg', type: 'image/jpeg', data: new Uint8Array(4) }],
  }))
  ok(vDone.ok === true && vDone.video.status === 'exported' && vDone.video.resultParts?.urls?.length === 2, '成片合并成功：status=exported 且 resultParts 2 片')
  ok(vDone.video.resultUrl === vDone.video.resultParts.urls[0] && vDone.video.resultParts.mime === 'video/webm', '成片 resultUrl = 第 0 片，mime 记录在清单')
  ok(typeof vDone.video.coverUrl === 'string' && vDone.video.coverUrl.startsWith('/api/v1/projects/local/files/videos%2F'), '合并时一并上传封面（相对地址）')
  const vrow = db._rows.get(video.id)
  ok(typeof vrow.result_parts_json === 'string' && JSON.parse(vrow.result_parts_json).urls.length === 2, '库里 result_parts_json 落盘 2 片清单')
  const vg = await videos(req({ method: 'GET', path: `/api/videos/${video.id}`, visitor: V_A }))
  ok(vg.ok === true && vg.video.resultParts?.urls?.length === 2, '详情读取返回 resultParts')
  const vOld = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_A, body: { title: '小导出' } }))
  const vOldUp = await videos(req({ method: 'POST', path: `/api/videos/${vOld.video.id}/upload-result`, visitor: V_A, files: [{ name: 'reel.webm', type: 'video/webm', data: new Uint8Array(4) }] }))
  ok(vOldUp.ok === true && vOldUp.video.resultParts === null, '旧的单文件成片记录 resultParts 为 null（兼容）')
}

console.log('\n== 6. 直传签发 / 归属校验 / 登记（R5，平台 ST-125） ==')
{
  const PROJ_DOMAIN = 'https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/'
  function makeDirectStorage({ publicSupport = true } = {}) {
    const objs = new Map()
    const signed = []
    const removed = []
    return {
      objs, signed, removed,
      async upload(p, data) { objs.set(p, data instanceof Uint8Array ? data : new Uint8Array(data)) },
      async get(p) { if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND'); return objs.get(p) },
      async remove(p) { removed.push(p); if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND'); objs.delete(p) },
      async list(prefix = '') { return [...objs.keys()].filter((k) => k.startsWith(prefix)).map((path) => ({ path, size: objs.get(path).length, visibility: 'public' })) },
      async getUrl(p) {
        if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND')
        return { url: `${PROJ_DOMAIN}${encodeURIComponent(p)}`, expiresAt: null }
      },
      async getUploadUrl(prefix, ttl, options) {
        const visibility = options?.visibility || 'private'
        const base = `https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/${encodeURIComponent(prefix.replace(/\/$/, ''))}`
        const url = `${base}?x-expires=9999999999&x-signature=sig&x-prefix=${encodeURIComponent(prefix)}${publicSupport && visibility === 'public' ? '&x-visibility=public' : ''}`
        signed.push({ prefix, ttl, options, url })
        return { url, expiresAt: new Date(Date.now() + (ttl || 900) * 1000).toISOString(), prefix }
      },
    }
  }
  const db = makeDb()
  const storage = makeDirectStorage()
  const req = makeClient(db, storage)
  const U = (p) => `${PROJ_DOMAIN}${encodeURIComponent(p)}`

  // 6.1 无访客 → 不签发
  const anon = await songs(req({ method: 'POST', path: '/api/songs/upload-url', body: { filename: 'a.wav' } }))
  ok(anon.__adepHttp?.status === 400 && anon.__adepHttp.body.error === 'VISITOR_REQUIRED', '无访客头签发歌曲直传 URL → 400 VISITOR_REQUIRED')

  // 6.2 本地 / 旧运行时不支持 public 直传：返回 200 ok:false（前端静默回退，不产生 4xx/5xx 控制台噪声）
  const oldStorage = makeDirectStorage({ publicSupport: false })
  const oldReq = makeClient(db, oldStorage)
  const noPub = await songs(oldReq({ method: 'POST', path: '/api/songs/upload-url', visitor: V_A, body: { filename: 'a.wav' } }))
  ok(noPub.ok === false && noPub.code === 'DIRECT_UPLOAD_UNAVAILABLE' && !noPub.__adepHttp && oldStorage.signed.length === 1, '运行时无 x-visibility=public → 200 ok:false DIRECT_UPLOAD_UNAVAILABLE（不写 uploads 凭证）')
  const bareReq = makeClient(db, { async upload() {}, async getUrl() { return { url: 'https://adep.top/x', expiresAt: null } } })
  const noFn = await songs(bareReq({ method: 'POST', path: '/api/songs/upload-url', visitor: V_A, body: { filename: 'a.wav' } }))
  ok(noFn.ok === false && noFn.code === 'DIRECT_UPLOAD_UNAVAILABLE', '运行时没有 getUploadUrl → 同样回退 DIRECT_UPLOAD_UNAVAILABLE')

  // 6.3 歌曲签发：path songs/up_<id>.<ext>、uploadUrl 末段为目标路径且带 x-visibility=public、凭证落 uploads 表
  const su = await songs(req({ method: 'POST', path: '/api/songs/upload-url', visitor: V_A, body: { filename: '夜曲.WAV', mime: 'audio/wav' } }))
  ok(su.ok === true && /^songs\/up_[a-f0-9]{24}\.wav$/.test(su.path) && su.uploadId && su.expiresAt, `歌曲签发返回 uploadId/path/expiresAt：${su.path}`)
  ok(su.uploadUrl.startsWith(`${PROJ_DOMAIN}${encodeURIComponent(su.path)}?`) && /x-visibility=public/.test(su.uploadUrl) && /x-prefix=songs%2F/.test(su.uploadUrl), 'uploadUrl 已改写为目标对象路径（末段 encodeURIComponent 整段路径），保留签名查询串与 x-visibility=public')
  ok(storage.signed.at(-1).prefix === 'songs/' && storage.signed.at(-1).ttl === 900 && storage.signed.at(-1).options?.visibility === 'public', '签发调用 getUploadUrl("songs/", 900, { visibility: "public" })')
  const urow = db._table('uploads').get(su.uploadId)
  ok(urow && urow.visitor_id === V_A && urow.kind === 'song' && urow.path === su.path && urow.used_at === null, 'uploads 表记录归属访客 / 用途 song / 目标路径 / 未使用')
  const evil = await songs(req({ method: 'POST', path: '/api/songs/upload-url', visitor: V_A, body: { filename: '../../evil.html' } }))
  ok(evil.ok === true && /^songs\/up_[a-f0-9]{24}\.m4a$/.test(evil.path), `非白名单扩展名一律回落 m4a（防路径注入）：${evil.path}`)

  // 6.4 直传对象尚未 PUT → 登记被拒 400 UPLOAD_OBJECT_MISSING
  const early = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: su.uploadId, path: su.path, filename: '夜曲.wav', title: '夜曲', mime: 'audio/wav' } }))
  ok(early.__adepHttp?.status === 400 && early.__adepHttp.body.error === 'UPLOAD_OBJECT_MISSING' && !early.ok, '对象未 PUT 就登记 → 400 UPLOAD_OBJECT_MISSING（不建空记录）')

  // 6.5 模拟浏览器 PUT 直传落对象（public）
  storage.objs.set(su.path, new Uint8Array(1234))
  const wrongPath = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: su.uploadId, path: 'songs/other.m4a', filename: '夜曲.wav' } }))
  ok(wrongPath.__adepHttp?.status === 400 && wrongPath.__adepHttp.body.error === 'UPLOAD_PATH_MISMATCH', '登记 path 与签发路径不一致 → 400 UPLOAD_PATH_MISMATCH')
  // B 拿 A 的 uploadId 登记：403 UPLOAD_FORBIDDEN（禁止盗用别人的签发凭证）
  const bSteal = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_B, body: { uploadId: su.uploadId, path: su.path, filename: '夜曲.wav' } }))
  ok(bSteal.__adepHttp?.status === 403 && bSteal.__adepHttp.body.error === 'UPLOAD_FORBIDDEN' && db._table('uploads').get(su.uploadId).used_at === null, 'B 用 A 的 uploadId 登记 → 403 UPLOAD_FORBIDDEN，且不会消费 A 的凭证')
  const aComplete = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: su.uploadId, path: su.path, filename: '夜曲.wav', title: '夜曲', lyrics: '第一句', durationMs: 30000, mime: 'audio/wav' } }))
  ok(aComplete.ok === true && aComplete.via === 'direct' && aComplete.song?.audioUrl === U(su.path), 'A 直传登记录成功：audioUrl = 平台公开直链（adep.top 原样保留）')
  ok(aComplete.song?.audioParts === null && db._table('songs').get(aComplete.song.id).parts_json === null && db._table('songs').get(aComplete.song.id).visitor_id === V_A, '直传歌曲为单文件记录（parts_json=null），归属 A')
  ok(db._table('uploads').get(su.uploadId).used_at > 0, '登记后 uploads 凭证标记 used_at')
  const usedAtBefore = db._table('uploads').get(su.uploadId).used_at
  const songCountBefore = db._table('songs').size
  const reuse = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: su.uploadId, path: su.path } }))
  ok(reuse.ok === true && reuse.already === true && reuse.via === 'direct' && reuse.song?.id === aComplete.song.id, 'R7-01：同一 uploadId 重复登记 → 幂等成功（already:true，返回已建记录，不再 409）')
  ok(db._table('songs').size === songCountBefore && db._table('songs').get(aComplete.song.id).parts_json === null, '幂等登记不重复插入（记录数不增、仍单文件无 parts）')
  ok(db._table('uploads').get(su.uploadId).used_at === usedAtBefore, '幂等登记不重写 used_at')
  const bReuse = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_B, body: { uploadId: su.uploadId, path: su.path } }))
  ok(bReuse.__adepHttp?.status === 403 && bReuse.__adepHttp.body.error === 'UPLOAD_FORBIDDEN' && db._table('songs').size === songCountBefore, '已消费凭证被其他访客（B）拿来回读/登记 → 仍 403 UPLOAD_FORBIDDEN，不泄露归属与记录')
  const fake = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: 'deadbeefdeadbeef', path: 'songs/up_deadbeefdeadbeef.m4a' } }))
  ok(fake.__adepHttp?.status === 400 && fake.__adepHttp.body.error === 'UPLOAD_INVALID', '不存在的 uploadId → 400 UPLOAD_INVALID')

  // 6.6 成片签发：只给归属访客签（B → 404；无访客 → 404）
  const { video } = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_A, body: { title: '直传成片' } }))
  const vid = video.id
  const bIssue = await videos(req({ method: 'POST', path: `/api/videos/${vid}/upload-url`, visitor: V_B, body: { ext: 'webm' } }))
  ok(bIssue.__adepHttp?.status === 404 && storage.signed.length >= 2, 'B 给 A 的作品签发成片直传 URL → 404（禁止给别人的作品签发）')
  const anonIssue = await videos(req({ method: 'POST', path: `/api/videos/${vid}/upload-url`, body: { ext: 'webm' } }))
  ok(anonIssue.__adepHttp?.status === 404, '无访客头签发成片直传 URL → 404')
  const vIssue = await videos(req({ method: 'POST', path: `/api/videos/${vid}/upload-url`, visitor: V_A, body: { ext: 'mp4' } }))
  ok(vIssue.ok === true && vIssue.path === `videos/${vid}.mp4` && vIssue.mime === 'video/mp4' && vIssue.uploadId && /x-visibility=public/.test(vIssue.uploadUrl), `成片签发：path=${vIssue.path}，mime=video/mp4`)
  ok(vIssue.cover && vIssue.cover.path === `videos/${vid}-cover.jpg` && /x-visibility=public/.test(vIssue.cover.uploadUrl) && vIssue.cover.uploadId !== vIssue.uploadId, '同时签发封面直传 URL：videos/<id>-cover.jpg（独立 uploadId）')
  ok(storage.signed.at(-1).prefix === 'videos/' && storage.signed.at(-1).options?.visibility === 'public', '成片签发调用 getUploadUrl("videos/", 900, { visibility: "public" })')

  // 6.7 登记校验：B → 404；A 用错用途凭证 → 403；缺封面对象 → 400 且不消费成片凭证
  const VU = vIssue.uploadId, CU = vIssue.cover.uploadId
  const bReg = await videos(req({ method: 'POST', path: `/api/videos/${vid}/result`, visitor: V_B, body: { uploadId: VU, path: vIssue.path } }))
  ok(bReg.__adepHttp?.status === 404 && db._rows.get(vid).status === 'draft', 'B 用 A 的成片凭证登记 → 404 且作品仍未导出')
  const wrongKind = await videos(req({ method: 'POST', path: `/api/videos/${vid}/result`, visitor: V_A, body: { uploadId: su.uploadId } }))
  ok(wrongKind.__adepHttp?.status === 403 && wrongKind.__adepHttp.body.error === 'UPLOAD_FORBIDDEN', 'A 拿歌曲凭证登记成片 → 403 UPLOAD_FORBIDDEN（用途不匹配）')
  storage.objs.set(vIssue.path, new Uint8Array(512))
  const missCover = await videos(req({ method: 'POST', path: `/api/videos/${vid}/result`, visitor: V_A, body: { uploadId: VU, path: vIssue.path, coverUploadId: CU, coverPath: vIssue.cover.path } }))
  ok(missCover.__adepHttp?.status === 400 && missCover.__adepHttp.body.error === 'UPLOAD_OBJECT_MISSING' && db._table('uploads').get(VU).used_at === null && db._rows.get(vid).status === 'draft', '封面对象缺失 → 400 UPLOAD_OBJECT_MISSING，成片凭证不被提前消费、作品仍未导出')

  // 6.8 旧分片记录被新的直传单文件成片覆盖：清掉 result_parts_json
  db._rows.get(vid).result_parts_json = JSON.stringify({ mime: 'video/webm', urls: ['/api/v1/projects/local/files/videos%2Fold.part0'] })
  storage.objs.set(vIssue.cover.path, new Uint8Array(64))
  const vReg = await videos(req({ method: 'POST', path: `/api/videos/${vid}/result`, visitor: V_A, body: { uploadId: VU, path: vIssue.path, coverUploadId: CU, coverPath: vIssue.cover.path } }))
  ok(vReg.ok === true && vReg.via === 'direct' && vReg.video.status === 'exported', 'A 直传登记成片成功：status=exported')
  ok(vReg.video.resultUrl === U(vIssue.path) && vReg.video.coverUrl === U(vIssue.cover.path), 'resultUrl / coverUrl 为平台公开直链（由 getUrl 生成，不采信客户端 URL）')
  ok(vReg.video.resultParts === null && db._rows.get(vid).result_parts_json === null, '新的单文件成片登记后清掉历史 resultParts（作品库按直链流式播放）')
  ok(db._table('uploads').get(VU).used_at > 0 && db._table('uploads').get(CU).used_at > 0, '成片 + 封面凭证均已消费')
  // R7-01 幂等：同 uploadId 再次登记（不带 coverUploadId）→ 返回已建记录（already:true），直链 / 封面保留、不写 parts
  const vReuse = await videos(req({ method: 'POST', path: `/api/videos/${vid}/result`, visitor: V_A, body: { uploadId: VU, path: vIssue.path } }))
  ok(vReuse.ok === true && vReuse.already === true && vReuse.via === 'direct' && vReuse.video?.id === vid, 'R7-01：成片凭证重复登记 → 幂等成功（already:true，返回同一作品记录）')
  ok(vReuse.video.resultUrl === U(vIssue.path) && vReuse.video.coverUrl === U(vIssue.cover.path) && vReuse.video.resultParts === null && db._rows.get(vid).result_parts_json === null, '成片幂等重放不覆盖 result_url / cover_url、不写 result_parts_json（仍单文件直链）')
  const vDetail = await videos(req({ method: 'GET', path: `/api/videos/${vid}`, visitor: V_A }))
  ok(vDetail.ok === true && vDetail.video.resultUrl === U(vIssue.path) && vDetail.video.resultParts === null, '作品详情读取到单文件直链且无 resultParts')
  // 带 coverUploadId 的重放同样幂等（封面凭证已消费 → 仍返回已建记录，不重复消费、不覆盖）
  const vReuse2 = await videos(req({ method: 'POST', path: `/api/videos/${vid}/result`, visitor: V_A, body: { uploadId: VU, path: vIssue.path, coverUploadId: CU, coverPath: vIssue.cover.path } }))
  ok(vReuse2.ok === true && vReuse2.already === true && vReuse2.video?.coverUrl === U(vIssue.cover.path) && db._rows.get(vid).result_parts_json === null, '带封面的整单重放同样幂等成功（already:true），不覆盖、不写 parts')
}

console.log('\n== 7. 删除作品 / 歌曲清理存储对象与 uploads 行（R6-02） ==')
{
  const PROJ_DOMAIN = 'https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/'
  function makeRecStorage() {
    const objs = new Map()
    const removed = []
    const failPaths = new Set()
    return {
      objs, removed, failPaths,
      async upload(p, data) { objs.set(p, data instanceof Uint8Array ? data : new Uint8Array(data)) },
      async get(p) { if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND'); return objs.get(p) },
      async remove(p) {
        removed.push(p)
        if (failPaths.has(p)) throw new Error('STORAGE_REMOVE_FAILED')
        if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND')
        objs.delete(p)
      },
      async list(prefix = '') { return [...objs.keys()].filter((k) => k.startsWith(prefix)).map((path) => ({ path, size: objs.get(path).length })) },
      async getUrl(p) {
        if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND')
        return { url: `${PROJ_DOMAIN}${encodeURIComponent(p)}`, expiresAt: null }
      },
      async getUploadUrl(prefix, ttl, options) {
        const url = `https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/${encodeURIComponent(prefix.replace(/\/$/, ''))}?x-expires=9999999999&x-signature=sig&x-visibility=public`
        return { url, expiresAt: new Date(Date.now() + (ttl || 900) * 1000).toISOString(), prefix }
      },
    }
  }
  const db = makeDb()
  const storage = makeRecStorage()
  const req = makeClient(db, storage)

  // 7.1 成片：直传单文件 + 封面 + 误留的分片 + 关联 uploads 行 → DELETE 后全部回收，跳过站内地址，邻居 id 不受影响
  const { video } = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_A, body: { title: '删我直传' } }))
  const vid = video.id
  const issue = await videos(req({ method: 'POST', path: `/api/videos/${vid}/upload-url`, visitor: V_A, body: { ext: 'webm' } }))
  storage.objs.set(issue.path, new Uint8Array(100))
  storage.objs.set(issue.cover.path, new Uint8Array(50))
  storage.objs.set(`videos/${vid}.res.part0`, new Uint8Array(10)) // 历史残留分片（不在行内，靠 list 前缀清理）
  storage.objs.set(`videos/${vid}2.webm`, new Uint8Array(10)) // 相邻 id 不得误删
  const reg = await videos(req({ method: 'POST', path: `/api/videos/${vid}/result`, visitor: V_A, body: { uploadId: issue.uploadId, path: issue.path, coverUploadId: issue.cover.uploadId, coverPath: issue.cover.path } }))
  ok(reg.ok === true && db._table('uploads').size >= 2, '准备：直传登记成片成功（uploads 表已有成片 + 封面凭证行）')
  const del = await videos(req({ method: 'DELETE', path: `/api/videos/${vid}`, visitor: V_A }))
  ok(del.ok === true && !db._rows.has(vid), 'A 删除自己的直传成片作品成功')
  ok(!storage.objs.has(issue.path) && !storage.objs.has(issue.cover.path) && !storage.objs.has(`videos/${vid}.res.part0`), '成片单文件 / 封面 / 列表发现的分片对象均被 storage.remove 清理')
  ok(storage.objs.has(`videos/${vid}2.webm`), '相邻 id（videos/<id>2.webm）不被误删')
  const leftUploads = [...db._table('uploads').values()].filter((r) => r.video_id === vid)
  ok(leftUploads.length === 0, '关联该作品的 uploads 凭证行一并删除')

  // 7.2 成片：旧分片记录（resultParts）删除时回收全部分片
  const { video: v2 } = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_A, body: { title: '删我分片' } }))
  const uid2 = 'aabbccdd11223344'
  for (let i = 0; i < 3; i++) {
    await videos(req({ method: 'POST', path: `/api/videos/${v2.id}/upload-result-chunk`, visitor: V_A, body: { uploadId: uid2, index: String(i), total: '3' }, files: [{ name: 'c', type: 'application/octet-stream', data: new Uint8Array(8 + i) }] }))
  }
  const comp2 = await videos(req({ method: 'POST', path: `/api/videos/${v2.id}/upload-result-complete`, visitor: V_A, body: { uploadId: uid2, total: '3', mime: 'video/webm' }, files: [{ name: 'cover.jpg', type: 'image/jpeg', data: new Uint8Array(4) }] }))
  ok(comp2.ok === true && comp2.video.resultParts?.urls?.length === 3, '准备：旧分片成片 3 片 + 封面')
  const del2 = await videos(req({ method: 'DELETE', path: `/api/videos/${v2.id}`, visitor: V_A }))
  ok(del2.ok === true, '删除分片成片作品成功')
  ok([0, 1, 2].every((i) => !storage.objs.has(`videos/${v2.id}.res.part${i}`)) && !storage.objs.has(`videos/${v2.id}-cover.jpg`), '全部分片 + 封面对象被清理')

  // 7.3 站内 /assets/... 不可删（行内引用站内静态时 DELETE 不触碰站点资源）
  db._rows.set('id_asset_ref', { id: 'id_asset_ref', visitor_id: V_A, title: '站内音频', config_json: '{}', status: 'exported', result_url: '/assets/audio/long-180s.m4a', cover_url: '/assets/audio/piano-slow-fast.m4a', result_parts_json: null, created_at: 1, updated_at: 1 })
  const delAsset = await videos(req({ method: 'DELETE', path: '/api/videos/id_asset_ref', visitor: V_A }))
  ok(delAsset.ok === true && !db._rows.has('id_asset_ref') && !storage.removed.some((p) => p.startsWith('assets/') || p.startsWith('/') || p.startsWith('site/')), '引用 /assets/... 的作品删除：只删行，不调用 remove 删站内静态')

  // 7.4 单对象删除失败不阻断响应（best-effort）
  const { video: v3 } = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_A, body: { title: '删我失败' } }))
  const v3path = `videos/${v3.id}.webm`
  storage.objs.set(v3path, new Uint8Array(30))
  storage.failPaths.add(v3path)
  const del3 = await videos(req({ method: 'DELETE', path: `/api/videos/${v3.id}`, visitor: V_A }))
  ok(del3.ok === true && !db._rows.has(v3.id), 'storage.remove 抛错时 DELETE 仍返回 ok 且行已删（不阻断响应）')
  storage.failPaths.clear()

  // 7.5 B 删 A 的作品：对象与行都不动
  const { video: v4 } = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_A, body: { title: '别人的' } }))
  storage.objs.set(`videos/${v4.id}.webm`, new Uint8Array(30))
  const bDel4 = await videos(req({ method: 'DELETE', path: `/api/videos/${v4.id}`, visitor: V_B }))
  ok(bDel4.__adepHttp?.status === 404 && db._rows.has(v4.id) && storage.objs.has(`videos/${v4.id}.webm`), 'B 删 A 的作品 → 404，行与存储对象均保留')

  // 7.6 歌曲：直传单文件 + uploads 行删除后清理对象；旧分片歌曲清理全部分片；站内引用不动
  const sIssue = await songs(req({ method: 'POST', path: '/api/songs/upload-url', visitor: V_A, body: { filename: '直传.wav' } }))
  storage.objs.set(sIssue.path, new Uint8Array(400))
  const sDone = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: sIssue.uploadId, path: sIssue.path, filename: '直传.wav', title: '直传歌曲' } }))
  ok(sDone.ok === true && sDone.via === 'direct', '准备：直传单文件歌曲登记成功')
  const sDel = await songs(req({ method: 'DELETE', path: '/api/songs', query: { id: sDone.song.id }, visitor: V_A }))
  ok(sDel.ok === true && !db._table('songs').has(sDone.song.id), '删除直传歌曲成功')
  ok(!storage.objs.has(sIssue.path), '直传歌曲单文件对象被 storage.remove 清理')
  ok(!db._table('uploads').has(sIssue.uploadId), '该歌曲对应的 uploads 凭证行一并删除')

  const SUID = 'ccddeeff00112233'
  for (let i = 0; i < 3; i++) {
    await songs(req({ method: 'POST', path: '/api/songs/upload-chunk', visitor: V_A, body: { uploadId: SUID, index: String(i), total: '3' }, files: [{ name: 'c', type: 'application/octet-stream', data: new Uint8Array(9) }] }))
  }
  const sChunk = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: SUID, total: 3, filename: 'big.wav', title: '分片歌', mime: 'audio/wav' } }))
  ok(sChunk.ok === true && sChunk.song.audioParts?.urls?.length === 3, '准备：分片歌曲 3 片')
  const sChunkDel = await songs(req({ method: 'DELETE', path: '/api/songs', query: { id: sChunk.song.id }, visitor: V_A }))
  ok(sChunkDel.ok === true && [0, 1, 2].every((i) => !storage.objs.has(`songs/up_${SUID}.part${i}`)), '旧分片歌曲删除：3 片对象全部清理')

  const siteSong = await songs(req({ method: 'POST', path: '/api/songs', visitor: V_A, body: { title: '站内样本', audioUrl: '/assets/audio/long-180s.m4a', durationMs: 180000 } }))
  const siteDel = await songs(req({ method: 'DELETE', path: '/api/songs', query: { id: siteSong.song.id }, visitor: V_A }))
  ok(siteDel.ok === true && !db._table('songs').has(siteSong.song.id) && !storage.removed.some((p) => p.startsWith('assets/') || p.startsWith('site/')), '引用 /assets/... 的歌曲删除：只删行，不删站内静态')

  // 7.7 单对象失败不阻断歌曲删除
  const s2Issue = await songs(req({ method: 'POST', path: '/api/songs/upload-url', visitor: V_A, body: { filename: '坏对象.wav' } }))
  storage.objs.set(s2Issue.path, new Uint8Array(20))
  storage.failPaths.add(s2Issue.path)
  const s2Done = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: s2Issue.uploadId, path: s2Issue.path, filename: '坏对象.wav' } }))
  const s2Del = await songs(req({ method: 'DELETE', path: '/api/songs', query: { id: s2Done.song.id }, visitor: V_A }))
  ok(s2Del.ok === true && !db._table('songs').has(s2Done.song.id), '歌曲对象 remove 抛错：DELETE 仍 ok 且行已删')
  storage.failPaths.clear()
}

console.log('\n== 8. uploads 惰性清扫（R6-03） ==')
{
  const db = makeDb()
  const removed = []
  const objs = new Set()
  const failAll = { on: false }
  const storage = {
    async upload(p, data) { objs.add(p) },
    async get(p) { if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND'); return new Uint8Array(1) },
    async remove(p) {
      removed.push(p)
      if (failAll.on) throw new Error('STORAGE_FAIL')
      if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND')
      objs.delete(p)
    },
    async list(prefix = '') { return [...objs].filter((k) => k.startsWith(prefix)).map((path) => ({ path })) },
    async getUrl(p) { return { url: `https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/${encodeURIComponent(p)}`, expiresAt: null } },
    async getUploadUrl(prefix, ttl) {
      return { url: `https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/${encodeURIComponent(prefix)}?x-visibility=public`, expiresAt: new Date(Date.now() + (ttl || 900) * 1000).toISOString(), prefix }
    },
  }
  const req = makeClient(db, storage)
  const UP = db._table('uploads')
  const H = 3600 * 1000
  const now = Date.now()
  const mk = (id, path, createdAgoH, usedAgoH = null, videoId = null) => ({
    id, visitor_id: V_A, kind: videoId ? 'video-result' : 'song', video_id: videoId, path, ext: 'wav', mime: 'audio/wav',
    created_at: now - createdAgoH * H, used_at: usedAgoH === null ? null : now - usedAgoH * H,
  })

  // 种子：过期未消费（对象在 / 对象不在）、未过期未消费、已消费 >7d、已消费 <7d
  UP.set('u_stale_obj', mk('u_stale_obj', 'songs/up_stale_obj.wav', 25)); objs.add('songs/up_stale_obj.wav')
  UP.set('u_stale_noobj', mk('u_stale_noobj', 'songs/up_stale_noobj.wav', 26))
  UP.set('u_fresh', mk('u_fresh', 'songs/up_fresh.wav', 1)); objs.add('songs/up_fresh.wav')
  UP.set('u_used_old', mk('u_used_old', 'songs/up_used_old.wav', 24 * 10, 24 * 8)); objs.add('songs/up_used_old.wav')
  UP.set('u_used_new', mk('u_used_new', 'songs/up_used_new.wav', 24 * 3, 24 * 2)); objs.add('songs/up_used_new.wav')

  // 8.1 歌曲 upload-url 签发前顺带清扫
  const su = await songs(req({ method: 'POST', path: '/api/songs/upload-url', visitor: V_A, body: { filename: 'a.wav' } }))
  ok(su.ok === true && UP.has(su.uploadId), '签发照常成功并写入新凭证行（清扫不阻塞签发）')
  ok(!UP.has('u_stale_obj') && !objs.has('songs/up_stale_obj.wav'), '过期未消费 + 对象存在：先 storage.remove 再删行')
  ok(!UP.has('u_stale_noobj') && removed.includes('songs/up_stale_noobj.wav'), '过期未消费 + 对象不存在：remove 抛错被吞掉，行仍删除')
  ok(UP.has('u_fresh') && objs.has('songs/up_fresh.wav'), '未过期未消费（1h）：行与对象均保留')
  ok(!UP.has('u_used_old'), '已消费超过 7 天：删行')
  ok(objs.has('songs/up_used_old.wav'), '已消费超过 7 天：对象保留（记录仍可能引用，不删对象）')
  ok(UP.has('u_used_new') && objs.has('songs/up_used_new.wav'), '已消费 7 天内（2d）：行与对象均保留')

  // 8.2 每次最多 20 行；视频 upload-url 同样触发清扫
  for (let i = 0; i < 25; i++) {
    const id = `u_bulk_${String(i).padStart(2, '0')}`
    UP.set(id, mk(id, `songs/up_${id}.wav`, 30)); objs.add(`songs/up_${id}.wav`)
  }
  const { video } = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_A, body: { title: '清扫触发' } }))
  const vIssue = await videos(req({ method: 'POST', path: `/api/videos/${video.id}/upload-url`, visitor: V_A, body: { ext: 'webm' } }))
  ok(vIssue.ok === true && UP.has(vIssue.uploadId), '视频 upload-url：签发成功并写入成片 + 封面凭证行')
  const bulkLeft = [...UP.values()].filter((r) => String(r.id).startsWith('u_bulk_')).length
  ok(bulkLeft === 5, `单次清扫最多 20 行：25 条过期未消费 → 一次只剩 ${bulkLeft} 条（期望 5）`)
  // 再签发一次：剩余 5 条被清掉；新签发的凭证行（刚创建、未消费）必须保留
  const su2 = await songs(req({ method: 'POST', path: '/api/songs/upload-url', visitor: V_A, body: { filename: 'b.wav' } }))
  const bulkLeft2 = [...UP.values()].filter((r) => String(r.id).startsWith('u_bulk_')).length
  ok(su2.ok === true && bulkLeft2 === 0, '下一次签发继续清掉剩余 5 条过期凭证')
  ok(UP.has(su.uploadId) && UP.has(vIssue.uploadId) && UP.has(vIssue.cover.uploadId) && UP.has(su2.uploadId), '新签发（未过期）的凭证行不受清扫影响')

  // 8.3 remove 全部失败 / 表异常：清扫异常吞掉，不影响签发
  failAll.on = true
  UP.set('u_stale_fail', mk('u_stale_fail', 'songs/up_stale_fail.wav', 27)); objs.add('songs/up_stale_fail.wav')
  const su3 = await songs(req({ method: 'POST', path: '/api/songs/upload-url', visitor: V_A, body: { filename: 'c.wav' } }))
  ok(su3.ok === true && !UP.has('u_stale_fail'), 'storage.remove 全部抛错：清扫吞掉异常，行照删，签发仍成功')
  failAll.on = false

  // 8.4 uploads 表不可用（旧库无该表）：sweep 吞掉异常，upload-url 仍正常签发
  const db2 = makeDb()
  const brokenDb = {
    _rows: db2._rows,
    table(name) {
      if (name === 'uploads') {
        // 模拟 sweep 查询/删除抛错（如旧库缺索引/表），但签发写入正常：sweep 必须吞掉异常、不阻塞签发
        const q = { where() { return q }, orderBy() { return q }, limit() { return q }, async get() { throw new Error('SWEEP_QUERY_FAIL') }, async delete() { throw new Error('SWEEP_DELETE_FAIL') } }
        return { where() { return q }, async insert() {} }
      }
      return db2.table(name)
    },
  }
  const reqBroken = makeClient(brokenDb, storage)
  const su4 = await songs(reqBroken({ method: 'POST', path: '/api/songs/upload-url', visitor: V_A, body: { filename: 'd.wav' } }))
  ok(su4.ok === true && su4.uploadUrl, 'uploads 表查询抛错：sweep 吞掉异常，upload-url 仍正常返回签发结果')
}

console.log('\n== 9. 直传登记幂等与崩溃恢复（R7-01） ==')
{
  const PROJ_DOMAIN = 'https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/'
  const objs = new Map()
  const storage = {
    async upload(p, data) { objs.set(p, data instanceof Uint8Array ? data : new Uint8Array(data)) },
    async get(p) { if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND'); return objs.get(p) },
    async remove(p) { if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND'); objs.delete(p) },
    async list(prefix = '') { return [...objs.keys()].filter((k) => k.startsWith(prefix)).map((path) => ({ path, size: objs.get(path).size || 1 })) },
    async getUrl(p) { if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND'); return { url: `${PROJ_DOMAIN}${encodeURIComponent(p)}`, expiresAt: null } },
    async getUploadUrl(prefix, ttl) {
      const url = `https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/${encodeURIComponent(prefix.replace(/\/$/, ''))}?x-expires=999&x-signature=sig&x-visibility=public`
      return { url, expiresAt: new Date(Date.now() + (ttl || 900) * 1000).toISOString(), prefix }
    },
  }
  const db = makeDb()
  const req = makeClient(db, storage)
  const UP = db._table('uploads')
  const SONGS = db._table('songs')
  const U = (p) => `${PROJ_DOMAIN}${encodeURIComponent(p)}`

  // 9.1 歌曲：首次登记成功后同 uploadId 重放 → already:true，记录数不增，返回同一首；used_at 不被改写
  const si = await songs(req({ method: 'POST', path: '/api/songs/upload-url', visitor: V_A, body: { filename: '幂等.wav' } }))
  objs.set(si.path, { size: 100 })
  const first = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: si.uploadId, path: si.path, filename: '幂等.wav', title: '幂等歌', durationMs: 30000 } }))
  ok(first.ok === true && first.via === 'direct' && !first.already, '准备：歌曲直传首次登记成功（非 already）')
  const used1 = UP.get(si.uploadId).used_at
  const n1 = SONGS.size
  const second = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: si.uploadId, path: si.path, filename: '幂等.wav', title: '换个标题也不覆盖' } }))
  ok(second.ok === true && second.already === true && second.via === 'direct' && second.song.id === first.song.id && second.song.title === '幂等歌', '歌曲重放：already:true 返回已建记录（标题等字段不被覆盖）')
  ok(SONGS.size === n1 && UP.get(si.uploadId).used_at === used1, '歌曲重放：记录数不增、used_at 不变')
  const bStealUsed = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_B, body: { uploadId: si.uploadId, path: si.path } }))
  ok(bStealUsed.__adepHttp?.status === 403 && bStealUsed.__adepHttp.body.error === 'UPLOAD_FORBIDDEN', '其他访客使用已消费的歌曲凭证 → 403 UPLOAD_FORBIDDEN')

  // 9.2 歌曲：凭证已 mark used 但产物不存在（上次 mark 后崩溃）→ 允许按原逻辑重新登记并插入
  const orphanPath = 'songs/up_orphanused0000000001.wav'
  UP.set('orphanused0000000001', { id: 'orphanused0000000001', visitor_id: V_A, kind: 'song', video_id: null, path: orphanPath, ext: 'wav', mime: 'audio/wav', created_at: Date.now(), used_at: Date.now() - 5000 })
  objs.set(orphanPath, { size: 50 })
  const recover = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: 'orphanused0000000001', path: orphanPath, filename: '崩溃恢复.wav', title: '崩溃恢复' } }))
  ok(recover.ok === true && !recover.already && recover.via === 'direct' && String(recover.song.audioUrl).includes('orphanused0000000001') && SONGS.size === n1 + 1, '凭证已用但产物不存在（崩溃恢复）：允许重新登记并插入新记录')

  // 9.3 成片：同 uploadId 重放返回同一作品，result_url / cover_url 不被覆盖，result_parts_json 保持 null
  const { video } = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_A, body: { title: '幂等成片' } }))
  const vi = await videos(req({ method: 'POST', path: `/api/videos/${video.id}/upload-url`, visitor: V_A, body: { ext: 'webm' } }))
  objs.set(vi.path, { size: 200 }); objs.set(vi.cover.path, { size: 20 })
  const vFirst = await videos(req({ method: 'POST', path: `/api/videos/${video.id}/result`, visitor: V_A, body: { uploadId: vi.uploadId, path: vi.path, coverUploadId: vi.cover.uploadId, coverPath: vi.cover.path } }))
  ok(vFirst.ok === true && vFirst.via === 'direct' && !vFirst.already && vFirst.video.resultParts === null, '准备：成片直传首次登记成功（单文件）')
  const vSecond = await videos(req({ method: 'POST', path: `/api/videos/${video.id}/result`, visitor: V_A, body: { uploadId: vi.uploadId, path: vi.path } }))
  ok(vSecond.ok === true && vSecond.already === true && vSecond.video.id === video.id && vSecond.video.resultUrl === U(vi.path) && vSecond.video.coverUrl === U(vi.cover.path), '成片重放：already:true 返回同一作品（resultUrl / coverUrl 保留）')
  ok(db._rows.get(video.id).result_parts_json === null && db._rows.get(video.id).status === 'exported', '成片重放：result_parts_json 保持 null、状态 exported')
  const bStealV = await videos(req({ method: 'POST', path: `/api/videos/${video.id}/result`, visitor: V_B, body: { uploadId: vi.uploadId, path: vi.path } }))
  ok(bStealV.__adepHttp?.status === 404, '其他访客对 A 的作品重放成片登记 → 404（作品归属隔离优先）')

  // 9.4 成片：凭证已用但 result_url 不指向该凭证 path（产物不存在）→ 允许重新登记（覆盖为本次直传）
  const { video: v2 } = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_A, body: { title: '成片崩溃恢复' } }))
  const oldPath = `videos/${v2.id}.mp4`
  db._rows.set(v2.id, { ...db._rows.get(v2.id), status: 'exported', result_url: U(oldPath), cover_url: null, result_parts_json: JSON.stringify({ mime: 'video/webm', urls: [U(oldPath)] }) })
  const staleUsedId = 'staleused00000000000001'
  const stalePath = `videos/${v2.id}.webm`
  UP.set(staleUsedId, { id: staleUsedId, visitor_id: V_A, kind: 'video-result', video_id: v2.id, path: stalePath, ext: 'webm', mime: 'video/webm', created_at: Date.now(), used_at: Date.now() - 1000 })
  objs.set(stalePath, { size: 300 })
  const vRecover = await videos(req({ method: 'POST', path: `/api/videos/${v2.id}/result`, visitor: V_A, body: { uploadId: staleUsedId, path: stalePath } }))
  ok(vRecover.ok === true && !vRecover.already && vRecover.via === 'direct' && vRecover.video.resultUrl === U(stalePath) && vRecover.video.resultParts === null && db._rows.get(v2.id).result_parts_json === null, '凭证已用但该行 result_url 不是本凭证 path（产物不存在）：允许重新登记，清掉旧 parts 并覆盖为本次直链')
}


console.log('\n== 10. R8 节拍预分析缓存（songs.rhythm_json / POST /api/songs/rhythm） ==')
{
  const PROJ_DOMAIN = 'https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/'
  const objs = new Map()
  const storage = {
    async upload(p, data) { objs.set(p, data instanceof Uint8Array ? data : new Uint8Array(data)) },
    async get(p) { if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND'); return objs.get(p) },
    async remove(p) { if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND'); objs.delete(p) },
    async list(prefix = '') { return [...objs.keys()].filter((k) => k.startsWith(prefix)).map((path) => ({ path, size: objs.get(path).size || 1 })) },
    async getUrl(p) { return { url: `${PROJ_DOMAIN}${encodeURIComponent(p)}`, expiresAt: null } },
    async getUploadUrl(prefix, ttl) {
      const url = `https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/${encodeURIComponent(prefix.replace(/\/$/, ''))}?x-expires=999&x-signature=sig&x-visibility=public`
      return { url, expiresAt: new Date(Date.now() + (ttl || 900) * 1000).toISOString(), prefix }
    },
  }
  const db = makeDb()
  const req = makeClient(db, storage)
  const RHYTHM_A = { version: 2, beats: [100, 350, 600, 880, 1120], fast: [0, 1, 1, 0, 1], beatPeriod: 260 }
  const eqBeats = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i])

  // 10.1 直传单文件：带合法 rhythm → 落库 rhythm_json、响应 / 详情 / 列表均返回；beatPeriod / fast 完整保留
  const si = await songs(req({ method: 'POST', path: '/api/songs/upload-url', visitor: V_A, body: { filename: '节拍直传.wav' } }))
  objs.set(si.path, { size: 100 })
  const sDirect = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: si.uploadId, path: si.path, filename: '节拍直传.wav', title: '节拍直传', durationMs: 30000, rhythm: RHYTHM_A } }))
  ok(sDirect.ok === true && sDirect.song.rhythm && sDirect.song.rhythm.version === 2 && eqBeats(sDirect.song.rhythm.beats, RHYTHM_A.beats) && eqBeats(sDirect.song.rhythm.fast, RHYTHM_A.fast) && sDirect.song.rhythm.beatPeriod === 260, '直传登记带 rhythm → 响应 song.rhythm 完整返回（beats/fast/beatPeriod/version）')
  ok(JSON.parse(db._table('songs').get(sDirect.song.id).rhythm_json).beats.length === 5, '直传登记带 rhythm → 落库 rhythm_json')
  const gDirect = await songs(req({ method: 'GET', path: '/api/songs', query: { id: sDirect.song.id }, visitor: V_A }))
  ok(gDirect.ok === true && gDirect.song.rhythm && eqBeats(gDirect.song.rhythm.beats, RHYTHM_A.beats), 'GET /api/songs?id= 详情返回完整 rhythm')
  const lDirect = await songs(req({ method: 'GET', path: '/api/songs', visitor: V_A }))
  const listed = (lDirect.songs || []).find((x) => x.id === sDirect.song.id)
  ok(!!listed && listed.rhythm && eqBeats(listed.rhythm.beats, RHYTHM_A.beats), 'GET /api/songs 列表同样返回 rhythm（对象）且不破坏其它字段')
  ok(listed.title === '节拍直传' && listed.audioUrl === sDirect.song.audioUrl && listed.audioParts === null && Array.isArray(listed.lyrics?.lines), '列表 rhythm 不破坏现有字段（title/audioUrl/audioParts/lyrics）')
  // 已消费凭证重放：不覆盖 rhythm / 标题
  const replay = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: si.uploadId, path: si.path, title: '改名', rhythm: { version: 2, beats: [1], fast: [0], beatPeriod: 100 } } }))
  ok(replay.already === true && eqBeats(replay.song.rhythm.beats, RHYTHM_A.beats) && replay.song.title === '节拍直传', '幂等重放不覆盖已入库 rhythm 与标题')
  // 直传幂等恢复（凭证已用但产物不存在）：重新登记可带 rhythm
  const orphanId = 'rhythmorphan000000000001'
  const orphanPath = `songs/up_${orphanId}.wav`
  db._table('uploads').set(orphanId, { id: orphanId, visitor_id: V_A, kind: 'song', video_id: null, path: orphanPath, ext: 'wav', mime: 'audio/wav', created_at: Date.now(), used_at: Date.now() - 1000 })
  objs.set(orphanPath, { size: 10 })
  const rec = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: orphanId, path: orphanPath, filename: '恢复.wav', rhythm: RHYTHM_A } }))
  ok(rec.ok === true && !rec.already && rec.song.rhythm && eqBeats(rec.song.rhythm.beats, RHYTHM_A.beats), '崩溃恢复重新登记带 rhythm → 同样入库')

  // 10.2 分片合并上传带 rhythm
  const CUID = 'rhythmchunk000000000001'
  for (let i = 0; i < 2; i++) {
    const r = await songs(req({ method: 'POST', path: '/api/songs/upload-chunk', visitor: V_A, body: { uploadId: CUID, index: String(i), total: '2' }, files: [{ name: 'c', type: 'application/octet-stream', data: new Uint8Array(6) }] }))
    ok(r.ok === true, `准备：分片 ${i} 上传成功`)
  }
  const RHYTHM_B = { version: 2, beats: [10, 20, 30], fast: [1, 0, 1], beatPeriod: 160 }
  const sChunk = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: CUID, total: 2, filename: '节拍分片.wav', title: '节拍分片', rhythm: RHYTHM_B } }))
  ok(sChunk.ok === true && sChunk.song.rhythm && eqBeats(sChunk.song.rhythm.beats, RHYTHM_B.beats) && sChunk.song.audioParts?.urls?.length === 2, '分片 complete 带 rhythm → 落库并返回，audioParts 2 片不变')

  // 10.3 multipart 旧上传带 rhythm（表单字段为 JSON 字符串）
  const sMulti = await songs(req({ method: 'POST', path: '/api/songs/upload', visitor: V_A, files: [{ name: '节拍旧传.m4a', type: 'audio/mp4', data: new Uint8Array(8) }], body: { title: '节拍旧传', durationMs: 30000, rhythm: JSON.stringify(RHYTHM_A) } }))
  ok(sMulti.ok === true && sMulti.song.rhythm && eqBeats(sMulti.song.rhythm.beats, RHYTHM_A.beats), 'POST /api/songs/upload（multipart）带 rhythm JSON 字符串 → 入库并返回')

  // 10.4 非法 rhythm 静默忽略（上传仍成功，rhythm=null）
  const badCases = [
    ['版本不匹配', { ...RHYTHM_A, version: 99 }],
    ['beats 为空', { version: 2, beats: [], fast: [], beatPeriod: 650 }],
    ['beats 含非有限数', { version: 2, beats: [10, null, 30], fast: [0, 0, 0] }],
    ['beats 含字符串', { version: 2, beats: ['10', '20'], fast: [0, 0] }],
    ['beats 非递增', { version: 2, beats: [100, 50, 200], fast: [0, 0, 0] }],
    ['beats 超上限（负）', { version: 2, beats: [-1, 20], fast: [0, 0] }],
    ['beats 超上限（>30min）', { version: 2, beats: [20, 30 * 60 * 1000 + 1], fast: [0, 0] }],
    ['fast 长度不一致', { version: 2, beats: [10, 20, 30], fast: [0, 1] }],
    ['fast 含非法值', { version: 2, beats: [10, 20], fast: [0, 2] }],
    ['超过 32KB', { version: 2, beats: Array.from({ length: 5000 }, (_, i) => i * 10), fast: new Array(5000).fill(0) }],
    ['非对象（数组）', [1, 2, 3]],
    ['非对象（字符串）', 'not-json'],
  ]
  let badOk = 0
  for (const [label, rhythm] of badCases) {
    const r = await songs(req({ method: 'POST', path: '/api/songs', visitor: V_A, body: { title: `非法-${label}`, audioUrl: '/assets/audio/demo.m4a', durationMs: 30000, rhythm } }))
    if (r.ok === true && r.song.rhythm === null && db._table('songs').get(r.song.id).rhythm_json === null) badOk++
    else console.error('    非法 rhythm 未被忽略：', label, r?.song?.rhythm?.beats?.length)
  }
  ok(badOk === badCases.length, `非法 rhythm ${badCases.length} 种（版本/空/NaN/字符串/非递增/负数/超长/fast 不符/超 32KB/非对象）全部静默忽略，上传仍成功且 rhythm=null`)
  // 直传 upload-complete 带非法 rhythm：仍成功、rhythm null
  const siBad = await songs(req({ method: 'POST', path: '/api/songs/upload-url', visitor: V_A, body: { filename: '非法直传.wav' } }))
  objs.set(siBad.path, { size: 10 })
  const sBad = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: siBad.uploadId, path: siBad.path, filename: '非法直传.wav', rhythm: { version: 7, beats: [1, 2] } } }))
  ok(sBad.ok === true && sBad.song.rhythm === null && db._table('songs').get(sBad.song.id).rhythm_json === null, '直传登记带非法 rhythm → 上传仍成功、rhythm=null（不报错）')
  // 合法但缺 fast → 补零；beatPeriod 非法 → 650；beats 非整数（10ms 整数）原样保留
  const sLoose = await songs(req({ method: 'POST', path: '/api/songs', visitor: V_A, body: { title: '宽松归一', audioUrl: '/assets/audio/demo.m4a', rhythm: { version: 2, beats: [100, 250.5, 250.5], beatPeriod: 'x' } } }))
  ok(sLoose.ok === true && eqBeats(sLoose.song.rhythm.fast, [0, 0, 0]) && sLoose.song.rhythm.beatPeriod === 650 && eqBeats(sLoose.song.rhythm.beats, [100, 250.5, 250.5]), '缺 fast 补零、beatPeriod 非法回落 650、beats 原样保留（不四舍五入）')

  // 10.5 老数据 / AI 歌无 rhythm → null（不破坏现有字段）
  const legacy = await songs(req({ method: 'POST', path: '/api/songs', visitor: V_A, body: { title: '老数据', audioUrl: '/assets/audio/demo.m4a', durationMs: 30000 } }))
  ok(legacy.ok === true && legacy.song.rhythm === null && db._table('songs').get(legacy.song.id).rhythm_json === null, '未带 rhythm 的歌曲 rhythm=null（老数据 / AI 生成歌兼容）')
  // 模拟旧库行（没有 rhythm_json 属性）
  db._table('songs').set('id_legacy_nocol', { id: 'id_legacy_nocol', visitor_id: V_A, title: '无列老歌', source: 'upload', audio_url: '/assets/audio/demo.m4a', duration_ms: 30000, lyrics_json: '{"lines":[]}', status: 'succeeded', error: null, created_at: 1 })
  const gLegacy = await songs(req({ method: 'GET', path: '/api/songs', query: { id: 'id_legacy_nocol' }, visitor: V_A }))
  ok(gLegacy.ok === true && gLegacy.song.rhythm === null && gLegacy.song.title === '无列老歌', '旧库无 rhythm_json 列的行：详情 rhythm=null，其余字段正常')

  // 10.6 POST /api/songs/rhythm 回写缓存：归属 / 校验 / 版本覆盖 / 不越权改其它字段
  const RHYTHM_C = { version: 2, beats: [5, 105, 205, 305], fast: [0, 0, 1, 1], beatPeriod: 100 }
  const w1 = await songs(req({ method: 'POST', path: '/api/songs/rhythm', visitor: V_A, body: { id: legacy.song.id, rhythm: RHYTHM_C, audioUrl: 'https://evil/x', visitorId: V_B, title: '改标题' } }))
  ok(w1.ok === true && w1.rhythm && eqBeats(w1.rhythm.beats, RHYTHM_C.beats) && w1.rhythm.version === 2, '归属访客回写自己的歌：返回更新后的 rhythm（版本匹配）')
  const gW1 = await songs(req({ method: 'GET', path: '/api/songs', query: { id: legacy.song.id }, visitor: V_A }))
  const rowW1 = db._table('songs').get(legacy.song.id)
  ok(eqBeats(gW1.song.rhythm.beats, RHYTHM_C.beats) && rowW1.audio_url === '/assets/audio/demo.m4a' && rowW1.visitor_id === V_A && rowW1.title === '老数据', '回写只更新 rhythm_json：audio_url / visitor_id / title 等字段不被越权修改')
  // 覆盖旧缓存（模拟算法版本升级后重算覆盖）
  const RHYTHM_D = { version: 2, beats: [7, 77, 177], fast: [1, 1, 0], beatPeriod: 700 }
  const w2 = await songs(req({ method: 'POST', path: '/api/songs/rhythm', visitor: V_A, body: { id: legacy.song.id, rhythm: RHYTHM_D } }))
  ok(w2.ok === true && eqBeats(w2.rhythm.beats, RHYTHM_D.beats) && w2.rhythm.beatPeriod === 700, '再次回写覆盖旧 rhythm（beats/fast/beatPeriod 全部更新）')
  // 跨访客 → 404 且数据不变
  const wB = await songs(req({ method: 'POST', path: '/api/songs/rhythm', visitor: V_B, body: { id: legacy.song.id, rhythm: RHYTHM_A } }))
  ok(wB.__adepHttp?.status === 404 && wB.__adepHttp.body.error === 'NOT_FOUND' && eqBeats(JSON.parse(db._table('songs').get(legacy.song.id).rhythm_json).beats, RHYTHM_D.beats), '其他访客回写 A 的歌曲 → 404 NOT_FOUND，原 rhythm 不被改写')
  // 不存在的 id → 404；无访客头 → 400；缺 id → 400
  const wNone = await songs(req({ method: 'POST', path: '/api/songs/rhythm', visitor: V_A, body: { id: 'id_not_exist', rhythm: RHYTHM_A } }))
  ok(wNone.__adepHttp?.status === 404, '回写不存在的歌曲 → 404')
  const wNoV = await songs(req({ method: 'POST', path: '/api/songs/rhythm', body: { id: legacy.song.id, rhythm: RHYTHM_A } }))
  ok(wNoV.__adepHttp?.status === 400 && wNoV.__adepHttp.body.error === 'VISITOR_REQUIRED', '无访客头回写 → 400 VISITOR_REQUIRED')
  const wNoId = await songs(req({ method: 'POST', path: '/api/songs/rhythm', visitor: V_A, body: { rhythm: RHYTHM_A } }))
  ok(wNoId.__adepHttp?.status === 400 && wNoId.__adepHttp.body.error === 'ID_REQUIRED', '缺 id 回写 → 400 ID_REQUIRED')
  // 非法 rhythm → 400 BAD_RHYTHM 且不变
  for (const bad of [{ version: 1, beats: [1] }, { version: 2, beats: [] }, { version: 2, beats: 'x' }, null, { version: 2, beats: [1], fast: [0, 1] }, { version: 2, beats: Array.from({ length: 5000 }, (_, i) => i * 10), fast: new Array(5000).fill(0) }]) {
    const wb = await songs(req({ method: 'POST', path: '/api/songs/rhythm', visitor: V_A, body: { id: legacy.song.id, rhythm: bad } }))
    ok(wb.__adepHttp?.status === 400 && wb.__adepHttp.body.error === 'BAD_RHYTHM' && eqBeats(JSON.parse(db._table('songs').get(legacy.song.id).rhythm_json).beats, RHYTHM_D.beats), '非法 rhythm 回写 → 400 BAD_RHYTHM，原缓存不变（版本/空/非数组/fast 长度/超 32KB）')
  }
  // 无主历史数据（visitor_id NULL）不可回写
  db._table('songs').set('id_orphan_legacy', { id: 'id_orphan_legacy', visitor_id: null, title: '无主老歌', source: 'upload', audio_url: '/assets/audio/demo.m4a', duration_ms: 30000, lyrics_json: '{"lines":[]}', rhythm_json: null, status: 'succeeded', error: null, created_at: 1 })
  const wOrphan = await songs(req({ method: 'POST', path: '/api/songs/rhythm', visitor: V_A, body: { id: 'id_orphan_legacy', rhythm: RHYTHM_A } }))
  ok(wOrphan.__adepHttp?.status === 404 && db._table('songs').get('id_orphan_legacy').rhythm_json === null, '无主历史数据（visitor_id NULL）不可回写 → 404')
  // 回写后重新 GET 列表也能读到新缓存
  const lAfter = await songs(req({ method: 'GET', path: '/api/songs', visitor: V_A }))
  ok(eqBeats(lAfter.songs.find((x) => x.id === legacy.song.id)?.rhythm?.beats, RHYTHM_D.beats), '回写后列表接口读到最新 rhythm')

  // 声部缓存与节拍共用歌曲归属，错误写入不得替换原缓存。
  const bands = { version: BANDS_VERSION, beatKey: bandBeatKey(RHYTHM_D.beats), active: [0, 1], assign: [0, 1, 0], melodyBand: 1, bands: BAND_DEFS }
  const writeBands = (visitor, payload) => songs(req({ method: 'POST', path: '/api/songs/bands', visitor, body: { id: legacy.song.id, bands: payload } }))
  const saved = await writeBands(V_A, bands)
  ok(saved.ok && saved.bands?.beatKey === bands.beatKey && eqBeats(saved.bands.assign, bands.assign), '声部缓存保留原始拍点摘要和逐音归属')
  const before = db._table('songs').get(legacy.song.id).bands_json
  const foreign = await writeBands(V_B, { ...bands, assign: [1, 0, 1] })
  ok(foreign.__adepHttp?.status === 404, '其他访客回写声部缓存返回 404')
  for (const bad of [{ beatKey: '' }, { version: BANDS_VERSION - 1 }, { active: [0, 0] }, { assign: [2, 0, 0] }, { degraded: true }]) {
    const resp = await writeBands(V_A, { ...bands, ...bad })
    ok(resp.__adepHttp?.status === 400 && resp.__adepHttp.body.error === 'BAD_BANDS', '拒绝非法或过期声部缓存 ' + JSON.stringify(bad))
  }
  ok(before && db._table('songs').get(legacy.song.id).bands_json === before, '拒绝写入后保留原始声部缓存')
}

console.log('\n== 11. P2-57 布局结论服务端缓存（drop_layouts）归属隔离 / 校验 / 级联清理 ==')
{
  const db = makeDb()
  const req = makeClient(db)
  const LAYOUTS = db._table('drop_layouts')

  // 11.1 A 先建自己的作品（用于 videoId 归属校验）
  const aVideo = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_A, body: { title: '布局缓存归属' } }))
  const vid = aVideo.video.id
  const KEY_A = 'mr-drop-layout:v_isolation_A_0001:v1:1:1:1:30000:habc123'
  const payload = {
    key: KEY_A, videoId: vid, seed: 2, version: 1, levelVersion: 1,
    configHash: 'habc123', hits: 36, violations: 0, buildMs: 1200,
  }

  // 11.2 A 回写布局结论成功（owner 取自身份，不信 body）
  const putA = await layouts(req({ method: 'PUT', path: '/api/layouts', visitor: V_A, body: payload }))
  ok(putA.ok === true, 'A PUT 自己作品的布局结论成功')
  const rowA = [...LAYOUTS.values()].find((r) => r.cache_key === KEY_A)
  ok(rowA && rowA.owner === V_A && rowA.video_id === vid && rowA.seed === 2 && rowA.hits === 36, '落库归属 owner=V_A，seed/hits 与载荷一致')

  // 11.3 A 读回命中：entry 字段完整
  const getA = await layouts(req({ method: 'GET', path: '/api/layouts', query: { key: KEY_A, videoId: vid }, visitor: V_A }))
  ok(getA.ok === true && getA.hit === true && getA.entry?.seed === 2 && getA.entry.version === 1 &&
    getA.entry.levelVersion === 1 && getA.entry.hits === 36 && getA.entry.configHash === 'habc123',
    'A GET 命中自己的布局结论（seed/version/levelVersion/configHash/hits 逐字段返回）')

  // 11.4 B 带 A 的 videoId 读 → 404（作品归属校验，与 videos.ts 同口径，不泄露存在性）
  const bGetOwned = await layouts(req({ method: 'GET', path: '/api/layouts', query: { key: KEY_A, videoId: vid }, visitor: V_B }))
  ok(bGetOwned.__adepHttp?.status === 404, 'B 带 A 的 videoId 读布局 → 404（作品归属不匹配）')

  // 11.5 B 不带 videoId、同 key 读 → hit:false（owner 不匹配，禁止跨访客读出 entry）
  const bGetKey = await layouts(req({ method: 'GET', path: '/api/layouts', query: { key: KEY_A }, visitor: V_B }))
  ok(bGetKey.ok === true && bGetKey.hit === false && bGetKey.entry === null, 'B 用同 key 不带 videoId 读 → 未命中（owner 不匹配，不泄露 entry）')

  // 11.6 B 用自己的 key 读 → 未命中
  const bOwnKey = 'mr-drop-layout:v_isolation_B_0002:v1:1:1:1:30000:hbbb'
  const bOwn = await layouts(req({ method: 'GET', path: '/api/layouts', query: { key: bOwnKey }, visitor: V_B }))
  ok(bOwn.ok === true && bOwn.hit === false, 'B 自己的键同样未命中（不误读 A 的行）')

  // 11.7 严格校验：非法 seed / version / configHash / 指标 / 缺 key 一律 400，且不落库
  const badCases = [
    ['seed 越界 9', { ...payload, seed: 9 }, 'BAD_SEED'],
    ['seed 非整数', { ...payload, seed: 2.5 }, 'BAD_SEED'],
    ['version 负数', { ...payload, version: -1 }, 'BAD_VERSION'],
    ['levelVersion 非整数', { ...payload, levelVersion: '1' }, 'BAD_VERSION'],
    ['configHash 为空', { ...payload, configHash: '' }, 'BAD_CONFIG_HASH'],
    ['hits 负数', { ...payload, hits: -3 }, 'BAD_METRICS'],
    ['buildMs 非整数', { ...payload, buildMs: '1200' }, 'BAD_METRICS'],
  ]
  for (const [label, body, err] of badCases) {
    const r = await layouts(req({ method: 'PUT', path: '/api/layouts', visitor: V_A, body }))
    ok(r.__adepHttp?.status === 400 && r.__adepHttp.body.error === err, `非法载荷（${label}）→ 400 ${err}`)
  }
  const badKey = await layouts(req({ method: 'PUT', path: '/api/layouts', visitor: V_A, body: { ...payload, key: '' } }))
  ok(badKey.__adepHttp?.status === 400 && badKey.__adepHttp.body.error === 'BAD_KEY', '缺 key → 400 BAD_KEY')
  ok(LAYOUTS.size === 1, '非法载荷全部未落库（表内仍只有 A 的 1 行）')

  // 11.8 B 回写 A 的 videoId → 404，不能给别人的作品挂结论
  const bPut = await layouts(req({ method: 'PUT', path: '/api/layouts', visitor: V_B, body: payload }))
  ok(bPut.__adepHttp?.status === 404, 'B 往 A 的作品回写布局 → 404（归属不匹配）')

  // 11.9 无访客头回写 → 400 VISITOR_REQUIRED
  const anonPut = await layouts(req({ method: 'PUT', path: '/api/layouts', body: payload }))
  ok(anonPut.__adepHttp?.status === 400 && anonPut.__adepHttp.body.error === 'VISITOR_REQUIRED', '无访客头 PUT → 400 VISITOR_REQUIRED')

  // 11.10 幂等更新：A 再写同一 key（更新 hits/buildMs），created_at 保留、updated_at 刷新，不重复插行
  const firstCreated = rowA.created_at
  await layouts(req({ method: 'PUT', path: '/api/layouts', visitor: V_A, body: { ...payload, hits: 40, buildMs: 980 } }))
  const rowUp = [...LAYOUTS.values()].find((r) => r.cache_key === KEY_A)
  ok(LAYOUTS.size === 1 && rowUp.hits === 40 && rowUp.created_at === firstCreated, '同 key 幂等更新：行数不增、hits 刷新、created_at 保留')

  // 11.11 删除作品级联清理：只删本人 owner 该 video_id 的行，别访客行保留
  const otherVideo = await videos(req({ method: 'POST', path: '/api/videos', visitor: V_B, body: { title: 'B 的作品' } }))
  const KEY_B = 'mr-drop-layout:v_isolation_B_0002:v1:1:1:1:30000:hbbb'
  await layouts(req({ method: 'PUT', path: '/api/layouts', visitor: V_B, body: { key: KEY_B, videoId: otherVideo.video.id, seed: 3, version: 0, levelVersion: 1, configHash: 'hbbb', hits: 20, violations: null, buildMs: 800 } }))
  ok(LAYOUTS.size === 2, '准备：B 的作品也落了一条布局结论')
  await videos(req({ method: 'DELETE', path: `/api/videos/${vid}`, visitor: V_A }))
  const afterDel = [...LAYOUTS.values()]
  ok(!afterDel.some((r) => r.cache_key === KEY_A), 'A 删除作品后，其 drop_layouts 行被级联清理')
  ok(afterDel.some((r) => r.cache_key === KEY_B && r.owner === V_B), 'B 的布局结论行不受 A 删除影响（不跨 owner 删行）')
}

if (fails) {
  console.error(`\n✗ verify:isolation 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:isolation 通过：访客隔离 + URL 相对路径归一化 + 节拍缓存')
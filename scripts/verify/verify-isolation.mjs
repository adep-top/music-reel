// 第 1 轮评审 P0 回归（不联网）：匿名访客归属隔离（R1-01）+ 存储 URL 相对路径归一化（R1-02）。
// 运行：bun run verify:isolation
import videos from '../../functions/videos.ts'
import songs from '../../functions/songs.ts'
import assets from '../../functions/assets.ts'
import { toStoredUrl, fromStoredUrl } from '../../functions/_shared/util.ts'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

function makeDb() {
  const tables = new Map()
  const defaultRows = new Map()
  return {
    _rows: defaultRows,
    _table(name) { return name === 'videos' ? defaultRows : (tables.get(name) || tables.set(name, new Map()).get(name)) },
    table(name = 'default') {
      // 每个表独立存行；videos 默认表同时挂到 _rows 方便断言（songs/assets 各自独立）
      const rows = name === 'videos' ? defaultRows : (tables.get(name) || tables.set(name, new Map()).get(name))
      let filters = []
      let sortDesc = null
      let limitN = Infinity
      const matched = () => {
        let list = [...rows.values()].filter((r) => filters.every(([c, v]) => r[c] === v))
        if (sortDesc) list.sort((a, b) => (b[sortDesc] ?? 0) - (a[sortDesc] ?? 0))
        return list.slice(0, limitN)
      }
      const q = {
        select() { return q },
        where(col, a, b) {
          if (arguments.length >= 3) {
            if (b) filters.push([col, a])
          } else filters.push([col, a])
          return q
        },
        orderBy(col) { sortDesc = col; return q },
        limit(n) { limitN = n; return q },
        async get() { return matched().map((r) => ({ ...r })) },
        async first() { const r = matched()[0]; return r ? { ...r } : null },
        async insert(row) { rows.set(row.id, { ...row }) },
        async update(patch) {
          const list = matched()
          for (const r of list) rows.set(r.id, { ...rows.get(r.id), ...patch })
          return list.length
        },
        async delete() {
          const list = matched()
          for (const r of list) rows.delete(r.id)
          return list.length
        },
      }
      return q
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

if (fails) {
  console.error(`\n✗ verify:isolation 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:isolation 通过：访客隔离 + URL 相对路径归一化')
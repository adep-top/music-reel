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
    return {
      objs, signed,
      async upload(p, data) { objs.set(p, data instanceof Uint8Array ? data : new Uint8Array(data)) },
      async get(p) { if (!objs.has(p)) throw new Error('STORAGE_NOT_FOUND'); return objs.get(p) },
      async remove(p) { objs.delete(p) },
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
  const reuse = await songs(req({ method: 'POST', path: '/api/songs/upload-complete', visitor: V_A, body: { uploadId: su.uploadId, path: su.path } }))
  ok(reuse.__adepHttp?.status === 409 && reuse.__adepHttp.body.error === 'UPLOAD_USED', '同一 uploadId 重复登记 → 409 UPLOAD_USED')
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
  const vReuse = await videos(req({ method: 'POST', path: `/api/videos/${vid}/result`, visitor: V_A, body: { uploadId: VU, path: vIssue.path } }))
  ok(vReuse.__adepHttp?.status === 409 && vReuse.__adepHttp.body.error === 'UPLOAD_USED', '成片凭证重复登记 → 409 UPLOAD_USED')
  const vDetail = await videos(req({ method: 'GET', path: `/api/videos/${vid}`, visitor: V_A }))
  ok(vDetail.ok === true && vDetail.video.resultUrl === U(vIssue.path) && vDetail.video.resultParts === null, '作品详情读取到单文件直链且无 resultParts')
}

if (fails) {
  console.error(`\n✗ verify:isolation 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:isolation 通过：访客隔离 + URL 相对路径归一化')
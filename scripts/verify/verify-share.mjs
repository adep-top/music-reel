// P2-59 作品分享闭环离线回归（不联网）：三态页面 / 归属隔离 / OG 口径 / 快照不含 owner 标识 / 静态约束。
// 运行：bun run verify:share
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import share from '../../functions/share.ts'
import { renderSharePage } from '../../functions/share.ts'

let fails = 0
const ok = (c, m) => { if (c) console.log('  ✓', m); else { fails++; console.error('  ✗', m) } }

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

// ---------- mock DB（多条件累积 where，与 verify-isolation 同口径） ----------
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
      default: return false
    }
  }
  const mk = (name) => {
    let filters = []; let lim = null
    const rows = tables.get(name) || tables.set(name, new Map()).get(name)
    const q = {
      where(col, a, b) { filters.push(arguments.length >= 3 ? [col, a, b] : [col, '=', a]); return q },
      orderBy() { return q },
      limit(n) { lim = Number(n); return q },
      async get() { let list = [...rows.values()].filter((r) => filters.every((f) => cmp(r, f))); if (lim != null) list = list.slice(0, lim); return list.map((r) => ({ ...r })) },
      async first() { const l = [...rows.values()].filter((r) => filters.every((f) => cmp(r, f))); return l[0] ? { ...l[0] } : null },
      async update(patch) { for (const r of rows.values()) if (filters.every((f) => cmp(r, f))) Object.assign(r, patch); return 1 },
      async delete() { for (const k of [...rows.keys()]) { const r = rows.get(k); if (filters.every((f) => cmp(r, f))) rows.delete(k) } return 1 },
      async insert(row) { rows.set(row.id ?? row.code ?? `${name}_${rows.size + 1}`, { ...row }) },
      rows: () => [...rows.values()],
    }
    return q
  }
  const db = { table(name) { return mk(name) } }
  for (const [name, rows] of Object.entries(seed)) for (const r of rows) db.table(name).insert(r)
  return db
}

const storage = {
  upload: async () => {},
  getUrl: async (p) => ({ url: `https://adep.top/api/v1/projects/local/files/${encodeURIComponent(p)}` }),
  list: async () => [],
  remove: async () => {},
}

function call(db, { method = 'GET', path = '/api/share/x', body = {}, headers = {}, query = {}, files = [] } = {}) {
  return share({ cloud: { db, storage }, method, path, query, headers, body, env: {}, files, user: null })
}
const resp = (r) => r?.__adepHttp ?? { status: 200, headers: {}, body: r }

const OWNER = 'v_owner_aaa1111'
const OTHER = 'v_other_bbb2222'
const VIDEO = {
  id: 'id_video001', visitor_id: OWNER, title: '深夜电台 MV', song_id: 'id_song001',
  status: 'exported', result_url: 'videos/id_video001.mp4', result_parts_json: null,
  cover_url: 'videos/id_video001-cover.jpg', created_at: 1700000000000, updated_at: 1700000000000,
  config_json: JSON.stringify({ exportDurationMs: 36500 }),
}
const SONG = { id: 'id_song001', visitor_id: OWNER, duration_ms: 42000, lyrics_json: JSON.stringify({ lines: [{ text: '城市灯火' }, { text: '晚风轻轻' }] }), rhythm_json: JSON.stringify({ beats: [1, 2, 3, 4] }) }

console.log('\n== 1. 作者开启分享：幂等 / code 规格 / 快照 ==')
let code = ''
{
  const db = makeDb({ videos: [VIDEO], songs: [SONG] })
  const r1 = resp(await call(db, { method: 'POST', path: '/api/share/open', body: { videoId: VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  ok(r1.status === 200 && r1.body.ok === true, '开启分享 200')
  code = r1.body.code
  ok(/^[A-HJKMNP-Z2-9]{8}$/.test(code), `code 8 位且不含易混字符（${code}）`)
  const r2 = resp(await call(db, { method: 'POST', path: '/api/share/open', body: { videoId: VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  ok(r2.status === 200 && r2.body.reused === true && r2.body.code === code, '重复开启幂等返回同一 code')
  const openJson = JSON.stringify(r1.body)
  ok(!openJson.includes(OWNER) && !openJson.includes(OTHER), '开启分享接口响应体不含访客 id')
  const rows = db.table('video_shares').rows()
  const row = rows[0]
  ok(row && row.status === 'active' && row.owner === OWNER, '分享行归属本人、状态 active')
  ok(row.title_snapshot === VIDEO.title, '标题快照落库')
  const meta = JSON.parse(row.meta_json)
  ok(meta.durationMs === 36500 && meta.durationApprox === false && meta.lines === 2 && meta.chars === 8 && meta.beats === 4, `meta 快照：成片时长优先（36500ms、非约）/句数/字数/节拍（${JSON.stringify(meta)}）`)
  const media = JSON.parse(row.media_json)
  ok(media.resultUrl && !media.parts, '单文件成片 media 快照直链')
}

console.log('\n== 1b. 时长口径：成片时长优先；取不到回落歌曲时长并标「约」 ==')
{
  // 无 exportDurationMs、有歌曲 duration_ms → 回落歌曲时长，durationApprox=true，页面 chips 带「约」
  const FALLBACK = { ...VIDEO, id: 'id_video_fb1', config_json: '{}' }
  const db = makeDb({ videos: [FALLBACK], songs: [SONG] })
  const r = resp(await call(db, { method: 'POST', path: '/api/share/open', body: { videoId: FALLBACK.id }, headers: { 'x-visitor-id': OWNER } }))
  ok(r.status === 200, '回落分支开启分享 200')
  const fbMeta = JSON.parse(db.table('video_shares').rows()[0].meta_json)
  ok(fbMeta.durationMs === 42000 && fbMeta.durationApprox === true, `回落歌曲时长：durationMs=42000、durationApprox=true（${JSON.stringify(fbMeta)}）`)
  const fbPage = resp(await call(db, { path: `/api/share/${r.body.code}`, headers: {} }))
  ok(fbPage.body.includes('约 42 秒'), '回落分支 chips 文案带「约」')
}

console.log('\n== 2. 归属隔离：跨访客一律 404，不泄露存在性 ==')
{
  const db = makeDb({ videos: [VIDEO], songs: [SONG], video_shares: [{ code, video_id: VIDEO.id, owner: OWNER, status: 'active', title_snapshot: VIDEO.title, cover_url: VIDEO.cover_url, meta_json: '{}', media_json: '{}', created_at: 1700000000000, revoked_at: null }] })
  const openOther = resp(await call(db, { method: 'POST', path: '/api/share/open', body: { videoId: VIDEO.id }, headers: { 'x-visitor-id': OTHER } }))
  ok(openOther.status === 404, '他人开启分享 → 404')
  const closeOther = resp(await call(db, { method: 'POST', path: '/api/share/close', body: { code }, headers: { 'x-visitor-id': OTHER } }))
  ok(closeOther.status === 404, '他人关闭分享 → 404')
  const byVideo = resp(await call(db, { path: `/api/share/by-video/${VIDEO.id}`, headers: { 'x-visitor-id': OTHER } }))
  ok(byVideo.status === 404, '他人读取作品分享状态 → 404')
  const own = resp(await call(db, { path: `/api/share/by-video/${VIDEO.id}`, headers: { 'x-visitor-id': OWNER } }))
  ok(own.status === 200 && own.body.shared === true && own.body.code === code, '本人读取状态 shared=true')
  const ownJson = JSON.stringify(own.body)
  ok(!ownJson.includes(OWNER) && !ownJson.includes(OTHER), '分享状态接口响应体不含访客 id')
  ok(!/@[a-z0-9.-]+\.[a-z]{2,}/i.test(ownJson), '分享状态接口响应体不含邮箱')
}

console.log('\n== 3. 公开页三态：active 200 / revoked 410 / 删除或不存在 404 ==')
{
  const db = makeDb({ videos: [VIDEO], songs: [SONG] })
  const open = resp(await call(db, { method: 'POST', path: '/api/share/open', body: { videoId: VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  const active = resp(await call(db, { path: `/api/share/${open.body.code}`, headers: {} }))
  ok(active.status === 200, 'active → 200')
  ok(active.body.includes(VIDEO.title), '页面含标题')
  ok(active.body.includes('<video'), '页面含播放器')
  ok(active.body.includes('37 秒') && !active.body.includes('约 37 秒'), '成片时长分支 chips 不带「约」')

  // 关闭 → 410
  await call(db, { method: 'POST', path: '/api/share/close', body: { code: open.body.code }, headers: { 'x-visitor-id': OWNER } })
  const gone = resp(await call(db, { path: `/api/share/${open.body.code}`, headers: {} }))
  ok(gone.status === 410 && gone.body.includes('作者已停止分享'), 'revoked → 410 可读页')

  // 重新开启：复用同一行复活（video_id 唯一索引，不插第二行）
  const reopen = resp(await call(db, { method: 'POST', path: '/api/share/open', body: { videoId: VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  ok(reopen.status === 200 && reopen.body.code === open.body.code, '重新开启复用同一 code')
  const stillOne = db.table('video_shares').rows().filter((r) => r.video_id === VIDEO.id)
  ok(stillOne.length === 1 && stillOne[0].status === 'active', '复活后仍只有一行 active 分享')
  const back = resp(await call(db, { path: `/api/share/${open.body.code}`, headers: {} }))
  ok(back.status === 200, '复活后链接恢复 200')

  // 未知码 → 404
  const miss = resp(await call(db, { path: '/api/share/ZZZZZZZZ', headers: {} }))
  ok(miss.status === 404 && miss.body.includes('作品不存在或已删除'), '未知码 → 404 可读页')
}

console.log('\n== 4. 作品删除 → 旧链接 404 ==')
{
  const db = makeDb({ videos: [VIDEO], songs: [SONG] })
  const open = resp(await call(db, { method: 'POST', path: '/api/share/open', body: { videoId: VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  // 删除作品行（模拟 videos.ts DELETE 级联）
  await db.table('videos').where('id', VIDEO.id).delete()
  await db.table('video_shares').where('video_id', VIDEO.id).where('owner', OWNER).delete()
  const del = resp(await call(db, { path: `/api/share/${open.body.code}`, headers: {} }))
  ok(del.status === 404 && del.body.includes('作品不存在或已删除'), '作品删除后旧链接 → 404')
}

console.log('\n== 5. OG 字段真值 + 不泄漏 owner / 分片不指向第 0 片 ==')
{
  const partsVideo = { ...VIDEO, result_parts_json: JSON.stringify({ mime: 'video/webm', urls: ['videos/id_video001.res.part0', 'videos/id_video001.res.part1'] }) }
  const db = makeDb({ videos: [partsVideo], songs: [SONG] })
  const open = resp(await call(db, { method: 'POST', path: '/api/share/open', body: { videoId: VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  const page = resp(await call(db, { path: `/api/share/${open.body.code}`, headers: { host: 'music-reel.adep.top' } }))
  const html = page.body
  for (const tag of ['og:title', 'og:description', 'og:image', 'og:url', 'og:type', 'twitter:card']) {
    ok(html.includes(`property="${tag}"`) || html.includes(`name="${tag}"`), `含 ${tag}`)
  }
  ok(/og:title" content="深夜电台 MV · 弹珠落片 MV"/.test(html), 'og:title 为作品名 + 品牌')
  const img = html.match(/og:image" content="([^"]+)"/)?.[1] || ''
  ok(/^https:\/\//.test(img) && !/part0/.test(img), `og:image 绝对地址且非分片第 0 片（${img}）`)
  // 分片成片不输出 og:video
  ok(!/og:video/.test(html), '分片成片不挂 og:video')
  // 页面不含 owner 标识 / 邮箱
  ok(!html.includes(OWNER) && !html.includes(OTHER), '公开页不含访客 id')
  ok(!/@[a-z0-9.-]+\.[a-z]{2,}/i.test(html), '公开页不含邮箱')
  // 单文件成片挂 og:video
  const db2 = makeDb({ videos: [VIDEO], songs: [SONG] })
  const open2 = resp(await call(db2, { method: 'POST', path: '/api/share/open', body: { videoId: VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  const page2 = resp(await call(db2, { path: `/api/share/${open2.body.code}`, headers: { host: 'music-reel.adep.top' } }))
  ok(/og:video" content="https:/.test(page2.body), '单文件成片挂 og:video 直链')
}

console.log('\n== 5b. 媒体 URL 规范化：相对/裸路径经 storage.getUrl 解析，绝对地址原样通过 ==')
{
  // 夹具 A：裸存储路径（videos/…），必须经 getUrl 解析成平台公共直链，不得自拼站点域
  const dbA = makeDb({ videos: [VIDEO], songs: [SONG] })
  const openA = resp(await call(dbA, { method: 'POST', path: '/api/share/open', body: { videoId: VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  const pageA = resp(await call(dbA, { path: `/api/share/${openA.body.code}`, headers: { host: 'music-reel.adep.top' } }))
  const htmlA = pageA.body
  const imgA = htmlA.match(/og:image" content="([^"]+)"/)?.[1] || ''
  const vidA = htmlA.match(/og:video" content="([^"]+)"/)?.[1] || ''
  const srcA = htmlA.match(/<video[^>]*src="([^"]+)"/)?.[1] || ''
  const posterA = htmlA.match(/poster="([^"]+)"/)?.[1] || ''
  ok(/^https:\/\/adep\.top\//.test(imgA) && !/music-reel\.adep\.top\/videos\//.test(imgA), `相对路径封面经 getUrl 解析为平台直链（${imgA}）`)
  ok(/^https:\/\/adep\.top\//.test(vidA) && !/music-reel\.adep\.top\/videos\//.test(vidA), `相对路径成片经 getUrl 解析为平台直链（${vidA}）`)
  ok(srcA === vidA, '<video src> 与 og:video 同源一致')
  ok(posterA === imgA, 'poster 与 og:image 同源一致')
  ok(!/music-reel\.adep\.top\/videos\//.test(htmlA), '页面媒体 URL 不指向站点 SPA 外壳（200 text/html 外壳不算通过）')

  // 夹具 B：已是 http(s) 绝对地址 → 原样通过，`%2F` 不被二次编码
  const ABS_URL = 'https://adep.top/api/v1/projects/0e8976ca-11fb-4201/files/videos%2Fid_video002.mp4'
  const ABS_COVER = 'https://adep.top/api/v1/projects/0e8976ca-11fb-4201/files/videos%2Fid_video002-cover.jpg'
  const ABS_VIDEO = { ...VIDEO, id: 'id_video002', result_url: ABS_URL, cover_url: ABS_COVER }
  const dbB = makeDb({ videos: [ABS_VIDEO], songs: [SONG] })
  const openB = resp(await call(dbB, { method: 'POST', path: '/api/share/open', body: { videoId: ABS_VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  const pageB = resp(await call(dbB, { path: `/api/share/${openB.body.code}`, headers: { host: 'music-reel.adep.top' } }))
  const htmlB = pageB.body
  const imgB = htmlB.match(/og:image" content="([^"]+)"/)?.[1] || ''
  const vidB = htmlB.match(/og:video" content="([^"]+)"/)?.[1] || ''
  const srcB = htmlB.match(/<video[^>]*src="([^"]+)"/)?.[1] || ''
  ok(imgB.startsWith(ABS_COVER) && /[?&]v=1700000000000/.test(imgB), `绝对地址封面原样通过 + 带缓存击穿串（${imgB}）`)
  ok(vidB.startsWith(ABS_URL) && srcB.startsWith(ABS_URL) && /[?&]v=1700000000000/.test(vidB), `绝对地址成片原样通过、未二次编码 + 带击穿串（${vidB}）`)
  ok(htmlB.includes('videos%2Fid_video002'), '%2F 编码形态保留')
}

console.log('\n== 5c. 媒体跟随最新导出 / 分片逐片下载 / 封面优先级（P2-60）==')
{
  // 断点 1：重导后同一链接的 video src / og:video / poster 跟随当前作品导出，不读旧快照
  const db = makeDb({ videos: [VIDEO], songs: [SONG] })
  const open = resp(await call(db, { method: 'POST', path: '/api/share/open', body: { videoId: VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  const code = open.body.code
  const p1 = resp(await call(db, { path: `/api/share/${code}`, headers: { host: 'music-reel.adep.top' } }))
  const html1 = p1.body
  const v1mp4 = html1.match(/<video[^>]*src="([^"]+)"/)?.[1] || ''
  ok(v1mp4.includes('id_video001.mp4'), 'v1 页面挂 v1 成片')

  // 重新导出 v2：更新当前作品行的成片 / 封面字段
  await db.table('videos').where('id', VIDEO.id).update({
    result_url: 'videos/id_video001-v2.mp4',
    cover_url: 'videos/id_video001-v2-cover.jpg',
  })
  const p2 = resp(await call(db, { path: `/api/share/${code}`, headers: { host: 'music-reel.adep.top' } }))
  const html2 = p2.body
  const v2mp4 = html2.match(/<video[^>]*src="([^"]+)"/)?.[1] || ''
  const v2poster = html2.match(/poster="([^"]+)"/)?.[1] || ''
  ok(v2mp4.includes('id_video001-v2.mp4') && !v2mp4.includes('id_video001.mp4'), '重导后同链接 video src 跟随 v2')
  ok(/og:video" content="[^"]*id_video001-v2\.mp4/.test(html2), 'og:video 跟随 v2')
  ok(v2poster.includes('id_video001-v2-cover.jpg') && !v2poster.includes('id_video001-cover.jpg'), 'poster 跟随 v2 封面')
  ok(!html2.includes('id_video001.mp4'), '页面不再残留 v1 成片链接')
  ok(html2.includes(VIDEO.title), '标题仍走快照不变')
  const dlSingle = [...html2.matchAll(/<a class="btn dl" href="([^"]+)"/g)].map((m) => m[1])
  ok(/<video/.test(html2) && dlSingle.length === 1, '单文件页有播放器 + 1 个下载入口（不得既不能播也无下载）')

  // 断点 2：分片成片逐片下载全量列出，part0 不得当完整成片
  const chunk = {
    ...VIDEO, id: 'id_chunk', result_url: 'videos/id_chunk.res.part0',
    result_parts_json: JSON.stringify({ mime: 'video/webm', urls: ['videos/id_chunk.res.part0', 'videos/id_chunk.res.part1', 'videos/id_chunk.res.part2'] }),
  }
  const dbC = makeDb({ videos: [chunk], songs: [SONG] })
  const openC = resp(await call(dbC, { method: 'POST', path: '/api/share/open', body: { videoId: chunk.id }, headers: { 'x-visitor-id': OWNER } }))
  const pageC = resp(await call(dbC, { path: `/api/share/${openC.body.code}`, headers: { host: 'music-reel.adep.top' } }))
  const htmlC = pageC.body
  const dlChunk = [...htmlC.matchAll(/<a class="btn dl" href="([^"]+)"/g)].map((m) => m[1])
  ok(dlChunk.length === 3, `分片页下载入口数 == 片数（${dlChunk.length}/3）`)
  ok(!/<video/.test(htmlC), '分片页不挂播放器（part0 不当完整成片）')
  ok(!/id="share-play"/.test(htmlC), '普通分片分享页默认不加浏览器内播放入口（保持只读下载口径）')
  ok(!/下载成片（分片）/.test(htmlC), '分片页不再把 part0 标为完整成片')
  ok(/下载分片 1\/3/.test(htmlC) && /下载分片 3\/3/.test(htmlC), '逐片列出 1/3…3/3')
  ok(!/og:video/.test(htmlC), '分片页不挂 og:video')
  // 作品嵌入（embed=1）：分片页追加浏览器内播放入口，客户端按序 concat 分片成 blob 再播放；普通页保持只读下载。
const embedShareRow = { code: 'ABCD1234', video_id: 'id_video001', owner: OWNER, status: 'active', title_snapshot: '深夜电台 MV', meta_json: '{}', media_json: '{}', created_at: 1700000000000, revoked_at: null }
const embedHtml = renderSharePage(embedShareRow, 'https://adep.top', null, null, ['https://adep.top/files/vid.res.part0', 'https://adep.top/files/vid.res.part1'], 1798710000000, true)
  ok(/id="share-play"/.test(embedHtml), 'embed=1 分片页出现浏览器内播放入口')
  ok(/data-parts=/.test(embedHtml) && /part0/.test(embedHtml) && /part1/.test(embedHtml), 'embed 播放入口携带全部分片 URL（逐片 concat）')
  ok(/Blob\(chunks/.test(embedHtml), 'embed 播放脚本按序 concat 分片为单一 blob（不拼服务端）')
  ok(/浏览器内播放失败/.test(embedHtml), 'embed 播放失败回退提示改为下载全部分片')
  // embed 入口同时支持 ?embed=1 查询串与 x-share-embed 头（分享弹层对分片作品自动带 ?embed=1）
  const embedCall = resp(await call(dbC, { path: `/api/share/${openC.body.code}`, query: { embed: '1' }, headers: { host: 'music-reel.adep.top' } }))
  ok(/id="share-play"/.test(embedCall.body), '?embed=1 查询串触发分片页浏览器内播放入口')
  const embedHeaderCall = resp(await call(dbC, { path: `/api/share/${openC.body.code}`, headers: { host: 'music-reel.adep.top', 'x-share-embed': '1' } }))
  ok(/id="share-play"/.test(embedHeaderCall.body), 'x-share-embed: 1 头同样触发分片页浏览器内播放入口')
  for (let i = 0; i < 3; i++) ok(dlChunk[i].includes(`id_chunk.res.part${i}`), `第 ${i + 1} 片直链在下载列表`)

  // 封面优先级：自定义 shares/ 封面 > 当前作品 cover_url > 快照封面
  const dbK = makeDb({ videos: [{ ...VIDEO, cover_url: 'videos/current-cover.jpg' }], songs: [SONG] })
  const openK = resp(await call(dbK, { method: 'POST', path: '/api/share/open', body: { videoId: VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  await dbK.table('video_shares').where('code', openK.body.code).update({ cover_url: `shares/${openK.body.code}.jpg` })
  const pageK = resp(await call(dbK, { path: `/api/share/${openK.body.code}`, headers: { host: 'music-reel.adep.top' } }))
  const imgK = pageK.body.match(/og:image" content="([^"]+)"/)?.[1] || ''
  ok(/shares(%2F|\/)[A-Z0-9]+\.jpg/.test(imgK), `自定义 shares/ 封面优先于当前作品封面（${imgK}）`)
}

console.log('\n== 5d. 自定义封面 `%2F` 编码识别 + 媒体 `?v=` 缓存击穿串（P2-61）==')
{
  // 夹具：分享封面存的是 `files/shares%2F<code>.jpg`（%2F 编码），isShareCover 必须解码后认出
  const ENCODED_COVER = 'https://adep.top/api/v1/projects/0e8976ca-11fb-4201/files/shares%2FHHKK3G8K.jpg'
  const vRow = { ...VIDEO, cover_url: 'videos/current-cover.jpg', updated_at: 1700000000000 }
  const db = makeDb({ videos: [vRow], songs: [SONG] })
  const open = resp(await call(db, { method: 'POST', path: '/api/share/open', body: { videoId: VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  await db.table('video_shares').where('code', open.body.code).update({ cover_url: ENCODED_COVER })
  const p1 = resp(await call(db, { path: `/api/share/${open.body.code}`, headers: { host: 'music-reel.adep.top' } }))
  const html1 = p1.body
  const img1 = html1.match(/og:image" content="([^"]+)"/)?.[1] || ''
  const vid1 = html1.match(/og:video" content="([^"]+)"/)?.[1] || ''
  const src1 = html1.match(/<video[^>]*src="([^"]+)"/)?.[1] || ''
  const poster1 = html1.match(/poster="([^"]+)"/)?.[1] || ''
  ok(img1.startsWith(ENCODED_COVER), `%2F 编码的自定义封面被认出、未降级成作品封面（${img1}）`)
  ok(!/current-cover\.jpg/.test(img1), '封面未被当前作品封面覆盖')
  // 媒体 URL 全部带缓存击穿串 ?v=<updated_at>
  ok(/[?&]v=1700000000000/.test(src1) && src1 === vid1, '单文件 video src / og:video 带击穿串且同源')
  ok(/[?&]v=1700000000000/.test(poster1) && poster1 === img1, 'poster / og:image 带击穿串且同源')

  // 改 updated_at → 同一 code 的媒体 URL 随之变化（旧 v= 串不再残留）
  await db.table('videos').where('id', VIDEO.id).update({ updated_at: 1700000999999 })
  const p2 = resp(await call(db, { path: `/api/share/${open.body.code}`, headers: { host: 'music-reel.adep.top' } }))
  const html2 = p2.body
  const img2 = html2.match(/og:image" content="([^"]+)"/)?.[1] || ''
  const vid2 = html2.match(/og:video" content="([^"]+)"/)?.[1] || ''
  ok(/[?&]v=1700000999999/.test(img2) && !/v=1700000000000/.test(img2), 'updated_at 变更后 og:image 击穿串更新')
  ok(/[?&]v=1700000999999/.test(vid2) && !/v=1700000000000/.test(vid2), 'updated_at 变更后 og:video 击穿串更新')

  // 分片逐片 URL 各自带同一个 ?v= 串
  const chunk = {
    ...VIDEO, id: 'id_chunk2', updated_at: 1700000000000,
    result_parts_json: JSON.stringify({ mime: 'video/webm', urls: ['videos/id_chunk2.res.part0', 'videos/id_chunk2.res.part1'] }),
  }
  const dbC = makeDb({ videos: [chunk], songs: [SONG] })
  const openC = resp(await call(dbC, { method: 'POST', path: '/api/share/open', body: { videoId: chunk.id }, headers: { 'x-visitor-id': OWNER } }))
  const pageC = resp(await call(dbC, { path: `/api/share/${openC.body.code}`, headers: { host: 'music-reel.adep.top' } }))
  const dl = [...pageC.body.matchAll(/<a class="btn dl" href="([^"]+)"/g)].map((m) => m[1])
  ok(dl.length === 2 && dl.every((u) => /[?&]v=1700000000000/.test(u)), `两片下载入口各自带同一击穿串（${dl.length}/2）`)
}

console.log('\n== 6. 未导出成片 → 拒绝开启 ==')
{
  const draft = { ...VIDEO, status: 'draft', result_url: null, result_parts_json: null }
  const db = makeDb({ videos: [draft], songs: [SONG] })
  const r = resp(await call(db, { method: 'POST', path: '/api/share/open', body: { videoId: VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  ok(r.status === 400 && r.body.error === 'SHARE_NOT_EXPORTED', '草稿/未导出 → 400 SHARE_NOT_EXPORTED')
}

console.log('\n== 6b. 一键做同款：公开入口 / 白名单 / 归属隔离 ==')
{
  const PRIVATE_DROP = {
    offsetMs: 1234, lineShifts: [1, 2], snap: false,
    lyrics: [{ startMs: 1, text: '原作品歌词' }],
    lyricsOrig: [{ startMs: 1, text: '原始歌词' }],
    sections: [{ t: 1, title: '副歌' }],
    style: 'aurora', autoStyle: 'crystal', split: 'bands', balls: 2,
    disabledBands: [2, 2],
    ensemble: { enabled: true, relay: false, input: 'score', maxTracks: 2,
      edits: { events: [{ eventId: 'private' }] }, identity: { audioId: 'private-audio' },
      score: [{ trackId: 'lead' }], sound: true, gains: { lead: 2, backing: 0.3 } },
  }
  const REMIX_VIDEO = {
    ...VIDEO,
    config_json: JSON.stringify({
      scheme: 'calm',
      template: 'marbleGlass', palette: 'night', lyricMode: 'plain',
      background: { kind: 'image', imageUrl: 'songs/private.jpg', color: '#112233', mist: 9 },
      particles: { enabled: true, kind: 'glow', count: 999, speed: 9 },
      card: { radius: 99, alpha: 9, blur: 99, rotate: 99, layout: 'center', swing: 99 },
      text: { size: 999, color: '#aabbcc', stroke: false, scatter: true },
      ball: { enabled: true, size: 999 },
      drop: PRIVATE_DROP,
    }),
  }
  const db = makeDb({
    videos: [REMIX_VIDEO],
    songs: [
      SONG,
      { id: 'id_song_user1', visitor_id: OTHER, title: '我的新歌', duration_ms: 45000 },
      { id: 'id_song_other', visitor_id: 'v_stranger_ccc333', title: '别人的歌' },
    ],
  })
  const open = resp(await call(db, { method: 'POST', path: '/api/share/open', body: { videoId: REMIX_VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  const code = open.body.code
  const page = resp(await call(db, { path: `/api/share/${code}`, headers: { host: 'music-reel.adep.top' } }))
  ok(page.body.includes('用我的音乐做同款') && page.body.includes(`/#/remix/${code}`), '公开分享页含做同款入口')
  ok(!/@[a-z0-9.-]+\.[a-z]{2,}/i.test(page.body), '做同款入口不引入邮箱泄漏')

  const info = resp(await call(db, { path: `/api/share/${code}/remix-info`, headers: {} }))
  ok(info.status === 200 && info.body.ok === true, '公开 remix-info 200')
  ok(info.body.remix.template === 'marbleGlass' && info.body.remix.palette === 'night', 'remix-info 返回公开画风摘要')
  ok(info.body.remix.scheme === 'calm', 'remix-info 返回已选创作方案')
  ok(info.body.remix.split === 'bands' && info.body.remix.balls === 2, 'remix-info 返回分球摘要')
  ok(!info.body.remix.edits && !info.body.remix.score && !info.body.remix.identity, 'remix-info 不返回手工校对')
  ok(!JSON.stringify(info.body).includes(OWNER) && !JSON.stringify(info.body).includes('private-audio'), 'remix-info 无归属 / 私有身份')

  const unowned = resp(await call(db, { method: 'POST', path: `/api/share/${code}/remix`, body: { songId: 'id_song_other', title: '不应创建' }, headers: { 'x-visitor-id': OTHER } }))
  ok(unowned.status === 404, '使用他人歌曲做同款 → 404')
  ok(db.table('videos').rows().length === 1, '失败请求不创建作品')

  const r = resp(await call(db, { method: 'POST', path: `/api/share/${code}/remix`, body: { songId: 'id_song_user1', title: '我的同款' }, headers: { 'x-visitor-id': OTHER } }))
  ok(r.status === 200 && /^[A-Za-z0-9_-]{8,64}$/.test(r.body.videoId || ''), '用自己的歌曲创建同款草稿 200')
  const created = db.table('videos').rows().find((row) => row.id === r.body.videoId)
  ok(created && created.visitor_id === OTHER && created.song_id === 'id_song_user1', '新草稿归属当前访客且指向自己的音频')
  ok(created && created.status === 'draft' && !created.result_url && !created.cover_url, '新草稿不复制原成片 / 封面')
  const config = JSON.parse(created.config_json)
  ok(config.stage === 'drop' && config.scheme === 'calm' && config.template === 'marbleGlass' && config.palette === 'night', '复制公开方案 / 模板 / 调色板')
  ok(config.background.kind === 'gradient' && config.background.color === '#112233' && !config.background.imageUrl, '不复制私有背景图，保留主色')
  ok(config.particles.count === 120 && config.particles.speed === 3, '粒子参数钳制')
  ok(config.card.radius === 40 && config.text.size === 120 && config.ball.size === 260, '视觉参数钳制')
  ok(config.drop.style === 'aurora' && config.drop.autoStyle === 'crystal', '复制画风 / 自动歌词风格标签')
  ok(config.drop.split === 'bands' && config.drop.balls === 2 && JSON.stringify(config.drop.disabledBands) === '[2]', '复制分球策略并去重')
  ok(config.drop.offsetMs === undefined && config.drop.lineShifts === undefined, '不复制相位 / 逐句位移')
  ok(config.drop.lyrics === undefined && config.drop.lyricsOrig === undefined && config.drop.sections === undefined, '不复制歌词 / 分段校准')
  ok(config.drop.ensemble.enabled === false && config.drop.ensemble.edits && !Object.keys(config.drop.ensemble.edits).length, '私有 score / 校对不复制，合奏回落默认')
  ok(config.drop.ensemble.sound === true && config.drop.ensemble.gains.lead === 1 && config.drop.ensemble.gains.backing === 0.3, '碰撞音色可复制且增益钳制')
  ok(!JSON.stringify(created).includes('原作品歌词') && !JSON.stringify(created).includes('private-audio'), '草稿不携带原作品歌词 / 私有身份')

  const closedDb = makeDb({ videos: [REMIX_VIDEO], songs: [SONG, { id: 'id_song_user1', visitor_id: OTHER, title: '我的新歌' }] })
  const closedOpen = resp(await call(closedDb, { method: 'POST', path: '/api/share/open', body: { videoId: REMIX_VIDEO.id }, headers: { 'x-visitor-id': OWNER } }))
  await call(closedDb, { method: 'POST', path: '/api/share/close', body: { code: closedOpen.body.code }, headers: { 'x-visitor-id': OWNER } })
  const revokedInfo = resp(await call(closedDb, { path: `/api/share/${closedOpen.body.code}/remix-info`, headers: {} }))
  const revokedRemix = resp(await call(closedDb, { method: 'POST', path: `/api/share/${closedOpen.body.code}/remix`, body: { songId: 'id_song_user1' }, headers: { 'x-visitor-id': OTHER } }))
  ok(revokedInfo.status === 404 && revokedRemix.status === 404, '关闭分享后做同款不可用')
}

console.log('\n== 7. 静态约束：前端本地二维码 / 无外链 / 页面不回显私有字段 ==')
{
  const shareFn = read('../../functions/share.ts')
  ok(!shareFn.includes('visitor_id') || shareFn.includes('owner'), '服务端归属字段不进公开页（owner 仅用于库内比对）')
  ok(shareFn.includes("'cache-control': 'no-store'"), '分享页响应 no-store')
  const apiJs = read('../../web/src/api.js')
  ok(apiJs.includes('shares:') && apiJs.includes('share/open') && apiJs.includes('share/close'), 'api.js 挂分享接口')
  const dialog = read('../../web/src/components/ShareDialog.vue')
  ok(dialog.includes('../lib/qr.js') && !/https?:\/\//.test(dialog), '弹层用本地二维码、无第三方请求')
  const qr = read('../../web/src/lib/qr.js')
  const qrCodeOnly = qr.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
  ok(!/https?:\/\//.test(qrCodeOnly) && !/fetch\(|XMLHttpRequest|import\(/.test(qrCodeOnly), 'qr.js 运行时不含网络地址/请求（LICENSE 署名链接除外）')
  const schema = read('../../database/schema.sql')
  ok(schema.includes('CREATE TABLE IF NOT EXISTS video_shares'), 'schema 含 video_shares 表')
  const router = read('../../web/src/router.js')
  ok(!router.includes('/share/'), '分享页走函数路由，不进前端 hash 路由')
  ok(router.includes("import('./pages/Remix.vue')") && router.includes("path: '/remix/:code'"), '做同款页按需加载并挂在 /remix/:code')
  const remixPage = read('../../web/src/pages/Remix.vue')
  ok(remixPage.includes('remix-audio') && remixPage.includes('remix-create') && remixPage.includes('remix-status'), '做同款页有音频选择 / 创建 / 状态入口')
  ok(remixPage.includes('只复制公开画风与编排参数') && remixPage.includes('api.shares.remix'), '做同款页明示隐私口径并走专用接口')
}

if (fails) { console.error(`\n✗ verify:share 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:share 全部通过')

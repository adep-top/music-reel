// AI 音乐配置（前端弹窗 + 云函数解析）单测（不联网）：字段约束、env/用户配置优先级、密钥不串用、云函数各分支。
// 运行：bun run verify:ai
import {
  normalizeUserMusicConfig,
  resolveMusicConfig,
  readEnvMusicConfig,
  hasUserMusicConfig,
  friendlyMusicHttpError,
  DEFAULT_MUSIC_MODEL,
} from '../../functions/_shared/aiConfig.ts'
import songs from '../../functions/songs.ts'
import {
  AI_DEFAULTS,
  AI_FIELDS,
  hasUserAiConfig,
  toRequestConfig,
  normalizeAiConfig,
  isValidBaseUrl,
  shortBase,
} from '../../web/src/aiConfig.js'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

function makeDb() {
  const rows = new Map()
  return {
    _rows: rows,
    table() {
      let current = [...rows.values()]
      const q = {
        select() { return q },
        where(col, val) { current = current.filter((r) => r[col] === val); return q },
        orderBy() { return q },
        limit() { return q },
        async get() { return current.map((r) => ({ ...r })) },
        async first() { return current[0] ? { ...current[0] } : null },
        async insert(row) { rows.set(row.id, { ...row }); current = [...rows.values()]; return row },
        async update(patch) {
          for (const r of current) rows.set(r.id, { ...rows.get(r.id), ...patch })
          current = current.map((r) => ({ ...rows.get(r.id) }))
          return current.length
        },
        async delete() { for (const r of current) rows.delete(r.id); current = [...rows.values()] },
      }
      return q
    },
  }
}

const TEST_VISITOR = 'v_verify_ai_0001'

// MPEG1 Layer III 128kbps 44.1kHz 合成 MP3；n 帧 ≈ n*1152/44100 秒。
function buildSyntheticMp3(n = 1200) {
  const frameLen = 417
  const out = new Uint8Array(n * frameLen)
  for (let f = 0; f < n; f++) {
    const o = f * frameLen
    out[o] = 0xff; out[o + 1] = 0xfb; out[o + 2] = 0x90; out[o + 3] = 0x00
  }
  return out
}
const audioHeaders = { get: () => 'audio/mpeg' }

function makeCtx({ method = 'POST', path = '/api/songs', body = {}, env = {}, files = [], fetchImpl, cloudFetchThrows = true, visitor = TEST_VISITOR } = {}) {
  const db = makeDb()
  const uploads = []
  const calls = []
  const ctx = {
    method,
    path,
    query: {},
    headers: visitor ? { 'x-visitor-id': visitor } : {},
    body,
    files,
    env,
    user: null,
    cloud: {
      db,
      storage: {
        async upload(path, data) { uploads.push({ path, size: data?.byteLength || data?.length || 0 }) },
        async getUrl(path) { return { url: `https://cdn.example.com/${path}`, expiresAt: null } },
      },
      async fetch(url, init) {
        calls.push({ via: 'cloud.fetch', url, init })
        if (cloudFetchThrows) throw new Error('FN_FETCH_FORBIDDEN')
        return fetchImpl(url, init)
      },
    },
  }
  return { ctx, db, uploads, calls }
}

const realFetch = globalThis.fetch
function stubGlobalFetch(impl) {
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init })
    return impl(String(url), init)
  }
  return calls
}

console.log('\n== 1. 用户 AI 配置校验（纯函数） ==')
{
  const bad1 = normalizeUserMusicConfig({ provider: 'suno-compatible', base: '' })
  ok(!bad1.ok && bad1.error.code === 'AI_CONFIG_INVALID', '缺少 API 地址被拒并给出中文错误')
  const bad2 = normalizeUserMusicConfig({ provider: 'suno-compatible', base: 'ftp://host/suno' })
  ok(!bad2.ok && /http/.test(bad2.error.message), '非 http(s) 协议被拒')
  const bad3 = normalizeUserMusicConfig({ provider: 'suno-compatible', base: 'javascript:alert(1)' })
  ok(!bad3.ok, 'javascript: 伪协议被拒')
  const bad4 = normalizeUserMusicConfig({ provider: 'none', base: 'https://a' })
  ok(!bad4.ok, 'provider=none 被拒（应留空走示例或站点默认）')
  const bad5 = normalizeUserMusicConfig({ provider: 'whatever', base: 'https://a.com/suno' })
  ok(!bad5.ok && /不支持的服务商/.test(bad5.error.message), '未知服务商被拒')
  const good = normalizeUserMusicConfig({
    provider: ' SUNO-Compatible ', base: ' https://music.example.com/suno/// ', key: ' sk-test ', model: '', styleDefault: ' 治愈 ',
  })
  ok(good.ok && good.config.provider === 'suno-compatible', '服务商归一化为小写')
  ok(good.ok && good.config.base === 'https://music.example.com/suno', 'API 地址去空白 + 去尾部斜杠')
  ok(good.ok && good.config.model === DEFAULT_MUSIC_MODEL, '模型留空回落默认 minimax-music-3')
  ok(good.ok && good.config.key === 'sk-test' && good.config.styleDefault === '治愈', 'key / 风格提示词去首尾空白')
  ok(hasUserMusicConfig({ base: 'https://x' }) === true && hasUserMusicConfig({}) === false && hasUserMusicConfig(null) === false, 'hasUserMusicConfig 判定')
}

console.log('\n== 2. 站点 env 与用户配置优先级 / 密钥隔离 ==')
{
  const env = { MUSIC_PROVIDER: 'suno-compatible', MUSIC_API_BASE: 'https://env.example.com/suno/', MUSIC_API_KEY: 'server-secret', MUSIC_MODEL: 'env-model', MUSIC_STYLE_DEFAULT: 'env-style' }
  const envOnly = resolveMusicConfig(env, null)
  ok(envOnly.config.source === 'env' && envOnly.config.base === 'https://env.example.com/suno' && envOnly.config.key === 'server-secret', '无用户配置时走站点 env（去尾斜杠）')
  ok(readEnvMusicConfig(undefined).enabled === false && readEnvMusicConfig({}).source === 'none', 'env 未配置时 enabled=false')

  const userOnly = resolveMusicConfig(env, { provider: 'suno-compatible', base: 'https://user.example.com/suno', key: '', model: 'u-model', styleDefault: 'u-style' })
  ok(userOnly.config.source === 'user' && userOnly.config.base === 'https://user.example.com/suno' && userOnly.config.model === 'u-model', '用户配置覆盖站点 env')
  ok(userOnly.config.key === '', '安全：用户自带 API 地址时绝不沿用站点 env 的 MUSIC_API_KEY')

  const invalid = resolveMusicConfig(env, { provider: 'suno-compatible', base: 'not-a-url' })
  ok(invalid.error?.code === 'AI_CONFIG_INVALID' && invalid.config.enabled === false, '用户配置不合法时返回错误且不回退 env')

  ok(/鉴权失败/.test(friendlyMusicHttpError(401)) && /接口不存在/.test(friendlyMusicHttpError(404)) && /限流|额度/.test(friendlyMusicHttpError(429)), 'HTTP 错误翻译为可读中文')
}

console.log('\n== 3. 前端 aiConfig.js 字段元数据与请求体 ==')
{
  ok(AI_FIELDS.length === 5, '弹窗共 5 个字段（provider/base/key/model/styleDefault）')
  ok(AI_FIELDS.every((f) => f.envKey.startsWith('MUSIC_') && f.help && f.help.length > 20), '每个字段都有对应 env 名与详细帮助文案')
  ok(AI_FIELDS.every((f) => f.apply && /^https:\/\//.test(f.apply.url)), '每个字段都有 https 申请/获取链接')
  ok(AI_FIELDS.find((f) => f.key === 'key')?.apply.url.includes('platform.minimaxi.com'), 'API Key 字段申请链接指向 MiniMax 开放平台密钥页')
  ok(hasUserAiConfig({ ...AI_DEFAULTS, base: 'https://x.com/suno' }) === true && hasUserAiConfig(AI_DEFAULTS) === false, 'hasUserAiConfig 以合法 base 为配置完成条件')
  ok(isValidBaseUrl('https://a.b/c') === true && isValidBaseUrl('a.b') === false, 'isValidBaseUrl 校验')
  const req = toRequestConfig({ ...AI_DEFAULTS, base: ' https://x.com/suno/ ', key: ' k ' })
  ok(req && req.base === 'https://x.com/suno' && req.key === 'k' && req.provider === 'suno-compatible', 'toRequestConfig 规整后随请求发送')
  ok(toRequestConfig(AI_DEFAULTS) === null, '未配置时 toRequestConfig 返回 null（走站点 env）')
  ok(shortBase({ base: 'https://x.com/suno' }) === 'x.com/suno', 'shortBase 只展示主机 + 路径')
  const norm = normalizeAiConfig({ base: 'https://x.com', provider: 'none', model: '' })
  ok(norm.provider === 'suno-compatible' && norm.model === 'minimax-music-3' && norm.styleDefault === AI_DEFAULTS.styleDefault, 'normalizeAiConfig 兜底默认值')
}

console.log('\n== 4. 云函数 songs.ts：未配置 / 非法配置 / 用户配置生成全链路 ==')
{
  const { ctx } = makeCtx({ path: '/api/songs/generate', body: { prompt: '测试', aiConfig: undefined }, env: {} })
  const r = await songs(ctx)
  ok(r.ok === false && r.code === 'PROVIDER_NONE' && r.message.includes('配置 AI 服务'), '站点未配 env 且用户未配置 → PROVIDER_NONE 友好提示（不再提环境变量）')

  const bad = makeCtx({ path: '/api/songs/generate', body: { prompt: '测试', aiConfig: { provider: 'suno-compatible', base: 'ftp://bad' } }, env: {} })
  const rBad = await songs(bad.ctx)
  ok(rBad.__adepHttp?.status === 400 && rBad.__adepHttp.body.code === 'AI_CONFIG_INVALID', '非法用户配置 → 400 AI_CONFIG_INVALID')

  const env = { MUSIC_PROVIDER: 'suno-compatible', MUSIC_API_BASE: 'https://env-host.invalid/suno', MUSIC_API_KEY: 'server-secret' }
  const { ctx: gctx, db, uploads } = makeCtx({
    path: '/api/songs/generate',
    body: {
      prompt: '夏夜的雨', mood: '治愈', vocal: 'instrumental',
      aiConfig: { provider: 'suno-compatible', base: 'http://127.0.0.1:43140/suno', key: 'user-key', model: 'user-model', styleDefault: '轻钢琴' },
    },
    env,
  })
  const calls = stubGlobalFetch(async (url, init) => {
    if (url.endsWith('/generate')) {
      return { ok: true, status: 200, json: async () => ({ id: 'ext_demo' }), headers: audioHeaders, arrayBuffer: async () => new ArrayBuffer(0) }
    }
    if (url.includes('/feed/ext_demo')) {
      return { ok: true, status: 200, json: async () => ({ status: 'completed', audio_url: 'http://127.0.0.1:43140/files/a.mp3', duration: 30, title: '夏夜' }), headers: audioHeaders, arrayBuffer: async () => new ArrayBuffer(0) }
    }
    if (url.includes('/files/a.mp3')) {
      return { ok: true, status: 200, json: async () => ({}), headers: audioHeaders, arrayBuffer: async () => buildSyntheticMp3().buffer }
    }
    return { ok: false, status: 404, json: async () => ({}), headers: audioHeaders, arrayBuffer: async () => new ArrayBuffer(0) }
  })
  try {
    const gen = await songs(gctx)
    ok(gen.ok === true && gen.song.status === 'succeeded' && gen.song.audioUrl.startsWith('https://cdn.example.com/songs/ext_demo.mp3'), '带用户配置生成成功：任务完成并回存音频')
    ok(uploads.length === 1 && uploads[0].path === 'songs/ext_demo.mp3', '音频下载后上传到项目存储')
    const genCall = calls.find((c) => c.url.endsWith('/generate'))
    const genBody = genCall ? JSON.parse(genCall.init.body) : {}
    ok(genCall && genCall.url === 'http://127.0.0.1:43140/suno/generate', '请求发往用户配置的 /generate 地址')
    ok(genCall?.init?.headers?.authorization === 'Bearer user-key', '鉴权头使用用户 Key，不串用站点 env 的 server-secret')
    ok(genBody.model === 'user-model' && String(genBody.prompt).includes('轻钢琴'), '模型与默认风格提示词取自用户配置')
    ok(!calls.some((c) => c.url.includes('env-host.invalid') || JSON.stringify(c.init || {}).includes('server-secret')), '站点 env 地址与密钥完全没有被使用')
    const row = db._rows.get(gen.song.id)
    ok(row && row.status === 'succeeded' && !JSON.stringify(row).includes('user-key'), '数据库不落库用户 Key')
  } finally {
    globalThis.fetch = realFetch
  }
}

console.log('\n== 5. 云函数 songs.ts：provider-test / status 续查 ==')
{
  const body = { aiConfig: { provider: 'suno-compatible', base: 'https://svc.example.com/suno', key: 'k1' } }
  stubGlobalFetch(async () => ({ ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) }))
  try {
    const t1 = await songs(makeCtx({ path: '/api/songs/provider-test', body, env: {} }).ctx)
    ok(t1.ok === true && t1.reachable === true && t1.status === 404, '测试连接：根路径 404 视为地址可达')
    stubGlobalFetch(async () => ({ ok: false, status: 401, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) }))
    const t2 = await songs(makeCtx({ path: '/api/songs/provider-test', body, env: {} }).ctx)
    ok(t2.ok === false && t2.code === 'AUTH_FAILED', '测试连接：401 判为鉴权失败')
    stubGlobalFetch(async () => { throw new Error('ECONNREFUSED') })
    const t3 = await songs(makeCtx({ path: '/api/songs/provider-test', body, env: {} }).ctx)
    ok(t3.ok === false && t3.code === 'UNREACHABLE' && t3.message.includes('无法连接'), '测试连接：网络错误给出可读提示')
    const t4 = await songs(makeCtx({ path: '/api/songs/provider-test', body: { aiConfig: { provider: 'suno-compatible', base: 'bad' } }, env: {} }).ctx)
    ok(t4.__adepHttp?.status === 400, '测试连接：非法配置返回 400')
  } finally {
    globalThis.fetch = realFetch
  }

  // status 续查：running 歌曲带用户配置 → 向后端查询并完成
  const seed = [{
    id: 'id_running', visitor_id: TEST_VISITOR, title: '进行中', source: 'ai', prompt: 'p', external_id: 'ext_run',
    audio_url: null, duration_ms: 30000, lyrics_json: null, status: 'running', error: null, created_at: 1,
  }]
  const { ctx: sctx, db } = makeCtx({ path: '/api/songs/status', body: { id: 'id_running', aiConfig: body.aiConfig }, env: {} })
  db._rows.set('id_running', { ...seed[0] })
  const calls = stubGlobalFetch(async (url) => {
    if (url.includes('/feed/ext_run')) {
      return { ok: true, status: 200, json: async () => ({ status: 'succeeded', audio_url: 'https://svc.example.com/files/x.mp3', duration: 30 }), headers: audioHeaders, arrayBuffer: async () => new ArrayBuffer(0) }
    }
    return { ok: true, status: 200, json: async () => ({}), headers: audioHeaders, arrayBuffer: async () => buildSyntheticMp3().buffer }
  })
  try {
    const res = await songs(sctx)
    ok(res.ok === true && res.song.status === 'succeeded', 'POST /api/songs/status 带用户配置续查成功并回存')
    ok(calls.some((c) => c.url === 'https://svc.example.com/suno/feed/ext_run' && c.init?.headers?.authorization === 'Bearer k1'), '续查请求使用用户 base 与 Key')
    const freshRow = db._rows.get('id_running')
    ok(freshRow && freshRow.duration_ms !== 30000 && freshRow.duration_ms != null, '落库时长按音频实测值，不采用 feed 回显的 30 秒')
  } finally {
    globalThis.fetch = realFetch
  }
}

console.log('\n== 6. 失败路径：短音频 / 非音频必须落 failed，不留 succeeded 空壳 ==')
{
  const aiConfig = { provider: 'suno-compatible', base: 'http://127.0.0.1:43140/suno', key: 'user-key', model: 'user-model', styleDefault: '' }

  // 6a：只生成 2.6 秒（100 帧）→ 低于 30s 下限，判失败。
  const shortCtx = makeCtx({ path: '/api/songs/generate', body: { prompt: '短曲', aiConfig, durationSec: 30 }, env: {} })
  stubGlobalFetch(async (url) => {
    if (url.endsWith('/generate')) return { ok: true, status: 200, json: async () => ({ id: 'ext_short' }), headers: audioHeaders, arrayBuffer: async () => new ArrayBuffer(0) }
    if (url.includes('/feed/ext_short')) return { ok: true, status: 200, json: async () => ({ status: 'completed', audio_url: 'http://127.0.0.1:43140/files/s.mp3', duration: 30 }), headers: audioHeaders, arrayBuffer: async () => new ArrayBuffer(0) }
    return { ok: true, status: 200, json: async () => ({}), headers: audioHeaders, arrayBuffer: async () => buildSyntheticMp3(100).buffer }
  })
  try {
    const r = await songs(shortCtx.ctx)
    const row = shortCtx.db._rows.get(r.song.id)
    ok(row.status === 'failed', '短音频（2.6s）落 failed，不留 succeeded')
    ok(/最少 30 秒/.test(row.error) && /2\.6/.test(row.error), '失败归因含实测秒数与下限 30 秒')
  } finally { globalThis.fetch = realFetch }

  // 6b：200 但 body 是 JSON 元数据（application/json）→ 校验闸判失败。
  const jsonCtx = makeCtx({ path: '/api/songs/generate', body: { prompt: '假音频', aiConfig }, env: {} })
  const meta = new TextEncoder().encode(JSON.stringify({ id: 'ext_meta', status: 'completed', seconds: '30' }))
  stubGlobalFetch(async (url) => {
    if (url.endsWith('/generate')) return { ok: true, status: 200, json: async () => ({ id: 'ext_meta' }), headers: audioHeaders, arrayBuffer: async () => new ArrayBuffer(0) }
    if (url.includes('/feed/ext_meta')) return { ok: true, status: 200, json: async () => ({ status: 'completed', audio_url: 'http://127.0.0.1:43140/files/m.json', duration: 30 }), headers: audioHeaders, arrayBuffer: async () => new ArrayBuffer(0) }
    return { ok: true, status: 200, json: async () => ({}), headers: { get: () => 'application/json' }, arrayBuffer: async () => meta.buffer }
  })
  try {
    const r = await songs(jsonCtx.ctx)
    const row = jsonCtx.db._rows.get(r.song.id)
    ok(row.status === 'failed', 'JSON 元数据伪装音频 → 落 failed')
    ok(/不是音频|audio\//.test(row.error), '失败归因指出 content-type / 非音频')
  } finally { globalThis.fetch = realFetch }
}

if (fails) {
  console.error(`\n✗ verify:ai 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:ai 全部通过')
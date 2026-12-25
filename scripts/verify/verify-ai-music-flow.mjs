// P2-66 AI 音乐生成闭环：后端真链路 + stub provider 常驻门禁（不联网，外部 provider 全桩）。
// 运行：bun run verify:ai-music-flow
//   成功路径：真 MP3 夹具走真实 songs 云函数链路 → 落库实测时长（≠ 回声值）→ 项目存储；
//   失败路径：① text/html  ② audio/mpeg 但 body 是 275B JSON 元数据（魔数闸）  ③ 1s 静音 MP3（时长下限闸）；
//   失败一律落 failed、不留 succeeded 空壳；失败路径预扣必须退回（hold refunded + 退款流水 + 余额回滚）。
// 反证守护：
//   ① 校验恒过 → 失败②/① 本应放行，当前必须红（本脚本断言它们 failed）；
//   ② duration_ms 改回回声值 → 成功路径 duration_ms ≠ 120000 本应失败，当前断言必须绿；
//   ③ WAV 分支改回 durationSec:null → E 段 45s WAV 拿不到时长、1s WAV 会被假放行，当前断言必须绿。
import { readFileSync, existsSync } from 'node:fs'
import songs from '../../functions/songs.ts'
import { applyLedgerChange, getBalance } from '../../functions/_shared/points.ts'
import { DEFAULT_AI_MUSIC_MIN_SECONDS } from '../../functions/_shared/aiConfig.ts'
import { MARBLE_LIMITS } from '../../web/src/render/marbleLimits.js'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

// ---------- 同源断言：AI 放行下限必须与纸墙守卫下限一致 ----------
// 两侧不一致会出现「AI 已就绪、进纸墙再被打回」；任一侧改值必须同步另一侧。
ok(
  DEFAULT_AI_MUSIC_MIN_SECONDS * 1000 === MARBLE_LIMITS.minDurationMs,
  `AI 下限 ${DEFAULT_AI_MUSIC_MIN_SECONDS}s 与纸墙下限 ${MARBLE_LIMITS.minDurationMs / 1000}s 同源一致`,
)

// ---------- 内存 DB mock（ songs / points_holds / points_ledger / points_accounts ） ----------
function makeDb() {
  const tables = new Map()
  const rowsOf = (n) => tables.get(n) ?? tables.set(n, new Map()).get(n)
  const cmp = (r, [c, op, v]) => {
    const x = r[c]
    switch (op) {
      case '=': return x === v
      case '!=': return x !== v
      case '>=': return x != null && Number(x) >= Number(v)
      case '<=': return x != null && Number(x) <= Number(v)
      default: return false
    }
  }
  const mkQuery = (name) => {
    let filters = []
    const matched = () => [...rowsOf(name).values()].filter((r) => filters.every((f) => cmp(r, f)))
    const q = {
      where(col, a, b) { filters.push(arguments.length >= 3 ? [col, a, b] : [col, '=', a]); return q },
      orderBy() { return q },
      limit() { return q },
      async get() { return matched().map((r) => ({ ...r })) },
      async first() { const r = matched()[0]; return r ? { ...r } : null },
      async update(patch) { const list = matched(); for (const r of list) rowsOf(name).set(r.id, { ...rowsOf(name).get(r.id), ...patch }); return list.length },
      async delete() { for (const r of matched()) rowsOf(name).delete(r.id); return matched().length },
    }
    return q
  }
  const db = {
    _tables: tables,
    table(name) {
      return {
        where(col, a, b) { const q = mkQuery(name); return arguments.length >= 3 ? q.where(col, a, b) : q.where(col, a) },
        orderBy(c, d) { return mkQuery(name).orderBy(c, d) },
        limit(n) { return mkQuery(name).limit(n) },
        async get() { return mkQuery(name).get() },
        async first() { return mkQuery(name).first() },
        async insert(row) { rowsOf(name).set(row.id, { ...row }) },
        async update(p) { return mkQuery(name).update(p) },
        async delete() { return mkQuery(name).delete() },
      }
    },
    async transaction(fn) { return fn(db) },
    async writeQuery(sql, params) {
      if (/^UPDATE points_accounts SET balance = balance -/.test(sql)) {
        const [amount, ts, visitor, minBalance] = params
        const rows = rowsOf('points_accounts')
        const row = rows.get(visitor)
        if (!row || Number(row.balance) < minBalance) return { changes: 0 }
        row.balance = Number(row.balance) - amount
        row.updated_at = ts
        return { changes: 1 }
      }
      if (/^INSERT INTO points_accounts/.test(sql)) {
        const [visitor, amount, ts] = params
        const rows = rowsOf('points_accounts')
        const row = rows.get(visitor)
        if (row) { row.balance = Number(row.balance) + amount; row.updated_at = ts }
        else rows.set(visitor, { visitor_id: visitor, balance: amount, updated_at: ts })
        return { changes: 1 }
      }
      throw new Error('UNSUPPORTED WRITE QUERY: ' + sql)
    },
  }
  return db
}

const VISITOR = 'v_ai_flow_0001'
const ENV_SITE = {
  MUSIC_PROVIDER: 'suno-compatible',
  MUSIC_API_BASE: 'https://env-host.invalid/suno',
  MUSIC_API_KEY: 'server-secret',
  AI_MUSIC_POINTS_COST: '10',
}

function makeCtx({ db, body, env = ENV_SITE, visitor = VISITOR }) {
  const uploads = []
  const ctx = {
    method: 'POST',
    path: '/api/songs/generate',
    query: {},
    headers: visitor ? { 'x-visitor-id': visitor } : {},
    body,
    files: [],
    env,
    user: null,
    cloud: {
      db,
      storage: {
        async upload(path, data) { uploads.push({ path, size: data?.byteLength || data?.length || 0 }) },
        async getUrl(path) { return { url: `https://cdn.example.com/${path}`, expiresAt: null } },
      },
      async fetch() { throw new Error('FN_FETCH_FORBIDDEN') },
    },
  }
  return { ctx, uploads }
}

const audioHeaders = { get: () => 'audio/mpeg' }

/** stub provider：/generate 建任务，/feed 回 completed，/files/<id> 返回桩字节。 */
function providerStub({ bytes, ct = 'audio/mpeg', echoSec = 120 }) {
  return async (url) => {
    if (/\/generate$/.test(url)) {
      return { ok: true, status: 200, json: async () => ({ id: 'ext_flow' }), headers: audioHeaders, arrayBuffer: async () => new ArrayBuffer(0) }
    }
    if (/\/feed\//.test(url)) {
      return {
        ok: true, status: 200,
        json: async () => ({ status: 'completed', audio_url: 'http://bridge.invalid/files/ext_flow.mp3', duration: echoSec, title: '实测曲' }),
        headers: audioHeaders, arrayBuffer: async () => new ArrayBuffer(0),
      }
    }
    return {
      ok: true, status: 200,
      json: async () => ({}),
      headers: { get: () => ct },
      arrayBuffer: async () => bytes.buffer,
    }
  }
}

function ledgerRows(db, visitor, reason) {
  return [...db._tables.get('points_ledger').values()].filter((r) => r.visitor_id === visitor && (!reason || r.reason === reason))
}
function holdRow(db, visitor, bizId) {
  return [...db._tables.get('points_holds').values()].find((r) => r.visitor_id === visitor && r.biz_id === bizId)
}

const REAL_MP3 = '/tmp/suno120.mp3'
const SHORT_MP3 = '/tmp/suno-mp3-1s.mp3'
const WAV_45 = '/tmp/suno-wav45.wav'
const WAV_1 = '/tmp/suno-wav1.wav'

async function genOnce(db, body, stub) {
  globalThis.fetch = stub
  const { ctx } = makeCtx({ db, body })
  return await songs(ctx)
}

console.log('\n== A. 成功路径：45.87s 真 MP3 → 实测时长落库，不等于回声值 ==')
{
  if (!existsSync(REAL_MP3)) { console.log('  · 跳过：缺少 /tmp/suno120.mp3 真机夹具'); }
  else {
    const db = makeDb()
    await applyLedgerChange({ cloud: { db }, env: {} }, { visitor: VISITOR, reason: 'grant', delta: 20, memo: '测试充值' })
    const bytes = new Uint8Array(readFileSync(REAL_MP3))
    const res = await genOnce(db, { prompt: '雨夜钢琴', lyrics: '雨夜淅沥', durationSec: 120 }, providerStub({ bytes, echoSec: 120 }))
    const row = [...db._tables.get('songs').values()][0]
    ok(res.ok === true && row.status === 'succeeded', '成功路径落 succeeded')
    const expectedMs = Math.round(45.871020 * 1000)
    ok(Math.abs(row.duration_ms - expectedMs) <= 50, `duration_ms=${row.duration_ms} 等于实测 ${expectedMs}ms（±50ms）`)
    ok(row.duration_ms !== 120000, 'duration_ms 不等于 feed 回声的 120000ms')
    ok(row.audio_url && !row.audio_url.includes('bridge.invalid'), 'audio_url 指向本项目存储，不回指桥接地址')
    const consume = ledgerRows(db, VISITOR, 'consume').find((r) => r.delta < 0 && r.biz_id === row.id)
    ok(consume && consume.delta === -10, '成功结算：写一条 ai_music -10 消费流水')
    const hold = holdRow(db, VISITOR, row.id)
    ok(hold && hold.status === 'settled', '预扣单已结算（settled）')
    const bal = await getBalance({ cloud: { db }, env: {} }, VISITOR)
    ok(bal === 10, `消费后余额 10（20 − 10），实际 ${bal}`)
  }
}

console.log('\n== B. 失败②：audio/mpeg 但 body 是 275B JSON 元数据（魔数闸） ==')
{
  const db = makeDb()
  await applyLedgerChange({ cloud: { db }, env: {} }, { visitor: VISITOR, reason: 'grant', delta: 20, memo: '测试充值' })
  const meta = new TextEncoder().encode(JSON.stringify({ id: 'ext_flow', status: 'completed', seconds: '30' }))
  await genOnce(db, { prompt: '假音频' }, providerStub({ bytes: meta, ct: 'audio/mpeg', echoSec: 30 }))
  const row = [...db._tables.get('songs').values()][0]
  ok(row.status === 'failed', 'JSON 元数据伪装 MP3 → 落 failed')
  ok(/魔数|不是有效|无法识别/.test(row.error), '归因指向魔数校验未通过')
  const hold = holdRow(db, VISITOR, row.id)
  ok(hold && hold.status === 'refunded', '预扣单已退回（refunded）')
  const refund = ledgerRows(db, VISITOR, 'refund')[0]
  ok(refund && refund.delta === 10, '写一条 +10 退款流水')
  const bal = await getBalance({ cloud: { db }, env: {} }, VISITOR)
  ok(bal === 20, `退款后余额回到 20，实际 ${bal}`)
}

console.log('\n== C. 失败③：1s 静音 MP3（时长下限闸），预扣必须退回 ==')
{
  if (!existsSync(SHORT_MP3)) { console.log('  · 跳过：缺少 1s MP3 夹具') }
  else {
    const db = makeDb()
    await applyLedgerChange({ cloud: { db }, env: {} }, { visitor: VISITOR, reason: 'grant', delta: 20, memo: '测试充值' })
    const bytes = new Uint8Array(readFileSync(SHORT_MP3))
    await genOnce(db, { prompt: '短曲' }, providerStub({ bytes, echoSec: 30 }))
    const row = [...db._tables.get('songs').values()][0]
    ok(row.status === 'failed', '1s MP3 落 failed，不留 succeeded')
    ok(/最少 30 秒/.test(row.error), '归因含实测秒数与 30 秒下限')
    const hold = holdRow(db, VISITOR, row.id)
    ok(hold && hold.status === 'refunded', '短音频预扣单已退回')
    const bal = await getBalance({ cloud: { db }, env: {} }, VISITOR)
    ok(bal === 20, `短音频退款后余额回到 20，实际 ${bal}`)
  }
}

console.log('\n== D. 失败①：text/html 错误页（content-type 闸） ==')
{
  const db = makeDb()
  await applyLedgerChange({ cloud: { db }, env: {} }, { visitor: VISITOR, reason: 'grant', delta: 20, memo: '测试充值' })
  const html = new TextEncoder().encode('<html><body>Bad Gateway</body></html>')
  await genOnce(db, { prompt: '错误页' }, providerStub({ bytes: html, ct: 'text/html', echoSec: 30 }))
  const row = [...db._tables.get('songs').values()][0]
  ok(row.status === 'failed', 'HTML 错误页 → 落 failed')
  ok(/content-type|不是音频/.test(row.error), '归因指出 content-type 不是音频')
  const hold = holdRow(db, VISITOR, row.id)
  ok(hold && hold.status === 'refunded', 'HTML 失败预扣单已退回')
}

console.log('\n== E. WAV 回归守护：45s WAV 实测落库；1s WAV + 回声 60 秒不得假成功 ==')
{
  if (!existsSync(WAV_45) || !existsSync(WAV_1)) { console.log('  · 跳过：缺少 WAV 夹具') }
  else {
    // E1：45s WAV 成功，时长实测 ≈45000ms。
    const db1 = makeDb()
    await applyLedgerChange({ cloud: { db: db1 }, env: {} }, { visitor: VISITOR, reason: 'grant', delta: 20, memo: '测试充值' })
    const wav45 = new Uint8Array(readFileSync(WAV_45))
    await genOnce(db1, { prompt: 'WAV 曲' }, providerStub({ bytes: wav45, ct: 'audio/wav', echoSec: 60 }))
    const r1 = [...db1._tables.get('songs').values()][0]
    ok(r1.status === 'succeeded' && Math.abs(r1.duration_ms - 45000) <= 50, `45s WAV 实测时长落库（${r1.duration_ms}ms）`)

    // E2：1s WAV + feed 回声 60 秒 → 必须撞 30s 下限失败，不能拿回声 60000ms 假成功。
    const db2 = makeDb()
    await applyLedgerChange({ cloud: { db: db2 }, env: {} }, { visitor: VISITOR, reason: 'grant', delta: 20, memo: '测试充值' })
    const wav1 = new Uint8Array(readFileSync(WAV_1))
    await genOnce(db2, { prompt: '短 WAV' }, providerStub({ bytes: wav1, ct: 'audio/wav', echoSec: 60 }))
    const r2 = [...db2._tables.get('songs').values()][0]
    ok(r2.status === 'failed', '1s WAV + 回声 60 秒 → 失败，不允许假成功')
    ok(r2.duration_ms === null, '失败行不写回声时长')
  }
}

console.log('\n== F. 请求期下限（P2-66 补）：durationSec < 30 当场 400，不调上游 / 不预扣 / 不落行 ==')
{
  const db = makeDb()
  await applyLedgerChange({ cloud: { db }, env: {} }, { visitor: VISITOR, reason: 'grant', delta: 20, memo: '测试充值' })
  let providerCalled = false
  globalThis.fetch = async () => { providerCalled = true; return new Response('', { status: 500 }) }
  const { ctx } = makeCtx({ db, body: { prompt: '太短的请求', durationSec: 5 } })
  const res = await songs(ctx)
  const http = res && res.__adepHttp
  ok(http && http.status === 400, `durationSec=5 → HTTP 400（实际 ${http ? http.status : '无 __adepHttp'}）`)
  ok(http?.body?.code === 'DURATION_TOO_SHORT', `错误码 DURATION_TOO_SHORT（实际 ${http?.body?.code ?? '无'}）`)
  ok(/最少 30 秒/.test(String(http?.body?.message || '')), `文案含「最少 30 秒」（实际：${String(http?.body?.message || '').slice(0, 60)}）`)
  ok(providerCalled === false, '未调用上游 provider')
  const rowsOf = (t) => [...(db._tables.get(t)?.values() ?? [])]
  ok(rowsOf('songs').length === 0, '不落歌曲行')
  ok(rowsOf('points_holds').length === 0, '不写预扣单')
  ok(rowsOf('points_ledger').filter((r) => r.reason === 'ai_music' || r.reason === 'consume').length === 0, '不写消费流水')
  const bal = await getBalance({ cloud: { db }, env: {} }, VISITOR)
  ok(bal === 20, `余额不变 20，实际 ${bal}`)
}

if (fails) {
  console.error(`\n✗ verify:ai-music-flow 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:ai-music-flow 全部通过')

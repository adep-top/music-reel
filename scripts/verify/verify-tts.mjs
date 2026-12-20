// T2 单字念白云函数单测（不联网）：KV 按字缓存命中/回填、有道兜底、KV 异常降级、失败不缓存、入参校验。
// 运行：bun run verify:tts
import tts from '../../functions/tts.ts'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

function makeKv(opts = {}) {
  const map = new Map()
  const puts = []
  return {
    map, puts,
    async get(k) { if (opts.getThrows) throw new Error('kv down'); return map.has(k) ? map.get(k) : null },
    async put(k, v, o) { if (opts.putThrows) throw new Error('kv write fail'); puts.push([k, v, o]); map.set(k, v) },
  }
}

function makeCtx({ ch = '窗', method = 'GET', kv, baidu = true, youdao = true, calls } = {}) {
  const audio = new Uint8Array(1024).fill(7)
  return {
    method,
    query: ch === undefined ? {} : { ch },
    cloud: {
      kv,
      async fetch(url) {
        calls?.push(url)
        const isBaidu = url.includes('fanyi.baidu.com')
        const good = isBaidu ? baidu : youdao
        if (!good) return { ok: false, status: 500, headers: { 'content-type': 'text/html' }, async arrayBuffer() { return new ArrayBuffer(0) } }
        return { ok: true, status: 200, headers: { 'content-type': 'audio/mpeg' }, async arrayBuffer() { return audio.buffer.slice(0) } }
      },
    },
  }
}

console.log('\n== T2 单字念白云函数：KV 缓存 ==')
{
  const kv = makeKv(); const calls = []
  const r1 = await tts(makeCtx({ kv, calls }))
  ok(r1.ok === true && r1.cached === false && r1.source === 'baidu', '首次请求回源百度并返回音频')
  ok(calls.length === 1 && calls[0].includes('fanyi.baidu.com'), '首次请求只回源 1 次（百度）')
  ok(typeof r1.b64 === 'string' && r1.b64.length > 100 && r1.mime === 'audio/mpeg', '返回含 b64 与 mime')
  const entry = kv.puts[0]
  ok(entry && entry[0] === 'tts:v1:窗' && entry[2]?.expirationTtlSeconds === 30 * 24 * 3600, '回填 KV：键 tts:v1:窗、TTL 30 天')
  const r2 = await tts(makeCtx({ kv, calls }))
  ok(r2.ok === true && r2.cached === true && r2.b64 === r1.b64, '同字第二次直接命中缓存（字节一致）')
  ok(calls.length === 1, '缓存命中后不再回源')
}
{
  const kv = makeKv(); const calls = []
  const r = await tts(makeCtx({ kv, calls, baidu: false, youdao: true }))
  ok(r.ok === true && r.source === 'youdao' && calls.length === 2, '百度失败时回退有道并成功')
}
{
  const calls = []
  const r = await tts(makeCtx({ calls }))
  ok(r.ok === true && calls.length === 1, '无 KV 能力时仍可出音（不缓存）')
}
{
  const kv = makeKv({ getThrows: true, putThrows: true })
  const r = await tts(makeCtx({ kv }))
  ok(r.ok === true && r.b64, 'KV 读写都抛错时不影响出音')
}
{
  const kv = makeKv()
  const r = await tts(makeCtx({ kv, baidu: false, youdao: false }))
  ok(r.ok === false && r.error === 'TTS_FETCH_FAILED' && kv.puts.length === 0, '双源失败返回 ok:false 且不写缓存')
}
{
  const r405 = await tts(makeCtx({ method: 'POST' }))
  ok(r405.__adepHttp?.status === 405, '非 GET 返回 405')
  const r400 = await tts(makeCtx({ ch: '' }))
  ok(r400.__adepHttp?.status === 400, '缺少 ch 返回 400')
  const rMulti = await tts(makeCtx({ ch: ' 长夜 ' }))
  ok(rMulti.ok === true && rMulti.ch === '长', '多字/空白输入取首字')
}

if (fails) { console.error(`\nT2 念白缓存单测失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ T2 单字念白云函数 KV 缓存单测通过')
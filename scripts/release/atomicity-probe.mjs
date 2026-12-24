// P2-63 发布原子性窗口探针：在真实发布进行中以固定间隔轮询线上四个事实，量化「引用了不存在/陈旧 chunk」的不一致窗口。
//
// 轮询项（每次采样）：
//   1. GET / （no-store + 时间戳 query）引用的 index chunk 名（assets/index-*.js）；
//   2. GET /release-manifest.json 的 builtFrom.sha、chunks.index.name / chunks.drop.name；
//   3. 被引用 index chunk 的 HTTP 状态 + content-length（Range 0-0；失败记 status=0）；
//   4. GET /sw.js 的 CACHE_VERSION。
//
// 不一致窗口定义（逐段列出起止时间与秒数）：
//   - indexMismatch：HTML 引用的 index 名 ≠ manifest 声明的 index 名；
//   - chunkBad：被引用 chunk 非 200（404 / 超时 / 错误态）；
//   - 任一命中即记为 bad 段。
// 另记 index 名字变更的确切时刻、manifest 跟上的时刻。
//
// 用法：
//   bun scripts/release/atomicity-probe.mjs --label=control            # 对照（0 变更 / 全复用）
//   bun scripts/release/atomicity-probe.mjs --label=chunks --until=240 # 真实变更发布，最多采 240s
// 探针只读，不写任何发布对象；原始时序落 output/release-atomicity/<label>-<时间戳>/（不入库）。
import { writeFileSync, mkdirSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

function parseArgs(argv) {
  const out = { base: 'https://music-reel.adep.top', interval: 200, until: 180, label: 'probe', out: null }
  for (const a of argv.slice(2)) {
    if (a.startsWith('--base=')) out.base = a.slice(7)
    else if (a.startsWith('--interval=')) out.interval = Number(a.slice(11))
    else if (a.startsWith('--until=')) out.until = Number(a.slice(8))
    else if (a.startsWith('--label=')) out.label = a.slice(8)
    else if (a.startsWith('--out=')) out.out = a.slice(6)
  }
  return out
}

const INDEX_RE = /assets\/(index-[A-Za-z0-9_-]+\.js)/
const SW_VER_RE = /CACHE_VERSION\s*=\s*'([^']+)'/
// Range 0-0 探活：200（全量）与 206（分片）都算健康；404/5xx/超时(0) 才算非 200。
const chunkHealthy = (s) => s === 200 || s === 206

async function getText(url, timeoutMs = 12000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: 'follow', cache: 'no-store' })
    const text = await res.text()
    return { ok: res.ok, status: res.status, text, error: null }
  } catch (e) {
    return { ok: false, status: 0, text: '', error: String(e?.message || e) }
  } finally {
    clearTimeout(timer)
  }
}

async function headChunk(url, timeoutMs = 12000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-0' },
      signal: ctrl.signal, redirect: 'follow', cache: 'no-store',
    })
    const len = Number(res.headers.get('content-length') || 0)
    return { ok: res.ok, status: res.status, length: len, error: null }
  } catch (e) {
    return { ok: false, status: 0, length: 0, error: String(e?.message || e) }
  } finally {
    clearTimeout(timer)
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function sample(base, t) {
  const q = `?t=${t}`
  const home = await getText(`${base}/${q}`)
  const indexName = INDEX_RE.exec(home.text)?.[1] || null

  const mf = await getText(`${base}/release-manifest.json${q}`)
  let mfSha = null, mfIndex = null, mfDrop = null, mfJson = null
  if (mf.ok) {
    try { mfJson = JSON.parse(mf.text) } catch { mfJson = null }
    mfSha = mfJson?.builtFrom?.sha ?? null
    mfIndex = mfJson?.chunks?.index?.name ?? null
    mfDrop = mfJson?.chunks?.drop?.name ?? null
  }

  let chunk = { status: 0, length: 0, error: 'no index name' }
  if (indexName) {
    chunk = await headChunk(`${base}/assets/${indexName}${q}`)
  }

  const sw = await getText(`${base}/sw.js${q}`)
  const swVersion = SW_VER_RE.exec(sw.text)?.[1] ?? null

  return {
    t, iso: new Date(t).toISOString(),
    indexName, manifestSha: mfSha, manifestIndex: mfIndex, manifestDrop: mfDrop,
    chunkStatus: chunk.status, chunkLength: chunk.length, chunkError: chunk.error,
    swVersion,
    homeError: home.error, manifestError: mf.error, swError: sw.error,
  }
}

function segments(samples, pred) {
  const out = []
  let cur = null
  for (const s of samples) {
    if (pred(s)) {
      if (!cur) cur = { startMs: s.t, endMs: s.t, samples: 0, reasons: new Set() }
      cur.endMs = s.t
      cur.samples += 1
      if (s.indexName && s.manifestIndex && s.indexName !== s.manifestIndex) cur.reasons.add('indexMismatch')
      if (!chunkHealthy(s.chunkStatus)) cur.reasons.add('chunkBad')
    } else if (cur) {
      out.push(cur); cur = null
    }
  }
  if (cur) out.push(cur)
  return out.map((c) => ({
    startMs: c.startMs, endMs: c.endMs,
    start: new Date(c.startMs).toISOString(), end: new Date(c.endMs).toISOString(),
    seconds: Math.round(((c.endMs - c.startMs) / 1000) * 10) / 10,
    samples: c.samples, reasons: [...c.reasons],
  }))
}

function main() {
  const args = parseArgs(process.argv)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const outDir = args.out || join(ROOT, 'output/release-atomicity', `${args.label}-${stamp}`)
  mkdirSync(outDir, { recursive: true })
  const jsonl = join(outDir, 'samples.jsonl')
  writeFileSync(jsonl, '')

  const samples = []
  const deadline = Date.now() + args.until * 1000
  const start = Date.now()
  console.log(`探针启动：${args.base} 间隔 ${args.interval}ms 上限 ${args.until}s 输出 ${outDir}`)

  ;(async () => {
    while (Date.now() < deadline) {
      const t = Date.now()
      const s = await sample(args.base, t)
      samples.push(s)
      appendFileSync(jsonl, JSON.stringify(s) + '\n')
      const bad = (s.indexName && s.manifestIndex && s.indexName !== s.manifestIndex) || !chunkHealthy(s.chunkStatus)
      if (bad || s.chunkStatus === 0) {
        console.log(`[${s.iso}] index=${s.indexName} manifest=${s.manifestIndex} chunk=${s.chunkStatus} sw=${s.swVersion}${bad ? ' ⚠ 不一致' : ''}`)
      }
      await sleep(Math.max(0, args.interval - (Date.now() - t)))
    }

    const badSegs = segments(samples, (s) =>
      ((s.indexName && s.manifestIndex && s.indexName !== s.manifestIndex) || !chunkHealthy(s.chunkStatus)))
    const mismatchSegs = segments(samples, (s) => s.indexName && s.manifestIndex && s.indexName !== s.manifestIndex)
    const chunkBadSegs = segments(samples, (s) => !chunkHealthy(s.chunkStatus))

    // index 名字变更事件 + manifest 跟上时刻
    const nameEvents = []
    let prevName = null
    let catchUpFor = null
    for (const s of samples) {
      if (s.indexName && s.indexName !== prevName) {
        nameEvents.push({ name: s.indexName, at: s.iso, ms: s.t, caughtUpAt: null })
        catchUpFor = nameEvents[nameEvents.length - 1]
        prevName = s.indexName
      }
      if (catchUpFor && s.manifestIndex === s.indexName && !catchUpFor.caughtUpAt) {
        catchUpFor.caughtUpAt = s.iso
        catchUpFor.caughtUpMs = s.t
      }
    }

    const summary = {
      label: args.label, base: args.base, startedAt: new Date(start).toISOString(), finishedAt: new Date().toISOString(),
      intervalMs: args.interval, sampleCount: samples.length,
      badSegments: badSegs, mismatchSegments: mismatchSegs, chunkBadSegments: chunkBadSegs,
      nameEvents,
      totalBadSeconds: Math.round(badSegs.reduce((a, b) => a + b.seconds, 0) * 10) / 10,
      anyChunkNon200: samples.some((s) => !chunkHealthy(s.chunkStatus)),
      indexChanged: nameEvents.length > 1,
    }
    writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2))

    console.log(`\n━━━ 探针汇总（${args.label}）━━━`)
    console.log(`采样 ${samples.length} 次 / ${Math.round((Date.now() - start) / 1000)}s；不一致段 ${badSegs.length}；非 200 chunk ${summary.anyChunkNon200 ? '是' : '否'}`)
    for (const seg of badSegs) console.log(`  ⚠ ${seg.start} → ${seg.end}（${seg.seconds}s，${seg.reasons.join('+')}）`)
    for (const ev of nameEvents) console.log(`  index=${ev.name} 变更于 ${ev.at}；manifest 跟上 ${ev.caughtUpAt || '未跟上'}`)
    console.log(`原始时序：${jsonl}`)
  })()
}

main()

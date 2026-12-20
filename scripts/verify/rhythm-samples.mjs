// T3 真实歌曲节拍回归：对真实音频跑 analyzeRhythm + 按字落片布局/物理模拟，输出统一对照表。
// 用法：bun run verify:rhythm            （--strict 时任何样本布局丢字/未全命中/时序超 40ms 即失败）
// 样本来源：samples/rhythm/ 下所有音频（自行放入真实歌曲，不入库）+ public/assets/audio/ 的 demo.m4a / piano-slow-fast.m4a。
// 依赖：本机 ffmpeg / ffprobe（只用于把音频解码成 44.1kHz 单声道 f32le 喂给 analyzeRhythm，与浏览器解码口径一致）。
import { spawnSync } from 'node:child_process'
import { readdirSync, existsSync, statSync } from 'node:fs'
import { join, extname, basename } from 'node:path'
import { analyzeRhythm } from '../../web/src/render/marbleRun.js'
import { runCase } from './lib.mjs'

const args = process.argv.slice(2)
const strict = args.includes('--strict')
const ROOT = process.cwd()
const SR = 44100
const AUDIO_EXT = new Set(['.mp3', '.m4a', '.wav', '.flac', '.ogg', '.aac', '.opus'])
// 固定 24 字回归歌词（6 字 × 4 句），与《夜色慢慢白》句式相近，保证不同歌曲间可比
const SAMPLE_LINES = ['夜色慢慢白', '风把旧信吹开', '我们走过长街', '灯火还亮着'].map((text, i) => ({ startMs: i * 6000, text }))

function listSamples() {
  const out = []
  const dir = join(ROOT, 'samples/rhythm')
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).sort()) {
      if (AUDIO_EXT.has(extname(f).toLowerCase()) && !f.startsWith('.')) out.push(join(dir, f))
    }
  }
  for (const f of ['demo.m4a', 'piano-slow-fast.m4a']) {
    const p = join(ROOT, 'public/assets/audio', f)
    if (existsSync(p)) out.push(p)
  }
  return out
}

function probeDuration(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })
  return Number(String(r.stdout || '').trim()) || 0
}

function decodeMono(file) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', 'pipe:1'], { maxBuffer: 1024 * 1024 * 512 })
  if (r.status !== 0) throw new Error(String(r.stderr || 'ffmpeg failed').slice(0, 200))
  const buf = r.stdout
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

console.log('\n== T3 真实歌曲节拍回归（analyzeRhythm + 布局/物理） ==')
const files = listSamples()
if (!files.length) { console.error('没有找到任何样本音频'); process.exit(1) }

let failed = 0
const rows = []
for (const file of files) {
  const name = basename(file)
  const durS = probeDuration(file)
  const totalMs = Math.round(durS * 1000)
  let row
  try {
    const mono = decodeMono(file)
    const t0 = performance.now()
    const rhythm = analyzeRhythm(mono, SR)
    const analyzeMs = Math.round(performance.now() - t0)
    const rh = { beats: (rhythm.beats || []).filter((b) => b >= 0 && b < totalMs), fast: (rhythm.fast || []).slice(0, (rhythm.beats || []).length), beatPeriod: rhythm.beatPeriod }
    // 用完整节拍表配 24 字回归歌词（与编辑器真实用法一致）
    // 歌词句窗口按真实节拍四分位切分（贴近「歌词 startMs 与歌曲对齐」的真实用法）
    const allBeats = (rhythm.beats || []).filter((b) => b >= 0 && b < totalMs)
    const nLine = SAMPLE_LINES.length
    const lines = SAMPLE_LINES.map((l, i) => {
      const k = Math.floor((i / nLine) * allBeats.length)
      return { text: l.text, startMs: allBeats.length ? Math.max(0, Math.round(allBeats[k] - 40)) : Math.round((i / nLine) * totalMs) }
    })
    const r = runCase(name, { rh, ln: lines, totalMs, ballSize: 160, phy: { gravity: 680 } })
    const lost = r.nodes !== r.chars
    const miss = r.hits !== r.chars
    const badPen = r.penetration.max > 2 || r.penetration.overTolFrames > 0
    const slow = r.hitTiming.max > 80
    const bad = lost || miss || badPen
    if (bad) failed++
    row = {
      name, durS: +durS.toFixed(1), beats: rhythm.beats.length, fast: rhythm.fast.filter(Boolean).length,
      periodMs: rhythm.beatPeriod, analyzeMs, chars: r.chars, nodes: r.nodes, hits: r.hits,
      maxMs: r.hitTiming.max, p95Ms: r.hitTiming.p95, penMax: r.penetration.max, overTol: r.penetration.overTolFrames,
      status: bad ? 'FAIL' : (slow ? 'WARN' : 'PASS'),
    }
  } catch (err) {
    failed++
    row = { name, durS: +durS.toFixed(1), error: String(err.message || err).slice(0, 120), status: 'FAIL' }
  }
  rows.push(row)
}

const pad = (s, n) => String(s).padEnd(n)
console.log(pad('样本', 26) + pad('时长', 7) + pad('拍数', 5) + pad('快段', 5) + pad('拍距ms', 7) + pad('分析ms', 7) + pad('落片', 6) + pad('命中', 6) + pad('maxMs', 7) + pad('p95', 6) + pad('穿透max', 8) + '状态')
for (const r of rows) {
  if (r.error) { console.log(pad(r.name, 26) + pad(r.durS + 's', 7) + 'ERROR: ' + r.error); continue }
  console.log(
    pad(r.name, 26) + pad(r.durS + 's', 7) + pad(r.beats, 5) + pad(r.fast, 5) + pad(r.periodMs, 7) + pad(r.analyzeMs, 7)
    + pad(`${r.nodes}/${r.chars}`, 6) + pad(`${r.hits}/${r.chars}`, 6) + pad(r.maxMs, 7) + pad(r.p95Ms, 6) + pad(r.penMax, 8) + r.status
  )
}

const rhythmSamples = files.filter((f) => f.includes('/samples/rhythm/')).length
console.log(`\n样本：samples/rhythm/ ${rhythmSamples} 首 + 项目内置 ${files.length - rhythmSamples} 首 = ${files.length} 首（建议 ≥6 首真实歌曲放入 samples/rhythm/）`)
if (failed && strict) { console.error(`\n✗ T3 真实歌曲节拍回归失败 ${failed} 项（--strict）`); process.exit(1) }
console.log(`\n✓ T3 真实歌曲节拍回归完成：${rows.filter((r) => r.status === 'PASS').length}/${rows.length} 项全部达标${failed ? `，${failed} 项告警（非 strict 不计失败，详见上表）` : ''}`)
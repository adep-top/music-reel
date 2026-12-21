// R8 收尾：为历史上传/示例歌曲（songs.rhythm_json IS NULL，audio_url 为站内 /assets/audio/*.m4a）回填节拍缓存。
// 音乐与算法：ffmpeg 解码 → 双声道平均 mono → analyzeRhythm（与编辑器 analyzeAudioBuffer 同算法/同版本；
// 44.1kHz 与 48kHz 解码实测产出相同 beats/beatPeriod）。仅更新 rhythm_json 为 NULL 的行（不覆盖已有缓存）。
//
// 用法：
//   bun scripts/maintenance/backfill-legacy-rhythm.mjs            # 只更新本地 dev SQLite（.adep/data/project.sqlite）
//   bun scripts/maintenance/backfill-legacy-rhythm.mjs --prod     # 只更新线上 prod（adep db exec --sql）
//   bun scripts/maintenance/backfill-legacy-rhythm.mjs --both     # 本地 + 线上
//   bun scripts/maintenance/backfill-legacy-rhythm.mjs --print    # 只计算并打印各曲节拍摘要（不改库）
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { analyzeRhythm, RHYTHM_VERSION } from '../../web/src/render/marbleRun.js'

const ROOT = resolve(import.meta.dir, '../..')
const args = new Set(process.argv.slice(2))
const LEGACY = [
  { audioUrl: '/assets/audio/demo.m4a', file: 'public/assets/audio/demo.m4a', expectBeats: 113 },
  { audioUrl: '/assets/audio/piano-slow-fast.m4a', file: 'public/assets/audio/piano-slow-fast.m4a', expectBeats: 52 },
]

function rhythmFor(file) {
  const sr = 44100
  const ch = 2
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', resolve(ROOT, file), '-f', 'f32le', '-ac', String(ch), '-ar', String(sr), '-'], { maxBuffer: 1 << 28 })
  const f32 = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4)
  const n = Math.floor(f32.length / ch)
  const mono = new Float32Array(n)
  for (let i = 0; i < n; i++) mono[i] = (f32[i * ch] + f32[i * ch + 1]) / 2
  const r = analyzeRhythm(mono, sr)
  const beats = Array.from(r?.beats || [])
  const fast = Array.from(r?.fast || []).map((v) => (v ? 1 : 0))
  if (fast.length !== beats.length) throw new Error(`fast 长度与 beats 不一致：${file}`)
  return { version: RHYTHM_VERSION, beats, fast, beatPeriod: Number(r?.beatPeriod) || 650 }
}

function sqlFor(audioUrl, payload) {
  const json = JSON.stringify(payload).replaceAll("'", "''")
  return `UPDATE songs SET rhythm_json='${json}' WHERE audio_url='${audioUrl}' AND rhythm_json IS NULL`
}

const items = LEGACY.map((it) => {
  const payload = rhythmFor(it.file)
  return { ...it, payload, beats: payload.beats.length, bytes: JSON.stringify(payload).length }
})
for (const it of items) {
  console.log(`${it.audioUrl}: ${it.beats} 拍 / beatPeriod ${it.payload.beatPeriod} / ${it.bytes} 字节${it.expectBeats && it.beats !== it.expectBeats ? `（注意：预期 ${it.expectBeats} 拍）` : ''}`)
}
if (args.has('--print')) process.exit(0)

const doLocal = args.has('--both') || (!args.has('--prod') && !args.has('--local') ? true : args.has('--local'))
const doProd = args.has('--prod') || args.has('--both')

if (doLocal) {
  const dbPath = resolve(ROOT, '.adep/data/project.sqlite')
  if (!existsSync(dbPath)) {
    console.log(`[local] 跳过：${dbPath} 不存在`)
  } else {
    const { Database } = await import('bun:sqlite')
    const db = new Database(dbPath)
    try {
      for (const it of items) {
        const res = db.query('UPDATE songs SET rhythm_json = ? WHERE audio_url = ? AND rhythm_json IS NULL').run(JSON.stringify(it.payload), it.audioUrl)
        console.log(`[local] ${it.audioUrl}: 更新 ${res.changes} 行`)
      }
    } finally { db.close() }
  }
}

if (doProd) {
  for (const it of items) {
    const sql = sqlFor(it.audioUrl, it.payload)
    const out = execFileSync('bun', ['--bun', 'adep', 'db', 'exec', '--sql', sql], { cwd: ROOT, encoding: 'utf8' })
    const tail = out.trim().split('\n').slice(-4).join(' | ')
    console.log(`[prod] ${it.audioUrl}: ${tail}`)
  }
}
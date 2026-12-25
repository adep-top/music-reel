// MP3 帧解析 / 音频魔数与时长校验单测（P2-66，不联网）。
// 运行：bun run verify:mp3-duration
//   - 离线合成帧断言：不依赖本机文件，CI 可跑；
//   - 真实桥接产物基线：/tmp/suno-real.mp3 / suno60.mp3 / suno120.mp3，存在时断言误差 ≤0.05s，缺失则跳过（不判红）。
import { readFileSync, existsSync } from 'node:fs'
import {
  parseMp3Duration,
  detectAudioMagic,
  validateAudioBuffer,
} from '../../functions/_shared/mp3Audio.ts'
import {
  resolveMusicDurationLimits,
  clampProviderSeconds,
  resolveAiMusicCost,
} from '../../functions/_shared/aiConfig.ts'

let fails = 0
let skipped = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}
function skip(msg) { skipped++; console.log('  · 跳过', msg) }

// MPEG1 Layer III 128kbps 44.1kHz 合成帧：帧长 417 字节，每帧 1152 采样。
const FRAME_LEN = 417
function buildSyntheticMp3(nFrames) {
  const out = new Uint8Array(nFrames * FRAME_LEN)
  for (let f = 0; f < nFrames; f++) {
    const o = f * FRAME_LEN
    out[o] = 0xff; out[o + 1] = 0xfb; out[o + 2] = 0x90; out[o + 3] = 0x00
  }
  return out
}

console.log('\n== 1. 离线合成帧：逐帧累加口径 ==')
{
  const n = 500
  const buf = buildSyntheticMp3(n)
  const parsed = parseMp3Duration(buf)
  const expect = (n * 1152) / 44100
  ok(parsed !== null && parsed.frames === n, `合成 ${n} 帧全部识别（frames=${parsed?.frames}）`)
  ok(parsed !== null && Math.abs(parsed.durationSec - expect) <= 0.01, `时长 ${parsed?.durationSec.toFixed(4)}s ≈ 期望 ${expect.toFixed(4)}s`)
  ok(detectAudioMagic(buf) === 'mp3', '合成帧魔数识别为 mp3')
}

console.log('\n== 2. 校验：content-type / 魔数 / 空体 ==')
{
  const mp3 = buildSyntheticMp3(10)
  const good = validateAudioBuffer('audio/mpeg', mp3)
  ok(good.ok === true && good.durationSec !== null, '合法 MP3 通过校验并给出实测时长')

  const html = new TextEncoder().encode('<html><body>error</body></html>')
  const htmlBad = validateAudioBuffer('text/html', html)
  ok(htmlBad.ok === false && /content-type/.test(htmlBad.reason), 'text/html 直接判非音频（content-type 闸）')

  const meta = new TextEncoder().encode(JSON.stringify({ id: 'x', status: 'completed', seconds: '30' }))
  const jsonBad = validateAudioBuffer('application/json', meta)
  ok(jsonBad.ok === false && /content-type/.test(jsonBad.reason), '275B JSON 元数据判非音频')

  const empty = validateAudioBuffer('audio/mpeg', new Uint8Array(0))
  ok(empty.ok === false && /空/.test(empty.reason), '空体判失败并给可读归因')

  const disguised = validateAudioBuffer('audio/mpeg', html)
  ok(disguised.ok === false && /魔数/.test(disguised.reason), 'content-type 是 audio/* 但魔数不对 → 判失败')
}

console.log('\n== 3. 真实桥接产物基线（误差 ≤0.05s） ==')
{
  const cases = [
    ['/tmp/suno-real.mp3', 6.791837],
    ['/tmp/suno60.mp3', 4.748481],
    ['/tmp/suno120.mp3', 45.871020],
  ]
  for (const [file, expect] of cases) {
    if (!existsSync(file)) { skip(`${file} 不存在（真机夹具缺失）`); continue }
    const buf = new Uint8Array(readFileSync(file))
    const parsed = parseMp3Duration(buf)
    const diff = parsed ? Math.abs(parsed.durationSec - expect) : Infinity
    ok(parsed !== null && diff <= 0.05, `${file} 实测 ${parsed?.durationSec.toFixed(4)}s ≈ ${expect}s（差 ${diff.toFixed(4)}s）`)
  }
}

console.log('\n== 3b. WAV 实测时长 / OGG·FLAC fail-closed ==')
{
  const wavCases = [
    ['/tmp/suno-wav1.wav', 1.0],
    ['/tmp/suno-wav45.wav', 45.0],
  ]
  for (const [file, expect] of wavCases) {
    if (!existsSync(file)) { skip(`${file} 不存在（WAV 夹具缺失）`); continue }
    const buf = new Uint8Array(readFileSync(file))
    const v = validateAudioBuffer('audio/wav', buf)
    const diff = v.ok ? Math.abs(v.durationSec - expect) : Infinity
    ok(v.ok === true && v.durationSec !== null && diff <= 0.05, `${file} WAV 实测 ${v.ok ? v.durationSec.toFixed(3) : '-'}s ≈ ${expect}s（差 ${diff.toFixed(3)}s）`)
  }

  const ogg = new Uint8Array(275)
  ogg.set([0x4f, 0x67, 0x67, 0x53], 0) // OggS
  const oggBad = validateAudioBuffer('audio/ogg', ogg)
  ok(oggBad.ok === false && /OGG/.test(oggBad.reason), 'OGG fail-closed，不给实测时长放行')

  const flac = new Uint8Array(275)
  flac.set([0x66, 0x4c, 0x61, 0x43], 0) // fLaC
  const flacBad = validateAudioBuffer('audio/flac', flac)
  ok(flacBad.ok === false && /FLAC/.test(flacBad.reason), 'FLAC fail-closed，不给实测时长放行')
}

console.log('\n== 4. 时长门槛纯函数 ==')
{
  const def = resolveMusicDurationLimits(undefined)
  ok(def.minSec === 30 && def.maxSec === 180, '缺省下限 30s / 上限 180s')
  const ov = resolveMusicDurationLimits({ AI_MUSIC_MIN_SECONDS: '15', AI_MUSIC_MAX_SECONDS: '240' })
  ok(ov.minSec === 15 && ov.maxSec === 240, 'env 覆盖上下限')
  const bad = resolveMusicDurationLimits({ AI_MUSIC_MIN_SECONDS: 'abc', AI_MUSIC_MAX_SECONDS: '-5' })
  ok(bad.minSec === 30 && bad.maxSec === 180, '非法 env 回落默认值')

  ok(clampProviderSeconds(60) === 60, '正常时长原样夹取')
  ok(clampProviderSeconds(999) === 120, '超出 provider 上限夹到 120')
  ok(clampProviderSeconds(2) === 5, '低于 provider 下限夹到 5')
  ok(clampProviderSeconds(undefined) === undefined && clampProviderSeconds('x') === undefined, '未传 / 非数字 → undefined')

  ok(resolveAiMusicCost(undefined) === 10, '积分缺省 10 分/首')
}

if (fails) {
  console.error(`\n✗ verify:mp3-duration 失败 ${fails} 项`)
  process.exit(1)
}
console.log(`\n✓ verify:mp3-duration 全部通过（跳过 ${skipped} 项）`)

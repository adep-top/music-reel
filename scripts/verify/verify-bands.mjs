// M2 声部分球门禁：analyzeBands 确定性 / 100% 覆盖 / 一音一球 / 平滑压抖动 / 旋律判定 / 退化路径。
// 纯 JS 合成夹具（正弦脉冲 + 指数衰减），不依赖 ffmpeg 与网络。
import { analyzeBands, BANDS_VERSION, BAND_DEFS, compactBandsResult, matchesBandCache } from '../../web/src/render/analyzeBands.js'

const SR = 44100
const DUR = 12
const N = SR * DUR

let failed = 0
let ok = 0
const chk = (name, cond, detail = '') => {
  if (cond) { ok++; console.log(`  ✓ ${name}${detail ? `  ${detail}` : ''}`) }
  else { failed++; console.log(`  ✗ ${name}${detail ? `  ${detail}` : ''}`) }
}

// 合成一个脉冲：30ms 攻击 + 指数衰减
function pulse(signal, t, freq, amp, decaySec = 0.15, durSec = 0.5) {
  const start = Math.floor(t * SR)
  const attack = Math.floor(0.03 * SR)
  const end = Math.min(signal.length, start + Math.floor(durSec * SR))
  for (let i = start; i < end; i++) {
    const x = i - start
    const env = x < attack ? x / attack : Math.exp(-(x - attack) / (decaySec * SR))
    signal[i] += amp * env * Math.sin(2 * Math.PI * freq * (i / SR))
  }
}

function synth(events) {
  const sig = new Float32Array(N)
  for (const e of events) pulse(sig, e.t, e.freq, e.amp)
  return sig
}

const bandOfFreq = (f) => BAND_DEFS.find((b) => f >= b.lo && f < b.hi)?.id ?? null

// 夹具 A：低音 100Hz 与高音 3000Hz 按 4 音短语交替，每段末尾带 1 个真实声部抖动音
const A = []
const AExpected = []
for (let i = 0; i < 24; i++) {
  const t = 0.5 + i * 0.5
  const high = Math.floor(i / 4) % 2 === 1
  const jitter = i % 4 === 3 && !high
  const f = high || jitter ? 3000 : 100
  A.push({ t, freq: f, amp: f === 3000 ? 0.6 : 0.8 })
  AExpected.push(bandOfFreq(f))
}

// 夹具 B：只低音 100Hz 单声部
const B = []
for (let i = 0; i < 18; i++) B.push({ t: 0.6 + i * 0.6, freq: 100, amp: 0.8 })

// 夹具 C：低音 100 / 和声 400 / 泛音 3000 三声部，按 4 音乐句轮替
// （7 音滑动众数按设计口径会抹平逐音轮替，故用乐句级夹具验三声部归属）
const C = []
const CExpected = []
const CFreqs = [100, 400, 3000]
for (let p = 0; p < 6; p++) {
  const f = CFreqs[p % 3]
  for (let j = 0; j < 4; j++) {
    C.push({ t: 0.5 + (p * 4 + j) * 0.5, freq: f, amp: 0.7 })
    CExpected.push(bandOfFreq(f))
  }
}

const t0 = Date.now()

const resA = analyzeBands(synth(A), SR, { onsets: A.map((e) => e.t) })
const resB = analyzeBands(synth(B), SR, { onsets: B.map((e) => ({ t: e.t, v: 0.6 })) })
const resC = analyzeBands(synth(C), SR, { onsets: C.map((e) => e.t) })

function assertShape(res, onsets, label) {
  chk(`${label}：assign 与起音等长（100% 覆盖）`, res.assign.length === onsets.length, `assign=${res.assign.length} onsets=${onsets.length}`)
  chk(`${label}：每个起音只归一条合法带（一音一球）`, res.assign.every((b) => Number.isInteger(b) && b >= 0 && b < BAND_DEFS.length), `[...${res.assign.slice(0, 8).join(',')}]`)
  const flat = JSON.stringify(res)
  chk(`${label}：结果无 NaN/undefined/Infinity`, !/NaN|undefined|Infinity/.test(flat), '')
  chk(`${label}：version 为 BANDS_VERSION`, res.version === BANDS_VERSION, `v=${res.version}`)
}

assertShape(resA, A, 'A 高低音交替')
assertShape(resB, B, 'B 单低音')
assertShape(resC, C, 'C 三声部')

// 夹具 A：归属匹配率 ≥80%
const matchA = resA.assign.filter((b, i) => b === AExpected[i]).length
const matchARate = matchA / AExpected.length
chk('A：住音归属与预期带匹配率 ≥80%', matchARate >= 0.8, `匹配 ${matchA}/${AExpected.length}（${(matchARate * 100).toFixed(1)}%）`)
chk('A：平滑后换手率 ≤0.30', resA.flipRate <= 0.30, `flipRate=${resA.flipRate.toFixed(3)}`)
chk('A：平滑后换手率 < 平滑前', resA.flipRate < resA.flipRateRaw, `flipRateRaw=${resA.flipRateRaw.toFixed(3)} → flipRate=${resA.flipRate.toFixed(3)}`)

// 夹具 B：单声部
chk('B：单声部 active 长度为 1', resB.active.length === 1, `active=[${resB.active.join(',')}]`)
chk('B：单声部旋律球为低音带 0', resB.melodyBand === 0, `melodyBand=${resB.melodyBand}`)

// 夹具 C：三声部活跃 ≥2，旋律球落在平均 z 最高的带上
chk('C：三声部 active ≥2', resC.active.length >= 2, `active=[${resC.active.join(',')}]`)
const meanZByBand = resC.bands.map((b) => b.meanZ)
const expectedMelody = resC.active.slice().sort((x, y) => meanZByBand[y] - meanZByBand[x])[0]
chk('C：melodyBand 落在活跃声部平均 z 最高的带', resC.melodyBand === expectedMelody, `melodyBand=${resC.melodyBand} expected=${expectedMelody} meanZ=[${meanZByBand.map((z) => z.toFixed(2)).join(',')}]`)
// 平滑前归属（zΔ argmax）应 ≥80%；7 音滑动众数会轻度抹平乐句边界，平滑后 ≥70%（设计 §4.5 已知取舍）
const matchCRaw = resC.rawAssign.filter((b, i) => b === CExpected[i]).length
const matchC = resC.assign.filter((b, i) => b === CExpected[i]).length
chk('C：三声部平滑前归属匹配率 ≥80%', matchCRaw / CExpected.length >= 0.8, `匹配 ${matchCRaw}/${CExpected.length}（${(matchCRaw / CExpected.length * 100).toFixed(1)}%）`)
chk('C：三声部平滑后归属匹配率 ≥70%（边界被 7 音众数抹平）', matchC / CExpected.length >= 0.7, `匹配 ${matchC}/${CExpected.length}（${(matchC / CExpected.length * 100).toFixed(1)}%）`)
chk('C：平滑压低换手率', resC.flipRate < resC.flipRateRaw, `flipRateRaw=${resC.flipRateRaw.toFixed(3)} → flipRate=${resC.flipRate.toFixed(3)}`)

// 退化路径：mono=null 不抛错
let degraded = null
try {
  degraded = analyzeBands(null, SR, { onsets: [0.5, 1.0, 1.5] })
  chk('退化：mono=null 不抛异常', true, '')
} catch (e) {
  chk('退化：mono=null 不抛异常', false, String(e))
}
if (degraded) {
  chk('退化：degraded===true', degraded.degraded === true, '')
  chk('退化：assign 全 0 且等长', degraded.assign.length === 3 && degraded.assign.every((b) => b === 0), `[${degraded.assign.join(',')}]`)
  chk('退化：active=[0]、melodyBand=null', degraded.active.length === 1 && degraded.active[0] === 0 && degraded.melodyBand === null, `active=[${degraded.active}] melody=${degraded.melodyBand}`)
}

// 退化路径：onsets 为空
const resEmpty = analyzeBands(synth(A), SR, { onsets: [] })
chk('退化：无起音 degraded===true 且不抛错', resEmpty.degraded === true && resEmpty.assign.length === 0, '')

// 异常曲目夹具（P1 / M5）：静音 / 极短 / 高噪声 —— 不抛异常、100% 覆盖、合法归属、无 NaN/Infinity
{
  // 静音 3s：全零信号 + 4 个起音，走正常路径（不崩、归属与覆盖仍成立）
  const sil = new Float32Array(SR * 3)
  const silOnsets = [0.5, 1.0, 1.5, 2.0]
  let resSil = null
  try { resSil = analyzeBands(sil, SR, { onsets: silOnsets }) } catch (e) { chk('静音：不抛异常', false, String(e)) }
  if (resSil) {
    assertShape(resSil, silOnsets, '静音')
    chk('静音：active 非空且只含合法带', resSil.active.length >= 1 && resSil.active.every((b) => Number.isInteger(b) && b >= 0 && b < BAND_DEFS.length), `active=[${resSil.active.join(',')}]`)
  }
  // 极短 0.05s（< STFT 帧长 2048 采样）：走退化路径，单带不崩
  const tiny = new Float32Array(Math.round(SR * 0.05))
  const tinyOnsets = [0.01]
  const rTiny = analyzeBands(tiny, SR, { onsets: tinyOnsets })
  assertShape(rTiny, tinyOnsets, '极短 0.05s')
  chk('极短 0.05s：退化为单带不崩', rTiny.degraded === true && rTiny.active.length === 1 && rTiny.active[0] === 0, `active=[${rTiny.active.join(',')}]`)
  // 极短 0.25s（≥ 帧长、帧数 < 2 或极少帧）：不抛错，归属覆盖仍 100%
  const shortSig = new Float32Array(Math.round(SR * 0.25))
  pulse(shortSig, 0.02, 300, 0.6, 0.08, 0.2)
  const shortOnsets = [0.02, 0.15]
  const rShort = analyzeBands(shortSig, SR, { onsets: shortOnsets })
  assertShape(rShort, shortOnsets, '极短 0.25s')
  // 高噪声 4s 白噪声 ±0.8（固定种子，确定性）：归属覆盖、合法带、两次一致
  let seed = 12345
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 }
  const noiseSig = new Float32Array(SR * 4)
  for (let i = 0; i < noiseSig.length; i++) noiseSig[i] = rnd() * 1.6 - 0.8
  const noiseOnsets = Array.from({ length: 16 }, (_, i) => 0.2 + i * 0.24)
  const rNoise = analyzeBands(noiseSig, SR, { onsets: noiseOnsets })
  assertShape(rNoise, noiseOnsets, '高噪声')
  chk('高噪声：active 非空且只含合法带', rNoise.active.length >= 1 && rNoise.active.every((b) => Number.isInteger(b) && b >= 0 && b < BAND_DEFS.length), `active=[${rNoise.active.join(',')}]`)
  const rNoise2 = analyzeBands(noiseSig, SR, { onsets: noiseOnsets })
  const { ms: _nms1, ...detN1 } = rNoise
  const { ms: _nms2, ...detN2 } = rNoise2
  chk('高噪声：同一输入两次输出完全一致（确定性）', JSON.stringify(detN1) === JSON.stringify(detN2))
}

// 确定性：同一输入两次输出逐字节一致（ms 是耗时诊断字段，不参与判定）
const resA2 = analyzeBands(synth(A), SR, { onsets: A.map((e) => e.t) })
const { ms: _ms1, ...detA } = resA
const { ms: _ms2, ...detA2 } = resA2
chk('确定性：同一输入两次输出完全一致（剔除诊断 ms）', JSON.stringify(detA) === JSON.stringify(detA2), '')

// 诊断字段：ms 必须有限且不参与判定（这里只校验存在且为有限数）
chk('诊断：ms 为有限数', Number.isFinite(resA.ms) && resA.ms >= 0, `ms=${resA.ms.toFixed(2)}ms`)

// 归属只能复用在原始拍点上下标一一对应的曲目。
{
  const times = A.map(e => Math.round(e.t * 1000))
  const saved = compactBandsResult(resA, times)
  chk('声部缓存序列化往返可用', matchesBandCache(JSON.parse(JSON.stringify(saved)), times))
  chk('等长换拍拒用旧归属', !matchesBandCache(saved, times.map(t => t + 1)))
  chk('版本不符、非法带、缺摘要、缺归属、退化都要重算',
    [{ version: BANDS_VERSION - 1 }, { active: [9] }, { beatKey: null }, { assign: [] }, { degraded: true }]
      .every(patch => !matchesBandCache({ ...saved, ...patch }, times)))
}

// 关键实测数字汇总
const tally = (res) => {
  const c = BAND_DEFS.map(() => 0)
  for (const b of res.assign) c[b]++
  return c
}
console.log('\n关键实测数字：')
console.log(`  A 各带归属数 [低音,和声,旋律,泛音] = [${tally(resA).join(',')}]  active=[${resA.active.join(',')}]  melodyBand=${resA.melodyBand}  flipRateRaw=${resA.flipRateRaw.toFixed(3)} → flipRate=${resA.flipRate.toFixed(3)}`)
console.log(`  B 各带归属数 [${tally(resB).join(',')}]  active=[${resB.active.join(',')}]  melodyBand=${resB.melodyBand}`)
console.log(`  C 各带归属数 [${tally(resC).join(',')}]  active=[${resC.active.join(',')}]  melodyBand=${resC.melodyBand}  flipRateRaw=${resC.flipRateRaw.toFixed(3)} → flipRate=${resC.flipRate.toFixed(3)}`)

const elapsed = Date.now() - t0
console.log(`\n  ${ok}/${ok + failed} 项通过（耗时 ${elapsed}ms）`)
if (failed) {
  console.error(`\n✗ 验收失败：${failed} 项未通过`)
  process.exit(1)
}
console.log('\n✓ 验收通过')

// P1-4 节拍分析验收夹具（确定性合成 PCM，22.05kHz 单声道；不依赖外部音频文件）
// 覆盖：慢快慢钢琴、人声清唱、鼓点+钢琴、纯低鼓、稳态低频铺底+高频起音（多频段补漏）、无明显节拍氛围曲。
export const RHYTHM_FIXTURE_SR = 22050

function make(sec, fn) {
  const sr = RHYTHM_FIXTURE_SR
  const n = Math.floor(sec * sr)
  const a = new Float32Array(n)
  fn(a, sr)
  return a
}

/** 底鼓：120→50Hz 下滑正弦，指数衰减 160ms */
export function addKick(a, sr, t, amp = 0.9) {
  const o = Math.floor(t * sr), len = Math.floor(0.16 * sr)
  for (let i = 0; i < len && o + i < a.length; i++) {
    const tt = i / sr
    a[o + i] += amp * Math.exp(-tt * 22) * Math.sin(2 * Math.PI * (120 - 70 * tt / 0.16) * tt)
  }
}

/** 钢琴：指数衰减 + 2/3 次泛音，起音 2.5ms */
export function addPiano(a, sr, t, f0, amp = 0.5, dur = 0.5) {
  const o = Math.floor(t * sr), len = Math.floor(dur * sr)
  for (let i = 0; i < len && o + i < a.length; i++) {
    const tt = i / sr
    const env = Math.exp(-tt * 6) * (1 - Math.exp(-tt * 400))
    a[o + i] += amp * env * (Math.sin(2 * Math.PI * f0 * tt) + 0.4 * Math.sin(2 * Math.PI * 2 * f0 * tt) + 0.18 * Math.sin(2 * Math.PI * 3 * f0 * tt))
  }
}

/** 人声清唱单字：元音谐波列 + 快速起音/收音包络，260ms */
export function addVoice(a, sr, t, f0, dur = 0.26, amp = 0.5) {
  const o = Math.floor(t * sr), len = Math.floor(dur * sr)
  for (let i = 0; i < len && o + i < a.length; i++) {
    const tt = i / sr
    const env = Math.min(1, tt / 0.03) * Math.min(1, (dur - tt) / 0.04) * Math.exp(-tt * 2)
    const ph = 2 * Math.PI * f0 * tt
    a[o + i] += amp * env * (Math.sin(ph) * 0.6 + Math.sin(2 * ph) * 0.35 + Math.sin(3 * ph) * 0.25 + Math.sin(5 * ph) * 0.18 + Math.sin(8 * ph) * 0.1)
  }
}

/** 高频起音：4kHz 指数衰减短脉冲（齿音/起音瞬态） */
export function addHighPing(a, sr, t, amp = 0.03, dur = 0.045) {
  const o = Math.floor(t * sr), len = Math.floor(dur * sr)
  for (let i = 0; i < len && o + i < a.length; i++) {
    const tt = i / sr
    a[o + i] += amp * Math.exp(-tt * 90) * Math.sin(2 * Math.PI * 4000 * tt)
  }
}

/**
 * 生成全部夹具：{ name, sig, expect, note }
 * expect: { minBeats, maxBeats, fast?: 'some'|'none', fallbackEmpty?: true }
 */
export function buildRhythmFixtures() {
  const sr = RHYTHM_FIXTURE_SR
  const out = []

  // 1) 慢快慢钢琴：0–4s 每 0.8s（5 拍）→ 4–8s 每 0.3s（12 拍）→ 8–12s 每 0.8s（4 拍）
  const piano = make(12, (a, s) => {
    let t = 0.5
    for (let i = 0; i < 5; i++) { addPiano(a, s, t, 330 + 40 * (i % 5)); t += 0.8 }
    t = 4.5
    for (let i = 0; i < 12; i++) { addPiano(a, s, t, 440 + 60 * (i % 5)); t += 0.3 }
    t = 8.5
    for (let i = 0; i < 4; i++) { addPiano(a, s, t, 262); t += 0.8 }
  })
  out.push({ name: '慢快慢钢琴（5+12+4 个起音）', sig: piano, expect: { minBeats: 18, maxBeats: 24, fast: 'some' } })

  // 2) 人声清唱：每 0.7s 一个字，共 10 字
  const vocal = make(8, (a, s) => {
    let t = 0.5
    for (let i = 0; i < 10; i++) { addVoice(a, s, t, 220 + 30 * (i % 4)); t += 0.7 }
  })
  out.push({ name: '人声清唱（10 字，0.7s/字）', sig: vocal, expect: { minBeats: 8, maxBeats: 12, fast: 'none' } })

  // 3) 鼓点+钢琴：每 0.7s 一组（底鼓 + 120ms 后钢琴）
  const mix = make(8, (a, s) => {
    for (let i = 0; i < 8; i++) { addKick(a, s, 0.5 + i * 0.7); addPiano(a, s, 0.62 + i * 0.7, 440) }
  })
  out.push({ name: '鼓点+钢琴混合（8 组）', sig: mix, expect: { minBeats: 8, maxBeats: 16 } })

  // 4) 纯低鼓：每 0.92s 一记底鼓，共 8 记
  const kick = make(8, (a, s) => {
    for (let i = 0; i < 8; i++) addKick(a, s, 0.5 + i * 0.92)
  })
  out.push({ name: '纯低鼓（8 记，0.92s/记）', sig: kick, expect: { minBeats: 7, maxBeats: 9, fast: 'none' } })

  // 5) 稳态低频铺底 + 高频起音（全频带被铺底掩盖，需多频段补漏）：5 个 4kHz 起音，间隔 1.1s
  const hi = make(7, (a, s) => {
    for (let i = 0; i < a.length; i++) { const t = i / s; a[i] = 0.45 * Math.sin(2 * Math.PI * 110 * t) }
    for (let i = 0; i < 5; i++) addHighPing(a, s, 0.8 + i * 1.1, 0.03)
  })
  out.push({ name: '稳态低频铺底 + 高频起音（多频段补漏）', sig: hi, expect: { minBeats: 4, maxBeats: 7 } })

  // 6) 无明显节拍氛围曲：平稳和弦长音（无起音）
  const ambient = make(10, (a, s) => {
    for (let i = 0; i < a.length; i++) {
      const t = i / s
      a[i] = 0.25 * Math.sin(2 * Math.PI * 220 * t) + 0.15 * Math.sin(2 * Math.PI * 330 * t) + 0.1 * Math.sin(2 * Math.PI * 440 * t) + 0.03 * Math.sin(2 * Math.PI * 3000 * t)
    }
  })
  out.push({ name: '无明显节拍氛围曲（平稳和弦）', sig: ambient, expect: { maxBeats: 2, fallbackEmpty: true } })

  return out
}

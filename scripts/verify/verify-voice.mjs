// T4/T7 单字念白偏好单测（纯函数，不联网）：多音字纠正解析、TTS 用字映射、音量/开关归一化。
// 运行：bun run verify:voice
import { parseVoiceOverrides, ttsCharFor, normalizeVoicePrefs, firstChar } from '../../web/src/render/voice.js'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

console.log('\n== T4/T7 单字念白偏好 ==')
{
  const m = parseVoiceOverrides('长=常 重=众，行=形；了=勒 长=常')
  ok(m['长'] === '常' && m['重'] === '众' && m['行'] === '形' && m['了'] === '勒', '解析「原字=同音字」多种分隔符')
  ok(parseVoiceOverrides('长=长').长 === undefined, '同字映射被忽略')
  ok(Object.keys(parseVoiceOverrides('随便写')).length === 0 && Object.keys(parseVoiceOverrides('')).length === 0, '无等号/空串返回空映射')
  const obj = parseVoiceOverrides({ '关': '官', '长夜': '常' })
  ok(obj['关'] === '官' && obj['长'] === '常', '对象形式按首字归一')
  ok(ttsCharFor('长夜', m) === '常' && ttsCharFor('夜色', m) === '夜', '拿不准的字回退原字')
  ok(ttsCharFor('长夜', '长=常') === '常', '字符串纠正表也可直接传')
  ok(ttsCharFor('长夜', null) === '长' && firstChar(' 长夜') === '长', '无纠正/空白输入取首字')
}
{
  const d = normalizeVoicePrefs(undefined)
  ok(d.enabled === true && d.gain === 0.8 && Object.keys(d.overrides).length === 0, '旧作品缺省：开启 / 0.8 / 无纠正')
  const off = normalizeVoicePrefs({ enabled: false, gain: 99, overrides: '行=形' })
  ok(off.enabled === false && off.gain === 1.5 && off.overrides['行'] === '形', '关闭开关保留、音量封顶 1.5、映射生效')
  const neg = normalizeVoicePrefs({ gain: -3 })
  ok(neg.gain === 0, '负音量夹到 0')
  const bad = normalizeVoicePrefs({ gain: 'abc' })
  ok(bad.gain === 0.8, '非法音量回退 0.8')
}

if (fails) { console.error(`\nT4/T7 念白偏好单测失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ T4/T7 单字念白偏好单测通过')

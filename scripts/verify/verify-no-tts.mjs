// v3.18 回归：单字念白（TTS 朗读歌词）已整体移除，成片只保留「歌曲原声 + 瓷片叮当」。
// 静态源码检查，不依赖浏览器 / 网络。
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
let pass = 0, fail = 0
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg) }
  else { fail++; console.log('  ✗ ' + msg) }
}
function read(rel) { return readFileSync(join(ROOT, rel), 'utf8') }

console.log('\n== 无 TTS 念白回归（v3.18） ==')
ok(!existsSync(join(ROOT, 'web/src/render/voice.js')), 'web/src/render/voice.js 已删除')
ok(!existsSync(join(ROOT, 'functions/tts.ts')), 'functions/tts.ts 已删除')
ok(!existsSync(join(ROOT, 'scripts/verify/verify-tts.mjs')) && !existsSync(join(ROOT, 'scripts/verify/verify-voice.mjs')), '旧 verify-tts / verify-voice 已删除')

const editor = read('web/src/pages/Editor.vue')
const exporter = read('web/src/render/exporter.js')
const demo = read('web/src/demo.js')
const home = read('web/src/pages/Home.vue')
const vite = read('vite.config.js')
const ttsPatterns = [/render\/voice\.js/, /\bplayVoice\b/, /\bpreloadVoices\b/, /\bnormalizeVoicePrefs\b/, /\bttsCharFor\b/, /\bscheduleVoice\b/, /\bconfig\.voice\b/, /bindVoice/]
for (const [name, src] of [['Editor.vue', editor.replace(/\/\/.*$/gm, '').replace('delete config.voice', '')], ['exporter.js', exporter]]) {
  ok(ttsPatterns.every((re) => !re.test(src)), `${name} 不再引用念白模块 / config.voice / voice 函数`)
}
ok(!/VoiceBytes|decodeVoice|voiceBufs|scheduleVoice\(/.test(exporter), 'exporter.js 离线混音不再解码/排程单字念白（仅保留叮当声）')
ok(/scheduleChime\(/.test(exporter), 'exporter.js 仍保留瓷片叮当声混音')
ok(/delete config\.voice/.test(editor), 'Editor.vue 打开旧作品时清理残留 config.voice')
ok(!/单字念白|念一个字|TTS 朗读歌词.*开关/.test(home), 'Home.vue 不再宣传单字念白')
ok(/纯音乐也能一键成片|原声 \+ 瓷片叮当/.test(home), 'Home.vue 已替换为纯音乐 / 原声 + 叮当卖点')
ok(!/baidutts|dictvoice/.test(vite), 'vite.config.js 已移除 /baidutts、/dictvoice 念白代理')
ok(!/voice\s*:/.test(demo), 'demo.js 默认配置不再包含 voice 字段')

// 源码整体不应再有 /api/tts 请求或 TTS 念白引导
const lock = read('web/src/render/exporter.js') + editor + read('web/src/render/pluck.js')
ok(!/\/api\/tts/.test(lock), '前端源码不再请求 /api/tts')
const pkg = read('package.json')
ok(!/"verify:tts"|"verify:voice"/.test(pkg) && /"verify:no-tts"/.test(pkg), 'package.json 移除 verify:tts / verify:voice，新增 verify:no-tts')

console.log(`\n${fail ? '✗' : '✓'} 无 TTS 念白回归：${pass} 通过 / ${fail} 失败`)
if (fail) process.exit(1)

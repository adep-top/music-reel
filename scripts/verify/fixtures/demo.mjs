// 验收基线 fixture：样板作品 id_demo_frost（30s / 1080×1920 / 36 字 / pink）
// 节拍表来自真实音频分析结果（public/assets/audio/piano-slow-fast.m4a），不要手工改数字；
// 若音频或 analyzeRhythm 算法变化，需重新分析并在文档 §6 更新基线。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const rhythmPath = fileURLToPath(new URL('./demo-rhythm.json', import.meta.url))

export const DEMO_RHYTHM = JSON.parse(readFileSync(rhythmPath, 'utf8'))

export const DEMO_LINES = [
  { startMs: 400, text: '月光落在旧窗台' },
  { startMs: 6000, text: '风把思念轻轻吹来' },
  { startMs: 13200, text: '夜色慢慢白' },
  { startMs: 17600, text: '雨滴敲醒沉睡的街' },
  { startMs: 22800, text: '月光还是那么温柔' },
]

export const DEMO_TOTAL_MS = 30000
export const DEMO_BALL_SIZE = 160
export const DEMO_GRAVITY = 680
export const DEMO_PHYSICS = { gravity: DEMO_GRAVITY, restitution: 0.56, springHz: 1.5, springZeta: 0.1 }

/** 歌词总字数（与 buildRunNodes 一致：去掉空白后逐 code point 计数） */
export function countChars(lines) {
  return lines.reduce((a, l) => a + Array.from(String(l.text || '').replace(/\s/g, '')).length, 0)
}
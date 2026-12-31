// E-20 导出前预估：只用本设备真实导出样本，不足时显式「暂无法估算」。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  estimateExport,
  readExportEstimates,
  recordExportEstimate,
} from '../../web/src/render/exportEstimate.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

function storage(initial = []) {
  let value = JSON.stringify(initial)
  return {
    getItem: key => (key === 'mr-export-estimate:v1' ? value : null),
    setItem: (key, next) => {
      if (key === 'mr-export-estimate:v1') value = next
    },
    get length() {
      return JSON.parse(value).length
    },
  }
}

const valid = overrides => ({
  at: 1000,
  ext: 'mp4',
  pipeline: 'webcodecs',
  highQuality: false,
  width: 1080,
  height: 1920,
  durationMs: 30000,
  bytes: 30 * 1024 * 1024,
  encodeMs: 20000,
  ...overrides,
})

console.log('\n== 1. 真实样本清洗 ==')
{
  const store = storage([valid(), valid({ ...valid(), bytes: Number.NaN, encodeMs: undefined })])
  const rows = readExportEstimates(store)
  ok(rows.length === 1, 'NaN / undefined 字段清洗后按非法样本剔除')
  ok(recordExportEstimate({ at: Date.now(), ext: 'mp4', pipeline: 'webcodecs', durationMs: 30000, bytes: Number.NaN, encodeMs: 20000 }, store) === false, '非法体积样本不落库')
  ok(recordExportEstimate(valid({ durationMs: 3000 }), store) === false, '过短样本不落库')
  ok(recordExportEstimate(valid({ width: 0, height: 0 }), store) === false, '非法分辨率样本不落库')
}

console.log('\n== 2. 样本不足不编造 ==')
{
  const rows = [valid(), valid({ at: 2000 }), valid({ at: 3000 })]
  ok(estimateExport({ durationMs: 30000, ext: 'mp4', pipeline: 'webcodecs', highQuality: false, samples: rows.slice(0, 2) }) === null, '少于 3 个样本返回 null')
  const result = estimateExport({ durationMs: 30000, ext: 'mp4', pipeline: 'webcodecs', highQuality: false, samples: rows })
  ok(result?.samples === 3, '满 3 个真实样本可估算')
  ok(result?.sizeBytes === 30 * 1024 * 1024, '体积按真实字节率中位估算')
  ok(result?.timeMs === 20000, '耗时按真实编码耗时率中位估算')
  ok(JSON.stringify(result?.sizeRange) === JSON.stringify([30 * 1024 * 1024, 30 * 1024 * 1024]), '体积区间不出现虚构值')
  ok(JSON.stringify(result?.timeRange) === JSON.stringify([20000, 20000]), '耗时区间不出现虚构值')
}

console.log('\n== 3. 同档隔离与中位估算 ==')
{
  const samples = [
    valid({ at: 1000, durationMs: 10000, bytes: 10 * 1024 * 1024, encodeMs: 5000 }),
    valid({ at: 2000, durationMs: 20000, bytes: 20 * 1024 * 1024, encodeMs: 20000 }),
    valid({ at: 3000, durationMs: 30000, bytes: 30 * 1024 * 1024, encodeMs: 30000 }),
    valid({ at: 4000, ext: 'webm' }),
    valid({ at: 5000, pipeline: 'recorder' }),
    valid({ at: 6000, highQuality: true }),
  ]
  const result = estimateExport({ durationMs: 45000, ext: 'mp4', pipeline: 'webcodecs', highQuality: false, samples })
  ok(result?.samples === 3, '不同格式 / 通道 / 画质不混入估算', `${result?.samples} samples`)
  ok(result?.sizeBytes === 45 * 1024 * 1024, '体积中位率匹配', `${result?.sizeBytes}`)
  ok(result?.timeMs === 45000, '耗时中位率匹配', `${result?.timeMs}`)
  ok(result?.sizeRange?.[0] === 45 * 1024 * 1024 && result?.sizeRange?.[1] === 45 * 1024 * 1024, '等率样本区间收敛')
  const varying = estimateExport({
    durationMs: 20000,
    ext: 'mp4',
    pipeline: 'webcodecs',
    highQuality: false,
    samples: [
      valid({ durationMs: 10000, bytes: 8 * 1024 * 1024, encodeMs: 9000 }),
      valid({ at: 2, durationMs: 20000, bytes: 20 * 1024 * 1024, encodeMs: 15000 }),
      valid({ at: 3, durationMs: 30000, bytes: 45 * 1024 * 1024, encodeMs: 36000 }),
    ],
  })
  ok(varying?.sizeRange?.[0] === 16 * 1024 * 1024 && varying?.sizeRange?.[1] === 30 * 1024 * 1024, '体积区间来自真实率上下限')
  ok(varying?.timeRange?.[0] === 15000 && varying?.timeRange?.[1] === 24000, '耗时区间来自真实率上下限')
}

console.log('\n== 4. UI / 导出链路集成 ==')
{
  const drop = read('../../web/src/pages/Drop.vue')
  ok(drop.includes("from '../render/exportEstimate.js'"), 'Drop 使用导出预估模块')
  ok(drop.includes('estimateExport({') && drop.includes('readExportEstimates()'), '展示前读取本设备真实样本')
  ok(drop.includes('recordExportEstimate({') && drop.includes('bytes: blob.size') && drop.includes('encodeMs: pipe.encodeMs'), '样本只来自成功导出的真实产物')
  ok(drop.includes('data-testid="export-estimate"'), '导出条可见预估文本')
  ok(drop.includes('暂无法估算'), '样本不足显式标记，不编造')
  ok(!/exportEstimateText[^}]*NaN|exportEstimateText[^}]*undefined/.test(drop), '预估文本无 NaN / undefined 来源')
  const all = read('../../scripts/verify/verify-all.mjs')
  ok(all.includes('scripts/verify/verify-estimate.mjs'), '验证已串入 verify:all')
  const pkg = JSON.parse(read('../../package.json'))
  ok(typeof pkg.scripts['verify:estimate'] === 'string', 'package.json 提供 verify:estimate')
}

if (fails) { console.error(`\n✗ verify:estimate 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:estimate 全部通过')

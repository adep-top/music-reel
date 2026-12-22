// P2-40 建台观测口径：把 stageMs 子段读数判成「真回归 / 环境抬升 / 正常 / 字段缺失」。
// 判据：多跑取中位 + 相对仓库内基线（drop-build-baseline.json）；levelBuild 变慢才算真回归，
// iframeBoot / glInit 抬升归环境（冷缓存 / headless GL 编译），不报警。单次跑偏不报警。
// 跨时段 buildMs/stageMs 绝对值不可比，可比口径只有 levelBuild.ms。
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
export const BASELINE = JSON.parse(readFileSync(join(ROOT, 'scripts/review/drop-build-baseline.json'), 'utf8'))

export function median(arr) {
  const xs = arr.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)
  if (!xs.length) return null
  const mid = Math.floor(xs.length / 2)
  return xs.length % 2 ? xs[mid] : Math.round(((xs[mid - 1] + xs[mid]) / 2) * 100) / 100
}

export function pickClass(beats) {
  const b = Number(beats) || 0
  return b <= 120 ? BASELINE.classes.short : BASELINE.classes.long
}

const SEGMENTS = BASELINE.segments

/**
 * @param {Array<{beats:number, stage:object|null}>} runs
 * @returns {{verdict:'ok'|'regression'|'environment'|'unknown', reason:string, line:string,
 *            sampleCount:number, class:string, medians:object, baseline:object}}
 */
export function classifyStage(runs) {
  const valid = (runs || []).filter((r) => r && r.stage && typeof r.stage === 'object')
  if (!valid.length) {
    return { verdict: 'unknown', reason: 'stage 字段缺失（旧引擎或埋点未生效），本轮不报警', line: 'stage 子段：缺失', sampleCount: 0, class: null, medians: {}, baseline: null }
  }
  const beats = valid[0].beats
  const cls = pickClass(beats)
  const medians = {}
  for (const seg of SEGMENTS) medians[seg] = median(valid.map((r) => r.stage[seg]))
  const lb = medians.levelBuild
  const lineParts = []
  let verdict = 'ok'

  if (lb == null) {
    verdict = 'unknown'
    lineParts.push('levelBuild 缺失，无法判定')
  } else if (lb > cls.levelBuildMedianMs * cls.regressionRatio) {
    verdict = 'regression'
    lineParts.push(`退化（levelBuild ×${(lb / cls.levelBuildMedianMs).toFixed(1)}，中位 ${lb}ms / 基线 ${cls.levelBuildMedianMs}ms）`)
  } else {
    const envHit = []
    if (medians.iframeBoot != null && medians.iframeBoot > cls.envBandMs.iframeBoot) envHit.push(`iframeBoot ${medians.iframeBoot}ms`)
    if (medians.glInit != null && medians.glInit > cls.envBandMs.glInit) envHit.push(`glInit ${medians.glInit}ms`)
    if (envHit.length) {
      verdict = 'environment'
      lineParts.push(`环境（${envHit.join('、')} 抬升，判定不报警）`)
    } else {
      lineParts.push(`正常（levelBuild 中位 ${lb}ms / 基线 ${cls.levelBuildMedianMs}ms）`)
    }
  }

  return {
    verdict,
    reason: lineParts.join('；'),
    line: `stage 子段：${lineParts.join('；')}`,
    sampleCount: valid.length,
    class: beats <= 120 ? 'short' : 'long',
    medians,
    baseline: { levelBuildMedianMs: cls.levelBuildMedianMs, regressionRatio: cls.regressionRatio, envBandMs: cls.envBandMs },
  }
}

/** 一行可直接阅读的判定（巡检输出用）。 */
export function formatVerdict(v) { return v?.line || 'stage 子段：未知' }

// 先「算」再「建」：用纯 JS 关卡模块（public/marble-drop/js/level.js，无 three / 无 WebGL）先把候选 seed 的
// 「片头镜头横向摆动」算出来，挑最小的一版，再建**唯一**的 3D 舞台。
//
// 为什么这么做：标题写在墙上、按预卷时刻的镜头位置定位，镜头一开场大幅右移会把标题推出画面，
// 所以必须挑 camShift 最小的 seed。旧做法是把每个候选 seed 都真建成 iframe 舞台（three + 字体 + 贴纸全下
// 一遍）再销毁，线上冷启动 3 版串行要 16s；而 camShift 只是 level.camAt 的差值，纯数学，不需要 GPU。
// 现在候选可以放宽到 5 版（比原来 3 版挑得更细），但只真建 1 版。

import { LEVEL_BY_MODE, normalizeRenderMode } from './renderMode.js'

// 按模式分别缓存：经典引擎（LEVEL_VERSION=2）与多球引擎（LEVEL_VERSION=11）不能混用。
const modP = new Map()

// 让出一次真实绘制：rAF 对齐帧边界 + 50ms 超时兜底（页面不可见 rAF 不回调时回落，绝不挂住）；
// Node 无 rAF 走 setTimeout。不改变任何选版输入。
const yieldTask = () => new Promise((resolve) => {
  let done = false
  const finish = () => { if (!done) { done = true; resolve() } }
  if (typeof requestAnimationFrame !== 'function') { setTimeout(finish, 0); return }
  const rafDone = new Promise((res) => requestAnimationFrame(() => res()))
  const fallback = new Promise((res) => setTimeout(res, 50))
  Promise.race([rafDone, fallback]).then(finish)
})

/**
 * 懒加载关卡模块：和 iframe 里的引擎是同一份文件（public/marble-drop/js/level.js），
 * 走 fetch + Blob URL 取，避免 Vite 把 public 目录的 JS 当源码转译（dev 下会 500）。
 * 这个模块自身没有 import，所以当 blob 模块加载是安全的。
 */
export function loadLevelModule(renderMode = 'multi') {
  const mode = normalizeRenderMode(renderMode)
  const src = LEVEL_BY_MODE[mode]
  if (!modP.has(mode)) {
    modP.set(mode, fetch(src)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`level.js ${r.status}`))))
      .then((code) => {
        const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
        return import(/* @vite-ignore */ url)
      }))
  }
  return modP.get(mode)
}

/** 读取引擎版本号（LEVEL_VERSION）：布局缓存键必须带上它；取不到退 0（缓存按引擎版本失配处理） */
export async function getLevelVersion(renderMode = 'multi') {
  try {
    const mod = await loadLevelModule(renderMode)
    return Number(mod.LEVEL_VERSION) || 0
  } catch { return 0 }
}

/**
 * @param {(seed:number)=>object} makeData 生成 { plan, beats, lyrics, pics }（buildDropData 的封装）
 * @param {number[]} seeds 候选 seed
 * @param {object} manifest 贴纸清单（关卡里挑贴纸用）
 * @param {{tries?:number}} [budget] 版数预算覆盖（长曲用更粗的预算，只要能排镜头顺序；P2-49 起不再有墙钟 deadlineMs）
 * @returns {Promise<{seed:number, camShift:number, data:object}|null>} 失败返回 null，调用方退化成「直接建第一版」
 */
export async function pickBestSeed({ makeData, seeds, manifest, budget = null, renderMode = 'multi' }) {
  try {
    const { buildLevel, attach } = await loadLevelModule(renderMode)
    let best = null
    const all = []
    for (const sd of seeds) {
      try {
        const data = makeData(sd)
        const plan = budget ? { ...data.plan, ...budget } : data.plan
        const lv = attach(await buildLevel(plan, data.beats, manifest, data.lyrics, data.pics))
        const shift = Math.abs(lv.camAt(0)[0] - lv.camAt(lv.T0)[0])
        all.push({ seed: sd, camShift: Math.round(shift * 100) / 100 })
        // 0.05 的容差：几乎打平时留先算出来的那版，避免为了 0.01 换掉已经定下来的构图
        if (!best || shift < best.camShift - 0.05) best = { seed: sd, camShift: shift, data }
      } catch { /* 这一版算不出来就跳过 */ }
      // 当前候选比选完后让出事件循环，再算下一个 seed
      await yieldTask()
    }
    return best ? { ...best, all } : null
  } catch { return null }
}

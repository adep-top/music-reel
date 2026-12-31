// E-25 同曲风格对比：候选限制 / 真实时间选择 / 当前舞台截图 / 不重建舞台 / 单舞台约束。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { COMPARE_STYLE_LIMIT, pickCompareTime, styleCompareView } from '../../web/src/render/styleCompare.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 对比候选 ==')
{
  const styles = [{ key: 'a', name: 'A' }, { key: 'b', name: 'B' }, { key: 'c', name: 'C' }, { key: 'd', name: 'D' }]
  const view = styleCompareView({ T0: 0, T1: 1 }, styles)
  ok(view.length === COMPARE_STYLE_LIMIT && view.length === 3, '最多只对比 3 个画风')
  ok(view.map(item => item.key).join(',') === 'a,b,c', '候选按画风顺序截断')
  ok(styleCompareView({ T0: 0, T1: 1 }, [{}, null]).length === 0, '非法画风剔除')
}

console.log('\n== 2. 对比时间选择 ==')
{
  const hit = pickCompareTime([
    { t: 0, acc: .9 }, { t: .4, acc: .5 }, { t: .8, acc: .7 },
  ], { t0: 0, t1: 1 })
  ok(hit.t === .4 && hit.fallback === false, '避开 0.25 秒内的开头撞击')
  const strongest = pickCompareTime([
    { t: .3, acc: .2 }, { t: .6, acc: .9 },
  ], { t0: 0, t1: 1 })
  ok(strongest.t === .6 && strongest.acc === .9, '优先取真实最强撞击')
  const empty = pickCompareTime([], { t0: 1, t1: 3 })
  ok(empty.t === 1.5 && empty.fallback === true, '无起音时取确定性候选帧')
  ok(pickCompareTime([{ t: NaN, acc: 1 }], { t0: 0, t1: 1 }).fallback === true, '非法起音安全回落')
}

console.log('\n== 3. 当前舞台口径 ==')
{
  const view = styleCompareView({
    T0: 0, T1: 2, ballCount: 2,
    hitTimes: [{ t: .2, acc: .5 }, { t: 1, acc: .8 }],
  }, [{ key: 'moon', name: '月面静海', desc: '安静' }, { key: 'cosmic', name: '星轨漫游', desc: '霓虹' }])
  ok(view[0].name === '月面静海' && view[1].name === '星轨漫游', '候选含名称与描述')
  ok(view[0].t === 1 && view[0].acc === .8 && view[0].hits === 2, '所有候选共用真实最强撞击时刻')
  ok(view[0].balls === 2, '候选标注当前舞台球数')
}

console.log('\n== 4. Drop 集成与单舞台约束 ==')
{
  const drop = read('../../web/src/pages/Drop.vue')
  const component = read('../../web/src/components/StyleCompareCard.vue')
  ok(drop.includes("from '../render/styleCompare.js'") && drop.includes('StyleCompareCard'), 'Drop 使用对比模块与组件')
  ok(drop.includes('data-testid="compare-card"') || component.includes('data-testid="compare-card"'), '对比面板存在')
  ok(drop.includes('data-testid="compare-refresh"') || component.includes('data-testid="compare-refresh"'), '生成入口存在')
  ok(component.includes('`compare-${item.key}`'), '候选节点可定位')
  ok(drop.includes('stage.drawTo'), '截图来自当前真实舞台')
  ok(drop.includes('previewAndApplyCompare') && drop.includes('setStyle(item.key)'), '用户确认后才应用画风')
  ok(drop.includes('pause()') && drop.includes('refreshStyleCompare()'), '应用前可先查看候选预览')
  ok(drop.includes('for (const item of views) previews.push(await makeComparePreview(item))'), '截图串行执行')
  ok(!drop.includes('new DropStage.create') && !drop.includes('DropStage.create(#{'), '对比不直接创建第二个舞台')
  ok(component.includes('不会同时创建多个舞台'), '性能约束明确提示')
  ok(component.includes('aspect-ratio: 9 / 16'), '预览保持竖屏')
  ok(component.includes('@media (max-width: 359.98px)'), '320 档有窄屏布局')
}

const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:compare'] === 'string', 'package.json 提供 verify:compare')
const all = read('../../scripts/verify/verify-all.mjs')
ok(all.includes('scripts/verify/verify-compare.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:compare 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:compare 全部通过')

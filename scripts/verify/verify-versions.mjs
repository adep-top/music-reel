// E-17 作品版本管理：撤销/重做 / 另存副本 / 导出状态三态 / 版本存取。
// 口径：只回放编排配置，不碰拍点与碰撞数量；指纹只用于「有未导出的修改」提示。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  applyVersionSnapshot, configFingerprint, createVersionHistory, exportStatus,
  fingerprintView, readExportedSnapshot, readVersionStore, removeVersionFromStore,
  saveVersionToStore, writeExportedSnapshot,
} from '../../web/src/render/dropVersions.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

function storage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, value),
    removeItem: key => map.delete(key),
    dump: () => Object.fromEntries(map),
  }
}

const baseSnapshot = () => ({
  offsetMs: 0,
  lineShifts: [0, 10],
  snap: true,
  lyrics: [{ startMs: 1000, text: '月光' }],
  lyricsOrig: [{ startMs: 1000, text: '月光' }],
  sections: [{ startSec: 0, wall: '#123456', prop: ['note'], density: 'auto' }],
  safe: true,
  loop: true,
  ambient: false,
  ignorePrecheck: false,
  lyricsOff: false,
  style: 'auto',
  autoStyle: 'default',
  split: 'auto',
  balls: null,
  disabledBands: [],
  ensemble: { enabled: false, relay: false, input: 'mix', maxTracks: 2, edits: {}, sound: false, gains: {} },
})

console.log('\n== 1. 撤销 / 重做 ==')
{
  const history = createVersionHistory()
  ok(history.canUndo === false && history.canRedo === false, '初始无可撤销 / 重做')
  const a = baseSnapshot()
  const b = { ...a, offsetMs: 120 }
  const c = { ...a, offsetMs: 240, style: 'moon' }
  history.push(a)
  history.push(b)
  ok(history.canUndo === true && history.undoCount === 2, '已压入两条历史')
  const undone = history.undo(c)
  ok(undone && undone.offsetMs === 120, '撤销回到上一版编排', `${undone?.offsetMs}`)
  ok(history.canRedo === true, '撤销后可以重做')
  const redone = history.redo(c)
  ok(redone && redone.offsetMs === 240 && redone.style === 'moon', '重做回到最新编排')
  ok(history.canUndo === true && history.undoCount === 2, '重做后撤销栈完好')

  const h2 = createVersionHistory()
  h2.push(a)
  h2.push({ ...a })
  ok(h2.undoCount === 1, '连续相同快照只记一条', `${h2.undoCount}`)

  const h3 = createVersionHistory({ limit: 3 })
  for (let i = 0; i < 6; i++) h3.push({ ...a, offsetMs: i })
  ok(h3.undoCount === 3, '历史条数受上限约束', `${h3.undoCount}`)

  const h4 = createVersionHistory()
  h4.push(a)
  h4.undo({ ...a, offsetMs: 10 })
  ok(h4.canRedo === true, '撤销后可重做')
  h4.push({ ...a, offsetMs: 999 })
  ok(h4.canRedo === false, '产生新改动后重做栈清空')
}

console.log('\n== 2. 快照回写不丢关键字段 ==')
{
  const cfg = {
    offsetMs: 0, lineShifts: [], snap: true, lyrics: null, lyricsOrig: null,
    sections: [], safe: true, loop: true, ambient: false, ignorePrecheck: false,
    lyricsOff: false, style: 'auto', autoStyle: 'default', split: 'auto',
    balls: null, disabledBands: [], ensemble: {},
  }
  const lyricsSource = { value: 'song' }
  const lyricsFit = { value: null }
  const snap = baseSnapshot()
  snap.lyricsSource = 'import'
  snap.lyricsFit = { fitted: true, auto: false, originalChars: 10 }
  applyVersionSnapshot(cfg, snap, { lyricsSource, lyricsFit })
  ok(cfg.offsetMs === 0 && cfg.style === 'auto', '基础字段回写')
  ok(cfg.lyrics?.length === 1 && cfg.lyrics[0].text === '月光', '歌词回写')
  ok(cfg.sections?.length === 1 && cfg.sections[0].wall === '#123456', '分段回写')
  ok(cfg.ensemble?.enabled === false && cfg.ensemble.input === 'mix', '合奏配置回写')
  ok(lyricsSource.value === 'import', '歌词来源回写')
  ok(lyricsFit.value?.fitted === true, '歌词适配说明回写')
  ok(applyVersionSnapshot(cfg, null) === false, '空快照不改动配置')
}

console.log('\n== 3. 指纹：同编排同指纹 / 改动即变 ==')
{
  const a = baseSnapshot()
  const b = baseSnapshot()
  ok(configFingerprint(a) === configFingerprint(b), '同一份编排指纹一致')
  ok(configFingerprint({ ...a, offsetMs: 80 }) !== configFingerprint(a), '改相位后指纹变化')
  ok(configFingerprint({ ...a, style: 'moon' }) !== configFingerprint(a), '改画风后指纹变化')
  ok(configFingerprint({ ...a, ambient: true, ignorePrecheck: true }) === configFingerprint(a), '氛围底 / 预检策略不影响成片指纹')
  ok(configFingerprint({ ...a, ensemble: { ...a.ensemble, identity: undefined } }) === configFingerprint(a), 'undefined 字段与缺键等价')
  ok(configFingerprint({ ...a, style: 'auto', offsetMs: 0 }) === configFingerprint(a), '键顺序不影响指纹')
  ok(typeof fingerprintView(a).lyrics[0].text === 'string', '指纹视图只留必要字段')
}

console.log('\n== 4. 导出状态三态 ==')
{
  const fp = configFingerprint(baseSnapshot())
  ok(exportStatus({ status: 'draft' }).key === 'draft', '未导出 → 草稿')
  ok(exportStatus({ status: 'exported', exportedFingerprint: fp, currentFingerprint: fp }).key === 'exported', '配置一致 → 已导出')
  ok(exportStatus({ status: 'exported', exportedFingerprint: fp, currentFingerprint: 'other' }).key === 'modified', '导出后改动 → 有未导出的修改')
  ok(exportStatus({ status: 'exported' }).key === 'exported', '无指纹（旧作品）→ 已导出')
  const modified = exportStatus({ status: 'exported', exportedFingerprint: fp, currentFingerprint: 'other' })
  ok(modified.label === '有未导出的修改', '状态文案可读', modified.label)
  ok(modified.hint.includes('重新导出'), '提示说明需要重新导出')
  const draft = exportStatus({ status: 'draft' })
  ok(draft.hint.includes('尚未导出'), '草稿提示可读')
  for (const st of [draft, modified, exportStatus({ status: 'exported', exportedFingerprint: fp, currentFingerprint: fp })]) {
    ok(!/NaN|undefined|Infinity/.test(st.label + st.hint), '状态文案无脏值')
  }
}

console.log('\n== 5. 本机导出快照 / 版本存取 ==')
{
  const store = storage()
  ok(writeExportedSnapshot('vid1', baseSnapshot(), store) === true, '写入导出快照')
  const saved = readExportedSnapshot('vid1', store)
  ok(saved?.fingerprint === configFingerprint(baseSnapshot()), '导出快照带指纹')
  ok(saved?.snapshot?.offsetMs === 0, '导出快照带完整编排')
  ok(readExportedSnapshot('vid2', store) === null, '不同作品互不串用')
  ok(readExportedSnapshot('vid1', storage({ 'mr-drop-exported:vid1': '{bad json' })) === null, '损坏的快照安全回落')
  ok(readExportedSnapshot('vid1', storage({ 'mr-drop-exported:vid1': '{"fingerprint":"x"}' })) === null, '缺快照内容安全回落')

  ok(saveVersionToStore('vid1', baseSnapshot(), '版本 A', store) !== null, '保存版本')
  saveVersionToStore('vid1', { ...baseSnapshot(), offsetMs: 50 }, '版本 B', store)
  const list = readVersionStore('vid1', store)
  ok(list.length === 2, '版本列表可读', `${list.length}`)
  ok(list[0].label === '版本 B', '最新版本在前')
  ok(list.every(v => typeof v.fingerprint === 'string' && v.fingerprint), '每个版本带指纹')
  ok(removeVersionFromStore('vid1', list[0].id, store) === true, '删除版本')
  ok(readVersionStore('vid1', store).length === 1, '删除后列表更新')
  ok(readVersionStore('vid1', storage({ 'mr-drop-versions:vid1': '{"bad"' })).length === 0, '损坏的版本列表安全回落')
}

console.log('\n== 6. Drop.vue 集成口径 ==')
{
  const drop = read('../../web/src/pages/Drop.vue')
  ok(drop.includes("from '../render/dropVersions.js'"), 'Drop 使用版本模块')
  const versionPanel = read('../../web/src/components/drop/VersionPanel.vue')
  ok(versionPanel.includes('data-testid="undo-btn"') && versionPanel.includes('data-testid="redo-btn"'), '撤销 / 重做入口存在（已抽入 VersionPanel 组件）')
  ok(versionPanel.includes('data-testid="copy-btn"'), '另存副本入口存在（已抽入 VersionPanel 组件）')
  ok(versionPanel.includes('data-testid="export-state"'), '导出状态标签存在（已抽入 VersionPanel 组件）')
  ok(versionPanel.includes('data-testid="save-version-btn"') && versionPanel.includes('data-testid="version-list"'), '保存版本与版本列表存在（已抽入 VersionPanel 组件）')
  ok(drop.includes('api.videos.create('), '另存副本走服务端新建草稿')
  ok(drop.includes('persistExportFingerprint(') && drop.includes('exportFingerprint: fingerprint'), '导出成功回写编排指纹')
  ok(drop.includes('delete base.exportDurationMs') && drop.includes('delete base.exportFingerprint'), '副本不复制成片时长 / 导出指纹')
  ok(drop.includes('exportedFingerprint: video.value?.config?.exportFingerprint'), '状态判定取服务端落库的指纹')
  ok(!/undo|redo|copy/i.test(read('../../web/src/render/mdPlan.js')), '编排层未改动选点 / 物理')
  const all = read('../../scripts/verify/verify-all.mjs')
  ok(all.includes('scripts/verify/verify-versions.mjs'), '验证已串入 verify:all')
  const pkg = JSON.parse(read('../../package.json'))
  ok(typeof pkg.scripts['verify:versions'] === 'string', 'package.json 提供 verify:versions')
}

if (fails) { console.error(`\n✗ verify:versions 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:versions 全部通过')

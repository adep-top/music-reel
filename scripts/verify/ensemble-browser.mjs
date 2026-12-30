import assert from 'node:assert/strict'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo } from './fixture-video.mjs'
import { sceneScore } from './ensemble-fixture.mjs'

if (!['localhost','127.0.0.1'].includes(new URL(DEV_URL).hostname)) throw Error('仅允许本地测试')
await assertDevServer()
const browser = await launchBrowser()
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors = []
  p.on('pageerror', err => errors.push(err.message))
  p.on('dialog', dialog => dialog.accept())
  const wait = (fn,arg) => p.waitForFunction(fn,arg,{ timeout: 120000 })
  await p.goto(DEV_URL + '/#/', { waitUntil: 'domcontentloaded' })
  const id = await ensureDemoVideo(p)
  await p.goto(DEV_URL + '/#/drop/' + id, { waitUntil: 'domcontentloaded' })
  await wait(() => window.__dropTiming?.hits && !document.querySelector('.stage-mask'))
  const original = await p.evaluate(() => window.__dropTiming.hits)
  if (!await p.evaluate(() => window.__dropTiming.ensemble?.input === 'relay')) {
    await p.getByTestId('wall-duet').click()
  }
  await wait(() => window.__dropTiming?.ensemble?.input === 'relay' && !document.querySelector('.stage-mask'))
  assert.deepEqual(await p.evaluate(() => [window.__dropTiming.balls, window.__dropTiming.hits]), [2, original])
  await p.getByTestId('split-ensemble').click()
  await wait(() => window.__dropTiming?.ensemble?.input === 'mix')
  assert.equal(await p.evaluate(() => window.__dropTiming.hits), original)
  const before = await p.evaluate(() => window.__dropData.plan.ensemble.events)
  await p.getByTestId('ensemble-other').click()
  await wait(owner => window.__dropData.plan.ensemble.events[0].trackId !== owner, before[0].trackId)
  const after = await p.evaluate(() => window.__dropData.plan.ensemble.events)
  assert.deepEqual(after.map(e => e.tMs), before.map(e => e.tMs))
  const seq = await p.evaluate(() => window.__dropBuildSeq)
  await p.getByTestId('ensemble-sound').check()
  await wait(() => window.__dropCfg().ensemble.sound)
  assert.equal(await p.evaluate(() => window.__dropBuildSeq), seq)
  await p.getByText('导入多轨事件表', { exact:true }).first().click()
  await p.locator('[data-testid=ensemble-panel] input[type=file]').setInputFiles({
    name: 'score.json', mimeType:'application/json', buffer: Buffer.from(JSON.stringify(sceneScore)),
  })
  await p.getByTestId('ensemble-confirm-import').click()
  await wait(() => window.__dropTiming?.ensemble?.input === 'score')
  const inspect = () => p.evaluate(() => {
    const lv = [...document.querySelectorAll('iframe')].map(i => i.contentWindow.__debugLevel).find(l => l?.ensemble)
    return { at8: lv.balls[1].sampleAt(8), gap: lv.balls[1].sampleAt(5), group:lv.groupAt(8), hits:lv.hits.length }
  })
  const a = await inspect()
  assert.equal(a.at8.lifeId, 'backing#2')
  assert.equal(a.gap, null)
  assert.equal(a.group.hitIds.length, 2)
  assert.equal(a.hits, sceneScore.length)
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await wait(async id => {
    const { api } = await import('/web/src/api.js')
    const saved = (await api.videos.get(id)).video.config.drop?.ensemble
    return saved?.input === 'score' && saved.sound
  }, id)
  await p.reload({ waitUntil: 'domcontentloaded' })
  await wait(() => window.__dropTiming?.ensemble?.input === 'score')
  assert.deepEqual(await inspect(), a)
  assert.ok(await p.getByTestId('ensemble-sound').isChecked())
  for (const recorder of [false,true]) {
    const old = await p.evaluate(force => {
      window.__FORCE_RECORDER__ = force
      return window.__dropReport()?.json.generatedAt
    }, recorder)
    await p.getByTestId('export-btn').click()
    await p.waitForFunction(prev => {
      const report = window.__dropReport?.()?.json
      return report && report.generatedAt !== prev && window.__dropExport().phase === 'done'
    }, old, { timeout: 300000 })
    const report = await p.evaluate(() => window.__dropReport().json)
    assert.equal(report.ensemble.events, sceneScore.length)
    assert.ok(report.ensemble.sound && report.export.frames > 0 && report.export.bytes > 0)
    assert.equal(report.export.pipeline, recorder ? 'recorder':'webcodecs')
    console.log(report.export)
  }
  assert.deepEqual(errors, [])
} finally { await browser.close() }

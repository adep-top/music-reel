// Exercise the real video handler and save queue across SQLite reopens.
// Each run owns its database and never touches the dev or production DB.
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import videos from '../../functions/videos.ts'
import { dropSaveQueue } from '../../web/src/render/dropSave.js'
import { applyEnsembleEdits } from '../../web/src/render/ensembleEdits.js'
import { fixtureIdentity, sceneScore } from './ensemble-fixture.mjs'

const folder = mkdtempSync(join(tmpdir(), 'ensemble-save-'))
const file = join(folder, 'test.sqlite')
let sql = new Database(file)
const visitor = 'v_ensemble_storage'
const db = {
  table(name) {
    assert.equal(name,'videos')
    const filters = []
    return {
      where(key,value) {
        assert.ok(['id','visitor_id'].includes(key))
        filters.push([key,value])
        return this
      },
      insert(row) {
        sql.run('INSERT INTO videos VALUES (?,?,?)', [row.id,row.visitor_id,JSON.stringify(row)])
      },
      first() {
        const match = sql.query('SELECT data FROM videos WHERE '+filters.map(([k])=>k+'=?').join(' AND '))
          .get(...filters.map(([,v])=>v))
        return match && JSON.parse(match.data)
      },
      update(patch) {
        const row = this.first()
        assert.ok(row)
        sql.run('UPDATE videos SET data=? WHERE id=? AND visitor_id=?',
          [JSON.stringify({...row,...patch}),row.id,row.visitor_id])
      },
    }
  },
}
const call = (method,id='',body={},owner=visitor) => videos({
  path:'/api/videos'+(id?'/'+id:''), method, query:{}, body,
  headers:{'x-visitor-id':owner}, cloud:{db}, env:{},
})
function reopen() {
  sql.close()
  sql = new Database(file)
}
try {
  sql.run('CREATE TABLE videos(id TEXT PRIMARY KEY, visitor_id TEXT, data TEXT)')
  const { video:{id} } = await call('POST','',{songId:'signal',config:{renderLyrics:true}})
  let state
  const queue = dropSaveQueue(async config=>{
    assert.ok((await call('PUT',id,{config})).ok)
  },v=>{ state=v })
  const mix = {enabled:true, sound:true, input:'mix', gains:{lead:.55}, edits:{
    identity:fixtureIdentity, events:[{eventId:'o1',trackId:'backing'}],
  }}
  const drop = {snap:false, sections:[{startSec:4,wall:'paper'}], ensemble:mix}
  queue.schedule(()=>drop)
  await queue.flush()
  assert.equal(state,'saved')
  reopen()
  const restored = (await call('GET',id)).video.config.drop
  assert.deepEqual(restored,drop)
  const applied = applyEnsembleEdits({
    identity:fixtureIdentity, edits:restored.ensemble.edits, sections:[{startMs:0}],
    events:[{eventId:'o1',trackId:'lead',tMs:400}],
  })
  assert.deepEqual(applied.events,[{eventId:'o1',trackId:'backing',tMs:400}])
  const score = {...drop,ensemble:{...mix,input:'score',score:sceneScore}}
  queue.schedule(()=>score)
  await Promise.all([queue.flush(),queue.write({exportDurationMs:12600})])
  reopen()
  const saved = (await call('GET',id)).video.config
  assert.deepEqual(saved.drop,score)
  assert.equal(saved.renderLyrics,true)
  assert.equal(saved.exportDurationMs,12600)
  assert.equal((await call('GET',id,{},'v_ensemble_other')).__adepHttp.status,404)
  console.log('SQLite reopen passed twice: edits, score, sound, lyrics, export duration and visitor isolation')
} finally {
  sql.close()
  rmSync(folder,{recursive:true,force:true})
}

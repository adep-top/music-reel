// Score two independent annotations without deriving any denominators from
// the predicted roles. A missing/ambiguous label is undecided, never correct.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { audioFixture, stageFixture, projector } from './ensemble-fixture.mjs'

import { roles, validateSheet, reviewSheet, reviewOutcome } from './ensemble-labels.js'
export function evaluateReviews(options, lv, a, b) {
  const ids = new Set(options.analysis.events.map(e => e.eventId))
  const expectedSheet = reviewSheet(options)
  for (const labels of [a,b]) {
    // Keep older CLI templates readable for exploratory scoring. They lack
    // a reviewer, audio hash and explicit completion, so cannot pass.
    validateSheet(labels, labels?.schema===undefined ? {...expectedSheet,audioKey:null} : expectedSheet)
  }
  const byRole = Object.fromEntries(roles.map(k=>[k,{agreed:0,correct:0}]))
  const unreviewed=[], uncertain=[], errors=[]
  const inside = (ranges,t) => ranges.some(([start,end]) => t >= start && t < end)
  const ambiguous = t => inside(a.uncertain,t) || inside(b.uncertain,t)
  const disagree = [], counts = roles.map(() => ({tp:0,fp:0,fn:0,excluded:0}))
  let agreed = 0, correct = 0, both = 0, visible = 0
  for (const e of options.analysis.events) {
    const label = a.events[e.eventId]
    const other=b.events[e.eventId]
    if (!label || !other) { unreviewed.push(e.eventId); continue }
    if (ambiguous(e.tMs) || label==='?' || other==='?') { uncertain.push(e.eventId); continue }
    if (label !== other) {
      disagree.push(e.eventId)
      continue
    }
    agreed++
    byRole[label].agreed++
    if (label === e.trackId) { correct++; byRole[label].correct++ }
    else errors.push({eventId:e.eventId,tMs:e.tMs,expected:label,actual:e.trackId})
  }
  const cam = projector(lv)
  for (let t = 0; t < options.durationMs; t+=50) {
    for (const [i, role] of roles.entries()) {
      const expected = inside(a[role],t), count = counts[i]
      if (ambiguous(t) || expected !== inside(b[role],t)) { count.excluded++; continue }
      const predicted = !!lv.balls.find(ball => ball.trackId === role)?.activeSpans.some(s => t >= s.startMs && t < s.endMs)
      if (predicted && expected) count.tp++
      else if (expected) count.fn++
      else if (predicted) count.fp++
    }
  }
  for (let frame = 0; frame*1000 < options.durationMs*30; frame++) {
    const t = frame*1000/30
    if (ambiguous(t) || [a,b].some(r => inside(r.transition,t) || !roles.every(k => inside(r[k],t)))) continue
    both++
    cam.frame(t/1000)
    const points = roles.map(role => lv.balls.find(b => b.trackId === role)?.sampleAt(t/1000))
    if (points.every(p => p && !['enter','exit'].includes(p.phase) && cam.visible(p.x,p.y,p.z))) {
      const [u,v] = points.map(p => cam.at(p.x,p.y,p.z))
      const distance = Math.hypot((u[0]-v[0])*9/16,u[1]-v[1])
      const radii = points.reduce((sum,p) => sum+Math.abs(cam.at(p.x,p.y+.3,p.z)[1]-cam.at(p.x,p.y,p.z)[1]),0)
      if (distance >= radii) visible++
    }
  }
  const rate = (n,d) => d ? n/d : null
  const f1 = counts.map(({tp,fp,fn}) => rate(2*tp,2*tp+fp+fn))
  const result = { agreed, correct, byRole, unreviewed, uncertain, errors, decidable: agreed/ids.size, accuracy: rate(correct,agreed), disagree,
    counts, f1, meanF1: f1.includes(null) ? null : (f1[0]+f1[1])/2,
    both, visible, visibility: rate(visible,both) }
  return {...result, ...reviewOutcome(a,b,result)}
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , file, first, second] = process.argv
  const options = audioFixture(file)
  if (!first && !second) {
    console.log(JSON.stringify(reviewSheet(options,''),null,2))
  } else {
    if (!first || !second || first === second) throw Error('需要两份独立标注')
    const {lv} = await stageFixture(options)
    const result = evaluateReviews(options,lv,...[first,second].map(f=>JSON.parse(readFileSync(f,'utf8'))))
    console.log(JSON.stringify(result,null,2))
    if (result.status!=='met') process.exitCode = result.status==='incomplete' ? 2 : 1
  }
}

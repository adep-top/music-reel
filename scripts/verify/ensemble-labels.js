// Shared validation for local review sheets. A missing key means the reviewer
// has not listened yet. An explicit '?' is a reviewed, undecidable onset.
export const lanes = { lead:'主旋律', backing:'伴奏', transition:'进退过渡', uncertain:'听不清' }
export const roles = ['lead','backing']
export const decisions = [...roles,'?']

export function reviewSheet(options, reviewer) {
  const times = Object.fromEntries(options.analysis.events.map(e=>[e.eventId,e.tMs]))
  return { schema:1, reviewer, audioKey:options.audioKey, onsetKey:options.identity.onsetKey,
    durationMs:options.durationMs, times, events:{}, lead:[], backing:[], transition:[], uncertain:[],
    intervalsReviewed:false }
}

export function validateSheet(sheet, expected) {
  const invalid = msg => { throw Error(msg) }
  const record = v => v && typeof v==='object' && !Array.isArray(v)
  if (!record(sheet) || sheet.onsetKey!==expected.onsetKey ||
      (sheet.durationMs!==undefined && sheet.durationMs!==expected.durationMs) ||
      (expected.audioKey && sheet.audioKey!==expected.audioKey))
    invalid('音频或起音表与当前曲目不匹配')
  if (expected.reviewer && sheet.reviewer!==expected.reviewer) invalid('请选择本席位的标注文件')
  if ((sheet.schema!==undefined || expected.reviewer) && sheet.schema!==1) invalid('标注文件版本不支持')
  if (sheet.schema===1 && (sheet.durationMs!==expected.durationMs || typeof sheet.intervalsReviewed!=='boolean'))
    invalid('标注文件缺少有效时长或区间核对状态')
  if (sheet.schema===1 || sheet.times!==undefined) {
    if (!record(sheet.times) || Object.keys(sheet.times).length!==Object.keys(expected.times).length ||
        Object.entries(expected.times).some(([id,t])=>sheet.times[id]!==t)) invalid('起音时间表已改变')
  }
  if (!record(sheet.events) || Object.entries(sheet.events).some(([id,role])=>
      !Object.hasOwn(expected.times,id) || !decisions.includes(role))) invalid('起音编号或标注无效')
  for (const [key,name] of Object.entries(lanes)) {
    if (!Array.isArray(sheet[key]) || sheet[key].some(r => !Array.isArray(r) || r.length!==2 ||
        !r.every(Number.isSafeInteger) || r[0]<0 || r[1]<=r[0] || r[1]>expected.durationMs))
      invalid(name+'区间无效')
  }
  return sheet
}

export function mergeRange(list, a, b) {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a<0 || b<=a) throw Error('结束时间必须晚于起点')
  const result=[]
  for (const [start,end] of [...list,[a,b]].sort((x,y)=>x[0]-y[0])) {
    const last=result.at(-1)
    if (last && start<=last[1]) last[1]=Math.max(last[1],end)
    else result.push([start,end])
  }
  return result
}

export function reviewOutcome(a,b,result) {
  const reasons=[]
  if (![a,b].every(s=>s.schema===1)) reasons.push('旧模板仅支持试算')
  if (![a,b].every(s=>typeof s.reviewer==='string' && s.reviewer.trim()) ||
      a.reviewer.trim()===b.reviewer.trim()) reasons.push('需要两位独立评审')
  if (result.unreviewed.length) reasons.push('还有未标注的起音')
  if (![a,b].every(s=>s.intervalsReviewed===true)) reasons.push('两份区间尚未全部核对')
  if (!roles.every(role=>result.byRole[role].agreed)) reasons.push('缺少某一声部的共同明确标注')
  if (result.meanF1===null || !result.both) reasons.push('活动或双声部重叠样本不足')
  const targets={accuracy:.90,meanF1:.85,visibility:.95}
  const missed=Object.keys(targets).filter(k=>result[k]===null || result[k]<targets[k])
  return { status:reasons.length?'incomplete':missed.length?'below-target':'met', reasons, targets, missed }
}

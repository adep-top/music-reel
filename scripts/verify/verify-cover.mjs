// 智能封面候选离线回归：候选来自真实碰撞，不虚构拍点。
import { pickCoverCandidates } from '../../web/src/render/coverPick.js'

let pass = 0
const fails = []
const ok = (cond, msg, extra = '') => {
  if (cond) { pass++; console.log(`✓ ${msg}${extra ? `  ${extra}` : ''}`) }
  else { fails.push(msg); console.log(`✗ ${msg}${extra ? `  ${extra}` : ''}`) }
}

const hits = [
  { t: 0.2, s: 0.9, acc: 0.9 },
  { t: 2.1, s: 0.28, acc: 0.28 },
  { t: 5.2, s: 0.86, acc: 0.86, vocal: true },
  { t: 5.28, s: 0.44, acc: 0.44 },
  { t: 10.0, s: 0.62, acc: 0.62 },
  { t: 14.2, s: 0.74, acc: 0.74 },
  { t: 18.1, s: 0.94, acc: 0.94 },
]
const r = pickCoverCandidates(hits, { t0: 0, t1: 20, count: 6 })

ok(r.length === 6, '最多给出 6 张候选', `${r.length}`)
ok(r.every((c) => c.t > 0.5 && c.t < 19.5), '候选避开片头与收尾')
ok(r.every((c) => Number.isFinite(c.t) && Number.isFinite(c.score)), '候选数值无 NaN')
ok(r.some((c) => Math.abs(c.t - 5.2) < 0.01), '优先强人声撞击', `${r.map(c => c.t).join(', ')}`)
ok(!r.some((c) => Math.abs(c.t - 0.2) < 0.01), '不固定取第一帧')
ok(Math.abs(r[0].t - 18.1) < 0.01, '最高分候选为强撞击', `t=${r[0].t}`)
ok(r.map(c => c.t).every((t, i, a) => !i || Math.abs(a[i - 1] - t) > 0.3), '候选间保留时间间隔')

const empty = pickCoverCandidates([], { t0: 0, t1: 20, count: 6 })
ok(empty.length === 1 && empty[0].kind === 'fallback', '无碰撞回退正片四分之一处')

const short = pickCoverCandidates(hits, { t0: 0, t1: 0.1, count: 6 })
ok(short.length === 0, '短舞台不返回候选')

console.log(`\nverify:cover ${pass} 项${fails.length ? `，失败 ${fails.length}` : ' 全绿'}`)
if (fails.length) process.exit(1)

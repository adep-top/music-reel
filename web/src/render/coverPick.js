// 智能封面候选：从真实碰撞点挑强、稳、有间隔的候选帧。
// 纯函数便于离线回归；现场再按低分辨率画面剔除空白帧，不改拍点与弹道。

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)

export function pickCoverCandidates(hits, {
  t0,
  t1,
  count = 6,
  maxCount = 6,
  edgeSec = 0.5,
} = {}) {
  const start = num(t0)
  const end = num(t1)
  if (!(end - start > 0.2)) return []
  const wanted = Math.max(1, Math.min(num(count) || maxCount, num(maxCount) || maxCount))
  const list = (Array.isArray(hits) ? hits : [])
    .map((h, index) => ({
      index,
      t: num(h?.t),
      s: num(h?.s || h?.acc || 0),
      acc: num(h?.acc || h?.s || 0),
      ball: num(h?.ball || 0),
      vocal: !!h?.vocal,
      section: num(h?.sec || 0),
    }))
    .filter((h) => h.t >= start + edgeSec && h.t <= end - edgeSec)
    .sort((a, b) => a.t - b.t)

  if (!list.length) {
    return [{
      t: start + (end - start) * 0.4, score: 0, kind: 'fallback',
      s: 0, acc: 0, ball: 0, vocal: false, section: 0,
    }]
  }

  const scored = list.map((h, i) => {
    const prev = list[i - 1]?.t ?? start - edgeSec
    const next = list[i + 1]?.t ?? end + edgeSec
    const isolation = Math.min(1, Math.min(h.t - prev, next - h.t) / 0.55)
    const edge = Math.min(1, (h.t - start) / (end - start)) * (1 - Math.min(1, (h.t - start) / (end - start)))
    return { ...h, score: 0.62 * h.acc + 0.18 * isolation + 0.2 * edge }
  })

  const minGap = Math.max(0.35, (end - start) / (wanted * 7))
  const picked = []
  for (const h of [...scored].sort((a, b) => b.score - a.score)) {
    if (picked.length >= wanted) break
    if (picked.every((p) => Math.abs(p.t - h.t) >= minGap)) picked.push(h)
  }
  for (const h of scored) {
    if (picked.length >= wanted) break
    if (picked.every((p) => p.t !== h.t)) picked.push(h)
  }
  return picked
    .sort((a, b) => b.score - a.score)
    .slice(0, wanted)
    .map(({ index, t, s, acc, ball, vocal, section, score }) => ({
      index, t, s, acc, ball, vocal, section, score: Math.round(score * 1000) / 1000,
    }))
}

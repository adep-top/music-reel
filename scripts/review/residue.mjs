// P2-58 分片残留只读观测探针（巡检 / 报表共用）：
//   - 只 GET /api/points-ops/residue（服务端只列举 .res.part 临时分片并计数/求和，不提供删除接口）；
//   - 缺 secret → status=unknown（不判失败）；网络/鉴权/列举失败 → status=unavailable；warn 只记录，不影响退出码；
//   - 阈值口径与服务端 summarizeResidueFiles 一致：count>200 或 bytes>200MB。
export function resolveResidueSecret(env = process.env) {
  return env.POINTS_OPS_SECRET || env.POINTS_RECONCILE_SECRET || env.POINTS_ADMIN_SECRET || ''
}

export async function probeResidue({ base, secret, timeoutMs = 10000 }) {
  const root = (base || 'https://music-reel.adep.top').replace(/\/$/, '')
  if (!secret) return { status: 'unknown', reason: 'no-secret', count: null, bytes: null, warn: null }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${root}/api/points-ops/residue`, {
      headers: { 'x-ops-secret': secret },
      signal: ctrl.signal,
    })
    if (!res.ok) return { status: 'unavailable', reason: `HTTP ${res.status}`, count: null, bytes: null, warn: null }
    const body = await res.json().catch(() => null)
    const count = Number(body?.residue?.count ?? 0)
    const bytes = Number(body?.residue?.bytes ?? 0)
    return { status: 'ok', count, bytes, warn: !!body?.residue?.warn }
  } catch (error) {
    return { status: 'unavailable', reason: String(error?.message || 'fetch-failed'), count: null, bytes: null, warn: null }
  } finally {
    clearTimeout(timer)
  }
}

// PAY-12 高清导出付费档位：集中定价 + 预扣单配置（纯函数，云函数与单测共用）。
// 免费基础导出保持不变；仅当用户主动选择「高清导出」时按次预扣积分，成功结算、失败/取消退款。

/** 默认高清导出每次扣积分（可用 env `EXPORT_HD_POINTS_COST` 覆盖；0=免费）。 */
export const DEFAULT_EXPORT_HD_COST = 6
/** 预扣单业务类型（与 points_holds.biz_type / points_ledger.biz_type 一致）。 */
export const EXPORT_HOLD_BIZ = 'video_export'
/** 预扣未结算/未退款的兜底超时（分钟）：超时后由本人下一次积分相关请求自动退款归位。
 *  默认 30 分钟：线上实测最长导出 1005 帧 / 25.5MB / 32.4s，余量充足；env `EXPORT_HOLD_TIMEOUT_MINUTES` 可覆盖。 */
export const DEFAULT_EXPORT_HOLD_TIMEOUT_MINUTES = 30

/** 预扣 TTL（毫秒）；0 视为未配置（不关闭兜底，回落默认）。 */
export function exportHoldTtlMs(env: Readonly<Record<string, string>> | undefined): number {
  return resolveExportHoldTimeoutMinutes(env) * 60000
}

/** 预扣单过期时间戳（毫秒）；与 schema 不加列、按 created_at 判定的口径一致。 */
export function exportHoldExpiresAt(env: Readonly<Record<string, string>> | undefined, createdAt: number): number {
  return Number(createdAt) + exportHoldTtlMs(env)
}

/** 缺省/空 → 默认 6；0 → 免费；负数/非数字/非整数回落默认；不允许负定价。 */
export function resolveExportHdCost(env: Readonly<Record<string, string>> | undefined): number {
  const raw = env?.EXPORT_HD_POINTS_COST
  if (raw === undefined || raw === '') return DEFAULT_EXPORT_HD_COST
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return DEFAULT_EXPORT_HD_COST
  return Math.floor(n)
}

export function resolveExportHoldTimeoutMinutes(env: Readonly<Record<string, string>> | undefined): number {
  const raw = env?.EXPORT_HOLD_TIMEOUT_MINUTES
  if (raw === undefined || raw === '') return DEFAULT_EXPORT_HOLD_TIMEOUT_MINUTES
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_EXPORT_HOLD_TIMEOUT_MINUTES
  return Math.max(1, Math.floor(n))
}

/** 给 GET /api/points 的导出档位定价口径；高清导出 0 表示免费。 */
export function resolveExportPricing(env: Readonly<Record<string, string>> | undefined): {
  exportHdCost: number
  exportHoldTimeoutMinutes: number
} {
  return {
    exportHdCost: resolveExportHdCost(env),
    exportHoldTimeoutMinutes: resolveExportHoldTimeoutMinutes(env),
  }
}

/** 幂等业务键：vid + attemptId（attemptId 由客户端每次导出生成，重试/重复提交复用同一个）。 */
export const EXPORT_ATTEMPT_RE = /^[A-Za-z0-9_-]{8,64}$/
export function exportAttemptBizId(videoId: string, attemptId: string): string {
  return `${videoId}:${attemptId}`
}

/** 预计当前积分可用的次数（余额 / 单价，向下取整；单价 0 表示不限）。 */
export function estimateUsages(balance: number, cost: number): number | null {
  const c = Math.floor(Number(cost))
  if (!Number.isFinite(c) || c <= 0) return null
  return Math.max(0, Math.floor(Math.max(0, Number(balance) || 0) / c))
}
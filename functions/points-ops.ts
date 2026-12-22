// PAY-14 积分运营后台（受保护端点）：
//   GET  /api/points-ops/dashboard?days=30&owner=...  看板（汇总 / 日趋势 / 最近流水订单 / 兑换码 / 审计 / 单归属查询）
//   POST /api/points-ops/vouchers                     批量生成兑换码（明文仅本次返回，DB 只存哈希）
//   POST /api/points-ops/vouchers/:id/status          { status: 'active'|'disabled' } 启用/禁用
//   POST /api/points-ops/grants                       { owner, points, requestId, note? } 人工发放（幂等）
//   GET  /api/points-ops/audit?limit=50               审计日志
// 鉴权：所有路由仅认 `x-ops-secret`（env POINTS_OPS_SECRET，fallback POINTS_RECONCILE_SECRET / POINTS_ADMIN_SECRET），
// 常量时间比较；未配置 503 OPS_NOT_CONFIGURED，缺失/错误 401 OPS_UNAUTHORIZED；响应 no-store。
import { pathSegments } from './_shared/util'
import {
  OpsError,
  actorFrom,
  createVoucherBatch,
  getOpsDashboard,
  listAudit,
  manualGrant,
  opsSecretConfigured,
  opsSecretMatches,
  setVoucherStatus,
} from './_shared/ops'

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
}

function json(status: number, body: unknown) {
  return { __adepHttp: { status, headers: { ...JSON_HEADERS }, body } }
}

function headerOf(ctx: AdepContext, name: string): string {
  const raw = ctx.headers?.[name]
  const v = Array.isArray(raw) ? raw[0] : raw
  return typeof v === 'string' ? v.trim() : ''
}

function authGuard(ctx: AdepContext) {
  if (!opsSecretConfigured(ctx)) {
    return json(503, { ok: false, error: 'OPS_NOT_CONFIGURED', message: '运营后台密钥未配置' })
  }
  const provided = headerOf(ctx, 'x-ops-secret')
  if (!provided || !opsSecretMatches(ctx, provided)) {
    return json(401, { ok: false, error: 'OPS_UNAUTHORIZED', message: '未授权的运营后台请求' })
  }
  return null
}

function mapError(error: unknown) {
  if (error instanceof OpsError) {
    return json(error.status, { ok: false, error: error.code, message: error.message })
  }
  console.error('[points-ops] unexpected error', error instanceof Error ? error.message : error)
  return json(500, { ok: false, error: 'OPS_INTERNAL_ERROR', message: '运营后台操作失败，请稍后重试' })
}

function intParam(raw: unknown, fallback: number): number {
  const v = Array.isArray(raw) ? raw[0] : raw
  if (v === undefined || v === null || v === '') return fallback
  const n = Number(v)
  return Number.isFinite(n) ? Math.floor(n) : fallback
}

export default async function pointsOps(ctx: AdepContext) {
  const guard = authGuard(ctx)
  if (guard) return guard

  const segs = pathSegments(ctx, 'points-ops')
  const actor = actorFrom(ctx)

  try {
    if (ctx.method === 'GET' && segs[0] === 'dashboard' && segs.length === 1) {
      const days = intParam(ctx.query?.days, 30)
      const ownerRaw = ctx.query?.owner
      const owner = typeof ownerRaw === 'string' && ownerRaw.trim() ? ownerRaw.trim() : undefined
      const dashboard = await getOpsDashboard(ctx, { days, owner })
      return json(200, { ok: true, ...dashboard })
    }

    if (ctx.method === 'GET' && segs[0] === 'audit' && segs.length === 1) {
      const audit = await listAudit(ctx, intParam(ctx.query?.limit, 50))
      return json(200, { ok: true, audit })
    }

    if (ctx.method === 'POST' && segs[0] === 'vouchers' && segs.length === 1) {
      const body = (ctx.body ?? {}) as Record<string, unknown>
      const outcome = await createVoucherBatch(
        ctx,
        {
          points: body.points as number,
          count: body.count as number,
          maxUses: body.maxUses as number | undefined,
          expiresAt: (body.expiresAt ?? null) as number | null,
          note: typeof body.note === 'string' ? body.note : '',
        },
        actor
      )
      return json(200, { ok: true, ...outcome })
    }

    if (ctx.method === 'POST' && segs[0] === 'vouchers' && segs.length === 3 && segs[2] === 'status') {
      const body = (ctx.body ?? {}) as Record<string, unknown>
      const status = typeof body.status === 'string' ? body.status.trim() : ''
      const outcome = await setVoucherStatus(ctx, segs[1], status, actor)
      return json(200, { ok: true, ...outcome })
    }

    if (ctx.method === 'POST' && segs[0] === 'grants' && segs.length === 1) {
      const body = (ctx.body ?? {}) as Record<string, unknown>
      const outcome = await manualGrant(
        ctx,
        {
          owner: typeof body.owner === 'string' ? body.owner : '',
          points: body.points as number,
          requestId: typeof body.requestId === 'string' ? body.requestId : '',
          note: typeof body.note === 'string' ? body.note : '',
        },
        actor
      )
      return json(200, { ok: true, ...outcome })
    }

    return json(404, { ok: false, error: 'OPS_ROUTE_NOT_FOUND', message: '接口不存在' })
  } catch (error) {
    return mapError(error)
  }
}

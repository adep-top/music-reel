// PAY-11 每日资金对账与补单（受保护端点）：
//   POST /api/points-reconcile/run     运行对账（body {date?,from?,to?,orderId?,platformOrderNo?}）
//   POST /api/points-reconcile/repair  单笔重查 / 幂等补入账（body {orderId, mode:'recheck'|'credit'}）
//   GET  /api/points-reconcile/runs    对账运行列表（只读，分页）
//   GET  /api/points-reconcile/latest   最近一次对账（只读）
//   GET  /api/points-reconcile/runs/:id 指定对账详情（只读，diffs 受上限）
// 鉴权：所有路由仅认 `x-reconcile-secret`（env POINTS_RECONCILE_SECRET，fallback POINTS_ADMIN_SECRET），
// 常量时间比较；不接受 x-visitor-id / 会话替代。响应 no-store；错误统一 {ok:false,error,message}。
import { pathSegments } from './_shared/util'
import {
  ReconcileError,
  getRunWithDiffs,
  latestRun,
  listRuns,
  reconcileSecretConfigured,
  reconcileSecretMatches,
  repairOrder,
  resolveReconcileConfig,
  runReconciliation,
  type ReconcileRunInput,
} from './_shared/reconcile'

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

/** 鉴权守卫：未配置 503 `RECONCILE_NOT_CONFIGURED`；缺失/错误 401 `RECONCILE_UNAUTHORIZED`。 */
function authGuard(ctx: AdepContext) {
  if (!reconcileSecretConfigured(ctx)) {
    return json(503, { ok: false, error: 'RECONCILE_NOT_CONFIGURED', message: '对账端点密钥未配置' })
  }
  const provided = headerOf(ctx, 'x-reconcile-secret')
  if (!provided || !reconcileSecretMatches(ctx, provided)) {
    return json(401, { ok: false, error: 'RECONCILE_UNAUTHORIZED', message: '未授权的对账请求' })
  }
  return null
}

function mapError(error: unknown) {
  if (error instanceof ReconcileError) {
    return json(error.status, { ok: false, error: error.code, message: error.message })
  }
  return json(502, { ok: false, error: 'RECONCILE_PLATFORM_ERROR', message: '对账服务暂时不可用，请稍后重试' })
}

function strParam(raw: unknown): string {
  const v = Array.isArray(raw) ? raw[0] : raw
  return typeof v === 'string' ? v.trim() : ''
}

export default async function pointsReconcile(ctx: AdepContext) {
  const segs = pathSegments(ctx, 'points-reconcile')

  // ---------- POST /run ----------
  if (ctx.method === 'POST' && segs[0] === 'run' && segs.length === 1) {
    const guard = authGuard(ctx)
    if (guard) return guard
    const body = (ctx.body ?? {}) as Record<string, unknown>
    try {
      const outcome = await runReconciliation(ctx, 'manual', {
        date: typeof body.date === 'string' ? body.date : undefined,
        from: body.from as ReconcileRunInput['from'],
        to: body.to as ReconcileRunInput['to'],
        orderId: typeof body.orderId === 'string' ? body.orderId : undefined,
        platformOrderNo: typeof body.platformOrderNo === 'string' ? body.platformOrderNo : undefined,
      })
      if (outcome.skipped) {
        return json(200, {
          ok: true,
          skipped: true,
          locked: outcome.locked ?? false,
          disabled: outcome.disabled ?? false,
          reason: outcome.reason,
        })
      }
      const report = outcome.report!
      return json(200, {
        ok: true,
        run: report.run,
        summary: report.summary,
        diffCount: report.run.diffCount,
        newDiffCount: report.run.newDiffCount,
        alertedCount: report.alertedCount,
        diffs: report.diffs,
      })
    } catch (error) {
      return mapError(error)
    }
  }

  // ---------- POST /repair ----------
  if (ctx.method === 'POST' && segs[0] === 'repair' && segs.length === 1) {
    const guard = authGuard(ctx)
    if (guard) return guard
    const body = (ctx.body ?? {}) as Record<string, unknown>
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : ''
    const mode = body.mode === 'credit' ? 'credit' : 'recheck'
    try {
      const res = await repairOrder(ctx, { orderId, mode })
      return json(200, { ok: true, ...res })
    } catch (error) {
      return mapError(error)
    }
  }

  // ---------- GET /runs ----------
  if (ctx.method === 'GET' && segs[0] === 'runs' && segs.length === 1) {
    const guard = authGuard(ctx)
    if (guard) return guard
    const q = (ctx.query ?? {}) as Record<string, unknown>
    const result = await listRuns(ctx, { limit: strParam(q.limit), offset: strParam(q.offset) })
    return json(200, { ok: true, ...result })
  }

  // ---------- GET /latest ----------
  if (ctx.method === 'GET' && segs[0] === 'latest' && segs.length === 1) {
    const guard = authGuard(ctx)
    if (guard) return guard
    const run = await latestRun(ctx)
    return json(200, { ok: true, run })
  }

  // ---------- GET /runs/:id ----------
  if (ctx.method === 'GET' && segs[0] === 'runs' && segs.length === 2) {
    const guard = authGuard(ctx)
    if (guard) return guard
    const cfg = resolveReconcileConfig(ctx)
    const result = await getRunWithDiffs(ctx, segs[1], cfg.maxDiffs)
    if (!result) return json(404, { ok: false, error: 'RECONCILE_RUN_NOT_FOUND', message: '对账记录不存在' })
    return json(200, { ok: true, ...result })
  }

  return json(405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: '不支持的请求' })
}

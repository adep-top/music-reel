// AI 音乐生成进度与预计剩余时间（P2-82）。
// 不依赖新增数据库列：由 songs 行已有字段（status / external_id / created_at）+ provider feed 可选进度算出。
// 服务商（Suno 兼容桥接 / MiniMax Music3）通常不回百分比，此时用「按已用时间的单调渐近曲线」给出
// 诚实标注的估算进度与预计剩余时间；若 feed 返回 progress / eta，则优先采用真值。

export type AiGenStage = 'submitting' | 'composing' | 'ready' | 'failed'

export interface AiGenRowLike {
  status: string
  external_id?: string | null
  created_at?: number | null
}

export interface AiProviderProgressLike {
  /** 服务商进度 0–100（可选；桥接未提供时为 null） */
  progress?: number | null
  /** 服务商预计剩余秒数（可选） */
  etaSec?: number | null
}

export interface AiGenProgress {
  stage: AiGenStage
  /** 0–100 整数；running 阶段封顶 92，绝不提前报 100% */
  pct: number
  /** 预计剩余秒数（running）；完成 / 失败为 null */
  etaSec: number | null
  /** 已等待秒数（真实墙钟：now - created_at） */
  elapsedSec: number
  /** 进度与剩余时间是否为时间估算（provider 未提供真值时为 true，前端须标「预计」） */
  estimated: boolean
  /** 服务商真值进度 0–100（无则 null） */
  providerPct: number | null
  /** 服务商真值剩余秒数（无则 null） */
  providerEtaSec: number | null
  /** 估算基准总耗时（秒） */
  targetSec: number
}

/** 站点统一 AI 音乐服务的典型耗时基线（实测 1–3 分钟，中位约 95 秒）。 */
export const AI_GEN_TARGET_SEC = 95
/** 估算剩余时间的展示上限，避免慢队列给出离谱数字。 */
export const AI_GEN_MAX_ETA_SEC = 240

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}

function toFinite(n: unknown): number | null {
  const v = Number(n)
  return Number.isFinite(v) ? v : null
}

/**
 * 计算一次生成任务的进度快照。
 * @param row songs 行（或等价对象）
 * @param nowMs 当前毫秒时间戳（便于单测注入假时钟）
 * @param provider 最近一次 provider feed 的可选进度信息
 */
export function calcAiProgress(
  row: AiGenRowLike,
  nowMs: number = Date.now(),
  provider?: AiProviderProgressLike | null,
): AiGenProgress {
  const createdAt = toFinite(row.created_at)
  const elapsedSec = createdAt === null ? 0 : Math.max(0, Math.floor((nowMs - createdAt) / 1000))
  const providerPctRaw = toFinite(provider?.progress)
  const providerPct = providerPctRaw === null ? null : clamp(Math.round(providerPctRaw), 0, 100)
  const providerEtaRaw = toFinite(provider?.etaSec)
  const providerEtaSec = providerEtaRaw === null ? null : clamp(Math.round(providerEtaRaw), 0, AI_GEN_MAX_ETA_SEC)

  if (row.status === 'succeeded') {
    return {
      stage: 'ready', pct: 100, etaSec: 0, elapsedSec, estimated: false,
      providerPct, providerEtaSec, targetSec: AI_GEN_TARGET_SEC,
    }
  }
  if (row.status === 'failed') {
    return {
      stage: 'failed', pct: 0, etaSec: null, elapsedSec, estimated: false,
      providerPct, providerEtaSec, targetSec: AI_GEN_TARGET_SEC,
    }
  }

  // 单调渐近曲线：0s→6%、30s→39%、60s→59%、95s→72%、180s→86%、∞→90%。
  // 保证随真实等待时间持续前进（消除「卡住不动」的转圈感），但绝不假装已完成。
  const estPct = clamp(Math.round(6 + 84 * (1 - Math.exp(-elapsedSec / 60))), 6, 90)
  const hasProviderPct = providerPct !== null
  const pct = hasProviderPct
    ? clamp(Math.round(8 + providerPct * 0.84), 8, 92)
    : estPct
  // 超过基线后按已用时间的 15% 给出「预计还需」，不显示 0 秒或负数。
  const estEta = elapsedSec < AI_GEN_TARGET_SEC
    ? Math.max(5, Math.round(AI_GEN_TARGET_SEC - elapsedSec))
    : clamp(Math.round(elapsedSec * 0.15), 5, 60)
  const etaSec = providerEtaSec !== null ? Math.max(1, providerEtaSec) : estEta

  return {
    stage: row.external_id ? 'composing' : 'submitting',
    pct,
    etaSec,
    elapsedSec,
    // provider 给了进度或 ETA 即为真值；仅时间估算时必须标「预计」
    estimated: !(hasProviderPct || providerEtaSec !== null),
    providerPct,
    providerEtaSec,
    targetSec: AI_GEN_TARGET_SEC,
  }
}

/** 从 provider feed 响应里尽力提取进度 / 剩余秒数（字段名兼容常见 Suno 桥接变体）。 */
export function providerProgressFromFeed(feed: Record<string, unknown>): AiProviderProgressLike {
  const pct = toFinite(feed.progress ?? feed.progress_pct ?? feed.percent ?? feed.percentage)
  const eta = toFinite(feed.eta_seconds ?? feed.eta ?? feed.remaining_seconds ?? feed.etaSec)
  return {
    progress: pct === null ? null : clamp(pct, 0, 100),
    etaSec: eta === null ? null : clamp(eta, 0, AI_GEN_MAX_ETA_SEC),
  }
}

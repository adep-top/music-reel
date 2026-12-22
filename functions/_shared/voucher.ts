// PAY-14 运营后台兑换码底层（仅存哈希、不落明文）：云函数 points（兑换）与 points-ops（后台）共用。
import { hashToken } from './identity'
import { now } from './util'

export const VOUCHER_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const VOUCHER_CODE_RE = /^MR-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/
export const VOUCHER_MAX_BATCH = 50

export interface OpsVoucherRow {
  id: string
  code_hash: string
  code_mask: string
  points: number
  max_uses: number
  used_count: number
  status: string
  note: string | null
  batch_id: string | null
  expires_at: number | null
  created_by: string
  created_at: number
  disabled_at: number | null
}

/** 规范化用户输入：去首尾空白、转大写、去空格；不改变连字符结构。 */
export function normalizeVoucherCode(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.trim().toUpperCase().replace(/\s+/g, '')
}

export function isVoucherCodeFormat(code: string): boolean {
  return VOUCHER_CODE_RE.test(code)
}

/** 生成 `MR-XXXX-XXXX-XXXX`（12 位 32 进制随机字符 ≈ 60bit 熵）。 */
export function genVoucherCode(): string {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  const chars = Array.from(bytes, (b) => VOUCHER_ALPHABET[b % VOUCHER_ALPHABET.length]).join('')
  return `MR-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`
}

export async function hashVoucherCode(code: string): Promise<string> {
  return hashToken(normalizeVoucherCode(code))
}

/** 仅展示掩码：保留前缀与末 4 位（如 MR-****-****-7K2P），不泄露中间字符。 */
export function maskVoucherCode(code: string): string {
  const c = normalizeVoucherCode(code)
  return `MR-****-****-${c.slice(-4)}`
}

/** 按明文 code 查兑换码记录（哈希匹配）；不存在返回 null。 */
export async function findVoucherByCode(ctx: AdepContext, rawCode: string): Promise<OpsVoucherRow | null> {
  const code = normalizeVoucherCode(rawCode)
  if (!isVoucherCodeFormat(code)) return null
  const hash = await hashVoucherCode(code)
  try {
    const row = await ctx.cloud.db.table('points_ops_vouchers').where('code_hash', hash).first()
    return (row as unknown as OpsVoucherRow) || null
  } catch {
    return null
  }
}

/** 是否至少存在一张仍在有效期内的 active 兑换码（用于 GET /api/points 的 redeemEnabled）。 */
export async function hasActiveOpsVoucher(ctx: AdepContext): Promise<boolean> {
  try {
    const rows = await ctx.cloud.db.table('points_ops_vouchers').where('status', 'active').limit(100).get()
    const ts = now()
    return (rows || []).some((r) => r.expires_at == null || Number(r.expires_at) > ts)
  } catch {
    return false
  }
}

/** 管理端返回格式：绝不包含 code_hash / 明文 code。 */
export function voucherDto(row: Record<string, unknown>) {
  const maxUses = Number(row.max_uses ?? 0)
  const usedCount = Number(row.used_count ?? 0)
  const expiresAt = row.expires_at == null ? null : Number(row.expires_at)
  const nowTs = now()
  const expired = expiresAt != null && expiresAt <= nowTs
  return {
    id: String(row.id),
    codeMask: String(row.code_mask || ''),
    points: Number(row.points ?? 0),
    maxUses,
    usedCount,
    remainingUses: maxUses === 0 ? null : Math.max(0, maxUses - usedCount),
    status: String(row.status || 'active'),
    effectiveStatus: expired ? 'expired' : String(row.status || 'active'),
    note: row.note ?? '',
    batchId: row.batch_id ?? '',
    expiresAt,
    createdBy: String(row.created_by || 'ops'),
    createdAt: Number(row.created_at ?? 0),
    disabledAt: row.disabled_at == null ? null : Number(row.disabled_at),
  }
}

// verify:all 串行/并行开关解析（纯函数，表驱动；CLI 优先，非法值 fail loud）。
//
// 语义（不设 = 并行，默认）：
//   CLI `--serial`            → 串行（CLI 优先，压过 env）
//   VERIFY_ALL_SERIAL=1/true/yes/on → 串行
//   VERIFY_ALL_SERIAL=0/false/no/off → 并行
//   不设 / 空串               → 并行
//   其它取值                 → serial=null + error，由调用方显式报错退出，
//                              不允许静默当成某一态（审计 P0-1：旧实现 /^(0|false|no|off)$/i
//                              把 0 解析成串行，与文档口径相反，污染了整轮测量）。
export function parseSerialMode({ args = [], env = {} } = {}) {
  const raw = env.VERIFY_ALL_SERIAL
  if (args.includes('--serial')) return { serial: true, source: 'cli', raw: null }
  if (raw === undefined || raw === '') return { serial: false, source: 'unset', raw: null }
  const v = String(raw).trim().toLowerCase()
  if (/^(1|true|yes|on)$/.test(v)) return { serial: true, source: 'env', raw }
  if (/^(0|false|no|off)$/.test(v)) return { serial: false, source: 'env', raw }
  return {
    serial: null, source: 'invalid', raw,
    error: `VERIFY_ALL_SERIAL 取值非法：${JSON.stringify(raw)}（串行用 1/true/yes/on 或 --serial；并行用 0/false/no/off 或不设）`,
  }
}

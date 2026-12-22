// 支付/积分只读线上冒烟（PAY-10）：只发 GET、只创建临时只读访客标识，不产生订单/流水/发票数据。
// 用法：bun scripts/verify/smoke-points-prod.mjs [--base=https://music-reel.adep.top] [--timeout=15000] [--out=output/points-smoke.json]
// 退出码：0 全部通过；1 有断言失败或网络错误。不打印任何密钥/token/游客原始 cookie。
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const m = /^--([^=]+)=(.*)$/.exec(arg)
    return m ? [m[1], m[2]] : [arg.replace(/^--/, ''), 'true']
  })
)
const base = String(args.base || 'https://music-reel.adep.top').replace(/\/+$/, '')
const timeoutMs = Math.max(3000, Number(args.timeout || 15000))
const outPath = args.out || ''
const visitor = `smoke_points_ro_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

const results = []
function check(name, pass, detail = '') {
  results.push({ name, pass: !!pass, detail: String(detail).slice(0, 240) })
}

async function get(path, headers = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${base}${path}`, {
      method: 'GET',
      headers: { 'x-visitor-id': visitor, ...headers },
      signal: ctrl.signal,
    })
    const text = await res.text()
    let body = null
    try { body = JSON.parse(text) } catch { body = null }
    return { status: res.status, body, text }
  } catch (error) {
    return { status: 0, body: null, text: '', error: String(error?.message || error) }
  } finally {
    clearTimeout(timer)
  }
}

function status(name, res, expected = 200) {
  check(`${name} HTTP ${expected}`, res.status === expected, res.status === expected ? '' : `got ${res.status} ${res.text.slice(0, 120)}`)
}

// 1) 积分概览（游客空态）
{
  const res = await get('/api/points')
  status('GET /api/points', res)
  const b = res.body || {}
  check('points.ok', b.ok === true)
  check('points.balance number >= 0', Number.isFinite(Number(b.balance)) && Number(b.balance) >= 0, `balance=${b.balance}`)
  check('points.orders array', Array.isArray(b.orders))
  check('points.ledger array', Array.isArray(b.ledger))
  check('points.pricing.aiMusicCost number', Number.isFinite(Number(b.pricing?.aiMusicCost)), `cost=${b.pricing?.aiMusicCost}`)
  check('points.expiry object', !!b.expiry && typeof b.expiry === 'object' && Number.isFinite(Number(b.expiry.expireDays)))
  check('points.redeemEnabled boolean', typeof b.redeemEnabled === 'boolean')
}

// 2) 订单 / 流水 / 汇总只读
{
  const res = await get('/api/points/orders?limit=5')
  status('GET /api/points/orders', res)
  const b = res.body || {}
  check('orders.items array', Array.isArray(b.items))
  check('orders.total number', Number.isFinite(Number(b.total)))
}
{
  const res = await get('/api/points/ledger?limit=5')
  status('GET /api/points/ledger', res)
  const b = res.body || {}
  check('ledger.items array', Array.isArray(b.items))
  check('ledger.balance number', Number.isFinite(Number(b.balance)))
}
{
  const res = await get('/api/points/ledger-summary')
  status('GET /api/points/ledger-summary', res)
  const b = res.body || {}
  check('summary.ok', b.ok === true)
  check('summary.count number', Number.isFinite(Number(b.count)))
}

// 3) 发票只读空态
{
  const res = await get('/api/invoices/titles')
  status('GET /api/invoices/titles', res)
  check('invoice titles array', Array.isArray(res.body?.titles))
}
{
  const res = await get('/api/invoices')
  status('GET /api/invoices', res)
  check('invoice applications array', Array.isArray(res.body?.applications))
}
{
  const res = await get('/api/invoices/eligible-orders')
  status('GET /api/invoices/eligible-orders', res)
  check('invoice eligible orders array', Array.isArray(res.body?.orders))
}

// 4) 账号登录态只读（不创建会话）
{
  const res = await get('/api/auth/me')
  status('GET /api/auth/me', res)
  check('auth.me ok', res.body?.ok === true)
  check('auth.me loggedIn boolean', typeof res.body?.loggedIn === 'boolean')
  check('auth.me loginEnabled boolean', typeof res.body?.loginEnabled === 'boolean')
}
{
  const state = `smoke${Date.now().toString(36)}`
  const redirect = encodeURIComponent(`${base}/auth/callback`)
  const res = await get(`/api/auth/adep/start?redirectUri=${redirect}&state=${state}`)
  status('GET /api/auth/adep/start', res)
  const b = res.body || {}
  check('auth.start ok', b.ok === true)
  check('auth.start state echo', b.state === state)
  let url = null
  try { url = new URL(String(b.url || '')) } catch { url = null }
  check('auth.start platform authorize url', !!url && /\/api\/v1\/projects\/[^/]+\/auth\/authorize$/.test(url.pathname) && url.searchParams.get('state') === state)
  check('auth.start url has no api key', !String(b.url || '').includes('API_KEY') && !String(b.url || '').includes('Bearer'))
  check('auth.start url no token', !String(b.url || '').includes('mrs_'))
}

// 5) 无效会话必须 401 且不回落游客态（只读）
{
  const res = await get('/api/points', { 'x-adep-session': 'mrs_invalid_smoke_token' })
  status('invalid session rejected', res, 401)
  check('invalid session code', res.body?.error === 'SESSION_INVALID')
}

// 6) 首页静态可达
{
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${base}/`, { method: 'GET', signal: ctrl.signal })
    const html = await res.text()
    check('home HTTP 200', res.status === 200, `status=${res.status}`)
    check('home html has app bundle', /assets\/index-[A-Za-z0-9_-]+\.js/.test(html))
  } catch (error) {
    check('home reachable', false, String(error?.message || error))
  } finally {
    clearTimeout(timer)
  }
}

const failed = results.filter((r) => !r.pass)
const report = {
  ok: failed.length === 0,
  base,
  checkedAt: new Date().toISOString(),
  total: results.length,
  passed: results.length - failed.length,
  failed: failed.length,
  failures: failed,
  results,
}
if (outPath) {
  try {
    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, JSON.stringify(report, null, 2))
  } catch (error) {
    console.error(`写入报告失败: ${error?.message || error}`)
  }
}
console.log(JSON.stringify({ ok: report.ok, base, total: report.total, passed: report.passed, failed: report.failed, failures: report.failures }, null, 2))
process.exit(report.ok ? 0 : 1)
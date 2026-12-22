#!/usr/bin/env node
/**
 * 配置 adep 平台「公众号关注奖励 / 每日签到」的应用凭据（写入本地 .env + 线上平台项目 env）。
 *
 * 凭据来源：adep 平台 super_admin 调
 *   POST /api/v1/admin/wechat/app-rewards/apps
 *   body {"appKey":"music-reel","name":"Music Reel","followPoints":25,"checkinPoints":2}
 * 响应里的 secret 只出现一次，平台只存 sha256 摘要；丢了只能走
 *   PATCH /api/v1/admin/wechat/app-rewards/apps/music-reel  body {"rotateSecret":true}
 * 轮换后重跑本脚本。
 *
 * 用法：
 *   ADEP_MP_REWARDS_APP_SECRET=<secret> node scripts/set-mp-rewards-secret.mjs --all
 *   node scripts/set-mp-rewards-secret.mjs --all        # 交互式输入（不回显）
 *   可选 --local / --prod 单独写；环境变量 ADEP_MP_REWARDS_BASE_URL / ADEP_MP_REWARDS_APP_KEY 可覆盖缺省。
 *
 * 纪律：
 * 1. 两处一次写对：本地 .env + 线上项目 env（environment=prod）；
 * 2. secret 标记 isSecret=true，回读只给掩码；脚本不回显明文；
 * 3. 线上写入复用 CLI 登录态（~/.adep/credentials.d/），单键 upsert，结束时校验无原有键丢失。
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PROJECT_SLUG = 'music-reel'

const args = process.argv.slice(2)
const wantLocal = args.includes('--local') || args.includes('--all')
const wantProd = args.includes('--prod') || args.includes('--all')
if (!wantLocal && !wantProd) {
  console.error('用法：node scripts/set-mp-rewards-secret.mjs [--local] [--prod] [--all]')
  process.exit(1)
}

const BASE_URL = (process.env.ADEP_MP_REWARDS_BASE_URL || 'https://adep.top').trim()
const APP_KEY = (process.env.ADEP_MP_REWARDS_APP_KEY || 'music-reel').trim()

function promptSecret() {
  const fromEnv = process.env.ADEP_MP_REWARDS_APP_SECRET
  if (fromEnv && fromEnv !== '') return Promise.resolve(fromEnv.trim())
  if (!process.stdin.isTTY) {
    return Promise.reject(
      new Error('非交互环境：请用环境变量传入 ADEP_MP_REWARDS_APP_SECRET')
    )
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  return new Promise((resolve, reject) => {
    process.stdout.write('请输入 adep 平台应用 secret（输入不回显）: ')
    const stdin = process.stdin
    stdin.setRawMode?.(true)
    let buf = ''
    const onData = (chunk) => {
      const s = chunk.toString('utf8')
      if (s === '\n' || s === '\r' || s === '\u0004') {
        stdin.setRawMode?.(false)
        process.stdout.write('\n')
        rl.close()
        resolve(buf.trim())
        return
      }
      if (s === '\u0003') {
        stdin.setRawMode?.(false)
        process.stdout.write('\n')
        rl.close()
        reject(new Error('已取消'))
        return
      }
      if (s === '\u007f' || s === '\b') {
        buf = buf.slice(0, -1)
        return
      }
      buf += s
    }
    stdin.on('data', onData)
  })
}

/* ---------------- 本地 .env ---------------- */

function writeLocal(secret) {
  const file = join(ROOT, '.env')
  let text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const setKey = (key, value) => {
    const line = `${key}=${value}`
    const re = new RegExp(`^${key}=.*$`, 'm')
    if (re.test(text)) text = text.replace(re, line)
    else text = text.replace(/\n*$/, '\n') + line + '\n'
  }
  setKey('ADEP_MP_REWARDS_BASE_URL', BASE_URL)
  setKey('ADEP_MP_REWARDS_APP_KEY', APP_KEY)
  setKey('ADEP_MP_REWARDS_APP_SECRET', secret)
  writeFileSync(file, text, { mode: 0o600 })
  return file
}

/* ---------------- 线上平台项目 env ---------------- */

function loadCredentials() {
  const dir = join(homedir(), '.adep', 'credentials.d')
  const currentFile = join(dir, 'current')
  if (!existsSync(currentFile)) {
    throw new Error('未找到 CLI 凭据：先跑 `npx adep login -e <邮箱>`')
  }
  const slot = readFileSync(currentFile, 'utf8').trim()
  const file = join(dir, `${slot}.json`)
  if (!existsSync(file)) throw new Error(`凭据槽 ${slot} 不存在`)
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  const token = Buffer.from(String(raw.encodedToken ?? ''), 'base64').toString('utf8')
  if (token === '') throw new Error('凭据槽里没有 token，重新登录')
  const server = String(raw.server ?? '').replace(/\/$/, '')
  const headers =
    raw.authType === 'bearer'
      ? { authorization: `Bearer ${token}` }
      : { cookie: `${raw.cookieName ?? '__Secure-better-auth.session_token'}=${token}` }
  return { server, headers }
}

async function platformApi(credentials, path, init = {}) {
  const response = await fetch(`${credentials.server}/api${path}`, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...credentials.headers,
      ...(init.headers ?? {}),
    },
  })
  const text = await response.text()
  let parsed = null
  try {
    parsed = text === '' ? null : JSON.parse(text)
  } catch {
    throw new Error(`${path} 返回非 JSON（HTTP ${response.status}）：${text.slice(0, 160)}`)
  }
  if (!response.ok) {
    const code = parsed?.error?.code ?? parsed?.code ?? `HTTP_${response.status}`
    throw new Error(`${path} 失败：${code} ${parsed?.error?.message ?? parsed?.message ?? ''}`.trim())
  }
  return parsed
}

async function projectId(credentials) {
  const res = await platformApi(credentials, '/v1/projects')
  const list = Array.isArray(res?.projects)
    ? res.projects
    : Array.isArray(res?.data)
      ? res.data
      : (res?.data?.items ?? [])
  const hit = list.find((p) => p.slug === PROJECT_SLUG)
  if (!hit) throw new Error(`项目 ${PROJECT_SLUG} 不在可访问列表里`)
  return hit.id
}

async function writeProd(secret) {
  const credentials = loadCredentials()
  const id = await projectId(credentials)
  const base = `/v1/projects/${id}/env`
  const before = await platformApi(credentials, `${base}?environment=prod`)
  const beforeKeys = (before?.vars ?? []).map((v) => v.key)

  for (const [key, value, isSecret] of [
    ['ADEP_MP_REWARDS_BASE_URL', BASE_URL, false],
    ['ADEP_MP_REWARDS_APP_KEY', APP_KEY, false],
    ['ADEP_MP_REWARDS_APP_SECRET', secret, true],
  ]) {
    await platformApi(credentials, `${base}?environment=prod`, {
      method: 'POST',
      body: JSON.stringify({ environment: 'prod', key, value, isSecret }),
    })
  }

  const after = await platformApi(credentials, `${base}?environment=prod`)
  const afterKeys = (after?.vars ?? []).map((v) => v.key)
  const lost = beforeKeys.filter((k) => !afterKeys.includes(k))
  return { total: afterKeys.length, lost }
}

/* ---------------- 主流程 ---------------- */

const secret = await promptSecret().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
if (!secret || secret.length < 16) {
  console.error('secret 看起来不完整（长度不足 16）。已中止，未写入任何地方。')
  process.exit(1)
}

if (wantLocal) {
  const file = writeLocal(secret)
  console.log(`✓ 本地已写入 ${file}（权限 600，已 gitignore）`)
}

if (wantProd) {
  const { total, lost } = await writeProd(secret)
  console.log(`✓ 线上平台项目 env 已写入（environment=prod，共 ${total} 个键）`)
  if (lost.length > 0) {
    console.error(`✗ 警告：原有键丢失：${lost.join(', ')} —— 请检查平台配置`)
    process.exit(1)
  }
}

console.log('')
console.log('下一步：')
if (wantLocal) console.log('  · 本地调试：重启 bun run dev（.env 改动需重启才装载）')
if (wantProd) console.log('  · 线上生效：重新发布云函数（points 函数已新增 mp-* 路由；出网白名单需含 adep.top）')
console.log('  · 平台前提：adep 已开启 WECHAT_MP_ENABLED 且公众号 AppID/Secret 已配置')
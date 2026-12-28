// 运维11 / v3.122：release 链路 fake-ip DNS 兜底——共享决策与子进程 env 注入层。
// 口径：
// - 只在「本机解析落在 fake-ip 段 198.18.0.0/15」或显式 env 强制时才启用；解析正常（公网 IP）完全不动，行为与现状一致。
// - 补丁本体在 `dns-patch.cjs`（CJS，可被 `--require` 预加载；node 子进程经 NODE_OPTIONS 注入，bun 子进程忽略 NODE_OPTIONS 见文档边界说明）。
// - 开关 / 目标 IP / 映射域名集全部支持 env 覆盖；非法值可读报错（stderr）后安全回落默认，不抛中断发布。
import { createRequire } from 'node:module'
import { join, dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promises as dnsPromises } from 'node:dns'

export const DEFAULT_TARGET = '47.119.137.242'
export const DEFAULT_HOSTS = ['adep.top', 'music-reel.adep.top', 'www.adep.top']
// fake-ip 段：Clash TUN / 路由器 fake-ip 常用 198.18.0.0/15（198.18.0.0 – 198.19.255.255）。
export const FAKE_IP_CIDR = '198.18.0.0/15'

const OFF_RE = /^(0|false|no|off|disabled)$/i
const ON_RE = /^(1|true|yes|on|enabled)$/i

/** 解析补丁脚本绝对路径（与本文件同目录的 dns-patch.cjs）。 */
export function patchPath() {
  return join(dirname(fileURLToPath(import.meta.url)), 'dns-patch.cjs')
}

/** 读取总开关：'off' | 'on' | 'auto'；未设置/空值 = auto；非法值 warn 后回落 auto。 */
export function parseSwitch(env = process.env) {
  const raw = (env.RELEASE_DNS_PATCH || '').trim()
  if (!raw) return 'auto'
  if (OFF_RE.test(raw)) return 'off'
  if (ON_RE.test(raw)) return 'on'
  console.warn(`[dns-patch] RELEASE_DNS_PATCH=${JSON.stringify(raw)} 非法，回落 auto（可取值 0/1/true/false/on/off）。`)
  return 'auto'
}

/** 校验 IPv4 字面量；非法返回 null。 */
export function isValidIpv4(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip || '')
  if (!m) return false
  return m.slice(1).every((n) => Number(n) <= 255)
}

/** 读取目标固定 IP；非法 warn 后回落默认 47.119.137.242。兼容旧别名 RELEASE_FAKE_IP_TARGET。 */
export function parseTarget(env = process.env) {
  const raw = (env.RELEASE_DNS_PATCH_TARGET || env.RELEASE_FAKE_IP_TARGET || '').trim()
  if (!raw) return DEFAULT_TARGET
  if (isValidIpv4(raw)) return raw
  console.warn(`[dns-patch] RELEASE_DNS_PATCH_TARGET=${JSON.stringify(raw)} 非法 IPv4，回落默认 ${DEFAULT_TARGET}。`)
  return DEFAULT_TARGET
}

/** 读取映射域名集（逗号分隔）；空/非法回落默认集。 */
export function parseHosts(env = process.env) {
  const raw = (env.RELEASE_DNS_PATCH_HOSTS || '').trim()
  if (!raw) return [...DEFAULT_HOSTS]
  const hosts = raw.split(',').map((h) => h.trim()).filter(Boolean)
  if (!hosts.length) {
    console.warn(`[dns-patch] RELEASE_DNS_PATCH_HOSTS 解析为空，回落默认集。`)
    return [...DEFAULT_HOSTS]
  }
  return hosts
}

/** IPv4 是否落在 198.18.0.0/15（fake-ip 段）。 */
export function isFakeIp(ip) {
  if (!isValidIpv4(ip)) return false
  const [a, b] = ip.split('.').map(Number)
  return a === 198 && b >= 18 && b <= 19
}

/**
 * 用原始解析器（未打补丁）解析给定域名集，收集 { host, ips, error }。
 * 解析失败不算 fake-ip（安全侧：看不清就不劫持）。
 */
export async function resolveHosts(hosts) {
  const out = {}
  for (const host of hosts) {
    try {
      const r = await dnsPromises.lookup(host, { all: true })
      out[host] = { ips: (r || []).map((x) => x.address), error: null }
    } catch (e) {
      out[host] = { ips: [], error: String(e?.message || e) }
    }
  }
  return out
}

/**
 * 决策是否启用兜底。
 * @param {object} o
 * @param {'off'|'on'|'auto'} o.switchMode
 * @param {string} o.target 目标固定 IP
 * @param {string[]} o.hosts 映射域名集
 * @param {Record<string,{ips:string[],error:string|null}>} [o.detection] resolveHosts 结果
 * @returns {{enabled:boolean, reason:'disabled'|'forced'|'fake-ip'|'not-fake-ip'|'resolve-error', target:string, hosts:string[], ips:Record<string,string[]>}}
 */
export function decide({ switchMode, target, hosts, detection }) {
  const ips = Object.fromEntries(Object.entries(detection || {}).map(([h, v]) => [h, v.ips]))
  if (switchMode === 'off') {
    return { enabled: false, reason: 'disabled', target, hosts: [...hosts], ips }
  }
  if (switchMode === 'on') {
    return { enabled: true, reason: 'forced', target, hosts: [...hosts], ips }
  }
  // auto：任一映射域名解析到 fake-ip 段即启用；全部公网 IP 不启用；解析失败回落不启用。
  const entries = Object.entries(detection || {})
  if (!entries.length) return { enabled: false, reason: 'resolve-error', target, hosts: [...hosts], ips }
  const fake = entries.filter(([, v]) => v.ips.some(isFakeIp))
  if (fake.length) {
    return { enabled: true, reason: 'fake-ip', target, hosts: [...hosts], ips }
  }
  const errored = entries.filter(([, v]) => v.error)
  if (errored.length === entries.length) {
    return { enabled: false, reason: 'resolve-error', target, hosts: [...hosts], ips }
  }
  return { enabled: false, reason: 'not-fake-ip', target, hosts: [...hosts], ips }
}

/**
 * 把 `--require <补丁路径>` 幂等拼进 NODE_OPTIONS。
 * - 路径含空格时用双引号包住；已有指向同一补丁的 `--require` 先移除，不重复注入。
 * - 保留既有 NODE_OPTIONS 的其它 flag 原样。
 */
export function buildNodeOptions(existing, patchFile) {
  const target = resolvePath(patchFile)
  const tokens = tokenizeNodeOptions(existing || '')
  const kept = []
  let hasRequire = false
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === '--require' || t === '-r') {
      const next = tokens[i + 1]
      if (next && resolvePath(unquote(next)) === target) {
        hasRequire = true
        kept.push(t, next)
        i++
        continue
      }
    } else if (t.startsWith('--require=')) {
      const raw = t.slice('--require='.length)
      if (resolvePath(unquote(raw)) === target) {
        hasRequire = true
        kept.push(t)
        continue
      }
    }
    kept.push(t)
  }
  if (!hasRequire) kept.push('--require', quote(target))
  return kept.join(' ')
}

function unquote(s) {
  return /^"(.*)"$/.test(s) ? s.slice(1, -1) : s
}
function quote(s) {
  return /\s/.test(s) ? `"${s}"` : s
}

/** NODE_OPTIONS 分词：按空白切，尊重双引号包裹；**保留原始引号**，回拼时不破坏既有含空格路径。 */
function tokenizeNodeOptions(s) {
  const out = []
  let cur = '', inQ = false, started = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === '"') { inQ = !inQ; cur += ch; started = true; continue }
    if (/\s/.test(ch) && !inQ) { if (started) { out.push(cur); cur = ''; started = false } continue }
    cur += ch; started = true
  }
  if (started) out.push(cur)
  return out
}

/**
 * 生成子进程 env：启用时把补丁 require 注入 NODE_OPTIONS，并把子开关置 1（补丁脚本据此直接安装，不再二次探测）。
 * 未启用时返回原 env 浅拷贝，不加任何兜底变量。
 */
export function childEnv(baseEnv, decision, patchFile) {
  const env = { ...baseEnv }
  if (!decision.enabled) return env
  env.NODE_OPTIONS = buildNodeOptions(env.NODE_OPTIONS, patchFile)
  env.RELEASE_DNS_PATCH = '1'
  if (decision.target) env.RELEASE_DNS_PATCH_TARGET = decision.target
  if (decision.hosts?.length) env.RELEASE_DNS_PATCH_HOSTS = decision.hosts.join(',')
  return env
}

/** 在当前进程内预加载补丁（仅在决策启用后调用）；返回补丁脚本写入的配置记录。 */
export function installInProcess(patchFile) {
  const require = createRequire(import.meta.url)
  require(patchFile)
  return globalThis.__dnsPatch || null
}

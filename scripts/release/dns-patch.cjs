// 运维11 / v3.122：fake-ip DNS 兜底补丁本体（CJS，可被 `--require` 预加载，也可独立 require）。
// 语义沿用旧 /tmp/adep-dns-patch.cjs：dns.lookup 命中映射域名集返回固定 IP，支持 options.all；其余透传原始解析。
// env 覆盖：
//   RELEASE_DNS_PATCH=0/false/no/off   关闭兜底（不打补丁）
//   RELEASE_DNS_PATCH=1/true/yes/on    强制启用（父进程决策启用后给子进程置 1）
//   未设置                              auto：加载后异步探测，任一映射域名落在 fake-ip 段 198.18.0.0/15 才安装
//   RELEASE_DNS_PATCH_TARGET=<ip>       覆盖固定 IP（旧别名 RELEASE_FAKE_IP_TARGET 同效），默认 47.119.137.242
//   RELEASE_DNS_PATCH_HOSTS=a,b,c       覆盖映射域名集，默认 adep.top,music-reel.adep.top,www.adep.top
// 非法 env 值：stderr 可读告警后安全回落默认，不抛异常。
'use strict'
const dns = require('dns')

const DEFAULT_TARGET = '47.119.137.242'
const DEFAULT_HOSTS = ['adep.top', 'music-reel.adep.top', 'www.adep.top']

const OFF_RE = /^(0|false|no|off|disabled)$/i
const ON_RE = /^(1|true|yes|on|enabled)$/i

function isValidIpv4(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip || '')
  if (!m) return false
  return m.slice(1).every((n) => Number(n) <= 255)
}

function parseSwitch() {
  const raw = (process.env.RELEASE_DNS_PATCH || '').trim()
  if (!raw) return 'auto'
  if (OFF_RE.test(raw)) return 'off'
  if (ON_RE.test(raw)) return 'on'
  console.warn(`[dns-patch] RELEASE_DNS_PATCH=${JSON.stringify(raw)} 非法，回落 auto。`)
  return 'auto'
}

function parseTarget() {
  const raw = (process.env.RELEASE_DNS_PATCH_TARGET || process.env.RELEASE_FAKE_IP_TARGET || '').trim()
  if (!raw) return DEFAULT_TARGET
  if (isValidIpv4(raw)) return raw
  console.warn(`[dns-patch] RELEASE_DNS_PATCH_TARGET=${JSON.stringify(raw)} 非法 IPv4，回落默认 ${DEFAULT_TARGET}。`)
  return DEFAULT_TARGET
}

function parseHosts() {
  const raw = (process.env.RELEASE_DNS_PATCH_HOSTS || '').trim()
  if (!raw) return [...DEFAULT_HOSTS]
  const hosts = raw.split(',').map((h) => h.trim()).filter(Boolean)
  if (!hosts.length) {
    console.warn('[dns-patch] RELEASE_DNS_PATCH_HOSTS 解析为空，回落默认集。')
    return [...DEFAULT_HOSTS]
  }
  return hosts
}

function isFakeIp(ip) {
  if (!isValidIpv4(ip)) return false
  const parts = ip.split('.').map(Number)
  return parts[0] === 198 && parts[1] >= 18 && parts[1] <= 19
}

const switchMode = parseSwitch()
const target = parseTarget()
const hosts = parseHosts()
const MAP = Object.fromEntries(hosts.map((h) => [h, target]))

const origLookup = dns.lookup
let installed = false

function install(reason) {
  if (installed) return
  installed = true
  dns.lookup = function (hostname, options, callback) {
    if (typeof options === 'function') { callback = options; options = {} }
    if (options && typeof options === 'object' && MAP[hostname]) {
      const ip = MAP[hostname]
      if (options.all) {
        return process.nextTick(() => callback(null, [{ address: ip, family: 4 }]))
      }
      return process.nextTick(() => callback(null, ip, 4))
    }
    return origLookup.call(dns, hostname, options, callback)
  }
  globalThis.__dnsPatch = { installed: true, reason, target, hosts, mapped: Object.keys(MAP) }
}

if (switchMode === 'off') {
  globalThis.__dnsPatch = { installed: false, reason: 'disabled', target, hosts }
} else if (switchMode === 'on') {
  install('forced')
} else {
  // auto：异步探测首个映射域名；解析到 fake-ip 段才安装，其余原样透传。
  let settled = false
  const probe = (host) => {
    origLookup.call(dns, host, { all: true }, (err, addrs) => {
      if (settled) return
      const list = (err ? [] : (addrs || []).map((a) => a.address))
      if (list.some(isFakeIp)) { settled = true; install('fake-ip'); return }
      const rest = hosts.slice(hosts.indexOf(host) + 1)
      if (rest.length) probe(rest[0])
      else { settled = true; globalThis.__dnsPatch = { installed: false, reason: 'not-fake-ip', target, hosts } }
    })
  }
  probe(hosts[0])
  globalThis.__dnsPatch = { installed: false, reason: 'auto-probing', target, hosts }
}

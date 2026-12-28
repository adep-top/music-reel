// 运维11 / v3.122：release fake-ip DNS 兜底离线门禁（不联网）。
// 运行：bun run verify:dns-patch
// 断言：
//  ① fake-ip 段判定（198.18.0.0/15 边界）；
//  ② 决策矩阵：fake-ip 启用 / 公网 IP 不启用 / 关闭开关不启用 / 强制启用 / 解析失败不劫持；
//  ③ env 解析：开关 / 目标 IP / 域名集覆盖与非法值安全回落；
//  ④ NODE_OPTIONS 注入幂等（不重复 --require、保留既有 flag、路径含空格加引号）；
//  ⑤ 真实 node 子进程：强制启用时映射域名返回固定 IP（含 all 形态）、非映射域名（localhost）原样透传；
//  ⑥ 反证：检测口径被改坏（fake-ip 判否 / 公网误判）必须红。
import { spawnSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_TARGET, DEFAULT_HOSTS,
  parseSwitch, parseTarget, parseHosts, isFakeIp, decide,
  buildNodeOptions, childEnv, patchPath,
} from '../release/dnsPatch.mjs'

let fails = 0
let passes = 0
function ok(cond, msg) {
  if (cond) { passes++; console.log('  ✓', msg) }
  else { fails++; console.error('  ✗', msg) }
}

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const PATCH = patchPath()

console.log('\n== 1. fake-ip 段判定（198.18.0.0/15） ==')
{
  ok(isFakeIp('198.18.0.150') === true, '198.18.0.150 判为 fake-ip')
  ok(isFakeIp('198.18.0.0') === true, '198.18.0.0 边界起判为 fake-ip')
  ok(isFakeIp('198.19.255.255') === true, '198.19.255.255 边界末判为 fake-ip')
  ok(isFakeIp('198.17.255.255') === false, '198.17.255.255 不在段内')
  ok(isFakeIp('198.20.0.1') === false, '198.20.0.1 不在段内')
  ok(isFakeIp('47.119.137.242') === false, '生产公网 IP 不判 fake-ip')
  ok(isFakeIp('203.0.113.10') === false, '文档段 IP 不判 fake-ip')
  ok(isFakeIp('not-an-ip') === false, '非法字符串不判 fake-ip')
}

console.log('\n== 2. 决策矩阵（纯函数） ==')
{
  const fakeDetect = { 'adep.top': { ips: ['198.18.0.150'], error: null } }
  const realDetect = { 'adep.top': { ips: ['47.119.137.242'], error: null } }
  const errDetect = { 'adep.top': { ips: [], error: 'getaddrinfo ENOTFOUND' } }

  const a = decide({ switchMode: 'auto', target: DEFAULT_TARGET, hosts: DEFAULT_HOSTS, detection: fakeDetect })
  ok(a.enabled === true && a.reason === 'fake-ip', 'auto + fake-ip 解析 → 启用（reason=fake-ip）')

  const b = decide({ switchMode: 'auto', target: DEFAULT_TARGET, hosts: DEFAULT_HOSTS, detection: realDetect })
  ok(b.enabled === false && b.reason === 'not-fake-ip', 'auto + 公网 IP → 不启用（reason=not-fake-ip）')

  const c = decide({ switchMode: 'off', target: DEFAULT_TARGET, hosts: DEFAULT_HOSTS, detection: fakeDetect })
  ok(c.enabled === false && c.reason === 'disabled', 'RELEASE_DNS_PATCH=0 → 不启用（即便探测到 fake-ip）')

  const d = decide({ switchMode: 'on', target: DEFAULT_TARGET, hosts: DEFAULT_HOSTS, detection: realDetect })
  ok(d.enabled === true && d.reason === 'forced', 'RELEASE_DNS_PATCH=1 → 强制启用（reason=forced）')

  const e = decide({ switchMode: 'auto', target: DEFAULT_TARGET, hosts: DEFAULT_HOSTS, detection: errDetect })
  ok(e.enabled === false && e.reason === 'resolve-error', '解析失败 → 不启用（安全侧回落，不劫持）')

  const f = decide({ switchMode: 'auto', target: DEFAULT_TARGET, hosts: DEFAULT_HOSTS, detection: {} })
  ok(f.enabled === false && f.reason === 'resolve-error', '无探测结果 → 不启用（resolve-error）')
}

console.log('\n== 3. env 解析：开关 / 目标 IP / 域名集 ==')
{
  ok(parseSwitch({}) === 'auto', '缺省开关 = auto')
  ok(parseSwitch({ RELEASE_DNS_PATCH: '0' }) === 'off', 'RELEASE_DNS_PATCH=0 → off')
  ok(parseSwitch({ RELEASE_DNS_PATCH: 'false' }) === 'off', 'RELEASE_DNS_PATCH=false → off')
  ok(parseSwitch({ RELEASE_DNS_PATCH: '1' }) === 'on', 'RELEASE_DNS_PATCH=1 → on')
  ok(parseSwitch({ RELEASE_DNS_PATCH: 'on' }) === 'on', 'RELEASE_DNS_PATCH=on → on')
  ok(parseSwitch({ RELEASE_DNS_PATCH: 'garbage' }) === 'auto', '非法开关值回落 auto（可读告警，不抛错）')

  ok(parseTarget({}) === DEFAULT_TARGET, '缺省目标 IP = 默认生产 IP')
  ok(parseTarget({ RELEASE_DNS_PATCH_TARGET: '8.8.8.8' }) === '8.8.8.8', 'RELEASE_DNS_PATCH_TARGET 覆盖生效')
  ok(parseTarget({ RELEASE_FAKE_IP_TARGET: '9.9.9.9' }) === '9.9.9.9', '旧别名 RELEASE_FAKE_IP_TARGET 同效')
  ok(parseTarget({ RELEASE_DNS_PATCH_TARGET: 'nope' }) === DEFAULT_TARGET, '非法目标 IP 安全回落默认')

  ok(JSON.stringify(parseHosts({})) === JSON.stringify(DEFAULT_HOSTS), '缺省域名集 = 默认三域')
  ok(JSON.stringify(parseHosts({ RELEASE_DNS_PATCH_HOSTS: 'a.com, b.com' })) === JSON.stringify(['a.com', 'b.com']), '域名集逗号分隔覆盖生效（去空白）')
  ok(JSON.stringify(parseHosts({ RELEASE_DNS_PATCH_HOSTS: ' , ' })) === JSON.stringify(DEFAULT_HOSTS), '域名集为空回落默认集')
}

console.log('\n== 4. NODE_OPTIONS 注入幂等 ==')
{
  const opt1 = buildNodeOptions('', PATCH)
  ok(opt1.includes('--require') && opt1.includes(PATCH), '空 NODE_OPTIONS 注入补丁 require')
  const opt2 = buildNodeOptions(opt1, PATCH)
  ok((opt2.match(/--require/g) || []).length === 1, '重复注入不产生第二个 --require（幂等）')

  const withOther = '--require /tmp/other.cjs --trace-warnings'
  const opt3 = buildNodeOptions(withOther, PATCH)
  ok(opt3.includes('/tmp/other.cjs'), '既有 --require（其它补丁）保留')
  ok(opt3.includes('--trace-warnings'), '既有其它 flag 保留')
  ok(opt3.includes(PATCH), '本补丁 require 追加')
  const opt4 = buildNodeOptions(buildNodeOptions(withOther, PATCH), PATCH)
  ok((opt4.match(/--require/g) || []).length === 2, '既有其它 require + 本补丁共 2 个，不重复本补丁')

  const spaced = '/Users/My Repo/scripts/release/dns-patch.cjs'
  const opt5 = buildNodeOptions('', spaced)
  ok(opt5.includes(`"${spaced}"`), '路径含空格时双引号包裹')

  // 回归（v3.126）：既有 NODE_OPTIONS 自带含空格、带引号的 --require（如宿主 shim），注入后必须原样保留
  const quotedExisting = '--require="/Applications/CodeBuddy CN.app/Resources/shim.cjs" --trace-warnings'
  const opt6 = buildNodeOptions(quotedExisting, PATCH)
  ok(opt6.includes('--require="/Applications/CodeBuddy CN.app/Resources/shim.cjs"'), '既有带引号含空格 --require 原样保留（不丢引号）')
  ok(opt6.includes('--trace-warnings') && opt6.includes(PATCH), '既有其它 flag 与新增补丁共存')
  ok((opt6.match(/--require/g) || []).length === 2, '既有 require + 本补丁共 2 个')

  // 基线 env 先清掉本进程可能已被 release 注入的 NODE_OPTIONS / RELEASE_DNS_PATCH*，
  // 否则从 fullgate（DNS 兜底启用态）里跑这个门禁时，「未启用不注入」会被父进程环境误伤。
  const baseEnv = { ...process.env, NODE_OPTIONS: '' }
  delete baseEnv.RELEASE_DNS_PATCH
  delete baseEnv.RELEASE_DNS_PATCH_TARGET
  delete baseEnv.RELEASE_DNS_PATCH_HOSTS
  const env = childEnv(baseEnv, { enabled: true, reason: 'fake-ip', target: '203.0.113.10', hosts: ['adep.top'] }, PATCH)
  ok(env.RELEASE_DNS_PATCH === '1', '启用时子进程开关置 1（补丁脚本直接安装，不再二次探测）')
  ok(env.RELEASE_DNS_PATCH_TARGET === '203.0.113.10', '启用时子进程继承目标 IP 覆盖')
  ok(env.RELEASE_DNS_PATCH_HOSTS === 'adep.top', '启用时子进程继承域名集')
  const envOff = childEnv(baseEnv, { enabled: false, reason: 'not-fake-ip', target: DEFAULT_TARGET, hosts: DEFAULT_HOSTS }, PATCH)
  ok(!('NODE_OPTIONS' in envOff) || !envOff.NODE_OPTIONS.includes('dns-patch'), '未启用时子进程不注入补丁 require')
  ok(envOff.RELEASE_DNS_PATCH === undefined, '未启用时子进程不置兜底开关')
}

console.log('\n== 5. 真实 node 子进程：补丁语义（映射固定 / all 形态 / 非映射透传） ==')
{
  const childCode = `
    const dns = require('dns');
    const out = {};
    dns.lookup('adep.top', (e, a) => {
      out.mapped = a; out.mappedErr = e && e.message;
      dns.lookup('adep.top', { all: true }, (e2, a2) => {
        out.all = a2; out.allErr = e2 && e2.message;
        dns.lookup('localhost', (e3, a3) => {
          out.localhost = a3; out.localhostErr = e3 && e3.message;
          out.patch = globalThis.__dnsPatch;
          console.log(JSON.stringify(out));
        });
      });
    });
  `
  const env = { ...process.env, RELEASE_DNS_PATCH: '1', RELEASE_DNS_PATCH_TARGET: '203.0.113.10', RELEASE_DNS_PATCH_HOSTS: 'adep.top', NODE_OPTIONS: '' }
  const r = spawnSync('node', ['--require', PATCH, '-e', childCode], { encoding: 'utf8', env })
  if (r.status !== 0) { fails++; console.error('  ✗ 子进程启动失败：', r.stderr || r.stdout) }
  else {
    let out = null
    try { out = JSON.parse(r.stdout.trim().split('\n').pop()) } catch (e) { fails++; console.error('  ✗ 子进程输出解析失败：', r.stdout) }
    if (out) {
      ok(out.mapped === '203.0.113.10', '映射域名 lookup 返回覆盖目标 IP')
      ok(Array.isArray(out.all) && out.all.length === 1 && out.all[0].address === '203.0.113.10' && out.all[0].family === 4, '映射域名 all:true 返回 [{address, family:4}]')
      ok(!out.mappedErr && !out.allErr, '映射查询无错误回调')
      ok(!out.localhostErr && /^(127\.0\.0\.1|::1)$/.test(String(out.localhost)), '非映射域名 localhost 原样透传（loopback，未被劫持）')
      ok(out.patch && out.patch.installed === true && out.patch.reason === 'forced', '补丁记录 installed=true / reason=forced')
    }
  }
}

console.log('\n== 6. 反证：口径被改坏必须红 ==')
{
  // 若 fake-ip 段边界被改成 198.16/17 等，下面两条必须失败；保留为语义守护。
  ok(isFakeIp('198.18.0.150') === true, '反证：fake-ip 198.18.0.150 仍在段内（改坏即红）')
  ok(isFakeIp('47.119.137.242') === false, '反证：公网 IP 不被误判为 fake-ip（改坏即红）')
  const tampered = decide({ switchMode: 'auto', target: DEFAULT_TARGET, hosts: DEFAULT_HOSTS, detection: { 'adep.top': { ips: ['198.18.0.150'], error: null } } })
  ok(tampered.enabled === true, '反证：fake-ip 探测结果必须导向启用（决策改坏即红）')
}

console.log(`\n门禁结果：${passes} 通过 / ${fails} 失败`)
process.exit(fails ? 1 : 0)

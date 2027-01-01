// P2-50 统一发布入口：bun run release
// 职责：主工作树干净才放行 → 外部发布锁（防并行 agent/多条线同树裸发布互相覆盖）→ 基线身份 →
// 仓库外 detached worktree → 本地构建 → 跟踪文件改动检测 → 标记/chunk 预检 → 上传 → 门禁复核 → 账本 + 身份表。
// --status：纯只读诊断（不改锁、不建 worktree、不上传）：锁持有者判活 / 本发布器 worktree 残留 / 上次发布结果 / 线上 vs HEAD。
// 反证：--simulate-missing-marker=<id> 只在本地预检/线上复核环节把该标记判缺失；--simulate-stale-online-chunk 强制 chunk 身份不符；
//       --simulate-build-fail 模拟构建失败，验证锁与 worktree 被 finally 清理；--simulate-verify-unreachable 模拟平台不可达，验证门禁失败路径；
//       --simulate-abort=<phase> 在指定阶段抛错中断（baseline|worktree|build|precheck|fullgate|upload|verify），验证中断后锁/worktree 可恢复。
// P1-6 完整 verify:all 前置门禁（默认开启）：precheck 后、upload 前在 worktree 内起独立 dev server（空闲端口、
//       sim 数据随 worktree 回收）跑完整 verify:all（DEV_URL 指向该端口，含浏览器段），失败 fatal 中止发布。
// 逃生开关：--skip-full-gate 或 env RELEASE_FULL_GATE=0 跳过门禁，日志/账本/meta 均记 fullGate.status='skipped' 并显式 warn。
// 反证：--simulate-gate-fail 强制门禁失败，验证 upload 前中止、无线上部署、锁/worktree 由 finally 清理。
//       反证均不留生产脏改动、不重复真发布。
import { spawnSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, symlinkSync, copyFileSync, readdirSync, statSync, openSync, closeSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir, hostname } from 'node:os'
import {
  repoRoot, git, readRepoExpectations, platformSiteInfo,
  evaluateIdentity, readLedger, appendLedger, pickSiteIdentity, readLocalManifest, fetchManifest,
  currentRuntime, runtimeCanon,
} from './identity.mjs'
import { assertHygiene } from './static-hygiene.mjs'
import {
  parseSwitch, parseTarget, parseHosts, resolveHosts, decide,
  patchPath as dnsPatchFile, buildNodeOptions, childEnv, installInProcess,
} from './dnsPatch.mjs'

const LOCK_STALE_MS = 20 * 60 * 1000
const RELEASE_BUDGET_MS = 5 * 60 * 1000 // v3.211 发布时长目标：≤5 分钟（仅告警/记账，不阻断发布）
const DEFAULT_BASE = 'https://music-reel.adep.top'
const LOCK_DIR = join(tmpdir(), 'music-reel-release', 'locks')
const LOCK_FILE = join(LOCK_DIR, 'release.lock')
const ATTEMPT_FILE = join(LOCK_DIR, 'last-attempt.json')
const WT_PARENT = join(tmpdir(), 'music-reel-release', 'worktrees')
// P1-6 完整 verify:all 前置门禁：独立 dev server 候选端口（避开主 dev 5173 与 dev:worktree 5174）
const FULL_GATE_PORTS = [5199, 5200, 5201, 5202, 5203, 5204, 5205, 5206]
const FULL_GATE_DIR = join(tmpdir(), 'music-reel-release', 'full-gate')
// 门禁在隔离 worktree 内跑 verify:all；output/ 是 gitignored 本地状态，worktree 里没有。
// 这里只同步「测试夹具」白名单（不含参考基线/证据产物），让浏览器 e2e 拿到与本机主树相同的夹具；
// 250 关快照基线（output/bench/snapshot-baseline.json）按 CI 口径不播种——基线 gitignored、
// 缺失时 verify:all 自动跳过该步（与 CI/新克隆一致），避免把本机陈旧基线带进门禁。
// 证据产物（截图/视频/报告）仍落在 worktree 内随 worktree 回收。
const GATE_TEST_INPUTS = [
  'output/p266/fixtures',
]
const ABORT_PHASES = ['baseline', 'worktree', 'build', 'precheck', 'fullgate', 'upload', 'verify']

class ReleaseError extends Error {
  constructor(msg, meta) { super(msg); this.meta = meta }
}

function parseArgs(argv) {
  const out = { sha: 'HEAD', only: 'frontend', since: null, base: DEFAULT_BASE, status: false, simulateMissingMarker: null, simulateStaleOnlineChunk: false, simulateBuildFail: false, simulateVerifyUnreachable: false, simulateAbort: null, dryRun: false, skipFullGate: false, simulateGateFail: false }
  // 逃生开关：env RELEASE_FULL_GATE=0/false/no 视为跳过；CLI --skip-full-gate 显式覆盖 env。
  const envGate = /^(0|false|no|off)$/i.test(process.env.RELEASE_FULL_GATE || '')
  out.skipFullGate = envGate
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--sha=')) out.sha = a.slice(6)
    else if (a.startsWith('--only=')) out.only = a.slice(7)
    else if (a === '--only') out.only = argv[++i]
    else if (a.startsWith('--since=')) out.since = a.slice(8)
    else if (a.startsWith('--base=')) out.base = a.slice(7)
    else if (a === '--status') out.status = true
    else if (a.startsWith('--simulate-missing-marker=')) out.simulateMissingMarker = a.slice(26)
    else if (a === '--simulate-stale-online-chunk') out.simulateStaleOnlineChunk = true
    else if (a === '--simulate-build-fail') out.simulateBuildFail = true
    else if (a === '--simulate-verify-unreachable') out.simulateVerifyUnreachable = true
    else if (a.startsWith('--simulate-abort=')) out.simulateAbort = a.slice(17)
    else if (a === '--dry-run') out.dryRun = true
    else if (a === '--skip-full-gate') out.skipFullGate = true
    else if (a === '--simulate-gate-fail') out.simulateGateFail = true
  }
  if (!['frontend', 'functions'].includes(out.only)) throw new Error(`--only 只支持 frontend|functions，收到 ${out.only}`)
  if (out.simulateAbort && !ABORT_PHASES.includes(out.simulateAbort)) throw new Error(`--simulate-abort 阶段只支持 ${ABORT_PHASES.join('|')}，收到 ${out.simulateAbort}`)
  return out
}

function fatal(msg, meta) {
  throw new ReleaseError(msg, meta)
}

/** 运维11：DNS 兜底决策记录（main 启动时填充）；未启用时 enabled=false，子进程 env 不注入任何兜底变量。 */
let dnsPatchDecision = null

/** 子进程 env：启用时注入补丁 require 与强制开关；未启用原样继承。 */
function dnsChildEnv() {
  if (!dnsPatchDecision) return { ...process.env }
  return childEnv(process.env, dnsPatchDecision, dnsPatchFile())
}

/** 落账本 / 身份表的 DNS 兜底记录（启用与否、原因、目标、映射域名、实测解析 IP）。 */
function dnsPatchRecord() {
  if (!dnsPatchDecision) return null
  return {
    applied: dnsPatchDecision.enabled,
    reason: dnsPatchDecision.reason,
    target: dnsPatchDecision.target,
    hosts: dnsPatchDecision.hosts,
    ips: dnsPatchDecision.ips,
  }
}

/**
 * 运维11 / v3.122：启动时探测映射域名解析是否落在 fake-ip 段（198.18.0.0/15），
 * 命中（或 env 强制）才在本进程预加载补丁 + 给所有子进程注入 NODE_OPTIONS；
 * 公网解析正常时完全不动，行为与现状一致。探测失败不劫持（安全侧回落）。
 */
async function setupDnsPatch() {
  const switchMode = parseSwitch()
  const target = parseTarget()
  const hosts = parseHosts()
  const detection = await resolveHosts(hosts)
  const decision = decide({ switchMode, target, hosts, detection })
  dnsPatchDecision = decision
  if (decision.enabled) {
    installInProcess(dnsPatchFile())
    // 父进程 env 同步置位：identity.mjs 内 spawnSync('adep', …) 等未显式传 env 的子进程继承 process.env。
    process.env.RELEASE_DNS_PATCH = '1'
    process.env.RELEASE_DNS_PATCH_TARGET = decision.target
    process.env.RELEASE_DNS_PATCH_HOSTS = decision.hosts.join(',')
    process.env.NODE_OPTIONS = buildNodeOptions(process.env.NODE_OPTIONS, dnsPatchFile())
    console.log(`DNS 兜底已启用（reason=${decision.reason}）：${decision.hosts.join(',')} → ${decision.target}`)
  } else {
    console.log(`DNS 兜底未启用（reason=${decision.reason}）：${hosts.join(',')} 解析为真实公网地址，不劫持解析。`)
  }
  return decision
}

function sleep(ms) { return new Promise((res) => setTimeout(res, ms)) }

/** 仍记 unknown 的校验项：标记 id + 缓存头 label，供发布门禁列出去向。 */
function unknownItems(online) {
  const out = []
  for (const m of online.markers) if (m.status === 'unknown') out.push(`标记 ${m.id} (${m.target})`)
  for (const h of online.headers) if (h.status === 'unknown') out.push(`缓存头 ${h.label}`)
  return out
}

/** 验收完成：所有 required 标记 hit、4 条缓存头 ok（不得残留 unknown；chunkCheck 不替代该判定）。 */
function isVerificationComplete(online) {
  return online.markers.every((m) => m.status === 'hit') && online.headers.every((h) => h.status === 'ok')
}

/** 采进程态：存活 + lstart（启动时间）+ command（命令指纹）。ps 不可用/进程不存在 → alive=false。 */
function psSnapshot(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return { alive: false, lstart: null, command: null }
  const r = spawnSync('ps', ['-p', String(pid), '-o', 'lstart=,command='], { encoding: 'utf8' })
  if (r.status !== 0 || !(r.stdout || '').trim()) return { alive: false, lstart: null, command: null }
  const line = r.stdout.trim()
  const m = /\s{2,}/.exec(line)
  const lstart = m ? line.slice(0, m.index).trim() : line
  const command = m ? line.slice(m.index).trim() : ''
  return { alive: true, lstart, command }
}

/** kill-0 探活（不依赖 ps；受限沙箱里 ps 可能被拒，不能因此把活锁误判成死锁）。 */
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true }
  catch (e) { return e?.code === 'EPERM' }
}

/**
 * 判锁：free / occupied / stale。
 * occupied：pid 存活 **且** lstart 与命令指纹都匹配 **且** age < 20min；任一不满足即 stale（死进程 / pid 复用 / 超时）。
 * 只探活（kill -0），绝不 kill 持有者进程。
 * ps 取不到指纹（如受限沙箱报 operation not permitted）时退化为 kill-0 + age：活着且未超 20min 一律 occupied，绝不误抢占。
 */
function evaluateLock(lock) {
  if (!lock?.pid) return { state: 'free', basis: '无锁文件', ps: null }
  const ps = psSnapshot(lock.pid)
  if (!ps.alive) {
    if (!pidAlive(lock.pid)) return { state: 'stale', basis: `pid ${lock.pid} 已不存在（死进程）`, ps }
    const age = Date.now() - new Date(lock.startedAt || 0).getTime()
    if (age >= LOCK_STALE_MS) return { state: 'stale', basis: `pid ${lock.pid} 存活（kill-0 探活；ps 不可用）但已 ${Math.round(age / 1000)}s ≥ ${LOCK_STALE_MS / 1000}s`, ps, ageMs: age }
    return { state: 'occupied', basis: `pid ${lock.pid} 存活（kill-0 探活；ps 不可用，无法比对启动指纹），age ${Math.round(age / 1000)}s`, ps, ageMs: age }
  }
  const lstartMatch = !lock.lstart || ps.lstart === lock.lstart
  // 命令指纹取前 80 字符前缀比对（ps command 字段可能被环境变量撑得很长，全串比对不稳）
  const cmdA = (lock.command || '').slice(0, 80), cmdB = (ps.command || '').slice(0, 80)
  const cmdMatch = !lock.command || !ps.command || cmdA === cmdB
  if (!lstartMatch || !cmdMatch) {
    return { state: 'stale', basis: `pid ${lock.pid} 存活但启动时间/命令指纹不匹配（疑似 pid 复用）：lstart=${ps.lstart} vs 锁内 ${lock.lstart}；command=${cmdB} vs 锁内 ${cmdA}`, ps }
  }
  const age = Date.now() - new Date(lock.startedAt || 0).getTime()
  if (age >= LOCK_STALE_MS) return { state: 'stale', basis: `pid ${lock.pid} 存活且指纹匹配，但已 ${Math.round(age / 1000)}s ≥ ${LOCK_STALE_MS / 1000}s`, ps, ageMs: age }
  return { state: 'occupied', basis: `pid ${lock.pid} 存活且指纹匹配，age ${Math.round(age / 1000)}s`, ps, ageMs: age }
}

function writeLock(lock) {
  mkdirSync(LOCK_DIR, { recursive: true })
  writeFileSync(LOCK_FILE, JSON.stringify(lock, null, 2))
  writeFileSync(ATTEMPT_FILE, JSON.stringify({ ...lock, lastPhase: lock.phase, updatedAt: new Date().toISOString() }, null, 2))
}

/** 发布过程中逐步更新锁内 phase（中断后 --status 能看出停在哪一步）。 */
function setPhase(lock, phase) {
  lock.phase = phase
  lock.phaseAt = new Date().toISOString()
  writeLock(lock)
}

/** 读取当前锁文件内容（不存在/损坏 → null）。 */
function readLockHolder() {
  try { return JSON.parse(readFileSync(LOCK_FILE, 'utf8')) } catch { return null }
}

/** 当前锁文件仍属于本进程本次运行（pid + startedAt 指纹，phase 更新不改 startedAt）。 */
function isOurLock(lock) {
  const cur = readLockHolder()
  return !!cur && !!lock && cur.pid === lock.pid && cur.startedAt === lock.startedAt
}

function acquireLock(sha) {
  mkdirSync(LOCK_DIR, { recursive: true })
  const ps = psSnapshot(process.pid)
  const lock = { pid: process.pid, sha, phase: 'baseline', startedAt: new Date().toISOString(), hostname: hostname(), cwd: process.cwd(), lstart: ps.lstart, command: ps.command }
  for (let attempt = 0; attempt < 8; attempt++) {
    // 原子独占创建（O_CREAT|O_EXCL）：并发启动时只有一个进程拿到锁，其余必见 EEXIST，
    // 不再「先 existsSync 再 writeFileSync」竞态（否则多进程会同时进入并共用同一 worktree 互相清理）。
    try {
      const fd = openSync(LOCK_FILE, 'wx')
      try { writeFileSync(fd, JSON.stringify(lock, null, 2)) } finally { closeSync(fd) }
      writeFileSync(ATTEMPT_FILE, JSON.stringify({ ...lock, lastPhase: lock.phase, updatedAt: new Date().toISOString() }, null, 2))
      return lock
    } catch (e) {
      if (e?.code !== 'EEXIST') throw e
    }
    const holder = readLockHolder()
    if (!holder) {
      try { rmSync(LOCK_FILE) } catch { /* 可能已被别人清理 */ }
      spawnSync('sleep', ['0.05'])
      continue
    }
    const ev = evaluateLock(holder)
    if (ev.state === 'occupied') {
      fatal(`发布锁被占用：pid=${holder.pid}，sha=${holder.sha}，phase=${holder.phase}，起始 ${holder.startedAt}，主机 ${holder.hostname}。${ev.basis}。请等其完成或确认僵死（>20min 自动可抢占）。`)
    }
    console.warn(`⚠ 检测到旧锁（pid=${holder?.pid}，${ev.state}），判定 stale，已抢占：${ev.basis}`)
    // 只删除刚判死的那一把（仍同 pid+startedAt）；并发的另一抢占者若已写入新锁则保留它
    try {
      const now = readLockHolder()
      if (now && now.pid === holder.pid && now.startedAt === holder.startedAt) rmSync(LOCK_FILE)
    } catch { /* 已被别的抢占者删除 */ }
    spawnSync('sleep', ['0.05'])
  }
  fatal('无法获取发布锁：并发抢占多次失败（请稍后重试）。')
}

function releaseLock(lock) {
  // 锁若已被他人接管（本进程被判 stale 后抢占），不得误删新持有者的锁
  if (lock && !isOurLock(lock)) return
  try { rmSync(LOCK_FILE) } catch { /* ignore */ }
  // 保留 last-attempt.json：--status 据此汇报「上次发布中止在 X 步」；下次 acquireLock 覆盖。
}

/** 只清理本发布器自己的 worktree 残留（路径前缀 = WT_PARENT）；非该前缀的注册项一律不碰。 */
function pruneOwnWorktrees(root) {
  const own = []
  const list = git(['worktree', 'list', '--porcelain'], root)
  for (const line of list.stdout.split('\n')) {
    if (!line.startsWith('worktree ')) continue
    const path = line.slice(9).trim()
    if (path.startsWith(WT_PARENT)) own.push(path)
  }
  for (const path of own) {
    git(['worktree', 'remove', '--force', path], root)
  }
  // 目录已缺失但注册残留的，prune 兜底（只清缺失项，不碰活 worktree）
  git(['worktree', 'prune'], root)
  return own
}


function run(cmd, args, cwd, opt = {}) {
  console.log(`\n$ ${cmd} ${args.join(' ')}`)
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', stdio: opt.capture ? ['pipe', 'pipe', 'pipe'] : 'inherit', env: dnsChildEnv() })
  return r
}

/** 端口是否已有监听（lsof 为准）。 */
function portInUse(port) {
  const r = spawnSync('lsof', [`-iTCP:${port}`, '-sTCP:LISTEN', '-n', '-P'], { encoding: 'utf8' })
  return r.status === 0 && r.stdout.trim().length > 0
}

/** 从候选端口里挑第一个空闲的；都占用则 fatal。 */
function pickFreePort() {
  for (const p of FULL_GATE_PORTS) if (!portInUse(p)) return p
  fatal(`完整门禁找不到空闲端口（候选 ${FULL_GATE_PORTS.join(', ')} 均被占用）。`)
}

/** 同步单个测试输入（文件或目录）到 worktree；返回是否已播种。 */
function seedOneInput(root, wtDir, rel) {
  const src = join(root, rel)
  if (!existsSync(src)) return false
  const dst = join(wtDir, rel)
  if (statSync(src).isDirectory()) {
    mkdirSync(dst, { recursive: true })
    for (const f of readdirSync(src)) copySeedEntry(join(src, f), join(dst, f))
  } else {
    mkdirSync(dirname(dst), { recursive: true })
    copyFileSync(src, dst)
  }
  return true
}
function copySeedEntry(src, dst) {
  if (statSync(src).isDirectory()) {
    mkdirSync(dst, { recursive: true })
    for (const f of readdirSync(src)) copySeedEntry(join(src, f), join(dst, f))
  } else {
    mkdirSync(dirname(dst), { recursive: true })
    copyFileSync(src, dst)
  }
}

/** 门禁前把主树缓存的测试输入/参考基线同步进 worktree（白名单，不含证据产物）。 */
function seedGateTestInputs(root, wtDir) {
  const seeded = []
  for (const rel of GATE_TEST_INPUTS) if (seedOneInput(root, wtDir, rel)) seeded.push(rel)
  return seeded
}

/** 等 dev server 就绪（HTTP 200/可访问）；超时返回 false。 */
async function waitGateReady(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 1500)
      const res = await fetch(url + '/', { signal: ctrl.signal })
      clearTimeout(t)
      if (res.ok) return true
    } catch { /* 还在启动，继续轮询 */ }
    await sleep(500)
  }
  return false
}

/** 可靠回收 dev server 进程组：先 SIGTERM 整组，宽限 5s 后 SIGKILL 整组。 */
function killGateGroup(child) {
  if (!child || child.pid == null) return
  const pid = child.pid
  try { process.kill(-pid, 'SIGTERM') } catch { /* 进程可能已退出 */ }
  const grace = Date.now() + 5000
  while (Date.now() < grace) {
    if (child.killed) break
    try { process.kill(pid, 0) } catch { break }
    spawnSync('sleep', ['0.2'])
  }
  try { process.kill(-pid, 'SIGKILL') } catch { /* 已退出 */ }
  try { child.kill('SIGKILL') } catch { /* 已退出 */ }
}

/**
 * P1-6 发布前完整 verify:all 门禁。
 * 在 worktree 内起独立 dev server（空闲端口、sim 数据落在 worktree 内随 worktree 回收），
 * DEV_URL 指向该端口，跑完整 `bun run verify:all`（含浏览器段）；真实耗时逐步进机器可读报告。
 * @returns {object} fullGate 记录：{ status: 'passed'|'skipped'|'failed', ms, port, url, browserSegment, steps, exitCode, reason, reportFile }
 */
async function runFullGate({ root, wtDir, args, shortSha }) {
  const skippedReason = args.simulateGateFail
    ? null
    : args.skipFullGate
      ? (process.env.RELEASE_FULL_GATE ? `env RELEASE_FULL_GATE=${process.env.RELEASE_FULL_GATE}` : '--skip-full-gate')
      : null
  if (args.simulateGateFail) {
    console.warn('\n--simulate-gate-fail：反证开关，强制完整门禁失败（不上传、锁/worktree 由 finally 清理）。')
    return { status: 'failed', ms: 0, port: null, url: null, browserSegment: 'not-run', steps: [], exitCode: 1, reason: '--simulate-gate-fail', reportFile: null }
  }
  if (skippedReason) {
    console.warn(`\n⚠ 完整 verify:all 门禁已跳过（${skippedReason}）：未跑浏览器段，发布门禁口径以既有本地预检 + 发布后线上复核为准。`)
    return { status: 'skipped', ms: 0, port: null, url: null, browserSegment: 'skipped', steps: [], exitCode: null, reason: skippedReason, reportFile: null, at: new Date().toISOString() }
  }

  const port = pickFreePort()
  const url = `http://127.0.0.1:${port}`
  const reportDir = join(FULL_GATE_DIR, shortSha)
  mkdirSync(reportDir, { recursive: true })
  const reportFile = join(reportDir, 'verify-all-report.json')

  const seeded = seedGateTestInputs(root, wtDir)
  console.log(`\n━━━ P1-6 发布前完整门禁（verify:all，含浏览器段） ━━━`)
  console.log(`独立 dev server：${url}/（worktree：${wtDir}；sim 数据落在 worktree 内，随 worktree 回收）`)
  if (seeded.length) console.log(`测试输入已从主树同步：${seeded.join(', ')}`)

  const t0 = Date.now()
  let child = null
  let code = 1
  let ready = false
  try {
    child = spawn(process.execPath, ['run', 'dev', '--', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
      cwd: wtDir, detached: true, stdio: 'inherit', env: dnsChildEnv(),
    })
    ready = await waitGateReady(url)
    if (!ready) {
      return { status: 'failed', ms: Date.now() - t0, port, url, browserSegment: 'dev-down', steps: [], exitCode: 1, reason: `dev server ${url} 30s 内未就绪`, reportFile }
    }
    const gateEnv = { ...dnsChildEnv(), DEV_URL: url, VERIFY_ALL_REPORT: reportFile }
    const r = spawnSync(process.execPath, ['run', 'verify:all'], { cwd: wtDir, stdio: 'inherit', env: gateEnv })
    code = r.status ?? 1
  } finally {
    killGateGroup(child)
  }

  const ms = Date.now() - t0
  let report = null
  if (existsSync(reportFile)) {
    try { report = JSON.parse(readFileSync(reportFile, 'utf8')) } catch { report = null }
  }
  // 审计 P0-1：退出码 0 不保证浏览器段真的执行——显式核对报告存在、浏览器段为 run、有步骤记录。
  if (code === 0) {
    if (!report) fatal(`发布前完整门禁报告缺失或不可解析：${reportFile}（verify:all exit 0 但无证据，中止发布）`, { status: 'failed', ms, port, url, browserSegment: 'unknown', steps: [], exitCode: code, reportFile })
    if (report.browserSegment !== 'run') {
      fatal(`发布前完整门禁浏览器段未执行（browserSegment=${report.browserSegment}，exit 0 不能代替），中止发布`, { status: 'failed', ms, port, url, browserSegment: report.browserSegment, steps: [], exitCode: code, reportFile })
    }
    if (!Array.isArray(report.steps) || report.steps.length === 0) {
      fatal('发布前完整门禁报告无步骤记录（verify:all exit 0 但无证据），中止发布', { status: 'failed', ms, port, url, browserSegment: 'run', steps: [], exitCode: code, reportFile })
    }
  }
  const steps = (report?.steps || []).map((s) => ({ label: s.label, ms: s.ms, ok: s.ok, browser: !!s.browser, optional: !!s.optional, skipped: !!s.skipped }))
  const fullGate = {
    status: code === 0 ? 'passed' : 'failed',
    ms, port, url,
    browserSegment: report?.browserSegment || 'unknown',
    parallel: report?.parallel ? { enabled: !!report.parallel.enabled, jobs: report.parallel.jobs || 1, phases: report.parallel.phases || [] } : null,
    steps, exitCode: code,
    reason: code === 0 ? null : `verify:all 退出码 ${code}`,
    reportFile,
    at: new Date().toISOString(),
  }
  if (code !== 0) fatal('发布前完整 verify:all 门禁未通过：中止发布（未上传，锁/worktree 由 finally 清理）。', { fullGate })
  console.log(`\n✓ 完整门禁通过：verify:all exit 0，耗时 ${(ms / 1000).toFixed(1)}s，浏览器段 ${fullGate.browserSegment}。`)
  return fullGate
}

async function main() {
  const args = parseArgs(process.argv)
  const root = repoRoot()
  console.log(`仓库根：${root}`)

  // --status：纯只读诊断，不取锁、不建 worktree、不上传。
  if (args.status) { await reportStatus(root, args.base); return }
  const releaseT0 = Date.now()

  // 运维11 / v3.122：fake-ip DNS 兜底决策（只读探测；公网解析正常时不劫持，行为与现状一致）。
  await setupDnsPatch()

  // 1) 主工作树必须干净（不允许在别人未提交的改动上发布；未跟踪文件不影响发布，放行）
  const clean = git(['status', '--porcelain'], root)
  const dirty = clean.stdout.split('\n').filter((l) => l && !l.startsWith('??'))
  if (dirty.length) fatal('主工作树有未提交改动，拒绝发布。先提交/ stash，或在隔离 worktree 处理。', { dirty })

  // 2) 解析 sha 与 commit 区间（默认 HEAD；--sha 仅用于补发历史 commit）
  const sha = git(['rev-parse', args.sha], root).stdout
  const shortSha = sha.slice(0, 12)
  const ledger = readLedger(root)
  const since = args.since || ledger?.latest?.sha || null
  let commits = 'unknown'
  if (since) {
    const lg = git(['log', '--oneline', `${since}..${sha}`], root)
    commits = lg.code === 0 ? lg.stdout.split('\n').filter(Boolean) : `unknown（log 失败：${lg.stderr}）`
  }

  // 3) 发布锁
  const lock = acquireLock(sha)
  let wtDir = null
  let envCopied = false
  try {
    const abortAt = (phase) => { if (args.simulateAbort === phase) fatal(`模拟中止于 ${phase}（反证）：验证锁与 worktree 被 finally 清理。`) }
    // 4) 基线身份（平台侧权威清单）
    setPhase(lock, 'baseline'); abortAt('baseline')
    const baseline = { source: 'platform-site-info', files: [] }
    try { baseline.files = platformSiteInfo(root) } catch (e) { fatal(`读取基线 site info 失败：${e.message}`) }
    Object.assign(baseline, pickSiteIdentity(baseline.files))
    console.log(`基线身份：index=${baseline.indexJs} drop=${baseline.dropJs} latestUpdatedAt=${baseline.latestUpdatedAt}`)

    // 5) 仓库外 detached worktree（先清本发布器自己的残留注册项；绝不碰别人的 worktree）
    setPhase(lock, 'worktree'); abortAt('worktree')
    const residue = pruneOwnWorktrees(root)
    if (residue.length) console.warn(`⚠ 清理本发布器残留 worktree：${residue.join(', ')}`)
    wtDir = join(WT_PARENT, shortSha)
    // 摘注册项 → 删目录 → 再 prune：只 rmSync 目录会留下「目录缺失但已注册」的僵尸项，
    // 下一次 worktree add 直接报 "missing but already registered worktree"（发布中断在上传前）。
    if (existsSync(wtDir)) {
      git(['worktree', 'remove', '--force', wtDir], root)
      if (existsSync(wtDir)) rmSync(wtDir, { recursive: true, force: true })
      git(['worktree', 'prune'], root)
    }
    const wt = git(['worktree', 'add', '--detach', wtDir, sha], root)
    if (wt.code !== 0) fatal(`worktree 创建失败：${wt.stderr || wt.stdout}`)

    // node_modules 软链主工作区（不复制 587MB）
    const nm = join(wtDir, 'node_modules')
    if (!existsSync(nm)) symlinkSync(join(root, 'node_modules'), nm, 'dir')
    // .env 只读复制（构建非必需；内容绝不进日志/meta）
    if (existsSync(join(root, '.env'))) { copyFileSync(join(root, '.env'), join(wtDir, '.env')); envCopied = true }

    // 6) 构建（functions 发布不需要前端产物）
    let builtDir = null
    let localReport = null
    if (args.only === 'frontend') {
      setPhase(lock, 'build'); abortAt('build')
      if (args.simulateBuildFail) fatal('模拟构建失败（反证）：验证锁与 worktree 已被 finally 清理。')
      const build = run(process.execPath, ['run', 'build'], wtDir)
      if (build.status !== 0) fatal(`worktree 构建失败（exit ${build.status}）。`)

      // 7) 跟踪文件改动检测（打包脚本重生成的贴纸包/字体若改了跟踪文件，属异常，不许静默继续）
      const wtStatus = git(['status', '--porcelain'], wtDir)
      const trackedChanges = wtStatus.stdout.split('\n').filter((l) => l && !l.startsWith('??'))
      if (trackedChanges.length) fatal('构建改动了跟踪文件，拒绝发布。请先核对打包脚本产物是否应入库。', { trackedChanges })

      builtDir = join(wtDir, 'site')
      if (!existsSync(join(builtDir, 'index.html'))) fatal('构建产物 site/index.html 缺失。')

      // 8) 本地预检：标记必须在本地产物命中（此阶段线上仍是旧产物，不参与 chunk 名比对）
      setPhase(lock, 'precheck'); abortAt('precheck')
      // 产物卫生硬拦：site/ 里出现源码/配置/噪声文件，上传前 fatal，不降级 warn。
      try {
        assertHygiene(builtDir)
      } catch (e) {
        fatal('静态产物卫生未通过：site/ 里出现了会被公开可读的源码/配置（详见 docs/p270-static-hygiene.md）', { violations: e.violations })
      }
      localReport = await evaluateIdentity({ root, base: args.base, builtDir, simulateMissingMarker: args.simulateMissingMarker })
      const localMissing = localReport.markers.filter((m) => m.localHit === false)
      if (localMissing.length) fatal('本地标记预检未通过：本地产物里找不到标记。', { missing: localMissing.map((m) => m.id) })
      console.log(`本地预检通过：index=${localReport.local.indexJs} drop=${localReport.local.dropJs}`)
    }

    // 8.5) P1-6 发布前完整门禁：worktree 内独立 dev server 跑完整 verify:all（含浏览器段），upload 之前拦截。
    // functions-only 不碰前端产物，前端门禁口径不适用，记 skipped（不静默：日志 + 账本 + meta 均留痕）。
    setPhase(lock, 'fullgate'); abortAt('fullgate')
    let fullGate
    if (args.only === 'frontend') {
      fullGate = await runFullGate({ root, wtDir, args, shortSha })
    } else {
      fullGate = { status: 'skipped', ms: 0, port: null, url: null, browserSegment: 'n/a-functions-only', steps: [], exitCode: null, reason: '--only functions 不跑前端门禁', reportFile: null, at: new Date().toISOString() }
    }
    if (fullGate.status === 'failed') {
      fatal('发布前完整 verify:all 门禁未通过：中止发布（未上传，锁/worktree 由 finally 清理）。', { fullGate })
    }

    // 9) 上传（反证开关不二次真实部署）
    setPhase(lock, 'upload'); abortAt('upload')
    if (args.only === 'functions') {
      const pub = run('adep', ['publish', '--only', 'functions'], wtDir)
      if (pub.status !== 0) fatal('functions 发布失败。')
    } else if (args.simulateVerifyUnreachable) {
      console.log('\n--simulate-verify-unreachable：跳过真实部署，仅验证门禁失败路径。')
    } else if (!args.dryRun) {
      const dep = run('adep', ['site', 'deploy', builtDir, '--spa'], wtDir)
      if (dep.status !== 0) fatal('前端静态发布失败。')
    } else {
      console.log('\n--dry-run：跳过实际上传。')
    }

    // 10) 门禁复核。functions-only 不碰前端产物，跳过前端身份断言（verificationComplete=null）。
    // 门禁口径：发布是显式动作，拿不到确定结论（仍 unknown）就不许判通过；巡检（H20）的 unknown/skipped 口径与此不同。
    setPhase(lock, 'verify'); abortAt('verify')
    let postFiles = []
    try { postFiles = platformSiteInfo(root) } catch (e) { fatal(`发布后读取 site info 失败：${e.message}`) }
    const postBaseline = pickSiteIdentity(postFiles)
    let online = null
    let verificationComplete = null
    let manifestCheck = null
    // P2-67 前序：本次构建解释器身份 vs 账本上次记录。不一致只 warn（不 fatal），记账本/身份表；
    // 同 commit 产物 md5 变了，先分清是解释器换了还是代码变了。functions-only 无前端产物，回落 currentRuntime()。
    // P2-68 修：functions-only 时 builtDir 为 null，readLocalManifest(null) 会 path.join(null,…) 崩
    // （bun 下报 "The paths[0] property must be of type string, got object"，且发生在函数已上传之后）。
    // 前端产物不存在就回落当前解释器，不与前端身份混淆。
    const localRuntime = (builtDir ? readLocalManifest(builtDir) : null)?.runtime ?? currentRuntime()
    const ledgerPrevRt = ledger?.latest?.runtime ?? null
    let runtimeChanged = null
    if (localRuntime && ledgerPrevRt) runtimeChanged = runtimeCanon(localRuntime) !== runtimeCanon(ledgerPrevRt)
    const verifyAttempts = []
    if (args.only === 'frontend') {
      const VERIFY_TRIES = 3
      for (let attempt = 1; attempt <= VERIFY_TRIES; attempt++) {
        online = await evaluateIdentity({
          root, base: args.base, builtDir, ledger,
          simulateMissingMarker: args.simulateMissingMarker,
          simulateStaleOnlineChunk: args.simulateStaleOnlineChunk,
          simulateUnreachable: args.simulateVerifyUnreachable,
          assertChunkMatch: !args.dryRun,
        })
        const pending = unknownItems(online)
        verifyAttempts.push({ attempt, pendingUnknown: pending.length, unknown: pending, envMissing: online.envMissing.slice() })
        if (pending.length === 0) break
        if (attempt < VERIFY_TRIES) await sleep(attempt === 1 ? 5000 : 10000)
      }
      verificationComplete = isVerificationComplete(online)
      if (online.errors.length) fatal('发布后身份复核未通过：线上产物与本次构建不符。', { errors: online.errors, online: online.online })

      // P2-52 清单门禁：线上 manifest 的 sha / chunk 名 / 版本必须与本次 worktree 构建一致。
      // 与现有门禁同级，不许降级成 warn；任一不符 fatal、不记账本。functions-only 不碰前端产物，置 null。
      if (args.only === 'frontend') {
        const localMf = readLocalManifest(builtDir)
        const om = online.manifest
        if (!om?.present || !localMf) {
          fatal('发布后清单核对失败：线上或本地 release-manifest.json 缺失。', { onlineManifestPresent: om?.present, hasLocalManifest: !!localMf })
        }
        const shaMatch = om.sha === sha
        const chunksMatch = om.indexName === localMf.chunks.index.name && om.dropName === localMf.chunks.drop.name
        const versionsMatch = om.versions?.sw === localMf.versions.sw && om.versions?.level === localMf.versions.level
        manifestCheck = { shaMatch, chunksMatch, versionsMatch, manifestBytes: om.bytes }
        if (!shaMatch || !chunksMatch || !versionsMatch) {
          fatal('发布后清单门禁未通过：线上 manifest 与本次构建不符。', { manifestCheck })
        }
      }

      if (runtimeChanged === true) {
        console.warn(`⚠ 运行时与上次发布不一致：本次 ${JSON.stringify(localRuntime)}，账本上次 ${JSON.stringify(ledgerPrevRt)}；产物 md5 变化可能来自解释器，不是代码变更。`)
      }

      if (!postBaseline.indexJs) fatal('平台清单未找到线上 index 产物。')
      if (!postBaseline.dropJs) fatal('平台清单未找到线上 Drop 产物。')
    }

    // 11) 账本 + 身份表（账本只记前端 chunk 身份；functions 发布不覆盖；dry-run 不落账；门禁未完成不记账本）
    const exp = readRepoExpectations(root)
    const fullGateLedger = fullGate
      ? { status: fullGate.status, ms: fullGate.ms, port: fullGate.port ?? null, browserSegment: fullGate.browserSegment ?? null, parallel: fullGate.parallel ? { enabled: fullGate.parallel.enabled, jobs: fullGate.parallel.jobs } : null, reason: fullGate.reason ?? null, steps: (fullGate.steps || []).length, exitCode: fullGate.exitCode ?? null }
      : null
    const totalMs = Date.now() - releaseT0
    const entry = {
      sha, at: new Date().toISOString(), totalMs, indexJs: localReport?.local.indexJs ?? null, dropJs: localReport?.local.dropJs ?? null,
      swVersion: exp.swVersion, levelVersion: exp.levelVersion,
      runtime: localRuntime, runtimeChanged,
      fullGate: fullGateLedger,
      dnsPatch: dnsPatchRecord(),
    }
    const ledgerOk = args.only === 'frontend' && !args.dryRun && verificationComplete !== false
    if (ledgerOk) appendLedger(root, entry)

    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const metaDir = join(root, 'output/release', stamp)
    if (!args.dryRun) mkdirSync(metaDir, { recursive: true })
    const meta = {
      releasedAt: entry.at, sha, shortSha, since, commits, only: args.only, dryRun: args.dryRun,
      baseline: { ...baseline, files: undefined },
      local: { ...entry },
      online: online?.online ?? null,
      chunkCheck: online?.chunkCheck ?? null,
      manifestCheck,
      runtimeCheck: { local: localRuntime, ledger: ledgerPrevRt, changed: runtimeChanged },
      verificationComplete,
      unknownItems: verificationComplete === false ? unknownItems(online) : [],
      verifyAttempts,
      markers: online?.markers ?? [],
      headers: online?.headers ?? [],
      junkFiles: postBaseline.junkFiles,
      envMissing: online?.envMissing ?? [],
      fullGate,
      dnsPatch: dnsPatchRecord(),
      config: { base: args.base },
    }
    meta.totalMs = totalMs
    meta.budget = { targetMs: RELEASE_BUDGET_MS, totalMs, overBudget: totalMs > RELEASE_BUDGET_MS }
    if (!args.dryRun) writeFileSync(join(metaDir, 'meta.json'), JSON.stringify(meta, null, 2))

    if (verificationComplete === false) {
      const pending = unknownItems(online)
      fatal('发布已上传（site deploy 成功），但线上校验未完成：下列标记/头不可达，因此不能当作已验收。\n' +
        pending.map((u) => `  - ${u}`).join('\n') +
        '\n下一步：稍后跑 `bun run verify:prod-markers` 复核；或重跑 `bun run release`（幂等）。',
        { unknownItems: pending, verifyAttempts })
    }
    if (args.dryRun) {
      console.log(`\n✓ dry-run 预检通过：未上传，未落账本（index=${entry.indexJs || 'n/a'} drop=${entry.dropJs || 'n/a'}）`)
    } else {
      console.log(`\n✓ 发布完成：${args.base}（index=${entry.indexJs || 'n/a'} drop=${entry.dropJs || 'n/a'}）`)
      console.log(`身份表：output/release/${stamp}/meta.json；账本：output/release/ledger.json`)
    }
    if (postBaseline.junkFiles.length) console.warn(`⚠ 观测到平台侧垃圾文件：${postBaseline.junkFiles.map((j) => j.path).join(', ')}（仅记录，发布流程不做删除）`)
    if (totalMs > RELEASE_BUDGET_MS) console.warn(`⚠ 本次发布耗时 ${(totalMs / 1000).toFixed(1)}s，超过 5 分钟目标（${(RELEASE_BUDGET_MS / 1000).toFixed(0)}s）；fullGate ${((fullGate?.ms || 0) / 1000).toFixed(1)}s，详见 meta.json。`)
    else console.log(`✓ 本次发布耗时 ${(totalMs / 1000).toFixed(1)}s（≤5 分钟目标）`)
    setPhase(lock, 'done')
  } finally {
    // 只清理仍属于自己的锁/worktree；锁若已被判 stale 抢占，不得动新持有者的 worktree 与锁
    if (isOurLock(lock)) {
      if (wtDir) { git(['worktree', 'remove', '--force', wtDir], root) }
      if (envCopied) { try { rmSync(join(wtDir, '.env')) } catch { /* ignore */ } }
    }
    releaseLock(lock)
  }
}

/** --status 纯只读诊断：锁判活 / 本发布器 worktree 残留 / 上次发布结果 / 线上 vs HEAD。不改锁、不建 worktree、不上传。 */
async function reportStatus(root, base) {
  console.log(`发布状态诊断（只读）：${base}`)

  // ① 锁持有者
  let holder = null
  if (existsSync(LOCK_FILE)) {
    try { holder = JSON.parse(readFileSync(LOCK_FILE, 'utf8')) } catch { holder = null }
  }
  if (!holder) {
    console.log('① 发布锁：空闲（无锁文件）')
  } else {
    const ev = evaluateLock(holder)
    const age = holder.startedAt ? Math.round((Date.now() - new Date(holder.startedAt).getTime()) / 1000) : '?'
    console.log(`① 发布锁：${ev.state === 'occupied' ? '占用中' : ev.state === 'stale' ? '可抢占（stale）' : '空闲'}`)
    console.log(`   pid=${holder.pid} phase=${holder.phase || '?'} sha=${holder.sha?.slice(0, 12) || '?'} 起始=${holder.startedAt} age=${age}s 主机=${holder.hostname}`)
    console.log(`   指纹 lstart=${holder.lstart || '?'} command=${(holder.command || '?').slice(0, 100)}`)
    console.log(`   判活依据：${ev.basis}`)
  }

  // ② 本发布器 worktree 残留（只列 WT_PARENT 前缀；非前缀一律不碰）
  const own = []
  const list = git(['worktree', 'list', '--porcelain'], root)
  for (const line of list.stdout.split('\n')) {
    if (!line.startsWith('worktree ')) continue
    const path = line.slice(9).trim()
    if (path.startsWith(WT_PARENT)) own.push(path)
  }
  console.log(`② 本发布器 worktree 残留：${own.length} 个`)
  for (const p of own) console.log(`   - ${p}`)
  if (!own.length) console.log('   （无）')

  // ③ 上次发布结果（账本最近一条 + 最新 meta.json）
  const ledger = readLedger(root)
  if (ledger?.latest) {
    const l = ledger.latest
    console.log(`③ 账本最近发布：sha=${l.sha.slice(0, 12)} at=${l.at}${Number.isFinite(l.totalMs) ? ` total=${(l.totalMs / 1000).toFixed(1)}s` : ''} index=${l.indexJs} drop=${l.dropJs} sw=${l.swVersion} level=${l.levelVersion}`)
  } else {
    console.log('③ 账本：无本机发布记录')
  }
  const relDir = join(root, 'output/release')
  let metaDir = null
  try {
    const dirs = readdirSync(relDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(relDir, d.name))
    dirs.sort()
    metaDir = dirs[dirs.length - 1] || null
  } catch { /* 目录缺失 */ }
  if (metaDir && existsSync(join(metaDir, 'meta.json'))) {
    try {
      const meta = JSON.parse(readFileSync(join(metaDir, 'meta.json'), 'utf8'))
      console.log(`   身份表：${metaDir} verificationComplete=${meta.verificationComplete} unknownItems=${JSON.stringify(meta.unknownItems || [])}`)
    } catch (e) { console.log(`   身份表读取失败：${e.message}`) }
  } else {
    console.log('   身份表：无 meta.json（上次发布可能在写账本前中止）')
  }
  // 上次尝试的中止记录（last-attempt.json，锁释放后保留；被下一次 acquireLock 覆盖）
  if (existsSync(ATTEMPT_FILE)) {
    try {
      const attempt = JSON.parse(readFileSync(ATTEMPT_FILE, 'utf8'))
      const ph = attempt.lastPhase || attempt.phase
      if (ph && ph !== 'done') {
        console.log(`   上次尝试中止在阶段：${ph}（${attempt.updatedAt || attempt.startedAt}，sha=${(attempt.sha || '?').slice(0, 12)}）`)
      }
    } catch { /* ignore */ }
  }

  // ④ 线上现状 vs 本地 HEAD
  const head = git(['rev-parse', 'HEAD'], root).stdout
  console.log(`④ 本地 HEAD：${head.slice(0, 12)}`)
  const mf = await fetchManifest(base, { timeoutMs: 12000 })
  if (!mf.present) {
    console.log(`   线上 manifest：未取到（${mf.error || `HTTP ${mf.status}`}）`)
  } else {
    console.log(`   线上 manifest：sha=${mf.json?.builtFrom?.sha?.slice(0, 12) || '?'} index=${mf.json?.chunks?.index?.name || '?'} drop=${mf.json?.chunks?.drop?.name || '?'}`)
    const shaDiff = mf.json?.builtFrom?.sha && mf.json.builtFrom.sha !== head
    console.log(`   与 HEAD 差异：${shaDiff ? `manifest sha ${mf.json.builtFrom.sha.slice(0, 12)} ≠ HEAD ${head.slice(0, 12)}（线上是更早/另一提交）` : 'sha 一致'}`)
  }
}

main().catch((e) => {
  if (e instanceof ReleaseError) {
    console.error(`✗ 发布中止：${e.message}`)
    if (e.meta) console.error(JSON.stringify(e.meta, null, 2))
  } else {
    console.error(`✗ 未处理异常：${e?.message || e}`)
  }
  process.exit(1)
})

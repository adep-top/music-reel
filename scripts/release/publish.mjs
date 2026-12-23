// P2-50 统一发布入口：bun run release
// 职责：主工作树干净才放行 → 外部发布锁（防并行 agent/多条线同树裸发布互相覆盖）→ 基线身份 →
// 仓库外 detached worktree → 本地构建 → 跟踪文件改动检测 → 标记/chunk 预检 → 上传 → 平台侧身份复核 → 账本 + 身份表。
// 反证：--simulate-missing-marker=<id> 只在本地预检/线上复核环节把该标记判缺失；--simulate-stale-online-chunk 强制 chunk 身份不符；
//       --simulate-build-fail 模拟构建失败，验证锁与 worktree 被 finally 清理。均不留生产脏改动、不重复真发布。
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, symlinkSync, copyFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir, hostname } from 'node:os'
import {
  repoRoot, git, readRepoExpectations, platformSiteInfo,
  evaluateIdentity, readLedger, appendLedger, pickSiteIdentity,
} from './identity.mjs'

const LOCK_STALE_MS = 20 * 60 * 1000
const DEFAULT_BASE = 'https://music-reel.adep.top'

class ReleaseError extends Error {
  constructor(msg, meta) { super(msg); this.meta = meta }
}

function parseArgs(argv) {
  const out = { sha: 'HEAD', only: 'frontend', since: null, base: DEFAULT_BASE, simulateMissingMarker: null, simulateStaleOnlineChunk: false, simulateBuildFail: false, dryRun: false }
  for (const a of argv.slice(2)) {
    if (a.startsWith('--sha=')) out.sha = a.slice(6)
    else if (a.startsWith('--only=')) out.only = a.slice(7)
    else if (a.startsWith('--since=')) out.since = a.slice(8)
    else if (a.startsWith('--base=')) out.base = a.slice(7)
    else if (a.startsWith('--simulate-missing-marker=')) out.simulateMissingMarker = a.slice(26)
    else if (a === '--simulate-stale-online-chunk') out.simulateStaleOnlineChunk = true
    else if (a === '--simulate-build-fail') out.simulateBuildFail = true
    else if (a === '--dry-run') out.dryRun = true
  }
  if (!['frontend', 'functions'].includes(out.only)) throw new Error(`--only 只支持 frontend|functions，收到 ${out.only}`)
  return out
}

function fatal(msg, meta) {
  throw new ReleaseError(msg, meta)
}

function lockPath() {
  return join(tmpdir(), 'music-reel-release', 'locks', 'release.lock')
}

function acquireLock(sha) {
  const p = lockPath()
  mkdirSync(resolve(p, '..'), { recursive: true })
  if (existsSync(p)) {
    let holder = null
    try { holder = JSON.parse(readFileSync(p, 'utf8')) } catch { holder = null }
    let alive = false
    if (holder?.pid) { try { process.kill(holder.pid, 0); alive = true } catch { alive = false } }
    const age = Date.now() - new Date(holder?.startedAt || 0).getTime()
    if (holder && alive && age < LOCK_STALE_MS) {
      fatal(`发布锁被占用：pid=${holder.pid}，sha=${holder.sha}，起始 ${holder.startedAt}，主机 ${holder.hostname}。请等其完成或确认僵死（>20min 自动可抢占）。`)
    }
    console.warn(`⚠ 检测到旧锁（pid=${holder?.pid}，alive=${alive}，age=${Math.round(age / 1000)}s），判定 stale，已抢占。`)
  }
  const lock = { pid: process.pid, sha, startedAt: new Date().toISOString(), hostname: hostname(), cwd: process.cwd() }
  writeFileSync(p, JSON.stringify(lock, null, 2))
  return lock
}

function releaseLock() {
  try { rmSync(lockPath()) } catch { /* ignore */ }
}


function run(cmd, args, cwd, opt = {}) {
  console.log(`\n$ ${cmd} ${args.join(' ')}`)
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', stdio: opt.capture ? ['pipe', 'pipe', 'pipe'] : 'inherit' })
  return r
}

async function main() {
  const args = parseArgs(process.argv)
  const root = repoRoot()
  console.log(`仓库根：${root}`)

  // 1) 主工作树必须干净（不允许在别人未提交的改动上发布；未跟踪文件不影响发布，放行）
  const clean = git(['status', '--porcelain'], root)
  const dirty = clean.stdout.split('\n').filter((l) => l && !l.startsWith('??'))
  if (dirty.length) fatal('主工作树有未提交改动，拒绝发布。先提交/ stash，或在隔离 worktree 处理。', { dirty })

  // 2) 解析 sha 与 commit 区间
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
  acquireLock(sha)
  let wtDir = null
  let envCopied = false
  try {
    // 4) 基线身份（平台侧权威清单）
    const baseline = { source: 'platform-site-info', files: [] }
    try { baseline.files = platformSiteInfo(root) } catch (e) { fatal(`读取基线 site info 失败：${e.message}`) }
    Object.assign(baseline, pickSiteIdentity(baseline.files))
    console.log(`基线身份：index=${baseline.indexJs} drop=${baseline.dropJs} latestUpdatedAt=${baseline.latestUpdatedAt}`)

    // 5) 仓库外 detached worktree
    wtDir = join(tmpdir(), 'music-reel-release', 'worktrees', shortSha)
    if (existsSync(wtDir)) rmSync(wtDir, { recursive: true, force: true })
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
      localReport = await evaluateIdentity({ root, base: args.base, builtDir, simulateMissingMarker: args.simulateMissingMarker })
      const localMissing = localReport.markers.filter((m) => m.localHit === false)
      if (localMissing.length) fatal('本地标记预检未通过：本地产物里找不到标记。', { missing: localMissing.map((m) => m.id) })
      console.log(`本地预检通过：index=${localReport.local.indexJs} drop=${localReport.local.dropJs}`)
    }

    // 9) 上传
    if (args.only === 'functions') {
      const pub = run('adep', ['publish', '--only', 'functions'], wtDir)
      if (pub.status !== 0) fatal('functions 发布失败。')
    } else if (!args.dryRun) {
      const dep = run('adep', ['site', 'deploy', builtDir, '--spa'], wtDir)
      if (dep.status !== 0) fatal('前端静态发布失败。')
    } else {
      console.log('\n--dry-run：跳过实际上传。')
    }

    // 10) 平台侧复核。functions-only 不碰前端产物，跳过前端身份断言（不跑 chunk/标记/版本/缓存头比对）。
    let postFiles = []
    try { postFiles = platformSiteInfo(root) } catch (e) { fatal(`发布后读取 site info 失败：${e.message}`) }
    const postBaseline = pickSiteIdentity(postFiles)
    let online = null
    if (args.only === 'frontend') {
      online = await evaluateIdentity({
        root, base: args.base, builtDir, ledger,
        simulateMissingMarker: args.simulateMissingMarker,
        simulateStaleOnlineChunk: args.simulateStaleOnlineChunk,
        assertChunkMatch: !args.dryRun,
      })
      if (online.errors.length) fatal('发布后身份复核未通过：线上产物与本次构建不符。', { errors: online.errors, online: online.online })

      // 核验平台清单里 index/Drop 产物存在；chunk 名已在上面按确定性打包比对相等。
      if (!postBaseline.indexJs) fatal('平台清单未找到线上 index 产物。')
      if (!postBaseline.dropJs) fatal('平台清单未找到线上 Drop 产物。')
    }

    // 11) 账本 + 身份表（账本只记前端 chunk 身份；functions 发布不覆盖；dry-run 不落账）
    const exp = readRepoExpectations(root)
    const entry = {
      sha, at: new Date().toISOString(), indexJs: localReport?.local.indexJs ?? null, dropJs: localReport?.local.dropJs ?? null,
      swVersion: exp.swVersion, levelVersion: exp.levelVersion,
    }
    if (args.only === 'frontend' && !args.dryRun) appendLedger(root, entry)

    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const metaDir = join(root, 'output/release', stamp)
    if (!args.dryRun) mkdirSync(metaDir, { recursive: true })
    const meta = {
      releasedAt: entry.at, sha, shortSha, since, commits, only: args.only, dryRun: args.dryRun,
      baseline: { ...baseline, files: undefined },
      local: { ...entry },
      online: online?.online ?? null,
      chunkCheck: online?.chunkCheck ?? null,
      markers: online?.markers ?? [],
      headers: online?.headers ?? [],
      junkFiles: postBaseline.junkFiles,
      envMissing: online?.envMissing ?? [],
      config: { base: args.base },
    }
    if (!args.dryRun) writeFileSync(join(metaDir, 'meta.json'), JSON.stringify(meta, null, 2))
    if (args.dryRun) {
      console.log(`\n✓ dry-run 预检通过：未上传，未落账本（index=${entry.indexJs || 'n/a'} drop=${entry.dropJs || 'n/a'}）`)
    } else {
      console.log(`\n✓ 发布完成：${args.base}（index=${entry.indexJs || 'n/a'} drop=${entry.dropJs || 'n/a'}）`)
      console.log(`身份表：output/release/${stamp}/meta.json；账本：output/release/ledger.json`)
    }
    if (postBaseline.junkFiles.length) console.warn(`⚠ 观测到平台侧垃圾文件：${postBaseline.junkFiles.map((j) => j.path).join(', ')}（仅记录，发布流程不做删除）`)
  } finally {
    if (wtDir) { git(['worktree', 'remove', '--force', wtDir], root) }
    if (envCopied) { try { rmSync(join(wtDir, '.env')) } catch { /* ignore */ } }
    releaseLock()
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

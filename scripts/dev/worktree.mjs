// P2-51 隔离开发 worktree 助手：bun run dev:worktree [--branch=<名> | --detached] [--port=5174]
// 目的：并行 agent / 多条线各自在仓库外的 worktree 开发，主工作树只做集成（避免在同一脏树上并行 build / publish 互相覆盖）。
// 行为：
//   1. 目标端口已有监听实例 → 拒绝启动，打印占用者 PID / 命令（不踩「两个 dev server 实例导致函数路由陈旧」的坑）；
//   2. 在仓库外兄弟目录建 git worktree（--branch 新建分支，缺省 / --detached 分离 HEAD）；
//   3. node_modules 软链主工作树（不复制 587MB）；
//   4. 在 worktree 内前台起 vite dev server，Ctrl+C 退出。
// 清理：用完 `git worktree remove <dir>`（脚本不会自动删，worktree 供本轮开发保留）。
import { spawnSync, spawn } from 'node:child_process'
import { existsSync, symlinkSync } from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { repoRoot, git } from '../release/identity.mjs'

function parseArgs(argv) {
  const out = { branch: null, detached: false, port: 5174, dir: null }
  for (const a of argv.slice(2)) {
    if (a.startsWith('--branch=')) out.branch = a.slice(9)
    else if (a === '--detached') out.detached = true
    else if (a.startsWith('--port=')) out.port = Number(a.slice(7))
    else if (a.startsWith('--dir=')) out.dir = a.slice(6)
  }
  if (!out.branch) out.detached = true
  return out
}

function portOccupant(port) {
  // lsof 取监听 PID / 命令（macOS / Linux 均有）；拿不到返回 null。
  const r = spawnSync('lsof', [`-iTCP:${port}`, '-sTCP:LISTEN', '-n', '-P'], { encoding: 'utf8' })
  if (r.status === 0 && r.stdout.trim()) {
    const lines = r.stdout.trim().split('\n').slice(1)
    const first = lines.map((l) => l.split(/\s+/)).find((c) => c[0])
    if (first) return { pid: first[1], command: first[0] || first.slice(8).join(' ') }
  }
  return null
}

async function httpProbe(port, timeoutMs = 1500) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, { signal: ctrl.signal })
    return res.ok
  } catch { return false } finally { clearTimeout(t) }
}

async function main() {
  const args = parseArgs(process.argv)
  const root = repoRoot()

  // 1) 端口占用检查（lsof 为准，HTTP 探测兜底）
  const occupant = portOccupant(args.port)
  const reachable = occupant ? true : await httpProbe(args.port)
  if (occupant || reachable) {
    console.error(`✗ 端口 ${args.port} 已有实例在监听，拒绝再起一个 dev server。`)
    if (occupant) console.error(`  占用者：PID ${occupant.pid} · ${occupant.command}`)
    console.error(`  下一步：复用该实例，或先停掉占用者；如需换端口加 --port=<其它端口>。`)
    process.exit(1)
  }

  // 2) 仓库外 worktree 目录
  const repoName = basename(root)
  const slug = (args.branch || 'detached').replace(/[^A-Za-z0-9_-]/g, '-')
  const dir = args.dir || resolve(root, '..', `${repoName}-wt-${slug}`)
  if (resolve(dir).startsWith(resolve(root) + '/')) {
    console.error(`✗ worktree 目录必须在仓库外：${dir}`)
    process.exit(1)
  }
  if (existsSync(dir)) {
    console.error(`✗ 目录已存在：${dir}。若为旧 worktree，请先 ` + `git worktree remove ${dir}`)
    process.exit(1)
  }

  // 3) git worktree add
  let wt
  if (args.detached) {
    wt = git(['worktree', 'add', '--detach', dir], root)
  } else {
    wt = git(['worktree', 'add', dir, '-b', args.branch], root)
  }
  if (wt.code !== 0) {
    console.error(`✗ worktree 创建失败：${wt.stderr || wt.stdout}`)
    process.exit(1)
  }

  // 4) node_modules 软链主工作树
  const nm = join(dir, 'node_modules')
  if (!existsSync(nm)) symlinkSync(join(root, 'node_modules'), nm, 'dir')

  console.log(`✓ 隔离 worktree：${dir}`)
  console.log(`  分支模式：${args.detached ? 'detached HEAD' : `新分支 ${args.branch}`}`)
  console.log(`  dev server：http://127.0.0.1:${args.port}/（Ctrl+C 退出）`)
  console.log(`  清理：git worktree remove ${dir}`)

  // 5) 前台起 dev server
  const child = spawn(process.execPath, ['run', 'dev', '--', '--port', String(args.port)], {
    cwd: dir, stdio: 'inherit',
  })
  child.on('exit', (code) => process.exit(code ?? 0))
  const stop = () => { child.kill('SIGTERM'); process.exit(0) }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

main()

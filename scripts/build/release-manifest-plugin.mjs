// P2-52 产物清单插件（vite build，apply:'build'）：
// bundle 落地后在 <outDir>/release-manifest.json 写本次构建的身份清单，跟产物一起发布。
// 清单是判活/巡检的唯一身份依据（判活脚本不再解析 bundle 体、不再依赖 adep CLI）。
// 构建即守门：index/Drop chunk 找不到、或任一 required 标记未命中、或清单写不出来 → 构建失败，不许静默写半份。
import { readFileSync, readdirSync, existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { currentRuntime } from '../release/identity.mjs'

const MANIFEST_NAME = 'release-manifest.json'

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return { code: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() }
}

function fileDigest(fileName, absPath) {
  const buf = readFileSync(absPath)
  // name 存裸文件名（chunk 名），URL 由判活脚本拼 /assets/<name>
  return { name: fileName, bytes: buf.length, md5: createHash('md5').update(buf).digest('hex') }
}

function evalMarker(marker, text) {
  if (text == null) return { hit: false, value: null }
  const re = new RegExp(marker.pattern)
  const m = re.exec(text)
  if (!m) return { hit: false, value: null }
  return { hit: true, value: m[1] ?? null }
}

export default function releaseManifestPlugin() {
  let root = process.cwd()
  let outDir = 'site'
  return {
    name: 'release-manifest',
    apply: 'build',
    configResolved(cfg) {
      root = cfg.root || process.cwd()
      outDir = cfg.build?.outDir || 'site'
    },
    closeBundle() {
      const site = resolve(root, outDir)
      const assetsDir = join(site, 'assets')
      if (!existsSync(assetsDir)) this.error(`release-manifest：产物目录缺失 assets/（${assetsDir}）。`)

      const pick = (re) => readdirSync(assetsDir).filter((n) => re.test(n))
      const indexNames = pick(/^index-[A-Za-z0-9_-]+\.js$/)
      const dropNames = pick(/^Drop-[A-Za-z0-9_-]+\.js$/)
      if (indexNames.length !== 1) this.error(`release-manifest：未唯一找到 index-*.js chunk（${indexNames.join(', ') || '无'}）。构建产物异常，拒绝继续。`)
      if (dropNames.length !== 1) this.error(`release-manifest：未唯一找到 Drop-*.js chunk（${dropNames.join(', ') || '无'}）。构建产物异常，拒绝继续。`)

      const indexJs = indexNames[0]
      const dropJs = dropNames[0]

      // 其余 js/css（供 HEAD 探活），排除 index/drop 本体
      const others = readdirSync(assetsDir)
        .filter((n) => /\.(js|css)$/.test(n) && n !== indexJs && n !== dropJs)
        .map((n) => fileDigest(n, join(assetsDir, n)))

      const chunks = {
        index: fileDigest(indexJs, join(assetsDir, indexJs)),
        drop: fileDigest(dropJs, join(assetsDir, dropJs)),
      }

      // 版本期望值：从仓内源码现解析，不写死
      const swSrc = readFileSync(join(root, 'public/sw.js'), 'utf8')
      const levelSrc = readFileSync(join(root, 'public/marble-drop/js/level.js'), 'utf8')
      const versions = {
        sw: /CACHE_VERSION\s*=\s*'([^']+)'/.exec(swSrc)?.[1] ?? null,
        level: /LEVEL_VERSION\s*=\s*(\d+)/.exec(levelSrc)?.[1] ?? null,
      }

      // 标记逐条在本地产物里实测命中（sw/level 取仓内源码，drop 取构建产物）
      const markersDoc = JSON.parse(readFileSync(join(root, 'scripts/release/markers.json'), 'utf8'))
      const dropBody = readFileSync(join(assetsDir, dropJs), 'utf8')
      const bodies = { sw: swSrc, level: levelSrc, drop: dropBody }
      const markers = markersDoc.markers.map((m) => {
        const ev = evalMarker(m, bodies[m.target])
        const expected = m.kind === 'version'
          ? (m.target === 'sw' ? versions.sw : versions.level)
          : null
        const hit = m.kind === 'version' ? ev.hit && ev.value === expected : ev.hit
        return { id: m.id, target: m.target, kind: m.kind, expected, hit }
      })

      // 守门：required 标记必须命中
      const missing = markers.filter((m) => !m.hit && markersDoc.markers.find((x) => x.id === m.id)?.required !== false)
      if (missing.length) {
        this.error(`release-manifest：本地产物未命中 required 标记：${missing.map((m) => m.id).join(', ')}。请先核对源码标记，不许带残缺清单发布。`)
      }

      const sha = git(['rev-parse', 'HEAD'], root)
      if (sha.code !== 0) this.error(`release-manifest：取 HEAD sha 失败：${sha.stderr}`)
      const status = git(['status', '--porcelain'], root)
      const dirty = status.stdout.split('\n').filter((l) => l && !l.startsWith('??')).length > 0
      const branchRef = git(['rev-parse', '--abbrev-ref', 'HEAD'], root).stdout
      const branch = branchRef === 'HEAD' ? null : branchRef

      const manifest = {
        schema: 2,
        builtFrom: { sha: sha.stdout, dirty, branch },
        builtAt: new Date().toISOString(),
        runtime: currentRuntime(),
        chunks,
        others,
        versions,
        markers,
      }

      mkdirSync(site, { recursive: true })
      writeFileSync(join(site, MANIFEST_NAME), JSON.stringify(manifest, null, 2))
      console.log(`✓ release-manifest：index=${indexJs} drop=${dropJs} others=${others.length} markers=${markers.length}/${markers.length} sha=${sha.stdout.slice(0, 12)}`)
    },
  }
}

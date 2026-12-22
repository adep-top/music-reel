#!/usr/bin/env bun
/**
 * 贴纸字节打包器（v3.49）。
 *
 * 为什么不用「图集合成」：把 16 张 webp 画进一张 canvas 再用 canvas 编 webp，等于对已压缩图二次压缩
 * （实测 PSNR 只有 29.5–32.6dB，星点类贴纸明显糊），且图集体积反而 526–610KB > 原图 511KB。
 *
 * 这里改用**无损直取**：同一主题的 16 个 webp 文件按字节首尾拼接成一个 `.bin`，再配一份偏移表
 * `{ "<file>": [offset, length] }`。浏览器只发 1 个请求拿到整包，`Blob.slice` + `createImageBitmap`
 * 按切片就地解码——像素与逐张下载**完全一致**（零重编码），纹理数量/显存也与原来相同。
 *
 * 产物（提交进仓库，随 public/ 一起发布；原图保留作回退与编辑源）：
 *   public/marble-drop/icons/_pack/<theme>.bin
 *   public/marble-drop/icons/_pack/<theme>.json  { theme, size, files: { "<file>": [offset, len] } }
 *
 * 用法：
 *   bun scripts/build/pack-stickers.mjs              # 全量重打包（20 主题）
 *   bun scripts/build/pack-stickers.mjs night sea    # 只打包指定主题
 *   bun scripts/build/pack-stickers.mjs --check      # 校验产物与 icons/index.json 是否一致（CI 用）
 */
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const ICONS = join(ROOT, 'public/marble-drop/icons')
const OUT = join(ICONS, '_pack')

const args = process.argv.slice(2)
const check = args.includes('--check')
const only = args.filter((a) => !a.startsWith('--'))

async function loadIndex() {
  return JSON.parse(await readFile(join(ICONS, 'index.json'), 'utf8')).themes || {}
}

async function buildTheme(name, theme) {
  const icons = theme.icons || []
  const parts = []
  const files = {}
  let off = 0
  for (const i of icons) {
    const buf = await readFile(join(ICONS, i.file))
    files[i.file] = [off, buf.length]
    parts.push(buf)
    off += buf.length
  }
  const bin = Buffer.concat(parts)
  await writeFile(join(OUT, `${name}.bin`), bin)
  await writeFile(join(OUT, `${name}.json`), JSON.stringify({ theme: name, size: bin.length, files }))
  return { n: icons.length, bytes: bin.length }
}

async function main() {
  const themes = await loadIndex()
  const targets = only.length ? only : Object.keys(themes)
  for (const t of targets) if (!themes[t]) throw new Error(`index.json 里没有主题 ${t}`)

  if (check) {
    let bad = 0
    for (const t of targets) {
      const jsonPath = join(OUT, `${t}.json`)
      const binPath = join(OUT, `${t}.bin`)
      if (!existsSync(jsonPath) || !existsSync(binPath)) { console.error(`✗ ${t}：缺少打包产物（先跑 bun scripts/build/pack-stickers.mjs）`); bad++; continue }
      const meta = JSON.parse(await readFile(jsonPath, 'utf8'))
      const size = (await stat(binPath)).size
      const want = (themes[t].icons || []).map((i) => i.file)
      const got = Object.keys(meta.files)
      const miss = want.filter((f) => !got.includes(f))
      const extra = got.filter((f) => !want.includes(f))
      const badLen = want.filter((f) => meta.files[f] && meta.files[f][0] + meta.files[f][1] > size)
      if (miss.length || extra.length || badLen.length || meta.size !== size) {
        console.error(`✗ ${t}：产物与 index.json 不一致（缺 ${miss.length} / 多 ${extra.length} / 越界 ${badLen.length} / size ${meta.size}≠${size}）`)
        bad++
        continue
      }
      // 逐块校验字节是否仍是原图（防止改图后忘记重打包）
      const bin = await readFile(binPath)
      let diff = 0
      for (const f of want) {
        const [o, l] = meta.files[f]
        const src = await readFile(join(ICONS, f))
        if (l !== src.length || !bin.subarray(o, o + l).equals(src)) diff++
      }
      if (diff) { console.error(`✗ ${t}：${diff} 张图与打包字节不一致（改图后要重打包）`); bad++; continue }
      console.log(`✓ ${t}：${got.length} 张 · ${(size / 1024).toFixed(0)}KB`)
    }
    if (bad) process.exit(1)
    console.log(`\n✓ 贴纸打包校验通过（${targets.length} 个主题）`)
    return
  }

  await mkdir(OUT, { recursive: true })
  let total = 0, count = 0
  for (const t of targets) {
    const r = await buildTheme(t, themes[t])
    total += r.bytes; count += r.n
    console.log(`✓ ${t}: ${r.n} 张 → ${(r.bytes / 1024).toFixed(0)}KB（1 个请求）`)
  }
  console.log(`\n合计 ${count} 张 / ${(total / 1024).toFixed(0)}KB（无损拼接，字节与逐张一致）`)
}

main().catch((e) => { console.error(e); process.exit(1) })

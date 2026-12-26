# P2-69 项目存储治理 —— 旧 hashed bundle 引用闭包盘点（干跑报告）

> **本轮 0 删除**：本报告与配套脚本只做只读盘点，不删除任何对象、不新增删除接口、不改产品代码 / web / functions。
> 基线 HEAD `8d2f468deb9b1a62301a23a6426a45972d8c0da7`，生产站点 `https://music-reel.adep.top`（真机 47.119.137.242）。
> 生成时间口径：2026-12-26（Asia/Shanghai）。所有对象时间均为平台 `updatedAt`，不是本机 mtime。

## 0. 输入、口径与一致性断言

### 0.1 数据来源

| 输入 | 路径 | 说明 |
| --- | --- | --- |
| 全量对象清单 | **默认现拉**：`adep storage ls --json` | 脚本默认真跑拉取，实测第 1 次成功、端到端 **2272 ms**、`data.files[]` **1352 个对象 / 328,149,021 B（312.95 MB）**、JSON 384,887 B（≈385 KB）；拉到即落快照 `output/p269/storage-ls.json` 供离线重放。`storage ls` **无分页参数**（CLI `storageList` 只接受 `prefix`/`environment`），一次返回全量 |
| 全量对象清单（离线重放） | `output/p269/storage-ls.json` | `--from-file=<snapshot>` 显式离线口径；拉不到平台时**不静默退回旧快照**，直接 exit 1（已实测：假 CLI 注入 → 重试 3 次 → exit 1、不写快照） |
| 线上入口真身快照 | `output/p269/prod-index.html`（1054 B） | 平台注入 env 后的线上 HTML，闭包起点 |
| 线上清单快照 | `output/p269/prod-release-manifest.json`（4430 B） | `schema=2`，含 `chunks.index/drop` + `others[]` 22 条，作为清单级引用并入闭包 |
| 线上 SW 快照 | `output/p269/prod-sw.js` | 只读核对，不纳入闭包 |
| 本地构建产物 | `site/` | 仅作 chunk 内容读取源（见 0.3 断言） |

### 0.2 为什么入口用线上快照而不是本地 `site/index.html`

平台部署时会把 `window.__ADEP_ENV__` 注入 HTML（见 `prod-index.html` 头部的内联 `<script>`），所以本地构建出的 HTML 与线上 HTML **字节不同、md5 不同**：本地 `site/index.html` 631 B，线上真身 1054 B。但两边引用的 chunk 名一致（`index-DUJ5Gf41.js` / `index-Dyh8y88t.css`）。因此闭包起点取线上真身快照，避免把注入脚本误当成资源引用。

### 0.3 本地产物 ↔ 线上快照一致性断言（脚本 `assertLocalMatchesProd`，`scripts/research/storage-inventory.mjs:97`）

跑 `bun run build` 让 `site/` 回到 HEAD `8d2f468` 干净产物后，脚本自动比对本地 `site/release-manifest.json` 与 `prod-release-manifest.json`，实测结果（证据：`output/p269/closure.json` → `meta.assertion`）：

| 断言项 | 本地 | 线上快照 | 结果 |
| --- | --- | --- | --- |
| `builtFrom.sha` | `8d2f468deb9b1a62301a23a6426a45972d8c0da7` | 同左 | ✅ |
| `builtFrom.dirty` | `false` | `false` | ✅ |
| `chunks.index.name` / md5 | `index-DUJ5Gf41.js` / `b24c9299…8b8a61` | 同左 | ✅ |
| `chunks.drop.name` / md5 | `Drop-DRha1tKn.js` / `294bea0c…8f859` | 同左 | ✅ |
| `others[]` 22 条 name/md5 | 22 条 | 22 条，逐条 md5 一致 | ✅ |

> 口径（本轮复核时收紧过一次）：**内容**决定闭包可信，`sha` 只决定「这份产物是哪次提交」——
> - **fatal（exit 1，停手不算闭包）**：本地产物缺失 / `dirty !== false` / 任一 chunk 名或 md5 与线上清单不一致；反证实测：把线上快照里 `chunks.index.md5` 改一个字 → 脚本 exit 1 不出报告。
> - **warn（不拦，如实记账）**：`builtFrom.sha` 与线上不同但**全部 chunk 名 + md5 一致**（线上发版后又提交了纯文档/脚本改动，或本地构建来自未发布提交）。此时闭包等价，脚本照常出报告并把 warn 记进证据 `meta.assertion.warnings`。
> - 未发布产物仍强制要求 `dirty=false`——Dirty 构建连「哪次提交」都不确定，直接停手。
>
> **三条反证都真跑过（不是口头承诺）**：①线上快照 `chunks.index.md5` 改末位一个字 → `exit 1`（「停手不计算闭包：chunks.index.md5 不一致」）；②往 `web/src/App.vue` 加一行注释后重建（`dirty=true`）→ `exit 1`（「本地 dirty !== false（实际 true），产物不干净」），还原后重建 `dirty=false`；③只提交文档/脚本改动后重建 → 只出 warn（`本地 7ad0fd3… / 线上 8d2f468…`）且照常出报告、`exit 0`，四张表数字与发版时逐字一致。
> 本地 `builtAt` 是本次重新构建时间，与线上 `14:37:36Z` 不同属正常；内容一致性由上面的 name/md5 逐条保证。

### 0.4 闭包算法（真递归，不是「默认全保留」）

1. **起点**：`prod-index.html` 里的 `<script src>`、`<link href>`（跳过 `data:`、`http(s)` 外链）。
2. **清单并入**：`prod-release-manifest.json` 的 `chunks.index`、`chunks.drop`、`others[]` 全部作为清单级引用并入闭包。
3. **递归解析**（读本地 `site/` chunk 内容）：
   - JS：静态 `import ... from "./x.js"`、副作用 `import "./x.js"`、动态 `import("./x.js")`；文本里所有 `/assets/...` 与裸出现的指纹文件名（audio/bg 等非 import 资源靠这条命中）。
   - CSS：`@import`、`url(...)`（跳过 `data:`）。
   - 引用 token 必须是干净路径字符且命中已知静态资源扩展名（`isPlausibleRef`，脚本 `:57`），避免 minified 代码里跨引号吞出垃圾串。
4. 递归到无新目标为止；每个入闭包对象记录**引用者链**（谁引用它，如 `index-DUJ5Gf41.js ← prod-index.html`）。
5. **`sw.js` 不构成闭包的一部分**：线上 SW 无 precache 清单，只做 runtime cache-first（`SCOPE=/^\/(marble-drop|assets)\//`，`CACHE_VERSION='md-v16'`，`MAX_ENTRIES=120`）；它不静态声明任何 bundle 清单，只是访问时被动缓存。

## 1. 闭包递归 + 可复算

### 1.1 命令

```bash
bun run build            # 让 site/ 回到 HEAD 干净产物（断言前置）
node scripts/research/storage-inventory.mjs     # = bun run report:storage；默认现拉平台清单，2.3s 跑完
node scripts/research/storage-inventory.mjs --from-file=output/p269/storage-ls.json   # 离线重放同一份快照
```

### 1.2 两遍跑结果逐字一致

连续跑多遍（含「默认现拉」与「`--from-file` 离线重放」两种口径），结果逐字一致（比对 `path + bytes` 排序后串）：

| 桶 | 第一遍 count / bytes | 第二遍 count / bytes | 一致 |
| --- | --- | --- | --- |
| keep | 30 / 3,514,965 | 30 / 3,514,965 | ✅ |
| candidate | 0 / 0 | 0 / 0 | ✅ |
| uncertain | 861 / 142,441,400 | 861 / 142,441,400 | ✅ |
| keepPrefix | 441 / 28,366,091 | 441 / 28,366,091 | ✅ |
| protected | 20 / 153,826,565 | 20 / 153,826,565 | ✅ |
| **total** | **1352 / 328,149,021** | **1352 / 328,149,021** | ✅ |

闭包集合两遍均为 26 个 assets 对象（17 js + 7 css + 1 m4a + 1 jpg）。证据：`output/p269/closure.json`、`output/p269/inventory.json`。

### 1.3 反证：动态 import 解析确实在起作用

- **夹具反证**（`--self-test` 内置）：把闭包起点改成「不解析动态 import」，夹具闭包由 7 收缩到 5，keep 由 6 降到 5——动态路径上的 chunk 不再被证明可达。
- **真机清单上的表现**：在真实清单上关闭动态 import 后闭包仍为 26、与正常一致。原因：本应用所有 JS chunk 都已被 `release-manifest.json` 的 `others[]/chunks` 枚举，清单是可达性的主要来源；不在 manifest 里的两个闭包对象（`audio/piano-slow-fast.m4a`、`bg/frost-glass.jpg`）是经字符串正则命中、不经动态 import。动态 import 解析在这里是双保险，夹具证明它不是摆设。

## 2. 四张表

> 占比口径：分母为全量 328,149,021 B（312.95 MB）。

### 表 1 保留（keep）：30 个 / 3,514,965 B（3.35 MB，1.07%）

闭包内对象 + 站点入口/配置。引用者链见末列；`←` 左侧是直接引用者，向右回溯到入口/清单。

| 对象 | bytes | updatedAt | 引用者链 |
| --- | --- | --- | --- |
| site/index.html | 631 | 2026-12-25 | 入口文件 |
| site/sw.js | 2052 | 2026-12-25 | 缓存配置 |
| site/_headers | 1102 | 2026-12-25 | 缓存规则配置 |
| site/release-manifest.json | 4430 | 2026-12-25 | 产物身份清单 |
| site/assets/index-DUJ5Gf41.js | 278,132 | 2026-12-25 | prod-index.html ← release-manifest.json ← Drop / AuthCallback / Composer / Editor / Gallery / OpsPage / PointsPage / ShareDialog / ToggleSwitch / exporter / marbleLimits / mdPlan |
| site/assets/index-Dyh8y88t.css | 103,223 | 2026-12-25 | prod-index.html ← release-manifest.json |
| site/assets/Drop-DRha1tKn.js | 80,923 | 2026-12-25 | release-manifest.json ← index-DUJ5Gf41.js |
| site/assets/Editor-DlSGV3Lw.js | 922,528 | 2026-12-25 | release-manifest.json ← index-DUJ5Gf41.js |
| site/assets/src-D3CrC9ia.js | 787,373 | 2026-12-25 | release-manifest.json ← exporter-DzqNJtij.js |
| site/assets/butterchurn-CDzseDXr.js | 198,376 | 2026-12-25 | release-manifest.json ← Drop-DRha1tKn.js |
| site/assets/butterchurnPresetsMinimal.min-0XzOoC5r.js | 189,626 | 2026-12-25 | release-manifest.json ← Drop-DRha1tKn.js |
| site/assets/Composer-B7t-eaFu.js | 25,638 | 2026-12-25 | release-manifest.json ← index-DUJ5Gf41.js |
| site/assets/mdPlan-B6QLVYIi.js | 22,639 | 2026-12-25 | release-manifest.json ← index-DUJ5Gf41.js ← Drop-DRha1tKn.js |
| site/assets/OpsPage-t-BoNzZp.js | 19,874 | 2026-12-25 | release-manifest.json ← index-DUJ5Gf41.js |
| site/assets/ShareDialog-D0UqLrbd.js | 17,023 | 2026-12-25 | release-manifest.json ← Drop-DRha1tKn.js ← Gallery-T94M3-HK.js |
| site/assets/Gallery-T94M3-HK.js | 10,335 | 2026-12-25 | release-manifest.json ← index-DUJ5Gf41.js |
| site/assets/exporter-DzqNJtij.js | 9,755 | 2026-12-25 | release-manifest.json ← Drop-DRha1tKn.js ← Editor-DlSGV3Lw.js |
| site/assets/marbleLimits-DiZ8bzT1.js | 7,463 | 2026-12-25 | release-manifest.json ← Drop / Composer / Editor |
| site/assets/PointsPage-BvdkTowv.js | 2,068 | 2026-12-25 | release-manifest.json ← index-DUJ5Gf41.js |
| site/assets/AuthCallback-Ccl1R3-h.js | 1,728 | 2026-12-25 | release-manifest.json ← index-DUJ5Gf41.js |
| site/assets/ToggleSwitch-BElsO7XK.js | 778 | 2026-12-25 | release-manifest.json ← Composer-B7t-eaFu.js ← Editor-DlSGV3Lw.js |
| site/assets/_commonjsHelpers-CqkleIqs.js | 116 | 2026-12-25 | release-manifest.json ← butterchurn / butterchurnPresetsMinimal |
| site/assets/Drop-BfZQsccG.css | 14,587 | 2026-12-25 | release-manifest.json |
| site/assets/Composer-BJFxebd4.css | 4,017 | 2026-12-25 | release-manifest.json |
| site/assets/OpsPage-Chke5Mmi.css | 6,617 | 2026-12-25 | release-manifest.json |
| site/assets/PointsPage-DAP8Te8O.css | 1,090 | 2026-12-25 | release-manifest.json |
| site/assets/AuthCallback-D9W7xEG9.css | 1,018 | 2026-12-25 | release-manifest.json |
| site/assets/ShareDialog-B9XI0W6I.css | 457 | 2026-12-25 | release-manifest.json |
| site/assets/audio/piano-slow-fast.m4a | 620,562 | 2026-12-25 | index-DUJ5Gf41.js（字符串引用） |
| site/assets/bg/frost-glass.jpg | 180,804 | 2026-12-25 | Editor-DlSGV3Lw.js（字符串引用） |

> 完整机器可读链：`output/p269/closure.json` → `closure[].referrers`。

### 表 2 候选删除（candidate）：默认宽限口径下 **0 个 / 0 B**

判定条件三条同时满足：不在闭包内 **且** 平台 `updatedAt` 早于宽限期（默认 `--max-age-days 7`）**且**文件名符合 `<name>-<hash8>.ext` 指纹形态。

**实测：当前没有任何对象同时满足三条。** 原因：清单里最早的对象 `updatedAt` 为 2026-12-20，距今（12-26）约 6 天，全部仍在 7 天宽限期内。

放宽口径（`--max-age-days 0`，仅作容量规划，**不是本轮候选**）的可回收池：

| 口径 | 数量 | bytes | 其中 js | 其中 css |
| --- | --- | --- | --- | --- |
| 宽限 0 天的未引用指纹对象 | 840 | 138,614,900 B（132.19 MB） | 745 / 127.53 MB | 95 / 4.66 MB |

按 `updatedAt` 日期分布（该池内）：

| 日期 | 数量 | bytes |
| --- | --- | --- |
| 2026-12-20 | 8 | 3.19 MB |
| 2026-12-21 | 89 | 50.48 MB |
| 2026-12-22 | 263 | 31.18 MB |
| 2026-12-23 | 129 | 13.19 MB |
| 2026-12-24 | 297 | 28.73 MB |
| 2026-12-25 | 54 | 5.43 MB |

池中体积最大的对象是若干旧版 `index-*.js`（单个体积 ≈1.2 MB，均为 12-21 构建）。逐条清单见 `output/p269/relaxed/inventory.json` → `buckets.candidate`（含 `path/bytes/updatedAt/reason`）。

### 表 3 不确定（uncertain）：861 个 / 142,441,400 B（135.84 MB，43.41%）

**不确定项一律不进候选删除。** 按原因分三类：

| 子类 | 数量 | bytes | 原因 |
| --- | --- | --- | --- |
| 宽限期内的未引用指纹对象 | 840 | 138,614,900 B（132.19 MB） | 不在闭包、指纹命名，但 `updatedAt` 距今 ≤ 7 天，仍在宽限期；待过期后再按表 2 口径复核 |
| 非指纹命名 assets 资源 | 2 | 3,730,306 B（3.56 MB） | 文件名不符合指纹形态，静态闭包未命中，需人工确认用途 |
| 历史误部署残渣（非 assets 前缀） | 19 | 96,194 B（0.09 MB） | 早期误传到 `site/` 的源码残渣，需人工确认后另行处理 |

**非指纹 assets（2 个，人工确认）**：

| 对象 | bytes | 说明 |
| --- | --- | --- |
| site/assets/audio/demo.m4a | 729,839 | 本地 `public/assets/audio/` 随构建带出，prod chunk 未引用 |
| site/assets/audio/long-180s.m4a | 3,000,467 | 仅 `verify:long` 探测脚本按路径取用，prod chunk 未引用 |

**残渣清单（19 个，人工确认，不在自动删除范围）**：

- `site/src/` 15 个：`api.js`、`main.js`、`router.js`、`state.js`、`ui.js`、`style.css`、`pages/composer.js`、`pages/editor.js`、`pages/gallery.js`、`pages/home.js`、`render/engine.js`、`render/exporter.js`、`render/particles.js`、`render/pluck.js`、`render/themes.js`
- 根级残渣 4 个：`site/package.json`、`site/tsconfig.json`、`site/.DS_Store`、`site/.hosting.json`

> 另：本次闭包没有「引用了但清单中不存在」的悬空对象（`closureMissing = []`）。

### 表 4 总计

| 桶 | 数量 | bytes | 占全量比例 | 处置口径 |
| --- | --- | --- | --- | --- |
| keep 保留 | 30 | 3,514,965（3.35 MB） | 1.07% | 闭包内，禁止动 |
| candidate 候选（7d 宽限） | 0 | 0 | 0% | 干跑口径，本轮不删 |
| uncertain 不确定 | 861 | 142,441,400（135.84 MB） | 43.41% | 保守保留，逐条复核后再定 |
| keepPrefix 整前缀保留 | 441 | 28,366,091（27.05 MB） | 8.64% | `site/marble-drop/**`，见 2.x 论证 |
| protected 黑名单业务数据 | 20 | 153,826,565（146.70 MB） | 46.88% | 脚本不触碰 |
| **全量** | **1352** | **328,149,021（312.95 MB）** | 100% | — |

protected 拆分：`songs/` 11 个 / 22,698,905 B（21.65 MB）；`videos/` 9 个 / 131,127,660 B（125.05 MB）。

### 2.x 为什么 `site/marble-drop/**` 整前缀保留（441 个 / 27.05 MB，不计入可回收空间）

- 这些文件**不带指纹命名**（字体、贴纸 webp、引擎 js、json 清单、bin 包），改版本靠 SW 的 `CACHE_VERSION` 手动递增生效；
- 运行时按 JSON 清单（`icons/index.json`、`props/index.json`）与字符串拼接动态引用，**静态闭包不可证**；
- `_headers` 只给 `/marble-drop/*` 10 分钟缓存，与 assets 的 immutable 一年口径不同；
- 因此整前缀保留，本报告的任何可回收容量都**不含**这 27.05 MB。

## 3. 安全边界

### 3.1 代码位置

- 黑名单前缀：`scripts/research/storage-inventory.mjs:30`
  `videos/`、`songs/`、`shares/`、`uploads/`、`marble-drop/`。
- 删除作用域闸门：`guardDeletableScope()`，脚本 `:36`；进入候选前在 `:292` 调用。黑名单命中 → `process.exit(2)` 并打印命中项；非 `site/assets/` 前缀 → 直接抛错退出。
- 分类主流程：`classify()`，脚本 `:237`。

### 3.2 黑名单注入实测（退出码 2）

`--self-test` 夹具把 `videos/v.mp4` 注入删除作用域，闸门拦截实测输出：

```
[P2-69][安全拦截] 黑名单前缀命中，拒绝进入删除候选：videos/v.mp4（匹配 videos/）
PASS [c] videos/ 注入删除作用域 → 退出码 2
```

真实清单上，20 个 songs/videos 对象全部落在 `protected` 桶，未进入 candidate / uncertain 的删除语境。

### 3.3 脚本无删除 / 远端写入调用（grep 自证）

- 无 `DELETE` 方法调用、无 `storageRemove`、无 `unlink`、无远端 `writeFile`；
- `fetch(` 只出现在可选的 `--from-url` 交叉验证分支（GET，默认关闭，脚本内不内置任何 DNS 钉机 / IP / 证书绕过）；
- 本地 `writeFileSync` 只写 `output/p269/` 证据 JSON；`rmSync` 只清自检临时目录。

## 4. 「删了会不会白屏」论证

### 4.1 当前版本为什么不受影响

当前线上版本所需的 26 个 assets 全部在表 1 闭包内，不进入候选；静态资源按需拉取，站点运行时不扫描整个存储目录。删除未被引用的旧 bundle，对当前版本加载没有直接影响（只读探测结论；本轮未做删除验证）。

### 4.2 最坏情况（删除旧 bundle 可能打挂的场景）

1. **旧 HTML 仍被中间层持有**：旧版 `index.html` 可能残留在浏览器本地缓存、浏览器/代理缓存、公司或公共网络代理、社交平台爬虫快照里。旧 HTML 指向旧 hash chunk；若旧 chunk 已被删，旧 HTML 加载时对应 JS/CSS 404，页面白屏。
2. **长开标签页懒加载旧 route chunk**：SPA 入口 chunk 已加载，但页面长时间挂着，用户后续点到某路由时才懒加载对应 chunk；若该懒加载 chunk 是旧版本且已被删，路由渲染失败。
3. **Service Worker 淘汰行为**：SW 是 runtime cache-first，只缓存访问过的资源；`MAX_ENTRIES=120`，超出后按插入顺序淘汰最早条目。旧 bundle 一旦被淘汰出 SW 缓存，再访问就要回源；源上已删则 404。SW 不 precache 清单，不会主动保养老 bundle。
4. **第三方页面/嵌入快照**：历史分享卡片、旧版海报若内嵌过旧资源 URL，删除后同样 404（本应用分享链路主要是路由 URL，风险低于直链资源，但不排除历史快照）。

### 4.3 `no-cache` 能削弱但不能消除风险

`/index.html`、`/`、`/sw.js` 在 `_headers` 里是 `no-cache`，新访客拿到的是最新 HTML、指向最新 chunk，这削弱了风险；但它管不到：用户本地已持有的旧 HTML、中间代理缓存、爬虫快照、长开标签页。因此**不能**以「HTML no-cache」为由直接批量清旧 bundle。

### 4.4 兜底措施（建议在真正删除阶段执行）

1. **分批 + 观察期**：按表 2 日期分布分批删（先最老的 12-20 一批），每批后观察 24–72 h，监控 404 与白屏反馈，无异常再继续下一批；每批后跑 `verify:prod-markers` 与线上抽样。
2. **保留最近 N 版入口 chunk**：建议至少保留当前版 + 上一版的 `index-*.js`、`index-*.css` 及其直达依赖，不随第一批清掉。
3. **先确认备份口径**：删除前确认平台侧/本地有无旧版本副本；本仓库 `site/` 是 HEAD 产物，**不含旧版本 bundle**，对象一旦删除无法从本仓库重建——本报告不承诺「可恢复」。

## 5. 一次性成本

### 5.1 列举成本

- `adep storage ls` **无分页参数**（CLI 源码：`storageList` 只接受 `prefix`、`environment` 两个查询参数，`node_modules/@adep/cli/dist/index.js:10897`），一次返回全量。
- 全量清单实测：1352 对象、328,149,021 B，JSON 384,887 B（≈385 KB）；**现拉端到端 2272 ms**（本机，含 CLI 进程启动 + 1 次 API 往返）。
- 默认口径就是现拉（`node scripts/research/storage-inventory.mjs`）；`--from-file` 是显式离线重放。拉取失败会重试 3 次（0 / 1.5s / 3s 退避）后 exit 1，不会静默拿旧快照出报告。
- 本机 FlClash TUN fake-ip 下 `adep.top` 偶发 `fetch failed`；`storage ls` 首跑曾 10.6s 超时，重试第 2 次成功——这也是「默认现拉 + 重试 + 显式离线」这条设计的事实依据。

### 5.2 删除成本估算（估算，非实测删除）

- CLI 只有单文件删除：`adep storage rm <remote-path>`，参数是单个路径；源码 `storageRemove` 发单条 `DELETE /files/<encoded path>`（`dist/index.js:10931`），**无批量、无 glob、无合并删除原语**。
- 实测基准（本机当前网络）：
  - 小前缀 `ls`（songs/ 11 个）端到端 **805 ms**（CLI 进程启动 + 1 次 API 往返）；
  - 大前缀 `ls`（assets/ 868 个）端到端 **3025 ms**；
  - 直连静态 index.html 的纯 API RTT（curl，resolve 钉机）：TTFB **113 ms**。
- 按表 2 放宽口径的 840 个文件串行删除估算：
  - 乐观（纯 API RTT 113 ms/次）：840 × 0.12 s ≈ **101 s（约 1.7 min）**；
  - 保守（CLI 进程启动 805 ms/次）：840 × 0.8 s ≈ **672 s（约 11.2 min）**。
  - 以上为单线程串行估算；CLI 无批量能力，实际只能在脚本里循环逐条调，可有限并发但需自做限流与失败重试。
- 平台侧未提供批量删除接口（CLI 命令面仅 upload/download/ls/rm，`dist/index.js:43049–43117`）。

### 5.3 删除 132 MB 级对象对线上的影响

- 静态资源按需拉取，当前版本所需对象全在闭包内；删除未引用对象不改变当前版本的请求路径。
- 本项目静态站**无本地镜像**，删除后旧对象不再回源；影响仅限 4.2 枚举的旧 HTML / 旧标签页 / SW 淘汰后回源场景。
- 本节为只读探测下的判断，未执行删除验证。

## 6. 建议批次（供后续排期，本轮不动手）

| 批次 | 对象 | 前置条件 | 动作 |
| --- | --- | --- | --- |
| 批次 0 | — | 本轮 | 0 删除，仅出报告与证据 JSON |
| 批次 A | 12-20 跨出 7 天宽限的最老一批（8 个 / 3.19 MB） | 宽限期过期 + 备份口径确认 + 保留最近 2 版入口 chunk | 小批量试删，观察 24–72 h |
| 批次 B | 12-21 旧版（89 个 / 50.48 MB，剔除保留的最近版） | 批次 A 无 404 / 白屏反馈 | 分批删，每批后跑线上校验 |
| 批次 C | 12-22 及以后的未引用指纹对象（其余 ≈78.3 MB / 783 个） | 批次 B 观察期通过 | 继续分批推进 |
| 批次 D（人工单独立项） | 残渣 19 个 / 0.09 MB + 非指纹音频 2 个 / 3.56 MB | 人工确认用途 | 不走自动删除链路，单独决策 |
| 不动 | `site/marble-drop/**` 441 个 / 27.05 MB；songs 11；videos 9 | — | 整前缀保留 / 黑名单 |

## 7. 自检与复跑记录

### 7.1 `--self-test` 真实输出

```
[P2-69][安全拦截] 黑名单前缀命中，拒绝进入删除候选：videos/v.mp4（匹配 videos/）
=== P2-69 内置自检 ===
PASS [a] 被引用 chunk 「保留」且引用者链非空
PASS [b] 未引用 + 超宽限 + 指纹名 → 候选
PASS [c] videos/ 注入删除作用域 → 退出码 2
PASS [d] 悬空引用 → 不确定而非候选
PASS [e] 宽限期内指纹名 / 非指纹名 → 不确定
PASS [f] videos 登记为 protected，不进删除桶

=== 反证：关闭动态 import 解析 ===
动态开：closure=7 keep=6 uncertain=4 candidate=1
动态关：closure=5 keep=5 uncertain=4 candidate=1
闭包收缩 2 个对象（动态 import 路径上的 chunk 不再被证明可达）

自检全部通过。
```

各用例「什么情况下会红」：

- (a) 被引用 chunk 没进 keep，或引用者链为空 → 闭包没递归到静态 import；
- (b) 8 天前 + 指纹名的未引用对象没进 candidate → 年龄 / 指纹判定失效；
- (c) 黑名单路径没以退出码 2 拦截 → 安全闸失效；
- (d) 悬空引用（import 了不存在的对象）进了 candidate，或没进不确定 → 悬空引用分类失效；
- 附加：宽限期内对象 / 非指纹名对象进了候选 → 保守口径被破坏。

### 7.2 证据文件

| 文件 | 内容 |
| --- | --- |
| `output/p269/closure.json` | 闭包 26 条（path/kind/referrers）、closureMissing、一致性断言与运行 flags |
| `output/p269/inventory.json` |  totals + 五桶明细（keep/candidate/uncertain/keepPrefix/protected） |
| `output/p269/relaxed/inventory.json` | `--max-age-days 0` 口径下的规划池（840 条候选明细） |
| `output/p269/storage-ls.json` | 全量对象原始清单（未跟踪） |

### 7.3 踩到的坑与备注

- 脚本路径深度：`scripts/research/` 下的仓库根是 `../..`（不是 `../../..`），首跑曾因此 ENOENT。
- minified JS 里 `import"){...` 这类串会让引用正则跨引号吞出垃圾路径；已加 token 字符集 + 静态扩展名双重过滤，`closureMissing` 归零。
- 真机清单上动态 import 关闭后闭包不收缩：所有 JS chunk 都被 manifest 枚举，动态解析是双保险；动态解析有效性由夹具反证证明。
- 本机网络偶发 `fetch failed`（10.6s 超时后重试成功）；报告内所有 RTT 均标注为实测基准或估算，不与平台 SLA 混用。
- **复核时改掉的一处设计缺陷**：脚本初版默认吃 `output/p269/storage-ls.json` 这个未跟踪快照——换台机器直接 ENOENT，重复跑还会静默复用过期清单（「可重复跑」变成「可重复读旧数」）。现改为**默认现拉**（`adep storage ls --json`）、拉到即落快照、失败重试 3 次后 `exit 1`，`--from-file` 才是显式离线重放；失败分支实测：假 CLI 注入 → 3 次失败 → `exit 1` 且不写快照。
- **失败归因也补过一次**：`execFileSync` 抛出的 `Command failed` 里没有真原因（平台错误 JSON 在 stdout、bun 包装器在 stderr），初版只打 message 等于只说「失败了」——与 P2-68 修 `adep site info` 同属一类坑。现在 stderr/stdout 都带（截断 400/800 字符）。

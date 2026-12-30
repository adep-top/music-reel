# P2-70 线上静态产物卫生 + 源码泄露审计（现状报告，0 删除）

> **后续处理（2026-12-30）**：经用户授权，已逐条删除本报告列出的 18 个历史静态对象，并逐条复测；平台清单确认 18 项均已不存在。`bun run verify:static-hygiene` 实测 `leak=0 / unknown=0`，`bun run verify:prod-markers` 通过。删除前逐项核对大小、更新时间和 MD5，执行与复测记录在 `output/p270/delete-execution-20261230.json`（不入库）。以下正文保留 2026-12-26 的历史取证与当时“未删除”状态，不代表现状；平台托管的 `.hosting.json` 未删除。

> **本轮 0 删除、0 远端写入**：本报告与配套脚本只做只读扫描 / GET 探测 / 本地账本，未执行任何 `adep storage rm`，未 commit、未 push。
> 基线 HEAD `a59bb74`，生产站点 `https://music-reel.adep.top`。
> 取证时间口径：2026-12-26（Asia/Shanghai）；对象时间均为平台 `updatedAt`（UTC），不是本机 mtime。
> 配套账本：`output/p270/delete-ledger.json`（本地未跟踪，不入库）。

## 0. 结论摘要

**当前线上旧版前端源码 89,011 B（`site/src/` 15 个文件）+ 根级 `package.json` / `tsconfig.json` / `.DS_Store`（7,152 B）共 18 个对象、96,163 B 公开可读；`.hosting.json` 未泄露（平台侧 404 拦掉）；目录列举未开放（`/src/` 200 但回 SPA 壳）。**

本轮**没有删除任何对象**；18 个可删对象已逐条落账本（§4），**等用户点头后再逐条执行**。这是「当前正在泄露」的现状记录，未做任何清除或恢复性操作。

线上巡检实测（`bun run verify:static-hygiene`，exit 1）：**leak=18、ok-spa-fallback=1、ok-blocked=1、unknown=0**；本地 `site/` 扫描 0 违例。

## 1. 取证表

探测方式：对线上站点逐条 GET，判定以 **content-type + 响应体首字节**为准，不只看状态码。`/src/` 状态码 200 但响应体是 SPA 壳，不是目录列举。

| 线上路径 | 存储路径 | HTTP | content-type | bytes | 首字节（截断） | 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| `/src/main.js` | `site/src/main.js` | 200 | `text/javascript;charset=utf-8` | 474 | `import { resolveRoute } from './router.j` | **leak：源码可读** |
| `/src/api.js` | `site/src/api.js` | 200 | `text/javascript;charset=utf-8` | 2,034 | `// 云函数调用封装：前缀 /api` | **leak：源码可读** |
| `/src/router.js` | `site/src/router.js` | 200 | `text/javascript;charset=utf-8` | 810 | `// Hash 路由：#/、#/composer、#/edi` | **leak：源码可读** |
| `/src/ui.js` | `site/src/ui.js` | 200 | `text/javascript;charset=utf-8` | 1,641 | `// 轻量 DOM 工具。 export function` | **leak：源码可读** |
| `/src/state.js` | `site/src/state.js` | 200 | `text/javascript;charset=utf-8` | 380 | `// 本地暂存：编排草稿（未入` | **leak：源码可读** |
| `/src/style.css` | `site/src/style.css` | 200 | `text/css;charset=utf-8` | 8,994 | `:root { --bg: #171522;` | **leak：样式源码可读** |
| `/src/pages/home.js` | `site/src/pages/home.js` | 200 | `text/javascript;charset=utf-8` | 1,847 | `import { api } from '../api.js?v=16'` | **leak：源码可读** |
| `/src/pages/gallery.js` | `site/src/pages/gallery.js` | 200 | `text/javascript;charset=utf-8` | 2,410 | `import { api } from '../api.js?v=16'` | **leak：源码可读** |
| `/src/pages/composer.js` | `site/src/pages/composer.js` | 200 | `text/javascript;charset=utf-8` | 7,491 | `import { api } from '../api.js?v=16'` | **leak：源码可读** |
| `/src/pages/editor.js` | `site/src/pages/editor.js` | 200 | `text/javascript;charset=utf-8` | 17,023 | `import { api } from '../api.js?v=16'` | **leak：源码可读** |
| `/src/render/engine.js` | `site/src/render/engine.js` | 200 | `text/javascript;charset=utf-8` | 36,703 | `// 帧合成器：按某一时刻 ms 在` | **leak：源码可读** |
| `/src/render/exporter.js` | `site/src/render/exporter.js` | 200 | `text/javascript;charset=utf-8` | 3,919 | `// 代码合成导出：canvas.captureSt` | **leak：源码可读** |
| `/src/render/particles.js` | `site/src/render/particles.js` | 200 | `text/javascript;charset=utf-8` | 2,241 | `// 装饰粒子：落叶 / 气泡 / 光` | **leak：源码可读** |
| `/src/render/pluck.js` | `site/src/render/pluck.js` | 200 | `text/javascript;charset=utf-8` | 1,971 | `// 拨片命中音效：WebAudio 合成` | **leak：源码可读** |
| `/src/render/themes.js` | `site/src/render/themes.js` | 200 | `text/javascript;charset=utf-8` | 1,073 | `// 配色主题与视觉模板参数。` | **leak：源码可读** |
| `/package.json` | `site/package.json` | 200 | `application/json` | 739 | `{ "name": "music-reel", "version": "` | **leak：配置可读** |
| `/tsconfig.json` | `site/tsconfig.json` | 200 | `application/json` | 265 | `{ "compilerOptions": { "target": "` | **leak：配置可读** |
| `/.DS_Store` | `site/.DS_Store` | 200 | `application/octet-stream` | 6,148 | `Bud1` | **leak：macOS 噪声文件可读** |
| `/.hosting.json` | `site/.hosting.json` | 404 | `application/json` | 188 | `{"error":{"code":"FN_NOT_FOUND",…` | **ok-blocked：平台拦掉，无配置泄露** |
| `/src/` | （目录列举探测） | 200 | `text/html;charset=utf-8` | 1,054 | `<!doctype html><html lang="zh-CN">` | **ok-spa-fallback：SPA 壳，非目录列举** |

> bytes 取平台清单 `size`（原始字节）；脚本 `text()` 读出的字符长度与 `size` 略有出入（多字节字符 / 二进制解码），不影响判定。
> `.hosting.json` 响应体是平台 `FN_NOT_FOUND` JSON，按口径判 `ok-blocked`；本报告不回贴其内容。

### 1.1 判定口径（分类器五态，`scripts/release/static-hygiene.mjs` → `classifyProbe`）

| 状态 | 条件 | 是否判红 |
| --- | --- | --- |
| `leak` | 200 且 content-type ∈ js/css/json/octet-stream，且响应体不是 SPA 壳 | **红（exit 1）** |
| `ok-404` | 404，body 不是平台 `FN_NOT_FOUND` JSON | 不红 |
| `ok-spa-fallback` | 200 text/html 且响应体是 SPA 壳（`<!doctype html>` + `#app`） | 不红 |
| `ok-blocked` | 404 且 body 是平台 `FN_NOT_FOUND` JSON（平台侧拦掉） | 不红 |
| `unknown` | 网络不可达 / 其他状态码 / 内容类型无法归类 | 只记录，**不计红** |

## 2. 密钥面

- **`.hosting.json`：未泄露。** 线上 `/.hosting.json` 返回 404 + 平台 `FN_NOT_FOUND` JSON（`ok-blocked`），平台侧把该托管配置拦在公网之外。该对象在存储清单里为 `private`（31 B，平台托管），本轮明确**不在删除范围**（§4 excluded）。
- **`/package.json`：未命中敏感键。** 顶层键名仅 `name / version / private / type / description / scripts / dependencies / engines`；对响应体做 `token / key / secret / webhook / password / apikey` 关键词扫描，**未命中**。按口径只报键名与命中情况，不回贴文件内容。
- 15 个 `src/*.js` 是前端展示/渲染逻辑，取证首字节未见密钥；`api.js` 只做云函数前缀调用封装（前缀 `/api`），未在源码里硬编码后端地址。
- 本轮未发现 `.env`、`node_modules/`、`.vue` 单文件组件残留在线上（规则已前置覆盖，见 §5）。

## 3. 溯源

### 3.1 时间线（平台 `updatedAt`，UTC）

| 时间（UTC） | 事件 | 凭据 |
| --- | --- | --- |
| `2026-12-20 03:08:27` | 根 `package.json`、`tsconfig.json` 上传 | 清单 `updatedAt` 两者同为 `03:08:27.631Z` |
| `2026-12-20 06:17:04` | `.DS_Store` 上传 | 清单 `updatedAt 06:17:04.399Z`，首字节 `Bud1` |
| `2026-12-20 06:17:05~06` | `src/` 15 个源码文件上传 | 清单 15 条 `updatedAt 06:17:05.455Z ~ 06:17:06.285Z` |
| `2026-12-20 06:30:58` | 迁移提交 `ad78607`「refactor: 前端迁移到 Vue 3 + vue-router + Vite」 | git `%ci`：2026-12-20 14:30:58 +0800 |
| `2026-12-20 06:33:23` | 第一批 Vite `assets/` 指纹产物上传 | 清单最早 `site/assets/index-D8gBeOaX.css`，`06:33:23.189Z` |

顺序：**根级两个配置 → 旧 `web/` 源码与 `.DS_Store` → 迁移提交 → 新构建产物 `assets/`**。旧对象没有随切换产物目录被清掉。

### 3.2 逐字节 md5 证据

- `site/src/api.js` md5 `8306eacabcedc2eb81e39d9acd976b86`，与 `ad78607^:web/src/api.js` **逐字节相同**。其余 14 个 `src/*` 文件同样与 `ad78607^:web/` 对应 blob 逐字节一致（md5 见 §4 账本表；15 条全部匹配，无不一致项）。
- 迁移前根 `package.json` 原文有 `"site:deploy": "adep site deploy web --spa"`（`ad78607^:package.json` 第 12 行）——当时部署的是**整个前端目录 `web/`**，连 `web/src/` 源码和 `.DS_Store` 一起传上去。
- `site/package.json` md5 `664ea6230768bcdac94d2f28720b2df5`，与仓库首提交 `25bb645:package.json` 逐字节相同；`site/tsconfig.json` md5 `ae9816f8b0e3dd2d1b8973a7a3c62a3b`，与仓库根 `tsconfig.json` 逐字节相同。
- **这两条根级文件不是 `site deploy web` 传的**：`ad78607^:web` 树里只有 `assets/ index.html src/`，从来没有 `package.json` / `tsconfig.json`。它们是更早一次**根目录级上传/部署**留下的；该次操作无审计日志、命令已不可考，如实记账，不做推断。

### 3.3 根因

发布链路从「上传源码目录 `web/`」改成「上传构建产物 `site/`」，但平台 `adep site deploy` 只做**增量上传、不 prune**（P2-69 已读 CLI 源码确认：部署只遍历本地增量上传，不删除线上多余对象）。旧对象永久留在同一个 `site/` 前缀下，继续公开可读。

## 4. 删除清单（18 个对象，96,163 B，**等用户点头再执行**）

> 账本原件：`output/p270/delete-ledger.json`。下表逐条给出 bytes / `updatedAt` / md5 / 判定依据 / 删后预期。
> **本轮 0 删除。** 执行需用户明确点头；平台 CLI **无批量 / glob**，只能逐条 `adep storage rm <path>`（存储路径带 `site/` 前缀）。

### 4.1 可删对象（18 / 96,163 B）

| # | 存储路径 | 线上路径 | bytes | updatedAt (UTC) | md5 | 判定依据 | 删后预期 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `site/src/main.js` | `/src/main.js` | 474 | `2026-12-20T06:17:05.852Z` | `01fd1f8bb4b0a14756a9ecadd6d34d9d` | 与 `ad78607^:web/src/main.js` 逐字节相同，迁移前源码，随旧版目录直传残留 | SPA 兜底 200 + text/html 壳；未命中静态资源时也可能 404 |
| 2 | `site/src/api.js` | `/src/api.js` | 2,034 | `2026-12-20T06:17:06.065Z` | `8306eacabcedc2eb81e39d9acd976b86` | 与 `ad78607^:web/src/api.js` 逐字节相同，迁移前源码 | 同上 |
| 3 | `site/src/router.js` | `/src/router.js` | 810 | `2026-12-20T06:17:05.897Z` | `757043646e2f25babd14da81a70cf3c9` | 与 `ad78607^:web/src/router.js` 逐字节相同，迁移前源码 | 同上 |
| 4 | `site/src/ui.js` | `/src/ui.js` | 1,641 | `2026-12-20T06:17:05.455Z` | `1491677f04033f9c81a82629afbf01ef` | 与 `ad78607^:web/src/ui.js` 逐字节相同，迁移前源码 | 同上 |
| 5 | `site/src/state.js` | `/src/state.js` | 380 | `2026-12-20T06:17:05.948Z` | `fb0a11b70f84048067b69a8c5faaad9b` | 与 `ad78607^:web/src/state.js` 逐字节相同，迁移前源码 | 同上 |
| 6 | `site/src/style.css` | `/src/style.css` | 8,994 | `2026-12-20T06:17:06.010Z` | `e44b94308ddec6a95ad1aa115087d71d` | 与 `ad78607^:web/src/style.css` 逐字节相同，迁移前样式源码 | 同上 |
| 7 | `site/src/pages/home.js` | `/src/pages/home.js` | 1,847 | `2026-12-20T06:17:06.170Z` | `74e93e989a34d14545ab5cb9f6201fa9` | 与 `ad78607^:web/src/pages/home.js` 逐字节相同，迁移前源码 | 同上 |
| 8 | `site/src/pages/gallery.js` | `/src/pages/gallery.js` | 2,410 | `2026-12-20T06:17:06.228Z` | `b899c014929e2a3ea14a0934889b56dc` | 与 `ad78607^:web/src/pages/gallery.js` 逐字节相同，迁移前源码 | 同上 |
| 9 | `site/src/pages/composer.js` | `/src/pages/composer.js` | 7,491 | `2026-12-20T06:17:06.124Z` | `47843e23ec93ea776a13f65985265ddb` | 与 `ad78607^:web/src/pages/composer.js` 逐字节相同，迁移前源码 | 同上 |
| 10 | `site/src/pages/editor.js` | `/src/pages/editor.js` | 17,023 | `2026-12-20T06:17:06.285Z` | `2a203cb4f21d77d8e6537a853e2235a6` | 与 `ad78607^:web/src/pages/editor.js` 逐字节相同，迁移前源码 | 同上 |
| 11 | `site/src/render/engine.js` | `/src/render/engine.js` | 36,703 | `2026-12-20T06:17:05.740Z` | `3342d114a46264639b3cb325f3202ba0` | 与 `ad78607^:web/src/render/engine.js` 逐字节相同，迁移前源码 | 同上 |
| 12 | `site/src/render/exporter.js` | `/src/render/exporter.js` | 3,919 | `2026-12-20T06:17:05.513Z` | `7630e3ca968983a0bfdf7550f9a0ad2b` | 与 `ad78607^:web/src/render/exporter.js` 逐字节相同，迁移前源码 | 同上 |
| 13 | `site/src/render/particles.js` | `/src/render/particles.js` | 2,241 | `2026-12-20T06:17:05.799Z` | `f34aa20c9d99dad9fd3b1002840ef2db` | 与 `ad78607^:web/src/render/particles.js` 逐字节相同，迁移前源码 | 同上 |
| 14 | `site/src/render/pluck.js` | `/src/render/pluck.js` | 1,971 | `2026-12-20T06:17:05.576Z` | `7c22ccbed26dd56887b054a8b96b2ce5` | 与 `ad78607^:web/src/render/pluck.js` 逐字节相同，迁移前源码 | 同上 |
| 15 | `site/src/render/themes.js` | `/src/render/themes.js` | 1,073 | `2026-12-20T06:17:05.642Z` | `580c32f38b5c3f4e74288efc16c7e0f9` | 与 `ad78607^:web/src/render/themes.js` 逐字节相同，迁移前源码 | 同上 |
| 16 | `site/package.json` | `/package.json` | 739 | `2026-12-20T03:08:27.631Z` | `664ea6230768bcdac94d2f28720b2df5` | 与首提交 `25bb645:package.json` 逐字节相同；`web/` 树内无此文件，系更早一次根目录级上传残留（命令不可考） | 同上 |
| 17 | `site/tsconfig.json` | `/tsconfig.json` | 265 | `2026-12-20T03:08:27.631Z` | `ae9816f8b0e3dd2d1b8973a7a3c62a3b` | 与仓库根 `tsconfig.json` 逐字节相同；同上根目录级上传残留 | 同上 |
| 18 | `site/.DS_Store` | `/.DS_Store` | 6,148 | `2026-12-20T06:17:04.399Z` | `d307f7c32db23cc24c61d857181e5807` | macOS 噪声文件（首字节 `Bud1`），随旧版 `web/` 目录直传残留 | 同上 |

**合计：18 个 / 96,163 B**（`site/src/` 15 个 89,011 B + 根级 3 个 7,152 B）。

### 4.2 排除项（不删）

| 存储路径 | bytes | 可见性 | 原因 |
| --- | --- | --- | --- |
| `site/.hosting.json` | 31 | `private` | 平台托管配置，平台侧 404 拦掉，不在产物卫生范围；**不删** |

### 4.3 删除方式与删后断言口径

- **执行方式（待点头后）**：逐条 `adep storage rm <存储路径>`，无批量/glob；删一条复测一条，避免误删产物引用。
- **删后断言**：重跑 `bun run verify:static-hygiene`，上表 18 条路径不再判 `leak`（预期 `ok-404` 或 `ok-spa-fallback`）；`.hosting.json` 仍为 `ok-blocked`，`/src/` 仍为 `ok-spa-fallback`。任一路径仍判 `leak` 即视为未清干净。
- 删除范围**不碰**：`videos/`、`songs/`、`shares/`、`public/marble-drop/*`，以及正常的 Vite `assets/` 指纹产物。

## 5. 门禁（本轮落地）

### 5.1 新增脚本与接入

| 文件 | 职责 |
| --- | --- |
| `scripts/release/static-hygiene.mjs`（新） | 单一逻辑源：`HYGIENE_RULES` 禁项表、`scanBuiltDir(dir)` 只读递归扫描、`assertHygiene(dir)` 硬断言、`PROBE_PATHS` 线上探测清单、`classifyProbe` 五态分类器。发布 precheck 与线上巡检共用，不写第二份规则。 |
| `scripts/verify/verify-static-hygiene.mjs`（新） | ①本地扫 `site/` 必须 0 违例；②线上逐条探测 `PROBE_PATHS` 并分类打印；③`leak` → exit 1，全 `ok-*`/`unknown` → 0；④`--self-test` 离线夹具反证。 |
| `scripts/release/publish.mjs`（改） | precheck 阶段、上传之前调 `assertHygiene(builtDir)`；违例 `fatal(...)` 带 `violations` 明细，**硬拦不降级 warn**。 |
| `package.json`（改） | 仅新增一条 `"verify:static-hygiene": "bun scripts/verify/verify-static-hygiene.mjs"`；未改 `verify:all`、未动 patrol。 |

### 5.2 禁项规则（什么情况下 precheck 会红）

`assertHygiene(builtDir)` 扫描产物目录，出现以下任一即抛错、precheck fatal、**不进入 upload 阶段**：

| 规则 id | 命中口径 | 说明 |
| --- | --- | --- |
| `legacy-src-dir` | `^src/` | 迁移前前端源码目录残留（本轮线上残渣即此类） |
| `vue-sfc` | `\.vue$` | Vue 单文件组件源码不进产物 |
| `macos-ds-store` | `(^|/)\.DS_Store$` | macOS 噪声文件 |
| `hosting-config` | `(^|/)\.hosting\.json$` | 平台托管配置不随产物上传 |
| `tsconfig` | `^tsconfig\.json$` | TS/IDE 构建配置不公开 |
| `root-package-json` | `^package\.json$` | 仓库根 `package.json` 不进产物根 |
| `env-file` | `(^|/)\.env` | 环境变量/凭据文件禁止进产物 |
| `node-modules` | `^node_modules/` | 依赖目录不进静态产物 |

### 5.3 巡检断言（什么情况下 verify 会红）

- **红（exit 1）**：本地 `site/` 扫描违例 > 0；或线上任一探测路径判 `leak`。
- **不红**：`ok-404` / `ok-spa-fallback` / `ok-blocked`；`unknown`（网络不可达 / 无法归类）只记录不计红，与仓库既有口径一致。
- **目录缺失**：本地 `site/` 不存在 → exit 1（提示先 `bun run build`）。

### 5.4 实测结果

**① `--self-test`（离线夹具，exit 0）**：规则命中 5/5（`src/x.vue`、`.DS_Store`、`package.json`、`.hosting.json`、`tsconfig.json` 各命中一条），保留文件 6/6 不误伤（`assets/index-x.js`、`marble-drop/a.json`、`index.html`、`sw.js`、`_headers`、`release-manifest.json`）；分类器 5 态各一例符合预期（200 JS→`leak`、200 SPA 壳→`ok-spa-fallback`、404 `FN_NOT_FOUND`→`ok-blocked`、普通 404→`ok-404`、网络不可达→`unknown`）。

**② 线上巡检（exit 1，当前现状）**：

```
静态产物卫生巡检：https://music-reel.adep.top
✓ 本地 site/ 扫描：0 违例

线上探测：
  ✗ [leak] /src/main.js 200 text/javascript;charset=utf-8 460B
  ✗ [leak] /src/api.js 200 text/javascript;charset=utf-8 1990B
  ✗ [leak] /src/router.js 200 text/javascript;charset=utf-8 798B
  ✗ [leak] /src/ui.js 200 text/javascript;charset=utf-8 1577B
  ✗ [leak] /src/state.js 200 text/javascript;charset=utf-8 330B
  ✗ [leak] /src/style.css 200 text/css;charset=utf-8 8950B
  ✗ [leak] /src/pages/home.js 200 text/javascript;charset=utf-8 1626B
  ✗ [leak] /src/pages/gallery.js 200 text/javascript;charset=utf-8 2323B
  ✗ [leak] /src/pages/composer.js 200 text/javascript;charset=utf-8 7020B
  ✗ [leak] /src/pages/editor.js 200 text/javascript;charset=utf-8 15821B
  ✗ [leak] /src/render/engine.js 200 text/javascript;charset=utf-8 34047B
  ✗ [leak] /src/render/exporter.js 200 text/javascript;charset=utf-8 3379B
  ✗ [leak] /src/render/particles.js 200 text/javascript;charset=utf-8 2135B
  ✗ [leak] /src/render/pluck.js 200 text/javascript;charset=utf-8 1747B
  ✗ [leak] /src/render/themes.js 200 text/javascript;charset=utf-8 963B
  ✗ [leak] /package.json 200 application/json 690B
  ✗ [leak] /tsconfig.json 200 application/json 265B
  ✗ [leak] /.DS_Store 200 application/octet-stream 6146B
  ✓ [ok-blocked] /.hosting.json 404 application/json;charset=utf-8 130B
  ✓ [ok-spa-fallback] /src/ 200 text/html;charset=utf-8 1009B

汇总：leak=18 ok-404=0 ok-spa-fallback=1 ok-blocked=1 unknown=0
✗ 巡检未通过：本地违例 0，线上 leak 18。
```

> 日志原件：`output/p270/verify-run.log`。日志中 B 数为响应文本长度，bytes 以 §1 平台清单为准。当前红是**线上现状**，不是脚本误报。

**③ 负向反证（真跑）**：

1. 往 `site/src/x.vue` 注入临时夹具（内容 `export default {}`），直接调 `scanBuiltDir` / `assertHygiene`：

```
scan violations: [
  { "path": "src/x.vue", "rule": "legacy-src-dir", "why": "迁移前前端源码目录残留，部署后会被公开可读" }
]
✓ assertHygiene 抛错： 静态产物卫生未通过：1 个对象命中禁项
violations: 1
```

2. 删除临时夹具后复扫，本地 `site/` 违例恢复 **0**（`scanBuiltDir("site").length === 0`）。

3. **发布链路端到端反证（真跑，两次 dry-run 对照）**：
   - 先说清一个容易造假的地方：`publish.mjs` 的构建在**仓库外 detached worktree（`git worktree add --detach <sha>`）** 里做，**主工作树 `site/` 里的临时文件根本不进构建**。所以「往主树 `site/` 塞 `src/x.vue` 再 dry-run」是**无效反证**（precheck 看不到它）。有效做法是让夹具进入被提交的源码树：`public/src/x.vue`（Vite 会把 `public/` 原样拷进产物根）。
   - **A（干净树，`b4f9bdb`）**：`bun run release --dry-run --only frontend` → 构建 `index=index-DUJ5Gf41.js drop=Drop-DRha1tKn.js sha=b4f9bdb2b82f` → **`本地预检通过`**（卫生门禁未报违例）。随后在「发布后清单门禁」处中止（`shaMatch=false / chunksMatch=true / versionsMatch=true`）——原因是 dry-run 不上传、线上 manifest 仍是上次发布的 `8d2f468`，属 dry-run 既有行为，**不是卫生门禁**。
   - **B（一次性提交 `2ddc85d`，加 `public/src/x.vue`）**：同命令 → 构建成功后立即
     ```
     ✗ 发布中止：静态产物卫生未通过：site/ 里出现了会被公开可读的源码/配置（详见 docs/p270-static-hygiene.md）
     { "violations": [ { "path": "src/x.vue", "rule": "legacy-src-dir",
                         "why": "迁移前前端源码目录残留，部署后会被公开可读" } ] }
     error: script "release" exited with code 1
     ```
     **中止点在 upload 之前**（没有 `--dry-run：跳过实际上传` 那行之前的任何上传动作），exit 1。
   - 跑完立即 `git reset --hard b4f9bdb` 并删掉 `public/src/`，工作树干净、`git log` 无夹具提交残留、`public/` 只剩 `_headers / assets / marble-drop / sw.js`。
   - **加入前**：precheck 只有 `evaluateIdentity` 标记/chunk 比对，产物里混进 `src/` 源码不拦，会随 `adep site deploy` 增量上传到线上（本轮那 18 个对象就是这么来的）。

## 6. 根因与复发防护

- **发布对象变了、清旧机制没跟上**：旧版传源码目录 `web/`，新版传构建产物 `site/`；平台 deploy 只增量上传、不 prune，旧对象永久留在 `site/` 前缀下公开可读。
- **`site/` 不是「随便放」的目录**：上传到公网静态托管的每一个文件都会被按路径公开访问；源码、配置、`.env`、`.DS_Store`、`node_modules/` 都不该出现在产物目录里。
- **防护措施（本轮已落地）**：
  1. precheck 硬拦：产物目录出现禁项即在上传前 fatal，不把源码/配置带上线。
  2. 线上巡检：`verify:static-hygiene` 定期探测已知残渣路径，`leak` 即红，防止增量部署再次漏网。
  3. 规则表单一来源：`static-hygiene.mjs`，发布门禁与线上巡检共用，避免两处口径漂移。
- **后续建议（不在本轮执行）**：评估平台侧是否支持部署前清空产物前缀或 prune；新接入静态资源时先过卫生门禁再上传。

## 7. 未做 / 边界

- **0 删除、0 远端写入**：未执行任何 `adep storage rm`；脚本里不出现删除/远端写入调用（可 grep 自证）；账本只是本地 JSON。
- A 批 8 个旧 hashed bundle 的清理随 P2-69 口径押到 12-27 之后，本轮不处理。
- `.hosting.json` 平台托管，不删、不探测内容。
- 未碰 `functions/`、`web/`、`public/marble-drop/*`；`videos/`、`songs/`、`shares/` 一个都没碰。
- 未 commit、未 push；`output/` 产物与账本本地未跟踪。
- 未对线上做恢复性操作；本报告为「当前正在泄露」的现状记录，不表述为「已彻底清除」或「可恢复」。
- 本机对 `adep.top` 的偶发连接抖动走**3 次尝试**（退避 800ms / 1600ms）；重试仍不可达才记 `unknown`，不计红。——初版只重试 1 次，实测 `/src/main.js` 会间歇被记成 `unknown 0B`（`leak=17 + unknown=1`），**这等于给门禁开后门**：一条稳定泄露的路径因为一次网络抖动就"不计红"。改成 3 次后连续两次跑都是 `leak=18 / unknown=0`。

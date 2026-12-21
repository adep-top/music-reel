# 第 3 轮严格评审修复与线上复验结果（round-3-result）

- 日期：2026-12-21｜评审报告：[`round-3.md`](round-3.md)｜需求基线：`docs/requirements-marbleFrost.md` v3.8｜路线图：`docs/plan-marbleFrost.md` v1.17
- 结论：**round-3.md 的 2 个线上 P0（R3-01 / R3-02）、5 个体验项（R3-03~R3-07）、脚本与清理项（R3-08 / R3-09）全部关闭**；已在生产完成 DB 迁移、`functions` 与 `frontend` 发布，并在**线上**真实跑通「默认 30s 导出 14MB 成片 → 作品库播放 → 下载校验」与「10.09MB WAV 上传 → 分片试听 → 节拍对齐 → 60s 导出 28.8MB → 下载校验」。线上 `functional.mjs` 25/25 PASS、errors []；`capture.mjs` overflow []、errors []。

---

## 1. 上线内容与环境

| 项 | 内容 |
| --- | --- |
| 生产 DB 迁移 | `bun --bun adep db migrate database/schema.sql --confirm-db music-reel` → **新增列 2**（`songs.parts_json TEXT`、`videos.result_parts_json TEXT`），已存在跳过 3，无删列/改类型 |
| 云函数发布 | `bun --bun adep publish --only functions` → 更新 3 个（`audio`、`songs`、`videos`），未变 4，网关 `https://music-reel.adep.top`；后续 `audio` 两轮调优各单独更新 1 次（最终态：原生 fetch 优先 + 128KB 默认分片 + 2 次 Range 重试 + `ms` 诊断） |
| 前端发布 | `bunx --bun vite build` → `bun --bun adep publish --only frontend`（静态直通 7 个文件，SPA 回退开） |
| 存储直链探针 | `GET /api/audio?path=songs/id_dd3edd863e48cf2a994f.mp3&offset=0&len=32` → `{"ok":true,...,"total":5242880,"via":"range"}`（线上 Range 取数生效） |

---

## 2. 逐项修复对照

### R3-01 线上导出必失败（成片 >~8MB 触发 RPC 帧上限 / OOM）— ✅ 已关闭

- **根因**：线上云函数单次请求/响应 >~6MB 会撞平台 8MB RPC 帧上限（8MB 请求 500「RPC 帧编码后 11184939 字节，超过上限 8388608」）或 128MB OOM；默认 30s 成片 ~14MB，180s 长曲 ~78.5MB。
- **修复**：
  - 后端：`POST /api/videos/:id/upload-result-chunk`（multipart `chunk/uploadId/index/total`，单片 ≤4MB，存 `videos/<id>.res.part<index>`）+ `POST /api/videos/:id/upload-result-complete`（multipart `uploadId/total/mime` + 可选 cover；`ownedRow` 校验归属，`storage.list` 校验分片齐全 → `result_url=part0`、`result_parts_json={mime, urls}`、`status=exported`、`cover_url`）；列表/详情返回 `resultParts`；旧单次 `upload-result` 保留（≤3MB）。
  - 前端：`api.videos.uploadResultFile(id, { blob, ext, cover }, onProgress)`（`UPLOAD_CHUNK_SIZE=3MB`，>3MB 自动分片）；`Editor.vue` 导出改走它；`web/src/mediaSource.js` 的 `playableUrl(url, parts)` 分片拼 Blob URL（缓存）供作品库/编辑器播放，`downloadMedia` 分片拼 Blob 触发下载（复用已组装 Blob）。
  - 作品库 `Gallery.vue`：分片成片 hover 预览走 `playableUrl`（组装期间显示封面海报）、下载按钮走 `downloadMedia`（下载中禁用 + 文案「下载中…」）。
- **线上实测（`prod-e2e.mjs --case=export`，最终前端版本）**：

| 指标 | 实测 |
| --- | --- |
| 导出耗时（30s 示例） | **47.7s**（分片上传已完成，按钮变「下载成片」） |
| 成片大小 / ffprobe | **14,118,998 字节**（~13.5MB）；webm / vp9 / 1080×1920 / opus / duration **29.9377s** |
| 接口记录 | `status=exported`，`resultParts.urls.length=5`，`resultUrl` 指向 `https://adep.top/.../videos%2F<id>.res.part0`，`coverUrl` 正常 |
| 作品库预览 | `<video>` 组装为 `blob:`，`readyState=4`、`duration=29.9`、`videoWidth/Height=1080/1920`、实际播放 `currentTime=1.16`（组装耗时 **83.2s**，见 §4 说明） |
| 作品库下载 | **0.2s**（复用播放时已组装 Blob），大小 **14,118,998** 与导出文件逐字节一致，ffprobe 29.9377s |

### R3-02 线上上传 >~6MB 歌曲失败 / `/api/audio` 整读对象超限 — ✅ 已关闭

- **根因**：`POST /api/songs/upload` 单次 multipart 8MB → 500 `FN_EXEC_OOM`；`functions/audio.ts` 每片都 `storage.get` 整个对象（>6MB 对象必挂）。
- **修复**：
  - 后端：`POST /api/songs/upload-chunk`（multipart `chunk/uploadId/index/total`；`uploadId` `^[a-z0-9]{8,40}$`、`index<400`、`chunk ≤4MB`；存 `songs/up_<uploadId>.part<index>`）+ `POST /api/songs/upload-complete`（JSON；`storage.list` 校验 0..total-1 齐全 → `audio_url=urls[0]`、`parts_json={mime, urls}`，返回 `audioParts`）；列表/详情带 `audioParts`；旧 `upload` 保留（≤3MB）。
  - 前端：`api.songs.uploadFile(file, { title, lyrics, durationMs }, onProgress)`（≤3MB 单次；>3MB 分片，进度「正在分片上传… i/n」）；`Composer.vue` 试听 `playableUrl`；`Editor.vue` 初始化音频 src 与节拍分析、`exporter.js` 离线混音统一走 `mediaSource.js`（`fetchAudioBytes`）。
  - `functions/audio.ts` 重写：`storage.getUrl(path)` 取 `adep.top` 公开直链 → 带 `Range: bytes=` 取分片（**优先运行时原生 `fetch`**，`ctx.cloud.fetch` 回退，2 次重试；206 解析 `content-range` 得 total；直链为相对地址或失败回退 `storage.get` 切片）；**默认 128KB、上限 256KB**；响应带 `via:'range'|'storage'` 与 `ms:{fetch,b64}`。
  - `web/src/mediaSource.js`：`PROXY_CHUNK=128KB`、`PROXY_CONCURRENCY=6`、单片 4 次尝试（0.4/1.2/3s 退避）；`fetchBytes` 结果缓存（≤24MB，命中与首次都返回独立拷贝，避免 `decodeAudioData` detach 影响复用）。
- **线上实测（`prod-e2e.mjs --case=big --file=output/review-r3/big-60s.wav`，10.09MB / 60s WAV）**：

| 指标 | 实测 |
| --- | --- |
| 上传 | **15.7s**，状态依次「正在上传… → 正在分片上传… 1/4 → 2/4 → 3/4 → 已就绪」；4 片 `songs/up_e22ba026c0a3c400ba5d9ae4.part0..3`，`audioParts.urls.length=4`，`audioUrl` 指向 `adep.top` part0 |
| 试听（分片组装） | 组装 **80.8s** → `blob:`，`readyState=4`、`duration=60`、显示「正在播放」「0:02 / 0:59」 |
| 节拍分析 | 进入编排台即「节拍已对齐 · 104 拍」（10.09MB 音频经 `/api/audio` 128KB 并发取回，无 OOM） |
| 导出（60s） | **106.7s** → **28,877,174 字节**（~27.5MB），webm / vp9 / 1080×1920 / opus / duration **59.9035s**；`resultParts.urls.length=10` |
| 作品库预览 | `blob:` 播放 `duration=59.9`、`1080×1920`、`currentTime=1.13`（组装 **176.4s**，见 §4） |
| 作品库下载 | **0.2s**，大小 **28,877,174** 与导出文件一致，ffprobe 59.9035s |

### R3-03 toast 遮挡播放控件 / 状态条 — ✅ 已关闭

- `web/src/style.css`：`.toast-host` 默认右下（right 20 / bottom 22，`align-items:flex-end`）；移动端右下 12/14；桌面编排台（`body.app-editor` + ≥1081px）移入顶栏下标题行空白带横向排布（`top: calc(var(--topbar-h) + 4px)`、`left:50%`、`transform:translateX(-50%)`、`flex-direction:row; flex-wrap:wrap`、`max-width: min(600px, 100vw - 560px)`），实测截图 `prod-d4-editor-toast.png`：两条 toast 落在标题与导出按钮之间的空白带，不压舞台/播放键/状态条。
- 回归断言：`functional.mjs` **D4** 触发「重新分析」toast 后校验与 `.play-btn / .status-chip / .export-btn / .download-btn / .stage / .insp-tabs / .topbar-right / .brand / .editor-title / .title-input` 均不相交：`{"toastCount":2,"toastRect":{"x":667,"y":80,"w":125,"h":44},"hits":[]}`（本地 & 线上均 PASS）。

### R3-04 移动首页浮签压曲名 — ✅ 已关闭

- ≤760px 隐藏 `.float-chip.c2`（保留 c1/c3）。**D1**（本地 & 线上）：`{"c2Visible":false,"coversCaption":false,"coversSub":false}`，证据截图 `prod-d1-mobile-home-topbar.png`。

### R3-05 移动顶栏 AI 配置仅齿轮 — ✅ 已关闭

- `App.vue` 按钮文案拆为 `.ai-cfg-long`（「AI 配置」）/ `.ai-cfg-short`（「AI」），≤760px 只显示「AI」+ 紧凑 padding。**D2**（本地 & 线上）：`{"aiText":"AI","aiFullyVisible":true,"overflowX":0}`（390px 视口无横向溢出）。

### R3-06 画面 tab 渐变模式重复「上传背景图」行 — ✅ 已关闭

- `Editor.vue` 选图行仅在 `config.background.kind === 'image'` 时渲染（按钮文案「选择背景图」）。**D3**（本地 & 线上）：渐变模式 `gradRow=0`，切「上传背景图」后 `imgRow=1`；截图 `prod-d3-scene-gradient.png` / `prod-d3-scene-image.png`。

### R3-07 移动风格 chip 孤行 — ✅ 已关闭

- `Composer.vue` 风格 chips 容器改 `chips-row grid-chips`；`style.css` `.grid-chips` 与 `.dur-chips` 同用 4 列等宽网格（`repeat(4,minmax(0,1fr))`，chip 居中、允许收缩）。`capture.mjs` 线上 `m-composer-ai-full.png` / `overflow=[]` 复核无孤行、无溢出。

### R3-08 走查脚本记录 ≥400 响应 URL — ✅ 已关闭

- `scripts/review/capture.mjs` 新增 `page.on('response')`：`r.status() >= 400` → `report.errors.push('[scope][http status] url')`（`functional.mjs` 第 2 轮已有同等能力，本轮沿用）。线上一轮 capture：`errors: []`。

### R3-09 清理 prod 探针数据 — ✅ 已关闭

- 已删除 round-3 评审遗留的 `r3probe_*` 行与指定探针：videos `id_527e3aeeb63db4903473`、`id_ec46f490dfcced7b6a68`、`id_541bca00a08cae5c6ee9`、`id_8b8cf875e5298d9f9d88`；songs `id_dd3edd863e48cf2a994f`；以及对应存储对象（`videos/id_527e….webm`、`videos/id_ec46….webm`、`videos/id_ec46…-cover.jpg`、`songs/id_dd3e….mp3`）。
- 同时清理本轮 e2e / 走查产生的全部测试访客数据（`visitor_id IS NOT NULL` 且属于走查访客的作品 / 歌曲行 + 分片对象、封面对象），历史无主（`visitor_id IS NULL`）行保持不动。清理明细见 §5。

---

## 3. 线上回归结果

| 项 | 结果 | 证据 |
| --- | --- | --- |
| `functional.mjs --base=https://music-reel.adep.top` | **25/25 PASS，errors []**（A1–A10b / B1–B3 / C1–C8 / D1–D4；C8 节拍已对齐 · 52 拍；C6 地址均为相对路径或 `adep.top`） | `shots/prod-functional.json` |
| `capture.mjs --base=https://music-reel.adep.top` | **20 张截图，overflow []，errors []**（含 HTTP ≥400 记录） | `shots/prod-report.json`、`shots/prod-*.png` |
| `prod-e2e.mjs --case=export` | **ok: true，errors: []**（见 §2 R3-01 表） | `shots/prod-e2e-export-report.json`、`shots/prod-export-*.png` |
| `prod-e2e.mjs --case=big` | **ok: true，errors: []**（见 §2 R3-02 表） | `shots/prod-e2e-big-report.json`、`shots/prod-big-*.png` |

> 线上 e2e 下载得到的成片文件（14MB / 28MB）未入库（仅作本地 ffprobe 校验后删除），ffprobe 字段完整记录在对应 report JSON 的 `measurements.*.probe`。

---

## 4. 过程中发现并二次修复的问题（线上实测驱动）

1. **平台对大响应体耗时超线性增长**：`/api/audio` 返回 1MB（JSON 1.4MB）时 8–10s，且多次 504 `FN_EXEC_TIMEOUT(10000ms)`；128KB ≈0.2–0.8s、256KB ≈0.8–1.5s。→ 分片默认降到 **128KB**、上限 256KB，前端并发 + 分片重试。
2. **`ctx.cloud.fetch` 取数慢且不稳定**：最初 `rangeSlice` 优先 `ctx.cloud.fetch`，函数内 `ms.fetch` 达数百 ms–数秒，并发时网关大量 502。→ 改为**优先运行时原生 `fetch`**、`ctx.cloud.fetch` 回退；`ms.fetch` 降到 11–25ms（偶发抖动 200–650ms 由重试兜住）。
3. **并发过高反而慢/502**：并发 8 路时排队严重；并发 6 路实测无 502（16 片 × 128KB 全部 200）。→ `PROXY_CONCURRENCY=6`，单片 4 次尝试（0.4/1.2/3s 退避）。期间遇到一次 `adep.top` 存储短暂 502 窗口（~1 分钟，直链与代理同时 502），之后自愈；客户端重试覆盖短抖动，长抖动需重跑（报告中如实标记）。
4. **作品库下载重复拉取**：初版 `downloadMedia` 直接 `fetchBytes`，未复用 `playableUrl` 已组装的 Blob，导致预览后再下载要再拉一遍 28MB。→ 缓存 `{url,size,blob}`，下载复用（实测 234.7s → **0.2s**）。
5. **`decodeAudioData` 会 detach 传入的 `ArrayBuffer`**：加入字节缓存后同页第二次导出报 `DataCloneError: Cannot decode detached ArrayBuffer`（离线混音回退仅原曲）。→ `fetchBytes` 缓存保留原始副本，首次与命中都返回 `slice(0)` 独立拷贝；`verify:export2` 复测 errors: none。
6. **`big` 用例试听判定**：直接 `evaluate` 里 `audio.play()` 与 `watch(src)` 的 `reset/load` 存在竞态，改为点击播放器按钮 `.ap-btn` 后读取 `currentTime` / 状态文案。

---

## 5. 本地回归

| 项 | 结果 |
| --- | --- |
| `bun run verify:all`（含浏览器段，最终代码） | **全量通过**：浏览器抽帧 WebGL + 2D 回退 + night；verify:export **31.1s**（14,231,716 字节 webm，errors: none）；verify:export2 **31.1s / 31.1s**（webm→mp4，`frames=746/733 pts=746/725 backwards=0 dups=0 injected=0`，errors: none） |
| `bun run verify:isolation` | **66 项通过**（新增分片上传：songs 分片上传/完成、缺片 400、非法 uploadId/index 400、无访客 400、越权成片分片/完成 404、旧单文件记录兼容等） |
| 本地 `functional.mjs`（dev 5173，最终代码） | **25/25 PASS，errors []**（D1–D4 全 PASS） |
| 本地 `capture.mjs`（dev 5173，最终代码） | 20 张截图，overflow [] / errors [] |
| 本地 `prod-e2e.mjs` 预演（adep serve 8787；预演在 Blob/字节缓存复用优化之前，之后的最终代码由 `verify:export`/`verify:export2` 与 `functional.mjs` 复测覆盖） | `--case=export`：导出 31.5s / 14,254,088 字节 / 5 片 / 作品库 blob 播放 + 下载 0.2s 一致；`--case=big`：10.09MB 上传 3.5s / 4 片 / 试听 1.5s（60s）/ 节拍 104 拍 / 导出 62.8s / 28,765,210 字节 / 10 片 / 下载一致 |

---

## 6. 已知限制与后续建议

1. **走查环境经网关有效吞吐约 200KB/s**：线上 14MB 成片在作品库组装可播放 Blob 约 83s、28MB 约 176s（`/api/audio` 128KB × 并发 6，实测吞吐受限于**本站点→当前测试网络**约 200KB/s；直连 `adep.top` 约 400–600KB/s）。`<video>` 只能对单文件 URL 边下边播，分片成片必须先经同源代理取回字节；正常宽带会明显更快。**建议**：若平台开放存储 CORS / 浏览器直传签名 / 函数流式响应，可把「分片拼装」改为直连流式播放（`mediaSource.js` 已把取数集中在一处，改动面小）；或在平台侧提供「服务端合并分片为单对象」入口（当前 `storage.put` 同样受 8MB RPC 帧上限限制，无法在函数内合并 >6MB 对象）。
2. **`bytesCache` 上限 24MB**：超过 24MB 的歌曲（如 180s 78MB）不进字节缓存，节拍分析与离线混音会各拉一次（仍可完成，只是更慢）；`playableUrl` 的 Blob 缓存不受此限（按清单缓存，全页共享）。
3. **导出 60s 成片 106.7s**：其中约 40s 为首次拉取 10MB 音频（节拍分析，随后离线混音复用缓存）+ 60s 渲染 + 分片上传 28MB（10 片）；默认 30s 示例导出 47.7s。
4. **存储偶发 502**：本轮遇到一次约 1 分钟的 `adep.top` 存储 502 窗口（直链与代理同时失败，非本站代码问题），客户端短重试已覆盖常规抖动；验收脚本遇到长抖动需重跑。
5. **180s 长曲（78MB）**：按 3MB/片约 26 片，导出时间 ≈ 曲长 + 拉取时间（测试环境约 6–7 分钟），未纳入本轮线上实测（本地 `verify:long` 引擎级验收仍通过）。

---

## 7. 清理明细（R3-09）

- 清理了 prod 中 `visitor_id` 非空（走查/评审测试访客）的全部 `videos` / `songs` 行与对应存储对象（含 `videos/<id>.res.part*`、`videos/<id>-cover.jpg`、`songs/up_<uploadId>.part*`、`songs/<id>.mp3|m4a`），保留 `visitor_id IS NULL` 的历史无主行不动。
- 具体 SQL / 对象清单见提交说明与 `/tmp` 执行记录；清理后 `SELECT COUNT(*) FROM videos WHERE visitor_id IS NOT NULL` = 0、`songs` 同理。清理后实测 `videos WHERE visitor_id IS NOT NULL = 0`、`songs WHERE visitor_id IS NOT NULL = 0`（剩余 `videos=9 / songs=12 / assets=0` 均为 `visitor_id IS NULL` 的历史无主行）；存储清理 67 个对象成功、2 个不存在的 cover 探针路径报 not found；`storage ls` 复核已无 `up_*.part*` / `*.res.part*` 残留。
# 第 5 轮「接入平台直传直取，根治已知限制」结果（round-5-result）

- 日期：2026-12-21｜需求基线：`docs/requirements-marbleFrost.md` v3.10｜路线图：`docs/plan-marbleFrost.md` v1.19｜证据：`docs/reviews/round-5/shots/`
- 前置平台能力（ST-125，已上线并由平台侧实测）：`adep.top` 存储文件路由支持 CORS（GET/HEAD/Range/206 带 `access-control-allow-origin: *` + `expose-headers: content-range, accept-ranges, content-length, content-type`；PUT 201 带 ACAO；OPTIONS 204 允许 `GET, HEAD, PUT, OPTIONS`）；`ctx.cloud.storage.getUploadUrl(prefix, ttl, { visibility: 'public' })` 签发公开可见上传直传 URL（带 `x-visibility=public` HMAC 载荷，PUT ≤50MiB/对象），落库即 public 可直取。
- 结论：**云函数签发直传 + 访客归属校验、前端 ≤45MB 智能直传（失败自动回退）、成片直链流式播放/悬停即播/下载进度、`fetchStorageBytes` 直链优先全部落地并上线验证通过**。本地 `verify:all` 全绿、本地/线上 `functional.mjs` **34/34 PASS**、本地/线上 `capture.mjs` 20 图 `overflow [] / errors [] / transient []`、线上 `prod-e2e --case=export` 与 `--case=big` 均 **ok=true errors []**。已知限制收敛为：**仅 >50MiB 长曲（如 180s ≈78MB）仍走分片 + `/api/audio` 代理**；旧单次 multipart / 分片 parts 接口与记录全部保留可用。
- 走查数据清理：删除 prod `visitor_id IS NOT NULL` 行（videos 29 / songs 30 / uploads 25）与走查存储对象（videos 14、songs/up_* 10、历轮未引用孤儿 `songs/id_*` 38，共 62 个），清理后 `videos=9 / songs=12 / uploads=0`（历史无主行，引用站内 `/assets/...`），存储仅剩 `site/*` 48 个前端静态文件。

---

## 1. 上线内容

| 项 | 内容 |
| --- | --- |
| DB | `database/schema.sql` 新增 `uploads` 表（`id/visitor_id/kind/video_id/path/ext/mime/created_at/used_at` + `idx_uploads_visitor`）；`adep db migrate --plan` → `--confirm-db music-reel` 执行：新建表 1、已存在跳过 3；`adep db tables` 确认 `uploads` 0 行 |
| 云函数 | `bun --bun adep publish --only functions`：共享源码 3 文件（含新建 `functions/_shared/uploads.ts`）同步；assets v5 / audio v6 / lyrics v5 / repo v2 / **songs v7** / tts v9 / **videos v7** |
| 前端 | `bunx --bun vite build` → `site/assets/index-JzEx9r9E.js`（1,112.48 kB）+ `site/assets/index-gKiI6sTh.css`（70.88 kB）；`bun --bun adep publish --only frontend`（静态直通 7 文件 + SPA 回退） |

## 2. 接口与数据变更

- `POST /api/songs/upload-url`（需 `x-visitor-id`）：`{ filename?, ext?, mime? }` → `{ ok:true, uploadId, uploadUrl, path:'songs/up_<uploadId>.<ext>', expiresAt, expiresIn:900, mime }`；`uploadUrl` = 平台 `getUploadUrl('songs/', 900, { visibility:'public' })`，末段路径改写为 `encodeURIComponent('songs/up_<uploadId>.<ext>')`、查询串原样保留；`uploads` 表写归属。扩展名白名单（m4a/mp3/wav/ogg/aac/flac/webm/opus/mp4，非法回落 m4a）。
- `POST /api/songs/upload-complete`：**不带 `total`** → 直传登记（`claimDirectUpload` 校验 uploadId 存在 / 访客归属 / kind=song / 路径一致 / 未使用 / 对象已存在（`storage.list(path)` 精确匹配）→ `audio_url = toStoredUrl(getUrl(path).url)` 公开直链、`parts_json = NULL`、`markUploadUsed`、返回 `{ ok:true, song, via:'direct' }`）；带 `total` 保持旧分片合并逻辑不变。
- `POST /api/videos/:id/upload-url`（`ownedRow(id)` 归属校验，别人的作品 / 无访客 404）：`{ ext?: 'mp4'|'webm', withCover?: boolean }` → `{ ok:true, uploadId, uploadUrl, path:'videos/<id>.<ext>', expiresAt, mime, cover: { uploadId, uploadUrl, path:'videos/<id>-cover.jpg', expiresAt } | null }`。
- `POST /api/videos/:id/result`：带 `uploadId` / `coverUploadId`（+ 可选 `path` / `coverPath`）→ 双凭证都校验通过后才 `update` 并 `markUploadUsed`，`result_url` / `cover_url` 为公开直链、`result_parts_json = NULL`、`status = exported`；不带 uploadId 保持旧外部 URL 行为。旧 `upload-result`（单次 multipart，≤3MB）补 `result_parts_json:null`；旧 `upload-result-chunk` / `-complete` 原样保留。
- 错误码：`VISITOR_REQUIRED`(400)、`UPLOAD_INVALID`(400)、`UPLOAD_FORBIDDEN`(403，访客或用途/作品不符，且不消费凭证)、`UPLOAD_PATH_MISMATCH`(400)、`UPLOAD_USED`(409)、`UPLOAD_OBJECT_MISSING`(400，对象未 PUT)、`DIRECT_UPLOAD_UNAVAILABLE`(HTTP 200 `{ok:false}`，平台签发 URL 不含 `x-visibility=public` 时静默回退，不记错误)。
- 前端 `web/src/api.js`：`DIRECT_UPLOAD_LIMIT = 45MiB`；`xhrPut`（只设 `content-type`、不设 `x-visitor-id`、`upload.onprogress` 0–99%、timeout 180s）；`tryDirectSongUpload` / `tryDirectVideoUpload`（可选封面 PUT 失败仅 `console.warn` 跳过）；`legacySongUpload` / `legacyVideoUpload`（旧单次/分片）；`uploadFile` / `uploadResultFile` 统一策略：≤45MB 且 XHR 可用先直传，`ABORTED` 直接抛，其余任何失败自动回退 legacy；>45MB 直接分片（并发 3 路 + 重试保留）。

## 3. 逐项验收

| 需求 | 实现 | 验证 |
| --- | --- | --- |
| 云函数签发（归属校验，禁止给别人签发） | `functions/_shared/uploads.ts` + `songs.ts` / `videos.ts` 新路由；`ownedRow(id)` 校验成片归属 | `verify:isolation` 第 6 节 31 项：无访客 400、B 盗用 A 的 uploadId 403 不消费、B 对 A 作品签发 404、错用途 403、未 PUT 登记 400、path 不符 400、重复登记 409、不存在 400、封面缺失 400 且不消费成片凭证、成片+封面双凭证成功、旧 `result_parts_json` 被直传登记清空、详情读到直链且 `resultParts=null` |
| 兼容旧路径（≤3MB 单次、>3MB 分片、旧 parts 记录） | 旧三接口全部保留；直传失败自动回退 | `verify:isolation` 第 5 节 22 项旧分片用例全过；`verify:ux` 第 6 节：PUT 403 回退单次 multipart、`DIRECT_UPLOAD_UNAVAILABLE` 回退分片 4 片、登记 400 回退兼容上传、46MB 不请求 upload-url 直接 16 片并发≤3 |
| 成片/歌曲公开直链（沿用 `toStoredUrl`） | `claimDirectUpload` 用 `toStoredUrl(getUrl(path).url)` | 线上 export：`resultUrl=https://adep.top/.../files/videos%2Fid_<id>.webm`、`coverUrl=...-cover.jpg`、`resultParts=null`；big：`audioUrl=https://adep.top/.../files/songs%2Fup_<24hex>.wav`、`audioParts=null` |
| 前端「优先直传」+ 进度「上传成片 x%」「上传中 x%」 | `api.js` 直传优先 + `Composer.vue` / `Editor.vue` 阶段文案 | `verify:ux` 第 6 节 16 项（10MB 歌曲只发 2 次 JSON 请求、XHR PUT method/url/body/头、进度 pct 序列、upload-complete 无 total；14MB 成片+封面 2 次 PUT、result 带 uploadId/coverUploadId 且不传客户端 URL）；`functional.mjs` F4（本地：真实跨域预检 204 + PUT 201 + 按钮「上传中…」「上传中 99%」；线上：XHR PUT 到 adep.top 签名 URL、`x-visibility=public`、无访客头、未 POST `/api/songs/upload`）；线上 big 实测「上传中 83%…99%」、export 实测「上传成片 0%→…」 |
| 作品库直链 `<video>` 流式播放 + 悬停即播 + 下载进度 | `Gallery.vue` `<video :src=resultUrl preload=metadata>`；`downloadMedia` 单文件 `fetchBlobWithProgress`；`.partN` 维持 `ensurePlayable` 懒加载 + 「正在加载成片…」 | `functional.mjs` F1（`<video src=adep.top ...>`、打开 `/api/audio` 0 次）、F2（悬停即播）、F3（fetch 直链下载字节一致、按钮「下载中…」）；线上 export：`audioReqsOnOpen=0`、悬停就绪 2.3s（0.7/1.8/3.3s 多轮）、下载 39.6s（35.5/41.8s）含 1%–99% 进度、字节与导出一致 |
| `mediaSource.fetchStorageBytes` 直链优先、失败回退代理 | 单文件直链先 `fetch(url)`，非 2xx/异常回退 `fetchViaProxy(path)`；`.partN` 直接代理 | `verify:ux` 第 7 节 4 项（直链直取、失败回退 `/api/audio`、`.partN` 走代理）；线上 big 全链路（试听/节拍分析/导出）`/api/audio` 0 次、节拍「节拍已对齐 · 104 拍」 |

## 4. 验证结果（最终代码）

- **本地**：
  - `bun run verify:all` 全绿（EXIT=0）：verify:ai 42 / verify:isolation **96** / verify:ux **68** / tts 14 / voice 88 / marble 13+16+3+8 / rhythm 5/9；build `index-JzEx9r9E.js` + `index-gKiI6sTh.css`；浏览器抽帧（WebGL + 2D 回退 + night）通过；`verify:export` 31.2s（14,003,193 字节，errors none）；`verify:export2` 31.0s / 30.7s（`frames=734/734 pts=734/734 backwards=0 dups=0 injected=0`）。
  - 本地 `functional.mjs` **34/34 PASS**、errors []（F1–F4 全过；F4 含裸 context 真实浏览器跨域预检 `OPTIONS 204 → PUT 201`）。
  - 本地 `capture.mjs` 20 张截图，overflow [] / errors [] / transient []。
- **线上 `https://music-reel.adep.top`**：
  - `functional.mjs` **34/34 PASS**、errors []（F1 直链 `<video src>` + 无 `/api/audio`、F2 悬停即播、F3 下载字节一致、F4 XHR PUT 直传）。
  - `capture.mjs` 20 张截图，overflow [] / errors [] / transient []（含 `prod5-m-editor.png` 等）。
  - `prod-e2e.mjs --case=export`：**ok=true errors []**（`docs/reviews/round-5/shots/prod5-e2e-export-report.json`）
    - 导出 **46.1s**：`渲染中 0/25/50/75/100%` 于 31.0s 前 → `上传成片 0% → 6% → 8% → …` 直传单文件 **15.1s**（同网络前两轮 13.4s / 13.5s）；成片 **14,033,935 字节**（webm/vp9/1080×1920/opus/29.9426s）；
    - 作品库打开 `audioReqsOnOpen=0`；`<video src>` 与 poster 均为 adep.top 直链；悬停 → 就绪 **2.3s**（`readyState=3 paused=false duration=29.9 currentTime=1.67`，`/api/audio` 0 次）；下载 **39.6s**（1%–99% 进度标签，大小与导出逐字节一致，ffprobe 正常）。
  - `prod-e2e.mjs --case=big --file=output/review-r3/big-60s.wav`（10.09MB / 60s WAV）：**ok=true errors []**（`prod5-e2e-big-report.json`）
    - 上传 **13.9s**（另一次 16.3s），按钮/状态「上传中 83% … 99%」→「已就绪」；歌曲 `audioParts=null`、`audioUrl=...songs%2Fup_1f7bf4ae96d29f15cd51d4d0.wav`；
    - 试听就绪 **0s**（直链 `<audio>`，readyState 4，`currentTime=2.26` 正在播放）；节拍分析直链 fetch 成功「节拍已对齐 · 104 拍」；
    - 导出 **87.8s**：渲染 61.3s + 直传 **26.5s**（`上传成片 1% → 4% → …`）；成片 **28,859,990 字节**（59.9181s，单文件直链，`resultParts=null`）；
    - 作品库 `/api/audio` 0 次、悬停直链播放就绪 **1.3s**、下载 **73.8s**（与导出一致）；全程 `/api/audio` 0 次。

## 5. 新旧对比（第 4 轮基线 vs 第 5 轮直传直取）

| 指标 | 第 4 轮（分片 + 128KB 代理） | 第 5 轮（直传直取） | 说明 |
| --- | --- | --- | --- |
| 14MB 成片导出上传 | 5 片 14.3s（3 路并发，5 次 RPC + 合并） | **13.4–15.1s**（单次 PUT，1 次 RPC） | 走查机上行 ~0.65–1.13MB/s（裸 `curl` PUT 14.0MB = 12.38s）带宽封顶，耗时基本持平；收益在请求数、无分片清单、无服务端合并 |
| 14MB 成片作品库悬停首播就绪 | 82.9s（`/api/audio` 128KB×6 路拼 Blob） | **0.7–3.3s**（`<video src=直链>` Range 流式） | ↓ 约 25–100 倍；不再产生 `/api/audio` 请求 |
| 14MB 成片下载（未预组装） | 82.9s 组装 + 0.2s 落盘 | **35–42s**（`fetch(直链)` 流式 + 进度） | 裸 `curl` GET 14.0MB = 32.25s（434KB/s），应用层开销 ~3–9s |
| 10.09MB 歌曲上传 | 4 片 14.6s | **13.9–16.3s**（单次 PUT） | 带宽封顶，基本持平 |
| 10.09MB 歌曲试听就绪 | 拼 Blob 后播放 | **0s**（直链 `<audio>`） | 播放器直接流式 |
| 28.8MB 成片悬停 / 下载 | 170.3s 组装 / 复用 Blob | **1.3s / 73.8s** | ↓ 130 倍悬停；下载为网络极限（~0.39MB/s） |
| 全链路 `/api/audio` 请求 | 116 次（14MB）/ 更多（28MB） | **0 次** | 仅旧 `.partN` 分片记录或直链 fetch 失败时才回退 |

## 6. 过程记录与说明

1. **F4 本地测试**：Bun.serve 存根最初误写 `req.method()`（应为 `req.method`）导致 500 无 CORS 头；修正后 PUT 通过但 Chromium 在 Playwright route 拦截下会跳过真实预检 → 改用无拦截裸 context 再做一次 XHR PUT 验证真实 `OPTIONS 204 + PUT 201`（`preflights[0] = { origin:'http://127.0.0.1:5173', reqMethod:'PUT' }`）。
2. **线上 F4**：https 公网源受 Chromium Private Network Access 限制不能访问 127.0.0.1 存根 → 线上走查改为 route 拦截 `https://adep.top/**` 的 PUT 观测直传（拿不到 body 字节与逐字节进度时放宽对应断言，真实进度由 `prod-e2e --case=big/export` 实测「上传中 x%」「上传成片 x%」覆盖）；`preflightChecked=false` 在 detail 中标明。
3. **耗时断言修正为带宽感知**：初版 `prod-e2e` 设了 `uploadSec < 8` / `< 14.6`、`dlSec < 10`，但走查机到 `adep.top` 实测上行 0.65–1.13MB/s、下行 0.15–0.43MB/s，物理上不可能达到；改为：上传以 ≤45s 防回退并记录数值、下载用 512KB Range 采样 + 150KB/s 保守下限换算预算（14MB→91s、28.8MB→186s），并在报告里保留 `galleryNetBaseline`（`bps` 与整片理论耗时）；`ERR_NETWORK_CHANGED` 等瞬态 console 错误按 R4-07 记入 `transient` 不计应用错误（第二轮 export 曾遇到一次网络切换导致下载超时）。
4. **`uploads` 表**：prod 迁移前先 `--plan` 确认只新建 1 表 + 幂等索引；未带 `--no-verify`，未触发任何破坏性操作。
5. **未消费凭证**：签发但未 PUT/未登记的记录会留在 `uploads`（TTL 900s 仅约束 URL，记录不自动删），本轮已随走查数据清理（uploads 25 → 0）；后续若需要可加定期清理任务（未排期）。
6. **平台并存部署**：本轮期间平台线上行为以现役为准（CORS/直传在签发与 PUT/GET 实测中全程生效）；本仓库未改动平台仓库。

## 7. 结论与遗留

- 第 5 轮目标全部达成：≤50MiB 的歌曲/成片直传直取、秒开流式播放、直链下载进度、直链优先取字节（失败回退代理）、旧路径完全兼容。
- 剩余已知限制（已写入 README「已知限制（v3.10）」与需求 §7）：仅 >50MiB 长曲（如 180s ≈78MB）仍走分片 + `/api/audio` 慢速代理组装；走查机带宽决定上传/下载绝对耗时（非应用瓶颈）。
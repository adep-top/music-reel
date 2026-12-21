# 第 4 轮严格评审修复与线上复验结果（round-4-result）

- 日期：2026-12-21｜评审报告：[`round-4.md`](round-4.md)｜需求基线：`docs/requirements-marbleFrost.md` v3.9｜路线图：`docs/plan-marbleFrost.md` v1.18
- 结论：**round-4.md 的 P1×4（R4-01~R4-04）、P2×2（R4-05 / R4-06）、P3×3（R4-07~R4-09）全部关闭**；本轮只改前端与测试脚本（云函数 / DB 无改动），`adep publish --only frontend` 上线（最终包 `index-Demxncy6.js`），线上复验全部通过：`functional.mjs` **30/30 PASS**、`capture.mjs` 20 图 overflow [] / errors [] / transient []、`prod-e2e --case=export` **EXIT=0**（导出 47.5s / 13,995,549 字节 / 5 片）、`prod-e2e --case=big` **EXIT=0**（10.09MB 上传 14.6s / 导出 92.4s / 28,834,484 字节）。
- 本轮线上走查产生的访客数据已清理（videos 29 / songs 29 行 + 存储对象 42 个），清理后 `videos=9 / songs=12` 均为历史无主行，无 `up_*.part*` / `*.res.part*` 残留。

---

## 1. 上线内容

| 项 | 内容 |
| --- | --- |
| 云函数 / DB | 无改动（R4 全为前端体验 + 测试脚本；`git diff functions database` 为空） |
| 前端构建 | `bunx --bun vite build` → `site/index.html` + `assets/index-Demxncy6.js` + `assets/index-BqH-UJhJ.css` + 音频/背景 |
| 前端发布 | `bun --bun adep publish --only frontend`（静态直通 7 个文件，SPA 回退开），`https://music-reel.adep.top/` 已指向 `index-Demxncy6.js`（中间发布过一版 `index-BLX89sJv.js`，随后补了「切上传阶段即显示 `上传成片 0/n`」微调并重新发布） |
| 线上路径实测 | 打开作品库 → `audioReqsOnOpen=0`；悬停 → 「正在加载成片…」；导出 → `渲染中 0/25/50/75%` → `上传成片 0/5 → 3/5 → 4/5 → 5/5` → `导出视频` |

---

## 2. 逐项修复对照

### R4-01（P1）原始英文错误外泄 — ✅ 已关闭

- **修复**：
  - `web/src/ui.js` 新增 `friendlyError(err, fallback='操作失败，请稍后重试')` 与 `fmtBytes(n)`：
    - HTTP 状态码（`HTTP 502`、`音频获取失败（HTTP 503）`、`下载失败（500）`、纯 `502`）→ 429「操作太频繁了，请稍后再试」/ 401·403「没有权限执行此操作，请刷新页面后重试」/ 404「内容不存在或已被删除」/ 413「文件太大了，暂时无法处理」/ 5xx「服务暂时不可用，请稍后重试」/ 其余 4xx「请求没有成功，请稍后重试」；
    - 带中文的业务 message 原样保留（分片缺失、无音频、超长单句、`PROVIDER_NONE` / `AI_CONFIG_INVALID` 等都是中文，不会被改写）；
    - `Failed to fetch` / `Load failed` / `NetworkError` / `ERR_CONNECTION…` / `code=NETWORK_ERROR` → 「网络开小差了，请检查网络后重试」；`TimeoutError` / `timed out` / `aborted` → 「请求超时了，请检查网络后重试」；
    - 其余纯英文未知错误（如 `AUDIO_PROXY_FAILED`）→ 中文兜底；**技术原文只写 `console.warn('[friendlyError]', code, raw)`**。
  - `web/src/api.js` `request()`：`fetch` 抛出网络异常 → 包成 `code='NETWORK_ERROR'`（保留原始 `message` 与 `cause`）；**2xx 但响应体不是 JSON**（网关截断 / 传输中断）→ 抛 `BAD_RESPONSE`「服务响应异常，请稍后重试」，不再静默当成功返回空对象；非 2xx 响应附 `err.status`（供分片重试判断 4xx/5xx）。
  - 接入点：`Home.vue`（载入示例失败）、`Composer.vue`（AI 生成 / 载入示例 / 上传 / 去编排 / 轮询失败文案）、`Editor.vue`（保存 / 背景图上传 / 导出 / 初始化「加载作品失败」）、`Gallery.vue`（列表加载 / 下载 / 删除 / 悬停加载）、`AiConfigDialog.vue`（测试连接 / 载入示例）。`grep` 确认页面内已无直接拼 `err.message` 的提示（除 `api.js` 列表 `error` 字段等内部值）。
- **验证**：`verify:ux` 第 1/5 组 20+ 项（含「常见技术错误输出均不含英文原句」「技术原文写入 console.warn」「中文业务 message 原样保留」）；`friendlyError('分片超过 4MB 上限')` 等业务错误在 4xx 场景原样展示。

### R4-02（P1）Gallery 打开即预取整片 — ✅ 已关闭

- **修复**：`Gallery.vue` `load()` 去掉 `for (v of videos) ensurePlayable(v)` 预取循环；`playableUrl` 只在 **悬停卡片**（`hoverPlay`）或 **点下载**（`downloadMedia`）时触发；悬停期间卡片底部显示 `<span class="thumb-loading"><i class="thumb-spin"></i>正在加载成片…</span>`（`loadingMap[v.id]`，`.thumb-loading` 居中偏下不挡播放按钮），加载完成后 `nextTick` 再 `play()`；加载中鼠标移开（`hoverId` 改变）则不自动播放（字节仍进缓存，下次悬停即播）；加载失败 toast「成片加载失败：中文提示」。封面 poster 直接显示。
- **验证**：
  - 本地/线上 `functional.mjs` E1：打开含 2 条已导出分片成片的作品库 → `cards=2`、`audioReqsOnOpen=0`、`perfAudio=0`、`srcKinds=["",""]`；E2：「正在加载成片…」可见；E3：仅悬停卡片组装为 `blob:`、未悬停卡片仍为空、`audioReqs=2`（2 片）、加载提示消失。
  - 线上 `prod-e2e --case=export`：`galleryLazy = { audioReqsOnOpen: 0, loadingTipSeen: true, audioReqsAfterHover: 116 }`；`--case=big`：`audioReqsOnOpen: 0`。
  - 截图：本地 `output/review-r4-local/local4-e-gallery-loading.png`（不入库）；线上 `docs/reviews/round-4/shots/` 下 `prod4-e-gallery-loading.png`、`prod4-e-gallery-lazy-open.png`、`prod4-export-gallery-loading.png`、`prod4-big-gallery-loading.png`。

### R4-03（P1）导出 100% 后上传无提示 — ✅ 已关闭

- **修复**：`Editor.vue` 新增 `exportPhase`（`render` | `upload`）、`uploadDone`、`uploadTotal`：
  - 按钮文案 `exportBtnText`：`渲染中 x%` →（>3MB 分片）`上传成片 i/n` →（≤3MB 单次）`保存成片…` → 完成后 `导出视频`；
  - 进度条 `exportBarPct`：渲染阶段 `progress*100`，上传阶段 `done/total`（多片）或 50%（单次）；
  - 切到上传阶段时**预置** `uploadTotal = Math.ceil(blob.size / UPLOAD_CHUNK_SIZE)`，立即显示 `上传成片 0/n`（否则首片完成前会停在「保存成片…」）；`uploadResultFile(..., (done, total) => …)` 推进 `i/n`。
- **线上实测（最终前端 `prod-e2e --case=export`）**：

| 阶段 | 首次出现（相对点击导出） | 文案序列（轮询 250ms 捕获） |
| --- | --- | --- |
| 渲染 | 2.4s 起 | `渲染中 0%` → `25%` → `50%` → `75%`，渲染结束 **33.2s** |
| 上传 5 片（14.0MB） | **33.2s** | `上传成片 0/5` → `3/5` → `4/5` → `5/5`，耗时 **14.3s** |
| 完成 | **47.5s** | `导出视频` + 下载按钮出现，成片 13,995,549 字节 |

  - 截图 `shots/prod4-export-export-uploading.png`（按钮转圈 +「上传成片 2/5」+ 顶栏下进度条），`shots/prod4-export-export-done.png`。
  - 线上 `--case=big`（28.8MB / 10 片）：导出 92.4s，文案 `渲染中 0%…100%`（61.3s）→ `上传成片 3/10 … 10/10`（上传 ≈31s）；该次运行早于 `uploadTotal` 预置微调（首片完成前 12s 显示「保存成片…」），微调后 `export` 用例已确认首帧即 `上传成片 0/5`。

### R4-04（P1）分片串行上传 → 并发 3 路 + 重试 — ✅ 已关闭（线上耗时受带宽限制，见下）

- **修复**：`api.js` 新增 `uploadParts(total, send, onProgress)`（`UPLOAD_CONCURRENCY=3`）：
  - 3 个 worker 从共享 cursor 取 index，按 `index` 并发落独立对象（`songs/up_<uploadId>.partN` / `videos/<id>.res.partN`），完成顺序无关；
  - 单片失败：网络错误 / 5xx / 429 / 408 最多重试 2 次（退避 0.5s / 1.5s），4xx 业务错误不重试直接抛；`Promise.allSettled` 等其余 worker 收尾后抛首个错误；
  - `onProgress(done, total)` 仅在成功片完成时递增；`uploadFile`（歌曲）与 `uploadResultFile`（成片）共用；≤3MB 仍走单次接口。
- **验证**：
  - `verify:ux` 第 2–4 组：7MB 切 3 片，`maxInflight=3`，完成顺序 `2→1→0`（乱序）仍正确合并，`upload-complete` 在 3 片齐后才调用；成片 3 片里第 1 片 502 两次后第 3 次成功（`attempts={0:1,1:3,2:1}`，只重发失败片）；400 不重试且直接抛中文业务错误；≤3MB 单次上传路径不变。
  - **线上实测耗时**（如实记录）：

| 场景 | 第 3 轮（串行） | 第 4 轮（并发 3 路 + 重试） | 说明 |
| --- | --- | --- | --- |
| 10.09MB WAV / 4 片（`--case=big`） | 15.7s | **14.6s** | 进度 `正在上传…` → `正在分片上传… 3/4 → 4/4`（乱序完成） |
| 14.1MB 成片 / 5 片（`--case=export`） | ~16s（47.7s 总 − 渲染） | **14.3s**（47.5s 总 − 33.2s） | 文案 `上传成片 0/5 → 5/5` |
| 28.8MB 成片 / 10 片（`--case=big` 导出） | ≈31s（106.7s 总） | ≈31s（92.4s 总，渲染更快） | 10 片 28.8MB |

  - 结论：**耗时只小幅下降（−7%~−11%）**——走查环境上行带宽约 0.9–1.0MB/s 是瓶颈（并发 3 路不会突破带宽，平台同函数多请求也可能排队），本轮并发 + 重试的收益主要在容错（丢包/5xx 自动重试）与乱序合并；未达到「大幅下降」的预期，如实说明。

### R4-05（P2）分片成片下载无进度 — ✅ 已关闭

- **修复**：`mediaSource.js` `fetchBytes(url, parts, onProgress)` 逐片取回时回报 `{done, total, bytes, complete}`；`blobFor` 增加 `blobListeners`（同一清单在途组装可由悬停发起、下载订阅进度；命中 Blob 缓存直接回报 `complete:true`）；`downloadMedia(url, parts, filename, onProgress)` 透传。`Gallery.vue` 下载按钮：`下载中…` → `下载中 xx%`（`done/total`，完成前封顶 99），`title` 显示「已取回 i/n 片 · x.x MB」（`fmtBytes`）；复用悬停已组装 Blob 时瞬时完成。
- **验证**：`functional.mjs` E4（本地 + 线上）：未悬停过的卡片点下载，按钮观测到 `["下载中…", "下载中 50%"]`（线上含 `"下载"` 回落），下载文件 `reel.webm`；线上 `prod-e2e` 下载 0.2s（已组装缓存）/ 0.4s（big），大小与导出一致。

### R4-06（P2）关闭 AI 弹窗后顶栏 AI 按钮残留粉色 focus ring — ✅ 已关闭

- **修复**：`aiConfig.js` `closeAiConfig()` 关闭时若 `document.activeElement` 是 `.ai-cfg-btn`（或其子节点）则 `blur()`；`App.vue` 增加 `.ai-cfg-btn:focus:not(:focus-visible) { outline: none }`（只保留键盘 `:focus-visible` 焦点环）。
- **验证**：`functional.mjs` E5（本地 + 线上）：点击 AI 配置 → 弹窗可见 → Esc 关闭 → `dialogOpen=false`、`activeIsBtn=false`、`activeTag="BODY."`、`focusVisible=false`、`outlineStyle="none"`；截图：本地 `output/review-r4-local/local4-e-ai-btn-after-close.png`（不入库）、线上 `docs/reviews/round-4/shots/prod4-e-ai-btn-after-close.png`。

### R4-07 / R4-08 / R4-09（P3）— ✅ 已关闭

- **R4-07** `capture.mjs`：`console error` 与 `requestfailed` 中的 `ERR_NETWORK_CHANGED` / `ERR_NETWORK_IO_SUSPENDED` / `ERR_INTERNET_DISCONNECTED` 归入 `report.transient`（单独打印，不计入 `errors`）；≥400 响应 URL 记录保持。本地/线上 capture 均 `transient: []`。
- **R4-08** 长曲线上边界写入 `README.md`「媒体读取与分片」与 `requirements §7`：线上已实测 10.09MB/60s 上传与 28.83MB 成片；180s 长曲（~78MB / 26 片）未在线上实测（估上传 80–90s、作品库首次组装/下载 8 分钟级），本地 `verify:long` 引擎级通过。
- **R4-09** `style.css`：`@media (max-width:760px)` 下 `.empty-state` padding 56/60 → 40/44、`.empty-ico` 68 → 56（圆角 22 → 18，图标 30 → 26）、标题 21 → 19px、说明 13.5 → 13px，视觉重量压缩约 15%；capture 移动端截图复核无溢出。

---

## 3. 测试与验收汇总

| 项 | 本地（最终代码） | 线上（`index-Demxncy6.js`） |
| --- | --- | --- |
| `verify:ux`（新） | **42/42** 通过 | —（不联网单测） |
| `verify:isolation` | 66/66 通过 | — |
| `verify:all` | **全量通过 EXIT=0**：ai 41 / isolation 66 / ux 42 / tts 13 / voice 11 / marble 16+3+8 / rhythm 5/9 / build / 抽帧 WebGL+2D+night / export 31.1s（14,038,051B，errors none）/ export2 31.1s+30.6s（frames=731/731 pts=731/731 backwards=0 dups=0 injected=0） | — |
| 最终微调后 `verify:export` | 31.1s（14,092,472 字节，errors none） | — |
| `functional.mjs` | **30/30 PASS**，errors []（含 E1–E5） | **30/30 PASS**，errors []（含 E1–E5） |
| `capture.mjs` | 20 张截图，overflow [] / errors [] / transient [] | 20 张截图，overflow [] / errors [] / transient [] |
| `prod-e2e --case=export` | — | **EXIT=0 / ok=true / errors []**：导出 47.5s、13,995,549B、5 片、ffprobe webm/vp9/1080×1920/opus/29.9488s；作品库 `audioReqsOnOpen=0`、loadingTipSeen=true、组装 82.9s 播放、下载 0.2s 大小一致 |
| `prod-e2e --case=big`（10.09MB WAV） | — | **EXIT=0 / ok=true / errors []**：上传 14.6s（4 片）、节拍 104 拍、导出 92.4s、28,834,484B（59.8818s，10 片）、`audioReqsOnOpen=0`、组装 170.3s 播放、下载 0.4s 大小一致 |

证据位置：
- 本地：`output/review-r4-local/`（`local4-functional.json`、`local4-report.json`、`local4-e-*.png` 等，不入库）；`output/review-r4-local/local4-functional.json` 为本轮最终脚本结果。
- 线上：`docs/reviews/round-4/shots/`（评审报告证据 `prod-*.png` / `prod-report.json` / `prod-functional.json` / `prod-e2e-*-report.json`；本轮复验证据 `prod4-*.png` / `prod4-report.json` / `prod4-functional.json` / `prod4-e2e-export-report.json` / `prod4-e2e-big-report.json`；下载得到的 6 个 `.webm` 校验后已删除且加入 `.gitignore`）。

---

## 4. 本轮过程记录与限制

- **首轮线上 `functional.mjs` 23/24 + fatal**：`/api/tts?ch=柔` 出现一次 504（平台函数超时，语音层按设计静默降级、不影响成片），同时 A5 用例在弱网下上传建档 >3.5s，脚本抢跑点击「去编排」造成后续路由竞态、A6 找不到首页主按钮超时。已将 A5 改为等「去编排」可见（≤30s）再点、`waitForURL(/#\/editor/)`、等 `.alert-banner` 可见，重跑 **30/30 PASS errors []**。属测试脚本健壮性问题，非应用缺陷。
- **上传并发收益有限**：线上约 0.9–1.0MB/s 上行带宽受限，并发 3 路后 4 片 14.6s / 5 片 14.3s（第 3 轮串行 15.7s / ~16s），只小幅下降；并发 + 重试的价值主要在容错与乱序合并（单测验证）。
- **已知限制（未变）**：分片成片首次组装/下载仍需经 `/api/audio` 128KB 并发代理取回全量字节（走查网络 14MB≈83s、28.8MB≈170s；宽带更快）；180s 长曲线上未实测；`storage` 桶仍有早期轮次 35 个 `songs/id_*.m4a` 与 2 个 `videos/id_80448dc15425be4dd5e7*` 历史对象未动。
- **本轮无云函数 / DB 变更**：不需 `adep db migrate` 与 `--only functions`。

---

## 5. 复评标准（第 5 轮）

1. 线上断网/弱网时 toast 为中文友好文案，无英文原文（R4-01）。
2. 打开含已导出作品的线上作品库，Network 无 `/api/audio` 预取；悬停出现「正在加载成片…」并随后可播（R4-02）。
3. 线上导出按钮出现 `渲染中 x%` → `上传成片 i/n` → 完成（R4-03）；分片下载按钮出现 `下载中 xx%`（R4-05）。
4. AI 弹窗关闭后顶栏按钮无残留 focus ring（R4-06）。
5. `verify:all` + 本地/线上 `functional.mjs`（30 项）+ `capture.mjs`（overflow/errors/transient 空）+ `prod-e2e --case=export|big` 全绿。
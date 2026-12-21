# 评审报告 · 第 4 轮（线上复验 + 体验优化 · 严格评审总裁视角）

- 时间：2026-12-21
- 对象：线上 `https://music-reel.adep.top`（commit `101e0ea`）
- 方法：`capture.mjs`（20 张截图）+ `functional.mjs`（25 项断言）+ `prod-e2e.mjs --case=export` 独立复跑；再读码找性能/体验优化点
- 证据目录：`docs/reviews/round-4/shots/`（`prod-report.json`、`prod-functional.json`、`prod-e2e-export-report.json` 等）

## 一、第 3 轮问题复核：全部关闭 ✅

| 编号 | 复核结果 |
| --- | --- |
| R3-01 线上导出 | ✅ 独立复跑 `prod-e2e --case=export`：导出 **48s**，`hrefKind=blob:`，14,021,396 字节 webm/vp9/1080×1920/opus/29.94s，5 片（`res.part0..4`），作品库播放/下载校验通过（EXIT=0） |
| R3-02 >6MB 上传 + `/api/audio` Range | ✅ `functional.mjs` C2/C8 PASS（上传→深色试听→节拍 52 拍，全程 `errors: []`） |
| R3-03 toast 遮挡 | ✅ 桌面 toast 移入顶栏标题行居中，移动端右下；D4 `hits=[]`；截图 `prod-d-editor-tab-2.png` 确认不压状态条 |
| R3-04 移动首页浮签压曲名 | ✅ `prod-m-home-full.png` 样机曲名完整可读 |
| R3-05 移动顶栏 AI 入口 | ✅ 顶栏显示「AI」短标签，390px 无溢出 |
| R3-06 画面 tab 重复行 | ✅ `prod-d-editor-tab-2.png` 渐变模式下仅 3 段，无重复选图行 |
| R3-07 移动风格 chip 孤行 | ✅ `prod-m-composer-ai-full.png` 4 列网格，R&B 不落单 |
| R3-08 / R3-09 | ✅ capture 已记录 ≥400 响应；线上探针已清 |

## 二、本轮新发现（优化项）

> 说明：本轮 capture 有 4 条 `ERR_NETWORK_CHANGED`（移动端上下文两次资源加载失败），属于评审期间设备/网络切换的环境抖动，非应用缺陷；但它让一个**真实文案缺陷**显形（R4-01），也让 R4-02 的隐患更值得修。

### P1 —— 用户体验 / 性能

| 编号 | 问题 | 证据 | 期望 |
| --- | --- | --- | --- |
| R4-01 | **原始英文错误文案直接弹给用户**。网络瞬断时编辑器弹出红色 toast「Failed to fetch」（`TypeError: Failed to fetch` 原样透出）；`Composer.vue:242 / Editor.vue:287,546,610 / Gallery.vue:91 / Home.vue:23` 等多处 `toast(err.message)` 直接展示底层错误，中文界面里出现生硬英文，用户也不知该怎么办 | `prod-m-editor.png` 右下角红色「Failed to fetch」toast | 统一错误文案映射 `friendlyError(err)`（如 `Failed to fetch`/`NetworkError`/`Load failed` →「网络开小差了，请检查网络后重试」；`HTTP 5xx` →「服务暂时不可用，请稍后重试」；`HTTP 429` →「操作太频繁，请稍后再试」；带中文业务 message 的原样保留），技术原文只进 `console.warn`；集中放在 `ui.js` 或 `api.js` 的 request 层，各页 catch 走它 |
| R4-02 | **打开作品库就把所有分片成片整包拉下来**。`Gallery.vue` 的 `load()` 里对每个 `resultParts` 作品立刻 `ensurePlayable(v)` → 拼 Blob；访客有 N 条 28MB 成片，一进作品库就并发下载 28MB×N，弱网下堵死带宽、占内存、还会拖慢封面加载；而封面图其实已经在卡片上（`poster`），悬停/点击前并不需要视频字节 | `web/src/pages/Gallery.vue` 第 38–40 行；`mediaSource.js` 注释「实测线上 ~200KB/s」→ 单条 28MB 需 ~176s | 改为懒加载：`load()` 不预取；仅在 `hoverPlay` / 点播放 / 点下载时 `ensurePlayable`；悬停触发后卡片显示轻量「正在加载成片…」态（避免 80s+ 毫无反馈），组装完成再 `play()`；同一会话 `blobCache` 复用已有。验收：访客有 2 条已导出作品时打开作品库，Network 面板不出现 `/api/audio` 请求（仅封面）；悬停后才开始取 |
| R4-03 | **导出上传阶段无进度，像卡死**。线上实测导出总 48s：渲染约 31s（按钮有 `导出视频 xx%`），之后串行上传 5 片约 16s，按钮停在「导出视频 100%」、无任何阶段提示；`Editor.vue:602` 调 `uploadResultFile` 没传 `onProgress`（`api.js` 已支持） | `Editor.vue:596-606`、`api.js:130-158`；`prod-e2e-export-report.json` exportSec=48 | `uploadResultFile` 传入 `onProgress(i,n)`：按钮/进度条显示阶段文案与进度，例如「渲染中 63%」→「上传成片 2/5」→「保存中…」→ 完成；配合 R4-04 分片并发后上传时间也会缩短 |
| R4-04 | **分片上传串行**。歌曲上传（`api.js uploadChunks`）与成片上传（`uploadResultFile` 内循环）都是 `for` 逐片 `await`；实测 3MB/片约 3–4s，14MB=5 片≈16–20s、10MB=4 片≈15s。服务端按 `index` 落独立对象、`upload-complete` 合并，天然与上传顺序无关 | `web/src/api.js:69-83, 138-152`；`functions/songs.ts`/`videos.ts` 分片接口 | 分片并发 2–3 路（保留顺序无关的 index 字段与失败重试）；实测上传耗时下降；本地单测/verify 覆盖并发乱序完成也能正确合并 |

### P2 —— 细节打磨

| 编号 | 问题 | 证据 | 期望 |
| --- | --- | --- | --- |
| R4-05 | 分片成片下载按钮只有「下载中…」文字，没有进度；28MB 弱网下载可能停 1–3 分钟，用户不知道是活着还是卡了 | `Gallery.vue:189-195` | 下载中显示百分比或已下载/总大小（`downloadMedia` 增加 onProgress 回调，按片回报）；若本次会话悬停已组装好 Blob，直接落盘（当前已复用，保持） |
| R4-06 | 关闭 AI 配置弹窗后，顶栏「AI配置」按钮残留一圈粉色 focus ring（移动端作品库截图可见），观感像选中态 | `prod-m-gallery.png` 顶栏 | 弹窗关闭时若焦点是鼠标/触摸打开则 `blur()`，或仅在 `:focus-visible` 时显示环；保持键盘可达性 |

### P3 —— 观察 / 可选

- **R4-07** `capture.mjs` 对 `ERR_NETWORK_CHANGED` 等瞬态网络错误可做一次重试或标记 `transient`，避免评审报告误报；同时继续记录 ≥400 响应 URL（第 3 轮已加）。
- **R4-08** 180s 长曲线上导出仍未实测（已知限制，~78MB / 26 片）。若本轮有余力，跑 `prod-e2e --case=big` 覆盖 60s+ 已足够；长曲可写成明确的已知边界。
- **R4-09** 移动端作品库空态面板高度较大（~330 CSS px）+ 大号音符占位，属可接受范围；如顺手可压缩 10–15% 视觉重量。

## 三、复评标准（第 5 轮）

1. `verify:all` 全量通过；新增/更新单测覆盖 `friendlyError`、分片并发上传、作品库懒加载（Network 无预取）。
2. 本地 + 线上 `functional.mjs` / `capture.mjs` 全 PASS、`errors: []`、`overflow: []`；`prod-e2e --case=export` 仍 EXIT=0。
3. 截图/数值复核：网络断开时 toast 为中文友好文案；打开含已导出作品的线上作品库时无 `/api/audio` 预取请求；导出按钮出现「上传成片 i/n」阶段；上传耗时较第 3 轮（15.7s / 16s+）下降。
4. 按 `AGENTS.md` 回写三份文档，提交推送 `origin` 与 `github`，`adep publish` 后线上复验。
---

> **修复与线上复验结果**：见 [`round-4-result.md`](round-4-result.md)（2026-12-21）。R4-01~R4-09 全部关闭：`friendlyError` 统一中文错误（英文原文仅 console.warn）+ 全部页面 catch 接入；作品库懒加载（线上打开作品库 `/api/audio` 预取 = 0，悬停「正在加载成片…」）；导出阶段文案 `渲染中 x% → 上传成片 i/n`（线上实测 33.2s 切上传、14.3s 传完 5 片、47.5s 导出完成）；分片并发 3 路 + 重试（线上 10.09MB 上传 14.6s、14.1MB 成片 14.3s，带宽受限仅小幅下降）；下载百分比进度（观测到「下载中 50%」）；关闭 AI 弹窗后按钮失焦（`focusVisible=false`）。新增 `verify:ux` 42 项、`functional.mjs` 扩到 30 项，本地/线上 30/30 PASS、`capture.mjs` 20 图 overflow/errors/transient 空、`prod-e2e --case=export|big` 均 EXIT=0；证据在 `docs/reviews/round-4/shots/`（`prod4-*`）。

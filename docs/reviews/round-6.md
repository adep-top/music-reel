# 评审报告 · 第 6 轮（直传直取上线后复评 · 严格评审总裁视角）

- 时间：2026-12-21
- 对象：线上 `https://music-reel.adep.top`（commit `cae8de2`，第 5 轮直传直取已上线）
- 方法：`capture.mjs`（20 张截图）+ `functional.mjs`（34 项断言）+ `prod-e2e.mjs --case=export` 独立复跑 **两轮**（第一轮途中发生真实网络切换，第二轮网络稳定）+ 读码排查剩余限制与存储卫生
- 证据目录：`docs/reviews/round-6/shots/`（`prod-report.json`、`prod-functional.json`、`prod6-e2e-export-report.json`（失败轮）、`prod6b-e2e-export-report.json`（通过轮）、截图等）

## 一、第 5 轮结论复核：基线通过 ✅

| 项 | 结果 |
| --- | --- |
| `capture.mjs`（prod） | 20 张截图，overflow [] / errors [] / transient [] |
| `functional.mjs`（prod） | **34/34 PASS**，errors []（A1–A10、B1–B3、C1–C8、D1–D4、E1–E5、F1–F4；含 F4 真实 XHR PUT 直传） |
| `prod-e2e --case=export`（第 2 次，网络稳定） | **ok=true，errors []，transient []**：导出 **47.7s**（渲染 34.2s + 直传 13.5s，`uploadMode=direct-pct`→`direct-single`），14,022,626 字节 webm/vp9/1080×1920/opus/29.9s，`resultUrl=https://adep.top/.../videos%2Fid_711a….webm`、`partsCount=0`；作品库打开 `/api/audio` 0 次、悬停首播就绪 **1.5s**、直链播放 0 次 `/api/audio`、下载 **37.9s**（预算 91.3s）字节一致 |
| 第 1 次 `prod-e2e --case=export`（途中网络切换） | **ok=false**：直传 PUT 到 44% 时浏览器报 `net::ERR_NETWORK_CHANGED`，前端**立刻放弃直传并永久降级分片**：文案从「上传成片 44%」跳到「上传成片 2/5」，成片存为 5 片 `res.part0..4`，作品库悬停 20s 未能起播（走 `/api/audio` **118 次** Range 代理），`errors` 7 条。降级兜底本身是成功的（成片完整、字节一致），但暴露了 R6-01 |

## 二、本轮新发现

> 说明：第 1 次导出的 `ERR_NETWORK_CHANGED` 属于走查机网络切换的环境抖动（`transient` 已记录）；第 2 次网络稳定即全绿，证明不是平台/应用常态故障。但它把**直传链路的瞬时故障恢复缺陷**真实暴露出来了（R6-01），也牵出存储卫生的欠账（R6-02、R6-03）。

### P1 —— 直传可靠性

| 编号 | 问题 | 证据 | 期望 |
| --- | --- | --- | --- |
| R6-01 | **直传 PUT 瞬时失败没有任何重试，直接永久降级到分片慢路径**。`web/src/api.js` `tryDirectVideoUpload` / `tryDirectSongUpload` 中 `xhrPut` 一旦抛错（`NETWORK_ERROR`/`TIMEOUT`/5xx），`uploadResultFile` / `uploadFile` 立即 `catch` → `legacyVideoUpload` / `legacySongUpload`。后果：一次 1 秒的网络抖动就让 14MB 成片以 5 片 parts 落库，之后**永久**失去直链流式播放/秒级悬停/快速下载（每次播放 118 次 `/api/audio` Range 代理），且旧凭证留在 `uploads` 表；用户看到的进度条从「上传成片 44%」突然跳回「上传成片 2/5（4 片）」无任何解释。同理歌曲上传失败也会退化为分片 parts | `prod6-e2e-export-report.json`：`transient: [ERR_NETWORK_CHANGED]`；`exportPhases.firstSeenSec`：`上传成片 x% 30.8s → 上传成片 i/n 46.9s`；`videoRecord.uploadMode=chunked-parts`、`partsCount=5`；`galleryPlay.hoverReadySec=null`、`audioReqsAfterHover=118`；`api.js:104-197`（`xhrPut` 无重试）、`api.js:328-360`（失败即 `legacy*`）；对比第 2 次：`uploadMode=direct-single`、`hoverReadySec=1.5`、`audioReqsAfterHover=0` | 直传 PUT 增加**有界重试**：可重试错误（`NETWORK_ERROR` / `TIMEOUT` / HTTP 5xx，不含 `ABORTED`）最多重试 2 次（退避 1s、2s）；每次重试**重新 `POST .../upload-url` 拿新凭证**（旧凭证 900s 过期，由 R6-03 清理），避免复用已损坏/过期的签名 URL；4xx 类确定性拒绝（400/403/413）不重试直接回退。重试期间进度文案明确（如歌曲按钮「上传中 44% · 网络波动重试 1/2」、成片「上传成片 44% · 网络波动重试 1/2」），不把进度打回 0；全部重试仍失败才回退分片，并在回退时文案标注（如「改用分片上传 1/5」），不再静默跳变。验收：`verify:ux` 用 XHR 存根造「第 1 次 `NETWORK_ERROR`、第 2 次成功」→ 仍走直传且只登记 1 次、请求 upload-url ≥2 次；「PUT 403」→ 不重试立即回退；「连续 3 次网络错误」→ 回退分片成功；`ABORTED` → 不重试不回落；线上或本地 `verify:export` 正常直传不回归 |

### P2 —— 存储卫生（孤儿对象与凭证）

| 编号 | 问题 | 证据 | 期望 |
| --- | --- | --- | --- |
| R6-02 | **删除作品/歌曲不清理存储对象**。`functions/videos.ts`（`DELETE`，第 348 行起）与 `functions/songs.ts`（`DELETE`，第 572 行起）只删数据库行，整个 `functions/` 目录没有任何 `storage.remove(` 调用。结果是每删一个成片就永久留下 `videos/<id>.*`（14MB，长曲 ~78MB）、`-cover.jpg`、`.res.part*`（或旧 parts）；删歌曲留下 `songs/up_*` / `songs/id_*` 文件。线上存储只增不减（第 5 轮清理时就发现历轮孤儿 `songs/id_*` 38 个） | `grep -n "storage.remove" functions/` 0 命中；`adep.d.ts:118` 已提供 `remove(path: string): Promise<void>`；第 5 轮清理记录（v3.10 文档）：走查后清掉 62 个存储对象 | `DELETE /api/videos/:id` 成功删行后，按该行记录的对象路径 best-effort 调 `ctx.cloud.storage.remove()`：单文件 `result_url` 对应对象、`cover_url`、`result_parts_json` 内全部对象、直传凭证对应对象（`uploads` 表按 video_id 查 path）；`DELETE /api/songs` 同理清理 `audio_url` 对应对象与 `audio_parts_json` 全部对象（站内 `/assets/...` 静态资源绝不可删，只处理存储路径）。单个 `remove` 失败只记日志不阻断删除响应；删除时顺带删对应 `uploads` 行。验收：`verify:isolation` 新增用例（内存存储驱动记录 `remove` 调用）：删除带单文件成片+封面的作品 → 2 个对象 remove；删除分片成片 → 全部 part 对象 remove；删除歌曲同理；删除站内 `/assets/` 历史行不调用 remove；别人访客的作品删除 → 404 且不 remove。线上可拿本轮遗留的走查作品做真实验证（删后 `storage.list` 无残留） |
| R6-03 | **`uploads` 表无清理任务**：未消费凭证永久残留（TTL 900s 只约束 URL 有效期），PUT 到一半失败/登记失败留下的对象与行无人回收。第 5 轮已知限制里只写了「可随走查清理」。本轮第 1 次导出就在 `uploads` 留下 1 条未消费行（video `id_911b095faff8305e0f9b` 的成片凭证，PUT 在 44% 中断），以后每次网络抖动都会继续堆积 | `docs/requirements-marbleFrost.md` §7 第 5 轮已知限制；`functions/_shared/uploads.ts`（只有签发/校验/消费，无清理）；`prod6-e2e-export-report.json` 失败轮产生未消费凭证 | 在 `functions/_shared/uploads.ts` 提供惰性 sweep（`sweepUploads(ctx)`），在 `POST /api/songs/upload-url` 与 `POST /api/videos/:id/upload-url` 签发前**顺带执行**（不新增定时任务、不阻塞主流程）：① `created_at < now - 24h AND used_at IS NULL` 的行：先按 path 尝试 `storage.remove(path)`（对象可能本来就没 PUT 成功，best-effort catch），再删行；② `used_at < now - 7d` 的已消费行直接删行（不删对象，成片/歌曲本体仍引用）；每次最多处理 20 行，异常吞掉不影响签发。验收：`verify:isolation` 新增用例——过期未消费凭证（对象存在 / 不存在两种情况）签发新 URL 时被清扫（行删除 + 对象 remove），未过期未消费行保留，已消费行 7 天内保留、7 天外删除；签发响应耗时不受影响 |

### P3 —— 最后一条已知限制（长曲 >50MiB 分片）

| 编号 | 问题 | 证据 | 期望 |
| --- | --- | --- | --- |
| R6-04 | **长曲成片固定 6Mbps 码率，180s ≈78MB 必然超过平台 50MiB 单对象上限与前端 45MB 直传阈值，只能分片 + 慢速代理**（v3.10 §7 最后一条已知限制）。`web/src/render/exporter.js:181` 写死 `videoBitsPerSecond: 6_000_000`；实测 30s 成片 14.0MB（≈3.7Mbps 实际编码率），线性外推 180s ≈78MB。而 180s 若压到 ≤42MiB 只需视频码率 ≈1.8Mbps（成本仅画质略降，仍 1080×1920 VP9 + Opus 128k），即可单文件直传 + 直链流式播放/秒开 | `web/src/render/exporter.js:181`；线上 30s 成片 14,022,626 字节（`prod6b-e2e-export-report.json`）；`docs/requirements-marbleFrost.md` §7 第 5 轮已知限制；`api.js:85` `DIRECT_UPLOAD_LIMIT=45MiB` | 导出码率**按曲长自适应**，目标单文件 ≤42MiB（留 3MiB 余量给容器开销与码率波动）：`targetTotal = 42 * 1024 * 1024 * 8 / durationSec`，`videoBitsPerSecond = clamp(1_500_000, 6_000_000, floor(targetTotal - 128_000))`（30s → 封顶 6Mbps 行为不变；180s ≈1.8Mbps；≤8s 极短曲同样 6Mbps 封顶），并在导出开始时 `console.info` 记录所选码率/预计大小；保持 1080×1920、VP9/Opus、念白/混音/音画同步全部不变。验收：`verify:export` 30s 产物大小与当前持平（14MB 档，抽帧画面无退化）；`verify:long --audio=<180s 样本> --export=1`（或项目现有长曲验收方式）180s 成片 **≤45MiB** 且抽帧画面清晰可辨（旁字/拨片/轨道可见）；线上用 180s 样本走 `prod-e2e --case=big` 或在编辑器导入长曲导出：`uploadMode=direct-single`、`resultParts=null`、悬停首播 ≤5s、`/api/audio` 0 次。若 1.8Mbps 下 1080p 抽帧画质不达标，允许长曲（>120s）改导出 720×1280 分辨率并相应提高码率（目标仍 ≤42MiB），但需在需求文档记录取舍与抽帧证据 |

## 三、修复范围与约束（交付要求）

1. **只改 music-reel 当前项目**（无需再改平台仓库）；R6-01 若发现平台 CORS/预检问题再回报。
2. 遵守 `AGENTS.md` 硬约束：全部代码渲染、禁文生视频；`marbleFrost` 物理/时序/念白门槛不得回退；凭据不入库。
3. **文档回写（强制）**：`docs/requirements-marbleFrost.md`（升至 v3.11：变更摘要、§7 已知限制更新——>50MiB 限制关闭或收窄、`uploads` 清理与删除回收写入、变更时间线）、`docs/plan-marbleFrost.md`（v1.20：对应条目完成状态/验收/取舍）、`README.md`（直传重试、删除清理、长曲码率自适应/已知限制更新）；`Editor.vue` / `Composer.vue` 用户可见文案同步（重试/回退/长曲提示如有）。
4. **测试**：`verify:ux` 新增 R6-01 用例；`verify:isolation` 新增 R6-02/R6-03 用例；`verify:long`/`verify:export` 覆盖 R6-04；`bun run verify:all` 全绿；`bunx --bun vite build`。
5. **提交与上线**：提交信息注明第 6 轮 R6-01–R6-04 与文档回写范围；推 `origin` 与 `github`；`bun --bun adep publish --only functions` + 前端 `bun --bun adep publish --only frontend`。
6. **线上复验与清理**：上线后重跑 `capture.mjs` / `functional.mjs` / `prod-e2e --case=export`（要求 `errors []`、`uploadMode=direct-single`、`hoverReadySec` 秒级）与 180s 长曲线上实测；清理本轮及走查产生的 prod 测试数据（含本轮遗留的 `id_911b095faff8305e0f9b` 分片成片、第 2 次导出 `id_711a3daa43cf8823f592` 单文件成片、`uploads` 行与对应存储对象），验证删除清理逻辑真实生效；把结果写入 `docs/reviews/round-6-result.md`（含最终指标与遗留项）后回报。
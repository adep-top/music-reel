# 评审报告 · 第 7 轮（第 6 轮修复复评 + 遗漏问题收尾 · 严格评审总裁视角）

- 时间：2026-12-21
- 对象：线上 `https://music-reel.adep.top`（commit `cefbda5`，第 6 轮 R6-01~R6-04 已上线）
- 方法：`capture.mjs`（20 张截图）+ `functional.mjs`（34 项断言）+ `prod-e2e.mjs --case=export` 独立复跑 + 通读第 6 轮改动代码找遗漏
- 证据目录：`docs/reviews/round-7/shots/`（`prod-report.json`、`prod-functional.json`、`prod7-e2e-export-report.json`、截图等）

## 一、第 6 轮结论复核：基线通过 ✅

| 项 | 结果 |
| --- | --- |
| `capture.mjs`（prod） | 20 张截图，overflow [] / errors [] / transient [] |
| `functional.mjs`（prod） | **34/34 PASS**，errors [] |
| `prod-e2e --case=export`（prod） | **ok=true，errors []，transient []**：渲染 40.6s + 直传 16.3s = 56.9s；12,564,340 字节（本轮网络偏慢）；`uploadMode=direct-single`、`resultParts=null`；作品库打开 `/api/audio` 0 次、悬停首播 **1.9s**、下载 44.5s（预算 114.2s）字节一致 |

## 二、本轮新发现（第 6 轮改动的遗漏与剩余限制）

> 说明：R6-01 的重试只包住了「PUT 文件本体」这一步；同一条直传链路上还有三处会因一次瞬时抖动前功尽弃。另外上轮遗留的「>~270s 曲目」实际不成立：`marbleLimits.js` 支持域是 **30–180s**（`maxDurationMs: 180000`），编辑器守卫会拦截 >180s 导出，该条应从已知限制里删掉；真正剩下的只有「>45MB 无损音频本体」。

### P1 —— 直传链路遗漏（瞬时故障仍会前功尽弃）

| 编号 | 问题 | 证据 | 期望 |
| --- | --- | --- | --- |
| R7-01 | **登记阶段无重试、无幂等恢复**。PUT 成功后还要 `POST /api/songs/upload-complete` 或 `POST /api/videos/:id/result` 登记（JSON 小请求）。`tryDirectSongUpload` / `tryDirectVideoUpload` 里这一步没有任何重试：网络抖动 / 平台 504（第 6 轮 180s 实测出现过 `PUT /api/videos/:id` 504、`/api/tts` 504 ×3）直接抛错 → `uploadFile`/`uploadResultFile` `catch` → **整段回退分片从头再传一遍**，成片/歌曲永久失直链。更糟：若第一次登记**已在服务端成功**只是响应丢了，重试（或任何重试）会命中 `claimDirectUpload` 的 `row.used_at` → 409 `UPLOAD_USED`（`uploads.ts:185`），客户端同样落进分片重传，覆盖掉已直传成功的记录（视频还会写入 `result_parts_json`），白传 14–34MB | `api.js:198-235`（登记请求裸调 `request()`）、`api.js:388-395 / 413-420`（任何非 ABORTED 错误即 `legacy*`）、`uploads.ts:185`（used_at → 409）、`round-6-result.md` §4/§5 平台 504 记录、`songs.ts:478-484`（markUploadUsed → insert，非原子） | ① 登记请求纳入直传有界重试（`NETWORK_ERROR`/`TIMEOUT`/5xx 最多 2 次，退避 1s/2s；4xx 不重试；**不重传文件本体**，只重发同一个 `uploadId` 的登记 POST；重试期间 UI 文案「保存中… · 网络波动重试 i/2」）。② 服务端登记**幂等**：`claimDirectUpload` 遇到 `row.used_at` 且 `visitor/kind/videoId/path` 与凭证一致时，不再 409，而是确认该凭证的产物是否已在库（歌曲：`songs` 中 `visitor_id` 相同且 `audio_url` 含 `up_<uploadId>` 的记录；视频：该 `videos` 行 `result_url` 等于本凭证 `url`）——已存在返回 `{ ok:true, already:true, url }`，登记接口直接返回已建记录（`via:'direct', already:true`）且不重复插入/覆盖；若产物不存在（上次 mark 后崩溃）允许按原逻辑重新登记（或回滚 `used_at` 后再登记）。不同访客访问该 uploadId 仍 403，不泄露归属；同访客重复登记同一 uploadId 不再 409（更新 `verify:isolation` 原「重复登记 409」用例为幂等成功 + 记录数不增）。③ 验收：`verify:ux` 存根模拟「PUT 成功后 `upload-complete` 第 1 次 `UPLOAD_USED`（已成功响应丢失场景）→ 不重传文件、回读确认成功」与「登记第 1 次 `NETWORK_ERROR`、第 2 次成功 → 走直传不落分片」；`verify:isolation` 幂等用例（视频同 uploadId 二次登记返回同一记录、结果仍单文件、`result_parts_json` 保持 null；歌曲不重复插入）；线上用真实请求复验「PUT → 登记一次成功 → 再登记同 uploadId → 200 already 且列表仅 1 条」 |
| R7-02 | **`xhrPut` 固定 180s 总超时会把大文件弱网上传逼进「超时重传死循环」**。`api.js:176` `xhr.timeout = 180000` 是**整次上传总时长**上限，不是停滞超时。R6-04 后 180s 长曲成片约 33MiB、音频近 49MiB 都能直传；但走查机实测上行会掉到 0.2–0.3MB/s（第 6 轮 34.4MB 用 32–55s，但 90KB/s 采样也出现过）：42MB @ 200KB/s = 210s > 180s → 第一次必然 timeout → 退避 1s 重新签发**从 0 重传** → 再 210s 再 timeout → 3 次共 10 分钟全废 → 回退分片重传。且正常 14MB 上传若前端稍有停顿（后台标签页节流）也会被总超时误杀。同时 `DIRECT_UPLOAD_LIMIT=45MiB` 比平台 50MiB 单对象上限保守了 5MiB，把 44.1kHz/24bit 立体声 180s WAV（47.6MB）这类高解析无损文件白白挡在直传外 | `api.js:176`（`xhr.timeout = 180000`）、`api.js:85`（`DIRECT_UPLOAD_LIMIT = 45MiB`）、`round-6-result.md` §5 带宽记录、需求 §7（>45MB 音频仍分片） | ① `xhrPut` 改为**停滞超时**：去掉固定总超时（`xhr.timeout = 0` 或按大小给一个足够大的兜底 `max(180s, size/80KB/s + 120s)`），用 `upload.onprogress` 维护看门狗——连续 **45s 没有任何进度**才 abort（`code:'TIMEOUT'`，走既有重试逻辑），只要还在持续上传就不超时；上传完成后正常 resolve。② `DIRECT_UPLOAD_LIMIT` 提到 **49MiB**（平台 50MiB 上限内留 1MiB 余量；同步更新 `verify:ux` 边界用例：49MiB 可直传、49MiB+1 走分片、46MB 用例改按新阈值预期）。③ 验收：`verify:ux` 存根模拟「持续有进度、总耗时 200s（假时钟）」→ 不超时成功；「进度停在 44% 后 45s（假时钟）无进度」→ abort 并进入手写重试（签发第 2 次、进度停在 44% 不归零）；真实浏览器本地/线上慢速限流（或 CDP Network.emulateNetworkConditions 限速）上传 14MB 正常完成；49MiB 级 WAV 走 direct-single |

### P2 —— 细节遗漏与剩余限制

| 编号 | 问题 | 证据 | 期望 |
| --- | --- | --- | --- |
| R7-03 | **封面上传无重试**。`tryDirectVideoUpload` 里封面 `xhrPut(info.cover.uploadUrl, coverBlob, null)` 只有一次机会，网络一抖就直接 `console.warn` 跳过封面——成片有直链但作品库卡片永远没有 `poster`（弱网下用户会以为截图失败）；且封面 URL 仍在 900s TTL 内，重试不需要重新签发成片凭证 | `api.js:212-224` | 封面 PUT 复用同一个 cover URL 做有界重试（`NETWORK_ERROR`/`TIMEOUT`/5xx 最多 2 次，退避 500ms/1000ms；不重发成片 PUT、不重新签发）；仍失败才跳过封面。`verify:ux` 补：封面第 1 次网络错误第 2 次成功 → `result` 带 `coverUploadId`；封面 403 不重试且跳过；成片 PUT 只发生 1 次 |
| R7-04 | **已知限制最后一条：>49MiB 无损音频本体仍走分片慢路径**（如 48kHz/24bit 立体声 180s WAV ≈51.8MB、32bit float ≈69MB）：分片上传后 `audioParts` 试听/节拍分析/离线混音都要经 `/api/audio` 128KB 代理逐片拼回（6 并发），78MB 级要数分钟，体验与直链差距最大。需求 §7 把「>~270s 曲目」也写成限制，但 `MARBLE_LIMITS.maxDurationMs = 180000`（30–180s 支持域，编辑器守卫拦截），>180s 曲目根本进不了导出，该条不成立应删除 | 需求 §7（v3.11 第一条）；`marbleLimits.js:29`；`mediaSource.js:8-9`（PROXY_CHUNK 128KB / 并发 6）；`songs.ts` 扩展名白名单已含 `wav` | 前端新增 `web/src/audioRepack.js`（仅当文件 > `DIRECT_UPLOAD_LIMIT` 且为 `.wav` 时触发）：`decodeAudioData` 解码 → 按原采样率/声道重编码为 **16-bit PCM WAV**（纯 JS 写 RIFF 头 + 交错 Int16，保持原时长与声道；体积约为 24/32bit 的 1/2–1/3，48k/24bit 180s 51.8MB → ≈34.6MB ≤45MiB）→ 以新 Blob（`.wav`）走直传单文件。UI 明示「无损大文件已转为 16-bit WAV 直传（34.6MB）」；重打包后仍 >49MiB（如 96kHz 以上）或解码失败/非 WAV → 原样走分片并提示「大文件改用分片上传」。验收：单测 `encodeWav16`（头字段/时长/采样率/声道/字节数、往返 decode 后可播放）；本地造一个 48kHz/24bit 立体声 180s WAV（≈51.8MB，可脚本生成）从上传页导入 → 重打包后 ≤45MiB → 本地上传走直传（或线上 `direct-single`）、试听 0s 直链、节拍分析正常、导出成片字节正常；`verify:ux` 覆盖触发条件（仅 >49MiB 且 .wav）、失败回退分片、文案 |
| R7-05 | **幂等 GET/PUT 遇平台瞬时 5xx/断网无重试**。第 6 轮 180s 第 2 轮实测 `PUT /api/videos/:id`（编排台配置自动保存）504 ×1：`request()` 只在 `api.js:44-70` 做一次 fetch，任何 502/503/504/`NETWORK_ERROR` 直接冒泡到页面弹 toast；自动保存失败静默丢一次配置，用户手动操作可能看到红色错误。GET 列表/详情、PUT 更新都是幂等请求，重试一次成本极低 | `api.js:40-75`（`request()` 无重试）；`round-6-result.md` §5 第 3 条 | `request()` 对**幂等方法**（GET / PUT / DELETE）遇 `NETWORK_ERROR` 或 HTTP 502/503/504 自动重试 1 次（延迟 600ms），仍失败再抛；POST 不自动重试（避免重复创建，直传登记走 R7-01 专门逻辑）。`verify:ux` 补：GET 504→重试成功；PUT 503→重试 1 次成功且只发 2 次；POST 504 不重试；ABORTED/4xx 不重试；重试仍失败按原错误抛且 `friendlyError` 正常 |

### 不处理的项（记录在案）

- `uploads` 惰性清扫没有独立定时任务：属上轮已接受设计（下次 `upload-url` 签发时清），长期零上传时残留不影响功能。
- 平台侧 `/api/tts` 504：平台函数瞬时超时，语音层已按设计静默降级，不在 music-reel 仓库修。

## 三、修复范围与交付要求

1. **只改 music-reel 当前项目**（平台仓库不动）；`verify:isolation` 原「重复登记 409」用例按 R7-01 幂等语义更新，其余 R5/R6 用例不得回退。
2. **文档回写（强制）**：`docs/requirements-marbleFrost.md` → v3.12（变更摘要、§7 已知限制更新：删除「>~270s 曲目」、改写 >49MiB 无损音频的客户端 16-bit 重打包策略与仍走分片的条件、登记重试/幂等、停滞超时、49MiB 直传阈值、幂等请求重试、变更时间线）；`docs/plan-marbleFrost.md` → v1.21；`README.md` 同步；`Composer.vue`/`Editor.vue` 可见文案同步（重打包提示、保存重试提示）。
3. **测试**：`verify:ux`（R7-01/02/03/04/05 用例）、`verify:isolation`（R7-01 幂等用例）、`verify:all` 全绿、`bunx --bun vite build`；新增 `encodeWav16` 单测与本地 51.8MB WAV 重打包验证（测试产物不入库）。
4. **提交、推送、上线**：提交信息注明第 7 轮 R7-01~R7-05 与文档回写范围；推 `origin` 与 `github`；`bun --bun adep publish --only functions` + 前端 build 后 `--only frontend`。
5. **线上复验与清理**：上线后重跑 `capture.mjs` / `functional.mjs` / `prod-e2e --case=export`（要求 `errors []`、`direct-single`、悬停秒级）；如条件允许用 49MiB 级 180s 高解析 WAV 在线上做一次重打包直传实测；清理本轮及走查 prod 数据（含本轮 `id_d71be47e5f597a189d1f` 导出作品、`visitor_id IS NOT NULL` 行与对象、`uploads` 行），确认删后零残留；最终指标与遗留项写入 `docs/reviews/round-7-result.md`（随提交推送）后回报。
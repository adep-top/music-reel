# 第 6 轮「直传有界重试 / 存储回收 / 惰性清扫 / 长曲码率自适应」结果（round-6-result）

- 日期：2026-12-21｜需求基线：`docs/requirements-marbleFrost.md` v3.11｜路线图：`docs/plan-marbleFrost.md` v1.20｜评审报告：`docs/reviews/round-6.md`｜证据：`docs/reviews/round-6/shots/`
- 结论：**R6-01~R6-04 全部落地并上线验证通过**——直传 PUT 有界重试（真实线上 `ERR_NETWORK_CHANGED` 触发后重试仍走直传单文件成功登记，未降级分片）；删除作品/歌曲即清理存储对象与 `uploads` 行（线上自检删后零残留）；`upload-url` 前惰性清扫过期凭证（单测 14 项）；180s 长曲自适应码率（1.83Mbps）成片 **33.16MiB**（≤42MiB 目标 / ≤45MiB 上限）走直传单文件，作品库悬停首播 **0.1s**、下载 89.9s、`/api/audio` 0 次。本地 `verify:all` 全绿，线上 `functional` 34/34、`capture` 20 图无错、`prod-e2e --case=export` 与 180s `--case=big` 均 **ok=true errors []**。已知限制收敛为：**仅 >50MiB 的歌曲音频本体（如 180s 无损 WAV）与 >~270s 曲目仍走分片**。
- 走查数据清理：清理前 prod `videos` 34（visitor 25）/ `songs` 25（visitor）/ `uploads` 26；经线上 `DELETE /api/videos/:id`×25 与 `DELETE /api/songs?id=…`×25 全部返回 `{ok:true}`（50/50）删行并触发 R6-02 对象清理；清理后 `uploads=0`、`storage ls --prefix songs|videos` 均「无文件」（仅剩 50 个 `site/*` 前端文件），`videos` 9 / `songs` 12 为历史 `visitor_id IS NULL` 站内 `/assets/…` 记录（保留）。本轮遗留 `id_911b095faff8305e0f9b`（分片成片 + 5 parts + 封面）、`id_711a3daa43cf8823f592`（单文件成片 + 封面）、`uploads` 行及其余走查行/对象一并清零。

---

## 1. 上线内容

| 项 | 内容 |
| --- | --- |
| DB | 无 schema 变更（`uploads` 表沿用第 5 轮）；`adep publish` 报「schema 无漂移」 |
| 云函数 | `bun --bun adep publish --only functions`：assets v6 / audio v7 / lyrics v6 / repo v3 / **songs v8** / tts v10 / **videos v8**（`songs`/`videos` 含 R6-02 删除清理与 R6-03 签发前清扫；`_shared/uploads.ts` 同步） |
| 前端 | `bunx --bun vite build` → `site/assets/index-C0Q_KRYc.js`（1,114.75 kB）+ `site/assets/index-DX88EIRi.css`（70.88 kB）；`bun --bun adep publish --only frontend`（静态直通 7 文件 + SPA 回退） |

## 2. 代码与接口变更

- **R6-01 直传 PUT 有界重试（`web/src/api.js`、`Composer.vue`、`Editor.vue`）**：
  - `DIRECT_UPLOAD_MAX_RETRIES = 2`、`DIRECT_RETRY_DELAYS = [1000, 2000]`、`isRetryableDirectError(err)`：`NETWORK_ERROR` / `TIMEOUT` / HTTP 5xx 可重试；4xx 确定性拒绝与 `ABORTED` / `DIRECT_UPLOAD_UNAVAILABLE` 不重试。
  - `directPutWithRetry(issue, blob, onProgress)`：每次尝试都重新 `issue()`（重新 `POST /api/songs/upload-url` 或 `/api/videos/:id/upload-url`，拿新 uploadId + 新签名 URL）；进度 `Math.max` 单调不归零；退避/重试中回报 `info.retry = { attempt, max }`。
  - 文案：`Composer.vue` `uploadLabel` = `上传中 44% · 网络波动重试 1/2` / 回退后 `改用分片上传 1/n（x%）`；`Editor.vue` `exportBtnText` = `上传成片 44% · 网络波动重试 1/2` / `改用分片上传 1/n` / `上传成片 i/n`。
  - `announceFallback(size, onProgress)`：>3MB 直传失败回退分片前先发 `{ phase:'chunks', fallback:true, pct:0, total }`，UI 显示「改用分片上传 1/n」不静默跳变；`ABORTED` 原样抛出（不重试、不回退）；封面 PUT 失败仍只 warn 跳过。
- **R6-02 删除作品/歌曲清理存储对象（`functions/_shared/uploads.ts`、`songs.ts`、`videos.ts`）**：
  - 新增 `storagePathOfUrl(url)`（从 `/files/<encoded>` 解析，站内 `/assets/...`、`site/` 返回 null）、`removeStoragePaths(ctx, paths)`（allowlist `songs|videos|assets`，拒 `site/`、`..`、前导 `/`；单对象失败仅 warn）、`findUploads(ctx,{videoId,paths})`、`deleteUploadRows(ctx, rows)`。
  - `DELETE /api/videos/:id`：删行后 best-effort 清理 `result_url`、`cover_url`、`result_parts_json.urls`、规范路径 `videos/<id>.webm|.mp4|-cover.jpg`、`storage.list('videos/<id>')` 前缀发现的残留分片（严格匹配 `videos/<id>.` / `videos/<id>-cover.`，相邻 id 不误删）以及关联 `uploads` 行（`video_id=id` 或路径匹配）与其对象；单对象失败不阻断响应。
  - `DELETE /api/songs`：清理 `audio_url`、`parts_json.urls` 对象，按路径匹配关联 `uploads` 行并删行/删对象；站内 `/assets/...` 引用不触碰。
- **R6-03 `uploads` 惰性清扫（`uploads.ts` + 两处 `upload-url`）**：
  - `sweepUploads(ctx)`：`created_at < now-24h AND used_at IS NULL` → 先 `removeStoragePaths([path])` 再删行（对象不存在/失败忽略仍删行）；`used_at < now-7d` → 只删行不删对象（记录仍可能引用）；每次最多 20 行；任何异常吞掉，不阻塞签发。
  - `POST /api/songs/upload-url`、`POST /api/videos/:id/upload-url` 在签发与写 `uploads` 之前 `await sweepUploads(ctx)`。
- **R6-04 长曲码率自适应（`web/src/render/exporter.js`）**：
  - `EXPORT_TARGET_BYTES = 42*1024*1024`、`EXPORT_AUDIO_BPS = 128_000`、`EXPORT_MIN_VIDEO_BPS = 1_500_000`、`EXPORT_MAX_VIDEO_BPS = 6_000_000`；`pickVideoBitrate(durationSec) = clamp(1.5M, 6M, floor(42MiB*8/dur - 128k))`：30s→6,000,000；60s→5,744,025；180s→1,829,341（≈1.83Mbps）；≥282s→1,500,000。
  - 导出开始 `console.info('[export] 视频码率 …kbps（时长 …s，音频 128kbps，预计成片 ≈…MB，目标 ≤42MiB）')`；保持 1080×1920 / VP9 / Opus / 念白 / 混音 / 音画同步不变；180s 抽帧清晰（见下）故未降 720×1280。
- **测试与脚本**：`verify-isolation.mjs`（`makeDb` 改为不可变查询 + 支持 `in/not in/</<=/>/>=/!=/like` 与 `orderBy(col,dir)`；§7 删除清理 19 项、§8 惰性清扫 14 项）；`verify-ux.mjs`（XHR 存根支持 `abort/timeout`；§6.5 重试 22 项、§6.6 码率 9 项）；`verify-long.mjs`（捕获 `[export]` 码率日志、断言 180s 产物 ≤45MiB 且 1829kbps）；`prod-e2e.mjs`（禁止导出出现「改用分片上传」/分片阶段；>120s 成片 ≤45MiB；`--title=`；试听起播轮询 12s；上传/下载预算带宽感知：`max(45s, size/500KB/s)`、Range 采样×0.8 下限 110KB/s）。

## 3. 逐项验收

| 需求 | 实现 | 验证 |
| --- | --- | --- |
| R6-01 重试（网络/TIMEOUT/5xx ≤2 次，退避 1s/2s，每次重签）；4xx 不重试直接回退；ABORTED 不重试不回退；进度不归零 + 文案；回退提示 | `api.js` `directPutWithRetry` / `isRetryableDirectError` / `announceFallback`；`Composer.vue` / `Editor.vue` 文案 | `verify:ux` §6.5 22 项：网络错误后重试成功（签发 2 次 / 登记 1 次 / 新 uploadId / 退避≈1s / 进度停在 44% 不归零 / retry={attempt:1,max:2}）、TIMEOUT 重试、503 重试、403 不重试（PUT 1 次即回退单次）、连续 3 次网络错误（退避 ≈3s）回退 4 片并发布 `fallback:true` 事件、ABORTED 不重试不回退、成片重试成功 + 封面 403 跳过；线上实战：180s 第 2 轮 `ERR_NETWORK_CHANGED` 触发「上传成片 x% · 网络波动重试 i/n」并重试成功直传登记 |
| R6-02 删除清理（单文件/封面/全部分片/关联 uploads 行；站内不可删；单对象失败不阻断） | `uploads.ts` `storagePathOfUrl/removeStoragePaths/findUploads/deleteUploadRows`；`songs.ts`/`videos.ts` DELETE | `verify:isolation` §7 19 项：直传成片+封面+list 前缀残留分片全清、相邻 id 不误删、uploads 行删除、旧分片成片全清、`/assets/...` 只删行不删对象、remove 抛错仍 ok、B 删 A 404 且对象保留、直传/分片歌曲清理、歌曲对象失败不阻断；线上自检：PUT 成片+封面 → DELETE → uploads 0 行、storage 无 `videos/<id>*` |
| R6-03 惰性清扫（>24h 未消费 remove+删行；>7d 已消费只删行；≤20 行/次；异常吞掉） | `uploads.ts` `sweepUploads`；两处 `upload-url` 调用 | `verify:isolation` §8 14 项：对象存在/不存在均删行且 remove 被调、未过期保留、已消费 8 天删行保留对象、已消费 2 天保留、视频 upload-url 触发清扫、25 条一次只剩 5 条（20 上限）、再次签发清完剩余、新签发凭证保留、remove 全失败仍签发行删、uploads 查询抛错仍正常签发 |
| R6-04 码率自适应（≤42MiB；30s 不回归；180s≈1.8Mbps；console.info；1080×1920 保持） | `exporter.js` `pickVideoBitrate` + 日志 | `verify:ux` §6.6 9 项（30s 6M / 60s 5,744,025 / 180s 1,829,341 / 600s 1.5M 触底 / 单调 / 预计 ≤42MiB / 非法回落 30s）；`verify:export` 30s 31.9s / 14,043,534 字节（持平）；本地 `verify:long:real` 180s 35.1MiB / 码率日志 1829kbps；线上 180s 成片 34,768,347 字节（33.16MiB）1080×1920 VP9、抽帧清晰 |

## 4. 验证结果（最终代码）

- **本地**：
  - `bun run verify:all` 全绿（EXIT=0）：verify:ai 42 / verify:isolation **128** / verify:ux **100** / tts 14 / voice 12 / marble 13+16+3+8 / rhythm 5/9；build `index-C0Q_KRYc.js`（1,114.75 kB）+ `index-DX88EIRi.css`（70.88 kB）；浏览器抽帧通过；`verify:export` 31.9s（14,043,534 字节，errors none）；`verify:export2` 31.2s / 30.6s（frames=739/739 pts=739/739 backwards=0 dups=0 injected=0）。
  - `verify:long:real` 180s：导出 197.6s（≤270s），产物 35.1MiB（≤45MiB），码率日志 `1829kbps`；布局 37.9ms、物理 100.1ms/150 命中、抽帧 8.26ms/帧、真实 m4a 解码 338.8ms。
  - 本地 `functional.mjs` 34/34 PASS errors []；`capture.mjs` 20 张，overflow [] / errors [] / transient []。
- **线上 `https://music-reel.adep.top`**：
  - `functional.mjs` **34/34 PASS** errors []；`capture.mjs` 20 张，overflow [] / errors [] / transient []。
  - `prod-e2e --case=export` **ok=true errors []**（`prod6fix-e2e-export-report.json`）：导出 **44.8s** = 渲染 31.0s + 直传 **13.8s**；成片 13,913,623 字节（13.27MiB，webm/vp9/1080×1920/opus/29.95s）；`uploadMode=direct-single`、`resultParts=null`；作品库 `audioReqsOnOpen=0`；`<video src>` adep.top 直链；悬停首播就绪 **1.4s**；下载 **40.6s**（ffprobe/字节一致）；`/api/audio` 0 次。
  - `prod-e2e --case=big --file=public/assets/audio/long-180s.m4a --title="长曲直传实测 180s"` **ok=true errors []**（`prod6fix-e2e-big-report.json`）：
    - 上传 **8.4s**（2.86MB m4a，`direct-single`、`audioParts=null`）；试听直链就绪 **0s**；节拍「节拍已对齐 · 312 拍」；
    - 导出 **216.2s** = 渲染 184.2s + 直传 **32.0s**；成片 **34,768,347 字节（33.16MiB）**，179.94s，1080×1920 vp9/opus，`uploadMode=direct-single`、`resultParts=null`；
    - 作品库 `audioReqsOnOpen=0`；悬停首播就绪 **0.1s**；下载 **89.9s**（字节一致）；`/api/audio` 0 次；
    - 抽帧：`r6-long180-frame-30s.png` / `r6-long180-frame-120s.png`（540px 宽）字牌/弹珠/雪花清晰，1.83Mbps 1080p 达标，未降分辨率。
  - `prod-e2e --case=big --file=output/review-r3/big-60s.wav`（10.09MB / 60s WAV）**ok=true errors []**（`prod6fix60-e2e-big-report.json`）：上传 **14.8s**（10,579,982 字节 WAV，进度「上传中 83% → … → 99%」，`uploadMode=direct-single`、`partsCount=0`，歌曲 `id_7a2d0f8d25446fe2fdbb`、`audioUrl=https://adep.top/.../files/songs%2Fup_212cde65f2b6fd1415df35f2.wav`）；试听直链就绪 **0s**（轮询 3 次、currentTime 0.23、duration 60、readyState 4）；导出 **90.6s** = 渲染 61.6s + 直传单文件 **29.0s**；成片 **27,630,186 字节（26.35MiB，webm/vp9/1080×1920/opus/59.90s）**，`uploadMode=direct-single`、`resultParts=null`（视频 `id_631c0bbb9b294ca01b16`）；作品库打开 `audioReqsOnOpen=0`，悬停首播就绪 **0.7s**（`/api/audio` 0 次），下载 **75.6s**（字节一致；512KB Range 采样 140.7KB/s、预算 245.4s）。
  - 第 2 轮 180s 过程记录（`prod6fix-big-run2-report.json`）：`ERR_NETWORK_CHANGED` ×2 → 触发 R6-01 重试并成功直传单文件（34,508,300 字节，`direct-single`）；该轮 ok=false 因平台侧 `/api/tts` 504 ×3 + `PUT /api/videos/:id` 504 ×1、旧固定 45s 上传门槛（34.4MB 需 ~53s）与弱网下载 10min 超时；预算改为带宽感知后第 3 轮全绿。
  - 删除清理在线自检：访客 `r6-fncheck-<ts>` 直传 2048B 成片 + 256B 封面 → `POST /result` → `DELETE /api/videos/:id` = `{ok:true}` → `uploads` 该访客 0 行、storage 无 `videos/<id>*` 残留。
- **新旧对比**：

| 指标 | 第 4 轮 | 第 5 轮 | 第 6 轮 |
| --- | --- | --- | --- |
| 14MB 成片导出上传 | 5 片 14.3s | 13.4–15.1s | **13.8s**（单次 PUT，带宽封顶） |
| 14MB 成片作品库悬停首播就绪 | 82.9s 组装 | 0.7–3.3s | **1.4s** |
| 14MB 成片下载（未预组装） | 82.9s | 35–42s | **40.6s** |
| 10MB 歌曲上传 / 试听就绪 | 4 片 14.6s / 拼 Blob | 13.9–16.3s / 0s | 14.8s（direct-single）/ 0s |
| 180s 长曲成片 | 固定 6Mbps ≈78MB → 分片 | 同左 | 自适应 1.83Mbps → **33.16MiB 直传单文件**（上传 32.0s / 悬停 0.1s / 下载 89.9s） |
| 存储清理 | 无 | 无（25 行 uploads 残留手清） | 删除即清行+对象；签发前惰性清扫过期凭证 |

## 5. 过程记录与说明

1. **180s 试听起播**：首轮 180s 线上实测 `song-listen` 固定 2.6s 采样得到 `currentTime=0`（`paused=false`、`readyState=4`、状态「正在播放」）——长曲 m4a 弱网下 `play()` 后缓冲起播需 ~3s；把 `prod-e2e` 试听断言改为轮询最多 12s（记录采样数），之后 1 次采样（0.11s）/ 3 次采样（0.23s）即起播。
2. **带宽感知门槛**：34.4MB 长曲成片直传在 0.65MB/s 上行下需 ~53s（首轮 35.2s 达标、第 2 轮 54.7s 超旧 45s 阈值）；下载 34.4MB 在 90KB/s 采样下需 ~6min（第 2 轮 10min 超时是走查网络骤降 + 下载链路中断，非应用回退）。`prod-e2e` 上传预算改为 `max(45s, ceil(size/500KB/s))`（14MB→45s、34.4MB→70s），下载预算改为 `size / max(110KB/s, 采样 bps×0.8)`（34.4MB@90.7KB/s→316s），仍保留 45s / 秒级悬停等硬断言。
3. **平台侧 504**：第 2 轮出现 `/api/tts?ch=` 504 ×3（语音层按设计静默降级）与 `PUT /api/videos/:id` 504 ×1（编排台自动保存配置），属平台函数瞬时超时；第 3 轮与 60s 轮未复现。
4. **`verify:isolation` mock DB 修正**：原 `makeDb().table()` 在多次 `where()` 时累积过滤条件（真实 adep 每次返回独立查询），改为每次 `where/orderBy/limit` 创建不可变查询后，sweep/delete 多步查询行为与线上一致。
5. **平台并存部署**：本轮仅改 music-reel 仓库，未动平台仓库；`adep publish --only functions` 幂等（第二次报 no changes），线上以现役平台行为为准（CORS/直传全程生效）。

## 6. 结论与遗留

- 第 6 轮目标全部达成：R6-01~R6-04 均已落地、单测覆盖并通过，本地 `verify:all` 全绿，线上 `functional 34/34`、`capture 20 图无错`、`prod-e2e --case=export` 与 180s `--case=big` 均 **ok=true errors []**。
- 已知限制（已写入 README v3.11 与需求 §7）：仅 >50MiB 的歌曲音频本体（如 180s 无损 WAV ≈78MB）与 >~270s 曲目仍走分片 + `/api/audio` 代理；`uploads` 清扫为惰性（无独立定时任务），长期无人上传时残留会等到下次 `upload-url` 签发才清；走查机带宽决定上传/下载绝对耗时。

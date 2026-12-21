# 第 7 轮「登记重试/幂等恢复 / 停滞看门狗 / 封面重试 / 无损 WAV 重打包 / 幂等请求重试」结果（round-7-result）

- 日期：2026-12-21｜需求基线：`docs/requirements-marbleFrost.md` v3.12｜路线图：`docs/plan-marbleFrost.md` v1.21｜评审报告：`docs/reviews/round-7.md`｜证据：`docs/reviews/round-7/shots/`（`prod7-e2e-export-report.json`、`prod7wav-wav-repack-report.json` 等）
- 结论：**R7-01~R7-05 全部落地并上线验证通过**——直传登记有界重试 + 409 回读恢复 + 服务端幂等（`already:true` 不插行/不覆盖/不写 parts）；`xhrPut` 去固定 180s 总超时改 45s 进度看门狗，直传阈值 45→49MiB；封面 PUT 同 URL 有界重试；**51.8MB 24bit/48kHz 立体声 180s 无损 WAV 在浏览器端重打包为 16-bit（34.5MB）→ 线上直传单文件**（不再分片），试听 0.6s、成片 ≤45MiB 走直传单文件、悬停秒播、`/api/audio` 0 次；GET/PUT/DELETE 遇网络错误/502/503/504 自动重试 1 次（POST 不重试）。本地 `verify:all` 全绿 + build 通过；线上 `functional` 34/34、`capture` 20 图无错、`prod-e2e --case=export` 与 51.8MB WAV 端到端均 ok=true errors []。

---

## 1. 上线内容

| 项 | 内容 |
| --- | --- |
| DB | 无 schema 变更（`uploads` 表沿用第 5 轮）；`adep publish` 报「schema 无漂移」 |
| 云函数 | `bun --bun adep publish --only functions`：assets v7 / audio v8 / lyrics v7 / repo v4 / **songs v9** / tts v11 / **videos v9**（`songs`/`videos` 含 R7-01 幂等登记返回，`_shared/uploads.ts` 含 `findClaimArtifact` + `claimDirectUpload` 幂等） |
| 前端 | `bunx --bun vite build` → `site/assets/index-CEeHjV0X.js`（1,122.14 kB / gzip 321.65 kB）+ `site/assets/index-ujRpzPQH.css`（70.88 kB）；`bun --bun adep publish --only frontend`（静态直通 7 文件 + SPA 回退） |
| 提交 | `fd28071` `fix(round-7): R7-01~R7-05 …`（origin + github 均已推送） |

## 2. 代码与接口变更

- **R7-01 直传登记有界重试 + 幂等恢复（`web/src/api.js`、`functions/_shared/uploads.ts`、`functions/songs.ts`、`functions/videos.ts`）**：
  - `DIRECT_REGISTER_MAX_RETRIES = 2`、`DIRECT_REGISTER_DELAYS = [1000, 2000]`、`registerWithRetry(send, onProgress)`：PUT 成功后的登记 POST（歌曲 `songs/upload-complete` 无 total 直传分支；成片 `POST /api/videos/:id/result`）遇 `NETWORK_ERROR` / `TIMEOUT` / HTTP 5xx 最多重试 2 次，退避 1s/2s，**只重发同一 uploadId 的登记 POST、不重传文件本体**；重试中回报 `{ phase:'direct', pct:99, saving:true, retry:{attempt,max}, waiting:true }`，`Composer.vue` / `Editor.vue` 按钮显示「保存中… · 网络波动重试 i/2」；4xx 不重试原样抛。
  - 登记返回 409 `UPLOAD_USED`（首次登记实际已落库但响应丢失 / 旧服务端语义）时回读：`recoverSongByUploadId(uploadId)`（`GET /api/songs` 找 `audioUrl` 含 `up_<uploadId>`）/ `recoverVideoByPath(id, path)`（`GET /api/videos/:id` 的 `resultUrl` 含本凭证 path）→ 找到则返回 `{ ok:true, song/video, via:'direct', already:true }`，不重传。
  - 服务端 `claimDirectUpload` 幂等：凭证 `used_at` 已置且 visitor/kind/videoId/path 匹配时，`findClaimArtifact(ctx, row, kind, videoId)` 确认产物已在库（歌曲：同访客 `audio_url` 含 `up_<uploadId>`；成片/封面：该行 `result_url` / `cover_url` 经 `storagePathOfUrl` 等于 `row.path`）→ 返回 `{ ok:true, already:true, url, artifact }`；`upload-complete` 返回 `{ok:true, song, via:'direct', already:true}`、`result` 返回 `{ok:true, video, via:'direct', already:true}`（不重复插入 / 不覆盖 / 不写 parts；cover claim `already` 直接复用 `c.url` 不重复消费）。若凭证已用但产物不存在（上次 mark 后崩溃）→ 允许重新登记（原逻辑继续 `objectExists` + `getUrl`，`already` 不置位）；不同访客仍 403 / 成片 B 重放 A 作品 404。
- **R7-02 停滞看门狗 + 49MiB 直传阈值（`web/src/api.js`）**：
  - `xhrPut`：`xhr.timeout = 0`（去掉固定 180s 总超时）；`DIRECT_STALL_TIMEOUT_MS = 45_000` 进度看门狗：`send()` 后及每次有效 `upload.onprogress` 重置 45s 定时器，超时后 `stalled=true`、reject `TIMEOUT`（`err.code='TIMEOUT'`）并 `xhr.abort()`，`onabort` 在 `stalled` 时忽略；`finish()` 清定时器防重复 settle；TIMEOUT 走 R6-01 既有重试（每次重签新 uploadId，进度不归零）。
  - `DIRECT_UPLOAD_LIMIT = 49 * 1024 * 1024`（45MiB → 49MiB，平台 50MiB 对象上限内留 1MiB 余量）；`Editor.vue` / `api.js` 注释文案同步。
- **R7-03 封面 PUT 有界重试（`web/src/api.js`）**：`COVER_RETRY_DELAYS = [500, 1000]`、`putCoverWithRetry(coverUrl, coverBlob)`：复用同一个 cover URL 对 `NETWORK_ERROR` / `TIMEOUT` / 5xx 最多重试 2 次、退避 500ms/1000ms；4xx 立即 break；仍失败才 warn 返回 false → 跳过封面（result 不带 `coverUploadId`/`coverPath`）；不重发成片 PUT、不重新签发。
- **R7-04 超大无损 WAV 客户端 16-bit 重打包（`web/src/audioRepack.js` 新建、`web/src/api.js`、`Composer.vue`）**：
  - `encodeWav16(channels, sampleRate)`：纯 JS 写 44 字节 RIFF/WAVE/fmt/PCM16 头 + 交错 Int16 小端（负 `s*0x8000`、非负 `s*0x7fff` round）；`shouldRepackWav(file, limit)` = `size > limit && /\.wav$/i`；`probeWavHeader(bytes)` 解析 RIFF `fmt ` 得 format/channels/sampleRate/bits（非 WAV / <44 字节返回 null）；`mbText(bytes)` 返回 `'33.0 MB'`。
  - `repackWav16(file, { decode, maxBytes })`：`defaultDecode` 用 `probeWavHeader(file.slice(0,4096))` 取**原采样率**（8000–96000 用原值，否则 44100）构造 `OfflineAudioContext(1, 1, rate)` 再 `decodeAudioData`（避免浏览器把 48kHz 重采样到 44.1kHz、体积偏小 8%）；预计 `44 + frames*ch*2 > maxBytes` → `{ok:false, tooBig:true, size}` 不编码；否则 `encodeWav16` → `Blob audio/wav`（保持原时长/声道/采样率）。
  - `prepareLargeWavUpload(file, onProgress, {limit, repack})`：不满足 `shouldRepackWav` 原样返回；否则先回报 `{phase:'repack', pct:0}`；成功且 ≤limit → 新 `File`，`repack:{fromSize,toSize,toMB,sampleRate,channels}`，`notice: '无损大文件已转为 16-bit WAV 直传（xx MB）'`；`tooBig` / 解码失败 → `notice:'大文件改用分片上传'` 原样分片。
  - `api.songs.uploadFile`：>49MiB 的 `.wav` 先重打包再 `tryDirectSongUpload`（直传失败回退分片仍保留 `repack` 提示；重打包提示随 onProgress 事件透传）；`Composer.vue`：`uploadRepacking`（「转换中…」/ 状态「正在把无损大文件转为 16-bit WAV…」）、`uploadSaving`、`uploadNotice`（hint 下方提示「无损大文件已转为 16-bit WAV 直传（xx MB）」或「大文件改用分片上传」），`uploadLabel`：转换中… > 保存中…[· 网络波动重试 i/max] > 改用分片上传 i/n（x%） > 上传中 x%[· 重试]。
- **R7-05 幂等请求重试（`web/src/api.js`）**：`request()` 拆 `requestOnce`（`AbortError` 归一 `code='ABORTED'`）；`REQUEST_RETRY_DELAY_MS = 600`、`isRetryableRequestMethod(method)`（GET/PUT/DELETE）、`isRetryableRequestError(err)`（`NETWORK_ERROR` 或 status/code 502/503/504）；幂等方法遇可重试错误自动重试 1 次，仍失败抛原错；POST 不重试；4xx 不重试。
- **测试与脚本**：`scripts/verify/verify-isolation.mjs`（§6.5/§6.8「重复登记 409」改为幂等成功 `already:true` 且记录数不增；新增 §9「直传登记幂等与崩溃恢复（R7-01）」4 组 14 项）；`scripts/verify/verify-ux.mjs`（§6.7 R7-01 登记重试/409 回读；§6.8 R7-02 假时钟 + 定时 XHR 存根：持续 200s 进度不超时、停滞 44% 45s 看门狗 abort 重签重试进度不归零、49MiB 边界、>49MiB .wav 重打包不可用回退；§6.9 R7-03 封面重试；§6.10 R7-04 重打包单测 + uploadFile 集成；§6.11 R7-05 幂等请求重试）；新增 `scripts/review/wav-repack-e2e.mjs`（>49MiB 无损 WAV 端到端）。

## 3. 逐项验收

| 需求 | 实现 | 验证 |
| --- | --- | --- |
| R7-01 登记重试（NETWORK_ERROR/TIMEOUT/5xx ≤2 次退避 1s/2s，只重发同一 uploadId 登记 POST，不重传文件；UI「保存中… · 网络波动重试 i/2」）；409 回读恢复；服务端幂等（产物在库 → already:true 不插/不覆盖/不写 parts；产物不存在允许重登记；不同访客 403） | `api.js` `registerWithRetry` / `recoverSongByUploadId` / `recoverVideoByPath`；`Composer.vue` / `Editor.vue` 文案；`uploads.ts` `findClaimArtifact` + `claimDirectUpload`；`songs.ts` / `videos.ts` | `verify:isolation` 143 项：§6.5/§6.8 重复登记幂等成功 already:true、记录数不增、parts null、used_at 不变、B 用已消费凭证 403、成片含 coverUploadId 重放幂等；§9 14 项：歌曲重放不覆盖/计数不变/B 403；凭证已用但歌曲产物不存在 → 重新登记插入新行；成片重放保留 resultUrl/coverUrl/parts null/status exported；B 重放 A 作品 404；成片凭证已用但 result_url 非本凭证 path → 重新登记清旧 parts 覆盖。`verify:ux` §6.7 7 项：登记第 1 次 `NETWORK_ERROR` 第 2 次成功仍直传（PUT 1 次、不落分片、只登记 1 次成功、retry 文案、进度不归零）；登记第 1 次 `UPLOAD_USED` 回读成功不重传文件；成片登记重试 / 409 回读 |
| R7-02 停滞看门狗 45s（持续进度不超时；停滞 abort 走重试、进度不归零）；49MiB 阈值 | `api.js` `xhrPut`（`xhr.timeout=0`、`armStall`/`clearStall`、`DIRECT_STALL_TIMEOUT_MS=45000`）、`DIRECT_UPLOAD_LIMIT=49MiB` | `verify:ux` §6.8 12 项（假时钟）：持续有进度虚拟总耗时 200s（每 5s 一次 progress、200001ms finish）不超时、仅 1 次签发/1 次 PUT、无 retry/fallback；进度停在 44% 后 45s 看门狗 abort → 重新签发（2 次签发/2 次 PUT 新 URL）→ 退避 1s → 第二次成功，虚拟耗时 149000ms，进度单调不归零（44 重复），`retry={attempt:1,max:2}`+`waiting:true`+pct 44，最终 100%；49MiB 整走直传；>49MiB 非 .wav 直接 17 片 |
| R7-03 封面 PUT 同 URL 有界重试（≤2 次、500/1000ms；不重发成片 PUT、不重签；4xx 不重试；仍失败才跳过） | `api.js` `putCoverWithRetry` / `COVER_RETRY_DELAYS` | `verify:ux` §6.9 8 项：封面第 1 次网络错、第 2 次成功 → result 带 `coverUploadId`/`coverPath`、成片 PUT 1 次、签发 1 次、封面 2 次同 URL、耗时 ≥450ms；封面 403 只 1 次不重试、跳过封面但成片照常登记 |
| R7-04 >49MiB `.wav` 客户端 16-bit 重打包 → 直传单文件；UI 提示；重打包后仍超限/失败/非 WAV → 原样分片提示「大文件改用分片上传」；`encodeWav16` 单测 | `web/src/audioRepack.js`、`api.js` `prepareLargeWavUpload` + `uploadFile`、`Composer.vue` | `verify:ux` §6.10 36 项：`encodeWav16` 头/样本/单声道、`mbText`、`probeWavHeader`（44100/2ch/16bit、单声道 48000、非 WAV null）、`shouldRepackWav` 各边界、`repackWav16`（ok/tooBig/解码抛错）、`prepareLargeWavUpload` 各分支（≤limit/非 wav 不调用、成功 notice、tooBig、failed）、`uploadFile` 集成（49MiB+1 文件头写入 48000 WAV → `ctxRates[0]===48000`、PUT 4044 字节、mime audio/wav、repack 提示、未回退）。本地 51.8MB 24bit 180s WAV 端到端见 §4；线上见 §4 |
| R7-05 `request()` GET/PUT/DELETE 遇 NETWORK_ERROR/502/503/504 重试 1 次（600ms），POST 不重试 | `api.js` `request` / `requestOnce` / `isRetryableRequestMethod` / `isRetryableRequestError` | `verify:ux` §6.11 12 项：GET 504 → 重试成功（2 次、≥550ms）；PUT 503 → 重试 1 次同 body；DELETE 502 → 重试；POST 504 不重试（friendlyError「服务暂时不可用，请稍后重试」）；POST 网络错不重试；GET 连续网络错重试 1 次后抛 NETWORK_ERROR（friendlyError「网络开小差了，请检查网络后重试」）；GET 404 不重试；AbortError → ABORTED 不重试（friendlyError「请求超时了，请检查网络后重试」） |

## 4. 验证结果（最终代码）

- **本地**：
  - `bun run verify:all -- --no-browser` 全绿（EXIT=0）：verify:ai 42 / verify:isolation **143** / verify:ux **185** / tts 14 / voice 12 / marble 13+16+3+8 / rhythm 5/9；`bunx --bun vite build` 通过（`index-CEeHjV0X.js` 1,122.14 kB + `index-ujRpzPQH.css` 70.88 kB）。
  - `verify:export`：30s 成片 **32.5s / 14,057,642 字节（13.41MiB）**，errors none（第 6 轮 31.9s / 14,043,534 字节持平）；`verify:export2`：31.6s / 31.5s（各 13.5MB，frames=733 pts=733 backwards=0 dups=0 injected=0）。
  - 本地 51.8MB 24bit/48kHz 立体声 180s WAV（`ffmpeg -i public/assets/audio/long-180s.m4a -c:a pcm_s24le -ar 48000 -ac 2` → 51,806,670 字节 / 49.41MiB / 179.88s；`wav-repack-e2e.mjs`，`output/review-r7/local7-wav-repack-report.json`）：重打包 **34,537,756 字节（32.94MiB）**，「转换中…」→「无损大文件已转为 16-bit WAV 直传（32.9 MB）」；本地 dev 存储模拟不支持直传（`DIRECT_UPLOAD_UNAVAILABLE`）→ 自动回退 11 片分片（「改用分片上传 1/11（0%）…11/11（100%）」）；试听就绪 **0.6s**（179.9s）；节拍 **3.1s**「节拍已对齐 · 312 拍」；导出 **186.0s**（渲染 184.4s + 上传 ≈1.3s）；成片 **34,573,973 字节（32.97MiB）**、179.82s、1080×1920 VP9/Opus；悬停首播 **0.3s**。
- **线上 `https://music-reel.adep.top`**：
  - `functional.mjs` **34/34 PASS** errors []；`capture.mjs` **20 图** overflow [] / errors [] / transient []。
  - `prod-e2e --case=export` **ok=true errors []**（`docs/reviews/round-7/shots/prod7-e2e-export-report.json`）：导出 **47.5s** = 渲染 32.0s + 直传 **15.5s**（「上传成片 0…100%」）→「保存中…」（46.9s）→完成；成片 **14,182,457 字节（13.53MiB）**，29.94s，1080×1920 vp9/opus；`uploadMode=direct-single`、`resultUrl=https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/videos%2Fid_394fe5e915f77fe8db5d.webm`；作品库 `audioReqsOnOpen=0`、`audioReqsAfterHover=0`；`<video src>` 为 adep.top 直链，悬停首播就绪 **0.7s**；下载 `fetch(直链)` **37.9s**（字节一致）。
  - `wav-repack-e2e.mjs` 线上 51.8MB 24bit WAV（`docs/reviews/round-7/shots/prod7wav-wav-repack-report.json`）：**ok=true errors []**：上传 **32.3s**（「转换中…」0.2s 起 →「上传中 2%…99%」→「无损大文件已转为 16-bit WAV 直传（32.9 MB）」，歌曲 `id_169913b040974562aeac`，`audioUrl=https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/songs%2Fup_ef71d0473301e89f21382ce0.wav`，`partsCount=0`、`uploadMode=direct-single`，无「改用分片上传」）；试听直链就绪 **0.6s**（`srcKind=https`、duration 179.9s）；节拍「节拍已对齐 · 312 拍」耗时 **182.2s**（32.9MB WAV 节拍分析需整段经直链 fetch 解码，弱网下行 ≈0.18MB/s 决定）；导出 **327.2s**（渲染 294.1s + 直传 **32.7s**「上传成片 0…100%」+ 保存 0.4s）；成片 **34,509,502 字节（32.91MiB）**，179.85s，1080×1920 VP9/Opus，`uploadMode=direct-single`、`resultUrl=https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/videos%2Fid_557ecf0f582cd6b4fb42.webm`、`partsCount=0`；作品库悬停首播 **0.1s**；全程 `/api/audio` 0 次；端到端总耗时 551.5s

- **新旧对比**：

| 指标 | 第 4 轮 | 第 5 轮 | 第 6 轮 | 第 7 轮 |
| --- | --- | --- | --- | --- |
| 14MB 成片导出上传 | 5 片 14.3s | 13.4–15.1s | 13.8s | **15.5s**（单次直传 PUT，带宽封顶；登记「保存中…」≈0.5s） |
| 14MB 成片作品库悬停首播就绪 | 82.9s 组装 | 0.7–3.3s | 1.4s | **0.7s** |
| 14MB 成片下载（未预组装） | 82.9s | 35–42s | 40.6s | **37.9s** |
| 10MB 歌曲上传 / 试听就绪 | 4 片 14.6s / 拼 Blob | 13.9–16.3s / 0s | 14.8s（direct-single）/ 0s | 未重跑 10MB（R7-05 不影响直传上传）；51.8MB 无损 WAV 重打包 32.9MB 直传 **32.3s** / 试听 **0.6s** |
| 180s 长曲成片 | 固定 6Mbps ≈78MB → 分片 | 同左 | 1.83Mbps 33.16MiB 直传单文件 | 51.8MB 24bit WAV → 重打包 16-bit 34.5MB 直传单文件 → 成片 **32.91MiB**（1080×1920 VP9） 直传单文件，悬停 **0.1s** |
| 存储清理 | 无 | 无 | 删除即清行+对象；签发前惰性清扫 | 沿用；本轮走查数据删除后零残留（§6） |

## 5. 过程记录与说明

1. **浏览器 `decodeAudioData` 重采样**：首版 `defaultDecode` 用固定 44100Hz 构造 `OfflineAudioContext`，48kHz 源被重采样到 44.1kHz（重打包 30.3MB，少 8%）；改为先用 `probeWavHeader(file.slice(0,4096))` 读原采样率再构造上下文，48kHz 源输出 34,560,044 字节（理论 44 + 8,634,000×4 = 34,536,044；实际帧数随解码器）。

2. **本地 24bit 样本**：最初用纯 sine 生成的 51.8MB WAV 无节拍（「未检测到节拍 · 按歌词均分」）且布局超支持范围，e2e 等不到「节拍已对齐」；改用 `long-180s.m4a` 转码 pcm_s24le/48kHz/2ch 得到 51,806,670 字节（49.41MiB，>49MiB）样本，节拍 312 拍。

3. **本地 dev 存储模拟无直传**：`POST /api/songs/upload-url` 返回 `DIRECT_UPLOAD_UNAVAILABLE` → 重打包后 32.9MB 走 11 片分片（本地回退链路验证通过）；线上直传单文件（`partsCount=0`、`uploadMode=direct-single`）。

4. **线上弱网**：51.8MB 重打包后 32.9MB 上传 32.3s（约 1.0MB/s 上行，符合走查机带宽）；「转换中…」仅 0.2s 可见，随后「上传中 2%…99%」进度连续；无「改用分片上传」文案（直传一次成功）；成片 32.91MiB 直传 32.7s。线上 51.8MB WAV 的节拍分析需整段经直链 fetch 解码，弱网下行下耗时 182.2s（`beatReadySec`），属带宽现象；导出渲染 294.1s 受走查机 CPU/并发影响（本地同曲 184.4s）。

5. **只改 music-reel**：平台仓库未改动；`adep publish --only functions` 幂等（7 函数 deployed，DB 无漂移）。

## 6. prod 走查数据清理

- **清理前快照（线上 prod，第 7 轮全部走查 + 复验完成后）**：`videos` 39（`visitor_id IS NOT NULL` 30）/ `songs` 42（visitor 30）/ `uploads` 16（visitor 16、未消费 0）；`storage ls --prefix videos` 6 对象：本轮遗留 `id_d71be47e5f597a189d1f`（12.0MB + 封面 252KB）、`id_394fe5e915f77fe8db5d`（13.5MB 单文件 + 封面）、`id_557ecf0f582cd6b4fb42`（**32.9MB** 51.8MB 24bit WAV 长曲重打包成片 + 封面）；`--prefix songs` 6 对象：`up_ef71d0473301e89f21382ce0.wav`（32.9MB）+ 5 个 606KB m4a；`site/*` 50 个前端文件。
- **清理动作**：逐一 `DELETE https://music-reel.adep.top/api/videos/<id>`（带 `x-visitor-id`）×**30 全部 `{ok:true}`**、`DELETE /api/songs?id=<id>`×**30 全部 `{ok:true}`**（R6-02 删行 + `storage.remove` 对象 + 关联 `uploads` 行）。任务单提到的 `id_711a3daa43cf8823f592` 在清理前快照中已不存在（无行、无对象）。
- **清理后校验（零残留）**：`videos` **9**（visitor **0**）/ `songs` **12**（visitor **0**）——均为历史 `visitor_id IS NULL` 站内 `/assets/...` 记录（保留）；`uploads` **0**（visitor 0）；`storage ls --prefix videos` 与 `--prefix songs` 均「（无文件）」；`site/*` 前端 50 文件保留。删除清理（含本轮 `id_557ecf0f582cd6b4fb42` 32.9MB 对象与 `up_ef71d0473301e89f21382ce0.wav` 32.9MB 对象）真实生效。

## 7. 结论与遗留

- 第 7 轮目标全部达成：R7-01~R7-05 均已落地、单测覆盖并通过，本地 `verify:all` 全绿 + `vite build` 通过，线上 `functional 34/34`、`capture 20 图无错`、`prod-e2e --case=export` 与 51.8MB 24bit WAV `wav-repack-e2e` 均 **ok=true errors []**。
- 观察（带宽相关，非功能缺陷）：>30MB 级无损 WAV 的节拍分析需整段 fetch 音频（线上 182.2s）；成片 32.9MiB 悬停 0.1s、上传 32.7s。
- 已知限制（已写入 README v3.12 与需求 §7）：仅 >49MiB 且无法 16-bit 重打包的音频（重打包后仍 >49MiB 如 ≥96kHz、解码失败、非 `.wav` 超大音频）或直传连续失败时仍走分片 + `/api/audio` 代理；16-bit 重打包为有损降位（听感无影响，非位精确原件）；登记 3 次都失败且回读不到会保守回退分片重复上传一次（罕见）；`uploads` 清扫仍为惰性；走查机带宽决定上传/下载绝对耗时。

## 8. 收尾：v0.2.0 发版 + 自动化巡检（2026-12-21）

### 8.1 版本与发布说明

- `package.json` 版本 `0.1.0` → **0.2.0**；新增 `CHANGELOG.md`（v0.2.0 / v0.1.0）与 `docs/releases/v0.2.0.md`（第 1–7 轮成果表、验证指标、已知限制 v3.12 口径、巡检说明、发布记录）。
- GitHub `adep-top/music-reel`：tag **`v0.2.0`** + Release **「v0.2.0 · 直传直取与稳定性大版本」**（https://github.com/adep-top/music-reel/releases/tag/v0.2.0；发布记录见 `docs/releases/v0.2.0.md`「发布记录」）。

### 8.2 视觉物料刷新（`scripts/review/refresh-assets.mjs --base=https://music-reel.adep.top`）

- 退出码 0、`errors: []`；报告 `output/assets-refresh/report.json`（不入库）。
- `docs/screenshots/` 6 张均 **1440×900**：`home.png`（顶栏「开源 + Star」+ 顶栏星数）、`composer.png`、`gallery.png`（3 条新草稿 + 示例作品共 4 条）、`editor-marbleFrost-hit.png`（0:04 / 0:30，风格检查器，52 节拍）、`editor-marbleFrost-late.png`（0:06 / 0:30，声音检查器）、`star-hover.png`（整屏含「喜欢就点个 Star ⭐」悬停气泡）。
- `preview.webp`：640×1136 动画 WebP，**87 帧 / 13,149ms / 3,688,268 字节（3.52MiB）**（实时采样 13s，按 `performance.now()` 帧间隔写 `img2webp -d`；首轮固定 100ms 编码导致 73 帧/7.3s 已重录修正；CSS 微调后再次刷新）。
- `docs/social-preview.png`：1280×640（416,972 字节，新编排台截图 + 新文案「弹珠落片 × 单字念白 × 真实刚体物理 × 直传直取」/ v0.2.0）。
- 检查：`repoLink: 1`、`footerOpenSource: true`、`starTipVisible: '1'`（顶栏「开源 + Star」与页脚「源码已开源」仍在）；清理 `mr-assets-mxx6euih`（4 videos / 1 song，`failed: []`）。

### 8.3 自动化巡检

- **本地一条命令**：`bun run patrol:prod`（全量：functional + capture + prod-e2e `--case=export`）/ `bun run patrol:prod:quick`（functional + capture）。入口 `scripts/review/patrol.mjs`；报告写 `output/patrol/<时间戳>/`（不入库）；任一步失败、`errors` 非空、capture `overflow` 非空、prod-e2e `ok !== true` 或非 `direct-single` 即非零退出。
- **清理**：`scripts/review/cleanup.mjs`（`cleanupVisitor` / `cleanupVisitors`）+ `functional.mjs` / `capture.mjs` / `prod-e2e.mjs` 的 `--cleanup` 与独立访客注入；走查结束按访客删除作品/歌曲（含存储对象与 `uploads` 行）。
- **首跑（全量，2026-12-21 09:19:47–09:24:14 UTC，`output/patrol/20261221-091947/patrol-summary.json` 不入库）**：`ok: true`，总耗时 **266.8s**。
  - functional：首跑 **34/34 PASS**（当时 A4b 分支未计入；CI 适配后本地/CI 均为 **35/35**）、`errors: []`、133.7s；清理 8 访客 7 videos / 7 songs。
  - capture：**20 图**、`errors: []`、`overflow: []`、`transient: []`、32.8s；清理 2 访客 2 videos / 2 songs。
  - prod-e2e export：**ok=true**、`errors: []`、97.3s；`exportSec 45.2`（渲染 30.8s + 直传 14.4s，`uploadMode: direct-single`）、`hoverReadySec 0.5`、`downloadSec 35.8`、`sizeMB 13.35`、`audioReqsOnOpen 0`；清理 `v_1747a20aa98393cab2391b5f`（1 video / 1 song）。
  - 清理后 prod：`videos` / `songs` 中 `visitor_id IS NOT NULL` 均 **0**、`uploads` **0**、`storage ls --prefix videos|songs|uploads` 均无文件。
- **GitHub Actions**：`.github/workflows/patrol.yml`（每日 09:17 北京时间 `schedule` + `workflow_dispatch`；ubuntu-latest 安装 bun + `fonts-noto-cjk` + `playwright-core install chromium`；跑 `verify:all -- --no-browser` + 线上 `--quick`；artifact `patrol-report` 保留 14 天；失败时若有 `FEISHU_WEBHOOK` secret 则 POST 飞书，未配置静默跳过）；`scripts/verify/browser.mjs` 的 `findChrome()` 增补 Linux / `~/.cache/ms-playwright` 路径。
- **CI 实战迭代（4 次 `workflow_dispatch`，3 败 1 胜）**：
  - `50771636511`（16m22s，fail）：慢速无头 Linux 暴露 B1 抢跑、C1 吉祥物 rAF 被后台节流、C7 404 未等就绪、E5 弹窗未关完、A 晚到 init `new lF(null)`、D2 tab 点击超时 → commit `c35a38d`：`waitEditorReady()` + 防后台节流启动参数 + workflow 装 `fonts-noto-cjk` + 超时放宽（functional/prod-e2e 20min、capture 15min、job 50min）。
  - `50776663284`（12m37s，fail）：C2 上传结果 3.5s 抢跑、C4 Noto CJK 下「弹珠落片 · 玻璃折射」1–2px 省略号、D2 `.seg 渐变底色` 点击 `waiting for scheduled navigations` 卡死 → commit `cd98388`：剩余点击统一 `noWaitAfter`、C2 等 `.song-card`/去编排 ≤45s、`.tpl-card` 字号 11.5→11px/内边距 8px/间距微调/字距 −0.01em（重新 build + `adep publish --only frontend`）。
  - `50780341161`（17m59s，fail）：D2「声音」tab 稳定性等待被软件渲染 rAF 饿死 30s；平台网关偶发 `/assets/bg/frost-glass.jpg` 502 计入 errors → commit `e3e9ae7`：D2「声音」/「重新分析」改 `dispatchEvent('click')`、静态资源 502/503/504 记 `report.transient`（接口 5xx 仍 errors）、patrol summary 带 `transient`。
  - **`50785268968`（11m10s，✅ success，2026-12-21 10:57:11 → 11:08:21 UTC）**：verify `verify:all -- --no-browser` 43s 通过；线上 `--quick` **611.7s ok=true**——functional **35/35 PASS / 0 FAIL / errors 0 / transient 0**（485.8s；cleanup 8 访客 7 videos/7 songs）、capture **20 图 / errors 0 / overflow 0**（122.9s；cleanup 2 访客 2 videos/2 songs）；artifact `patrol-report` 上传成功；`Notify Feishu on failure` 因未配置 `FEISHU_WEBHOOK` 打印跳过并退出 0。CI 跑后 prod 校验：`videos`/`songs` 中 `visitor_id IS NOT NULL` 均 **0**、`uploads` **0**、`storage ls --prefix videos|songs` 无文件。

### 8.4 文档回写与收尾

- `docs/requirements-marbleFrost.md` → **v3.13**（v3.13 变更摘要、§4.0.3 代码映射、§6.4n 实测、§7 巡检边界、§8 交付物、时间线第 34 轮）；`docs/plan-marbleFrost.md` → **v1.22**（状态行 + P2-10 行）；`README.md`（v0.2.0 亮点、实测指标表、已知限制 v3.12 口径、`patrol:prod` / `patrol:prod:quick` / `refresh-assets.mjs` 验证命令、目录结构）；`AGENTS.md`（必跑验证加巡检命令与物料刷新说明）；`CHANGELOG.md`、`docs/releases/v0.2.0.md`。
- 只改 music-reel；平台仓库未动；云函数未改（仍为第 7 轮发布版本：songs v9 / videos v9 / assets v7 / audio v8 / lyrics v7 / repo v4 / tts v11）；前端仅 `web/src/style.css` 模板卡标题微调（适配 Linux Noto CJK / Windows 雅黑不省略号），已重新 `bunx --bun vite build` + `bun --bun adep publish --only frontend` 上线，其余前端逻辑不变。
- GitHub 发布：tag `v0.2.0` 最终指向含 CI 适配与文档回写的收尾提交，Release「v0.2.0 · 直传直取与稳定性大版本」：https://github.com/adep-top/music-reel/releases/tag/v0.2.0；Actions 巡检工作流首绿 run：https://github.com/adep-top/music-reel/actions/runs/50785268968 。

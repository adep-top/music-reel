# 第 8 轮「节拍预分析 + 入库缓存」结果（round-8-result）

- 日期：2026-12-21｜需求基线：`docs/requirements-marbleFrost.md` v3.14｜路线图：`docs/plan-marbleFrost.md` v1.23｜证据：`docs/reviews/round-8/shots/`（`prod8c-big-e2e-big-report.json` + 截图；`.webm` 大文件按 `.gitignore` 不入库）｜本地实测：`output/review-r8/`（不入库）
- 结论：**R8「上传阶段本地预分析节拍随歌入库，编辑器缓存优先零整段下载」全量落地并上线复验通过**——线上 51.8MB / 24bit / 48kHz / 立体声 / 180s 无损 WAV（重打包 32.9MiB 直传）在**编辑器打开节拍就绪 1.5s、`rhythmSource=cache`、312 拍、`rhythmResolveMs=0`、`mountToRhythmResolvedMs=647ms`、打开+导出全程整段音频字节请求 0 次**，对比第 7 轮弱网整段下载分析 **182.2s → 1.5s（↓99.2%）**；导出 214.2s（渲染 183.9 + 直传 30.3）成片 32.67MiB `direct-single`、悬停 0.9s；`functional` 35/35、`capture` 20 图无错、`prod-e2e export` 44.2s 全绿；走查后 prod 零残留。

---

## 1. 上线内容

| 项 | 内容 |
| --- | --- |
| DB | `bun --bun adep db migrate database/schema.sql --confirm-db music-reel`：`songs` 新增 `rhythm_json TEXT`（新增 1 列；其余已存在列跳过 4）；migrate 后 `songs` 12 行、`rhythm_json` 非空 0 行（老数据全部 null 基线） |
| 云函数 | `bun --bun adep publish --only functions`：7 个函数更新——**songs v10**（`rhythm` 入库/返回、`POST /api/songs/rhythm`）、**videos v10**、assets / audio / lyrics / repo / tts（tts v12、lyrics v8、repo v5） |
| 前端 | `bunx --bun vite build` 通过（`site/assets/index-Cuv1Rzxn.js` 1,128.22 kB + `site/assets/index-CXiVIiUh.css` 70.89 kB）；`bun --bun adep publish --only frontend`（7 文件）；线上 `https://music-reel.adep.top` 引用 `index-Cuv1Rzxn.js` / `index-CXiVIiUh.css` |

## 2. 代码与接口变更

- **服务端节拍校验 `functions/_shared/rhythm.ts`（新建）**：`RHYTHM_VERSION = 1`、`RHYTHM_MAX_BYTES = 32768`、`RHYTHM_MAX_BEATS = 10000`、`RHYTHM_MAX_MS = 1800000`；`sanitizeRhythm(input)` 接受对象或 JSON 字符串 → 校验 `version === 1`、`beats` 为有限非负递增数字数组且条数 ≤10000、值 ≤30 分钟、`fast` 为等长 0/1 数组（缺省补 0）、`beatPeriod` 80–5000ms 否则回落 650、序列化 JSON ≤32KB，数值不四舍五入（保持与编辑器逐值一致）；非法一律返回 `null`（上传链路静默忽略不报错；回写接口返回 400 `BAD_RHYTHM`）；`parseRhythmJson`（读库容忍坏 JSON → null）、`serializeRhythm`。
- **`database/schema.sql`**：`songs` 增 `rhythm_json TEXT`。
- **`functions/songs.ts`**：
  - `rowToSong` 增 `rhythm: parseRhythmJson(r.rhythm_json)`，`GET /api/songs` 与 `GET /api/songs?id=` 均返回完整 `rhythm`（对象或 `null`，其余字段不变）。**列表精简评估**：312 拍实测 2674 字节（上限 32KB），当前 12 首历史数据全为 null，列表全量返回无感知，暂不精简（后续若大量长曲再考虑列表只回 `{version,count}`、详情回完整）。
  - 上传链路接受可选 `rhythm`（非法静默 null）：旧 multipart `POST /api/songs/upload`（表单字段 `rhythm` 字符串）、直传 `POST /api/songs/upload-complete`（不带 `total` 分支）、分片 `POST /api/songs/upload-complete`（带 `total` 分支）、`POST /api/songs` create；幂等重放（409 回读 / `claimDirectUpload` `already:true`）不覆盖已入库 rhythm；`POST /api/songs/upload-url` 不涉及。
  - 新增 `POST /api/songs/rhythm`：需访客头（缺访客 400 `VISITOR_REQUIRED`）；body `{id, rhythm}`；缺/空 id → 400 `ID_REQUIRED`；歌曲不存在 / 非本人 / 无主（`visitor_id IS NULL`）统一 404 `NOT_FOUND`（不泄露存在性）；`sanitizeRhythm` 失败 → 400 `BAD_RHYTHM`；成功仅更新 `rhythm_json`（不越权改其它字段），返回 `{ok:true, rhythm}`。
  - `generate` 插入行补 `rhythm_json: null`。
- **前端节拍模块 `web/src/rhythm.js`（新建）+ `web/src/render/marbleRun.js`**：`marbleRun.js` 导出 `RHYTHM_VERSION = 1`（与 `functions/_shared/rhythm.ts` 同步）；`rhythm.js`：`sanitizeRhythm` / `rhythmPayload` / `analyzeAudioBuffer`（与编辑器旧 mono 解码 + `analyzeRhythm` 逐值一致）/ `decodeAndAnalyzeRhythm` / `cachedRhythmForSong(song)`（`rhythm` 存在且 `version` 匹配）/ `resolveSongRhythm(song, { force, fetchBytes, decodeAndAnalyze, writeBack })`（命中缓存**不调用 `fetchBytes`**，返回 `{ rhythm, source: 'cache' | 'fresh' }`；缺失或版本不匹配回退「下载+分析」，成功后尽力 `writeBack` 且失败静默不影响）/ `preanalyzeAudioFile(file, { timeoutMs = 20000, AudioCtx })`（本地 File ArrayBuffer 解码分析，超时/失败/非音频返回 null 不抛错）。
- **`web/src/api.js`**：`RHYTHM_META_WAIT_MS = 3000`、`waitAtMost`、`resolveRhythmMeta`（支持对象 / Promise / 函数，非法丢弃）；`tryDirectSongUpload`、`legacySongUpload`（≤3MB 单次 FormData 带 `rhythm` JSON 字符串；分片在 chunks 完成后随 `upload-complete` 携带）在上传前最多等预分析 3s（不阻塞上传进度）；`uploadFile` 成功后 `rememberSessionAudio(res.song.audioUrl, upFile)`；新增 `api.songs.rhythm(id, rhythm)` → `POST /api/songs/rhythm`。
- **`web/src/pages/Composer.vue`**：选文件即启动 `startPreRhythm(file)`，与上传并行；UI 提示「分析节拍中…」→ 成功「节拍已预分析 · N 拍（随歌曲入库，编排台秒出节拍）」→ 失败/超时静默；上传传 `rhythm: rhythmPromise`，不阻塞选歌与上传进度。
- **`web/src/pages/Editor.vue`**：`ensureRhythm` 改用 `resolveSongRhythm`（`writeBack` → `api.songs.rhythm`），记录 `rhythmSource` 并 `console.info`；命中缓存时在引擎创建前 `await ensureRhythm()` 并让出一帧（rAF 与 0ms，120ms 兜底），打开即「节拍已对齐 · N 拍」；缺失/版本不匹配走旧「下载+分析」并回写，回写失败静默；`reanalyzeRhythm` 设 `force` 强制重算并回写；状态芯片加 `data-rhythm-source`；`window.__editorTiming` 记录 `clickToSetupMs / clickToFetchedMs / clickToRhythmResolvedMs / rhythmResolveMs / mountToFetchedMs / mountToRhythmResolvedMs / clickToBeforeEngineMs / engineMs / clickToInitDoneMs`；卸载（`onBeforeUnmount`/切歌）释放 `releaseSessionAudio(audioUrl)`。
- **`web/src/mediaSource.js`（R8-04 同会话音频交接）**：`SESSION_AUDIO_MAX_BYTES = 40MiB`；`rememberSessionAudio(url, blob)` / `sessionAudioFor(url)` / `releaseSessionAudio(url)` 单条按 `audioUrl` 索引（分片歌曲 `audioUrl = part0` 同样命中）；`fetchBytes` 在内存缓存与网络之前先查会话音频并返回 `blob.arrayBuffer()`；分片清单 `fetchStorageBytes` 同样先查（修复本地分片导出阶段 11 次 `/api/audio`）；>40MiB 不缓存（回退网络），避免移动端内存风险。命中后导出离线混音零网络下载。
- **测试与走查脚本**：见 §3。

## 3. 测试与验证

- **`scripts/verify/verify-isolation.mjs` 新增 §10（32 项）**：multipart / 分片 complete / 直传 complete / `POST /api/songs` create 带 `rhythm` 落库并在详情与列表返回；幂等重放不覆盖；崩溃恢复（凭证已用但产物不存在）允许重新登记；12 种非法 `rhythm`（错版本、非数组、非数字、NaN、负数、未递增、超条数、超时间范围、超 32KB、坏 JSON、null 元素、fast 长度不符）静默忽略且上传成功；缺 `fast` 补零、`beatPeriod` 越界回落 650；老数据 / 无列行 `rhythm = null`；`POST /api/songs/rhythm` 归属校验（非本人 404、无主 404、不存在 404、无访客 400、缺 id 400、非法 400 `BAD_RHYTHM`、不越权改其它字段、覆盖更新、回写后列表可见）。
- **`scripts/verify/verify-ux.mjs` 新增 §8（35 项）**：本地预分析（`analyzeAudioBuffer`）与编辑器旧 mono 逻辑对同一音频 beats **逐值一致**断言；前后端 `RHYTHM_VERSION` 一致；客户端载荷经服务端 `sanitizeRhythm` 往返一致；`decodeAndAnalyzeRhythm` / `preanalyzeAudioFile` 成功 / 失败 / 超时返回 null；缓存命中**零 `fetchBytes`**；缺失回退分析并回写；版本不匹配回退重算并回写；回写失败静默；`force` 强制重算；空 beats 缓存直接采用；`api` 直传携带 `rhythm`、预分析 reject 不阻断上传、非法 rhythm 省略；≤3MB FormData 带 `rhythm`；分片 `upload-complete` 带 `rhythm`；session 交接（单文件命中 / 分片 `part0` 命中 / >40MiB 不缓存 / 单条替换 / 释放后回退网络）。
- **本地单测 / 构建（最终代码）**：`bun run verify:all -- --no-browser` **EXIT=0**——verify:isolation ✓、verify:ux ✓、verify:ai / verify:tts / verify:voice / verify:marble（13+16+3+8）/ verify:rhythm（5/9）全部通过；`vite build` 通过。
- **本地 dev 浏览器实测（51.8MB 24bit/48kHz/180s WAV）**：
  - `local8b`（`output/review-r8/local8b-wav-repack-report.json`）：重打包提示「32.9 MB」→ 本地无 public 直传回退 11 片；`rhythmBeats=312 / rhythmBytes=2674`；编辑器 `beatReadySec 0.8s`、`rhythmSource=cache`、`audioByteFetches=0`；成片 34,385,060 字节；悬停 0.2s。当时发现分片清单导出阶段未查会话缓存（11 次 `/api/audio`）→ 修复 `fetchStorageBytes` 后 unit 覆盖。
  - `local8c`（修复后重跑，`output/review-r8/local8c-wav-repack-report.json`）：待记录（见 §7 过程记录）。
- **走查断言（`prod-e2e.mjs` / `wav-repack-e2e.mjs`）**：`page.on('request')` 记录非 media 的 `/files/songs(%2F|/)` 请求（`audioFetchList` / `audioByteFetches` / `audioByteFetchesThroughExport`）；`songRecord` 加 `hasRhythm / rhythmVersion / rhythmBeats / rhythmBytes`；`editorReady` 加 `beatReadySec / rhythmSource / rhythmChip / audioByteFetches / rhythmReadySec / timing`；断言 `rhythmSource === 'cache'`、编辑器打开与导出结束整段音频字节请求 0 次、`rhythmResolveMs <= 200`、`mountToRhythmResolvedMs <= 2000`（编辑器打开→节拍就绪；另记 `clickToSetupMs` 与说明，点击「去编排 MV」的 `POST /api/videos` 建作品 / TTS 冷启动不计入编辑器打开）；`--expectBeats=312` 校验入库拍数与显示拍数。`wav-repack-e2e.mjs` 新增独立访客与 `--cleanup`（prod 默认清理）。

## 4. 线上实测（`prod-e2e --case=big`，51.8MB 24bit WAV，`--expectBeats=312 --cleanup`）

| 轮次 | 报告 tag | 结论 | 关键数据 |
| --- | --- | --- | --- |
| run1 `prod8-big` | `prod8-big-e2e-big-report.json` | 旧前端断言口径失败（功能正常） | 上传 36.5s `direct-single`；`rhythm` 312 拍 / 2674 字节；`audioByteFetches=0`、`rhythmSource=cache`；旧口径 `beatReadySec 14.2s`（含点击后 `POST /api/videos` 冷启动 TTS 预热 ~11s）；导出 225.7s → 34,493,219 字节 32.9MiB `direct-single`；悬停 2.6s；`audioByteFetchesThroughExport=0` |
| run2 `prod8b-big` | `prod8b-big-e2e-big-report.json` | 新前端带 timing，定位 11s 不在编辑器 | `beatReadySec 11.5s`；`clickToFetchedMs 11162`、`rhythmResolveMs 0`、`engineMs 260` → 断言口径改为 `mountToRhythmResolvedMs <= 2000` 并记录 `clickToSetupMs` |
| **run3 `prod8c-big`** | **`prod8c-big-e2e-big-report.json`** | **ok=true · errors=[]** | 见下 |

**run3 `prod8c-big` 全量结果（最终代码，线上 `https://music-reel.adep.top`）**：

- **上传**：36.4s（`direct-single`，进度「上传中 89%…99%」→「已就绪：大文件直传实测 60s」）；`GET /api/songs?id=`：`uploadMode=direct-single`、`partsCount=0`、**`hasRhythm=true`、`rhythmVersion=1`、`rhythmBeats=312`、`rhythmBytes=2674`**；试听直链就绪 **0s**（readyState 4、currentTime 0.46、duration 179.9）。
- **编辑器打开（核心指标）**：**`beatReadySec 1.5s`**、**`rhythmSource='cache'`**、`rhythmChip='节拍已对齐 · 312 拍'`、**`audioByteFetches=0`**（`audioFetchList=[]`）、`beats=312`、`rhythmReadySec=0.647s`。
  - `timing`：`clickToSetupMs 549`、`clickToFetchedMs 1180`、`clickToRhythmResolvedMs 1196`、`rhythmResolveMs 0`、`mountToFetchedMs 631`、**`mountToRhythmResolvedMs 647`**、`clickToBeforeEngineMs 1206`、`engineMs 245`、`clickToInitDoneMs 1451`。
- **导出**：**214.2s** = 渲染 183.9s + 直传 30.3s（「渲染中 0→100%」→「上传成片 x%」→「保存中…」→「导出视频」）；成片 **34,261,793 字节（32.67MiB）**、1080×1920 VP9 / Opus / 179.82s、`uploadMode=direct-single`、`resultParts=null`；**`audioByteFetchesThroughExport=0`**（编辑器打开 + 导出全程零整段音频字节请求，导出离线混音命中同会话音频交接）。
- **作品库**：打开 `/api/audio` 0 次；`<video src>` 为 `adep.top` 直链；悬停首播就绪 **0.9s**（readyState 4、currentTime 1.68、paused=false、1080×1920）；下载 85.1s（34,261,793 字节与导出一致；512KB Range 采样 212.9KB/s）。
- **清理**：`cleanup { visitorId: 'v_d91af584129f6bd9241f6a55', videosDeleted: 1, songsDeleted: 1, failed: [] }`。

### 4.1 优化前后对比

| 指标（51.8MB 24bit WAV → 32.9MiB 直传，180s 长曲） | 第 7 轮（v3.12） | 第 8 轮（v3.14） | 变化 |
| --- | --- | --- | --- |
| 编辑器打开「节拍已对齐 · N 拍」 | **182.2s**（弱网整段下载音频 + 本地分析） | **1.5s**（缓存命中；`mountToRhythmResolvedMs 647ms`、`rhythmResolveMs 0`） | **↓99.2%**（约 121×） |
| 编辑器打开整段音频字节请求 | 整段下载（32.9MiB） | **0 次** | 消除 |
| 导出阶段整段音频下载 | 导出需重新取音频 | **0 次**（同会话音频交接） | 消除 |
| 入库节拍 | 无（每次打开重算） | `{version:1, beats:312}` 2674 字节 | 随歌入库 |
| 导出成片 / 悬停 | 32.9MiB `direct-single` / 秒级 | 32.67MiB `direct-single` / 0.9s | 不回退 |

## 5. 走查后 prod 清理核验

- `prod8c-big` 自动 cleanup 1 video / 1 song（failed []）；`patrol:prod` 全量回归自动 cleanup（functional 8 访客 7/7、capture 2/2、export 1/1）。
- 最终 prod 查询：`videos WHERE visitor_id IS NOT NULL` = **0**、`songs WHERE visitor_id IS NOT NULL` = **0**、`uploads` = **0**；`adep storage ls --prefix videos|songs` 均「（无文件）」；保留历史无主 9 videos / 12 songs（`rhythm_json` 全 null，作为老歌回退基线）。

## 6. 回归验证（R8 上线后）

- `bun run patrol:prod -- --base=https://music-reel.adep.top`（报告 `output/patrol/20261221-125123/patrol-summary.json`，不入库）：**`ok: true`，总耗时 248.7s，EXIT=0**
  - `functional`：**35 PASS / 0 FAIL / errors 0**（112.2s，cleanup 8 访客 7 videos / 7 songs）。
  - `capture`：**20 图 / errors 0 / overflow 0**（32.5s，cleanup 2 访客 2/2）。
  - `prod-e2e export`：**ok=true**（101s：导出 44.2s = 渲染 30.8s + 上传 13.4s `direct-single`、悬停 2.4s、下载 38.6s、13.42MiB、`/api/audio` 0 次，cleanup 1/1）。
- `bun run verify:all -- --no-browser`：EXIT=0；`bunx --bun vite build` 通过。

## 7. 过程记录与说明

- **断言口径修正**：`beatReadySec` 旧口径从点击「去编排 MV」算起，包含 `POST /api/videos` 创建作品（服务端生成默认 5 行歌词时间戳 + TTS 念白预热，冷启动 ~11s、热后 ~0.55s），并非编辑器打开耗时；改为记录 `mountToFetchedMs / mountToRhythmResolvedMs`（编辑器挂载→节拍就绪）并断言 ≤2000ms，同时保留 `beatReadySec` 与 `clickToSetupMs` 供参考。
- **本地分片路径**：`local8b` 导出阶段曾出现 11 次 `/api/audio`（分片清单未查会话音频）→ `fetchStorageBytes` 补查 `sessionAudio`（按 `audioUrl=part0` 命中），unit 覆盖；`local8c` 用最终代码重跑验证（结果见 §7.1）。
- **列表接口返回全量 `rhythm`**：评估结论为可接受（312 拍 2674 字节，远小于上限 32KB；历史 12 首均 null），暂不精简，待后续观测。
- **未改动**：`marbleFrost` 布局/物理/时序/念白/多音字/`config.voice` 等硬门槛与渲染/导出核心逻辑零改动；`verify:marble` / `verify:rhythm` / `verify:voice` / `verify:tts` 全部保持通过。

### 7.1 本地 `local8c` 重跑（最终代码，`output/review-r8/local8c-wav-repack-report.json`，`ok: true / errors: []`，EXIT=0）

- 重打包提示：`无损大文件已转为 16-bit WAV 直传（32.9 MB）`；本地无 public 直传回退分片 11 片（`uploadMode=chunked-parts`，`partsMime=audio/wav`）；入库 `rhythmVersion=1 / rhythmBeats=312 / rhythmBytes=2674`；试听就绪 0.6s。
- **编辑器打开**：`beatReadySec 0.5s`、`rhythmSource=cache`、`audioByteFetches=0`（`audioFetchList=[]`）、`节拍已对齐 · 312 拍`。
- **导出**：184s → 成片 34,223,486 字节（32.64MiB，1080×1920 VP9 / Opus / 179.82s）；**`audioByteFetchesThroughExport=0`**（分片清单同样命中同会话音频交接，修复前为 11 次 `/api/audio`）。
- 作品库悬停 0.2s；cleanup 1 video / 1 song（failed []）。

## 8. 文档回写

- `docs/requirements-marbleFrost.md` → **v3.14**（变更摘要、§6.4o 实测与前后对比、§7 节拍缓存边界、§8 交付物）。
- `docs/plan-marbleFrost.md` → **v1.23**（头部状态、P2-11 行）。
- `README.md`：亮点新增「第 8 轮 · 节拍预分析 + 入库缓存」、实测指标表新增 180s 长曲节拍就绪 1.5s 与巡检回归、接口表 `POST /api/songs/rhythm` / `rhythm` 字段、数据模型 `rhythm_json`、已知限制改为 v3.14（新增 R8 边界）。
- `AGENTS.md`：必跑验证补充节拍缓存（`RHYTHM_VERSION` 同步递增）与 prod big 节拍缓存回归命令。
- 提交：见最终 commit（`feat(round-8): 节拍预分析 + 入库缓存（R8）与文档回写`），已推 `origin` / `github`。

## 9. 遗留与后续

- 列表接口 `rhythm` 精简：当前体量可忽略，待历史上传歌被回写、列表体量增大后再评估列表只回 `{version, count}`。
- 低端移动端对 180s 音频的解码/预分析耗时可能超过 3s 上传等待窗口：当前策略为超时/等待不到即不带 rhythm 上传，首次打开编辑器走旧回退并回写，不阻断上传（后续可考虑 Worker 预分析）。
- 老歌 / 示例歌 / AI 生成歌首次打开仍需一次整段下载+分析（之后回写缓存，二次打开即秒出）。
- 后续可考虑节拍缓存与 `duration_ms`/歌词一起做按需版本迁移工具（当前版本不匹配自动重算已覆盖）。
---

## 10. 收尾补漏（v3.15，2026-12-21）

复核 R8 遗留时发现并修复 3 个实际遗漏（连同 1 处文档纠偏）：

1. **慢设备预分析结果被提前丢弃（`web/src/api.js`）**：R8 初版在 `uploadFile()` 开头就调用 `resolveRhythmMeta(meta)`，预分析若超过 `RHYTHM_META_WAIT_MS=3000`（低端移动端解码 180s 音频 / 超大文件）会在上传开始 3s 后即被判空；即使后续上传 30s+、预分析早已完成，登记请求也不再带 `rhythm`（与注释「等待发生在登记阶段」不符）。**修复**：改为惰性记忆化取值——`rhythmPromise()` 只在直传 PUT 完成后的 `upload-complete` 登记、分片全传完后的合并、≤3MB 单次上传前才调用（等待上限 3s），预分析在上传字节阶段并行推进；同时对已传入的 Promise 先挂空 `catch`（不消费结果、不计时）防止上传期间 reject 触发 `unhandledrejection`（Bun 下会导致测试进程退出码 1）。`verify:ux` §8 新增 2 项：`rhythm` 函数在 PUT 完成后才被调用（`putsWhenRead === 1`、`metaCalls === 1`）且结果随登记入库。
2. **内置示例曲首次打开仍整段下载（`web/src/demo.js`）**：新增 `DEMO_RHYTHM`（`/assets/audio/piano-slow-fast.m4a` 离线 ffmpeg 解码 → 双声道平均 mono → `analyzeRhythm`：52 拍 / beatPeriod 790 / 451 字节；44.1kHz 与 48kHz 解码产出完全一致，与 `verify:rhythm` 基线一致），`openDemoProject()` 创建示例歌曲时随 `POST /api/songs` 的 `rhythm` 字段入库。`verify:ux` §8 新增 2 项（`DEMO_RHYTHM` 通过 `sanitizeRhythm` 且为无 `sourceUrl` 精简载荷）。
3. **12 首历史无主示例歌 `rhythm_json` 为 NULL**：新增 `scripts/maintenance/backfill-legacy-rhythm.mjs`（`--local` / `--prod` / `--both` / `--print`，仅更新 `rhythm_json IS NULL` 的行，不覆盖已有缓存）；已回填 prod **12/12** 首（5 首 `/assets/audio/demo.m4a` → 113 拍 / beatPeriod 220 / 915 字节；7 首 `/assets/audio/piano-slow-fast.m4a` → 52 拍 / 790 / 451 字节）及本地 dev SQLite。
4. **文档纠偏**：v3.14 摘要/§7 写「`beats` 为空数组（无节拍）也会入库」有误——前后端 `sanitizeRhythm` 均要求 `beats.length >= 1`，无节拍结果视为无效**不入库**（`resolveSongRhythm` 返回 `empty:true` 按歌词均分兜底、不回写），已更正为准确描述。列表接口返回完整 `rhythm` 维持既有评估（12 首共 ≈5.4KB、单首上限 32KB，可接受，不精简）。

### 10.1 验证与上线

- `bun run verify:all -- --no-browser`：**EXIT=0**（`verify:ux` §8 由 35 项增至 39 项全过；`vite build` 通过，`site/assets/index-CUluHhzE.js` 1,128,787 字节 + `index-CXiVIiUh.css`）。
- 前端发布：`bun --bun adep publish --only frontend`（7 个文件）；线上 `https://music-reel.adep.top/` 已引用 `index-CUluHhzE.js`；云函数无改动（songs v10 已支持 `POST /api/songs` 的 `rhythm` 与历史行 `rhythm_json` 返回）。
- 线上示例作品实测（新访客浏览器，脚本 `demo-cache-check`，已清理）：点击「一键体验示例作品」→ 示例歌 `GET /api/songs?id=` 返回 `rhythm={version:1, beats:52, beatPeriod:790}`（451 字节）；编辑器芯片「**节拍已对齐 · 52 拍**」、`data-rhythm-source="cache"`、`rhythmResolveMs 1ms`、`engineMs 218ms`（`window.__editorTiming`）；`/api/songs/rhythm` 回写请求 0 次；仅 `<audio>` 播放器正常流式加载示例音频（非 `fetchAudioBytes`/非整段字节请求）。cleanup `{videos:1, songs:1, failed:[]}`。
- 线上 `functional.mjs --base=https://music-reel.adep.top --cleanup`：**35 PASS / 0 FAIL / errors [] / transient []**，`CLEANUP {visitors:8, videosDeleted:7, songsDeleted:7, failed:[]}`；另将线上残留的 2 videos / 2 songs / 1 uploads（手工走查访客 `v_2e41023919e4a21220792e4e`）清理完毕，最终 prod：`videos/songs WHERE visitor_id IS NOT NULL` = **0 / 0**、`uploads` = **0**、storage `songs/` 无文件。
- 提交：`fix(round-8): 收尾补漏（延迟取预分析 / 示例曲节拍入库 / 历史示例歌回填）与文档回写`，已推 `origin` / `github`。

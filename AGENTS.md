# music-reel — AI 协作者指南

## 1. 项目速览

- 音乐情绪卡片 MV 生成器：Vue 3 + Vite 前端（`web/src/`），ADEP 云函数（`functions/`，前缀 `/api`），`adep.config.ts`、`vite.config.js`。
- 视觉模板：`engine.js` 的 2D 合成 + `marbleGlass.js` 的 Three.js 玻璃渲染；`marbleFrost`（弹珠落片 · 霜玻风铃）是当前主力模板，核心文件：
  - `web/src/render/marbleRun.js`：`analyzeRhythm` 节拍分析、`buildRunNodes` 逐字布局、`attachRunRails` 固定轨道支架
  - `web/src/render/marblePhysics.js`：planck.js 物理、命中事件、弹簧击退回弹、轨道与尾迹采样
  - `web/src/render/marbleFx.js`：确定性火花特效（v3.18 起已移除 TTS 单字念白，成片仅原声 + 瓷片叮当）
  - `web/src/render/engine.js`：渲染（WebGL 与 2D 回退）、`_drawFrostChars` 旁字、轨道/烟雾/火花绘制
  - `web/src/render/exporter.js`：离线音轨混音 + WebM 导出；`web/src/pages/Editor.vue`：预览、守卫与导出入口
- 文档唯一真相源：`docs/requirements-marbleFrost.md`（需求基线 + 实现地图 + 实测）、`docs/plan-marbleFrost.md`（路线图与行动计划）、`README.md`（使用与实现说明）。

## 2. 强制规则：需求变更必须同步回写文档

**以后所有需求更改或新增，除了落地代码，必须同时回写同步到项目相关文档**，不允许只改代码不更新文档。具体地：

1. 代码与测试落地后，同步更新 `docs/requirements-marbleFrost.md`（版本号递增、变更摘要、硬约束/视觉项、代码地图、实测、风险、变更时间线）；
2. 同步更新 `docs/plan-marbleFrost.md`（对应 P0/P1/P2 条目完成状态、实现要点、验收结果、取舍与限制）；
3. 同步更新 `README.md` 中受影响的模板说明/渲染层说明/验证命令；
4. 若改动了用户可见设置或提示，同步更新 `web/src/pages/Editor.vue` 中的提示文案；
5. 提交信息中说明本次需求变更与文档回写范围，`output/` 目录不入库。

## 3. 硬约束（不得破坏）

- **全部代码渲染**：Canvas / Three.js / WebAudio / 命令行合成，严禁调用文生视频模型生成视频。
- `marbleFrost`：一字一片、片片必被撞、不静默丢字；排不下由编辑器容量守卫拦截预览与导出；弹珠 240Hz 子步穿透单步 ≤2px 且 >2px 帧数为 0；默认 demo 36 字 36/36 命中、时序 ≤40ms。
- 弹簧击退回弹只作用于渲染姿态（`state().paddles[].recoil`），不改变物理 OBB / 弹道 / 时序；固定轨道支架为零位移静态 OBB。
- **3D 纸墙对位不可退化（v3.23 / v3.25）**：分段手动覆盖必须按 `startSec` 时间锚点存（`ANCHOR_TOL=4s` 内取起点最近的段，超出即失效且不得套到别的段），不得改回按数组下标；人声起音表随歌入库（`songs.onsets_json`，`POST /api/songs/onsets` 仅归属访客），**改 `analyzeVocal` 算法必须同步递增 `ONSET_VERSION`（`web/src/render/audioAlign.js` 与 `functions/_shared/onsets.ts`）**，否则旧缓存静默失效不了；吸附置信度 `LOW_CONF` 以下的字必须在 UI 标出来，不得静默算作已对齐。全局相位必须只走渲染时刻换算 `stageTimeAt(v)=v-offset/1000`（不得靠重建关卡实现，否则 1–3s 卡顿且时序漂移）；`estimateGlobalOffset` 必须用**未吸附**的时间轴估（先吸附再估恒为 0）；`snapUnits` 限 ±80ms 且守同句字序；工作台全部编辑项落到 `video.config.drop`（防抖 700ms、`PUT /api/videos/:id` 顶层浅合并），`verify:drop:calib` 断言刷新后仍在。
- **默认方案 = 3D 纸墙（v3.29）**：产品默认生成效果与默认编排台是 `#/drop/:id`（纸墙）；`/editor/:id` 必须继续 redirect 到 `/drop/:id`、`/editor` → `/composer`，旧版 2D 编排台只允许挂在 `#/editor-legacy/:id`（回归与历史链接），不得把任何产品入口（首页/音乐台/示例作品/作品库/AI 弹窗）指回旧编排台；`Drop.vue` 的 `?autoExport=1` 自动导出必须保留，清 query 只能用 `window.history.replaceState`（`RouterView` 用 `route.fullPath` 作 key，`router.replace` 会重挂载把导出卸载）；改路由/入口后必须跑 `verify:drop` + `verify:auto:e2e`，并检查 `scripts/review/*` 与 `scripts/verify/*` 里的 `bridgeLegacy` 是否仍覆盖。
- **成片自检报告不许省（v3.27）**：导出成功后必须生成 `web/src/render/exportReport.js` 的 md + json 报告（页面报告卡可下载），帧数与体积取 `exportVideo` 的 `onPipeline` 实际值、不得按 `duration×30` 估算；判据分级保持「空白帧/低置信 ≥25%/相位顶格/分段失效 = warn，其余 = info」，报告内不得出现 `NaN`/`undefined`；`verify:drop` 断言帧数、体积、正文与按钮。
- **纸墙建台「先算后建」不可退回串行建版（v3.32）**：`Drop.vue` 的 `buildStage` 必须先用 `web/src/render/dropPick.js`（`fetch + Blob` 加载 `public/marble-drop/js/level.js`，与引擎同一份文件）预算候选 seed 的 `camShift` 再建**唯一**舞台；不得改回「每个 seed 真建一次 iframe 再销毁」（线上冷启动 16.3s → 4.0s 就是这一步）。`camShift` 口径必须与引擎 `host.info.camShift`（`|camAt(0).x − camAt(T0).x|`）一致，改 `level.js` 的 camera 逻辑不得改变其语义；`mr-drop-seed:*` 缓存键必须含「作品 id + 歌词句数 + 段落数」，键不全就会把旧布局的结论套到新歌词上。改 `public/marble-drop/*` 任意文件必须同步递增 `public/sw.js` 的 `CACHE_VERSION`，否则老访客（含巡检浏览器）会一直读旧引擎；SW 只允许缓存 `/marble-drop/` 与 `/assets/`，不得把 `index.html`、`/api`、`/uploads` 纳入。
- **引擎预热（v3.34）**：`main.js` 挂载后必须调 `prefetchDropEngine()`（`web/src/enginePrefetch.js`）——引擎跑在同源 iframe、父页面不加载它那套文件，不预热冷启动就多等 3s；跳过条件（`saveData`/2G、当前已在 `#/drop|#/editor`）不得去掉，否则等于给只看首页的人白烧 1MB。
- **静态缓存头（v3.33）**：`public/_headers` 必须保留 `/assets/*`（immutable）、`/index.html` 与 `/`（no-cache）、`/sw.js`（no-cache）；把 HTML 改成可缓存会让访客拿旧 HTML 去找已被清掉的老 bundle。`adep serve --static` 本地预览不套用该文件，改完只能靠线上 `curl -D -` 核对。
- **首屏必须保持按需分包（v3.36）**：`web/src/router.js` 里只有 `Home` 可以静态 import，`Composer/Editor/Gallery/Drop` 必须保持 `() => import()`；`three` 只允许被旧版编排台（`Editor` chunk）与引擎 iframe 用到，不得回到首屏包（分包前 index 1233.9KB、分包后 224.0KB，gzip 87.8KB；`import { WebGLRenderer }` 出现在 index 里就是退化）。空闲预热统一走 `web/src/idle.js` 的 `warmupBlocked()/whenIdle()`（`saveData`/2G 跳过、失败静默），不要在别处再写一份 `requestIdleCallback`。
- **关卡版数预算（v3.42）**：`buildLevel` 的 tries 不能只靠 `violations===0` 提前收——长曲（312 拍 / 450+ 碰撞）violations 停在同一个数不再降，24 版白跑 29s，再乘「5 候选 seed + 1 次真建」= 线上建台 128.7s。现在的口径：`level.js` 走「连续 `staleStop`（3）版无改善就收 + `deadlineMs` 硬预算」，预算由 `mdPlan.dropTries(拍数)` 给（≤120 拍仍 24 版 / 120–240 拍 8 版 3.5s / >240 拍 6 版 5s），选 seed 用更粗的 `dropTries(拍数,{pick:true})`（2 版 1.2s），候选数由 `dropVariants()` 收（>240 拍只 2 个）。改这个预算必须跑 `bun run verify:drop` 与线上 `wav-repack-e2e`（断言 `levelBuild.ms ≤8s/2s`、`buildMs ≤30s/8s`），并保留 `__dropTiming` 的 `pickMs/stageMs/levelBuild/violations` 诊断字段。改 `public/marble-drop/*` 依旧要递增 `public/sw.js` 的 `CACHE_VERSION`（现 `md-v10`）。
- **建台优化不得以排布质量为代价（v3.57 / H17 / P2-39）**：任何建台提速必须同时满足——250 关快照（hits/secs/stickers/decals）与基线逐字段一致、`violations` 不升、`dropTries/staleStop/deadlineMs` 语义不删、52/120 拍 `buildMs` 不退步；预计收益 < 长曲 stageMs 20%（≈700ms）就如实写「不值」只交报告。禁止降 violations 门槛换速度、减候选 seed、砍 240Hz 子步与 ≤2px 穿透约束。`?profile=1` 诊断埋点默认关闭（`level.js` `enableProfile()` 逐版记 `{ms,violations}` + decorate 计时；`host.html`/`scene.js` 分段 marks；`__dropTiming.profile`），生产不留重开销采样。three 包体已度量：按需 bundle 仅省 14.2% raw / 12.6% gzip，vendor 已缓存，不值得改 importmap。
- **手写体必须三片、range 必须与字形同源（v3.52 / H15）**：`public/marble-drop/fonts/` 只能由 `scripts/build/subset-hand-font.py` 从 `ZCOOLKuaiLe-Regular.ttf` 生成三片——**热片** `ZCOOLKuaiLe-Regular.woff2`（频次前 1200 字 ∩ GB2312 一级 + ASCII + 标点，129.2KB，**无 `unicode-range`、永远下载、唯一 preload/空闲预热目标**，文件名不得改）+ **次高频片** `ZCOOLKuaiLe-Mid.woff2`（`HANDFONT-MID-RANGE`）+ **扩展片** `ZCOOLKuaiLe-Ext.woff2`（`HANDFONT-EXT-RANGE`）。三片 range **两两互斥、并集 = TTF 全部展示字形**（0x00/0x0D 两个无轮廓控制字符除外）；频次依据必须来自 `scripts/build/data/zhfreq-wordfreq.json`（wordfreq 派生 + 交叉校验），**禁止**按 GB2312 顺序/笔画数等无频次依据切分；**禁止**退回全量单文件、静态砍字（歌词是任意文本，掉字即回退系统字体）、四片以上、粗粒度大段 range 误命中。改完必须 `bun run font:check`（并集/互斥/字形一致/逐字宽度一致四断言）并递增 `public/sw.js` 的 `CACHE_VERSION`（现 `md-v10`）。
- **贴纸必须走整包，改图必须重打包（v3.49）**：`public/marble-drop/icons/` 下的单张 webp 是**源图**，运行时走 `icons/_pack/<theme>.bin`（`scripts/build/pack-stickers.mjs` 无损拼接 + 偏移表 json）。**禁止**把引擎改回逐张 `TextureLoader` 作为主路径（16 个请求，线上最后一张要 1.7–2.2s）；逐张只作回退。**禁止**用 canvas/图集合成代替拼接——二次压缩实测 PSNR 只有 29.5–32.6dB（星点类贴纸会糊）且体积更大。改图/加图后必须 `bun run stickers:pack` 并 `bun run stickers:check`（逐块字节比对），同时递增 `public/sw.js` 的 `CACHE_VERSION`（现 `md-v10`）。ImageBitmap 不吃 `UNPACK_FLIP_Y_WEBGL`，整包纹理由 `stickerTexture(img, true)` 用 `flipY=false + repeat.y=-1` 补正，别删这段，否则贴纸上下颠倒。
- **贴纸按需解码不可退回全量阻塞（v3.50）**：整包 1 请求照旧，但解码分两级——一级只解 T0 首帧可见集合（判据与 render cull 同一套 +2px 余量，宁可多解不可漏），二级按 `lv.stickers` 行进顺序 rAF 分批（每批 2 张、批间让出）；**禁止**把全量解码挪回建台关键路径（不得把 16 张换个位置仍 `await`）。未解码贴纸组照建、`visible=false`，纹理到位再显，不得后补弹入。`setLevel` 只 `await stickersFrameReady`（一级）；导出 / 预检 / `?autoExport=1` 抽帧前必须 `await stage.ensureStickers()`（等 `stickersReady` 全解完）。`stickerAll` / `?stickerAll=1` 仅作 A/B 对照。**二级解码 best-effort：`stickersReady` 绝不允许 reject（单批异常只 `console.warn`，`allMs` 无论成败都写）；`flushStickers`/`texMap`/`mats`/`pendingCbs`/`applyFile` 注册表必须在两个 IIFE 之前声明（禁止 TDZ——否则慢字体竞态下 `Cannot access 'flushStickers' before initialization` 会把 `ensureStickers` 拖死）**。一级 aspect 由 `host.build` 传入的 w/h 计算（`setLevel` 时 canvas 还是默认 300×150，不能拿它算），与 render cull 同口径。改 `public/marble-drop/*` 仍须递增 `CACHE_VERSION`。
- **贴纸 8+8 分档已被数据否决，不要再拆（v3.51 / P2-36②）**：250 关离线统计（`scripts/build/sticker-hit-stats.mjs` → `docs/research/sticker-hit-stats.md`）显示首帧 core-8 覆盖率仅 **52.4%**、248/250 关首帧出现 core 外贴纸——取样随机不重复、主题内频次平直，固定高频子集覆盖不了首帧；只下 core 会首帧缺贴，首帧等 rare 退回全量阻塞，rare 按图懒取退回逐张小请求。**不拆 `core.bin`/`rare.bin`、请求数维持整包 1 + json，`CACHE_VERSION` 维持 `md-v7`**；贴纸总量不再拆档，下一杠杆是字体第三片（需中文频次表）。
- **贴纸整包等待期预取边界（v3.53 / H16 / P2-37）**：预取只准挂 `enginePrefetch`/`idle` 体系（`whenIdle` 空闲调度、`warmupBlocked()` 跳过照旧），只准抓 `icons/_pack/<theme>.json`+`.bin`；低优先级（`priority:'low'`）、失败静默、不阻塞交互、不抢首屏；已进 `#/drop|#/editor` 不重复预取；同主题内存去重 + HTTP 缓存兜底。**预测器必须复用 `mdPlan.js` 的 `buildDropData`（scoreThemes/pickTheme/分段规则同源），禁止复制关键词表或另写打分逻辑**；输入只用建台前可得的歌词行 + 节拍 + 时长。**预测集合必须与引擎取包条件同源（v3.56 / H16 补）**：走 level.js 导出的 `stickerSamplingWindow` + `candidateThemesInWindow` 纯函数（采样窗口 T0+0.2 → tStick、步长 stickerEvery、清单过滤），**不得只按段主题全集预测**；落位判据（`best.cl ≥ 0.42`）依赖几何、离线不可复现，`candidateThemesInWindow` 只过采样窗口 + 清单两道闸、不含落位判据，候选集合 ⊇ 实际放置集合；「引擎没请求的主题不会被预取」只在当前 250 关样本上成立，`cl<0.42` 落位失败理论上仍可能多判主题，线上 `wastedThemes` 非空优先怀疑此条、不要去改引擎，残余由线上 `wastedThemes`/`missedThemes` 观测兜底。**主题离线严格命中率 <60% 不得预取**（60–80% 只预取字节 Top 档并报浪费率；≥80% 全量）。**预测记录必须带身份 key**（`song:<id>`，缺 id 退 `fp:<句数>:<歌词总长>:<时长>` 指纹）；Drop 侧 key 不匹配记 `record='stale'`（predicted=[]、wastedBytes=0），无记录 `record='none'`，匹配 `record='matched'`；空预测 / 无 fresh 分支都必须落窗覆盖旧身份，不得跨作品残留。可观测字段固定 `__dropTiming.prefetch = { record, predicted, actual, hitThemes, wastedThemes, wastedBytes, fetchedAt, predictedDurationMs }`；`?noPrefetchStickers=1` 仅 A/B 对照、不改默认。纯音乐 / 无歌词不预取；进纸墙后改词 / 拖句 / 重切段致漂移只计 `wastedBytes`、不二次预取。props 立牌整包/分档已经 250 关离线评估否决（`scripts/build/props-hit-stats.mjs` → `docs/research/props-hit-stats.md`：13.6% 关含图片组、组内均匀轮换不集中），不得为 props 另起整包预取。只改 `web/src/*` 不升 `CACHE_VERSION`；改 `public/marble-drop/*` 必须递增版本（本轮 level.js + host.html 已 `md-v8 → md-v9`）并在文档写明原因。
- **字体与贴纸不得串在几何之后（v3.48）**：`public/marble-drop/js/scene.js` 的 `setLevel` 里，手写体（`document.fonts.load`）与贴纸纹理（`THREE.TextureLoader`）必须**在几何构建之前就并发发起**（`fontReady` / `stickersReady` 两个 Promise），只在真正需要时 `await`（贴字前 `await fontReady`、贴材质前 `await stickersReady`）。旧写法「先 await 字体 → 建几何 → 再拉 16 张贴纸」会把 ~1.2s 的贴纸等待完整串在字体和几何之后（线上贴纸首个请求 726ms 才发出）。`sw.js` 现 `md-v4`。
- **建台耗时口径（v3.42）**：`__dropTiming.buildMs` 是「比选 + iframe 真建」的总和，`pickMs` 只算候选 seed 比选、`stageMs` 只算 iframe 建台；`wav-repack-e2e` 的 `beatReadySec` 只是观测项（含页面挂载与引擎冷下），真正的门槛是 `rhythmResolveMs ≤3s`（节拍解析/缓存）与 `levelBuild.ms`。别再用旧编排台时代的「3s 节拍就绪」去卡 3D 舞台。
- **上传请求必须带超时（v3.38）**：成片分片 `upload-result-chunk` 45s/片、合片 `upload-result-complete` 120s、单文件 `upload-result` 90s（`api.js` 的 `requestOnce({ timeoutMs })`）。没有超时时一条卡住的连接既不报错也不返回，上传面板会永远停在某个百分比（本地复现：8 片里第 8 片无响应，静默挂 3 分钟）。超时抛 `NETWORK_ERROR`（不是 `ABORTED`），`uploadParts` 才会按瞬时失败重试。
- **巡检口径是纸墙 `__dropTiming`（v3.37）**：`scripts/review/prod-e2e.mjs` 不得再 `bridgeLegacy` 绕去 `#/editor-legacy`——默认路径是 `#/drop/:id`，节拍缓存（`rhythmSource`/`rhythmResolveMs`/`rhythmResolvedAt`）与建台（`buildMs`/`hits`/`sections`/`pick`/`camShift`）指标一律读 `window.__dropTiming`；纸墙页必须保留 `.export-btn` / `.download-btn` 选择器与标题区 `[data-rhythm-source]` 节拍 chip，删掉巡检就瞎了。`verify:drop` 的「成片已落库」断言必须等 `resultUrl` 出现（下载链接在上传开始前就挂上了，拿到链接立刻查库会误判）。
- **免费领积分（公众号关注奖励 / 每日签到，PAY-15）**：仅登录会话可领（owner 取 `account_ref`，不信任 body.userId；未登录 `401 LOGIN_REQUIRED`，不请求平台），禁止放宽到访客 visitor_id（清本地存储即可反复领关注奖励）；`ADEP_MP_REWARDS_APP_SECRET` 只存服务端 env，不得下发前端/写进仓库；本地 `points_mp_claims(owner_id, claim_key)` 幂等台账 + 流水 `reason=mp_follow|mp_checkin` 不得绕过或改成直接改余额；改 `_shared/mpRewards.ts` 或 `points.ts` 的 `mp-*` 路由必须跑 `bun run verify:points-mp`（53 项）。未配置 secret 时「免费领积分」只显示未配置，不得影响其它积分功能。
- **禁止 TTS 朗读歌词（v3.18）**：成片音轨只保留歌曲原声 + 瓷片叮当声，不得引入 `/api/tts` 或自动念字（除非歌曲本身有人声演唱）；`verify:no-tts` 守护。
- **纯音乐默认不开歌词但保留球/拨片（v3.17 / v3.19）**：上传后 `config.renderLyrics=false`、`genLyrics=false` 默认 0 句；霜玻风铃关闭歌词渲染时走 `buildAmbientLines` 零宽氛围拨片 + `_drawMarble`，必须保留玻璃球与墙上钢琴拨片（无可见歌词文字）；进入编排台/一键生成必须先显示 `boot-overlay` loading 动画，不得让用户直面白屏/卡顿。
- 导出默认 WebM；MP4 仅在浏览器 `MediaRecorder.isTypeSupported` 支持 H.264/AAC 时可选（不支持置灰）。
- 凭据类参数通过环境变量或 `~/.config` 引用，不写入代码、提示词或文档。
- **AI 配置必须前端可配**：项目涉及 AI 配置（如 `MUSIC_*`）时，必须支持用户在前端弹窗里配置（存本机浏览器、随请求转发，不落库），每个字段旁带「如何申请 / 获取」跳转链接与 `?` 帮助按钮（悬浮/点按显示教程），字段标题标明对应环境变量名；用户自带 API 地址时绝不混用站点 env 密钥（`functions/_shared/aiConfig.ts` + `web/src/aiConfig.js` + `web/src/components/AiConfigDialog.vue`）。

## 4. 必跑验证

```bash
bun run patrol:prod                        # 线上巡检（全量，约 4–5 分钟）：线上 prod 跑 functional 35 项 + capture 20 图 + prod-e2e --case=export；任一步失败/errors 非空/非 direct-single 即非零退出；报告写 output/patrol/<时间戳>/（不入库）；走查自动清理 prod 访客数据
bun run patrol:prod:quick                  # 线上快速巡检（本地约 3 分钟；GitHub Actions .github/workflows/patrol.yml 每日 09:17 北京时间跑此档，CI 实测 10–11 分钟，失败且配置 FEISHU_WEBHOOK secret 时推飞书，run 50785268968 首绿）
bun run verify:all -- --no-browser          # 一键：AI 配置 + isolation + ux + no-tts + auto + marble + 真实歌曲节拍 + 构建（不带 --no-browser 且 dev server 在线时追加 render/export/export2）
bun run verify:drop                        # 3D 纸墙版（#/drop/:id）端到端 22 项（含导出后自检报告帧数/体积/无 NaN 断言）：需 dev server，含导出帧数与「非静帧」守卫
bun run verify:align                       # 3D 纸墙对位纯函数单测（75 项，不联网）：LRC/SRT/VTT 解析 / lrclib 检索（注入 mock）/ 合成起音误差 ≤25ms / 逐字吸附与置信度 / 相位估计 / 关卡 offset·lineShifts·分段覆盖（时间锚点）/ 起音缓存载荷校验 / 成片自检报告判定与文件名
bun run verify:drop:calib                   # 3D 纸墙校准台端到端（32 项，需 dev server）：相位不重建且同帧等价 / 吸附统计 / 拖句 / 分段 auto:false 且段落重切不串段 / 一键自动对位 + A/B / 安全区 / 预检 / 氛围底 / 歌词导入 / 刷新后配置仍在且起音命中缓存（不下载音频）
bun run verify:marble                      # 布局/物理/时序/F 架/轨道/特效/旁字/多频段节拍 硬门槛
bun run verify:auto                        # 无歌词自动氛围歌词（38 项：校验通过 + buildRunNodes 完整排片 + 确定性）
bun run verify:auto:e2e                    # 一键生成 MV 端到端 21 项（需 dev server：loading 遮罩 → 纯音乐默认保留球/拨片 → 自动导出；再开自动歌词拨片就位）
bun run verify:ai                        # AI 音乐前端配置 + 云函数解析单测（字段元数据/校验/env 优先级/密钥隔离/生成链路，不联网）
bun run verify:no-tts                      # 无 TTS 单字念白回归（14 项，不联网）
bun run verify:rhythm                      # 真实歌曲节拍回归（需 ffmpeg；samples/rhythm/ 放真实音频）
bun run verify:render                      # 需先 bun run dev（127.0.0.1:5173）；WebGL + 2D 回退 + night 抽帧
bun run verify:export                      # 端到端导出 WebM（需 dev server，≤45s）
bun run verify:export2                     # 同页连续导出回归：WebM→MP4 无终帧副本穿插 / PTS 不回退（需 dev server + ffmpeg）
bun run verify:long -- --export=0          # 180s / 150 字长曲验收
bunx --bun vite build                      # 生产构建
```

- 提交前只 `git add` 代码、脚本、测试与文档，**不要 add `output/`**（验证截图/巡检报告目录，未跟踪）。
- **本地红先排环境，再怀疑代码（v3.49 踩实）**：①`.adep/sim/storage` 有 1GB 项目配额，跑多了会 `STORAGE_QUOTA_EXCEEDED` 让成片/歌曲上传 500，`find .adep/sim/storage/local -name '*.res.part*' -delete` + 删旧产物即可；②`verify:drop` 的「成片已保存到作品库（resultUrl）」偶发假红是 3MB×3 并发分片随机丢一片（改前提交同样复现，与代码无关），重跑即可；③dev server 跑久了函数路由会陈旧（`songs/onsets`、`videos/:id/upload-url` 无端 404），复核前先重启并确保**只有一个** dev server 实例。
- 本地 dev server 默认 `bun run dev`（`http://127.0.0.1:5173/`）；改动 `vite.config.js` 后需重启生效。
- 发版物料刷新：`bun scripts/review/refresh-assets.mjs --base=https://music-reel.adep.top`（重截 `docs/screenshots/` 6 张 1440×900、重录 `preview.webp`、重制 `docs/social-preview.png`，结束清理走查访客数据）；线上巡检脚本与清理工具在 `scripts/review/{patrol,cleanup,functional,capture,prod-e2e}.mjs`，发版说明在 `CHANGELOG.md` + `docs/releases/`，版本号见 `package.json`。
- **节拍缓存（R8）**：改动 `analyzeRhythm` 算法/参数时必须同步递增 `RHYTHM_VERSION`（`web/src/render/marbleRun.js` 与 `functions/_shared/rhythm.ts`），否则编辑器会命中旧缓存；上传链路（直传/分片/multipart/`POST /api/songs`）的 `rhythm` 字段统一经 `sanitizeRhythm` 校验（≤32KB、≤10000 拍、版本匹配，非法静默 null）；编辑器缓存优先零下载（`rhythmSource=cache`、`audioByteFetches=0`）由 `verify:ux` §8 / `verify:isolation` §10 / `prod-e2e` R8 断言守护；线上大文件节拍缓存回归：`bun scripts/review/prod-e2e.mjs --case=big --file=output/review-r7/long-180s-24bit.wav --expectBeats=312 --cleanup --out=docs/reviews/round-8/shots --tag=<tag>`（断言 `rhythmSource=cache`、导出前后整段音频字节请求 0、`mountToRhythmResolvedMs<=2000`）；`wav-repack-e2e.mjs` 支持 `--cleanup`（prod 默认清理）。 历史示例歌/内置示例曲节拍缓存：内置示例曲 `web/src/demo.js` 的 `DEMO_RHYTHM` 随 `POST /api/songs` 入库；如需回填 `rhythm_json IS NULL` 的站内示例歌运行 `bun scripts/maintenance/backfill-legacy-rhythm.mjs --local|--prod|--both`（仅补 NULL，不覆盖已有缓存）。

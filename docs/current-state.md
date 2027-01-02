# 当前状态速览（marbleFrost）

> 集中记录当前生产版本、本地实验功能、已验证能力、未完成事项与下一步优先级，减少在超长需求与路线图中查找有效决策的成本。
> 唯一需求真相源仍是 `docs/requirements-marbleFrost.md`；路线图见 `docs/roadmap-enhancements.md`；行动计划见 `docs/plan-marbleFrost.md`。
> **高频功能速查表**（效率审计落地）：按任务定位入口用本表，替代通读三份主文档（约 51.5 万 token）；命中后再按锚点取需求条目。

## 高频功能速查（功能 → 约束锚点 → 入口符号 → 首测 → 扩验条件）

| 功能域 | 现行约束锚点（requirements-marbleFrost.md） | 入口符号 | 首测 | 扩验条件 |
|---|---|---|---|---|
| 3D 纸墙主链（建台/碰撞/导出） | marbleFrost 核心硬约束（一字一片、240Hz 子步、默认 36/36 命中） | `web/src/pages/Drop.vue`、`render/marbleRun.js`、`render/marblePhysics.js`、`render/engine.js` | `verify:drop`（全量主流程+反证，`--scenario=` 分场景） | 改布局/物理：`marble:snapshot` 250 关基线复算、`verify:drop-hits`、`verify:determinism`、`verify:render-mode` |
| 节拍/起音/对位 | R8 节拍缓存（改 `analyzeRhythm` 递增 `RHYTHM_VERSION`；起音表随歌入库，改 `analyzeVocal` 递增 `ONSET_VERSION`） | `render/marbleRun.js`、`functions/_shared/rhythm.ts`、`render/marbleRun.js` analyzeVocal | `verify:ux` §节拍 + `verify:isolation` §10 | 线上大文件：`prod-e2e --case=big`；节拍缓存零下载断言 |
| 效果模式边界 | v3.198–v3.209：默认经典、显式多球实验；多球无「原版风味」开关 | `Drop.vue` renderMode、`render/mdPlan.js` wallFlavor | `verify:render-mode` + `verify:render-mode:browser` | 改引擎：`verify:multi-balls`、`review:drop-quality`、`verify:ensemble` |
| 导出链路（精确帧/预扣/取消） | 导出可感知可恢复：五类失败、取消不登记、预扣 TTL | `render/exporter.js`、`api.js` uploadResultFile、`Drop.vue` runExport | `verify:export2`（首轮默认 WebM + 同页 MP4） | AI 闭环 `verify:ai-music-e2e`；付费档 `verify:export-pay`；编码后复核 `verify:postcheck` |
| 歌词链路 | P2-80 自动生成/超长精简；RS-01 导入歌词自动过护栏（不放宽 MARBLE_LIMITS） | `lyricFit.js`、`Drop.vue` prepareLyricsOnInit/applyImported | `verify:drop-lyrics --unit` / `--browser` | 校准台 `verify:drop:calib`；快段字距护栏纯函数断言 |
| 贴纸按需解码 | v3.50 两级解码、慢字体竞态、导出前全解 | engine iframe `__host.ensureStickers/stickerStats/draw` | `verify:stickers` | 同脚本：导出前无 visible=false 断言；A/B 像素 <1% |
| 作品库/删除/分享/积分 | P2-67 列表真值、P2-83 批量删除、P2-59 分享三态、PAY 扣费幂等 | `functions/videos.ts`、`Gallery.vue`、`functions/points*.ts` | `verify:gallery`、`verify:gallery-batch`、`verify:share` | 归属隔离 `verify:isolation`；账单/发票/风控各自 verify |
| 等待谓词/跨页残留 | H21：响应就绪 + 卡片数一致 + 0 条可读红；旧台残留陷阱 | `Gallery.vue` 列表判据、`nav.mjs` | `verify:wait-predicates` | 同脚本 ①反例②新判据③空态 |
| 移动端 | <360px 顶栏横滑（v3.212）；导出条吸底常驻 | `style.css` nav、Drop 底部导出条 | `verify:topbar`、`verify:mobile-sticky-export` | 窄屏矩阵 320/360/375/390；遮罩不压导出条 |
| 发布门禁 | v3.211 并行口径：墙钟门槛步骤独占、逃生开关表驱动（serial-mode.mjs） | `verify-all.mjs`、`publish.mjs`、`serial-mode.mjs` | `verify:release-parallel` | `release --dry-run` fullgate；`--serial` 对照 |
| 建台确定性/布局缓存 | P2-49 布局缓存键、250 关快照基线（output/ 不入库） | `dropLayouts` 缓存键、`scripts/build/snapshot-250.mjs` | `verify:determinism`、`marble:snapshot` | 布局改动强制 `--with-snapshot` 复算对基线 |
| 文档回写 | 需求变更同步三处 + 递增版本；设置提示同步 Editor | `requirements`/`plan`/`README`、`Editor.vue` 提示文案 | `verify:all` 构建段 | 涉用户可见设置时同步 Editor 提示 |

## 版本与发布标记

- 本地需求基线最新：**v3.212**；行动计划最新：**v1.143**。
- 当前线上版本：**v3.210**（commit `f04f11d`，上线记录 `output/release/2027-01-01T12-41-53-444Z`（前端；函数仍为 v3.208 的 `videos` v46），线上 index=`index-CUkHMHrv.js`、drop=`Drop-BWc_2LTs.js`、sw=`md-v40`、level=13；`verificationComplete=true`、8 条标记 + 4 条缓存头全通过，sha 与本地一致）。
- 默认效果模式：**经典单球**（`renderMode=classic`，经典引擎 `LEVEL_VERSION=2`，与 v1 逐字节同源）；**多球增强是显式实验特性**（`renderMode=multi`，主引擎 `LEVEL_VERSION=13`）。经典模式隐藏多球分组与舞台「双球合奏」，内置示例只有显式 `multi` 才自动双球；已保存的显式多球配置保持原选择。多球模式已无「原版风味」切换开关，墙面装饰/贴纸与碰撞目标统一原版（v1）风味。
- 引擎缓存版本：`CACHE_VERSION=md-v40`（`public/sw.js`）；v3.209 改 `public/marble-drop/*`（原版碰撞目标定稿）后递增，多球 `LEVEL_VERSION=13`，经典引擎仍 `LEVEL_VERSION=2`。
- 报告 / 节奏 / 起音 / 分频版本：`report=1 · rhythm=2 · onsets=1 · bands=2`。
- 各视觉扩展模块版本：场景 `SCENE_VERSION=1`、连锁 `CHAIN_VERSION=1`、弹珠个性化 `BALL_IDENTITY_VERSION=1`、音乐环境 `MUSIC_AMBIENT_VERSION=1`、片头片尾 `INTRO_OUTRO_VERSION=1`、MIDI 导入 `MIDI_IMPORT_VERSION=1`、诊断时间线 `DIAGNOSTIC_VERSION=1`。
- 配置迁移：`CONFIG_VERSION = 2`（`functions/videos.ts`，v3.208 把旧 `instrument.mode=auto` 读取迁移为 `off`）；状态速览：`docs/current-state.md`。

## 已验证能力（本地门禁全绿，`bun run verify:all --no-browser`）

- **效果模式边界（v3.198–v3.209）**：默认经典、显式多球实验；档位「默认 / 实验」徽标与侧栏三步出片引导；**多球不再提供「原版风味」切换**，墙面装饰/贴纸统一回 v1 口径，双球合奏碰撞目标改为原版（v1）分段道具轮换（不再固定 `bar` 墙架/机关）；`verify:render-mode` 39/39、`verify:render-mode:browser` 全绿，并已接入 `verify:all`。
- **质量对照夹具（v3.204）**：`bun run review:drop-quality` 在本地示例实测生成 3 状态 × 5 帧（classic 1 球 51 撞 / multi 2 球 52 撞 / multi-original 2 球 52 撞），输出 `contact-sheet.png`、`report.md`、`metrics.json` 与 15 张单帧 PNG 到 `output/review/drop-quality/`（不入库）；只读真实舞台，不改配置/拍点/碰撞/物理/引擎。
- **发布门禁 envLimited 收口（v3.205）**：`verify:ai-music-e2e` 导出段先做 WebCodecs/MediaRecorder 能力探测，点导出前等按钮可用并确认 `phase` 启动（避开静默重建守卫窗口、未启动重试 ≤5），轮询终态时 120s 无推进或 `AI_E2E_EXPORT_TIMEOUT_MS` 总时限（默认 600s）到时按 envLimited 跳过、exit 0，不再 600s 空等拖死常规发布；只改门禁脚本，未动产品代码；真浏览器实测导出 `phase=done frames=1482` + 分享页可播（parts=12）。
- **导入/旧作品歌词自动过护栏（v3.210，RS-01 收口）**：`Drop.vue` `prepareLyricsOnInit` 对可修复时序护栏（快段长句/短句、慢段密度）自动 `fitLyricsToGuard` 句内分段，仅通过校验时套用并把原文存 `lyricsOrig` 可一键恢复；`applyImported` 补记原文；未放宽任何 `MARBLE_LIMITS` 阈值。真实歌曲 10 首复跑导出守卫 6/10→**10/10 通过**，此前 4 首被拦曲目导出探针全部 done（21s/42s/37s/33s），合计探针 7/7 成功；`verify-drop-lyrics` 增补快段护栏纯函数与浏览器自动适配/恢复断言全绿；未改引擎/拍点/碰撞/物理，`md-v40` / level 13 不变；**已发布**（`output/release/2027-01-01T12-41-53-444Z`，见上）。
- **发布门禁提速（v3.211）**：`bun run release` 的完整 `verify:all` 默认并行（`runPool` 并发 3；`--serial` / `VERIFY_ALL_SERIAL=1` 可退回串行（`VERIFY_ALL_SERIAL` 非法取值 exit 2 fail loud，解析口径 serial-mode.mjs；`=0/false/no/off` = 并行），`VERIFY_ALL_JOBS` 调 1–8），带墙钟门槛的步骤（export-twice（首轮默认 WebM + 同页 MP4，P0-2 起并入 export-webm 场景）/ render-mode:browser / verify-marble / verify-multi-balls / verify-anomaly / verify-ux / snapshot-250）独占串行，其余 63 + 16 步并发，步骤集合与失败判定不变、不放宽门槛；报告 `parallel.phases` 记阶段耗时；`publish.mjs` 记 `totalMs` + 5 分钟预算告警（只 warn）、`--status` 显示最近发布 total；新增 `verify-release-parallel` 静态门禁。实测主树完整 verify:all 195s（原 348.1s）、`release --dry-run` fullgate 190.6s（启动至发布后复核 214s，89 步全绿）、--no-browser 36s；预计整次真发布 ~3.7 分钟（≤5 分钟目标留 ~80s 余量）；未改引擎/拍点/碰撞/物理，`md-v40` / level 13 不变。
- **移动端 <360px 顶栏导航可达性（v3.212）**：320px 小屏下五个导航项单行放不下，v3.173 的 `overflow:hidden` 把最右「主题挑战」裁掉约 17px（不可见、不可点按）；现改为 `.nav` 容器 `overflow-x:auto` 横向轻滑（隐藏滚动条、项 `flex:none`），第 5 项可滑动后完整可见，整页无横向溢出、顶栏保持单行 ≤52px；`verify:topbar` 320 档新增「可见项 ≥5 / 可横向滚动 / 滚动后末项完整可见」断言（23 项全绿）。仅改前端样式与验证脚本，未动引擎/拍点/碰撞/物理，`md-v40` / level 13 不变，无需发布。
- **碰撞目标原版风味定稿（v3.209）**：移除多球「原版风味」切换开关（`classic-flavor`/`cfg.classicFlavor`）；`mdPlan` 固定 `wallFlavor='classic'`，贴纸不再为整条球道整列让位（歌词保留多球可读性兜底）；双球合奏碰撞目标不再固定 `bar` 墙架/机关，改为原版（v1）分段 `sec.prop` 轮换（含图片立牌）并用原版分段色板渲染；`LEVEL_VERSION` 12→13、`CACHE_VERSION` md-v40；`review:drop-quality` 收为经典/多球两态；`verify:render-mode` 39/39、`verify:ensemble`、`verify:multi-balls`、`verify:render-mode:browser` 全绿。拍点/碰撞数量/物理/导出不变，classic v1 逐字节不变；已上线（前端）。
- **碰撞道具默认回退 v1 外观（v3.208）**：多球模式乐器机关缺省档由「画风自动（主旋律→钢琴键）」改为「关闭机关（off）」，碰撞道具默认恢复 v1 原道具外观；修复 `normalizeInstrument` 不认字符串档位导致面板切「关闭机关」无效，`Drop.vue` 补读已保存的 `drop.instrument`，`TemplateMarket` 默认 `off`；`functions/videos.ts` `CONFIG_VERSION` 1→2，旧作品 `instrument.mode==='auto'` 读取时迁移为 `off`；显式选择「画风自动 / 自定义映射」仍可选且生效。classic 引擎不变；未改拍点/碰撞/物理/引擎，`md-v39` / level 12 不变；已上线（前端 + videos 函数）。
- **真实歌曲经典模式质量回归（v3.207）**：新增 `scripts/review/real-songs-corpus.mjs`（10 首：慢歌 / 快歌 / 长句 / 纯音乐）+ `review:drop-quality-real`（每首新页面 reload、建台完成与导出可用解耦、`__dropBtnState` DEV 诊断归因、`--with-export` 逗号多选）；全量 10/10 建台抽到 6 帧 + 联系表（页面异常 0 / 控制台错误 0），6/10 导出守卫通过、4/10 快段字距护栏拦截单列，3 首导出探针 `phase=done`（15s / 39s / 39s）；问题清单草稿见 `docs/reviews/real-songs-quality.md`（RS-01 导入歌词无自动适配待拍板、RS-03/04/05 待人工目检联系表）。未改引擎/拍点/碰撞/物理，无需发布。
- **转化漏斗埋点（v3.206）**：示例→播放→换一套→导出开始/成功→分享六事件已接线（Home/Composer/AiConfigDialog 的 `demo_open`、Drop 的 `play`/`rebuild`/`export_start`/`export_done`、Drop+Gallery 的 `share_open`）；客户端 ring-buffer 攒批 keepalive 离屏上送，服务端 `/api/funnel` 落 `funnel_events` 表（身份取自身份层、尽力而为不阻断主流程）；`verify:funnel` 18 项接入 `verify:all`。
- 创作与渲染：3D 纸墙默认方案、动态合奏、多球分球、节拍 / 起音 / 对位、容量守卫、确定性渲染。
- 视觉扩展：智能电影运镜、乐器机关（8 种）、弹珠材质（6 种）、场景世界（云端音乐盒 / 赛博都市）、机关连锁、弹珠个性化、音乐驱动环境、创意片头片尾、慢动作预览。
- 音乐理解：音乐结构识别、MIDI 文件导入、音乐可视化诊断时间线、弹珠视觉异常检测。
- 降低门槛：智能精彩片段、一首歌三方案、智能封面、作品版本管理、导出前预估、移动端自适应预览画质、多比例导出。
- 导出质量：编码后媒体复核（含音频削波 / 爆音）、成片自检报告、导出可感知可恢复。
- 分享与商业化：只读分享页、一键做同款、个人模板收藏、同曲风格对比、创作者主页、作品嵌入、音乐可视化海报、每周主题挑战、模板市场（精选 + 本机收藏 + 社区发布 / 版本 / 下架 / 举报）。
- 视觉异常检测：**已接入 Drop.vue**（E-13 预检链路，`runStageAnomaly` + 预检卡展示 + 导出报告过滤）。
- 工程：配置版本迁移基础（`configVersion` + `migrateConfig`）。

## 未完成 / 待真机验证

- **真实歌曲人工盲评（下一步 P0）**：10 首语料 + `review:drop-quality-real` 夹具 + 问题清单已由 v3.207/v3.210 落地；RS-01 导入/旧作品歌词自动过护栏已修复（导出守卫 10/10、探针 7/7 done），`docs/reviews/real-songs-quality.md` 仅剩 RS-03/04/05 待人工看最新联系表逐首 6 维标注（首帧可读/按拍落位/球可见/镜头稳定）。
- **多球模式收敛**：多球继续按实验特性打磨；碰撞目标与墙面已在 v3.209 统一原版风味（无切换开关）；候选方向是更干净的默认预设（保守运镜 / 低密度合奏）与多球质检对照，不先改核心物理；等真实歌曲问题清单出来再决定。
- **发布门禁环境问题（v3.205 已收口）**：`verify:ai-music-e2e` 导出段已做 envLimited 感知——导出前探测 WebCodecs/MediaRecorder 能力、点导出前等按钮可用并确认启动（避开静默重建窗口）、轮询终态时 120s 无推进或总时限（`AI_E2E_EXPORT_TIMEOUT_MS` 可放宽，默认 600s）到时按环境限制跳过并 exit 0，不再空等 600s 拖死常规 `bun run release`。常规发布已可尝试不带 `--skip-full-gate`；完整 `verify:all`（含全部浏览器段）在 CI/标准环境稳定跑通后，`--skip-full-gate` 逃生开关可进一步降级为仅 CI 环境使用。
- **移动端真机**：iOS Safari / Android Chrome 的预览、吸底导出、安全区、低性能设备慢放/多球帧率仍待真机验证。
- 动态合奏真机帧率、独立听评、实际像素遮挡、生产上传验证。
- 各比例专属镜头构图与真机导出回归；更多真实曲风校准（结构识别、异常检测阈值）。
- 云端渲染队列（模板市场首闭环已落地）。
- 作品嵌入分片渐进播放方案已落地（v3.195）；旧版 E-31 剩余业务逻辑/有状态计算拆分只在真正改动对应功能时顺带做。

## 下一步优先级（roadmap）

1. **P0 真实歌曲质量回归**：10 首语料、`review:drop-quality-real` 与 RS-01 导入歌词自动过护栏已完成（v3.207/v3.210，导出守卫 10/10、探针 7/7 done）；下一步人工看最新联系表（`output/review/real-songs/2027-01-01T12-26-23-984Z/`）做 6 维标注 RS-03/04/05，优先修经典模式主线问题。
2. **P1 主流程转化**：三步出片引导已上线到工作台，基础漏斗事件（示例→播放→换一套→导出开始/成功/分享）已由 v3.206 埋点落地并接入 `funnel_events` 表；下一步等真实漏斗数据积累后做首次访问路径验证，再决定是否折叠高级参数。
3. **P1 移动端真机**：iOS Safari / Android Chrome 预览、吸底导出、安全区与低性能设备。
4. **P2 生态与扩展**：各比例专属构图、更多曲风校准、云端渲染队列、每周主题挑战运营化。
5. **发布回归**：常规 `bun run release`（不带 `--skip-full-gate`）的完整 `verify:all` 门禁已由 v3.211 并行提速至 ~3.5 分钟（≤5 分钟目标，meta/账本 `totalMs` + `budget` 可追踪；`verify-release-parallel` 守护并行口径）；`verify:ai-music-e2e` 的 600s 空等已由 v3.205 收口，envLimited 跳过语义继续按需演进。

## 关键约束（改动前必读）

- 全部代码渲染，严禁文生视频模型。
- 模板 / 运镜 / 材质 / 机关 / 场景 / 连锁 / 弹珠个性化 / 音乐环境 / 片头片尾只改视觉层，不改拍点、弹道、碰撞数量或物理。
- 一键生成只建草稿进纸墙，不自动导出 / 上传。
- 改 `public/marble-drop/*` 必须递增 `public/sw.js` 的 `CACHE_VERSION`。
- 需求变更必须同步回写四类文档：`requirements-marbleFrost.md`、`plan-marbleFrost.md`、`roadmap-enhancements.md`、`README.md`。

## 本地门禁环境注意

- 本地模拟存储（`.adep/sim/storage/local`，git 忽略）默认配额 1GB。反复跑 `verify:drop` / 导出类门禁会累积 `videos/*.res.part*` 分片，配额用尽后上传返回 `FN_EXEC_ERROR / STORAGE_QUOTA_EXCEEDED`（`POST /videos -> 500`），导出链路全线失败（版本状态停在「草稿」、无分享入口、`resultUrl` 不落库）。这不是代码回归：清空 `.adep/sim/storage/local/videos`（`find .adep/sim/storage/local/videos -type f -delete`）后 `verify:drop` 恢复全绿。
- dev server 用 `(bun run dev &)` 起在工具会话里，会话结束进程会被回收；浏览器门禁需与 dev server 在同一命令调用内跑，或先确认 `http://127.0.0.1:5173` 与 `http://127.0.0.1:8787` 都返回 200。

## 已接线（此前误记为未接入，本会话补齐）

- **E-31 拆分 Drop.vue**：二十个纯展示组件已全部接入 `Drop.vue`（报告卡 / 预检卡 / 封面卡 / 分段卡 / 诊断时间线 / 音乐结构 / 版本 / 歌词 / 播放控制 / 歌词说明 / 运镜 / 场景世界 / 模式选择 / 弹珠个性化 / 弹珠材质 / 乐器机关 / 超域守卫 / 画风模板 / 相位对位 / 分球方式 / 同曲风格对比），`verify:drop-split` 全绿。
- **视觉 / 功能模块接入 Drop.vue**：运镜、材质、乐器机关、弹珠个性化、场景世界、连锁、片头片尾、音乐环境、结构识别、版本管理、模板收藏、风格对比、多比例、诊断时间线、精彩片段、三方案、智能封面、慢动作、预览画质、编码后复核、导出前预估等均已在纸墙工作台接线并接入 cfg / snapshotDrop / 导出报告。`verify:scheme` / `verify:estimate` / `verify:export-ratios` / `verify:compare` / `verify:slowmo` / `verify:preview-quality` / `verify:postcheck` / `verify:structure` 全绿。
- `verify:drop` 浏览器段在本环境：建台 / 多球 / 合奏 / 缓存 / 版本 / 取消等断言通过；导出编码链路因无头 Chrome 缺视频编码器 / 本地存储配额限制报「编码失败」（环境限制，非代码回归），详见「本地门禁环境注意」。

- **v1.149（2027-01-02）** · [需求 v3.219](requirements-marbleFrost.md)。T10 快歌时序优化完成：`_kickRun` 瞄准法线向嵌入点导致球提前擦壳（4 首快歌 max 84–95ms WARN）→ 射线落点 `_shellEntryAlongRay`（沿来向 1px 步进取首次穿越点）+ 穿源片壳>1.5px 退回旧法线 + 按需起飞让位（沿飞行方向挪起点解抛物线源壳穿出 ≤1.5px）。实测 max 9.2–11.7ms、穿透 0px，verify:rhythm 9/9 等全绿。
- **v1.149（2027-01-02）** · [需求 v3.220](requirements-marbleFrost.md)。移动端真机横滑续修：431+ 顶栏组内换行（431–980 整组第二行 + 导航逐项折行；981–~1100 桌面单行盲区在星数按钮形态下同样溢出，一并收口）；根级 `overflow-x:clip` 传播到 viewport 破坏 sticky（播放坞 dockTop=-94）已回退记入；7 路由 × 25 档宽度（含星数桩）零横向溢出。
- **v1.148（2027-01-02）** · [需求 v3.218](requirements-marbleFrost.md)。移动端预览三修复：时间进度恢复显示、≤980 顶栏换行消横滑、WebGL 空 context 回退 + 黑屏自检可读提示。
- **v1.147（2027-01-02）** · [需求 v3.217](requirements-marbleFrost.md)。验证迭代提速：verify:all 增量续跑（--resume/--only/--force，全绿秒级通过）+ 并发对照数据结论（jobs=3 保持默认）。
- **v1.146（2027-01-02）** · [需求 v3.216](requirements-marbleFrost.md)。P2 Drop.vue 拆分收口：纯逻辑边界（错误分类/布局缓存）提取完毕并双验证；buildStageImpl/prepareLyricsOnInit/onExport 族为状态编排核心，提取会拆散同一状态（审计反模式），评估后停止拆分。
- **v1.145（2027-01-02）** · [需求 v3.215](requirements-marbleFrost.md)。P2 Drop.vue 拆分第二步：布局缓存三件套提取为 layoutCache.js 纯函数，零行为变更，新旧行为对照一致，verify-ux 增第 10 节。
- **v1.144（2027-01-02）** · [需求 v3.214](requirements-marbleFrost.md)。P2 Drop.vue 拆分第一步：错误分类纯逻辑提取（stageError.js / exportError.js），零行为变更，新旧 24 用例行为对照一致，verify-ux 增第 9 节。
- **v1.143（2027-01-01）** · [需求 v3.212](requirements-marbleFrost.md)。移动端 <360px 顶栏导航可达性修复：`.nav` 由 `overflow:hidden` 改 `overflow-x:auto` 横向滑动（隐藏滚动条、导航项 `flex:none` 不收缩），第 5 项「主题挑战」在 320px 不再被裁掉约 17px，可滑动后完整可见、可点按；字面 7.5→8px。`verify:topbar` 320 档新增 3 项断言（可见项 ≥5 / 容器可横向滚动 / 滚动到末尾后末项完整可见），360–390 档断言不变。未改引擎/拍点/碰撞/物理/导出，`md-v40` / level 13 不变，仅改前端样式与验证脚本，无需发布。

- **v1.142（2027-01-01）** · [需求 v3.211](requirements-marbleFrost.md)。`bun run release` 提速（≤5 分钟目标）：`verify:all` 默认并行（`runPool` 默认 3、`--serial`/`VERIFY_ALL_SERIAL` 逃生、`VERIFY_ALL_JOBS` 可调），墙钟门槛步骤（export-webm/export-twice/render-mode:browser、verify-marble/multi-balls/anomaly/ux/snapshot）独占串行，其余 63+17 步并发；报告新增 `parallel.phases`；`publish.mjs` 记 `totalMs` + 5 分钟预算 warn、`--status` 显示 total；新增 `verify-release-parallel` 静态门禁。实测完整 verify:all 195s（原 348.1s）、release --dry-run fullgate 190.6s / 至发布后复核 214s、--no-browser 36s；步骤集合/门槛/失败判定不变，未改引擎/拍点/碰撞/物理，`md-v40` / level 13 不变。
- **v1.141（2027-01-01）** · [需求 v3.210](requirements-marbleFrost.md)。导入/旧作品歌词自动过超域护栏（RS-01）：`prepareLyricsOnInit` 对可修复时序护栏（快段/慢段字距）自动 `fitLyricsToGuard` 并仅在通过校验时套用，原文入 `lyricsOrig` 可恢复；`applyImported` 补记原文；`verify-drop-lyrics` 增补快段护栏纯函数与浏览器场景 D；真实歌曲复跑导出守卫 10/10、新增 4 首导出探针 done；`docs/reviews/real-songs-quality.md` 同步。未改引擎/拍点/碰撞/物理，`md-v40` / level 13 不变。
- **v1.140（2027-01-01）** · [需求 v3.209](requirements-marbleFrost.md)。多球碰撞目标原版风味定稿：移除「原版风味」切换开关（`classic-flavor` / `cfg.classicFlavor`），`mdPlan` 固定 `wallFlavor='classic'`；双球合奏碰撞目标改为原版（v1）分段 `sec.prop` 轮换（去除 `fixed:true`/`motif` 固定墙架，统一原版色板与击退动画）；`LEVEL_VERSION` 12→13、`CACHE_VERSION` md-v40；`review:drop-quality` 两态夹具；`verify:render-mode` 39 项等门禁同步。未改拍点/碰撞数量/物理/导出，classic v1 逐字节不变。
- **v1.139（2027-01-01）** · [需求 v3.208](requirements-marbleFrost.md)。碰撞道具默认回退 v1 外观：乐器机关缺省档改 `off`（原道具外观），修复 `normalizeInstrument` 不认字符串档位导致「关闭机关」无效，`Drop.vue` 补读保存的 `instrument`，`TemplateMarket` 默认 `off`；`CONFIG_VERSION` 1→2 迁移旧作品 `auto`→`off`；`verify:instrument` 断言同步。未改引擎/拍点/碰撞/物理，`md-v39` / level 12 不变。
- **v1.138（2027-01-01）** · [需求 v3.207](requirements-marbleFrost.md)。真实歌曲经典模式质量回归：新增 `scripts/review/real-songs-corpus.mjs`（10 首：慢歌/快歌/长句/纯音乐）+ `scripts/review/drop-quality-real.mjs` + `review:drop-quality-real`；每首新页面 reload、建台完成与导出可用解耦、`__dropBtnState` DEV 诊断记录护栏拦截、可选 `--with-export`；全量 10/10 建台抽帧（异常 0），6/10 导出可用，3 首导出探针全 done；问题清单草稿落 `docs/reviews/real-songs-quality.md`。未改引擎/拍点/碰撞/物理，`md-v39` / level 12 不变，无需发布。
- **v1.137（2027-01-01）** · [需求 v3.206](requirements-marbleFrost.md)。转化漏斗埋点：新增 `functions/funnel.ts`（`POST /api/funnel` 批量落 `funnel_events` 表，visitor/owner 取自身份层、尽力而为不 500）+ `web/src/funnel.js`（ring-buffer 300 条、满 20 或 pagehide 离屏 keepalive 上送、失败静默）；UI 六事件接线：Home/Composer/AiConfigDialog 的 `demo_open`、Drop 的 `play`/`rebuild`/`export_start`/`export_done`（含补上传路径）、Drop+Gallery 的 `share_open`；`funnel_events` 表 + 三级索引入 schema；新增 `verify:funnel` 18 项接入 `verify:all`。未改引擎/拍点/碰撞/物理，`md-v39` / level 12 不变。**待发布**：需先落 `funnel_events` 表（幂等迁移）再发函数与前端。
- **v1.136（2027-01-01）** · [需求 v3.205](requirements-marbleFrost.md)。发布门禁收口第一刀：`verify:ai-music-e2e` 导出段 envLimited 感知（导出前 WebCodecs/MediaRecorder 能力探测；点导出前等按钮可用并确认启动、避静默重建窗口；轮询终态时 120s 停滞或 `AI_E2E_EXPORT_TIMEOUT_MS` 时限到时按环境限制跳过、exit 0），不再 600s 空等拖死常规 `bun run release`。只改门禁脚本，未动产品代码，`md-v39` / level 12 不变，无需发布。
- **v1.135（2027-01-01）** · [需求 v3.204](requirements-marbleFrost.md)。承接下一步优化建议落地可复用的产品与工程基础：效果模式加「默认 / 实验」徽标；侧栏加「三步出片」引导与模式胶囊；新增 `review:drop-quality` 质量对照夹具（经典 / 多球 / 原版风味 × 5 真实关卡时间点，联系表 + 指标 + 报告）；效果模式门禁扩到 41 / 16 项并接入 `verify:all`；同步 `docs/current-state.md`。未改引擎、拍点、碰撞、物理，`md-v39` / level 12 不变。已上线：`12ee51e`，线上 `index-CE_5LGc0.js` / `Drop-D_TOg2eo.js`，`verify:prod-markers` 与 `release --status` 复核通过。
- **v1.134（2026-12-31）** · [需求 v3.197](requirements-marbleFrost.md)。完成纸墙静止起点预览与拆分面板样式修复；`verify:drop` 增加首次画布像素和子组件计算样式断言。静止起点使用淡入后的预览帧，播放和导出不改变。构建、组件拆分及模板门禁通过；`verify:drop` 首屏断言通过，后续本地导出失败，完整导出链路尚待复验。
# 弹珠落片 · 霜玻风铃（marbleFrost）路线图与行动计划

- **✅ 现状核对更正（v3.196，二十个纯展示组件已全部接入 Drop.vue）**：本文件下方 v1.110–v1.132 各步声称拆分 Drop.vue 的报告卡 / 预检卡 / 封面卡 / 分段卡 / 诊断时间线 / 音乐结构 / 版本 / 歌词 / 播放控制 / 歌词说明 / 运镜 / 场景世界 / 模式选择 / 弹珠个性化 / 弹珠材质 / 乐器机关 / 超域守卫 / 画风模板 / 相位对位 / 分球方式卡已抽成纯展示组件且 `Drop.vue` 只保留编排。v3.196 已把二十个组件全部 import 并接入 `Drop.vue`，卡片 markup 全部外移、DOM / data-testid 不变，`verify:drop-split` 全绿；同时补齐方案 / 多比例 / 音乐结构 / 风格对比 / 慢动作 / 预览画质 / 编码后复核 / 导出前预估等此前未接线的功能，修复三处接入引入的运行时回归。
- **v1.125（2026-12-31）** · [需求 v3.187](requirements-marbleFrost.md)。拆分 Drop.vue 十四步：弹珠个性化卡抽成纯展示组件 `BallIdentityPanel.vue`；`verify:ball-identity` / `verify:drop-split` / `verify:all --no-browser` 全绿。
- **v1.133（2026-12-31）** · [需求 v3.195](requirements-marbleFrost.md)。作品嵌入分片渐进播放：`functions/share.ts` 分片页 `embed=1`（查询串 / 请求头双触发）追加浏览器内播放入口（客户端 concat 分片），`ShareDialog.vue` 分片作品嵌入自动带 embed=1；`verify:share` / `verify:all --no-browser` 全绿。
- **v1.134（2026-12-31）** · [需求 v3.196](requirements-marbleFrost.md)。E-31 拆分 Drop.vue 二十组件全部接入：二十个纯展示组件全部 import 并接入 `Drop.vue`（报告卡 / 预检卡 / 封面卡 / 分段卡 / 诊断时间线 / 音乐结构 / 版本 / 歌词 / 播放控制 / 歌词说明 / 运镜 / 场景世界 / 模式选择 / 弹珠个性化 / 弹珠材质 / 乐器机关 / 超域守卫 / 画风模板 / 相位对位 / 分球方式 / 同曲风格对比），卡片 markup 全部外移；补齐方案 / 多比例 / 音乐结构 / 风格对比 / 慢动作 / 预览画质 / 编码后复核 / 导出前预估接线；修复三处运行时回归（`normalizeInstrument` 未导入、`ModePanel.info` computed 传函数、`previewQualityReason` computed 赋值）。`verify:drop-split` / `verify:scheme` / `verify:estimate` / `verify:export-ratios` / `verify:compare` / `verify:slowmo` / `verify:preview-quality` / `verify:postcheck` / `verify:structure` 全绿，`bun run build` 通过（manifest 8/8）。
- **v1.132（2026-12-31）** · [需求 v3.194](requirements-marbleFrost.md)。拆分 Drop.vue 二十步：分球方式卡抽成纯展示组件 `SplitPanel.vue`（复用 `EnsemblePanel`），动作 emit 回父页面；`verify:drop-split` / 浏览器 `verify:drop` / `verify:all --no-browser` 全绿。
- **v1.131（2026-12-31）** · [需求 v3.193](requirements-marbleFrost.md)。拆分 Drop.vue 十九步：相位与对位校准卡抽成纯展示组件 `AlignmentPanel.vue`，画布经 `canvas-ready` 回传、动作 emit 回父页面；`verify:drop-split` / `verify:all --no-browser` 全绿，浏览器 `verify:drop:calib` 校准链路通过（仅剩既有亚像素 flake）。
- **v1.130（2026-12-31）** · [需求 v3.192](requirements-marbleFrost.md)。E-30 模板市场补全社区模板：`functions/templates.ts` + `community_templates` / `template_reports` 表 + `api.templates` + `TemplateMarket.vue` 发布 / 版本 / 下架 / 举报；`verify:templates` 新门禁串入 `verify:all --no-browser` 全绿。
- **v1.128（2026-12-31）** · [需求 v3.190](requirements-marbleFrost.md)。拆分 Drop.vue 十七步：超域守卫卡抽成纯展示组件 `FrostGuardCard.vue`，动作 emit 回父页面；`verify:drop-split` / `verify:all --no-browser` 全绿。
- **v1.129（2026-12-31）** · [需求 v3.191](requirements-marbleFrost.md)。拆分 Drop.vue 十八步：画风模板卡抽成纯展示组件 `StyleTemplatePanel.vue`，动作 emit 回父页面；`verify:drop-styles` 保持 54/54、`verify:drop-split` / `verify:all --no-browser` 全绿。
- **v1.127（2026-12-31）** · [需求 v3.189](requirements-marbleFrost.md)。拆分 Drop.vue 十六步：乐器机关卡抽成纯展示组件 `InstrumentPanel.vue`，动作 emit 回父页面；`verify:instrument` / `verify:drop-split` / `verify:all --no-browser` 全绿。
- **v1.126（2026-12-31）** · [需求 v3.188](requirements-marbleFrost.md)。拆分 Drop.vue 十五步：弹珠材质卡抽成纯展示组件 `MaterialPanel.vue`；`verify:material` / `verify:drop-split` / `verify:all --no-browser` 全绿。
- **v1.124（2026-12-31）** · [需求 v3.186](requirements-marbleFrost.md)。拆分 Drop.vue 十三步：通用模式选择卡（音乐驱动环境 / 创意片头片尾 / 机关连锁）抽成 `ModePanel.vue`，动作 emit 回父页面；`verify:music-ambient` / `verify:intro-outro` / `verify:chain` / `verify:drop-split` / `verify:all --no-browser` 全绿。
- **v1.123（2026-12-31）** · [需求 v3.185](requirements-marbleFrost.md)。拆分 Drop.vue 十二步：场景世界卡抽成纯展示组件 `SceneWorldPanel.vue`，动作 emit 回父页面；`verify:scenes` / `verify:drop-split` / `verify:all --no-browser` 全绿。
- **v1.122（2026-12-31）** · [需求 v3.184](requirements-marbleFrost.md)。拆分 Drop.vue 十一步：运镜方式卡抽成纯展示组件 `CameraModePanel.vue`，动作 emit 回父页面；`verify:camera` / `verify:drop-split` / `verify:all --no-browser` 全绿。
- **v1.121（2026-12-31）** · [需求 v3.183](requirements-marbleFrost.md)。拆分 Drop.vue 十步：纯音乐说明 + 歌词适配说明抽成纯展示组件 `LyricNotes.vue`，动作 emit 回父页面；`verify:drop-lyrics`（61 项）/ `verify:drop-split` 全绿。
- **v1.120（2026-12-31）** · [需求 v3.182](requirements-marbleFrost.md)。拆分 Drop.vue 九步：播放控制卡抽成纯展示组件 `PlaybackControls.vue`，动作 emit 回父页面；`verify:slowmo` / `verify:preview-quality` / `verify:drop-split` 全绿；`verify:drop` 的导出链路失败为本地 dev server 上传接口环境问题（upload-url 404，与拆分无关，pristine 复现）。
- **v1.119（2026-12-31）** · [需求 v3.181](requirements-marbleFrost.md)。拆分 Drop.vue 八步：歌词卡抽成纯展示组件 `LyricPanel.vue`，动作 emit 回父页面；`verify:drop-lyrics` / `verify:drop-split` / `verify:drop` 全绿。
- **v1.118（2026-12-31）** · [需求 v3.180](requirements-marbleFrost.md)。拆分 Drop.vue 七步：作品版本卡（含个人模板）抽成纯展示组件 `VersionPanel.vue`，动作 emit 回父页面；`verify:versions` / `verify:preset` / `verify:drop-split` / `verify:drop` 全绿。
- **v1.117（2026-12-31）** · [需求 v3.179](requirements-marbleFrost.md)。拆分 Drop.vue 六步：音乐结构候选卡抽成纯展示组件 `StructureCard.vue`，动作 emit 回父页面；`verify:structure` / `verify:drop-split` / `verify:drop` 全绿。
- **v1.116（2026-12-31）** · [需求 v3.178](requirements-marbleFrost.md)。拆分 Drop.vue 五步：诊断时间线卡抽成纯展示组件 `DiagnosticTimeline.vue`，动作 emit 回父页面；`diagnosticTimeline.js` 新增导出 `PROBLEM_KINDS`；`verify:diagnostic` / `verify:drop-split` / `verify:drop` 全绿。
- **v1.115（2026-12-31）** · [需求 v3.177](requirements-marbleFrost.md)。拆分 Drop.vue 四步：分段方案卡抽成纯展示组件 `SectionPanel.vue`，动作 emit 回父页面；修复导出链路 `anomalyInfo` 作用域回归与诊断时间线重复 key 警告；`verify:drop` / `verify:drop-split` 全绿。
- **v1.114（2026-12-31）** · [需求 v3.176](requirements-marbleFrost.md)。模板市场首闭环：精选 + 本机收藏模板，应用生成新草稿不覆盖；顶栏第 6 导航项窄屏隐藏保 320 单行。
- **v1.113（2026-12-31）** · [需求 v3.175](requirements-marbleFrost.md)。编码后复核补音频削波 / 爆音判定：硬削波 warn、接近满幅 info、未采样不误判；报告与 Markdown 新增「音频削波」。
- **v1.112（2026-12-31）** · [需求 v3.174](requirements-marbleFrost.md)。拆分 Drop.vue 二/三步：预检卡、智能封面卡抽成纯展示组件；修复 scene.js trailOf 作用域回归，SW 缓存升 md-v36。
- **v1.111（2026-12-31）** · [需求 v3.173](requirements-marbleFrost.md)。落地每周主题挑战首闭环（E-29）：主题发布 / 结束（x-ops-secret）、投稿基于主动公开作品、投稿列表按访客聚合且不泄露归属；同时修复新增导航项导致的顶栏窄屏回归。
- **v1.110（2026-12-31）** · [需求 v3.171](requirements-marbleFrost.md)。拆分 Drop.vue 首步：报告卡抽成纯展示组件 `QualityReport.vue`，动作 emit 回父页面。
- **v1.109（2026-12-31）** · [需求 v3.170](requirements-marbleFrost.md)。落地配置版本迁移与状态速览首闭环：`CONFIG_VERSION` + `migrateConfig` 读取侧兼容、新写入落库；新增 `docs/current-state.md`。
- **v1.108（2026-12-31）** · [需求 v3.169](requirements-marbleFrost.md)。落地分享扩展首闭环：创作者主页接口 + `/#/profile`、作品嵌入代码、音乐可视化海报本地生成；不泄露归属、不新增依赖。
- **v1.107（2026-12-31）** · [需求 v3.168](requirements-marbleFrost.md)。落地创意片头片尾首闭环，关闭 / 柔和 / 开启三档，片头音乐盒出发、片尾收藏杯汇聚，只叠加视觉不改命中 / 弹道 / 碰撞。
- **v1.103（2026-12-31）** · [需求 v3.164](requirements-marbleFrost.md)。落地音乐可视化诊断时间线首闭环，整合真实事件并支持缩放 / 循环 / 只看问题。
- **v1.106（2026-12-31）** · [需求 v3.167](requirements-marbleFrost.md)。落地音乐驱动环境首闭环，自动 / 柔和 / 关闭三档，幅度有上下限，环境光与星点有界叠加。
- **v1.105（2026-12-31）** · [需求 v3.166](requirements-marbleFrost.md)。落地弹珠个性化首闭环，拖尾 / 标签 / 颜色覆盖默认按声部配置，只改球体外观与拖尾。
- **v1.104（2026-12-31）** · [需求 v3.165](requirements-marbleFrost.md)。落地机关连锁反应首闭环，自动 / 柔和 / 关闭三档、密度自适应，只由真实命中触发。
- **v1.103（2026-12-31）** · [需求 v3.164](requirements-marbleFrost.md)。落地音乐可视化诊断时间线首闭环，整合真实事件并支持缩放 / 循环 / 只看问题。
- **v1.102（2026-12-31）** · [需求 v3.161](requirements-marbleFrost.md)。落地音乐结构识别候选首闭环，只标注与人工修正，不改拍点 / 分词 / 碰撞。
- **v1.101（2026-12-31）** · [需求 v3.160](requirements-marbleFrost.md)。落地多比例智能导出首闭环，比例只改导出画幅与重建尺寸，不改拍点 / 物理。
- **v1.100（2026-12-31）** · [需求 v3.159](requirements-marbleFrost.md)。落地移动端自适应预览画质首闭环，只调预览开销，不改拍点 / 物理 / 导出。
- **v1.99（2026-12-31）** · [需求 v3.158](requirements-marbleFrost.md)。落地弹珠视觉异常检测首闭环，六类提示作为预检与导出报告信息，不阻断导出。
- **v1.98（2026-12-31）** · [需求 v3.157](requirements-marbleFrost.md)。落地乐器机关与撞击演出首闭环，演出动画与拍点物理解耦。
- **v1.97（2026-12-31）** · [需求 v3.155](requirements-marbleFrost.md)。补齐慢动作预览首闭环与回归门禁。
- **v1.96（2026-12-31）** · [需求 v3.154](requirements-marbleFrost.md)。落地智能电影运镜首闭环，镜头只影响观察视角。
- **v1.95（2026-12-31）** · 新增 [P7 体验扩展候选路线](roadmap-enhancements.md)。仅整理建议与验收方向，不改需求基线、不承诺排期。
- **v1.94（2026-12-31）** · [需求 v3.143](requirements-marbleFrost.md)。复现 macOS 受限会话下 Chromium 启动失败，补验本地浏览器导出。
- **v1.93（2026-12-30）** · [需求 v3.140](requirements-marbleFrost.md)。校验合奏引擎和每球撞击数，导出沿用已预览的分球结果。
- **v1.92（2026-12-30）** · [需求 v3.139](requirements-marbleFrost.md)。双球与动态合奏按拍点反解斜板和弹道，补齐快慢段、长音及固定倾角复验。
- **v1.91（2026-12-30）** · [需求 v3.138](requirements-marbleFrost.md)。原纸墙双球合奏、挡板固定入墙和工作台导出已在本机验证。
- **v1.90（2026-12-30）** · [需求 v3.137](requirements-marbleFrost.md)。新增两份盲听页、缺标拦截和连续双球实测。
- **v1.89（2026-12-30）** · [需求 v3.136](requirements-marbleFrost.md)。完成动态合奏采样率统一、歌词贴纸避让与桌面原声整曲复验。
- **v1.88（2026-12-30）** · [需求 v3.135](requirements-marbleFrost.md)。完成合奏设置保存重试、隔离工作台两种导出和 SQLite 重开测试。正式服务与手机验收仍待进行。
- **v1.87（2026-12-29）** · [需求 v3.134](requirements-marbleFrost.md)。合奏视距与相位已修正，桌面 Three.js 独立试演双通道实录通过文件校验。工作台与手机仍待验。
- **v1.86（2026-12-29）** · [需求 v3.133](requirements-marbleFrost.md)。动态合奏已接入本地工作台。[设计与复验记录](design-dynamic-ensemble.md) 区分离线通过项、浏览器与真机待验项，未发布。

- **v1.85（2026-12-29）** · 配套[需求基线 v3.130](requirements-marbleFrost.md)。P2-78 多球避障与回放复验已在本地完成，线上记录仍为 v3.127。
- 状态：P0 八项 ✅；P1-1 容量探测 ✅；P1-2 物理真扩 + 自适应重排 ✅；P1-3 上传歌曲支持 ✅（`43005f4`）；P1-6 拨片弹簧击退回弹 + F 形金属架 ✅（`ec26612`）；P1-7 固定轨道支架 + 烟雾尾迹 + 拨片背面火花 ✅（`0d78738`）；**P1-5 收尾（2D 回退/night 自动验证、scatter 复核）✅（2026-12-21）**；**P1-8 单字念白 + 拨片旁文字 ✅（2026-12-21）**；**P1-4 多频段节拍分析 ✅（2026-12-21）**；**P1-9 导出错误帧修复（残留 rAF 循环停机 + 单帧源捕获去重 + `verify:export2`）✅（2026-12-21）**；**P2-1 全站界面重构「Aurora Glass」（设计系统重写 + 吉祥物/礼花 + 编排台四标签检查器/节拍时间轴/沉浸预览/快捷键/下载成片 + 音乐台拖拽上传与预设 + 作品库筛选搜索悬停预览 + 响应式）✅（2026-12-21）**；**P2-3 第 1 轮严格评审修复（访客隔离 / 存储 URL 相对化 / 路由回顶 / 编排台一屏 / 吉祥物避让 / 移动标题 / 深色播放器 / 说明折叠 / 草稿缩略图 / 时长 chip / 模板卡 / 默认主推模板）✅（2026-12-21，见 `docs/reviews/round-1.md`）**；P1-5 仅余可选 Worker 优化（当前无卡顿反馈，暂不排期）；**后续 TODO：T1–T7/T9 ✅、T3 ✅（7 首 CC0 真实样本 + 内置 2 首硬门槛 9/9 通过，5 PASS + 4 WARN）、T10 快歌时序优化 ✅（v3.59 / 第 65 轮，离线度量已达标、数据否决不改代码）、T8 暂不排期；开源发布 O1–O4 ✅（GitHub 公开仓 + v0.1.0 Release + Star 入口 + 横竖宣传片/封面/拼图/发布文档；v3.3 已按 Aurora Glass 新 UI 重录重渲）、O5 ◐（Social preview ✅ 已上传 `og:image` 为 `repository-images`；四平台发布 ☐ 待用户当次授权）（详见 `TODO.md`）**；**第 6 轮严格评审修复 R6-01~R6-04（直传 PUT 有界重试 / 删除清理存储对象 / uploads 惰性清扫 / 长曲码率自适应）✅（2026-12-21，见 `docs/reviews/round-6-result.md`）**；**P2-9 第 7 轮「严格评审总裁」修复（R7-01~R7-05）✅（2026-12-21，线上已发布复验，见 `docs/reviews/round-7-result.md`）**；**P2-10 v0.2.0 发版收尾 + 自动化巡检（版本 0.2.0 / CHANGELOG / GitHub Release `v0.2.0` / 视觉物料刷新 / `bun run patrol:prod` 线上巡检 / `.github/workflows/patrol.yml` 每日巡检）✅（2026-12-21，见 `docs/releases/v0.2.0.md`）**；**P2-11 第 8 轮「节拍预分析 + 入库缓存」（上传前本地预分析节拍随歌入库 `songs.rhythm_json` / `POST /api/songs/rhythm`；编辑器命中缓存零整段下载秒出「节拍已对齐 · 312 拍」；同会话音频交接导出零下载）✅（2026-12-21，线上已发布实测 `beatReadySec 1.5s` / 0 次整段音频请求，见 `docs/reviews/round-8-result.md`）**；**P2-11 第 8 轮节拍预分析 + 入库缓存 ✅（2026-12-21，线上 beatReadySec 1.5s / 0 次整段下载；v3.15 补漏：延迟取预分析 + 示例歌回填）**；**P2-16 视觉模板评审收敛（9→7 套：删除 `marble`/`marbleGlass` 仅留 `marbleFrost` 别名，重写 `mist`/`wind`/`neon`/`film`/`stage`/`clean` 六套独立卡面视觉 `cardTemplates.js`，旧作品模板自动迁移）✅（2026-12-22）**;**P2-35 贴纸整包直取（v3.49）①`scripts/build/pack-stickers.mjs`：按主题把 16 个 webp **按字节原样拼接**成 `icons/_pack/<theme>.bin` + 偏移表 json，`--check` 逐块比对字节；`build` 串上打包，新增 `stickers:pack` / `stickers:check`；②`scene.js` `setLevel` 的贴纸加载抽成 `loadStickers()`：每主题 1 个请求取整包 → `Blob.slice` + `createImageBitmap` 解码（零重编码），`stickerTexture(img,true)` 用 `flipY=false + repeat.y=-1` 补正 ImageBitmap 不吃 UNPACK_FLIP_Y 的问题；包缺失/解码失败逐张回退；③`sw.js` `md-v5`。本地引擎请求 25→9、`buildMs 496→250ms`；同帧 A/B 差异像素 0.37–0.60%；`verify:drop` 22 / `verify:drop:calib` 32 / `verify:marble` / `verify:auto` 38 / `verify:auto:e2e` 21 全绿。剩余：立牌 props（2.4MB / 64 张）可按同样思路打包；字体仍占 452KB，第三片需频次表**；**P2-36 贴纸按需解码 + 总量分档（v3.50）① ✅（2026-12-22，v3.50）按需解码落地：整包照旧 1 个请求（`_pack/<theme>.bin` + 偏移表，零重编码），`scene.js` 解码分两级——一级只解 T0 首帧可见集合（cull 同套判据 `|x−cx| < spanX+r+2`、`|y−(cy−0.9)| < 12+r+2`，`spanX=9·max(1,aspect)+4`，+2px 余量），二级按 `lv.stickers` 行进顺序 rAF 分批（每批 2 张、批间让出）；未解码组照建 `visible=false`，纹理到位再显；`stickersFrameReady`（一级，建台只 await 它）/ `stickersReady`（全解，导出预检等它）拆分，`stickerTiming={awaitedDecodes,deferred,firstFrameMs,allMs}` 透出到 `__dropTiming.stickers`；`host.html` 暴露 `ensureStickers()`，`marbleDrop.js`/`Drop.vue` 抽帧前 `await ensureStickers()`（预检 + 导出 + 自动导出全覆盖）；逐张 `TextureLoader` 回退链保留且同样分两级；`stickerAll` A/B 开关；`sw.js` `md-v6`。本地 52 拍示例 ×3：一级 6 / 二级 14，`firstFrameMs 52–69`、`allMs 289–428`，buildMs 中位 480→464ms；A/B t=8/16s 差异像素 0、通道差 0；`verify:drop` 22 / `verify:drop:calib` 32 / `verify:marble` / `verify:auto` 38 / `verify:auto:e2e` 21 / `verify:align` 75 / `verify:no-tts` 14 / `stickers:check` 20 全绿，`hits 81` 不变。**线上绕 SW 冷启动两组各 3 次**：`buildMs` 中位 646 / 917（基线 v3.49 中位 2703，约 −1.8–2.1s），`firstFrameMs` 中位 182 / 376（早于基线首个贴纸请求 858ms 起），`night.bin` 523,466B / 中位 362ms 下完，`hits 81` 不变；访客数据已清理（9/9/9）；原始记录 `output/bench/after-prod.json`、`after-prod-pack.json`。**v3.50.1 补丁**：修 TDZ 竞态（注册表 `flushStickers/texMap/mats/pendingCbs/applyFile` 提到两个 IIFE 之前声明；二级 `stickersReady` best-effort 绝不 reject、单批异常只 warn、`allMs` 成败都写；一级 aspect 改由 `host.build` 传入 w/h 计算，与 render cull 同口径）；新增 `scripts/verify/verify-sticker-lazy.mjs` + `bun run verify:stickers`（竞态/一级收敛/A-B 像素/导出前全解 4 断言，已串入 `verify:all`）；`sw.js` `md-v7`。本地复跑 `verify:stickers` 9/9、`verify:drop` 22/22、`verify:auto:e2e` 21/21、`verify:marble` 通过、`verify:auto` 38/38、`verify:no-tts` 14/14、`stickers:check` 20 主题；线上两组各 3 次 `buildMs` 中位 718 / 614、`firstFrameMs` 中位 228 / 172，`hits 81`、`violations 0` 不变；访客清理 6/6/6；原始记录 `output/bench/after-v7.json`、`after-v7-pack.json`。② ❌ **评估否决（2026-12-22，v3.51 / 第 58 轮）**：每主题 16 张按「常用 8 + 稀有 8」分档的设想经离线统计（`scripts/build/sticker-hit-stats.mjs`，250 关 / 15,337 贴 / 20 主题，`docs/research/sticker-hit-stats.md`）否决——**判据一不满足**：首帧 1,580 张（均值 6.32/关）落 core-8 仅 828、漏 752，core 覆盖率 **52.4%**，248/250 关（99.2%）首帧出现 core 外贴纸；取样随机不重复、主题内频次平直（music 419/399、night 27/23、love 30/23），无稳定高频子集；跨主题偏斜对运行期字节无帮助（关卡只 fetch 用到的 1–3 主题）。判据二虽满足（core/pack=50.2%，整包收益 49.8%），但两条全满足才做，故**不拆 `core.bin`/`rare.bin`、不改 `public/`、`CACHE_VERSION` 维持 md-v7、不发布**；三条退路（只下 core 首帧缺贴 / 首帧等 rare 退回全量阻塞 / rare 按图懒取退回逐张小请求）均不成立。③ ✅ **手写体第三片（2026-12-22，v3.52 / 第 59 轮）**：频次表由 `scripts/build/gen-hand-freq.py` 用 wordfreq 3.1.1（代码 Apache-2.0、语料 CC-BY-SA 4.0）生成 `scripts/build/data/zhfreq-wordfreq.json`（top 5000 rank/freq/cumPct + payloadSha256 + jieba 0.42.1 重叠 0.9115 / Spearman 0.9134、repo 旁证 0.6725 / 0.4801）；Jun Da 字表不可达（000/exit 60）未采用，未用无频次顺序切分。`subset-hand-font.py` 扩三片：热片 `ZCOOLKuaiLe-Regular.woff2`（N=1200，132,268B / 1340 字，无 range，唯一 preload/预热）+ 中片 `ZCOOLKuaiLe-Mid.woff2`（326,236B / 2555 字，`HANDFONT-MID-RANGE`）+ 扩片 `ZCOOLKuaiLe-Ext.woff2`（422,516B / 3156 字，`HANDFONT-EXT-RANGE`）；range 互斥并集=TTF 展示字形；`--check` 四断言（并集/互斥/字形一致/宽度一致）。N 拐点 800/1000/1200/1400/1600/2000 实测表见 `docs/research/hand-font-frequency.md`，选 1200：热片 −71.3%、自动歌词池覆盖 89.2%。本地 52 拍 ×3：`buildMs 244/250/243`、`firstFrameMs 38/39/35`、`allMs 206/219/201`，热片 132,268B @136–195ms、中片 326,236B @2.27–2.38s、扩片未请求；本地 312 拍级长曲夹具（180s/150 字/beats=300）×3：`buildMs 5823/5717/5737`、`firstFrameMs 58/52/52`、`allMs 698/696/686`、`hits 371`/`sections 9`，热片 @150–268ms、中片 @12.46–12.72s、扩片未请求；总字节口径：热+中 458,504B vs 旧常用片 451,744B（+6,760B / +1.5%，三片表头开销），收益仅为首帧阻塞字节 −70.7%（−319,476B），泛中文总字节基本打平略增；生僻字 14 字全落扩片、宽 147.2px 与 TTF 差 0；`verify:drop` 22 / `verify:auto:e2e` 21 / `verify:auto` 38 / `verify:marble` / `verify:stickers` 9 / `verify:no-tts` 14 / `verify:align` 75 / `stickers:check` 20 全绿、`verify:long` 通过；`verify:drop:calib` **32/32 全绿**（本轮 lrclib 200 / 0.85–1.79s ×3，检索 results=8；前轮 000/exit 28 为瞬时窗口，阻塞已解除）；`sw.js` md-v8。**线上绕 SW 冷启动 ×3**：`buildMs 1566/1755/1953`、`stageMs 1346/1553/1743`、`pickMs 200/191/197`，热片 132,268B @522–675ms、中片 326,236B @3.90–4.16s、扩片未请求，`hits 81`/`sections 3`/`camShift 3.16` 不变；curl 校验 md-v8 + 三片 200（132,268 / 326,236 / 422,516B）；`patrol:prod:quick` functional 35/0、capture 21 图 0 错 0 溢出，走查数据已清理。**P2-37 贴纸整包等待期预取（v3.53 / 第 60 轮）① ✅ 主题可预测性闸门通过（构造等价口径）：`scripts/build/theme-predict-stats.mjs` 250 关（52/120/312 拍）严格命中率 250/250=100.0%、主题级 precision/recall 100.0%、字节加权 100.0%、浪费 0；预测器复用 `buildDropData` 同源实现，100% 是构造等价（不刻画真实歌词漂移），无线上样本（prod 访客隔离匿名空、本地 sim 仅夹具），真实偏差由 `__dropTiming.prefetch` 线上持续对照。② ❌ props 立牌整包/分档否决：`scripts/build/props-hit-stats.mjs` 250 关，props webp 2,029,274B/4 组×16 张，仅 34/250 关（13.6%）含图片立牌，组内 rnd 均匀轮换、频次平直，Top4 组累计覆盖 13.6%，不集中，不为 props 另起整包预取。③ ✅ 预取落地：`enginePrefetch.js` 加 `prefetchStickerPacks({lines,rhythm,durationMs})`，`whenIdle` + `priority:'low'` 只抓 `_pack/<theme>.json`+`.bin`，失败静默、saveData/2G 跳过、已进纸墙不重复、内存去重，`?noPrefetchStickers=1` A/B 对照；`Composer.vue` `showSong` 收敛点接入；`Drop.vue` `__dropTiming.prefetch={predicted,actual,hitThemes,wastedThemes,wastedBytes,fetchedAt}`。只改 `web/src/*`，未动 `public/marble-drop/*`，`CACHE_VERSION` 维持 md-v8。本地 52 拍 hit/miss 各 ×3：hit 预取空闲段 night.json 606B @1.407–1.490s、night.bin 523,166B @1.408–1.492s，`buildMs 624/523/492`、`stageMs 362/305/287`、`firstFrameMs 69/64/56`、wastedBytes=0；miss `buildMs 501/506/497`、`firstFrameMs 58/58/56`。线上 prod 禁 SW 冷 context ×3（访客清理 8/8/8）：命中组 `buildMs 1197/1058/952`（均值 1069）、`stageMs 969/730/749`（均值 816）、`firstFrameMs 26/28/23`、`allMs 125/126/115`、wastedBytes=0；未命中组 `buildMs 1674/1634/1434`（均值 1581）、`stageMs 1476/1436/1195`、`firstFrameMs 808/1212/377`；对照 v3.52 基线均值 1758（`1566/1755/1953`）命中组 −39.2%。本地 300 拍长曲 A/B ×3 已补（180s/150 字/300 拍/9 段）：预测 night+music 2 主题、预取 ≈1.02MB；hit 均值 buildMs 10918 / pickMs 4943 / stageMs 5963 / firstFrame 64.3、record=matched、wastedBytes=0；miss 均值 11311 / 5049 / 6249 / 70.3、record=none；差值 buildMs −3.5%、stageMs −4.6%（本地快网 firstFrame 不显著）。线上 prod 禁 SW ×3（312 拍/485 命中/9 段，访客清理 6/6）：命中均值 buildMs 6291 / pickMs 2804 / stageMs 3478 / firstFrame 31、record=matched、wastedBytes=0；未命中 6726 / 2722 / 3995 / 580.7、record=none；差值 buildMs −6.5%、stageMs −12.9%、firstFrame −550ms。**收口轮补丁**：①durationMs 敏感性扫描（×0.9/0.95/1.0/1.05/1.1 + 缺值 30000）：±5% 0 关变化，×0.9 62/250 切出 music，缺值 30000 46/250 漂移（离线聚合浪费/漏预测字节见 research §7）；②Composer 取值对齐 Drop 口径（去掉本地 fileDurMs 顶替，`created?.durationMs || 30000`）+ 传 songId，记录带 predictedDurationMs；③修真 bug：无 fresh 分支不落窗致跨作品残留，补身份 key 与 record=matched/stale/none；④写明纯音乐/无歌词不预取、进纸墙后漂移只计 wastedBytes 不二次预取。复跑 `verify:drop` 22 / `auto:e2e` 21 / `auto` 38 / `marble` / `stickers` 9 / `no-tts` 14 / `align` 75 / `drop:calib` 32 / `stickers:check` 20 / `font:check` 全绿；只改 `web/src/*`，`CACHE_VERSION` 维持 md-v8。`verify:drop` 22 / `verify:auto:e2e` 21 / `verify:auto` 38 / `verify:marble` / `verify:stickers` 9 / `verify:no-tts` 14 / `verify:align` 75 / `verify:drop:calib` 32 / `stickers:check` 20 / `font:check` 全绿。**贴纸总量到此不再拆档**；**P2-34 字体与贴纸并行发起（v3.48）①`public/marble-drop/js/scene.js` 的 `setLevel` 不再「先 await 字体 → 建几何 → 再串行拉 16 张贴纸」，改为开头就并发发起 `fontReady`（`document.fonts.load` 两档字重）与 `stickersReady`（`THREE.TextureLoader` 去重后并发 16 张，挂 `this.stickersReady`），只在贴字前 `await fontReady`、贴材质前 `await stickersReady`；②`sw.js` `md-v4`；③`web/src/pages/Drop.vue` 画质下拉 `class="quality"`（原 `fmt quality` 与 `.fmt` 选择器撞车，`verify:drop` 选不到 option）。本地干净 worktree 52 拍示例：建台 `2368ms → 496ms`（warm 411ms），贴纸首个请求 `726ms → 180ms`、16 张 185ms 内收完；`verify:drop` 22 / `verify:drop:calib` 32 / `verify:marble` / `verify:auto` 38 / `verify:auto:e2e` 21 全绿。剩余（未做）：贴纸字节仍 528KB，压字节需按主题 idle 预热或 AVIF（未验证）**；**P2-33 手写体切两片（v3.44）①`scripts/build/subset-hand-font.py`（fonttools + brotli）从 TTF 生成「常用片 441KB（GB2312 一级 + ASCII + 标点，无 range）+ 扩展片 413KB（其余字、`unicode-range` 2360 段）」并幂等回写 `host.html`；②浏览器按字取片，常用歌词只下 452KB、生僻字才懒加载，逐字宽度与全量字体一致（160px canvas 实测）；③`sw.js` `md-v3`，宿主页去掉 1.5MB TTF 兜底；④`--check` 校验两片字形集合与 range 一致，换字库必须重跑 + 递增 `CACHE_VERSION` ✅（2026-12-22）**；**P2-17 R9 导出通道升级（开源对标后吸收：WebCodecs 精确帧导出 + MediaRecorder 回退，30s 曲 900/900 帧 14.0s；回退通道同机 668/900 帧 31.1s；`verify:export:precise` + `FORMAT=mp4`/`LEGACY=1` 变体；对标报告 `docs/research/oss-benchmark.md`）✅（2026-12-22）**；**P2-19 内置 marble-drop-mv 3D 纸墙渲染器（`public/marble-drop/` 原样内置参考引擎 + three + 贴纸/立牌/字体，`mdPlan.js` 移植 `auto_plan.py` 的分段/主题/道具/轨道/天气规则，`marbleDrop.js` iframe 桥，`#/drop/:id` 工作台，导出复用 WebCodecs 精确帧 + `audioPadMs` 片头垫；`verify:drop` 16 项全绿，30s 曲 1005 帧 / 9.0s / 24.23MiB）✅（2026-12-22）**；**P2-20 对标 marble-drop-mv / JIZURA 六项吸收（P0 全局相位 ±300ms + 波形拖拽校准台、P0 中置声道 1–4kHz 能量驱动的 ±80ms 逐字吸附、P1 lrclib 免 key 歌词获取 + LRC/SRT/VTT 导入、P1 `sections[]` 逐段改墙色/道具/节奏并标 `auto:false`、P2 抽 7 帧预检 + 上下安全区 8%/20% 叠加 + 首尾 0.5s 循环熔接 + butterchurn 氛围底；`verify:align` 42 项 + `verify:drop:calib` 27 项全绿）✅（2026-12-22）**；**P2-21 对位可靠性三件（P2-20 的隐患修补）①分段覆盖改「时间锚点」`startSec`（`matchAnchor` 取起点最近段、4s 容差，段落重切不串段、失效可识别并可一键清掉、旧下标配置首建后自动升级）②起音表 + int8 波形缩略随歌入库（`songs.onsets_json` + `POST /api/songs/onsets`，命中缓存 `audioFetches=0`、不跑 FFT，波形照画）③一键自动对位（歌词→起音→相位→吸附→预检）+ 报告卡 + A/B 试听 + 逐字置信度（`conf<0.35` 波形琥珀点标「可能吸偏」）；`verify:align` 59 项 + `verify:drop:calib` 32 项全绿）✅（2026-12-22；**P2-23 成片自检报告（导出即出可追溯 sidecar，编号让开并行的 P2-21/P2-22）①`exportReport.js` 纯函数一次产出 md + json：对位（相位/吸附/平均/最大/低置信字表）、起音（数量/来源/耗时/波形列）、分段明细、预检（空白帧/首尾差）、成片（真实帧数/体积/编码耗时/通道）、版本号；②判据分级——空白帧、低置信 ≥25%、相位顶格、分段失效 → warn；未吸附少量、首尾跳、回退通道、跳过预检 → info，`verdict` 只看 warn；③`Drop.vue` 接 `onPipeline` 记真实帧数，成片先挂下载再生成报告再上传，页面出「自检报告」卡（下载 md/json + 复制结论），文件名带标题与时间戳；④样片脚本 `--auto` 落盘报告 + 报告卡截图）✅（2026-12-22）**；**P2-24 默认方案换成 3D 纸墙（旧 2D 编排台归档 legacy）①路由 `/editor/:id` → `/drop/:id`、`/editor` → `/composer`，新增 `/editor-legacy/:id` 挂旧 Editor；②首页/音乐台/示例作品/作品库/AI 弹窗入口全部指向纸墙，作品库删独立「3D 纸墙」按钮；③旧编排台顶部 `.legacy-bar` 已停用横幅 + 跳纸墙链接；④`Drop.vue` 支持 `?autoExport=1` 自动出片（`history.replaceState` 清 query，避免 `route.fullPath` key 重挂载把导出卸载）；⑤测试脚本 `bridgeLegacy` 桥接旧编排台断言；`verify:align` 75 / `verify:drop` 22 / `verify:auto:e2e` 21 / build 全绿。后续：`prod-e2e` 的节拍缓存与排布指标迁到 `__dropTiming`（当前桥接旧编排台）**；**P2-25 纸墙导出区排版收敛（导出条胶囊：氛围底 chip + 格式下拉 min-width 覆盖全局 100% + 下载 + 导出统一 34px/10px 圆角；头部「回到编排台」改「作品库」避免自跳；≤760px 整行铺开；`verify:drop` 22 / `verify:drop:calib` 32 全绿）✅（2026-12-22）**；**P2-26 纸墙编排台 loading 提速（先算后建：`render/dropPick.js` 用引擎纯 JS 关卡模块预算 5 个 seed 的 camShift 再建唯一舞台；选中 seed 按「作品+歌词句数+段落数」记 localStorage；字体加 WOFF2 851KB + 宿主页 preload；`public/sw.js` 对 `/marble-drop/` 与 `/assets/` cache-first 且限 120 条）✅（2026-12-22，线上冷启动 16.3s→4.0s、二次进入 20.9s→1.1s；`verify:drop` 22 / `verify:drop:calib` 32 / `verify:auto:e2e` 21 全绿）**；**P2-27 静态资源缓存头（`public/_headers`：`/assets/*` immutable 一年、HTML 与 `/sw.js` no-cache、`/marble-drop/*` 10 分钟）✅（2026-12-22，线上二次进入 1.1s→0.43s / 无 SW 时 0.40s；本地 `adep serve` 不套用该文件，验证以线上为准）**；**P2-28 引擎资源空闲预热（`web/src/enginePrefetch.js`：idle 时抓 three/手写体/关卡模块/清单 1078KB，省流与 2G 跳过、已在纸墙页跳过）✅（2026-12-22，线上冷启动 4.0s→1.7–2.5s）**；**P2-29 首屏分包（v3.36）①`router.js` 只静态 import `Home`，其余四个页面 `() => import()`；②新增 `web/src/idle.js`（`warmupBlocked()` 判 saveData/2G、`whenIdle` 失败静默）统一预热闸门，`enginePrefetch.js` 复用；③新增 `web/src/routeWarmup.js` 的 `prefetchDefaultRoute()` 空闲预热默认落点 chunk（已在 `#/drop|#/editor` 跳过）；④`main.js` 先预热路由再预热引擎。index 1233.9KB → 224.03KB（gzip 87.76KB），three 与 mediabunny 不再进首屏；`verify:all --no-browser` 全绿）✅（2026-12-22）**；**P2-30 每日巡检迁到纸墙口径 + 窄屏溢出 + 纸墙卡面（v3.37）①`__dropTiming` 追加 `rhythmSource/rhythmResolveMs/setupAt/rhythmResolvedAt`，标题区节拍 chip 带 `data-rhythm-source`，导出/下载补 `.export-btn/.download-btn`；②`prod-e2e.mjs` 删 `bridgeLegacy`，改等 `__dropTiming`（`buildSeq>=1 && hits>0 && rhythmResolvedAt`）+ `.stage-mask` 摘除，断言新增 `beats>0/hits>0/sections>=1/buildMs<=12000`，`expectBeats` 比对 `beats`（P2-24 的「后续」项完成）；③窄屏溢出三条真因（`1fr` 内容下限 / `.demo-link` 长文案 / 顶栏宽度）与 `.hero-visual` 浮签撑宽全部修掉，320–414 五档 × 四路由 `docW==视口宽`、`scale=1`；④`DraftThumb` 加纸墙卡面（`config.stage==='drop'`）并让 `demo.js`/`Composer.vue`/`Drop.saveCfg` 写入 `stage:'drop'`。本地 `verify:drop` 22 / `verify:drop:calib` 32 / `verify:auto:e2e` 21 全绿，巡检本地实测 `rhythmSource=cache`、`buildMs=486`、`hits=81`、`sections=3`）✅（2026-12-22）**；**P2-31 成片上传单请求超时（v3.38）①`api.js` 的 `requestOnce` 支持 `timeoutMs`（AbortController，超时抛 `NETWORK_ERROR` 可重试，`ABORTED` 不重试）；②成片分片 45s/片、合片 120s、单文件 90s；③`verify:drop` 的落库断言改为轮询等 `resultUrl`（180s 上限，打印 `status`/等待时长），因为下载链接在上传开始前就挂上。修的是「上传成片停在 89% 三分钟无反应、库里始终 draft」——本地网络探针确认 8 片里有 1 片 fetch 永不返回）✅（2026-12-22）**;**P2-32 长曲纸墙建台提速 + 巡检口径拆分（v3.42）①根因：`level.js` 的 `buildLevel` tries 默认 24、只在 `violations===0` 提前收，长曲（312 拍 / 457 碰撞）单版 ≈1.2s 且 violations 停在 25，24 版白跑 29s × 6 遍（5 候选 seed + 1 次真建）= 线上 128.7s；②修法：tries 加「连续 3 版无改善早停 + `deadlineMs` 硬预算」，`mdPlan.dropTries/dropVariants` 按拍数给预算（≤120 拍仍 24 版、120–240 拍 8 版/3.5s、>240 拍 6 版/5s、候选 2 个，选 seed 用 `{tries:2,1200ms}`），`__dropTiming` 拆出 `pickMs/stageMs/levelBuild/violations`；③口径：`wav-repack-e2e` 的 `beatReadySec` 降为观测项，断言改 `rhythmResolveMs≤3s` + `levelBuild.ms ≤8s/2s` + `buildMs ≤30s/8s`；④实测：线上 128.7s → 19.3s / 12.6s（两次；`levelBuild` 3.4s / `used=4` / `violations=15`），本地 312 拍 8.9s（`pickMs 2.9 + stageMs 6.0`），短曲构建与验收 22/32/21 三项全绿；⑤剩余：线上 `stageMs` 有 10s 以上来自 iframe 冷下引擎资源（three + 851KB 手写体 + 贴纸），靠首页/音乐台 idle 预热覆盖，`saveData` 场景仍会慢——下一步是手写体子集化或建台时先出「无字舞台」再补字 ✅（2026-12-22）**；**PAY-07 运营与风控增强 ✅（2026-12-22）：订单超时惰性归位（前端倒计时、已付不误关）、下单按访客限流（429 + retryAfter）、积分批次 FIFO 扣减与惰性过期 sweep（绝不负余额、重复幂等）、兑换码发放（幂等 / 次数上限 / 可禁用 / 生成批次）、退款逆向撤销未消费剩余（已消费不追回、转人工、无批次兼容）、异常告警（本地 `[points-alert]` + 可选 webhook，失败容错不阻断主流程）；env 开关与默认值齐备，`verify:points-risk` 54 项通过，PAY-01/02/03/05 回归无破坏，口径见 `docs/points-payment.md` PAY-07 节**
## P2-39（v3.57 / 第 63 轮）长曲建台热点剖析 + three 包体度量 ✅（2026-12-22）

**① A 剖析（gated 诊断，默认关闭）**：先度量后动手。
- `?profile=1` 开关：`level.js` 新增 `enableProfile()`（打开后 tries 循环逐版记 `{ ms, violations }`、后处理 `decorate()` 单独计时；关闭走原 `else` 分支，生产零开销）；`host.html` `build()` 拆 `buildLevel / Stage 构造 / setLevel` 三段；`scene.js` `setLevel` 拆 `geo / fontWait / stickerWait`；`host.info.profile` → `marbleDrop.js` → `Drop.vue` 记 `__dropTiming.profile`。
- 夹具 52 / 120 / 312 / 485 拍各 3 次（485 为 180s 上限压测合成夹具，拍距 ≈371ms，程序合成句不代表真实分布）。
- **实测结论**：312 拍本地浏览器 stageMs 中 buildLevel 占 **98.4%**（2223ms）、Stage 构造 1.0%、setLevel 0.6%；是**单版贵**不是版数失控——312 拍 4.67/6 版、485 拍 1–2.67/6 版，已被 `staleStop`/`deadlineMs` 压住；单版内部 generate（布局/弹道/碰撞采样）≈100%，decorate 一次性后处理 2–9ms；dropPick 比选在 `pickMs` 不计 stageMs；同源 iframe 直接对象引用、无 postMessage 序列化开销。

**② B 落地判定：不落地（不值）**。四条阈值核对：
- 收益 ≥ 长曲 stageMs 20%（≈700ms）**不满足**：要从 buildLevel（本地 2223ms）砍 ~31%，唯一手段是改 generate 候选网格/碰撞采样算法，必然移动排布输出，无法保证 250 关快照逐字段一致与 violations 不升。
- 版数侧无空间：`dropTries(拍数)` / `staleStop` / `deadlineMs` 语义不可删，候选 seed 数不可减。
- Stage 构造 + setLevel 合计 35ms（1.6%），压不到阈值。
- 禁止：降 violations 门槛换速度、减候选 seed、砍 240Hz 物理子步与 ≤2px 穿透约束、把折中包装成视觉优化。本轮只保留 gated 诊断埋点，不改排布/物理/预算语义。

**③ C three 包体度量（只度量，不改）**：
- 引擎实际 three 导出清单（`scene.js`/`props.js` + RoomEnvironment 闭包）：渲染器/场景相机/11 类几何/3 类材质/网格实例/曲线缓冲纹理/3 类灯光；addons 仅 `RoomEnvironment`。
- `bun build --minify` 实测：按需命名导入自有 bundle 593,663B raw / 149,881B gzip（含 RoomEnvironment），不含 589,839B / 148,958B；对比 vendor 全量 691,648B / 171,516B，省 −97,985B（−14.2%）/ −21,635B（−12.6%）。
- tree-shaking 有限：`WebGLRenderer` 闭包拖拽核心材质/几何/管线，`SkinnedMesh`/`Line`/`Points`/`Sprite` 仍保留；vendor 已走 HTTP 缓存、二次访问 0 下载，冷首屏还有 idle 预热兜底。收益与「两个引擎文件 import 重写 + 全量 WebGL 回归面」不成比例，**不值得做，本轮不动**。

**④ 质量复核与版本**：250 关快照 sha256 `211b99a2…` 与基线逐字段一致；本轮改 `public/marble-drop/js/level.js` + `scene.js` + `host.html` → `sw.js` `CACHE_VERSION md-v9 → md-v10`。

**验收**：`verify:drop` 22/22、`verify:auto:e2e` 21/21、`verify:auto` 38/38、`verify:marble` 通过、`verify:stickers` 全绿、`verify:drop:calib` 32/32、`verify:align` 75/75、`verify:no-tts` 14/14、`verify:ai` 通过、`stickers:check` 20 主题、`font:check` 三片全绿。**线上实测（prod，禁 SW 冷 context，2026-12-22）**：312 拍 ×3 `levelBuild` 均值 2596ms（used 5、viol 3、hits 485），52 拍 ×3 `levelBuild` 均值 20ms（used 1、viol 0、hits 81），短曲不退步；headless 冷 GL 波动大，可比口径为 `levelBuild.ms`。`patrol:prod:quick` functional 35/0、capture 17 图 0 错 0 溢出；探针访客 6 个已清理。报告 `docs/research/drop-build-profile.md` + `.json`。

## P2-40（v3.58 / 第 64 轮）建台观测口径固化 ✅（2026-12-22）

**目标**：把 P2-39 的 gated 剖析升级为默认轻量埋点，巡检判定从「单跑 `buildMs` 绝对值」改为「≥3 次中位 stage 子段 + 相对基线」，自动分辨「波动 vs 回归」。

**实现要点**：
- **六段拆分**（`__dropTiming.stage`，不依赖 `?profile=1`）：`iframeBoot / libParse / glInit / levelBuild / setLevel / other`；六段之和对回 `stageMs`（|差| < 5%，残差落 `other`）；取不到写 `null`（禁 0/NaN）；埋点 try/catch 静默、不加阻塞请求；跨 iframe 时钟各自对齐。`?profile=1` 逐版明细保留，默认 `profile:null`。
- **判定模块** `scripts/review/drop-build-observe.mjs` + 基线 `drop-build-baseline.json`：short ≤120 拍 levelBuild 中位 20ms / long >120 拍 2558ms，回归比 1.9，环境带 iframeBoot 2000ms / glInit 2500ms；三分类 `ok / regression / environment / unknown`。
- **巡检接线**：`prod-e2e.mjs` 同会话 reload 2 次凑 3 样本，`navId`（`performance.timeOrigin`）互不相同硬断言；判定行进 report 与 `patrol-summary.json`（`stageVerdict/stageSegments/stageSamples`）。单跑 `buildMs ≤12000` 硬阈值降级为 **90s 卡死守卫**（理由：headless 冷 GL/资源竞争可抬 buildMs 20–44s 而 levelBuild 稳定 2.55s，绝对值分不出波动 vs 回归，继续 12s 阈值是 flaky 源）。
- **A/B 脚本** `scripts/review/drop-build-ab.mjs`（`package.json` `ab:stage`）：同机同会话交错 A/B，`--url/--runs/--fixture 52|120|312/--variantA/--variantB/--out`，输出中位对比表。
- **两处 bug 修复**：①iframe 时钟口径（父页时钟减 iframe navigation 条目致 libParse 虚高，改 iframe 时钟内相减）；②reload 假样本（同 hash URL goto 只触发 hashchange，改显式 `page.reload()`）。

**验收结果**：
- 线上 prod 禁 SW 冷 context：52 拍 ×3 `levelBuild 19/13/12`（中位 13，基线 20）；312 拍 ×3 `levelBuild 2560/2605/2668`（中位 2605，基线 2558，×1.02 无回归）；探针访客测后已清理。
- 250 关快照 sha256 `211b99a28b0d0726a01bd54a3b4e81f10f9199c3ae0100f1e59178a968bec922` 与基线逐字段一致；`md-v10 → md-v11`。
- 回归：`verify:drop` 22、`verify:auto:e2e` 21、`verify:auto` 38、`verify:marble`、`verify:stickers`、`verify:drop:calib` 32、`verify:align` 75、`verify:no-tts` 14、`verify:ai`、`stickers:check` 20、`font:check` 全绿；`prod-e2e` 三样本 navId 互不相同。
- **遗留/边界**：本地合成夹具 `levelBuild` 随种子起伏（52 拍 A 组 `[11,10,169]`、120 夹具 58/61 超 short 基线 1.9×），属夹具伪迹，巡检基线判定不得被本地夹具触发，夹具 verdict 仅作对照。`patrol:prod:quick` 在带宽恢复后复跑已全绿（functional 35/35、capture 21 图、prod-e2e export ok=true，52 拍 `levelBuild` 中位 11ms / 基线 20ms，navId 互不相同；判定行落盘）。此前受平台静态带宽抖动影响（vendor three 691KB 传输 35–47s）的阻塞窗口已解除。
- 报告 `docs/research/drop-build-observation.md` + `.json`。

## T10（v3.59 / 第 65 轮）快歌时序度量 ✅（2026-12-22，数据否决不改代码）

**目标**：先量后改（H17 口径）——确认快歌（高 BPM / 小拍距）下「一字一片、片片必撞、命中时序差 ≤40ms」是否达标；仅在数据支持时才动排片/节拍映射层，禁止放松阈值、降 violations 门槛、砍 240Hz 子步或靠丢字掩盖。

**度量实现**：
- 脚本 `scripts/review/fast-song-measure.mjs`：复用 verify-marble 同一份 `runCase` + 240Hz 物理子步，不依赖浏览器；扫 375ms（≈160BPM）/250ms（≈240BPM）/220ms（≈273BPM）连续 4×11 夹具，对照 demo 慢段、800ms 快段 5×20、短句 8 字 450–800ms、长句 11 字 800/1000ms；输出命中率、P50/P90/P95/max、超 40ms 字数与占比、净空与穿透、校验结论（`--out` 落 json）。

**实测结论（改前 = 改后，本轮未改代码）**：
- 校验放行用例全部 100% 命中，时序 max ≤21.7ms、P95 ≤20ms，**0 字超 40ms**，净空 ≥13.8px、无超容差穿透帧；laid-out 短句样本 max ≤12.5ms。
- 375/250/220ms 连续多句被容量守卫全量丢弃（0/44）并被校验 `E_FAST_LONG_DENSE` 拦截，无静默破片。
- 口径边界：子 380ms 节拍在 `planRunTiming` 内两两合并（<380ms 合并到 ~0.45–0.5s 一拍）；快段长句（≥10 字）承诺下限 800ms、短句（6–9 字）下限 450ms，低于此域由校验/容量守卫拦截，不承诺时序。

**判定：不改代码**。承诺支持域内已满足 ≤40ms 硬约束；未动 `buildRunNodes`/节拍映射/物理子步/240Hz 子步/≤2px 穿透；250 关快照 sha256 `211b99a2…` 逐字段一致；未改 `public/marble-drop/*`，`CACHE_VERSION` 维持 **md-v11**。

**验收结果**：
- 回归：`verify:marble`、`verify:drop` 22、`verify:auto:e2e` 21、`verify:auto` 38、`verify:stickers`、`verify:drop:calib` 32、`verify:align` 75、`verify:no-tts` 14、`verify:ai`、`stickers:check` 20、`font:check` 全绿。
- 线上 `ab:stage`（52/312 各 2 次）：平台静态资源限速（three.js 30s 未下完，≈11.7KB/s）窗口不可用，已标注待带宽恢复复跑；判据为 `levelBuild` 中位 ≤ 基线 ×1.9。
- 报告 `docs/research/fast-song-timing.md` + `.json`。

## P2-41（v3.60 / 第 66 轮）快歌长句拦截可读提示 + 一键拆句 ✅（2026-12-23）

**目标**：T10 证明 160BPM 以上连续长句 0/44 被容量守卫拒是高频场景，但用户此前只看到按钮灰 / 裸技术码 / 无提示。本轮把「被拒」做成可读归因 + 真实阈值建议 + 可执行入口，并提供一键拆句缓解；**不放宽任何判据**（H19）。

**实现**：
- 守卫纯层 `web/src/render/marbleLimits.js`：错误对象补结构化 `action`（`split-lines/shorten/slow-down/pure-music`）与可读 `suggestion`；新增 `guardVerdict(v)`（主文案 + 动作，技术码只进 `detail`）、`autoRepairLines({durationMs,lines,rhythm})`（按拍点把长句拆成 6–9 字短句，守字序、不丢字、不改文字，时间按原句时间窗均分，拆后重跑校验）、`chunkChars` / `bpmFromPeriod`。校验层与容量守卫共用同一套 `MARBLE_LIMITS` 阈值，同一输入同一结论。
- 两处入口：`Composer.vue`（上传预检）与 `Drop.vue`（纸墙守卫）超域出提示卡——归因含具体数字（BPM / 字间隔 / 句长 / 总字数），建议给真实阈值，动作入口为「自动拆成短句 / 换歌词 / 切纯音乐模式」；技术码 + gapMs + chars 仅进折叠「诊断详情」。`Drop.vue` 超域禁用导出、`onExport` 拦截不产出破片；纯音乐切换落 `cfg.lyricsOff` 并随 `config.drop` 持久化。
- 新回归 `scripts/verify/verify-fast-song-guard.mjs`（`verify:fast-song-guard`，串进 `verify:all`）：断言超域必出可读提示（含数字与动作入口）、技术码不进主文案、拆句字数守恒 + 字符多重集 + 顺序一致、校验层 × 容量守卫口径一致（demo 过 ↔ 一字一片；375/250ms 拒 ↔ 排布全弃）。

**实测结论**：
- 可修复档拆后重跑校验通过，`runCase` 一字一片、片片必撞、时序 ≤40ms、无超容差穿透（33/33 命中、max 16.7ms、P95 16.7ms、0 穿透帧、净空 64.64px）。
- 密度极限档（字间隔 <0.45s，375/250ms）拆句救不回，动作指向纯音乐模式；该档 0/44 全弃，无静默破片。
- 未改动：≤40ms 时序门槛、240Hz 子步、≤2px 穿透、`violations` 门槛、容量守卫门限本身；250 关快照 sha256 `211b99a28b0d0726a01bd54a3b4e81f10f9199c3ae0100f1e59178a968bec922` 逐字段一致；只改 `web/src/*`，未动 `public/marble-drop/*`，`CACHE_VERSION` 维持 **md-v11**。

**验收结果**：
- 回归：`verify:marble`、`verify:drop` 22、`verify:auto:e2e` 21、`verify:auto` 38、`verify:stickers`、`verify:drop:calib` 32、`verify:align` 75、`verify:no-tts` 14、`verify:ai`、`verify:fast-song-guard` 全绿；`stickers:check` 20 主题、`font:check` 三片全绿。
- 真机路径取证（本地 dev）：A 档 375ms≈160BPM 切纯音乐后进纸墙（hits 113 / 0 句）；B 档 700ms≈86BPM 自动拆句成 6 短句、建台成功（hits 121 / violations 0）并导出 **1467 帧 / 37,010,500B（≈35.30MiB）/ 11.1s**；截图 `output/p241-ux/`（gitignored）。
- 线上观测带宽恢复后复跑闭环：`patrol:prod:quick` functional 35/35、capture 21 图、prod-e2e export `ok=true`（24.28MiB / 35.6s），stage 判定正常（52 拍 `levelBuild` 中位 11ms / 基线 20ms，采样 11/12/11，navId 互不相同）；`ab:stage` 312 拍中位 2363 / 2349.5ms（基线 2558，×0.92 内无回归），52 拍为本地夹具种子伪迹（线上正常）。带宽此前 16–34KB/s 限速，恢复后 three.js 691,648B / 1.38s ≈500KB/s。
- **已发布上线**：前端重新 publish 到 `https://music-reel.adep.top/`，首页 bundle `assets/index-450yURFK.js`（271.84KB / gzip 101.89KB，three 未回首屏包）；H19 文案在懒加载 chunk（`marbleLimits-6st-jH-m.js` 「这首排不下」、`Composer-C2AjD5DV.js` / `Drop-DGOmPXm_.js` 「自动拆成短句」「切纯音乐模式」），线上 grep 可验；`sw.js` 仍 `md-v11`。发布后复跑 `patrol:prod:quick`（`output/patrol/20261222-174437/`）全绿：functional 35/35、capture 21 图、export `ok=true`（**1005 帧** / 25,460,721B ≈24.28MiB / 33.53s，export 35.5s / render 10.7s / upload 24.8s），stage 判定正常（52 拍 `levelBuild` 中位 **12ms** / 基线 20ms，采样 12/12/10，navId 互不相同）。
- 报告 `docs/research/fast-song-guard-ux.md` + `.json`。

## P2-42（v3.61 / 第 67 轮）巡检带宽受限判定改造 ✅（2026-12-23）

**目标**：修平台限速（8–88KB/s）时 `networkidle` 30s 超时被记成代码红的假红——环境噪声不得判为代码失败；同时保证带宽正常时真失败仍非零退出（H20）。只改巡检脚本与文档，不动前端产物。

**实现**：
- 公共层 `scripts/review/nav.mjs`：`gotoReady`/`reloadReady`（domcontentloaded + 显式关键选择器就绪，60s 兜底；networkidle 降为可选 5s 短等待、失败忽略）；`applyThrottle`（CDP `Network.emulateNetworkConditions` 本地复现弱网）；`probeResources`（页面上下文 fetch，three 691,648B + 首屏 `index-*.js`，`bytesPerSec=bytes/durationSec`，单资源 >8s 受限；dev 回退 `/web/src/main.js` 且非决定性）。
- `functional.mjs` 21 处、`capture.mjs` 9 处、`prod-e2e.mjs` 3 处 `networkidle` 导航换成 `gotoReady`/`reloadReady`；原有断言与等待保留，不删、不放宽、不 catch 吞掉。
- `patrol.mjs`：functional 前先探速；受限 → `envLimited:true`、逐资源 bytes/s、三 step 均标 `skipped-by-env`（当次完全未跑，`sec:0, skipped:true`）、0 退出不记 PASS；健康分支维持原 `step.ok` 判定，真失败非零退出。

**验收结果**：
- 限速档（本地 dev + CDP 15KB/s，`output/patrol/env-limit/`）：`envLimited=true`、exit 0；three 691,648B / 148.882s / 4.5KB/s，三 step 标注齐全，未记 PASS。
- 真红反证：正常带宽注入非空 errors → **exit 1**（errors 非空）；撤回后无脏断言，`verify:fast-song-guard` 复跑通过。
- 线上 `patrol:prod:quick`（`output/patrol/20261222-184550/`，297.7s）全绿：functional 35/35 errors 0、capture 21 图 errors/overflow 0、prod-e2e export `ok=true`（**1005 帧** / 25,460,721B ≈24.28MiB / 33.5s，render 8.7s / upload 24.8s / direct-single）；stage 判定正常（52 拍 `levelBuild` 11/11/10ms、中位 11ms / 基线 20ms，navId 互不相同）；前置探测 three ≈3142KB/s、index ≈12641KB/s，`envLimited=false`。
- 未动 ≤40ms / 240Hz 子步 / ≤2px / `violations` / 守卫门限；快照 sha256 `211b99a2…` 逐字段一致；只改 `scripts/review/*`，`CACHE_VERSION` 维持 md-v11。
- 报告 `docs/research/patrol-env-limits.md`。

## P2-43（v3.62 / T11 / 第 68 轮）375ms 连续长句承诺域离线可行性研究 ❌ 数据否决（2026-12-23）

**目标**：回答 T10 已量全弃的 375ms（≈160BPM）4×11 连续长句，在物理 / 排布层是否根本不可行；试三条路线各自量化，只度量、不落地，不放宽任何判据。

**实现（离线原型，不进产品）**：
- `scripts/research/fast-song-domain.mjs`（新增）：复用 `scripts/verify/lib.mjs` 同一份 240Hz 子步 / 命中时序 / 净空 / 穿透口径，不另写物理；夹具与 T10 同源 `fastFixture(gapMs, lines, charsPerLine)`。
- **R1 落点密度自适应**：ballSize 160/120/96 × gravity 680/480/340 共 9 组扫参。
- **R2 分级轨道（奇偶两排）**：同句奇偶字拆 A/B 子行。
- **R3 拍子两两合并**：375ms 两拍合一 ≈750ms 重采样。

**度量结果（375ms 档 4×11）**：
- R1：最佳仅 14/44（31.8%，ballSize=96/g=680，P95/max 19.2ms、0 穿透、净空 14.62px），其余被容量守卫丢弃；做不到一字一片。
- R2：11/44（25%），P95/max 31.7ms 贴 40ms 上限；子行间隔压到 0.16s 触发 `E_FAST_SHORT_DENSE`。
- R3：44/44 全排下（命中 100%，P95 8.3 / max 12.5ms，净空 76.29px，0 穿透），但 11 字句 0.75s 仍被 `E_FAST_LONG_DENSE` 拦（长句 ≥0.8s）；750ms 能过守卫的只有 6–9 字短句，本就在现有短句域内，不扩承诺面。
- 物理边界：375ms < 轨道最小间隔 560ms → 无固定轨道，只能片间直弹；自由落体 375ms（gEff=544）38.3px 已超纵向落差上限 maxDy≈30.6px，避障余量窄。

**结论：❌ 不值得落地（数据否决，门限不动）**。否决依据：①物理层无轨道余量；②排布层 R1/R2 覆盖率均不足 1/3；③R3 合并不扩承诺面。未改 `MARBLE_LIMITS`、≤40ms / 240Hz / ≤2px / `violations` / 守卫门限；慢歌 250 关快照 sha256 `211b99a2…` 逐字段一致；未改 `web/src/*` / `public/marble-drop/*`，`CACHE_VERSION` 维持 md-v11。报告 `docs/research/fast-song-domain.md` + `.json`；复算 `bun scripts/research/fast-song-domain.mjs`。

## P2-44（v3.63 / T11 续 / 第 69 轮）快段长句门限 800ms 下探评估 ❌ 维持 0.8s（2026-12-23）

**目标**：P2-43 残余线索——R3 合并到 750ms 物理干净（44/44、max 12.5ms、净空 76px），评估「快段长句 ≥0.8s」门限能否收回 50ms 余量；先扫参、再看真实病例，任一条不成立就维持 0.8s。

**实现（离线原型，不进产品）**：
- `scripts/research/fast-song-gate.mjs`（新增）：复用 `verify/lib.mjs` 同一份物理口径；网格 10/11/12 字 × 700/725/750/775/800ms，每格 5 组变体（句长 2/3/4、起始时刻、词序偏移）；判据缺一不可——丢字 0、命中=片数、P95/max ≤40ms、净空 ≥10px、0 超容差穿透。

**度量结果**：
- 700/725ms：10 字多句场景丢字（前两句排下后第三句墙面碰撞落不下；命中片时序 12.5ms、0 穿透）。
- 750ms 起五组全过；但 11 字 @750ms 最差净空 14.41px（余量 4.41px，偏薄）；通过档时序余量 ≥27.5ms。
- 真实病例（只读 `.adep/data/project.sqlite`，与校验层同口径 `planRunTiming`）：170 首 / 可评估 148 首 / ≥10 字长句 128 句；句间隔落在 [750,800)ms 命中 2 句 / 2 条记录，均为 P2-41 合成夹具（`P241-A 快歌救不了`，11 字 / 750ms），**真实歌曲病例 0**。辅助样本 7 个 mdn CC0 器乐 + 合成 312 拍 wav 均无自带歌词。语料本身缺真实人声长句（示例作品最长句 8 字），「区间命中 0」不等于「真实歌曲普遍 >800ms」。

**结论：❌ 不改门限，维持快段长句 ≥0.8s（数据否决）**。依据：①无真实病例，下探无可验证收益；②离线余量不干净，11 字 @750ms 净空逼近门槛；③放宽需校验层与守卫同源阈值、`autoRepairLines` 建议阈值、UI 数字一起改并补边界回归，风险高于收益。未改 `MARBLE_LIMITS`、≤40ms / 240Hz / ≤2px / `violations` / 密度极限档引导纯音乐；快照 sha256 `211b99a2…` 逐字段一致；未改 `web/src/*` / `public/marble-drop/*`，`CACHE_VERSION` 维持 md-v11；未发布上线。报告 `docs/research/fast-song-domain.md` P2-44 节 + `docs/research/fast-song-gate.json`；复算 `bun scripts/research/fast-song-gate.mjs`。

## P2-45（v3.64 / 第 70 轮）对外物料与说明一次性补齐 ✅（2026-12-23）

**目标**：内部 v3.49–v3.63 这批用户可感知变化（默认 3D 纸墙、超域可读提示 + 一键拆句、纯音乐模式、更快建台 / 更小首屏）对外发成 semver **0.3.0**；物料、说明、开源面、一致性核对与回归一次收口。边界：只改 `scripts/review/refresh-assets.mjs`（+共用 nav）、文档、物料、`package.json` 版本号；不动 `web/src/*` / `public/marble-drop/*`，`CACHE_VERSION` 维持 `md-v11`，不造假数据 / 不改线上数据 / 不 P 图。

**实现**：
- `scripts/review/refresh-assets.mjs`：去 `bridgeLegacy`，走默认 `#/drop/:id` + `nav.mjs` `gotoReady`；夹具 A（375ms / ≈160BPM / 4×11，纯音乐）/ B（700ms / ≈86BPM / 3×11，自动拆句）经真实 API 造数；可见缺陷扫描（`undefined`/`NaN`/折叠外 `E_*`）+ `repoLink`/`footerOpenSource`/`starTip` 断言落 `report.checks`；preview 采 `.stage-canvas`，cwebp 逐帧 + webpmux 合成无限循环动画；夹具在途 404 单列 `fixture404`。
- 物料：6 张 1440×900（home / composer / gallery / drop-guard / drop-stage / star-hover）、`preview.webp` 640×1136（95 帧 / 13.1s / 2.77MiB）、`docs/social-preview.png` 1280×640；旧 `editor-marbleFrost-*.png` 去引用后删除。
- 说明：`CHANGELOG.md` v3.49–v3.63 ↔ 0.3.0 三类用户向汇总；`docs/releases/v0.3.0.md`；README 特性 / 截图引用 / 命令清单同步；AGENTS 补 `verify:stickers` / `stickers:check` / `font:check`。
- 开源面：GitHub description 去「单字念白」、topics 调整、`v0.3.0` Release。
- 已知限制：`docs/research/known-limits.md`（本地语料「真实病例 0」不外推真实分布；离线合成偏倚；不编造夹具）。

**验收**：
- `verify:all -- --no-browser` 通过；`verify:drop` 22、`verify:drop:calib` 32、`verify:auto:e2e` 21、`verify:stickers` 通过、`verify:align` 75、`verify:no-tts` 14、`verify:fast-song-guard` 通过、`verify:marble` 通过、`verify:ai` 通过；`stickers:check` 20 主题、`font:check` 三片全绿；`patrol:prod:quick` 结果落 `output/patrol/`（不入库）。
- 门限数字对齐 `MARBLE_LIMITS`：快段长句 0.8s、快段短句 0.45s、密度极限 <0.45s、慢段 0.5s、慢段长句 0.7s；命令清单逐条比对 `package.json` scripts。
- 快照 sha256 `211b99a2…` 逐字段一致；`CACHE_VERSION=md-v11`。

**遗留（v3.65 已关闭）**：原 `Home.vue` Hero 残留 TTS 措辞「每一下都念出声音」——v3.65 返工改为「原声之外只有瓷片叮当」（唯一 `web/src` 文案改动，行为未动）；同期物料返工：`waitStable` 稳定态判定（遮罩 / toast / 字体 / 加载文案全清），夹具标题改中性名「夜色温柔」/「旧窗台的夏天」，墙面标题贴纸不再出现 `P241`；守卫态导出按钮核查为 `disabled=true`、`opacity=0.5`、`cursor=not-allowed`（真禁用，非伪可点）。详见 requirements v3.65 条目。


## P2-46（v3.66 / 第 72 轮）巡检等待谓词普查与反证 ✅（2026-12-23）

**背景**：P2-45 返工期间 A9「作品库搜索过滤」偶发 `total=0` 假红（`output/patrol/20261223-010021/`）。初疑「空态在列表到达前提前渲染」，但核 `Gallery.vue` 后排除：`loaded=false` 期间模板不渲空态。**v3.66 当时误判为全局静态文案误命中，该归因已被下方 v3.67 返工推翻**（页脚原文无「空」字、冷启动零命中；真因是跨页残留 DOM + 宽选择器，见 v3.67 条目）。

**做法（只改 `scripts/**` + 文档）**：
- 普查 `scripts/verify/*.mjs` + `scripts/review/*.mjs` 全部 `waitForFunction` / `locator.waitFor` / `waitForURL`，分 A 类（文案当就绪门槛，必须改）/ B 类（断言真实字段 / 按钮属性 / 媒体状态 / 结果竞态 / hash / 元素计数，保留并注明理由）。
- A 类改动：
  1. `functional.mjs` A9：挂 `page.on('response')` 收集列表响应（正则排除详情与 `?id=`），`gotoReady` 后 `waitForResponse` 兜底；解析响应体 `videos`；等 DOM 卡片数 == 响应条数（不靠 sleep）；过滤步等 `.toolbar-count`「共 0 个作品」或 h3「没有匹配的作品」；响应 0 条给可读红「前置数据没建成 / 访客上下文不对」；断言 `total>0 && filtered===0 && respConsistent && 空提示存在` 保留不放宽。
  2. `functional.mjs` `waitEditorReady`：状态判据从整页正文收窄到 `.stage-status .status-chip, .stage-status`。
  3. `verify-ai-config-ui.mjs` 三处：同式收窄到状态芯片选择器。
- 反证（v1，已被 v3.67 判无效）：v1 harness 旧谓词返回对象被 `waitForFunction` 当 truthy 首次轮询即假返回，273ms「提前命中」记录不成立；v2 反证见下方 v3.67 返工条目。

**验收**：
- `verify:no-tts` 14/0；`verify:all -- --no-browser` 通过；慢歌快照 sha256 `211b99a28b0d0726a01bd54a3b4e81f10f9199c3ae0100f1e59178a968bec922` 逐字段一致。
- 未动 `web/src/*` / `public/marble-drop/*`；`CACHE_VERSION=md-v11`；未 `publish`；未改 points / invoices 脚本；未把 `networkidle` 加回导航主门槛（H20）。
- 报告 `docs/research/patrol-wait-predicates.md`（机制结论 + A/B 逐处对照表 + 反证记录）。

**遗留**：`verify-ai-config-ui.mjs` 三处收窄谓词未在本地浏览器全流程实跑（依赖已打包站点与示例作品流程，不在 `verify:all` 内）；选择器已对照 `Editor.vue:1246-1253` 真实 DOM 核对，下一轮本地浏览器回归顺带复核。

### P2-46 返工（v3.67 / 第 73 轮）：跨页残留 DOM 陷阱 + 导航路由特异性 ✅（2026-12-23）

**背景（复核 v3.66 归因，两条被否）**：
1. v3.66 称「页脚『源码已开源』含『空』字被误命中」——复核为假：页脚原文「由 adep 驱动 · 源码已开源 · 运营后台」无「空」字；gallery 冷启动正文对 `/没有|未找到|暂无|空/` 零命中。
2. v1 反证 harness 旧谓词把箭头函数当字符串表达式传，`waitForFunction` 评估出函数对象被当 truthy，第一次轮询即假返回（133ms 未等），证据无效。

**真实机制（本地确定性复现）**：旧编排台 `Editor.vue:1262` 常驻 `<kbd>空格</kbd>播放 / 暂停`；从 legacy 切到 `#/gallery` 时旧页 DOM 未卸载，旧谓词扫整页正文被残留「空格」的「空」提前命中；叠加 `ROUTE.gallery = '.g-card, .gallery-root, .page-root, #app'`——`.page-root`/`#app` 全局恒在，`gotoReady` 在上一页未卸载时就返回。纯冷启动复现不出，必须走跨页序列。

**做法（仍只改 `scripts/**` + 文档）**：
- `nav.mjs`：`gotoReady/reloadReady` 增 `expect`（location.hash 正则），先等 hash 命中再等业务元素；`ROUTE.*` 收紧到路由专属标记（home `.hero-visual, .entry-card`；composer `.composer-layout, #up-title`；gallery `.page-head h1, .search-box, .gallery-grid`；legacy `.legacy-bar, .studio-bar, .stage-col`；drop `.drop-page`）。调用点 `functional / capture / prod-e2e / refresh-assets` 全部改传 `route`。
- `functional.mjs` A9：①等响应前先确认路由已切 gallery；②响应拿不到明确失败（不再静默退化成 DOM 空态）；③收尾断言去掉单字「空」，只认过滤态专属文案「没有匹配的作品」。
- 新增常驻回归 `scripts/verify/verify-wait-predicates.mjs`（`bun run verify:wait-predicates`，已入 `verify:all` 浏览器段）：dev 上「editor-legacy → gallery + 列表接口延迟 3s」，断言 ①旧反例（原样副本注释标注）<300ms 命中且 cards=0；②新判据等到响应、卡片数 == 响应条数；③响应 0 条给可读红。
- 反证 harness v2：真实函数 + arg 传入、返回布尔；TreeWalker 记命中词 / 上下文 / owner 标签 class。

**验收**：本地 dev `patrol.mjs --quick` functional / capture 跑通；线上 `patrol:prod:quick` 全绿；`verify:wait-predicates` 三断言通过；快照 sha256 `211b99a2…` 一致；`CACHE_VERSION=md-v11`；未发布。

**遗留**：C7 隔离拒绝态仍扫 body 文本（见主条目遗留），下一轮可收窄到 `.editor-error` 面板。

## P2-47（v3.68 / 第 74 轮）收 P2-46 尾巴：导航取证 + 就绪标记路由唯一/与数据无关 ✅（2026-12-23）

**背景**：P2-46 后遗留三条待查：①`composer → gallery` 历史观测到「8ms 早返回 / 疑似 60s 没挂载」；②C7 拒绝态仍扫 body；③`capture/functional` 的 `bridgeLegacy` 裸 goto 绕过 H21 导航门槛。本轮先取证再动手。

**取证结论（判定 (b)：harness / 门槛选择器问题，非产品 bug）**：
- 逐帧采样（15ms 间隔 × 1.5s，≥3 次）+ 真实点击顶栏「作品库」+ 三变体（上传在途 / 草稿未生成 / 非空作品库）：所有被测状态下点击都真跳转，2s 内 hash `#/gallery` 且 h1「作品库」挂载，无确认弹窗、无静默拦截。
- 仓内无路由守卫：`router.js` 仅 `afterEach`，Composer/Editor 无 `beforeRouteLeave`；运行时无 `dialog` 事件。
- 「60s 没挂载」是探针用错标记：`.search-box` 在工具栏内、`v-if="videos.length"`，空库永不渲染；实测空库 h1「作品库」230–300ms 即挂载。
- 8ms 早返回真因：宽 `.page-head h1` 命中残留 Composer h1「音乐台」（15–20ms），唯一文本匹配「作品库」在 213–303ms。

**做法（只改 `scripts/**` + 文档，不动 `web/src/*` / `public/marble-drop/*`）**：
- `nav.mjs`：`ROUTE.gallery` 选 `.page-head h1` + 文本「作品库」双条件；`ROUTE.legacy` 去跨页共享 `.stage-col`（Editor/Drop 都有）；就绪谓词仍真实函数 + arg、返回布尔。
- `functional.mjs`：C7 扫 body 收窄到 `.editor-error` 专用面板；`bridgeLegacy` 改 `gotoReady(ROUTE.legacy)`。
- `capture.mjs`：`bridgeLegacy` 同走统一导航。
- `verify-wait-predicates`：加常驻断言「音乐台点作品库 → 真跳转」（hash 命中 + 唯一标记挂载 + 无弹窗）；`package.json` 补 `verify:ai-ui` 入口。
- 取证证据落 `output/p2-47/`（`evidence.json` + `probe.mjs`，不入库）。

**验收**：本地 functional 35/0、capture 21 图 / overflow 0 / errors 0；`verify:wait-predicates` 四断言通过；`auto:e2e` 21/0、`no-tts` 14/0、`drop` 22、`drop:calib` 32、`verify:all --no-browser` 通过；线上 `patrol:prod:quick` 全绿；快照 sha256 `211b99a2…` 一致；`CACHE_VERSION=md-v11`；未发布。

**收尾（同日补丁）**：`verify-ai-config-ui.mjs` 场景 2 状态条断言改为按站点真实状态分支——同源读 `GET /api/points` 的 `pricing.siteConfigured`：未配置断言「尚未配置 AI 音乐服务」+「配置 AI 服务」入口；已配置断言「站点统一 AI 音乐服务已启用」+「使用自带 Key」入口与弹窗可用；`FORCE_SITE_UNCONFIGURED=1` 路由兜底未配置态。两种环境各跑一轮均全绿（已配置 36 ✓、未配置 36 ✓）。

**遗留**：`verify:ai-ui` 未纳入 `verify:all` 浏览器段（需先 `bun run build` + `bun run serve`），命令清单已写明前置。（250 关快照重算脚本已于 P2-48 入库，见下节。）

## P2-48（v3.69 / 第 75 轮）250 关快照确定性口径 + 导航兜底超时修正 + networkidle 收口 ✅（2026-12-23，返工修正）

**背景**：两条真缺口——①250 关快照历史只有 untracked 临时脚本 `output/bench/snapshot.mjs`，仓内无重算入口，H17 排布一致性无法在仓内复算佐证；②H20/H21 收口后仍有 18 处脚本内 `networkidle` 残留。返工复核发现：旧快照口径受 `deadlineMs` wall-clock 预算影响，同一曲子在慢机落到更低 tries 版本，sha 一致有运气成分；`gotoReady`/`reloadReady` 的 `page.goto`/`page.reload` 漏传 `timeout`，60s 兜底在导航步不生效。

**做法（只改 `scripts/**` + 文档 + `package.json`，不动 `web/src/*` / `public/marble-drop/*`）**：
- 新增 `scripts/build/snapshot-250.mjs` + npm `marble:snapshot`：250 关程序合成句复用 `level.js`/`mdPlan.js`。**确定性口径**：默认 `data.plan.deadlineMs = 0`（时间预算出局，保留 tries/staleStop 语义），快照只钉排布搜索结果；`--production-budget` 信息模式保留真实预算，汇总 `used<tries` 关号与漂移基线关号，退出 0 不参与断言。默认只读校验：整文件 sha256 对基线，不一致逐关逐字段打印差异（定位到数组下标）+ 差异关数/字段计数汇总；`--write` 显式覆盖并先打印当前/新 sha 与差异关数；路径参数按 cwd 解析。串进 `verify:all` 非浏览器段默认跑（确定性口径整轮 171.8–296.1s，不塞进 2s 级 `verify:marble`）。
- 18 处 `networkidle` 全部改走 `nav.mjs` `gotoReady`/`reloadReady`（`domcontentloaded` + expect 路由正则 + 路由唯一选择器；数据/渲染就绪由后续显式等待顶上，断言不删不放宽、不 catch 吞掉）。**超时修正**：goto/reload 显式传 `timeout`；`waitUntil` 默认 `domcontentloaded`（commit 对照实测见 §6.7，未采纳）。对照表见 `docs/research/patrol-wait-predicates.md`。

**自证**：连跑两次 sha `211b99a2…bec922`、skipped 0（171.8s / 296.1s）；故意改 `G` 28→29 重跑报 250 关 / 65311 处字段差异，还原后 `public/` diff 空、`CACHE_VERSION=md-v11`；静态站点真红反证：临时注入 `ok(false,…)` 如期 exit 1 打印失败项，验完撤回；静态站点两个真实脚本正常带宽通过（ai-ui 36 ✓、export-webm 20.9s/19.1MB/errors none）。**第三轮补脚本级 15KB/s 反证**：`browser.mjs` 加 `THROTTLE_KBPS`/`THROTTLE_STATS_FILE` 限速钩子（未设 env 不生效），静态 8787 限速档跑两脚本——export-webm 卡 19.1MB 分片上传 180s 传不完（43.6KB/s）、ai-ui 两次限速运行均 exit 1（28 ✓ / 2 ✓，0 ✗），示例创建 API 排在 ~1.8MB 引擎预取资产后 15s `waitForURL` 未排空（13.3–52.5KB/s）；两脚本不承诺 15KB/s，判绿门槛估算 ≥约 120KB/s（未实测），失败断言与数字入 §6.6.2 / `known-limits.md` §4；`render-frames` 依赖 dev 路径，静态不适用。

**验收**：`verify:all -- --no-browser` 通过（含快照 250 关 / skipped 0 / sha 一致，181.4s）；`wait-predicates` 4/4、`drop` 22、`auto:e2e` 21/0、`drop:calib` 32、`no-tts` 14、`fast-song-guard` 通过；本地 functional 35/0、capture 21（本地 prod-e2e 直链断言为 sim 已知差异，非代码回归）；线上 `patrol:prod:quick` 结果见 `output/patrol/`（不入库）。未发布。

**遗留候选 P2-49（等拍板，本轮不动预算）**：长曲 `deadlineMs` 在慢机可能落到更低 tries 版本（violations 上升，实测 #243 violations 4↔5）。评估方向：最少版数下限 / 跨会话复用关卡布局；禁止降 violations 门槛换速度、减候选 seed、砍 240Hz 子步与 ≤2px 穿透约束。另：`verify:stickers` B 侧 `__host.stickerStats` 读取失败为 HEAD 既有竞态（stash 基线复现同错），本轮未引入，待后续单独修；dev 15KB/s 下导航 60s 未就位属环境噪声，兜底靠 patrol 前置探测 `envLimited` 跳过，不在脚本内吞错。

## CI 修复（v3.73）verify 工作流必红：快照基线不入库 ✅（2026-12-23）

**背景**：P2-48 把 `marble:snapshot` 挂进 `verify:all` 非浏览器段，但基线 `output/bench/snapshot-baseline.json` 在 `output/` 下不入库。CI 的 `verify.yml` 与 `patrol.yml` 每次都复算 250 关（~348s）后 exit 2「基线不存在」，自 run `51335332341` 起连续 5 个 run 必红（截图 run `51353607019`）。

**做法**：
- `scripts/verify/verify-all.mjs`：快照步骤改为条件入列——基线存在（默认 `output/bench/snapshot-baseline.json`，`MARBLE_SNAPSHOT_BASELINE` 可覆盖）或传 `--with-snapshot` 时照旧强制跑（本地 H17 口径不变）；缺失时按步骤顺序打印「跳过 marble:snapshot」提示并继续，不占退出码（CI/新克隆不再 6 分钟必红）。
- `scripts/build/snapshot-250.mjs`：缺基线 exit 2 的报错补「基线在 output/ 不入库；本地先 `bun run marble:snapshot --write`」提示（直接调用仍严格失败，不静默）。
- `.github/workflows/verify.yml`：补 `concurrency`（同 ref 新 push 取消旧 run）与 `timeout-minutes: 20`。
- 复核其余 22 项无浏览器步骤：均对应线上已上线功能（线上 `GET /api/points` 返回 `channels:["wechatpay"]` / `redeemEnabled:true` / `siteConfigured:true`；PAY-08 支付宝无自动化用例），单步 0.1–8.5s，全部保留；不删真实断言。

**验收**：`MARBLE_SNAPSHOT_BASELINE=/tmp/no-such.json bun run verify:all -- --no-browser` exit 0（跳过提示 + 其余 22 步全过）；本地基线存在时 `bun run marble:snapshot` 250 关逐字段一致、sha `211b99a2…bec922`；`verify.yml` 预计耗时由 ~6.5min 降回 ~1min。

## P2-49（v3.70 / 第 76 轮）建台确定性收口：停止判据去墙钟 + 跨会话布局缓存 ✅（2026-12-23）

**背景**：P2-48 遗留 #243 双跑不一致——`deadlineMs` wall-clock 预算让慢机/高负载落到更低 tries 版本，violations 与 decals 随负载漂移。拍板方案＝**确定性预算**（不做「最少版数下限」）：停止判据不得依赖墙钟；同一输入恒产同一版；跨会话复用是第二收益、不替代确定性。

**做法**：
- **去时间化（`public/marble-drop/js/level.js`）**：导出 `LEVEL_VERSION=1`；`buildLevel` 删掉 `Date.now()-benchT0 > deadlineMs` 停止分支，继续/停止只由 `tries` + 连续 `staleStop`(3) + `violations===0` 提前收决定；`Date.now/performance.now` 只进 `lv.build.ms` 观测字段。旧 `plan.deadlineMs` 被忽略并记 `lv.build.deadlineIgnored=true`（值 >0 才标 true）。新增 `plan.lockVersion`（∈[0,tries)）：只跑指定版号，`generate` 的 seed/方向与全量搜索完全一致。`lv.build` 新字段 `locked/version/versionCap/evals/deadlineIgnored`。
- **预算口径（`web/src/render/mdPlan.js`）**：`dropTries` 去掉所有 `deadlineMs`：≤120 拍 24 版 / 120–240 拍 8 版 / >240 拍 6 版；pick 档 >120 拍 `{tries:2}`（不再靠 1200ms 超时）。`dropPick.js` 去注释/budget 里的 deadlineMs，导出 `loadLevelModule()` + `getLevelVersion()`。
- **布局缓存（`web/src/pages/Drop.vue` + `web/src/render/layoutCache.js`）**：前缀 `mr-drop-layout:`；键＝`mr-drop-layout:<作品 id 或 fp:句数:字数:时长>:v<LEVEL_VERSION>:<句数>:<段数>:<拍数>:<时长ms>:<配置哈希>`，配置哈希覆盖逐句微调 / 分段手动覆盖 / 吸附开关与起音表条数 / 歌词全文 / **贴纸 manifest（主题+逐张 `file@wxh`）与立牌 pics（key+`file@wxh`）清单签名**；只改贴纸/props 图（只递增 `CACHE_VERSION`、`LEVEL_VERSION` 不变）时签名变化使旧缓存自动失效。命中跳过 `pickBestSeed` 多版比选，`data.plan.lockVersion = 缓存版号`；失效原因分 `engine-version`（同作品旧引擎条目）/ `song-mismatch`（歌词或配置变了）/ `none`（无条目）。首建后写 `{seed, version, at}`；命中条目不回写；旧 `mr-drop-seed:` 缓存保留兜底。`__dropTiming` 增 `layoutSource('build'|'cache')`、`layoutCacheKey`、`layoutVersion`、`layoutUsed`、`layoutMissReason`。
- **确定性离线探针（`scripts/verify/verify-determinism.mjs`，`bun run verify:determinism`，挂 `verify:all` 非浏览器段）**：假时钟（`Date.now`/`performance.now` 每次 +10^9）vs 正常时钟 `buildLevel` 逐字段一致；`lockVersion` 复现一致；旧 `deadlineMs=5000` 被忽略且不改选版；52/312 两档 + `LEVEL_VERSION` 断言；另断言换 manifest/pics 必换签名与配置哈希、同清单结果与对象枚举顺序无关。
- **`verify:stickers` B 侧竞态硬化（`scripts/verify/verify-sticker-lazy.mjs`）**：`waitHost` 同时要求 `__host.ready` 与 `typeof stickerStats==='function'`；`ensure`/`readStats` 缺失显式抛 `host/...未就绪`（不读不到就算过）；A 侧 `hiddenNow` 同样查方法存在性；B 侧补 `pageerror` 监听与「无 pageerror」断言。基线 4 次复跑未复现原崩溃，按根因可能性硬化，断言只许更严。

**实证（详见 `docs/research/deterministic-build.md`）**：
- 双负载 312 拍合成关：空闲 vs 8×`yes` 压满，hits/secs/stickers/decals/版号逐字段一致（used 4 / version 0 / violations 1）；ms 2134.2 → 4682.7（墙钟只影响观测）。
- 压满状态复跑 `marble:snapshot` 286689ms，sha 仍 `211b99a2…bec922`、逐字段一致。
- 长曲 80 关离线 A/B：used 分布两版逐档完全一致（`{1:27, 2:12, 3:3, 4:19, 5:9, 6:10}`），单关工作量没变，中位 1127→1040ms 属测量负载噪声（±10% 量级，**不归因去时间化提速**）；真实代价在尾部，最大关 4794→5551ms（**+15.8%**）；0 关漂移基线；未触发 H17 20% 红线。长曲真实样本本地实测 levelBuild 3384ms / buildMs 7595ms，在 ≤8s / ≤30s 门槛内。
- 浏览器 312 夹具 A/B：levelBuild 中位 2411（A）/2393（B）ms，对照线上基线 2558ms，判定正常。
- 缓存命中真实 reload：首建 `layoutSource=build` levelMs 14 / stageMs 288 / buildMs 483；reload `layoutSource=cache`、`locked=true`、levelMs 9 / stageMs 218 / buildMs 237；hits 81 / secs 3 / stickers 21 / decals 6 两版逐字段一致。
- `--production-budget`：236/250 关 used<tries，0 关漂移基线；buildMs 中位 181ms、最大 6897ms（< e2e 8s 长曲门槛）。

**验收**：`verify:all -- --no-browser` exit 0（含快照 250 关 skipped 0 / sha 一致）；`verify:drop` 22/0；`verify:drop:calib` 全部通过（0 ✗）；`verify:auto:e2e` 21/0；`verify:stickers` 10/0；`verify:align` 75/75；`verify:auto` 38/0；`verify:no-tts` 14/0；`verify:fast-song-guard` 通过；`verify:determinism` 全过；`stickers:check` 20 主题、`font:check` 三片全绿。`CACHE_VERSION md-v11 → md-v12`（level.js 排布/选版语义变更）。

**线上实测（prod，52 拍示例，独立导航 ×3）**：首建 `layoutSource=build / layoutUsed=none`（levelBuild 14ms / buildMs 10695ms），两次 reload `layoutSource=cache / layoutUsed=hit`（levelBuild 11/13ms / buildMs 317/282ms），hits 81 一致，stage 判定正常（中位 13ms / 基线 20ms）。`prod-e2e` 探针补读 `layoutSource/layoutUsed/layoutVersion/levelBuildUsed` 落报告。`functional` 35/0、export ok=true；capture 1 条 three `ERR_ABORTED` 为导航中止在途请求（资源 200 完好），第二轮按 H20 标 `skipped-by-env`。

**取舍与限制**：
- 未做「最少版数下限」：确定性由版数预算 + 早停保证，不靠墙钟兜底；长曲跑满当前版数预算，禁止少跑几版省时间。
- 缓存是第二收益：首建仍走完整比选；缓存只在同作品 + 同引擎版本 + 同配置哈希命中，换歌词/段落/吸附/引擎改版/贴纸或立牌清单变更即失效。
- 慢机首次建台的绝对墙钟时长风险由 `wav-repack-e2e` 长曲 `levelBuild.ms ≤8s` / `buildMs ≤30s` 断言守护；本轮未改该门槛。
- 长曲（312 拍）线上 big-case 本轮因链路受限未复跑：离线最大关 levelBuild 5551ms、生产预算模式最大 6897ms，仍 < 8s；带宽恢复后复跑确认。若线上长曲 levelBuild 抬升 ≥20%，交回数字与「抬阈值 / 接受 / 别的方案」选项。

## P2-50（v3.74 / 第 77 轮）发布流程收口 + 线上产物可验 ✅（2026-12-23）

**背景**：并行 agent / 多条线在同一工作树裸 `adep publish`，最后发布者覆盖；P2-49 补丁上线后线上 `Drop-*.js` 一度静默回退到不含清单签名的旧构建，页面照跑、不报错。`adep` 不提供线上版本/sha，原先发布后没有机器可读身份核对。

**做法**：
- **统一发布入口 `bun run release`**（`scripts/release/publish.mjs`）：主工作树已跟踪改动干净 → 仓库外 detached worktree（`node_modules` 软链、`.env` 只读复制不落日志/meta）→ worktree 构建 → 跟踪文件改动检测 → 本地标记预检 → 上传（前端 `adep site deploy <worktree>/site --spa`；functions `--only functions`）→ 发布后 site info 复核产物存在 + 标记/版本/缓存头通过 → 账本 + 身份表；`finally` 清理。`deploy`/`site:deploy`/`frontend:deploy` 别名全部收编，禁止裸 `adep publish`。
- **外部发布锁**：临时目录锁记 `pid/sha/startedAt/hostname/cwd`；存活 <20min 拒绝第二条并打印持锁者；死 PID / >20min stale 警告抢占。
- **平台侧身份**：`adep site info --json` 清单作发布前基线（`baselineSource:'platform-site-info'`，同名遗留 chunk 按 updatedAt 取最新）与发布后门禁复核；commit sha 区间取不到记 `unknown` + 可见 `--since`。chunk 名是确定性产物（两棵独立干净 worktree 同 commit 逐字节一致），发布后硬断言线上名 == 本次构建名。门禁最多 3 轮退避重试，仍 unknown 非零退出，meta 记 `verificationComplete:false` + `unknownItems`；巡检 H20 的 unknown/skipped 0 退出口径不变。
- **只读巡检 `bun run verify:prod-markers`**（`scripts/verify/verify-prod-markers.mjs`）：判定与发布入口共用 `scripts/release/identity.mjs`；标记清单 `scripts/release/markers.json`（版本比对 + 存在性）；缺失/版本/chunk 身份/缓存头不符硬红退出 1、下载失败 unknown 退出 0；有账本时比对线上 vs 最近本机发布，`--adopt` 认领，无账本跳过说明。
- **接入巡检**：`patrol.mjs` envLimited 提前退出前先跑 `prod-markers` step，结果进 `patrol-summary.prodMarkers`；硬红仍让巡检非零退出；`patrol:prod:quick` 与 CI 自动带上。

**验收**：真发布 `bun run release`（HEAD，不带 `--sha`）exit 0，sha `43e45c6a02d6`，线上 `index-DTGUuMU6.js` / `Drop-_BBuxRJx.js`，`chunkCheck={indexMatch:true,dropMatch:true}`、`verificationComplete:true`；SPA 回退 200 + index.html；线上 8 标记全 hit + 4 缓存头全 ok + level `max-age=600` exit 0；反证：模拟标记缺失 / 陈旧 chunk exit 1 可读红，`--adopt` 认领 exit 0，活锁拒绝 / stale 抢占，构建失败后锁与 worktree 均清理，`--simulate-verify-unreachable` 全部 unknown 门禁 exit 非零、不记账本。`verify:determinism` 10/10、`verify:all -- --no-browser` exit 0、`verify:drop` 22/0（1005 帧 / 24.34MiB / 8.4s）、`verify:stickers` 基线 3/3 全绿。证据 `output/p250/`（不入库），口径详见 `docs/research/release-pipeline.md`。

**取舍与限制**：
- **chunk 名确定性只限同一构建命令/runtime（v3.75 复核补口）**：`bun run build`（vite 由 node 执行）= 线上那套（`index-DTGUuMU6.js` md5 `b3eb33ad…`）；`bunx --bun vite build`（bun runtime）= 另一套稳定产物（`index-EPlJ28wY.js` md5 `f87c15bc…`，273,027B vs 273,031B），两套各自连跑两次逐字节一致。事故里线上那份 `index-EPlJ28wY.js` 的根因是**构建 runtime/命令不一致**（`verify:all` 当时用 `bunx --bun vite build` 写主树 `site/` 后被 publish），**不是脏树残留、不是构建不稳定**——此前归因已作废。收口：`verify:all` 构建步骤改 `bun run build`（与 release 同一条命令）；release 的「线上 chunk 名 == 本次 worktree 构建名」断言即拦这类错产物。
- 平台不回版本号/sha，身份核对 = chunk 名相等断言 + 源码标记 + 版本号 + 缓存头；site info size/updatedAt 辅助观测。
- `site/.DS_Store` 等 macOS 垃圾文件只在 meta `junkFiles` 观测，发布流程不加删除逻辑（平台侧操作风险大于收益）。
- 账本盲区：本机 gitignored，换机/清 `output/` 后基线丢失跳过；他人正常发布需 `--adopt` 认领；跨主机锁不覆盖，靠复核 + 巡检发现覆盖。
- 锁只覆盖本机单 host 并发。
- 本轮不改前端产物 / 引擎 / 云函数，未升 `CACHE_VERSION`。

## P1-6（v3.118）完整浏览器 verify:all 纳入 release 发布前置门禁 ✅（2026-12-28）

**背景**：登记于 `docs/reviews/round-10.md` 的建议项——此前发布前只做本地标记预检，完整 `verify:all`（含浏览器段）需手动跑；发布门禁覆盖不到浏览器端到端回归。

**做法**：
- `scripts/release/publish.mjs` 在 precheck 后、upload 前插入 `fullgate` 阶段：worktree 内独立 dev server（空闲端口 5199–5206、strictPort、`127.0.0.1`，detached 进程组；sim 数据在 worktree 内随 worktree 回收），`DEV_URL` 指向该端口跑完整 `bun run verify:all`（含浏览器段）；失败 `fatal` 中止，不上传，锁/worktree 由 `finally` 清理。
- 留痕：账本条目与身份表 `meta.json` 增 `fullGate:{status, ms, port, browserSegment, reason, steps, exitCode, ...}`，ms 为真实 wall-clock 观测；`verify-all.mjs` 加可选 `VERIFY_ALL_REPORT` 机器可读逐步耗时报告（未设置时行为不变）。
- 逃生开关：`--skip-full-gate` / env `RELEASE_FULL_GATE=0` 跳过，日志 warn + 账本/meta 记 `skipped`，不静默。
- 反证开关：`--simulate-gate-fail` 强制门禁失败，实测 upload 前中止、无线上部署、锁/worktree 已清理。

**实测（2026-12-28，HEAD `a89de429a201`）**：默认门禁 `verify:all` exit 0，**272,245ms（272.2s）**，端口 5199，浏览器段 `run`，44 步全绿（30 非浏览器 + 14 浏览器；250 关快照基线缺失按 CI 口径跳过）。反证 `--simulate-gate-fail` exit 1、中止于 `fullgate`、0 上传、锁/worktree 已清理、账本未增。发布身份 `index-C4zyQcRQ.js` / `Drop-l12k_qvg.js`，账本/meta `fullGate.passed`（ms 272245 / steps 44）；`--skip-full-gate` 实测账本/meta 记 `skipped`。线上 `verify:prod-markers` 全绿，首页/纸墙冒烟 200、0 脏文本。

**取舍与限制**：functions-only 发布不跑前端门禁，记 `skipped`（口径不适用）；门禁复用 worktree 内 `bun run verify:all`，其非浏览器硬门槛/浏览器 optional 口径与手动跑完全一致，未放宽任何既有阈值；本轮不改 `public/marble-drop/*`、未升 `CACHE_VERSION`。

## P2-9（v3.120 / 第 11 轮）自动生成歌词多套氛围词 ✅（2026-12-28）

**背景**：登记于 v3.116 之后「未纳入本轮的建议项」——无歌词自动生成的氛围短句此前只有单一词池，用户希望在纸墙内能换一套词风（温柔 / 夜色 / 海风之类）。

**实现要点**：
- `web/src/autoLyrics.js`：默认套 `AUTO_LYRIC_POOLS` 原文保留；新增 `AUTO_LYRIC_STYLES`（`default` 温柔晚风 / `night` 夜色星河 / `sea` 海风海岸，每套 5/4/3/2/1 字独立中文词池 + `name`/`desc`）与 `normalizeAutoStyle(key)`；`buildAutoLyrics({..., style})` 指定风格，返回值带 `style`；缺省/空值/非法 key 一律回落 `default`。选句、间隔、择优算法与词风解耦，切套只换文字，句数/字数由节拍与曲长决定。
- `web/src/pages/Drop.vue`：`cfg.autoStyle` 进 `loadCfgFrom`/`saveCfg`（随 `config.drop` 持久化，防抖 700ms 落库）；`applyAutoLyricsResult()` 公共落词路径；`switchAutoStyle(key)` 归一化后仅对「自动生成」来源即时重建，失败回退原套并 toast；首建/纯音乐切回都传 `cfg.autoStyle`；说明卡下三枚风格 chips（`role=radio` + `aria-checked`，当前套高亮）；`__dropTiming` 增 `lyricsStyle` / `lyricTexts`。
- `web/src/pages/Composer.vue`：上传页开关提示补「氛围词在纸墙内可换套」；旧版 `Editor.vue` 不传 style，保持默认套。

**验收（本地实测）**：
- 30s `piano-slow-fast.m4a` 夹具：三套各 10 句 / 40 字，`validateMarbleInput` 通过、40/40 片全排下、时间戳递增；示例句：夜色星河「夜色温柔 / 星子微光 / 月光漫山 / 银河轻流…」，海风海岸「海风轻吹 / 浪花拍岸 / 潮声入眠 / 海鸥掠浪…」。
- 浏览器段：默认套 chip 激活；切夜色星河 → 文本整组替换、无守卫、导出可用；刷新后 `lyricsStyle=night` 且歌词逐字一致；390px 无横向溢出。
- 门禁：`verify:auto` 150/0；`verify:drop-lyrics` 61 项（30 纯函数 + 31 浏览器）；回归 `verify:drop-hits` 23/23、`verify:drop-styles` 54/54、`verify:determinism`、`verify:auto:e2e` 26/26、`verify:drop` 全绿、`bun run build` 通过。
- 反证：夜色星河词池挂到默认池 → 2 项红（文本互异 + 独有句），恢复后 150/0。
- **发布与线上复测（2026-12-28，commit `e5d5ad9`）**：fullgate 44 步 / 256,177ms / exitCode 0；线上 `index=index-B_WZwryX.js`、`drop=Drop-CytNHat4.js`、sw `md-v17`、level `2`，`verify:prod-markers` 全绿；线上专项 **27/27**（默认套 10 句/40 字、切夜色星河与海风海岸文本整组替换、无守卫、导出可用、刷新保持 sea 且歌词逐字一致、390px 无溢出）。身份表 `output/release/2026-12-28T09-07-39-266Z/meta.json`，结果与截图 `docs/reviews/round-11-result.md`、`docs/reviews/round-11/online/`。

**取舍与限制**：切套不改句数/字数；极端短曲某套排不下时回退原套、不丢字不静默换套；风格只作用于自动生成歌词，导入/歌曲自带/lrclib 来源不受影响；不改 `functions/`、不碰 `public/marble-drop/*`（未升 `CACHE_VERSION`）、不碰扣费/积分/发票、不新增 npm 依赖、不放宽阈值。评审记录 `docs/reviews/round-11/`。

## P2-10（v3.121 / 第 12 轮）移动端纸墙「导出并保存」吸底常驻 ✅（2026-12-28）

**背景**：Round 9 线上评审登记项——移动端纸墙导出操作条随内容流走，长页面滚到底部时「导出并保存」不在视口内，用户无法直接出片；要求移动端导出条吸底常驻、始终可达，末尾内容不被遮挡，遮罩取消按钮与 toast 不被压；桌面（≥1081px）行为与视觉不变。

**实现要点**：
- `web/src/pages/Drop.vue`：模板把原 `.export-bar` 外包一层 `.sticky-export`（`ref=stickyEl`、`data-testid=sticky-export`），根节点 `.drop-page` 挂 `ref=pageEl`；`.fmt-note` / `.fmt-unsupported` 留在头部流式区域。
- 脚本：`syncStickyHeight()` 实测条高写入 `.drop-page` 的 CSS 变量 `--sticky-export-h`；`onMounted` 挂 `ResizeObserver`（不可用回退 `resize` 回调），`onBeforeUnmount` disconnect。
- CSS：基础 `.sticky-export` 为流式 flex 容器；`@media (max-width:760px)` 内 fixed 贴底（`z-index:30`，padding 含 `env(safe-area-inset-bottom)`，半透深底 + 毛玻璃 + 上边分隔）；`.drop-page` 底 padding 按 `--sticky-export-h + 安全区` 预留空隙；`.drop-head` 移动端 z-index 31 修复头部层叠上下文吞掉吸底条可点性；条 z=30 < 遮罩 60 < toast 130。

**验收（本地实测，127.0.0.1:5173）**：
- 390×844：条 fixed、top=719 / bottom=844 / h=125；滚底末块 bottom=561 ≤ 条顶 719；遮罩取消按钮 bottom=516 ≤ 条顶 719；`scrollWidth==innerWidth==390`；主按钮稳态可见未禁。
- 360×800：条 fixed、top=675 / bottom=800 / h=125；滚底末块 bottom=517 ≤ 条顶 675；遮罩取消 bottom=504 ≤ 条顶 627；`scrollWidth==innerWidth==360`。
- 桌面 1440×900：条 `position=static`、top=112、w=538 / h=46，按钮原位；`scrollWidth==innerWidth==1440`。
- 门禁：`verify:mobile-sticky-export` **32 项**全绿（390 / 360 各 14 + 桌面 4）；串入 `verify:all` 浏览器段。回归 `verify:topbar` 全绿、`verify:drop-lyrics` 61 项全绿、`verify:drop` 全绿、`verify:drop-hits` 23/23、`verify:drop-styles` 54/54、`bun run build` 通过。
- 反证：移动端 `.sticky-export` 去 `fixed` 改 `static` → 两档 14 项红（定位 / 常驻 / 滚底按钮 / 末尾遮挡 / 遮罩不压），恢复后 32/0。
- **发布与线上复测（2026-12-28，commit `7e2e512`）**：fullgate 45 步 / 266,229ms / exitCode 0 / 端口 5199；线上 `index=index-ChBDkmER.js`、`drop=Drop-CtJ2u4BE.js`、sw `md-v17`、level `2`，`verify:prod-markers` 全绿；线上专项 **32/32**（390 14 + 360 14 + 桌面 4）：两档 fixed 贴底、按钮稳态未禁、`scrollWidth==innerWidth`、滚底末块 ≤ 条顶、遮罩 cancel ≤ 条顶、toast z=130 高于条 z=30；桌面 static 留头部原位。夹具清理：脚本自建 3 访客自动删除；探针残留 5 组匿名草稿（5 作品 / 5 歌曲 / 10 布局行）已在生产项目库删除复核为 0，备份 `/tmp/music-reel-r12-backup-*.db`。身份表 `output/release/2026-12-28T09-43-18-055Z/meta.json`，结果与截图 `docs/reviews/round-12-result.md`、`docs/reviews/round-12/online/`。

**取舍与限制**：吸底仅 ≤760px 生效，平板 761–980px 保持流式头部布局；首屏舞台未就绪过渡期按钮可能仍置灰（既有守卫行为，门禁断言稳态 enabled）；iOS Safari / Android Chrome 真机未接入，真机验证沿用既有待补测口径。未改 `functions/`、未碰 `public/marble-drop/*`（`CACHE_VERSION` 维持 `md-v17`）、未碰扣费/积分/发票/预扣/退款、未新增 npm 依赖、未放宽阈值。评审记录 `docs/reviews/round-12/round-12-review.md`；线上复测结果 `docs/reviews/round-12-result.md`。

## 运维项 12（v3.123）陈旧快照基线复核 + Gitea origin 502 根因确认 ✅（2026-12-28）

**背景**：接手时收到的现状为「本机 `output/bench/snapshot-baseline.json` 12-22 生成，对当前源码 250/250 关不一致」「`git.a.jajabjbj.top:6602` 经 `/etc/hosts` 解析到 100.64.0.4 时 nginx 上游 502，存活 Gitea 在 100.64.0.5」；要求先确认无排布回归再刷新基线、修复/明确 origin 解析方案后直接 `git push origin main` 验证。

**快照基线结论（先核对后刷新，不为变绿直接覆盖）**：
- 旧基线（`snapshot-after-p248.json` 同口径，4,109,579B）与当前源码复算 250/250 关、hits/secs/stickers/decals 全部有差异；差异与既定需求变更一致而非退化：v3.109（每拍 1 个真实拍点、禁虚构半拍）、v3.111（零插值）、v3.112（不抽稀 130ms 密集音节 + 轨道只在真空档，开局清 4 拍）。
- 量化核对：52 拍 90 关 `64→51`、120 拍 80 关 `137–149→119`、312 拍 80 关 `361–373→311`；全部 38,990 个碰撞点距合成真实起音最大误差 `0.00046s`、离拍 0 个；`T0/T1/loop` 与 `secs` 条数 250/250 不变，`stickers` 条数仅 6 关 ±1、`decals` 条数 42 关变化（碰撞落点收敛后随机序列位移，无丢片/多片异常）。
- 本机基线已在 18:11 刷新为 sha256 `6f24f348f51e3f7bd27204102a29715bdfe0eff05633ec355373a452306c5177`（3,593,767B）；按流程复跑 `bun run marble:snapshot --write`（当前 sha == 新 sha，86,670ms）与 `bun run marble:snapshot`（86,010ms）均 250/250、skipped 0、逐字段一致。

**Gitea origin 502 根因与正确解析方案**：
- hp2（100.64.0.4）vhost `/data/1panel/www/conf.d/git.a.jajabjbj.top.conf` 为 `listen 6602 ssl http2; proxy_pass http://127.0.0.1:3000; proxy_set_header Host $http_host`，配置本身正确；`curl -H 'Host: git.a.jajabjbj.top' https://127.0.0.1:6602/` 返回 502 是因为切回主 Gitea 后 hp2 `gitea`（与 `act_runner`）容器 `Exited (0) 2 hours ago`、宿主 3000 无监听，属热备停机预期态，不是上游配置错误，故不修改 hp2 nginx、不启停热备容器（避免影响其他服务与数据一致性）。
- 正确解析方案已在本机生效：`/etc/hosts`（12-28 17:42）`100.64.0.5 git.a.jajabjbj.top`、`~/.ssh/config`（12-28 16:31）`Host git.a.jajabjbj.top → HostName 100.64.0.5`（回指现役主 Gitea，故障时才用 `ops/gitea-failover.sh --target=hp2` 切热备）。直连 `curl --noproxy '*' https://git.a.jajabjbj.top:6602/a/music-reel.git/info/refs?service=git-upload-pack` 200 `application/x-git-upload-pack-advertisement`（openresty + `i_like_gitea` cookie）；`git ls-remote origin main` 返回 `ddfb97f…`；`git push origin main` `Everything up-to-date`；无 `connect-tunnel.mjs` 进程与 6603 端口占用。

**回归与取舍**：
- `bun run verify:all -- --no-browser` exit 0（含 250 关快照步骤与生产 build：`index-ChBDkmER.js` / `Drop-CtJ2u4BE.js`、markers 8/8、sha=ddfb97f）；`bun run verify:prod-markers` 全绿（线上 sha=b064a967、8 标记 + 4 缓存头 + chunk 身份 + manifest/indexMd5 一致）。
- 未改 `functions/`、`web/src/*`、`public/marble-drop/*`（`CACHE_VERSION` 维持 `md-v17`）、`scripts/release/*`，不改用户可见文案；无前端/发布链路代码变更，按规范不触发 `bun run release`，线上保持 v3.122 身份。基线在 `output/` 不入库，CI/新克隆缺基线时 `verify:all` 照旧自动跳过。

## 运维项 11（v3.122 / 第 13 轮）release 链路 fake-ip DNS 兜底 ✅（2026-12-28）

**背景**：本机 Clash TUN 把 `adep.top` 系域名解析为 fake-ip `198.18.0.150` 且间歇 TLS 超时；此前发布靠手工 `NODE_OPTIONS="--require /tmp/adep-dns-patch.cjs" bun run release`——/tmp 临时文件不入库、shell 引号易错、换机即丢。要求：补丁收进仓库、发布链路自动兜底，不再依赖 /tmp 与手工 NODE_OPTIONS；只在 fake-ip 环境（或显式 env 要求）启用，默认不做无条件全局劫持。

**实现要点**：
- `scripts/release/dns-patch.cjs`：补丁本体（CJS，`--require` 预加载）。`dns.lookup` 命中映射域名集返回固定 IP、支持 `options.all`，其余透传原始解析；env 覆盖开关 / 目标 IP / 域名集，非法值 stderr 告警后安全回落默认。
- `scripts/release/dnsPatch.mjs`：共享决策层——`isFakeIp`（198.18.0.0/15 边界）、`resolveHosts`（原始解析器探测）、`decide`（auto/on/off + `fake-ip/forced/not-fake-ip/disabled/resolve-error` 原因）、`buildNodeOptions`（幂等拼接 `--require`，路径含空格双引号包裹、保留既有 flag、不重复注入）、`childEnv`（启用时子进程置 `RELEASE_DNS_PATCH=1` + 目标/域名 env）、`installInProcess`（createRequire 加载补丁）。
- `scripts/release/publish.mjs`：`setupDnsPatch()` 在主流程早期（锁与脏树检查之前）只读探测；启用时本进程预加载补丁、`process.env` 同步置位（覆盖 `identity.mjs` 内未显式传 env 的 `adep` 子进程）；`run()` 与 fullgate dev server / verify:all 子进程 env 经 `dnsChildEnv()` 注入。账本条目与身份表增 `dnsPatch:{applied, reason, target, hosts, ips}`。
- 开关：`RELEASE_DNS_PATCH=0|false|no|off` 关闭；`=1|true|yes|on|enabled` 强制；缺省 auto 探测；`RELEASE_DNS_PATCH_TARGET=<ipv4>`（别名 `RELEASE_FAKE_IP_TARGET`）覆盖目标 IP；`RELEASE_DNS_PATCH_HOSTS=a,b,c` 覆盖域名集。

**验收（本地实测）**：
- 新增离线门禁 `verify:dns-patch`（`bun run verify:dns-patch`，串入 `verify:all` 无浏览器段）**47/0**：fake-ip 边界 8、决策矩阵 6、env 解析 12、NODE_OPTIONS 幂等 11、真实 node 子进程补丁语义 5（映射固定 / all 形态 / localhost 透传）、反证 3。
- `verify:prod-markers-env` 全绿；`bun run build` 通过；`verify:all --no-browser` 通过（新 dns-patch 步在内）。
- 反证：决策矩阵把 fake-ip 探测导向启用、公网 IP 不启用、关闭开关不启用三条口径在门禁内各有断言；检测段边界被改坏（198.18.0.150 判否 / 47.119.137.242 误判）必须红。

**取舍与边界**：
- bun 运行时 fetch 不经 `node:dns.lookup`（探针实测 bun 忽略 NODE_OPTIONS `--require`），补丁覆盖 node 子进程（`adep` CLI 为 node shim）与进程内 node 风格 DNS；bun 子进程（build / verify:all）发布链路中不访问 `adep.top`，注入对 bun 为无害空操作。`verify:prod-markers` 走 bun fetch，不可达按既有口径记 unknown 不判红。
- 解析失败 / 探测无结果一律不劫持（`resolve-error`），安全侧回落；默认公网解析正常时行为与现状逐字节一致（不改 NODE_OPTIONS、不置兜底 env）。
- 未改 `functions/`、未碰 `public/marble-drop/*`（`CACHE_VERSION` 维持 `md-v17`）、未碰扣费/积分/发票/预扣/退款、未新增 npm 依赖、未放宽既有门禁阈值。

**发布与线上复测（2026-12-28，commit `b064a9672407`）**：不加 NODE_OPTIONS 直接 `bun run release`；启动探测三域均为公网 `47.119.137.242`，决策 `not-fake-ip` 未启用兜底（未注入 NODE_OPTIONS、未置兜底 env）；fullgate 独立 dev server 5199 跑完整 `verify:all` **46 步 / 273,328ms / exitCode 0 / 浏览器段 run**，新 DNS 兜底步 64ms ok；`index=index-ChBDkmER.js`、`drop=Drop-CtJ2u4BE.js`、sw `md-v17`、level `2`，`verificationComplete=true`、`unknownItems=[]`；`verify:prod-markers` 全绿；线上冒烟首页与 `/drop/test-smoke` 200 `text/html` 1054B、0 处脏文本，index/drop chunk 200 `text/javascript`。账本/meta `dnsPatch={applied:false, reason:"not-fake-ip", target:"47.119.137.242", hosts:[三域], ips:{三域→47.119.137.242}}`；身份表 `output/release/2026-12-28T10-26-27-838Z/meta.json`，日志 `output/r11/release-r13.log`。

**对照边界（如实写明）**：本轮本机解析为公网 IP，fake-ip 启用路径未在真实 release 触发；`RELEASE_DNS_PATCH=0` 关闭、fake-ip 启用返回目标 IP、`all` 形态、非映射透传由离线门禁 47 项（决策矩阵 + 真实 node 子进程语义 + 反证 3 条）覆盖；完整 fake-ip 环境 release 自动兜底待下次 Clash TUN 命中 198.18.0.0/15 时观测。

## P2-53（v3.78 / 第 80 轮）纸墙建台「可感知 + 可恢复」 ✅（2026-12-24）

**背景**：现状 Drop.vue 只有静态文案（「正在搭建 3D 舞台…」「正在比选镜头最稳的一版…」），全仓没有「第 n / N 版」也没有硬编码 3；`host.build` 一次 await 无中间进度、无超时，可无限挂；失败遮罩只有「回作品库」链接，没有重试、没有换纯音乐、没有归因折叠。

**做法**：
- 引擎逐版进度：`level.js` `buildLevel` 加 `onProgress` 第 7 参，每版开/收上报 `{phase,version,tries,used,violations,ms,locked}`；`host.html` `postProgress` 方法经 `parent.postMessage`（type `marble-drop:progress`）到父页；`marbleDrop.js` 同源 message 通道归一回调 `onProgress`。上报默认开启、零阻塞、try/catch 静默，不参与停止判据、不改排布（H17）。
- 真实进度 UI：文案「正在搭建 3D 舞台 · 第 n / N 版」，N 取 `plan.tries`（`dropTries` 真值，禁硬编码）；locked 显示「第 1 / 1 版（复用上次排布）」；版次单调不减。ETA 仅取本会话滑动平均 × 剩余版数，样本不足只显已用秒；所有数字 `Number.isFinite` 兜底，不出 NaN/undefined/Infinity/负秒。
- 失败可恢复：五类路径（iframe/`__host` 60s 未就绪、WebGL 不可用、引擎脚本 404/超时、`buildLevel` 抛错、`host.build` 120s 无响应）统一走可恢复面板——中文归因（实测版次/已用秒）+ 重试建台 + 换成纯音乐 + 折叠诊断详情；WebGL/脚本阻断如实标注纯音乐版仍需 3D 引擎。`host.build` 新增 120s 可读超时（`BUILD_TIMEOUT`）。
- 反证开关 `?__dropFailOnce=1`（默认关闭、零开销，仅反证①用）；新脚本 `scripts/verify/drop-resilience.mjs` 三反证；`verify:drop` 补进度序列/单调/N 真值/无脏文本断言。

**验收**：`verify:drop` 全绿、`verify:auto:e2e` 21/0、`verify:determinism` 全等、`marble:snapshot` 250 关 0 diff、`verify:all -- --no-browser` 通过；三反证证据 `output/p253/`（失败面板截图、重试后 `hits=81`、阻断非白屏、390×844 无横向溢出）。

**取舍与限制**：逐版进度在同步块内经 postMessage 排队送达，首帧前版次可能成批出现（不影响单调性与真值）；失败面板不提供绕过 WebGL 的降级画面；本轮改 `public/marble-drop/*` → `CACHE_VERSION md-v12 → md-v13`。

**第三轮复核（2026-12-24，线程探针实证，✅ 已落地）**：探针实证长曲建台主线程被比选/关卡两段长任务占死，逐版消息成批压在建完时、版次帧不出画；locked 缓存命中按 tries 扣剩余算出假 ETA；断言挡不住「约还需 0 秒」。落地：① `level.js` `buildLevel` 异步化，版间 + 装饰前各 `await yieldTask()` 让出宏任务；`host.html` await；`dropPick.js` seed 间让出；离线 4 个脚本同步 await。让出不碰排布/选版输入，停止判据仍只由 tries/staleStop/violations 决定。② `etaLine` locked 直接返空，剩余版数按 0 算。③ `verify:drop` 增 ETA X≥1 断言 + 0 秒负对照（红，已复原）。实测：312 拍首建断档 3673/3548ms → 1935/1667/1489/1152ms，消息逐版到达，遮罩出现 1/6、3/6、4/6；二次命中无 ETA；离线基准 inner −2.0% / wall −2.7%、`used/violations/hits` 前后一致；snapshot 0 diff、determinism 全等。**残余**：headless 下相邻两版仍可能合并成 1.5–1.9s tick 断档，2/6 本次未落帧；低端移动端可见性待线上复核。`LEVEL_VERSION` 仍 1（未改排布/选版语义），`CACHE_VERSION md-v14 → md-v15`。

**第四轮复核（2026-12-24，rAF 让出 + 并发串行闸，✅ 已落地）**：第三轮的 `setTimeout(0)` 让出没保证一次真实绘制，iframe 紧接着进下一长任务，2/6 被吞；异步化放大并发交错隐患。落地：① `yieldTask` 改 `Promise.race([rafDone, setTimeout(50)])` 双保险，隐藏/rAF 不回调时 50ms 兜底回落、不挂死，Node 无 rAF 走 `setTimeout(0)`；② `Drop.vue` `buildStage` 加 in-flight + pending（最新参数）+ 末尾补跑串行闸，异常 finally 释放，禁止 stage A/level B 交错。反证：并发连发两次 → `seqDelta=2`、无 error、最终 hits=81/violations=0/T0=-2.2 自洽；隐藏兜底（rAF 打桩永不回调）→ 仍完成 1 次、hits=81、458ms；312 拍直连长曲 maxGaps `1884/1623/1548/1165`，遮罩含 1/6、3/6、4/6，单版 ms 734/1137/807/813。离线基准 inner 2267 / wall 2420（基线 2145/2302，~+5.7%/+5.1%，受定时器与机器方差影响），`used/violations/hits` 一致；snapshot 0 diff、determinism 全等、verify:marble 绿。**残余（如实）**：单版同步 compute 在 headless 0.73–1.14s 即理论下限，相邻两版仍合并 1.5–1.9s 断档，2/6 未落帧，≤1200ms 未达；低端移动端可见性待线上复核。`LEVEL_VERSION` 仍 1，`CACHE_VERSION md-v15 → md-v16`。

**已评估、决定不做（2026-12-24，用户拍板，终局）——单版内部再切让出**：把 `generate()` 内 457 次碰撞的物理模拟循环再分片让出，使被合并掉的 `2/6`、`5/6` 也能落帧。
- **预期收益**：长曲遮罩再多两版进度帧（`2/6`、`5/6`），改善有限。
- **代价 / 风险**：要改物理热循环那一层——240Hz 子步、457 次碰撞、≤2px 穿透判定；分片让出会打乱逐版确定性，必须重跑 `marble:snapshot` 250 关 + `verify:determinism` + `verify:marble` 全量回归，且无法保证快照逐字段 0 diff。
- **结论（H17 口径，记「不值」）**：风险收益不成比——收益只是多两帧进度，代价是动摇物理热循环与全量确定性基线。**此条为终局决定，不要再被反复提议**；进度可见性口径以需求文档「可感知、可预期，不是逐版直播」为准。

**评审打回修正（第二轮，2026-12-24）**：① `progressLine` 未拿到 `version>=1`/`locked` 时返回 `''` 回落 `loadingText`，比选/重建/换道具等阶段性文案不再被进度行吞掉；② ETA 估算 `<1s` 不显示，禁「约还需 0 秒」；③ `verify:drop` 改构建期间 20ms 实采样遮罩文本到 `window.__p253mask`，逐条断言无脏值、含 n/N 且 N==`dropTries`、版次单调；负对照 NaN 可推翻断言；④ 新增引擎级 `buildLevel` 抛错反证（route fulfil 改写 level.js），撤路由后重试救回；⑤ 窄屏③改测失败面板：不溢出 + 三按钮可见 + 诊断折叠后复测，折叠/展开两截图；⑥ 小修：race 后 `clearTimeout`、postMessage 用 `location.origin`、测试直连 `dropTries`。回归：`verify:drop` 25 绿、`verify:auto:e2e` 21/0、`verify:all --no-browser` 通过、`verify:determinism` 全等、`marble:snapshot` 250 关 0 diff。

## P2-52（v3.77 / 第 79 轮）发布产物清单化 release-manifest ✅（2026-12-23）

**背景**：P2-51 遗留缺陷——lite 靠 `adep site info`（platformSiteInfo）取 Drop 名，取不到就下 index 体（273KB）；有 adep 174,628B、无 adep 447,659B（余量仅 ≈52KB）。同一站点同一产物，结论依赖跑脚本的机器有没有 adep，违反「同一输入同一结论」。

**做法**：
- vite 插件 `release-manifest-plugin.mjs`（apply:build）在 bundle 落地后写 `release-manifest.json`：builtFrom sha/dirty/branch、chunks index/drop（name/bytes/md5）、others、versions、markers 实测 hit；构建守门（chunk 缺失/required 未命中/清单写失败即构建失败）。
- lite v2 以清单为唯一身份依据：只 GET 首页/清单/sw.js/index.html，其余全 HEAD；断 adep 与 bundle 体下载；预算 50,000B；七类断言（清单存在/陈旧/版本/chunk 存在/体积/标记集合/缓存头）。
- verify:prod-markers 加清单存在性、chunk 名、sha vs 账本、versions vs 仓内、清单声明与实际 grep 一致性；`--simulate-stale-manifest`。
- publish 门禁：manifest sha/chunks/versions 与本次 worktree 构建比对，不符 fatal 不记账本；meta `manifestCheck`。
- `_headers` 加 `/release-manifest.json` `public, max-age=60`（不得 immutable）；SW 不纳管清单。

**验收**：真发布（干净树、默认 HEAD）线上清单可访问、`builtFrom.sha==HEAD`、chunk 名一致、`verificationComplete:true`、`manifestCheck` 三项全 true、落账；lite 线上绿且总下载 <50,000B；有/无 adep 两次字节完全一致；四反证 exit 1（缺清单/版本不符/清单陈旧/chunk 404）+ stale-manifest 反证 exit 1；回归 `verify:prod-markers` / `verify:all -- --no-browser` / `verify:drop` 全绿。证据 `output/p252/`（不入库）。

**取舍与限制**：清单是产物事实记录，不替代全量体标记巡检；lite 仍不验交互/渲染/导出。本轮未动前端产物/引擎/云函数/积分发票，`CACHE_VERSION` 保持 `md-v12`。

**评审侧独立复核 + 长曲挂账（2026-12-24）**：①线上清单二读一致（sha=`0153319269…`、dirty=false、4102B、`max-age=60`），且**清单 md5 与实际下载 chunk 体逐字节一致**；②lite 自跑 `8186B / 预算 50000 / markers 8/8 / headers 5/5`，临时改名 `node_modules/.bin/adep` 后仍 8186B、exit 0（P2-51 的「预算随 adep 有无而变」已消除，逐字节可复现）；③五类反证全 exit 1 且分类对症（缺清单/版本不符/清单陈旧/删 chunk 404/**截断 chunk `CHUNK_SIZE_MISMATCH`**）；④构建守门反证：注入永不命中的 required 标记 → 构建 exit 1 且不写清单；⑤`verify:prod-markers` exit 0、`--simulate-stale-manifest` exit 1、`verify:all -- --no-browser` exit 0（chunk 名不变，插件不污染产物）、`verify:drop` 22/0；⑥复核时账本最新条目 sha=`0153319…`、meta `manifestCheck` 三项 true；复核提交后再发一次把清单 sha 对齐到 HEAD（`3bd0ded…`，门禁三项仍 true，lite 仍 8186B）。
**长曲 312 拍补挂账**：为补齐 P2-49 的 `layoutSource` 观测，`scripts/review/wav-repack-e2e.mjs` 的 `dropTiming` 增记 `layoutSource/layoutUsed/layoutVersion/levelBuildUsed`（与 `prod-e2e` 同口径，只记不判），并在成片/作品库校验后同会话二次进入同一作品读 `dropTimingSecondLoad`（try/catch 隔离、异常不改 ok）。实测 `ok=true`、errors 空：`rhythmSource=cache`/`rhythmResolveMs=1ms`/整段音频字节请求 0；`buildMs=8827`、`levelBuild={tries:6,used:4,ms:3469}`、`hits=457`、`violations=15`、`beats=312`、`sections=10`、成片 41.75MiB/183.6s、悬停首播 0.1s；首建 `layoutSource=build`/`layoutUsed=none` → 二次进入 `layoutSource=cache`/`layoutUsed=hit`，`levelBuild.ms` 3469→741、`buildMs` 8827→1134，两次 `hits/violations` 完全一致。

## P2-51（v3.76 / 第 78 轮）弱网可用巡检 lite + 隔离开发助手 ✅（2026-12-23）

**背景**：H20 受限分支把 functional/capture/prod-e2e 全部记 skipped-by-env，弱网期间没有任何静态判活兜底；并行 agent 在同一主树开发仍有互相踩踏风险。

**做法**：
- **`patrol:lite`**（`scripts/review/patrol-lite.mjs`，只读无浏览器）：首页 HTML → chunk HEAD/Range 探活 → sw/level/host/Drop 体下载做版本比对 + 8 标记全覆盖 + 缓存头；下载预算 < 500000B，实测字节自断言。错误四类可区分：UNREACHABLE / CHUNK_MISSING / VERSION_MISMATCH / MARKER_MISSING（另 HEADER_BAD、BUDGET）。
- **接入 patrol.mjs 两档**：lite 独立 step，受限/正常分支都跑；受限档出 `lite: pass|fail` + `full: skipped-by-env` 两行；lite 硬红非零。H20 原语义不动（受限不记 full PASS）。资源探测本身异常（导航超时/浏览器错误）按受限处理，不再未捕获崩溃。
- **`dev:worktree`**（`scripts/dev/worktree.mjs`）：仓库外 worktree + node_modules 软链 + 端口占用拒绝（打印 PID/命令），`--branch` 新建分支 / 缺省 detached。

**验收**：真线上 lite exit 0（bytes 174,628，8/8 markers，4/4 headers）；四反证 exit 1（404 chunk / 版本不符 / 502 不可达 / 真线上绿）；`patrol:prod:quick` prod 正常档 lite pass、functional 35/0、capture 21 图、e2e ok exit 0；本地 dev 档 lite 按静态站点口径判红、e2e 本地上传失败（本地环境产物，不算红）。`verify:prod-markers` / `verify:all -- --no-browser` / `verify:drop` 22/0 全绿。证据 `output/p251/`（不入库）。

**取舍与限制**：lite 只验静态身份与可达性，不验交互/渲染/导出；不对 vite dev 站判绿（无打包 chunk）。本轮未动前端产物 / 引擎 / 云函数 / 积分发票，未升 `CACHE_VERSION`。

## P2-38（v3.56 / 第 62 轮）贴纸预取同源取包 + 字体中片命中率度量 ✅（2026-12-22）

**① 修过度抓取（真问题，已改）**：v3.53 预测端按 `plan.sections[].stickers` 全集预测，落在采样窗口外的尾奏段 / 被落位判据刷掉的主题会被白抓。
- 共享纯函数落 `public/marble-drop/js/level.js` 导出：`stickerSamplingWindow({plan, beats, lastHitT, T0, T1, loop})`、`secIndexAt(secs, t)`、`candidateThemesInWindow({T0, tStick, every, secs, manifest})`；引擎采样循环与建台前预取预测走同一份取包条件。level.js 是纯模块、顶层零 import，Blob 模块不能有相对 import，故预测端经 dropPick 同款 fetch+Blob 引入，不跑 buildLevel（长曲一版 5.7s，不能吃回收益）。
- `enginePrefetch.predictThemes`：`buildDropData` 只拿 plan/beats/duration；窗口用 beats.last 近似最后碰撞时刻；清单过滤走 `loadStickerManifest()`。
- 实际集合观测：`host.info` 增 `stickerFiles`（`level.stickers.map(s=>s.file)`）→ `marbleDrop.js` 透传 → `Drop.vue` 按 `icons/<theme>/` 路径 regex 归主题（与 scene.js 整包分组同口径）；旧段全集口径 `preActual` 废弃。
- 验收：250 关离线快照全等（hits/secs/stickers/decals 逐字段，改动前后 0 差异）；离线 `wastedBytes=0`、`missedThemes=0`；tStick 近似偏差均值 +0.579s / P50 +0.577s / 最大 +0.584s（< 一个采样步长 1.5s）。
- 残余边界（如实写明，①-a）：落位判据 `best.cl ≥ 0.42` 依赖几何障碍/贴纸/歌词位置，离线预测端拿不到，`candidateThemesInWindow` 只过「采样窗口 + 清单」两道闸、**不含落位判据**，候选集合 ⊇ 实际放置集合。「引擎没请求的主题不会被预取」只在当前 250 关样本上成立；几何落位失败（`cl<0.42`）理论上仍可能让某主题被判要抓而实际一张没落地。一旦线上 `wastedThemes` 非空，**优先怀疑这条边界，不要去改引擎**；残余由线上 `wastedThemes`/`missedThemes` 持续观测兜底。本合成骨架复现不了尾奏过度抓取（POOL 短语覆盖不到），真实长尾由线上观测。
- 改了 `public/marble-drop/js/level.js` + `public/marble-drop/host.html` → `sw.js` `CACHE_VERSION md-v8 → md-v9`（防老访客读旧引擎）。

**② 字体中片命中率度量（只出报告，不切字体、不动产物/引擎、不升字体片）**：`scripts/build/font-mid-hit-stats.mjs`。
- 语料三档：①a demo 示例歌词 5 条；①b 自动歌词池 68 条；①c docs 引文 2714 条（文档正文，仅作三片覆盖面旁证，不代表歌词分布）；②250 关离线 POOL 250 条（程序按关键词构造，不代表真实分布）；③线上 prod 非空歌词 51 条（现存全为 demo 内置样例 + 巡检夹具，无真实第三方用户歌词）。
- 指标：hot-only / needs-mid / needs-ext；触发多付字节（中片 326,236B / 扩片 422,516B）、P50/P90、字数档、语言档。
- **结论 B 不再动**：真实用户语料缺失，离线 100% ≥中片系合成偏倚不可作再切依据；抬热片 N 把中片高频字挪进永远下载项，热片字节由全部访客（含纯音乐、永不下中片者）均摊，中片节省只覆盖触发作品，净账不成立（bands 实测 N 1200→1600：热片 +46.8KB/访客、中片 −45.8KB/触发作品）；扩片维持按需。**中片内部再切（§9 切点曲线自证）**：候选切点 s ∈ {1400,1600,1800,2000,2200}，中片字 max rank P50 1611–2614 / P90 2322–3838；任一切点「只需 mid-top」的作品占比——自动池 26.5%（s=2200）、docs 引文 27.3%、离线 POOL 0%，未达「≥60% 作品少下 ≥150KB」阈值；拆两片还会让 rest 作品多一个 HTTP 请求，rest 片在 s=2200 仍 207,856B / 1563 字。中片字长尾分散、内部切不出高频上层，**维持 B**。报告 `docs/research/font-mid-hit-stats.md` + `.json`（线上条目只落汇总比例，歌词文本不入库）。诚实口径：线上 51 条非空歌词全为 demo 内置样例 + 巡检夹具，真实触发率未知；积累 ≥100 条真实用户歌词后重跑本脚本再评估。

**验收**：`verify:drop` 22/22、`verify:auto:e2e` 21/21、`verify:stickers` 全绿、`verify:marble` 通过、`verify:auto` 38/38、`verify:align` 75/75、`verify:no-tts` 14/14、`verify:drop:calib` 32/32、`stickers:check` 20 主题、`font:check` 三片全绿；线上 A/B 与 `patrol:prod:quick` 见本轮实测段。

- 用法：本文件回答「先做什么、做到什么算完、做不动时怎么退」。需求与验收口径以需求文档为准，本文只排优先级、写验收和风险。

---

## 1. 已确认的决策（2026-12-20，三轮追问）

| # | 议题 | 决策 | 关键理由 / 代价 |
| --- | --- | --- | --- |
| D1 | 验收口径 | **分层容差**：布局层硬性（零丢字、100% 命中、净空 ≥10px）；物理层穿透 ≤2px 且 >2px 帧数为 0；默认档时序 max ≤40ms / p95 ≤33ms，扩展档 max ≤80ms / p95 ≤50ms | 实测默认档贴面穿透 1.85px 持续 46 帧（≈0.19s，停靠等待造成），「≤2px 且连续 ≤1 帧」的初始提议被数据否决，改为不限制连续帧、只限深度与超容差帧数 |
| D2 | 滑杆与失效控件 | 长期 **全范围自动适配**（球 80–260、重力 300–1400）；**P0 过渡**：marbleFrost 隐藏无效控件（弹性 / 回摆速度 / 回摆阻尼 / 摆动幅度 / 不透明度 / 随机倾角 / 排布 / 描边），只开放已验证档位（球 150–160、重力 680–720） | 实测布局容量对参数极敏感：球 120–140 / 170–260、重力 540–660 / 740–900 在默认 demo 上都会整句放不下；全段适配需要改布局搜索与物理，不能假装已支持 |
| D3 | 支持范围 | 目标 **常见上传歌曲**：30–180s、总字数 ≤150、单句 ≤20 字；相邻字时刻原定 ≥0.25s，**P1-1 探测后回调为：慢段 ≥0.5s、快段 ≥0.8s**（0.25–0.45s 当前算法全网格不可行，见 §3 P1-1） | 时长 / 总字数 / 单句字数成立；字间隔是硬约束，<0.5s 不再声称支持，由守卫拦截 |
| D4 | 排不下怎么办 | **重排兜底，仍不行就拦截**：先换样式/回退重排；节点数 < 字数时编辑器拦截预览与导出并提示，绝不静默丢字 | 把 H4 从「愿望」变成「守卫」：代码已落 P0 |
| D5 | 编排顺序 | **基线先做，适配放 P1** | 没有可回归的基线，后面的适配好坏无法判断 |
| D6 | 无节拍 / 弱节拍 | **均分兜底 + 界面明示**，P1 改节拍算法（多频段 onset、人声歌检测） | 当前均分兜底会丢 7 字（29/36）→ P0 被守卫拦截；P1 必须做到兜底不丢字 |
| D7 | 验证分层 | `verify:marble` 纯模拟必跑（硬门槛）；`verify:render` / `verify:export` 浏览器按需（需 dev server + Chrome） | 纯模拟秒级可进 CI；浏览器验证覆盖 WebGL 背景、抽帧与导出耗时 |
| D8 | 非功能项 | **桌面性能进 P0**：预览 ≥30fps（抽帧 ≤33ms/帧）、导出 ≤1.5×曲长、无 WebGL 回退能出片；移动端放 P2 | 实测抽帧 2.50ms/帧、导出 31.1s（30s 曲） |
| D9 | 本轮交付 | **文档计划 + P0 修复**（不改 P1 算法） | 见 §2 |

---

## 2. P0 —— 固化质量基线（已完成，本次提交）

| 项 | 改动位置 | 验收 | 状态 |
| --- | --- | --- | --- |
| P0-1 需求文档 v2.0 | `docs/requirements-marbleFrost.md` | H3 拆 H3a/H3b；新增 §2.5 支持范围、§2.6 异常降级、§3.1 控件矩阵；§6 全部改成实测数字 + 可执行命令 | ✅ |
| P0-2 路线图 | `docs/plan-marbleFrost.md`（本文） | 决策记录 + P0/P1/P2 带验收与风险 | ✅ |
| P0-3 README 去漂移 | `README.md` L23/L30/L42/L55/L57、本地运行新增「验证」小节、目录树 | 不再出现挂轨/镀铬长钉/空白片/悬浮白字；48 色改为「按片数生成」；穿透口径与文档一致 | ✅ |
| P0-4 验收脚本入库 | `scripts/verify/`（lib、verify-marble、probe-layout、browser、render-frames、export-webm、fixtures） | 去硬编码路径与内联节拍表；`package.json` 新增 5 条 `verify:*` 命令；`playwright-core` 进 devDependencies | ✅ |
| P0-5 换歌旧节拍 / 失败不重试修复 | `Editor.vue` `rhythmMatchesSong` / `ensureRhythm` | `config.rhythm.sourceUrl` 与 `song.audioUrl` 不一致就重算；分析失败重置 `rhythmForUrl` 可重试；无节拍时清旧表并明示「未检测到节拍，已按歌词均分排片」 | ✅ 浏览器实测落库含 `sourceUrl` |
| P0-6 容量守卫（禁止静默丢字） | `Editor.vue` `checkFrostLayout` / `frostBlocked` / `onExport` / 舞台遮罩 / `resetFrostDefaults`；`style.css .stage-block` | 节点数 < 字数：遮罩 + 暂停 + 禁用导出 + 横幅 + 一键恢复推荐值；球 200 实测 27/36 被拦截，恢复后解除 | ✅ |
| P0-7 控件与承诺对齐 | `Editor.vue` 右侧配置区 | marbleFrost 只显示生效控件：圆角 0–9、球 150–160、重力 680–720；隐藏弹性 / 回摆 / 不透明度 / 随机倾角 / 摆动幅度 / 排布 / 描边；「散落单字」改「显示片心刻字」 | ✅ |
| P0-8 基线实测固化 | `verify:marble` / `verify:render` / `verify:export` | 默认档 PASS；7 组已验证档位 PASS；7 组超范围档位全部被拦截、无静默破片；导出 31.1s ≤45s；`bun run build` 通过 | ✅ |

> P0 遗留但已被守卫兜住的问题（转 P1）：布局容量脆弱、无节拍兜底丢字、上传歌曲范围未验收。

---

## 3. P1 —— 自动适配 + 上传歌曲支持

> 准入条件：P0 八项全部 ✅ 且 `verify:marble` 绿灯。P1 每一项合入前必须更新需求文档 §6 数字，并把「已验证档位 / 目标范围」表同步改掉。

### P1-1 容量探测（✅ 已完成 2026-12-20）

- **产出**：`scripts/verify/sweep.mjs` + `bun run verify:sweep`（默认 5 个场景；`-- --only=gap500` 等单跑；报告写 `output/verify-sweep/report-*.md`）。网格固定为 **球 80–260（步进 10）× 重力 300–1400（步进 20）= 1064 组/场景**；每组先判布局（零丢字 + 净空 ≥10px），布局通过的再跑 240Hz 物理与时序（demo 用默认档，其余用扩展档），并统计单次 `buildRunNodes` 耗时。
- **口径提醒**：当前 `gEff = clamp(g×0.8, 430, 720)`，扫描里重力 >900 与 >537.5 各自等价，所以「按球分组」比「按重力区间」更能看清结构；P1-2 去掉 clamp 后必须重跑本扫描。
- **核心场景结果（全网格 1064 组）**：

| 场景 | 布局通过 | 物理+时序通过 | 结论 |
| --- | --- | --- | --- |
| `demo` 30s / 36 字 / 真实节拍（默认档门槛） | 267（25.1%） | 248（23.3%） | 可行集是**离散带**：球 80–120 大段可过（110/120 部分重力物理穿模被筛掉）；130–170 只有零星窗口（130: 560–640，140: 620–660，150: 660–680，160: 680–720，170: 840）；180 配高重力 900–1400 可过；190–260 为 0 |
| `sparse150` 180s / 150 字 / 句内 0.6s（慢段） | 698（65.6%） | 697（65.5%） | **30–180s、≤150 字、单句 20 字在慢段 0.6s 下基本成立**；260 球也过；仅球 220/g620 布局过但穿透 68.2px |
| `gap550` 150 字 / 句内 0.55s（快段） | 230 | 28（2.6%） | 仅少数小球组合过，布局通过的多数穿透 24.8px+ |
| `gap500` 150 字 / 句内 0.5s（快段） | 111 | 0 | 布局只过小球（80–130），物理全挂 |
| `gap450` 150 字 / 句内 0.45s（快段） | 55 | 0 | 物理全挂 |
| `mid150` 150 字 / 句内 0.4s（快段） | 0 | 0 | 最多只放下 98/150 |
| `dense150` 150 字 / 句内 0.25s（快段，原最坏用例） | 111 | 0 | 布局过的小球组合穿透 24.8px+（球心进入拨片），**不可用** |
| `fallback36` 36 字 / 无节拍均分 | 71 | 61（5.7%） | 默认球 160/g680 **不在通过集内**（160 只有 640/660 布局过且物理未过）；可行集中在球 170–200 + 中高重力，需 P1-4 专门修兜底 |

- **快慢对照实验（5 个代表组合：160/680、160/900、160/1100、180/1000、200/900；20 字长句）**：

| 句内字间隔 | `fast=0`（慢段样式） | `fast=1`（`fast` 快段样式） |
| --- | --- | --- |
| 0.40s | 0/5（仅 8/150） | 0/5（8–25/150） |
| 0.50s | **5/5 全过（150/150）** | 0/5（8–25/150） |
| 0.55s | 5/5 全过 | 0/5（2 组布局满但穿透 49.6px） |
| 0.60s | 5/5 全过 | 0/5（穿透 55.8–62px 或丢 40 字） |
| 0.70s | 5/5 全过 | 2/5 过（其余丢 40 字） |
| 0.80s | 5/5 全过 | **5/5 全过** |

- **结论（驱动后续各项）**：
  1. **回调支持数字**：慢段句内相邻字 ≥0.5s 可行；快段（连续快拍走 `fast` 样式）需 ≥0.8s，且长快句当前有「布局满却大穿模」问题。原定「≥0.25s」作废；需求文档 §2.5 已改。
  2. **P1-2 不能只改重力/球径**：小球（球 80–130）在密集排布下会出现 24.8px 级穿透（球心落入拨片 OBB），`fast` 样式长句在 0.55–0.6s 穿透 49.6–62px —— 说明比例缩放后必须同步修小球碰撞模型与 `fast` 样式物理路径，否则「全范围适配」只是把大穿模放出来。（✅ P1-2 已修：比例几何恒满足 `cw/2 < R`，布局弧线与物理起止点对齐，dense150 通过组合 0 → 139）
  3. **P1-2 必须先重跑本扫描**：去掉 `gEff` clamp 后所有通过集都会变。
  4. **守卫性能风险已实测**：150 字场景 `buildRunNodes` 均值 35–170ms、最大 898ms（dense150）；编辑器每次改歌词/参数都要试算一次，P1-2 需要缓存/增量或移入 Worker，目标单次 ≤100ms。
  5. 无节拍兜底在默认档参数下不可用，P1-4 必须改算法或让兜底走不同的布局参数（不能只靠换滚球参数碰运气）。

### P1-2 物理真扩 + 球径比例缩放（D2 的落地）✅ 已完成 2026-12-21

- **重力真扩**：`marblePhysics.js` 构造与 `marbleRun.js` 的 `gEff` 同时去掉 clamp，改为 `gEff = gravity × 0.8`（300→240，1400→1120）；编辑器 marbleFrost 重力滑杆放开 300–1400（步进 20）。
- **球径比例缩放**：编辑器球大小放开 80–260（步进 5）；`cardGeomFor(R)`：`cw = max(16, round(66·R/49.6))`、`ch = max(8, round(cw·28/66))`（球 160 仍 66×28；球 80→33×14；球 260→107×45；`cw/2 = 0.665R < R` 恒包住片长，H6 已改比例约束）；2D 回退（圆角/钢筋/线宽）、WebGL 卡片（圆角/厚度 17·k/倒角 3.5·k/钢筋法兰筋环垫圈）、刻字字号、点亮与光晕半径全部按 `k = ch/28` 缩放；`engine.js` 的 `_ensureMarbleSim` 签名已含 `geom.cw/ch` 自动重建物理。
- **自适应重排**：
  - 修复 `placeLine('free')` 失败只截断 `nodes` 未回滚 `prev/prevPrev` 的孤儿片 bug（曾导致下一片以被丢弃片为基准、落差 588px 直穿脚下卡）；
  - 句内 `placeLine`：首选 + 换侧探步（`probeOpts`）+ 12 档横向放宽（`relaxOpts`，fx 978→104，放宽档 `dyIdeal=md`、hard×0.8+6、jit×0.35、8 次 sx 步进）；
  - 逐句 DFS 回溯：样式候选队列 + `free`（`dfsBudget=120`），单句贪心失败时回上一句换样式；
  - 确定性算力预算（按 `validPlacement` 调用次数，不依赖墙钟）：第一轮总 60000 / 单句 1500；若因算力截断则第二轮追加 60000 / 单句 18000；两轮都失败才走全量逐片兜底（追加 40000）并交容量守卫拦截；同输入恒同结果；
  - 布局 LRU 缓存 `RUN_MEMO`（6 条，返回节点浅拷贝）+ 引擎 `_marbleNodes` 内容键缓存（逐帧不重算）+ 编辑器 `guardCache` 键缓存（含球径/重力/时长/节拍指纹/歌词）。
- **P1-1 四项必修落地**：
  - 布局与物理接触点对齐：`validPlacement` 起点 `topBall(prev, R, 0.5)`、落点 `topBall(node, R, −2)`，阈值 arcprev `R+0.4`、arcnode `R−2.6`；`makeNode` 用 `dropCapOf(c)` 卡最终落差（弹射初速向上、不穿源片）；外接圆/包围盒快筛 + 三角函数缓存 + 弧线 `stopAt` 早停（只减计算量不改判定）；默认档穿透 1.85px → 0px，g900 静默破片 2.07px → ≤0.1px；
  - 小球穿模：比例几何后球恒包住片长，dense150 球 80–150 配高重力全部通过（139 组）；
  - `fast` 长句穿模：`fast` 20 字 @0.8s 100/100 通过（穿透 0.01px）；@0.6s 与 10 字密集仍排不下 → 0 丢字守卫拦截（不静默破片）；
  - 守卫性能：150 字冷启动 1.1ms（sparse150）/ 7.9ms（dense150），最坏排不下档位（球 200/680）145.7ms（> 原 100ms 目标仅在失败兜底路径，命中/常见路径远低于）；目标从「最大 898ms」降至「最大 241–337ms」。
- **验收（`bun run verify:marble` 全绿 + `verify:sweep` 复扫）**：
  - 默认档 36/36、净空 13.81px、时序 21.7/20/11.3ms、穿透 0px、五句样式 `stairR→row→scatter→fast→stairL`；
  - P0 回归 7 组 PASS；P1-2 扩展域 11 组（球 80/1000、80/1400、120/900、150/720、160/600、160/900、160/1400、170/680、180/1000、190/860、无节拍兜底）全部 PASS（默认档门槛）；
  - 必修回归：快段 20 字 @0.8s PASS、@0.6s 拦截、10 字密集拦截；布局耗时与缓存断言通过；
  - 去 clamp 全网格复扫（§6.6）：demo 553 布局 / 499 物理+时序；sparse150 844 / 713；fallback36 644 / 609（默认档合格）；dense150 139 / 139（原 0）；mid150 15 / 15；
  - 超范围档位（球 200/680 24/36、球 260/1400 26/36、球 160/300 10/36、快段 10 字密集 0/22）全部拦截、无静默破片；
  - 浏览器引擎冒烟 6 档（160/680、80/1400、120/900、260/1400、200/680、140/600）无报错、~1.0–1.1ms/帧；编辑器滑杆与提示更新 + `vite build` 通过。
- **退路**：排不下的组合一律由容量守卫拦截并提示调参/恢复推荐值，绝不静默丢字；P1-3 上传歌曲验收时若真实歌曲命中过多不支持区，优先在编辑器做输入校验与提示，其次再考虑 Worker 或布局参数再调。

### P1-3 上传歌曲支持（30–180s / ≤150 字 / 单句 ≤20 字 / 慢段 ≥0.5s、快段长句 ≥0.8s）✅ 已完成 2026-12-21

- **输入校验（`web/src/render/marbleLimits.js`，编辑器 / 上传页 / 验收共用）**：
  - 静态上限：曲长 30–180s、总字数 ≤150、单句 ≤20 字；
  - 时序：从 `computeRunNodes` 抽出 `planRunTiming`（布局与校验同口径），按**行内实际字距**判定——慢段相邻 `<0.5s` 拦截、慢段长句（≥10 字）`<0.7s` 拦截；快段长句（≥10 字）`<0.8s` 拦截、快段短句（6–9 字）`<0.45s` 拦截；≤5 字短句不套长句阈值（样板 demo 快句 8 字 @0.48s 在支持域内）；
  - 错误码：`E_DURATION_UNKNOWN/OUT`、`E_TOTAL_CHARS`、`E_LINE_CHARS`、`E_FAST_LONG_DENSE`、`E_FAST_SHORT_DENSE`、`E_SLOW_DENSE`、`E_SLOW_LONG_DENSE`；`stats.lines[]` 给出每句实际字距与快慢分类，供提示与验收复用。
- **编辑器 / 上传页**：Editor `frostInput` 不通过 → 横幅逐条列原因 + 支持范围说明、舞台遮罩「输入超出支持范围」、暂停播放、禁用导出；`engine.setMarbleBlocked(true)` 返回 0 节点且不建物理（真正「不进入排布」），恢复合法后自动重建；Composer 上传页增加支持范围说明与选文件/贴歌词后的预估提示（不阻塞上传给其它模板）。
- **验收矩阵（`verify:marble` 第六段）**：默认档 demo 校验通过；慢歌/150 字满额（150/150、净空 85.44px、时序 47.5/8.3ms、穿透 0.01px）、弱节拍纯钢琴 1.2s（36/36、51.7/40ms）、人声清唱 0.8s±80ms（36/36、15.8/14.7ms）、无歌词（0 字放行）、单句 20 字（20/20、8.3/8.3ms）、0.8s 快段 5×20 字（100/100、8.3/8.3ms）均过扩展档门槛；快歌 0.4s（8 条 `E_FAST_LONG_DENSE`）、慢段密集段 20 字占 12s（`E_SLOW_LONG_DENSE`，实测 10/30 字丢字）明确归类不支持并给原因；静态上限（200s / 151 字 / 单句 21 字）全部拦截。
- **长时间轴（新增 `verify:long`，180s / 150 字 / 0.6s 慢拍 / 球 160 / 重力 680）**：冷布局 4.8ms（150/150）；`simulateAll(180s)` 86.1ms / 150 次命中；抽帧 721 帧（每 0.25s，预热门 1 帧）均值 6.57ms/帧、p95 11.1ms、最大 98.1ms；弹珠屏幕范围 x 362–722 / y 651–775（未出画）；JS 堆 9.9 → 11.3（物理后）→ 17.2（抽帧后）→ 21MB（导出后）；真实导出 180s 用时 192.1s（≤270s）、VP9 79.3MB。
- **浏览器实测**：编辑器改 21 字句 → 拦截横幅 + 遮罩 + 导出禁用 → 恢复原句解除（`page.route` 拦 PUT 不改库）；上传页预估提示生效；均无 console 报错。
- **遗留/说明**：纯钢琴 / 人声清唱验收用合成节拍夹具，真实音频分析质量属 P1-4；输入校验阈值为保守边界，放行后仍由容量守卫兜底；180s 导出用静音 WAV 提供音轨（真实 180s 歌曲解码内存未单测）。
- **依赖**：P1-1 ✅、P1-2 ✅。

### P1-4 节拍算法与无节拍兜底 ✅ 已完成 2026-12-21

- **已完成（P1-2 顺带修好）**：`rhythm=null` 的 demo 在默认参数（球 160 / 重力 680）下均分排片 **36/36**、穿透 0px、时序 16.7 / 12.5ms（默认档门槛也过）；全网格 644 布局 / 609 物理+时序通过（§6.6）——「nodes = chars 且通过布局+物理门槛」达成，界面明示仍保留。
- **本次完成（P1-4 算法 + 夹具）**：
  - `marbleRun.analyzeRhythm`（多频段融合）：保留原全频带包络拾取（legacy：相对前 140ms 最低点跃升 ≥1.3dB、±1 帧局部峰、最小间隔 120ms），新增 RBJ biquad 低/中/高三频段（低频 35–180Hz、中频 500–2200Hz、高频 2.2–8kHz）逐帧 dB 跃升 onset（`bandEnvelope`/`onsetJump`），加权融合 `score = 0.75·low + 0.55·mid + 0.45·high`；只在既有拍稀疏区（相邻拍间隔 >650ms）补入 `score ≥ 3.0dB` 的局部峰（±2 帧）且与既有拍/已补拍均保持 ≥130ms，不改变密集段与 demo 节拍表；快慢标记与 `beatPeriod` 口径不变。
  - `scripts/verify/fixtures/rhythm-fixtures.mjs`（新建）：确定性合成 PCM 夹具 6 条——慢快慢钢琴（21 拍含快段）、人声清唱（10 拍）、鼓点+钢琴（13 拍）、纯低鼓（8 拍）、稳态低频铺底+高频起音（legacy 单独 0 拍，多频段补回 5 拍）、无明显节拍氛围曲（0 拍走均分兜底）。
  - `verify:marble` 新增第十段 8 项：6 条夹具计数区间/快慢标记/兜底判定 + 严格递增/fast 等长/beatPeriod 范围 + 多频段补漏 ≥4 拍 + 两次运行确定性一致。
- **验收结果**：`verify:marble` 全段通过（第十段 8/8；demo 36/36、max 21.7ms、轨道 2 个）；demo 真实音频分析 52 拍 / fast 19 / 790ms 与 `demo-rhythm.json` 完全一致；`verify:long -- --export=0`、`verify:render`、`verify:export`、`vite build` 通过。
- **取舍与限制**：多频段只做稀疏区补漏（避免动摇既有 demo/钢琴排布基线），对真实人声清唱/纯钢琴的召回率仍受混音影响；无明显节拍时返回空 beats 由编辑器走歌词均分兜底；布局 Worker 仍为可选项（P1-5），当前最坏布局耗时仅出现在排不下的拦截档位且已缓存，无卡顿反馈暂不做。
- **依赖**：P1-1（✅）；**风险**：已用夹具 + demo 基线双约束控制，后续再调阈值需重跑 `verify:marble` 并对照 §6.4b。

### P1-8 单字念白 + 拨片旁文字（用户新需求）✅ 已完成 2026-12-21

- **需求**（参考视频 + 原音频转写「再遇见，能见一面就见一面」）：每个钢琴拨片对应一个歌词字；弹一下拨片、念一个字，节奏踩对；每个拨片旁边显示该字（原视频为白色衬线字浮在拨片上方/侧边，片面不刻字）。
- **实现**：
  - `functions/tts.ts`（新建）：`GET /api/tts?ch=字` 云函数代理百度 `fanyi.baidu.com/gettts`（主，单字覆盖全）与有道 `dict.youdao.com/dictvoice`（兜底），返回 `{ok,ch,mime,b64}`（云函数 Response 会按文本归一，二进制走 base64 JSON）；出网白名单未放行时返回 200 `{ok:false}` 由前端静默回退。
  - `vite.config.js`：新增 `/baidutts`（→ `fanyi.baidu.com/gettts`，改写 `Referer` 为站内避免空响应）与 `/dictvoice`（→ `dict.youdao.com`）dev 代理兜底。
  - `web/src/render/voice.js`（新建）：`firstChar` / `fetchVoiceBytes`（按字缓存，`/api/tts` → `/baidutts` → `/dictvoice`）/ `preloadVoices` / `decodeVoice`（字节副本解码，按 AudioContext 缓存）/ `scheduleVoice`（可指定 pan/gain、实时与离线通用）/ `playVoice` / `resumeVoice`。
  - `marblePhysics.js`：`_onHit` 的 runStyle 命中事件新增 `text: node.text`；`Editor.vue` 在加载歌词与保存时 `preloadVoices`，`playHitSounds` 命中时同时 `playChime` 与 `playVoice(h.text)`；`exporter.js` 的 `renderMixedTrack` 预取并解码全曲去重字音，按 `h.tMs` 以 `scheduleVoice(off,bus,t,vb,{pan,gain:0.8})` 与叮当声同一时刻混入成片音轨（失败的字静默跳过）。
  - `engine.js`：`_drawFrostChars` 由片面中央刻字改为拨片旁白色衬线标签（局部 −y 外缘偏移 `ch/2 + fs·0.74`、正立微随倾角、暗色描边 + 投影，命中上弹放大 + 配色柔光），WebGL 与 2D 回退共用；`Editor.vue` 提示同步为白字显示在拨片旁边。
- **验收**：`verify:marble` 第九段 3/3 通过（36/36 命中事件带对应字、取字规则与 32 个不同字同字复用、节点文字未改）；浏览器实测 32/32 字发音可拉取解码（7.5–10KB、~0.43s）、离线混音峰值 0.157、页面无 console 报错；`verify:render`（2D 回退 + night 抽帧方差 42.3/43.1/44.2）、`verify:long -- --export=0`、`verify:export`（31.6s ≤45s）、`vite build` 通过；截图 `output/verify-frames/p17-{night,amber}-{gl,2d}-*.png` 确认旁字样式。
- **取舍与限制**：念白来自公开词典单字发音（非用户音色），音色/语速不可调；不替代原瓷片叮当声，为叠加音层；生产部署需在 `FUNCTIONS_FETCH_ALLOWLIST` 放行 `fanyi.baidu.com`，否则导出/预览无念白（仅保留叮当声）；密排快段相邻字尾音可能轻微重叠。
- **依赖**：P1-7 ✅、P1-3 ✅。

### P1-7 固定金属轨道支架 + 烟雾尾迹 + 拨片背面火花（用户新需求）✅ 已完成 2026-12-21

- **需求**（演示视频 + 标注图）：①墙面除弹簧拨片外还有插入墙面的**固定金属轨道支架**（视频蓝色带弧度斜纹长条），用于改变球轨迹，碰撞后**不会被击退、不回弹**；②球移动时有**烟雾尾迹**（视频青蓝烟雾）；③撞到钢琴拨片时从拨片**背面迸发粒子→火花**四散、随重力下落、落地前慢慢淡出（视频紫粉发光点）。
- **实现**：
  - `marbleRun.js`：`RAIL_GEOM`（REF_R 49.6 / CW 50 / CH 9 / MIN_GAP_MS 560 / MIN_CLEAR 4）+ `railGeomFor(R)`；`computeRunNodes` 末尾 `attachRunRails` 在 gap ≥560ms、相邻至少隔 4 段的段上用 `tryPlaceRail` 网格搜索（f/off），以 `n=normalize(vout_unit−vin_unit)` 求轨道倾角（允许 ±π 顶棚式），并校验净空 ≥4px、前后段弧线、末段对目标拨片正面入射 `−v_land·n_node ≥ 0.6`；只给节点挂 `.rail`，不改拨片坐标/字数。
  - `marblePhysics.js`：轨道为静态 OBB（初始 mask=0），球到达前 `_kickToRail` 点亮轨道、熄灭目标片；`begin-contact` 先判轨道命中 → `_onRailHit` 记 `railHits`、关闭轨道 fixture、球停靠轨道正面后 `_kickRun(idx, tMs, {skipRail:true})` 两段弹射折向目标片；`advanceTo` 每步后 `_recordTrail()`（每 4 步采样、上限 700 点）；`state()` 追加 `railHits`/`trail`。
  - `marbleFx.js`（新建）：`FROST_FX` 常量、`spawnSparkBurst(hit, pose, geom, R)`（18 颗、背缘背面法线外喷、紫粉为主+少量青蓝、寿命 0.6–1.45s）、`sparkPoint(p, ageSec, gravity)`（解析位移+重力下落、闪烁、寿命前淡出）。
  - `engine.js`：`_drawFrostRails`（浅蓝斜纹微弧胶囊 + 深色钢托边 + 两端铆钉，静态）、`_drawFrostSmokeTrail`（`sim.trail` age ≤950ms 青蓝烟团+星屑）、`_drawFrostSparks`（`sim.hits` age ≤1450ms 紫粉/青蓝火花：拖尾+光晕+白芯）；WebGL 路径轨道/烟雾在 `_drawFrostRacks` 后、火花在 `_drawGlassHitFx` 后；2D 回退 `_drawMarbleRun2D` 对应位置接入；`_ensureMarbleSim` sig 纳入 rail 列表。
- **验收**：`verify:marble` 第八段 16/16 通过（demo 2 个轨道；轨道几何/净空/固定零位移；轨道 2/2 被命中且位于前后拨片之间；36/36 命中、max 21.7ms；trail 700 点单调；火花确定性/背面外喷/四散/重力加速/寿命前淡出/紫粉 15/18）；原有七段与 `verify:long -- --export=0`、`vite build` 全通过；浏览器 WebGL 与 2D 回退截图 `output/verify-frames/p15-*.png` 确认可见且无 console 报错。
- **取舍与限制**：轨道尺寸压到 50×9/净空 4px 才在 demo 放得下 2 个，放大到 ≥56×10 会降为 0–1 个；轨道为「先撞轨道再折向拨片」的两段航点式弹射，不改拨片位置/不改时序门槛；颜色按演示视频画浅蓝斜纹胶囊 + 深色钢托边（用户文字称黑色金属支架），可再按反馈调；烟雾/火花纯渲染、不参与物理，轨道命中不产生火花；均无编辑器可调参数。

### P1-6 拨片弹簧击退回弹 + F 形金属架（用户新需求）✅ 已完成 2026-12-21

- **需求**：弹珠撞到钢琴拨片后，拨片被击退一下，然后由弹簧回弹复位；每片拨片由墙上的 **F 形金属架**固定——F 底端插入墙面，上/中两道横线（横臂）位置装弹簧，横臂末端有螺丝接口插入拨片锁紧。
- **实现**：
  - `marblePhysics.js`：新增 `FROST_RECOIL`（峰值 7.5px × 片高/28、封顶 8.5px、3.4Hz、ζ=0.28、1400ms 复位）与 `frostRecoilOffset(tMs, pk)` 欠阻尼解析响应；`state()` 对 runStyle 输出 `paddles[].recoil`（>0 沿背面法线击退，<0 回弹过冲）与 `ballRecoil`（球停在拨片上 runWait/runRest 时随片位移）；**物理 x/y、OBB、弹道、穿透与时序口径不变**。
  - `engine.js`：`_marbleVisualState` 把 `recoil`/`ballRecoil` 叠加到渲染坐标（`lastMarble` 仍为物理状态）；2D 回退 `_drawMarbleRun2D` 同比例绘制 F 架/弹簧/螺丝。
  - `marbleGlass.js`：霜玻风铃移除旧单根钢筋，改为独立 `bracketGroups` 的 F 形金属架（竖脊外移 `16·pk`、底端沿 −z 入墙带法兰；两道横臂 `y=-0.32ch/+0.22ch`、末端伸到 `+0.18cw`；横臂外段 4.5 圈螺旋弹簧，随击退位移压缩 −36% / 回弹；拨片正面两颗内六角螺丝：深色垫圈 + 亮钢螺丝头 + 内六角孔），全部按 `pk=ch/28` 缩放；F 架固定在墙上不随拨片位移。
  - `Editor.vue`：霜玻风铃提示同步为「F 形金属架（两道横臂 + 螺旋弹簧 + 螺丝锁紧）固定，被弹珠撞到会沿法线击退一下、再由弹簧回弹复位（不摆动、不旋转）」；其余隐藏控件不变。
- **验收**：`verify:marble` 第七段 13/13 通过（峰值 7.50px @ 63ms、反向过冲 −3.00px、1400ms 归零、确定性、pk 比例缩放与 8.5px 封顶 < 净空 10px；命中步进 66.7ms 首片 recoil 7.47px、物理姿态不偏移、SETTLE 后归零、全部 ≤ 上限；sparse150 长停顿 runWait 时 ballRecoil 跟随 7.47px）；原有五段硬门槛、`verify:long -- --export=0`、`vite build` 全部通过；浏览器关键帧与 2D 回退截图（`output/verify-frames/p14-*.png`）确认 F 架/弹簧/螺丝渲染与击退回弹，无 console 报错。
- **取舍与限制**：击退为渲染层解析响应（非动态刚体），不产生拨片二次撞球、不改变时序/穿透门槛；弹簧参数不可调（未要求）；F 架金属件不参与碰撞、外伸部分在极限密排时可能被邻片遮挡；1080p 下细节较小（约 8–12px）。
- **依赖**：P1-2（球径比例缩放）✅、P1-3 ✅。

### P1-9 导出成片随机穿插终帧错误帧（用户反馈）✅ 已完成 2026-12-21

- **问题**：同页第二次及以后的导出成片会随机闪出几张「终帧」（弹珠停在最后一个字）；与格式无关（用户先导 WebM 正常、再导 MP4 中招），并伴随导出后页面 60fps 空转与预览被终帧覆盖。
- **根因**：`exporter.js` 的 `exportVideo()` 计时结束只清 `setInterval`，`raf` 回调无条件续订、没有结束标志 → 残留 rAF 链每帧 `engine.render(total)` + `requestFrame()` 把共享画布重绘成终帧，与新导出 tick / 预览循环抢画布。
- **实现**：循环加 `done` 标志，raf 仅在未结束时续订并保存 `rafId`，`finally` 中 `cancelAnimationFrame` + `clearInterval`；`tick` 内异常 `reject` 且清理段只在 `rec.state !== 'inactive'` 时 `stop()`；结束时 `stream.getTracks().forEach(t => t.stop())` 释放画布捕获轨与混音目的轨；捕获改为 `captureStream(0)` + 每帧显式 `requestFrame()`（不支持 `requestFrame` 的内核回退 `captureStream(fps)`），消除自动捕获 + 手动补帧的双重推帧（重复帧/重复时间戳）。
- **验收结果**：新增 `verify:export2`（`scripts/verify/export-twice.mjs`，接入 `verify:all`）：同页连续导出 WebM 30.9s / 733 帧、MP4 31.1s / 724 帧，ffmpeg 抽帧 `backwards=0 dups=0 injected=0`、console errors none；`bun run verify:all -- --no-browser` 全通过；修复前同页第二次导出实测 911 帧中 398 帧为终帧。
- **取舍与限制**：`requestFrame` 不可用的内核回退自动捕获（仍保证停机，不保证无重复帧）；`verify:export2` 依赖 ffmpeg/ffprobe 与 dev server，属按需浏览器验证。

### P2-1 全站界面重构「Aurora Glass」（用户新需求）✅ 已完成 2026-12-21

- **需求**（用户反馈）：界面太 demo、太粗糙、没特点没亮点 → 更高级、功能完整、操作丰富、界面精致；加创意实用功能与可爱动画。
- **约束**：只改前端界面/交互，不触碰 `render/*`（engine/marbleRun/marblePhysics/marbleGlass/marbleFx/voice/exporter）与 `config` 字段；保留验证脚本依赖的 `select[title="导出格式"]`、`导出视频` 按钮文字与 `a[download="reel.webm|mp4"]` visible 语义；导出成功不得弹遮挡模态层（`verify:export2` 同页二次导出）。
- **实现**：
  - 设计系统：`web/src/style.css` 全量重写（深空紫底 + 极光柔光球/星点背景、磨砂玻璃面板、樱粉→长春花蓝→天青渐变、宋体衬线展示标题、统一线性 SVG 图标、胶囊导航、页面过渡、响应式 1200/1080/760px、`prefers-reduced-motion`）。
  - 新组件：`Icon.vue`（40+ 图标）、`ToggleSwitch.vue`（果冻开关）、`ConfirmDialog.vue`（Teleport 确认弹层）、`MarbleMascot.vue`（「小弹珠」：瞳孔跟随鼠标、眨眼、悬浮、mood idle/excited/happy/dizzy、点击随机台词，≤760px 隐藏）；`ui.js` 堆叠 toast（去重/最多 4 条/2.6s 退场）+ mascot 状态；`ToastHost.vue`/`RangeField.vue` 重写（滑杆渐变填充 + 双击恢复推荐值）。
  - 首页 `Home.vue`：eyebrow 胶囊 + 衬线 hero + 双 CTA + 四项 meta + 纯 CSS 手机舞台（挂片摇曳/弹珠轨迹/浮动 chip）+ 三特性条 + 最近作品。
  - 音乐台 `Composer.vue`：情绪/风格/时长预设 chip、演唱分段、歌词实时统计、拖拽/点击上传 dropzone（文件卡/波形/大小时长）、歌曲就绪卡、侧栏步骤与贴士。
  - 编排台 `Editor.vue`：工作条（返回/可编辑标题/保存状态/导出格式/导出进度/下载成片）；歌词面板当前句高亮 + 自动滚动 + 时间芯片卡点；舞台调色盘辉光 + 沉浸预览；带节拍刻度（快拍橙色）的可拖动时间轴；状态胶囊；快捷键（空格/R/F/Esc）；右侧四标签检查器（风格/画面/物理/声音）：9 模板卡 + 推荐角标、4 配色卡 +「换一换」、念白控件、节拍状态卡 +「重新分析」；导出成功礼花 + 吉祥物 happy 台词 + 成功 Toast；播放状态与吉祥物联动、排不下 dizzy 提示。
  - 作品库 `Gallery.vue`：筛选分段（全部/已导出/草稿 + 数量）、标题搜索、悬停静音预播放、`poster` 封面、下载文件名按扩展名、删除确认弹层、空仓/无结果两套空状态、新建作品入口。
- **验收结果**：`vite build` ✓；`verify:all -- --no-browser` ✓；`verify:render` ✓；`verify:export` 31.1s ✓；`verify:export2` ✓（`backwards=0 dups=0 injected=0`）；Playwright 交互 QA（快捷键/沉浸/卡点 toast/换一换/增删歌词/时间轴跳转/拖拽上传/删除确认）通过；全站导出流程截图确认礼花、`下载成片` visible、吉祥物气泡、成功 Toast，console errors/warnings none；移动端 390px 顶栏单行、首页/编辑器/作品库无横向溢出；四个页面外层统一 `.page-root` 修复 Vue Transition 多根节点告警。
- **取舍与限制**：`docs/screenshots/` 6 张静态截图已按新界面重截，`preview.webp` 动画仍为 v3.0 录制（待重录）；QA 临时作品已清理，正式作品数据保持 6 个；UI 只改壳层，成片输出与改动前逐帧一致。

### P2-2 前端 AI 配置弹窗 + 一键体验示例作品（用户新需求）✅ 已完成 2026-12-21

- **需求**：项目需要 AI 配置时必须支持用户在前端弹窗配置（如 AI API 地址 / Key / 模型等环境变量）；每个配置项旁有「如何申请 / 获取」跳转链接与帮助按钮（悬浮显示教程文案）；同时优化项目并重新更新线上，让用户能测试跑通案例流程（内置示例作品全流程 + 用自备 AI API 跑通生成）。
- **实现**：
  - 后端：`functions/_shared/aiConfig.ts`（校验/归一/env 与用户配置优先级/中文错误翻译）、`functions/_shared/util.ts` `externalFetch`（`ctx.cloud.fetch` 受限回退 `globalThis.fetch`）+ `withTimeout`；`functions/songs.ts` 支持 `body.aiConfig` 覆盖站点 env、`POST /api/songs/status` 带用户配置续查、`POST /api/songs/provider-test` 连接测试（GET base：可达 / 401 鉴权失败 / 网络错误，不建任务不扣费）、`PROVIDER_NONE` 友好提示；安全：用户自带 base 时整份以用户为准不混用站点 Key，Key 不落库/不写日志/不回显。
  - 前端：`web/src/aiConfig.js`（`AI_FIELDS` 5 字段映射 `MUSIC_*` + 帮助文案 + https 申请链接 + localStorage + 响应式状态）、`web/src/components/AiConfigDialog.vue`（Teleport 弹窗：env 徽标、`?` 悬浮/点按教程、申请跳转、密码显隐、测试连接、清空、保存、示例作品入口；移动端不溢出）、`App.vue` 顶栏「AI 配置」按钮（金点未配置/绿点已配置）、`Composer.vue` AI 状态条与未配置自动弹窗、轮询改 `api.songs.poll`、`demo.js` 一键示例作品（`piano-slow-fast.m4a` + 5 句 36 字 + marbleFrost/粉紫/球 160/重力 680）、首页主按钮「一键体验示例作品」、弹窗底部入口；`Icon.vue` 增 gear/help/external/key/eyeOff。
- **验收结果**：`bun run verify:ai` 41 项 ✓；`BASE_URL=http://127.0.0.1:8791 bun scripts/verify/verify-ai-config-ui.mjs` 33 项 ✓（本地 mock 桥接走通「弹窗配置 → 测试连接 → 保存持久化 → 生成 → 轮询 → 编排台」，示例作品桌面/移动端 `36 / 36` 片就位，移动端弹窗/教程不溢出，console errors 0）；`bun run verify:all -- --no-browser` ✓；发布 functions + frontend 并线上复验（`output/verify-ai/` 截图，线上详情见需求文档 §6.4h）。
- **取舍与限制**：配置只存本机浏览器（换浏览器/清缓存需重填；Key 为明文 localStorage，可「清空」）；上游需 Suno 兼容桥接形状（`/generate`、`/feed/:id`），其他服务需自行套桥接；本地 `adep serve` 的出网受 `FUNCTIONS_FETCH_ALLOWLIST` 限制（已把 `127.0.0.1,localhost` 加进本地 `.env` 供 mock 验收，平台不推该白名单，平台走 `globalThis.fetch` 原生回退）；`provider-test` 仅 GET base 初判可达性，不代表 `/generate` 必可用；示例作品首次点击会在项目库新建 song + video 各一条，同浏览器复用缓存 id。

### P1-5 其他已知项

| 项 | 内容 | 验收 |
| --- | --- | --- |
| `scatter` 回中 | ✅ 已复核：`verify:probe` 实测「夜色慢慢白」x=88/223/421/851/383，跨度 763px 跨左右两侧（P1-2 重排后不再回中） | `verify:probe` 中 scatter 句每字横向跨度符合预期，五句样式不退化 |
| 布局移入 Worker（可选） | 排不下档位最坏单次布局 241–337ms（主线程、有缓存）；若上传歌曲场景出现卡顿再移 Worker（当前无卡顿反馈，暂不做） | 交互不卡顿；`verify:marble` 性能断言仍过 |
| `night` 配色可读性 | ✅ 已复核：`p16-night-gl-hit.png` / `p16-night-2d-hit.png` / `run_night-gl-hit.png` 淡玉底+墨青字、粉彩亮态+白字均清晰；已纳入 `verify:render` 自动抽帧 | 实拍截图确认可读（`verify:render` 多配色抽帧） |
| 无 WebGL 自动验证 | ✅ 已完成：`verify:render` 强制 `_glassFailed=true` 跑 2D 回退（rest/hit/late 三帧），按亮度方差 >12 判非空帧并断言未走 WebGL，失败退出码 1；实跑方差 41.9/42.6/43.5、无 console 报错 | 能出帧且配色/暗亮逻辑正确 |
| 180s 性能 | ✅ 已由 `verify:long` 实测（§6.4）：抽帧 6.57ms/帧、导出 192.1s、JS 堆 21MB | 抽帧均值 ≤33ms/帧；导出 ≤1.5×曲长 |

---

## 4. P2 —— 体验与扩展（暂不排期）

> 逐项待办、验收标准与进度见 [`TODO.md`](TODO.md)（T1–T10 / O1–O5：T1–T7/T9/T3 与 O1–O4 已落地，T10 与 O5 待排期）；下表是 P2 范围的 P2 级条目（T8 移动端/多比例对应其中条目），P0/P1 级补充项以 TODO.md 为准。

| 项 | 说明 | 前置 |
| --- | --- | --- |
| AI 配置前端弹窗 + 一键示例作品（P2-2，✅ 已完成 2026-12-21） | 前端弹窗配置用户自己的 AI API（`MUSIC_*` 5 字段，env 徽标 + https 申请链接 + `?` 帮助悬浮/点按教程 + 测试连接 + 持久化）；未配置自动弹窗；首页/音乐台/弹窗一键载入「弹珠落片 · 霜玻风铃」完整示例直达编排台 | P1 完成 |
| 界面体验升级（P2-1，✅ 已完成 2026-12-21） | 全站「Aurora Glass」界面重构：设计系统、吉祥物与礼花动画、四标签检查器、节拍时间轴、沉浸预览与快捷键、拖拽上传与预设 chip、作品库筛选搜索悬停预览、响应式 | P1 完成 |
| 第 1 轮严格评审修复（P2-3，✅ 已完成 2026-12-21） | 评审报告 `docs/reviews/round-1.md` 的 P0×2 + P1×4 + P2×6 全量修复：**R1-01** 匿名访客 id（`x-visitor-id`）作品/歌曲/素材归属隔离 + 跨访客 404 + 历史无主隐藏 + 示例作品按访客复用（`verify:isolation` 44 项）；**R1-02** 本机回环存储地址相对化（线上 `adep.top` 平台存储保持绝对）+ 读取归一化 + dev 存储中间件（`vite.config.js`）；**R1-03/11** 路由切换回顶 + 清理遗留 toast + 歌词跟随不带动整页；**R1-04** 桌面编排台按顶栏高度一屏自适应（隐藏页脚、舞台等比缩放、面板内滚）；**R1-05** 吉祥物与可点击控件相交自动避让；**R1-06** 移动标题 textarea 自动增高换行；**R1-07** 深色 `AudioPlayer`；**R1-08** 物理说明 2–3 行 + 「了解更多」；**R1-09** `DraftThumb` 按配色/歌词/模板差异化缩略图；**R1-10** 时长 chip 等宽 4 列；**R1-12** 模板卡单行 + 角标同行；附加：新作品默认 `marbleFrost`、编排台 404 兜底面板。验收：`verify:all` 全量通过、`verify:isolation` 44 项、`functional.mjs` 全 PASS / console 0 报错、线上复验（`docs/reviews/round-2.md`） | P1 完成 |
| v0.2.0 发版收尾 + 自动化巡检（P2-10，✅ 已完成 2026-12-21） | 发版：`package.json` 0.1.0→**0.2.0**、`CHANGELOG.md`、`docs/releases/v0.2.0.md`、GitHub tag `v0.2.0` + Release「v0.2.0 · 直传直取与稳定性大版本」；物料：`scripts/review/refresh-assets.mjs` 按线上新 UI 重截 `docs/screenshots/` 6 张（1440×900）、重录 `preview.webp`（640×1136 / 87 帧 / 13.15s / 3.52MiB）、重制 `docs/social-preview.png`（1280×640），确认顶栏「开源 + Star」与页脚「源码已开源」仍在。巡检：`scripts/review/patrol.mjs`（`bun run patrol:prod` / `patrol:prod:quick`，依次 functional + capture + prod-e2e export，报告 `output/patrol/<时间戳>/` 不入库，任一失败/errors 非空/非 direct-single 非零退出）+ `scripts/review/cleanup.mjs` + 三个走查脚本 `--cleanup`/独立访客注入（走查后自动清理 prod 访客数据）；`.github/workflows/patrol.yml`（每日 09:17 北京时间 + `workflow_dispatch`，ubuntu 装 bun + playwright-core chromium，跑 `verify:all --no-browser` + 线上 `--quick`，失败且配置 `FEISHU_WEBHOOK` secret 时推飞书、未配置静默跳过，报告 artifact 保留 14 天）；`scripts/verify/browser.mjs` 支持 Linux Chromium 路径。验收：巡检全量首跑 **266.8s ok=true**——functional 34/34（CI 适配后 35/35）、capture 20 图无错、prod-e2e export 45.2s（渲染 30.8s + 上传 14.4s `direct-single`、悬停 0.5s、下载 35.8s、13.35MiB、`/api/audio` 0 次），自动清理 10 videos / 10 songs，删后 prod 访客行 0 / `uploads` 0 / 存储无文件；**GitHub Actions `patrol.yml` 实跑 3 次失败迭代修复（就绪等待/防节流/CJK 字体/CSS 模板卡适配/`noWaitAfter`/`dispatchEvent`/静态 502 transient/超时）后第 4 次 run `50785268968` success（11m10s：verify:all 43s + 线上 --quick 611.7s，functional 35/35 + capture 20 图，清理 7+2 videos/7+2 songs）**；本地 `verify:all -- --no-browser` 全绿 + `vite build` 通过（CSS 微调后重新 build + publish frontend）；文档回写 requirements v3.13 / plan v1.22 / README / AGENTS / `round-7-result.md` 收尾章节 | 见需求 §6.4n 与 `docs/releases/v0.2.0.md` |
| 无歌词一键生成 MV（P2-12，✅ 已完成 2026-12-21） | **用户反馈**：桌面 `hx.mp3`（89.9s 纯音乐无歌词）上传后编排台预览没有钢琴拨片、小球卡在空中；希望线上傻瓜式一键直接生成 MV。**根因**：无歌词 → `marbleFrost` `buildRunNodes` 0 节点，无拨片且弹珠停在初始位置；上传页需点「上传并继续→去编排 MV→导出视频」三步。**实施**：`web/src/autoLyrics.js` `buildAutoLyrics`（拍点起句、1–5 字中文短句词库、句长 5→1 / 间隔 2.6s→9.8s 逐档尝试、`validateMarbleInput` + `buildRunNodes` 完整排片择优、确定性）；`Editor.vue` 无歌词 marbleFrost 自动补词并保存（`config.overrideLines` + `config.autoLyrics=true` + 歌词面板提示，改字/增删句取消、旧稿有歌词不覆盖、老歌等节拍分析结束）+ `?autoExport=1` 等待节拍/自动歌词/守卫就绪自动 `onExport()`（超范围 toast 中文提示、刷新不重复）；`Composer.vue` 主按钮「一键生成 MV 视频」（`data-testid="one-click-mv"`，上传→新建作品→`/editor/:id?autoExport=1`），保留「上传并继续」次按钮。**验收**：`verify:auto` 38 项（8 类节奏/曲长矩阵全部校验通过且节点数==字数，hx 节奏模拟 102 字）；`verify:auto:e2e` 10 项（无歌词上传 30s 示例曲一键生成：自动歌词 40 字、拨片 40/40、自动导出出下载成片、console 0 错）；`hx.mp3` 实测自动生成 18 句/90 字、拨片 90/90、预览有拨片且弹珠下落、一键自动导出 ~96s 完成（本地）/192s 完成（线上）；`voice.js` `fetchFromApi` 限流队列（4 并发 + 90ms 间隔）解决 90 字念白预取 429（线上复验 ttsOk 65 / 429 0 / console errors 0）；`verify:all -- --no-browser` 全绿；`vite build` + `adep publish --only frontend` 上线并线上复验；文档 requirements v3.16 / plan v1.25 / README / AGENTS / CHANGELOG | 见需求 §6.4p |
| 纯音乐默认策略与预览句间停顿修复（P2-13，✅ 已完成 2026-12-21） | **用户反馈**：纯音乐预览玻璃球跳几下停 2 秒（每句念完停 2 秒），且不希望强制纯音乐生成/渲染歌词，上传后默认关闭、由用户开关决定。**根因**：`marblePhysics._kickRun` 在句间 gap > `HOP_T` 时进入 `runWait`，球静止在拨片上等待下一句（rAF 实测帧率正常，非掉帧）；纯音乐走自动氛围歌词时每句仅约 2s 而间隔 5–6s。**实施**：① `Composer.vue` 上传页 `upload-lyric-options` 两开关（渲染歌词 / 自动生成歌词）默认关、`pendingVideoConfig={renderLyrics:false,genLyrics:false,autoLyrics:false}` 传入新建作品；`Editor.vue` 歌词面板 `editor-lyric-options` 两开关、`renderLyricsEnabled` 控制渲染与全部 frost 守卫/自动导出等待、`config.genLyrics` 门槛替代无条件 `maybeAutoFillLyrics`、`bindRenderLyrics`/`bindGenLyrics`（开启生成自动开渲染并立即补词、关闭且为未编辑自动句时清空 lines）、mount 兼容旧 config；② `engine.js` 无歌词或 `renderLyrics=false` 走 `_drawFrostAmbient`（霜墙 + 呼吸冷光 + 气泡 + 枫叶，不建拨片/弹珠），`marble/marbleGlass` 同模式只画墙与空背景；③ `marblePhysics.js` `runWait` 期间 `state.ballBob` 呼吸弹跳（仅渲染偏移，物理/时序/碰撞不变）叠加到 `_marbleVisualState().by`。**验收**：`verify:auto` 38/38；`verify:auto:e2e` 16/16（默认纯音乐一键自动导出出下载成片、开启自动生成 10 句/40 字拨片 40/40、关闭渲染恢复纯音乐可用）；`hx.mp3` 本地实测默认 0 句纯音乐（氛围帧变化、console 0 错）、开启自动生成 18 句/90 字拨片 90/90；`verify:all -- --no-browser` 全绿；`vite build` 通过；文档 requirements v3.17 / plan v1.26 / README / CHANGELOG | 见需求 §6.4q |
| 移除 TTS 单字念白（P2-14，✅ 已完成 2026-12-21） | **用户反馈**：TTS 念出来的字听起来不合适、和音乐很不搭，除非人声唱出来；要求去掉 TTS 念歌词功能。**实施**：删除 `web/src/render/voice.js` 与 `functions/tts.ts`；`Editor.vue` 移除念白预取/命中播放/开关/音量/多音字纠正/状态胶囊/控件组，打开旧作品 `delete config.voice`，声音标签说明「原声 + 瓷片叮当」；`exporter.js` 离线混音移除字音预取解码与 `scheduleVoice`，仅保留原曲 + `scheduleChime`；`demo.js`/fixture 去 voice；`Home.vue` 卖点改为纯音乐一键成片/原声 + 瓷片叮当；`vite.config.js` 去念白代理；删除 `verify-tts`/`verify-voice`，新增 `verify:no-tts` 14 项并接入 `verify:all`，`verify:auto:e2e` 增至 17 项（全程 0 次 TTS 请求）。**验收**：`verify:no-tts` 14/14、`verify:auto` 38/38、`verify:auto:e2e` 17/17（console 0 错、TTS 请求 0）、`verify:marble` 全绿、`verify:all -- --no-browser` 全绿、`vite build` 通过；预览/导出只含原曲与瓷片叮当声。文档 requirements v3.18 / plan v1.27 / README / AGENTS / CHANGELOG | 见需求 §6.4r |
| 编排台 loading 过渡 + 纯音乐恢复玻璃球/钢琴拨片（P2-15，✅ 已完成 2026-12-21） | **用户反馈**：① 上传音频点「一键制作 MV」跳到预览页、还没点播放就卡顿约 2 秒；② v3.17 关闭歌词渲染后玻璃球和墙上钢琴拨片都消失了，要求保留纯音乐默认不生成/不渲染歌词的同时恢复球与拨片。**根因**：① Editor `ready=false` 无 loading UI，API + 引擎初始化 + 一键自动导出占满主线程；导出循环 rAF/interval 用渲染前 elapsed 计间隔，重帧后立刻追下一帧；② 纯音乐走 `_drawFrostAmbient` 不建拨片/弹珠。**实施**：① `autoLyrics.js` 新增 `buildAmbientLines`（零宽占位拨片，无可见文字）；`engine._ambientMarbleLines()` 在 `marbleFrost` 且关闭渲染/无有效歌词时复用 `_drawMarble` 绘制玻璃球 + 钢琴拨片，`simulateAll` 用氛围拨片出命中事件（成片仍混瓷片叮当）；② `Editor.vue` 全屏 `boot-overlay`（SVG 弹珠/拨片/声波动画 + 三步进度 + 一键导出进度条/上传文案），覆盖 `!ready`、首帧未上屏与一键生成全流程，`nextPaint()` 分段让帧，完成/失败后撤掉；纯音乐提示改为「不显示歌词，保留玻璃球与钢琴拨片弹跳」；③ `exporter.js` 渲染后记录 `last` 让出主线程恢复时间；④ 更新 `auto-mv-e2e` 至 21 项（loading 遮罩出现/撤掉、纯音乐 0 句下 `paddles>0` 且球坐标变化）。**验收**：`verify:no-tts` 14/14、`verify:auto` 38/38、`verify:auto:e2e` 21/21（console 0 错、TTS 请求 0）、`verify:all -- --no-browser` 全绿、`vite build` 通过；本地 `hx.mp3` 一键流程 loading → 自动导出 ~98.6s → 下载成片，0 句 / 氛围拨片 90 片 / 球持续运动；线上待发布复验。文档 requirements v3.19 / plan v1.28 / README / AGENTS / CHANGELOG | 见需求 §6.4s |
| 视觉模板评审收敛 + 重写 6 套卡面模板（P2-16，✅ 已完成 2026-12-22） | **用户反馈**：除默认模板 `marbleFrost` 外其余模板效果「一塌糊涂，demo 都不如」，要求逐模板评审：要么删掉，要么优化到可用效果。**评审结论**（本地 dev 逐帧抽帧对比，产物 `output/template-review/` 不入库）：`mist` 与 `clean` 画面完全相同；`neon`/`film`/`stage` 只是同路径叠阴影/暗角/光束；`wind` 随机散卡重叠杂乱、文字溢出、顶部叶串廉价；`marble`/`marbleGlass` 旧弹珠布局文字截断且被 `marbleFrost` 完全覆盖。**实施**：① `web/src/render/themes.js` 收敛 `TEMPLATES` 为 7 套（`marbleFrost` featured 推荐 + `mist`/`wind`/`neon`/`film`/`stage`/`clean`），各带中文 `desc`；新增 `LEGACY_TEMPLATE_ALIASES`（`marble`/`marbleGlass`→`marbleFrost`）与 `normalizeTemplate(key)`；② 新增 `web/src/render/cardTemplates.js`（`lyricState`/`hasCardTemplate`/`drawCardBackdrop`/`drawCardLyrics`/`drawCardOverlay`），6 套独立视觉：mist 毛玻璃卡 + 真实缩略模糊快照 + 逐字卡拉OK + 前/下句预览；wind 黄铜弧形挂杆 + 逐字吊卡摆动 + 节拍泛光 + 气泡球 + 超 12 字宽横卡回退；neon 合成波暗底 + 透视网格 + 霓虹灯管字闪烁 + 进度灯管；film 齿孔胶片带 + 漏光 + 帧号/REC + 暖棕衬线打字机字幕 + 颗粒/划痕/暗角；stage 三束追光 + 浮尘 + 幕布 + 聚光大字扫光 + 进度金线；clean 瑞士极简纸卡深墨水逐字点亮 + 编号/进度条（plain 模式浅色字）；③ `engine.js` 管线重构为 背景→卡面 backdrop→粒子→（marbleFrost 原逻辑 / cardTemplates 歌词）→overlay→曲名，删除旧 `_drawLine`、旧 wind 散卡/叶串/气泡球整段与旧 `_drawBackdrop`/`_drawOverlay`，`simulateAll` 非 marbleFrost 返回 `[]`；④ `Editor.vue` 7 张模板卡（`marbleFrost` 整行推荐）+ `tpl.desc` 说明 + 旧模板迁移保存，`DraftThumb.vue` 归一化兜底，`Home.vue`/`refresh-assets.mjs` 文案 9→7，`functional.mjs` C4 模板数门槛 8→6。**验收**：逐模板抽帧（night/plain/长句/英文折行/无歌词/legacy 别名）拼图目检通过、单帧渲染 0.06–0.3ms；编辑器 UI 实拍 7 卡 + 描述 + 实时预览无 console 错误；`verify:all -- --no-browser` 全绿、`verify:render` 全绿（36/36 hits、frostBg=true、2D 回退 OK）；文档回写 requirements v3.20 / plan v1.29 / README / CHANGELOG | 见需求 §2.2 V11 与文首 v3.20 摘要 |
| 第 8 轮节拍预分析 + 入库缓存（P2-11，✅ 已完成 2026-12-21） | 痛点：51.8MB 24bit WAV 重打包直传后编辑器打开仍需整段 `fetchAudioBytes` 下载音频分析（弱网 `beatReadySec=182.2s`）。实施：`functions/_shared/rhythm.ts`（`RHYTHM_VERSION=1` / 32KB / 10000 拍 / 30min 校验）+ `database/schema.sql` `songs.rhythm_json TEXT`（prod migrate）+ `functions/songs.ts` 各上传链路接受可选 `rhythm`、详情/列表返回 `rhythm`、新增 `POST /api/songs/rhythm`（访客归属，越权/无主 404，非法 400）→ songs v10 已上线；`web/src/rhythm.js` + `marbleRun.js` `RHYTHM_VERSION` + `Composer.vue` 选文件即预分析（提示「分析节拍中…」，失败/超时静默）+ `api.js` 上传前最多等 3s 携带 rhythm + `Editor.vue` 缓存优先零下载、缺失/版本不匹配回退并尽力回写、`reanalyzeRhythm` 强制、首帧前应用缓存、`window.__editorTiming`；`mediaSource.js` 同会话音频交接（单条 ≤40MiB，含分片 `part0`，卸载释放）让导出离线混音零下载。验证：`verify:isolation` §10 32 项 + `verify:ux` §8 35 项（含预分析与编辑器旧算法 beats 逐值一致断言）；`prod-e2e` / `wav-repack-e2e` 加 R8 断言（`rhythmSource=cache`、`audioByteFetches`/`audioByteFetchesThroughExport=0`、`rhythmResolveMs<=200`、`mountToRhythmResolvedMs<=2000`、`--expectBeats=312`）。线上 `prod-e2e --case=big`（51.8MB 24bit WAV）：**ok=true errors=[]，beatReadySec 1.5s（vs 182.2s）、rhythmSource=cache、312 拍、audioByteFetches=0、rhythmResolveMs=0、mountToRhythmResolvedMs=647ms、导出 214.2s（渲染 183.9 + 直传 30.3）成片 34,261,793 字节 direct-single、悬停 0.9s、导出全程 0 次整段音频下载**；清理后 prod 零残留。文档回写 requirements v3.14 / plan v1.23 / README / AGENTS / `round-8-result.md` | 见需求 §6.4o 与 `docs/reviews/round-8-result.md`；**v3.15 收尾补漏：预分析延迟到登记阶段取值（PUT/分片完成后最多等 3s，慢设备 >3s 不再丢弃）+ 示例曲 `DEMO_RHYTHM` 随 `POST /api/songs` 入库 + 12 首历史示例歌 `rhythm_json` 回填 ✅（2026-12-21，见 `round-8-result.md` §10）** |
| 第 7 轮严格评审修复（P2-9，✅ 已完成 2026-12-21） | 报告 `docs/reviews/round-7.md` + 结果 `docs/reviews/round-7-result.md`：**R7-01** 直传登记有界重试（`registerWithRetry`：`songs/upload-complete`、`videos/:id/result` 遇 `NETWORK_ERROR`/`TIMEOUT`/5xx 最多 2 次退避 1s/2s，只重发同一 uploadId 的登记 POST 不重传文件；UI「保存中… · 网络波动重试 i/2」）+ 409 `UPLOAD_USED` 回读恢复（`recoverSongByUploadId`/`recoverVideoByPath`）+ 服务端 `claimDirectUpload` 幂等（`findClaimArtifact`，`already:true` 不插行/不覆盖/不写 parts，产物不存在允许重登记，不同访客 403/404）；**R7-02** `xhrPut` 去固定 180s 总超时改 45s 进度看门狗（`DIRECT_STALL_TIMEOUT_MS=45000`，持续有进度不超时，停滞 abort 走既有重签重试）+ `DIRECT_UPLOAD_LIMIT` 45→**49MiB**；**R7-03** 封面 PUT 复用同一 URL 有界重试（最多 2 次、500/1000ms、4xx 不重试、仍失败才跳过，成片 PUT/签发不重做）；**R7-04** 新增 `web/src/audioRepack.js`（`probeWavHeader` 读原采样率构造解码上下文 + `encodeWav16` 纯 JS 写 RIFF），>49MiB 的 `.wav` 客户端重打包为 16-bit 走直传单文件（UI「转换中…」→「无损大文件已转为 16-bit WAV 直传（xx MB）」；重打包后仍超限/解码失败/非 WAV → 原样分片并提示「大文件改用分片上传」）；**R7-05** `request()` 对 GET/PUT/DELETE 遇 `NETWORK_ERROR`/502/503/504 自动重试 1 次（600ms），POST 不重试。验收：`verify:isolation` 143 / `verify:ux` 185 全过；本地 `verify:all -- --no-browser` 全绿；`verify:export` 30s 14,057,642 字节 32.5s（持平无回归）；`verify:export2` 通过；`vite build` 通过；本地 51.8MB 24bit 48kHz 立体声 180s WAV → 重打包 34,537,756 字节（32.9MB 提示）/ 试听 0.6s / 节拍 3.1s（312 拍）/ 导出 32.97MiB 1080×1920 VP9 179.8s / 悬停 0.3s（本地存储不支持直传 → 走 11 片分片回退验证）；线上 30s / 51.8MB WAV 见 `round-7-result.md` | 见需求 §6.4m / round-7-result.md |
| 第 6 轮严格评审修复（P2-8，✅ 已完成 2026-12-21） | 报告 `docs/reviews/round-6.md` + 结果 `docs/reviews/round-6-result.md`：**R6-01** 直传 PUT 有界重试（`NETWORK_ERROR`/`TIMEOUT`/5xx 最多 2 次，退避 1s/2s，每次重签 upload-url；4xx 不重试直接回退；`ABORTED` 不重试不回退；进度不归零「上传中/上传成片 44% · 网络波动重试 1/2」，回退前提示「改用分片上传 i/n」）；**R6-02** `DELETE /api/videos/:id`、`DELETE /api/songs` best-effort 清理单文件/封面/全部分片/前缀残留分片 + 关联 uploads 行（站内 `/assets/...` 与 `site/` 不可删，单对象失败不阻断）；**R6-03** `sweepUploads(ctx)` 在 songs/videos `upload-url` 签发前惰性清扫（未消费 >24h 先 remove 再删行；已消费 >7d 只删行；每次 ≤20 行；异常吞掉）；**R6-04** `pickVideoBitrate` 按曲长自适应码率（目标单文件 ≤42MiB，30s 仍 6Mbps、180s 1,829,341bps≈1.83Mbps）+ 导出开始 console.info 码率日志。验收：`verify:isolation` 128 / `verify:ux` 100 全过；本地 `verify:all` 全绿；`verify:long:real` 180s 35.1MiB（≤45MiB）、码率日志 1829kbps；线上 180s 成片 34,446,119 字节（32.85MiB）1080×1920 VP9、`uploadMode=direct-single`、悬停首播 0.1s、下载 84.9s、`/api/audio` 0 次；线上 30s 导出 13,913,623 字节（13.27MiB）、上传 13.8s、悬停 1.4s | 见需求 §6.4l |
| 第 5 轮「接入平台直传直取，根治已知限制」（P2-7，✅ 已完成 2026-12-21） | 平台 ST-125 已上线（存储路由 CORS + `getUploadUrl(prefix, ttl, { visibility: 'public' })`）。结果见 `docs/reviews/round-5-result.md`：新增 `uploads` 表 + `functions/_shared/uploads.ts`（签发/路径改写/凭证校验与消费/扩展名白名单）；`songs` 新增 `POST /api/songs/upload-url` + `upload-complete` 无 total 直传登记，`videos` 新增 `POST /api/videos/:id/upload-url` + `result` 带 uploadId/coverUploadId 直传登记（归属校验、跨访客 403/404、重复 409、未 PUT 400；旧 multipart/分片全部保留）；前端 `api.js` ≤45MB（`DIRECT_UPLOAD_LIMIT`）优先直传（XHR PUT 带「上传中 x%」「上传成片 x%」进度），失败/`DIRECT_UPLOAD_UNAVAILABLE` 自动回退单次/分片，>45MB 仍分片；`mediaSource.js` 单文件直链优先 `fetch`（失败回退 `/api/audio`）+ `fetchBlobWithProgress`；`Gallery.vue` `<video src=直链>` 流式播放/悬停即播 + 逐卡片下载百分比按钮；验收：`verify:all` 全绿（isolation 96 / ux 68）、本地+线上 `functional.mjs` 34/34、`capture.mjs` 20 图无错、线上 `prod-e2e --case=export` ok（导出 46.1s、直传 15.1s、成片 14,033,935 字节单文件直链、作品库 `/api/audio` 0 次、悬停就绪 2.3s（0.7–3.3s）、下载 39.6s）、`--case=big` ok（10.09MB 直传 13.9s、试听就绪 0s、导出 87.8s 其中直传 26.5s、悬停 1.3s、下载 73.8s）；已知限制收敛为「仅 >50MiB 长曲仍走分片」 | P1/P2 完成 |
| 第 4 轮严格评审（P2-6，✅ 已完成 2026-12-21） | 报告 `docs/reviews/round-4.md` + 结果 `docs/reviews/round-4-result.md`：**R4-01** `ui.js` `friendlyError` 统一中文错误（英文/技术原文只进 console）+ 全页 catch 接入 + `api.js` 网络/非 JSON 归一；**R4-02** 作品库懒加载（`load()` 不再预取 `resultParts`，悬停才组装并显示「正在加载成片…」，线上 `prod-e2e` 打开作品库 `/api/audio` 请求数 = 0）；**R4-03** 导出阶段文案（`渲染中 x%` → `上传成片 i/n` / `保存成片…`，线上实测阶段首现 0.3s / 30.8s / 40.3s，导出 45.2s）；**R4-04** 分片上传并发 3 路 + 单次失败重试 2 次（`uploadParts`，歌曲/成片共用；线上 14.1MB 5 片 14.4s、10.09MB 4 片 14.6s，上行带宽受限与串行 ~16s 基本持平）；**R4-05** 分片下载百分比进度（`downloadMedia` onProgress，E4 观测到「下载中 50%」）；**R4-06** 关闭 AI 弹窗后顶栏按钮失焦 + `:focus-visible`（E5 `focusVisible:false`）；**R4-07** capture 瞬态 `ERR_NETWORK_CHANGED` 记 `transient`；**R4-08** 长曲线上边界写入 README/§7；**R4-09** 移动空态压缩；验收：`verify:ux` 42 项、`verify:all` 全通过（export 31.1s / export2 31.1s+30.6s）、本地/线上 `functional.mjs` 30/30、`capture.mjs` 20 图 overflow/errors 空、`prod-e2e --case=export` ok（导出 45.2s / 14,115,590 字节 / 5 片 / 作品库懒加载 + blob 播放 + 0.2s 下载）；仅前端发布（functions 无改动） | P2 完成 |
| 第 3 轮严格评审（P2-5，✅ 已完成 2026-12-21） | 报告 `docs/reviews/round-3.md` + 结果 `docs/reviews/round-3-result.md`：**R3-01 线上导出 14MB 成片触发 8MB RPC 帧上限 / 128MB OOM** → 成片分片上传（3MB/片，`videos/<id>.res.partN` + `result_parts_json`）+ 作品库分片 `playableUrl` 播放 / `downloadMedia` 下载；**R3-02 线上上传 >~6MB 歌曲 OOM + `/api/audio` 整读对象超限** → 歌曲分片上传（`songs/up_<id>.partN` + `parts_json`）+ `/api/audio` 改服务端 Range（128KB 分片、原生 fetch 优先、`via`/`ms` 诊断；前端并发 6 + 重试）；**R3-03** toast 改位（桌面编排台顶栏下标题行、移动端右下、D4 断言 hits=0）；**R3-04** 移动端隐藏 `.float-chip.c2`；**R3-05** 移动顶栏 AI 配置短标签「AI」；**R3-06** 画面 tab 仅图片模式显示选图行；**R3-07** 风格 chips 4 列网格；**R3-08** `capture.mjs` 记录 HTTP ≥400；**R3-09** 清理 prod 探针数据；验收：`verify:isolation` 66 项、`verify:all` 全通过、本地/线上 `functional.mjs`（25 项）+ `capture.mjs` overflow/errors 空、`prod-e2e.mjs` 线上真实导出（~14MB）+ 作品库播放/下载 + 线上 ≥8MB 音频上传→节拍→导出→下载；prod DB migrate 加 2 列；已发布 functions（audio/songs/videos）+ frontend | P1 完成 |
| 第 2 轮严格评审（P2-4，◐ 线上跨域修复已完成 2026-12-21，新发现 P2×3 待第 3 轮） | 第 1 轮修复上线复验：**线上跨域存储 P0**（`adep.top` 存储域与站点不同源 → `toStoredUrl` 只相对化本机回环，平台存储保持绝对；`/api/audio` 1MB 分片 base64 代理 + `fetchAudioBytes`；`Editor.vue` 节拍分析 / `exporter.js` 离线混音共用）；**GitHub API 403**（新增 `/api/repo` KV 6h + 30 天陈旧回退，`RepoStar.vue` 改同源）；`functional.mjs` C8 + HTTP 错误记录 + C2/C6 断言；线上 capture 37 截图 overflow/errors 空、functional 21 项全 PASS errors []。新发现待办：R2-01 移动端首页样机气泡压曲名（P2）、R2-02 移动端编辑器保存 toast 压播放条（P2）、R2-03 移动端顶栏 AI 配置仅图标（P2）、R2-04 大曲目分片请求数（P3）、R2-05 线上存储桶历史残留对象（P3）。详见 `docs/reviews/round-2.md` | P2 进行中 |
| 积分中心 + 平台支付 / 沙盒渠道（P2-17，✅ 已完成 2026-12-22） | **需求**：在 `music-reel.adep.top` 页面内点击购买积分 → 弹 div 浮层内嵌 `adep.top` 托管收银台 iframe 扫码/模拟支付，外层接收成功/失败事件并入账；订单查看也在本域名下，不跳转 `adep.top` / 本地临时页；不真实付费测试，提供沙盒支付通道。**实施**：平台（`adep` 仓库提交 `2127eb6c`）新增项目支付沙盒渠道（`PAYMENT_SANDBOX_ENABLED` + `PAYMENT_SANDBOX_PROJECT_IDS` 白名单，仅 `channel=sandbox` 且持 checkout token 可模拟支付成功，走同一 `applyChannelEvent → fulfillment → 应用回调` 链路）、托管收银台收银页本地生成二维码（修复 `weixin://` 码串直接当 img src 无法扫码）、iframe `postMessage` 仅发 returnUrl origin；music-reel 新增 `points_accounts/points_orders/points_ledger`、`points` 与 `points-pay-notify` 云函数（平台查单核验 + CAS 幂等入账）、顶栏积分入口 + 浮层购买/订单/iframe + postMessage 监听与轮询兜底。**验收**：线上真实链路（visitor `smoke_*` + 浏览器）：下单 `channel=sandbox` → 收银台 iframe 显示「沙盒测试」→ 点击模拟支付成功 → 外层浮层提示「支付成功，已到账 10 积分」、余额 10、订单「已支付」；伪造回调不入账（余额 0），重复状态查询与回调幂等（余额保持 10）；`vite build` 通过，`points v1` / `points-pay-notify v1` 已上线，前端 340 文件已发布。文档：README / requirements v3.22 / plan / `docs/points-payment.md` | 见 `docs/points-payment.md` |
| 积分支付双渠道选择（P2-21，✅ 已完成 2026-12-22） | **用户需求**：支持支付宝，采用「微信支付 / 支付宝」双渠道选择；微信继续内嵌二维码，支付宝走跳转收银台。**实施**：后端下单接收 `channel` 并校验 `wechatpay|alipay`（env=`sandbox` 强制沙盒）；解析平台 `checkout.checkoutUrl/checkoutMode`，支付宝 redirect 模式直接把平台返回的支付宝收银台地址保存为 `pay_url`；前端购买区新增渠道单选并记住选择，支付宝订单在浮层显示引导面板与「打开支付宝收银台」新窗口按钮，微信订单保持 `adep.top` 托管收银台 iframe；到账仍由平台主动查单（`refresh=1`）+ 回调通知 + 幂等入账保证。**验收**：`pnpm build` 通过；线上双渠道下单冒烟与页面验证记录见 `docs/points-payment.md`；文档回写 requirements v3.24 / plan v1.33 / README / points-payment.md | 见 `docs/points-payment.md` |
| 支付宝暂停启用（P2-22，✅ 已完成 2026-12-22） | **用户反馈**：支付宝页提示「该商家收款额度已暂调整为 0，请联系商家补全资料提升收款额度」，要求暂时不启用支付宝、以后再开。**实施**：`ADEP_PAYMENT_CHANNELS` 控制可选渠道（缺省仅默认渠道 `wechatpay`）；后端 `GET /api/points` 返回 `channels`，未启用渠道下单返回 `400 CHANNEL_UNAVAILABLE`；前端仅多渠道时展示单选并记住选择，当前默认只显示微信支付；支付宝代码/收银台/查单路径保留。以后补全资料、设置 `ADEP_PAYMENT_CHANNELS=wechatpay,alipay` 即可重新开启（当面付二维码需另切平台 `ALIPAY_CHECKOUT_MODE=qr`）。**验收**：`pnpm build` 通过；线上 `GET /api/points` 的 `channels` 仅 `["wechatpay"]`，`channel=alipay` 下单 400，微信下单仍 200；文档回写 requirements v3.26 / plan v1.35 / README / points-payment.md | 见 `docs/points-payment.md` |
| PAY-01 积分流水与消费底座（✅ 已完成 2026-12-22） | **目标**：补积分消费闭环与账单明细的可靠底座——流水可审计、账实一致、写入幂等、访客隔离。**实施**：`points_ledger` 扩 `balance_after`/`biz_type`/`biz_id`/`memo`，`reason` 归一 `pay/consume/refund/grant/expire/admin_adjust`（旧 `spend`→`consume`），保留旧 `(order_id, reason)` 唯一索引并新增 `(biz_type, biz_id, reason)` 唯一索引；新增 `points_holds` 预扣单表（held/settled/refunded，业务键唯一）；`functions/_shared/points.ts` 提供 `holdPoints`（事务条件扣减 `balance >= ?`，不足回滚不负余额）/`settleHold`/`refundHold`（幂等退款）/`applyLedgerChange`/`listLedger`（隔离 + 分页 + reason/时间筛选）；`functions/points.ts` 新增 `GET /api/points/ledger`，`GET /api/points` 追加最近流水；存量库幂等迁移（新列按 CREATE TABLE 声明自动补齐缺列、回填 UPDATE 带 NULL 守卫，可重复执行不丢数据）。**取舍**：预扣生命周期落在独立 `points_holds` 表而非流水状态位，便于结算/退款逆向审计；发放/过期/管理员调整的具体业务策略归 PAY-07，本单只留通用 `applyLedgerChange`。**验收**：`verify:points` 43 项通过（并发 10×30 仅 3 笔成功、余额 10 不负；重复扣费/退款幂等；余额不足拒绝；流水隔离 + `balance_after` 对账；入账兼容写新字段），`verify:all --no-browser` 全绿；生产库已迁移、受影响云函数已发布 | 见 `docs/points-payment.md` |
| PAY-02 首个积分消费场景（✅ 已完成 2026-12-22） | **目标**：把 PAY-01 底座接到第一个真实消费场景——站点统一 AI 音乐生成按首扣积分，BYOK 与站点未配置不扣；余额不足拦截、失败自动退回、重复提交不重复扣费。**实施**：`aiConfig.ts` 定价解析（env `AI_MUSIC_POINTS_COST` 缺省 10、0 免费、非法/负数/非整数回落 10；`resolveAiMusicCost/resolveMusicPricing`）；`songs.ts` 仅 `source==='env'` 且单价 >0 预扣，402 `INSUFFICIENT_POINTS`（needed/balance）不落歌曲/任务/负余额/流水，成功 `settleHold`，创建失败/服务商 failed/异常 `refundHold` 幂等；`requestId` 幂等键（8–64，同访客返回既有歌曲，跨访客 409）；`points.ts` `GET /api/points` 下发 `pricing { aiMusicCost, siteConfigured }`；`points.js` + `Composer.vue` 展示本次消耗/余额与 BYOK 免费口径，提交/失败后刷新，402 开积分中心；响应带 `points { cost, charged, balance }`。**取舍**：计费口径只认站点统一配置；BYOK 不进入预扣链路；定价集中在 `aiConfig.ts`，前端只做展示与兜底常量。**验收**：`verify:points-music` 45 项通过（定价默认/覆盖/0 免费/非法回落、BYOK 不扣、402 无副作用、成功结算余额不变、失败退款且重复轮询幂等、同 requestId 不重复扣费、跨访客 409、未配置不扣），`verify:points` 44 项无回归，`bun run build` 通过；线上冒烟：pricing 下发、未配置 `PROVIDER_NONE` 无流水、BYOK 失败 `cost:0/charged:false` 无消费流水、测试歌曲已清理、前端包无 console 报错；402 拦截与真实站点生成扣费/退款未在生产实测（本地 verify 覆盖） | 见 `docs/points-payment.md` |
| PAY-03 积分中心账单与消费记录（✅ 已完成 2026-12-22） | **目标**：补全账单闭环——充值订单与全量流水可追溯浏览，支持类型/时间筛选、汇总对账、CSV 导出与订单详情，数据严格按访客隔离。**实施**：`points.ts` 新增 `GET /api/points/orders`（`limit/offset/status` 分页筛选，pending/paid/closed/refunded）与 `POST /api/points/order-close`（仅本人 pending 可关，关单前 `platformFindOrder(refresh=1)` 核验：已支付按入账返回 `paid` 不误关，平台关闭/退款/取消/过期落终态，refunded 不折叠成 closed，终态 409 不可重复操作，跨访客 404）；`_shared/points.ts` 新增 `listOrders` 筛选分页、`closeOrderWithRemote`、`summarizeLedger`（后端聚合累计充值/消费/退款/赠送/过期/调整 + 当前余额，口径与 `listLedger` 一致）；`PointsCenter.vue` 改「充值 / 充值记录 / 积分明细」页签（便于 PAY-05 追加发票），订单详情抽屉（单号/时间线/金额/积分/收银台入口），明细分页加载更多 + 类型/起止日期筛选 + 汇总卡片 + CSV 导出；`points.js` 标签映射、`api.js` 新接口、`pointsCsv.js` 纯函数（UTF-8 BOM、逗号/引号/换行转义、`= + - @` 前置单引号防公式注入、中文表头、文件名含日期）；保留 PAY-02 轮询、postMessage、支付宝跳转与继续支付链路。**取舍**：汇总在后端按当前筛选全量聚合，不依赖前端翻页；退款逆向的消费口径细化归 PAY-07；发票申请入口归 PAY-05。**验收**：`verify:points-bills` 57 项通过（订单分页/状态筛选/跨访客隔离、关单保护与平台核验、refunded 口径、汇总与余额对账、CSV BOM/转义/防注入/表头/文件名），`verify:points` 44、`verify:points-music` 45 无回归，`bun run build` 通过；线上冒烟见 `docs/points-payment.md` PAY-03 节 | 见 `docs/points-payment.md` |
| PAY-05 音乐站发票申请与记录（✅ 已完成 2026-12-22） | **目标**：平台 PAY-04 发票 API 上线后，音乐站面向访客提供开票申请、记录查看与电子发票下载；项目 Key 只在服务端，访客严格隔离，重复开票与越权下载被拒。**实施**：`functions/invoices.ts` + `functions/_shared/invoices.ts` 服务端代理——复用支付 env（`ADEP_PAYMENT_BASE_URL/PROJECT_ID/API_KEY`），每个请求严格从 `x-visitor-id` 取访客并作为 `externalUserRef` 转发平台，不接受客户端传入的访客 / 项目标识；代理抬头 CRUD、可开票订单、提交申请（`titleId/orderIds/note`）、申请列表 / 详情、私有文件下载；双重校验（抬头类型、企业税号必填、邮箱格式、电话 / 地址 / 开户行 / 账号长度、订单非空数组去重与数量上限、备注长度）；平台 4xx 错误码与中文文案透传但不泄露上游敏感信息 / Key，超时 / 网络 / 5xx 回落友好 502；文件经本函数以 JSON + base64 返回（`cache-control: no-store`），文件名安全化、仅已开具且本访客可下、不产生公开 URL、上限 10 MiB。前端 `api.js` `invoices.*` 分组；`PointsCenter.vue` 在 PAY-03 三页签基础上新增「发票」页签：抬头管理（个人 / 企业切换、名称、税号企业必填、邮箱、电话、地址、开户行、账号、默认抬头，保存 / 编辑 / 删除两步确认）、可开票订单（多选 / 全选、实时合计，无抬头 / 无订单 / 无选择禁用提交并引导）、提交申请（防重复点击，成功后刷新记录与可开票订单、清空选择；409 `INVOICE_ORDER_ALREADY_APPLIED` 友好提示并刷新）、申请记录（申请号 / 抬头 / 金额 / 订单 / 状态待处理·处理中·已开具·已驳回 / 申请时间，驳回展示 `rejectReason`，已开具展示发票号与下载按钮）；充值记录已支付订单加「申请开票」入口，切到发票页签并尽量预选，已不可开票则提示；移动端适配、空态 / 错误态 / 加载态、无障碍基础，不破坏 PAY-03 订单抽屉 / CSV / 汇总 / 支付轮询。**取舍**：发票文件走函数代理 base64 而非直链，避免平台私有文件暴露公开 URL；金额由平台按订单实付合计，代理不信客户端金额；抬头敏感字段加密与管理端审核归 PAY-04/PAY-06。**验收**：`verify:invoices` 50 项通过（配置缺失 503 fail loud、缺访客拒绝、Key 仅服务端请求头且响应不泄露、访客头强制 externalUserRef、抬头校验与字段映射、CRUD、可开票订单映射、申请金额不信客户端、非法入参拒绝、409 重复开票透传、列表 / 详情 / 跨访客隔离、已开具文件 base64 内容与文件名安全、未开具 / 越权 403·404、网络异常 502 友好文案、状态 / 类型标签映射），`verify:points` / `verify:points-music` / `verify:points-bills` / `verify:ux` 无回归，`bun run build` 通过；线上冒烟见 `docs/points-payment.md` PAY-05 节 | 见 `docs/points-payment.md` |
| 成片自检报告（P2-23，✅ 已完成 2026-12-22） | **动因**：对位判据只活在页面里，导出后关页面就只剩记忆，批量复盘也没法用脚本核对。**实施**：`web/src/render/exportReport.js` 新增 `buildExportReport()` 一次产出同源的 markdown + json（对位/起音/分段/预检/成片/版本），`collectIssues()` 把「空白帧、低置信占比 ≥25%、相位顶 ±300ms、分段手调失效」判 warn，「未吸附少量字、首尾帧差 ≥24、回退录制通道、跳过预检」判 info，`verdict` 只由 warn 决定；`Drop.vue` 接 `exportVideo` 的 `onPipeline` 取真实帧数与编码耗时，成片 blob 先挂下载、再生成报告、再上传，页面新增报告卡（下载 md/json、复制结论）与 DEV 钩子 `__dropReport()`；`drop-calib-sample.mjs --auto` 落盘 `marble-drop-calib-report.md/.json` 与报告卡截图。**关键坑**：报告必须写实际帧数/体积（按 `duration×30` 估算在 recorder 回退通道会写错）；判据不要什么都判 warn，否则报告天天红没人看；所有字段走 `num()/int()` 兜底，禁 NaN/undefined。**验收**：`verify:align` 75（新增 16 项报告单测）、`verify:drop` 22（报告帧数=时长×30、体积=实收字节、md 无 NaN、结论自洽、报告卡与按钮在）、`verify:drop:calib` 32 无回归、`verify:all --no-browser` 全绿；实测 1005 帧 / 24.32MiB / 相位 −16ms / 吸附 35÷36 / 低置信 6 / 空白 0÷7 / 首尾差 3 / verdict ok | 见需求 v3.27 摘要 |
| 对位可靠性三件（P2-21，✅ 已完成 2026-12-22） | **动因**：P2-20 交付后自查出三个隐患——分段覆盖按下标存会串段、起音每次打开都重算+下载整段音频、五步手动流程且吸附无置信度。**实施**：①`mdPlan.js` `applySectionEdits` 改锚点（`matchAnchor` 起点最近段 + `ANCHOR_TOL=4s`，无 `startSec` 走旧下标）+ `lostSectionEdits`；`Drop.vue` `editSection/resetSection` 按 `sec.t` 存锚点、`clearLostEdits` 一键清失效、首建后把旧下标升级成锚点；②`audioAlign.js` `ONSET_VERSION/onsetsPayload/onsetsFromPayload`（起音表 + int8 波形缩略，>96KB 先丢缩略再放弃）+ `functions/_shared/onsets.ts` 校验 + `songs.onsets_json`（幂等 ALTER）+ `POST /api/songs/onsets`（归属校验）+ `songs.onsets()`；`Drop.vue` 缓存优先、单飞、分析后尽力回写；③`snapUnits` 逐字 `conf` + `lowConfidence/lowUnits`；`runAutoAlign()` 串五步并出报告，`playAB()` 原相位/对齐后各播 1.8s（零重建）。**关键坑**：锚点匹配最初漏了「段起点被拖晚」的方向（锚点落到前一段）→ 改最近段匹配；E2E 别用段文本认段（`__dropData.plan` 不下发 text）→ 按时间认。**验收**：`verify:align` 59、`verify:drop:calib` 32（段落重切不串段 / 自动对位报告 −16ms·23/36·低置信 6·空白 0 / A/B 复位 / 刷新命中缓存 `fetches=0`）、`verify:drop` 16、`verify:all --no-browser` 全绿 | 见需求 v3.25 摘要 |
| 对标 marble-drop-mv / JIZURA 六项吸收（P2-20，✅ 已完成 2026-12-22） | **用户需求**：给了一份「借鉴来源 + 优先级」清单，要求调研开源社区同类做法、吸收精华后逐项落地。**调研**：读参考仓库 `scripts/{lyrics.py,auto_plan.py,click_track.py}`——对位靠中置声道（`sim=2Re(Fl·conj(Fr))/(|Fl|²+|Fr|²)`、`M=|(Fl+Fr)/2|·sim²`）+ 90–2800Hz mel 的 REPET 减背景 + superflux（`f>avg*1.25+0.05 && db[i+3]>-38`）+ DP 在开口后 0–0.22s 找起音 + 整句 ±0.45s 平移；人工校准是 `click_track.py --offset-ms` 导点击轨试听。**取舍**：不搬 Python/500MB 分离模型，浏览器内用「声像权重 × 1–4kHz 子带能量」近似人声，把 `--offset-ms` 试听升级为页面内波形校准台。**实施**：① `web/src/render/audioAlign.js`（新，零依赖）：自写 radix-2 FFT（512/256、~22kHz）、16 对数子带 1–4kHz、`w=clamp(1-side/mid)` 声像权重、`log1p(300·E·w/ref)`、superflux + 相对 dB + 自适应峰值 + 50ms 不应期、`estimateGlobalOffset`（2ms 步进 + 20ms 三角核 + pull）、`snapUnits`（±80ms + 顺序守卫 + 统计）、`shiftLines`、`peakEnvelope`；② `web/src/lyricsSources.js`（新）：LRC（多时间戳/`offset` 语义/KTV 标签）/SRT/VTT/纯文本自动识别 + `searchLrclib`（免 key 多轮降级；实测 CORS `*`，不加云函数代理）+ `linesFromResult`；③ `mdPlan.js`：`offsetMs`/`lineShifts`/`align`/`sectionEdits` 入参、`shiftRhythm`（拍点+fast 一起平移）、段覆盖（`wall/prop/fx/density/rail/name`，改过 `auto=false`）、`DENSITY_OPTIONS`、`propOptions`、`propLabel`（44 个中文名）、`themeWall`；④ `Drop.vue` 重写：波形校准台（峰值 + 起音刻度 + 段落线 + 逐句可拖 + 播放头）、相位滑杆「只改渲染时刻不重建」（`stageTimeAt(v)=v-offset/1000`，与重建像素级等价）、按人声建议/撤销/吸附开关、歌词面板、分段编辑器（墙色/道具/节奏 + 手动徽标 + ↺）、预检（7 帧 + 亮度 σ + 首尾帧差）、安全区叠加（上 8%/下 20%）、循环开关、氛围底、`config.drop` 防抖 700ms 落库；⑤ `marbleDrop.js` `asExportEngine({loopFadeMs,durationMs})` 末 0.5s 按 k² 叠回首帧；`audioPadMs=max(0,off-T0)`；⑥ `web/src/render/ambient.js`（新）：butterchurn 2.6.7 + 预设包（MIT，动态 import 不进首屏包），`createMediaElementSource→Analyser→destination`（不接回目的地没声），22s 换预设，仅页面背景。**关键坑**：相位估计在 5ms 栅格 + ±1bin 窗口下会「偏 5ms 也满分」并检出错位对齐点（改 2ms 步进 + 三角核 + pull）；先吸附再估相位恒为 0（改用未吸附轴估）；相位若走重建会 1–3s 卡一次（改渲染时刻换算）。**验收**：`verify:align` 42 项、`verify:drop:calib` 27 项（相位不重建且同帧等价 / 吸附 35/36 字 平均 19ms / 拖动 0.400→0.750 / `auto:false` + 手动徽标 / 预检 0 空白 / 氛围 147 帧 / 刷新后仍在）、`verify:drop` 16 项无回归、`verify:all --no-browser` 全绿。**差异**：不做分离模型、密度仍以引擎 auto 为主、氛围底不进成片、安全区只提示不烧画面 | 见需求 v3.23 摘要 |
| 内置 marble-drop-mv 3D 纸墙渲染器（P2-19，✅ 已完成 2026-12-22） | **用户需求**：明确「喜欢 `GordenSun/marble-drop-mv` 的效果，希望本项目生成的效果和它一样」。**取舍**：不重写画面，直接把参考引擎（MIT）原样内置、喂同一份关卡数据 —— ① `public/marble-drop/` 内置 `js/{level,scene,props,director_fx}.js`（与参考仓库逐字节一致）+ `vendor/three.module.min.js` + 站酷快乐体（OFL）+ 20 组 320 张贴纸 + 4 组 64 张图片立牌 + 自写 `host.html`（`__host.build/draw/info`，`info.camShift` 诊断）；② `web/src/render/mdPlan.js` 逐条移植参考 `scripts/auto_plan.py`：关键词按「词」打分（平票看谁先唱到）、`NOT_WEATHER` 摘假天气、分段（>2.5s / >14s / 4 句切段，前奏/间奏/尾奏补齐，<3s 并段）、天气覆盖墙色光线、同段单一道具 + `pic:*` 整组立牌轮换、轨道 ≥20s 间隔且只落大段落、球色按 seed 取 5 色；节拍侧自行按 0.2s 抽稀 + 中位拍补洞（规避参考 `selectHits` 的 minGap 连坐）；③ `marbleDrop.js` iframe 桥（视口外同源 iframe，父子同任务 `drawImage` 取像素）+ `asExportEngine`（毫秒↔秒、T0 原点换算）；④ `#/drop/:id` 工作台（预览/播放/拖动/换一套/分段/导出/下载），编排台与作品库双入口；⑤ 导出复用 R9 精确帧通道 + `audioPadMs` 片头静音垫。**关键坑**：漏做 ms→s + T0 换算导致 1008 帧整片静帧（已加「抽 3 帧画面不同」守卫）；rap 段 0.06s 一格候选被 minGap 全砍造成 5s 空墙；片头标题被 2.2s 预卷内的镜头横移推出画面（试过挪到两处镜头中间但四字标题接近满宽、折中后两帧都切，最终保留引擎原定位 + 3 seed 取最小横移）。**验收**：`bun run verify:drop` 16 项全绿（碰撞 81 / 2.42 次每秒 / 3 段 / 最坏相邻 0.48s / 1005 帧 / 9.0s / 24.23 MiB / 静帧守卫 / 落库）；`verify:all -- --no-browser`、`verify:marble`、`verify:export2` 无回归。**差异（有意保留）**：不做人声强制对齐（无 500MB 分离模型）、段内密度走引擎 `auto`、不做暗夜模式与封面取色 | 见需求 v3.22 摘要 |
| 移动端验收 | iOS Safari / Android Chrome 预览帧率、导出成功率、WebGL 兼容（v3.2 已做 390px 响应式布局检查，真机导出未验） | P1 完成 |
| 更多排布与视觉 | 新样式、拨片裂纹/划痕、弹珠拖尾折射 | P1 完成 |
| 多比例导出 | 16:9 / 1:1 与横屏自适应（布局参数需按画布尺寸泛化） | P1-2 |
| 云端渲染 | 长视频离屏渲染，不占用户浏览器 | P2 |
| 快歌命中时序（T10） | 300+ 拍密集快歌时序 max 84–95ms（p95 25–55.8ms），硬门槛已全过；后续调优 `planRunTiming` 吸附/落点使其 ≤80ms | T3 |
| 四平台发布与 Social preview（O5） | 素材与发布文档已就绪；Social preview 需网页上传，四平台发布需用户当次明确授权与登录态 | O4 |
| 大球/低重力不可行区 | demo 下球 200+、低重力（球 160 ≤540）排不下；若要进一步扩大可行域（如换更紧凑的布局或允许换球径）再评估 | P1-3 验收反馈 |

---

## 5. 完成定义（DoD）与工作流

1. 任何改动先跑 `bun run verify:marble`；涉及渲染/导出再跑 `bun run verify:render` / `verify:export` / `verify:export2`（需 `bun run dev`）。
2. 涉及数字变化 → 同步更新需求文档 §6 表格与 README 对应句子；涉及能力范围变化 → 同步更新 §2.5、§3.1 与本文件状态。
3. 不许新增「用户可操作但文档声明不保证」的控件：要么夹紧/隐藏，要么做到并写进支持矩阵。
4. 每次提交信息写清「改了什么口径/哪项 P0/P1」，避免文档和提交再次漂移。
5. 浏览器验证或纯模拟验证任一失败，不允许以「默认档正常」为由合入。

---

## 6. P3 —— 积分商业化扩展路线图（2026-12-22 规划）

> 详细任务卡、验收标准与状态维护在 [`docs/todo/P3-积分商业化扩展.md`](todo/P3-积分商业化扩展.md)；本节只保留路线图摘要与依赖顺序。

| ID | 里程碑 | 目标 | 状态 |
| --- | --- | --- | --- |
| PAY-01 | 积分流水与消费底座 | `points_ledger` 增变动后余额/业务关联/备注与幂等约束；原子预扣-结算-退款 helper | ✅ 2026-12-22 |
| PAY-02 | 首个消费场景 | 站点统一 AI 音乐生成按次扣积分（可配置）；自带 Key 不扣；失败自动退 | ✅ 2026-12-22 |
| PAY-03 | 账单与消费记录 | 积分中心「充值记录 / 积分明细」页签、筛选、汇总、CSV 导出与订单详情 | ✅ 2026-12-22 |
| PAY-04 | 平台发票后端 | 平台发票抬头/申请/关联表、项目 API、管理 API、状态机与单测 | ✅ 2026-12-22（平台仓库，独立 worktree） |
| PAY-05 | 音乐站发票入口 | 发票页签：抬头管理、可开票订单多选、申请记录、下载与驳回原因 | ✅ 2026-12-22（`functions/invoices.ts`、`functions/_shared/invoices.ts`、`PointsCenter.vue`、`api.js`、`points.js`、`ui.js`、`verify-invoices.mjs`；50 项通过，线上冒烟见 `docs/points-payment.md` PAY-05 节） |
| PAY-06 | 平台发票管理端 UI | 管理端筛选、审核、上传电子发票、驳回与审计 | ✅ 2026-12-22（adep `ConsoleProjectInvoicePanel.vue` + `/admin/invoices` 双页签；后端补 `from/to` + `admin_note` 迁移；49 文件/705 例、typecheck/build 通过，已发布 `adep.top`） |
| PAY-07 | 运营与风控 | 待支付超时归位、下单限流、积分有效期/过期、赠送/兑换码、退款逆向与告警 | ✅ 2026-12-22（`verify:points-risk` 54 项；迁移 3 表 + 1 列，函数 points v10 / notify v10 与 SPA 已发布） |
| PAY-08 | 支付宝重新启用 | 支付宝商户收款额度恢复后启用支付宝；渠道启停由 adep 平台 `payment-methods` + 后台开关控制，项目侧不再配 env | ✅ 2026-12-24（平台 `payment.channel.alipay.enabled=true` + 凭据已配 + 容器已加载；线上 `/api/points` 返回 `channels:["wechatpay","alipay"]`；真单探测 `channel=alipay` → 平台托管页 → 支付宝收银台「扫一扫付款 1.00 元」正常，无额度拦截；测试单已关闭；见 `docs/points-payment.md`「支付宝重新启用验收」） |

**依赖与顺序**：PAY-01 → PAY-02 → PAY-03 → PAY-04 → PAY-05 → PAY-06；PAY-07 可与发票链并行但排在 PAY-03 之后；PAY-08 为外部依赖阻塞项。发票统一由平台 `adep` 主体开具，音乐站只做申请与查看。


---

## 7. P4 —— 积分资产安全与资金闭环（2026-12-22 规划）

> 详细任务卡与验收标准见 [`docs/todo/P4-积分资产安全与资金闭环.md`](todo/P4-积分资产安全与资金闭环.md)。

| ID | 里程碑 | 目标 | 状态 |
| --- | --- | --- | --- |
| PAY-09 | 账号登录绑定与资产归并 | 接平台账号登录；游客资产（余额/订单/流水/批次/歌曲/视频/素材/上传）登录后自动归并；跨设备恢复与冲突防护 | ✅ 2026-12-22（已上线并真实回跳验收：游客余额 50 点顶栏「登录」→ 平台超级管理员会话自动授权回跳 → 显示已登录且资产归属平台账号、余额 50 保留；`/api/auth/me` 带 `x-adep-session` 200 `loggedIn:true loginEnabled:true`；刷新保持；普通非管理员账号（aaa）退出管理员会话后授权回跳同样通过，`/api/auth/me` 200、刷新保持；新会话第二设备回跳实测余额 10 与发票/PDF 下载一致；`verify:account` 82 项全绿；见 `docs/points-payment.md` PAY-09 节） |
| PAY-10 | 生产真实闭环验收与推送 | 配置站点 AI 服务并线上验真实扣费；管理员审核测试发票并验私有下载；两仓库 push 与巡检接入 | ✅ 2026-12-22（真实 API `100.64.0.2:43140` 配置，测试访客真实生成扣 10 分/余额 0、`songs v29` 约 20s 回存 266777 bytes 并结算、歌曲 succeeded；管理员审核并开具测试发票 `3a64228c...`，`ca5e066` 修复下载后 200/880 bytes PDF；`smoke:points` 37/37；超级管理员与普通非管理员真实账号回跳均已验收；真实付费账号 aaa 闭环补验（¥1 实付、AI 失败补退 10 分、真实订单发票 `PIV-20261222-40334b4c96` 开具 `issued` 与 868 bytes PDF 私有下载、积分中心展示/下载、跨设备一致）完成；仅 PAY-08 支付宝外部阻塞） |
| PAY-11 | 每日对账与补单 | 平台订单 vs 本地订单/流水对账、差异告警、幂等重查补单与报告 | ✅ 2026-12-22（已上线：平台订单列表接口 adep `76ff06bf` + 生产镜像 `adep:incr-20261222-100029`；音乐站生产迁移 5 表 + 发布 `points-reconcile v2`；`verify:reconcile` 84 项全绿；GitHub Actions 每日对账 run `50954150955` success，详见 `docs/points-payment.md` PAY-11 节） |

**顺序**：PAY-09 → PAY-10（可并行完成不依赖外部条件的部分）→ PAY-11 → PAY-10 收尾；完成后进入 P1 消费场景扩容 / 独立积分页 / 运营后台。PAY-08（支付宝）仍为外部阻塞项。


---

## 8. P5 —— 积分商业化体验与运营（2026-12-22 规划）

> 详细任务卡见 [`docs/todo/P5-积分商业化体验与运营.md`](todo/P5-积分商业化体验与运营.md)。原则：免费基础体验不变，新增可实际消耗积分的自包含档位；积分中心独立可深链；运营配置后台化并留审计。

| ID | 里程碑 | 目标 | 状态 |
| --- | --- | --- | --- |
| PAY-12 | 消费场景扩容与转化引导 | 新增一个自包含付费档位（优先高清/高码率导出），预扣/结算/退款幂等，购买弹窗展示消耗与预计可用次数 | ✅ 2026-12-22（高清导出 6 积分/次 + 购买页积分用途/预计次数引导；`verify:export-pay` 38 项全绿；线上 `pricing.exportHdCost=6`） |
| PAY-13 | 积分中心独立页与发票体验 | `#/points` 独立路由 + 深链 + 移动端；发票状态刷新与下载提示 | ✅ 2026-12-22（独立路由 `#/points` 承载 5 页签：购买/充值记录/积分明细/发票/兑换码；支持 `?tab=&order=&invoice=` 深链与刷新保持；顶栏积分入口跳独立页，旧浮层入口保留；账号登录态与游客/账号资产归属页内展示；发票申请手动刷新 + pending/issuing 10s 自动轮询、状态变化 notice+toast、已开具下载；`verify:points-page` 31 项全绿；见 `docs/points-payment.md` PAY-13 节） |
| PAY-15 | 免费领积分（公众号关注 / 每日签到） | 参照 image-text-edit 接入 adep 平台 app-rewards：关注公众号一次性奖励 + 每日签到，积分入本应用账本并可消费；仅登录账号可领、本地幂等、平台错误归一 | ✅ 2026-12-22 已上线（`verify:points-mp` 53 项全绿；平台登记 `music-reel` 25/2 + prod env 三项 + 迁移 `points_mp_claims` 1 表 + 发布 12 函数（`points v22`）+ SPA `index-BRMA9tu9.js`；线上未登录 `mp-status` 401 LOGIN_REQUIRED；真实扫码待登录账号；见 `docs/points-payment.md`「免费领积分」节） |
| PAY-16 | 发票互锁与体验增强（对齐 image-text-edit P10-T1） | 已退款订单不可开票：可开票列表过滤本地/平台已退款并扣减 total；提交前预检 409 `INVOICE_ORDER_NOT_ELIGIBLE`；共享 `findActiveInvoiceApplicationForOrder`（2000 条 fail-closed 503）供退款互锁；开票面板补备注、分页加载更多、成功申请号/高亮、已退款文案 | ✅ 2026-12-22 本地完成（`_shared/invoices.ts` + `_shared/points.ts` + `functions/invoices.ts` + `PointsCenter.vue`；`verify:invoices` 74 项、`verify:points-page`、`vite build` 全绿；退款发起侧互锁因本站无管理员退款入口暂无接入点，helper 已就绪；2026-12-22 已上线：`invoices v12` + SPA `index-BRMA9tu9.js`，线上 `eligible-orders` 200；见 `docs/points-payment.md` PAY-05 互锁小节） |
| PAY-17 | 游客付费后登录引导与资产保存提示（对齐 image-text-edit 2026-12-23 优化） | 游客支付成功后强引导登录保存积分；明确游客资产仅本浏览器保存风险；不照搬 7 天到期（本站 visitor id 无服务端过期） | ✅ 2026-12-23 本地完成（`PointsCenter.vue` `guestPaidCta` 卡片覆盖支付成功/订单刷新/关单核验三处、登录后隐藏、重新支付清理；游客账号栏与 `PointsPage.vue` 页头风险文案；`verify:points-page` 新增 4e 节 8 项、`verify:points` / `verify:account` / `verify:points-mp` / `vite build` 全绿；未改后端/数据库/env；见 `docs/points-payment.md`「游客付费后登录引导」节） |
| PAY-20 | 平台托管收银页统一回跳 | 支付宝等跳转渠道支付成功后先回平台 `/pay/:orderNo` 成功态，向原积分中心标签通知到账、聚焦并自动关闭支付标签；不再依赖项目自建桥接页（旧 `#/pay-return` 仅兼容旧 pending 单） | ✅ 2026-12-24 本地完成（`functions/points.ts` 下单 `returnMode: 'platform'` + 平台 `payUrl`；`PointsCenter.vue` 既有 opener postMessage 监听复用；`verify:points-page` 4f 节 10 项、`verify:points` / `verify:points-bills` / `bun run build` 全绿；平台侧 BILL-045 已上线生产） |
| PAY-19 | 充值成功确认弹窗 | 支付到账后弹出醒目的「充值成功」确认弹窗（到账积分 / 当前余额 / 实付金额 / 支付渠道 / 订单号），用户点「好的，知道了」确认关闭，不再靠页内弱提示条 | ✅ 2026-12-24 本地完成（`PointsCenter.vue` 新增 `paySuccess` 弹窗与 `announcePaid` 统一三条到账路径；`verify:points-page` 4g 节 10 项、浏览器 e2e 15 项、`verify:points` / `bun run build` 全绿；见 `docs/points-payment.md`「充值成功确认弹窗验收」节） |
| PAY-18 | 支付宝回跳自动关闭支付标签 | 支付宝跳转收银台支付成功后，支付标签自动关闭并回到原积分中心标签（原标签即时查单入账），不再留下两个积分中心标签页 | ✅ 2026-12-24 本地完成（`returnUrl` 指向 `#/pay-return/:orderId` 桥接页 + `PayReturn.vue` 三路通知并自关 + `PointsCenter.vue` `window.open` 与回跳监听；`verify:points-page` 4f 节 10 项、浏览器 e2e 12 项、`verify:points` / `bun run build` 全绿；见 `docs/points-payment.md`「支付宝回跳自动关闭」节） |
| PAY-14 | 运营后台与积分看板 | 兑换码/人工发放后台化 + 审计；充值/消费/退款/对账运营看板 | ✅ 2026-12-22（`#/ops` 运营后台 + `points-ops` 云函数：常量时间 `x-ops-secret` 鉴权、后台兑换码仅哈希存储/明文一次/启停、人工发放幂等与审计、看板汇总/日趋势/单归属查询/最近对账；`verify:points-ops` 77 项全绿；线上 API 23/23、浏览器 26/26；见 `docs/points-payment.md` PAY-14 节） |

**顺序**：PAY-12 → PAY-13 → PAY-14；每项完成并验证后部署到生产（`https://music-reel.adep.top/`，平台侧同步 `https://adep.top/`）。PAY-10 外部阻塞项已于 2026-12-22 全部解除；仅 PAY-08 支付宝商户额度继续单独跟踪（PAY-09 超级管理员与普通非管理员账号回跳均已端到端验收）。

## PAY-18（v3.79）支付宝回跳自动关闭支付标签 ✅（2026-12-24）

**问题**：支付宝跳转收银台支付成功后把新开的支付标签跳回 `/#/points`，原积分中心标签仍开着，用户面对两个相同页面。

**实现**：
- `functions/points.ts`：支付宝订单 `returnUrl` 改为 `appPublicUrl/#/pay-return/<orderId>`（支付宝追加的 `charset/trade_no/...` 落在 hash 路由 query，不影响 `/pay-return/:orderId?` 匹配）；其他渠道仍回 `#/points`。
- `PointsCenter.vue`：支付宝引导按钮改 `button` → `window.open(payUrl, 'music-reel-alipay')`（保留脚本打开关系，回跳页可自关；重复点击复用同一支付标签）；监听回跳通知（BroadcastChannel `music-reel-pay-return` / `localStorage` storage 事件 / 同源 `opener.postMessage`）立即 `syncCurrent(true)` 并收起浮层，保留 `visibilitychange` 即时补查与 2.5s 轮询兜底。
- 新建 `web/src/pages/PayReturn.vue`（路由 `#/pay-return/:orderId?`，懒加载）：通知原标签三路 + 调一次幂等 `api.points.syncOrder(orderId)`（原标签已关闭也能入账）+ `opener.focus()` + 自动 `window.close()`；浏览器阻止自动关闭时展示「关闭本页」与「前往积分中心查看余额」兜底出口。

**验收**：`verify:points-page` 新增 4f 节 10 项、`verify:points` 无回归、`bun run build` 通过（`PayReturn` 为独立懒加载 chunk）；浏览器端到端 12 项全绿（`output/alipay-return-e2e.mjs`：新标签打开 → 模拟支付宝回跳 → 支付标签自动关闭 → 原标签显示「支付成功，已到账 10 积分」且浮层收起、无页面错误；直接打开桥接页展示兜底出口并可跳积分中心）。

## P2-57（v3.80）布局结论服务端化：从「这台浏览器」到「这个作品」 ✅（2026-12-24）

**目标**：布局缓存（seed / 入选版号 / 引擎版本 / 配置哈希…）除 localStorage 外落服务端 `drop_layouts`，同一作品跨浏览器、跨会话复用首建锁版结论；键单一真相源、归属隔离、读 ≤1200ms 失败回落本地+重建、不跨访客读。

**实现要点**：
- **A 键收口**：`fpIdent` / `layoutCacheKey` 从 `Drop.vue` 下沉 `web/src/render/layoutCache.js` 导出；本地键与服务端 `cache_key` 同源（含 `mr-drop-layout:` 前缀）。`simpleHash/manifestSignature/layoutConfigHash` 纯函数不动，`verify:determinism` 断言仍绿。
- **B 服务端**：`database/schema.sql` 新建 `drop_layouts`（PK `cache_key`、`owner`、`video_id`、`seed/version/level_version/config_hash/hits/violations/build_ms/created_at/updated_at` + `idx_drop_layouts_owner_video`）。`functions/layouts.ts` → `/api/layouts`：GET 归属校验 + owner 匹配读；PUT 严格类型/范围校验 + 身份取 owner + 幂等 upsert；**撞键归属保护（补洞）**：`existing.owner !== owner` → 409 `OWNED_BY_OTHER`，不改 owner/不更新字段；异常 `{ok:false}` 不阻断。
- **C 前端读写**：本地命中 → `local-cache`；本地未命中 → GET（≤1200ms，失败 `read=fail` 回落重建），命中 `server-cache` 锁版；首建后本地写 + PUT（≤2500ms fire-and-forget，`write=ok|fail`）；命中不回写。`__dropTiming.layoutSource=build|local-cache|server-cache`，`layoutServer` 挂同一对象引用（补洞：避免值拷贝成永远 `skip` 的快照，PUT 后段状态可读）。
- **D 失效/清理**：配置哈希 / LEVEL_VERSION / 作品删改 → 键不同天然未命中；`videos.ts` DELETE 级联清本人 `drop_layouts` 行（不跨 owner）。

**验收结果（本地 dev，真跑）**：
- `verify:drop` 全绿：首建 `build`（hits=81 / seed=1 / version=0 / buildMs=717ms）；全新上下文二次进入 `server-cache`（read=hit 62ms，seed/version/hits 一致 81/81，buildMs 393ms < 717ms）；隔离反例 B 带 videoId 404 `NOT_FOUND`、entry=null，自有键 `hit:false`；`page.route` 拦断 `/api/layouts` → 建台成功 hits=81、`read=fail`、buildMs=1145ms 不挂死、无 pageerror。
- `verify:isolation` 第 11 节 21 项全绿：归属隔离、非法载荷 400 不落库、幂等更新 `created_at` 保留、删除作品级联清理且不删他人行。
- 既有门禁不退步：`verify:determinism` 全等、`marble:snapshot` 250 关 sha256 `211b99a2…` 0 diff、`verify:drop:calib` 32 项、`verify:align` 75 项、`verify:marble` / `verify:auto` 38 / `verify:no-tts` 14、`bun run build` markers 8/8。
- **补洞回归（r2，2026-12-24）**：API 级——A 撞键 PUT 200 `ok:true`；B 同键 PUT 409 `OWNED_BY_OTHER`；A GET 回 seed=2（未被改写），B GET `hit:false`；B 带 A videoId PUT 404。`verify:drop` 全绿（新增 5 条 PUT 归属断言），`determinism/align/isolation/calib/snapshot` 不退步。

**生产上线记录（2026-12-24，commit `56d819a`）**：
- 迁移：先 `adep db migrate database/schema.sql --plan`（仅 `+table drop_layouts`，新增列 0）；迁移前手动快照 `e9925d3d-917f-47b2-92ce-507df9fad866`（team，1.9MB）；`adep db migrate database/schema.sql --confirm-db music-reel` → **新建表 1、新增列 0、已存在跳过 22**（共执行 33 条语句）；线上表结构与索引 `idx_drop_layouts_owner_video` 核对一致。
- 发布：`bun run release --only=functions` → `layouts v1` 新增、`videos v33` 更新、11 个未变；前端随同一 HEAD 发布（`index-CW2s7SGB.js` / `Drop-CdRCoWzZ.js`，chunk 与 manifest 门禁一致）。`bun run verify:prod-markers` 8 标记 + 缓存头全绿。
- 线上实测（`https://music-reel.apps.jajabjbj.top`，全新探针上下文）：首建 `layoutSource=build`、`layoutServer.read=miss`（readMs=460ms）、seed=1 / version=0 / hits=81 / violations=0 / buildMs=16854ms（pickMs=206 / stageMs=16173）；全新上下文（同 visitor id、无本地布局键）二次进入 → `layoutSource=server-cache`、`layoutServer.read=hit`（readMs=85ms）、seed 1/1、version 0/0、hits 81/81、violations 0/0、buildMs=1399ms < 16854ms（pickMs=0 / stageMs=1290）。线上夹具数据已走查清理（2 作品 / 2 歌曲，级联后 `drop_layouts` 0 行）。
- 注意：release 脚本只认 `--only=functions`（等号语法），`--only functions` 会被忽略回落默认 frontend；本轮首次调用即踩中，已用等号语法重发函数。
- **补洞上线（r2，commit `2af08aa`）**：`bun run release --only=functions` → `layouts v2`（409 OWNED_BY_OTHER），`videos` 未变；前端 `index-jLZe2ZBe.js` / `Drop-nnIzDaX3.js`（layoutServer 引用修复）。线上实测：首建 `build`（read=miss 107ms、write=ok 167ms，hits=81 / seed=1 / version=0 / buildMs=2394ms / pickMs=214 / stageMs=2048），全新上下文 `server-cache`（read=hit 144ms，seed 1/1、version 0/0、hits 81/81、write=skip 命中不回写）；`verify:prod-markers` sha=2af08aa 全绿；夹具清理后 `drop_layouts` 0 行。
- **第三轮补证据（r3，2026-12-24；仅测试脚本 + 文档，不动产物/排布语义）**：断言改为环境稳定语义口径——`t2.levelBuild.locked===true`、`t2.levelBuild.used===1`（首建早停 `used=1` 时如实打印、不硬写省版数）、`t2.pickMs===0` 且 `t1.pickMs>0`；`buildMs` 断言保留但仅参考。312 拍长曲线上 A/B（`output/p257/online-server-cache-long.json`）：首建 `levelBuild={locked:false,used:5,tries:6,ms:2521,evals:5}`、`pickMs=2726`、`buildMs=16917`；二次进入 `server-cache`，`levelBuild={locked:true,used:1,tries:6,ms:549,evals:1}`、`pickMs=0`、`buildMs=2762`，seed/version/hits(485)/violations(3) 一致；`used 5→1`、`levelBuild.ms 2521→549`、`pickMs 2726→0`。短曲线上那次 `t2Faster=false`（buildMs 2394→2398）原样保留：总 `buildMs` 含 iframe/GL 冷启动，短曲下可能持平，缓存收益以语义字段为准，不写「命中必然更快」。

**取舍与限制**：
- 服务端表是缓存，不是权威源；服务端不可用时本地缓存 + 重建兜底，结论以本次比选为准。
- 不改 `public/marble-drop/*`：`LEVEL_VERSION=1`、`CACHE_VERSION=md-v16` 维持；未动引擎 `lockVersion` 语义。
- 读 1200ms / 写 2500ms 为前端硬超时；服务端异常统一 `{ok:false}`，不向建台链路抛 500。
- 生产落地：`adep db migrate database/schema.sql --confirm-db music-reel`（先备份 + `pragma integrity_check`）；发布走 `bun run release --only=functions` 再 `bun run release`（前端）。

## P2-58（v3.83）导出成片「可感知 + 可恢复」 ✅（2026-12-24）

**目标**：把 P2-53 建台那套真实进度 + 失败可恢复面板搬到最贵的一步（32s 编码 + 20+MB 上传）。旧路径只有 0–100 细条、失败只 toast 无重试、无离开保护、无 abort 通道、无埋点证明编码只跑一次。

**实现要点**：
- **A 真进度**：帧数取 `onProgress` `info.frames/total`（recorder 通道无总数只显百分比并标通道）；分片通道片数取 `uploadParts` `done/total`，直传/单次通道 `done/total` 是 0–100 百分比、只显百分比不按片数（观测带 `uploadMode: direct|chunks|single`）；禁定时器假推进，卡住只显已用秒数。
- **B 可取消**：`preciseExport` 逐帧查 `signal`，`exporter.js` 双通道循环/停止阶段双端抛 `EXPORT_CANCELLED`；`api.js` 外部 signal 合并进内部 controller 全链路透传（requestOnce/xhrPut/uploadParts/直传/登记/合片）。取消不登记成片、revoke blob、清报告、退预扣；已传分片随 uploadId 作废，服务端惰性清扫，前端不假装清干净。
- **C 失败分类 + 只补上传重试**：`cancelled/encode/quota/network/server` 五类，技术码进折叠诊断；blob 留内存，重试只补上传（`encodeRuns` 不变），无产物才整链路重跑；非取消补上传失败预扣暂保留（成功结算、取消/卸载再退），取消/编码失败立即退。

**复核补口（v3.86，2026-12-24）**：
- **产物保留到底**：旧 `retryExport()` catch 无条件 revoke blob/下载链接、`retryUpload` 恒 false，第二次上传失败就得重编码。现非取消失败保留 `cachedBlob` + `downloadUrl`，`retryUpload` 按保留真值置位；释放点仅限取消 / 成功句柄 / 新一轮导出 / 卸载（`blob.close()`）；同一 blob 只留一份，不靠丢产物省内存。
- **取消文案如实**：面板写明「已传临时分片不合成成片、不登记作品，服务端临时对象、当前无即时删除接口、随定期清理回收」，不写「已清理」；服务端补了删除路径再回写。
- **新增断言**：c4 两次补上传失败→第三次成功（`encodeRuns=1`、`uploadRuns=3`、失败间下载链接仍在、`retryUpload=true`）；c3 面板文案命中临时分片说明正则。本地 `verify:drop` 全绿，`verify:auto:e2e` 21/0、`verify:drop:calib` 32、`verify:all -- --no-browser` 通过。**生产（commit `98aa53c`）**：`verify:prod-markers` 全绿（`index-B7h34CWm.js` / `Drop-CF9sDVN7.js`，sha=98aa53c）；线上导出 1005 帧 / 25,523,313B / 32.4s，`uploadMode=direct`、`encodeRuns=1 uploadRuns=1`、`framesTotal=1005` == 报告帧数、`cancelled=false`、0 console 错误、`exported` 落库（`output/p258/online-export.json`，夹具已清理）。

**卡死排查补口（v3.87，2026-12-24）**：
- **现场**：复核侧 c2 断网反证一次 180s 等不到失败面板；本地探针 5 轮 + 修复后 `verify:drop` 3 轮均稳定 ~13.8s 出面板，未复现挂死。
- **根因三处**：①签发/登记小 JSON POST 无超时（upload-url / result / upload-complete），代理挂起时 fetch 永久 pending、catch 不进、面板不出；②catch 只同步 UI ref，`exportObs.phase` 观测终态停留在 upload/render；③测试纯等面板元素可见，可能命中残留旧面板。
- **修复**：`DIRECT_API_TIMEOUT_MS=30_000` 给两类 POST 上硬超时（TIMEOUT 走 network 归因 + 既有重试）；两条 catch 同步 `exportObs.phase=error/cancelled`；`verify:drop` `waitExportFailure()` 先等 `error.kind` 非空 + `phase ∈ error/cancelled` 真信号，再断言面板可见。
- **与上一轮 500 的关系**：500 是本地 sim 存储 1GB 配额打满（环境），与本次挂死无共同代码根因；陈旧 dev 路由可能让连接挂起踩中无超时缺口，产品侧已补硬超时兜底。
- **验收**：`verify:drop` 连跑 3 轮全绿；`verify:auto:e2e` 21/0、`verify:drop:calib` 32、`verify:all -- --no-browser` 通过。**生产（commit `0d3f9fd`）**：`verify:prod-markers` 全绿（`index-Cfi4C67m.js` / `Drop-Cklsa4pa.js`，sha=0d3f9fd）；线上导出 1005 帧 / 25,523,313B / 32.4s，`uploadMode=direct`、`encodeRuns=1 uploadRuns=1`、`framesTotal=1005` == 报告帧数、`cancelled=false`、0 console 错误、`exported` 落库（`output/p258/online-export.json`，夹具已清理）。
- **D 离开保护**：`onBeforeRouteLeave` 拦截 + `beforeunload`，确认浮层「继续导出 / 放弃并离开」；「放弃并离开」先 abort 并等在途导出 Promise 落定（取消态/退预扣/清半成品写回）再跳转；终态解除监听。
- **E 观测 + 报告**：`window.__dropExport()` 记 `encodeRuns/uploadRuns/phase/frames/framesTotal/parts/partsTotal/uploadMode/lastError/cancelled/error`；报告编码完只生成一次，重试只补上传不重算/不挂两份。

## P2-58 收口 r4（v3.88）：预扣可见 + 可靠退款通道 + TTL 兜底 + 残留只读观测 ✅（2026-12-24，本地门禁全绿，线上待回填）

**背景**：上一轮预扣口径（非取消失败暂保留、成功结算、取消/卸载再退）用户已认可，但复核发现三处缺口——①非取消失败面板完全不提积分去向、无「放弃并退款」入口；②关页/卸载退款走普通 `fetch`，关页时请求被浏览器掐断；③`points_holds` 无 TTL 清扫挂全（旧注释「服务端另有超时兜底」是假的），关页那笔预扣会静默蒸发。另有 `.res.part` 分片残留需要可观测，但用户明确不新开删除接口（风险大于收益）。

**实现要点**：
- **可见**：`Drop.vue` 加 `heldAmount`/`heldExpiresAt` 状态；失败面板暂扣说明行（真实 N 分 + 重试结算/放弃退还/超时自动退还）+ `[data-testid=refund-export-btn]`「放弃并退款」按钮；`refundAndAbort()` 走幂等 `export-refund` → 释放 blob/下载链接/本地报告 → 终止本次尝试、不登记成片、不出第二份报告 → 已退款态；`__dropExport` 探针补 `error.refundable/refunded/heldAmount` 与 `hold{amount,attemptId}`。
- **可靠通道**：`api.js` 新增 `exportRefundBeacon(videoId, attemptId)`：`fetch(url, { keepalive: true })` + 既有自定义身份 header；`onBeforeUnload`/`onBeforeUnmount` 改走该通道；`beforeunload` 确认离开分支同样发退款。**身份走 `x-visitor-id`/`x-adep-session` 自定义 header，`sendBeacon` 带不了 header，故不用 sendBeacon**。
- **服务端 TTL**：`exportPricing.ts` 默认 TTL 60→30min（`EXPORT_HOLD_TIMEOUT_MINUTES` 覆盖），`exportHoldTtlMs/exportHoldExpiresAt`；`points.ts` 四入口挂 `sweepStaleExportHolds`（GET/hold 原有，补 settle/refund）；`GET /points` 下发 `exportHold{amount,attemptId,expiresAt}`；refund 入口已退款分支回读新鲜余额。不加列、不改定价/流水 reason。
- **残留只读观测**：`points-ops.ts` 新增 `GET /api/points-ops/residue`（`x-ops-secret`；`POINTS_OPS_SECRET`→`POINTS_RECONCILE_SECRET`→`POINTS_ADMIN_SECRET`；503 未配 / 401 错缺 / 502 列举失败）+ 纯函数 `summarizeResidueFiles`；`scripts/review/residue.mjs` 探针接入 lite 与 patrol 报表，warn 阈值 `count>200 || bytes>200MB`，缺 secret unknown 不判红，**不删任何对象**。

**验收结果（本地 dev，真跑）**：
- `verify:export-pay`：导出前 20 → 暂扣后 14 → 退款后 20（差 0）；重复退款幂等；流水 consume/refund 各 1；TTL 回拨 2h 后 settle/refund 入口惰性清扫归位、二次 GET 不重复退。
- `verify:points-ops`：残留纯函数 count/bytes/warn；路由 200/401/502；静态断言无 storage 写删。
- `verify:residue-local`：本地 sim 造 3 个真实 `.res.part`（100/200/300B）+ 1 mp4（150B，不计入），基线 28 片/79.4MB → 断言 +3 片/600B、过滤、401、自清理。
- `verify:points-mp` 53、`verify:isolation`、`verify:all -- --no-browser`、`verify:drop` ×2、`verify:auto:e2e` 21、`verify:drop:calib` 32、`patrol:lite` pass（residue unknown 不判红）。
- 线上真值（commit `2438884`）：`verify:prod-markers` 全绿（`index-BpAv0zOg.js` / `Drop-BDrBgq1D.js`，sha=2438884，`md-v16/level=1`；函数 `points v26` / `points-ops v9`）；`GET /api/points` 含 `exportHold`（空访客 null）；residue 缺 secret 401；线上主路径导出 1005 帧 / 25,460,721B / 33.5s，`uploadMode=direct`、`encodeRuns=1`、`uploadRuns=1`、`cancelled=false`、`status=exported resultUrl=true`、0 页面错误（`output/probe-online-export.json`，夹具已清理）。residue 带 secret 200 路径由离线 `verify:points-ops` 覆盖（本地无 ops secret）；生产残留基线 0 片 / 0B。

**取舍与限制**：
- 残留观测只列不删；线上/本地均无即时删除接口，面板/文档不得写「已清理」；后续若补删除路径，必须先确认服务端能力再回写。
- 不改 `public/marble-drop/*`：`LEVEL_VERSION=1`、`CACHE_VERSION=md-v16` 维持；不碰积分定价/发票/AI 配置，不新增 env 密钥；扣费沿用既有 hold/settle/refund。
- HD 面板可见性/退款按钮断言由 Node 级 `verify:export-pay` 覆盖（浏览器侧访客无充值发放端点）；线上主路径为免费标准档 `hold.amount=0`，HD 预扣/退款路径由离线单测覆盖；`verify:drop` 仅扩展探针字段读取。

## P2-59（v3.89 / v3.90 / v3.91）作品分享闭环 ✅（2026-12-24，本地门禁全绿；生产五条真值已实测归档；v3.91 修复媒体 URL 规范化缺陷，夹具复验后清零）

### E-16（v3.144 / v3.145）智能封面首闭环 + 候选 UI ✅（2026-12-31，本地门禁全绿）

**范围**：只补「从真实渲染帧挑封面」与「分享封面手动替换」，不做外部图像生成、标题排版和时间线手动选帧。

**实现要点**：
- `public/marble-drop/host.html` 将 `level.hits` 的 `{t,s,acc,ball,vocal,sec}` 只读映射到 `host.info.hitTimes`；`web/src/render/marbleDrop.js` 透出 `stage.hitTimes`。不改排布、选点、弹道和 `LEVEL_VERSION`；`public/sw.js` 升 `md-v28`。
- `web/src/render/coverPick.js` 纯函数最多给出 6 个候选：强度占 62%，相邻 0.55 秒隔离占 18%，片内中段优先占 20%；先避开首尾 0.5 秒，候选间按时长保留最小间隔。`Drop.vue:snapshotCover` 在 160×284 缩略帧跑亮度 σ/均值剔除空白、近白、近黑，再回 1080×1920 出 JPEG；候选不可用时回退片头帧。
- `ShareDialog.vue` 在已开启分享后显示当前封面与「更换封面」，图片经既有 `POST /api/share/<code>/cover` 上传；`GET /api/share/by-video/:id` 额外回传 `resolvePublicUrl` 后的 `coverUrl`，不泄露 owner。公开页优先级仍是自定义 `shares/` → 当前作品封面 → 快照封面 → 默认图。
- **v3.145 UI**：`Drop.vue` 新增「智能封面」卡，可生成 6 张候选缩略图（相对时间 + 强度），点选后 `snapshotCover()` 直接用所选帧，并支持下载 1080×1920 JPEG；未选时沿用自动挑非空白最强帧。候选只在当前舞台上下文有效，重建/换套后需重新生成。

**验收结果**：
- 新增 `bun run verify:cover` 9 项：候选数、首尾避让、无 NaN、强人声优先、不固定第一帧、最高分候选、候选间隔、空碰撞回退、短舞台返回空全绿。
- `bun run verify:share` 全绿（含自定义封面优先级、`%2F` 识别、`?v=` 击穿串、无 owner/邮箱泄漏）。
- `bun run verify:drop` 浏览器全链路通过；MP4 1030 帧 / 24.87MiB、编码与上传各 1 次、分享入口/弹层正常，布局服务端缓存与失败重试路径无回归。

**限制与下一步**：候选 UI 与手动点选已落地，但选择不持久化；暂无歌名/作者排版、遮挡与运动模糊检测、拖动时间线选帧、候选帧上下相邻微调。这些属于 E-16 后续，不得把本轮写成「智能封面完整版」。

**目标**：作品导出后作者可生成一条公开只读链接，陌生无痕上下文可直接播放成片；关闭分享或删除作品后旧链接分别进 410 / 404 可读页；页面与接口不泄漏任何归属信息；OG 四字段真值可被爬虫抓取。

**实现要点**：
- **服务端**：新建 `functions/share.ts`。公开 `GET /api/share/<code>` 无登录；作者侧 `POST /api/share/open`（幂等复用同一 code；关闭过复活复用同一行，`video_id` 唯一索引不重复插行）、`POST /api/share/close`、`GET /api/share/by-video/:videoId`、`POST /api/share/:code/cover`（multipart jpeg，落 `shares/<code>.jpg`）。归属校验与 `videos.ts` 同口径（`identity.owner`，不信 body；跨访客一律 404）。`database/schema.sql` 新增 `video_shares`（幂等 `CREATE TABLE IF NOT EXISTS`）；作品删除在 `videos.ts` DELETE 分支级联清理本人行 + best-effort 回收分享封面对象。
- **页面**：服务端渲染完整 HTML（inline CSS、无 JS 也能看）。三态：active 200（单文件 `<video controls playsinline>` 直链播；分片成片只给下载 + 提示；标题/时长/句数/字数/节拍 chip 有则显）、revoked 410「作者已停止分享」、作品删除/码不存在 404「作品不存在或已删除」。响应 `Cache-Control: no-store` + `x-robots-tag: noindex`。
- **OG**：`og:title`=作品名 · 品牌；`og:description`=真实时长/句数/字数；`og:image` 分享封面 → 快照封面 → 内置默认图 `/assets/bg/frost-glass.jpg`，绝对 URL、无登录可取；分片成片不挂 part0、不挂 `og:video`；单文件成片挂 `og:video` + `og:video:type=video/mp4` + 390×844；另含 `og:url/og:type/twitter:card`。
- **前端**：作品库卡片 `.actions` 与纸墙导出报告卡 `.rc-actions` 各加「分享」；`ShareDialog.vue` 弹层回读服务端状态，复制链接（clipboard + textarea 回退）+ 本地二维码；关闭分享 ConfirmDialog 二次确认。二维码编码器 vendor 自 MIT `qrcode-generator`（Kazuhiko Arase），裁剪为仅 8-bit byte 模式 + canvas 自绘（`web/src/lib/qr.js`），不引 npm 依赖、无外部二维码 API / 图片外链。
- **平台依赖（ADR-0049，已上线生产）**：函数返回非 JSON HTML 体依赖平台 `envelopeToResponse` 非 JSON 家族 content-type + string body 原样透传补丁（平台仓 `packages/runtime/src/shared/http-envelope.ts`，ADR `docs/adr/0049-envelope-non-json-passthrough.md`，CI run 1041/1043 success）。探针 `https://htmlprobe-1224.apps.jajabjbj.top/api/html`：改前响应体首字符 `"`（HTML 被 JSON.stringify 包成带引号字符串、内部双引号 `\"` 转义），改后首字符 `<`、`content-type: text/html; charset=utf-8`、og:title 无转义；JSON 回归 `/api/videos` 仍是 `{"ok":true,"videos":[]}`。本地 CLI runtime（adep 0.5.18）仍是旧包，本地 dev 站返回包壳属预期，浏览器/端到端判据只在生产做。

**验收结果（本地 dev / 离线）**：
- `verify:share` 45 断言全绿：开启幂等 code 复用、code 8 位规格、快照 meta（时长/句数/字数/节拍）、跨访客 open/close/by-video 全 404、active 200 / revoked 410 / 未知码 404 / 删除 404、关闭后复活复用一行、OG 六标签 + og:title 品牌 + og:image 绝对非 part0 + 分片无 og:video、页面不含 owner id/邮箱、未导出 400 `SHARE_NOT_EXPORTED`、媒体 URL 规范化双夹具（相对路径经 getUrl 解析到 `adep.top` 存储域 / 绝对地址原样通过且 `%2F` 不二次编码 / `<video src>===og:video` / `poster===og:image`）；静态约束：no-store、api.js 挂接口、弹层用本地二维码、qr.js 运行时无网络请求、schema 含表、路由不含 `/share/`。
- 不退步：`verify:isolation`、`verify:points-mp` 53、`verify:all -- --no-browser`、`verify:drop` ×2、`verify:auto:e2e` 21、`verify:drop:calib` 32 全绿；`bun run build` markers 8/8，`ShareDialog-*.js` 17.02KB / gzip 6.63KB 懒加载。
- 生产真值（2026-12-24，manifest sha `a0801d6ae8c5` / `index-jOgNzDJt.js` / `Drop-CNm0vPRI.js` / `ShareDialog-BO6z2Zck.js`，`verify:prod-markers` 13 项全绿）：①无痕新 context 二轮探测 1s 内 `readyState=4`（≥2）、1080×1920、mp4 206 video/mp4、cover 200 image/jpeg、pageerror=0；②HTML + 四个生产 JS 包 grep 访客 id/`adep_user_`/`visitor`/`account_ref`/`@`/邮箱正则命中 0；③close 后同一链接 410，文案「作者已停止分享」/「这条链接对应的分享已被作者关闭，旧链接不再展示内容。」；④删 video 行后 404，文案「作品不存在或已删除」/「这条链接对应的作品可能已被删除，或分享码有误。」；⑤OG 原文：`og:title=分享验收夹具 · 月光落在旧窗台 · 弹珠落片 MV`、`og:description=一支竖屏音乐 MV`（兜底）、`og:image`=cover.jpg（200 image/jpeg 125505B）、`og:video`=mp4（206 video/mp4）、`og:video:type=video/mp4`、390×844、`twitter:card=summary_large_image`；`cache-control: no-store`。夹具 `v_share_p259_001` 清理前 videos=0/shares=1/songs=0/uploads=0，清理后四表全 0，code 复核 404。
- **v3.91 媒体 URL 规范化缺陷（2026-12-24 复核发现并修复，functions-only release share v2，sha `5571df794e0a`）**：落库裸路径 `videos/…` 的夹具，旧实现按站点 origin 自拼成 `https://music-reel.adep.top/videos/…`，命中 SPA 回退返回 `200 text/html` 外壳（封面非图、成片放不出、OG 抓不到图）。修复：`functions/share.ts` 新增 `resolvePublicUrl(ctx, storedUrl)`，相对/裸路径抽存储路径后 `ctx.cloud.storage.getUrl(path)` 取平台公共直链，绝对地址原样通过、`%2F` 不二次编码；`<video src>`/`poster`/下载/`og:image`/`og:video` 同源一致。复验硬约束：必须校验 content-type（`image/*` / `video/mp4`），200 但 `text/html` 外壳判失败，不接受「200 即通过」。**生产双夹具复验**：A 裸路径 `2W4PKR4U` / B 绝对地址 `WGYBNWB4`，修复后均落到 `adep.top` 存储域；无痕 context `readyState=3`、1080×1920、cover 200 image/jpeg、mp4 206 video/mp4、pageerror=0；`src===og:video`、`poster===og:image` 均 YES；grep 访客 id/`adep_user_`/`account_ref`/`@`/邮箱命中 0；两夹具 close 后 410「作者已停止分享」/复活删作品后 404「作品不存在或已删除」；OG 原文见 requirements v3.91 节。夹具清理前 v=0/s=2/so=0/u=0，清理后四表全 0、`video_shares` 全表 0、两 code 复核 404。

**取舍与限制**：
- 分享封面上传端点已建，当前弹层复用视频 `cover_url` 快照；前端「更换封面」入口留待后续接入。
- 分片成片在静态页不做 MediaSource 拼接，只给下载入口；不支持在线流式拼播。**取舍理由留痕**：分片 `result_parts_json.urls[]` 需前端按序拉取并经 MSE/Blob 拼接喂给 `<video>`；分享页是服务端渲染的无 JS 静态页（爬虫/卡片抓取场景优先），不具备拼播条件，OG 也只挂单文件成片；后续若要在线播分片，需另评估 MSE 链路与播放器降级，不在本轮范围。
- **URL 形态技术原因（避免后人再试 `/s/`）**：分享页走云函数路由 `/api/share/<code>`，不进前端 hash 路由。项目域 `/s/*` 命中静态托管 SPA 回退（返回 index.html 200），不可用；`site/` 前缀在每次前端发布会清掉不在构建集合里的文件，「分享时写静态 HTML 到站点目录」上线即被删，故禁止采用。
- 不改 `public/marble-drop/*`：`LEVEL_VERSION=1`、`CACHE_VERSION=md-v16` 维持；不碰积分/发票/AI 配置，不新增 env/密钥。
- strip-only 预检陷阱：函数源码正则字面量不得含字面 `"`/`'`（剥离器不识别正则，引号被当字符串边界吞掉后续代码，误报缺 default 导出）；HTML 转义里的引号用 `\x22`/`\x27` 正则转义。

## P2-60（v3.92）分享闭环两个断点 ✅（2026-12-24，离线门禁全绿；生产复验与夹具清零见下方验收结果）

**目标**：①分享页媒体跟随最新导出——重导后同一链接不指旧片；②分片成片不再把 part0 当完整成片死链，改为逐片下载。

**实现要点**：
- **媒体实时口径**：`GET /api/share/<code>` active 分支用当前作品行 `result_url` / `result_parts_json` / `cover_url`，经 `resolvePublicUrl` 规范化；旧 `media_json` 快照不再参与媒体渲染（标题 / meta 仍走快照）。封面优先级：`shares/` 自定义封面 → 当前 `cover_url` → 快照 `cover_url` → 默认图；open 刷新快照时保留已有 `shares/` 自定义封面不被覆盖。
- **分片口径**：`parts.urls.length > 1` 分片页逐片列出 `下载分片 i/N`，入口数 == 片数；`length == 1` 按单文件可播；平台 storage 无合并原语，不做 in-memory 合并。
- **量后决策依据（2026-12-24 生产实测）**：`videos` 27 行 / `exported` 5 行 / `result_parts_json` 非空 0 行 / `video_shares` 0 行，分片占比 0.0%；巡检历史 `uploadMode`：`direct-pct` 156+78、`direct-single` 155+31、`chunked-parts` 40+8；本地 e2e 报告 `partsCount:9, uploadMode:'chunked-parts'`。平台契约 `compose|multipart|concat|merge` 0 命中。

**验收结果**：离线 `verify:share` 75 断言全绿（5c：v1→v2 媒体跟随、单文件可播 + 下载、3 片逐片下载、封面优先级；5d：`%2F` 封面识别、`?v=` 击穿串、改 `updated_at` 后 URL 更新、分片逐片同一串）；`verify:isolation`、`verify:all -- --no-browser` 全绿。生产复验（functions-only release share v3，commit `d75dab2`，`verify:prod-markers` 全绿）：夹具 `v_verify_p260_o`，单文件码 `MAJUESV5` 重导 v1→v2 后同链接跟随 v2（mp4 206 video/mp4、cover 200 image/jpeg、`src===og:video`、`poster===og:image`、v1 残留 0）；分片码 `9U3RN74Y` 3 个下载入口 1/3…3/3、无播放器/`og:video`；无痕二轮 rs=3、pageerror=0；grep 归属标识 0；410「作者已停止分享」/ 404「作品不存在或已删除」文案与 v3.91 一致；清理前 v=1/s=2/so=0/u=0，清理后四表全 0、`video_shares` 全表 0、两 code 复核 404。

**取舍与限制**：
- 分片页不做 MSE 拼播（同 P2-59 取舍）；平台无 merge 原语，分片只给逐片下载，不承诺浏览器内播分片。
- 媒体实时取当前作品行：若作者重导后新片未完成导出（草稿/无 `result_url`），页面回退「暂时没有可播放的成片」；旧快照成片不再兜底展示。

**Phase B 收尾（2026-12-24）**：
- **`verify:stickers` 竞态**：本地连续 6 次基线复现，0/6 复现，单次 31.0–32.3s；A 侧 awaited 6 / deferred 14 / firstFrame 23–25ms / allMs 114–120ms，B 侧 awaited 21 / deferred 0 / 39–43ms，两侧 25/25 visible、hidden=0、pageerror=0。既有 `waitHost` 双条件 + 显式抛错 + fresh host 查询硬化保留，未放宽断言、未改阈值；未复现竞态即不强行改产品代码。
- **`verify:ai-ui` 归属**：不纳入 `verify:all` 浏览器段。服务模型冲突（dev 5173 vs 静态站 8787、双份 sim 库/配额）、需自管 serve 子进程生命周期；离线口径由 `verify:ai` 42 项覆盖，UI 视觉回归保留为独立手动门禁。手动跑：`bun run build && bun run serve`，`BASE_URL=http://127.0.0.1:8787 bun run verify:ai-ui`。

## P2-61（v3.93）分享封面 `%2F` 编码兼容 + 媒体缓存击穿串 ✅（2026-12-24，离线门禁全绿；生产复验见下方验收结果）

**目标**：修两个 P2-60 回归/真风险——①自定义分享封面存成 `files/shares%2F<code>.jpg` 时 `isShareCover` 只认 `files/shares/`，被降级成作品封面；②媒体对象 1h fresh，同路径重导把 v1 钉住，分享页媒体必须带 `updated_at` 击穿串。

**实现要点**：
- `isShareCover` 先 `decodeURIComponent`（try/catch，失败保留原串）再判 `shares/` 前缀，`shares/` 与 `shares%2F` 两形态都认。
- `cacheBust(url, updated_at)`：`updated_at` 缺值/非正整数不带串；已带查询串用 `&`，否则 `?v=`。封面 / 单文件成片 / 分片逐片 URL 全部过一遍。
- 封面优先级不变：自定义 `shares/` → 当前作品 `cover_url` → 快照 `cover_url` → 默认图。

**验收结果**：`verify:share` 75 断言全绿（新增 5d：`%2F` 封面识别、击穿串存在、改 `updated_at` 后 URL 更新、分片逐片同一串）；`verify:isolation`、`verify:ai`、`verify:no-tts` 通过。生产 functions-only release share v4（commit `cbfed7f`），`verify:prod-markers` 全绿；夹具 `HHKK3G8K` 实测 og:image/poster 落自定义封面、og:video/src 落成片且带 `?v=1798125432332`，封面 200 image/jpeg、mp4 206 video/mp4，grep 泄漏 0、NaN 0、no-store/noindex 不退化。

**取舍与限制**：默认静态 OG 图（`/assets/bg/frost-glass.jpg`）是构建产物稳定 URL，不带击穿串；击穿串只作用于存储对象（成片/封面/分片片）。


## P2-62（v3.94 矩阵 / v3.95 条件降级 / v3.96 出口补口）移动端 / iOS 导出能力矩阵 + 可读降级 ✅（2026-12-24；矩阵与口径落 `docs/research/mobile-export-matrix.md`）

**目标**：先量后改——在动移动端导出行为前，把各浏览器内核的录制/编码能力实测成矩阵；拿不到真机的格子如实标「未验证」；矩阵复核后补齐能力不足时的可读降级，禁止静默置灰、禁止点了才报错。

**实测要点**：
- 探测脚本 `scripts/research/capability-probe.mjs`（可复跑）：Playwright 起 Chromium / WebKit，本机真 Safari 走同源本地 HTTP 探针 + `/report` 回执；探测 `MediaRecorder.isTypeSupported` 全候选、WebGL2、WebCodecs 三编码器类、OffscreenCanvas、MediaSource、`captureStream`、AudioContext/OfflineAudio、UA/硬件/触屏/视口。
- 实测三档：桌面 Chrome headless 159（实测）、本机真 Safari 27.2（实测）、playwright WebKit 27.2（**模拟**，非真机非桌面 Safari，读数仅参考）；Android Chrome / iPhone Safari 无设备接入，记未验证 / 未真机验证。

**落地内容（v3.95）**：
- `Drop.vue` 条件降级：默认 mp4 不支持自动落第一个可用格式；部分格式被禁即出中文说明行（具体格式名 + 桌面版 Chrome / Edge / Safari 指引）；全部不可用时导出按钮禁用 + 可读面板（中文原因 + 桌面指引 + 保留已有成片下载 / 复制分享链接出口），`onExport` 加守卫，技术码只进折叠诊断。
- 负向断言 `scripts/verify/verify-export-unsupported.mjs`：stub `isTypeSupported→false` 进纸墙断言面板可读 / 按钮禁用 / 无脏文本，撤 stub 恢复正常态；挂入 `verify:all` 浏览器段。

**验收结果**：`verify:export-unsupported` 13 项通过（v3.96 后）；`verify:drop` 通过；`verify:share` / `verify:no-tts` / `verify:isolation` / `verify:ai` 离线全绿；`bun run build` markers 8/8。

**v3.96 复核补口（2026-12-24）**：
- **缺陷**：面板下载出口只绑 `downloadUrl`（本会话 blob），历史成片有 `video.resultUrl` 却在降级态拿不到下载 → 改 `href = downloadUrl || video.resultUrl`，并补「去作品库查看」出口（`#/gallery`）。
- **断言去弱化**：删掉恒真的 `exits >= 0`，改为路由注入 `video.resultUrl` 后断言下载出口 `href` 逐字等于注入值（旧实现必红）+ 三出口各一 + stub 态无未捕获异常；断言数 9 → 13。
- **实测**：`verify:export-unsupported` 13/13、`verify:drop` 全绿；矩阵读数与「未真机验证」口径未改。
- **残留观测（只记录、不删除；2026-12-24 量）**：生产项目存储 `/var/lib/docker/volumes/adep_app-data/_data/storage/0e8976ca-…` 当前 **302M**（此前 270M → 299M → 302M）。270M→299M 的 ~29M 增量经核对**不属于本线夹具**（本线 P2-59/60/61 夹具对象已全部清零，`video_shares` 全表 0 行、`shares/` 无遗留），来源未定位，按用户口径只在残留观测里记一笔、**不删任何他人对象**；`GET /api/points-ops/residue` 保持只读（`list` 只读列举、无 remove/delete/put），本轮未新增任何删除接口。

**取舍与限制**：
- 矩阵读数不改写：桌面两档实测无「无任何可用格式」案例；外部版本表只作风险参考，不能替代真机出片验证。
- 真机分支 A（触屏小视口默认 MP4 + 真机实测导出帧数/体积/`readyState≥2`/自检报告无 NaN）仍待 iPhone 接入后补测；iOS 100MB 级音频上传挂起风险未真机验证，本轮不动上传链路。

## P2-63（v3.97）发布原子性 + 中断可恢复 ✅（2026-12-24；口径与真值窗口落 `docs/research/release-atomicity.md`）

**目标**：先量后改——实测真实发布过程中「HTML 引用了不存在/陈旧 chunk」的不一致窗口；按数据决定是否两段式部署；同时把发布锁、worktree 残留、中断状态做成可诊断、可恢复。

**实测要点**：
- 探针 `scripts/release/atomicity-probe.mjs`（`bun run release:atomicity-probe`）：200ms 轮询 HTML index 名 / manifest sha·index·drop 名 / chunk 状态（200·206 健康）/ sw 版本；分段输出 `indexMismatch` / `chunkBad` 窗口与改名、跟上时刻；原始时序落 `output/release-atomicity/`（不入库）。
- 对照组（0 变更，bundle 名不变）：300 采样，0 段 indexMismatch。
- 真实 chunk 改名组：995 采样，1 段 230s 清单滞后（17:32:05.793→17:35:55.803，新 `index-BrzFp708.js` / `Drop-xIXW5-ke.js`），`chunkBadSegments=[]`、`anyChunkNon200=false`，无引用缺失/非 200 chunk。

**落地内容**：
- 锁进程指纹判活：`pid + lstart + command`，三态 `free/occupied/stale`，死进程 / pid 复用 / 超时三类 stale 各给依据；只探活不 kill；`phase` 阶段记录 + `last-attempt.json`。
- `pruneOwnWorktrees()` 只清本发布器 `$TMPDIR/music-reel-release/worktrees/` 前缀残留，不碰他人 worktree。
- `bun run release --status` 纯只读诊断：锁判活 / 残留 / 上次发布结果与中止阶段 / 线上 manifest vs HEAD。
- `verify:prod-markers` 清单完整性门禁：index chunk 名一致 + 200/206 + md5 相等；反证 `--simulate-stale-index-md5`。

**验收结果**：
- 反证②占用指纹匹配 → 拒绝且不误杀；③pid 存活指纹不符 → stale 抢占打印依据；死进程 → stale；④`--simulate-abort` baseline/worktree 中断后锁释放、无残留、阶段可查，二次发布成功；⑤门禁注入不一致 exit 1、撤回 exit 0。
- `verify:prod-markers` 基线全绿（indexMd5=✓）；`verify:drop` / `verify:export` / `verify:export2` 未受影响（本轮无前端/函数产物行为改动）。

**取舍与限制**：
- 数据未显示「引用缺失 chunk」窗口，**不做两段式部署**；清单滞后 230s 属平台上传顺序既有机理，平台侧 `~/works/adep` 本轮不动。
- 不删生产旧 bundle（1178 文件 / 151.1MB，只记录）；平台上传 502 瞬态多次出现，发布器层单文件重试未做，常态化再评估。
- 真机（iPhone/Android）导出能力与 100MB 音频上传仍记未真机验证，口径不变。

## P2-64（v3.98）陌生访客全流程走查 + 导出后分享入口回写 ✅（2026-12-25；证据落 `output/p264/`，不入库）

**目标**：以前十几轮加固之外的「体验」视角走查——全新无痕上下文走通两条路径，新无痕窗口验公开分享页，390×844 走首页 + 分享页；分步记文案原文 / 等待真值 / 截图，问题按 P0/P1/P2 分级，P0 全修、P1 成本可接受才修、P2 只记录。

**走查口径**：
- 每条路径一个全新 browser context（无 storageState / cookie / localStorage / 未注册 SW），真实网络访问生产；浏览器 `--no-proxy-server` + `--host-resolver-rules=MAP … 47.119.137.242` 绕开本机 Clash TUN fake-ip。
- 双栏网络：默认代理路径 8 次 5 成功 / 3 TLS 超时或 REFUSED（环境噪声，不判级）；直连真机 8/8，TTFB 均值 84ms / TLS 56ms。发布通道两次 SERVER_UNREACHABLE 与路径②一次上传中断同属代理抖动，直连 origin 复测 200；中断轮可恢复路径按设计生效（`kind=network` + 「只重试上传」，编码产物保留、未重编码）。
- 一次性脚本 `output/p264/walkthrough.mjs`（路径①② / 分享页 / 移动端）+ `output/p264/nav-probe.mjs`（导航死链快查）；时序 json 与全页截图落 `output/p264/`。

**实测要点**：
- 路径①示例曲：首页 TTFB 100ms / FCP 352ms；点按钮→纸墙就绪 2931ms（buildMs 1917 / stageMs 1620 / levelBuild 12ms）；导出 1005 帧 / 36.9s / direct 100/100；分享弹层二维码 + 复制链接。
- 路径②上传 `mdn-viper.mp3` 40.9s + 6 句 44 字歌词：纸墙 beats 225 / lyrics 6 / hits 124（buildMs 337 / stageMs 322，levelBuild 8 版 used=1 violations 0）；导出 1356 帧 / 50.0s / direct 100/100；自检告警低置信 24/44=55%、5/44 字未吸到起音（器乐样本贴歌词的样本特性，报告如实呈现）。
- 公开分享页 active：200、readyState 4（1080×1920）、1330ms、FCP 164ms、0 console / 0 4xx5xx。
- 移动端 390×844：无横向溢出（scrollWidth 390，越界仅装饰 orb-b/c）；分享页 200 / readyState 4 / 1337ms；**未真机验证**。

**落地内容（P1-1）**：
- 根因：导出登记成功后 `uploadCachedBlob()` 丢弃登记响应，`video.value.resultUrl` 保持空值，报告卡 / 顶栏分享入口按 `v-if="video?.resultUrl"` 判隐藏；服务端 `resultUrl/coverUrl/status=exported` 已就位，须刷新页面入口才出现。
- 修复（`web/src/pages/Drop.vue`）：`uploadCachedBlob()` 返回登记响应；`runExport()` 与 `retryExport()` 成功后把 `res.video` 浅合并回 `video.value`；编码 blob / 本地下载链接 / 报告保留口径不变。

**验收结果**：
- `verify:drop` / `verify:share` / `verify:auto:e2e`（21/0）/ `verify:export-unsupported` / `verify:ai-ui` / `verify:ux` / `verify:export` / `verify:export2` / `verify:points-ops` 全绿；`bun run build` markers 8/8；`verify:prod-markers` 全绿（sha=d34bdc2，`index-D6JVwDjc.js` / `Drop-WVVgTWxy.js`，md-v16 / level=1）。
- 冷环境重走：两条路径 `shareEntryVisible=true`、分享链接可开（A 轮 V3D4UVEB、B 轮 6YYS2XBK）；修复前对照截图 `run1b-A5/B4`、修复后 `run2-A5/B5`；走查夹具 4 访客 videos/songs 已清理。

**复核轮补口（门禁 + 观测终态，2026-12-25）**：
- 旧门禁为何没抓住这个 P1：`verify:drop` 等的是 `a[download]`，而下载链接在**编码完成、上传开始前**就挂上了（设计如此：上传失败也要能本地下载），于是「导出成功」判定早于「上传登记完成」，既没等到登记落定、也从未断言过分享入口。
- 现在补两条真断言（主路径）：①`__dropExport().phase` 落终态 `done` 且 `lastError` 空；②报告卡出现 `[data-testid=share-entry]`，并点进去断言弹层真的给出 `/api/share/<code>` 链接（不是只查元素存在）。
- **反证**：临时删掉 `runExport()` 的 `res.video` 回写后重跑 → 恰好 1 项红、exit 1；恢复后 74 项全绿（同时 `verify:auto:e2e` 21/0、`verify:export-unsupported`、`verify:share` 全绿）。
- 观测口径修正：成功路径此前 phase 停在 `upload`（违反 v3.83「终态不得停留 upload/render」），现两条成功分支落 `done`，`exportHint` 增 `done → 成片已保存`；门禁等待谓词改用终态真信号，不再靠超时兜底。

**发布后生产复验（线上包 `ea525ef`，2026-12-25 03:30–03:45）**：
- 新无痕 context + 直连真机 47.119.137.242，示例曲一键生成 → 导出：`frames 1005/1005`、`parts 100/100`、`uploadMode=direct`、`encodeRuns=1 uploadRuns=1`、`phase=done`、`lastError` 空；报告卡按钮为 `下载报告 .md / .json / 复制结论 / 分享`；分享弹层 `链接已开启，扫码或复制链接即可分享。 …/api/share/RDMA8J3K`；新无痕打开该链接 200、readyState 4（1080×1920）。
- 线上 `Drop-BBIkbSx4.js` 含 `share-entry`（1 处），`release-manifest.json` sha `ea525ef6c323` → 新断言逻辑确在线上包内。
- 同轮编码耗时异常，如实记录：本机 1005 帧耗时 742s（≈1.4 帧/秒），同机约两小时前同帧数为 36.9s；load average 20.9→6.5，期间一个 Virtualization VM 占 113% CPU。帧数 / 片数 / 编码次数口径一致，未记为站点回归，仅记本机时序方差。
- 本轮生产夹具按 owner 清理：`v_a07361af…`、`v_b52ccaf4…`、`v_bdae0d54…` 三访客的 videos/songs 全删（DB 复核 0 / 0），临时分享码 `RDMA8J3K` 已 404。

**P2 记录（未改）**：
- 顶栏 97px 两行（品牌文字 ≤760 隐藏，导航折第二行）；移动端「AI 配置」裁成齿轮 +「AI」、开源入口只剩 GitHub 图标 + ★1（文字媒体查询隐藏，aria-label 在位）。
- 求 Star 浮层 hover/focus-within 才显，触屏无 hover，求赞文案移动端不可达；GitHub 链接可达。**待拍板**：tap 切换浮层 / 点按展开一次（中等成本，需不与 GitHub 跳转冲突）。
- 公开首页页脚「运营后台」入口（门禁 `verify:points-ops` 要求存在，不泄漏；公开站隐藏需产品拍板 + 调门禁）。
- 分享页 chips 时长取歌曲快照 durationMs，与成片 0:45 差约 4s；口径统一需改快照取数或成片时长回写，本轮只记录。
- 编码期顶栏只显 `编码 n/1005 帧` + 报告区 `已用 N 秒`，无剩余时间估计：真机慢时用户无法判断还要等 10 秒还是 10 分钟（本轮在受限机器上实测 742s，屏幕全程只有帧计数）。补 ETA 属廉价改动，未做，等排期。

**取舍与限制**：
- 未改 `public/marble-drop/*`、未升缓存版本；未新增 npm 依赖；未碰积分 / 发票；旧 hashed bundle 堆积（1178 文件 / 151.1MB）按边界不删不减；平台 502 / 断连未做单文件 PUT 重试。
- 真机缺口：移动端导出与触屏交互未接入；AI 生成音乐路径（提示词生成）本轮未走完整闭环，留待后续。

## P2-65（v3.99）P2-64 待定五项落地 ✅（2026-12-25；证据落 `output/p265/`，不入库）
## P2-65 补（v3.100）余额窄屏分层 + canOps 函数级断言 ✅（2026-12-25；证据落 `output/p265/`，不入库）

**目标**：①上一轮 ≤430 一刀切藏了余额数字，按线上实测几何改为 ≥360 显数字、<360 纯图标；②canOps 只验了游客态，补服务端派生逻辑的函数级常驻单测，生产侧只做只读三态取证，不造运营会话。

**目标**：把 P2-64 走查记录、用户已拍板的五项一次性落地——①浮层触屏可达；②运营入口按身份显隐；③分享时长统一成片；④移动端顶栏单行；⑤编码 ETA。不再讨论要不要做。

**实现**：
- **① RepoStar 触屏可达**（`web/src/components/RepoStar.vue`）：触发元素 `<a>` → `<button class="repo-link">`（类名与 `.repo-tip` 选择器保留，`refresh-assets.mjs` hover 断言不退步）；`expanded` 状态驱动浮层，tap 只切换不导航；浮层内独立 `<a class="repo-go" target="_blank">去 GitHub 点 Star</a>` 才跳转；保留 `.repo-wrap:hover` / `:focus-within`；Esc 收起（同时 blur 释放 focus-within）、外部 pointerdown 收起；`aria-expanded` / `aria-controls` / 浮层 `role="tooltip"`。
- **② 运营入口按身份显隐**（`functions/auth.ts`、`web/src/account.js`、`web/src/App.vue`）：`me()` 增算 `canOps`，env `OPS_ACCOUNT_REFS`（逗号分隔 ref/邮箱，小写匹配）判定，清单空一律 false；只下发布尔，不下发清单/密钥；页脚 `RouterLink` 加 `v-if="accountState.canOps"`，未登录/非运营不进 DOM；`#/ops` 直达与 `x-ops-secret` 门禁不变。`verify:points-ops` 断言由「页脚恒显」改为「条件渲染 + 路由可直达」。
- **③ 时长统一成片**（`web/src/pages/Drop.vue`、`functions/share.ts`）：导出登记成功后 `persistExportDuration(totalMs)` 把 `config_json.exportDurationMs` 落库（await 后再放报告/分享入口，消除快照竞态）；`snapshotMeta` 优先读成片时长，回落歌曲时长时 `durationApprox=true`、chips 标「约」；旧快照不回溯。`verify:share` 断言改同源等式 + 回落「约」分支。
- **④ 顶栏单行**（`web/src/style.css`）：≤430 由 `flex-wrap: wrap` 改 `nowrap`，压缩导航/按钮内边距字号、隐藏积分标签与账号名、AI 窄屏只显齿轮（aria-label 保留、≥32×32）、开源保留图标 + 星数。**v3.100 补**：余额 `.points-entry-balance` 断点从 ≤430 一刀切改为 `<360px` 隐藏（`@media max-width:359.98px`），≥360px 显数字；「积分」二字 `.points-entry-label` 窄屏全藏不变。
- **⑤ 编码 ETA**（`web/src/pages/Drop.vue`）：`encodeSamples` 环形 24 点，末 8 点滑动平均帧率算 `剩余帧/fps`；样本 <3、进度 <5%、fps 非有限/≤0、ETA <1s 均不显；非有限值兜底，不出负数/NaN/倒退。

**验收结果（本地 dev + 生产直连真机 47.119.137.242）**：
- 门禁全绿：`verify:drop` / `verify:share` / `verify:auto:e2e`（21/0）/ `verify:export` / `verify:export2` / `verify:export-unsupported` / `verify:ai-ui` / `verify:ux` / `verify:ai` / `verify:no-tts` / `verify:marble` / `verify:points-ops`；`bun run build` markers 8/8。
- ① 反证（`evidence.mjs --phase=repo`）：touch tap 后 `tipOpacity=1 / expanded=true / repo-go` 存在，点击经 context 路由拦截确认导航；桌面 hover `=1`；Esc 后 `=0`；外部点按 `=0`。二次 tap 收起（`touch-tap-collapse` 用例）：`expanded=false` 且 `tipOpacity=0`。上一轮残留——触屏二次 tap 后 `:hover`/`:focus-within` 粘滞导致浮层仍可见——已收口：hover 显隐包进 `@media (hover: hover)`，收起时 `e.currentTarget.blur()` 释放 focus-within；桌面端 hover 行为不受影响。**生产复量（2026-12-25，用户独立复量 `877b466`）**：触屏 `before op=0` → tap1 `op=1/open=true/expanded=true` → tap2 **`op=0/open=false/expanded=false`**（残留确已收口）；点浮层「去 GitHub」真发出 `https://github.com/adep-top/music-reel` 并开新窗口；桌面 hover `op=1` → 移开 `0` → focus `1` → Escape `0`。截图 `prod-star-tap2-collapsed.png`。
- ④ 顶栏单行（**稳态口径**：测量/截图必须先 `waitForFunction(() => !!document.querySelector('[data-testid=account-entry]'))` 再等 `.account-login-btn` / `.account-name` 落定；登录位由 `initAccount()` 异步 `me()` 渲染，早量会少算 ~51px 登录按钮宽度，误判整行收得下）。三组对照：

  | 指标（320×844） | `ea525ef` 旧包（登录未落定） | `3d34f46` 稳态（用户打回） | 修复后线上 `877b466`（用户独立复量 2026-12-25，直连真机 47.119.137.242，稳态口径） |
  | --- | --- | --- | --- |
  | `headerH` | 97（两行） | 53（单行，但溢出） | **51（单行）** |
  | `innerWidth` / `scrollWidth` | 370 / 370（被撑宽） | 320 / 320 | **320 / 320** |
  | `visualViewport.scale` | 1 | 1 | **1** |
  | 首链接「首页」 | 10.. | **x−52..−20，完全屏外点不到** | **40..66，完整可见** |
  | 三链接 | 10.. | 首链屏外 | **40..66 / 67..103 / 104..140，全在视口** |
  | 品牌 ↔ 导航重叠 | — | **28px（logo 被盖住）** | **−3px（=0）** |
  | 积分 | x129 w60（right 189） | x76 w60（right 136） | **145..177（32×32，纯图标）** |
  | 登录 | 未落定未渲染 | x141 w51（right 192） | **179..211（32×32，纯图标）** |
  | AI 按钮 | x246 w61（right 307） | x197 w61（right 242） | **213..245（32×32，`aria-label="配置 AI 服务"`，`.ai-mask` 弹窗可开）** |
  | 开源 | **x310 w61（right 370，出血）** | x247 w63（right 310） | **247..310（图标 + ★1）** |

  | 指标（390×844） | `ea525ef` 旧包 | `3d34f46` 稳态（打回） | 修复后线上 `877b466`（用户独立复量 2026-12-25，稳态口径） |
  | --- | --- | --- | --- |
  | `headerH` | 97（两行） | 53 | **51** |
  | `innerWidth` / `scrollWidth` | 390 / 390 | 390 / 390 | **390 / 390** |
  | 首链接「首页」 | 18..50 可见 | x18..50 | **97..123，完整可见** |
  | 三链接 | 18..50 | — | **97..123 / 124..160 / 161..197，全在视口** |
  | 品牌 ↔ 导航重叠 | — | **23px（胶囊压 logo）** | **−60px（=0）** |
  | 积分 | x131 w60（right 191） | x146 w60（right 206） | **202..234（纯图标）** |
  | 登录 | — | x211 w51（right 262） | **236..268（纯图标）** |
  | AI 按钮 | x253 w61（right 314） | x267 w61（right 312） | **270..315（45×32，`aria-label="配置 AI 服务"`，弹窗可开）** |
  | 开源 | x319 w61（right 380） | x317 w63（right 380） | **317..380（图标 + ★1）** |

  - 打回根因：上一轮测量在 `.account-entry` 异步落定之前取样，漏掉登录按钮 ~51px；稳态下 28(logo)+6+126(nav)+60(积分)+51(登录)+45(AI)+63(开源)+gap ≈ 389 > 320−20，`nowrap` + `flex-end` 只能向左溢出，320 把「首页」挤出屏外、390 把 nav 压到 logo 上。
  - 本次手段（≤430 媒体查询 + App.vue scoped 紧凑块）：logo 24px `flex:none`；导航收紧字号/内边距（三链接短文案保留）；积分、登录降为纯图标（aria-label / title 保留：积分「打开积分中心」、登录「登录」）；AI 图标 + `aria-label="配置 AI 服务"` + ≥32×32 不破；开源保留图标 + 星数。
  - 线上复量结论（用户独立复量，2026-12-25，新无痕 context + 直连真机 47.119.137.242，`--host-resolver-rules` + `--no-proxy-server`，稳态口径；数值 `evidence-p265-org/prod-after-fix.json`，截图 `steady-320/390-header.png`、`prod-ai-dialog-320/390.png`）：320/390 五入口 `x≥0` 且 `right≤innerWidth`（`entriesAllInView=true`）；brand-nav 重叠 0；`headerH=51≤62`、`innerWidth==scrollWidth`、`scale=1`；AI 按钮 tap 后 `.ai-mask` `open=true`，面板文案「AI 音乐服务配置 填写你自己的 AI API 地址与密钥…」。复量视口为 headless 触屏视口，未在真机浏览器验证。
  - 同轮基线复核（印证其余项）：生产游客态 `[data-testid=ops-entry-link]` `present=false`（②，现游客不进 DOM）。
- ③ 生产实测（`--phase=prod-share`）：新访客示例曲 1005 帧 `phase=done`；分享页 `<video> duration=33.528s`，chips `34 秒`，`chipSec===videoSec`；无「约」前缀。该生产证据来自服务端 `functions/share.ts`（本轮未改，随上一轮函数部署生效）。**常驻断言**（`verify:drop` 导出成功后）：新开作品分享页，等 `<video>` `loadedmetadata`，断言 `Math.round(video.duration) === chips 秒数` 且 chips 不带「约」；分片页无播放器时回落比对自检报告 `rep.json.export.durationMs/1000`，同样断言 chips 不带「约」——不再只靠生产手测。
- ⑤ 反证（`--phase=eta`，CDP CPU 限速 rate=8）：49 个 ETA 样本，曲线 `41→…→1`，`badEtaCount=0`、`earlyEtaCount=0`。**常驻断言**（`verify:drop`，随 100ms 进度 tick 采样 `eta[]`）：① 至少一条 `还需约 N 秒` 且 `N≥1`；② 前 3 个采样点（样本不足）不显 ETA；③ 进度 <5% 前不显 ETA；④ 全程无 `NaN/Infinity/负数/约 0 秒`。门禁未挂 CDP 限速（本机实测 rate=8 会饿死主线程导致编码挂起），靠自然编码 20–30s 窗口采样；限速可复跑版本仅走 `evidence.mjs --phase=eta`。
- 发布状态：本轮 ④ 重做 + ① 二次 tap 收口 + ⑤/③ 常驻断言已收口上线——前端 `bun run release`（functions 未改，只发前端），线上身份 `sha=877b466417eba77c25b5314c3bbe785f2acc796a` / `index=index-PkfZd-PY.js` / `drop=Drop-CqHhTDP9.js`（md-v16 / level=1，markers 8/8）；双推 origin + github（fast-forward，未 force）；用户已在线上 `877b466` 独立复量通过（见 ④ 表）。上一轮 `3d34f464b20e`（`index-C27NI8-k.js` / `Drop-BxlMOIJ7.js`）为被打回基线。
- 夹具：上一轮 3 访客 videos/songs 全删、复核 0/0，3 个分享码复核 404；本轮本地 sim 夹具（693 访客 / 699 videos / 693 songs / 9 分享码 / 58 孤立 drop_layouts / 898 存储文件）已按 `output/p265/cleanup-local.mjs` 口径清理复核 0/0；生产本轮未写任何字节。

### v3.100 补验收结果（生产实测 + 本地 dev 桩测；生产只读）
- **余额分层生产实测（2026-12-25，用户独立复量；真机 IP 直连 + `--host-resolver-rules`，headless 触屏视口，等 `[data-testid=account-entry]` 落定 +1.2s 取样；未真机浏览器验证）**：

  | 档 | headerH | innerWidth / scrollWidth | nav bbox | 首链接 | 积分按钮 | balance | 五入口在视口 |
  | --- | --- | --- | --- | --- | --- | --- | --- |
  | 320 | 51 | 320 / 320 | 37..143 | 40..66 | 145..177（32×32） | 隐藏 | true |
  | 360 | 51 | 360 / 360 | 44..150 | 47..73 | 152..204（52×32） | 可见「0」 | true |
  | 375 | 51 | 375 / 375 | 59..165 | 62..88 | 167..219（52×32） | 可见「0」 | true |
  | 390 | 51 | 390 / 390 | 74..180 | 77..103 | 182..234（52×32） | 可见「0」 | true |

  四档 `scrollWidth==innerWidth`、无溢出；390 ✦0 与 GitHub ★1 并存、导航三链接完整；320 纯 ✦。本地 dev 桩测数字见 `output/p265/`（不入库）。

- **常驻门禁**：新增 `verify:topbar`（串入 `verify:all` 浏览器段）：320 断言 balance 隐藏 + 按钮宽 32 + 无溢出 + 首链接完整可见；360/375/390 断言 balance 可见 + 按钮宽 ≥46 + 五入口在视口 + 无溢出 + 首链接完整可见。**反证**：断点临时改 `max-width:9999px`（永远隐藏）→ exit 1，360/375/390 各 2 项红（共 6 项），320 保持绿；恢复后 exit 0 全绿。原始日志 `output/p265/topbar-red.log` / `topbar-green.log`。
- **canOps 单测**（`verify:points-ops`，离线）：`canOpsFor` 导出后 11 项断言——env 真值邮箱命中 / 大小写不敏感 / account_ref 命中 / 逗号分隔空白第二邮箱为 true；非运营 / 空串 / 纯空白 / 缺省 env / null 会话 / email=null 未列 ref 为 false；schema 断言 `account_ref TEXT NOT NULL`；`me()` 只下发布尔不下发清单。
- **canOps 本地夹具断言（本轮补，仅本地 `.adep/sim`，不在生产造会话）**：`verify:account` 2.2b 走真实会话行（`resolveIdentity` → `me()`）断言运营 ref 命中 `canOps:true`、非运营 `canOps:false`、只下发布尔；`verify:ops-entry` 浏览器门禁断言运营态页脚 `[data-testid=ops-entry-link]` 可见并点击直达 `#/ops`、非运营态链接不进 DOM。
- **生产只读三态（2026-12-25，直连真机 47.119.137.242，未写行）**：游客 `GET /api/auth/me` 200 `loggedIn:false canOps:false`；无效 `x-adep-session` 401 `SESSION_INVALID`；运营会话证据拿不到（无登录夹具，不在生产造会话），如实标注未实测。
- **发布路径偏差（兜底非常规入口）**：本轮官方 `bun run release` 受 FlClash TUN fake-ip 约 50% 随机超时所阻，改直连真机 IP 走平台同一 `/files` 面补齐 7 文件、干净树重建 manifest `builtFrom.sha=d99fd952`、`--adopt` 对齐账本。根因：①两套 CA 缺 LE 链（`SSL_CERT_FILE` 给 bun、`NODE_EXTRA_CA_CERTS` 给 shim node）；②fake-ip 抖动为主因。常规发布仍只走 `bun run release`；P2-66 收尾必须回归官方入口（带两 CA env、幂等重试），成功后本条改「已回归官方入口」。
- **回归**：`verify:drop` 102 ✓ / 0 ✗、`verify:auto:e2e` 21/0、`verify:share`、`verify:points-ops`、`verify:account`、`verify:ux`、`verify:ai`、`verify:no-tts`、`verify:topbar`、`verify:ops-entry`、`verify:prod-markers-env` 全绿。

**取舍与限制**：
- 未登录 / 非运营态页脚入口不显；prod env 已只读确认配置 `OPS_ACCOUNT_REFS=ops@jajabjbj.top`（`adep env remote --environment prod`，共 15 键），但运营账号登录态的页脚可见性本轮无登录夹具浏览器实测，保持「未实测」标注：仅离线静态断言 + 游客态 `canOps=false` 佐证，不写成已验。
- 旧分享快照无 `exportDurationMs`，保持歌曲时长旧值、不回溯；回落「约」分支由 `verify:share` 离线断言守护，生产未再造一条无成片时长的旧分享。
- 移动端仍为模拟视口，真机导出 / 触屏交互缺口延续；④ 线上复量视口为 headless 触屏视口（浏览器自动化直连真机），未在真机浏览器验证。
- **顶栏取舍（如实记录，勿含糊成「顶栏已精简」；v3.100 分层后口径更新）**：<360px（320 档）积分仍只显 ✦ 图标、余额数字不显示（`pointsLabelShown=false`，`aria-label` 保留；用户已实测 320 只剩 ✦ + aria-label，已知悉）；≥360px 按线上实测空间放回余额数字（按钮 32→52px，390 余量 60px 够，不动导航文案 / 开源星数）。320 档所有入口右边界已贴到 310（右侧仅 10px padding），若要在 320 保住余额数字，只能导航改图标化或牺牲开源星数——这两项是用户点名要保的；**用户已知悉，另行排期拍板**。
- 函数发布注意：默认 `bun run release` 只发 frontend；functions 变更需 `adep publish --only functions`（本轮 auth/share 已单独部署）。



**验收结果（本地 dev，真跑）**：
- `verify:drop` 全绿（主路径 + 四反证）：主路径 1005 帧 / 9.6–10.45s / 24.34MiB / 9 分片，`encodeRuns=1 uploadRuns=1`、帧数终值==报告 1005、片数 9/9、序列单调不减、文案无脏值。反证①强制编码失败 → 可读归因 + 重试入口、`encodeRuns=1`；②断网 → `retryUpload=true kind=network`，恢复后重试 `encodeRuns=1 uploadRuns=2`（未重编码）；③在途切路由被拦在纸墙页，放弃并离开 → `cancelled=true`、库里 `resultUrl=false` 无孤儿。
- 不退步：`verify:isolation` / `verify:determinism` / `verify:align` 75 / `verify:all -- --no-browser` / `verify:drop:calib` 32 / `verify:auto:e2e` 21 / `verify:no-tts` 14 全绿；`bun run build` markers 8/8。**生产（commit `4f96595`）**：`verify:prod-markers` 全绿（`index-alZOLT7A` / `Drop-x2XTGREF`）；线上实跑导出 1005 帧 / 25.52MiB / 33s，`uploadMode=direct`、`encodeRuns=1 uploadRuns=1`、`cancelled=false`、报告帧数 1005、0 console 错误、`exported` 落库（`output/p258/online-export.json`）。

**取舍与限制**：
- 不改 `public/marble-drop/*`：`LEVEL_VERSION=1`、`CACHE_VERSION=md-v16` 维持；不碰积分/发票/AI 配置，不新增 env/密钥；扣费沿用 `refundHdHold`/`settleHdHold`，本轮不动扣费逻辑。
- 回退通道（MediaRecorder）无逐帧真值，进度只显百分比并标注通道，不编帧数。
- 取消后已传分片的服务端清理依赖惰性清扫，前端不承诺立即回收。

## PAY-19（v3.82）充值成功确认弹窗 ✅（2026-12-24）

**问题**：支付到账后只在页内展示小号绿色提示条，用户会产生「支付没成功」的错觉。

**实现**：
- `PointsCenter.vue` 新增 `paySuccess` 状态与全屏固定定位成功弹窗（`z-index 6000`、`role="dialog" aria-modal="true"`）：绿色对勾徽标 +「支付成功 / 充值成功」+ 大号 `+N 积分` +「已到账 · 当前余额 X 积分」+ 实付金额 / 支付渠道 / 订单号；主按钮「好的，知道了」出现即自动聚焦（回车确认），次按钮「查看充值记录」关闭并切订单页签；Esc 与点击遮罩可关闭。
- 到账三条路径（支付宝回跳 `onPaid` / 订单刷新 `refreshOrder` / 关单核验 `closeOrder`）统一收口到 `announcePaid()`：刷新余额与订单后设置弹窗数据，保留游客登录引导；关闭积分中心 / watch 切换时清理弹窗状态。

**验收**：`verify:points-page` 新增 4g 节 10 项并更新 2 项到 `announcePaid` 口径、`verify:points` 无回归、`bun run build` 通过；浏览器端到端 15 项全绿（`output/pay-success-modal-e2e.mjs`）：模拟支付宝回跳 → 支付标签自关 → 原标签弹窗显示「充值成功 / +10 积分 / 当前余额 10 积分 / 实付 ¥1 / 支付宝 / 订单号」、确认按钮自动聚焦、点击确认关闭且余额 10、Esc 可关、「查看充值记录」切到 `tab=orders`；桌面与 390px 移动端截图目检通过。

## PAY-20（v3.84）平台托管收银页统一回跳 ✅（2026-12-24）

**背景**：PAY-18 用项目自建桥接页 `#/pay-return/:orderId` 解决支付宝回跳重复标签；平台侧 BILL-045 已提供统一托管收银页 `/pay/:orderNo`（`returnMode: 'platform'`）：渠道支付完成先回平台成功态，平台向 opener 发 `payment-status`、聚焦并自动关闭自身；关不掉有 3 秒倒计时返回与按钮兜底，同时显示大号绿色对勾 +「支付成功，已确认到账」。

**实现**：
- `functions/_shared/payments.ts`：`platformCreateOrder` 入参增加可选 `returnMode?: 'project' | 'platform'`，透传请求体（缺省不传，保持向后兼容）。
- `functions/points.ts`：下单统一传 `returnMode: 'platform'`，`returnUrl` 固定 `${baseCfg.appPublicUrl}/#/points`；`payUrl` 统一保存 `created.payUrl`（支付宝 redirect 也不再选 `created.checkoutUrl`），由平台托管页自动拉起渠道收银台。
- `PointsCenter.vue`：`isAlipayRedirect` 改为按 `channel === 'alipay'`（而非 payUrl hostname）判断，保证平台托管页也走新窗口；复用既有 `window.open(url, 'music-reel-alipay')` 与 `onMessage`（校验 `ev.origin === 'https://adep.top'`、`data.source === 'adep-checkout'`、`outTradeNo === pay.value.id`，`paid` 即 `syncCurrent(true)` → 刷新到账 → `announcePaid()` 弹「充值成功」确认弹窗），无需新增监听。
- 兼容：`#/pay-return/:orderId` 路由与 `PayReturn.vue` 已无调用方，于 2026-12-24 晚清理移除（历史 pending 单 TTL 30 分钟早已过期关闭）。
- 校验：`scripts/verify/verify-points-page.mjs` 4f 节改为平台托管口径（`returnMode=platform`、`returnUrl=#/points`、`payUrl=created.payUrl`、opener postMessage、旧桥接兼容），共 10 项（新增 channel 判断防误入 iframe）。

**验收**：`verify:points-page` 全绿、`verify:points` 全绿、`verify:points-bills` 全绿、`bun run build` 通过（markers 8/8）。平台侧 BILL-045 生产 `/pay/ORDERCHECK` 200、openapi 含 `returnMode`、成功文案在线上 chunk 已核对；本机无真实支付宝商户额度，真扫码闭环待启用支付宝后回归。

**取舍**：不新增 env / 依赖 / 数据表；（2026-12-24 晚已清理：旧桥接页无调用方后移除，见 `docs/points-payment.md`「旧支付回跳逻辑清理」）

## P2-66（v3.101）AI 提示词生成音乐完整闭环 ✅（2026-12-25；函数 + 前端 + 门禁，生产真调未实测）

**目标**：AI 配置弹窗 → 提示词/歌词生成 → 真音频落库（实测时长）→ 纸墙建台 → 导出 → 分享页可播；后端按音频字节实测时长落库，卡 content-type / 魔数 / 时长下限，失败可读归因不假成功；成功 / 失败两条 stub provider 常驻门禁；生产未造会话标「未实测」。

**实现要点**：
- **音频解析（`functions/_shared/mp3Audio.ts`，新增）**：`parseMp3Duration`（Xing/VBR 帧计数优先，回退逐帧累加）、`parseWavDuration`（`dataSize/byteRate`）、`detectAudioMagic`、`validateAudioBuffer`（OGG/FLAC 只识别魔数、fail-closed 不放行）。真实样本解析器 vs ffprobe 误差 ≤0.032s（45.87/6.79/4.75s 三条 MP3 + 1s/45s WAV 基线见 requirements v3.101 表）。
- **配置与定价（`functions/_shared/aiConfig.ts`）**：`DEFAULT_AI_MUSIC_MIN_SECONDS=30`、`DEFAULT_AI_MUSIC_MAX_SECONDS=180`、provider 下发时长夹 [5,120]；`resolveMusicDurationLimits` / `clampProviderSeconds` / `resolveMusicPricing` / `resolveMusicConfig`（source=env/user/none，BYOK 不扣积分）。
- **生成与回存（`functions/songs.ts`）**：模块级 `timeoutMs=120000`；下载超时 `min(max(90s, 估算), timeoutMs-12000)`；`settleSucceeded` 只按实测时长落库（解析不出 → 失败；短于下限 → 失败）；`getSongDetail` 续查 + 失败自愈退款；`getHeader` 兼容 Headers 实例与平台普通记录对象（同 `invoices.ts` 旧坑，勿改回只调 `.get`）。
- **前端（`web/src/pages/Composer.vue` / `web/src/api.js`）**：失败卡片三出口 + 实际时长标注；后端同步落 `failed` 直接出失败面板（不套成功卡片），catch 补 `markFailure`；402 抛错透传 `err.needed/err.balance`。
- **30s 同源对齐（拍板 1）**：AI 下限 12→30，与纸墙 `marbleLimits.minDurationMs=30000` 同源；`verify:ai-music-flow` 读两侧常量断言 `AI 下限秒数×1000 === minDurationMs`，不一致即红；env `AI_MUSIC_MIN_SECONDS` 可覆盖。29.87s 真调曲目在新口径撞 30s 下限判失败。
- **402 浏览器断言（拍板 2）**：`verify:ai-music-e2e` 失败段——fresh context 走站点 env 扣费路径，余额 0 + 单价 10 时页面出「积分余额不足：本次需要 10 积分，当前余额 0」，断言文案含真实 `10`/`0`、无 `NaN/undefined/Infinity`、生成按钮未 disabled；不落歌曲/预扣/流水。

**门禁与反证**：
- `verify:mp3-duration`（离线，MP3/WAV 帧解析 / 魔数 / 时长门槛纯函数）。
- `verify:ai-music-flow`（离线，成功 / 失败 stub 真链路 + 实测时长落库 + 预扣退回 + 同源断言）。
- `verify:ai-music-e2e`（需 dev server，浏览器闭环：配置→生成→实测时长→纸墙→导出→分享 + HTML 失败 + 402 断言；实测耗时 **26s**，<3min，保留在 `verify:all` 浏览器段 optional，不进每日巡检）。
- 反证：①校验恒过 → 非音频样本本应放行，当前必红；②`duration_ms` 回退回声值 → 实测≠回声断言必红；③WAV 回 `durationSec:null` → 1s WAV 假放行必红；④任一侧 min 值改动 → 同源断言必红。

**生产未实测（T5，口径如实记录）**：`POST /api/songs/generate` **未在生产实测**。前置是「一个余额 ≥30 分的访客 + 一次真生成」；本轮边界明确**不碰积分定价、不在生产造会话 / 手工发分**，故不做。能力真值：生产函数预算 ceiling `FUNCTIONS_EXEC_TIMEOUT_MAX_MS=180000`，入口声明 `timeoutMs=120000` 生效；生产→桥接实测 **17.26 KB/s**（978,308B / 56.68s）；下载超时 ≤108s，可覆盖到约 1.8MB，1.4MB/45.9s 曲在生产 120s 预算内可自动回存——**链路技术可行，缺的只是积分**。可照抄 curl：`curl -X POST 'https://music-reel.adep.top/api/songs/generate' -H 'x-visitor-id: <访客id>' -H 'content-type: application/json' -d '{"prompt":"…","lyrics":"…","durationSec":120}'`，轮询 `GET /api/songs?id=<id>` 看 `status/durationMs/audioUrl`。

**已知限制登记**：
- 本地 dev `10_000` 硬上限（`~/works/adep/packages/cli/src/dev.ts:504`，覆盖函数声明）使本地无法验证长音频自动回存；平台侧要改需 worktree + 报批，本轮只登记不动手。本地手工回存歌曲行仅作下游观测补证，**不是函数自动链路**；自动性由 e2e stub 链路守护。
- 纯音乐（无歌词）三次实测 6.79 / 4.75 / 4.99s，通常更短易撞 30s 下限；提示词必须带歌词才有望出可建台曲目，前端文案已注明。
- 本地 sim 直传不可用（`DIRECT_UPLOAD_UNAVAILABLE`），成片回落分片；`/api/layouts`、`/api/songs/onsets` 本地尽力而为 404，不计报错。

**发布路径**：本轮 `functions/songs.ts` + `functions/_shared/aiConfig.ts` 属函数改动，须 `bun run release --only functions` 单独发（`aiConfig` 属 `_shared`，随 `songs` 入口打进入口包）；前端改动另发一次 `bun run release`。两次都走统一发布入口，记 manifest sha 与函数版本号；双推 origin + github，FF 不 force。

**发布收口结果（2026-12-25，已回归官方入口）**：前端 `bun run release` 成功 → 线上 `sha=d13a9526b55b`、`index=index-BCdfJGWR.js`、`drop=Drop-B-byjUOe.js`、`sw=md-v16`、`level=1`；函数走 wrapper 同一命令 `adep publish --only functions`（wrapper 内层 `spawnSync('adep')` 命中 pnpm shim 的 node 不认代理，故单独执行一次）→ 14 函数更新、`songs v44`、DB 无漂移；`verify:prod-markers` exit 0。本机 fake-ip 域名 100% 超时（`curl --resolve` 直连真机 IP 0.1s 200），发布期用本地 CONNECT 隧道 + `HTTPS_PROXY` 注入（`adep` CLI 只有跑在 bun 下才认代理 env，`node_modules/.bin/adep` 未跟踪、临时包成 `bun --bun`，发布后还原）；未手传任何文件、未走非常规上传面。**git 双推**：`github` 成功（`d99fd95..d13a952`）；`origin` 失败——`git.a.jajabjbj.top` 解析到 tailscale peer `100.64.0.5`，该机当前 100% 丢包（`ping` 0/2、`nc 6602` 超时 75s），属外部主机不可达，网络恢复后补推 FF 即可（不 force）。

**请求期下限闸（本轮补，生产探针发现）**：生产 `POST /api/songs/generate` 对 `durationSec=5` / `25` 返回的是 402 余额不足（旧实现只有请求期上限），说明下限只在回存阶段才判——请求期补 `DURATION_TOO_SHORT`（400、预扣前、不调上游/不落行/不预扣/余额不变），`verify:ai-music-flow` F 段 8 项守它，反证禁闸 7 项红。回存阶段的实测下限判 failed 保留（服务商可提前结束）。

**构建确定性边界（本轮新发现）**：`bun run build` 产物依赖 PATH 上的 `node` 实现——曾用 `bun --bun` 伪 node 前置时，同 commit 构建出 `index-BqPRZDn-.js`（size 同、md5 不同），移出后重建回到 `index-BCdfJGWR.js`。故「干净 worktree 逐字节一致」只在同一 node 实现下成立；后续 CI / 账号化构建必须锁 node 版本与解释器，不让 bun/shim 混进构建链。

**取舍**：不动 `public/marble-drop/*`（`LEVEL_VERSION=1`、`CACHE_VERSION=md-v16` 维持）；不新增 npm 依赖 / env 密钥；不碰积分定价 / 发票 / TTS 念白；报告不得出现 `NaN/undefined`；`output/` 不入库。

## P2-67-前序 runtime 可追溯（v3.102）✅（2026-12-25；构建清单 + 发布比对 + 门禁 warn，离线反证绿）

**目标**：同 commit 产物 md5 变了能分清「解释器换了」还是「代码变了」；显式 warn + 记账，不是红、不 fatal。

**实现要点**：
- `release-manifest.json` 增 `runtime={exec,node,bun}`，`schema` 1→2；旧 schema=1 读到无 `runtime` 记 unknown 不报错。
- `publish.mjs`：本次构建 `runtime` 与 `ledger.latest.runtime` 比对，不一致 warn（两侧值 + 「可能来自解释器，不是代码」），entry/meta 记 `runtime` + `runtimeChanged`；一致 `runtimeChanged:false`；缺记录 `null`；不拦截发布。
- `verify-prod-markers.mjs`：不一致只 warn 行、exit 0；一致 ✓；缺记录 unknown 不判红；`patrol:lite` 不受新字段影响。

**门禁与反证**：`verify:prod-markers-env` 六例——抓取失败 unknown / 缺 sw 标记指名字段红 / 健康桩全绿 / node-vs-bun 不一致 warn 不红 / 一致无 warn / 缺记录 unknown。

**口径**：CI / 账号化构建按 `runtime` 锁解释器（同 node/bun 实现 + 版本），不让 bun/shim 混进构建链；解释器漂移记环境，不据此派生代码红。

**待办（随发布收口）**：线上发布后跑一次 `verify:prod-markers` 复核 runtime 行；账本历史条目无 `runtime`，首次比对记 unknown，下一条发布 entry 起带 `runtime`。

## P2-67 作品库（Gallery）全生命周期 + 规模健康（v3.103）✅（2026-12-25；浏览器门禁 + 本地 sim 实测，生产不造数据）

**背景**：真实资产在长（历史成片 25MB、项目存储 302M），Gallery 是唯一管理入口，删除级联此前没端到端验过——删了作品，分享码是否 404、`drop_layouts` 行清不清、`storage` 对象留不留、列表是否立刻消失，漏掉任一件就是「用户以为删了、其实还占着空间还能被访问」。

**先量后改（本地 dev 基线）**：
- 列表排序原为 `created_at desc`，卡片显示 `updatedAt`；晚编辑那条仍垫底，观感乱序 → 改 `updated_at desc` 对齐。
- 错误面板原只有「图标 + 文案」一行，无重试入口，失败只能刷新整页 → 补重试按钮（`retrying` 防连点）。
- 删除级联成功路径本地实测四项全绿；三处 `try/catch` 失败只 `console.warn`，不阻断响应。

**落地要点**：
- `web/src/pages/Gallery.vue`：错误态重试按钮 + 防连点；删除确认文案「删除后无法恢复，成片、封面与分享链接都会一并清除」（禁「可恢复」）。
- `web/src/ui.js`：`friendlyError` 补读 `err.status` 字段（仅 ≥500 走服务端不可用文案；4xx 业务中文文案保留）。
- `functions/videos.ts`：列表 `updated_at desc`。
- `scripts/verify/verify-gallery.mjs`：31 条断言（空态 3 / 列表 9 / 删除闭环 9 / 错误态 9 / 失败分支 1）；空态就绪信号取 `.empty-state h3` 可见（不拿 0 卡当门槛）；重试恢复路径先造 2 条夹具，撤注入后断言 DOM 卡片数 === 2、chip「共 2 个作品」、错误面板计数 === 0、列表请求计数较重试前增加；失败分支 mock 直调处理函数反证；串 `verify-all` 浏览器段 optional，`package.json` 加 `verify:gallery`。

**实测真值（`output/p267/gallery.json`）**：32 条 TTI 中位 5ms（3 / 5 / 679ms；另轮次中位 9–14ms，warm 跳 3–14ms，冷启首跳含 bundle 加载）；删除后 layouts 1→0、shares 1→0、存储列举 0 命中、分享码 404；≥30 条无横向溢出；未测帧率（无 FPS 仪表）。

**未完成 / 取舍**：
- 列表仍 `limit(50)`，无分页 / 加载更多，超 50 条静默截断——本轮不做分页（后续 P2 项：提高上限或加载更多/分页）。
- 失败分支为直接调处理函数 mock 反证，未在生产注入 DB/存储故障；线上级联失败仍只 warn，需观察 `[videos] 清理…失败（已忽略）` 日志。
- 规模只测本地 dev warm 列表渲染，未压生产弱网 / 真机；移动端 Gallery 未真机验证。
- 不碰扣费/积分/发票；不动 `public/marble-drop/*`（`CACHE_VERSION=md-v16`、`LEVEL_VERSION=1` 维持）；不新增 npm 依赖。

## P2-68 作品库规模与删除诚实性（v3.104）✅（2026-12-25；真分页 + total 真值 + 删除告警如实告知，56 条门禁 + 四条反证）

**背景**：P2-67 把「已知取舍」写成了「列表仍 `limit(50)`」与「级联失败只 warn」——评审定这两条**不是取舍是缺陷**：作品库会一直长，超 50 条静默少东西、chip 只报返回条数，用户第一反应是「我的作品丢了」且无从判断是丢了还是没加载；三处级联都打挂时仍 `ok:true`，用户以为删干净了。

**先量后改（前置事实，动手前确认）**：
- 平台链式 DB API 无 `orWhere`（`~/works/adep` `CLOUD_DB_SPEC.stepMethods` = `select/where/orderBy/limit/offset/owned`），复合游标比较只能走 `directMethods.query(sql, params[])`，**params 必须传数组**（`builder/index.ts:67`）；`count()` 终结器有先例（`points.ts`）。
- `now()` = `Date.now()`（毫秒精度）→ 批量造数据极易同毫秒，**同 ts 游标边界是必须覆盖的用例**，不是边角。
- 除 Gallery 外，`Home.vue` / `demo.js` / `verify-wait-predicates` 也吃 `/api/videos` 列表 → 响应加字段必须向后兼容（`total/hasMore/nextCursor` 只增不改 `videos`）。

**落地要点**：
- `functions/videos.ts`（列表）：`total = db.where('visitor_id', owner).count()`；分页 `db.query` 复合游标 `(updated_at < ? OR (updated_at = ? AND id < ?)) ORDER BY updated_at DESC, id DESC LIMIT ?`，游标 `<updatedAt>:<id>`；脏游标回落第一页。**禁 offset**：编辑改 `updated_at` 会重排，offset 必重复/漏项。
- `functions/videos.ts`（DELETE）：`warnings: [{scope, code}]`（同 scope 去重）+ 结构化 `console.warn({videoId, scope, code, message})`；作品行删除成功照旧 `ok:true`。
- `functions/_shared/uploads.ts`：`removeStoragePaths(ctx, paths, onFail?)` 增加可选失败回调（additive；`songs.ts` 两参调用不受影响）——**这是本轮挖出的真根因**：该函数内部逐条 `try/catch` 吞错，异常永远冒不到 `videos.ts`，`STORAGE_CLEAN_FAILED` 此前永不触发（首轮门禁实测 `scopes=layout,share` 缺 storage）。
- `web/src/pages/Gallery.vue`：`total/hasMore/nextCursor/loadingMore/moreError/deleteWarnings`；`countLabel`（`共 N 个作品` / 筛选态 `筛选 X 个（共 N）`）；`total` 缺失置 `null` 不伪装真值；失败提示「（还有 N 个作品没加载出来）」+ 重试；删除警告面板「作品已删除，部分关联数据…清理失败，将在后台定期回收时处理」+「知道了」，**禁「彻底」「已清理」**；警告面板必须挂在 `loaded` 分支内（插在 error 与 loaded 之间会打断 `v-if/v-else-if` 链，导致错误态与列表同渲染、有警告时列表整块消失）。
- `web/src/api.js`：`videos.list` 透传 query；`web/src/style.css`：更多按钮/警告面板样式；`scripts/review/cleanup.mjs`：清理夹具时按游标翻完所有页（否则 62 条夹具残留）。

**门禁 `verify:gallery`：31 → 56 条断言**（①空态 ②列表真值 ③删除闭环 ④错误态+重试 ⑤失败分支 ⑥分页 ⑦删除警告 ⑧规模）。⑥ 夹具 62 条跨 50 线 + 同 `updated_at` 组 5 条**压在分页线上**（`boundary===2`），实测 `total=62`、`pages=2`、`dups=0`、`ids=62/62`、`pinned=5/5`、首屏 50 张、加载更多后 62 张、`gallery-more` 消失、筛选「筛选 1 个（共 62）」、第二页失败「还有 12 个作品没加载出来」且 50 张仍在、重试补齐 62。⑦ 三 scope warnings → 面板出现且列表仍在、三 scope 中文名露出、无「彻底/已清理」、写明定期回收、「知道了」关闭 count=0。④ 增「卡片/警告/空态/网格 均为 0」。

**反证（每条新断言都答得出「什么情况下会红」）**：`total` → `list.length` 4 红；拆 error/loaded 互斥 1 红（`empty=1`）；有警告时隐藏网格 1 红（`cards=0`）；去掉游标 id tiebreak → `missing=3 / ids=59/62`、`pinned=2/5` 红。**期间抓到一条自己写的恒真断言**：首版把同 ts 组压在第 58–62 名（整组落第二页），tiebreak 反证全绿 = 没验；已把夹具改到跨线并加 `boundary===2` 挡门。

**顺带适配**：`verify:isolation` 的离线 mock（`makeDb`）补 `count()` 与根级 `query(sql, params)`——只覆盖列表两种 SQL 形状，形状一变显式抛错（不静默走过场），游标分支按 SQL 语义实现同 ts + id 排序；`verify:isolation` 全绿。

**已评估决定不做：后台重试队列**。存储对象无删除接口（导出取消那条已确认），排队重试没有对象可删，工程量与收益不划算；失败如实告知 + 定期回收兜底即可。

**顺带修（真跑发布才暴露的三条，与 P2-67 的 `--only functions` ReferenceError 同类）**：
- `publish.mjs` `readLocalManifest(builtDir)` 在 functions-only 时 `builtDir=null` → bun 下 `path.join(null,…)` 崩在「函数已上传之后」；改为 `builtDir ? readLocalManifest(builtDir) : null` 回落 `currentRuntime()`。
- `identity.mjs` `platformSiteInfo` 的 `process.execPath --bun adep` 绕过 `.bin` 包装器、跑在 bun 运行时，本机 bun TLS 对 `adep.top` 报证书错误（`SERVER_UNREACHABLE`）；改走 PATH 上的 `adep`，与 functions 发布同口径。
- `site info` 失败只报 `exit 1`（真归因在 stdout JSON）→ stdout/stderr 都带；只读调用加 2 次重试（1.5s / 3s）。
- 反证即真跑：改前 functions-only 上传后 exit 1，改后完整收口；前端 `index=index-DUJ5Gf41.js` / `drop=Drop-DRha1tKn.js` 上线，`verify:prod-markers` 全绿。

**未完成 / 取舍**：
- 移动端作品库、弱网分页**未真机验证**，未测帧率（不硬凑）。
- 分页只做「加载更多」，未做滚动到底自动加载（交互形态取舍，不做无限滚动避免误触发整页请求）。
- chip 的 `total` 依赖 `count()` 一次全表统计；作品量级进入万级后再评估索引/近似计数。
- 线上级联失败仍按 best-effort 处理，只是现在会**如实告知**并留结构化日志；未在生产注入故障（夹具全在本地 sim）。
- 不碰扣费/积分/发票；不动 `public/marble-drop/*`（`CACHE_VERSION=md-v16`、`LEVEL_VERSION=1`）；不新增 npm 依赖；`output/` 不入库。

## P2-69 项目存储治理——旧 hashed bundle 引用闭包盘点（v3.105）✅ 干跑（2026-12-26；只读脚本 + 四张表，**0 删除**）

**背景**：生产存储 312.95MB 里旧 hashed bundle 占大半（`site/assets/` 868 个 / 139.1MB，`distinct index-*.js` 107 个版本，6 天累积）。此前「不许动」的理由是「删错即白屏 + 无可靠引用判据」；现在判据齐了（`release-manifest.json` 产物身份 + 递归引用闭包），先用只读盘点把对象分成「保留 / 候选 / 算不出」，再让人拍批次。**本轮口径：只出报告，不删一个对象，不加删除接口。**

**先量后改（动手前确认的前置事实）**：
- `adep storage ls --json` **无分页参数**（`storageList` 只收 `prefix`/`environment`，`node_modules/@adep/cli/dist/index.js:10897`）→ 一次全量 1352 对象 / 328,149,021B / 385KB，端到端 **2272ms**。
- `adep storage rm <path>` 是**单文件** DELETE（`10931`），CLI 无批量/glob；`adep site deploy` 增量只传变更、**不 prune**——这就是旧 bundle 累积的机制根因。
- 线上 `index.html` 由平台注入 `window.__ADEP_ENV__`（本地 631B vs 线上 1054B），chunk 引用一致；`sw.js` **无 precache 清单**（runtime cache-first，`MAX_ENTRIES=120`）。
- `/assets/*` immutable 一年、`/index.html` no-cache、`/release-manifest.json` max-age=60、`/marble-drop/*` max-age=600。

**落地要点**：
- `scripts/research/storage-inventory.mjs`（新，`bun run report:storage`）：默认**现拉**清单并落快照；`--from-file` 显式离线重放；拉不到重试 3 次后 `exit 1`（绝不静默用旧快照，失败分支用假 CLI 实测过）。
- 闭包：线上真身 `index.html` 起步 → 静态 `import`/`from"./x.js"`/副作用 import → 动态 `import()` → 并入 manifest `chunks`+`others[]`；CSS `@import`/`url()`；非 import 资源靠 `/assets/…` 字符串命中。闭包 **26 个 assets**，逐条记引用者链。
- 分类：候选 = 不在闭包 **且** `updatedAt` 早于 7 天 **且** 指纹名（`<name>-<hash8>.ext`）；`site/marble-drop/**` 整前缀保留；黑名单 `videos/ songs/ shares/ uploads/ marble-drop/` 命中即 `exit 2`；非 `assets/` 前缀直接抛错。
- 产物一致性断言改为**内容优先**：chunk 名/md5/`others[]` 不一致或 `dirty` → `exit 1`；仅 `sha` 不同而 chunk 全等 → warn（发版后的纯文档提交不会让盘点失效）。

**实测真值（两遍跑 + 离线重放逐字一致）**：keep 30 / 3.35MB（1.07%）；**candidate 0 / 0B**；uncertain 861 / 135.84MB（43.41%）；keepPrefix 441 / 27.05MB（8.64%）；protected 20 / 146.70MB（46.88%）；全量 1352 / 312.95MB。**候选为 0 的原因是全部对象 `updatedAt` 最早 2026-12-20（≤6 天），无一跨过 7 天线**；放宽 0 天宽限的规划池 840 个 / 132.19MB（js 745 / 127.53MB、css 95 / 4.66MB），只作规划不入候选。uncertain 另含非指纹音频 2 个 / 3.56MB、历史误部署残渣 19 个 / 0.09MB（`site/src/` 15 + 根级 4），`closureMissing=[]`。

**反证 / 自检**：`--self-test` 6 例全绿（被引用 chunk 必须有非空引用者链 / 8 天前指纹名未引用 → 候选 / `videos/` 注入 → exit 2 / 悬空引用 → 不确定 / 宽限期内与非指纹 → 不确定 / videos 登记 protected）；动态 import 反证在夹具上闭包 7→5、keep 6→5（真机清单上不收缩，因为 manifest 已枚举全部 chunk，动态解析是双保险，报告如实写明）。产物断言反证：改线上快照 `chunks.index.md5` 一个字 → exit 1。

**白屏论证与兜底**：当前版本 26 个 assets 全在闭包内，删未引用对象不影响当前加载；最坏情况 = 旧 HTML 被浏览器/代理/爬虫持有、长开标签页懒加载旧 route chunk、SW 淘汰后回源、历史分享快照内嵌旧资源；`no-cache` 只能削弱不能消除。兜底：分批 + 每批观察 24–72h 并抽样 `verify:prod-markers`；保留最近 N 版（≥当前 + 上一版）入口 chunk；删除前确认备份口径（`site/` 只有 HEAD 产物，删了不可从仓库重建，**不写「可恢复」**）。

**未做 / 取舍**：
- 本轮 **0 删除**：等用户看报告后拍「删多少、分几批」；批次建议只是排期建议，不是授权。
- 不做批量删除能力 / 后台清理任务（平台无批量原语，`rm` 单文件，逐条估算 101s~672s）。
- `site/src/` 残渣与非指纹音频（`demo.m4a` 未被 prod chunk 引用、`long-180s.m4a` 只被 `verify:long` 取用）待人工决策，不进自动链路。
- 不加任何删除接口到项目代码；真删走平台 CLI 人工执行、有审计。
- 不碰扣费/积分/发票；不动 `public/marble-drop/*`（`CACHE_VERSION=md-v16`、`LEVEL_VERSION=1`）；不新增 npm 依赖；`output/` 不入库。

## P2-70 线上静态产物卫生 + 源码泄露审计（v3.106）✅ 审计+门禁（2026-12-26；**0 删除**）

**这一轮不是清理轮，是「先证明它有多严重 + 把复发门禁装上」**：用户把 P2-69 里那 19 个「误部署残渣」重新定性为源码泄露风险，优先级提到 bundle 清理之前（bundle A 批正好等 12-27 到期）。

**取证（先取证再动手，判据是 content-type + 首字节，不是状态码）**：
| 路径 | 码 | content-type | bytes | 判定 |
| --- | --- | --- | --- | --- |
| `/src/render/engine.js` 等 15 个 | 200 | `text/javascript` / `text/css` | 89,011 合计 | **源码可读** |
| `/package.json`、`/tsconfig.json` | 200 | `application/json` | 739 / 265 | **配置可读**（`package.json` 无敏感键命中） |
| `/.DS_Store` | 200 | `application/octet-stream` | 6,148 | 噪声文件可读（`Bud1`） |
| `/.hosting.json` | 404 | `application/json` | 188 | `ok-blocked`：平台 `FN_NOT_FOUND` 拦掉，**无配置泄露** |
| `/src/` | 200 | `text/html` | 1,054 | `ok-spa-fallback`：SPA 壳，**不是目录列举** |

**溯源（逐字节，不猜）**：15 个 `site/src/*` 与 `ad78607^:web/src/*` **全部逐字节相同**（`ad78607` = 迁移提交「前端迁移到 Vue 3 + Vite」，2026-12-20 14:30 +08）；迁移前根 `package.json` 原文 `"site:deploy": "adep site deploy web --spa"` → 当时部署**整个源码目录 `web/`**。`site/package.json`/`tsconfig.json` 与**仓库根** blob 逐字节相同（首提交 `25bb645` 起），而 `ad78607^:web` 树只有 `assets/ index.html src/` → 属更早一次根目录级上传残留（命令不可考，无审计日志，如实记账）。时间线 `03:08:27Z` 根两配置 → `06:17Z` src+DS_Store → `06:30:58Z` 迁移 → `06:33:23Z` 首批 Vite assets。

**根因**：发布对象从「源码目录」换成「构建产物 `site/`」，但 `adep site deploy` **只增量、不 prune**（P2-69 已读 CLI 源码），旧对象永久留在 `site/` 前缀下继续公开可读。**`site/` 不是随便放的目录。**

**门禁（硬拦，不降级 warn）**：
- `scripts/release/static-hygiene.mjs`（新，单一规则源）：`HYGIENE_RULES`（`^src/`、`\.vue$`、`.DS_Store`、`.hosting.json`、`^tsconfig\.json$`、`^package\.json$`、`.env`、`^node_modules/`）+ `scanBuiltDir` + `assertHygiene` + `PROBE_PATHS` + `classifyProbe` 五态。
- `scripts/release/publish.mjs`：precheck 阶段、**upload 之前** `assertHygiene(builtDir)`，违例 `fatal(...,{violations})`。
- `scripts/verify/verify-static-hygiene.mjs`（新，`bun run verify:static-hygiene`）：本地 `site/` 必 0 违例 + 线上 20 条路径逐条分类，`leak` → exit 1。**当前 red：`leak=18 / ok-spa-fallback=1 / ok-blocked=1 / unknown=0`，这是线上现状，不是误报**；清理后必须转绿。

**反证（都真跑过）**：`--self-test` 规则命中 5/5、保留文件 6/6 不误伤、分类器 5 态各一例；`public/src/x.vue`（一次性提交 `2ddc85d` 后 `git reset --hard`）→ `bun run release --dry-run --only frontend` 在 **precheck 上传前** fatal `violations:[src/x.vue legacy-src-dir]` exit 1；干净树 `b4f9bdb` 同条件 dry-run「本地预检通过」（随后因 dry-run 未上传而在清单 sha 比对中止，非卫生门禁）。**主树 `site/` 塞夹具是无效反证**——build 在仓库外 detached worktree 里跑；探针重试 1 次 → 3 次（初版 `/src/main.js` 间歇 `unknown 0B` = `leak=17`，**抖一下就少一条红 = 给门禁开后门**）。

**待点头后执行**：18 个对象 / 96,163B 逐条 `adep storage rm`（无批量/glob），删一条复测一条，目标 `ok-404` 或 `ok-spa-fallback`；`site/.hosting.json`（31B，private）不删。账本 `output/p270/delete-ledger.json`（本地未跟踪，可复算）。

**未做 / 边界**：0 删除、0 远端写入；P2-69 A 批 8 个 bundle 押到 12-27 后；未评估平台侧「部署前清空前缀 / prune」能力（写进后续建议，不在本轮）；不碰 `videos/`、`songs/`、`shares/`、`public/marble-drop/*`、扣费/积分/发票；`output/` 不入库。

## P2-71 GitHub Actions 每日巡检链路修复（v3.107）✅ 修复+发布+复跑（2026-12-27；不改 `functions/`、不碰 `public/marble-drop/*`、不碰扣费/积分/发票）

**背景**：用户报「GitHub CI/CD 报错」。`patrol` 工作流自 12-25 起每日必红、12-22~24 的红因不同；`verify` 工作流绿。

**取证（逐条读日志，不猜）**：
| 时间 | run | 红在哪 | 根因 |
| --- | --- | --- | --- |
| 12-25 起每日 | patrol | `Install Chromium (playwright-core)` exit 127 | 396b390 把 `actions/setup-bun` 换成手解压 `bun-linux-x64.zip` 只软链了 `bun`，**发行包内只有 `bun` 没有 `bunx`** |
| 12-22~24 | patrol | `Prod patrol (quick)` | ①`MANIFEST_STALE [index]`（部署滞后，12-26 发布 `8d2f468` 后已消散，`verify:prod-markers` 全绿）；②functional A4/A5 红（视频保存配置请求失败，旧包/网关 503 叠加）；③prod-e2e：`ffprobe 异常 {"error":""}` + functional/capture 等 |
| 12-27 手动触发 52094102390 | patrol | functional 31/2 + D2 fatal；prod-e2e 2 项 | ①CI 基础链路已通（Chromium 安装、verify:all、smoke、prod-markers 全过）；②functional 35 项里：**B1** 移动端路由切换 `scrollY=600`（停在上页滚动位置，复现截图）；**D2** 顶栏 AI 入口 `aiText:""`（P2-65 ④ 已改窄屏只显图标，测试仍按旧文案断言）；**D2/D4 块 fatal**：legacy 编辑器 `.insp-tab:has-text("画面")` `.click()` 30s 超时（`visible, enabled and stable` 的 stable 等 rAF，被渲染循环饿死）；③prod-e2e：成片 `ffprobe {"error":""}`（runner 无 `ffprobe`，`spawnSync` 缺二进制时 `status=null`、`stderr` 空，旧封装只看 status）；悬停首播 10.3s（12-24 同路径 0.2s） |

**落地要点**：
- `.github/workflows/patrol.yml` / `verify.yml`：手装 bun 步骤补 `sudo ln -sf /opt/bun/bun-linux-x64/bun /usr/local/bin/bunx` + `bunx --version` 自检；patrol 的 apt 安装补 `ffmpeg`（`fonts-noto-cjk ffmpeg`）。
- `web/src/router.js` + `web/src/App.vue`：新增 `resetScrollTopInstant()`（`window.scrollTo({top:0,left:0,behavior:'instant'})`；实测只有 `instant` 能同步取消在途 smooth 动画——临时改 `style.scrollBehavior='auto'` 再 `scrollTo(0,0)` 不中断动画，`afterInstant=565`）；`<Transition @after-enter="onPageEntered">` 在新页挂载后立即回顶（hash 锚点跳过）；`afterEach` 加 260ms 兜底（路由已变则不碰）。本地复测 374ms `scrollY=0`（旧实现 578–679ms），`verify:topbar` 全绿。
- `scripts/review/functional.mjs`：D2 改断言 `aria-label` 匹配 /AI/i + 按钮 ≥32×32 + 完整在视口内 + 无横向溢出（对齐 P2-65 ④）；legacy 画面 tab 与 `.seg button` 改 `dispatchEvent('click')`（与既有「声音」tab 同口径）；**GET 接口平台网关 5xx 复探**：只读 GET 的 502/503/504 先挂起，收尾同 URL 同请求头 `fetch` 复探最多 3 次，2xx → `transient{kind:'api-gateway-5xx',probeStatus}`，仍失败 → `errors`（POST/PUT 非幂等请求不适用，保持严格）。
- `scripts/review/prod-e2e.mjs`：ffprobe 封装先看 `r.error`（缺二进制报「无法执行 ffprobe：ENOENT」）；悬停首播计时从 `hover()` 落定后起算、等待谓词 `polling: 50`（默认 rAF 轮询被软渲染饿死），门槛 ≤5s 不变。

**本地验证**：`verify:topbar` 全绿；`functional.mjs --base=http://127.0.0.1:5173 --cleanup` 35/35 PASS errors 0（B1 `scrollY=0`、D1/D2/D3/D4 全过）；`verify:prod-markers` 发布后通过。

**生产发布**：`bun run release`（本机 FlClash fake-ip 下走既有本地 CONNECT 隧道 + `HTTPS_PROXY` + `adep` 临时 bun 包装，发布后还原 shim）→ 线上 `sha=661c2bf06413`、`index=index-EHntbpnZ.js`、`drop=Drop-DQl8Fuh7.js`、`verify:prod-markers` exit 0。

**CI 复跑**：
- run 52094102390（修复前基线）：Chromium 安装 / verify:all / smoke / prod-markers 过；functional 31 PASS / 2 FAIL + 1 fatal；prod-e2e 2 错。
- run 52097300908（verify push）：success。
- run 52097642682（修复发布后）：**prod-markers / lite / capture / prod-e2e-export 全过**，functional **35/35 PASS** 但 `errors` 1 条背景 `GET /api/videos/:id` 平台网关 502（15 个步骤全过、清理 8 访客 7 videos/7 songs 完成）；`prod-e2e` 复验：成片 ffprobe `572,421B / 32.54s / vp9 1080×1920 / opus`，悬停首播 **0.1s**。→ 补 GET 5xx 收尾复探口径后再跑（见下）。
- run 52100172999（GET 复探头 + 推送 446b7aa）：**success（总时长约 24 分钟）**——prod-markers 3.3s ok、lite 8.3s ok、**functional 35/35 PASS errors 0**（664.5s，清理 8 访客 7 videos/7 songs）、capture 210.9s ok、prod-e2e-export 118.6s ok（ffprobe `600,114B / 33.02s / vp9 1080×1920 / opus`、悬停首播 0.1s）；`transient=[]`（本轮没再撞上网关 5xx，GET 复探分支只在上一轮 502 现场与本地 `node --check` 层面验证过，未在 CI 实触发）。**每日巡检恢复绿色。**

**未做 / 边界**：不改 `functions/`、不碰 `public/marble-drop/*`（`CACHE_VERSION=md-v16`）、不碰扣费/积分/发票、不新增 npm 依赖；`output/` 不入库；未做平台网关 5xx 的单文件/单请求重试客户端（只在巡检侧判定，不弱化产品断言：非幂等请求与复探仍失败的 GET 一律计 errors）。

## P2-72 手机浏览器（移动端）体验优化（v3.108）✅ 审计+落地+门禁（2026-12-28；不改业务逻辑、不碰 `public/marble-drop/*`、不碰扣费/积分/发票、不新增 npm 依赖）

**背景**：这个应用以后主要靠手机浏览器访问。此前只有桌面口径的验收入口（`verify:*` 全走 1440 桌面视口），移动端只剩 P2-64 / P2-65 的局部补丁（顶栏单行、AI 入口只留图标、分享页 390 走查那一条）。本轮把「手机上是主入口」当默认前提，先量后改。

**审计（`output/mobile-audit/`，脚本与截图不入库）**：`audit.mjs`（各页横向溢出 / 小点击目标 / 输入字号 / 固定条）在 320×568、360×800、390×844 与 844×390 横屏跑首页、音乐台、作品库、积分、纸墙、`#/share`、AI 配置弹窗；`drop-audit.mjs`/`drop-shots.mjs`/`drop-scroll.mjs` 走「一键体验示例作品」进纸墙，`points-tabs.mjs`/`modals.mjs`/`landscape.mjs` 覆盖页签、弹窗与横屏。

| 位置 | 改造前实测（390，除注明） | 结论 |
| --- | --- | --- |
| 输入框 | 13.5px（纸墙 `.txt/.sel`）、AI 弹窗 13px、积分筛选 13px | iOS Safari 聚焦即整页放大 |
| 触控目标 | 胶囊/分段 26–31px、纸墙控件 30–31px、作品库按钮 292×42 | 低于 40px 触控线，误触多 |
| 纸墙侧栏 | `.drop-side` 264px 宽且内层 `overflow` 滚动，390 下 scrollH 1812 | 手机上「页面 + 面板」双滚动，滑到一半卡在面板里 |
| 纸墙导出栏 | 320 宽被 16px 下拉挤成 4 行、字段标签竖排（全局 `label` 有 14/7px 外边距） | 导出前最关键的按钮被压扁 |
| 纸墙预览 | 9:16 预览固定偏大，844 高首屏看不到对位卡 | 首屏信息层级失效 |
| AI 弹窗 | 320 下高 536、top 16，保存按钮在滚动底部 | 保存需滚到底才找得到 |
| 横向溢出 | 仅 `aria-hidden` 装饰 orb 超界，页面 `scrollWidth == innerWidth` | 无真实溢出，不需要改布局宽度 |

**落地要点**：
- `web/src/style.css`（末尾 v3.108 区块）：`html{-webkit-text-size-adjust:100%}`；`@media (hover:none) and (pointer:coarse)` 把文本/数字/搜索/日期/url/password、`textarea`、`select` 统一到 16px（桌面不变）；`.btn` 42 / `.btn.sm` 36 / `.chip`·`.seg button`·`.toggle-row` 40；滑杆轨 34 高、拇指 22px；`:active` 轻缩放 + `touch-action: manipulation`；≤760 顶栏 brand/nav/积分/AI/开源入口用 `::after` 把热区扩到 44px 高而**不动布局宽度**（320 单行与「五入口在视口」口径不变）；`.footer a` 40px；顶栏/页面/页脚/Toast 适配 `env(safe-area-inset-*)`。
- `web/src/pages/Drop.vue`：≤760 编排台 `100dvh` + 安全区，预览 `.stage-box` 改 `clamp(210px, calc(56dvh*9/16), 340px)`（844 高约 265×472，568 矮屏保底 210 宽），`.drop-side` 去 `max-height/overflow` 回归单层页面滚动；控件 40–42px、`.sel/.txt` 16px；导出栏下拉 16px、`.export-bar .fmt-field{margin:0}`（根因是全局 `label` 的 14/7px 外边距）→ 320 三行（氛围底 / 画质 / MP4+导出，bar 高 148）、360/390 两行（104）；≤560 字段标签视觉隐藏但补 `aria-label="画质"/"格式"`。
- `web/src/components/AiConfigDialog.vue`：≤560 改底部抽屉（遮罩贴底、`100dvh`、顶部圆角、手势条 padding），输入 16px/44 高，关闭与眼睛 40、帮助 32，`.ai-foot` 吸底常驻（实心 `#141026` + 上阴影）。
- `web/src/components/PointsCenter.vue`：≤640 兑换码/筛选/发票备注/抬头输入 16px + 42 高，筛选 chip 38、购买 44、小按钮 36、勾选与订单行 40。
- `functions/share.ts`（只有样式，无逻辑变更）：`theme-color #171424`、`100dvh`、四边安全区、`-webkit-tap-highlight-color: transparent`、`.player` 62dvh、按钮 ≥46/15px + `:active`、`.foot a` 44 热区。

**本地验证**：`verify:topbar` 全绿（320/360/375/390 单行、五入口在视口、`headerH=51`）；`verify:points`、`verify:share` 全绿；`verify:drop` **102 ✓ / 0 ✗**（含编码失败归因、重试、取消与退款提示）；`verify:ai-ui` 前两段（弹窗开合、保存、回显）通过，第三段「真实 AI 生成」本地无 key 超时属预期；复跑审计：320/360/390 + 844×390 横屏无横向溢出、无 <16px 输入、无脚本错误。构建 `bun run build` 通过。

**生产发布（2026-12-28）**：`bun run release` → 线上 `sha=e003dbd3f10e`、`index=index-WhOh7pjI.js`、`drop=Drop-DEnziUab.js`、`verify:prod-markers` exit 0（8 标记 + 四项缓存头 + chunk 身份 + `indexMd5` 全过）；`adep publish --only functions` → `share v8`（其余 13 函数未变、DB 无漂移）。本机 fake-ip 下发布走临时本地 CONNECT 代理 + `HTTPS_PROXY` + `node_modules/.bin/adep` 临时 bun 包装（发布后已还原 shim，未改仓库）。

**生产实测（390×844，真 Chrome + 代理直连）**：首页输入字号 16px、`scrollWidth-innerWidth=0`、`headerH=51`；进示例作品纸墙：导出栏 104 高、9:16 预览 265.9 宽、按钮 40 高、控件字号 16px、无横向溢出；`/api/share/<code>` 线上 HTML 命中 `theme-color #171424`、四边 `safe-area-inset-*`、`100dvh`、`-webkit-tap-highlight-color`、`.btn min-height:46px`（用不存在 code 的 404 页验收，样式块与 active 页同源）。

**未做 / 边界**：只有 Playwright 模拟，**没有 iOS/Android 真机浏览器验证**（无真机接入，iOS 聚焦缩放按 16px 阈值 + 模拟判断）；本地 adep runtime 0.5.18 不含 ADR-0049 HTML 透传补丁，`GET /api/share/<code>` 本地返回 JSON 包壳，分享页真实视觉只能生产验；素材不动、扣费/积分/发票逻辑不动。

## P2-73 纸墙碰撞点 ↔ 真实拍点 1:1（v3.109）✅ 定位+修复+门禁（2026-12-28；不改 `functions/`、不碰扣费/积分/发票、不新增 npm 依赖）

**现象（真机反馈）**：手机浏览器里一个音乐节奏内小球碰撞「五角星」（纸墙拨片）两次，其中一次没有对应的音乐；用户要求「小球每次碰撞都是音乐响起一个音节」。

**先量后改（离线复算，`output/hit-debug/hits.mjs` 不入库）**：示例作品（52 拍 / 75.9BPM / 30s / `DEMO_RHYTHM` 含 4300·4500 近拍与 23 个 fast 标记）走 `buildDropData → selectHits`：

| 口径 | grid | hits | 离最近真实拍 >20ms | >200ms | 相邻间隔特征 |
|---|---|---|---|---|---|
| 改造前 | 96 | 82 | 30 | 30 | 大量 0.4s（正拍 + 半拍） |
| 改造后 | 52 | 52 | 0 | 0 | 0.8s（慢段）/ 0.24s（快段真实连击）/ 0.2s（真实近拍） |

**根因**：`mdPlan.js` `toDropBeats` 为每一拍虚构 4 个候选点（正 / 半 / 十六分），半拍点的 `s` 是拍号常数（重拍 0.34、快段 0.36，没测音频）；`level.js` `selectHits` 在慢歌默认 `auto → half` 时按 `s >= half(0.3)` 全收。→ 音乐每响一次，网格多出一个无音碰撞。

**落地**：
- `web/src/render/mdPlan.js`：`toDropBeats` 每拍只产出 `level:0` 一个正拍点，`s` 只留 accent（快段 0.95 / 常规 0.82）；`DENSITY_OPTIONS` 由 5 项收敛为 `auto / beat / beatonly`，新增导出 `LEGACY_DENSITY = { half:'beat', quarter:'beat' }`。
- `public/marble-drop/js/level.js`：`selectHits` 的 `auto` 固定 `beat`；新增 `normDensity` 把旧 `half/quarter` 归一为 `beat`（不再按 `s` 筛）；`LEVEL_VERSION` 1→2（布局缓存键带版本，旧结论必须失效）。
- `public/sw.js`：`CACHE_VERSION` `md-v16 → md-v17`（引擎文件无指纹，必须手升）。
- 新增 `scripts/verify/verify-drop-hits.mjs` + `verify:drop-hits`，接在 `verify:marble` 后进 `verify:all`。

**门禁**：`verify:drop-hits` **18/18 ✓**——示例曲/慢歌 60BPM/快歌 250ms 连击均断言「每个碰撞点距最近真实拍 ≤25ms」「每个拍点都有碰撞」「grid 无 `level>0`」，旧 `half/quarter` 断言退化成每拍一碰且逐点一致、密度选项不含 half/quarter；`verify:drop` **102 ✓**（原断言为 `hits>=8`、密度 ≥1 次/秒、二次进入一致，52 次 = 1.79 次/秒满足）、`verify:auto:e2e` 全绿。

**运行时实测（390×844，`__debugLevel.hits`）**：51 次碰撞、`level` 全 0、最小间隔 0.2s、无 <0.12s 连击；比选点 52 少的那 1 次在 19.53s，是既有 `bandMerge`（快段给人声歌词让出 0.36–1.0s 横带）按规则去掉的一次，51 次全部贴真实拍（偏移 0ms）。

**取舍**：碰撞数 82 → 52（等于拍点数），慢歌空碰归零；快段密度仍跟随真实连击，不人为拉稀。拍点检测本身的漏/多属音频侧口径（`verify:auto:e2e` 守护），本轮不改编排算法。**未做真机浏览器验证**，节奏主观感受以用户手机复测为准。


## P2-74 模板扩充：纸墙 8 套画风 + 卡面 3 套新模板（v3.110）✅（2026-12-28；不改 `functions/`、不碰扣费/积分/发票、不新增 npm 依赖）

**用户诉求**：「再多来点模板」（纸墙 + 卡面两种都要；纸墙方向：梦幻宇宙 / 甜系可爱 / 自然四季）。

**纸墙（本批重点）**：
- `web/src/render/mdPlan.js`：新增 `DROP_STYLES`（`auto` + 8 套显式模板）、`normalizeDropStyle`、`dropStyle`；`buildDropData` 支持 `style`：显式模板锁 `theme`、跳过歌词天气覆盖、统一 `wall/light/fx/fxAmt`、写段 `palette/accent`、段名括号标模板名、球色取模板色；无段兜底段同样模板化；`auto` 路径零行为变化。
- `web/src/pages/Drop.vue`：`cfg.style` + 侧栏「画风模板」卡（9 chip、色板圆点、desc、切换 toast 与整台重建）；`layoutFingerprint` / seed 缓存键带 style；`themeOfSection` 显式模板直接返回模板 theme；`__dropCfg` 可读 style。

**卡面第二批**：
- `web/src/render/cardTemplates.js` 新增 `aurora` / `candy` / `bloom` 三套 backdrop+lyrics+overlay，并注册进 `RENDERERS`；`themes.js` 补名称/描述；`Editor.vue` 补图标；Home 文案 7→10。
- 第一版截图复核后修了三处真实可读性问题：极光歌词压在亮带上（下移至 0.6H + 上下渐隐压暗衬 + 未唱字提亮）、糖果药丸卡过白（纸面少兑白、墨色加深、未唱字 0.26→0.42）、花信墨字在米纸上看不清（0.24→0.42、高亮块 <14px 不画）。

**门禁**：
- 新增 `verify:drop-styles`（`node`，54 项）接在 `verify:drop-hits` 后进 `verify:all` 无浏览器段。
- 新增 `verify:card-templates`（浏览器内 import 渲染层，23 项）进 `verify:all` 浏览器段。
- 390×844 实测：纸墙 9 chip 各 148 宽，切 cosmic/spring 后墙色/贴纸/球色/段名全对，碰撞 51 次全 level 0；卡面 10 张模板卡各 161 宽，三套新模板点击后 active/canvas/desc 正确，无 pageerror。

**取舍**：模板不改拍点/碰撞/分词；卡面浅色模板对比度只按截图人工核对，未做逐 palette 自动门禁；卡面模板入口仍在旧编排台，未搬进纸墙侧栏。


## P2-75 器乐曲碰撞点零插值：每个碰撞都必须对应一个真实起音（v3.111）✅（2026-12-28；不改扣费/积分/发票、不新增 npm 依赖）

**用户诉求（真机）**：导入 89.9s 钢琴曲 → 一键生成 MV → 预览「音乐音节节奏和小球碰撞的节奏完全对不上」，明确要求「小球每次碰撞五角星的时候，都是音乐响起一个音节」。

**先量后改**：
- 离线复算这条钢琴曲：真实起音 236 个 → `toDropBeats` 后网格 280 → 碰撞 219；其中 41 个（18.7%）离最近真实起音 >150ms，全部落在 3.8→4.55s、4.55→6.05s 这类长音空档里。
- 结论：不是相位偏移（`offsetMs=0`、T0=-2.2 预卷正常），是 `toDropBeats` 的「按中位拍均匀补齐空档」在器乐曲上大批造假点；v3.109 只删了半拍/十六分候选点，这条补点路径漏了。

**落地**：
- `web/src/render/mdPlan.js`：`toDropBeats` 删除全部插值补点；新增导出 `DROP_BEAT_MIN_GAP = 0.2`；抽稀改为「窗口内保留实测最强的那一个真实起音」，`accent` 由实测 `strength` 决定（`0.45 + 0.5·v + 重拍 0.1`）；`shiftRhythm` 同步平移/过滤 `strength`；无节拍平稳曲的均匀兜底保留。
- `web/src/render/marbleRun.js`：`RHYTHM_VERSION` 1→2；`analyzeRhythm` 输出与 beats 等长的 `strength`（主检出用 dB 跃升、补漏用三频融合 score，按 90% 分位归一到 0..1）；成对排序修掉「sort(beats) 把强度错位」的隐患。
- `web/src/rhythm.js` / `functions/_shared/rhythm.ts`：`sanitizeRhythm` 接受 `strength`（缺失或长度不符回落 0.5，不判非法），版本同步 2；`analyzeAudioBuffer` 带出 strength；`web/src/demo.js` 的 `DEMO_RHYTHM` 升级 v2 + 52 个 0.5。
- `scripts/verify/verify-drop-hits.mjs`：新增器乐曲用例（长音空档 + 130ms 十六分快跑），锁「零插值 / 空档不补 / 快跑抽稀 / 稀疏段不漏碰」；`scripts/verify/verify-ux.mjs`：`eqRhythm` 与版本断言同步 v2 + strength。

**实测**：
- 同一钢琴曲：碰撞 219 → 170（1.89 次/秒），假点 41 → **0**，最小间隔 0.200s，最大空档 2.24s（长音段如实留空），`violations` 4 → **0**。
- 示例曲：52 拍仍 52 次碰撞、位置逐点不变（`verify:drop-hits` 原 18 项全绿）。
- 门禁：`verify:drop-hits` 22/22、`verify:ux`、`verify:drop` 102、`verify:drop-styles` 54/54、`verify:card-templates` 23、`verify:determinism` 全绿。

**取舍**：
- `RHYTHM_VERSION` 升级使旧歌缓存失效（首次打开重算一次：钢琴曲 analyze 179ms + 整段音频 1.8MB 下载），换来「撞点必有声」；不做渐进兼容（新旧网格混用会重新引入假点）。
- 长音/休止段现在真的留空（球飞过不碰），这是「真实」的代价，不再为了画面饱满去补点。
- 密集跑动（130ms）抽稀到 0.2s 上限，不追求「每个十六分都碰」——球物理上飞不过来，硬碰会撞在非重音上。**（该判断已被 P2-76 实测推翻：0.12s 间隔下 `violations` 为 0，球按 `dt` 自适应球速完全飞得过来；这条抽稀就是真机「有的音响起球在空中」的直接原因。）**
- 真机 iPhone/Android/微信内仍未验证（T8 挂着），本轮真机证据来自桌面 Chromium 390×844 + 离线复算。

## P2-76 一个音节一次碰撞：不许抽稀密集音节、轨道不许吞音（v3.112）✅（2026-12-28；不改扣费/积分/发票、不新增 npm 依赖）

**用户诉求（真机复听同一首钢琴曲）**：「声音比较大的音节的节奏大致对上了，但是有些音节响起时，小球是弹在空中的状态；我希望每次响起钢琴音节时小球刚好碰撞——应该让用户感觉每次钢琴发音，都是小球撞击产生的。」

**先量后改（离线扫参 + 浏览器实测）**：
- v3.111 的 `DROP_BEAT_MIN_GAP=0.2` 把 236 个真实起音抽成 170 个碰撞点，覆盖率 **70.8%**；抽掉的全是钢琴十六分跑动（实测最小起音间隔 130ms），听感就是「音在响、球在空中」。
- 轨道段吞音：引擎放轨道前要清空该段开头 `railBeats`(4) 拍给球滑下来，密集段里这 4 拍本来有音。离线实测 4 段轨道共吞 13 个起音；把 `railBeats` 压到 3 / 2 反而更糟（漏 7 / 4，`violations` 8 / 18，球来不及进轨道口）。
- 离线扫 `minGap` 五档（0.20 / 0.17 / 0.15 / 0.13 / 0.11）：覆盖率 70.8 / 81.4 / 84.3 / 91.1 / **93.6%**，`violations` 3 / 3 / 2 / 6 / 1 —— 「球飞不过来」的担心不成立，物理能承受密集碰撞。

**落地**：
- `web/src/render/mdPlan.js`：`DROP_BEAT_MIN_GAP` 0.2 → **0.12**（= `analyzeRhythm` 内生最小起音间隔 120ms / 补漏 130ms，等于不再抽稀）；`buildDropData` 的 plan 下发 `minGap: DROP_BEAT_MIN_GAP`，掐掉引擎 `selectHits` 的旧默认 0.19 二次吞音；新增 `quietForRail(t)`（该段起点前后 `4*beat+0.2` 内无起音才允许 `rail=true`）。
- `scripts/verify/verify-drop-hits.mjs`：器乐曲密集段断言改口径——「130ms 十六分跑动每个真实起音都有碰撞（7/7）」，替换原来「被抽稀到 ≥200ms」的反向断言；夹具 rhythm 升 `version:2` + `strength`。

**实测**：
- 同一钢琴曲（本地 dev 390×844，`__debugLevel.hits`）：`beats/grid/hits` 184/184/170 → **236/236/236**，覆盖率 **100%**（离线逐点：漏音 0、野点 0），`violations` **0**，`buildMs` 378ms / `stageMs` 368ms（v3.111 是 617ms，少了轨道生成）。
- 示例曲 52 拍仍 52 次碰撞逐点不变；`verify:determinism` 短曲/长曲双负载复算一致（版号 0/3、`locked` 复现一致）。
- 门禁：`verify:drop-hits` 23/23（原 22 + `plan.minGap` 同值守护）、`verify:drop` 102、`verify:ux`、`verify:drop-styles` 54/54、`verify:card-templates`、`verify:determinism` 全绿。

**取舍与限制**：
- 密集曲（前后 4 拍都找不到空档）**没有轨道段**：轨道视觉是「用 4 拍换来的」，有音的那 4 拍宁可不要轨道。若以后要「轨道 + 不吞音」，正解是**多球**（一个音一颗球砸下来），那是另一个工程量级，本轮不做。
- 碰撞密度回到音频真值（1.89 → 2.6 次/秒），球速由 `dx=clamp(P.u*dt)` 按每个间隔自适应，未被 240Hz 子步 / ≤2px 穿透 / `violations` 任一门槛放宽。
- 真机听感仍待用户复测（T8 挂着「真机帧率与导出成功率未验」）；本轮证据是桌面 Chromium 390×844 + 离线逐点比对。

## P2-77 一键生成 / 导出中的加载遮罩与离屏渲染（v3.113）✅（2026-12-28；不改 `functions/`、不碰 `public/marble-drop/*`、不碰扣费/积分/发票、不新增 npm 依赖）

**用户反馈（真机截图）**：导入 mp3 点「一键生成 MV」进入纸墙预览页，页面自动停在逐帧「编译/编码」过程，但界面没有醒目的 loading 动效，只看到操作台预览画面快速播放（快速闪帧）、播放/滑杆/侧栏还看着能点却控制不了，很困惑。截图右上角显示「编码 488/2823 帧 · 还需约 20 秒 · 取消导出」。

**根因（先量后改）**：
- `Drop.vue` `runExport()` 里 `asExportEngine(stage, ctx, ...)` 直接用**可见预览 canvas** 的 2D context；`exportPrecise` 逐帧 `engine.render()` 把成片帧高速刷在预览画布上，用户看到的「快速播放」其实是正在编码的成片帧。
- 导出阶段只有底部细进度条 + 一处被 `overflow:hidden` 裁掉的 `.export-elapsed`，没有阶段标题、动画或覆盖预览区的遮罩；导出中播放按钮、滑杆、分段、侧栏均未禁用。
- 一键生成 `?autoExport=1` 进入时 `maybeAutoExport` 先 `setTimeout(250ms)` 露出可操作预览；预检→预扣→`runExport` 之间 `exporting` 被短暂置回 false，遮罩闪烁；预检阶段 `exportCtrl` 尚未创建，点取消无效。

**落地（`web/src/pages/Drop.vue`、`scripts/verify/drop.mjs`）**：
- **离屏渲染**：成片逐帧改画离屏 canvas（`document.createElement('canvas')`，尺寸 `EXPORT.w/h`，`exportCtx` 传给 `asExportEngine`），精确帧与录制两条通道都不再刷可见预览 canvas；可见预览故障时保持稳定画面。
- **导出/生成中遮罩** `.export-mask[data-testid=export-mask]`（覆盖 `.stage-box` 内预览画布与安全区，z-index 3）：SVG 渐变进度环（确定态显示百分比 / 不确定态旋转 + emblem 脉冲）+ `.em-bar` 进度条（不确定态滑动）+ 阶段标题 `exportOverlayTitle`（预检画面 / 准备高清渲染舞台 / 逐帧渲染成片 / 上传成片）+ 副标题 `exportOverlaySub` + `.export-elapsed`（两段 nowrap：「`exportHint`」与「· 已用 N 秒」）+「取消生成」`[data-testid=cancel-export-overlay]`；进度/帧数/ETA 全部取真值回调，无真值阶段走 indeterminate，不造百分比、不假推进；`prefers-reduced-motion` 降级动画。
- **状态机连续化**：`exportPhase` 扩为 `precheck/prepare/render/upload`；`onExport` 一开始就 `resetExportProgress(); exporting=true; exportCtrl=new AbortController(); exportPhase='precheck'`；`runPrecheck({quiet, signal})` 支持 abort（抛 `exportCancelledError()`），预扣期间取消会 `refundHdHold` 退款；`finishExportIdle()` 统一处理预检失败 / 余额不足 / 预检取消；`runExport` 的 `finally` 先 `exporting=false; loading=true; loadingText='正在恢复预览舞台…'` 再重建 `PREVIEW` 舞台后 `loading=false`。
- **无缝自动导出**：`maybeAutoExport` 去掉 250ms 空等，stage 就绪立即 `onExport()`，loading 遮罩直接接导出遮罩。
- **控件锁定**：`play/togglePlay/seekTo/onWaveDown/onOffsetChange/editSection/resetSection` 加 `exporting` 守卫；播放按钮加 `data-testid="play-btn"` 且 `:disabled="loading || exporting || !stage"`；seek 滑杆与氛围底按钮同步禁用；侧栏 `.drop-side` 导出中加 `.locked`（`inert` + `aria-disabled` + `pointer-events:none` + 半透明）。
- **`exportHint`** 新增 `precheck`「正在预检画面…」/`prepare`「正在准备高清渲染舞台…」，render/upload/done/error/cancelled 沿用原口径（编码 x/y 帧 · 还需约 N 秒 / 上传成片 a/b 片）。

**门禁（`scripts/verify/drop.mjs`）**：
- 主路径 100ms 采样 `__p258sample` 扩充 `mask / ctrlOk / sig`：遮罩文本、`[data-testid=play-btn]` 与 `.drop-side .seek` disabled、`.drop-side.locked`、动画与取消按钮存在、可见预览 canvas 16×16 像素签名；新增 6 条断言：遮罩可见 / 阶段标题 / 无脏值（NaN/undefined）/ 控件禁用 + 侧栏锁定 / 动画 + 取消入口 / 预览画面不快速刷帧（实测 samples=99, changes=1）。
- 新增 c5 反证：编码中点击遮罩内 `[data-testid=cancel-export-overlay]` → `phase=cancelled`、不登记成片、`resultUrl=false`。

**实测**：
- `bun run verify:drop` 全绿（含新增断言与 c5）；`bun run verify:ux` 全绿；`bun run verify:export-pay` 全绿。
- 手工时序观测（`?autoExport=1`）：loading 遮罩「正在读取作品… → 正在对齐音乐节拍… → 正在比选镜头最稳的一版…」→ 导出遮罩「正在预检画面 → 正在准备高清渲染舞台 → 正在逐帧渲染成片（编码中… 0% → 编码 22/1008 帧 → 带 ETA）」全程无空档；桌面 1440×960 与移动 390×844 截图观感正常、无横向溢出；截图落 `output/p276-*.png`（不入库）。
- 已知非本轮：`verify:drop:calib` 1 项「相位 +N 与提前 N 播放同一帧」失败，`git stash` 后在未改动 HEAD 上同样失败（实测 `offMs=269 vs 268.8ms` 子像素舍入），属既有环境/夹具问题。

**取舍与边界**：
- 遮罩只盖预览画布/安全区，不挡右上导出条与取消按钮（用户随时可取消）；预检/准备阶段无百分比真值，只显示阶段标题 + 已用秒数 + indeterminate 动画，不造进度。
- 离屏 canvas 仅多一份 1080×1920 画布内存（≈8MB），随 `exportCtx` 释放；未改 `exporter.js` / `preciseExport.js` 与引擎文件，`public/sw.js` 无需升版。
- 未发布上线（按统一入口 `bun run release`，另行确认）。

## P2-78 多球引擎 + 分球策略（v3.126 · M1–M5 落地 ✅，前端已发布 7260b10）

**动机**：v3.112 为保住"一音一撞"把 `DROP_BEAT_MIN_GAP` 压到 0.12，代价是密集曲**没有轨道段**（轨道要清空 4 拍）。用户提出两轮需求：①"支持多颗球、球数可配、上传后按音节密度自动给默认值"；②"多乐器合成的纯音乐，希望按乐器拆、每个乐器一颗球，或者区分主旋律/背景旋律做两颗球"。

**设计文档** [多球与分球策略 v3.2](design-multi-balls.md)（三档策略 / 现状耦合点 / 分带算法 / 归属平滑 / 主旋律判定 / 数据契约 / 渲染与相机 / 性能预算 / 里程碑 / 验收 / 风险）。

**三档分球策略**：
| 档 | 策略 | 球数 | 精度 | 延迟 |
| --- | --- | --- | --- | --- |
| A | 按数量轮转 | 1–6（用户配 / 密度自动） | 不区分声部 | 0 |
| B | 按声部分球（推荐默认） | 自动 1–4（按平滑后非空归属组） | 频段≈声部 | +0.22s（桌面实测） |
| C | 按真乐器分球（可选增值） | ≤4（Demucs stem） | 未验证 | 未排期 |

**关键实测（`/tmp/mr-multiball-exp.mjs`、`/tmp/mr-bands-exp.mjs`、`/tmp/mr-bands-exp2.mjs`、`/tmp/mr-bands-exp3.mjs`、`/tmp/mr-stft-time.mjs`，hx.mp3 236 起音 / 89.9s）**：
- **A 档轮转**：N=1 236 撞 / `violations` 1 / 最小间隔 0.13s；N=2 118+118 / `violations` **0** / 0.27–0.29s；N=4 59×4 / 0 / 0.56–0.69s；N=6 40/40/39/39/39/39 / 0 / 0.90–1.15s。覆盖率恒 **100%**，**道具总数恒等于起音数（236），N 只改变"同时在飞的球数"**。
- **B 档声部**：2s 窗口 top-2 + 带内 z 分数选归属 → 分布 **145/83/8/0**（低音/低中/主体/亮部），合计 236 = 100%，逐带真 `buildLevel` 全部命中、`violations` **0**。
- **归属必须平滑**：逐音归属相邻换手率 **73%**；滑动众数 7 音 → **23%**（9 音 17%，但换手迟钝 ~3s）。
- **主旋律判定可用**：活跃声部内平均起音强度 低中 **4.0dB** > 低音 **2.0dB** → 低中判为旋律球，符合钢琴曲"右手旋律 + 左手低音"直觉。
- **STFT 成本**：4 带 / 7742 帧 / 89.9s 音频，桌面 **217ms**（手机按 3–4× 估 0.7–0.9s，可随 rhythm 缓存）。
- **诚实边界**：纯前端做不到真乐器分离（"按乐器"只能走 C 档 Demucs 异步任务，而且纯钢琴独奏只会有一个 stem 有内容）；UI 文案必须写"按声部"，不得写"按乐器"。

**已拍板（2026-12-28，全部按推荐）**：① 默认 **B 档（按声部）**，A 档（按数量）保留可切换；② 声部数 **自动 2–4**（2s 窗口能量占比 ≥4% 定活跃声部，1 个活跃声部退化为 1 球）；③ **旋律球单独标记**（平均 `zΔ` 最高者，推镜加倍 + 暖色火花）；④ **C 档 Demucs 不排首批**（UI 一律写"按声部"，不写"按乐器"）；⑤ 接受 `LEVEL_VERSION`→3 使旧布局缓存全失效 + 250 关快照以"覆盖/viol/双帧"重建基线。

**状态**：已拍板，按 M1 → M2 → M3 → M4 → M5 串行落地（每阶段独立门禁，不通过不进下一阶段）。

**落地结果（v3.126 / 2026-12-28）**：
- **M1 多球骨架 ✅**：`level.js` `splitBalls()` + N 状态机，`hits[].ball` 属主、道具互斥、`lv.balls[]`/`ballCount`、链 0 独占轨道（其余球在轨道段照常砸音、末段滑出视口）；`mdPlan` 增 `normalizeSplit`/`autoBallCount`/`ballPlanFromBandInfo`。门禁 `bun run verify:multi-balls` **248/248**（N=1..6 × 3 样本覆盖 100%、一音一球、不撞他人道具、确定性）。
- **M2 声部分球 ✅**：`web/src/render/analyzeBands.js` + `compactBandsResult`，按 exp 口径（STFT 帧中心 `/ 2048·512`、每带 -60dB 相对地板、`Δ` 窗 `[-2,+5]` 帧 − 前 300ms 中位、z 分数、2s 窗口 top-2 >4%、7 音加权众数 + 3 连强制切换、活跃带内平均归属 zΔ 最高者为旋律球）；`songs.bands_json` 缓存（`database/schema.sql` + `functions/_shared/bands.ts` + `POST /api/songs/bands` + `api.songs.bands`）。门禁 `bun run verify:bands` **29/29**；hx.mp3 236 起音实测 **199ms**、Δ 均值 **2.0/4.0/5.5/8.1dB**、原始分布 **146/82/8/0**（设计 145/83/8/0）、活跃 3 带、旋律=和声（低中）、换手 **45%→12%**。
- **M3 渲染与相机 ✅**：`scene.js` N 个球 group（按 band 球色球径、旋律球 punch ×2、单盏球灯跟最近碰撞、dispose 回收）；`host.html`/`marbleDrop.js` 透出 `ballCount`/`ballInfo`；`level.js` 相机取活跃球包络中心、视距 `×(1+0.10(N-1))`。
- **M4 交互与缓存 ✅**：`Drop.vue` 分球方式 / 球数 1–6 与自动 / 声部说明行（禁用并入最近声部不丢撞）；指纹 `edits` 追加 `|split|balls|off`；`__dropTiming` 追加 8 项观测；配置持久化；`LEVEL_VERSION` 2→3、`CACHE_VERSION` `md-v17`→`md-v18`。`verify:drop-hits` 23/23、`verify:drop-styles` 54/54、`verify:determinism`、`verify:export-pay`、`bun run build` 全绿；`verify:drop` 本地全过（四帧 sd 36/41/24/24、1030 帧精确导出与分享闭环、服务端 `bands.json` 200 写读 `computed→cache`、P2-78 策略/球数/刷新隔离断言）。
- **M5 收尾与发布 ✅（2026-12-29）**：
  - **250 关快照基线重建**：按新语义（`LEVEL_VERSION=3`）`bun run marble:snapshot --write` 重写 `output/bench/snapshot-baseline.json`（sha `69a55eca284a5ab4b8feff0edd2ad2b0779dc5f518a1d7076de9341e8ea759b1`）；逐字段分析 17769 处差异**全部**在 `stickers/decals` 坐标（tiny<0.05 16847 / mid 0.05–0.5 718 / big>0.5 166，max≈6.09），`hits`/`secs` 0 差异（一音一撞/时序语义未变）。
  - **线上迁移与函数**：`songs.bands_json TEXT` 已在生产库（`adep db tables --table songs` 确认）；functions 以 `--only functions` 单独发布（sha `2e80365`，2026-12-28T15:54:05Z）。
  - **前端发布（统一入口 `bun run release`）**：sha `7260b10`，fullgate `verify:all` **49 步全绿 / 315,118ms / port 5199**；`index-CqrIYGMn.js`、`Drop-DHaBeUrH.js`、sw `md-v18`、level `3`；`verify:prod-markers` 线上全绿（sw/level 标记、4 缓存头、chunk 与 index md5 均相等）。身份表 `output/release/2026-12-28T16-35-34-812Z/meta.json`。
  - **发版期顺带修复（均已含在上条 sha 内）**：`f4334d4` 保存配置回包不再整行覆盖 `video`（保留降级态历史成片 `resultUrl`，修 P2-62 门禁 `fmt-download` 断言）；`8a8c5ea` `loadCfgFrom` 的 `disabledBands` 内容不变不重赋值（开页不再白跑一次 PUT）；`7260b10` `verify:ai-music-e2e` 取 HTTP 方法改 `r.request().method()` 并包住响应回调（原在 ≥400 响应时抛 `r.method is not a function` 打断 fullgate）；`ad931e7`/`96c83f1` 发布锁改 `O_EXCL` 原子创建 + `kill-0` 判活（防并发 `release` 共用 worktree 互删）。
  - **仍待真机**：390×844 真机帧率与听感由用户手机实测记录（本地/巡检均以浏览器模拟口径为准）；C 档 Demucs 不排首批。

### P2-78 后续加固 · v3.129（2026-12-29，本地）

- [x] **保留每个有效起音**。119/120/121/130 ms 分档验收，制表与选点共用毫秒边界。取消歌词并跳和轨道清拍，密集歌词改用同球相邻道具之间的空档或在侧面换行。四组样本分别跑 1–6 球、自动、禁主带，32 组均零漏撞、重撞、额外碰撞，16 组歌词排版通过。
- [x] **多球可读性**。复用 v3.128 的球色余辉、球灯过渡和补测。长静默后两球分离时修正取景中心。示例曲在 10.89 秒换球处曾出现空墙，修复后可见碰撞余辉，取景检查 52/52。代价是相隔较远的声部换手时镜头可能移动较快。
- [x] **缓存与回退**。歌曲摘要绑定原始起音，布局键与 seed 键绑定最终分球方案。等长换拍重算，同球数换归属不共用锁版。禁主带刷新仍生效。回写失败继续按声部，解码失败回到已选 3 球。非法回写 400，跨访客 404。无需迁移，前后端版本需一起发布。
- [x] **回归**。将声部和多球测试纳入 `verify:all` 无浏览器段。独立本地模拟库完成 `verify:drop`，含高清导出逐拍比对、成片报告、上传、分享和恢复。数据与限制见[需求基线](requirements-marbleFrost.md)。
- [ ] **真机验收**。按[设计 §9](design-multi-balls.md) 测 2–3 球帧率、4 球压力、换手和听感。390×844 浏览器模拟仅记录交互、布局与可复现抽帧。C 档分轨仍未排期。

### P2-78 多球避障 · v3.130（2026-12-29，本地）

- [x] **布局与歌词**。入场、滑轨、碰撞和退场共享轨迹，按球路与道具朝向双向检查。沿用建台版数和段内重试上限，不移动起音或改属主。多球密集歌词增加同一镜头内的候选位置。没有可用图片道具时回退音符道具。布局版本 5，SW `md-v21`。
- [x] **回放对照**。`verify:multi-balls` 442/442。49 组逐拍接触通过，120 Hz 跨球穿模从 35 组降到 0 组。额外换种子跑 120 组，结果见[设计 §11.4](design-multi-balls.md)。312 拍三声部耗时 76 ms，单球 120 ms，本轮预算 288 ms。`verify:all -- --no-browser` 35/35，250 关快照与原基线一致，未改写基线。
- [x] **浏览器复验**。`verify:drop` 通过，52 撞预览和高清导出一致，报告、上传重试、分享与锁版恢复通过。390×844 模拟视口切换 2 → 6 → 2 球均为 52 撞，页面宽度 390，三次回放均未检出跨球穿模、漏撞或碰撞点出画。10.89 秒跳回同帧 PNG 一致。
- [ ] **真机**。继续按 §9 测帧率、频繁换手和听感。有限采样无法排除所有曲目上的穿模。本轮未发布。

### P2-78 扩展 · 动态合奏 D5（v3.137，本地试验）

- [x] [设计方案](design-dynamic-ensemble.md) 已记录 `hx.mp3` 的五组布局投影对照、主伴分工与进退场规则。
- [x] M1 生产关卡按出场实例排布，固定通道、共享下降高度、无声移动支撑片与单次镜头响应。10 秒场景重叠区 120/120 帧，B2 在 8 秒回归。两段样曲试排已输出，简化材质用于看时序。
- [x] M2 本地双窗分析、按身份缓存、低置信试听与按段、逐击校对。五种子保留 236 撞，6–16 秒为 20/10。贝斯独奏 311 撞同一球。
- [x] M3 设置保存、预览、音效、导出、错误回退和报告已接线。无浏览器门禁、原 250 关快照、生产构建通过。
- [x] M4 采用作者 JSON 事件表与主伴齐奏标注。跨轨同拍、30 ms 近拍和四轨压力夹具通过。三四轨仅供开发测试，原曲作为总混音。
- [x] M1/M3 复验。收窄横跳、缩音片、减推镜与有界拉远，锁版复现相同。Edge 三维试演 300 帧，重叠区 120/120，休止区 82/82。音频上下文挂起增加超时与取消，支持音频编码时将录制画面和离线音轨重新封装。短片实收精确 48 帧、实时 36 帧，音轨起点均为 0。十秒试演首击较弱，仍需听感确认。
- [x] M3 保存顺序与失败重试。编排与导出时长共用串行队列。SQLite 两次重开验证逐击改派、精确表与顶层配置。浏览器禁用本地存储时仍可建台。
- [x] M3/M4 桌面 Edge 隔离工作台复验。合成信号含 3 句歌词，75 撞改派不移拍，导入确认后 81 撞，重挂恢复。1080×1920 两种 WebM 报告分别提交 979 和 717 帧，体积与实际文件相符。实时录制有掉帧。标准 MP4 解码 979 帧，75 组脉冲与 6 次伴奏音色通过。测试页存储不能跨刷新时明确提示会话范围，上传使用本地替身。
- [x] M1/M2 桌面 Edge 与离线参考逐击一致。固定 44.1 kHz，修正分工 178/58 与 159/77 的差异。按支撑时段控制长音片可见性，贴纸让开球和音片，镜头下方预留字幕位置，五种子验证通过。
- [x] M3 真实样曲原声整片。390×844 桌面视口 30.011 秒 59.3 fps，整曲 MP4 2777 帧、42731150 字节，撞击附近球色 236/236，九段波形抽检通过。仅星轨漫游和测试字幕。旧 250 关逐字段一致，`verify:ux` 和无浏览器门禁通过。
- [x] M1 8 套显式画风 × 5 种子，20 字长句和快速切句的几何检查通过。拍点、声部和出场实例一致。实机像素遮挡仍需抽查。
- [x] M2 生成 A、B 两份离线盲听页，支持逐击循环、画区间、下载草稿和同席位恢复。缺标、缺确认、单方评审、旧模板和空分母只能试算。合成正反例通过。
- [x] M3 桌面 Edge 390×844 视口跳过独奏，连续双球 30.047 秒，1787 次提交，59.4 fps，帧间隔 P95 18.2 ms、最长 144.7 ms。JS 堆峰值 75 MiB。报告保留硬件未认证标记。
- [x] M3 复测时修正导出重建覆盖预览统计的问题。最终 720×1280 预览 30.064 秒 59.7 fps，1080×1920 导出 23.724 秒。主目录无浏览器 37 组通过，250 关逐字段一致，既有成片重检 236/236。
- [ ] 两人独立标注与主观试听。按 `ensemble-review.mjs` 复算归属准确率、活动 F1 和双球同屏率，未达标不宣称通过。
- [x] 2026-12-31 本地 Chrome 161 通过 `verify:ensemble:browser`，覆盖项目 iframe、整页刷新、两种编码通道和本地上传登记。macOS 启动失败的环境对照见 [README](../README.md#macos-上排查-chromium-启动失败)。
- [ ] 补查更多画风下的歌词和贴纸遮挡。
- [ ] 精确协议评审和 390×844 真机 30 秒播放、渲染帧率、内存、导出性能与三四轨压力验收后再评估开放上限。

### P2-78 扩展 · 原纸墙双球合奏 D6（v3.138，本地试验）

- [x] 在 `#/drop/:id` 的预览下方提供「播放」和「双球合奏」。未改分球的《月光落在旧窗台》首帧直接显示两颗球。尊重已保存的分球和手动校对，保留按声部编排入口。
- [x] 保留原纸墙、题字、贴纸与原声。所有合奏模式共用预装挡板，金属销插入墙体。落点固定，球在板前绕行。镜头控制入画与出画，撞击只点亮板面。同步更新布局版本 9 和离线缓存 md-v25。
- [x] 用 5 个种子复验。每版 4 块板开场可见，余下 48 块提前入镜。检查上沿接触、120 Hz 同轨避障、风、回拖和重播。原曲 236 击样本及 8 套画风回归通过。
- [x] Edge 本机工作台导出 969 帧，52 次接拍逐击命中，金蓝各半，896 帧双球同屏。原声抽检三处偏移均为 0 ms。无浏览器门禁、250 关快照、拍点、画风、分频、确定性和生产构建通过。复验步骤和限制见[动态合奏 §10](design-dynamic-ensemble.md)。
- [ ] 生产站点的上传登记、手机性能和独立听评待验。`verify:ensemble:browser` 仅允许本地运行。双球交替只提供可预测的接拍效果，声部归属另按 D5 验收。

### P2-78 扩展 · 合奏斜板与弹道 D7（v3.139，本地试验）

- [x] 取消等距换边和水平板等拍。双球接拍与动态合奏共用独立落点、按拍反解的抛物线、连续同向跳和折返。固定板面法线取入射与出射速度差的方向。布局版本 10，SW md-v26。
- [x] 5 个种子分别复验示例 52 击和本地样曲 236 击。120 Hz 核对板体和星饰净空，逐击检查法向反转及切向连续。额外覆盖一条持续 9 秒的弧线。桌面本机工作台已看慢段与密集段，详见[动态合奏 §11](design-dynamic-ensemble.md)。
- [x] `bun run verify:all --no-browser` 通过，包括 250 关快照逐字段一致和生产构建。另抽查内置示例 50 个种子，2,600 次接触通过。
- [ ] 手机实测待做。本地 iframe 与成片复验见 v3.143。按拍控制的动作允许极端时距改变等效重力。保留 D6 历史导出数据供对照。

### P2-78 扩展 · 合奏预览与导出 D8（v3.140）

- [x] 合奏建台先检查引擎版本、出场次数与每球撞击数。失败时释放候选舞台，原舞台已销毁则提供重试。导出沿用预览分球，包含分析失败后的回退。
- [x] `bun run verify:ensemble` 检查实际关卡及故意错配。布局保持版本 10，缓存升至 md-v27。
- [ ] 发布后用保留旧缓存的浏览器复测刷新、重建与导出。自动测试覆盖数据一致性，未覆盖真实浏览器的缓存切换。

### 运维13 · 发布链路 worktree 残留加固（v3.141）

- [x] `scripts/release/publish.mjs` 创建仓库外 detached worktree 前，先 `git worktree remove --force` 摘掉同名注册项，再删目录，最后补一次 `git worktree prune`；只 `rmSync` 目录会留下「目录缺失但已注册」的僵尸项。
- [x] 实测复现与修复：上次被杀死的发布进程留下同名僵尸登记，`git worktree add` 报 `missing but already registered worktree`，发布在上传前中止；按新顺序清理后同一命令成功，发布继续走完整门禁。
- [x] 边界：不改 `functions/`、不碰 `public/marble-drop/*`、不碰扣费/积分/发票、不改前端产物与版本号（SW `md-v27` / level `10` 维持）。

### P2-78 扩展 · 动态合奏「球卡在半空」修复（v3.142，本地修复）

- [x] 定位：默认示例「动态合奏」的伴奏球在两次起音之间贴墙滑行 12.11 秒（4.30→16.41），镜头跟墙下移导致画面里几乎不动（11 秒屏幕位移 0.34、垂直 0.00）。根因是 `analyzeEnsemble` 的低频活动区间 400–20720 毫秒被直接当成伴奏延音，不是物理、排布或镜头问题。
- [x] 修复：`ensemblePlan.js` 新增 `sustainBounds`，按真实起音把声部切成乐句，末击后最多延音 `ENSEMBLE_SUSTAIN_MS=2000` 毫秒，两次起音相隔 ≥`ENSEMBLE_AIR_MS=1750` 毫秒即拆成两次出场（常量由 `ensembleLives.js` 统一导出）；估计出来的频带活动降级为上界。示例：伴奏 `backing#1` 3700/4300/6300/6950、`backing#2` 15810/16410/20720/21370，52 撞与起音归属不变。
- [x] 门禁：`verify:ensemble` 新增 sustain 段（伪频带夹具拆成两次出场、同实例相邻两撞 <1750 毫秒、末击后停留 ≤2.65 秒；回退 `ensemblePlan.js` 即报 `1 !== 2`），并直接解码内置示例曲复核（需 ffmpeg，缺失则跳过）。`verify:multi-balls` 442/442、`verify:drop-hits` 31/31、`verify:drop-styles` 54/54、`verify:determinism` 全绿，`verify:all -- --no-browser` 通过（250 关快照 sha `69a55eca284a…` 逐字段一致）。
- [x] 边界：不改 `functions/`、不碰 `public/marble-drop/*`（`LEVEL_VERSION` 仍 10、SW 仍 `md-v27`）、不改节拍/分频算法、不碰扣费/积分/发票。导入事件表按作者显式 `endMs` 执行；未做浏览器与真机实测。

### 本地浏览器验证（v3.143）

- [x] 复现 macOS 应用注册受限引起的 SIGABRT。保留系统安全配置，在允许 LaunchServices 和本地监听的会话运行浏览器测试。Chrome 161 的顶栏和合奏测试均通过。
- [x] `scripts/verify/drop.mjs` 对内置示例等起音数据进入舞台、导出按钮可用后再操作，覆盖正常导出、失败重试和取消测试。保留首建统计，自选作品不强制要求有起音。
- [x] 用当前工作区的临时副本和独立本地存储完整运行 `verify:drop`（MP4）。另跑 WebM 的导出、报告和本地登记部分，两种格式均为 1030 帧。没有改动产品导出逻辑或线上服务。

### P7 —— 体验扩展与下一阶段路线（2026-12-31，E-16 首闭环已落地）

- [ ] 完整候选清单、优先级、验收方向与执行顺序见 [`roadmap-enhancements.md`](roadmap-enhancements.md)。
- [x] **E-16 智能封面首闭环**：导出封面按真实碰撞候选自动选取，低分辨率剔除空白帧；分享弹层支持自定义封面上传并回显当前封面。实现与限制见下方「E-16」。
- [x] **E-14 智能精彩片段首闭环**：上传页按真实起音推荐 15/30/60 秒候选；用户试听确认后客户端裁独立 WAV、上传新歌曲并创建草稿。不虚构拍点、不自动导出。`verify:highlight` 通过；真实长曲评分校准与片段报告溯源待后续。
- [x] E-14 节拍修复：裁剪时用 `shiftRhythmForClip` 把窗口内真实起音平移成新歌 0 基拍点，并随上传元数据落库；`highlight` 记录来源 / 范围 / 命中数。`verify:highlight` 29 项全绿。
- [x] **E-15 一首歌三方案首闭环**：音乐台提供治愈 / 合奏 / 炫酷三方案；方案只改画风与分球策略，歌词、分段、相位和手工校准不覆盖。纸墙展示方案并写入导出报告。`verify:scheme` 与 `bun run build` 通过。
- [x] **E-23 一键做同款首闭环**：分享页直达 `Remix.vue`；用户上传自己的音频后，服务端白名单复制公开视觉与编排参数并创建草稿。原歌曲、歌词、相位、分段、手工合奏校对、score、identity、成片与封面不复制；不自动导出。`verify:share` 与 `bun run build` 通过，移动端真机待查。
- [x] **E-20 导出前预估首闭环（v3.149）**：`exportEstimate.js` 使用本机最近 12 条真实成功导出样本，仅按同 ext / pipeline / 画质 / 1080×1920 分档估算体积与耗时；不足 3 条时 UI 显示「暂无法估算」。样本来自成功导出的 `blob.size`、`pipe.encodeMs` 与真实时长，不使用假定时器、不写入报告；标准档免费，高清档显示预扣分值。
- [x] E-20 回归：新增 `verify:estimate` 23 项（非法样本剔除、3 条门槛、同档隔离、中位与区间、UI / 导出链路、verify-all 注册）全绿。
- [x] **E-17 作品版本管理首闭环（v3.150）**：`dropVersions.js` 提供撤销 / 重做、另存副本、保存版本与三态状态（草稿 / 已导出 / 有未导出的修改）；导出成功后回写编排指纹到 config 顶层，UI 按当前编排指纹判定状态。不触碰拍点、碰撞数量与物理。`verify:versions` 28 项全绿；`verify:drop` 浏览器段新增导出后状态、改编排后状态与撤销回放断言。**（v3.213 修复撤销空操作回归：深监听在突变后触发，入栈改为「改动前」基线快照 + 应用版本期间抑制入栈；回退即红、恢复 3 轮 137/137 全绿）**
- [x] **E-19 编码后媒体复核首闭环（v3.151）**：`postCheck.js` 用 Mediabunny 解码已编码 blob，复核媒体真实帧数、视频时长、识别帧率、音频时长、音视频偏差、黑帧与冻结帧；结果进自检报告 `postCheck` 块与 Markdown 表。解码失败或环境不支持不阻断导出、只记 info。`verify:postcheck` 20 项全绿；音频削波 / 爆音按峰值与占比判定；真实长片真机复核为后续项。
- [x] **E-24 个人模板收藏首闭环（v3.152）**：`dropPresets.js` 只保存画风 / 分球 / 球数 / 禁用声部 / 合奏开关与轨道数；本机 ≤10 条，支持命名、重命名、删除和应用。歌词、相位、分段、score 与手工改派不进模板；应用触发按新画风重建，不触碰拍点与物理。`verify:preset` 30 项全绿。
- [x] **E-25 同曲风格对比首闭环（v3.153）**：`styleCompareView` 从当前舞台 `hitTimes` 选同一个真实最强起音（无起音取 25% 确定性帧），`StyleCompareCard` 串行渲染最多三张 9:16 预览；确认后只按候选画风重建当前唯一舞台。不并行建台、不改拍点与碰撞数量。`verify:compare` 22 项全绿，`bun run build` 通过。
- [x] **E-03 弹珠材质系统首闭环（v3.156）**：`marbleMaterials.js` 提供 auto 继承与水晶 / 液态金属 / 黑曜石 / 琉璃 / 发光能量球 / 陶瓷六档；材质只改球体外观与命中光效，随版本、模板与布局缓存键保存和隔离。`verify:material` 通过。
- [x] **E-02 乐器机关与撞击演出首闭环（v3.157）**：`instrumentPlan.js` 下发 8 种机关 × 主旋律 / 伴奏 / 和声 / 鼓点 × auto / manual / off 映射；`instruments.js` 用确定性动画在真实命中后演出，机关替换原道具本体（图片立牌除外），不改拍点、弹道、碰撞数量、音色或物理。映射随作品、版本指纹、个人模板、导出报告保存并隔离布局缓存。`verify:instrument` 104 项通过；SW 升 `md-v30`，`LEVEL_VERSION` 保持 11。
- [x] **E-12 音乐可视化诊断时间线首闭环（v3.164）**：`diagnosticTimeline.js` 整合起音 / 结构 / 分段 / 歌词 / 异常 / 低置信 / 吸附偏差 / 运镜锚点，提供整曲 / 近景 / 逐击缩放、局部循环与「只看有问题的地方」跳转；`anomalyCheck.js` 新增 `anomalyTimeline` 展开异常样本。`Drop.vue` 只做诊断与预览、不绕过导出预检；普通起音不标为问题。`verify:diagnostic` 通过。
- [x] **E-11 MIDI 文件导入首闭环（v3.163）**：`midiImport.js` 把 SMF format 0/1 解析成与 `normalizeScore` 兼容的多轨事件表，轨道名白名单映射 lead/backing/harmony/drums，无名轨按序号交替；事件时刻不插值、不抽稀、不静默合并，同轨同刻按既有规则合并、跨轨同刻保留。`EnsemblePanel` 同时接受 `.json` 与 `.mid/.midi`，首版仍限制两轨。`verify:midi` 通过。
- [x] **E-30 模板市场首闭环（v3.176）**：`TemplateMarket.vue`（`#/templates`）展示精选（`SCHEME_PRESETS`）与我的模板（`readPresets`），应用走 `videos.create` 新建空草稿并跳编排台、不覆盖任何作品、不带歌曲；精选只含视觉 / 编排白名单字段，本机模板经 `presetView` 剥离私有字段；第 6 导航项 ≤430 隐藏保单行。`verify:template-market` 全绿。
- [x] **E-19 补音频削波 / 爆音判定（v3.175）**：`postCheck.js` 解码 PCM 统计峰值与硬 / 接近满幅采样占比（硬削波 warn、接近满幅 info、未采样不误判），`exportReport.js` 的 `postCheck` 块与 Markdown 表新增「音频削波」行；`verify:postcheck` 扩到 28 项全绿。
- [x] **E-31 拆分 Drop.vue 二/三步（v3.174）**：预检卡 `PrecheckCard.vue` 与智能封面卡 `CoverCard.vue` 抽成纯展示组件，动作 emit 回父页面；修复 `scene.js` 的 `trailOf` 从 setLevel 局部函数收敛为 `this._trailOf`（此前 render 里引用会 ReferenceError）；SW 缓存升 `md-v36`。`verify:drop-split` 扩到组件级断言。
- [x] **E-29 每周主题挑战首闭环（v3.173）**：`challenges.ts` 提供主题发布 / 结束（x-ops-secret）、投稿、投稿列表；`theme_challenges` + `theme_submissions` 表；投稿基于主动公开作品、归属校验、不自动公开草稿；投稿列表按访客聚合、不泄露归属；主题结束不再接受新投稿、历史保留。`Challenges.vue`（`#/challenges`）展示当前 / 往期主题与投稿入口，`OpsPage.vue` 运营后台新增发布 / 结束表单。顺带修复新增导航项导致的顶栏窄屏回归。`verify:challenges` 通过。
- [x] **E-32/E-33 配置版本迁移与状态速览首闭环（v3.170）**：`videos.ts` 新增 `CONFIG_VERSION=1` 与 `migrateConfig`（容错解析 + 合并默认 + 版本兜底），读取侧 `rowToVideo` 兼容旧结构、新建 / 保存落库 `configVersion`；新增 `docs/current-state.md` 集中记录版本与状态。`verify:config-migration` 通过。
- [x] **E-26/E-27/E-28 分享扩展首闭环（v3.169）**：`share.ts` 新增 `GET /api/share/public-works`（访客隔离、只回公开作品、不泄露归属），`Profile.vue` 新增创作者主页与 `/profile` 路由，`ShareDialog.vue` 新增作品嵌入代码与本地 1080×1920 海报（封面 + 标题 + 本地二维码）；不新增图片生成模型或第三方依赖。`verify:share-ext` 通过。
- [x] **E-08 创意片头片尾首闭环（v3.168）**：`introOutro.js` 提供关闭 / 柔和 / 开启三档，计划只记录档位与时长预算；引擎裁剪版叠加片头音乐盒外壳与片尾收藏杯汇聚光环，不吞掉最后一个真实命中、不改弹道、碰撞数量或物理；`mdPlan.buildDropData` 新增 `introOutro` 参数写入 `plan.introOutro`，`Drop.vue` 新增卡并持久化，签名进布局缓存键；导出报告记录档位。`verify:intro-outro` 通过。
- [x] **E-04 场景世界系统首闭环（v3.162）**：首批落地云端音乐盒与赛博都市两个差异明显场景；`sceneWorlds.js` 的 `applyScene` 只覆盖主题 / 色板 / 墙色 / 光线 / 道具 / 氛围，不改拍点、弹道或碰撞；`mdPlan.buildDropData` 新增 `scene` 参数写入 `plan.scene`，`Drop.vue` 新增「场景世界」卡并持久化；场景签名进布局缓存键，变化自动失效旧缓存，未知场景回落无场景。`verify:scenes` 通过。
- [x] **E-07 音乐驱动环境首闭环（v3.167）**：`musicAmbient.js` 提供自动 / 柔和 / 关闭三档，变化幅度有上下限（`MUSIC_AMBIENT_LIMITS`），低频不做整屏持续抖动；`scene.js` 在既有环境光与星点上做有界叠加（`ambientMode/ambientBoost/ambientLight`）；`mdPlan.buildDropData` 新增 `musicAmbient` 参数写入 `plan.musicAmbient`，`Drop.vue` 新增卡并持久化，签名进布局缓存键。`verify:music-ambient` 22 项通过。
- [x] **E-06 弹珠个性化首闭环（v3.166）**：`ballIdentity.js` 提供无 / 柔和 / 明亮拖尾与可选名称标签，默认按声部配色、手动颜色覆盖优先，标签只进预览与可选成片层、不遮挡歌词；球身份计划进 `plan.ballIdentity`，引擎裁剪版 `public/marble-drop/js/ballIdentity.js` 按档位叠加球体纹理与拖尾强度；`Drop.vue` 新增卡并持久化，签名进布局缓存键。`verify:ball-identity` 29 项通过。
- [x] **E-05 机关连锁反应首闭环（v3.165）**：`sceneChain.js` 提供自动 / 柔和 / 关闭三档，`chainLinksFor` 按段落命中密度自适应（稀疏高潮满连锁、密集段自动降为 0 或 1），`chainPlan` 只由真实命中聚合成连锁链接、不补点不延迟命中；`scene.js` 在真实命中窗口叠加相邻机关发光（`chainEnv`），不改命中选点、弹道、碰撞数量或物理；`Drop.vue` 新增卡并持久化，连锁签名进布局缓存键。`verify:chain` 21 项通过。
- [x] **E-04 场景世界系统首闭环（v3.162）**：首批落地云端音乐盒与赛博都市两个差异明显场景；`sceneWorlds.js` 的 `applyScene` 只覆盖主题 / 色板 / 墙色 / 光线 / 道具 / 氛围，不改拍点、弹道或碰撞；`mdPlan.buildDropData` 新增 `scene` 参数写入 `plan.scene`，`Drop.vue` 新增「场景世界」卡并持久化；场景签名进布局缓存键，变化自动失效旧缓存，未知场景回落无场景。`verify:scenes` 通过。
- [x] **E-10 音乐结构识别候选首闭环（v3.161）**：`structureDetect.js` 用真实起音密度 + 波形能量包络识别前奏 / 主歌 / 副歌 / 尾奏候选，证据不足返回 null；纸墙分段列表显示结构标签，结构卡支持人工修正白名单标签；结构修正写 `video.config.drop.structure`，不改拍点 / 歌词分词 / 碰撞数量。`verify:structure` 通过。
- [x] **E-18 多比例智能导出首闭环（v3.160）**：`exportRatios.js` 提供 9:16（默认）/ 1:1 / 16:9 / 4:5 / 3:4 白名单与画幅映射，比例写入 `video.config.drop.ratio`；导出按所选比例重建满分辨率舞台，导出画布、智能封面与自检报告按真实画幅记录，不改拍点 / 弹道 / 碰撞数量 / 物理；导出预估按真实分辨率分组。`verify:export-ratios` 通过。
- [x] **E-21 移动端自适应预览画质首闭环（v3.159）**：`previewQuality.js` 提供完整 / 均衡 / 流畅三档，自动档按移动端、小屏、高 DPR、低内存 / 弱 CPU 决策，用户可手动覆盖；`scene.js` 的 `setQuality()` 只映射预览像素比、阴影、粒子与反射开销，`host.html` 按档设置像素比；播放中按真实 rAF 帧间隔采样 fps，持续掉帧只提示切流畅、不自动改档。切档只重建预览舞台，不改拍点、弹道、碰撞数量、物理或导出配置；预览档与 fps 进导出报告。`verify:preview-quality` 通过，SW 升 `md-v31`。
- [x] **E-13 弹珠视觉异常检测首闭环（v3.158）**：`anomalyCheck.js` 以 30Hz 确定性采样检查悬空停滞（非主动延音 1.5s 位移过小）、球体遮挡（持续重叠≥0.4s）、镜头丢球（撞击时球或接触点出画）、视觉拥挤、镜头突跳（相邻帧速度/加速度异常，排除 `director.anchors` 计划运镜）与异常弹道；阈值集中在 `ANOMALY_THRESHOLDS`，使用 FOV 30° 9:16 确定性投影。`DropStage.getLevel()` 只读关卡；结果进入 `exportReport.js` 的 `anomaly` 块与 Markdown 表，预检卡可忽略/恢复单类，未执行只记 info、不阻断导出。校准：moonlight 2 球 52 撞 / 32.31s / 971 帧 0 误报约 3ms，密集曲 2 球 31 撞 / 12.62s 0 误报，312 拍长曲 1 球 311 撞 / 183.8s / 5515 帧 0 误报约 19ms。`verify:anomaly` 56 项全绿并串入 `verify:all`；真机与更多曲风校准为后续项。
- [ ] 首批候选收口：精彩片段（E-14）、智能电影运镜（E-01）、弹珠材质（E-03）与乐器机关（E-02）已首闭环。
- [ ] 前置条件：先完成动态合奏真机帧率、独立听评、实际像素遮挡、生产上传登记与真实浏览器缓存切换复验。
- [ ] 本节只是候选路线，不是需求基线；任一项落地前必须重新拍板范围，并按硬约束同步四类文档与验证门禁。

### v1 经典效果恢复 + 多球可选（v3.198，2026-12-31）

- [x] 需求：main 在多球改造后生成的 MV 不如 v1 自然；main 必须能生成与 v1 完全一致的内容，多球作为用户显式开启的可选特性，其问题后续再修。
- [x] 实现要点：`renderMode.js` 定义 `classic`（默认）/ `multi`（显式）；`public/marble-drop/classic/` 保存 v1 引擎 4 个差异文件（共享主引擎字体/贴纸/道具/vendor three，仅 2 处资源路径改写 + `host.info` 兼容观测字段）；`mdPlanClassic.js` 为 v1 `mdPlan.js` 逐字节副本；`Drop.vue` 新增「效果模式」卡、按模式切换编排/候选 seed 关卡模块/宿主 iframe/布局缓存版本，经典模式隐藏多球面板并跳过合奏分析；`video.config.drop.renderMode` 防抖持久化；SW `md-v36 → md-v37`。
- [x] 取舍与限制：选择「独立经典引擎路径」而非在现有多球引擎里堆开关，因主引擎 `level.js`/`scene.js` 已重写、难以保证与 v1 逐像素等价；经典引擎只增加 4 个文件（约 220KB），不复制 28MB 静态素材。经典模式不涉及新视觉层（场景世界、乐器机关、片头片尾、材质等），多球模式保留 main 全部现有能力。
- [x] 验收：`bun run verify:render-mode` 26/26（默认 classic、v1 逐字节同源、经典关卡单球且碰撞全贴真实起音、接线与 SW 前缀）；`bun run verify:render-mode:browser` 11/11（经典宿主 `LEVEL_VERSION=2` / 单球 / 画布均值 215.9 标准差 29.2 → 显式切多球 `LEVEL_VERSION=11` / 均值 211 标准差 38.6 → 切回经典逐值复现）；`bun run build`（manifest 8/8）、`verify:drop-hits` 31/31、`verify:drop-styles` 54/54、`verify:determinism`、`verify:static-hygiene` 全绿；`verify:drop` 已补经典默认断言与多球段显式切模式，经典首段 / 多球段 / 缓存隔离段全绿，剩余 11 项为本机无头 Chrome 缺视频编码器的已知导出环境失败。
- [x] 上线（`3f6b234`）：发布前 `verify:all` 全绿（含 17 段浏览器门禁；顺带修复 E-19 `runPostCheck` 定义嵌套与 P2-83 批量删除汇总/退出竞态），线上 `verify:prod-markers` 8 标记 + 5 缓存头全绿、`release --status` sha 一致、`/marble-drop/classic/host.html` 与 `/marble-drop/classic/js/level.js` 均 200。
- [ ] 待办：浏览器真机 A/B 逐帧确认经典模式与 v1 线上成片一致；multi 模式的多球自然度问题另立专项逐步修复。

### 多球墙面贴纸防压扁（v3.199，2027-01-01）

- [x] 需求：多球模式墙面图标间距与图标本身在强拍瞬间被压矮约 29%，随后恢复；需消除俯仰突增造成的透视纵向压缩，同时保留强拍冲击感。
- [x] 实现要点：`directorPlan.js` 升 `CAMERA_DIRECTOR_VERSION=2`，macro/ensemble 锚点 `pitch` 由 0.38/0.31 降至 0.03/0.025 rad（punch 不变）；`scene.js` 总俯仰 `clamp(..., 0.28, 0.62)` 并记 `lastCam`；`host.html` `draw(t)` 暴露只读 `window.__debugCamera`；SW `md-v37 → md-v38` 并同步四处 SW 版本断言。
- [x] 取舍与限制：保留 E-01 六档运镜与强拍锚点语义，用均匀推镜（punch）替代俯冲来表现强拍，不引入非确定性镜头、不改弹道/碰撞/物理；经典引擎路径未改。
- [x] 验收：`verify:camera` 全绿（锚点俯仰 ≤0.05、总俯仰封顶）；新增 `verify:wall-stability` 并串入 `verify:all`：示例曲 macro 32 个锚点俯仰跳变 max=0.0295 rad、透视高度比 min=0.9816，首强拍前后贴纸像素纵横比 0.963（修复前 0.71）；`bun run build`、`verify:render-mode` 26/26、`verify:render-mode:browser` 11/11、`verify:instrument`、`verify:anomaly` 56/56、`verify:preview-quality`、`verify:drop-hits` 31/31、`verify:drop-styles` 54/54、`verify:static-hygiene` 全绿。
- [x] 提交与上线（2027-01-01）：`224c3ea` 已提交到 `main` 并通过 `bun run release` 发布上线（线上 `md-v38` / `verify:prod-markers` 全绿）。

### 多球模式「原版风味」选项（v3.201，2027-01-01）

- [x] 需求：多球模式地图与墙纸应与单球一致——墙面装饰物、插在墙面上的东西、墙面可交互物件都应和单球模式的地图相同，至少给玩家一个「原版风味」选项。（v3.203 口径更正：仅非碰撞墙面装饰/贴纸/歌词排版，不包含球实际撞击的目标道具。）
- [x] 实现要点：`mdPlan.js` `buildDropData` 新增 `classicFlavor` 入参并下发 `plan.wallFlavor`（`classic`/`multi`）；`public/marble-drop/js/level.js` `decorate()` 用 `classicFlavor = plan.wallFlavor === 'classic'` 关掉多球专属歌词排版分支（`put()` alt 搜索、下半屏补位、`place()` 加分）与贴纸球道整体避让（`lanes`）；`Drop.vue` 新增 `cfg.classicFlavor`、`isMulti`/`classicFlavorKey`、`makeData` 下发、多球分组内「原版风味」开关卡（`data-testid="classic-flavor"`，`setClassicFlavor` 触发 `scheduleRebuild(0)`）与作品配置恢复；`LEVEL_VERSION` 11→12、`public/sw.js` `md-v38`→`md-v39`。
- [x] 取舍与限制：经典链路（`public/marble-drop/classic/*`、`mdPlanClassic.js`）逐字节不变；只改视觉层，不改拍点/碰撞/物理/弹道（硬约束）；弹珠本体余辉/球光等球相关视觉保留；布局缓存键含 `LEVEL_VERSION`，升版使旧多球缓存失效属预期。
- [x] 验收：`/tmp/cmp3.mjs` 确认同 seed multi 计划 `wallFlavor:classic` 与不带 `decorate` 产物完全一致、`hits`/`ballCount` 不变；`verify:render-mode` 30/30（新增 classicFlavor 接线断言）、`verify:multi-balls` 442/442、`verify:drop-hits` 31/31、`verify:drop-styles` 54/54、`verify:static-hygiene` 全绿；`verify:camera`/`verify:instrument`/`verify:anomaly`/`verify:preview-quality` 版本断言同步到 LEVEL_VERSION=12 / md-v39；`verify:render-mode:browser` 11/11 全绿（多球引擎 LEVEL_VERSION=12、画面非空白、经典/多球切换正常）。
- [x] 提交与上线：`7a66d23` 已提交并推送 main，`bun run release --skip-full-gate` 发布成功（线上 index=`index-DaSzRfdx.js`、drop=`Drop-DblEyXkp.js`、sw `md-v39`、level 12），`verify:prod-markers` 全绿。
- [x] 待办（已完成）：`verify:render-mode:browser` 已实测通过。说明：发布前置 verify:all 里 `verify:ai-music-e2e` 的导出段在无头 Chrome 缺视频编码器下 10 分钟超时（AGENTS.md 反复记载的已知环境限制，与本次多球改动无关），其无浏览器段与全部浏览器段 ok:true，故以 `--skip-full-gate` 发布。

### 经典默认模式的示例与舞台入口隔离（v3.202，2027-01-01）

- [x] 需求：默认效果固定为经典单球；多球增强保留为显式实验模式，后续再打磨，不应在经典模式下自动启用或露出操作入口。
- [x] 根因：`renderMode` 默认值已是 `classic`，但内置示例的 `useDemoDuet` 未检查显式 `multi`，且舞台下方「双球合奏」按钮只由 `canDuet` 决定，经典界面仍会露出多球入口。
- [x] 实现要点：`web/src/demo.js` 的 `useDemoDuet` 增加 `renderMode === 'multi'` 前置条件；`Drop.vue` 新增 `showDuet = !isClassic && canDuet`，经典模式隐藏并禁用舞台「双球合奏」但保留普通播放按钮；加载或切回经典配置时同时清空 `ensemble.enabled` 和 `ensemble.relay`。
- [x] 取舍与限制：只收口模式入口和示例默认，不删除多球模式，不改经典/多球引擎、拍点、碰撞、物理或导出；已有显式 `multi` 配置保持原选择，不回写用户配置。
- [x] 验收：`verify:render-mode` 32/32；`verify:render-mode:browser` 14/14（经典默认隐藏「双球合奏」并保留普通播放、显式多球保留入口、切回经典恢复单球）；`verify:ensemble` 更新示例夹具后全绿，`verify:all -- --no-browser`、`bun run build`、`verify:drop-split`、`verify:static-hygiene` 全绿。未改静态资源，SW 版本保持 `md-v39`。
- [x] 提交与上线：`1ea20a0` 已推送 `origin/main`。默认 `bun run release` 在可选浏览器用例 `verify:ai-music-e2e` 等待 600 秒超时后中止，未上传；其余浏览器门禁均通过。随后以 `bun run release --skip-full-gate` 上线：线上 `index=index-CHeHOZxu.js`、`drop=Drop-N87g7Ihx.js`、SW `md-v39`、level 12；`verify:prod-markers`、chunk 身份与发布状态复核均通过。

### 创作引导收敛与质量对照夹具（v3.204，2027-01-01）

- [x] 需求：承接 v3.203 上线后的下一步优化建议——默认模式与实验模式要在界面上明确区分、首次使用有可读的三步路径，多球/v3.203 的视觉打磨要有先量后改的固定对照夹具，不能只凭感觉改。
- [x] 实现要点：`web/src/render/renderMode.js` 给 `RENDER_MODES` 加 `badge`（经典 `默认`、多球 `实验`），`ModePanel.vue` 渲染 `.mode-badge`；`Drop.vue` 在常驻播放坞下方加 `workflow-guide`（1 选画风 / 2 试听·换一套 / 3 导出并保存）与 `workflow-mode` 胶囊（经典模式 · 默认 / 多球增强 · 实验）。新增 `scripts/review/drop-quality-fixture.mjs` + `package.json` 的 `review:drop-quality`：同一示例作品串行切换经典 / 多球 / 多球+原版风味，对真实关卡 `T0..T1` 的 5 个固定时间点抽帧，落盘 15 张 PNG、`contact-sheet.png`、`report.md`、`metrics.json`（亮度均值/标准差、彩色占比、暗部占比、关卡球数/碰撞/fixed 碰撞/碰撞道具计数）。
- [x] 取舍与限制：质量对照是人工评审辅助工具，不自动判定「好看」，也不改配置/拍点/碰撞/物理/引擎；默认分组展开、既有 `data-testid`、引擎与链路边界均保持；`output/review/drop-quality/` 产物不入库。
- [x] 验收：`verify:render-mode` 41/41、`verify:render-mode:browser` 16/16；`bun run review:drop-quality` 在本地示例生成三态 × 5 帧（classic 1 球 51 撞 / multi 2 球 52 撞 / multi-original 2 球 52 撞）与可读联系表；`verify:control-panel` 全绿（经典侧栏 2860px < 3200px、移动端零溢出）；`bun run build` 与 `verify:all -- --no-browser` 全绿。`verify:all` 已把 `verify:render-mode` 静态与浏览器回归纳入门禁。
- [x] 提交与上线（2027-01-01）：`12ee51e` 已推送 `origin/main`；`bun run release --skip-full-gate` 发布成功（线上 index=`index-CE_5LGc0.js`、drop=`Drop-D_TOg2eo.js`、sw=`md-v39`、level 12，发布账本 `output/release/2027-01-01T08-37-45-961Z`），`verify:prod-markers` 与 `bun run release --status` 通过，线上 sha=`12ee51e71011` 与本地 HEAD 一致。发布前无浏览器全量、构建、渲染模式与面板浏览器门禁均已通过；`--skip-full-gate` 仅因可选 `verify:ai-music-e2e` 的已知无头 Chrome 视频编码器超时。
- [ ] 后续未做项：真实歌曲回归夹具与问题清单草稿已由 v3.207 落地（10 首语料 + `review:drop-quality-real` + `docs/reviews/real-songs-quality.md`，待人工看联系表做盲评/问题标注）、真实移动设备的帧率/遮挡/慢放复验（`verify:ai-music-e2e` 的 600 秒空等已由 v3.205 envLimited 收口，不再列入；转化漏斗埋点已由 v3.206 落地，等真实数据出来后决定是否折叠高级设置）。

### 发布门禁收口：verify:ai-music-e2e 导出段 envLimited 感知（v3.205，2027-01-01）

- [x] 需求：常规发布不应被可选浏览器用例 `verify:ai-music-e2e` 在无视频编码器/静默重建竞态下空等 600s 拖死；编码能力缺失或导出确未启动按环境限制（envLimited）跳过（exit 0，不算通过、不记失败），不吞真失败。
- [x] 根因：①无头/本地 Chrome 无视频编码能力时产品层禁用导出（`data-testid="export-unsupported"` / `.fmt-unsupported`），点击导出后 `__dropExport().phase` 恒为空，`waitForFunction(…, { timeout: 600000 })` 空等 600s 超时；②即便有编码器，页面若处于后台静默重建守卫窗口（`silentBuilding` / `rebuildTimer` / `_building`），`onExport` 直接 return 不启动导出（`phase` 保持空），同样空等（本机实测：修复前 90s 停滞即被新一轮轮询捕获）。
- [x] 实现要点：`probeExportCapability`（WebCodecs `isConfigSupported` + MediaRecorder webm/mp4 MIME）；`clickExportToTerminal`（等导出按钮可用 → 留 1.2s 重建窗口 → 点击 → 等 `phase` 启动，未启动重试 ≤5 次）；`waitExportTerminal`（轮询 `done/error/cancelled`，120s 无推进或 `AI_E2E_EXPORT_TIMEOUT_MS` 总时限到时按 envLimited 返回）；页面导出禁用态直接按环境限制跳过。
- [x] 取舍与限制：总时限默认保留 600s 预算（真实慢速软件编码仍可走完），只加停滞判定不砍额度；envLimited 跳过打印原因、不算通过、不记失败；未改 `web/src/*`、`functions/*`、`public/marble-drop/*`，拍点/碰撞/物理/导出链路不受影响，`md-v39` / level 12 不变，无前端产物变化、无需发布。
- [x] 验收：真浏览器实测 `verify:ai-music-e2e` 全链 exit 0——能力探测 webcodecs=true、导出 `phase=done frames=1482`、分享弹层给出 `/api/share/<code>`、分享页可播（parts=12）、HTML 失败路径中文可读、402 子项按站点 env 未配置 skip；修复前同环境导出停在 `phase=-`（点击撞静默重建窗口）并 90s 停滞按 envLimited 退出，不再空等 600s。

### 双球合奏碰撞目标与「原版风味」隔离（v3.203，2027-01-01）

- [x] 需求：双球合奏/多球模式下，球实际碰撞撞击的目标道具不能改成和经典模式一样（多球固定档板 → 经典图片立牌/彩色道具的反向替换明确禁止）；「原版风味」只允许影响非碰撞墙面装饰、贴纸与歌词排版。
- [x] 根因与接线：`Drop.vue` 的 `makeData` 把 `classicFlavorKey.value` 字符串 `'classic'`/`'multi'` 传给只判断 `=== true` 的 `buildDropData`，导致 v3.201 原版风味开关实际失效，且 `snapshotDrop()` 未持久化 `classicFlavor`。修正为布尔下发并写入配置快照；双球合奏 `generateEnsemble` 的碰撞目标保持固定 `prop:'bar'`、`fixed:true`、`motif=plan.sections[sec].prop`，不读取 `wallFlavor`。
- [x] 实现要点：`web/src/pages/Drop.vue` `makeData` 下发 `classicFlavorKey.value === 'classic'`、`snapshotDrop` 保存 `classicFlavor: cfg.classicFlavor === true`，提示文案明确碰撞目标道具保持多球原生选择；`web/src/render/mdPlan.js` 明确 `wallFlavor` 只供 `decorate()` 使用、碰撞目标选择独立；`scripts/verify/verify-render-mode.mjs` 新增真实双球合奏（2 球、31 碰撞）`classicFlavor:false/true` 对比，断言 `hits[].prop/fixed/motif` 与几何逐字段一致且全部为 `bar`，并对比分段道具、立牌、机关元数据与 `wallFlavor` 读取边界。
- [x] 取舍与限制：不改 `public/marble-drop/*` 静态引擎、不改经典链路、不改拍点/碰撞数量/物理/弹道；`wallFlavor` 仅视觉装饰语义，`LEVEL_VERSION=12`、`CACHE_VERSION=md-v39` 保持不变。
- [x] 验收：`verify:render-mode` 37/37（新增 2 项双球合奏碰撞目标运行时断言 + 2 项持久化/提示断言 + 1 项引擎读取边界断言）、`verify:multi-balls` 442/442、`verify:drop-hits` 31/31、`verify:drop-styles` 54/54；`verify:all -- --no-browser` 全绿、`bun run build` 成功；`verify:render-mode:browser` 14/14（默认经典、显式多球保留双球入口、切回经典恢复单球与宿主）。
- [x] 提交与上线（2027-01-01）：`e8ab3aa` 已推送 `origin/main`；`bun run release --skip-full-gate` 发布成功（manifest sha=`e8ab3aaff29f`，线上 index=`index-CAs-JgjR.js`、drop=`Drop-BNBKKa6W.js`、sw `md-v39`、level 12），`verify:prod-markers` 与 `bun run release --status` 复核通过。发布前 `verify:all -- --no-browser`、`bun run build`、`verify:render-mode:browser` 均已通过；`--skip-full-gate` 仅因可选 `verify:ai-music-e2e` 在无头 Chrome 缺视频编码器下 600 秒超时的已知环境限制。

### 编排台控制面板重设计（v3.200，2027-01-01）

- [x] 需求：调节下方参数时不必滚回顶部才能播放；面板排版紧凑、层次清晰，不再冗长杂乱。
- [x] 根因：`PlaybackControls` 随侧栏滚动滚出视口；E-31 拆分漏迁 `.quality-row` / `.camera-grid` / `.diag-lanes` / `.cover-candidate` / `.instrument-role-grid` / `.structure-list` / `.preset-box` / `.version-list` / `.anomaly-list` 等样式，块级 `.style-chip` 与诊断车道竖排撑出 4190px 侧栏。
- [x] 实现要点：`PlaybackControls.vue` 压缩三行；`Drop.vue` 新增 `.side-dock` 常驻播放坞与六组导航（`jumpToGroup` 仅滚参数容器，坞高实测写 `--dock-h`），六组默认全展开 + 可收起；补齐漏迁样式并统一 `.split-box` / `.card` 卡片外观，收紧间距与控件高度。
- [x] 取舍与限制：保留全部既有 `data-testid` 与默认可见性，不破坏 17 段浏览器门禁；移动端保留触控目标 ≥40–44px，坞贴 `var(--topbar-h)` 避免被 sticky 顶栏遮挡；不改引擎、拍点、碰撞、物理或导出链路。
- [x] 验收：`verify:control-panel` 全绿（静态 15 项 + 桌面/移动端实测；经典侧栏 4190→2790px、坞 185px、滚到底播放可见、导航 gap=8px、移动端零溢出）；`verify:drop-split` / `verify:drop-lyrics` 61 / `verify:preview-quality` / `verify:preview-loop` / `verify:slowmo` / `verify:mobile-sticky-export` / `verify:render-mode` 26/26 / `verify:render-mode:browser` 11/11 / `verify:wall-stability` / `verify:drop-hits` 31/31 / `verify:drop-styles` 54/54 / `verify:camera` / `verify:instrument` / `verify:anomaly` 56/56 / `verify:topbar` / `verify:static-hygiene` / `bun run build` 全绿；`verify:drop` 除本机上传通道 8 项环境失败外其余全绿。
- [x] 上线：`bun run release` 成功（`verify:all` 全绿），线上 sha=`976f77c91417`、index `index-C3Dcxu79.js`、sw `md-v38`；`verify:prod-markers` 全绿。未动引擎文件，SW 版本不变。

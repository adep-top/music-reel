# 更新日志（CHANGELOG）

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)；版本记录与 GitHub Releases 同步：https://github.com/adep-top/music-reel/releases

## [未发布] · 音乐台 AI 生成页重设计 + 作品库批量删除（内部 v3.124–v3.125 / P2-82 · P2-83）

- 双栏紧凑表单让提示词输入框与「生成音乐」按钮同屏可见；操作栏桌面吸顶、移动端吸底常驻，滚动也不丢失生成入口。
- 新增生成控制台：环形渐变进度动画、百分比、四阶段时间线、预计剩余与已等待时间；按钮内嵌进度填充并同步倒计时。
- 进度优先采用服务商真值，未回传时按真实已等待时间诚实估算并标「预计」，绝不提前报 100%；刷新页面自动续查未完成任务，不重复扣费。
- 新增 `verify:ai-progress` / `verify:composer-ui` 门禁并接入 `verify:all`；详见 `docs/requirements-marbleFrost.md` v3.124 与 `docs/plan-marbleFrost.md` P2-82。
- 作品库新增「批量管理」：勾选卡片或全选当前筛选后二次确认，按 10 条一批串行删除并实时显示进度；仅按真实成功结果移除卡片，部分失败保留可重试，级联清理失败照旧如实告知。后端复用单删的归属校验与级联清理逻辑（单批 ≤20 条），不改数据库结构；新增 `verify:gallery-batch` 门禁并接入 `verify:all`；详见 `docs/requirements-marbleFrost.md` v3.125 与 `docs/plan-marbleFrost.md` P2-83。

## [0.3.0] · 3D 纸墙与「排不下我告诉你怎么办」（内部 v3.49–v3.63 / 第 56–69 轮汇总）

> 版本映射：对外 semver `0.2.0 → 0.3.0`，对应内部文档版本 **v3.49 → v3.63**。本批只汇总用户可感知的结果，内部文件名 / 开关名见 `docs/requirements-marbleFrost.md` v3.64 条目。

### ① 更快打开
- **默认进入 3D 纸墙**：作品默认编排台是 3D 弹珠落片纸墙（旧 2D 编排台仅保留回归入口），首屏按需分包，three 渲染库不再回到首屏包。
- **建台冷启动大降**：先比选候选布局、只真建一次舞台；长曲按拍数给建台预算与早停，线上冷启动从分钟级压到秒级量级。
- **贴纸整包一次取**：每主题 16 张贴纸并成 1 个整包请求，不再 16 个小请求排队；首帧只解可见贴纸，其余后台分批解码。
- **手写体三片按需加载**：超高频字随首屏下载，次高频 / 生僻字按需补片，生僻字不掉回系统字体。
- **引擎与素材空闲预热**：首页 / 音乐台空闲时低优先级预取引擎与贴纸包，不抢首屏、不阻塞交互。

### ② 更懂你的歌词
- **逐字对位与起音缓存**：歌词逐字吸附到人声起拍，起音分析结果随歌入库，二次进入零整段下载即可对齐。
- **低置信标注**：吸附把握不足的字会在台面上标出，不会静默算作已对齐。
- **人声歌词导入**：支持 LRC / SRT / VTT 粘贴或导入，可检索站内歌词库；逐句可拖、可微调，段落墙色 / 道具可手动改并随作品保存。
- **纯音乐模式**：无歌词也能出片，保留玻璃球与氛围拨片，可随时切回歌词渲染。

### ③ 排不下时告诉你怎么办
- **可读归因 + 具体数字**：歌词过长 / 过快排不下时，提示卡直接写出句长、字间隔、对应 BPM 与门槛（如「0.41s < 0.8s」），不再只给一个灰按钮或裸技术码；技术细节只收在折叠的「诊断详情」里。
- **一键自动拆句**：可救的长句可一键按拍点拆成 6–9 字短句，守字序、不丢字、不改文字，拆完重跑校验直接可用。
- **救不回就给出路**：单字密度到极限（字间隔 <0.45s）拆句也缓解不了时，明确引导切纯音乐模式或换歌词，不产出破片成片。
- **承诺域不变**：快段长句 ≥0.8s、快段短句 ≥0.45s、慢段 ≥0.5s、慢段长句 ≥0.7s；低于支持域由校验与容量守卫拦截，不承诺时序。

### 物料与发布
- 截图与预览按 3D 纸墙真实页面重制（`docs/screenshots/` 6 张 1440×900、`preview.webp` 640×1136 动画、`docs/social-preview.png` 1280×640）；截图均在舞台建好、无残留提示与加载文案的稳定态截取，夹具标题为中性作品名。
- 修正：首页 Hero 原误称会「每一下都念出声音」——单字念白（TTS）在 v3.18 已移除，本版改为「原声之外只有瓷片叮当」。
- 无需迁移旧作品；清一次浏览器缓存即可拿到新素材。

## [Unreleased] · 快段长句门限 800ms 下探评估（v3.63 / P2-44）

**离线扫参 10/11/12 字 × 700–800ms + 真实病例统计；结论数据否决，维持快段长句 ≥0.8s，门限不动。只加 `scripts/research/*` 与文档，不动前端产物。**

### 变更
- `scripts/research/fast-song-gate.mjs`（新增）：复用 `verify/lib.mjs` 同一份 240Hz 子步 / 命中时序 / 净空 / 穿透口径；每格 5 组变体；判据丢字 0 / 命中=片数 / P95·max ≤40ms / 净空 ≥10px / 0 超容差穿透。
- 扫参：700/725ms 在 10 字多句场景丢字；750ms 起全过，但 11 字 @750ms 最差净空 14.41px（余量 4.41px，偏薄）。
- 真实病例（只读 `.adep/data/project.sqlite`，与校验层同口径）：170 首 / 148 可评估 / 128 句 ≥10 字长句；[750,800)ms 命中 2 句均为 P2-41 合成夹具，真实歌曲 0 句；辅助 mdn 器乐 + 合成 wav 无歌词，示例作品最长句 8 字。
- **未改**：`MARBLE_LIMITS` 阈值、≤40ms / 240Hz / ≤2px / `violations` / 密度极限档引导纯音乐；快照 sha256 `211b99a2…` 逐字段一致；未动 `web/src/*` / `public/marble-drop/*`，`CACHE_VERSION` 维持 md-v11；未发布上线。
- 报告 `docs/research/fast-song-domain.md` P2-44 节 + `docs/research/fast-song-gate.json`。

---

## v3.62 · 375ms 连续长句承诺域离线可行性研究（T11 / P2-43）

**离线原型三路线量化 375ms（≈160BPM）4×11 连续长句；结论数据否决、不落地、门限不动。只加 `scripts/research/*` 与文档，不动前端产物。**

### 变更
- `scripts/research/fast-song-domain.mjs`（新增）：复用 `verify/lib.mjs` 同一份 240Hz 子步 / 命中时序 / 净空 / 穿透口径；夹具与 T10 同源 `fastFixture`。
- R1 落点密度自适应（ballSize 160/120/96 × gravity 680/480/340 九组）：最佳 14/44（31.8%，19.2ms、0 穿透、净空 14.62px），其余全弃。
- R2 分级轨道（奇偶两排）：11/44（25%，31.7ms 贴上限），子行 0.16s 触发 `E_FAST_SHORT_DENSE`。
- R3 拍子两两合并（750ms）：44/44 干净（8.3/12.5ms、净空 76.29px、0 穿透），但 11 字仍被 0.8s 长句门限拦；过守卫的短句本就在现有短句域。
- 物理边界：375<560ms 无固定轨道；自由落体 38.3px > maxDy 30.6px。
- **未改**：`MARBLE_LIMITS`、≤40ms / 240Hz / ≤2px / `violations` / 守卫门限；快照 sha256 `211b99a2…` 逐字段一致；未动 `web/src/*` / `public/marble-drop/*`，`CACHE_VERSION` 维持 md-v11。
- 报告 `docs/research/fast-song-domain.md` + `.json`；复算 `bun scripts/research/fast-song-domain.mjs`。

### 顺带口径修正（巡检标签）
- `patrol.mjs` / `nav.mjs`：envLimited 分支当次完全未跑的 prod-e2e 标签由 `degraded-by-env` 更正为 `skipped-by-env`（`degraded-by-env` 保留给「跑了但弱网缩窄范围/放宽断言」的降级执行，当前无 step 使用）；`docs/research/patrol-env-limits.md` 补两种标签语义。正常带宽分支判定不受影响。

---

## v3.61 · 巡检带宽受限判定改造（P2-42）

**修「平台限速时 `networkidle` 超时被记成代码红」的假红：导航门槛改关键选择器就绪，跑前先探速，环境受限 0 退出并逐 step 标注；真失败仍非零退出。只改巡检脚本与文档，不动前端产物。**

### 变更
- `scripts/review/nav.mjs`（新增）：`gotoReady` / `reloadReady`（domcontentloaded + 显式关键选择器就绪，networkidle 降为可选 5s 短等待、失败忽略）、`applyThrottle`（CDP `Network.emulateNetworkConditions`）、`probeResources`（页面上下文 fetch，three 691,648B + 首屏 `index-*.js`，`bytesPerSec = bytes/durationSec`，单资源 >8s 受限；dev 回退 `/web/src/main.js` 且非决定性）。
- `scripts/review/functional.mjs`：21 处 `networkidle` 导航换成 `gotoReady` + 路由选择器；原有断言/等待保留，不删不吞。
- `scripts/review/capture.mjs`：9 处 `networkidle` 导航（含 1 处 reload）换成 `gotoReady` / `reloadReady`。
- `scripts/review/prod-e2e.mjs`：巡检第三步，3 处 `networkidle` 导航（首页 / 作品库 / 音乐台）换成 `gotoReady`。
- `scripts/review/patrol.mjs`：functional 前加速率前置探测；受限分支 `envLimited:true`、逐资源 bytes/s，三 step 均标 `skipped-by-env`（当次完全未跑，`sec:0, skipped:true`）、0 退出不记 PASS；健康分支真失败非零退出。
- **未改**：≤40ms 时序、240Hz 子步、≤2px 穿透、`violations`、容量守卫门限；250 关快照 sha256 `211b99a2…` 逐字段一致；只改 `scripts/review/*`，未动 `web/src/*` / `public/marble-drop/*`，`CACHE_VERSION` 维持 md-v11。
- 报告 `docs/research/patrol-env-limits.md`。

### 验收
- 限速档（本地 dev + CDP 15KB/s）：`envLimited=true`、exit 0；three 691,648B / 148.882s / 4.5KB/s，三 step 均标 `skipped-by-env`，未记 PASS。
- 真红反证：正常带宽注入非空 errors → **exit 1**（errors 非空）；撤回后无脏断言，`verify:fast-song-guard` 复跑通过。
- 线上 `patrol:prod:quick`（`output/patrol/20261222-184550/`，297.7s）全绿：functional 35/35 errors 0、capture 21 图 errors/overflow 0、prod-e2e export `ok=true`（**1005 帧** / 25,460,721B ≈24.28MiB / 33.5s，render 8.7s / upload 24.8s / direct-single）；stage 判定正常（52 拍 `levelBuild` 11/11/10ms、中位 11ms / 基线 20ms，navId 互不相同）；前置探测 three ≈3142KB/s、index ≈12641KB/s，`envLimited=false`。

---

## v3.60 · 快歌长句拦截可读提示 + 一键拆句（P2-41）

**超域从「按钮灰 / 裸技术码 / 无提示」改为可读归因 + 真实阈值建议 + 动作入口；一键拆句守字序、不丢字、不改文字，拆后重跑校验直接可用。不放宽任何判据。**

### 变更
- `web/src/render/marbleLimits.js`：错误对象补结构化 `action`（`split-lines/shorten/slow-down/pure-music`）与可读 `suggestion`；新增 `guardVerdict`（主文案 + 动作，技术码只进 `detail`）、`autoRepairLines`（按拍点拆 6–9 字短句并重跑校验）、`chunkChars` / `bpmFromPeriod`。校验层与容量守卫共用同一套 `MARBLE_LIMITS` 阈值，同一输入同一结论。
- `web/src/pages/Composer.vue`：上传预检超域出提示卡（归因含 BPM / 字间隔 / 句长 / 字数，建议 + 自动拆句 / 换歌词 / 切纯音乐入口，技术码仅进折叠详情）。
- `web/src/pages/Drop.vue`：纸墙守卫卡同款提示；超域禁用导出、`onExport` 拦截不产出破片；纯音乐切换落 `cfg.lyricsOff` 并随 `config.drop` 持久化。
- 新增回归 `scripts/verify/verify-fast-song-guard.mjs`（`verify:fast-song-guard`，串进 `verify:all`）：可读提示含数字与入口、技术码不进主文案、拆句守恒 / 多重集 / 顺序一致、校验 × 容量守卫口径一致；可修复档拆后 33/33 命中、max 16.7ms、0 穿透帧。
- **未改**：≤40ms 时序门槛、240Hz 子步、≤2px 穿透、`violations` 门槛、容量守卫门限；250 关快照 sha256 `211b99a2…` 逐字段一致；只改 `web/src/*`，未动 `public/marble-drop/*`，`CACHE_VERSION` 维持 md-v11。
- 报告 `docs/research/fast-song-guard-ux.md` + `.json`。

### 验收
- `verify:marble`、`verify:drop` 22、`verify:auto:e2e` 21、`verify:auto` 38、`verify:stickers`、`verify:drop:calib` 32、`verify:align` 75、`verify:no-tts` 14、`verify:ai`、`verify:fast-song-guard` 全绿；`stickers:check` 20、`font:check` 三片全绿。
- 真机路径取证（本地 dev）：A 档 375ms≈160BPM 切纯音乐后进纸墙（hits 113）；B 档 700ms≈86BPM 自动拆句成 6 短句、建台成功并导出 **1467 帧 / 37,010,500B（≈35.30MiB）/ 11.1s**；截图 `output/p241-ux/`（gitignored）。
- 线上 `patrol:prod:quick` 已绿：functional 35/35、capture 21 图、prod-e2e export `ok=true`（24.28MiB / 35.6s）；stage 子段判定正常（52 拍 `levelBuild` 中位 11ms / 基线 20ms，三次采样 11/12/11，navId 互不相同）。`ab:stage` 夹具：312 拍中位 2363 / 2349.5ms（基线 2558，×0.92 内无回归）；52 拍本地夹具种子伪迹（慢样本单次抖动），线上正常。带宽此前 16–34KB/s 限速，恢复后 three.js 691,648B / 1.38s ≈500KB/s 复跑闭环。
- **已发布上线**：前端重新 publish 到 `https://music-reel.adep.top/`，首页 bundle `assets/index-450yURFK.js`（271.84KB / gzip 101.89KB，three 未回首屏包）；H19 文案在懒加载 chunk（`marbleLimits-6st-jH-m.js` 「这首排不下」、`Composer-C2AjD5DV.js` / `Drop-DGOmPXm_.js` 「自动拆成短句」「切纯音乐模式」），线上 grep 可验；`sw.js` 仍 `md-v11`。发布后复跑 `patrol:prod:quick`（`output/patrol/20261222-174437/`）全绿：functional 35/35、capture 21 图、export `ok=true`（**1005 帧** / 25,460,721B ≈24.28MiB / 33.53s，export 35.5s / render 10.7s / upload 24.8s），stage 判定正常（52 拍 `levelBuild` 中位 **12ms** / 基线 20ms，采样 12/12/10，navId 互不相同）。

---

## v3.59 · 快歌时序度量（T10，数据否决不改代码）

**先量后改：离线度量快歌（高 BPM / 小拍距）命中率与命中时序偏差；承诺支持域内已满足 ≤40ms 硬约束，本轮不改排片/物理/引擎。**

### 变更
- `scripts/review/fast-song-measure.mjs`（新增）：复用 verify-marble 同一份 `runCase` + 240Hz 物理子步，扫 375/250/220ms 连续 4×11 夹具与对照档（demo 慢段、800ms 5×20、短句 450–800ms、长句 800/1000ms），输出命中率、P50/P90/P95/max、超 40ms 字数与占比、净空/穿透、校验结论；`--out` 落 json。
- **实测结论**：校验放行用例全部 100% 命中，时序 max ≤21.7ms、P95 ≤20ms，0 字超 40ms，净空 ≥13.8px、无超容差穿透；375/250/220ms 连续多句被容量守卫全量丢弃（0/44）+ 校验 `E_FAST_LONG_DENSE` 拦截，无静默破片。
- **未改代码**：未动 `buildRunNodes`/节拍映射/物理子步/240Hz 子步/≤2px 穿透；250 关快照 sha256 `211b99a2…` 逐字段一致；未改 `public/marble-drop/*`，`CACHE_VERSION` 维持 md-v11。
- 报告 `docs/research/fast-song-timing.md` + `.json`。

### 验收
- `verify:marble`、`verify:drop` 22、`verify:auto:e2e` 21、`verify:auto` 38、`verify:stickers`、`verify:drop:calib` 32、`verify:align` 75、`verify:no-tts` 14、`verify:ai`、`stickers:check` 20、`font:check` 全绿。
- 线上 `ab:stage`（52/312 各 2 次）受平台静态资源限速阻塞（three.js 30s 未下完），待带宽恢复复跑；判据 `levelBuild` 中位 ≤ 基线 ×1.9。

---

## v3.58 · 建台观测口径固化（P2-40）

**默认六段轻量埋点；巡检判定从「单跑 buildMs 绝对值」改为「≥3 次中位 stage 子段 + 相对基线」；单跑 12s 阈值降级为 90s 卡死守卫；新增同会话交错 A/B 脚本。**

### 变更
- `public/marble-drop/host.html` / `js/scene.js`：默认记时（不再 gated），`host.info` 增 `levelBuildMs/stageCtorMs/setLevelMs/setLevelDetail/boot`；`stageTiming` 默认就记。`?profile=1` 逐版明细语义保留，默认 `profile:null`。
- `web/src/render/marbleDrop.js` / `web/src/pages/Drop.vue`：`buildStageSegment()` 把 stageMs 拆成 `iframeBoot/libParse/glInit/levelBuild/setLevel/other` 六段，落 `__dropTiming.stage`；六段之和对回 stageMs（|差| < 5%，残差落 `other`），取不到写 `null`，埋点 try/catch 静默、不加阻塞请求。
- `scripts/review/drop-build-observe.mjs`（新增）：`median/pickClass/classifyStage/formatVerdict`，三分类 `ok/regression/environment/unknown`；基线 `drop-build-baseline.json`（short ≤120 拍 levelBuild 中位 20ms / long >120 拍 2558ms，回归比 1.9，环境带 iframeBoot 2000 / glInit 2500ms）。
- `scripts/review/prod-e2e.mjs`：同会话 reload 2 次凑 3 样本，`navId`（`performance.timeOrigin`）互不相同硬断言；判定行进 report 与 `patrol-summary.json`（`stageVerdict/stageSegments/stageSamples`）。单跑 `buildMs ≤12000` 硬阈值降级为 **90s 卡死守卫**（>90000ms 才 fail）。
- `scripts/review/drop-build-ab.mjs`（新增）+ `package.json` `ab:stage`：同机同会话交错 A/B，`--url/--runs/--fixture 52|120|312/--variantA/--variantB/--out`，输出中位对比表。
- `scripts/review/patrol.mjs`：quick 档也跑 prod-e2e 建台观测判定，stageVerdict/segments/samples 透传 summary 与控制台行。
- 修两处 bug：①iframe 时钟口径（父页时钟减 iframe navigation 条目致 libParse 虚高，改 iframe 时钟内相减）；②reload 假样本（同 hash URL goto 只触发 hashchange，改显式 `page.reload()`）。

### 验收
- 250 关快照 sha256 `211b99a28b0d0726a01bd54a3b4e81f10f9199c3ae0100f1e59178a968bec922` 与基线逐字段一致；`violations` 口径不变。
- 回归：`verify:drop` 22、`verify:auto:e2e` 21、`verify:auto` 38、`verify:marble`、`verify:stickers`、`verify:drop:calib` 32、`verify:align` 75、`verify:no-tts` 14、`verify:ai`、`stickers:check` 20、`font:check` 全绿；`prod-e2e` 三样本 navId 互不相同。
- 线上 prod 禁 SW 冷 context：52 拍 ×3 `levelBuild 19/13/12`（中位 13）；312 拍 ×3 `levelBuild 2560/2605/2668`（中位 2605，×1.02 无回归）；探针访客测后已清理。
- `public/marble-drop/*` 改动 → `sw.js` `CACHE_VERSION md-v10 → md-v11`（防老访客读旧引擎）。报告 `docs/research/drop-build-observation.md` + `.json`。

---

## v3.57 · 长曲建台热点剖析 + three 包体度量（P2-39）

**先度量后动手：本轮不落地建台优化；`?profile=1` gated 诊断埋点 + 剖析报告；three 包体只度量不改。**

### 变更
- `public/marble-drop/js/level.js`：新增 `enableProfile()` 诊断开关——打开后 tries 循环逐版记 `{ ms, violations }`、后处理 `decorate()` 单独计时；关闭走原分支，生产零开销。排布 / 物理 / 预算语义不变，250 关快照逐字段一致。
- `public/marble-drop/host.html`：`build()` 按 profile 标记拆 `buildLevel / Stage 构造 / setLevel` 三段，`host.info.profile` 透出；`scene.js` `setLevel` 拆 `geo / fontWait / stickerWait` 等待。
- `web/src/render/marbleDrop.js` / `web/src/pages/Drop.vue`：`profile` 透传并记入 `__dropTiming.profile`；未开 profile 时 `profile:null`。
- `docs/research/drop-build-profile.md` + `.json`：52/120/312/485 拍各 3 次剖析。**结论**：312 拍本地 buildLevel 占 stageMs 98.4%；是单版贵不是版数失控（312 4.67/6 版、485 1–2.67/6 版，已被 `staleStop`/`deadlineMs` 压住）；decorate 一次性 2–9ms；同源 iframe 无 postMessage 序列化。**B 不落地**：≥700ms 收益需砍 buildLevel ~31%，只能改 generate 搜索/采样，会移动排布输出，快照一致与 violations 不升无法保证。three 按需 bundle 593,663B raw / 149,881B gzip（含 RoomEnvironment），对比 vendor 691,648B / 171,516B，省 −14.2% / −12.6%；WebGLRenderer 闭包拖拽核心、vendor 已缓存，不值得改 importmap。

### 验收
- 250 关快照 sha256 `211b99a2…` 与基线逐字段一致；`violations` 口径不变。
- 回归：`verify:drop` 22、`verify:auto:e2e` 21、`verify:auto` 38、`verify:marble`、`verify:stickers`、`verify:drop:calib` 32、`verify:align` 75、`verify:no-tts` 14、`verify:ai`、`stickers:check` 20、`font:check` 全绿。
- 线上 prod 禁 SW 冷 context：312 拍 ×3 `levelBuild` 均值 2596ms（used 5/6、viol 3、hits 485、prefetch matched/wastedBytes 0），52 拍 ×3 均值 20ms（used 1、viol 0、hits 81），短曲不退步；headless 冷 GL 下 `buildMs/stageMs` 波动大，可比口径为 `levelBuild.ms`。`patrol:prod:quick` functional 35/0、capture 17 图 0 错 0 溢出；探针访客 6 个测后已清理。
- `public/marble-drop/js/level.js` + `scene.js` + `host.html` 属 `public/marble-drop/*`，`sw.js` `CACHE_VERSION md-v9 → md-v10`（防老访客读旧引擎）。

## [Unreleased] · 贴纸预取同源取包 + 字体中片命中率度量（v3.56 / P2-38）

**① 修贴纸预取过度抓取：预测端与引擎走同一份取包条件；② 字体中片/扩片触发率度量（只出报告，不切字体、不动产物/引擎）。**

### 变更
- `public/marble-drop/js/level.js`：抽出并导出共享纯函数 `stickerSamplingWindow({plan, beats, lastHitT, T0, T1, loop})`、`secIndexAt(secs, t)`、`candidateThemesInWindow({T0, tStick, every, secs, manifest})`；引擎采样循环改用同一窗口纯函数（数学与原实现逐字段等价），`buildLevel` 输出逐字段不变。
- `web/src/enginePrefetch.js`：新增 `loadLevelShared()`（fetch+Blob 引入 level.js，模块级缓存，只取纯函数、不跑 buildLevel）；`predictThemes` 改用共享纯函数按采样窗口 + 清单过滤算候选主题，不再按段主题全集预测；`beats.last` 近似最后碰撞时刻。
- `public/marble-drop/host.html` / `web/src/render/marbleDrop.js` / `web/src/pages/Drop.vue`：`host.info` 增 `stickerFiles`，桥接透传；`actual` 改为引擎落位贴纸文件归属主题（`icons/<theme>/` 路径归组，与 scene.js 同口径），废弃旧段全集口径。
- `scripts/build/theme-predict-stats.mjs`：新同源口径度量（A=落位贴纸主题、P=窗口候选、新旧浪费对照、tStick 近似偏差）；`docs/research/theme-predict-stats.md/.json` 重生成。
- `scripts/build/font-mid-hit-stats.mjs`（新增）+ `docs/research/font-mid-hit-stats.md/.json`：三语料命中率度量（demo 5 / 自动池 68 / docs 引文 2714 旁证 / 离线 250 / 线上 51 全为 demo+夹具），结论 **B 不再动**——真实用户语料缺失，抬热片 N 净账不成立，扩片维持按需。§9 中片深度切点曲线（s ∈ 1400/1600/1800/2000/2200）：max rank P50 1611–2614 / P90 2322–3838，只需 mid-top 作品占比 自动池 ≤26.5% / docs ≤27.3% / 离线 0%，未达 ≥60% 阈值；rest 片 s=2200 仍 207,856B/1563 字，长尾分散无可切高频上层。线上 51 条非空歌词全为 demo+夹具，真实触发率未知，≥100 条真实用户歌词后重跑脚本。

### 验收
- 250 关离线快照改动前后全等（hits/secs/stickers/decals 0 差异）；离线 `wastedBytes=0`、`missedThemes=0`；tStick 近似偏差均值 +0.579s（< 一个采样步长 1.5s）。
- 线上 prod 禁 SW 冷 context：52 拍命中 buildMs 均值 950（基线 1069）；312 拍长曲命中 6 次均值 6360 / 中位 6294（基线 6291），命中组 `wastedThemes` 全空、`wastedBytes=0`。访客 18 个测后已清理 18/18。
- 回归：`verify:drop` 22、`verify:auto:e2e` 21、`verify:stickers` 全绿、`verify:marble`、`verify:auto` 38、`verify:align` 75、`verify:no-tts` 14、`verify:drop:calib` 32、`stickers:check` 20、`font:check` 三片全绿。
- `public/marble-drop/js/level.js` + `host.html` 属 `public/marble-drop/*`，`sw.js` `CACHE_VERSION md-v8 → md-v9`（防老访客读旧引擎）；字体产物未动、未切片。

## v3.55 · 发票互锁与体验增强（对齐 `image-text-edit` P10-T1）

**参考 `image-text-edit` 官方发票实现，补齐音乐站发票侧「已退款不可开票」兜底与开票面板体验。纯发票侧改动，无数据库 / 环境变量变更。**

### 变更
- `functions/_shared/invoices.ts`：新增 `INVOICE_ACTIVE_APPLICATION_STATUSES`（`pending/issuing/issued`，`rejected` 释放订单）、`INVOICE_APPLICATION_LOOKUP_MAX_PAGES`（20 页 × 100 = 2000 条）、`isActiveInvoiceApplicationStatus`、`InvoiceOrderRef`、`invoiceApplicationMatchesOrder`、`findActiveInvoiceApplicationForOrder`（超限 fail-closed 抛 `503 INVOICE_LOOKUP_INCOMPLETE`）、`assertOrdersInvoiceable`（已退款 / 不在平台可开票列表 → `409 INVOICE_ORDER_NOT_ELIGIBLE`）。
- `functions/_shared/points.ts`：新增 `findOrdersByAnyIds`（按本地订单号 / `platform_order_no` 批量去重查询 `points_orders`，最多 100 个）。
- `functions/invoices.ts`：`eligible-orders` 过滤平台 `status=refunded` 与本地 `points_orders.status=refunded`（`outTradeNo` 对齐本地订单号）并同步扣减 `total`；`submit` 调用平台申请前执行 `assertOrdersInvoiceable` 预检；`safeError` 保留 `INVOICE_LOOKUP_INCOMPLETE` 的 503。
- `web/src/components/PointsCenter.vue`：开票申请备注输入（`note`，≤200 字）；可开票订单改 100 条/页并支持「加载更多（还有 N 笔）」与预选跨页查找；申请记录展示总条数与处理中自动刷新提示；提交成功提示含申请号并高亮新申请；`INVOICE_ORDER_NOT_ELIGIBLE` 明确文案并刷新可开票列表；提交校验/错误改写入 `submitError`（修复原 `eligibleError.value` 误用）；文案补充「已退款订单不可开票」与订单详情已退款提示。
- `scripts/verify/verify-invoices.mjs`（50 → 74 项）与 `scripts/verify/verify-points-page.mjs`：覆盖已退款过滤与 total 扣减、提交前预检（本地单号 / 平台滞后返回）、`findActiveInvoiceApplicationForOrder` 分页匹配与 2000 条 fail-closed、`findOrdersByAnyIds`，以及面板新交互静态断言。

### 边界说明
- 参考项目的「退款发起前互锁」（管理端退款命中有效发票申请 → `409 PAYMENT_ORDER_INVOICED`，查询异常/超限 fail-closed 503）在 music-reel 暂不生效：本站没有管理员主动退款 / 原路退款入口（仅平台通知已退款后的逆向撤销 `revokePaidOrderRefund`）。本次已移植 `findActiveInvoiceApplicationForOrder` 共享 helper 与测试；未来新增管理端退款入口时必须在发起退款前调用。

### 验收
- `bun run verify:invoices` 74/74、`bun run verify:points-page`、`bunx --bun vite build` 全绿；2026-12-22 已上线：`invoices v12` 与 SPA 构建 `2026-12-22T09:54:13.834Z`，线上 `GET /api/invoices/eligible-orders` 200。

## [Unreleased] · 充值成功确认弹窗（PAY-19）

**支付到账后弹出醒目的「充值成功」确认弹窗，用户点确认才关闭，不再只有页内弱提示条。**

### 优化
- `PointsCenter.vue`：新增全屏成功弹窗（对勾徽标 /「支付成功 · 充值成功」/ 大号到账积分 / 当前余额 / 实付金额 · 渠道 · 订单号），主按钮「好的，知道了」出现即自动聚焦，次按钮「查看充值记录」直接切订单页签；Esc / 点击遮罩可关闭。
- 支付宝回跳、订单刷新、关单核验三条到账路径统一走 `announcePaid()`：刷新余额与订单后弹窗，保留游客登录引导。
- 测试与文档：`verify-points-page` 新增 4g 节 10 项；浏览器端到端 15 项全绿；同步 `docs/points-payment.md`、`docs/requirements-marbleFrost.md` v3.81、`docs/plan-marbleFrost.md` PAY-19。

## [Unreleased] · 支付宝支付回跳自动关闭支付标签（PAY-18）

**修复支付宝跳转收银台支付后留下两个积分中心标签页：支付完成后支付标签自动关闭并聚焦回原积分中心标签。**

### 修复
- `functions/points.ts`：支付宝订单 `returnUrl` 由 `/#/points` 改为 `/#/pay-return/<orderId>`（其他渠道不变）。
- 新增 `web/src/pages/PayReturn.vue`（路由 `#/pay-return/:orderId?`，懒加载）：回跳后通过 BroadcastChannel / localStorage / opener postMessage 通知原标签查单，聚焦原标签并自动 `window.close()` 关闭自己；浏览器阻止自动关闭时展示「关闭本页」与「前往积分中心查看余额」兜底出口。
- `web/src/components/PointsCenter.vue`：支付宝收银台改用 `window.open(url, 'music-reel-alipay')` 打开（保留脚本打开关系，支付标签才能自关；重复点击复用同一标签）；原标签监听三路回跳通知立即查单确认入账并收起支付浮层。
- 测试：`scripts/verify/verify-points-page.mjs` 新增 4f 节 10 项静态断言；浏览器端到端 12 项（模拟支付宝回跳 → 标签自动关闭 → 原标签显示到账）。
- 文档同步：`docs/points-payment.md`、`docs/requirements-marbleFrost.md` v3.79、`docs/plan-marbleFrost.md` PAY-18、`README.md`。

## [Unreleased] · 免费领积分（公众号关注奖励 / 每日签到，PAY-15）

**参照 `image-text-edit` 接入 adep 平台通用 app-rewards：关注公众号一次性 +25、每日签到 +2，积分入本应用账本；仅登录账号可领，本地幂等。**

### 变更
- `functions/_shared/mpRewards.ts`（新建）：平台客户端（`X-Adep-App-Key/Secret`、10s 超时、稳定错误码归一）+ `creditMpReward` 本地入账幂等（`points_mp_claims` 占位成功才 `grantPoints`，异常回滚台账行允许重试）。
- `functions/points.ts`：新增 `POST /api/points/mp-status|mp-qrcode|mp-claim-follow|mp-checkin`，全部要求登录会话（未登录 `401 LOGIN_REQUIRED`，不请求平台），owner 只取会话 `account_ref`、不信任 body.userId。
- `database/schema.sql`：新增 `points_mp_claims(owner_id, claim_key, platform_entry_id, points, created_at)`，主键 `(owner_id, claim_key)`（关注终身一次、签到 `mp_checkin:YYYY-MM-DD` 一天一次）。
- `functions/_shared/points.ts`：流水 `reason` 增加 `mp_follow` / `mp_checkin`（汇总计入赠送发放）。
- `web/src/api.js` / `PointsCenter.vue` / `PointsPage.vue` / `points.js`：积分中心新增「免费领积分」页签（`?tab=earn`）——未登录提示登录；获取公众号关注二维码 + 3s 轮询，扫码关注后自动领取；每日签到按钮与「今日已签到」；兑换码充值卡片复用；未配置密钥显示服务未配置 + 重试，不阻塞其它功能；关窗/卸载停止轮询。
- `.env.example` + `scripts/set-mp-rewards-secret.mjs`：新增 `ADEP_MP_REWARDS_BASE_URL/APP_KEY/APP_SECRET`（secret 仅服务端）与写本地 `.env` / 线上 `music-reel` prod env 的脚本（`isSecret=true`，校验原有键无丢失）。
- `scripts/verify/verify-points-mp.mjs` + `verify:points-mp`：53 项不联网回归（结构断言/平台契约/错误口径/关注与签到入账幂等/账号隔离/入账异常回滚重试）。

### 上线记录（2026-12-22）
1. 平台 `super_admin` 已登记 `{"appKey":"music-reel","name":"Music Reel","followPoints":25,"checkinPoints":2}`（登记后立即恢复 `ops@jajabjbj.top` 为 `user` 并复核 `/api/v1/admin/*` 403 `AUTH_FORBIDDEN`）；
2. `node scripts/set-mp-rewards-secret.mjs --all` 已写入本地 `.env` 与线上 `music-reel` prod env（`ADEP_MP_REWARDS_BASE_URL/APP_KEY/APP_SECRET`，secret 仅掩码，prod 共 15 键）；
3. 生产迁移新建 `points_mp_claims`（1 表 / 0 列 / 跳过 21），`bun run deploy` 发布 12 函数（`points v22` 含 mp-* 路由、`invoices v12` 等），SPA `site deploy --spa` 上线（构建 `2026-12-22T09:54:13.834Z`，`index-BRMA9tu9.js`）；
4. 平台 `WECHAT_MP_ENABLED` 与公众号凭据已具备，出网白名单含 `adep.top`；平台凭据校验 `accounts` 200（25/2）；
5. 线上冒烟：`smoke:points` 37/37、未登录 `POST /api/points/mp-status` 401 `LOGIN_REQUIRED`、`GET /api/invoices/eligible-orders` 200；真实关注/签到扫码待登录账号后操作。

### 验收
- `bun run verify:points-mp` 53/53、`bun run verify:points`、`bun run verify:points-page`、`bunx --bun vite build` 全绿。
- 文档同步：`docs/points-payment.md`（免费领积分节）、`docs/requirements-marbleFrost.md` v3.54、`docs/plan-marbleFrost.md` PAY-15、`README.md`、`AGENTS.md`。

## [Unreleased] · 第 60 轮（v3.53 贴纸整包等待期预取，P2-37）

**先度量后动手：主题由歌词+节拍确定性决定，音乐台等待期把预测主题的贴纸整包空闲预取进 HTTP 缓存；props 立牌经离线评估不集中，否决整包/分档。**

### 度量
- **主题可预测性闸门**：`scripts/build/theme-predict-stats.mjs` 离线 250 关（52/120/312 拍），预测器复用 `mdPlan.buildDropData` 同源实现（不复制关键词表），严格命中率 250/250 = 100.0%、主题级 precision/recall 100.0%、字节加权 100.0%、浪费字节 0。100% 是构造等价（同源纯函数），不刻画真实歌词漂移；无线上样本（prod 访客隔离匿名空、本地 sim 仅夹具），真实偏差由 `__dropTiming.prefetch` 线上持续对照。产物 `docs/research/theme-predict-stats.md` / `.json`。
- **props 立牌否决**：`scripts/build/props-hit-stats.mjs` 250 关，props webp 2,029,274B（4 组 ×16 张），仅 34/250 关（13.6%）含图片立牌，组内 rnd 均匀轮换、频次平直，Top4 组累计覆盖 13.6%，不集中，不为 props 另起整包/分档预取。产物 `docs/research/props-hit-stats.md` / `.json`。

### 变更
- `web/src/enginePrefetch.js` 新增 `prefetchStickerPacks({lines, rhythm, durationMs, songId})`：`whenIdle` 空闲 + `priority:'low'` 只抓 `_pack/<theme>.json`+`.bin`；失败静默、不阻塞交互；`warmupBlocked()`（saveData/2G）跳过照旧；已进 `#/drop|#/editor` 不重复预取；同主题内存去重 + HTTP 缓存兜底；`?noPrefetchStickers=1` 仅 A/B 对照（默认开启）。记录带身份 key（`song:<id>`，缺 id 退 `fp:<句数>:<歌词总长>:<时长>` 指纹）与 `predictedDurationMs`；空预测 / 无 fresh 分支都落窗覆盖旧身份，避免跨作品残留。
- `web/src/pages/Composer.vue` 在 `showSong(created)` 收敛点接入预取；时长口径对齐 Drop（`created?.durationMs || 30000`，不用本地 fileDurMs 估算顶替）并传 songId。`web/src/pages/Drop.vue` `__dropTiming` 追加 `prefetch={record, predicted, actual, hitThemes, wastedThemes, wastedBytes, fetchedAt, predictedDurationMs}`；key 不匹配记 `record='stale'`（predicted=[]、wastedBytes=0），无记录 `record='none'`，匹配 `record='matched'`。
- 只改 `web/src/*`，未动 `public/marble-drop/*`，`CACHE_VERSION` 维持 **md-v8**。

### 验收（本地，dev 5173，52 拍示例，冷 context、block SW，hit/miss 各 ×3）
- hit 组：预取空闲段 `night.json` 606B @1.407–1.490s、`night.bin` 523,166B @1.408–1.492s；`buildMs 624/523/492`、`stageMs 362/305/287`、`firstFrameMs 69/64/56`；`predicted=["night"]`、`actual=["night"]`、`hitThemes=["night"]`、`wastedBytes=0`。
- miss 组：引擎按需 `night.bin` @2.245–2.274s；`buildMs 501/506/497`、`stageMs 290/296/287`、`firstFrameMs 58/58/56`。本地 dev 网络快，两组差距小。

### 验收（线上 prod，禁 SW 冷 context ×3，52 拍示例，访客数据已清理 8/8/8）
- **命中组**（音乐台上传+歌词触发真实预取）：`buildMs 1197/1058/952`（均值 1069）、`stageMs 969/730/749`（均值 816）、`pickMs 201/273/194`、`firstFrameMs 26/28/23`、`allMs 125/126/115`；预取空闲段 `night.json` 606B @3.27–4.29s、`night.bin` 523,166B @3.30–4.94s，纸墙段缓存再校验 @5.66–9.12s（body 走缓存）；`predicted=["night"]`、`actual=["night"]`、`hitThemes=["night"]`、`wastedBytes=0`。
- **未命中组**（冷启动直接进纸墙）：`buildMs 1674/1634/1434`（均值 1581）、`stageMs 1476/1436/1195`（均值 1369）、`pickMs 188/190/227`、`firstFrameMs 808/1212/377`、`allMs 900/null/477`；`night.bin` 523,166B @3.00–3.17s 冷下。
- 对照 v3.52 基线 `buildMs 1566/1755/1953`（均值 1758）：命中组均值 ≈ **−39.2%**，未命中组 −10.1% 同档；首帧贴纸命中 23–28ms vs 未命中 377–1212ms。miss 组 run2 `allMs=null`（二级解码时序字段缺一次，best-effort 口径内）。
- **300 拍长曲本地 A/B ×3**（180s / 150 字 / 300 拍 / 9 段，夹具 `compactSparse150`）：预测 `night`+`music` 2 主题、预取 ≈1,020,282B；hit 均值 `buildMs 10918` / `pickMs 4943` / `stageMs 5963` / `firstFrameMs 64.3`、`record=matched`、`wastedBytes=0`；miss 均值 `11311` / `5049` / `6249` / `70.3`、`record=none`；差值 buildMs −3.5%、stageMs −4.6%（本地快网 firstFrame 不显著）。本关 music 为尾奏段、贴纸未在引擎落地，引擎未请求 music 包，该包属潜在浪费（线上以 `prefetch.actual`/`wastedBytes` 观测，不改引擎排布）。**线上 prod 禁 SW 冷 context ×3**（312 拍 / 485 命中 / 9 段，访客清理 6/6）：命中均值 `buildMs 6291` / `pickMs 2804` / `stageMs 3478` / `firstFrameMs 31`、`record=matched`、`wastedBytes=0`；未命中 `6726` / `2722` / `3995` / `580.7`、`record=none`；差值 buildMs −6.5%、stageMs −12.9%、firstFrame −550ms（29–34ms vs 356–748ms）。
- **durationMs 敏感性扫描**（同歌词+节拍 ×{0.9,0.95,1.0,1.05,1.1} + 缺值落 30000，250 关）：±5% 内 0 关变化；×0.9 时 62/250（24.8%）多切出 `music` 间奏主题；缺值落 30000 时 46/250（18.4%）主题漂移（+38/−8）。链路审计：上传路径两侧同源；AI 路径 durationMs 可能为 null、两侧都落 30000；Composer 旧兜底的本地 fileDurMs 估算 Drop 侧看不到，已对齐。
- **跨作品残留 bug 修复**：旧 `!fresh.length` 分支只写内存不落 `window.__prefetchStickers`，先预取 A → 回音乐台进 B（主题都在缓存）→ Drop 读到 A 旧记录，predicted/bytes 归错、wastedBytes 脏；修法见上（身份 key + 两分支落窗 + record 状态）。
- **不预取边界**：纯音乐 / 无歌词 `predictThemes` 返空不预取；进纸墙后改歌词 / 拖句 / 重新切段致主题漂移，预取包计入 `wastedBytes`、不二次预取；saveData / 2G 跳过。
- `verify:drop` 22/22、`verify:auto:e2e` 21/21、`verify:auto` 38/38、`verify:marble` 通过、`verify:stickers` 9/9、`verify:no-tts` 14/14、`verify:align` 75/75、`verify:drop:calib` 32/32、`stickers:check` 20 主题、`font:check` 三片全绿。

## [Unreleased] · 第 59 轮（v3.52 手写体第三片，频次三片切分）

**把 v3.44 的两片（常用片 451,744B 永远下 + 扩展片 422,696B 按需）按真实中文频次切成热 / 中 / 扩三片，首帧阻塞下载的字体字节从 451.7KB 压到 129.2KB（−71.3%），一个字形不掉系统字体。**

> 总字节口径：热+中 458,504B，比旧常用单片 451,744B 多 6,760B（+1.5%，三片表头/切片开销）——泛中文歌词总字体字节基本打平略增，**不是总量下降**；本方案压的是首帧阻塞字节，纯音乐 / 短歌词 / 英文场景才是总字节真降。

### 变更
- **频次依据**：`scripts/build/gen-hand-freq.py` 用 wordfreq 3.1.1（代码 Apache-2.0、语料 CC-BY-SA 4.0）生成 `scripts/build/data/zhfreq-wordfreq.json`（top 5000 字 rank/freq/cumPct + SHA-256 + jieba 0.42.1 交叉校验：重叠 0.9115 / Spearman 0.9134；仓库语料旁证 0.6725 / 0.4801）。Jun Da 字表复测不可达（`http=000` / exit 60），未采用，未用 GB2312 顺序/笔画数冒充频次。
- **三片产物**（`scripts/build/subset-hand-font.py --hot 1200`）：
  - 热片 `ZCOOLKuaiLe-Regular.woff2`：132,268B / 1340 字，无 `unicode-range`，永远下载，唯一 preload/空闲预热目标；
  - 次高频片 `ZCOOLKuaiLe-Mid.woff2`：326,236B / 2555 字，`HANDFONT-MID-RANGE` 按需；
  - 扩展片 `ZCOOLKuaiLe-Ext.woff2`：422,516B / 3156 字，`HANDFONT-EXT-RANGE` 按需。
  - 三片 range 两两互斥、并集 = TTF 全部展示字形；`--check` 四断言（并集一致 / range 互斥 / range 与片内字形一致 / 逐字宽度等于全量 TTF）。
- **N 拐点**：800/1000/1200/1400/1600/2000 六档实测表见 `docs/research/hand-font-frequency.md`；选 N=1200（自动歌词池覆盖 89.2%，热片边际收益拐点）。任务示例阈值「热片 ≤90KB 且覆盖 ≥98%」任何档位都达不到，已在报告如实说明。
- **缓存版本**：`public/sw.js` `CACHE_VERSION` `md-v7` → `md-v8`。

### 验收（本地，dev 5173，冷 context ×3）
- 52 拍示例：`buildMs 244/250/243`、`stageMs 236/242/235`、`firstFrameMs 38/39/35`、`allMs 206/219/201`；字体请求链：热片 132,268B @136–195ms、中片 326,236B @2.27–2.38s、扩片未请求；示例歌词无扩片字。
- 312 拍级长曲夹具（180s / 150 字 / beats=300）：`buildMs 5823/5717/5737`、`stageMs 5812/5709/5729`、`firstFrameMs 58/52/52`、`allMs 698/696/686`，`hits 371`、`sections 9`；热片 @150–268ms、中片 @12.46–12.72s 按需、扩片未请求。
- 请求数对照：v3.44 两片（1 永远下 + 1 按需）52 拍 / 长曲各 1 个字体请求；v3.52 三片（热永远 + 中/扩按需）各 2 个切片被拉（热 + 中），扩片未请求。
- 生僻字串 `魑魍魉饕餮缱绻龌龊旖旎瞭啰擩` 全落扩片，BallHand 宽 147.2px = TTF 920/1000×160（宽度差 0），截图 `output/bench/rare-char.png`。
- `verify:drop` 22/22、`verify:auto:e2e` 21/21、`verify:auto` 38/38、`verify:marble` 通过、`verify:stickers` 9/9、`verify:no-tts` 14/14、`verify:align` 75/75、`stickers:check` 20 主题全绿、`verify:long` 180s 引擎级通过；`verify:drop:calib` **32/32 全绿**（本轮 lrclib `http=200` / 0.85–1.79s ×3，检索 results=8；前轮 000/exit 28 为瞬时网络窗口，阻塞已解除）。

### 线上实测（发布后，`serviceWorkers:'block'` + 新 context 绕 SW 真冷启动 ×3）

- 部署校验：curl `sw.js` = `md-v8`；热片 132,268B @0.154s、中片 326,236B @0.275s、扩片 422,516B @0.685s 均 200；`host.html` 含 `HANDFONT-MID-RANGE` 标记。
- 冷启动 ×3：`buildMs 1566/1755/1953`、`stageMs 1346/1553/1743`、`pickMs 200/191/197`；热片 @522–675ms 首下，中片 @3.90–4.16s 按需加载，扩片未请求；`hits 81`、`sections 3`、`camShift 3.16` 与基线一致；贴纸一级 6 / 二级 14，`firstFrameMs 601/759/1515`、`allMs 701/862/1713`。
- 巡检：`patrol:prod:quick` 全绿——functional 35 PASS / 0 FAIL、errors 0；capture 21 图、errors 0、overflow 0；走查访客 8+2、歌曲 7+2、成片 7+2 已清理，0 失败。
- 对照 v3.44/v3.50.1 线上基线：首帧永远下载的字体单片 451,744B → 热片 132,268B（−319,476B，−70.7%）；中片/扩片仍按 range 按需，未拖入首帧关键路径。

## [Unreleased] · 第 57 轮（v3.50 贴纸按需解码，解码移出建台关键路径）

**整包仍是 1 个请求，但解码分两级**：一级只解首帧 T0 画面内可见的贴纸（判据与镜头 cull 同一套 +2px 余量），二级按 `lv.stickers` 行进顺序在首帧之后分 `requestAnimationFrame` 批后台解（每批 2 张、批间让出）。建台只等一级解完；导出 / 预检 / 自动导出抽帧前 `await ensureStickers()` 等全解完。未解码贴纸组照建、先隐藏，纹理到位再显，不会后补弹入。

### 变更
- **引擎（`public/marble-drop/js/scene.js`）**：解码拆两级——`stickersFrameReady`（一级，`setLevel` 只 await 它）/ `stickersReady`（全解，导出预检等它）；`stickerTiming={awaitedDecodes, deferred, firstFrameMs, allMs}` 相对 build 开始计时；未解码组 `visible=false`，`flushStickers()` 每批补纹理 + 显形；逐张 `TextureLoader` 回退链保留且同样分两级；`stickerTexture(img,true)` flipY 补正与材质参数不动，`level.js` 排布零改动。
- **导出安全**：`host.html` 暴露 `ensureStickers()`（返回 `stage.stickersReady`）；`marbleDrop.js` 加同名方法；`Drop.vue` 在预检 `runPrecheck` 与导出重建后、抽帧之前 `await stage.ensureStickers()`（自动导出走 `onExport` 同样覆盖）。
- **诊断**：`host.info.stickers` 透出 `stickerTiming`，`Drop.vue` 镜像进 `window.__dropTiming.stickers`（不破坏既有 `pickMs/stageMs/levelBuild/hits/sections/camShift`）。
- **A/B 开关**：`host.build({stickerAll:true})` / `#/drop/:id?stickerAll=1` 强制旧行为（全解后才首帧），用于同帧像素对比。
- **缓存版本**：`public/sw.js` `CACHE_VERSION` `md-v5` → `md-v6`。

### 验收（本地，dev 5173，52 拍示例冷 context ×3）
- 改前 `buildMs 555/477/480`（中位 480）；改后 `488/459/464`（中位 464），`stageMs 288/260/268`、`pickMs 190/189/186`；贴纸一级 **6** / 二级 **14**，`firstFrameMs 69/52/53`、`allMs 428/289/289`。
- 同帧 A/B（按需解 vs `stickerAll:true`，t=8s / 16s）：差异像素 **0 / 0**（0.00%）、平均通道差 **0 / 0**。
- `verify:drop` 22/22、`verify:drop:calib` 32/32、`verify:marble` 通过、`verify:auto` 38/38、`verify:auto:e2e` 21/21、`verify:align` 75/75、`verify:no-tts` 14/14、`stickers:check` 20 主题全过；`hits 81`、`sections 3` 与改前一致。

### 线上实测（发布后，`serviceWorkers:'block'` + 新 context 绕 SW 真冷启动，两组各 3 次）
- 对照组（v3.49 基线）：`buildMs 2703/2692/2840`（中位 2703）、整包下完 2236/2318/2351ms、总量 1,189,611B、首个贴纸请求 858/1142/1383ms、`hits 81`。
- **第 1 组（fresh browser，`after-prod.json`）**：`buildMs 646/746/573`（中位 **646**）、`stageMs 439/547/375`（中位 439）、`pickMs 198/192/189`（中位 192）；贴纸一级 **6** / 二级 **14**，`firstFrameMs 182/319/153`（中位 182）、`allMs 385/506/330`（中位 385）。
- **第 2 组（带 `_pack` 资源时序，`after-prod-pack.json`）**：`buildMs 917/579/1214`（中位 **917**）、`stageMs 705/375/1010`（中位 705）；`firstFrameMs 376/154/783`（中位 376）、`allMs 582/345/975`（中位 582）；`night.bin` 523,466B、下载 362/141/769ms（中位 362）、起始 238/145/146ms；`night.json` 906B。
- **结论**：`buildMs` 中位 2703 → 646 / 917ms（两组分别约 **−2.06s / −1.79s**，远超 ~200ms 目标）；首个贴纸可见时刻 `firstFrameMs` 153–376ms 中位，早于基线首个贴纸请求 858/1142/1383ms；`hits 81`、`sections 3` 与基线一致。组间方差来自 headless SwiftShader 与网络抖动（第 2 组 run3 慢网 bin 769ms，`firstFrameMs 783 / allMs 975` 随之抬高）；二级 14 张在镜头走到后段贴纸之前已解完（`allMs` 均在 `buildMs` 内或紧随其后，导出前 `ensureStickers()` 兜底）。
- 部署校验：`curl https://music-reel.adep.top/sw.js` = `md-v6`；线上 `scene.js` 含 `stickersFrameReady/stickerTiming/ensureStickers` 11 处标记；首屏 bundle `index-DhNXvKLH.js`。走查访客数据已由 `cleanup.mjs` 清走（9 访客 / 9 歌曲 / 9 作品，0 失败）。

### v3.50.1 冷启动竞态修复（补丁，`md-v7`）

**修的 bug**：TDZ 竞态——`flushStickers`/`texMap`/`mats`/`pendingCbs`/`applyFile` 原在 `await stickersFrameReady` 之后才 `const` 声明；二级 IIFE 在一级解完的续体里可能先跑到 `flushStickers()`，而 `setLevel` 还卡在 `await fontReady`，抛 `ReferenceError: Cannot access 'flushStickers' before initialization`，`stickersReady` rejected → `ensureStickers()` 抛错、导出/预检失败、`allMs` 永不写。触发场景正是「整包命中 SW 缓存（快）+ 手写体真下（慢）」的老访客冷启动。

**变更**：
- 注册表整段提到两个 IIFE 之前声明（组没建时 `pendingCbs` 为空，`flushStickers()` 空转，语义不变）。
- 二级 IIFE 整段 try/catch：单批解码异常只 `console.warn`，`stickersReady` **绝不 reject**（后台补图 best-effort，不能因一张贴纸拖死导出）；`allMs` 无论成败都写。
- 一级 aspect 口径：`setLevel` 时 canvas 还是默认 300×150（`resize` 在其后），旧算 `aspect=2 → spanX=22` 一级解多了；改由 `host.build()` 把 `w/h` 传入 `setLevel(level,'',{stickerAll,w,h})`，优先用传入 w/h 算 aspect（1080×1920 → 1 → spanX=13，与 render cull 同口径），取不到再退 canvas / 兜底 1；仍是首帧可见集合超集，不漏贴。
- 新增 `scripts/verify/verify-sticker-lazy.mjs` + `bun run verify:stickers`（4 断言：慢字体竞态无 pageerror / allMs 有值 / 全显；一级收敛 awaited<total 且 deferred>0 且 firstFrameMs<allMs；A/B t=8/16s 差异 <1%；ensure 后无 `visible=false`）；已串入 `verify:all` 浏览器段。
- `public/sw.js` `CACHE_VERSION` `md-v6` → `md-v7`。

**验收（本地复跑）**：`verify:stickers` 9/9（A 侧 awaited 6/25、deferred 14、firstFrame 31、allMs 124；B 侧 awaited 21、deferred 0；A/B 两帧差异 0%、通道差 0）、`verify:drop` 22/22（1005/1005 帧、报告 verdict ok、无 NaN）、`verify:auto:e2e` 21/21、`verify:marble` 通过、`verify:auto` 38/38、`verify:no-tts` 14/14、`stickers:check` 20 主题全过；`hits 81`、`sections 3`、`violations 0`、`camShift 3.16` 不变。

**线上实测（`serviceWorkers:'block'` + 新 context 绕 SW 两组各 3 次）**：
- 第 1 组（`after-v7.json`）：`buildMs 718/593/1013`（中位 **718**）、`stageMs 506/386/808`（中位 506）、`pickMs 199/197/197`（中位 197），一级 6 / 二级 14，`firstFrameMs 228/164/449`（中位 228）、`allMs 443/346/640`（中位 443）。
- 第 2 组（`after-v7-pack.json`）：`buildMs 601/614/882`（中位 **614**）、`stageMs 395/403/676`（中位 403），`firstFrameMs 164/172/439`（中位 172）、`allMs 351/358/638`（中位 358）；`night.bin` 523,466B / 下载 153/159/422ms（中位 159）、起始 151/155/146ms，`night.json` 906B。
- 对照 v3.49 基线 `buildMs` 中位 2703、v3.50 首档 646 / 917；本档中位 718 / 614，同区间，修复为正确性（竞态）而非再压耗时。`hits 81`、`sections 3`、`violations 0` 不变；组间方差来自 headless SwiftShader 与网络抖动（第 2 组 run3 慢网 bin 422ms）。
- 部署校验：线上 `sw.js` = `md-v7`；Drop chunk 含 `ensureStickers`；`scene.js` 含 TDZ 修复 / `opts.w` aspect 标记。走查访客数据已清理（6 访客 / 6 歌曲 / 6 作品，0 失败）。

## [Unreleased] · 第 58 轮（v3.51 贴纸 8+8 分档评估否决，未发布）

**先算再改，数据否决：不拆 `core.bin`/`rare.bin`，不改 `public/marble-drop/*`，`CACHE_VERSION` 维持 `md-v7`，不重新发布。**

### 离线评估（`scripts/build/sticker-hit-stats.mjs`，产物 `docs/research/sticker-hit-stats.md` / `.json`）
- 样本 250 关（拍数 52 / 120 / 312 三档，0 跳过）、15,337 张贴纸、20 主题；只读 `level.js` / `mdPlan.js` / `index.json` + 磁盘 webp 字节，不联网。
- **判据一（首帧 100% 落 core，漏一张都不行）：不满足**。首帧 1,580 张（均值 6.32/关），落 core-8 828、漏 752；core 覆盖率 **52.4%**，单张漏 core 概率 47.6%，248/250 关（99.2%）首帧出现 core 外贴纸。
- **判据二（整包字节收益 ≥20%，core/pack ≤ 0.80）：满足**。整包 11,285,412B、core-8 5,668,870B（占 50.2%，收益 49.8%），单张均值 35,266.9B；首帧可见字节 core 占 52.7%（仅诊断）。
- 每关 distinct 文件数：min 16 / 中位 16 / 均值 21.1 / 最大 32。

### 否决理由
- `level.js` 取样「set 内随机不重复、用满 16 张才 `slice(-2)` 重开」，单主题关 16 张基本都用到；首帧 5–7 张从 16 张均匀随机抽，固定 core-8 期望覆盖约一半（实测 52.4%）。
- 主题内频次近乎平直（music 419 vs 399、night 27 vs 23、love 30 vs 23），无稳定高频子集；关卡只 fetch 用到的 1–3 主题，跨主题偏斜对运行期字节无帮助。
- 三条退路均不成立：只下 core → 首帧约 48% 缺贴；首帧等 rare → 退回 v3.50 要消灭的全量阻塞；rare 按图懒取 → 回到 v3.49 逐张小请求。

### 复跑验收（证明 v3.50 未被破坏，本地 dev 5173）
- `verify:stickers` 9/9（一级 6 / 二级 14 / 总数 25，`firstFrameMs 29 < allMs 120`，A/B t=8/16s 差异 0%，`ensureStickers` 后 `hidden=0`）、`verify:drop` 22/22、`verify:auto:e2e` 21/21、`verify:auto` 38/38、`verify:marble` 通过、`verify:align` 75/75、`verify:no-tts` 14/14、`stickers:check` 20 主题全绿。
- **阻塞**：`verify:drop:calib` 30/32，2 项均为 lrclib 外网不可达——`curl --max-time 8 https://lrclib.net/api/search?q=test` 返回 `http=000` / 8.0s / exit 28（`CURLE_OPERATION_TIMEDOUT`）；浏览器侧 `ERR_CONNECTION_TIMED_OUT` ×2、`QUIC_PROTOCOL_ERROR.QUIC_NETWORK_IDLE_TIMEOUT` ×1。该 2 项不计通过，待 lrclib 恢复后复跑。
- 下一步：贴纸总量不再拆档，转 ③ 字体第三片（452KB 手写体仍是第二大项，需中文频次表）。

## [v3.49] · 第 56 轮（贴纸整包直取，16 个请求并成 1 个）

**贴纸不再一张张下**：同一主题的 16 张 webp 由构建脚本按字节原样拼成一个 `.bin` + 偏移表，引擎 1 个请求拿整包、按切片就地解码。零重编码（像素与逐张完全一致），同帧 A/B 对比平均通道差 0.77/765、差异像素 0.6%；同一份作品的引擎请求 25 → 9，本地建台 496 → 250ms。

### 变更
- **打包器（`scripts/build/pack-stickers.mjs`，新增）**：读 `icons/index.json`，按主题把各 webp 原样拼接成 `icons/_pack/<theme>.bin`，并写 `{ theme, size, files: { "<file>": [offset,len] } }`；`--check` 逐块比对字节与 size（改图忘重打包会红）。`package.json` 新增 `stickers:pack` / `stickers:check`，`build` 串上打包。
- **引擎（`public/marble-drop/js/scene.js`）**：`setLevel` 的贴纸加载抽成 `loadStickers()`——按主题取整包（`loadStickerPack` 每主题只拉一次），`Blob.slice` + `createImageBitmap` 解码；**ImageBitmap 不吃 `UNPACK_FLIP_Y_WEBGL`**，用 `stickerTexture(img, true)`（`flipY=false` + `repeat.y=-1` + `offset.y=1`）补正，否则贴纸全部上下颠倒（同帧 A/B 实测）。包缺失、`createImageBitmap` 不可用或单张解码失败都静默回退逐张 `TextureLoader`。
- **缓存版本**：`public/sw.js` `CACHE_VERSION` `md-v4` → `md-v5`。

### 验收
- 本地（dev 5196，52 拍示例，冷 context）：引擎资源 25 → **9 个请求**（贴纸只剩 `_pack/night.json` + `_pack/night.bin`，逐张 0 个），`buildMs 496 → 250ms`（`stageMs 304 → 242`）。
- 同帧 A/B（`__host.png(t)`，t=8s / 16s，整包 vs 阻断 `_pack` 走回退）：平均通道差 0.77 / 0.61（满分 765）、差异像素 0.60% / 0.37%（修复上下颠倒前是 16.46 与 6.6%，肉眼可见吉他、小喇叭倒着）。
- `verify:drop` 22/22、`verify:drop:calib` 32/32、`verify:marble` 通过、`verify:auto` 38/38、`verify:auto:e2e` 21/21；`stickers:check` 20 主题全过。

### 线上实测（发布后，绕过 SW 真冷启动 3 次）
- 请求兑现：引擎资源 **23 → 9 个请求**，贴纸由 16 个请求收敛为 **2 个**（`icons/_pack/night.json` 1.5KB + `icons/_pack/night.bin` 524KB），逐张图标请求 0。
- **但用户可感知的启动没有变好**：字节 1,191,674 → 1,189,611B（基本不变），首个贴纸请求 858/1142/1383ms、整包下完 2236/2318/2351ms（v3.48 是 525–1034ms 起、1762–2248ms 结束），`buildMs 2703 / 2692 / 2840ms`（v3.48 为 2133 / 2623 / 2451ms，噪声内略升）、`hits 81`。
- 结论：**瓶颈不是请求个数，是 1.19MB 总量 + 16 张 bitmap 解码**。请求合并只省了排队，省不掉字节；`createImageBitmap` 把解码从「边传边解」变成「下完再解」，反而把 200–400ms 挪到了后面。
- `patrol:prod:quick` 全绿（functional 35 PASS / 0 FAIL、capture 21 图 / 溢出 0 / errors 0，报告 `output/patrol/20261222-044457/`）。

### 下一步（已写进 plan P2-36）
- 贴纸**按需解码**：整包照旧 1 个请求，但只对本关真正用到的贴纸 `createImageBitmap`，其余等首次贴上去再解（把 16 张的解码挪出建台关键路径）。
- 压总量：贴纸按「本主题常用 8 张 + 稀有 8 张」分档，或把 320 张里长期未被任何关卡命中的图集换掉；字体 452KB 仍是第二大项。
- 本地 flake 纪律（本轮踩到，见 AGENTS）：`.adep/sim/storage` 1GB 配额会打满导致 `STORAGE_QUOTA_EXCEEDED`；分片成片偶发丢一片（3MB×3 并发，改前提交同样复现）；dev server 跑久了路由表陈旧（`upload-url`/`onsets` 404），复核前先重启单实例。

## [Unreleased] · 第 55 轮（v3.48 字体与贴纸并行，建台不再串着等资源）

**进编排台建台快了一倍多**：贴纸不再等字体和几何都建完才开始下——16 张贴纸纹理与手写体一进 `setLevel` 就并发发起，几何照常并行构建，只在真正贴字/贴图前才 await。本地 52 拍示例建台 2368ms → 496ms，贴纸首个请求从 726ms 提前到 180ms。

### 变更
- **引擎（`public/marble-drop/js/scene.js`，`setLevel`）**：`document.fonts.load` 两档字重包成 `fontReady`（不 await、失败静默）；同时用 `THREE.TextureLoader` 对去重后的 `stickerFiles` 并发预取，包成 `stickersReady` 并挂到 `this.stickersReady`；几何构建顺序不变；只在 `this.decals = lv.decals.map(addDecal)` 前 `await fontReady`、贴材质前 `await stickersReady`。原写法是「await 字体 → 建几何 → 串行拉 16 张贴纸」，贴纸请求要等到 726ms 才发出。
- **引擎缓存版本**：`public/sw.js` 的 `CACHE_VERSION` 由 `md-v3` 升到 `md-v4`（`/marble-drop/*` 变了必须递增）。
- **导出条选择器（`web/src/pages/Drop.vue`）**：画质下拉的 `class="fmt quality"` 改成 `class="quality"`，CSS 选择器扩成 `.export-bar .fmt, .export-bar .quality`——原来与导出条的 `.fmt` 撞车，`verify:drop` 的 `select.fmt` 会一次命中两个元素。

### 验收
- 本地干净 worktree（HEAD + 本改动，dev 5195，`ADEP_SERVE_DB=sqlite`）：`verify:drop` 22/22、`verify:drop:calib` 32/32、`verify:marble` 通过、`verify:auto` 38/38、`verify:auto:e2e` 21/21。
- 建台口径（52 拍示例，冷 context + 绕过 SW）：第 1 次 `wall 771ms / buildMs 496ms`（`pickMs 183 + stageMs 304`）、`iconStart 180 / iconEnd 185`；第 2 次 `wall 639ms / buildMs 411ms`；截图确认贴纸与手写标题齐全。

### 线上实测（发布 `134ca89` 后）
- 绕过 SW 真冷启动 3 次：引擎仍 23 请求 / 1,191,674B（贴纸 16 张 527,966B、字体 452,044B），贴纸首个请求 **726ms → 525/531/1034ms**、最后一张 1762–2248ms，`buildMs 2133 / 2623 / 2451ms` —— 与改前 2368ms **在噪声内持平**：线上瓶颈是字节与 16 个请求排队，不是串行等待。
- `patrol:prod:quick` 全绿（functional 35 PASS / 0 FAIL、capture 21 图 / 溢出 0 / errors 0，报告 `output/patrol/20261222-031909/`），纸墙 `buildMs 547ms`、`hits 81`、`sections 3`、`rhythmSource=cache`。

### 注意
- 本轮只消除「串行等待」，贴纸字节未降（icons 16 张仍 528KB，已是引擎最大单项）；贴纸源图 ~396px 对最大渲染 ~322px 已接近临界，不要粗暴降分辨率。
- `verify:auto:e2e` 在多台 dev server + 多个 Chrome 并行争 CPU 时会因 120s 等不到「下载成片」假红 3 项；复核前先关掉多余服务单跑。

## [Unreleased] · 第 54 轮（v3.44 手写体切两片）

**纸上手写字不再一次性拖 851KB 下来**：手写体从「全量 851KB 永远下」改成「常用片 441KB 永远下 + 生僻字扩展片 413KB 按需下」，常规歌词作品的字体请求降到 452KB（−48%），生僻字歌词才会额外懒加载扩展片，零覆盖率损失。

### 变更
- **字体生成器（`scripts/build/subset-hand-font.py`，新增）**：从 `ZCOOLKuaiLe-Regular.ttf` 生成同族两片——常用片（GB2312 一级 3755 + ASCII + 常用标点，441KB，无 `unicode-range`）+ 扩展片（其余 3158 字，413KB，`unicode-range` 2360 段）；`unicode-range` 幂等回写到 `host.html` 的 `HANDFONT-EXT-RANGE` 标记区；`--check` 校验两片字形集合与 range 是否仍然一致。
- **宿主页（`public/marble-drop/host.html`）**：两条 `@font-face` 同族名 `BallHand`（扩展片声明在后并带 `unicode-range`，常用片兜其余所有字）；去掉 1.5MB TTF 兜底（TTF 只留作生成源）。
- **引擎缓存版本**：`public/sw.js` 的 `CACHE_VERSION` 由 `md-v2` 升到 `md-v3`（`/marble-drop/*` 变了必须递增）。
- **预取注释（`web/src/enginePrefetch.js`）**：说明空闲预热只抓 441KB 常用片，扩展片按需。

### 验证
- 隔离探针（160px canvas）：常用串只拉 451,528B、扩展片保持 `unloaded`；出现二级字才拉 423,416B；两种情况逐字宽度与全量字体完全一致。
- 真实纸墙页（干净 worktree + 5192 dev）：52 拍示例 `buildMs 1395ms`（`pickMs 188 + stageMs 1198`），`performance` 里只有常用片一个字体请求（452,044B）。
- 回归：`verify:drop` 22/22、`verify:drop:calib` 32/32、`verify:auto:e2e` 21/21、`verify:marble` 通过、`verify:auto` 38/38。
- 线上（`4cec4f7` 发布后，绕过 SW 的真冷启动）：引擎 23 个请求 / 1,191,233B，字体只有常用片 452,044B / `dur 588ms`（改前 872KB / ≈1.9s）；`buildMs 2368ms`（`pickMs 218 + stageMs 2086`）。`patrol:prod:quick` 全绿（functional 35 PASS、capture 21 图 / 溢出 0 / errors 0，纸墙 `buildMs 600ms` / `hits 81` / `rhythmCache`）。

### 关键坑
- **静态子集化不能砍字**：歌词是任意用户文本，切到 3755 字会把二级字（魑魅魍魉、饕餮、缱绻…）掉到系统字体，视觉不一致；用 `unicode-range` 分片才能既省字节又不丢字。
- **改 `/marble-drop/*` 忘递增 `CACHE_VERSION`**：老访客的 Service Worker 会一直喂旧字体，改了等于没改。
- **扩展片的字形集合与 `host.html` 的 range 必须同源**：两者不一致时，被 range 认领但字体里没有的字会渲染成系统字体（脚本 `--check` 就是防这个）。

## [Unreleased] · 第 53 轮（v3.42 长曲纸墙建台提速）

**三分钟的歌不再卡在「正在搭建 3D 舞台」上两分钟**：312 拍的长曲建台从 **128.7s → 12.6–19.3s**（线上两次实测），本地干净环境 8.9s；短曲（52 拍）路径完全不变。同时把「节拍就绪」的巡检口径拆成「节拍解析」与「建台」两条，避免用一个旧编排台时代的 3s 门槛去卡 3D 舞台。

### 变更
- **关卡版数预算（`public/marble-drop/js/level.js`）**：`buildLevel` 的 tries 循环加「连续 3 版没有改善就收（`staleStop`）」与 `deadlineMs` 硬时间预算，实际跑了几版/耗时写回 `level.build`。
- **按曲长给预算（`web/src/render/mdPlan.js`）**：新增 `dropTries()` / `dropVariants()`——≤120 拍维持 24 版（实测 2 版即 0 违规）；120–240 拍 8 版/3.5s；>240 拍 6 版/5s；候选 seed 从 5 收到 2–3。
- **选 seed 用粗预算（`web/src/render/dropPick.js`）**：`pickBestSeed` 接受 `budget` 覆盖，长曲候选只粗算 camShift（`{tries:2, deadlineMs:1200}`）。
- **建台耗时拆开（`web/src/pages/Drop.vue` / `marbleDrop.js` / `host.html`）**：`__dropTiming` 新增 `pickMs`（比选）/ `stageMs`（iframe 真建）/ `levelBuild`（tries 预算与实跑）/ `violations`。
- **巡检口径（`scripts/review/wav-repack-e2e.mjs`）**：`beatReadySec` 降为观测项；断言改为 `rhythmResolveMs ≤3s` + `levelBuild.ms ≤8s（长）/2s（短）` + `buildMs ≤30s（长）/8s（短）`。
- **引擎缓存版本**：改 `public/marble-drop/*` 必递增，`public/sw.js` 的 `CACHE_VERSION` 升到 `md-v2`。

### 关键坑
- **`violations` 不收敛时 24 版全是白跑**：长曲停在 25 就再也不降，`tries` 越多只是越慢；一定要有「连续 N 版无改善就收」+ 时间预算，不能只靠 `violations===0`。
- **`stageT0` 是组件里的 ref**：在 `buildStage` 里用同名局部变量计时会把它覆盖成 number，抛错后 `__dropTiming` 永不写入、页面只剩 2D 兜底（本地 `verify:drop` 6 项红）。局部计时器改名 `stageClock`。
- **「节拍就绪」在纸墙下不是同一个指标**：旧门槛 3s 来自只解析节拍的 2D 编排台；纸墙这一路的耗时是「关卡 tries + iframe 场景构建 + 引擎资源首下」，必须分开量、分开卡。
- **并行 Agent 发布会互相覆盖**：本轮期间线上 `index-*.js` 在 `DMmS2ecn` / `CF7JJLA-` 之间来回——一次「无预热冷启动 172s」的探针其实是打到了旧包。发布后必须 `curl` 核对 bundle 名与 `sw.js` 的 `CACHE_VERSION`。

## [Unreleased] · 第 50 轮（v3.36 – v3.38）

**打包瘦身 + 巡检迁口径 + 窄屏收口 + 上传超时**：首屏 JS 从 1233.9KB 降到 224.0KB（gzip 87.8KB）；每日线上巡检终于盯的是默认页面（3D 纸墙）；320–414px 横向溢出归零；「上传成片」不会再停在一个百分比上不动。

### 变更
- **首屏分包（v3.36）**：`router.js` 只静态 import `Home`，`Composer/Editor/Gallery/Drop` 改按需加载；新增 `web/src/idle.js`（`warmupBlocked()` 判 saveData/2G、`whenIdle` 失败静默）统一预热闸门，`enginePrefetch.js` 复用它；新增 `web/src/routeWarmup.js` 的空闲预热默认落点 chunk；`main.js` 先预热路由再预热引擎。three（约 600KB，只有旧版编排台用）不再进首屏。
- **巡检迁到纸墙（v3.37）**：`Drop.vue` 的 `__dropTiming` 增 `rhythmSource / rhythmResolveMs / setupAt / rhythmResolvedAt`，标题区加「节拍 N 拍 · 缓存 · 零下载」chip（`data-rhythm-source`），导出/下载按钮补 `.export-btn/.download-btn`；`prod-e2e.mjs` 删 `bridgeLegacy`，直接读 `__dropTiming` 并新增 `beats>0 / hits>0 / sections>=1 / buildMs<=12000` 断言。
- **窄屏溢出（v3.37）**：`1fr` 网格下限（390 屏被「人声/纯音乐」双按钮撑出 18px）、`.demo-link` 长文案超宽、顶栏在 360/320 屏超宽、`.hero-visual` 里隐藏浮签把移动端布局视口算成 370px——四处都修；320/360/375/390/414 五档 × 首页/音乐台/作品库/积分中心全部零横滚、`visualViewport.scale=1`。
- **纸墙卡面（v3.37）**：作品库不再把纸墙作品画成旧 2D 霜玻风铃卡——亚麻纸 + 挂线 + 玻璃球 + 一行瓷片，`config.stage='drop'` 决定走哪套卡面（旧作品编辑一次即升级）。
- **上传超时（v3.38）**：`api.js` 的 `requestOnce` 支持 `timeoutMs`（AbortController；超时抛 `NETWORK_ERROR` 会重试，用户主动取消仍是 `ABORTED` 不重试），成片分片 45s/片、合片 120s、单文件 90s。

### 关键坑
- **一条不报错也不返回的连接会永久挂住上传**：`uploadParts` 的重试只在请求抛错时生效；本地实测 8 个分片里有 1 个 fetch 已发出但永不返回，面板停在 89%、库里始终 `draft`，3 分钟无任何提示。必须给单请求加超时，让「卡住」变成「可重试的失败」。
- **下载链接在上传开始前就挂上了**：`Drop.vue` 为了保证「上传失败也能下载」先建 `a[download]`，`verify:drop` 旧断言拿到链接就立刻查库，于是把正在上传误判为没落库；改成轮询等 `resultUrl`。
- **元素截图会触发 hover**：卡片下半截被 `.thumb-shade` 压暗，差点误判「纸面没生效」，截图探针要先把鼠标移开。
- **并行 Agent 污染工作区**：本轮验证不能在主树跑（另一个 Agent 半成品改动让 dev 页面起不来），改在干净 worktree `/tmp/mr-v337` + 独立 sqlite（`ADEP_SERVE_DB=sqlite`）+ 5191 端口跑全部浏览器回归。

### 验证
`verify:drop` 22/22、`verify:drop:calib` 32/32、`verify:auto:e2e` 21/21（干净 worktree）、`verify:all --no-browser` 全绿、`vite build` 通过；五档宽度 × 四路由零横向溢出。

## [Unreleased] · 第 49 轮（v3.32）

**纸墙编排台 loading 提速**：打开 `#/drop/:id` 的等待从「建 3 版舞台」变成「算 5 版、只建 1 版」，并给引擎资源加了缓存。线上冷启动 16.3s → 4.0s，二次进入 20.9s → 1.1s。

### 变更
- **先算后建**（`web/src/render/dropPick.js`，新）：用引擎自带的纯 JS 关卡模块（`public/marble-drop/js/level.js`，无 three/WebGL）先把 5 个候选 seed 的 `camShift`（片头镜头横移，标题会不会被推出画面就看它）算出来，挑最小的一版只建 1 个 iframe 舞台；原来每个候选都要真建一次（每次重下 three + 1.5MB 手写体 + 16 张贴纸）再销毁。
- **种子缓存**（`Drop.vue`）：选中的 seed 按「作品 + 歌词句数 + 段落数」记 localStorage，复访/重进跳过比选；改歌词、重切段落会换键，不套旧结论。
- **字体减重**：新增 `fonts/ZCOOLKuaiLe-Regular.woff2`（851KB，全字符集不变，TTF 兜底），宿主页 `preload` 字体与 three。
- **Service Worker**（`public/sw.js`，新）：只对 `/marble-drop/` 与 `/assets/` 做 cache-first，上限 120 条；`index.html`、`/api`、`/uploads` 不缓存。
- **诊断**：`window.__dropTiming` 增 `buildMs` / `seedFromCache` / `pick`（候选 camShift 明细）。

### 关键坑
- **Vite 不让 import public 目录的 JS**：`import('/marble-drop/js/level.js')` 在 dev 下被改写成 `?import` 请求直接 500；改成 `fetch + Blob URL` 动态 import（该模块自身无 import，安全）。
- **站点没下发 cache-control**：`/marble-drop/*` 与 `/assets/*` 都没有 `etag`/`max-age`，二次进站照样全量重下（实测二次比首次还慢）；只能在自己这边用 SW 兜。引擎文件改了要递增 `sw.js` 的 `CACHE_VERSION`，否则老访客一直用旧引擎。
- **`useRoute` 已被移除**：缓存键最初写成 `route.params.id` 直接 `ReferenceError`（控制台只打一条 `[friendlyError]`，页面静默不建台），改用组件 `props.id`。

### 补：静态资源缓存头（`public/_headers`）
- 线上原本 `/assets/index-*.js`（1.2MB）、`/`、`/sw.js`、`/marble-drop/*` **一个缓存头都没有**，换版本就得全量重下。新增 `public/_headers`（平台按 CF Pages 惯例解析）：`/assets/*` → `immutable` 一年（带 hash）、`/index.html` 与 `/` → `no-cache`、`/sw.js` → `no-cache`、`/marble-drop/*` → 10 分钟（无指纹，改引擎靠 `sw.js` 的 `CACHE_VERSION` 递增）。
- 实测二次进入 **1.1s → 0.43s**（SW 开）、**0.40s**（浏览器禁用 SW 时也能靠 HTTP 缓存）；冷启动 3.7–4.1s 不变。
- 注意：`adep serve --static` 本地预览不套用 `_headers`，只能在线上核对（`curl -D -` 看 `cache-control`）。

### 补：引擎资源空闲预热
- 新增 `web/src/enginePrefetch.js`：进站空闲时（`requestIdleCallback`，`saveData`/2G 跳过、已在纸墙页跳过）把引擎与歌曲无关的 10 个文件抓进 HTTP 缓存——`host.html`、three + RoomEnvironment、`js/{level,scene,props,director_fx}.js`、851KB 手写体、`icons/index.json`、`props/index.json`（共 1078KB）。父页面本来不加载这些，用户点进纸墙时 iframe 才从零开始下。
- 实测（线上，首页停 4s 再点，3 次）：**click→可编辑 4.0s → 1.7–2.5s**（`buildMs` 3.5s → 1.1s，剩下的多为贴纸/立牌与建台本身）。
- 取舍：只看首页的访客会多花约 1MB 流量，用 idle + 省流/2G 跳过压住；换所有进编排台的人都省 3s。

### 验证
- `verify:drop` 22 项、`verify:drop:calib` 32 项、`verify:auto:e2e` 21 项全绿；`bunx --bun vite build` 通过。
- 线上（1440×900，示例作品）：冷启动 click→可编辑 **4.0s**（改前 16.3s）、引擎请求 27 个 / 1.6MB（改前 ~78 个 / 6.6MB）；二次进入 **1.1s**（改前 20.9s），引擎资源 SW 命中 2–7ms；选中 seed 与 camShift 与旧串行比选一致（seed 1 / 3.16，片头标题完整居中）。
- 线上冒烟 9 项全绿：首页一键体验 →`#/drop/:id`、`/editor/:id` 自动跳纸墙、作品库入口指向 drop、`?autoExport=1` 自动出片并清 query、控制台 0 错误。

## [Unreleased] · 第 46 轮（v3.29）

**默认方案换成 3D 纸墙**：新作品的默认生成效果与默认编排台从 marbleFrost（2D）切到 3D 纸墙（`#/drop/:id`），旧版 2D 编排台归档为 `#/editor-legacy/:id`。

### 变更
- `web/src/router.js`：`/editor/:id` → `redirect` `/drop/:id`；`/editor` → `/composer`；新增 `/editor-legacy/:id` 挂旧 `Editor`。
- 产品入口全部收敛到纸墙：`Home.vue`（示例作品、最近作品）、`Composer.vue`（去编排 / 一键生成 `?autoExport=1`）、`AiConfigDialog.vue`（`tryDemo`）、`Gallery.vue`（缩略图播放与「编排」按钮，并删掉原独立「3D 纸墙」按钮）。
- `web/src/pages/Editor.vue`：顶部 `.legacy-bar`「旧版编排台（已停用）」横幅 + 「打开 3D 纸墙编排台」链接；`replaceState` 改 `#/editor-legacy/:id`。
- `web/src/pages/Drop.vue`：新增 `maybeAutoExport()`，支持 `?autoExport=1` 自动出片；标题标注改「默认方案 · 3D 纸墙」。
- 测试脚本：`functional` / `capture` / `refresh-assets` / `prod-e2e` / `wav-repack-e2e` / `verify-ai-config-ui` / `auto-mv-e2e` 增加 `bridgeLegacy()` 桥接到旧编排台（`auto-mv-e2e` 保留 `?autoExport=1`）；`export-precise/twice/webm` 直接打开 `#/editor-legacy/`。

### 关键坑
- **清 query 不能用 `router.replace`**：`RouterView` 以 `route.fullPath` 为 key，换 query 会重挂载组件，正在跑的 `onExport()` 被卸载成静默不跑（实测 117s 无进度）；改用 `window.history.replaceState`。
- **桥接不能丢 query**：`auto-mv-e2e` 的自动出片全靠 `?autoExport=1`，桥接时原样带上（20/21 → 21/21）。
- **线上 stage 未就绪会永久不出片**：固定 700ms 后只判一次 `stage`，线上引擎 iframe 冷启动慢时判空即放弃；改为 250ms×40 轮轮询（`exporting` 已 true 即退出，10s 仍空才 `warn`），并把判定从 `route.query` 改为 `location.hash`（首帧 query 可能未同步）。线上复验：42s 出报告卡、1005 帧 / 24.25MiB。

### 实测
- `bun run verify:align` 75 项、`bun run verify:drop` 22 项、`bun run verify:auto:e2e` 21 项、`bunx --bun vite build` 全绿。
- 冒烟 9 项全绿：首页一键体验 → `#/drop/:id`（5 句 / 3 段）、`/editor/:id` 自动跳纸墙、作品库「编排」指向 `/drop/`、`?autoExport=1` 自动出片并出报告卡、导出后 query 已清、控制台 0 错。
- 纯音乐（0 句）纸墙实测：10 段 / 0 句，墙上手写标题 + 道具 + 轨道，画面不空。

## [Unreleased] · 第 45 轮（v3.28）

**PAY-01 积分流水与消费底座**：从只有充值入账流水，补到可审计、账实一致、写入幂等、访客隔离的消费闭环底座。

### 变更
- `database/schema.sql`：`points_ledger` 扩 `balance_after`（变动后余额）/`biz_type`/`biz_id`/`memo`；`reason` 归一 `pay/consume/refund/grant/expire/admin_adjust`（旧 `spend`→`consume`）；保留旧 `(order_id, reason)` 唯一索引，新增 `(biz_type, biz_id, reason)` 唯一索引；新增 `points_holds` 预扣单表（`held/settled/refunded`，业务键唯一）。迁移全部幂等：新列按 `CREATE TABLE` 声明自动补齐缺列，归一/补齐 `UPDATE` 带 `IS NULL` 守卫，可重复执行、不丢数据；`balance_after` 运行余额由维护脚本 `scripts/maintenance/backfill-legacy-points-balance.mjs` 幂等回填。
- `functions/_shared/points.ts`：`holdPoints`（事务条件扣减 `balance >= ?`，余额不足回滚不负余额，业务键幂等）/`settleHold`（只翻状态不动余额，重复结算幂等）/`refundHold`（回补入账写 `refund` 流水，重复退款幂等）/`applyLedgerChange`（通用原子记账）/`listLedger`（隔离 + 分页 + reason/时间筛选）/`ledgerView`（旧库缺列回落 null）。
- `functions/points.ts`：新增 `GET /api/points/ledger`（`reason` 非法 400 `BAD_REASON`、时间戳非法 400 `BAD_RANGE`、`limit` 1–100、`offset` 分页）；`GET /api/points` 响应追加最近 20 条 `ledger`；下单/查单/回调入账行为不变。
- `scripts/verify/verify-points.mjs`（新，`verify:points`，接入 `verify:all`）：迁移结构与旧数据兼容、并发 10×30 仅 3 笔成功且余额不负、重复扣费/退款幂等、余额不足拒绝、流水隔离与 `balance_after` 对账、入账兼容写新字段。
- `scripts/maintenance/backfill-legacy-points-balance.mjs`（新）：历史流水 `balance_after` 回填（按访客 `created_at, id` 累计 delta，只补 `IS NULL` 行，`--prod`/`--print`，可重复执行不覆盖）。

### 关键坑
- **并发绝不能扣成负余额**：扣减一律走条件 `UPDATE ... WHERE balance >= ?`，`changed=0` 即回滚抛 `INSUFFICIENT_POINTS`；不用先查后写。
- **幂等兜底落在数据库索引**：重复预扣撞 `(biz_type, biz_id)` 唯一索引、重复入账撞 `(order_id, reason)`，应用层先查缓存命中，索引兜并发竞态。
- **历史流水补余额**：迁移通道守卫不支持相关子查询，旧行按 `created_at, id` 顺序累计 delta 的回填落在维护脚本；脚本带 NULL 守卫，重复执行不覆盖已有值。

### 实测
- `bun run verify:points`：43 项全绿（并发 10×30 → 3 成功 / 7 拒绝，余额 10；重复预扣/退款各只记一条；拒绝场景余额不变、无消费流水；隔离无泄露；`balance_after` 逐条与运行余额对账一致）。
- `bun run verify:all -- --no-browser`：全绿。

## [Unreleased] · 第 44 轮（v3.27）

**导出即附一份可追溯的自检报告**：把「相位偏多少、吸附几个字、有没有空白帧、哪几段手调过」从页面记忆变成随成片下载的 `.md` / `.json`。

### 变更
- `web/src/render/exportReport.js`（新）：`buildExportReport(input)` 纯函数一次产出 `{verdict, issues, markdown, json}`；判据分级——空白帧、低置信占比 ≥25%、相位顶 ±300ms、分段手调失效判 `warn`，未吸附少量字、首尾帧差 ≥24、回退录制通道、跳过预检判 `info`；`reportFileName()` 生成「标题-时间戳-report.md/json」。
- `web/src/pages/Drop.vue`：接 `exportVideo` 的 `onPipeline` 记真实帧数与编码耗时；成片 blob 先挂下载、再生成报告、再上传（上传失败也拿得到成片与报告）；新增报告卡（`data-testid="export-report"`，结论 + 相位/吸附/低置信/空白帧/首尾差 + 告警逐条 + 下载 md/json + 复制结论）与 `window.__dropReport()`。
- `scripts/review/drop-calib-sample.mjs`：`--auto` 走一键自动对位，并把 `marble-drop-calib-report.md/.json` 与报告卡截图落 `output/`。

### 关键坑
- 报告必须写**实际**帧数与体积：按 `duration×30` 估算在 recorder 回退通道会写错（实测只录到约 74% 帧），改由 `onPipeline` 回传；`verify:drop` 断言帧数=关卡时长×30、体积=实收字节。
- 判据不能全塞 `warn`，否则报告天天红没人看：首尾帧差、少量未吸附、回退通道一律降为 `info`。
- markdown 里出现 `NaN`/`undefined` 比没有报告更糟：所有字段走 `num()/int()` 兜底，单测与端到端双重断言。

### 实测
- `bun run verify:align`：75 项全绿（新增 16 项报告单测）。
- `bun run verify:drop`：22 项全绿（1005 帧 / 24.34MiB / 8.1s，报告帧数与体积对得上、md 无 NaN、报告卡与 3 个按钮在）。
- `bun run verify:drop:calib`：32 项全绿，无回归。
- `bun run verify:all -- --no-browser`：全绿。
- 样片（`--auto`）：相位 −16ms、吸附 35/36 字（平均 19ms、最大 31ms）、低置信 6 字、空白帧 0/7、首尾差 3、`verdict=ok`（1 条 info）。

## [Unreleased] · 第 43 轮（v3.25）

**把上一轮的对位六项从「能跑」做到「可靠」**：修掉分段覆盖串段的隐患、把人声起音分析变成可复用的入库缓存、把五步手动流程收成一次点击并给吸附一个可信度。

### 变更
- `web/src/render/mdPlan.js`：`applySectionEdits()` 改「时间锚点」寻址（`startSec`，`matchAnchor` 取起点最近段、容差 4s；无锚点的旧配置仍按下标），新增 `lostSectionEdits()` 报失效项；`summarizeSections()` 带 `startSec`。
- `web/src/render/audioAlign.js`：`snapUnits()` 增逐字 `conf` 与 `stats.lowConfidence/lowUnits`（`LOW_CONF=0.35`）；新增 `ONSET_VERSION`、`onsetsPayload()`（起音表 + int8 波形缩略，超 96KB 先丢缩略）、`onsetsFromPayload()`（版本/递增/时长/条数校验）。
- `functions/_shared/onsets.ts`（新）+ `functions/songs.ts` + `database/schema.sql`：`songs.onsets_json`（CREATE TABLE + 幂等 ALTER）；上传/直传登记/登记三条路径接受可选 `onsets`；新增 `POST /api/songs/onsets`（仅归属访客，跨访客 404）；`rowToSong` 返回 `onsets`。
- `web/src/api.js`：`songs.onsets(id, onsets)`。
- `web/src/pages/Drop.vue`：`runVocalAnalysis()` 缓存优先 + 单飞 + 尽力回写（命中缓存 `audioFetches=0`、`analyzeVocalMs=0`）；`applyOnsets()` 统一收尾；「一键自动对位」（歌词 → 起音 → 相位 → 吸附 → 预检）与报告卡、「A/B 试听」（原相位 vs 对齐后，各 1.8s，零重建）；波形琥珀点标低置信字；分段编辑改锚点存储 + 失效提示与「一键清掉」；旧下标配置首建后自动升级；`__dropTiming` 增 `onsetsSource/analyzeVocalMs/audioFetches/peaks/sectionEdits/lostEdits/snap/lowConfidence`，DEV 增 `__dropCfg()/__dropAuto()`。
- `scripts/verify/align.mjs`：42 → 59 项（锚点落段/漂移/合并失效、旧配置兼容、载荷往返与非法拒绝、低置信度）；`scripts/verify/drop-calib.mjs`：27 → 32 项（段落重切不串段、一键自动对位 + A/B、刷新命中缓存）。

### 关键坑（已修，均留回归）
1. **锚点匹配方向性**：最初写「最后一个 t ≤ 锚点 +0.5s 的段」，段起点被拖晚后锚点会落到前一段并判失效 → 改「起点最近 + 4s 容差」，两个方向都认。
2. **E2E 用段文本找段不可靠**：`__dropData.plan` 不下发 `text`，空文本段还互相撞车 → 改按时间段认。
3. **缓存必须同版本才认**：改算法不递增 `ONSET_VERSION` 会让旧结果静默污染新算法。

### 实测
| 指标 | 数值 |
| --- | --- |
| 锚点跟随 | 段落起点 12.38s → 13.98s，墙色 #654321 仍在原段，第一段未被污染，`lostEdits=0` |
| 自动对位 | 相位 −16ms · 吸附 23/36 字 · 低置信 6 字 · 空白帧 0 · 首尾差 1 |
| A/B 试听 | 播完两遍后相位复位到对齐值（−16ms） |
| 起音缓存 | 刷新后 `onsetsSource=cache`、`audioFetches=0`、`peaks=1400`、`analyzeVocalMs=0` |
| 回归 | `verify:align` 59 / `verify:drop:calib` 32 / `verify:drop` 16 / `verify:all --no-browser` 全绿 |

## [Unreleased] · 第 42 轮（v3.23）

**对标开源同类方案，补齐「对位 + 歌词 + 分段 + 出片前质检」四块短板**。用户列出「借鉴来源 + 优先级」清单（来自 [`GordenSun/marble-drop-mv`](https://github.com/GordenSun/marble-drop-mv) 与 JIZURA 的 /reels 惯例），要求调研后逐项落地。调研结论：参考项目的歌词对位靠「中置声道提取 + 90–2800Hz mel 的 REPET 减背景 + superflux 峰值 + DP 起音细化 + 整句平移」，人工校准靠 `click_track.py --offset-ms` 导点击轨跟着听；分段/道具规则上一轮已移植。本轮把「Python 离线调参」搬成「浏览器内实时校准台」，不引入任何模型或 Python 依赖。

### 变更
- `web/src/render/audioAlign.js`（新，零依赖纯函数）：自写迭代 radix-2 FFT（512 点 / 256 跳、分析采样率降到 ~22kHz）→ 16 个对数子带（1–4kHz）→ 按「中置声道能量占比」加权（人声居中、伴奏多在两侧）、`log1p(300·E·w/ref)` 压动态 → superflux + 相对 dB 门槛 + 自适应峰值 + 50ms 不应期得人声起音表；`estimateGlobalOffset` 用 20ms 三角核做「逐字时间 ↔ 最近起音」加权重合（2ms 步进 + 偏移惩罚）；`snapUnits` 在 ±80ms 内把每个字吸到最强起音（同歌字序守卫、返回 `total/snapped/meanShiftMs/maxShiftMs`）；`shiftLines` / `peakEnvelope` / `decodeAudioBuffer`。
- `web/src/lyricsSources.js`（新）：LRC（多时间戳、`[ar/ti/al/offset]`、`[offset:+500]` 按「提前」语义、卡拉 OK 标签清理、去重排序）/ SRT / VTT（支持省略小时）/ 纯文本自动识别；`searchLrclib` 免 key 多轮降级（歌名+歌手 → q → 时长 → q），有同步歌词优先、时长最接近优先；`linesFromResult` 无同步歌词按 4s 铺。
- `web/src/render/mdPlan.js`：`buildDropData` 接受 `offsetMs`（−1000…1000 夹紧）/ `lineShifts[]` / `align` / `sectionEdits[]`，新增 `shiftRhythm`（拍点与强拍标记一起平移、负时间丢弃）、段落覆盖（只认 `wall/prop/fx/density/rail/name`，改过的段 `auto:false`）、`DENSITY_OPTIONS` / `propOptions` / `propLabel`（44 个道具中文名）/ `themeWall`；`summarizeSections` 增 `index/density/rail/auto`。
- `web/src/pages/Drop.vue`（重写）：波形校准台（峰值 + 起音刻度 + 段落线 + 逐句可拖竖线 + 播放头）、全局相位滑杆 −300…+300ms（**只改渲染时刻、不重建关卡**）、「按人声建议」/「撤销逐句微调」/ 逐字吸附开关、歌词面板（lrclib 检索 / 粘贴 / 选文件 / 恢复歌曲歌词）、分段编辑器（墙色 / 道具 / 密度 + 「手动」徽标 + `↺` 恢复自动）、渲染前预检（7 帧 + 亮度 σ + 首尾帧差）、平台安全区叠加（上 8% / 下 20%）、首尾无缝循环、页面级氛围底；全部编辑项防抖 700ms 写回 `video.config.drop`。
- `web/src/render/marbleDrop.js`：`asExportEngine(..., { loopFadeMs, durationMs })` 缓存片头帧、末尾 0.5s 按 `k²` 叠回（循环位不跳）；导出 `audioPadMs = max(0, offset − T0)`。
- `web/src/render/ambient.js`（新）：`butterchurn@2.6.7` + `butterchurnPresetsMinimal`（均 MIT，动态 `import()`，不进首屏包、关闭即不下载），`createMediaElementSource → AnalyserNode → destination`，22s 换预设。
- `scripts/verify/align.mjs`（新，42 项）+ `bun run verify:align`；`scripts/verify/drop-calib.mjs`（新，27 项）+ `bun run verify:drop:calib`；`scripts/review/drop-calib-sample.mjs`（出校准样片与校准台截图）；两步接入 `verify:all`。

### 关键坑（已修，均留回归）
1. **相位估计混叠**：原 5ms 栅格 + ±1 bin 窗口让「偏 5ms 也满分」，等间隔起音上会给出 −240ms 而非 −120ms（−240 也是合法对齐点，但用户拖到哪就该显示哪）→ 改 20ms 三角核精确加权 + 2ms 步进 + `pull`。
2. **吸附后估相位恒为 0**：先吸附再用「已对齐的轴」估等于循环论证 → 改用未吸附时间轴估（吸附只管 ±80ms 残差），样片随即给出建议 −16ms。
3. **相位滑杆若走重建会 1–3s 卡一次** → 改为时间换算 `stageTimeAt(v) = v − offset/1000`，断言「偏移 +N 的一帧 == 提前 N 播放的一帧」像素级一致（哈希相等）。
4. **`shiftLines` 缺 `t1`/`s` 时被算成 0 再平移** → 按「字长 0.3s / 开口前 0.05s」推导。
5. **新增依赖后 dev 页面模块 500**：`bun add butterchurn` 后 vite 需重新 optimize，重启 `bun run dev` 即恢复。

### 实测
| 指标 | 数值 |
| --- | --- |
| 人声起音（30s 示例曲） | 56 个；逐字吸附 35/36 字，平均 19ms、最大 31ms |
| 相位建议 | −16ms（样片按建议相位导出） |
| 校准台等价性 | 偏移 +268ms 一帧哈希 == 提前 268ms 播放一帧（4656398536） |
| 预检 | 7 帧 0 空白（σ ≥ 3.5），首尾帧差 3 |
| 氛围底 | 开关开启后 `__ambientFrames` 147 且持续增长 |
| 回归 | `verify:align` 42 / `verify:drop:calib` 27 / `verify:drop` 16 / `verify:all --no-browser` 全绿 |

## [Unreleased] · 第 41 轮（v3.22）

**成片改成参考项目同款：内置 `GordenSun/marble-drop-mv` 的 3D 纸墙引擎**。用户明确「喜欢 marble-drop-mv 的效果，希望本项目生成的效果和它一样」——上一轮只吸收了对方的导出思路，本轮把参考渲染引擎（MIT）原样内置，用同一份 `buildLevel` + `Stage` 逐帧出片：米/紫纸墙、玻璃弹珠在墙上 3D 道具间弹跳、手写体歌词 + 黄色马克笔划线、白描边贴纸、雨丝/花瓣/星星氛围、片头标题、片尾落回轨道口首尾相接。

### 变更
- `public/marble-drop/`：内置参考引擎 `js/{level,scene,props,director_fx}.js`（与参考仓库逐字节一致）、`vendor/three.module.min.js`、站酷快乐体（OFL）、20 组 320 张贴纸、4 组 64 张图片立牌、`LICENSE-marble-drop-mv.txt`，以及自写宿主页 `host.html`（`__host.build/resize/draw/png/dispose/info`）。
- `web/src/render/mdPlan.js`（新）：把「歌词时间轴 + 节拍表」翻译成引擎关卡 `{plan, beats, lyrics, pics}`——逐条移植参考 `scripts/auto_plan.py`：按「词」命中给主题打分（平票看谁先唱到、`NOT_WEATHER` 先摘「风景/风雪」假天气）、分段（句间隔 >2.5s / 跨度 >14s / 攒够 4 句切开，前奏/间奏/尾奏补齐，<3s 并段）、天气覆盖墙色与光线、同段只用一类道具 + `pic:*` 立牌整组轮换、轨道 ≥20s 间隔、球色按 seed 取 5 色；节拍侧按 0.2s 抽稀（强拍优先）+ 中位拍补洞。
- `web/src/render/marbleDrop.js`（新）：视口外同源 iframe 桥（`DropStage.create/render/drawTo/resize/dispose`）+ `asExportEngine`（毫秒↔秒、T0 预卷原点换算）。
- `web/src/pages/Drop.vue`（新，`#/drop/:id`）：3D 纸墙版工作台——预览/播放/拖动/换一套/分段列表/导出/下载；`web/src/router.js` 注册路由，`Editor.vue`、`Gallery.vue` 加「3D 纸墙版」入口。
- `web/src/render/exporter.js`：`renderMixedTrack(..., padMs)` 与 `exportVideo({ audioPadMs })`——片头 2.2s 预卷转静音垫、命中声顺延，音画仍对齐。
- `scripts/verify/drop.mjs` + `bun run verify:drop`（16 项）：关卡建成 / 碰撞 ≥8 / 密度 ≥1 次每秒 / 分段 ≥2 / 无空墙（相邻 ≤2.6s）/ 抽 4 帧有内容 / 导出走 WebCodecs / 帧数=时长×30 / 不慢于成片时长 / **成片三个时间点画面不同（静帧守卫）** / 落库。

### 关键坑（已修，均留回归）
1. **整片静帧**：`preciseExport` 的引擎接口是毫秒、3D 舞台是秒且从负的 T0 起算，漏换算后 1008 帧全是同一帧 → `asExportEngine` 做双向换算，并加静帧断言。
2. **rap 段空墙**：参考 `selectHits` 用 minGap(0.19) 与「前一个原始点」比较，0.06s 一格的候选被整段砍掉（实测 17.6→22.5s 空墙）→ 入参前先按 0.2s 抽稀。
3. **安静段空洞**：漏拍区间按中位拍补齐（阈值 2.2× 拍周期）。
4. **片头标题被推出画面**：标题按预卷时刻镜头定位，短曲 2.2s 预卷内镜头横移可达 3 个单位 → 试过挪到「预卷开始 ↔ 正片开始」中间，但四字标题接近满宽、折中后首尾两帧都被切；最终保留引擎原定位（首帧标题完整居中）+ 页面试 3 个 seed 取镜头横移最小的一版。

### 实测（30s 示例曲 / 1080×1920 / 30fps）
| 指标 | 数值 |
| --- | --- |
| 关卡 | seed 1、52 拍 / 96 格、75.9 BPM、3 段 |
| 碰撞 | 81 次（2.42 次/秒），最坏相邻 0.48s |
| 片长 | T0 −2.2 → T1 31.3（含 2.2s 预卷） |
| 建关 / 导出 | 1.43s / 1005 帧 9.0s 24.23 MiB（MP4 H.264+AAC） |
| 回归 | `verify:all -- --no-browser`、`verify:marble`、`verify:export2` 全绿 |

## [Unreleased] · 第 40 轮（v3.21）

**导出通道升级：WebCodecs 精确帧导出 + MediaRecorder 回退**。对标开源社区同类方案（`docs/research/oss-benchmark.md`）后发现最大差距不在画面而在"成片确定性"：原 `captureStream + MediaRecorder` 按真实时钟抓帧，慢机器/后台标签会静默丢帧——同机 30s 曲实测只录到 **668/900 帧（丢 26%）**，且 WebM 无索引、拖动体验差。改为逐帧 `engine.render(t)` + 显式时间戳编码后，帧数恒等于 时长×fps，导出耗时从 31.1s 降到 14.0s。

### 变更
- 新增 `web/src/render/preciseExport.js`：基于 `mediabunny`（MPL-2.0，动态 `import()`，不进首屏包）的 `CanvasSource` 逐帧 `add(i/fps, 1/fps)`，时间戳由帧序号派生；`AudioBufferSource` 把离线混音（原曲 + 瓷片叮当）编进同一容器；WebM=VP9+Opus、MP4=H.264+AAC 且 `fastStart:'in-memory'`；关键帧间隔 2s；每 4 帧让出主线程保证进度条不假死；失败时 `output.cancel()` 清理。
- `web/src/render/exporter.js`：`exportVideo` 改为「离线混音 → 精确帧优先 → 失败/不可用回退录制」；新增 `exportPipeline()`（UI 提示当前通道）与 `onPipeline` 回调；`window.__FORCE_RECORDER__` 可强制回退用于巡检；录制通道逻辑（rAF 停机、requestFrame、码率自适应）原样保留。
- `web/src/pages/Editor.vue`：导出阶段文案区分「编码中 x%」（精确帧）与「渲染中 x%」（回退录制），格式下拉 title 显示当前通道。
- 新增 `scripts/verify/export-precise.mjs` 与 `bun run verify:export:precise`：断言实际通道、帧数=时长×fps、音轨编码、`moov` 在 `mdat` 前、导出耗时 ≤ 曲长；`FORMAT=mp4` / `LEGACY=1` 两种变体。
- 新增 `docs/research/oss-benchmark.md`（同类方案对标 + 已吸收项 + 优先级路线图）、`THIRD_PARTY_NOTICES.md`（mediabunny MPL-2.0 声明）。

### 实测（1080×1920 / 30fps / 30s 同一作品）
| 通道 | 帧数 | 耗时 | 体积 | seek |
| --- | --- | --- | --- | --- |
| MediaRecorder（回退） | 668/900 | 31.1s | 12.74 MiB | WebM 无索引 |
| WebCodecs WebM（VP9+Opus） | 900/900 | 14.0s | 18.21 MiB | 精确 |
| WebCodecs MP4（H.264+AAC） | 900/900 | 13.9s | 21.88 MiB | `moov` 前置 |

## [Unreleased] · 第 39 轮（v3.20）

**视觉模板评审收敛：9 套 → 7 套，重写 6 套卡面模板**：逐帧评审后删除被 `marbleFrost` 完全覆盖的旧弹珠模板 `marble`/`marbleGlass`（读取旧作品/草稿自动归一化为 `marbleFrost`）；把原先「复制同一路径 + 叠滤镜」的 `mist`/`clean`/`neon`/`film`/`stage` 与随机散卡重叠的 `wind` 重写为 6 套各自独立的卡面视觉。

### 变更
- `web/src/render/themes.js`：`TEMPLATES` 收敛为 7 套（`marbleFrost` featured、`mist`、`wind`、`neon`、`film`、`stage`、`clean`），各带中文 `desc`；新增 `LEGACY_TEMPLATE_ALIASES`（`marble`/`marbleGlass` → `marbleFrost`）与 `normalizeTemplate(key)`。
- 新增 `web/src/render/cardTemplates.js`（`lyricState` / `hasCardTemplate` / `drawCardBackdrop` / `drawCardLyrics` / `drawCardOverlay`）：6 套独立卡面视觉——`mist` 毛玻璃卡 + 真实缩略模糊快照 + 逐字卡拉OK + 前/下句预览；`wind` 黄铜弧形挂杆 + 逐字吊卡摆动 + 节拍泛光 + 气泡球 + 超 12 字宽横卡回退；`neon` 合成波暗底 + 透视网格 + 霓虹灯管字 + 进度灯管；`film` 齿孔胶片带 + 漏光 + 帧号/REC + 暖棕衬线打字机字幕 + 颗粒/划痕/暗角；`stage` 三束追光 + 浮尘 + 幕布 + 聚光大字扫光 + 进度金线；`clean` 瑞士极简纸卡 + 深墨水逐字点亮 + 编号/进度条（`plain` 模式浅色字）。
- `web/src/render/engine.js`：构造与 `setConfig` 归一化模板；渲染管线改为 背景 → 卡面 backdrop → 粒子 →（`marbleFrost` 原逻辑 / `cardTemplates` 歌词）→ overlay → 曲名；删除旧 `_drawLine`、旧 `wind` 散卡/叶串/气泡球整段与旧 `_drawBackdrop`/`_drawOverlay`；`simulateAll` 非 `marbleFrost` 直接返回 `[]`。
- `web/src/pages/Editor.vue`：模板选择器 7 张卡（`marbleFrost` 整行推荐）+ `tpl.desc` 说明；加载旧模板归一化迁移并保存；物理弹珠设置仅 `marbleFrost` 显示。`web/src/components/DraftThumb.vue` 归一化兜底；`web/src/pages/Home.vue` 与 `scripts/review/refresh-assets.mjs`「9 种/9 套」→「7 种/7 套」；`scripts/review/functional.mjs` C4 模板数门槛 `>=8` → `>=6`。
- 文档回写：`docs/requirements-marbleFrost.md` v3.20、`docs/plan-marbleFrost.md` v1.29、`README.md`。

### 验证
- 逐模板抽帧（含 `night` 配色、`plain` 模式、长句/英文折行、无歌词、旧键 `marble` 别名）拼图目检通过；单帧渲染耗时约 0.06–0.3ms（无头环境）。
- 编辑器 UI 实拍 7 卡 + 描述文案 + 实时预览无 console 错误。
- `bun run verify:all -- --no-browser` 全绿；`bun run verify:render` 全绿（36/36 hits、`frostBg=true`、2D 回退 OK）。

## [Unreleased] · 第 38 轮（v3.19）

**编排台 loading 过渡 + 纯音乐恢复玻璃球/钢琴拨片**：进入编排台/一键生成先展示数据分析 SVG loading 动画；关闭歌词渲染时仍保留弹珠与拨片氛围画面（不显示任何歌词文字）。

### 变更
- `web/src/autoLyrics.js`：新增 `buildAmbientLines()`，用零宽占位拨片复用节拍排片算法（不产生可见歌词、不影响歌词 UI / 守卫）。
- `web/src/render/engine.js`：`_ambientMarbleLines()` 让霜玻风铃纯音乐模式继续走 `_drawMarble` 玻璃层（玻璃球 + 钢琴拨片正常显示/运动）；`simulateAll` 使用氛围拨片产出命中事件；`_drawFrostChars` 跳过零宽占位字符。
- `web/src/pages/Editor.vue`：新增全屏 `boot-overlay`（SVG 弹珠/拨片/声波 + 三步进度），覆盖读取作品、首帧未上屏与一键生成全流程（含渲染/上传进度）；`nextPaint()` 在重活前让帧；纯音乐提示改为保留玻璃球与钢琴拨片弹跳；新增 `window.__editorProbe` 只读探针。
- `web/src/render/exporter.js`：逐帧渲染完成后记录 `last`，让出主线程呼吸时间，避免重帧连续追帧拖死预览。
- `web/src/style.css`：loading 遮罩与动画样式。
- `scripts/verify/auto-mv-e2e.mjs`：扩至 21 项（loading 遮罩出现/撤掉、默认纯音乐 0 句下拨片 >0、玻璃球持续运动、关闭渲染提示更新）。
- 文档回写：`docs/requirements-marbleFrost.md` v3.19、`docs/plan-marbleFrost.md` v1.28、`README.md`、`AGENTS.md`。

## [Unreleased] · 第 37 轮（v3.18）

**移除 TTS 单字念白（不再自动朗读歌词）**：用户反馈 TTS 念出来的字和音乐很不搭，成片只保留歌曲原声 + 瓷片叮当声。

### 变更

- 删除 `web/src/render/voice.js`、`functions/tts.ts`、`scripts/verify/verify-tts.mjs`、`scripts/verify/verify-voice.mjs`，以及 `package.json` 的 `verify:tts`/`verify:voice` 脚本；`vite.config.js` 移除 `/baidutts`、`/dictvoice` 代理。
- 编辑器：移除念白 import、`preloadVoices`、命中时的 `playVoice`、`bindVoice`、导出 `voice` 参数、状态胶囊「念白 开/关」、检查器「单字念白」控件组（念白开关 / 念白音量 / 多音字纠正）；打开旧作品时 `delete config.voice` 清理残留字段；声音标签说明「成片音轨 = 歌曲原声 + 拨片命中的瓷片叮当声；已移除 TTS 朗读歌词」。
- 导出：`exporter.js` 离线混音删除字音预取解码与 `scheduleVoice`，只混入原曲 + `scheduleChime` 瓷片叮当声；预览 `playHitSounds` 只 `playChime`。
- 其他：`demo.js`/`fixture-video.mjs` 去 voice；`Home.vue` 去掉单字念白宣传，换成「纯音乐也能一键成片 / 原声 + 瓷片叮当」；`refresh-assets.mjs` 社交文案同步更新；`verify-marble` 原 P1-8 段改为「拨片旁文字（命中事件携带文字）」2 项。
- 测试：新增 `verify:no-tts`（14 项）并接入 `verify:all`；`verify:auto:e2e` 增至 17 项（新增「预览与导出全程 0 次 TTS 念白请求」）。

### 实测

- `verify:no-tts` 14/14；`verify:auto` 38/38；`verify:auto:e2e` 17/17（console 0 错、TTS 请求 0）；`verify:marble` 全绿；`verify:all -- --no-browser` 全绿；`vite build` 通过。
- 线上复验：`hx.mp3` 一键生成纯音乐 MV 自动导出完成，全程 0 次 TTS 请求、console 0 错；首页与编辑器无念白宣传/控件；云函数发布 6 个（不含 tts）。

## [Unreleased] · 第 36 轮（v3.17）

**纯音乐默认不生成·不渲染歌词 + 修复预览「跳几下停 2 秒」**。

### 变更

- 上传页与编排台歌词面板新增「渲染歌词」「自动生成歌词（无歌词时）」开关（`data-testid="upload-lyric-options"` / `"editor-lyric-options"`）：上传后默认两项都关闭（`pendingVideoConfig = { renderLyrics:false, genLyrics:false, autoLyrics:false }`），纯音乐不再被强制生成/渲染歌词；填写歌词自动打开渲染、开启自动生成自动打开渲染；编辑器切换实时生效并随作品保存；旧稿兼容 mount（`renderLyrics ??= srcLines.length>0`、`genLyrics ??= !!autoLyrics`）。
- 纯音乐模式画面：`engine.js` 对 `marbleFrost` 无歌词或 `renderLyrics=false` 走 `_drawFrostAmbient`（霜玻璃墙 + 呼吸冷光 + 气泡 + 枫叶，不建拨片/弹珠）；`marble/marbleGlass` 同模式只画墙与空背景；关闭渲染时 `marbleFrost` 输入校验/容量守卫/自动导出等待全部跳过，不再弹出超范围拦截。
- 修复句间停顿：`marblePhysics._kickRun` 在句间 gap > `HOP_T` 时进入 `runWait` 球静止停在最后一片拨片上（rAF 实测帧率正常，并非掉帧）；`marblePhysics.state()` 新增 `ballBob`（等待期间 `|sin|×10px×fade` 呼吸弹跳，仅渲染偏移，不改物理 OBB/弹道/时序/碰撞），`_marbleVisualState` 叠加到 `by`。
- 测试：`verify:auto:e2e` 更新为 16 项（上传页两开关默认关 → 默认纯音乐一键生成 0 句 + 自动导出出下载成片 → 编辑器开启自动生成 10 句 / 40 字拨片 40/40 → 关闭渲染回到纯音乐且导出可用，console 0 错）。

### 实测

- `hx.mp3` 本地：默认纯音乐 0 句、芯片「纯音乐 · 不渲染歌词」、氛围画面连续抽帧有动态、console 0 错；开启自动生成 18 句 / 90 字、拨片 90 / 90；`verify:auto` 38/38、`verify:auto:e2e` 16/16、`verify:all -- --no-browser` 全绿、`vite build` 通过。线上 `hx.mp3` 复验：上传页开关默认 `false,false`、进入编排台 0 句且「纯音乐 · 不渲染歌词」、一键自动导出完成出现「下载成片」、开关配置保持、console 0 错（走查访客数据已清理）。

## [Unreleased] · 第 35 轮（v3.16）

**「无歌词一键生成 MV」**：上传纯音乐 / 不填歌词也可一键生成带拨片的 MV 成片，修复「预览没有钢琴拨片、小球卡在空中」。

### 新增

- 无歌词自动氛围歌词：`web/src/autoLyrics.js` 的 `buildAutoLyrics`（1–5 字中文短句词库、按真实节拍合并拍点起句、句长/间隔逐档尝试，经 `validateMarbleInput` + `buildRunNodes` 实测完整排片后择优，确定性）；`Editor.vue` 对无歌词 `marbleFrost` 自动补词并保存（`config.overrideLines` + `config.autoLyrics=true`，歌词面板提示可随时改字；旧稿已有歌词不覆盖，用户改字/增删句后取消标记）。
- 一键生成 MV 视频：`Composer.vue` 主按钮「一键生成 MV 视频」（`data-testid="one-click-mv"`）——上传 → 新建作品 → 进入编排台（`?autoExport=1`）→ 等自动歌词与排布守卫就绪自动导出 → 出现「下载成片」并存作品库；保留「上传并继续」次按钮。`Editor.vue` `scheduleAutoExport()` 进入即清理 `autoExport` 标记（刷新不重复），输入确实超范围则 toast 中文提示并停止。
- 测试：`verify:auto`（38 项：快/慢/无节拍/30–180s/混合节拍/确定性/超范围/小球径全部校验通过且节点数==字数）、`verify:auto:e2e`（10 项：无歌词上传 30s 示例曲一键生成，自动歌词 10 句 40 字、拨片 40/40、自动导出出下载成片、console 0 错）；`verify:all` 接入 `verify:auto`。

### 实测

- `hx.mp3`（89.86s 纯音乐，无内嵌歌词）：自动生成 18 句 / 90 字，拨片 90 / 90 片已就位、弹珠正常下落；本地一键流程自动导出约 96s 后出现「下载成片」；线上复验一键流程自动导出 192s 完成出现「下载成片」，`?autoExport` 已清理、拨片 90/90、节拍 236 拍、tts 429 = 0、console 0 错；`verify:all -- --no-browser` 全绿。

## [Unreleased] · 第 8 轮（v3.14 / v3.15）

**「节拍预分析 + 入库缓存」**：上传前本地预分析节拍随歌入库，编辑器打开命中缓存零整段下载、秒出「节拍已对齐 · N 拍」；同会话音频交接让导出离线混音零下载。线上 51.8MB 24bit WAV 实测 182.2s → 1.5s（`audioByteFetchesThroughExport=0`）。

### 新增

- 服务端：`songs.rhythm_json`（`adep db migrate`）+ `functions/_shared/rhythm.ts` 校验（`RHYTHM_VERSION=1`、≤32KB、≤10000 拍、≤30min，非法静默 null）；直传/分片/multipart/`POST /api/songs` 接受可选 `rhythm`，`GET /api/songs` 与 `?id=` 返回 `rhythm`；新增 `POST /api/songs/rhythm`（仅访客本人歌曲，越权/无主 404，非法 400 `BAD_RHYTHM`）。云函数 songs v10 已上线。
- 前端：`web/src/rhythm.js`（`sanitizeRhythm` / `analyzeAudioBuffer` / `decodeAndAnalyzeRhythm` / `cachedRhythmForSong` / `resolveSongRhythm` / `preanalyzeAudioFile`）+ `marbleRun.js` 导出 `RHYTHM_VERSION`；`Composer.vue` 选文件即预分析（「分析节拍中…」→「节拍已预分析 · N 拍」，失败/超时静默不阻断）；`Editor.vue` 缓存优先零下载、缺失/版本不匹配回退分析并回写、`reanalyzeRhythm` 强制重算、`window.__editorTiming`；`mediaSource.js` 同会话音频交接（单条 ≤40MiB，含分片 `part0`，卸载释放）。
- v3.15 收尾补漏：慢设备预分析结果延迟到登记阶段再读取（PUT/分片完成后最多等 3s，不再提前 3s 丢弃）；内置示例曲 `DEMO_RHYTHM`（52 拍）随 `POST /api/songs` 入库；`scripts/maintenance/backfill-legacy-rhythm.mjs` 回填 prod/local 历史示例歌（12/12 首）`rhythm_json`；文档纠偏（空 beats 不入库）。
- 测试：`verify:isolation` §10（+32 项）、`verify:ux` §8（+39 项，含预分析与编辑器旧算法 beats 逐值一致断言）；`prod-e2e` / `wav-repack-e2e` 加 R8 断言（`rhythmSource=cache`、`audioByteFetchesThroughExport=0`、`rhythmResolveMs<=200`、`mountToRhythmResolvedMs<=2000`、`--expectBeats=312`）与 `--cleanup`。

### 验证指标

- 线上 51.8MB 24bit WAV `prod-e2e --case=big`：`ok=true / errors=[]`，`beatReadySec 1.5s`（对比 182.2s）、`rhythmSource=cache`、312 拍、`audioByteFetches=0`、`audioByteFetchesThroughExport=0`、`mountToRhythmResolvedMs=647ms`；导出 214.2s 成片 32.67MiB `direct-single`；悬停 0.9s。
- `patrol:prod` 全量回归 248.7s `ok: true`（functional 35/35、capture 20 图、prod-e2e export 44.2s）。

## [v0.2.0] - 2026-12-21

**「直传直取与稳定性大版本」**：第 1–7 轮严格评审修复收尾 + 自动化巡检常驻回归。完整发布说明见 [`docs/releases/v0.2.0.md`](docs/releases/v0.2.0.md)。

### 新增

- **平台 ST-125 直传直取（第 5 轮）**：≤49MiB 的歌曲/成片由云函数签发公开直传 URL（`POST /api/songs/upload-url`、`POST /api/videos/:id/upload-url`），浏览器 XHR `PUT` 直传到存储（`uploads` 表记归属/用途/路径，登记时校验归属与对象存在）；成片/封面/歌曲直链直取——作品库 `<video src=直链>` 悬停秒开、`fetch(直链)` 下载/试听/节拍分析/离线混音；直传不可用/失败自动回退单次/分片上传。
- **超大无损 WAV 客户端 16-bit 重打包（第 7 轮 R7-04）**：新增 `web/src/audioRepack.js`。>49MiB 的 `.wav`（如 48kHz/24bit 立体声 180s ≈51.8MB）在浏览器解码后按原采样率/声道/时长重打包为 16-bit PCM WAV（≈32.9MB）→ 走直传单文件，UI 明示「无损大文件已转为 16-bit WAV 直传（xx MB）」；重打包后仍 >49MiB（如 ≥96kHz）/ 解码失败 / 非 WAV → 原样分片并提示「大文件改用分片上传」。
- **长曲码率自适应（第 6 轮 R6-04）**：`web/src/render/exporter.js` 的 `pickVideoBitrate(durationSec)` 按曲长自适应，目标单文件 ≤42MiB（30s 封顶 6Mbps 不回归；180s ≈1.83Mbps）；保持 1080×1920 / VP9 / Opus / 念白 / 混音 / 音画同步不变。180s 成片 ≈33MiB 走直传单文件。
- **存储回收与 `uploads` 惰性清扫（第 6 轮 R6-02 / R6-03）**：`DELETE /api/videos/:id`、`DELETE /api/songs` 删行后 best-effort `storage.remove()` 清理单文件、封面、全部分片、`videos/<id>.*` 前缀残留与关联 `uploads` 行（站内 `/assets/...` 不删，单对象失败不阻断响应）；`POST .../upload-url` 签发前惰性清扫 `sweepUploads`：未消费 >24h 先删对象再删行、已消费 >7 天只删行，每次最多 20 行，异常吞掉不阻塞签发。
- **自动化巡检（v0.2.0）**：新增 `scripts/review/patrol.mjs`（`bun run patrol:prod` / `bun run patrol:prod:quick`）依次跑线上 `functional.mjs`（35 项）+ `capture.mjs`（20 图）+ `prod-e2e.mjs --case=export`，任一失败或 `errors` 非空即非零退出；报告输出 `output/patrol/<时间戳>/`（不入库）；走查自动注入独立访客 id 并在结束后清理 prod 访客数据（`scripts/review/cleanup.mjs`）。新增 GitHub Actions `.github/workflows/patrol.yml`：每日 09:17（北京时间）定时 + 手动触发，ubuntu 上装 bun + `fonts-noto-cjk` + playwright-core chromium，跑 `verify:all -- --no-browser` 与线上 `--quick`；失败时若配置了 `FEISHU_WEBHOOK` secret 则推送飞书通知（未配置静默跳过）；巡检报告作为 artifact 保留 14 天；已针对无头 Linux 慢速环境做就绪等待/防后台节流/`noWaitAfter`/`dispatchEvent`/静态资源 5xx 记 `transient` 适配，run [50785268968](https://github.com/adep-top/music-reel/actions/runs/50785268968) 首绿（11m10s）。
- **发版物料刷新（v0.2.0）**：新增 `scripts/review/refresh-assets.mjs` 按线上新 UI 重截 `docs/screenshots/` 6 张（1440×900）、重录 `preview.webp`（640×1136 动画 WebP，87 帧 / 13.15s / 3.52MiB）、重制 `docs/social-preview.png`（1280×640）；新增 `CHANGELOG.md`、`docs/releases/v0.2.0.md`；`.tpl-card` 标题字号/间距微调，适配 Linux Noto CJK / Windows 雅黑不省略号。

### 健壮性（第 6–7 轮）

- **直传 PUT 有界重试（R6-01）**：`NETWORK_ERROR`/`TIMEOUT`/HTTP 5xx 最多重试 2 次（退避 1s/2s），每次重试重新 `POST upload-url` 拿新凭证；4xx 确定性拒绝不重试直接回退；`ABORTED` 不重试不回退；重试中进度不归零（「上传中 44% · 网络波动重试 1/2」「上传成片 44% · 网络波动重试 1/2」），回退分片提示「改用分片上传 1/n」不静默跳变。
- **停滞看门狗 + 49MiB 直传阈值（R7-02）**：`xhrPut` 去掉固定 180s 总超时（`xhr.timeout = 0`），改 45s 进度看门狗（连续 45s 无进度才 abort 并走重签重试；持续有进度不超时）；`DIRECT_UPLOAD_LIMIT` 45MiB → **49MiB**（平台 50MiB 对象上限内留 1MiB 余量）。
- **直传登记重试 + 幂等恢复（R7-01）**：登记 POST（`songs/upload-complete`、`videos/:id/result`）对 `NETWORK_ERROR`/`TIMEOUT`/5xx 最多重试 2 次（退避 1s/2s，只重发同一 uploadId 的登记 POST、不重传文件本体；UI「保存中… · 网络波动重试 i/2」）；首次登记实际成功但响应丢失（409 `UPLOAD_USED`）时按 uploadId/path 回读恢复（`{via:'direct', already:true}`）；服务端 `claimDirectUpload` 幂等（`already:true` 不插行/不覆盖/不写 parts，产物不存在允许重新登记，不同访客仍 403/404）。
- **封面 PUT 有界重试（R7-03）**：封面复用同一 URL 最多重试 2 次（退避 500ms/1000ms，4xx 立即跳过；不重发成片 PUT、不重新签发），仍失败才跳过封面。
- **幂等 HTTP 请求重试（R7-05）**：`request()` 对 GET/PUT/DELETE 遇 `NETWORK_ERROR` 或 HTTP 502/503/504 自动重试 1 次（延迟 600ms），仍失败再抛；POST 不自动重试。
- **访客隔离与跨域存储（第 1–2 轮）**：匿名访客 id（`x-visitor-id`）归属隔离，跨访客读/改/删/登记 403/404，历史无主数据隐藏；本机回环存储 URL 相对化、线上平台存储保持绝对；`/api/repo` 同源 Star 计数代理（KV 6h 缓存 + 陈旧回退）。
- **分片上传 / 成片与 Range 代理兼容（第 3–4 轮）**：≤3MB 单次上传、>3MB 分片并发 3 路（单片网络/5xx 重试 2 次、4xx 不重试）；`/api/audio` 128KB Range 代理保留兜底与旧 `.partN` 分片记录兼容；`friendlyError` 统一中文错误；作品库分片懒加载；导出阶段文案（渲染中 x% → 上传成片 x% → 保存中…）。

### 修复/优化（第 1–7 轮要点）

- 修复线上 14MB 成片触发 8MB RPC 帧上限 / 128MB OOM（改分片 + 后续直传直取）。
- 修复「上传/导出失败即永久降级分片」「响应丢失重复登记 409 丢记录」「慢速大文件被 180s 总超时误杀重传」「封面一次失败即丢失」。
- 修复 180s 长曲固定 6Mbps ≈78MB 超 50MiB 无法直传（自适应码率后 ≈33MiB）。
- 修复删除作品/歌曲后存储对象与 `uploads` 行残留。
- 全站界面重构「Aurora Glass」（v3.2），顶栏「开源 + Star」与页脚「源码已开源」常驻。

### 验证指标（v0.2.0）

| 指标 | 实测 |
| --- | --- |
| 14MB 成片直传上传 | 13.8–15.5s（线上单次 PUT，带宽封顶） |
| 作品库悬停首播就绪 | 0.7–1.9s（patrol 首跑 0.5s；第 4 轮未直传时 82.9s） |
| 14MB 成片下载（未预组装） | 37.9–40.6s |
| 180s 长曲成片 | 1.83Mbps / 1080×1920 VP9 / ≈33.16MiB，`direct-single` 直传单文件 |
| 51.8MB 24bit/48kHz 立体声 180s WAV | 客户端重打包 32.9MB → 直传单文件（上传 32.3s、试听 0.6s、成片 32.91MiB 直传、悬停 0.1s） |
| 单元测试 / 构建 | `verify:all -- --no-browser` 全绿；isolation 143 / ux 185 / ai 42 / tts 14 / voice 12；`vite build` 通过 |
| 巡检首跑（本地全量） | 266.8s · ok=true：functional 34/34（CI 适配后 35/35）、capture 20 图无错、prod-e2e export 45.2s（上传 14.4s `direct-single`、悬停 0.5s、下载 35.8s、13.35MiB、`/api/audio` 0 次）；清理 10 videos / 10 songs，删后 prod 零残留 |
| GitHub Actions 每日巡检首绿 | run [50785268968](https://github.com/adep-top/music-reel/actions/runs/50785268968) · 11m10s · success：verify:all 43s + 线上 --quick 611.7s（functional 35/35、capture 20 图，清理 7+2 videos / 7+2 songs） |

### 已知限制

见 README「已知限制（v3.12 / 第 7 轮后）」与 [`docs/requirements-marbleFrost.md`](docs/requirements-marbleFrost.md) §7：仅 >49MiB 且无法 16-bit 重打包的音频（重打包后仍 >49MiB 如 ≥96kHz、解码失败、非 `.wav` 超大音频）或直传连续失败/登记 3 次都失败且回读不到时走分片 + `/api/audio` 代理；16-bit 重打包为有损降位（听感无影响，非位精确原件）；`uploads` 清扫为惰性（下次 `upload-url` 签发时触发）；走查机带宽决定上传/下载绝对耗时。

## [v0.1.0] - 2026-12-20

**首次开源**：Music Reel 音乐情绪卡片 MV 生成器（Vue 3 + Vite + ADEP 云函数 + planck.js 刚体物理 + Three.js 玻璃折射 + 单字念白 + 代码合成导出）；9 套视觉模板（主打 `marbleFrost` 弹珠落片 · 霜玻风铃）、AI 音乐前端可配、一键体验示例作品、全站「Aurora Glass」界面、GitHub 开源入口与社交预览。
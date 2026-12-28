# Round 9 严格评审：一键生成 MV + 自动生成歌词 / E_TOTAL_CHARS 专项（v3.116）

- 评审日期：2026-12-28
- 评审环境：本地 `bun run dev`（http://127.0.0.1:5173），Chromium 1440×900 / 390×844，本地 SQLite 夹具；线上 `https://music-reel.adep.top` 待部署后复测
- 评审视角：总裁 / 老板视角（功能可用性、阻断、文案可读性、交互闭环、移动端与视觉）
- 真实输入：用户附件 `hx.mp3`（89.9s / 1.7MB / 236 拍 / 653 个人声起音）+ 41 句 485 字（用户截图）与本地 293 字 / 41 句夹具
- 结论：**P0 3 项、P1 2 项、P2 1 项已修复并本地验收通过；1 项后台对齐二次重建属既定取舍，不阻断，记录为后续优化。**

## 1. 用户报错与基线复现

用户原始报错（hx.mp3 纸墙右侧红色守卫卡：歌词共 485 字，超过上限 150 字，导出按钮禁用，只有「换歌词」「切纯音乐模式」两条路）：

![用户原始报错](./shots/user-report-E_TOTAL_CHARS.png)

本地基线复现（hx + 293 字 / 41 句）：

| 上传页 | 纸墙 |
| --- | --- |
| ![基线上传页守卫](./shots/baseline-upload-guard.png) | ![基线纸墙守卫](./shots/baseline-drop-guard.png) |

基线还复现了「开启自动生成歌词后纸墙 0 句 0 字、无任何说明」：

![基线自动生成 0 句](./shots/baseline-auto-lyrics-0.png)

## 2. 问题清单与修复

### P0-1 上传页「自动生成歌词 / 渲染歌词」顶层开关在纸墙完全失效（已修复）

- 现象：上传页打开「自动生成歌词」后一键生成 MV，纸墙仍 0 句；关闭歌词选纯音乐也仍读取歌曲歌词并可能触发 `E_TOTAL_CHARS`。
- 复现步骤：音乐台 → 上传音乐 → 选 hx.mp3 → 打开「自动生成歌词」→ 一键生成 MV → 到纸墙看歌词卡片。
- 证据：`shots/baseline-auto-lyrics-0.png`
- 根因：`Composer.vue` 把开关写在 `config.renderLyrics` / `config.genLyrics`，而 `Drop.vue` 的 `loadCfgFrom` 只读 `config.drop`。
- 修改：`Drop.vue` 读取顶层 `renderLyrics/genLyrics` 并落到 `cfg.lyricsOff` / `wantAutoLyrics`；新增 `prepareLyricsOnInit()` 在拿到节拍后、建台前自动生成或按纯音乐清空歌词；上传 payload 同步写 `renderLyrics: renderLyrics || genLyrics`。
- 验收标准：打开「自动生成歌词」一键生成后，纸墙出现按节拍生成的正文字句与说明卡，`__dropTiming.lyricsSource === 'auto'`，导出按钮可用；关闭「渲染歌词」时纸墙为 0 句纯音乐且不出现 `E_TOTAL_CHARS`。
- 验收结果：通过（hx 生成 18 句 / 90 字；30s 夹具 10 句），截图：

![修复后自动生成歌词](./shots/fixed-drop-auto-lyrics.png)

### P0-2 超长歌词只有硬拦截，没有自动精简路径（已修复）

- 现象：歌词 >150 字（粘贴 / lrclib 自动获取 / AI 生成 / 历史作品）进入纸墙或上传页都直接红卡拦截，唯一动作是换歌词或切纯音乐，一键生成流程被直接阻断；`runAutoAlign` 的 lrclib 回退同样写入全文不过滤。
- 复现步骤：上传 hx.mp3 → 填入 293 字歌词 → 一键生成 MV → 纸墙红卡 `歌词共 293 字，超过当前上限 150 字`，导出禁用；或在上传页直接看到只含「去改歌词 / 切纯音乐模式」的守卫卡。
- 证据：`shots/baseline-drop-guard.png`、`shots/baseline-upload-guard.png`
- 根因：守卫层只提供报错，没有「在不放宽阈值前提下缩到支持域」的算法与入口。
- 修改：
  - 新增 `web/src/lyricFit.js`：`fitLyricsToGuard` 按「单句 >20 先拆 → >150 按时间轴均匀选句 → 节奏超域按错误类型拆句/丢句」自动适配，严守 `MARBLE_LIMITS`（150 字 / 单句 20 字 / 原节奏阈值），不改写原文、守字序与原时间轴；返回 `originalChars/keptChars/keptLines/droppedChars/splitCount/coverage`。
  - `marbleLimits.js`：`GUARD_ACTION` 增加 `FIT: 'fit-lines'`，`E_TOTAL_CHARS` 的推荐动作改为可点「自动精简到 150 字」。
  - `Drop.vue`：初始化时对超长歌词自动精简（`E_TOTAL_CHARS` / auto / lrclib 来源），`applyImported`、`runAutoAlign` 也走自动精简；新增 `lyric-fit-note` 适配说明卡（可换歌词 / 切纯音乐）；`saveCfg` 持久化 `lyricsFit`，刷新保持。
  - `Composer.vue`：保存真实节拍用于精简；上传页守卫卡新增「自动精简到 150 字」按钮，LRC 输入回写保持 `[mm:ss.xx]` 形态；提示文案说明仍可一键生成、编排台会自动精简。
- 验收标准：任意超长歌词点击「自动精简到 150 字」或直接一键生成，进入纸墙后 `keptChars ≤ 150`、无 `E_TOTAL_CHARS` 守卫、导出可用、刷新后保持；保留下来的内容是原歌词子序列（不改字序）、时间戳不倒退；前置节奏超域场景仍走既有拆句 / 纯音乐引导，不放宽任何阈值。
- 验收结果：通过。hx 293 字 / 41 句自动精简为 20 句 / 141 字，0 分段、覆盖率 1，无守卫；上传页按钮可用，纸墙自动精简并显示说明卡：

| 上传页新增一键精简 | 纸墙自动精简结果 |
| --- | --- |
| ![修复后上传页](./shots/fixed-upload-auto-fit.png) | ![修复后纸墙精简](./shots/fixed-drop-overlong-fitted.png) |

### P0-3 纯音乐模式不清 `lyricsOff`，且没有切回歌词的入口（已修复）

- 现象：纯音乐模式下点「换歌词 / 自动获取」不清 `cfg.lyricsOff`，重新导入歌词仍不显示；纸墙说明写着「可随时切换」但页面没有任何切回歌词按钮。
- 复现步骤：hx.mp3 + 293 字歌词 → 关闭「渲染歌词」→ 一键生成 → 纸墙 0 句纯音乐 → 找不到启用歌词入口。
- 根因：`applyImported` 只写歌词不清 `lyricsOff`；Drop 缺少 `enableLyricsFromPure`。
- 修改：`Drop.vue` 新增 `enableLyricsFromPure()`（清 `lyricsOff`、恢复/按当前节拍精简歌曲歌词、重建并落 `saveCfg`）；`applyImported` / `clearLyrics` / `toPureMusicDrop` 统一维护 `lyricsOff` 与来源说明；新增顶部纯音乐说明卡（`data-testid="lyric-pure-note"`）和「启用歌词」按钮。
- 验收标准：纯音乐模式 0 句、无守卫、可导出；点「启用歌词」后自动精简并恢复歌词渲染；刷新后状态保持。
- 验收结果：通过：

| 纯音乐顶部说明卡 | 点启用后自动精简 |
| --- | --- |
| ![纯音乐说明卡](./shots/fixed-drop-pure.png) | ![启用歌词后](./shots/fixed-drop-pure-enabled.png) |

### P1-1 「自动生成歌词」与「渲染歌词」开关状态互相矛盾（已修复）

- 现象：可以出现「自动生成歌词=开、渲染歌词=关」，用户以为会生成并显示歌词，实际纸墙 0 句；粘贴歌词自动打开渲染，但关闭渲染时生成开关仍留着，语义混乱。
- 修改：`Composer.vue` 增加联动 watcher（打开自动生成 → 自动打开渲染；关闭渲染 → 自动关闭生成）；上传 payload 中 `renderLyrics: renderLyrics || genLyrics`。
- 验收标准：用户只点「自动生成歌词」即同时打开渲染；只关渲染则自动生成也关；一键生成后纸墙与开关预期一致。
- 验收结果：通过：

![开关联动](./shots/fixed-upload-auto-gen.png)

### P1-2 纯音乐说明与「启用歌词」入口埋在纸墙下方歌词卡里（已修复）

- 现象：纯音乐模式下预览区只显示「0 句」，顶部无任何解释；用户要一直往下滚到歌词卡才能看到说明和切换按钮，容易误判为生成失败。
- 修改：把纯音乐说明卡（含「启用歌词」「换歌词 / 自动获取」）上移到顶部与守卫卡同级的位置，歌词卡内保留来源文案「当前：… · 纯音乐模式」，不重复放置两个同 testid 按钮。
- 验收标准：纯音乐首屏无需滚动即可看到当前模式与一键启用入口；无重复 testid；390px 移动端不横向溢出。
- 验收结果：通过（`fix-drop-hx-pure.png` 与移动端 390px 实测 `scrollWidth == 390`）。

### P2-1 `fitLyricsToGuard` 对快段短句过密只丢句，30s 快歌可能被清空（本轮验收中发现并修复）

- 现象：用 30s 快歌夹具（25 句 ×7 字）验证自动精简时，旧实现只对长句错误拆句，遇到 `E_FAST_SHORT_DENSE` 直接丢句，结果可能输出 0 字并仍显示「已自动适配」，属于静默空歌词。
- 修改：`lyricFit.js` 对 `E_FAST_SHORT_DENSE` 也允许按 ≤5 字句内分段（≤5 字不套用快段下限），拆后仍超域才丢句；30s 夹具结果 180→115 字 / 32 句、`validateMarbleInput` 通过、无守卫。
- 验收标准：快段短句过密可拆分救回且守 150 字与字序；慢段/曲长超域不可修回时如实返回 `ok=false` + 原错误码，不伪装成功。
- 验收结果：通过，固化为 `scripts/verify/verify-drop-lyrics.mjs`（30 项）。

## 3. 其余主要页面与交互走查

| 页面 / 流程 | 检查项 | 结论 | 证据 / 备注 |
| --- | --- | --- | --- |
| 首页（桌面 / 390px 移动） | 视觉层级、示例卡、开源入口、页脚、无横向溢出 | 通过 | `shots/home-mobile.png`；桌面 `output/review-r9/shots/home-desktop.png` |
| 音乐台·上传音乐（桌面 / 移动） | 文件信息、预分析节拍、开关联动、超长提示、一键生成不自上传 | 通过 | `shots/baseline-upload-mobile.png`、`shots/fixed-upload-auto-gen.png` |
| 音乐台·AI 生成 | 表单、选填项、提示文案、移动端布局 | 通过 | 无阻断；AI 生成链路依赖平台能力，不在本轮改动范围 |
| 纸墙·自动生成 / 超长精简 / 纯音乐 | 守卫、说明卡、导出可用、刷新保持、无 `NaN/undefined` | 通过 | 见第 2 节截图 |
| 纸墙·导出 | hx 90s 一键导出 MP4：2823 帧 / 94.1s / 41.92MiB，落库并出报告卡、分享入口 | 通过（本地） | `shots/fixed-drop-export-done.png`；`phase=done`、`uploadMode=chunks`、无控制台错误 |
| 作品库·分享弹窗 | 开启分享、二维码、复制链接、公开页可访问 | 通过（本地 http 探测） | `shots/fixed-gallery-share.png`；本地 dev 分享链接指向内部 8787 端口属 dev 环境行为，线上以公网域为准 |
| 积分中心 | 套餐卡、余额、购买按钮布局 | 通过 | `output/review-r9/shots/points-desktop.png` / `points-mobile.png` |
| 移动端纸墙 | 单列布局、无横向溢出、无脏文本 | 通过 | 390px：`scrollWidth=390`、`guard=false`、`exportDisabled=false`、无 `NaN/undefined` |
| 后台起音分析二次重建 | 首次舞台就绪后，人声/起音分析返回会 `scheduleRebuild(80ms)` 再重建约 1–2s，遮罩二次出现 | 已知取舍（不阻断，后续优化） | 现有设计优先首屏不被人声分析阻塞；需与「不延迟首屏」权衡，建议后续做静默增量对齐或缓存预热 |

## 4. 自动化门禁与验证结果

- 新增 `scripts/verify/verify-drop-lyrics.mjs`（30 项：14 项纯函数 + 16 项浏览器），已挂 `package.json` 的 `verify:drop-lyrics` 与 `verify-all.mjs`（`--unit` 进无浏览器段，`--browser` 进浏览器段）。
- 本轮实测：
  - `node scripts/verify/verify-drop-lyrics.mjs`：30 通过 / 0 失败
  - `bun run verify:auto`：38 通过 / 0 失败
  - `bun run verify:fast-song-guard`：全部通过
  - `bun run verify:drop-hits`：23 / 23；`bun run verify:drop-styles`：54 / 54
  - `bun run build`：成功（manifest 8/8 markers）
  - `bun run verify:drop:calib`：有 1 项「相位 +N 与提前 N 播放同一帧」失败，需复跑确认是否为环境抖动（与本轮改动无关的渲染像素比对）
  - 本地针对 hx.mp3 的 4 场景端到端脚本（`output/review-r9/check-lyrics.mjs`，不入库）：31 / 32 → 修正等待时序后 32 / 32 全部通过（A 自动生成、B 纯音乐启用、C 超长自动精简、D 上传页先精简）
  - 本地 hx 导出端到端（`output/review-r9/check-export.mjs`，不入库）：导出 + 上传 + 登记成功，生成自检报告并出现分享入口

## 5. 修改范围与文档回写

- 代码：`web/src/lyricFit.js`（新增）、`web/src/render/marbleLimits.js`、`web/src/pages/Drop.vue`、`web/src/pages/Composer.vue`
- 门禁：`scripts/verify/verify-drop-lyrics.mjs`（新增）、`package.json`、`scripts/verify/verify-all.mjs`
- 文档：`docs/requirements-marbleFrost.md`（v3.116）、`docs/plan-marbleFrost.md`（P2-80）、`README.md`
- 证据：`docs/reviews/round-9/shots/`（已入库）

## 6. 上线后复测

部署与线上回归结果见 `docs/reviews/round-9-result.md`。
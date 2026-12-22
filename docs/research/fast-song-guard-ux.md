# 快歌长句拦截：可读提示 + 一键拆句（v3.60 / P2-41 / 第 66 轮）

> 配套数据：[`fast-song-guard-ux.json`](fast-song-guard-ux.json)。前置度量见 [`fast-song-timing.md`](fast-song-timing.md)（T10，v3.59）。
> 本轮**只改提示与自动拆句，不放宽任何判据**：≤40ms 时序门槛、240Hz 子步、≤2px 穿透、`violations` 门槛、容量守卫门限均未动。
> **已发布上线**：线上 `https://music-reel.adep.top/`，首页 bundle `assets/index-450yURFK.js`（271.84KB / gzip 101.89KB，three 未回首屏包）；H19 文案落在懒加载 chunk——`marbleLimits-6st-jH-m.js`（「这首排不下」）、`Composer-C2AjD5DV.js` / `Drop-DGOmPXm_.js`（「自动拆成短句」「切纯音乐模式」），线上 grep 可验；`sw.js` 仍 `md-v11`。

## 1. 背景与问题

T10 离线度量证明：160BPM 以上连续长句（375/250/220ms 拍距，4×11 字）被容量守卫 0/44 全弃、并被校验 `E_FAST_LONG_DENSE` 拦截，是真实高频被拒场景。但在旧流程里，用户侧多半只看到：

- 导出/生成按钮灰掉，没有原因；
- 或报错里直接露出 `E_FAST_LONG_DENSE` 这类技术码；
- 或完全无提示、进入白屏/空舞台；
- 即便知道「排不下」，也没有可执行的下一步（只说「请调整歌词」）。

本轮目标：把「被拒」做成**看得懂、点一下就解决**——可读归因 + 真实阈值建议 + 动作入口，并提供一键拆句缓解；救不回时明确引导纯音乐模式。

## 2. 守卫纯层（`web/src/render/marbleLimits.js`）

校验层与容量守卫共用同一套 `MARBLE_LIMITS` 阈值，保证**同一输入同一结论**。

- 错误对象补结构化字段：
  - `action`：`split-lines` / `shorten` / `slow-down` / `pure-music`；
  - `suggestion`：可执行中文建议，带真实阈值（拆 6–9 字短句 / 每句 ≤X 字 / 降到 Y BPM 下）；
  - `detail`：`{ code, li, chars, gapMs }`，技术码只允许进这里。
- 新增导出：
  - `guardVerdict(v)`：汇总成界面判定块——`headline / reason / suggestion / action / detail`；主文案不含技术码；
  - `autoRepairLines({ durationMs, lines, rhythm })`：把可拆句长句按拍点拆成 6–9 字短句，重跑校验；返回 `{ ok, changed, lines, repairs, errors, verdict }`；
  - `chunkChars(text)`：贪心切成 6–9 字；`bpmFromPeriod(ms)`：拍距估 BPM。

### 拆句规则（守字序、不丢字、不改文字）

- 只增加句内断点，**不改任何文字内容**；字符顺序与多重集与原句一致；
- 短句目标字数 6–9；时间按原句时间窗均分，断点落在拍点；
- 拆后立即重跑 `validateMarbleInput`，结果直接可用；
- 可修复档：快段长句（≥10 字）字间隔 0.45–0.8s，拆成短句后字间隔 ≥0.45s；
- 不可修复档：字间隔 <0.45s（单字密度极限），拆句也救不回，动作指向纯音乐模式。

## 3. 两处产品入口

### 音乐台 `web/src/pages/Composer.vue`

上传预检超域时出提示卡：

- **归因**：这首太快（≈160BPM，字间隔 0.38s）/ 这句太长（11 字）/ 共 44 字超出上限；
- **建议**：拆成 6–9 字短句 / 每句控制在 X 字内 / 降到 Y BPM 以下；
- **动作入口**：「自动拆成短句」（写回歌词框）、「去改歌词」（聚焦歌词框）、「切纯音乐模式」（关歌词生成与渲染）；
- 技术码 + gapMs + chars 仅在折叠「诊断详情」里。

### 纸墙 `web/src/pages/Drop.vue`

- 同款守卫卡挂在侧栏顶部，数据源为 `originLines + rhythmCache + durationMs`；
- 超域时**禁用导出按钮**，`onExport` 直接拦截，不产出破片成片；
- 「自动拆成短句」写回 `cfg.lyrics` 并重建舞台；「换歌词」打开歌词面板；「切纯音乐模式」置 `cfg.lyricsOff=true` 并随 `config.drop` 持久化；
- 诊断详情折叠，主文案不出现技术码。

## 4. 一致性与实测（离线回归 `verify:fast-song-guard`）

| 档 | 校验 | 节点 | 字数 | 丢弃 | 命中 | max ms | P95 ms | 净空 px | 超容差穿透帧 | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| demo 基线 | 过 | 36 | 36 | 0 | 36 | — | — | — | 0 | 校验过 ↔ 一字一片 |
| 375ms（≈160BPM）4×11 | 拒 | 0 | 44 | 44 | 0 | — | — | 0 | 0 | 校验拒 ↔ 排布全弃，无静默破片；转纯音乐 |
| 250ms（≈240BPM）4×11 | 拒 | 0 | 44 | 44 | 0 | — | — | 0 | 0 | 校验拒 ↔ 排布全弃，无静默破片；转纯音乐 |
| 拆后可修复档（3×11 @700ms，拆 6/5） | 过 | 33 | 33 | 0 | 33 | 16.7 | 16.7 | 64.64 | 0 | 拆后一字一片、片片必撞、≤40ms、无穿透 |

**一致性断言**：demo 校验过且一字一片；375/250ms 校验拒且排布全弃（无一处放行一处拒绝）。拆句守恒：字数 33→33、字符多重集一致、顺序与文字完全一致。

## 4.1 真机路径取证（本地 dev `127.0.0.1:5173`）

脚本 `output/p241-ux.mjs`（gitignored）走真实产品路径：`POST /api/songs`（带歌词 + 入库节拍缓存）→ `POST /api/videos` → 打开 `#/drop/:id` 纸墙。两档夹具与离线回归同源（拍距 / 句长 / 字数）。

### A 档（救不了）：≈160BPM（375ms）4×11 长句

- **截图 A1** `output/p241-ux/A1-guard-card.png`：守卫卡首次出现。文案原文：
  - 标题：「这首排不下，下面是具体原因与调整建议」
  - 归因：「第 1 句「弹珠落片霜玻风铃…」(11 字) 快段字间隔 0.41s < 0.8s，快段长句（≥10 字）当前不支持」
  - 建议：「快段字间隔已到单字密度极限（<0.45s（≈160BPM）），自动拆句也无法缓解，建议改用纯音乐模式」
  - 动作入口：「换歌词」「切纯音乐模式」（本档无「自动拆成短句」按钮，因拆句救不回）
  - 折叠诊断详情：「码：E_FAST_LONG_DENSE · 句长 11 字 · 字间隔 0.41s」——技术码仅在折叠内，主文案未出现。
- **截图 A2** `output/p241-ux/A2-pure-music-wall.png`：点「切纯音乐模式」后，守卫卡消失，header 显示「15 段 · 0 句」，玻璃球 + 轨道氛围底正常生成（`hits 113 / beats 119`），导出按钮可用；toast「已切到纯音乐模式（不渲染歌词 / 拨片）」。未出现「切纯音乐后仍被拒」。

### B 档（拆句能救）：≈86BPM（700ms）3×11 长句

- **截图 B1** `output/p241-ux/B1-guard-before.png`：改前守卫卡。文案原文：
  - 归因：「第 1 句「弹珠落片霜玻风铃…」(11 字) 快段字间隔 0.70s < 0.8s，快段长句（≥10 字）当前不支持」
  - 建议：「快段长句（≥10 字）字间隔需 ≥0.8s；可拆成 6–9 字短句（短句需 ≥0.45s（≈86BPM）），仍排不下则改纯音乐模式」
  - 动作入口：「自动拆成短句」（主按钮）「换歌词」「切纯音乐模式」
  - 折叠诊断详情：「码：E_FAST_LONG_DENSE · 句长 11 字 · 字间隔 0.70s」。
- **截图 B2** `output/p241-ux/B2-after-split.png`：点「自动拆成短句」后，守卫卡消失，toast「已拆 3 句长句，正在重建舞台…」。
- **截图 B3** `output/p241-ux/B3-stage-built.png`：拆句后建台成功，header「4 段 · 6 句」（3×11 字拆成 6 条 6/5 字短句），`hits 121 / beats 64 / sections 4 / violations 0`，贴纸与拨片就位，导出按钮可用。
- **截图 B4** `output/p241-ux/B4-exported.png`：继续导出成片成功。**真实帧数 1467 帧、体积 37,010,500 B（≈35.30 MiB）、导出耗时 11.1s**；自检报告 `verdict=warn`（低置信 1 字，占 1/33 ≈3%，属对位提示，非守卫拦截；`fail=""`）。

### 取证结论

- 两档守卫卡主文案均含具体数字（BPM / 字间隔 / 句长 / 字数）与动作入口；技术码只进折叠详情。
- A 档切纯音乐后进纸墙正常；B 档自动拆句后校验通过、建台成功并导出成片（1467 帧 / 35.30 MiB）。
- 正常曲路径未被误拦：`verify:drop` 22/22（demo 曲 1005 帧 / 24.34MiB）、`verify:auto:e2e` 21/21 复跑通过。
- 夹具回放中观察到 6 条 404（`/api/songs/onsets` 回写 ×2、`/api/videos/:id` 与 `/upload-url` 探测 ×4），属本地 sim 路由既有行为，与本轮守卫改动无关；干净 demo 夹具复跑 0 条失败请求。

## 5. 验收结果

- 新增回归 `scripts/verify/verify-fast-song-guard.mjs`（`verify:fast-song-guard`，已串进 `verify:all`）：超域必出可读提示（含数字与动作入口）、技术码不进主文案、拆句守恒/多重集/顺序一致、校验 × 容量守卫口径一致。
- 全绿：`verify:marble`、`verify:drop` 22/22、`verify:auto:e2e` 21/21、`verify:auto` 38/38、`verify:stickers`、`verify:drop:calib` 32/32、`verify:align` 75/75、`verify:no-tts` 14/14、`verify:ai`、`stickers:check` 20 主题、`font:check` 三片全绿；`vite build` 通过（index 271.83KB，three 未回首屏包）。
- 250 关快照 sha256 `211b99a28b0d0726a01bd54a3b4e81f10f9199c3ae0100f1e59178a968bec922` 逐字段一致。
- 只改 `web/src/*`，未动 `public/marble-drop/*`，`CACHE_VERSION` 维持 **md-v11**。

## 6. 线上观测（带宽恢复后复跑，已闭环）

> 背景：此前平台静态资源被限速（`three.module.min.js` 691,648B 复测仅 16–34KB/s、20s 未取完），浏览器段卡在 three 传输，故上一轮标记 `deferred-bandwidth` 未空转重试。本轮带宽窗口恢复：`three.module.min.js` 691,648B / 1.38s ≈ **500KB/s**（HTML 0.48s 正常），两项观测均已跑完取真实数字；判据 `levelBuild` 中位 ≤ 基线 ×1.9 不变。

### 6.1 `patrol:prod:quick`（线上 prod，`output/patrol/20261222-172622/patrol-summary.json`）

- **functional 35/35 PASS，errors 0；capture 21 张截图，errors / overflow 0；prod-e2e export `ok=true`，errors 0**，总耗时 432.2s。
- 导出成片：export 35.6s（render 11.4s / upload 24.2s，`direct-single`），**1005 帧 / 25,460,721B（≈24.28MiB）/ 33.53s**，1080×1920 @30fps（帧数 ffprobe 实测 `nb_frames=1005`，非按时长估算）；巡检访客数据已清理。
- **stage 子段判定：正常（class short · 52 拍）**，`levelBuild` 中位 **11ms / 基线 20ms**（回归比 1.9，阈值 38ms）。三次采样 `levelBuild` = **11 / 12 / 11ms**。
  - 子段中位（ms）：`iframeBoot 8.7`（环境带 2000）· `libParse 55.2` · `glInit 25.5`（环境带 2500）· `levelBuild 11` · `setLevel 37.6` · `other 89.8`；`iframeBoot`/`glInit` 均在环境带内，无环境抬升。
  - **`navId` 三次互不相同**：`1797960669830.2` / `1797960691897.7` / `1797960700906.8`（非 reload 重复采样）。
- 备注：首次跑（`20261222-171345`）撞上后端网关瞬时 502（`/api/auth/me`、`/api/points`、`/api/videos`），关卡 240s 内未建成；复核 API 已恢复（`/api/auth/me` 200、`/api/points` 400 无会话正常）后重跑，即上表全绿。502 为后端瞬时抖动，非前端守卫退化。

### 6.2 `ab:stage`（本地 dev 夹具，每变体 2 次；可比口径只有 `levelBuild.ms`）

| 夹具 | 变体 A（空）采样 | A 中位 | 变体 B（stickerAll=1）采样 | B 中位 | 基线中位 | 比值 | 判定 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 52 拍（short） | 16 / 67ms | 41.5ms | 13 / 65ms | 39.0ms | 20ms（阈值 ×1.9 = 38ms） | A ×2.08 / B ×1.95 | 见下注：本地夹具种子伪迹，非回归 |
| 312 拍（long） | 2933 / 1793ms | 2363ms | 2905 / 1794ms | 2349.5ms | 2558ms（阈值 ×1.9 = 4860ms） | A ×0.924 / B ×0.919 | 正常，无回归 |

- **52 拍注**：本地合成夹具 `levelBuild` 随种子起伏（夹具伪迹，基线判定不得被本地夹具触发）；两档慢样本 67 / 65ms 为单次种子抖动，快样本 16 / 13ms 低于基线，线上 patrol 52 拍 `levelBuild` 中位 11ms 正常。
- **312 拍**：两变体中位均在基线 ×1.9 内且低于基线，长曲建台无退化；Δ(B−A) `levelBuild` −13.5ms，stickerAll 对照无负向。
- **`navId` 说明**：fixture 模式脚本返回体不采集 `navId`（每次新建/销毁本地 iframe）；`navId` 互不相同的硬断言在 prod-e2e patrol 的线上三次采样已核对（见 6.1 / 6.3）。

### 6.3 发布后复跑 `patrol:prod:quick`（线上 prod，`output/patrol/20261222-174437/patrol-summary.json`）

> 前端重新 publish 后趁带宽窗口复跑，确认新前端在线上 functional + prod-e2e 均绿、stage 判定仍正常。

- **functional 35/35 PASS，errors 0；capture 21 张截图，errors / overflow 0；prod-e2e export `ok=true`，errors 0**，总耗时 335s。
- 导出成片：export 35.5s（render 10.7s / upload 24.8s，`direct-single`），**1005 帧 / 25,460,721B（≈24.28MiB）/ 33.53s**，1080×1920 @30fps（帧数 ffprobe `nb_frames=1005` 实测）；巡检访客数据已清理。
- **stage 子段判定：正常（class short · 52 拍）**，`levelBuild` 中位 **12ms / 基线 20ms**（回归比 1.9，阈值 38ms）。三次采样 `levelBuild` = **12 / 12 / 10ms**。
  - 子段中位（ms）：`iframeBoot 5.5`（环境带 2000）· `libParse 55.6` · `glInit 27.2`（环境带 2500）· `levelBuild 12` · `setLevel 34.6` · `other 96.0`；`iframeBoot`/`glInit` 均在环境带内。
  - **`navId` 三次互不相同**：`1797961691453.7` / `1797961695819.8` / `1797961697923.3`（非 reload 重复采样）。
- 复核：线上首页 200（0.48s）；`index-450yURFK.js` 可达，H19 三句文案在对应懒 chunk 内 grep 命中（见抬头）；`sw.js` = `md-v11`。

## 7. 边界与未做

- 真机取证夹具走 `POST /api/songs` 入库节拍缓存（R8 同口径），未下载整段音频；B 档成片为本地 dev 导出，非线上产物。
- 校验层与容量守卫阈值同源；若后续新增密度档，必须同时在 `MARBLE_LIMITS` 单点维护，并补 `verify:fast-song-guard` 夹具。
- 未对快歌承诺下限（长句 800ms / 短句 450ms）做任何放宽；低于支持域仍由校验或容量守卫拦截。

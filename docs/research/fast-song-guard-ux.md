# 快歌长句拦截：可读提示 + 一键拆句（v3.60 / P2-41 / 第 66 轮）

> 配套数据：[`fast-song-guard-ux.json`](fast-song-guard-ux.json)。前置度量见 [`fast-song-timing.md`](fast-song-timing.md)（T10，v3.59）。
> 本轮**只改提示与自动拆句，不放宽任何判据**：≤40ms 时序门槛、240Hz 子步、≤2px 穿透、`violations` 门槛、容量守卫门限均未动。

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

## 5. 验收结果

- 新增回归 `scripts/verify/verify-fast-song-guard.mjs`（`verify:fast-song-guard`，已串进 `verify:all`）：超域必出可读提示（含数字与动作入口）、技术码不进主文案、拆句守恒/多重集/顺序一致、校验 × 容量守卫口径一致。
- 全绿：`verify:marble`、`verify:drop` 22/22、`verify:auto:e2e` 21/21、`verify:auto` 38/38、`verify:stickers`、`verify:drop:calib` 32/32、`verify:align` 75/75、`verify:no-tts` 14/14、`verify:ai`、`stickers:check` 20 主题、`font:check` 三片全绿；`vite build` 通过（index 271.83KB，three 未回首屏包）。
- 250 关快照 sha256 `211b99a28b0d0726a01bd54a3b4e81f10f9199c3ae0100f1e59178a968bec922` 逐字段一致。
- 只改 `web/src/*`，未动 `public/marble-drop/*`，`CACHE_VERSION` 维持 **md-v11**。

## 6. 线上观测（受带宽阻塞）

平台静态资源仍被限速：`/marble-drop/vendor/three.module.min.js` 691,648B，25s 仅下 401,184B（≈16.0KB/s）。`ab:stage`（52/312）与 `patrol:prod:quick` 浏览器段在该带宽窗口下会卡在 three 传输，按规则**未空转重试**，标记 `deferred-bandwidth`，待带宽恢复复跑；判据 `levelBuild` 中位 ≤ 基线 ×1.9。

## 7. 边界与未做

- 超域产品路径的浏览器截图需注入快歌夹具（合成 375/250ms 节拍）；本轮以离线回归断言守卫契约，真实产品路径（本地 dev）由 `verify:drop` / `verify:auto:e2e` 覆盖，未出现守卫误拦。
- 校验层与容量守卫阈值同源；若后续新增密度档，必须同时在 `MARBLE_LIMITS` 单点维护，并补 `verify:fast-song-guard` 夹具。
- 未对快歌承诺下限（长句 800ms / 短句 450ms）做任何放宽；低于支持域仍由校验或容量守卫拦截。

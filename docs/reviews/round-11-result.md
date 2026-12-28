# Round 11 上线复测与截图评审结果（v3.120 / P2-9 自动歌词多套氛围词）

- 复测时间：2026-12-28（CST）
- 线上地址：https://music-reel.adep.top（生产 IP 47.119.137.242，`curl --resolve` / Playwright `--host-resolver-rules` 直连）
- 代码提交：`e5d5ad9`（`P2-9: 自动歌词多套氛围词可切换并持久化（v3.120）`）；基线 `2e0dc0d`。
- 发布身份：`index=index-B_WZwryX.js`、`drop=Drop-CytNHat4.js`、`sw=md-v17`、`level=2`；线上 `release-manifest.json` `builtFrom.sha=e5d5ad92460c970f538d3798d63c6983140e70e3`、`dirty=false`、`runtime={"exec":"node","node":"22.23.2","bun":null}`。
- 发布过程：`NODE_OPTIONS="--require /tmp/adep-dns-patch.cjs" bun run release`，fullgate 阶段在 worktree 独立 dev server（端口 5199）跑完整 `verify:all`——**44 步 / 256,177ms / exitCode 0 / 浏览器段 run**，通过后上传；`chunkCheck.indexMatch/dropMatch=true`、`runtimeChanged=false`、`verificationComplete=true`。身份表 `output/release/2026-12-28T09-07-39-266Z/meta.json`；账本 `output/release/ledger.json`（`latest.sha=e5d5ad92460c`）。
- 发布后巡检：`bun run verify:prod-markers` 全绿（8 标记 hit + 4 缓存头 + chunk 身份 + manifest sha/index/drop/versions/markers/indexMd5 全 ✓）。
- 线上复测脚本（不入库）：`output/r11/online-shots.mjs`（27 项）、断言明细 `output/r11/online-report.json`；线上截图：`docs/reviews/round-11/online/`；本地评审记录与截图：`docs/reviews/round-11/round-11-review.md`、`docs/reviews/round-11/shots/`。

## 1. 总结论

**核心链路通过，无阻断 / 严重问题，线上版本稳定可用。** 线上复测 **27/27 通过**：

- 默认套（温柔晚风）自动生成 **10 句 / 40 字**，歌词来源 `auto`，无 `E_TOTAL_CHARS` 守卫，导出按钮可用，侧栏无 `NaN/undefined/Infinity`；`lyricsStyle=default`，三枚 chips 均渲染、默认套激活。
- 切「夜色星河」：`lyricsStyle=night`、chip 激活、句文本整组替换为 night 词池，仍无守卫、导出可用、无脏文本。
- 切「海风海岸」：`lyricsStyle=sea`、chip 激活，歌词与前两套均不同；仍无守卫、导出可用。
- 刷新后保持 `sea` 风格，歌词与海风套逐字一致（确定性重建），无守卫、说明卡在、导出可用。
- 390×844 移动端：保持 `sea` 风格、三 chips 可见、`scrollWidth=innerWidth=390` 无横向溢出；页面无未捕获错误。

### 三套词风线上实测句（30s `piano-slow-fast.m4a` 夹具，各 10 句 / 40 字）

| key | 展示名 | 线上实测句（全 10 句） | 句数 / 字数 |
| --- | --- | --- | --- |
| `default` | 温柔晚风 | （本地夹具同口径：风轻轻 / 月光微 / 夜色柔 / 心事慢 …） | 10 / 40 |
| `night` | 夜色星河 | 夜色温柔、星子微光、月光漫山、银河轻流、晚星归途、萤火微光、夜雾朦胧、孤星长夜、云沉月弯、灯影暖光 | 10 / 40 |
| `sea` | 海风海岸 | 海风轻吹、浪花拍岸、潮声入眠、海鸥掠浪、碧海连天、帆影逐风、潮汐沙洲、浪花碎珠、海风归舟、碧波夕阳 | 10 / 40 |

## 2. 线上逐项结果

| # | 用例 | 线上实测 | 证据截图 | 判定 |
| --- | --- | --- | --- | --- |
| 1 | 访客 id 生成 | `v_…` 落 localStorage | — | 通过 |
| 2 | 默认套自动生成歌词 | 10 句 / 来源 auto / `lyricsStyle=default` | `r11-online-default.png` | 通过 |
| 3 | 自动生成说明卡 + 无守卫 | 「已按节拍生成 10 句 / 40 字氛围歌词」，无守卫卡 | `r11-online-default.png` | 通过 |
| 4 | 导出按钮可用 | `.export-btn` 未禁用 | `r11-online-default.png` | 通过 |
| 5 | 侧栏无脏文本 | 无 `NaN/undefined/Infinity` | — | 通过 |
| 6 | 三 chips 渲染 | default/night/sea 均在，默认套激活 | `r11-online-default.png` | 通过 |
| 7 | 切夜色星河 | `lyricsStyle=night`、chip 激活、句文本替换 | `r11-online-night.png` | 通过 |
| 8 | 切套后无守卫 / 导出可用 | 守卫空、导出未禁用 | `r11-online-night.png` | 通过 |
| 9 | 夜色歌词无脏文本 | 无 `NaN/undefined/Infinity` | — | 通过 |
| 10 | 切海风海岸 | `lyricsStyle=sea`、chip 激活、歌词与前两套互异 | `r11-online-sea.png` | 通过 |
| 11 | 海风套无守卫 / 导出可用 | 守卫空、导出未禁用 | `r11-online-sea.png` | 通过 |
| 12 | 刷新持久化（风格） | 刷新后 `lyricsStyle=sea` | `r11-online-reload-sea.png` | 通过 |
| 13 | 刷新持久化（歌词确定性） | 歌词与海风套逐字一致 | `r11-online-reload-sea.png` | 通过 |
| 14 | 刷新后无守卫 / 说明卡在 / 导出可用 | 守卫空、说明卡在、导出未禁用 | `r11-online-reload-sea.png` | 通过 |
| 15 | 移动端 390 保持 sea 风格 | `lyricsStyle=sea` | `r11-online-mobile-sea.png` | 通过 |
| 16 | 移动端无横向溢出 | `scrollW=390 / innerW=390` | `r11-online-mobile-sea.png` | 通过 |
| 17 | 移动端三 chips 可见 | 三枚 chip 均在 DOM | `r11-online-mobile-sea.png` | 通过 |
| 18 | 页面无未捕获错误 | `pageerror` / console error 0 条 | — | 通过 |

完整断言明细（27 项）见 `output/r11/online-report.json`（不入库）。

## 3. 门禁与反证

- `verify:auto`（`verify-auto-lyrics.mjs`）：**150 项 / 0 失败**——≥3 套描述/词池合法、每套 4 场景（快 90s / 慢 30s / 无节拍 60s / 慢 180s）合法全排 + 确定性、默认套不传 style / 显式 default / 非法 key 三者逐字一致、各套文本互异且含独有句、切套句数字数不变。
- `verify:drop-lyrics`：**61 项（30 纯函数 + 31 浏览器）**——默认 chip 态、三 chip 渲染、切夜色星河文字替换 / 无守卫 / 导出可用、刷新持久化与确定性歌词一致。
- 本地回归：`verify:drop-hits` 23/23、`verify:drop-styles` 54/54、`verify:determinism`、`verify:auto:e2e` 26/26、`verify:drop` 全绿、`bun run build` 通过。
- 反证：把 `night` 词池别名挂到默认池 → 门禁 **2 项红**（句文本互不相同 + 夜色星河独有句），exit 1；恢复后 150/0。
- 发布 fullgate：44 步 0 失败（见上「发布过程」）。

## 4. 总裁 / 产品总监视角评审

- **阻断 / 严重问题：0 项。**
- 能用：上传 / 示例曲进纸墙即自动出氛围词；说明卡直接给出三枚可点风格 chip，当前套高亮，toast 带「套名 + 句数 / 字数」。
- 说清：三套命名（温柔晚风 / 夜色星河 / 海风海岸）语义可辨，词池文本互不相同；海风海岸套触发海面主题贴纸（沙滩椅 / 浪花），与既有关键词打分联动一致。
- 真生效：切套后句文本整组替换（`__dropTiming.lyricTexts` 前后比对），不是只换高亮；刷新后风格与歌词同时保持。
- 不回归：不显式选风格仍走默认套；旧作品、旧门禁不回归；守卫 / 导出 / 纯音乐链路未破坏。
- 响应式：390px chips 与动作按钮换行排布，无横向溢出、无脏文本、无控制台错误。

## 5. 范围与取舍

- 未改 `functions/`、未碰 `public/marble-drop/*`（`CACHE_VERSION` 维持 `md-v17`）、未碰扣费 / 积分 / 发票、未新增 npm 依赖、未放宽任何既有阈值（150 字 / 单句 20 字 / 节奏门槛 / 240Hz 子步 / ≤2px 穿透）。
- 切套不改句数 / 字数（选型算法与词风解耦，句数 / 字数由节拍与曲长决定）；某套在极端短曲排不下时回退原套并 toast，不丢字、不静默换套。
- 风格选择只作用于自动生成歌词；导入 / 歌曲自带 / lrclib 来源不受影响；旧版 `#/editor-legacy` 编排台不暴露切换，保持默认套。

## 6. 遗留 / 后续项（登记）

- 如后续要按词风调整句长 / 句数偏好（例如夜色套偏短句、海风套偏长句），需另立需求改选型算法。
- 线上真实访客会话 / 扣费链路未触碰（按约束不造会话、不验扣费）；本轮线上复测使用临时夹具歌曲 / 作品，测后已按访客清理。

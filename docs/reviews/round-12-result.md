# Round 12 上线复测与截图评审结果（v3.121 / P2-10 移动端纸墙「导出并保存」吸底常驻）

- 复测时间：2026-12-28（CST）
- 线上地址：https://music-reel.adep.top（生产 IP 47.119.137.242，`curl --resolve` / Playwright `--host-resolver-rules` 直连）
- 代码提交：`7e2e5126f52a58fdc4930e627185fb8f092cff27`（短 `7e2e512`，`P2-10: 移动端纸墙导出操作条吸底常驻（v3.121）`）。
- 发布身份：`index=index-ChBDkmER.js`、`drop=Drop-CtJ2u4BE.js`、`sw=md-v17`、`level=2`；线上 `release-manifest.json` `builtFrom.sha=7e2e5126f52a`、`dirty=false`、`runtime={"exec":"node","node":"22.23.2","bun":null}`。
- 发布过程：`NODE_OPTIONS="--require /tmp/adep-dns-patch.cjs" bun run release`（未用 `--skip-full-gate`），fullgate 阶段在 worktree 独立 dev server（端口 5199）跑完整 `verify:all`——**45 步 / 266,229ms / exitCode 0 / 浏览器段 run**，通过后上传；`chunkCheck.indexMatch/dropMatch=true`、`runtimeChanged=false`、`verificationComplete=true`、`unknownItems=[]`。身份表 `output/release/2026-12-28T09-43-18-055Z/meta.json`；账本 `output/release/ledger.json`；发布日志 `output/release/r12-release.log`。
- 发布后巡检：`bun run verify:prod-markers` 全绿（8 标记 hit + 4 缓存头 + chunk 身份相等 + manifest sha/index/drop/versions/markers/indexMd5 全 ✓）。
- 线上复测脚本（不入库）：`output/r12/online-shots.mjs`（32 项），断言明细 `docs/reviews/round-12/online/report.json`；线上截图：`docs/reviews/round-12/online/`；本地评审记录与截图：`docs/reviews/round-12/round-12-review.md`、`docs/reviews/round-12/`。

## 1. 总结论

**核心链路通过，无阻断 / 严重问题，线上版本稳定可用。** 线上复测 **32/32 通过**（390×844 14 项 + 360×800 14 项 + 桌面 1440×900 4 项）：

- 两档移动端导出条首屏即 `position:fixed` 贴底，含 `env(safe-area-inset-bottom)` 安全区规则；滚到正文任意位置后条仍 fixed、仍在视口内，「导出并保存」主按钮稳态可见未禁；`scrollWidth == innerWidth` 无横向溢出；滚到底后最后一段内容 bottom ≤ 条顶，未被遮挡；导出遮罩同屏时「取消生成」按钮在遮罩体内、bottom ≤ 条顶，不被吸底条压住；`.toast-host`（z=130）层级高于吸底条（z=30）。
- 桌面 1440×900：导出条 `position=static` 留在头部右侧原位（top=112），主按钮可见未禁，无横向溢出，布局与视觉与本地一致、不回归。

## 2. 线上逐项结果

### 390×844（线上实测）

| # | 断言 | 线上实测 | 判定 |
| --- | --- | --- | --- |
| 1 | 首屏 fixed 定位 | `position=fixed` | 通过 |
| 2 | 首屏贴底 | 条 top=719 / bottom=844 / h=125 / w=390 | 通过 |
| 3 | 首屏无横向溢出 | `scrollWidth=390 / innerWidth=390` | 通过 |
| 4 | 首屏主按钮可见未禁 | 按钮 x=182 / y=785 / w=189 / h=42，`disabled=false` | 通过 |
| 5 | 含安全区规则 | 命中 `env(safe-area-inset-bottom)` | 通过 |
| 6 | toast 层级高于吸底条 | toast z=130 > 条 z=30 | 通过 |
| 7 | 滚底后仍 fixed | `position=fixed` | 通过 |
| 8 | 滚底后仍在视口 | top=719 / bottom=844 | 通过 |
| 9 | 滚底后无溢出 | `scrollWidth=390 / innerWidth=390` | 通过 |
| 10 | 滚底后按钮可见未禁 | 按钮稳态可见、`disabled=false` | 通过 |
| 11 | 末尾内容不被遮挡 | 末块 `P.hint` bottom=561 ≤ 条顶 719 | 通过 |
| 12 | 遮罩取消按钮存在 | `cancel-export-overlay` 存在 | 通过 |
| 13 | 遮罩取消在视口 | cancel top=476 / bottom=516 | 通过 |
| 14 | 遮罩取消不被条压 | cancel bottom=516 ≤ 条顶 719 | 通过 |

### 360×800（线上实测）

| # | 断言 | 线上实测 | 判定 |
| --- | --- | --- | --- |
| 15 | 首屏 fixed 定位 | `position=fixed` | 通过 |
| 16 | 首屏贴底 | 条 top=675 / bottom=800 / h=125 / w=360 | 通过 |
| 17 | 首屏无横向溢出 | `scrollWidth=360 / innerWidth=360` | 通过 |
| 18 | 首屏主按钮可见未禁 | 按钮 x=167 / y=741 / w=174 / h=42，`disabled=false` | 通过 |
| 19 | 含安全区规则 | 命中 `env(safe-area-inset-bottom)` | 通过 |
| 20 | toast 层级高于吸底条 | toast z=130 > 条 z=30 | 通过 |
| 21 | 滚底后仍 fixed | `position=fixed` | 通过 |
| 22 | 滚底后仍在视口 | top=675 / bottom=800 | 通过 |
| 23 | 滚底后无溢出 | `scrollWidth=360 / innerWidth=360` | 通过 |
| 24 | 滚底后按钮可见未禁 | 按钮稳态可见、`disabled=false` | 通过 |
| 25 | 末尾内容不被遮挡 | 末块 `P.hint` bottom=517 ≤ 条顶 675 | 通过 |
| 26 | 遮罩取消按钮存在 | `cancel-export-overlay` 存在 | 通过 |
| 27 | 遮罩取消在视口 | cancel top=464 / bottom=504 | 通过 |
| 28 | 遮罩取消不被条压 | cancel bottom=504 ≤ 条顶 627（遮罩态条 h=173 / top=627） | 通过 |

### 桌面 1440×900（线上实测）

| # | 断言 | 线上实测 | 判定 |
| --- | --- | --- | --- |
| 29 | 非 fixed | `position=static` | 通过 |
| 30 | 留在头部原位 | 条 top=112 / w=538 / h=46 | 通过 |
| 31 | 主按钮可见未禁 | 按钮 x=1238 / y=118 / w=122 / h=34，`disabled=false` | 通过 |
| 32 | 无横向溢出 | `scrollWidth=1440 / innerWidth=1440` | 通过 |

完整断言明细（32 项，含各矩形 JSON）见 `docs/reviews/round-12/online/report.json` 与 `measurements.json`。

### 线上截图清单

| 截图 | 视口 | 内容 |
| --- | --- | --- |
| `online/online-mobile-390-first.png` | 390×844 | 首屏吸底条两行、毛玻璃，主按钮可用 |
| `online/online-mobile-390-scroll.png` | 390×844 | 中段滚动，条固定底部 |
| `online/online-mobile-390-bottom.png` | 390×844 | 滚到底，末块与条顶有间隙 |
| `online/online-mobile-390-mask.png` | 390×844 | 遮罩同屏，取消生成在条上方 |
| `online/online-mobile-360-first.png` | 360×800 | 首屏吸底条 |
| `online/online-mobile-360-scroll.png` | 360×800 | 中段滚动 |
| `online/online-mobile-360-bottom.png` | 360×800 | 滚到底，末块 bottom 517 ≤ 条顶 675 |
| `online/online-mobile-360-mask.png` | 360×800 | 遮罩同屏，cancel bottom 504 ≤ 条顶 627 |
| `online/online-desktop-1440.png` | 1440×900 | 桌面条 static 原位，侧栏完整可见 |

## 3. 门禁与反证

- 常驻门禁 `verify:mobile-sticky-export`（`scripts/verify/verify-mobile-sticky-export.mjs`，`bun run verify:mobile-sticky-export`）：**32 项 / 0 失败**，串入 `verify:all` 浏览器段（verify-topbar 之后、verify-ops-entry 之前）。断言口径：390 / 360 各 14 项（fixed、贴底、无溢出、按钮可见未禁、安全区规则、toast 层级；滚底后 fixed / 在视口 / 无溢出 / 按钮可用 / 末尾不遮挡；遮罩取消存在 / 在视口 / 不被压），桌面 4 项（非 fixed、留原位、按钮可用、无溢出）。
- 本地回归：`bun run build` 通过；`verify:topbar` 全绿；`verify:drop-lyrics` 61 项（30 纯函数 + 31 浏览器）全绿；`verify:drop` 全绿；`verify:drop-hits` 23/23；`verify:drop-styles` 54/54。
- **反证（去吸底必须红）**：临时把移动端 `.sticky-export` 的 `position:fixed` 改为 `static`，门禁真红——390 / 360 两档共 14 项失败（fixed 定位、滚底常驻、滚底按钮可见、末尾遮挡、遮罩不压），exit 1；恢复 fixed 后 32/0。
- 发布 fullgate：45 步 0 失败（见上「发布过程」），其中 P2-10 专项步 10,285ms ok。

## 4. 生产夹具数据清理

- 线上复测脚本自身创建的 3 个访客（各 1 作品 + 1 歌曲）已由脚本收尾自动删除：`videosDeleted=3` / `songsDeleted=3` / `failed=[]`（明细见 `online/report.json` 的 `cleanup`）。
- 探针脚本（`output/r12/probe-css.mjs`、`probe-css2.mjs`）在前两轮调试中残留 5 组匿名草稿（5 videos + 5 songs + 10 `drop_layouts` 行，均为内置演示音频、无上传文件、无预扣 / 流水行），已在生产项目库（`projects/0e8976ca-11fb-4201-a78c-ed517de12335.db`）逐条删除并复核为 0；删除前已备份库到生产机 `/tmp/music-reel-r12-backup-*.db`。剩余 `%夹具%` 记录为 12-24 历史轮次与 P2-9 夹具，不在本轮范围，未动。

## 5. 总裁 / 产品总监视角评审

- **阻断 / 严重问题：0 项。**
- 能用：手机上进纸墙即见「导出并保存」常驻底部；长页面滚动中按钮不脱离视口，预览满意后可直接点出片。
- 说清：吸底条半透深底 + 毛玻璃 + 上边分隔，与既有 Aurora Glass 设计一致；底部留白由实测条高 + 安全区自动预留，末尾说明卡完整露出、不被条盖住。
- 不挡：遮罩内「取消生成」在遮罩体内、层级高于吸底条；toast 提示浮于条之上；侧栏控件在主内容流内随页滚动。
- 不回归：桌面导出条仍在头部右侧原位，单行胶囊布局不变；既有导出禁用 / 取消 / 守卫链路未破坏。
- 响应式：390 / 360 两档无横向溢出、无 `NaN/undefined/Infinity` 脏文本。

## 6. 范围与取舍

- 未改 `functions/`、未碰 `public/marble-drop/*`（`CACHE_VERSION` 维持 `md-v17`）、未碰扣费 / 积分 / 发票 / 预扣 / 退款逻辑、未新增 npm 依赖、未放宽任何既有阈值。
- 吸底仅在 ≤760px 生效；平板 761–980px 保持流式头部布局，未另做吸底。
- 首屏舞台未就绪过渡期按钮可能短暂置灰（既有守卫行为，门禁断言稳态 enabled）；线上真实访客会话 / 扣费链路未触碰（按约束不造会话、不验扣费）。

## 7. 遗留 / 后续项（登记）

- 本轮为 Playwright 模拟视口实测，iOS Safari / Android Chrome 真机浏览器未接入，真机手势条 / 安全区表现沿用既有待补测口径。
- 首屏采样过渡期的 transient 置灰：探针口径为稳态 enabled；如后续真机反馈首屏按钮长时间不可点，再评估首建未就绪期的按钮可见态。

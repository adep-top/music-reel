# Round 10 上线复测与截图评审结果（v3.117 / P2-81）

- 复测时间：2026-12-28（CST）
- 线上地址：https://music-reel.adep.top
- 代码提交：`939b6c3`（`fix(drop): 后台对位静默重建 + 歌词精简可逆 + 纸墙 toast 上移，修复二次遮挡与门禁（v3.117 / P2-81）`）；本次构建基线 `6a7afee`（含 round 10 评审文档）。
- 发布身份：`index=index-C4zyQcRQ.js`、`drop=Drop-l12k_qvg.js`、`sw=md-v17`、`level=2`；线上 `release-manifest.json` `builtFrom.sha=6a7afeeaddee9dfe1cdee1da7b17dece58f76d1e`、`dirty=false`、`runtime={"exec":"node","node":"22.23.2","bun":null}`（与上次一致）。
- 发布过程记录：`bun run release` 上传成功、线上 HTML 已切换 `index-C4zyQcRQ.js`；但发布器「发布后清单核对」阶段报 `onlineManifestPresent` 缺失而中止、未自动写账本（本机 Clash fake-ip 环境下线后首个校验窗口的瞬态取数问题，非站点缺陷）。随后 `curl --resolve` 实测 `/release-manifest.json` 200（4551B、内容与本次构建一致）、`bun run verify:prod-markers --adopt` 确认清单 sha/index/drop/versions 全一致并补记账本，再跑 `bun run verify:prod-markers` 全绿。
- 线上复测脚本（不入库）：`output/review-r10/online.mjs`（R10 专项 12 项）、`output/review-r9/online-check.mjs`（37 项）、`output/review-r9/online-share.mjs`（6 项）；截图：`docs/reviews/round-10/online/`。

## 1. 总结论

**核心链路通过，无阻断 / 严重问题，线上版本稳定可用。** 线上共 **55 项全过**（R10 专项 12/12 + Round 9 回归 37/37 + 分享 6/6）：

- 线上 hx 293 字/41 句 + 渲染歌词：首次无缓存曲 `buildSeq=1→2`，首次遮罩落下后 77 条采样均无第二次遮罩、切到 `buildSeq=2` 瞬间 `mask=false`；自动精简 22 句、653 起音、吸附 129；`body.app-drop` 生效。
- 精简可逆：说明卡显示「查看原始歌词（293 字 · 41 句）」+「恢复完整歌词」；展开可看原文；纯音乐切回歌词自动精简后恢复入口仍保留。
- 桌面 toast：1440×900 位于顶栏下方居中（`top=80`、`bottom=124`、中心 720=vw/2）；390×844 移动端 toast 在视口内（`left=86/right=378/bottom=830`）且无横向溢出（`overflow=0`），精简说明卡与恢复入口不越界（right=347/390）。
- Round 9 回归：hx 自动生成歌词 18 句/90 字、hits=236、线上导出 2823/2823 帧 69s `phase=done` 报告卡/分享入口/下载齐全；586 字自动精简 17 句/124 字、无守卫；纯音乐 0 句一键启用；分享码 `MWT53TS8` 公开页 200 `text/html`、OG 齐全、无 owner 标识。
- `verify:prod-markers` 线上身份校验通过（8 个 markers hit、缓存头正确、清单 sha/index/drop/versions/markers/indexMd5 全 ✓）。

## 2. 线上逐项结果（R10 专项）

| 用例 | 线上实测 | 证据截图 | 判定 |
|---|---|---|---|
| 首次无缓存曲后台对位重建 | `buildSeq=1→2`、切 2 瞬间 `mask=false`、首次遮罩后 77 条采样无遮罩 | `online/online-r10-drop-fitted-orig-entry.png` | 通过（原 P0-1） |
| 歌词自动精简 + 精简可逆入口 | 22 句 / 653 起音 / 吸附 129；`orig-lyrics-detail` 摘要「293 字 · 41 句」；`restore-original-lyrics` 在 | `online/online-r10-drop-fitted-orig-entry.png` | 通过（原 P2-7） |
| 桌面 toast 位置 | `body.app-drop`；toast top=80 / bottom=124 / center=720，居中在顶栏下方 | `online/online-r10-drop-toast-desktop.png` | 通过（原 P0-3） |
| 纯音乐 → 启用歌词 | 自动精简后仍保留恢复完整歌词入口、无控制台错误 | — | 通过 |
| 390px 移动端 | 无横向溢出、说明卡/恢复入口不越界、toast 在视口内 | `online/online-r10-drop-mobile-fit-toast.png` | 通过 |
| Round 9 全量回归 | 歌词链路 37/37 + 分享 6/6 = 43/43 | `docs/reviews/round-9/online/` | 通过 |
| 线上身份/清单 | `verify:prod-markers` 全绿；manifest 与构建一致 | — | 通过 |

## 3. 总裁 / 老板视角截图评审

- **阻断 / 严重问题：0 项。**
- 视觉：桌面纸墙精简说明卡新增原始歌词折叠区与恢复按钮，与「换歌词 / 切纯音乐模式」同一操作组，层级清晰、不挤压下方播放控制；toast 在顶栏下方居中，不再压底部提示或视口外。
- 响应式：390px 纸墙说明卡、恢复按钮、toast 全部在视口内，`scrollWidth-clientWidth=0`，无脏文本、无控制台错误。
- 回归：Round 9 修复的 `E_TOTAL_CHARS` 自动生成/精简/纯音乐/导出分享链路在线上继续全绿。

## 4. 仍未纳入的后续项（登记）

- P1-6 完整浏览器 `verify:all` 纳入 release 前置（本轮保持发布前手动门禁 + 发布后 `verify:prod-markers`）。
- P2-8 固定 485 字/41 句真实口径夹具；P2-9 自动生成多套氛围词；P2-10 移动端「导出并保存」吸底常驻；运维项 11 release fake-ip 兜底。

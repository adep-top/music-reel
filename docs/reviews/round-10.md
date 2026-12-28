# Round 10 评审与优化记录（v3.117 / P2-81）

- 时间：2026-12-28（CST）
- 前置：Round 9（v3.116 / P2-80）已修复 `hx.mp3` 自动生成歌词 `E_TOTAL_CHARS` 阻断；本轮按上一轮评审给出的后续建议继续逐项落地并复测。
- 范围：纸墙首次加载/后台对位重建、歌词精简可逆、纸墙桌面 toast、本地门禁可信度；不改 `functions/`、不碰 `public/marble-drop/*`、不碰扣费/积分/发票、不新增依赖。

## 1. 上一轮建议项逐项判定与结果

| 编号 | 建议 | 复查结论 | 处理 | 验收结果 |
|---|---|---|---|---|
| P0-1 | 纸墙二次重建遮罩（后台人声分析回来后整屏重建 1–2s） | 真实存在：首建时未带起音表 → `alignStats` 为空 → 后台 `applyOnsets` 调 `scheduleRebuild(80)`，`loading=true` 拉第二次遮罩 | 已修：首建前 `primeCachedOnsets()` 同步装入缓存起音；无缓存曲后台改 `scheduleRebuild(80,{silent:true})`，`buildStageImpl keepVisible` 旧舞台保留、新舞台就绪原子替换并释放旧舞台，保持播放进度；`silentBuilding` 禁导出 + `onExport` 守卫 | R10 专项 29/29 ✅；首次无缓存 hx：`buildSeq 1→2`、首次遮罩落下后 65 条采样均无遮罩、切到 2 瞬间 `mask=false`；刷新缓存起音 `onsetsSource=cache`、`buildSeq=1`、`snapped=130`；见 `shots/r10-drop-first-silent-rebuild.png`、`r10-drop-reload-cached-onsets.png` |
| P0-2 | 分享公开页首屏黑屏（建议加 poster） | **误判**：`functions/share.ts` 已有 `<video poster>` 且与 `og:image` 同源带 `?v=updated_at`；线上封面 200 `image/jpeg` 120938B 1080×1920，等 `load`+2.5s 后 `readyState=4` 封面正常；`verify-share` 已有 poster 断言 | 不改分享页代码；在 `docs/reviews/round-9-result.md` §4 更正撤回 | `curl --resolve` 200 `image/jpeg`；Playwright 截图 `/tmp/share-check.png` 正常 |
| P0-3 | 导出成功 toast 贴视口底边/易裁 | 有效：纸墙页 (`/drop/*`) 未挂 `body.app-editor`，桌面端 toast 落在右下角；移动端虽有 safe-area 但底部仍压提示文案 | 已修：`App.vue` 为 `/drop/*` 挂 `body.app-drop`；桌面 ≥1081px 纸墙 toast 固定顶栏下方居中；基础 `.toast-host` 加 `env(safe-area-inset-bottom/right)` | 1440×900：`top=80`（顶栏底 68）、`bottom=124`、中心 720=vw/2；390×844：`left=86/right=378/bottom=830` 完整在视口、`scrollWidth-clientWidth=0`；见 `shots/r10-drop-toast-desktop.png`、`r10-drop-mobile-fit-toast.png` |
| P1-4 | `verify:residue-local` 被本机历史残留卡红 | 真实：脚本硬断言 `warn===false`，本机历史 153 片/442MB 超 200 阈值 | 已修：改为断言 `warn` 与环境基线 + 自造 3 片/600B 真值一致（阈值纯函数仍由 `verify-points-ops` 守护） | `bun scripts/verify/verify-residue-local.mjs` 全绿（基线 153 片/442732488B → +3 片/600B，告警真值一致） |
| P1-5 | `verify:drop:calib` 既有 1 项子像素舍入失败 | 真实：`offMs=round(span*steps)` 与 seek 步长最多差 0.5ms，相对差 1.7e-6 导致 `sum` 不等 | 已修：同帧断言加 `1e-5` 相对容差并保底「相位变化真的换了画面」相对差需 > 容差 | `SKIP_NET=1 bun run verify:drop:calib` 全绿 |
| P2-7 | 歌词精简可逆：查看原始歌词 / 恢复完整版 | 产品缺口：精简后原文只留统计数字 | 已做：`cfg.lyricsOrig` 持久化原文；说明卡加原始歌词折叠列表 + 「恢复完整歌词」按钮（恢复回守卫卡可再次精简） | `verify:drop-lyrics --browser` 19/19（含新增 4 条）；R10 专项验证 41 句原文展开、恢复守卫禁用导出、再精简 22 句/导出可用；见 `shots/r10-drop-fit-orig-detail.png`、`r10-drop-restored-guard.png` |
| P1-6 | 完整 `verify:all` 纳入 release 前置 | 需 dev server 且全量浏览器段耗时高，发布 worktree 流程不适合内置 | 本轮不做，保留发布前手动门禁 + 发布后 `verify:prod-markers` | 登记到 requirements/plan |
| P2-8 | 固定 485 字/41 句真实口径夹具 | 可做但非阻断；现有 293 字/41 句（hx 实测）与 30s 夹具已覆盖自动精简路径 | 登记后续 | — |
| P2-9 | 自动生成歌词多版本（2–3 套氛围词） | 产品增强，需额外设计/评审 | 登记后续 | — |
| P2-10 | 移动端纸墙「导出并保存」吸底常驻 | 移动端导出按钮已在首屏操作条可见，未阻断 | 登记后续 | — |
| 运维 11 | release 链路 fake-ip 兜底 | 本轮仍用临时 `/tmp/adep-dns-patch.cjs`；属本机 Clash 环境问题 | 登记后续 | 本轮发布沿用补丁成功 |

## 2. 本轮改动文件

- `web/src/pages/Drop.vue`：`primeCachedOnsets()`、静默重建 `rebuildLevel({silent})`、`buildStageImpl keepVisible`、`silentBuilding` 导出守卫、`cfg.lyricsOrig`/恢复原始歌词、说明卡入口与样式。
- `web/src/App.vue`：`/drop/*` 挂 `body.app-drop`。
- `web/src/style.css`：纸墙桌面 toast 顶栏下居中 + safe-area。
- `scripts/verify/verify-drop-lyrics.mjs`：追加原始歌词展开/恢复/再精简回归（14 纯函数 + 19 浏览器 = 33 项）。
- `scripts/verify/drop-calib.mjs`：相位同帧断言加相对容差 + 变化反证。
- `scripts/verify/verify-residue-local.mjs`：warn 断言对齐环境真值。

## 3. 本地验收

- R10 专项（不入库，`output/review-r10/check-r10.mjs`）：29/29 通过（首次静默重建、缓存首建、精简可逆、桌面 toast、390px）。
- `bun run verify:drop-lyrics --unit`：14/14；`--browser`：19/19。
- `SKIP_NET=1 bun run verify:drop:calib`：全绿。
- `bun scripts/verify/verify-residue-local.mjs`：全绿。
- `bun run build`：通过。

## 4. 总裁/老板视角评审结论

- 阻断 / 严重问题：0 项。
- 本轮修复的 P0 体验问题（二次遮罩、toast 贴底）与 P2 产品缺口（精简可逆）均有截图与自动化断言。
- 视觉检查：`r10-drop-fit-orig-detail.png` 说明卡层级清晰、原文折叠列表不挤压操作按钮；`r10-drop-toast-desktop.png` toast 位于顶栏下方居中、不再遮挡底部；390px 移动端说明卡与 toast 均不越界。
- 后续线上回归结果见 `docs/reviews/round-10-result.md`。

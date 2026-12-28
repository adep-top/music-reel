# Round 12 评审记录 · P2-10 移动端纸墙「导出并保存」吸底常驻

- 日期：2026-12-28（本地 127.0.0.1:5173）
- 范围：`web/src/pages/Drop.vue` 移动端（≤760px）导出操作条 fixed 吸底常驻（安全区 / 毛玻璃 / 上边分隔 / 底部留白 / 层叠）；新门禁 `scripts/verify/verify-mobile-sticky-export.mjs`（`bun run verify:mobile-sticky-export`，串入 `verify:all` 浏览器段）；采集脚本 `scripts/review/round-12-capture.mjs`。
- 评审视角：总裁 / 产品总监（先看「导出按钮在手机上滚到哪都点得到吗、末尾内容被不被挡、遮罩取消按钮能不能按、桌面是不是没变样」，再看细节）。

## 1. 需求与实现口径

- 移动端（≤760px）：导出操作条 `.sticky-export` `position:fixed; left/right:0; bottom:0; z-index:30`，padding `10px 12px calc(10px + env(safe-area-inset-bottom))`，半透深底 `rgba(17,14,26,.88)` + `backdrop-filter: blur(14px) saturate(.92)`，上边 1px 分隔线 + 顶部阴影；`.drop-page` 底部预留 `calc(20px + var(--sticky-export-h) + env(safe-area-inset-bottom))` 等高空隙（条高由 `ResizeObserver` 实测写入 CSS 变量）。
- 层叠：吸底条 z=30，低于遮罩 `.leave-mask`（60）与 `.toast-host`（130）；`.drop-head` 移动端 z=31，避免头部层叠上下文把吸底条压在主内容区子元素之下、按钮点不透。
- 桌面（≥1081px，实测 1440×900）：`.sticky-export` 保持普通流式容器（`position:static`），导出条仍在头部右侧原位，视觉与布局不变。
- 边界：导出中按钮沿用既有禁用 / 取消态；遮罩与 toast 层级高于吸底条；无 `.drop-side` 时单栏布局不受影响；`prefers-reduced-motion` 不新增动画；iOS 底部手势条由 `env(safe-area-inset-bottom)` 留白。

## 2. 截图清单（本地实拍）

| 截图 | 视口 | 内容 |
| --- | --- | --- |
| `local-mobile-390-first.png` | 390×844 | 首屏吸底条两行（氛围底 + 画质 / MP4 + 导出并保存），毛玻璃 + 上边分隔 |
| `local-mobile-390-scroll.png` | 390×844 | 中段滚动：条固定底部，内容从条下滚过 |
| `local-mobile-390-bottom.png` | 390×844 | 滚到底：预检卡末段与条顶之间有清晰间隙，末尾内容未被压住 |
| `local-mobile-390-mask.png` | 390×844 | 导出遮罩同屏：进度环 +「取消生成」在遮罩体内，吸底条显示「取消导出」+ 禁用舞台文案，遮罩按钮未被条压 |
| `local-mobile-360-first.png` | 360×800 | 首屏吸底条，无横向溢出 |
| `local-mobile-360-scroll.png` | 360×800 | 中段滚动 |
| `local-mobile-360-bottom.png` | 360×800 | 滚到底：末段内容 bottom 517，条顶 675，未遮挡 |
| `local-mobile-360-mask.png` | 360×800 | 遮罩同屏：取消按钮 bottom 504 ≤ 条顶 627 |
| `local-desktop-1440.png` | 1440×900 | 桌面对照：导出条在头部右侧原位（static），侧栏播放 / 换一套 / 画风模板 / 相位校准完整可见 |

实测原始数据见 `measurements.json`。

## 3. 评审发现与处置

### 阻断（P0）：无

### 严重（P1）：无

### 观察项（P2，已确认 / 处理）

1. **吸底常驻可达**：390 / 360 两档首屏与滚底后，主按钮「导出并保存」均在视口内可见；滚底后条仍贴底（390：top=719 / bottom=844；360：top=675 / bottom=800）。✅ 门禁断言守护。
2. **末尾内容不被遮挡**：滚到底后最后一段可见叶子元素（`P.hint` 预检卡）bottom 561（390）/ 517（360），分别 ≤ 条顶 719 / 675；页面底部等高空隙由实测条高 + 安全区预留。✅
3. **遮罩取消按钮不被压**：遮罩内「取消生成」bottom 516（390）/ 504（360），均 ≤ 条顶 719 / 627；遮罩层级高于吸底条。✅
4. **toast 不被挡**：`.toast-host` z=130 > 条 z=30，提示浮层在吸底条之上。✅
5. **无横向溢出**：两档 `scrollWidth == innerWidth`（390 / 360）。✅
6. **桌面不回归**：1440×900 条 `position=static`、top=112、w=538 / h=46，按钮 x=1238 / y=118 / w=122 / h=34，仍在头部右侧；`scrollWidth==innerWidth==1440`。✅
7. **首屏采样过渡期按钮置灰（观察项，非阻断）**：首屏采样瞬间舞台尚未就绪，按钮可能仍 `disabled`（`measurements.json` 首屏 `btnDisabled=true`）；稳态门禁断言为 enabled，导出链路沿用既有禁用 / 守卫逻辑，不属本轮回归问题。
8. **吸底条高度**：稳态两行排布 h=125px（390 / 360 同档）；遮罩态条内多出「取消导出」一行，360 遮罩态 h=173px，条高随内容变化由 `ResizeObserver` 实测同步，底部留白跟随更新。✅
9. **窄屏侧栏控件**：≤980px 纸墙本就收为单栏，侧栏播放 / 换一套等控件位于主内容流内；吸底条 fixed 期间内容从条下滚过，底部留白保证末尾内容完整露出；导出中侧栏控件按既有设计锁定不可点。✅

## 4. 本地门禁实测

- 新门禁 `verify:mobile-sticky-export`：**32 项断言全绿**（390×844 14 项 + 360×800 14 项 + 桌面 1440×900 4 项）。
  - 移动端每档：fixed 定位 / 首屏贴底 / 无溢出 / 主按钮可见未禁 / 含 `env(safe-area-inset-bottom)` 规则 / toast 层级更高；滚底后 fixed 仍在视口内 / 无溢出 / 按钮仍可见未禁 / 末尾不遮挡；遮罩取消按钮存在且在视口内、不被条压。
  - 桌面：非 fixed / 留在头部原位 / 主按钮可见未禁 / 无溢出。
- 回归：`bun run build` 通过；`verify:topbar` 全绿；`verify:drop-lyrics` 61 项（30 纯函数 + 31 浏览器）全绿；`verify:drop` 全绿；`verify:drop-hits` 23/23；`verify:drop-styles` 54/54。
- **反证（去吸底必须红）**：临时把移动端 `.sticky-export` 的 `position:fixed` 改为 `static`，门禁真红——390 / 360 两档共 14 项失败（fixed 定位、滚底常驻、滚底按钮可见、末尾不遮挡、遮罩不压等），exit 1；恢复 fixed 后 32/0 全绿。

## 5. 遗留 / 后续

- 本轮为 Playwright 模拟视口实测，iOS Safari / Android Chrome 真机浏览器未接入（沿用既有口径，真机验证待后续补测）。
- 吸底条仅在移动端 ≤760px 生效；平板 761–980px 区间保持流式头部布局，未另做吸底。
- 未改 `public/marble-drop/*`（`CACHE_VERSION` 维持 `md-v17`）、未改 `functions/`、未碰扣费 / 积分 / 发票 / 预扣 / 退款逻辑、未新增 npm 依赖、未放宽任何既有阈值。

# Round 9 上线复测与截图评审结果（v3.116 / P2-80）

- 复测时间：2026-12-28（CST）
- 线上地址：https://music-reel.adep.top
- 对应提交：`282575c`（`fix(lyrics): 一键生成自动歌词生效 + 超长歌词自动精简，修复 E_TOTAL_CHARS 阻断（v3.116 / P2-80）`）
- 发布方式：统一入口 `bun run release`（`--only frontend`，未改 `functions/`）；发布身份 `index=index-7etW9aM1.js`、`drop=Drop-8oZRzAdP.js`，账本 `output/release/ledger.json`、身份表 `output/release/2026-12-28T06-18-28-896Z/meta.json`。
- 网络备注：本机 Clash TUN 把 `adep.top` 解析到 fake-ip `198.18.0.150` 且间歇超时；发布时用 `NODE_OPTIONS=--require /tmp/adep-dns-patch.cjs` 把 `adep.top` 指向生产 `47.119.137.242`，线上浏览器测试用 `--host-resolver-rules` 同样映射；这是本机代理环境问题，不是站点问题。上线后 `curl --resolve` 抓到 HTML 已引用 `index-7etW9aM1.js`。
- 线上复测脚本（不入库）：`output/review-r9/online-check.mjs`、`online-share.mjs`；截图：`docs/reviews/round-9/online/`。

## 1. 总结论

**核心链路通过，无阻断 / 严重问题，线上版本稳定可用。** 线上 43 项检查全过（歌词与页面 37/37 + 导出分享 6/6）：

- `hx.mp3` + 一键生成 MV + 自动生成歌词：纸墙生成 18 句 / 90 字、`lyricsSource=auto`、hits=236、无 `E_TOTAL_CHARS` 守卫、导出按钮可用；线上导出实际完成 2823 帧 / 2823 帧、75s，出现报告卡 / 分享入口 / 下载按钮。
- `hx.mp3` + 586 字 / 41 句长歌词 + 渲染歌词：上传页守卫给出「自动精简到 150 字」；不点精简直接一键生成，纸墙自动精简为 17 句 / 124 字（原 586 字、句内分段 9 处、未改字序、保留原时间轴、覆盖曲长约 90%），无守卫、hits=236、导出可用。
- `hx.mp3` + 586 字长歌词 + 纯音乐：纸墙 0 句、无守卫、hits=236、导出可用；顶部「当前为纯音乐模式」说明卡点「启用歌词」后自动精简为 17 句 / 124 字并正常上墙。
- 首页 / 上传页 / 纸墙桌面与 390px 移动端、积分中心均无横向溢出、无 `NaN/undefined`、无控制台错误。
- 导出后的分享弹窗、公开分享页：分享码 `73EYD4M8`，`GET /api/share/73EYD4M8` 返回 `200 text/html`、含 OG 标签、无 owner 访客标识泄漏，公开页可正常展示标题（demo）/ 时长（34 秒）/ 成片视频 / 下载按钮。

## 2. 线上逐项结果

| 用例 | 线上实测 | 证据截图 | 判定 |
|---|---|---|---|
| 首页（桌面 + 390px） | 无横向溢出、无控制台错误 | `online/online-home-desktop.png`、`online/online-home-mobile.png` | 通过 |
| 音乐台上传页（桌面 + 390px） | 无横向溢出、开关区正常 | `online/online-upload-mobile.png` | 通过 |
| `hx.mp3` 自动生成歌词开关联动 | 点「自动生成歌词」后渲染歌词同步开启 | `online/online-upload-hx-gen-on.png` | 通过 |
| `hx.mp3` 自动生成歌词一键生成 | 18 句 / 90 字、`lyricsSource=auto`、hits=236、无守卫、说明卡「已按节拍生成 18 句 / 90 字氛围歌词」、导出可用 | `online/online-drop-hx-auto-lyrics.png` | 通过（原 P0-1 / P0-2 修复） |
| 纸墙 390px 响应式 | `scrollWidth=390`，无溢出；预览区 / 顶栏 / 导出按钮正常 | `online/online-drop-hx-auto-mobile.png` | 通过 |
| `hx.mp3` + 586 字上传页守卫 | 显示「歌词共 586 字，超过当前上限 150 字（请删减 436 字）」，新增「自动精简到 150 字」按钮 + 说明「仍可一键生成」 | `online/online-upload-hx-overlong-guard.png` | 通过（原 P0-4） |
| `hx.mp3` + 586 字渲染歌词自动精简 | 自动精简 17 句 / 124 字，真实记录 `originalChars=586 → keptChars=124`，说明卡含「原歌词 586 字 · 保留 124 字 / 17 句 · 精简 462 字 · 句内分段 9 处 · 未改字序，保留原时间轴 · 覆盖曲长约 90%」，无守卫、hits=236 | `online/online-drop-hx-overlong-fitted.png` | 通过（原 P0-2） |
| `hx.mp3` + 长歌词纯音乐模式 | 0 句、无守卫、hits=236、导出可用；顶部纯音乐说明卡有「启用歌词」「换歌词 / 自动获取」 | `online/online-drop-hx-pure.png` | 通过（原 P0-3） |
| 纯音乐点「启用歌词」 | 切回歌曲歌词并自动精简 17 句 / 124 字，适配说明可见、无守卫 | `online/online-drop-hx-pure-enabled.png` | 通过（原 P0-3） |
| `hx.mp3` 线上导出 | 默认标准档 / MP4，2823/2823 帧，75s，`phase=done`；报告卡、分享入口、下载按钮齐全 | `online/online-drop-hx-export-done.png` | 通过 |
| 线上分享弹窗与公开页 | 开启分享成功，码 `73EYD4M8`；公开页 200 `text/html; charset=utf-8`，OG 标签齐全，无 owner 标识 | `online/online-share-dialog-open.png`、`online/online-share-page.png` | 通过 |

## 3. 线上截图评审（总裁 / 老板视角）

- **阻断 / 严重问题：0 项。** 用户原报错路径（hx 自动生成歌词被 `E_TOTAL_CHARS` 卡死、导出按钮禁用、守卫只有换歌词/切纯音乐）已完全打通。
- **视觉 / 文案**：自动生成说明卡、适配说明卡、纯音乐说明卡均位于右侧栏顶部，与操作按钮同屏可见；上传页守卫主文案为中文口语、具体字数，技术码在折叠诊断里；没有技术码直出。
- **响应式**：390×844 首页 / 上传页 / 纸墙均无横向溢出；纸墙移动端顶栏五入口与导出按钮完整可见。
- **非阻断观察（记为后续优化，不影响上线）**：
  1. 分享公开页首屏 `<video>` 未加载首帧时区域为黑色（截图 `online-share-page.png`）。历史分享页即如此，属「封面 / poster 首屏体验」优化项，非本轮引入。
  2. 导出成功 toast 位于视口底部（1440×900 截图下贴近底边、部分被视口裁切），建议后续上移或加安全边距。
  3. 进纸墙后后台起音分析回来会二次重建舞台约 1–2s（本地评审文档已记录），建议后续改成不重建、增量更新对齐。

## 4. 门禁与回归

- 线上：`online-check.mjs` 37/37 通过；`online-share.mjs` 6/6 通过。
- 本地：`bun run verify:drop-lyrics` 30/30；`verify:auto` 38/38；`verify:fast-song-guard` 全过；`verify:drop-hits` 23/23；`verify:drop-styles` 54/54；`verify:isolation` 通过（本轮顺手修复 v3.111 起陈旧夹具：节拍夹具 `version:1` 已不匹配 `RHYTHM_VERSION=2`，改为 `version:2` 后恢复绿灯）；`bun run build` 通过；`verify:drop:calib` 仅剩 v3.113 已记录的既有「相位 +N 与提前 N 播放同一帧」1 项（未改动 HEAD 可复现，非本轮回归）。
- `bun run verify:all -- --no-browser`：跑到 `verify-residue-local` 时因本机本地存储已有 153 个历史 `.res.part*` 残留（442MB）超过 200MB「低于阈值不告警」断言而中断——这是本地测试残留污染，工具规则禁止自动删除生产/存储对象，未删任何对象；此前步骤（含本轮修复后的 `verify-isolation`）均通过。其余关键无浏览器门禁已分别单跑通过（见上）。

## 5. 结论与后续

- 本轮循环结束条件已满足：**核心功能通过、无阻断或严重问题、线上版本稳定可用**。
- 后续可排期的 P2 优化：分享页视频封面首屏、导出成功 toast 贴底、纸墙二次重建遮罩。
## 4. 后续复查更正（v3.117 / P2-81，2026-12-28）

1. **「分享公开页首屏黑屏」为误判，撤回该观察**：`functions/share.ts` 的 `renderSharePage` 已输出 `<video class="player" controls playsinline preload="metadata" poster="...">`，`poster` 与 `og:image` 同源且带 `?v=<updated_at>` 缓存击穿串；线上分享码 `73EYD4M8` 的封面 URL 经 `curl` 验证返回 `200 image/jpeg`（120938B，1080×1920），Playwright 等 `load` + 2.5s 后 `readyState=4`、截图显示封面正常（`/tmp/share-check.png`）。Round 9 的 `online-share-page.png` 是在 `domcontentloaded` 后立即截图、封面尚未加载完成所致，非站点缺陷；`verify-share.mjs` 已有 `poster == og:image` 同源一致、跟随 v2 封面等断言。本轮不改分享页代码。
2. **导出成功 toast 贴底 / 纸墙二次重建遮罩**：保留为有效优化项，已在 v3.117 / P2-81 修复（纸墙桌面端 toast 改到顶栏下方居中；首建预装缓存起音 + 无缓存曲后台静默重建不再闪第二次整屏遮罩），结果见 `docs/reviews/round-10-result.md`。

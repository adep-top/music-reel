# music-reel 隔离预览旅程（阶段一应用交付判据演练）

> 依据：设计 §6.1 应用交付判据 + §5 独验者实际检查口径。**只用隔离预览实例，不碰生产**：没有生产授权时不主动跑 `patrol:prod`、不开 webhook、不对外通知。生产仅在授权后查部署标记与真实行为。
> 本旅程为阶段一演练文档：复用 music-reel 已有产物（functional.mjs C6/C7 断言）与 `bun run verify:all -- --no-browser` 基础门；独验证据落 `docs/verify/` 与应用仓 `output/`。

## 0. 前置与稳定句柄

| 项 | 值 |
|---|---|
| 应用仓 | `/Volumes/data/home-offload/works/play/music-reel`（工作流基线 `277b799`，patrol cron 每日 01:17 UTC，报告保留 14 天） |
| 隔离实例 | 本机 `bun run preview`（vite preview），端口 `4173`，不与生产 `adep.top` 共享任何数据 |
| 基础门 | `bun run verify:all -- --no-browser`（应用 package.json 已有命令） |
| 断言源 | `scripts/review/functional.mjs` C6/C7（2027-01-02 23:47 核对） |
| 环境版本 | 记录 bun 版本、node 版本、预览实例启动时间；来源版本未知写 `unknown` |

**稳定句柄**：预览实例 URL `http://127.0.0.1:4173/`；断言 JSON 落 `output/verify/music-reel-isolated-preview/<run-id>/assertions.json`；截图落同目录 `before.png`/`after.png`；清理后删除测试访客数据。

## 1. Launch（启动）

```sh
cd /Volumes/data/home-offload/works/play/music-reel
bun run build              # 新独立树必须先构建：产物落 site/，退出码 0
bun run preview &          # vite preview，127.0.0.1:4173，常驻进程
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4173/   # 预期 200
```

- **新树前置**：干净独立树没有 `site/` 构建产物，`vite preview` 服务的是 `site/`，未构建直接 preview 时首次访问 `http://127.0.0.1:4173/` 返回 **HTTP 404**；必须先 `bun run build`（退出码 0，生成 `site/index.html`），再 preview 并以 `curl` 返回 HTTP 200 为判据。已有与源码一致的 `site/` 可跳过构建。
- **常驻进程判据（无启动退出码）**：`bun run preview &` 是常驻进程，不存在可记录的「启动退出码」；启动成功判据为进程存活（`ps -p <preview-PID>` 可查）+ `127.0.0.1:4173` 处于 LISTEN（`lsof -nP -iTCP:4173 -sTCP:LISTEN`）+ `curl` 返回 HTTP 200。停止时 `kill <preview-PID>`，以「端口释放（`lsof` 无监听、`curl` exit 7 / HTTP 000）+ 进程表无残留（`ps -p <preview-PID>` 为空）」为判据；被 kill 的常驻进程本身不记退出码（若 shell 等待到值，SIGTERM 通常为 143，仅作参考，不作判据）。
- **入口文案判据**：原始 HTTP HTML 是 Vue SPA 空壳（`<div id="app"></div>`，入口由 JS 渲染），**不含**「一键体验示例作品」，不得按原始 HTML 断言文案；必须用浏览器渲染后的 DOM 判定：含「一键体验示例作品」且可点击（如 Playwright 定位 `button:has-text("一键体验示例作品")` 可见并可点击）。
- 生产 `adep.top` 不参与本旅程；禁止对生产地址发任何写请求。

## 2. Doctor（版本确认）

- 核对预览实例服务的是本仓工作区文件：`vite preview` 只服务 `site/` 构建产物，**改源码后必须重建（`bun run build`）才可见，单纯刷新不算证据**——只改 `web/src/` 文案不重建时刷新仍显示旧文案；重建后刷新显示新文案；最后还原源码并再次重建确认恢复。
- 记录 bun/node 版本与启动时间。
- 静态资源判据：SPA 对不存在的静态资源会回退到 SPA `index.html`（HTTP 200、`Content-Type: text/html`、约 631 bytes），**不得只看状态码而误判为资源存在**；真实判据用 `site/` 产物清单（如 `site/index.html` 及其引用的 `site/assets/index-*.js` 存在）或响应 `Content-Type`（真实 JS 为 `text/javascript`）核对。例：`preview.webp` 不在 `site/` 产物中，请求它返回的 200 + `text/html` 是 SPA 回退，不是图片资源存在。
- 若启动失败：先归环境（端口占用、依赖缺失），不归因应用代码；连续两次同因才提案。

## 3. Drive（驱动真实路径）

按 functional.mjs C6/C7 的真实路径驱动（Playwright 或等效）：

1. **访客 A**：首页点「一键体验示例作品」→ 等编辑器就绪 → 确认作品可见、列表非空。
2. **断言 C6**：接口返回的作品/歌曲地址不绑定站点域名（相对路径或平台存储域名 adep.top，R1-02）——`apiUrls.videos >= 1 && badUrls.length === 0`。
3. **换干净访客 B**（新浏览器上下文，无 A 的 cookie）：查看作品库应看不到 A 的作品；直访 A 的编辑器链接应被拒（404 资源日志，C7 刻意为之）。
4. **断言 C7**：`bGalleryCards === 0 && bHomeText.videos === 0 && bEditorShowsNotFound && bHomeText.visitor !== ''`。
5. 一次成功 + 一次错误/取消路径都要走（错误路径 = 访客 B 直访被拒）。

## 4. Evidence（留证）

- 断言 JSON：`output/verify/music-reel-isolated-preview/<run-id>/assertions.json`（每条断言名、预期、实际、退出码）。
- 截图：`before.png`（A 作品可见）、`after.png`（B 看不到 + 404 编辑器）。
- 脱敏：访客昵称、A 的作品内容不入库；只留断言与计数。
- 命令退出码与预期真值必须同时存在，截图不能代替数据。

## 5. Cleanup（清理）

- 删除测试访客 A/B 的本地数据（隔离实例数据目录）。
- 停预览实例：`kill <preview-PID>` 后确认端口 `4173` 释放（`lsof -nP -iTCP:4173 -sTCP:LISTEN` 无输出、`curl` exit 7 / HTTP 000）且进程表无残留（`ps -p <preview-PID>` 为空）；常驻 preview 进程本身无退出码，不以退出码作判据。
- 生产零接触证明：本旅程全程只对 `127.0.0.1:4173` 发请求（命令历史可查）。
- 证据保留：脱敏断言与命令保留 90 天；清理前在卡内留最小可复跑断言。

## 6. 判据与失败处理

| 判据 | 失败处理 |
|---|---|
| 基础门 `verify:all -- --no-browser` 退出码 0 | 缺环境为 BLOCKED，不硬撑 |
| C6/C7 断言全过 | 独验者只退修，不继承实施会话 |
| 访客隔离成立 | 记为应用缺陷候选，走 §4 反馈流程（本旅程不代跑） |
| 全程不碰生产 | 违反即停机，回报 Chief |

## 7. 阶段一边界

- 本旅程是判据演练：真实独验须由独立 verifier worker 从候选 SHA 起独立树执行，实施者不得自判 PASS。
- 获接入授权后，本模板实例化到应用仓 `docs/verify/example-preview.md`。
- 生产巡检（`patrol:prod`）不在本旅程范围；隔离实例巡检可复用 `patrol:lite` 只读入口。

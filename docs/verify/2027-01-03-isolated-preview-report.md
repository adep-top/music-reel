# music-reel 隔离预览独验报告（2027-01-03）

> 执行者：独立 verifier worker（未参与 `docs/verify/music-reel-isolated-preview.md` 编写）。
> 候选树：`277b7992b80f81f30f209c0f1adaca4d1e70c367`（旅程文档 §0 工作流基线；`main` 为 `445acba`，两者差异仅在 `scripts/review/functional.mjs` 与 `prod-e2e.mjs` 的重试口径，C6/C7 断言与业务代码一致）。
> 独立工作树：`/Volumes/data/home-offload/works/play/music-reel-verify-8922`（分支 `verify/isolated-preview-8922`；原 `/Volumes/data/home-offload/works/play/music-reel` 工作树有并行未跟踪改动，未复用）。
> 隔离实例：`http://127.0.0.1:4173`（vite preview，本独立树新建 `.adep/data/project.sqlite`；全程未访问 `music-reel.adep.top`，未运行 `patrol:prod`，未开 webhook）。

## 1. 结论

**PASS（应用行为）/ ISSUES（旅程文档在干净独立树上的可执行性）**

- `verify:all -- --no-browser`：**PASS**（exit 0，69 步，0 失败；1 步 `marble:snapshot` 因无 `output/bench/snapshot-baseline.json` 按既定规则跳过）。
- 示例作品预览 Drive C6：**PASS**（`videos=1`、`songCount=1`、歌曲 URL 为相对路径 `/assets/audio/piano-slow-fast.m4a`、`badUrls=[]`）。
- 访客隔离 C7：**PASS**（B 作品库卡片 0、B `/api/videos` 0、B 直访 A 编辑器显示「作品不存在/已被删除」错误面板，产生 1 条 `/api/videos?id=...` 404 响应与 1 条 console 404）。
- 错误路径（B 直访 A 作品被拒）：**PASS**。
- Cleanup / 生产零接触：**PASS**（测试访客数据经 API 删除并整目录清理，进程停止、端口释放，全程只请求 `127.0.0.1:4173`）。
- 未发现应用实现缺陷；下列 ISSUES 均为旅程文档/检查句柄与干净独立树实际行为不一致，需按任务规则另派单修文档/脚本，不在本次修改实现代码。

## 2. 六节实跑记录

### 0. 前置与基础门

- 版本：`bun 1.3.14`、`node v26.7.0`。
- 基础门命令：`VERIFY_ALL_REPORT=/tmp/music-reel-verify-8922-verify-all-report.json bun run verify:all -- --no-browser` → **exit 0**。
- 证据：`docs/verify/evidence/2027-01-03-isolated-preview-8922/verify-all-report.json`、`verify-all.log`。

### 1. Launch

- 按文档原命令在新独立树执行 `bun run preview &`：进程常驻、`vite preview` 监听 `127.0.0.1:4173`，但首次 `curl http://127.0.0.1:4173/` → **HTTP 404**（新树没有 `site/` 构建产物）。
- 补跑 `bun run build` → **exit 0**；刷新后 `curl /` → **HTTP 200**，`Content-Type: text/html`，`631 bytes`。
- 原始 HTTP HTML 是 Vue SPA 空壳（`<div id="app"></div>`），**不含**文案「一键体验示例作品」；浏览器渲染后的 DOM 含该入口且可点击。
- 隔离：`adep` 本地运行时在本树新建 `.adep/data/project.sqlite`；内部 adep dev 端口因 8787 被占用自动改用随机端口 `59579`（仅监听 127.0.0.1）。
- 证据：`launch-doctor-observations.json`、`preview.log`、`root-http-response.html`、`root-headers.txt`、`runtime-observation.txt`、`versions.txt`、`build.log`。

### 2. Doctor

- 版本/启动时间记录见 `versions.txt`、`runtime-observation.txt`；`site/assets/index-*.js` → HTTP 200，`text/javascript`，291766 bytes。
- 工作区文件可见性：修改 `web/src/pages/Home.vue` 一处文案加「独验探针」→ **仅刷新不重建**时页面仍显示旧文案；执行 `bun run build` 后刷新显示新文案；随后 `git checkout` 还原并重建，恢复原文案，工作树无源码残留。
- `preview.webp`：HTTP 200，但 `Content-Type: text/html`、631 bytes，实际返回 SPA index.html 回退；`site/` 中不存在 `preview.webp`。
- 证据：`launch-doctor-observations.json`、`preview-webp-headers.txt`、`root-headers.txt`、`before.png`。

### 3. Drive

- 驱动脚本：`docs/verify/isolated-preview-driver.mjs`（按 `scripts/review/functional.mjs` C6/C7 真实路径实现，只访问 `--base=http://127.0.0.1:4173`）。
- 访客 A：首页点击「一键体验示例作品」→ 落到 `#/drop/<demo-id>`，转 `#/editor-legacy/<demo-id>`，画布挂载，状态芯片「拨片 36 / 36 片已就位 节拍已对齐 · 52 拍」；截图 `before.png`。
- C6：A 的 `/api/videos` 返回 1 条作品，`/api/songs` 返回 1 首歌曲，`audioUrl=/assets/audio/piano-slow-fast.m4a`（相对路径），`badUrls=[]`。
- 访客 B（全新浏览器上下文，无 A 的 localStorage/cookie）：`#/gallery` 的 `.g-card` 数 0；B 的 `/api/videos` 0 条；B 直访 A 编辑链接触发 `/api/videos?id=<A作品id>` 404，页面显示错误面板「无法打开这个作品 作品不存在，或已被删除（每个浏览器访客只能打开自己的作品）」；截图 `after.png`、`after-b-gallery.png`、`after-b-editor-404.png`。
- 驱动命令退出码：**0**；6/6 断言通过，`errors=[]`。
- 证据：`assertions.json`、`response-A-videos.json`、`response-A-songs.json`、`response-B-videos.json`、`response-B-editor-404.json`、`editor-error-text.txt`、`before.png`、`after.png`、`after-b-gallery.png`、`after-b-editor-404.png`。

### 4. Evidence

- 稳定句柄落点：
  - 文档指定：`output/verify/music-reel-isolated-preview/2027-01-03-isolated-preview-8922/`（`output/` 被 `.gitignore` 忽略，仅本地镜像）。
  - 交付指定：`docs/verify/evidence/2027-01-03-isolated-preview-8922/`（已本地提交）。
- 脱敏：证据 JSON 不含访客 id、昵称、歌词/歌曲内容；只保留断言、计数、作品/歌曲 id 与 URL 字段；访客 id 仅写入仓外 `/tmp` 供 Cleanup，随后删除。

### 5. Cleanup

- API 清理：`cleanupVisitors` 删除 A 的 1 条作品与 1 首歌曲，`failed=[]`；清理后 A 的 `/api/videos`、`/api/songs` 均为 0。
- API 未覆盖的 `funnel_events`（2 条本地埋点）随 `.adep/` 隔离数据目录整目录删除一并清掉。
- 停止 preview（PID 39640，SIGTERM，kill exit 0）；子进程 39642 退出；端口 `4173` 与内部端口 `59579` 均释放（`lsof` 无监听，停止后 curl exit 7 / HTTP 000）。
- 移除临时 `node_modules` 软链、`site/` 构建产物、`.adep/` 与 `/tmp/music-reel-verify-8922-*`。
- 证据：`cleanup-api-result.json`、`cleanup-report.json`。

## 3. 期望 vs 实际（PASS / ISSUES）

| 编号 | 文档期望 | 实际 | 判定 | 证据 |
|---|---|---|---|---|
| P-1 | 基础门 `verify:all -- --no-browser` 退出码 0 | exit 0，69 步 0 失败（1 步按规则跳过） | PASS | `verify-all-report.json` |
| P-2 | 访客 A 点首页示例入口后作品可见、列表非空 | 画布挂载、36/36 片就位，`videos=1` | PASS | `assertions.json`、`before.png` |
| P-3 | C6 `apiUrls.videos >= 1 && badUrls.length === 0` | `videos=1`、`songCount=1`、`badUrls=[]` | PASS | `assertions.json`、`response-A-*.json` |
| P-4 | C7 `bGalleryCards===0 && bHomeText.videos===0 && bEditorShowsNotFound && bHomeText.visitor!==''` | 四项全真 | PASS | `assertions.json`、`response-B-videos.json` |
| P-5 | 一次错误/取消路径走通（B 直访 A 被拒） | 404 响应 + console 404 + 错误面板 | PASS | `response-B-editor-404.json`、`after.png` |
| P-6 | Cleanup 干净、全程不碰生产 | 数据删除、进程/端口释放；仅请求 127.0.0.1:4173 | PASS | `cleanup-*.json`、`preview.log` |
| I-1 | §1 在独立树 `bun run preview` 后 HTTP 200（未提构建前置） | 干净独立树首次 HTTP **404**（无 `site/`）；补 `bun run build` 后才 200 | ISSUE（文档缺前置） | `launch-doctor-observations.json`、`preview.log` |
| I-2 | §1「确认首页 HTML 含『一键体验示例作品』入口」 | 原始 HTTP HTML 为 631B SPA 空壳不含该文案；仅浏览器渲染后 DOM 含入口 | ISSUE（检查句柄误述） | `root-http-response.html`、`assertions.json` |
| I-3 | §2「改一行文案 → 刷新可见」 | `vite preview` 服务静态 `site/`；只改源码不重建，刷新不可见；重建后可见 | ISSUE（文档缺重建步骤） | `launch-doctor-observations.json` |
| I-4 | §2「`preview.webp` 等静态资源 200」 | 返回 HTTP 200 但 `text/html` 631B（SPA 回退），非图片；`site/` 无该文件；只看状态码会假绿 | ISSUE（句柄/产物缺失） | `preview-webp-headers.txt` |
| I-5 | §1「启动退出码必须 0」 | `bun run preview &` 为常驻进程，无启动退出码；应以进程存活+端口监听+HTTP 判定；停止时 SIGTERM exit 143 | ISSUE（判据表述不适用） | `runtime-observation.txt`、`cleanup-report.json` |

## 4. 复跑命令

```sh
# 1) 从候选 SHA 起独立树（脱离共享工作树；node_modules 用软链以复用依赖）
cd /Volumes/data/home-offload/works/play/music-reel
git worktree add -b verify/isolated-preview-rerun /tmp/music-reel-rerun 277b7992b80f81f30f209c0f1adaca4d1e70c367
ln -s /Volumes/data/home-offload/works/play/music-reel/node_modules /tmp/music-reel-rerun/node_modules
cd /tmp/music-reel-rerun

# 2) 基础门 + 构建（新树必须先 build，否则 vite preview 首次 404）
bun run verify:all -- --no-browser

# 3) 启动隔离实例（只监听 127.0.0.1:4173；数据落本树 .adep/）
bun run preview > /tmp/music-reel-rerun-preview.log 2>&1 &
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4173/

# 4) 驱动 C6/C7 并留证
bun docs/verify/isolated-preview-driver.mjs --base=http://127.0.0.1:4173 \
  --out=docs/verify/evidence/<run-id> --track=/tmp/music-reel-rerun-visitors.json

# 5) 清理：按 track 中访客 id 调 cleanupVisitors，或停进程后整删隔离 .adep/
node --input-type=module -e '
import { readFileSync } from "node:fs";
import { cleanupVisitors } from "./scripts/review/cleanup.mjs";
const t = JSON.parse(readFileSync("/tmp/music-reel-rerun-visitors.json","utf8"));
console.log(await cleanupVisitors(t.base, Object.values(t.visitors)));
'
pkill -f "music-reel-rerun.*vite preview" || true   # 或用 $! 记下的 PID kill
rm -rf .adep site
lsof -nP -iTCP:4173 -sTCP:LISTEN || echo PORT_4173_FREE
```

## 5. 证据清单（`docs/verify/evidence/2027-01-03-isolated-preview-8922/`）

- `assertions.json`、`response-A-videos.json`、`response-A-songs.json`、`response-B-videos.json`、`response-B-editor-404.json`、`editor-error-text.txt`
- `before.png`、`after.png`、`after-b-gallery.png`、`after-b-editor-404.png`
- `verify-all-report.json`、`verify-all.log`、`build.log`、`preview.log`
- `root-http-response.html`、`root-headers.txt`、`preview-webp-headers.txt`
- `launch-doctor-observations.json`、`runtime-observation.txt`、`versions.txt`
- `cleanup-api-result.json`、`cleanup-report.json`
- 驱动源码：`docs/verify/isolated-preview-driver.mjs`

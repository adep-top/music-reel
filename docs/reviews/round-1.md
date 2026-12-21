# 评审报告 · 第 1 轮（严格评审总裁视角）

- 时间：2026-12-21
- 对象：`music-reel`（本地 dev `http://127.0.0.1:5173`、本地 serve `http://127.0.0.1:8787`、线上 `https://music-reel.adep.top`）
- 代码基线：`8ff9faf`（工作区干净，仅 `output/` 未跟踪）；线上构建 `assets/index-GWQRGPVL.js` 与本地 `site/` 一致
- 方法：先跑全量门槛，再按真实用户路径逐页截图 + 功能走查（桌面 1440×900、移动 390×844、线上同流程复跑）
- 采集脚本：`scripts/review/capture.mjs`、`scripts/review/functional.mjs`
- 证据目录：`docs/reviews/round-1/shots/`（`r1-*` 本地、`prod-*` 线上，含 `r1-report.json`、`r1-functional.json`）

## 一、基线验证（全量门槛通过）

| 项目 | 结果 |
| --- | --- |
| `bun run verify:all`（含浏览器段） | ✅ 全部通过，exit 0 |
| 布局/物理/时序/念白/节拍夹具 | ✅ |
| 真实歌曲节拍回归（9 首） | ✅ 硬门槛 9/9 |
| 浏览器抽帧（WebGL + 2D 回退 + night） | ✅ frostBg=true，hits=36，6.98ms/帧 |
| 端到端导出 WebM（≤45s） | ✅ 31.2s，14.18MB |
| 同页连续导出（WebM→MP4） | ✅ 30.9s / 30.9s，backwards=0 dups=0 injected=0 |
| 线上接口 | ✅ `/healthz`、`/api/tts?ch=窗`、`/api/songs/provider-test` 正常 |

> 结论：**功能主链路是通的**（示例作品 36/36 就位、上传→编排、模板/配色切换、快捷键、作品库搜索、AI 配置弹窗校验与帮助提示、导出格式检测都正常），问题集中在**线上数据隔离、持久化 URL 健壮性、布局与视觉细节**。

## 二、问题清单

### P0 —— 上线必须修

| ID | 问题 | 证据 | 期望 |
| --- | --- | --- | --- |
| R1-01 | **线上作品库全站共享，无访客隔离**。`functions/videos.ts` / `songs.ts` 列表无归属过滤，DELETE/PUT 不校验归属；所有访客共用一张表。实测线上作品库出现 8 条同名「示例作品 · 月光落在旧窗台」草稿（每次新访客/清缓存点「一键体验」就多一条），任何访客都能看到、编辑、删除、下载别人的作品 | `prod-d-gallery-after-demo.png`；`functions/videos.ts` 第 60–64 行 `db.select()...limit(50)` 无 where | 匿名访客 id（浏览器生成并持久化，随请求头传递）作为作品归属：列表/详情/更新/删除/成片登记都按归属校验；跨访客访问返回 404/403；历史无主数据不再出现在列表；「一键体验示例作品」与访客绑定（同一访客复用一条）。补云函数单测覆盖跨访客读/改/删被拒 |
| R1-02 | **落库的文件 URL 绑定了创建时的 host:port**。`ctx.cloud.storage.getUrl()` 返回绝对地址，本地 dev/serve 端口一变封面和成片即 404：库里存着 `http://127.0.0.1:60213/...`、`http://127.0.0.1:62069/...`。表现为作品库/首页封面裂图、导出后「下载成片」失效，且 `verify:render` 日志也带 `ERR_CONNECTION_REFUSED` | `.adep/data/project.sqlite` `videos.cover_url/result_url`；`r1-report.json` errors（62069 / 60213 多个 `ERR_CONNECTION_REFUSED`）；`r1-d-gallery-after-demo.png` 中「风铃挂卡终验」无封面 | 服务端只落库与 origin 无关的相对路径（或返回时按当前请求 origin 重写）；读取旧数据时自动归一化；本地 serve 换端口后封面/下载仍可访问；`verify` 浏览器段 console 0 报错。线上地址同样受益（换域名/预览域不裂图） |

### P1 —— 本轮应修

| ID | 问题 | 证据 | 期望 |
| --- | --- | --- | --- |
| R1-03 | **路由切换不重置滚动位置**。桌面：首页滚到 y=900 点入口卡进音乐台，落地 `scrollY=447`；移动：首页滚到 600 点入口，落地 `scrollY=600`（页面标题和表单顶部被卷走）；移动首页滚到中段点「一键体验示例作品」进编排台，落地 `scrollY=225`，舞台顶部和顶条被裁切 | `r1-m-after-nav-scroll.png`、`r1-m-editor.png`；`r1-functional.json` A1/B1/B2 FAIL | 所有路由切换后回到顶部（`scrollTo(0, 0)`，尊重 `scrollBehavior` 的 hash 锚点除外），编辑器的沉浸/普通切换不触发回顶。验收：A1/B1/B2 PASS |
| R1-04 | **编排台一屏放不下**。1440×900 下 `scrollHeight=1045`，底部状态条（「拨片 36/36 片已就位 / 节拍已对齐 · 52 拍 / 念白 开」）底边 901 被视口切掉一半；1366×768 下播放控制、时间轴、状态条全部要滚动才看得到 | `r1-d-editor-play.png` 底部三枚 chip 被裁；`r1-functional.json` A2 `{sh:1045, ih:900/768}`；`r1-editor-1366x768.png` | 1440×900 与 1366×768 下「工作条 + 三栏 + 播放/时间轴/状态条」完整落在一屏内（页面无垂直滚动，舞台按可用高度自适应，左右面板内部滚动）。验收：A2 两种视口 PASS + 截图复核 |
| R1-05 | **吉祥物小弹珠遮挡主操作按钮**。音乐台上传页遮住「上传并继续」按钮左半；首页遮住 feature 卡片图标 | `r1-upload-filled.png`、`r1-after-upload.png`、`r1-d-home.png` 左下角 | 桌面端吉祥物不得与可点击控件重叠（避开左下主操作区或底部让出安全区；交互控件不被覆盖）。验收：1440×900 / 1280×800 下首页、音乐台两模式、编排台检查元素矩形无交集 |
| R1-06 | **移动端编辑器标题被硬截断**。「示例作品 · 月光落在旧窗台」显示成「示例作品 · 月光落在」（`scrollWidth 177 > clientWidth 126`），无省略号也看不到全称 | `r1-m-editor.png`、`r1-m-editor-landing.png`；`r1-functional.json` B3 | 窄屏下标题完整可读（自适应宽度 + 省略号 + 可聚焦查看全称，或换行显示），操作按钮仍可点。验收：B3 PASS + 移动截图 |

### P2 —— 体验优化（本轮尽量修）

| ID | 问题 | 证据 | 期望 |
| --- | --- | --- | --- |
| R1-07 | 音乐台上传结果卡的音频播放器是浏览器原生**白色**控件，与深色 Aurora Glass 主题割裂 | `r1-after-upload.png` | 深色主题化播放器（自定义或统一样式：深底、与主色一致进度条） |
| R1-08 | 检查器说明文案过长且偏实现细节（「物理」标签一整段 8 行灰字，出现 F 形金属架 / 透明 / 刚体等术语） | `r1-d-editor-tab-3.png` | 精简为 2–3 行用户语言，详细说明收进可展开的「了解更多」或 `?` 提示 |
| R1-09 | 作品库草稿卡全是相同的音符占位图，十几条作品视觉上无法区分 | `r1-m-gallery.png`、`r1-d-gallery-after-demo.png` | 草稿卡显示可辨识的缩略图（按模板 / 配色 / 首句歌词生成简单预览或差异化图形） |
| R1-10 | 移动端音乐台「时长」chip 换行成孤行（30s/60s/120s 后 180s 单独一行） | `r1-m-composer-ai-full.png` | 等宽网格或缩小间距，避免孤立换行 |
| R1-11 | 离开编排台后「草稿已保存」toast 仍残留在作品库页面 | `r1-gallery-empty.png` 底部 | 路由切换时清理遗留 toast |
| R1-12 | 模板块「弹珠落片 · 霜玻风铃」标题折两行，「推荐」角标紧贴文字显拥挤 | `r1-d-editor-tab-1.png` | 角标不压文字、标题排版更整齐 |

## 三、复评标准（第 2 轮验证）

1. `bun run verify:all` 全量通过，浏览器段 console 0 报错（重点确认 R1-02 后不再出现 `ERR_CONNECTION_REFUSED`）。
2. `bun scripts/review/functional.mjs` 中 A1、A2（1440×900 / 1366×768）、B1、B2、B3 全部 PASS。
3. 重新截图（桌面 + 移动 + 线上）逐条复核 P0/P1 与已修 P2，无新增回归。
4. 线上：`adep publish` 后接口与页面复验（访客隔离：两个独立浏览器上下文各自只看到自己的作品；封面/下载可用；示例作品可复用）。
5. 按 `AGENTS.md` 同步回写 `docs/requirements-marbleFrost.md`、`docs/plan-marbleFrost.md`、`README.md`（若涉及用户可见文案同步 `Editor.vue`），提交并推送两个远端（`origin`、`github`）。
---

## 四、修复与复验记录（2026-12-21，第 1 轮闭环）

| ID | 级别 | 修复内容 | 涉及文件 | 复验结果 |
| --- | --- | --- | --- | --- |
| R1-01 | P0 | 匿名访客 id（`localStorage['music-reel-visitor-id']`，请求头 `x-visitor-id`）作为作品/歌曲/素材归属：列表只返回本访客数据，详情/更新/删除/成片登记跨访客一律 404，历史无主（`visitor_id IS NULL`）不再对外可见；缺访客头写请求 `400 VISITOR_REQUIRED`；示例作品同一访客复用一条；编排台 404 友好兜底面板 | `functions/_shared/util.ts`、`functions/{videos,songs,assets}.ts`、`database/schema.sql`、`web/src/api.js`、`web/src/demo.js`、`web/src/pages/Editor.vue`、`scripts/verify/verify-isolation.mjs`（新增 44 项） | `verify:isolation` 42/42 ✓；`verify:isolation` 接入 `verify:all`；功能走查 C7（访客 B 列表 0 / 直访 A 链接被拒）✓；线上两独立上下文复验见 `round-2.md` |
| R1-02 | P0 | 本机回环存储地址（`127.0.0.1:<port>` / `localhost`）落库只存相对路径 `/api/v1/projects/local/files/...`、读取时归一化；线上平台存储域名（`https://adep.top/...`，与前端不同源）与外部 CDN 保持绝对；`vite.config.js` 新增 dev 存储文件中间件（仅 `apply:'serve'`，读取 `.adep/sim/storage/local/`）；导出验证脚本改为现建夹具并带访客头 | `functions/_shared/util.ts`、`functions/{videos,songs,assets}.ts`、`vite.config.js`、`scripts/verify/{fixture-video,export-webm,export-twice}.mjs` | `verify:isolation` ✓；`verify:all`（含 `verify:render` logs none、`verify:export` 31.1s、`verify:export2` 30.9s/30.8s）✓；本地 serve 与 dev 均无 `ERR_CONNECTION_REFUSED`；走查 C6 接口地址全部相对 ✓ |
| R1-03 | P1 | `router.afterEach` 路由切换 `scrollTo(0,0)`（hash 锚点除外）；编辑器歌词跟随改为只滚动歌词列表容器（B2 根因，不再带动整页） | `web/src/router.js`、`web/src/pages/Editor.vue` | A1 / B1 / B2 PASS（`scrollY=0`） |
| R1-04 | P1 | 桌面 ≥1081px 编排台改为 `calc(100vh - --topbar-h)` 固定高度工作台：隐藏页脚、工作条紧凑、舞台 `aspect-ratio` 按剩余高度自适应、左右面板内部滚动、≤820px 高度再紧凑 | `web/src/App.vue`、`web/src/pages/Editor.vue`、`web/src/style.css` | A2 1440×900 `{sh:900,ih:900}`、1366×768 `{sh:768,ih:768}` PASS；截图 `shots/fix-d-editor-play.png` |
| R1-05 | P1 | 吉祥物与可点击控件矩形相交时自动 `dodge` 隐藏让位（滚动/缩放/路由/450ms 轮询检测，离开恢复） | `web/src/components/MarbleMascot.vue`、`web/src/style.css` | C1 PASS：1440×900 / 1280×800 × 首页 / 音乐台两模式 / 编排台 × 顶部/中部/底部 无交集；`shots/fix-d-composer-upload.png`（按钮重叠时吉祥物让位） |
| R1-06 | P1 | 标题改为自适应高度 `textarea.title-input`（换行显示全称、最多两行、回车失焦），移动端 flex 占满剩余宽度 | `web/src/pages/Editor.vue`、`web/src/style.css` | B3 PASS（`scrollWidth 148 <= clientWidth 148`）；`shots/fix-m-editor.png` 标题两行完整可读 |
| R1-07 | P2 | 新增深色 `AudioPlayer.vue`（渐变播放键 + 可拖动进度条 + 当前/总时长 + 播放态指示），替换原生 `audio[controls]` | `web/src/components/AudioPlayer.vue`（新增）、`web/src/pages/Composer.vue` | C2 PASS（`customPlayer=true, nativeControls=0`）；`shots/fix-composer-upload-result.png` |
| R1-08 | P2 | 物理页说明精简为 2–3 行用户语言，实现细节折叠进 `? 了解更多`（`<details class="insp-more">`） | `web/src/pages/Editor.vue`、`web/src/style.css` | C5 PASS（`noteHeight=38 < 70`，`moreOpenByDefault=false`）；`shots/fix-d-editor-tab-3.png` |
| R1-09 | P2 | 新增 `DraftThumb.vue`：按配色渐变 + 首句歌词字片 + 模板标签 + id 稳定错落生成草稿缩略图（marble 系另带弹珠/轨道元素），替换统一音符占位 | `web/src/components/DraftThumb.vue`（新增）、`web/src/pages/{Home,Gallery}.vue` | 截图 `shots/fix-d-gallery-after-demo.png`、`fixed` 报告无裂图 |
| R1-10 | P2 | 「时长」chip 改等宽 4 列网格（`.dur-chips`），移动端无孤行 | `web/src/pages/Composer.vue`、`web/src/style.css` | 截图 `shots/fix-m-composer-ai-full.png`（30s/60s/120s/180s 一行四等分） |
| R1-11 | P2 | 路由切换时 `clearToasts()` 清理上一页遗留轻提示并取消定时器 | `web/src/ui.js`、`web/src/router.js` | 随 A1/B1 路由切换验证；作品库截图无残留 toast |
| R1-12 | P2 | 主推模板卡占整行、标题单行省略、`推荐` 角标与标题同行不压字；其余模板两列单行 | `web/src/pages/Editor.vue`、`web/src/style.css` | C4 PASS（9 张卡无换行/溢出/角标压字）；`shots/fix-editor-1440x900.png` |
| 附加 | — | 新作品默认模板改为 `marbleFrost`（球 160），音乐台进入即生效容量守卫/输入拦截；编排台 404/加载失败友好面板（返回作品库/首页） | `functions/videos.ts`、`web/src/pages/Editor.vue`、`web/src/style.css` | A5 PASS（超长单句被拦截并给出具体原因）；`shots/fix-visitor-b-open-a-url.png` |

### 复验命令与结果（2026-12-21）

| 项 | 结果 |
| --- | --- |
| `bun run verify:all`（含浏览器段） | ✅ exit 0：`verify:ai` / `verify:isolation`(44) / `verify:tts` / `verify:voice` / `verify:marble` / `verify:rhythm` / build(1.45s) / `verify:render`（WebGL + 2D 回退 + night，logs none）/ `verify:export` 31.1s / `verify:export2` 30.9s + 30.8s（backwards=0 dups=0 injected=0） |
| `verify-ai-config-ui.mjs`（本地 serve 8787） | ✅ 全部通过，console 0 报错 |
| `scripts/review/functional.mjs`（dev 5173） | ✅ 21/21 PASS，errors `[]`（`shots/fix-functional.json`） |
| `scripts/review/functional.mjs`（本地 serve 8787） | ✅ 21/21 PASS，errors `[]`（`shots/serve-functional.json`） |
| 截图复核（`scripts/review/capture.mjs`） | ✅ 桌面 12 + 移动 8 张，`overflow: []`、`errors: []`（`shots/fix-report.json`、`shots/fix-*.png`） |

> 结论：第 1 轮全部 P0 / P1 / P2 问题已修复并复验通过；线上部署与第 2 轮独立评审见 `docs/reviews/round-2.md`。

> 追记（v3.7，第 2 轮线上复验）：R1-02 的相对化在线上踩到平台存储域 `https://adep.top` 与站点不同源的问题，已改为「只对本机回环地址相对化、平台存储域名保留绝对地址」，并新增 `/api/audio` 分片代理解决跨域取音频字节；详见 `docs/reviews/round-2.md` 与 `docs/requirements-marbleFrost.md` v3.7。

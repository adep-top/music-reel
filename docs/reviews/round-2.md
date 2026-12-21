# 第 2 轮严格评审报告（线上复验 · music-reel）

- 评审人：评审总裁（MainAgent 委托 OrganizerAgent 执行）
- 评审时间：2026-12-21（UTC+8）
- 评审对象：线上 `https://music-reel.adep.top`（构建 `index-DoxYIuNd.css` + 新前端；云函数 `assets / lyrics / songs / tts / videos / audio / repo`）
- 评审方法：第 1 轮修复（commit `658837e`）上线后，对线上做全量功能走查（`scripts/review/functional.mjs`，21 项断言 + HTTP/console 错误捕获）与全页截图（`scripts/review/capture.mjs`，桌面 1440×900 / 移动 390×844，37 张），逐张看图、比对第 1 轮 12 条问题；复验中暴露的线上问题按「发现问题 → 定位根因 → 修复 → 重新发布 → 再复验」就地闭环。
- 证据目录：`docs/reviews/round-2/shots/`（`prod-report.json`、`prod-functional.json`、`prod-d-*.png`、`prod-m-*.png`、`prod-editor-*.png` 等 19 份）。原始全量截图在 `output/review-r2-prod/`（不入库）。

---

## 一、第 1 轮问题复核（线上实测）

| 编号 | 问题 | 线上复核结果 | 证据 |
| --- | --- | --- | --- |
| R1-01 | 作品全站共享无访客隔离 | ✅ 已修：访客 B 作品库 0 张、接口 0 条，直访访客 A 的编辑链接显示「无法打开这个作品」兜底面板，无数据泄露；示例作品同一访客复用 1 条 | `prod-visitor-b-open-a-url.png`；`functional` C7 PASS |
| R1-02 | 落库文件 URL 绑定 host:port 裂图 | ✅ 已修（线上跨域场景见第二节，本轮再次纠偏）：线上上传歌曲 `audioUrl` 为 `https://adep.top/api/v1/projects/<uuid>/files/songs%2F...`（平台存储域名，不绑定站点域名/本机端口），播放、下载、节拍分析全部可用；接口返回地址无 `badUrls` | `prod-composer-upload-result.png`；`functional` C2/C6 PASS |
| R1-03 | 路由切换不回顶 | ✅ 已修：桌面 A1、移动 B1/B2 `scrollY=0` | `functional` A1/B1/B2 PASS |
| R1-04 | 编排台 1440×900 / 1366×768 一屏放不下 | ✅ 已修：两视口 `scrollHeight == innerHeight`（900/900、768/768），页脚隐藏、舞台按可用高度自适应 | `prod-editor-1440x900.png`、`prod-editor-1366x768.png` |
| R1-05 | 吉祥物遮挡按钮 | ✅ 已修：1440×900 与 1280×800 下首页 / 音乐台两模式 / 编排台顶部与底部滚动检查 `overlap=[]` | `functional` C1 PASS |
| R1-06 | 移动端标题硬截断 | ✅ 已修：`scrollWidth 148 <= clientWidth 148`，标题两行完整可读 | `prod-m-editor-full.png`；`functional` B3 PASS |
| R1-07 | 原生白色 audio 播放器 | ✅ 已修：上传结果卡为深色渐变 `AudioPlayer`，`audio[controls]` 数量 0 | `prod-composer-upload-result.png`；`functional` C2 PASS |
| R1-08 | 物理说明 8 行实现细节 | ✅ 已修：说明 2 行（高 38px）+「了解更多」默认折叠 | `functional` C5 PASS |
| R1-09 | 草稿卡相同音符占位图 | ✅ 已修：作品库草稿卡为配色渐变 + 首句歌词字片 + 模板标签 + 稳定错落的差异化缩略图 | `prod-d-gallery-after-demo.png` |
| R1-10 | 移动端时长 chip 孤行 | ✅ 已修：4 列等宽网格 | `prod-m-composer-ai-full.png` |
| R1-11 | 离开编排台 toast 残留 | ✅ 已修：路由切换调用 `clearToasts()`，线上走查无残留 | `functional` A1/B1 PASS |
| R1-12 | 模板卡标题折行 + 推荐角标拥挤 | ✅ 已修：9 张模板卡 `bad=[]`，主推卡占整行、标题单行省略、角标同行不压字 | `prod-d-editor-tab-2.png`；`functional` C4 PASS |

**小结**：第 1 轮 2 个 P0、4 个 P1、6 个 P2 在线上全部确认关闭。

---

## 二、本轮新发现

### P0（线上不可用级，已在本轮内修复）

**R2-00 线上存储与站点不同源：文件地址被误相对化导致 404，跨域取音频字节被 CORS 拦截**

- 现象：第 1 轮修复发布后，线上 `functional.mjs` 21 项逻辑检查全 PASS，但 console 报 9 条 404（A 段 6 条、C1 段 3 条）。逐一加 HTTP 错误 URL 记录后定位到两类 404：
  1. 上传歌曲卡片 `audioSrc` 被写成相对路径 `/api/v1/projects/<uuid>/files/songs%2F....m4a`，在 `music-reel.adep.top` 上 404；
  2. 编排台打开已上传歌曲时节拍分析 `fetch` 同一个相对路径 → 404，chip 永远停在「分析节拍中…」/「节拍分析失败」。
- 根因：
  1. 线上 `ctx.cloud.storage.getUrl()` 返回的是**平台存储域名** `https://adep.top/api/v1/projects/0e8976ca-11fb-4201-a78c-ed517de12335/files/<encodeURIComponent(path)>`，与站点 `https://music-reel.adep.top` **不同源**（站点同源 `/api/v1/projects/...` 实测 404）。第 1 轮 `toStoredUrl` 把所有 `/api/v1/projects/.../files/...` 绝对地址都剥成相对路径，线上因此全裂。
  2. `https://adep.top` 存储响应**不带 CORS 头**（`curl -H 'Origin: https://music-reel.adep.top'` 无 `access-control-allow-origin`），浏览器 `fetch` 读不到字节。`Editor.vue` 旧代码还有一段「跨源同路径 `/api/` → 改相对路径」的改写，线上等于必定 404；`exporter.js` 的离线混音 `fetch(audioUrl)` 在线上则会被 CORS 拦。也就是说：**线上「上传歌曲 → 节拍分析」「上传歌曲 → 导出成片混音」此前一直是坏的**，第 1 轮只跑了本地导出没暴露。
- 修复：
  1. `functions/_shared/util.ts`：`toStoredUrl` 只对本机回环地址（`127.0.0.1` / `localhost` / `[::1]`）的 `/api/` 地址剥离 origin 存相对路径；平台存储域名（`https://adep.top/...`）与外部 CDN 保留绝对地址；`fromStoredUrl` 同步。`verify:isolation` 扩到 44 项（localhost 相对化 / `adep.top` 保持绝对 / 站点绝对地址不改写）。
  2. 新增 `functions/audio.ts`（`GET /api/audio?path=&offset=&len=`）：用 `ctx.cloud.storage.get(path)` 读取对象，按 ≤1.5MB 分片以 JSON+base64 返回；路径白名单 `^(songs|videos|assets)/[A-Za-z0-9][A-Za-z0-9._-]*$`（非法 400，不存在 404）。
  3. 新增 `web/src/audioSource.js`（`fetchAudioBytes(url)` / `storagePathOf(url)`）：同源/本机回环直接 `fetch`；跨域项目存储地址解析出对象路径后按 1MB 分片请求 `/api/audio` 并拼回完整 `ArrayBuffer`；其它外链仍直接 fetch。`Editor.vue` 的 `ensureRhythm` 与 `exporter.js` 的 `renderMixedTrack` 统一改用它。
  4. 清理线上走查产生的坏数据：prod 库 `visitor_id IS NOT NULL` 的测试行（songs / videos / assets）已删除，历史无主数据保持原样。
- 复验：线上重新发布 functions + frontend 后，`functional.mjs` 全部 21 项 PASS、`errors: []`；C2 读到的 `audioSrc` 为 `https://adep.top/api/v1/projects/.../songs%2Fid_xxx.m4a`；新增 C8 断言「上传歌曲进入编排台后节拍分析成功」→ `节拍已对齐 · 52 拍`（`docs/reviews/round-2/shots/prod-functional.json`）。

### P1（体验/稳定性，已在本轮内修复）

**R2-00b GitHub Star 计数直连 `api.github.com` 被限流 403，控制台报错 + 徽标消失**

- 现象：本地与线上走查的多个浏览器上下文反复加载首页后，出现 `[A/B/C1/C2][http 403] https://api.github.com/repos/adep-top/music-reel` 与 `Failed to load resource: 403`，星数徽标消失。GitHub 未登录 API 限额 60 次/小时/IP，访客与走查脚本共享出口 IP 很容易被打满。
- 修复：新增 `functions/repo.ts`（`GET /api/repo`）：服务端拉取 `api.github.com`（`ctx.cloud.fetch`，失败回退原生 fetch），结果写 KV `repo:stars:v1`（TTL 6h）与 `repo:stars:stale:v1`（TTL 30 天），上游失败回退陈旧缓存，仍拿不到返回 `{ ok: true, stars: null }`；`RepoStar.vue` 改为请求同源 `/api/repo` 并读 `data.stars`，本地 6h 缓存保留。线上实测 `curl https://music-reel.adep.top/api/repo` → `{"ok":true,"stars":1}`；线上截图顶栏显示 `开源 ★ 1`。

### P2（视觉细节，留待第 3 轮）

| 编号 | 位置 | 问题描述 | 建议 |
| --- | --- | --- | --- |
| R2-01 | 移动端首页 hero（390×844） | 右侧样机上的浮动标签「弹一下，念一个字」压在样机底部曲名「月光落在旧窗台」/ `MUSIC REEL · 09:16` 上，曲名被遮住一半 | `@media (max-width:760px)` 隐藏或下移该标签，别覆盖样机底部文案 |
| R2-02 | 移动端编排台 | 「草稿已保存」toast 出现时正好浮在播放键 / 进度条正中央，遮挡主要控制 | 移动端 toast 改到顶部安全区下方或底部固定条，避免压住播放控制 |
| R2-03 | 移动端顶栏 | 「AI 配置」在 ≤760px 只剩齿轮图标，新用户难以发现这是 AI 配置入口 | 保留短文字（如「AI」）或首次访问给出一次性提示 |

### P3（优化/维护，留待后续）

| 编号 | 问题描述 | 建议 |
| --- | --- | --- |
| R2-04 | 跨域音频走 `/api/audio` 分片代理：1MB 一片、base64 膨胀约 33%；10MB 歌曲约需 10 次串行请求 | 后续若给存储配置 CORS 或加 `/api/v1/projects` 反代，可放开直连；当前 30s 示例曲（0.62MB）1 次请求即完成，实测无感 |
| R2-05 | 线上存储桶遗留历史无主对象（旧 `site/src/...`、无主 `songs/`、`videos/` 文件） | 不影响用户（访客隔离已隐藏），后续做一次一次性清理即可 |

---

## 三、本轮修复与变更清单

| 文件 | 变更 |
| --- | --- |
| `functions/_shared/util.ts` | `toStoredUrl` 改为只对回环地址相对化（平台存储域 / 外部 CDN 保持绝对） |
| `functions/audio.ts`（新增） | `GET /api/audio` 音频分片代理（JSON+base64，路径白名单，1MB/片，≤1.5MB） |
| `functions/repo.ts`（新增） | `GET /api/repo` GitHub Star 计数同源代理（KV 6h + 30 天陈旧回退） |
| `web/src/audioSource.js`（新增） | `fetchAudioBytes` / `storagePathOf`：同源直接 fetch、跨域项目存储走 `/api/audio` 分片拼装 |
| `web/src/pages/Editor.vue` | 节拍分析改用 `fetchAudioBytes(song.audioUrl)`，删除把跨源 `/api/` 改写为相对路径的旧逻辑 |
| `web/src/render/exporter.js` | 离线混音 `renderMixedTrack` 改用 `fetchAudioBytes(audioUrl)` |
| `web/src/components/RepoStar.vue` | 改请求同源 `/api/repo`，读 `data.stars` |
| `scripts/verify/verify-isolation.mjs` | 44 项（新增 localhost 相对化、`adep.top` 保持绝对、非回环绝对地址不改写 3 条断言） |
| `scripts/review/functional.mjs` | 新增 C8（上传歌曲 → 编排台节拍已对齐）；新增 HTTP ≥400 响应 URL 记录；C2 `audioSrc` 允许 `/api/...` 或 `https://adep.top/api/...`；C6 改为「相对路径或平台存储域名 `adep.top`，不得绑定站点/本机端口」；C8 等待节拍 chip 完成 |
| `scripts/review/capture.mjs` | 过滤音频元素切歌/卸载产生的 `net::ERR_ABORTED`（媒体请求主动中止，属正常现象） |
| 文档 | `docs/requirements-marbleFrost.md` v3.7（变更摘要 / 第 28 轮时间线 / 风险 / 交付物）、`docs/plan-marbleFrost.md` v1.16（P2-4 行）、`README.md`（新增 `audio` / `repo` 接口说明）、`docs/reviews/round-1.md` 追记、本文件 |

---

## 四、复验结果（线上 + 本地）

1. **`bun run verify:all`（含浏览器段）**：全部通过。
   - `verify:ai` ✓、`verify:isolation` 44 项 ✓、`verify:tts` ✓、`verify:voice` ✓、`verify:marble` ✓、`verify:rhythm` ✓、`vite build` ✓；
   - `verify:render`：36/36 命中、2D 回退与 night 通过、logs none；
   - `verify:export` 31.7s（≤45s）、`verify:export2` 第 1 次 WebM 31.5s / 第 2 次 MP4 31.2s，`backwards=0 dups=0 injected=0`，errors none。
2. **本地 `functional.mjs`**（dev 5173 与 `adep serve` 8787）：全部 PASS，`errors: []`（Github 403 噪声已随 `/api/repo` 消失）。
3. **线上 `capture.mjs`（`https://music-reel.adep.top`）**：37 张截图，`overflow: []`，`errors: []`；关键文本检查 `editor 36/36`、`export formats [MP4, WEBM]` 均通过（`docs/reviews/round-2/shots/prod-report.json`）。
4. **线上 `functional.mjs`**：21 项全 PASS，`errors: []`（含 C8 `节拍已对齐 · 52 拍`、C7 跨访客隔离、C6 地址不绑定站点域名）（`docs/reviews/round-2/shots/prod-functional.json`）。
5. **部署**：`bunx --bun vite build` → `bun --bun adep publish --only functions`（新增 `audio`、`repo`）→ `bun --bun adep publish --only frontend`；线上 `/api/repo` → `{"ok":true,"stars":1}`，`/api/audio?path=songs%2F...&offset=0&len=64` → 200 `{ok:true,...}`，非法路径 → 400。

---

## 五、复评结论与第 3 轮计划

- 第 1 轮 12 条问题在线上全部关闭；本轮暴露并修复了 1 个线上 P0（跨域存储地址/取字节）与 1 个 P1（GitHub API 403），线上已无 404 / console 报错 / 横向溢出，一屏编排台、访客隔离、移动标题、深色播放器、模板卡等均已线上截图确认。
- 第 3 轮待处理（按优先级）：**R2-01** 移动端首页样机气泡压曲名、**R2-02** 移动端编辑器保存 toast 压播放条、**R2-03** 移动端顶栏 AI 配置可发现性（均为 P2 视觉/文案级，不影响主流程）；**R2-04 / R2-05** 为 P3 优化项。
- 第 3 轮验收口径沿用：修完 P2 后跑 `verify:all` + 本地与线上 `functional.mjs`（errors 为空）+ `capture.mjs`（overflow/errors 为空），回写需求/路线图/README 与 `docs/reviews/round-3.md`，提交推送 origin 与 github 并发布 functions/frontend。
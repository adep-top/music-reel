# 弹珠落片 · 霜玻风铃（marbleFrost）需求与实现文档

- 文档版本：v3.9（2026-12-21），对应代码 `HEAD` = P0 基线（`0826c79`）+ P1-1 容量探测 + P1-2 物理真扩与自适应重排 + P1-3 上传歌曲输入校验与长时间轴验收 + P1-5 收尾（2D 回退 / night 配色自动验证、scatter 跨度复核）+ P1-6 拨片弹簧击退回弹与 F 形金属架 + P1-7 固定金属轨道支架 / 烟雾尾迹 / 拨片背面火花粒子 + P1-8 单字念白（弹一下念一个字）与拨片旁白色歌词标签 + **P1-4 多频段节拍分析（稀疏区补漏）与节拍夹具** + **T1–T7/T9 后续 TODO 落地（生产念白名单配置、云函数 KV 缓存与 headers 兼容、真实歌曲节拍回归、多音字发音纠正、180s 真实 m4a 实测、MP4 导出、念白开关/音量、verify:all 与 CI；T3 真实样本待补、T8 暂缓）**；**v3.0 开源发布收尾：生产上线（ts 函数原生 fetch 回退）、真实节拍样本 7 首、截图/动画预览、GitHub 开源（RepoStar.vue、v0.1.0 Release）、横竖宣传片与封面/拼图/发布文档**；**v3.1 导出错误帧修复（残留 rAF 循环污染共享画布 + 单帧源捕获去重）**；**v3.2 全站界面重构「Aurora Glass」（设计系统重写 + 新组件 + 首页/音乐台/编排台/作品库 UI 升级）**；**v3.3 宣传物料按 Aurora Glass 新版重制（新录 `hd-home-3`/`hd-editor-3`/`vt-stage-3`，wb theme 改深空紫配色，横屏 41.7s / 竖屏 24.4s 重渲，封面与拼图重制）+ GitHub Social preview 上传（`docs/social-preview.png`，`og:image` 已为 `repository-images`）**；**v3.4 前端 AI 配置弹窗（用户自带 AI API 配置覆盖站点 env，每字段带「如何申请」跳转与 `?` 帮助悬浮教程 + 测试连接）与一键体验示例作品（首页/音乐台/弹窗直达「弹珠落片 · 霜玻风铃」完整案例，跑通 36/36 片预览）+ 用户级配置安全隔离（不混用站点密钥、不落库）**；v1.0 基线为 `9cd7f7b` 第十二轮打磨；**v3.8 第 3 轮严格评审修复：线上大文件分片上传（歌曲 / 成片 ≤3MB 分片 → `parts_json`/`result_parts_json` 清单）+ `/api/audio` 改服务端 Range 128KB 并发代理 + `mediaSource.js` 统一媒体助手（播放 / 字节 / 下载，兼容旧单文件）+ R3-03~R3-08 体验项修复**
- v3.7 变更摘要：**第 1 轮修复上线复验中发现的线上跨域存储问题（P0）修复 + GitHub Star 计数代理 + 第 2 轮严格评审（见 `docs/reviews/round-2.md`）**——1）**线上存储 URL 策略纠偏（R1-02 续）**：线上 `storage.getUrl()` 返回的是平台存储域名 `https://adep.top/api/v1/projects/<uuid>/files/...`（与站点 `https://music-reel.adep.top` 不同源，站点同源 `/api/v1/projects/...` 返回 404），`toStoredUrl` 只对本机回环地址（`127.0.0.1` / `localhost` / `[::1]`）的 `/api/` 地址相对化，**平台存储域名与外部 CDN 一律保留绝对地址**；`fromStoredUrl` 同步；`verify:isolation` 扩到 44 项（新增 localhost 相对化 / `adep.top` 保持绝对 / 站点绝对不改写）；线上 3 条被写成坏相对路径的测试行已清理（prod `visitor_id IS NOT NULL` 的走查数据已清）。2）**跨域音频取字节：新增 `functions/audio.ts`（`GET /api/audio?path=&offset=&len=`）+ `web/src/audioSource.js`（`fetchAudioBytes` / `storagePathOf`）**：`adep.top` 存储响应无 CORS 头，浏览器 `fetch` 读不到字节（此前线上节拍分析一直 404 失败、离线混音导出也会失败；播放 `<audio>` 不受影响）。现在同源地址直接 fetch，跨域项目存储地址按 1MB 分片经 `/api/audio`（`storage.get` + JSON base64，路径白名单 `^(songs|videos|assets)/[A-Za-z0-9][A-Za-z0-9._-]*$`，非法 400 / 不存在 404）拼回完整 `ArrayBuffer`；`Editor.vue` 节拍分析与 `exporter.js` 离线混音共用；实测线上上传 30s 歌曲进入编排台 chip 显示 `节拍已对齐 · 52 拍`（`functional.mjs` 新增 C8）。3）**GitHub Star 计数改同源代理 `functions/repo.ts`（`GET /api/repo`）**：浏览器不再直连 `api.github.com`（匿名 60 次/时/IP，本地/线上走查多上下文很快 403 → console 报错、徽标消失）；服务端 KV 缓存 6h（`repo:stars:v1`）+ 30 天陈旧回退（`repo:stars:stale:v1`），上游失败返回 `{ ok: true, stars: null }` 不报错；`RepoStar.vue` 读 `data.stars`，localStorage 6h 缓存保留。4）**走查脚本**：`functional.mjs` 新增 C8 并记录 HTTP ≥400 的响应 URL（`[scope][http 404] url`），C2/C6 断言改为「相对路径或平台存储域名 `adep.top`，不得绑定站点/本机端口绝对地址」；`capture.mjs` 过滤音频元素切歌/卸载导致的 `net::ERR_ABORTED`（媒体请求主动中止属正常）；`verify:isolation` 项数文档同步 44。5）**实测**：`verify:all`（含浏览器段）全通过（verify:export 31.7s、export2 31.5s/31.2s、backwards=0 dups=0 injected=0）；本地 dev 5173 与 adep serve 8787 `functional.mjs` 全 PASS 且 console/HTTP 错误 0；线上 `https://music-reel.adep.top` capture 37 张截图 overflow [] errors []，functional 21 项全 PASS errors []（C8 节拍已对齐 · 52 拍）；`bun --bun adep publish --only functions`（新增 audio、repo）与 `--only frontend` 已发布；第 2 轮报告列出新发现 P2×3（移动端首页样机气泡压曲名、移动端编辑器保存 toast 压播放条、移动端顶栏 AI 配置仅图标）与 P3×2（大曲目分片代理请求数、线上存储桶历史残留对象），留待第 3 轮处理。
- v3.9 变更摘要：**第 4 轮「严格评审总裁」体验与性能优化（见 `docs/reviews/round-4.md` / `round-4-result.md`）**——1）**R4-01 原始英文错误外泄**：`web/src/ui.js` 新增 `friendlyError(err, fallback)` 统一中文映射（网络层 `Failed to fetch` / `Load failed` / `NetworkError` / code `NETWORK_ERROR` →「网络开小差了，请检查网络后重试」；`TimeoutError`/超时 →「请求超时了，请检查网络后重试」；HTTP 429/401/403/404/413/4xx/5xx → 对应中文；带中文的业务 message（含 `（HTTP 503）` 这种由 `mediaSource` 拼出的消息也会先按状态码映射）原样保留；纯英文未知错误 → 中文兜底；技术原文只进 `console.warn`），接入 Home / Composer / Editor / Gallery / AiConfigDialog 全部 catch；`web/src/api.js` `request()` 包装 fetch 网络异常（`code='NETWORK_ERROR'`）并把「2xx 但响应体非 JSON」判为 `BAD_RESPONSE`（不再当成功返回空对象）。2）**R4-02 作品库懒加载**：`Gallery.vue` `load()` 不再对所有 `resultParts` 调 `ensurePlayable` 预取整片；改为悬停卡片才组装（期间卡片显示「正在加载成片…」轻量提示，鼠标移开则不自动播放但字节已缓存），点下载时若未组装则带进度组装；封面 poster 直接显示。3）**R4-03 导出阶段文案**：`Editor.vue` 导出按钮与进度条分阶段：`渲染中 x%` →（>3MB 分片）`上传成片 i/n` /（≤3MB）`保存成片…`，`onProgress(done,total)` 由 `uploadResultFile` 回报，不再 100% 后停在原地像卡死。4）**R4-04 分片并发上传**：`api.js` 新增 `uploadParts`（`UPLOAD_CONCURRENCY=3`，按 index 并发落独立对象、完成顺序无关；网络/5xx/429/408 单片最多重试 2 次、退避 0.5s/1.5s，4xx 不重试；`onProgress` 仅在成功片完成时单调递增），`uploadFile`（歌曲）与 `uploadResultFile`（成片）共用；≤3MB 仍走单次上传。5）**R4-05 下载进度**：`mediaSource.js` `fetchBytes`/`blobFor`/`downloadMedia` 增加 `onProgress({done,total,bytes,complete})`（分片按已取回片数回报，`blobListeners` 订阅同清单在途组装进度，悬停已组装则复用 Blob 缓存直接落盘）；Gallery 下载按钮显示「下载中 xx%」，`title` 提示已取回片数与字节（`fmtBytes`）。6）**R4-06 AI 按钮 focus ring**：`aiConfig.js` `closeAiConfig()` 关闭时若焦点仍停在 `.ai-cfg-btn` 则 `blur()`；`App.vue` 增加 `.ai-cfg-btn:focus:not(:focus-visible){outline:none}`。7）**R4-07/08/09**：`capture.mjs` 把 `ERR_NETWORK_CHANGED` / `ERR_NETWORK_IO_SUSPENDED` / `ERR_INTERNET_DISCONNECTED` 记入 `transient` 不计应用错误；长曲线上边界写入 README 与 §7；移动端空态 `.empty-state` 内边距/图标/字号压缩约 15%。8）**测试**：新增 `scripts/verify/verify-ux.mjs`（42 项：friendlyError 映射与不漏英文、并发 3 路乱序合并、重试与 4xx 不重试、进度单调、小文件单次上传、request 网络/响应异常归一；接入 `verify:all` 与 `verify:ux`）；`functional.mjs` 新增 E1–E5（作品库打开不预取 / 悬停加载提示 / 仅悬停卡片组装 / 分片下载百分比 / AI 按钮关闭后失焦）并加固 A5 等待线上慢上传；`prod-e2e.mjs` 记录导出阶段首现时刻（`exportPhases`）并校验作品库打开 `/api/audio` 请求数为 0；实测数据见 §6.4j。
- v3.8 变更摘要：**第 3 轮「严格评审总裁」修复（2 个线上 P0 + 体验项 + 清理，见 `docs/reviews/round-3.md` / `round-3-result.md`）**——1）**线上大文件分片上传（R3-01 / R3-02）**：线上云函数单次请求/响应 >~6MB 会触发平台 8MB RPC 帧上限（8MB 请求实测 500「RPC 帧编码后 11184939 字节，超过上限 8388608」）或 128MB 内存 OOM，而默认 30s 成片 ~14MB、180s 长曲 ~78MB、8MB 歌曲上传也失败。新增：`functions/songs.ts` `POST /api/songs/upload-chunk`（multipart `chunk/uploadId/index/total`，单片 ≤4MB，存 `songs/up_<uploadId>.part<index>`）+ `POST /api/songs/upload-complete`（校验分片齐全 → `songs.audio_url=part0`、`songs.parts_json={mime, urls}`）；`functions/videos.ts` `POST /api/videos/:id/upload-result-chunk` + `POST /api/videos/:id/upload-result-complete`（multipart `uploadId/total/mime` + 可选 cover；校验归属与分片齐全 → `videos.result_url=part0`、`videos.result_parts_json={mime, urls}`、`status=exported`、`cover_url`）；列表/详情返回 `song.audioParts` / `video.resultParts`；旧单次 `upload` / `upload-result` 保留（≤3MB 用）；`database/schema.sql` 增 `songs.parts_json TEXT`、`videos.result_parts_json TEXT`（prod `adep db migrate` 增量加 2 列）；`web/src/api.js` `api.songs.uploadFile(file, meta, onProgress)`、`api.videos.uploadResultFile(id, { blob, ext, cover }, onProgress)`（`UPLOAD_CHUNK_SIZE=3MB`，≤3MB 单次 multipart，>3MB 自动分片）。2）**统一媒体助手 `web/src/mediaSource.js`（新建，取代 `audioSource.js`）**：`storagePathOf` / `partsInfo` / `fetchBytes` / `fetchAudioBytes` / `playableUrl`（单文件原样返回直链；分片按片取回拼 Blob URL 并缓存）/ `downloadMedia`（同源直下；跨域单文件新窗口；分片拼 Blob 下载）；Composer 试听、Editor 初始化与节拍分析、exporter 离线混音、Gallery hover 预览与下载全部接入，兼容旧单文件记录。3）**`/api/audio` 重写为服务端 Range 代理**：`storage.getUrl(path)` 取公开直链（`https://adep.top/api/v1/projects/<uuid>/files/...`，支持 `Range` → 206 + `content-range`）后带 `Range: bytes=` 只取分片——优先运行时原生 `fetch`、回退 `ctx.cloud.fetch`，直链为相对地址或取数失败回退 `storage.get`；**默认分片 128KB、上限 256KB**（实测平台对大响应体耗时超线性增长：1MB ≈8–10s 易撞 10s 函数超时，128KB ≈0.2–0.8s）；响应带 `via: 'range'|'storage'` 与 `ms` 诊断；前端并发 6 路 + 每片 3 次重试。4）**体验项**：R3-03 toast 改位（桌面编排台移入顶栏下标题行空白带横向排布，不压舞台/播放键/状态条/顶栏；移动端右下角 12/14px；其它页右下 20/22px）；R3-04 移动端首页隐藏 `.float-chip.c2`（不再压样机曲名/副标题）；R3-05 移动顶栏 AI 配置入口短标签「AI」（≤760px 隐藏「配置」、紧凑 padding）；R3-06 画面 tab 仅 `background.kind==='image'` 时显示选图行（按钮「选择背景图」）；R3-07 风格 chips 改 4 列等宽网格；R3-08 `capture.mjs` 记录所有 HTTP ≥400 响应 URL。5）**验证**：`verify:isolation` 扩到 66 项（分片上传/缺片/越权/旧记录兼容）；`functional.mjs` 新增 D1–D4（移动浮签/顶栏 AI、画面 tab 重复行、桌面 toast 与播放键/状态条/舞台/顶栏 `hits=0`）；新增 `scripts/review/prod-e2e.mjs`（`--case=export|big`：线上真实导出 + 下载 ffprobe + 作品库播放/下载；线上 ≥8MB 音频分片上传 + 试听 + 节拍分析 + 导出）；实测数据见 `docs/reviews/round-3-result.md` 与 §6.4i。；**v3.9 第 4 轮「严格评审总裁」体验与性能优化（R4-01~R4-09：friendlyError 统一中文错误文案、作品库分片成片懒加载、导出阶段「渲染中 x% → 上传成片 i/n」、分片并发 3 路 + 重试、分片下载百分比进度、AI 按钮关闭弹窗后失焦、capture 瞬态网络标记、移动空态压缩等，见 `docs/reviews/round-4.md` / `round-4-result.md` 与 §6.4j）**。

- v3.6 变更摘要：**第 1 轮「严格评审总裁」评审修复（P0×2 + P1×4 + P2×6，见 `docs/reviews/round-1.md`）**——1）**R1-01 访客隔离**：浏览器首访生成匿名访客 id（`localStorage['music-reel-visitor-id']`，`web/src/api.js` 所有请求带 `x-visitor-id` 头），`functions/_shared/util.ts` 新增 `visitorIdOf`；`songs` / `videos` / `assets` 表加 `visitor_id` 列与索引，列表只返回自己的、详情/更新/删除/成片登记跨访客一律 404（不泄露存在性）、历史无主（NULL）数据不再出现；缺访客头的写请求返回 `400 VISITOR_REQUIRED`；「一键体验示例作品」同一访客复用一条（缓存失效时在名下按 `looksLikeDemo` 找回）；新增 `verify:isolation`（44 项，不联网）接入 `verify:all`；旧测试 `verify:ai` 的 mock ctx / 种子行补访客头与归属。2）**R1-02 存储 URL 相对化**：`toStoredUrl` / `fromStoredUrl` 本机回环地址（`127.0.0.1:<port>` / `localhost`）落库只存相对路径 `/api/v1/projects/local/files/...`、读取时同样归一化；线上平台存储域名（`https://adep.top/api/...`）与外部 CDN 保持绝对地址（线上文件与前端不同源）；导出成片/封面下载不再因换端口/换域名裂图；`vite.config.js` 增加 `adepLocalStorage()` 开发中间件（仅 dev 生效，直接读取 `.adep/sim/storage/local/`，因为 adep 的 vite 插件只代理云函数不提供存储文件路由），`bun run dev` 单开即可播放上传音频/预览成片；`verify:export` / `verify:export2` 改为为当前访客现建夹具作品（`scripts/verify/fixture-video.mjs`）并带访客头轮询。3）**R1-03/11 路由回顶 + toast 清理**：`router.afterEach` 回顶（hash 锚点除外）并 `clearToasts()`；编辑器歌词跟随只滚列表容器不再带动整页（B2 根因）。4）**R1-04 编排台一屏**：`body.app-editor` + `--topbar-h`（App.vue 实测顶栏高度）在 ≥1081px 下把编排台变为 `calc(100vh - 顶栏)` 固定高度工作台（隐藏页脚、舞台按可用高度 `aspect-ratio` 自适应、左右面板内部滚动、短屏紧凑化），1440×900 与 1366×768 `scrollHeight == innerHeight`。5）**R1-05 吉祥物避让**：`MarbleMascot.vue` 每 450ms / 滚动 / 缩放 / 路由切换检查与可点击控件矩形相交则自动 `dodge` 隐藏让位（不抢点击），离开后恢复。6）**R1-06 移动标题**：标题改自适应高度 `textarea.title-input`（自动增高、最多两行、回车失焦），B3 `scrollWidth <= clientWidth` 且全称可读。7）**R1-07 深色播放器**：新增 `AudioPlayer.vue`（渐变播放键 + 可拖动进度条 + 时间）替换音乐台原生 `audio[controls]`。8）**R1-08 物理说明**：精简为 2–3 行用户语言，细节收进 `<details class="insp-more">了解更多</details>`。9）**R1-09 草稿缩略图**：新增 `DraftThumb.vue`（配色渐变 + 首句歌词字片 + 模板标签 + 按 id 稳定错落，marble 系带弹珠/轨道元素），替换首页/作品库统一音符占位。10）**R1-10 时长 chip**：`.dur-chips` 等宽 4 列网格，移动端不再孤行。11）**R1-12 模板卡**：主推模板占整行、标题单行省略、`推荐` 角标与标题同行不压字。12）**附加**：新作品默认模板改为 `marbleFrost`（球 160），从音乐台进入即生效容量守卫/输入拦截（功能走查 A5）；编排台 404/无权限改为友好兜底面板（「无法打开这个作品」+ 返回作品库/首页）。13）实测：`verify:all`（含浏览器段）全部通过，`verify:isolation` 44 项、`functional.mjs` 21 项全 PASS 且 console 错误 0、`verify:render` logs none；`docs/reviews/round-1.md` 追加修复与复验记录。
- v3.5 变更摘要：**小红书限流处置 + 合规版竖屏宣传片重制（无应用代码改动）**——小红书笔记 06:42 被判定「外部平台信息/搜索引导」限制推荐与搜索展示（正文 + 竖屏视频画面/字幕/口播含 `Music Reel`、`云柯驿站`、`music-reel.adep.top`、`搜…也能找到`、`GitHub`）。决定不申诉，重制 `~/.workbuddy/内容/P10-music-reel/music-reel-vt/`：`scene-0.tsx` 顶部改「纯代码渲染 · 音乐可视化」、`scene-1.tsx` 改「纯代码渲染 · 实录」、`scene-4.tsx` 尾屏重写为「音乐情绪卡片 MV / 换你的歌试试 / 评论区报歌名 / 挑一首，排成竖屏成片 + 纯代码渲染 / 开源 · MIT」、`voice.script.md` 改 shot-2/5 并 `wb voice say` 重新合成旁白与字幕（edge-tts）、BGM 延到 756 帧；成片 `视频/竖屏-抖音小红书-合规版.mp4`（1080×1920，25.2s，15.2MB，wb qa 756 帧一致、无黑场/闪烁/空白、-14 LUFS、真峰 -2 dBFS，仅安全区/渐变色带 warn；抽帧复核无站外名称/网址/搜索引导）；`发布文档.md` 小红书正文删去搜索引导并加异常记录与红线，`状态.md` 加阶段 12 与待人工项；待人工删旧笔记并用合规版重发。
- 适用范围：`music-reel` 项目 template `marbleFrost`，样板作品 `id_demo_frost`（30s、1080×1920）
- 素材来源：本会话第 1–12 轮需求沟通记录、第 13 轮（P0）审查决策与实测、第 14 轮（P1-1）容量扫描实测、第 15 轮（P1-2）实现与复扫实测、历次提交信息、`README.md` 与当前代码
- 用法：本文是「需求基线 + 实现地图」。后续改动的原则、约束、验收数字以本文为准；**优先级路线图与 P0/P1/P2 行动计划见 `docs/plan-marbleFrost.md`**；逐轮细节见文末变更记录
- v2.0 变更摘要：验收改为**分层口径**（布局硬性 + 物理容差）；新增支持范围（§2.5）与异常/降级路径（§2.6）；验收从临时 `/tmp` 脚本改为**可执行命令**（§6）；新增**容量守卫**（排不下就拦截，绝不静默丢字）；修正节拍表换歌失效与失败不重试；编辑器隐藏 marbleFrost 无效控件并只开放已验证档位
- v2.1 变更摘要：新增 `verify:sweep` 容量探测（§6.6）；**P1 目标范围回调**——原「相邻字 ≥0.25s」全网格不可行，改为「慢段 ≥0.5s、快段 ≥0.8s」，并记录 `fast` 样式小间隔穿模、小球穿模、兜底默认档不可行、守卫耗时四类待修项
- v2.2 变更摘要：**P1-2 落地回写**——重力去掉 clamp（`gEff = gravity × 0.8`，300–1400 真扩）；拨片按球径等比例缩放（H6 改比例约束）；布局与物理接触点对齐（默认档穿透 1.85px → 0px）；逐句 DFS 回溯 + 换侧探步 + 放宽档 + 确定性算力预算 + LRU 缓存（守卫 150 字冷启动 1–8ms，最坏排不下档位约 150ms）；`fast` 长句穿模与小球穿模修复（dense150 通过组合 0 → 139）；无节拍兜底默认档 36/36 合格；编辑器开放球 80–260 / 重力 300–1400；§6.6 换为去 clamp 后的全网格复扫结果

- v2.3 变更摘要：**P1-3 上传歌曲支持验收回写**——新增 `marbleLimits.js` 输入校验（曲长 30–180s、总字数 ≤150、单句 ≤20 字、按 `planRunTiming` 行内实际字距判定慢段 ≥0.5s/长句 ≥0.7s、快段长句 ≥0.8s）；编辑器拦截“不进入排布”并由引擎 `setMarbleBlocked` 跳过布局与物理，上传页增加范围说明与预估提示；`planRunTiming` 从 `computeRunNodes` 抽出供布局与校验共用；`verify:marble` 新增 P1-3 验收矩阵（慢歌/快歌/弱节拍/清唱/无歌词/单句 20 字/慢段密集/0.8s 快段/150 字满额）；新增 `verify:long`（180s/150 字实测：布局 4.8ms、物理全程 86.1ms、抽帧 6.57ms/帧、导出 192.1s ≤270s、JS 堆 9.9→21MB）

- v3.2 变更摘要：**全站界面重构「Aurora Glass」（用户反馈：界面太 demo、太粗糙、没特点没亮点，要求更高级、功能完整、操作丰富、界面精致 + 创意实用功能 + 可爱动画）**——只改前端界面与交互，**不触碰**任何渲染/物理/导出/节拍/念白逻辑与 `config` 字段（全部既有 `data-testid`/`title`/按钮文字依赖保持不变，`verify:*` 全部回归通过）。1）设计系统（`web/src/style.css` 全量重写 ~1140 行）：深空紫底 `#0a0814` + 固定极光柔光球/星点/颗粒背景；磨砂玻璃面板（blur + 细高光描边）；樱花粉→长春花蓝→天青渐变 `--grad: linear-gradient(120deg,#ff9bc8,#b79aff 50%,#8fd4ff)`；宋体衬线展示标题 + 系统 UI 字体；统一线性 SVG 图标替代 emoji；设计 token（`--bg/--accent/--accent-2/--accent-3/--mint/--gold/--danger/--font-display`）；`prefers-reduced-motion` 降级。2）新增组件：`Icon.vue`（40+ 线性图标）、`ToggleSwitch.vue`（果冻弹性开关）、`ConfirmDialog.vue`（Teleport 确认弹层，替代作品库原生 `confirm()`）、`MarbleMascot.vue`（弹珠吉祥物「小弹珠」：SVG 玻璃弹珠 + 瞳孔跟随鼠标 + 眨眼 + 悬浮，`mood` 支持 idle/excited/happy/dizzy，点击旋转并随机台词，气泡显示 `mascotState.text`，≤760px 隐藏）；`ui.js` 重写为可叠加堆叠 toast（`toast(msg, kind)`，同文案去重、最多 4 条、2.6s 自动退场，兼容旧单参调用）+ `mascotState/setMascotMood/mascotSay`；`ToastHost.vue`/`RangeField.vue` 重写（滑杆渐变填充轨道 + 双击恢复推荐值 `resetValue`）。3）`App.vue`：极光背景层、新品牌标（SVG 弹珠 logo + 渐变字）、胶囊导航（active 圆点）、`RouterView` 用 `<Transition name="page" mode="out-in">` 页面过渡（四个页面模板外层统一单一根 `.page-root`，消除 Vue Transition 多根节点告警）、页脚、ToastHost、MarbleMascot。4）首页 `Home.vue`：eyebrow 胶囊「全新模板 弹珠落片 · 霜玻风铃 已上线」+ 衬线大标题 + 上传/提示词双 CTA + 四项 meta + 纯 CSS 手机舞台（挂片摇曳 / 弹珠飞轨迹 / 玻璃 chip）+ 三特性条 + 最近作品。5）音乐台 `Composer.vue`：情绪/风格/时长预设 chip（`MOODS/STYLES/DURATIONS`）、演唱分段、歌词实时统计、拖拽/点击上传 dropzone（文件卡 + 波形动画 + 大小/时长）、歌曲就绪卡、侧栏「创作只需三步」+ 贴士；保留全部 API 流程与霜玻风铃支持范围提示。6）编排台 `Editor.vue`（726 → ~1180 行）：顶部工作条（返回、可编辑标题、保存状态、导出格式 + 导出进度百分比/进度条、`下载成片` 按钮）；歌词面板句/字数胶囊、当前播放句高亮 + eq 动画 + 自动滚动、点击时间芯片把该句起点设为当前进度、字数上限 150 变红；舞台调色盘辉光、沉浸预览（F 键/Esc/Esc 退出）、带节拍刻度的可拖动时间轴（`beatMarks`，快拍橙色）、状态胶囊（排片 / 节拍 / 念白开关）、快捷键（空格播放暂停、R 重播、F 沉浸、Esc 退出）；右侧检查器四标签「风格 / 画面 / 物理 / 声音」（模板 9 卡网格 + 推荐角标、配色 4 卡 +「换一换」随机配色、歌词显示 3 段；背景/粒子/卡片/文字；气泡球 + 弹珠物理 + 恢复推荐值；念白开关/音量/多音字纠正 + 节拍分析状态卡 +「重新分析」）；导出成功礼花 confetti（30 片）+ 吉祥物 happy 台词 + 成功 Toast（不弹遮挡模态层）；吉祥物与播放状态联动（播放 excited、暂停 idle、排不下 dizzy）。7）作品库 `Gallery.vue`：筛选分段（全部/已导出/草稿 + 数量）、标题搜索、悬停静音预播放、视频 `poster` 封面、下载文件名按 `.mp4/.webm` 自适应、删除改为 ConfirmDialog、空仓/无结果两套空状态、「新建作品」按钮。8）响应式（1200/1080/760px）与移动端修复（顶栏单行、吉祥物左下角避让右侧检查器）。9）实测：`vite build` ✓；`verify:all -- --no-browser` ✓；`verify:render` ✓（36/36 命中、2D 回退与 night 通过）；`verify:export` 31.1s ✓；`verify:export2` ✓（backwards=0 dups=0 injected=0）；Playwright 交互 QA（快捷键、沉浸预览进出、歌词卡点 toast、换一换、增删歌词、时间轴点击跳转、拖拽上传、删除确认弹层）通过；全站导出流程截图确认礼花/下载按钮/吉祥物气泡/成功 Toast，console errors/warnings 均为 none。
- v3.1 变更摘要：**导出成片随机穿插「终帧」错误帧修复 + 导出捕获/清理优化（用户反馈：成片会闪出几张错误帧）**——根因：`exporter.js` 的 `exportVideo()` 计时结束只清了 `setInterval`，`const raf = () => { tick(); requestAnimationFrame(raf) }` 无条件续订、没有结束标志；导出 A 结束后残留 rAF 链仍每帧执行 `t = Math.min(elapsed, total) = total` → `engine.render(total)` + `videoTrack.requestFrame()`，把共享画布持续重绘成终帧（弹珠停在最后一个字「柔」），并与编辑器预览循环/下一次导出的 tick 抢画布。结果：同页第二次及以后的导出（与格式无关，用户先导 WebM 正常、再导 MP4 中招）成片里随机穿插终帧副本（`id_demo_frost.mp4` 第 0/7/23/34… 帧与 `-cover.jpg` 逐像素一致；无头复现第 2 次导出 911 帧中 398 帧为终帧；最小复现条码帧号出现「当前帧号+108」= 上一轮循环继续递增绘制），导出后页面还会 60fps 空转。修复（`web/src/render/exporter.js`）：1）循环加 `done` 标志，raf 回调 `if (done) return` 且仅在未结束时续订，保留 `rafId`，`finally` 中 `clearInterval` + `cancelAnimationFrame` 彻底停机；2）`tick` 内异常 `reject`，清理段 `rec.state !== 'inactive'` 才 `stop()` 并等待，最后 `stream.getTracks().forEach(t => t.stop())` 释放画布捕获轨与混音目的轨；3）捕获策略优化：支持 `requestFrame` 的内核用 `captureStream(0)` 关闭自动捕获、由导出循环每帧显式 `requestFrame()`（消除双重推帧造成的重复帧与重复时间戳，ffmpeg `non monotonically increasing dts` 告警消失），不支持的内核回退 `captureStream(fps)`。新增 `scripts/verify/export-twice.mjs`（`verify:export2`，同页 WebM→MP4 连续导出 + ffmpeg 抽帧断言无终帧穿插、PTS 不回退）并接入 `verify:all`。实测：`verify:export2` 第 1 次 WebM 30.9s / 733 帧、第 2 次 MP4 31.1s / 724 帧，`backwards=0 dups=0 injected=0`、console errors none；`verify:all -- --no-browser` 全通过（含 `vite build` 1.20s）。
- v3.4 变更摘要：**前端 AI 配置弹窗 + 一键体验示例作品（用户新需求）**——1）全局约定落记忆：项目需要 AI 配置时必须支持前端配置，每个配置项旁带申请/获取跳转链接与帮助按钮（悬浮/点按显示教程）。2）后端：新增 `functions/_shared/aiConfig.ts`（校验/归一/优先级/中文错误翻译纯函数）；`functions/songs.ts` 的 `generate` 接收 `aiConfig` 覆盖站点 env、新增 `POST /api/songs/status`（带用户配置续查）与 `POST /api/songs/provider-test`（GET base 可达性/鉴权初判，不建任务不扣费），未配置提示改为面向用户的「点击配置 AI 服务或载入示例作品」（不再提环境变量）；`functions/_shared/util.ts` 新增 `externalFetch`（`ctx.cloud.fetch` 受限回退 `globalThis.fetch`）与 `withTimeout`；安全口径：用户自带 base 时整份配置以用户提交为准，绝不把站点 env 的 `MUSIC_API_KEY` 发往用户主机，Key 不落库/不写日志/不回显。3）前端：新增 `web/src/aiConfig.js`（`AI_FIELDS` 5 字段映射 `MUSIC_*` env、帮助文案、申请链接、localStorage 持久化、响应式状态）；新增 `web/src/components/AiConfigDialog.vue`（Teleport 弹窗：字段标题 + env 徽标 + 申请链接 + `?` 帮助悬浮/点按提示 + 密码显隐 + 测试连接 + 清空 + 保存 + 示例作品入口；移动端整行定位不溢出）；`App.vue` 顶栏加「AI 配置」按钮（未配置金点/已配置绿点，≤760px 只留图标）；`Composer.vue` AI 模式加服务状态条与配置入口，未配置点生成自动弹窗，轮询改 `api.songs.poll`；`Icon.vue` 增 `gear/help/external/key/eyeOff`。4）示例作品：新增 `web/src/demo.js`（`piano-slow-fast.m4a` 30s + 5 句 36 字 + `marbleFrost`/粉紫/球 160/重力 680/念白开，`openDemoProject()` 复用本机缓存或新建），首页主按钮「一键体验示例作品」、音乐台示例按钮、弹窗底部入口都直达编排台并显示「拨片 36 / 36 片已就位」。5）验证：新增 `verify:ai`（`scripts/verify/verify-ai-config.mjs` 41 项）与 `verify-ai-config-ui.mjs`（浏览器端到端 33 项，含本地 mock 音乐桥接走通「弹窗配置 → 测试连接 → 生成 → 轮询 → 编排台」、示例作品桌面/移动端、弹窗不溢出与帮助点按）；`verify:all -- --no-browser`、`verify:ai-ui` 全部通过；已发布线上（functions + frontend）并线上复验。
- v3.3 变更摘要：**宣传物料重制 + GitHub Social preview（`7b70e43` 之后）**——1）基于 v3.2 Aurora Glass 新 UI（`7b70e43` 界面重构、`ef9940e` 导出错误帧修复）重录素材：`hd-home-3`（12.6s，1920×1080 本地新首页含 Star 悬停与滚动）、`hd-editor-3`（22.6s，1920×1080 新编排台含四标签切换/配色切换/时间轴拖动）、`vt-stage-3`（29.7s，608×1080 仅 `.stage` 2× 放大，前约 4.5s 为页面加载）；`music-reel-hd`/`music-reel-vt` 的 `theme.ts` 改为 Aurora Glass 深空紫配色（PAPER `#0B0716`、VIOLET `#B9A2FF`、CORAL `#FF9EC7`、STAMP `#A9E4FF`），`components/ui.tsx` 背景渐变同步；场景引用更新为 `hd-home-3.mp4`（startFrom 60）、`hd-editor-3.mp4`（220/330）、`vt-stage-3.mp4`（150/160/180/320）。2）重渲两版成片：`视频/横屏-B站.mp4`（1920×1080，41.7s，33.7MB）、`视频/竖屏-抖音小红书.mp4`（1080×1920，24.4s，15.0MB），wb qa 无黑场/闪烁/空白、真峰值 -2dBFS、综合响度 -14 LUFS（仅安全区/渐变色带 warn）。3）重制 `封面/封面-横-1920x1080.png`、`封面-竖-1080x1920.png`、`拼图/拼图-横/竖屏.png`（3×3 分镜）。4）GitHub Social preview 经 Edge 上传 1280×640（底图 `docs/screenshots/editor-marbleFrost-hit.png` + 标题/卖点/双链接），图存 `docs/social-preview.png`；验收 `curl github.com/adep-top/music-reel | grep og:image` → `https://repository-images.githubusercontent.com/1504771214/f0975425-dc40-4fa1-8cd6-b6c258d875dd`。四平台发布仍待用户当次授权。
- v3.0 变更摘要：**开源门面 + 线上发布收尾（`b9328e1` 及后续文档/证据提交）**——1）T1 生产念白链路收口：`bun --bun adep publish --only functions`（tts 新建、videos 更新）+ `--only frontend`；线上踩坑「平台运行时 `process.env.FUNCTIONS_FETCH_ALLOWLIST` 未注入且 `ctx.cloud.fetch` 抛 `该主机不在沙箱网络白名单内（FN_FETCH_FORBIDDEN）`」→ `functions/tts.ts` 的 `fetchAudio` 在 `cloud.fetch` 抛错时回退 `globalThis.fetch`，失败返回带 `diag[]`；线上实测 `/api/tts?ch=窗` → `{ok:true,ch:"窗",mime:"audio/mpeg",source:"baidu",cached:true}`（新字「梗」`cached:false`），`/healthz` 200、`/api/songs` `{ok:true,songs:[]}`、首页 hash `index-CEWcGLYH.js` / `index-B3fWUXe3.css`。2）T3 真实节拍样本：`samples/rhythm/` 从 GitHub `mdn/webaudio-examples`（CC0-1.0）下载 7 首（`samples/rhythm/SOURCES.md` 记录原路径/时长/许可/下载命令；音频不入库），`verify:rhythm --strict` 连内置 2 首共 9 首硬门槛 9/9 通过（5 PASS + 4 WARN，见 §6.4c），新增观察 T10：300+ 拍快歌时序 max 84–95ms。3）截图与预览：`docs/screenshots/` 6 张 1440×900@2x（home/composer/gallery/editor 命中/editor 后段/star-hover），`preview.webp` 重制为 640×1136 动画（60 帧，1.80MB）；README 增徽章/封面/截图表/一键导入。4）开源：新建 `web/src/components/RepoStar.vue`（GitHub mark + 开源 + 星数，`api.github.com` + localStorage 6h 缓存 `musicreel.repo.stars.v1`，失败静默隐藏，0 星文案「还没有人点 Star，欢迎你来做第一个。」，悬停 tip，≤560px 只留图标），`App.vue` 顶栏 `.topbar-right` 与页脚挂载，已发布线上并实测悬停；仓库脱敏（`100.64.0.2` → `music-bridge.example.com`）；`gh repo create adep-top/music-reel --public`，homepage https://music-reel.adep.top，topics adep/vue3/canvas/web-audio/planck-js/threejs/music-visualization/creative-coding/yinyue-shipin；GitHub HTTPS 直连不稳定改用 SSH 443 deploy key（remote `github` = `git@github-music-reel:adep-top/music-reel.git`，`origin` 仍为 Gitea），Release v0.1.0。5）宣传物料（`.workbuddy/内容/P10-music-reel/`，纯代码录屏 + wb 渲染，无文生视频）：横屏 41.7s（`视频/横屏-B站.mp4`，5 镜口播+字幕+BGM，wb qa 无黑场/闪烁/空白、-14 LUFS）、竖屏 24.4s（`视频/竖屏-抖音小红书.mp4`）、封面横 1920×1080 / 竖 1080×1920、横竖 3×3 拼图、`选题卡/状态/发布基线/发布文档.md`；四平台发布与 GitHub Social preview 待用户授权（O5）。
- v2.9 变更摘要：**后续 TODO T1–T7/T9 落地（清单见 `docs/TODO.md`）**——1）T1 生产念白链路：平台 dev/prod env 写入 `FUNCTIONS_FETCH_ALLOWLIST=music-bridge.example.com,fanyi.baidu.com,dict.youdao.com`（`.env` / `.env.example` 同步）；本地 `adep serve` `/api/tts?ch=窗` 实测 `ok:true`。2）T2 云函数 `functions/tts.ts` 改用 `ctx.cloud.kv` 按字缓存（`tts:v1:<字>`，TTL 30 天，命中返回 `cached:true` 不回源；KV 异常不影响出音），并修复 `cloud.fetch` 响应头在平台真实运行时是普通对象（不是 `Headers`）导致永远取不到音频的问题，百度源补 `Referer: https://fanyi.baidu.com/`；新增 `verify:tts` 13 项；本地 `adep serve` 首次 `source:baidu,cached:false`、第二次 `cached:true`。3）T3 新增 `verify:rhythm`（`scripts/verify/rhythm-samples.mjs`）：对 `samples/rhythm/` + 内置真实音频跑 `analyzeRhythm` + 布局/物理，内置 2 首实测（demo 113 拍/109 快/220ms、22/22 命中 max 77.5ms；piano-slow-fast 52 拍/19 快/790ms、22/22、max 71.7ms，穿透 0/0.1px），样本目录只留 README 不入库，真实样本待补至 ≥6 首。4）T4/T7 念白偏好 `config.voice = { enabled, gain, overrides }`：`parseVoiceOverrides`（`原字=同音字`，空格/逗号/分号分隔）、`ttsCharFor`、`normalizeVoicePrefs`（缺省开启/0.8/无纠正，gain 夹 0–1.5）；编辑器「单字念白」控件组（开关、念白音量 0–1.2、多音字纠正输入），预览与导出离线混音共用；`verify:voice` 11 项；浏览器实测输入「夜=叶」触发 `/api/tts?ch=叶`。5）T5 `verify:long` 支持 `--audio=<url>`：用 ffmpeg 由 `piano-slow-fast.m4a` 循环生成 180s AAC m4a（`public/assets/audio/long-180s.m4a`，gitignore 不入库），headless Chrome 实测解码 179.88s / 48kHz / 2ch / 2.86MB / 310.7ms、JS 堆 21.9→21.9MB，导出 208.1s（≤270s）78.5MB、抽帧均值 11.08ms/帧、无控制台报错。6）T6 MP4 导出：`exporter.exportFormats()` 检测 `MediaRecorder.isTypeSupported('video/mp4;codecs=avc1…,mp4a…')`，编辑器导出格式下拉（WEBM/MP4，不支持则置灰），`exportVideo({ format })`、`onExport` 按 blob 类型定 `reel.mp4`/`reel.webm`，`videos.ts` 成片存储路径按 MIME 用 `.mp4`/`.webm`；Chrome 实测导出 32.1s、19.6MB、`video/mp4;codecs=avc1.42e01e,mp4a.40.2`、文件头 `ftypisom`、无报错。7）T9 `verify:all`（tts/voice/marble/rhythm/build，dev server 在线再跑 render/export；`--no-browser` 供 CI）与 `.github/workflows/verify.yml`；新增 `docs/TODO.md`（T1–T9 清单）并被路线图 §4 引用。全量 `verify:all` 通过（export 31.1s、errors none）。
- v2.8 变更摘要：**P1-4 多频段节拍分析完成**——`analyzeRhythm` 保留原全频带包络拾取（legacy，保证 demo/钢琴/综合编曲既有节拍表与排布基线不漂移：demo 实测 52 拍、fast 19、beatPeriod 790ms 与 fixture 完全一致），新增低/中/高三频段 biquad 滤波（低频 35–180Hz 底鼓、中频 500–2200Hz 钢琴/人声基频、高频 2.2–8kHz 起音瞬态），各轨算相对前 look 帧最低点的 dB 跃升并加权融合（`score = 0.75·low + 0.55·mid + 0.45·high`），仅在既有拍稀疏区（相邻拍间隔 >650ms）补入 `score ≥ 3.0dB` 的局部峰且与既有拍保持 ≥130ms，不搅动密集段；新增 `scripts/verify/fixtures/rhythm-fixtures.mjs` 6 条确定性合成夹具（慢快慢钢琴 21 拍含快段、人声清唱 10 拍、鼓点+钢琴 13 拍、纯低鼓 8 拍、稳态低频铺底+高频起音 5 拍〔legacy 单独 0 拍，多频段补回〕、平稳氛围曲 0 拍走均分兜底）；`verify:marble` 新增第十段 8 项（含确定性、递增、beatPeriod 范围）。新增根目录 `AGENTS.md` 协作规则（含「所有需求更改/新增必须同步回写相关文档」强制条款）。demo 实时分析后 36/36 命中、max 21.7ms、轨道 2 个，与旧基线一致。
- v2.7 变更摘要：**P1-8 单字念白 + 拨片旁文字（用户新需求，参考视频）**——原视频音轨为逐字人声朗读，画面中每个拨片旁边浮一个白色衬线歌词字（非刻在片面）。1）新增 `functions/tts.ts`（GET `/api/tts?ch=字`，云函数代理百度 `fanyi.baidu.com/gettts` 为主、有道 `dictvoice` 兜底，返回 `{ok,ch,mime,b64}`）与 `web/src/render/voice.js`（`firstChar` / `fetchVoiceBytes` 按字缓存 / `preloadVoices` / `decodeVoice` / `scheduleVoice` / `playVoice`）；本地 `vite.config.js` 增加 `/baidutts`、`/dictvoice` 同源代理（云函数出网白名单未放行时兜底，百度代理改写 Referer），云函数失败返回 200 `{ok:false}` 避免控制台报错。2）`marblePhysics._onHit` 的 runStyle 命中事件新增 `text: node.text`；`Editor.vue` 载入/改词即 `preloadVoices`，`playHitSounds` 在每次命中同时播 `playChime` 与 `playVoice(h.text)`；`exporter.js` 的 `renderMixedTrack` 预取并解码全曲去重后的歌词字，在 `h.tMs` 同一时刻把单字念白（gain 0.8）与叮当声混入离线音轨。3）`engine._drawFrostChars` 改为拨片旁边白色衬线标签（`fs = clamp(max(text.size·0.8, ch·0.9), 26, 46)`，沿拨片局部 −y 外缘偏移 `ch/2 + fs·0.74`，保持正立仅微随倾角 `tilt·0.18`，暗色描边+投影，命中后轻微上弹放大并加配色柔光），WebGL 与 2D 回退共用；`verify:marble` 新增第九段 3 项（命中事件携带对应字、取字规则/同字复用、节点文字未改）；32 个 demo 不同字全部可拉取解码（7.5–10KB，~0.43s）、离线混音峰值 0.157、`verify:export` 通过（31.6s）、`verify:render`/`verify:long`/`vite build` 通过。
- v2.6 变更摘要：**P1-5 收尾（验证补强，无渲染行为改动）**——`verify:render` 自动追加「2D 回退（`_glassFailed` 强制禁用 WebGL）+ night 配色」抽帧与亮度方差检查（`run_2d-rest/hit/late.png`、`run_night-gl-hit.png`，方差 41.9/42.6/43.5 通过，空帧或误走 WebGL 直接退出码 1）；复核 `night` 暗夜配色（未撞淡玉底+墨青字、亮态彩色玻璃+白字）可读；复核 `scatter` 句当前实际横向跨度 88–851px（5 字跨左右两侧，不再落中路）。
- v2.5 变更摘要：**P1-7 固定轨道支架 + 烟雾尾迹 + 拨片碰撞火花（用户新需求，演示视频）**——1）墙面新增**固定金属轨道支架** `nodes[i].rail`（浅蓝斜纹微弧胶囊 50×9，深色钢托边，底托+螺丝固定、无弹簧/无位移/无回弹）：球在飞行中先撞轨道支架、再由轨道折向下一片拨片，轨道在物理世界是静态 OBB（`sim.rails`），命中记入 `sim.railHits`；2）球飞行时记录轨迹采样 `sim.trail`（每 4 个物理步 ≈16.7ms 一点，上限 700 点），渲染层 `_drawFrostSmokeTrail` 沿轨迹画淡青蓝柔烟（约 0.95s 淡出）；3）命中拨片瞬间 `marbleFx.spawnSparkBurst` 从拨片背缘迸发 18 颗紫粉发光粒子（少量青蓝点缀），`sparkPoint` 解析下落（重力 620px/s²）、闪烁并在 0.6–1.45s 寿命结束前淡出；WebGL 与 2D 回退同步绘制；`verify:marble` 新增第八段 16 项校验。
- v2.4 变更摘要：**P1-6 拨片弹簧击退回弹 + F 形金属架（用户新需求）**——修订 H5：拨片不再用单根螺纹钢筋，改为墙上「F 形金属架」（竖脊底端入墙带法兰、上/中两道横臂外套螺旋弹簧、横臂末端内六角螺丝锁进拨片正面）；被弹珠撞到后沿背面法线击退（欠阻尼弹簧解析响应 `frostRecoilOffset`：峰值 7.5px×片高/28、封顶 8.5px < 净空 10px、63ms 达峰、反向过冲 −3.0px、1400ms 内复位），只作用于渲染姿态（`state().paddles[].recoil`、`ballRecoil`），物理静态 OBB / 弹道 / 穿透 / 时序口径不变；弹珠停在拨片上（runWait/runRest）时随片位移；WebGL 与 2D 回退同步实现；`verify:marble` 新增第七段 13 项校验

---

## 1. 项目与模板概述

`music-reel` 是音乐情绪卡片 MV 生成器（Vue 3 + Vite 前端；ADEP 云函数 + 项目库 + 存储）。渲染全部在浏览器内完成：

- 2D 主画布：背景、氛围、刻字、光晕、粒子
- WebGL 层（Three.js）：真折射玻璃拨片与弹珠、阴影
- 物理：planck.js 刚体模拟（240Hz 子步推进），渲染与物理共用同一份节点布局

`marbleFrost`「弹珠落片 · 霜玻风铃」是其中的主打模板：**一颗肥皂泡弹珠在霜玻璃窗墙上按歌词一字一拍地撞响钢琴拨片**，被撞的拨片点亮成彩色并常亮，拨片旁边浮出白色歌词字，每次命中同时念出该字并响起瓷片叮当声，枫叶雨飘过。

---

## 2. 总体需求

### 2.1 硬约束（任何改动都不能破坏）

| 编号 | 约束 |
| --- | --- |
| H1 | **全部代码渲染**：Canvas / Three.js / 命令行剪辑；**严禁调用文生视频模型**生成视频（只能用文生图生成静态素材，如霜玻璃底图） |
| H2 | **正中撞点**：球每一次都撞在拨片「正面长边正中间」——球心沿拨片法线外推到 `ch/2 + R + 1`（`topBall`） |
| H3a | **布局零重叠（硬性）**：拨片之间至少留 10px 净空；`validPlacement` 与物理起止接触点对齐——起点 `topBall(prev, R, 0.5)`、落点 `topBall(node, R, −2)`（2px 嵌入保证触发接触）；阈值：两端点到其它片 ≥ R+6、轨迹弦线/弧线距其它片 ≥ R+5、本片不挡上一段弧线 ≥ R+8、头尾两片沿真实弹道距自身片 ≥ R+0.4（出发）/ ≥ R−2.6（落点，与 2px 嵌入一致）；外接圆/包围盒快筛与弧线早停只改变计算量，不改变判定结果 |
| H3b | **物理穿透容差**：240Hz 每个子步计算「球心到各拨片 OBB 距离 − R」的穿透深度，**单步最大 ≤2px，且 >2px 的子步帧数必须为 0**；贴面停靠（如长停顿在片上等待）允许连续多帧 ≤2px（默认实测最大 1.85px、连续 46 帧 ≈0.19s）。不再使用「任何时刻不重叠」这种不可判定的表述 |
| H4 | **一字一片、片片必被撞、绝不静默丢字**：每个歌词字对应一片拨片，场景中出现的每片拨片都会真实碰撞；不允许放「不参与碰撞的装饰拨片」。**任何配置/歌词下节点数 < 字数时，编辑器守卫必须拦截预览与导出并明确提示**（遮挡舞台 + 暂停播放 + 禁用导出 + 顶部横幅 + 「恢复推荐值」），不得输出缺字成片 |
| H5 | **拨片静止基准 + 受击弹簧击退回弹（P1-6 修订）**：每片拨片由墙上 **F 形金属架**固定（竖脊底端插入墙面并带法兰；上/中两道横臂外套螺旋弹簧；横臂末端以内六角螺丝锁进拨片正面）。静止时拨片不摆动、不旋转；被弹珠命中瞬间沿**背面法线**（局部 +y）被击退一下，再由弹簧回弹复位（欠阻尼解析响应：样板片高峰值 7.5px、随片高比例缩放并封顶 8.5px < 布局最小净空 10px，命中后约 63ms 达峰，反向过冲约 −3.0px，1400ms 内归零）。击退只作用于**渲染姿态**（`state().paddles[].recoil`；`state().bx/by` 与物理 OBB 保持静态），由真实命中时刻 `hitAtMs` 驱动、确定性可复现，因此弹道解算、穿透 ≤2px 与时序门槛口径不变；弹珠停在拨片上（runWait/runRest）时渲染层 `ballRecoil` 让球随片一起位移。弹珠弹性、回摆速度、回摆阻尼、摆动幅度等刚体摆动参数仍不适用于 marbleFrost，编辑器继续隐藏 |
| H8 | **单字念白（P1-8 + T4/T7）**：每次弹珠命中拨片时，在击中时刻同步播放该拨片对应歌词字的人声朗读（「弹一下、念一个字」），预览实时播放与导出成片音轨一致；念白为附加层，不改变命中时序、不替代瓷片叮当声。发音按字缓存（同字复用；云函数 KV 再缓存），支持 `config.voice` 开关/音量与多音字纠正（`原字=同音字`），发音源不可用时静默降级为仅叮当声，不阻断预览/导出 | 命中事件带 `text`（`marblePhysics._onHit`）；`voice.js` 拉 `/api/tts?ch=`（云函数代理百度/有道，KV 按字缓存）→失败回退 `/baidutts`、`/dictvoice` 同源代理；`ttsCharFor/normalizeVoicePrefs` 统一纠正与音量；`Editor.playHitSounds` 调 `playVoice`；`exporter.renderMixedTrack` 用 `scheduleVoice` 在 `h.tMs` 与 `scheduleChime` 同时刻混音，关闭念白时不混念白 |
| H7 | **固定轨道支架（P1-7）**：墙面可放**固定金属轨道支架**（浅蓝斜纹微弧胶囊，深色钢托边，两端螺丝锁死，无弹簧、不位移、不回弹），只用于改变弹珠轨迹、不承载歌词字；球若经轨道，必须先撞轨道支架、再由轨道折向目标拨片；轨道不改变拨片坐标/节点数/字数，也不削弱 H2/H3a/H3b/时序门槛（`verify:marble` 全档回归 + `verify:long` 不退化） | 布局 `marbleRun.attachRunRails` 仅在满足净空/弧线/末段正面入射（`−v_land·n_node ≥ 0.6`）的段放置，demo 实测 2 个（node 14/35）；物理 `sim.rails` 静态 OBB、`sim.railHits` 记录命中；轨道网格/反射法线允许顶棚式 ±π 倾角 |
| H6 | **比例规格（P1-2）**：球 160（R=49.6）时拨片为 66×28（与 P0 完全一致），其它档位按 `cw = max(16, round(66·R/49.6))`、`ch = max(8, round(cw·28/66))` 等比例缩放（球 80→33×14、球 260→107×45）；`cw/2 = 0.665R < R`，**球恒包住片长**，「球从两侧包过去只压长边正中」的前提对所有档位恒成立；圆角 `min(card.radius, 9·ch/28)`、立体厚度 `17·ch/28`、倒角 `3.5·ch/28`、刻字字号 `×ch/28`、F 形金属架/横臂/弹簧/螺丝/入墙法兰尺寸 `·ch/28` 同步缩放 |
| H9 | **线上大文件分片（R3-01/R3-02）**：线上云函数单次请求/响应须 ≤3MB（平台 8MB RPC 帧上限 + 128MB 内存）；>3MB 的歌曲上传与成片导出必须走分片接口（单片 ≤4MB 存 `.partN` 对象 + `parts_json`/`result_parts_json` 清单 `{mime, urls}`），旧单文件记录保持兼容（无 parts 时直链播放/下载）；读取大对象字节必须走 `/api/audio` 128KB Range 代理（不得 `storage.get` 整对象）。验收须在**线上**真实导出（~14MB）与上传 ≥8MB 音频并完成节拍分析 + 导出 + 下载校验 |
| H10 | **体验与错误文案（v3.9 / R4-01~R4-06）**：用户可见错误提示必须经 `friendlyError()` 转为中文（底层英文 `Failed to fetch` / `Load failed` / `HTTP 5xx` 一律不直接弹给用户；带中文的业务 message 原样保留；技术原文只进 `console.warn`）；作品库打开不得预取分片成片（仅悬停/播放/下载时组装，悬停显示「正在加载成片…」）；导出按钮须显示阶段（`渲染中 x%` → `上传成片 i/n`）；分片上传并发 3 路 + 失败重试；分片下载显示百分比进度。验收：`verify:ux` 42 项 + `functional.mjs` E1–E5 + `prod-e2e` 记录导出阶段且作品库打开 `/api/audio` 请求数为 0 |

### 2.2 视觉与交互需求

| 编号 | 需求 | 实现要点 |
| --- | --- | --- |
| V1 | 拨片是**玻璃质感、晶莹剔透**的钢琴片 | MeshPhysicalMaterial：transmission 0.86、thickness 22、roughness 0.05、attenuationDistance 22、clearcoat 1、envMapIntensity 1.55、dispersion 1.1、iridescence 0.3 |
| V2 | **每片拨片颜色都不一样** | `_frostRunColors`：主题主色取色相，按黄金角 137.5° 步进，饱和度 62–80%、明度 70–78% 微差；按拨片数生成（至少 48 个候选），36 片 = 36 色 |
| V3 | **没撞时是不发光的玻璃，像玉片/瓷器** | 暗态：淡玉色 `#dcebe4` 掺 45% 本色、transmission 0.80、roughness 0.16、bumpScale 0.9、thickness 18、attenuationDistance 60、emissive 0；旁字为白色衬线字（带暗色描边/投影，见 V7） |
| V4 | **被撞之后发光**（点亮成自己的颜色并常亮） | 亮态 150ms 内过渡：`lighten(hex,0.30)` + 自发光 `lighten(hex,0.12)`、transmission 0.9、roughness 0.04、bumpScale 0.35、thickness 24、attenuationDistance 22、iridescence 0.37、`emissiveIntensity 0.62 + 0.85·flash`；命中瞬间尺寸脉冲 1+0.055·flash + 背景柔光晕 `_drawFrostLitGlow` + 玻璃裂纹 `_drawGlassHitFx`；同时拨片被击退→弹簧回弹（见 H5 / V6；`state().paddles[i].recoil` 经 `_marbleVisualState` 叠加到渲染坐标，拨片字/螺丝/光环同步跟随） |
| V5 | **立体感 + 真实投影** | 透视相机（焦距 1500px 反算 fov）三层：墙 z=0、拨片 z=46、弹珠 z=120；`k=(D−z)/D` 透视补偿使投影与 2D 物理平面逐像素对齐；左上斜射主光 + VSM 软阴影投在墙面 ShadowMaterial 接收层 |
| V6 | 每片拨片由墙上 **F 形金属架**固定：竖脊底端插入墙面，上/中两道横臂带螺旋弹簧，横臂末端螺丝接口锁进拨片（P1-6 替换旧单根钢筋） | WebGL（`marbleGlass.syncNodes`）：深枪灰钢架 `spineX = -(cw/2 + 16·pk)`，竖脊从 `-ch/2 - 4·pk` 到 `ch/2 + 34·pk`，底端弯折沿 −z 穿入墙面（带贴墙法兰 `collar`）；两道横臂位于 `y = -0.32·ch / +0.22·ch`，末端伸到 `x = +0.18·cw`；每道横臂外段套 4.5 圈螺旋弹簧（`springX0 = spineX + 4·pk`，长 15·pk，半径 6·pk），随击退位移压缩（长度 −36%）/回弹；拨片正面两颗内六角螺丝（深色垫圈 r=5.2·pk + 亮钢螺丝头 r=4·pk + 内六角孔 r=1.9·pk）锁进横臂末端。全部五金按 `pk = ch/28` 缩放，F 架固定在墙上不随拨片位移（独立 `bracketGroups`），每片插深 ±4.5px 确定性微差（`zj`）保留。2D 回退（`_drawMarbleRun2D`）同几何比例画竖脊/法兰/横臂/螺旋弹簧/螺丝垫圈。旧钢筋/筋环/垫圈在霜玻风铃模式移除（普通玻璃弹珠模板保留原吊杆/黑珠） |
| V7 | 字显示在**拨片旁边**（P1-8 修订，参考原视频：白色衬线字浮在拨片上方/侧边，片面不刻字） | `_drawFrostChars`：字号 `fs = max(26, min(46, max(text.size·0.8, ch·0.9)))`；沿拨片局部 −y 方向（世界向量 `(sin tilt, −cos tilt)`）偏移 `gap = ch/2 + fs·0.74`，保持正立只微随倾角 `tilt·0.18`；未撞 `#f4f8ff` 白字 + 暗色描边 `rgba(10,16,30,0.62)` 与投影；命中后随 `flash` 轻微上弹 4px、放大 1.16 倍并加配色柔光（`text.color` 只影响亮态字色）；WebGL 与 2D 回退共用 |
| V9 | **P1-7 轨道支架 / 烟雾尾迹 / 拨片背面火花** | 轨道：`_drawFrostRails` 按 `rail.geom` 画浅蓝胶囊 + 蓝白斜条纹 + 深色钢托边 + 两端铆钉，静态无动画；烟雾：`_drawFrostSmokeTrail` 取 `sim.trail` 中 age ≤ 950ms 的采样，`screen` 合成青蓝径向渐变烟团（半径 R·0.55→1.6 随 age 增大、alpha 平方衰减）+ 少量星屑亮点；火花：`_drawFrostSparks` 对 age ≤ 1450ms 的命中调 `spawnSparkBurst` / `sparkPoint`，`lighter` 合成短拖尾 + 紫粉/青蓝光晕 + 白芯，随重力 620px/s² 下落并在落地前淡出；WebGL 路径轨道/烟雾在 `_drawFrostRacks` 之后（玻璃渲染前），火花在 `_drawGlassHitFx` 之后；2D 回退同位置绘制 |
| V8 | 场景氛围：霜玻璃窗墙、枫叶雨、气泡 | 写实底图 `public/assets/bg/frost-glass.jpg`；`_drawFrostWall`、`_drawFrostRacks`（墙面暗弧纹）、`_drawFrostLeaves`（7 列×5 片五裂橙枫叶）、`_drawFrostBubbles`（12 个上升小气泡）、`_drawFrostBallRing`（泡泡弹珠彩虹膜环 + 高光） |
| V10 | **全站界面「Aurora Glass」设计系统（v3.2，应用壳层，不影响成片画面）** | 深空紫底 + 极光柔光球/星点背景、磨砂玻璃面板、樱花粉→长春花蓝→天青渐变主色、宋体衬线展示标题、线性 SVG 图标集、胶囊导航、页面过渡；编排台四标签检查器（风格/画面/物理/声音）、节拍刻度可拖动时间轴、歌词当前句高亮与卡点、沉浸预览与快捷键（空格/R/F/Esc）、配色「换一换」、导出礼花与「下载成片」；弹珠吉祥物「小弹珠」（瞳孔跟随鼠标、眨眼、mood/台词，≤760px 隐藏）；响应式 1200/1080/760px 与 `prefers-reduced-motion` 降级。详细清单见文首 v3.2 变更摘要 |

### 2.3 排布与节奏需求（「乱中有序」）

| 编号 | 需求 | 实现要点 |
| --- | --- | --- |
| P1 | 下楼梯的坡**不能太规矩**，要「看起来很乱，但乱中有序，能保证节奏对上」 | 落差不再量化成固定档位；逐片计算「理想落差 / 理想倾角 / 理想拍距」再按比例回退（落差 ×0.92→0.08、倾角理想→×0.62→0→反向）；叠加逐片微抖动（横 ±6px、纵 ±8px、拍距权重 0.78–1.22） |
| P2 | 楼梯不一定直线，**可以有弧度下坡，也可以直的** | `stairR/stairL`：首级陡、坡度随 `bend=(rB−0.5)·1.3` 由陡到缓或由缓到陡，整体走弧线 |
| P3 | **样式多样**，不能只有左右重复 | 每句按 `patterns = ['stairR','row','scatter','stairL']` 轮换（快句固定 `fast`）：弧形长阶梯 / 波浪横排（正弦波谷，纵向 11–45px 起伏）/ 左右两侧随机落点的大之字折返 / 快段窄阶梯（横向 75–101px、纵向 29–50px）；逐句 DFS 回溯（样式候选队列 + `free`，预算 120 节点）+ 句内 `placeLine` 换侧探步 + 12 档横向放宽 + 全量逐片兜底 |
| P4 | **不会每片间距一模一样、角度一模一样** | 同上；间距由逐片权重 `rawW = 0.78+0.44·prand(...)` 决定，倾角幅值逐片不同（k=0 为 0.5+0.45·r，k≥1 为 0.36+0.88·r） |
| P5 | 每句要有足够行程（长阶梯一直走到边） | 句首「探步」：优先顺上一片出射方向探出 148–170px；若该侧横向行程不足 360px（上一句收在中路）则改探另一侧（P1-2 起首选失败还会探另一侧）；探步片（k=0）与第二片（k=1）两步前瞻，都通过才接受；首选 4 次试摆失败则由 12 档放宽横向位置（fx 978→104）重试 |
| P6 | 节奏必须对得上 | `analyzeRhythm` 从音频提取击键 onset（P1-4：全频带 legacy + 低/中/高三频段融合稀疏补漏，见 §6.4b）；时刻吸附节拍；**快段合并**：间隔 <380ms 的连续快拍两两并成 ~0.45–0.5s 一拍（demo 原始 52 拍 → 合并后 43 拍 → 36 字）；长停顿（gap>0.92s）球先停在片上，到下一拍前 ~0.9s 才起跳 |
| P7 | 弹道轻快、不要重力感太重 | run 模式有效重力 `gEff = gravity × 0.8`（P1-2 去掉 clamp；demo 680→544，范围 240–1120）；每片落差受 `maxDyOf(c)` 与 `dropCapOf(c)` 双顶约束（`dropCapOf = max(0.5, min(0.44x−4, 0.48x−3))`, `x = gEff·min(dt,0.9)²`，保证弹射初速向上、不从源片正面穿下）；慢段一字一拍轻弹，快段连续之字弹落 |
| P8 | 杆件/排布看起来像**人工插到墙上的样子** | 间距、角度、插深（zj ±4.5px）三者都逐片不同，且所有随机都由 `prand` 确定性生成（同输入永远同一布局） |

### 2.4 样板作品 `id_demo_frost` 基线配置

- 30s、1080×1920；`template: 'marbleFrost'`、`palette: 'pink'`（`cardColors[0] = #f7c6dd`）
- `ball.size = 160` → `R = 160/2 × 0.62 = 49.6`；`physics = { gravity: 680, restitution: 0.56, springHz: 1.5, springZeta: 0.1 }`
- `text = { size: 44, color: '#ffffff', stroke: true, scatter: true }`；`card.radius = 22`（拨片圆角取 `min(radius, 9·ch/28)`，样板档 `ch=28` 即 `min(radius, 9)`）
- 歌词 5 句 36 字：月光落在旧窗台@400（7）· 风把思念轻轻吹来@6000（8）· 夜色慢慢白@13200（5）· 雨滴敲醒沉睡的街@17600（8，快段）· 月光还是那么温柔@22800（8）
- 真实节拍表 `rhythm`：52 beats，fast 19 个（fixture 见 `scripts/verify/fixtures/demo-rhythm.json`）；合并后 43 拍
- 实测五句样式：`stairR` → `row` → `scatter` → `fast` → `stairL`

### 2.5 支持范围与验收档位（P1-2）

| 档位 | 范围 | 承诺 |
| --- | --- | --- |
| **默认档（硬门槛，CI）** | 样板 demo：30s / 36 字 / 球 160 / 重力 680 / 真实节拍 / pink | 通过 §6 全部门槛：零丢字、100% 命中、净空 ≥10px、穿透 ≤2px、时序 p100 ≤40ms & p95 ≤33ms、五句样式符合基线；由 `bun run verify:marble` 判定 |
| **P0 回归档位** | 球 150–160、重力 680–720 的 7 组已验证组合（§6.2） | 默认档全部门槛（继续保留为回归） |
| **编辑器开放范围（P1-2）** | **球 80–260（步进 5）× 重力 300–1400（步进 20）** 全范围可调；代表组合见 §6.2b，全网格通过图见 §6.6 | 能排下且物理/时序达标的组合正常输出；**排不下或物理/时序不达标时由容量守卫拦截（节点数 < 字数 → 遮罩 + 禁用导出 + 恢复推荐值），不静默出片**。推荐默认档为球 160 / 重力 680 |
| **已知不支持组合（布局守卫拦截，不承诺）** | 见 §6.6：demo 下球 200、球 220–260、球的 210（除 1400）等；球 160 重力 300–540 / 球 190+ 多数中低重力 | 不得静默出片；`verify:marble` 的「超范围档位」段校验「拦截或全门槛合格」 |
| **上传歌曲范围（P1-3 已验收，2026-12-21）** | 曲长 **30–180s**、歌词总字数 **≤150 字**、单句 **≤20 字**；无歌词允许（只显示背景与粒子）；节奏按 `planRunTiming` 的**行内实际字距**判定：慢段相邻 ≥0.5s 且慢段长句（≥10 字）≥0.7s；快段长句（≥10 字）≥0.8s、快段短句（6–9 字）≥0.45s；短句 ≤5 字不套用长句阈值（样板 demo 快句 8 字 @0.48s 在支持域内） | `validateMarbleInput` 在编辑器拦截超范围输入，**不进入排布**（引擎 `setMarbleBlocked` 返回 0 节点、不跑物理），横幅逐条说明原因、禁用预览与导出；支持域内通过校验后仍由容量守卫按实际球径/重力再试算；`verify:marble` 第六段验收矩阵：慢歌/150 字满额、弱节拍纯钢琴、人声清唱、无歌词、单句 20 字、0.8s 快段通过扩展档全部门槛，快歌 0.4s 与慢段密集段（20 字占 12s）被明确归类不支持并给原因 |
| **明确不支持（输入校验拦截，不承诺）** | 曲长 <30s 或 >180s、总字数 >150、单句 >20 字；快段长句（≥10 字）字间隔 <0.8s（如 180s/150 字/0.4s 快歌、快段 20 字 @0.6s）；慢段相邻 <0.5s；慢段长句（≥10 字）行内实际字距 <0.7s（如单句 20 字只占 12s、句间无空档） | 输入校验直接拦截并解释原因，不上屏；阈值按实测边界保守取值（取“已实测通过”为下限、不把偶然可排的组合写进承诺），边界内的实际排布仍由容量守卫兜底 |
| **待改进（P1-4，不阻塞）** | 真实音频的纯钢琴 / 人声清唱节拍提取（多频段 onset）；当前验收矩阵里的弱节拍/清唱用合成节拍夹具（1.2s 慢拍、0.8s±80ms 不规则慢拍），不是真实音频分析结果 | 见 `docs/plan-marbleFrost.md` P1-4；默认档时序不退化 |
| **非功能（P0 桌面档）** | 桌面 Chrome 1080p | 抽帧渲染均值 ≤33ms/帧（实测 2.5ms/帧）；完整导出耗时 ≤1.5×曲长（30s 实测 31.1s ≤45s）；无 WebGL 回退能出片（`_drawMarbleRun2D`）；移动端 / 弱机不在 P0，放 P2 |

### 2.6 异常与降级路径

| 场景 | 行为 | 验证方式 |
| --- | --- | --- |
| 换歌 / 音频 URL 变化 | `config.rhythm` 带 `sourceUrl` 标记所属音频；与当前 `song.audioUrl` 不一致时旧表失效、重新分析并覆盖 | 代码审查 + `verify:export` 检查落库节拍表含 `sourceUrl` |
| 节拍分析失败（网络 / 解码） | 解除 URL 重试锁（`rhythmForUrl=''`），界面提示「节拍分析失败：暂用已保存的节拍表或按歌词均分，修改参数后会重试」；下次改参数 / 重进页面会重试 | 同上；不再永久卡死在同一首歌 |
| 未检测到节拍（`beats` 为空） | 丢弃别首歌遗留的旧节拍表，按歌词均分兜底并在舞台下方明示「未检测到节拍，已按歌词均分排片」；若均分排不下 → 容量守卫拦截 | P1-2 实测：默认档 36/36、穿透 0px、时序 16.7/12.5ms → 合格（§6.2b）；全网格 644 布局 / 609 物理+时序通过（§6.6） |
| 排不下（节点数 < 字数） | **容量守卫**：舞台遮罩显示「排不下 X / Y 字」、暂停播放、导出按钮禁用、顶部横幅提示、提供「恢复推荐值（球 160 / 重力 680）」一键回退；守卫按输入键缓存，与引擎共用布局 LRU 缓存 | §6.4 浏览器实测（P0）：球 200 拦截 → 恢复解除；§6.2b/§6.3：P1-2 后球 200 → 24/36、球 260/1400 → 26/36、球 160/300 → 10/36 拦截 |
| WebGL 不可用 | 回退专用 2D 画法 `_drawMarbleRun2D`（同配色、同暗亮逻辑），底图仍为霜玻璃 | 手工 / 后续纳入 verify:browser |
| 输入超出支持范围（P1-3） | `validateMarbleInput` 返回非空 `errors` → 编辑器显示「超出支持范围，未进入排布」横幅（逐条原因 + 支持范围说明）、舞台遮罩、暂停播放、禁用导出；`engine.setMarbleBlocked(true)` 不建节点、不跑物理；恢复合法输入后自动解除；上传页在选文件 / 贴歌词后预先提示静态范围问题（仍允许上传给其它模板用） | `verify:marble` 第六段（规则与矩阵）；浏览器实测：demo 改 21 字句 → 横幅 + 导出禁用 → 恢复原句后解除（拦截 PUT 未改库） |
| 空歌词 | 无拨片，正常输出背景与粒子；校验按 0 字放行 | `verify:marble` 第六段「无歌词」 |
| 暗夜配色（`night`） | 未撞拨片为淡玉底 + 墨青字、亮态彩色玻璃 + 白字；已复核可读（P1-5 收尾） | `verify:render` 自动抽帧 `run_night-gl-hit.png` / `run_2d-*.png` |

---

## 3. 数据流与交互

```
音频 ──► analyzeRhythm(mono, sr) ──► config.rhythm {beats, fast, beatPeriod, sourceUrl}
                                         │   （sourceUrl 不匹配当前音频 → 重算；失败解除重试锁）
歌词 overrideLines ─┐                    │
config(ball/physics)┼──► validateMarbleInput：静态上限（曲长/总字数/单句）+ planRunTiming 行内实际字距 → 不通过则不进入排布
                    │         │  （engine.setMarbleBlocked(true)：节点=[], 不跑物理；Editor 横幅逐条列原因）
                    │         ▼ 通过
                    └──► buildRunNodes(lines, totalMs, rhythm, {ballRadius, gravity})   ← planRunTiming 逐字时刻 + LRU 缓存（同输入复用，返回节点副本）
                              │  一字一片节点：{tMs, text, wx, wy, tilt, _out, geom{cw,ch} 按球径比例缩放，球160→66×28}
                              │  ▲ Editor 容量守卫：同函数试算（按键缓存），节点数 < 字数 → frostBlocked 拦截预览/导出
                              │  ▲ Engine._marbleNodes：按内容键缓存，逐帧渲染不重算布局
                              │
                              ▼  命中时刻 hitAtMs（240Hz 物理回填）→ MarbleSimulation.state()
                              │     paddles[i].recoil = frostRecoilOffset(simMs - hitAtMs, ch/28)（击退→欠阻尼回弹）
                              │     ballRecoil（球停在片上时随片位移）；物理 OBB / 弹道 / 穿透时序口径不变
                              ▼  Engine._marbleVisualState → WebGL MarbleGlass（F 架固定墙上、弹簧压缩；拨片/螺丝/字随 recoil 位移）
                                 + 2D 回退 _drawMarbleRun2D（同比例绘制 F 架、弹簧、螺丝）
                              ▼
          MarbleSimulation（planck.js，runStyle=true，240Hz）
             静态拨片 bodies；球从 topBall(prev) 解抛体初速度到 topBall(next, −2)
             _onHit：吸附到本片 topCenter、清速度、_kickRun；长间隔走 runWait
                              │  state(): {paddles[], ball, hits[], camX/camY…}
                              ▼
          ReelEngine._drawMarble(ms)
             ├─ _frostRunColors → 36 个专属色
             ├─ _drawMarbleGlass（WebGL 层）
             │     _drawFrostWall → _drawFrostRacks → _drawFrostLitGlow → _drawHitSparkles
             │     glass.syncNodes(nodes, geoms, colors, r, 'frost', {run:true})
             │     glass.render({bgCanvas, camX, camY, paddles, nodes, ms, ballRadius, ball, pulse, bubble:true})
             │     _drawFrostBubbles → _drawFrostBallRing → _drawGlassHitFx → 逐片 _drawFrostChars → _drawFrostLeaves
             └─ 无 WebGL 回退 _drawMarbleRun2D（同配色、同暗亮逻辑）
```

编辑器（`web/src/pages/Editor.vue`）加载 `marbleFrost` 作品时自动解码音频 → `analyzeRhythm` → 写入 `config.rhythm`（含 `sourceUrl`）；预览与离线导出共用同一引擎。输入校验（`frostInput`）随歌词 / 节拍 / 模板变化即时重算：不通过则不进入排布；通过后加载/改参数/改歌词 180ms 防抖运行容量守卫 `checkFrostLayout`。上传页（`Composer.vue`）在选文件/贴歌词后做同一份校验的静态预估提示（不阻塞上传）。

**AI 音乐服务配置（v3.4）**：`web/src/aiConfig.js` 把站点 env 的 5 个音乐配置（`MUSIC_PROVIDER / MUSIC_API_BASE / MUSIC_API_KEY / MUSIC_MODEL / MUSIC_STYLE_DEFAULT`）映射为前端弹窗字段，配置存 `localStorage['music-reel-ai-config']`；生成时以 `aiConfig` 随 `POST /api/songs/generate` 发送，云函数 `resolveMusicConfig(ctx.env, aiConfig)` 优先用用户配置、否则回落站点 env；轮询用 `POST /api/songs/status {id, aiConfig}` 续查（`GET /api/songs?id=` 仍兼容 env 配置）；`POST /api/songs/provider-test` 对用户 base 做 GET 可达性/鉴权初判（不建任务不扣费）。安全口径：用户自带 API 地址时整份配置以用户提交为准，绝不把站点 env 的 `MUSIC_API_KEY` 发往用户主机；Key 不落库、不写日志、响应不回显。出网统一走 `_shared/util.ts` 的 `externalFetch`（先 `ctx.cloud.fetch`，受限时回退 `globalThis.fetch`，与 tts 同策略）。**示例作品**：`web/src/demo.js` 一键创建/复用「弹珠落片 · 霜玻风铃」完整案例（`piano-slow-fast.m4a` 30s + 5 句 36 字 + 粉紫配色，id 记在 `localStorage['music-reel-demo-video-id']`，被改过则新建），入口在首页主按钮、音乐台示例按钮、未配置自动弹窗底部与弹窗内「载入示例作品」。

### 3.1 marbleFrost 控件生效矩阵（P1-2）

| 控件 | marbleFrost 是否生效 | 编辑器处理 |
| --- | --- | --- |
| 模板、配色、背景、粒子、歌词显示、字号、文字颜色 | 生效（文字颜色只作用于点亮后的字色） | 保留 |
| 歌词卡片 · 圆角 | 生效但被 `min(radius, 9·ch/28)` 截断（样板档即 9） | 滑杆上限收到 9 |
| 歌词卡片 · 不透明度 / 随机倾角 / 摆动幅度 / 排布 | **不生效**（run 模式拨片固定、节点自有布局） | 隐藏 |
| 文字 · 描边 | 不生效（刻字自绘） | 隐藏 |
| 文字 · 散落单字 | 等价于「显示片心刻字」开关 | 改名为「显示片心刻字」 |
| 球大小 | 生效（P1-2 比例缩放：拨片尺寸/圆角/厚度/刻字/五金随球径变化） | 开放 80–260（步进 5）；排不下由容量守卫拦截 |
| 弹珠物理 · 重力 | 生效（P1-2 真扩 `gEff = gravity × 0.8`，300→240、1400→1120，无 clamp） | 开放 300–1400（步进 20）；排不下由容量守卫拦截 |
| 弹珠物理 · 弹珠弹性 / 拨片回摆速度 / 回摆阻尼 | **不生效**（run 模式 `_onHit` 直接重置球速；拨片物理为静态刚体，受击后走 P1-6 弹簧击退解析位移，不接入这些参数） | 隐藏 |

---

## 4. 代码实现映射

| 文件 | 行数 | 职责 | 关键符号 / 位置 |
| --- | --- | --- | --- |
| `web/src/render/marbleRun.js` | ~900 | 节拍分析 + 逐字时刻 + 逐字布局 + 防穿模校验 + 自适应重排 + LRU 缓存 + **P1-7 固定轨道支架布局** | 同上；P1-7：`RAIL_GEOM`（REF_R 49.6 / CW 50 / CH 9 / MIN_GAP_MS 560 / MAX_GAP_MS 915 / MIN_CLEAR 4）、`railGeomFor(R)`；`attachRunRails(nodes,R,gEff)` 在 `computeRunNodes` 末尾：按 gap≥560ms 段尝试、相邻轨道至少隔 4 段；`tryPlaceRail` 对 f/off 网格搜索 + 反射法线 `n = normalize(vout_unit − vin_unit)` + 净空/前后弧线/末段正面入射 ≥0.6 校验，仅给 `nodes[i]` 加 `.rail = {wx,wy,tilt,geom{cw,ch},tMs,frac,nodeIndex,waitSeg,qx,qy,qr}` | 节拍分析 + 逐字时刻 + 逐字布局 + 防穿模校验 + 自适应重排 + LRU 缓存 | `analyzeRhythm` L66（P1-4：legacy 全频带拾取 + 三频段融合补漏）、`biquadCoeffs`/`filterSignal`/`bandEnvelope`/`onsetJump` L17–56；`obbCS` L~190；`distPointOBB` L105；`arcClear`（含 `stopAt` 早停）L152；常量 `CARD_CW=66` / `CARD_CH=28` / `CARD_REF_R=49.6` L170–172；`cardGeomFor(R)` L173；`topBall` L186；`validPlacement` L201；**`planRunTiming` L272（逐字时刻规划，布局与输入校验共用）**；`computeRunNodes` L345（`dropCapOf`、两轮算力预算、`tryLine`/`dfs`/全量兜底）；`clearRunMemo` L731；`buildRunNodes`（LRU 缓存包装）L732 |
| `web/src/render/marbleLimits.js` | 171 | **P1-3 输入范围校验（新增）** | `MARBLE_LIMITS`（30–180s / 150 字 / 单句 20 / 慢 500ms·长句 700ms / 快 800ms·短句 450ms）；`countLineChars`；`validateMarbleInput` L48（错误码 `E_DURATION_UNKNOWN/OUT`、`E_TOTAL_CHARS`、`E_LINE_CHARS`、`E_FAST_LONG_DENSE`、`E_FAST_SHORT_DENSE`、`E_SLOW_DENSE`、`E_SLOW_LONG_DENSE`；返回 `stats.lines[]` 含每句实际字距/快慢）；`parseLyricLines`（上传页预估，与云函数 `parseLyrics` 同规则）；`formatInputErrors` |
| `web/src/render/marblePhysics.js` | ~630 | planck.js 物理（runStyle 模式）+ **P1-6 弹簧击退回弹** + **P1-7 轨道支架碰撞 / 轨迹采样** | 同上 P1-6；P1-7：`reset()` 建 `rails` 静态刚体（Box(cw/2,ch/2)，初始 mask=0）、`railHits=[]`、`railTarget=null`、`trail=[]`；begin-contact 先判轨道命中；`advanceTo` 每步后 `_recordTrail()`；`_onRailHit`（记 railHits、disable 轨道 fixture、球停靠轨道正面后 `_kickRun(idx,tMs,{skipRail:true})`）；`_railCenter(rail,pad)`；`_kickRun(nextIndex,fromMs,opts)` 轨道路由；`_kickToRail` 解一级抛体并点亮轨道/熄灭目标片；`state()` 追加 `railHits`、`trail` | planck.js 物理（runStyle 模式）+ **P1-6 弹簧击退回弹模型** | `FROST_RECOIL` L36（PEAK 7.5 / PEAK_MAX 8.5 / HZ 3.4 / ZETA 0.28 / SETTLE_MS 1400）；`frostRecoilOffset(tMs, pk)` L53（欠阻尼解析响应）；构造 L100 起（`gravity = runStyle ? phys.gravity * 0.8 : phys.gravity`，去 clamp）；runStyle 拨片为 static 刚体；`runRestIndex`/`runWaitIndex`；`_step`；`_onHit`；`_topCenter`；`_kickRun`；`_kickToward`；`state()` L500 起（runStyle 输出 `paddles[].recoil` + `ballRecoil`，物理 x/y 不偏移） |
| `functions/tts.ts` | ~90 | ADEP 云函数：单字念白代理 + **T2 KV 按字缓存** | GET `/api/tts?ch=字`：校验单字 → `ctx.cloud.kv` 查 `tts:v1:<字>`（TTL 30 天，命中返回 `cached:true`）→ `ctx.cloud.fetch` 百度（带 `Referer: https://fanyi.baidu.com/`）→ 有道兜底（响应头兼容普通对象与 `Headers`）→ 回填 KV；返回 `{ok,ch,mime,b64,source,cached}`；白名单未放行返回 200 `{ok:false,error}` |
| `web/src/render/voice.js` | ~240 | P1-8 单字念白：按字缓存、解码、实时播放与离线排程 + **T4 多音字纠正 / T7 偏好归一** | `firstChar(text)`、`parseVoiceOverrides(input)`、`ttsCharFor(text,overrides)`、`normalizeVoicePrefs(voice)`（enabled/gain 0–1.5/overrides）、`fetchVoiceBytes(text,overrides)`、`preloadVoices(texts,overrides)`、`decodeVoice(ac,text,bytes,overrides)`、`scheduleVoice(ac,out,t,buffer,{pan,gain})`、`playVoice(text,opts)`、`resumeVoice()` |
| `web/src/render/marbleFx.js` | 65 | P1-7 纯函数特效（确定性随机） | `FROST_FX`（SMOKE_LIFE 950 / SPARK_LIFE_MAX 1450 / SPARK_GRAVITY 620 / SPARK_COUNT 18 / TRAIL_KEEP 700）；`spawnSparkBurst(hit, pose, geom, R, seed?)` 从背缘背面法线方向喷出；`sparkPoint(p, ageSec, gravity)` 解析下落+闪烁衰减+寿命判定 |
| `web/src/render/exporter.js` | ~262 | 代码合成导出（画布捕获 + 离线混音 + MediaRecorder） | `exportFormats()`/`pickMime()`（WebM/MP4）；`renderMixedTrack()`；**`exportVideo()`（v3.1：`captureStream(0)` + 每帧显式 `requestFrame()`，不支持时回退 `captureStream(fps)`；导出循环 `done` 标志 + `rafId`/`iv` 在 `finally` 彻底停机；`stream.getTracks().forEach(t => t.stop())` 释放捕获轨）** |
| `web/src/render/marbleGlass.js` | 587 | Three.js 玻璃渲染层（含 **P1-6 F 形金属架 / 螺旋弹簧 / 螺丝接口**） | `_cardGeometry` L173（厚 `17·ch/28`、倒角 `3.5·ch/28`）；`_cardMaterial`；`_rodMaterial`；共享几何 L271 起（`_unitCyl`、单位螺旋弹簧 `_springGeo`、`_bracketMat`/`_springMat`/`_screwMat`）；`syncNodes` L251 起（霜玻风铃分支 L304 起：独立 `bracketGroups` F 架 + `group.userData.springs`；圆角 `min(radius, 9·ch/28)`）；`render` L469 起（拨片透视补偿 + 固定墙上的 `bracketGroups` + 弹簧按 `recoil` 压缩/回弹；暗→亮状态机；弹珠泡泡材质） |
| `web/src/render/engine.js` | ~2320 | 主渲染引擎（2D 合成 + 调度） | 同上；P1-7：`_ensureMarbleSim` sig 加入 rail 列表；`_drawFrostRails`（墙轨）、`_drawFrostSmokeTrail`（烟雾尾迹）、`_drawFrostSparks`（拨片背面火花）；WebGL 路径在 `_drawFrostRacks` 后画轨道/烟雾、`_drawGlassHitFx` 后画火花；2D 回退 `_drawMarbleRun2D` 在 `_drawFrostRacks`/`_drawHitSparkles` 对应位置调用 | 主渲染引擎（2D 合成 + 调度） | `rhythmId` L10（节拍对象身份号）；`setMarbleBlocked` L62（输入拦截时不建节点/不跑物理）；`_marbleNodes` L303（内容键缓存 + 拦截早退）；`_ensureMarbleSim` L325；`_drawMarble` L489；**`_marbleVisualState` L617（把 `recoil`/`ballRecoil` 叠加为渲染坐标，物理 state 不变）**；`_drawMarbleGlass` L651；`_drawFrostChars` L875 起（字号 `×ch/28`）；`_drawFrostLitGlow`；`_drawMarbleRun2D` L992 起（2D 回退：F 形金属架/弹簧/螺丝/圆角随 `k=ch/28` 缩放，弹簧随 `pose.recoil` 压缩）；P1-8：`_drawFrostChars` 改为拨片旁白色衬线标签（偏移 `ch/2 + fs·0.74`、正立、暗色描边、命中柔光） |
| `web/src/render/marbleLayout.js` | 90 | 确定性伪随机 + 通用布局几何 | `prand(n)` L6；`nodeGeometry` L84 |
| `web/src/render/themes.js` | 41 | 配色 / 模板 / 粒子表 | `PALETTES.pink/mint/sunset/night`；`TEMPLATES.marbleFrost = { name:'弹珠落片 · 霜玻风铃', marble:true, glass:true, frost:true }` |
| `web/src/pages/Editor.vue` | ~1180（v3.2） | 编排台（v3.2 UI 重构）：工作条 + 歌词面板 + 舞台/时间轴 + 四标签检查器；保留节拍分析 + 输入校验 + 容量守卫 + 控件矩阵 | v3.2 新增：`studio-bar`（标题/保存状态/导出格式 `select[title="导出格式"]`/导出进度/`下载成片`）、`setLineStart(i)` 时间芯片卡点、`beatMarks` 节拍刻度与 `tlSeek/onTlDown/Move/Up` 时间轴、`inspTab` 四标签、`shuffleStyle`、`reanalyzeRhythm`、`burstConfetti` 礼花、`immersive` 沉浸、`onKey` 快捷键、`showMascot` 联动；既有：`rhythmState`；`rhythmMatchesSong`/`ensureRhythm`；**`frostInput` / `frostInputBlocked` L248–255（输入校验）**；`guardCache` / `checkFrostLayout`；`frostGuardKey`；`watch(frostInputBlocked)` → `engine.setMarbleBlocked`；`resetFrostDefaults`；`onExport` 双守卫；滑杆：球 80–260 / 重力 300–1400 |
| `web/src/pages/Composer.vue` | ~460（v3.2） | 音乐台（v3.2 UI 重构）：预设 chip + 拖拽上传 + 歌词统计 + 歌曲就绪卡 + 侧栏步骤；保留霜玻风铃支持范围说明与预估提示 | `MOODS/STYLES/DURATIONS`；`pickedFile` 拖拽/点击 dropzone；`parseLyricLines` 统计；`frostPreview`（`parseLyricLines` + `validateMarbleInput`，不阻塞上传）；保留 `generate/poll/upload/showSong/goEditor`；**v3.4：AI 服务状态条（未配置/已配置 + 修改配置）、未配置点生成自动 `openAiConfig()`、`poll` 改 `api.songs.poll(id, pendingAiConfig)`、`loadDemo` 改 `openDemoProject()` 直进编排台** |
| `web/src/pages/Home.vue` | ~153（v3.2） | 首页（v3.2 UI 重构）：eyebrow 胶囊 + 衬线 hero + 双 CTA + 四项 meta + 纯 CSS 手机舞台 + 三特性条 + 最近作品 | `TILES=['月','光','落','下','旧','窗','台']`（手机 mock 挂片）；**v3.4 主按钮改「一键体验示例作品」`tryDemo()` → `openDemoProject()`** |
| `web/src/pages/Gallery.vue` | ~171（v3.2） | 作品库（v3.2 UI 重构）：筛选/搜索/悬停预播放/删除确认弹层/空状态 | `filter`（all/exported/draft）、`keyword`、`hoverPlay/hoverStop`、`ConfirmDialog` 删除确认、`:poster="v.coverUrl"`、`downloadName(v)` 按成片扩展名 |
| `web/src/App.vue` | 74（v3.2） | 应用壳层：极光背景、品牌标、胶囊导航、页面过渡、页脚、ToastHost、MarbleMascot | `.bg-scene`（3 orb + stars + grain）、`<Transition name="page" mode="out-in">`、`v-bind="route.params"`；**v3.4 顶栏 `.ai-cfg-btn`「AI 配置」（状态点，≤760px 只留图标）+ `<AiConfigDialog />`** |
| `web/src/ui.js` | 74（v3.2） | 全局轻提示与吉祥物状态 | `toastState.items`、`toast(msg, kind='info'\|'success'\|'error')`；`mascotState`、`setMascotMood(mood, ms)`、`mascotSay(text, ms)` |
| `web/src/components/Icon.vue`（v3.2 新建） | 77 | 统一线性 SVG 图标集（40+） | `name`/`size`，内联 path `v-html` |
| `web/src/components/ToggleSwitch.vue`（v3.2 新建） | 23 | 果冻弹性开关 | `v-model`、`disabled` |
| `web/src/components/ConfirmDialog.vue`（v3.2 新建） | 31 | 确认弹层（Teleport + 过渡） | `open/title/message/confirmText/cancelText/danger`，`confirm/cancel` |
| `web/src/components/MarbleMascot.vue`（v3.2 新建） | 127 | 弹珠吉祥物「小弹珠」 | 瞳孔跟随鼠标、眨眼、悬浮；`mood` idle/excited/happy/dizzy；点击旋转随机台词；气泡读 `mascotState.text`；≤760px 隐藏 |
| `web/src/components/RangeField.vue` / `ToastHost.vue` | 53 / 21（v3.2 重写） | 滑杆（渐变填充轨道 + 双击恢复 `resetValue`）/ 堆叠 Toast（TransitionGroup + 图标） | `.range-track`（`--pct`）、`.toast` 列表 |
| `web/src/style.css` | 1144（v3.2 重写） | 全站设计系统（tokens / 极光背景 / 顶栏 / 组件 / 四页 / 吉祥物 / 礼花 / 响应式 / reduced-motion） | `:root` 设计 token（`--bg #0a0814`、`--accent #ff8fc0`、`--accent-2 #a78bfa`、`--accent-3 #7dd3fc`、`--font-display`）；`@media (max-width:1200/1080/760px)`；`prefers-reduced-motion` |
| `scripts/verify/` | — | 可入库验收脚本 | `verify-tts.mjs`（T2 13 项）、**`verify-ai-config.mjs`（v3.4 AI 配置 41 项）与 `verify-ai-config-ui.mjs`（v3.4 浏览器端到端 33 项：弹窗/帮助/申请链接/测试连接/用户配置生成/示例作品/移动端）**、`verify-voice.mjs`（T4/T7 11 项）、`rhythm-samples.mjs`（T3 真实音频回归）、`verify-all.mjs`（T9 一键验收）、`verify-long.mjs`（T5 `--audio`）； `lib.mjs`（纯模拟指标与门槛 + `compactSparse150`）、`verify-marble.mjs`（硬门槛 + P1-2 扩展域/必修回归/性能断言 + P1-3 验收矩阵）、`verify-long.mjs`（**P1-3 180s 长时间轴**：冷布局 / 物理全程 / 抽帧与相机 / 真实导出 / JS 堆）、`probe-layout.mjs`、`sweep.mjs`、`browser.mjs`（`launchBrowser(extraArgs)`）、`render-frames.mjs`、`export-webm.mjs`、**`export-twice.mjs`（v3.1 同页连续导出回归：终帧不穿插 / PTS 不回退）**、`fixtures/demo.mjs` + `demo-rhythm.json` |
| `package.json` | — | 验证命令 | `verify:marble` / `verify:probe` / `verify:sweep` / `verify:long` / `verify:long:real` / `verify:render` / `verify:export` / **`verify:export2`** / `verify:browser` / `verify:tts` / `verify:voice` / **`verify:ai`** / `verify:rhythm` / `verify:all`；devDependency `playwright-core` |
| `public/assets/bg/frost-glass.jpg` | — | 霜玻璃窗写实底图 | 引擎按需加载 |
| `README.md` | — | 功能与验收说明 | 模板条目与「验证（marbleFrost）」小节已回写 |
| `docs/TODO.md`（新建） | — | 后续 TODO 清单（T1–T9） | 上线可用性（T1–T2）/ 质量泛化（T3–T5）/ 体验与工程化（T6–T9），状态与验收逐项记录 |
| `web/src/components/RepoStar.vue`（新建，v3.0） | ~120 | 开源门面：顶栏 GitHub Star 徽标 | `fetchStars`（`api.github.com/repos/adep-top/music-reel`，localStorage `musicreel.repo.stars.v1` 6h 缓存，失败静默隐藏不写缓存）；0 星文案「还没有人点 Star，欢迎你来做第一个。」；悬停 `.repo-tip`；≤560px 只留图标；`App.vue` 顶栏 `.topbar-right` + 页脚挂载，`style.css` `.topbar-right` |
| `samples/rhythm/SOURCES.md`（新建，v3.0） | — | T3 真实样本来源清单（音频不入库） | 7 首 `mdn/webaudio-examples` CC0-1.0 曲目原路径/时长/大小/许可/下载命令 |
| `functions/_shared/aiConfig.ts`（v3.4 新建） | ~155 | 音乐服务配置纯函数：校验/归一/优先级/错误翻译（云函数与单测共用） | `MUSIC_PROVIDERS`、`DEFAULT_MUSIC_MODEL`、`hasUserMusicConfig`、`normalizeUserMusicConfig`、`readEnvMusicConfig`、`resolveMusicConfig`（用户自带 base 时整份以用户为准）、`friendlyMusicHttpError` |
| `functions/_shared/util.ts`（v3.4） | ~120 | 共享工具 + **externalFetch 出网兜底** | `externalFetch(ctx,url,init)`（`ctx.cloud.fetch` 受限回退 `globalThis.fetch`）、`withTimeout(p,ms)` |
| `functions/songs.ts`（v3.4） | ~340 | 歌曲云函数：AI 生成/上传/列表/详情 + **用户配置覆盖、status 续查、provider-test** | `getSongDetail(ctx,db,id,cfg)`、`POST /api/songs/status`、`POST /api/songs/provider-test`（GET base：404 可达 / 401 鉴权失败 / 网络错误 UNREACHABLE）、`generate` 读 `body.aiConfig`，返回结构化 `PROVIDER_NONE` / `AI_CONFIG_INVALID` |
| `web/src/aiConfig.js`（v3.4 新建） | ~175 | 前端 AI 配置：字段元数据（env 名/帮助文案/申请链接）、localStorage 读写、响应式状态、请求体转换 | `AI_FIELDS`（5 字段，各带 `help` + `apply.url`）、`AI_DEFAULTS`、`loadAiConfig/saveAiConfig/clearAiConfig`、`hasUserAiConfig`、`toRequestConfig`、`shortBase`、`aiConfigState`、`openAiConfig/closeAiConfig` |
| `web/src/components/AiConfigDialog.vue`（v3.4 新建） | ~430 | AI 音乐服务配置弹窗（Teleport 模态）：5 字段表单 + 环境变量徽标 + `?` 帮助悬浮/点按教程 + 申请跳转 + 密码显隐 + 测试连接 + 清空 + 保存 + 示例作品入口 | `validate`、`testConnection`（`api.songs.testProvider`）、`save`、`reset`、`tryDemo`；Esc 关闭；移动端工具行换行时帮助提示相对字段标题区整行定位（`.ai-help{position:static}` + `.ai-tip{left:0;right:0}`） |
| `web/src/demo.js`（v3.4 新建） | ~80 | 内置示例作品：完整案例配置、复用/新建逻辑 | `DEMO_LYRICS`（5 句 36 字）、`DEMO_VIDEO_CONFIG`（marbleFrost + pink + 球 160 + 重力 680 + voice 开）、`openDemoProject()`（`music-reel-demo-video-id` 缓存；模板/歌词未改且歌曲仍在则复用） |
| `docs/screenshots/`、`preview.webp`、`docs/evidence/v0.1.0/`（v3.0） | — | README 截图与发布证据 | 6 张 1440×900@2x 截图、640×1136 动画 WebP（60 帧 1.80MB）、Star 悬停线上/本地证据 |

| `functions/audio.ts`（v3.8 重写） | ~135 | 媒体分片代理：服务端 Range 取数 | `GET /api/audio?path=&offset=&len=`：`storage.getUrl(path)` 公开直链（`adep.top`）→ 原生 fetch/`ctx.cloud.fetch` 带 `Range: bytes=`（206 + `content-range` 得 total）→ JSON+base64；默认 `CHUNK_DEFAULT=128KB`、`CHUNK_MAX=256KB`；回退 `storage.get` 切片；响应 `via:'range'\|'storage'` + `ms:{fetch,b64}`；路径白名单 `^(songs\|videos\|assets)/[A-Za-z0-9][A-Za-z0-9._-]{0,127}$` |
| `functions/songs.ts` / `functions/videos.ts`（v3.8 分片） | — | 分片上传接口 + 分片清单字段 | songs：`POST /api/songs/upload-chunk`（chunk/uploadId/index/total ≤4MB，`songs/up_<uploadId>.part<index>`）、`POST /api/songs/upload-complete`（校验齐全 → `parts_json`，返回 `audioParts`）；videos：`POST /api/videos/:id/upload-result-chunk`、`POST /api/videos/:id/upload-result-complete`（multipart uploadId/total/mime + 可选 cover → `result_parts_json`、`status=exported`，返回 `resultParts`）；旧单次接口保留 |
| `web/src/mediaSource.js`（v3.8 新建） | ~160 | 统一媒体助手（取代 `audioSource.js`） | `storagePathOf` / `partsInfo` / `fetchStorageBytes` / `fetchBytes(url, parts)` / `fetchAudioBytes(input)` / `playableUrl(url, parts)`（单文件原样；分片并发 6 路 × 128KB 取回拼 Blob URL，缓存）/ `downloadMedia(url, parts, filename)`（`PROXY_CHUNK=128KB`、`PROXY_CONCURRENCY=6`、单片 3 次重试） |
| `scripts/review/prod-e2e.mjs`（v3.8 新建） | — | 线上真实端到端验收 | `--case=export`（示例作品导出 → 分片上传 → 下载 ffprobe → 作品库 blob 播放 + 分片下载校验）；`--case=big --file=<≥8MB 音频>`（上传 → 分片清单 → 试听 → 节拍对齐 → 导出 → 下载 + 作品库校验）；输出 `*-e2e-*.json` |

### 4.1 关键常量速查

| 类别 | 参数 | 值 |
| --- | --- | --- |
| 拨片几何（P1-2 比例） | 拨片尺寸 / 圆角 | `cw=max(16,round(66·R/49.6))`、`ch=max(8,round(cw·28/66))`（球 160→66×28、球 80→33×14、球 260→107×45）；圆角 `min(card.radius, 9·ch/28)` |
| 立体缩放 | 厚度 / 倒角 / F 形架五金 | `17·ch/28` / `3.5·ch/28` / F 架、横臂、弹簧、螺丝与入墙法兰全部按 `pk=ch/28` 缩放（见 V6） |
| 三维分层 | `Z_WALL / Z_CARD / Z_BALL / CAM_D` | 0 / 46 / 120 / 1500 |
| 主光 | `KEY_DIR` | {x:−0.52, y:0.82, z:1.05}（左上斜射），VSM 阴影 radius 7 / blurSamples 14 / 2048 |
| F 形金属架（P1-6） | 竖脊 / 横臂 / 弹簧 / 螺丝 / 插深抖动 | 竖脊半径 3.0·pk、外移 `cw/2+16·pk`，底端沿 −z 入墙并带贴墙法兰；横臂半径 2.4·pk，位于 `y=-0.32ch / +0.22ch` 伸到 `x=+0.18cw`；弹簧 4.5 圈、长 15·pk、半径 6·pk、线径 0.25R，击退时长度 −36%；螺丝垫圈 r=5.2·pk + 螺丝头 r=4·pk + 内六角孔 r=1.9·pk；`zj ∈ ±4.5px` |
| 布局硬约束 | 片间净空 / 端点到其它片 / 弦线与弧线到其它片 / 本片不挡上段弧线 / 头尾自身片弧线 | ≥10px / ≥R+6（起点 pad 0.5、落点 pad −2）/ ≥R+5 / ≥R+8 / 出发 ≥R+0.4、落点 ≥R−2.6 |
| 布局落差 | `maxDy` / `dropCap` | `maxDyOf=0.40·gEff·min(dt,0.9)²`（≥0.5）；`dropCapOf=max(0.5,min(0.44x−4,0.48x−3))`，`x=gEff·min(dt,0.9)²` |
| 物理 | 子步 / 有效重力 / 初速截断 | 240Hz / `gEff = gravity × 0.8`（300–1400 → 240–1120，无 clamp；demo 544）/ >5200 |
| 算力预算（确定性） | 第一轮总/单句 · 第二轮追加/单句 · 逐片兜底 · DFS 节点 | 60000 / 1500 · +60000 / 18000 · 40000 · 120 |
| 布局缓存 | RUN_MEMO / Engine 缓存 / 守卫缓存 | 6 条 LRU（返回节点浅拷贝）；引擎按内容键；`guardCache.key` |
| 物理穿透容差 | 单步最大 / 超容差帧数 | ≤2px / 必须为 0（贴面停靠可连续多帧） |
| 时序门槛 | 默认档 max / p95；扩展档 max / p95 | ≤40ms / ≤33ms；≤80ms / ≤50ms |
| 编辑器 P1-2 开放档位 | 球大小 / 重力 | 80–260（步进 5）/ 300–1400（步进 20）；推荐 160 / 680 |
| 弹簧击退回弹（P1-6） | 峰值 / 上限 / 频率 / 阻尼比 / 复位时长 | 7.5px（样板片高 28）× `ch/28`，封顶 8.5px；3.4Hz；ζ=0.28（约 63ms 达峰、反向过冲约 −3.0px）；1400ms 后归零 |
| 轨道支架（P1-7） | 尺寸 / 间隔 / 净空 / 倾角 | `cw=max(24,round(50·R/49.6))`、`ch=max(6,round(9·R/49.6))`（球 160→50×9）；仅取 gap ≥ 560ms 的段，相邻轨道至少隔 4 段；与拨片/其它轨道净空 ≥ 4px；末段入射角 `−v_land·n_node ≥ 0.6`；tilt 允许 ±π（顶棚式） |
| 烟雾尾迹 / 火花（P1-7） | 尾迹寿命 / 采样间隔 / 火花数 / 重力 / 寿命 | 尾迹 950ms、每 4 物理步采样（≈16.7ms）、保留 ≤700 点；每次命中 18 颗火花，重力 620px/s²，寿命 0.6–1.45s，速度沿背面法线 120–390（×ch/28）+ 切向 ±230，紫粉约 80% / 青蓝约 20% |
| 输入支持范围（P1-3） | 曲长 / 总字数 / 单句 / 节奏字距 | 30–180s / ≤150 字 / ≤20 字；慢段相邻 ≥0.5s 且长句（≥10 字）≥0.7s；快段长句（≥10 字）≥0.8s、快段短句（6–9 字）≥0.45s；短句 ≤5 字不套长句阈值 |
| 颜色 | 步进 / 饱和度 / 明度 | 黄金角 137.508°，62–80%，70–78% |
| 状态机 | 亮起时间 / 脉冲衰减 | 150ms / `exp(−since/220)` |

---

## 5. 需求演进时间线

| 轮次 | 提交 | 用户诉求 | 落地要点 |
| --- | --- | --- | --- |
| 第 30 轮（v3.9 第 4 轮评审：体验与性能优化） | 本次提交 | 第 3 轮问题已独立复评关闭；第 4 轮评审聚焦体验与性能：R4-01 原始英文错误外泄、R4-02 作品库进页预取整片、R4-03 导出 100% 后上传无提示、R4-04 分片串行上传、R4-05 下载无进度、R4-06 AI 按钮残留 focus ring、R4-07/08/09 脚本瞬态与长曲边界/移动空态 | `ui.js` `friendlyError` + `fmtBytes` 并接入全部 catch；`api.js` `request()` 网络/非 JSON 归一 + `uploadParts` 并发 3 路重试；`mediaSource.js` 分片进度回调；`Gallery.vue` 懒加载 + 「正在加载成片…」+ 下载百分比；`Editor.vue` 导出阶段文案；`aiConfig.js` 失焦 + `App.vue` focus-visible；`verify-ux` 42 项；`functional.mjs` E1–E5；`prod-e2e.mjs` 阶段记录与懒加载断言；`docs/reviews/round-4-result.md` |
| 第 29 轮（v3.8 第 3 轮评审修复：大文件分片上传 + Range 代理 + 体验项） | 本次提交 | 第 2 轮修复上线后走查发现：线上导出 14MB 成片触发 8MB RPC 帧上限、上传 >~6MB 歌曲 OOM；另有 toast 遮挡控件、移动端浮签压曲名、AI 配置仅齿轮、画面 tab 重复行、风格 chip 孤行 | 分片上传（`songs/up_<id>.partN` + `videos/<id>.res.partN` + `parts_json`/`result_parts_json` 清单）+ `api.uploadFile`/`uploadResultFile`；`/api/audio` 服务端 Range 128KB；`mediaSource.js` 统一媒体助手（播放/字节/下载）；R3-03~R3-08 体验项与脚本；`verify:isolation` 66 项；prod 迁移加 2 列；`docs/reviews/round-3-result.md` |
| 第 28 轮（v3.7 线上跨域存储修复 + 第 2 轮评审） | 本次提交 | 第 1 轮修复上线后线上复验出现 404（存储域名与站点不同源）/ GitHub API 403；继续第 2 轮严格评审 | 线上平台存储域名保留绝对地址（仅本机回环相对化）+ `functions/audio.ts` `/api/audio` 1MB 分片 base64 代理 + `web/src/audioSource.js`（节拍分析/离线混音共用，线上实测节拍已对齐 · 52 拍）+ `functions/repo.ts` `/api/repo` Star 计数同源代理（KV 6h + 30 天陈旧回退）+ `RepoStar.vue` 改同源；`functional.mjs` 新增 C8、HTTP 错误 URL 记录、C2/C6 断言更新；`capture.mjs` 过滤媒体 `ERR_ABORTED`；`verify:isolation` 44 项；线上 capture 37 张截图 overflow/errors 均空、functional 21 项全 PASS errors []；`docs/reviews/round-2.md` 新发现 P2×3 + P3×2 待第 3 轮；已发布 functions（audio、repo）+ frontend，提交推送 origin + github |
| 第 27 轮（v3.6 第 1 轮评审修复） | 本次提交 | 用户要求：作为严格评审总裁截图看每个细节，把问题与优化建议写成文档，改完提交推送部署线上后继续下一轮测试评审 | 第 1 轮报告 `docs/reviews/round-1.md`（P0×2 + P1×4 + P2×6）；访客归属隔离（`visitor_id` + `x-visitor-id` 头 + 跨访客 404 + 示例作品按访客复用）、存储 URL 相对化 + 读取归一化 + dev 存储中间件、路由回顶 + toast 清理 + 歌词跟随不滚整页、编排台一屏工作台、吉祥物重叠自动避让、移动标题自适应换行、深色试听播放器、物理说明折叠、草稿差异化缩略图、时长 chip 四列、模板卡单行排版、新作品默认 `marbleFrost`；`verify:isolation` 新增接入 `verify:all`；功能走查 A1/A2/A4/A5/A6–A10/B1–B3/C1–C7 全 PASS、console 0 报错；线上已发布复验，进入第 2 轮评审 |
| 第 26 轮（v3.4 前端 AI 配置 + 一键示例作品） | 本次提交 | 记住全局约定（AI 配置必须前端可配 + 申请跳转 + 帮助悬浮教程）；优化当前项目并重新更新线上；让用户测试跑通案例流程；支持用户在前端弹窗配置自己的 AI API 接口环境变量 | `_shared/aiConfig.ts` + `songs.ts`（`aiConfig` 覆盖 env、`status` 续查、`provider-test`、`PROVIDER_NONE` 友好提示、用户 base 不混用站点 Key）+ `util.externalFetch`；`aiConfig.js` + `AiConfigDialog.vue`（5 字段/环境变量徽标/https 申请链接/`?` 悬浮与点按教程/密码显隐/测试连接/清空/保存）+ 顶栏「AI 配置」+ 音乐台状态条与自动弹窗；`demo.js` 一键示例作品（5 句 36 字 marbleFrost 直达编排台，首页/音乐台/弹窗入口）；`verify:ai` 41 项 + `verify-ai-config-ui` 33 项（本地 mock 桥接走通配置→测试→生成→编排台）、`verify:all --no-browser` ✓；发布 functions+frontend 并线上复验；需求 v3.4 / 路线图 P2-2 / README / AGENTS / `.env.example` 同步 |
| 第 25 轮（v3.2 界面重构「Aurora Glass」） | 本次提交 | 用户反馈：软件界面太 demo、太粗糙、没特点没亮点；希望界面更高级、功能完整、操作丰富、界面精致，并添加创意实用功能与可爱动画 | 全站前端 UI 重构（不触渲染/物理/导出/节拍/念白逻辑与 `config`）：`style.css` 全量重写设计系统（极光背景、磨砂玻璃、渐变主色、衬线标题、设计 token、响应式、reduced-motion）；新增 `Icon.vue` / `ToggleSwitch.vue` / `ConfirmDialog.vue` / `MarbleMascot.vue`（「小弹珠」瞳孔跟随鼠标、眨眼、mood 台词联动，导出成功礼花+台词）；`ui.js` 堆叠 toast + mascot 状态；`App.vue` 胶囊导航 + 页面过渡；`Home.vue` 衬线 hero + 纯 CSS 手机舞台；`Composer.vue` 预设 chip + 拖拽上传 + 歌词统计 + 歌曲卡；`Editor.vue` 工作条 + 歌词高亮/卡点 + 节拍刻度可拖时间轴 + 沉浸预览/快捷键 + 四标签检查器 + 模板/配色卡 + 换一换 + 重新分析 + 下载成片；`Gallery.vue` 筛选/搜索/悬停预览/确认弹层/空状态。实测 build ✓、verify:all(--no-browser) ✓、verify:render ✓、verify:export 31.1s ✓、verify:export2 ✓、交互 QA 与移动端截图通过、console none；需求 v3.2 / 路线图 v1.13 / README 同步 |
| 基线 | `3acfd41` | 新模板「弹珠落片 · 霜玻风铃」 | 霜玻璃窗墙、钢轨挂钉、磨砂拨片、悬浮宋体歌词、肥皂泡弹珠、枫叶雨 |
| 第 6 轮前 | `6c161d0` 等 | 对齐 Vue/Vite 栈、文档回写；跟拍镜头；物理滑杆 | 弹簧阻尼云台 + 预判前视；重力/弹性/回摆滑杆 |
| 第 7–9 轮 | `98ce0ee` `ac4c494` `86515ee` `1a6efae` | 拨片位置/样式/场景多一点；固定拨片不摇摆；碰了就弹走；多角度让球到处弹；减少重力感；下落走之字、行云流水变幻莫测；参考图多样式；球和拨片绝不穿模 | 按字落片（一字一拍轻弹、快段台阶连击、暗亮状态机、去掉装饰拨片）；固定多角度拨片 + 之字四锚点；长阶梯/横排逐字路径 + 整句试排回滚；统一 88×44 玉瓷玻璃片 + 撞后发光 + 背面黑钢筋入墙 + 字刻片中央 |
| 为什么只有左右重复 | — | 「别人有长阶梯一直往右下角走一段」 | 句首探步 + 长阶梯走到底（`stairR/stairL` 轮换） |
| 第 10 轮 | `65f0393` | 坚持正中撞点；长边比球径窄很多；快段 0.24s 合并到 ~0.4s 并重排歌词时间 | 窄片 48×28（后加长到 66×28）；`topBall` 给长边正中约束；快段两两合并 + 5 句 36 字时间表 |
| 第 11 轮 | `63922bb` | 长方形长一点；要看到 3D 效果：拨片插在墙上、灯光阴影光影、真实材质（引擎不方便可换） | 66×28；Three.js 透视分层（z=0/46/120、CAM_D 1500）、钢筋垂直入墙 26px + 法兰/筋环/垫圈、VSM 软阴影 + ShadowMaterial、噪声 bump/roughness 磨砂材质；「不换引擎，在 Three.js 层做真三维」 |
| 第 12 轮 | `9cd7f7b` | 每片色彩可以不一样、有晶莹剔透感；下楼梯太规矩不自然，要看起来乱但乱中有序、节奏对得上；楼梯可有弧度也可直；间距角度不要每片一样；像人工插到墙上；不改既有规矩 | 每片专属色（`_frostRunColors`）+ 晶莹剔透彩玻材质 + 暗玉瓷/亮彩玻；有机排布（非量化落差、逐片倾角/拍距/微抖动、弧形长阶梯 / 波浪横排 / 两侧散落 / 快段之字、句首按行程选侧 + 两步前瞻）；zj ±4.5px 插深微差 |
| 第 13 轮（P0） | `0826c79` | 文档审查：验收口径矛盾、验收不可复现、控件与承诺冲突、场景/异常缺失、事实漂移、计划缺失 | v2.0 文档：分层容差口径（H3a/H3b）、支持范围（§2.5）、异常与降级（§2.6）、控件矩阵（§3.1）、可执行验收（§6）；代码：容量守卫（排不下拦截 + 恢复推荐值）、节拍 `sourceUrl` 重算与失败重试、marbleFrost 隐藏无效控件并只开放已验证档位（球 150–160 / 重力 680–720）、`scripts/verify/` 入库；新增 `docs/plan-marbleFrost.md` |
| 第 14 轮（P1-1） | `7b4f480` | 目标范围「相邻 ≥0.25s」是否可行、可行域形状、兜底默认档是否可用 | 新增 `verify:sweep` + §6.6：回调为慢段 ≥0.5s / 快段 ≥0.8s；确认 30–180s / 150 字 / 单句 20 字成立；发现 `fast` 长句穿模、小球穿模、兜底默认档不可行、守卫 150 字最慢 898ms 四项 P1-2/P1-4 前置 |
| 第 24 轮（v3.1 导出错误帧修复） | 本次提交 | 用户反馈：成片会闪出几张错误帧；要求排查原因并给出修复计划，确认后落地修复优化 | 定位根因：`exporter.js` 导出循环只清 interval、rAF 链永不停机，结束后持续 `engine.render(total)` 把共享画布重绘成终帧，污染同页后续导出成片（穿插终帧副本）与预览；修复：`done` 标志 + `cancelAnimationFrame` + `finally` 彻底清理 + `stream.getTracks().stop()`；捕获改为 `captureStream(0)` + 每帧显式 `requestFrame()`（不支持内核回退自动捕获），消除重复帧/重复时间戳；新增 `verify:export2`（`export-twice.mjs`）并接入 `verify:all`；实测第 1 次 WebM 30.9s/733 帧、第 2 次 MP4 31.1s/724 帧，`backwards=0 dups=0 injected=0`、errors none；`verify:all -- --no-browser` 通过；需求 v3.1 / 路线图 / README / TODO 同步 |
| 第 23 轮（发布与开源收尾） | `b9328e1` + 文档提交 | 确认发布上线、补真实歌曲样本、更新截图、开源 GitHub、做横竖宣传物料与发布文档 | 发布 functions+frontend 上线并修复线上白名单问题（原生 fetch 回退 + `diag`）；`samples/rhythm/` 7 首 CC0 样本 + `SOURCES.md`，`verify:rhythm --strict` 9/9 硬门槛过；截图 6 张 + 动画 `preview.webp`；`RepoStar.vue`、脱敏替换、GitHub 公开仓 + v0.1.0 Release + SSH 443 deploy key；`P10-music-reel` 横屏 41.7s / 竖屏 24.4s 成片、横竖封面、拼图与 5 份发布文档；新增 T10 与 O1–O5；需求 v3.0 / 路线图 v1.11 / TODO v1.2 同步 |
| 第 22 轮（T1–T7、T9） | 本次提交 | 按下一步建议逐个落地：上线可用性、真实素材泛化、产出兼容与工程化 | 新增 `docs/TODO.md`（T1–T9）；T1 平台 env 写入发音源白名单；T2 `functions/tts.ts` KV 按字缓存 + 修复响应头普通对象兼容 + 百度 Referer，`verify:tts` 13 项；T3 `verify:rhythm` 真实歌曲回归（内置 2 首 PASS，样本待补）；T4/T7 `config.voice` 开关/音量/多音字纠正 + 编辑器「单字念白」控件组，`verify:voice` 11 项；T5 `verify:long --audio` 真实 180s m4a：解码 310.7ms/堆 21.9MB 持平/导出 208.1s；T6 MP4 导出选项（Chrome 实测 32.1s、19.6MB、`ftypisom`）；T9 `verify:all` + `.github/workflows/verify.yml`；`verify:all` 全量通过（export 31.1s、errors none）；需求 v2.9 / 路线图 v1.10 / README 同步 |
| 第 21 轮（P1-4） | 本次提交 | 继续开发后续任务 + 新增 AGENTS.md 规则（需求变更须同步回写文档） | `marbleRun.analyzeRhythm` 保留 legacy 全频带拾取并新增低/中/高三频段 biquad 滤波加权融合稀疏补漏（`score ≥ 3.0dB`、间隔 ≥130ms 才补，demo 节拍表与 fixture 完全一致 52 拍）；新增 `scripts/verify/fixtures/rhythm-fixtures.mjs` 6 条夹具与 `verify-marble.mjs` 第十段 8 项；新增根目录 `AGENTS.md`；需求 v2.8 / 路线图 v1.8 / README 同步；`verify:marble`、`verify:long -- --export=0`、`verify:render`、`verify:export`、`vite build` 全通过 |
| 第 20 轮（P1-8） | 本次提交 | 用户新需求（参考视频）：每个拨片对应一个歌词字，弹一下拨片念一个字、节奏踩对；每个拨片旁边显示文字 | 新建 `functions/tts.ts`（`/api/tts?ch=` 百度/有道代理，返回 base64 JSON）、`web/src/render/voice.js`（按字缓存/解码/实时播放/离线排程）；`vite.config.js` 加 `/baidutts`、`/dictvoice` 同源代理兜底；`marblePhysics._onHit` 命中事件加 `text`；`Editor.vue` 预取 + `playHitSounds` 同步 `playVoice`；`exporter.renderMixedTrack` 预取全曲字音并在 `h.tMs` 与叮当声同时刻混入；`engine._drawFrostChars` 改为拨片旁白色衬线字；`verify:marble` 新增第九段 3 项；浏览器截图 `output/verify-frames/p17-*.png`（night/amber × WebGL/2D）确认旁字样式与无控制台报错 |
| 第 19 轮（P1-5 收尾） | 本次提交 | 继续优化项目：补齐 P1-5 剩余验证项并复核已知边界 | `scripts/verify/render-frames.mjs` 增加 2D 回退（强制 `_glassFailed`）+ night 配色抽帧，按画布亮度方差 >12 判非空帧、断言未走 WebGL，异常退出码 1；实跑通过（3 帧方差 41.9/42.6/43.5，logs none）；复核 night 可读、scatter 句跨度 763px 不再回中；需求文档 v2.6 / 路线图 v1.6 同步，`verify:marble`、`verify:long` 不涉及改动仅回归确认 |
| 第 18 轮（P1-7） | 本次提交 | 用户新需求（演示视频）：1）墙面固定金属轨道支架改变球轨迹、不会被击退和回弹；2）球飞行烟雾尾迹；3）撞拨片时背面迸发火花粒子，四散、随重力下落、落地前淡出 | `marbleRun.js` 新增 `RAIL_GEOM`/`railGeomFor`/`attachRunRails`/`tryPlaceRail`（demo 生成 2 个轨道：node 14「来」t≈11037、node 35「柔」t≈27834，节点/字数不变）；`marblePhysics.js` 新增轨道静态 OBB、`railHits`、两级弹射（`_kickToRail`→`_onRailHit`→`_kickRun(skipRail)`）、`trail` 轨迹采样；新建 `marbleFx.js`（`FROST_FX`/`spawnSparkBurst`/`sparkPoint`）；`engine.js` 新增 `_drawFrostRails`/`_drawFrostSmokeTrail`/`_drawFrostSparks` 并接入 WebGL 与 2D 回退；`verify:marble` 第八段 16 项全过，`verify:long -- --export=0`、`vite build` 通过；浏览器截图 `p15-*.png` 确认轨道/烟雾/紫粉火花在 WebGL 与 2D 回退可见、无 console 报错 |
| 第 17 轮（P1-6） | 本次提交 | 用户新需求：弹珠撞到钢琴拨片后，拨片被击退一下、由弹簧回弹复位；连杆上是 F 形金属架（底端插墙、两道横线装弹簧、末端螺丝插入拨片锁紧） | 修订 H5（拨片固定不动 → 静止基准 + 受击弹簧击退回弹）与 V6（钢筋 → F 形金属架）；`marblePhysics` 新增 `FROST_RECOIL` / `frostRecoilOffset`（解析欠阻尼响应，峰值 7.5px 封顶 8.5px，63ms 达峰、过冲 −3.0px、1400ms 复位），`state()` 输出 `paddles[].recoil` 与 `ballRecoil`（物理 x/y 与 OBB 不变）；`engine._marbleVisualState` 把偏移叠加到渲染坐标；`marbleGlass` 加 F 架（竖脊底端入墙法兰、两道横臂 + 4.5 圈螺旋弹簧 + 正面内六角螺丝垫圈，固定在墙上、弹簧随击退压缩）与 2D 回退同比例绘制，旧钢筋移除；编辑器提示同步；`verify:marble` 第七段 13 项全过（峰值 7.50px@63ms、过冲 −3.00px、复位 0、命中+66.7ms 首片 7.47px、OBB 不偏移、runWait 球随片位移）；浏览器截图确认 WebGL 与 2D 回退均渲染 F 架/弹簧/螺丝且无 console 报错；原有 5 段硬门槛与 `verify:long` 不退化 |
| 第 16 轮（P1-3） | 本次提交（`43005f4`） | 「继续」推进 P1-3：上传歌曲输入校验 + 长时长验收矩阵 + 180s 实测 | 抽出 `planRunTiming` 供布局与校验共用；新增 `marbleLimits.js`（曲长/字数/单句/行内实际字距规则 + 支持域错误码）；编辑器校验不通过不进入排布（引擎 `setMarbleBlocked` 空节点，不跑物理），上传页范围说明 + 预估提示；`verify:marble` 新增 P1-3 验收矩阵（9 类场景 + 静态上限）；新增 `verify:long`：180s/150 字冷布局 4.8ms、物理全程 86.1ms、721 帧抽帧均值 6.57ms/p95 11.1ms、弹珠屏幕范围 x 362–722 / y 651–775、JS 堆 9.9→21MB、导出 192.1s ≤270s |
| 第 15 轮（P1-2） | 「继续」推进 P1-2：物理真扩 + 球径比例缩放 + 自适应重排 + 修 P1-1 四项问题 | 去 `gEff` clamp（300–1400 真扩）；`cardGeomFor(R)` 比例几何（球 160 仍 66×28），2D/WebGL/五金/刻字/光晕随 `ch/28` 缩放；`validPlacement` 与物理起止接触点对齐（默认档穿透 1.85px→0px）；`dropCapOf` 防起跳向下穿片；修 `placeLine` 失败未回滚孤儿片；逐句 DFS 回溯 + 换侧探步 + 12 档放宽 + 两轮确定性预算；LRU 缓存 + 引擎逐帧缓存 + 守卫键缓存；编辑器放开球 80–260 / 重力 300–1400；`verify:marble` 重写档位矩阵（P0 回归 7 组 + P1-2 扩展域 11 组 + 必修回归 + 性能断言）；去 clamp 全网格复扫（§6.6） |

---

## 6. 验收基线与验证方法

**硬门槛（必跑，CI 可接）**：`bun run verify:marble` —— 纯布局 + 240Hz 物理模拟，不依赖浏览器，失败退出码 1。口径：布局层（零丢字、100% 命中、净空 ≥10px）+ 物理层（单步最大穿透 ≤2px，>2px 帧数为 0）+ 时序层（默认档 max ≤40ms / p95 ≤33ms）+ 五句样式符合基线。对「已知超范围档位」额外校验**禁止静默破片**：要么丢字 >0（被编辑器守卫拦截），要么满足全部门槛——不允许「没丢字但穿模/时序超标」被当成正常输出。

**按需（浏览器，需先 `bun run dev`）**：
- `bun run verify:long` —— P1-3 长时间轴（180s / 150 字 / 0.6s 慢拍）：引擎级实测冷布局、`simulateAll(180s)`、每 0.25s 抽帧耗时、弹珠屏幕范围（相机跟随）、JS 堆、真实导出 180s（≤1.5×曲长 = ≤270s）；`-- --export=0` 可跳过 180s 录制
- `bun run verify:probe` —— 布局探针，打印五句样式、逐字坐标与回退原因
- `bun run verify:render` —— 抽帧到 `output/verify-frames/`，打印 `frostBg`、命中数、每帧耗时、弹珠屏幕范围；并自动跑 2D 回退（禁用 WebGL）+ night 配色抽帧与方差检查（`run_2d-*.png` / `run_night-gl-hit.png`，空帧即失败）
- `bun run verify:export` —— 打开 `#/editor/id_demo_frost` 等节拍落库后走完整导出，保存 `output/marbleFrost-sample.webm`，判断导出耗时 ≤1.5×曲长
- `bun run verify:export2` —— **v3.1 同页连续导出回归**：不刷新页面连续导出两次（WebM → MP4，不支持 MP4 则 WebM 两次），保存 `output/marbleFrost-export-{1,2}.{webm,mp4}`，ffmpeg 抽帧断言片尾 1.5s 之前无终帧副本、PTS 不回退（同时校验 2D 混音与导出耗时）
- `bun run verify:browser` —— 连续跑 render + export

fixture：`scripts/verify/fixtures/demo.mjs`（歌词、球径、重力、物理参数）+ `demo-rhythm.json`（真实音频分析得到的 52 拍节拍表）。改音频或改 `analyzeRhythm` 后必须重录 fixture 并更新本节数字。

### 6.1 默认档实测（`verify:marble` 第一段）

| 指标 | 实测 | 门槛 |
| --- | --- | --- |
| 节点数 / 命中数 / 字数 | 36 / 36 / 36 | 必须相等（零丢字、全部命中） |
| 拨片间最小净空 | 13.81px | ≥10px |
| 命中时刻误差 | max 21.7ms、p95 20ms、mean 11.3ms | max ≤40ms、p95 ≤33ms |
| 物理穿透 | max 0px；>2px 帧 0；贴面帧 0（P1-2 对齐接触点后由 1.85px 降至 0） | max ≤2px、>2px 帧 = 0 |
| 五句样式 | stairR / row / scatter / fast / stairL | 与基线一致 |
| 布局耗时 | 冷 0.3ms（≤50ms）；命中缓存 0.02ms | 由 `verify:marble` 性能段断言 |

### 6.2 P0 回归档位实测（`verify:marble` 第二段）

| 组合 | 字数/节点/命中 | 净空 | 时序 max / p95 | 穿透 max | 结果 |
| --- | --- | --- | --- | --- | --- |
| 球 150 / 重力 680 | 36 / 36 / 36 | 30.13px | 25.8 / 20ms | 0px | PASS |
| 球 155 / 重力 680 | 36 / 36 / 36 | 15.84px | 21.7 / 20ms | 0px | PASS |
| 球 160 / 重力 690 | 36 / 36 / 36 | 14.00px | 21.7 / 20ms | 0.01px | PASS |
| 球 160 / 700 | 36 / 36 / 36 | 16.04px | 21.7 / 19.2ms | 0.06px | PASS |
| 球 160 / 710 | 36 / 36 / 36 | 16.22px | 21.7 / 19.2ms | 0px | PASS |
| 球 160 / 720 | 36 / 36 / 36 | 10.45px | 17.5 / 16.7ms | 0px | PASS |
| 球 155 / 重力 710 | 36 / 36 / 36 | 30.96px | 21.7 / 20ms | 0px | PASS |

> P1-2 比例几何让拨片尺寸随球径微小缩放（球 150/155 的 cw/ch 略小于球 160），净空数字与 P0 不同属预期；7 组全部满足默认档门槛，且穿透全部 ≤0.06px。

### 6.2b P1-2 扩展域代表档位实测（`verify:marble` 第三段，默认档门槛）

| 组合 | 字数/节点/命中 | 净空 | 时序 max / p95 | 穿透 max | 结果 |
| --- | --- | --- | --- | --- | --- |
| 球 80 / 重力 1000 | 36/36/36 | 37.13px | 25 / 13.3ms | 0px | PASS |
| 球 80 / 重力 1400 | 36/36/36 | 44.57px | 25 / 10ms | 0px | PASS |
| 球 120 / 重力 900 | 36/36/36 | 18.12px | 13.3 / 12.5ms | 0px | PASS |
| 球 150 / 重力 720 | 36/36/36 | 33.21px | 21.7 / 20ms | 0px | PASS |
| 球 160 / 重力 600 | 36/36/36 | 30.61px | 30 / 28.3ms | 0px | PASS |
| 球 160 / 重力 900 | 36/36/36 | 32.94px | 17.5 / 15.8ms | 0.1px | PASS |
| 球 160 / 重力 1400 | 36/36/36 | 33.88px | 25 / 10ms | 0px | PASS |
| 球 170 / 重力 680 | 36/36/36 | 27.82px | 25.8 / 24.2ms | 0px | PASS |
| 球 180 / 重力 1000 | 36/36/36 | 25.67px | 25 / 15ms | 0px | PASS |
| 球 190 / 重力 860 | 36/36/36 | 23.53px | 17.5 / 17.5ms | 0px | PASS |
| 无节拍兜底（rhythm=null） | 36/36/36 | 33.88px | 16.7 / 12.5ms | 0px | PASS |

必修回归（同脚本第四段）：
- 快段 20 字 × 5 句 @0.8s：100/100 命中、净空 91.11px、时序 8.3/8.3ms、穿透 0.01px → PASS（支持上限）。
- 快段 20 字 @0.6s：0/100 → **拦截**（无静默破片）；快段 10 字密集：0/22 → 拦截。
- 布局耗时（冷 / 命中缓存）：默认档 0.3ms / 0.02ms；sparse150 1.1ms / 0.02ms；dense150（默认参数排不下）7.9ms / 0.05ms；球 200/重力 680（排不下档位，最坏路径）145.7ms / 0.01ms；均返回浅拷贝且结果逐字一致。
- 全网格（§6.6）：dense150 通过组合 0 → 139（快段穿模与小球穿模已修）；fallback36 61 → 609（默认档 36/36）；sparse150 697 → 713；demo 248 → 499；mid150 0 → 15。

### 6.2c P1-3 上传歌曲验收矩阵实测（`verify:marble` 第六段，默认参数 球 160 / 重力 680）

| 场景（合成夹具，非真实音频分析） | 校验结果 | 布局+物理+时序（扩展档门槛） |
| --- | --- | --- |
| 默认档 demo（真实节拍 52 拍） | 通过（L1–L5：慢 800ms ×4、快 480ms ×1） | 36/36，见 §6.1（默认档门槛） |
| 慢歌 / 150 字满额（180s / 150 字 / 0.6s 慢拍 / 8 句 20×7+10） | 通过（各行实际字距 1155–1493ms） | 150/150 命中 150，净空 85.44px，时序 max 47.5ms / p95 8.3ms，穿透 0.01px → PASS |
| 快歌（180s / 150 字 / 0.4s 快拍） | 不支持：8 条 `E_FAST_LONG_DENSE`（快段长句 ≥10 字 <0.8s） | 不进入排布 |
| 纯钢琴（弱节拍 1.2s 稀疏慢拍 / 30s / 36 字） | 通过（各行实际字距 735–1085ms） | 36/36，净空 54.78px，时序 max 51.7ms / p95 40ms，穿透 0px → PASS |
| 人声清唱（0.8s±80ms 不规则慢拍 / 30s / 36 字） | 通过（各行实际字距 734–875ms） | 36/36，净空 33.88px，时序 max 15.8ms / p95 14.7ms，穿透 0px → PASS |
| 无歌词（30s / 0 字） | 通过（0 字放行） | 不排片，仅背景与粒子 |
| 单句 20 字（30s / 1 句 20 字 / 0.8s 慢拍） | 通过（实际字距 1470ms） | 20/20，净空 148.32px，时序 8.3/8.3ms，穿透 0px → PASS |
| 慢段密集段（20 字占 12s、约 0.6s/字、句间无空档） | 不支持：`E_SLOW_LONG_DENSE`（行内实际字距 0.60s < 0.7s） | 不进入排布（实测确认 10/30 字丢字） |
| 0.8s 快段（5 句 × 20 字 @0.8s） | 通过（每行 800ms） | 100/100，净空 91.11px，时序 8.3/8.3ms，穿透 0.01px → PASS |
| 静态上限（200s / 151 字 / 单句 21 字） | 不支持：`E_DURATION_OUT` / `E_TOTAL_CHARS`+`E_LINE_CHARS` / `E_LINE_CHARS` | 不进入排布 |

> 校验阈值来自边界探测（1.2s 固定慢拍、0.4s 快拍、0.8s 长句快拍、11 字以内短句等逐组合测 runCase），按「已实测通过」保守取值；未实测过的组合即使偶然可排也不写入承诺，仍在边界内由容量守卫兜底。

### 6.3 已知超范围档位（编辑器未承诺的组合；`verify:marble` 第五段校验「拦截或全门槛合格」）

| 配置 | 节点/字数 | 穿透 max（>2px 帧） | 时序 max | 处理 |
| --- | --- | --- | --- | --- |
| 球 200 / 重力 680 | 24/36（丢 12） | 0px（0） | 20.8ms | 拦截（全网格中 200 无任何通过组合） |
| 球 260 / 重力 1400 | 26/36（丢 10） | 0px（0） | 16.7ms | 拦截（demo 下 220–260 均不可行；sparse150 下 260 可过） |
| 球 160 / 重力 300 | 10/36（丢 26） | 0px（0） | 25ms | 拦截（低重力弧线过平、横向排不下） |
| 快段 10 字密集（22 字，0.22s） | 0/22（丢 22） | — | — | 拦截 |
| 快段 20 字 × 5 句 @0.6s | 0/100 | — | — | 拦截（快段支持门槛为 ≥0.8s） |

### 6.4 浏览器验证实测（2026-12-20，桌面 Chrome headless）

- `verify:render`：`frostBg=true`、`hits=36`、30 帧均值 2.50ms/帧（≈400fps，1080×1920）、弹珠屏幕范围 x 398–610 / y 658–755（H=1920）、无 console 报错；P1-5 补强后：2D 回退 + night 三帧方差 41.9/42.6/43.5（均值 102–102.7，>12 门槛）通过，30 帧均值 3.67ms/帧（Headless SwiftShader 波动），`run_2d-rest/hit/late.png`、`run_night-gl-hit.png` 可见 F 架/轨道/火花且字清晰，`logs: none`
- `verify:export`：节拍表落库 `{beats: 52, fast: 19, sourceUrl: true}`；导出耗时 31.1s（门槛 ≤45s）；产物 `output/marbleFrost-sample.webm`（vp9，14,943,937 bytes）；无报错
- 编辑器守卫实测：把 demo 配置的 `ball.size` 改为 200 → 横幅「只能排下 27 / 36 个字」、导出按钮禁用、舞台遮罩「排不下：27 / 36 字」；点「恢复推荐值」→ 球 160 / 重力 680、遮罩消失、导出恢复可用
- marbleFrost 控件实测（P0 记录）：右侧只剩生效控件（圆角 0–9、字号 28–64、球大小、重力等），弹性 / 回摆 / 不透明度 / 随机倾角 / 摆动幅度 / 排布 / 描边均不显示
- P1-2 浏览器冒烟（headless Chrome，引擎级，未改用户作品数据）：球 160/680、80/1400、120/900、260/1400、200/680、140/600 六档均无 console 报错、WebGL 玻璃层正常、逐帧渲染 ~1.0–1.1ms/帧；球 80/1400 与 260/1400 截图可见拨片/字/五金随球径等比例缩放、排不下的档位节点数不足由守卫逻辑拦截；编辑器页面滑杆 min/max 与提示文案由代码审查 + `vite build` 通过确认（编辑器交互未在真实作品数据上复测，避免触发草稿自动保存）

- P1-7 浏览器实测（headless Chrome，demo 球 160 / 重力 680 / 36 字；截图 `output/verify-frames/p15-*.png`）：
  - 轨道 2 个（node 14「来」@11037ms、node 35「柔」@27834ms）；球按 `node12→轨道14→node14` 折线命中，railHits 2/2 且位于上一片与目标片命中之间；全部 36 片仍命中，最大时序误差 21.7ms（≤40ms）；轨道物理体受击后零位移
  - 烟雾尾迹采样 700 点（t 15481–28393ms，时间单调）；`p15-rail0-80.png` / `p15-rail0-200.png` 可见球后方青蓝烟团与墙上浅蓝斜纹轨道；`p15-spark-120.png` / `p15-spark-320.png` / `p15-spark-700.png` 可见拨片背面迸出紫粉发光火花并向下四散淡出；2D 回退 `p15-2d-rail.png` / `p15-2d-spark.png` 同样可见轨道与火花；无 console 报错
- P1-6 浏览器实测（headless Chrome，demo 球 160 / 重力 680 / 36 字）：
  - 引擎级关键帧（直接 `ReelEngine.render`）：首片命中前 `recoil=0`；命中 +40ms `recoil=6.32px`；+70ms（实际步进 66.7ms）`recoil=7.47px`；+160ms `−0.46px`（过零）；+1500ms 复位到 0（另一片残余 0.14px 属前一拍）；第 3 片（t≈1997.5ms）与第 11 片（t≈8397.5ms）命中 +70ms 同样达 7.47px；无 console 报错
  - 截图 `output/verify-frames/p14-rest.png`、`p14-hit0-40.png`、`p14-hit0-70.png`、`p14-hit0-160.png`、`p14-hit0-1500.png`、`p14-hit2-70.png`、`p14-hit10-70.png`：可见 F 形金属架竖脊（左侧+底端入墙法兰）、两道横臂上的螺旋弹簧、拨片正面两颗带深色垫圈的内六角螺丝；受击帧拨片相对固定墙架沿法线后移
  - 2D 回退（强制 `engine._glassFailed=true`）：`p14-2d-rest.png` / `p14-2d-hit70.png` / `p14-2d-hit1500.png`，`recoil` 0 / 7.47 / 0，F 架/弹簧/螺丝按 `k=ch/28` 同比例绘制
  - 编辑器提示实测：`#/editor/id_demo_frost` 显示「每片拨片由墙上的 F 形金属架（两道横臂 + 螺旋弹簧 + 螺丝锁紧）固定，被弹珠撞到会沿法线击退一下、再由弹簧回弹复位（不摆动、不旋转）」；无 console 报错
- P1-3 浏览器实测（headless Chrome）：
  - 编辑器输入校验（`id_demo_frost`，`page.route` 拦截 PUT 不改库）：初始无拦截、导出可用；把第 1 句改为 21 字 → 横幅列出「单句不能超过 20 字」「快段字间隔 0.28s < 0.8s（≥10 字）」、舞台遮罩「输入超出支持范围」、导出按钮禁用；恢复原句 → 横幅消失、导出恢复可用；无 console 报错。截图 `output/verify-frames/p13-editor-input-blocked.png` / `p13-editor-input-ok.png`
  - 上传页（`#/composer?mode=upload`）：静态说明含 30–180s / ≤150 字 / 单句 ≤20 字；选择 30.0s 示例音频并贴 21 字句 → 预估提示「若使用霜玻风铃模板：单句不能超过 20 字…」；截图 `output/verify-frames/p13-composer-hint.png`
  - `bun run verify:long`（180s / 150 字 / 0.6s 慢拍 / 球 160 / 重力 680）：冷布局 4.8ms、节点 150/150；`simulateAll(180s)` 86.1ms / 150 次命中（240Hz 全程约 43200 步）；WebGL 玻璃层就绪；抽帧 721 帧（每 0.25s，先预热 1 帧）均值 6.57ms/帧、p95 11.1ms、最大 98.1ms；相机跟随弹珠屏幕范围 x 362–722 / y 651–775（画布 1080×1920，未出画）；JS 堆 9.9MB → 物理全程后 11.3MB → 抽帧后 17.2MB → 导出后 21MB（total 32.2MB）；真实导出 180s 用时 192.1s（门槛 ≤270s）、产物 VP9 WebM 79.3MB、进度到 1、无 console 报错

- P1-8 浏览器实测（headless Chrome，demo 36 字 / 32 个不同字；截图 `output/verify-frames/p17-{night,amber}-{gl,2d}-{rest,hit,late}.png`）：32/32 字的发音字节均拉取并解码成功（7488–10080B，约 0.43s/字，全部走 `/baidutts` 代理兜底）；`renderMixedTrack` 离线混音单字峰值 0.157；每字命中事件 `text` 与旁字一致（如 #2「落」）；WebGL 与 2D 回退、night 与 amber 配色下旁字均为白色衬线字并浮在拨片上方/旁，命中态带柔光；页面无 console 报错。

### 6.4b P1-4 多频段节拍分析实测（`verify:marble` 第十段，2026-12-21）

夹具：`scripts/verify/fixtures/rhythm-fixtures.mjs`（确定性合成 PCM，22.05kHz 单声道；`verify:marble` 每次重跑断言计数区间、快慢标记、严格递增、`beatPeriod ∈ [160,1300]ms` 与确定性）。

| 夹具 | 期望 | 实测 |
| --- | --- | --- |
| 慢快慢钢琴（5+12+4 个起音） | 18–24 拍且含快段 | 21 拍，fast=10，beatPeriod 300ms |
| 人声清唱（10 字，0.7s/字） | 8–12 拍且无快段 | 10 拍，fast=0，beatPeriod 700ms |
| 鼓点+钢琴混合（8 组） | 8–16 拍 | 13 拍，fast=10，beatPeriod 570ms |
| 纯低鼓（8 记，0.92s/记） | 7–9 拍且无快段 | 8 拍，fast=0，beatPeriod 920ms |
| 稳态低频铺底 + 高频起音（5 个 4kHz） | 4–7 拍（多频段补漏） | 5 拍（legacy 单独 0 拍，融合补回 5 拍），fast=0，beatPeriod 1100ms |
| 无明显节拍氛围曲（平稳和弦） | ≤2 拍（走均分兜底） | 0 拍，fast=0，beatPeriod 650ms |

- demo 真实音频（`public/assets/audio/piano-slow-fast.m4a` 解码为 44.1kHz 单声道）：分析 52 拍 / fast 19 / beatPeriod 790ms（与 `demo-rhythm.json` 完全一致，耗时约 72ms）；实时节拍表排布 36/36 命中、max 21.7ms、轨道 2 个，基线未漂移。

### 6.4c 真实歌曲节拍回归实测（T3，`verify:rhythm`，2026-12-21）

脚本：`scripts/verify/rhythm-samples.mjs`（ffmpeg 解码为 44.1kHz 单声道 f32le → `analyzeRhythm` → 用完整节拍表 + 固定 22 字回归歌词（句窗口按真实节拍四分位切分）跑 `runCase`）。硬门槛：落片不丢字、全部命中、穿透 max ≤2px；时序 max ≤80ms 记 PASS，>80ms 记 WARN。

| 样本 | 时长 | 拍数 | 快段 | 拍距 | 分析 | 落片 | 命中 | 时序 max | p95 | 穿透 max | 结果 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mdn-multitrack-bass.mp3` | 80.3s | 311 | 298 | 190ms | 172ms | 22/22 | 22/22 | 87.5ms | 55.8ms | 0px | WARN |
| `mdn-multitrack-clav.mp3` | 83.3s | 311 | 294 | 220ms | 174ms | 22/22 | 22/22 | 84.2ms | 25.0ms | 0px | WARN |
| `mdn-multitrack-drums.mp3` | 83.3s | 367 | 367 | 200ms | 214ms | 22/22 | 22/22 | 77.5ms | 30.0ms | 0px | PASS |
| `mdn-multitrack-horns.mp3` | 83.3s | 295 | 282 | 230ms | 212ms | 22/22 | 22/22 | 90.0ms | 32.5ms | 0px | WARN |
| `mdn-multitrack-leadguitar.mp3` | 83.3s | 330 | 324 | 230ms | 226ms | 22/22 | 22/22 | 77.5ms | 39.2ms | 0px | PASS |
| `mdn-outfoxing.mp3` | 97.4s | 363 | 361 | 250ms | 251ms | 22/22 | 22/22 | 95.0ms | 27.5ms | 0px | WARN |
| `mdn-viper.mp3` | 40.9s | 209 | 207 | 170ms | 105ms | 22/22 | 22/22 | 35.8ms | 32.5ms | 0px | PASS |
| `public/assets/audio/demo.m4a`（内置） | 30s | 113 | 109 | 220ms | 75ms | 22/22 | 22/22 | 77.5ms | 45.0ms | 0px | PASS |
| `public/assets/audio/piano-slow-fast.m4a`（内置） | 30s | 52 | 19 | 790ms | 76ms | 22/22 | 22/22 | 71.7ms | 18.3ms | 0.1px | PASS |

- `samples/rhythm/` 现有 7 首真实样本（来源 `mdn/webaudio-examples`，CC0-1.0，清单见 `samples/rhythm/SOURCES.md`，音频不入库），连内置 2 首共 9 首，**硬门槛（不丢字 + 全命中 + 穿透 ≤2px）9/9 通过**，5 PASS + 4 WARN。WARN 均为 300+ 拍密集快歌时序 max 超 80ms 观测线（84–95ms，p95 仍 25–55.8ms）；真实歌曲歌词句窗口为四分位近似对齐（非精确 LRC），故时序只作观测阈值 80ms，不套用 demo 的 40ms 硬门槛。新增 follow-up **T10**（快歌命中时序优化，见 TODO）。

### 6.4d 180s 真实编码音频解码与导出实测（T5，`verify:long -- --audio=/assets/audio/long-180s.m4a`，2026-12-21）

- 样本：`long-180s.m4a` 由 `piano-slow-fast.m4a` 循环拼接 6 次生成（AAC 128k / 44.1kHz / 180.0s / 2.86MB，gitignore 不入库）。
- 实测：Chrome `decodeAudioData` 解码 **179.88s / 48000Hz / 2ch**，耗时 **310.7ms**，JS 堆 21.9MB → 21.9MB（无膨胀）；`simulateAll(180s)` 150 次命中；抽帧 721 帧均值 **11.08ms/帧**（p95 17.5ms，最大 157.3ms）；真实导出 **208.1s**（≤270s PASS）、产物 78.5MB VP9、进度 1.0、JS 堆导出后 23MB、无控制台报错（需 `bun run dev` + `bun run serve` 同时在跑，否则作品封面 8787 资源会报连接拒绝）。

### 6.4e 念白偏好与 MP4 导出浏览器实测（T4/T6/T7，2026-12-21）

- 编辑器「单字念白」控件组：开关 + 念白音量滑杆 + 多音字纠错输入；导出格式下拉 WEBM / MP4（Chromium 159 两者均可用）。
- 输入「夜=叶」触发 `/api/tts?ch=叶`（预取走纠正后的同音字）；清空后恢复。
- MP4 导出：选 MP4 点导出，32.1s 完成，产物 19.6MB、`video/mp4;codecs=avc1.42e01e,mp4a.40.2`、文件头 `ftypisom`、无控制台报错；产物样例 `output/marbleFrost-mp4-ui.mp4`。
- 本地云函数（`bun run serve` 8787）：`GET /api/tts?ch=窗` 首次 `{ok:true,source:"baidu",cached:false}`，第二次 `{ok:true,cached:true}`（KV 命中）。

### 6.4f 导出错误帧排查与修复实测（v3.1，2026-12-21）

- **现象**：`.adep/sim/storage/local/videos/id_demo_frost.mp4`（932 帧，04:23 导出）在第 0/7/23/34/38/40/46/48/52/57… 帧反复闪出同一张「终帧」（弹珠停在最后一个字「柔」，只剩「温 那 是」几片），与同批导出的 `id_demo_frost-cover.jpg`（末帧快照）逐像素距离 ≈1.15/255（JPEG 噪声级）；早 1 分钟导出的同曲 `.webm`（793 帧）扫描 0 处异常——即 MP4 不是根因，只是同页第二次导出。
- **复现**（无头 Chromium 159，`#/editor/id_demo_frost`）：同页首导 MP4：806 帧 0 异常；同页先 WebM 再 MP4 的第 2 次导出：911 帧中 398 帧为终帧副本；用条码帧号画布做最小复现，第 2~8 次导出出现 `当前帧号 + 约 108` 的「未来帧号」并持续递增，证实是**上一轮导出残留 rAF 循环**仍在对同一画布调用 draw/render（而非编码器问题）；给 rAF 加停止标志后连续 3 次导出异常 0。
- **修复后验收**（`bun run verify:export2`，Chromium 159 headless）：第 1 次 WebM 30.9s / 13.4MB / 733 帧；第 2 次 MP4 31.1s / 17.8MB / 724 帧；两次均 `backwards=0 dups=0 injected=0`，console errors none（原 avc1 codec description 告警与 ffmpeg `non monotonically increasing dts` 告警均消失）。
- **回归**：`bun run verify:all -- --no-browser` 全通过（tts 13 项 / voice 11 项 / marble 全段 / rhythm 9 首硬门槛 9/9 / build 1.20s）。

### 6.4g 全站界面重构「Aurora Glass」实测（v3.2，2026-12-21）

- **构建**：`bunx --bun vite build` ✓（58 modules，CSS 54.04kB，JS 1.07MB，built ~1s）。
- **回归**：`bun run verify:all -- --no-browser` ✓（tts 13 项 / voice 11 项 / marble 全段 / rhythm 9/9 / build）；`bun run verify:render` ✓（WebGL 36/36 命中、6.30ms/帧，2D 回退 + night 方差 42.3/43.1/44.2）；`bun run verify:export` ✓（31.1s ≤45s，saved webm 14,006,474 bytes）；`bun run verify:export2` ✓（WebM 30.9s/741 帧、MP4 31s/738 帧，`backwards=0 dups=0 injected=0`）。
- **交互 QA**（Playwright headless Chromium，1440×900 与 390×844）：空格切换播放 `playing true→false`；F/Esc 进出沉浸预览；点击歌词时间芯片 → toast「第 2 句起点已设为 0:01」；「换一换」随机配色；增删歌词 5→6→5；点击时间轴跳到 `0:18`；上传模式选择 `demo.m4a` 显示「30.0s · 713 KB」+ 波形；作品库删除确认弹层可取消/确认后卡片消失并 toast「已删除作品」；导出成功截图确认礼花飘落、`下载成片` 按钮 visible、吉祥物气泡「成片出炉啦！WEBM 已就绪，点右上角下载吧～」、成功 Toast「成片已导出并保存」；移动端 390px 顶栏单行、首页手机舞台完整、编辑器/作品库无横向溢出；全站 console errors / warnings 均为 none（四个页面外层统一 `.page-root` 单一根节点后 Vue Transition 告警清零）。
- **数据清理**：QA 临时创建的作品（「导出礼花 QA」「UI 删除 QA」）已删除，作品库恢复为 6 个既有作品（`id_demo_frost` + 风铃挂卡终验 + 4 份草稿）。

### 6.4h 前端 AI 配置弹窗与一键示例作品实测（v3.4，2026-12-21）

- **单测**：`bun run verify:ai`（`scripts/verify/verify-ai-config.mjs`，41 项）✓——5 字段元数据/帮助/申请链接、配置校验（空 base、非 http(s)、javascript: 伪协议、provider=none、未知服务商、去尾斜杠、默认模型）、env 与用户优先级、**用户自带 base 时不串用站点 `MUSIC_API_KEY`**、`songs.ts` 的 `PROVIDER_NONE`/400/用户配置生成/回存/不落库 Key、`provider-test`（404 可达 / 401 鉴权失败 / ECONNREFUSED UNREACHABLE）、`status` 续查。
- **浏览器端到端**：`BASE_URL=http://127.0.0.1:8791 bun scripts/verify/verify-ai-config-ui.mjs`（`scripts/verify/verify-ai-config-ui.mjs`，33 项）✓，截图 `output/verify-ai/`：桌面 1440×900 首页主按钮「一键体验示例作品」→ 进编排台（模板「弹珠落片 · 霜玻风铃」/ 5 句 36 字 / `36 / 36` 片就位 / 52 拍）；音乐台状态条「尚未配置」→ 点「配置 AI 服务」弹窗（5 个 env 徽标、5 个 https 申请链接、Key 旁 MiniMax 开放平台申请页）；悬浮 `?` 显示教程；填本地 mock 桥接（`/suno/generate` + `/suno/feed/mock_task_1`）→「测试连接」返回「地址可达…HTTP 404」→ 保存后 localStorage 持久化、刷新回显、状态条变「AI 服务已配置」；点生成 → mock 收到 `Authorization: Bearer test-key`、`model=mock-model`、提示词含「测试风格」→ 歌曲卡 → 进编排台；未配置站点点生成自动弹窗（提示不再提环境变量）+ 弹窗底部一键示例；移动端 390×844 弹窗宽 362px 不溢出、点按 `?` 教程整行显示不越屏、移动端一键示例进入编排台 `36 / 36` 片就位；console errors 0。
- **回归**：`bun run verify:all -- --no-browser` ✓（verify:ai + tts 13 + voice 11 + marble 全段 + rhythm 9/9 + build）；`bunx tsc --noEmit` 新增代码 0 错误（仅 `functions/tts.ts:23`、`functions/videos.ts:168` 两处既有报错）。
- **线上发布（2026-12-21）**：`bun --bun adep publish --only functions`（5 函数更新：assets v2 / lyrics v2 / songs v3 / tts v6 / videos v3）+ `--only frontend`（`site/index.html` + `index-GWQRGPVL.js` + `index-5W4apkim.css` + 音频/背景共 7 文件）；线上 https://music-reel.adep.top 复验（Playwright 桌面 1440×900 + 移动端 390×844，截图 `output/verify-ai/prod-*.png`）：顶栏「AI 配置」可见；首页「一键体验示例作品」→ 编排台 `36 / 36` 片就位（二次点击复用同一示例 id）；音乐台「尚未配置 AI 音乐服务」→ 弹窗 5 字段 env 徽标 + 5 个申请链接、悬浮/点按 `?` 教程可见；填本站地址点「测试连接」→ 云端返回「地址可达 · HTTP 200」（验证平台 `globalThis.fetch` 出网回退可用）；保存后状态条变已配置；清空后点生成 → 真实 `PROVIDER_NONE` 自动弹窗且提示不提环境变量 → 弹窗底部一键示例进编排台；移动端弹窗宽 374px 不溢出、点按教程不越屏、一键示例 `36 / 36` 片就位；console errors 0（首跑一次瞬时 504，复跑消失）。接口 curl：`POST /api/songs/provider-test` → `{ok:true,reachable:true,status:200,message:"地址可达 · HTTP 200"}`、`POST /api/songs/generate`（无配置）→ `{ok:false,code:"PROVIDER_NONE",message:"还没有配置 AI 音乐服务。…"}`、`POST /api/songs/status {id:"nope"}` → 404 `NOT_FOUND`。

### 6.4i 第 3 轮线上大文件与体验项实测（v3.8，2026-12-21）

- **本地（最终代码）**：`bun run verify:all`（含浏览器段）全通过：浏览器抽帧（WebGL + 2D 回退 + night）通过；端到端导出 31.1s（14,231,716 字节 webm，errors: none）；同页连续导出 webm 31.1s / mp4 31.1s（`frames=746/733 pts=746/725 backwards=0 dups=0 injected=0`，errors: none）；`verify:isolation` 66 项通过；本地 `functional.mjs` 25/25 PASS（D1–D4 全 PASS）、errors []；本地 `capture.mjs` 20 张截图、overflow [] / errors []；本地 8787 `prod-e2e.mjs` 预演（在 Blob/字节缓存复用优化前）：`--case=export`（导出 31.5s / 14.25MB / 5 片 / 作品库播放 + 下载一致）与 `--case=big`（10.09MB WAV 上传 3.5s / 4 片 / 试听 blob 60s / 导出 62.8s / 28.77MB / 10 片 / 下载一致）均通过。
- **线上 `https://music-reel.adep.top`**（`adep db migrate` 生产库增 2 列；`adep publish --only functions` 更新 audio/songs/videos；`--only frontend`）：
  - `prod-e2e.mjs --case=export`：导出 **47.7s** → 14,118,998 字节（webm/vp9/1080×1920/opus/29.9377s，5 片）；作品库 `blob:` 播放（组装 83.2s，`readyState=4`、`duration=29.9`）→ 下载 **0.2s**、大小与导出逐字节一致；errors []。
  - `prod-e2e.mjs --case=big`（10.09MB / 60s WAV）：上传 **15.7s**（4 片，进度「正在分片上传… i/4」）→ 试听组装 80.8s（`duration=60`，播放中）→ 编排台「节拍已对齐 · 104 拍」→ 导出 **106.7s** → 28,877,174 字节（10 片，59.9035s）→ 作品库播放（组装 176.4s、`duration=59.9`）→ 下载 0.2s、大小一致；errors []。
  - `functional.mjs` 线上 **25/25 PASS**、errors []（D1–D4 全 PASS，D4 `hits=[]`）；`capture.mjs` 线上 20 张截图、overflow [] / errors []。
- **平台实测备注**：`/api/audio` 线上 `via: "range"`（`songs/id_dd3edd863e48cf2a994f.mp3` 32B 探测 `total=5242880`）；128KB 分片单次 ≈0.2–0.8s，1MB ≈8–10s（易 504），并发 8 路会排队反慢，改「原生 fetch 优先 + 128KB + 并发 6 + 4 次尝试」后稳定；本机走查环境经网关有效吞吐约 200KB/s，故作品库大分片组装耗时偏长（详见 risk 与 `docs/reviews/round-3-result.md` §6）。R3-09 清理后 prod `visitor_id IS NOT NULL` 行数为 0（`videos=9 / songs=12` 均为历史无主行），存储无 `up_*.part*` / `*.res.part*` 残留。

### 6.4j 第 4 轮体验与性能优化实测（v3.9，2026-12-21）

- **本地（最终代码）**：
  - `bun run verify:ux` **42 项通过**（friendlyError 映射不漏英文；并发 3 路乱序完成合并；502 重试 2 次后成功、4xx 不重试；`onProgress` 单调递增；≤3MB 仍单次上传；`request()` 网络错误 `NETWORK_ERROR` / 2xx 非 JSON `BAD_RESPONSE` / HTTP 502 归一）。
  - `bun run verify:all` 全量通过（EXIT=0）：verify:ai 41 / verify:isolation 66 / verify:ux 42 / tts 13 / voice 11 / marble 16+3+8 / rhythm 5/9 / build；浏览器段抽帧（WebGL + 2D 回退 + night）通过；`verify:export` 31.1s（14,038,051 字节，errors none）；`verify:export2` 31.1s / 30.6s（`frames=731/731 pts=731/731 backwards=0 dups=0 injected=0`，errors none）；最终 Editor 微调（预置 `uploadTotal`，切阶段即显示「上传成片 0/n」）后单跑 `bun run verify:export` 31.1s（14,092,472 字节，errors none）。
  - 本地 `functional.mjs` **30/30 PASS**、errors []：E1 打开作品库 `audioReqsOnOpen=0`、`srcKinds=["",""]`、`perfAudio=0`；E2 悬停出现「正在加载成片…」；E3 仅悬停卡片组装为 `blob:`、未悬停卡片仍为空、共 2 次 `/api/audio`、加载提示消失；E4 下载按钮观测到「下载中…」「下载中 50%」，文件 `reel.webm`；E5 关闭 AI 弹窗后 `activeIsBtn=false`、`focusVisible=false`、`outlineStyle=none`。`capture.mjs` 20 张截图、overflow [] / errors [] / transient []。
- **线上 `https://music-reel.adep.top`**（本轮无云函数 / DB 改动，仅 `bunx --bun vite build` + `adep publish --only frontend`，最终包 `index-Demxncy6.js`）：
  - 线上 `functional.mjs` **30/30 PASS**、errors []（E1–E5 全 PASS；E4 seenLabels `["下载中…","下载中 50%","下载"]`；E5 `activeTag=BODY.`、`focusVisible=false`、`outlineStyle=none`）。
  - 线上 `capture.mjs` 20 张截图、overflow [] / errors [] / transient []。
  - 线上 `prod-e2e.mjs --case=export`（最终前端，`ok=true errors []`）：导出 **47.5s** —— `渲染中 0% / 25% / 50% / 75%`（切上传阶段 33.2s）→ `上传成片 0/5 → 3/5 → 4/5 → 5/5`（5 片 14.0MB 上传 **14.3s**）→ `导出视频`；成片 **13,995,549 字节**（webm/vp9/1080×1920/opus/29.9488s，5 片 `adep.top`）；作品库打开 `audioReqsOnOpen=0`（无预取）、悬停出现「正在加载成片…」、组装 82.9s 后 `blob:` 播放（readyState 4、duration 29.9、currentTime 1.16）、下载 0.2s 与导出逐字节一致（14MB 下载文件已校验后删除，不入库）。
  - 线上 `prod-e2e.mjs --case=big`（10.09MB / 60s WAV）：上传 **14.6s**（4 片并发 3 路，进度 `正在分片上传… 3/4 → 4/4`）→ 试听与「节拍已对齐 · 104 拍」→ 导出 **92.4s**（渲染至 61.3s；上传 10 片 28.8MB ≈ 31s；该次运行早于 `uploadTotal` 预置微调，首片完成前显示「保存成片…」，微调后立即显示 `上传成片 0/n`）→ **28,834,484 字节**（59.8818s，10 片）→ 作品库 `audioReqsOnOpen=0`、悬停组装 170.3s 后 `blob:` 播放、下载 0.4s 大小一致。
  - 上传耗时说明：线上走查环境为上行带宽受限（14.1MB/5 片 ≈14.3s、10.09MB/4 片 ≈14.6s、28.8MB/10 片 ≈31s，约 0.9–1.0MB/s），并发 3 路与第 3 轮串行（~16s / 15.7s）总时长基本持平；并发 + 重试的收益主要在网络抖动容错与乱序合并（单测覆盖）。
  - 过程记录：首轮线上 functional 出现一次 `/api/tts?ch=柔` 504（平台函数超时，语音层按设计静默降级）并因 A5 脚本在弱网下抢跑导致后续步骤超时；已把 A5 改为等「去编排」出现并 `waitForURL(/#\/editor/)`，重跑 30/30。
  - 清理：删除本轮走查在 prod 产生的 `visitor_id IS NOT NULL` 行（videos 29 / songs 29）及存储对象 42 个（`videos/*.res.part*`、`videos/*-cover.jpg`、`songs/id_*`、`songs/up_2df956aec33feea48d3bed6e.part*`）；清理后 `videos=9 / songs=12`（均为历史无主行），存储无 `up_*.part*` / `*.res.part*` 残留。

### 6.5 构建与手工检查

- `bun run build` 通过（chunk >500kB 警告属正常）
- `bun run dev` 后打开 `http://127.0.0.1:5173/#/editor/id_demo_frost` 预览 / 导出
- 转 mp4：`cd output && ffmpeg -y -loglevel error -i marbleFrost-sample.webm -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p -movflags +faststart -c:a aac -b:a 160k -r 30 marbleFrost-sample.mp4`

### 6.6 容量探测（`verify:sweep`，2026-12-21 去 clamp 复扫）

- **命令**：`bun run verify:sweep`（默认 5 个核心场景：demo / sparse150 / mid150 / dense150 / fallback36，顺序约 5–6 分钟）；`bun run verify:sweep -- --only=gap550` 等单跑；`--out=` 指定报告文件，默认写 `output/verify-sweep/report-*.md`（不进 git；本次报告 `output/verify-sweep/report-p12.md`）。
- **网格**：球 80–260（步进 10）× 重力 300–1400（步进 20）= 1064 组/场景；先布局（节点=字数且净空 ≥10px），再对通过者跑 240Hz 物理 + 时序（demo 默认档门槛，其余扩展档）。**P1-2 已去掉 `gEff` clamp，重力轴全轴真实生效**。
- **全网格结果**：

| 场景 | 布局通过 | 物理+时序通过 | 布局耗时 均/最大 | 备注 |
| --- | --- | --- | --- | --- |
| demo 36 字（默认档门槛） | **553（52.0%）** | **499（46.9%）** | 64.4 / 241ms | 球 80–120 全重力可过（80/90/100 需重力 ≥440–480）；150–180 中高重力可过（球 160 布局 ≥540、物理 ≥560；球 180 ≥680）；球 190 仅 860/1200/1220；200 为 0、210 仅 1400、220–260 为 0 |
| sparse150 180s / 150 字 / 慢歌（句间 22s，节拍 0.6s） | **844（79.3%）** | **713（67.0%）** | 14.2 / 337ms | 球 80–260 全覆盖，重力下限随球增大：球 80 全重力、球 160 ≥480、球 200 ≥620、球 260 ≥820（物理需 ≥820–860 或 1200–1320 两段） |
| fallback36 无节拍均分（demo 词，默认档门槛） | **644（60.5%）** | **609（57.2%）** | 56.2 / 233ms | 默认球 160/重力 680 布局与物理均通过（36/36）；球 80–260 均可行（门槛从球 80 的 320 升到球 260 的 940–960/1320–1400） |
| mid150 150 字 / 0.4s 快段 | 15（1.4%） | 15（1.4%） | 7.9 / 134ms | 仅球 80/重力 ≥1160–1400 与球 90/重力 ≥1300 可用；密集快歌仍属不支持，由守卫拦截 |
| dense150 150 字 / 0.25s 最坏快段 | 139（13.1%） | 139（13.1%） | 12.4 / 121ms | **P1-1 为 0**；球 80–150 配高重力（球 80 ≥740–800、球 120 ≥1120、球 150 ≥1380）全门槛通过，小球穿模与 `fast` 长句穿模已修 |

- **结论**：
  1. 去掉 clamp 后可行域大幅扩大：demo 由 267/248 → 553/499，无节拍兜底由 71/61 → 644/609（默认档合格），dense150 由 0 → 139。
  2. 仍有明确不可行区（尤其大球 + 低重力：球 200+ 在 demo 下全灭；球 160 重力 ≤540 排不下；`fast` 快段 <0.8s；连续慢拍无句间空档），这些由容量守卫（节点数 < 字数 → 拦截）兜住，不静默出片。
  3. 单场景 `buildRunNodes` 最大 241–337ms（出现在排不下、跑满两轮预算 + 兜底的组合）；常见通过档位冷启动 0.3–15ms；布局缓存与引擎逐帧缓存使编辑器拖动滑杆与预览不重复计算。
  4. 慢歌代表 sparse150 的「句内 0.6s」是节拍步长，排布时空档较大的句子会按行跨度自动均摊到 ~1.15s/字；若 20 字整句只占 12s（字距真 0.5–0.6s 且无句间空档）仍排不下（实测 0/20），属于「慢段 ≥0.5s」承诺的边界说明，P1-3 输入校验需按行内实际字距提示。

---

## 7. 已知边界与风险

- **大球 / 低重力仍可能排不下**：demo 下球 200+ 与球 160 重力 ≤540 排不下（§6.6）；编辑器已开放全范围，靠容量守卫拦截并提示「排不下 X / Y 字 → 调小球径或调高重力 / 恢复推荐值」。这是「全范围可调 + 守卫兜底」而非「全范围必过」。
- **最坏布局耗时**：排不下的组合会跑满两轮预算 + 逐片兜底，单次 `buildRunNodes` 实测最长 241ms（demo）/ 337ms（sparse150），发生在滑杆停在同一无效档位时（结果被 LRU/守卫键缓存，不会持续重算）；通过档位冷启动 ≤15ms。若后续要求零卡顿可把布局移入 Worker（P2 可选项）。
- **快段门槛（P1-3 已写入输入校验）**：快段长句（≥10 字）需 ≥0.8s（20 字 @0.6s → 0/100 拦截；0.4s 快歌 8 句全部 `E_FAST_LONG_DENSE` 拦截）；快段短句 6–9 字下限 0.45s（demo 快句 8 字 @0.48s 通过）；≤5 字不套长句阈值。
- **慢段长句密度**：慢段相邻 <0.5s 直接不支持；慢段长句（≥10 字）行内实际字距 <0.7s 不支持（20 字占 12s、约 0.6s/字 → 校验拦截，实测 10/30 字丢字）；短句（≤9 字）0.55s 左右可过。校验按 `planRunTiming` 的**行内实际字距**判定（与布局同口径），不再拿节拍步长当字距。
- **输入校验阈值是保守边界**：由合成夹具实测边界得出；真实歌曲的节拍表由 `analyzeRhythm` 分析，字距落点可能因吸附抖动在阈值附近波动；校验放行后仍由容量守卫按实际球径/重力试算兜底，排不下同样拦截。**P1-4 已补多频段融合与合成夹具（§6.4b），但对真实人声清唱/纯钢琴歌曲的召回率与节拍相位仍受音频混音影响**；全频带 legacy 保持不变（demo 52 拍基线不漂移），多频段补漏只在相邻拍间隔 >650ms 的稀疏区生效；无明显节拍时返回空 beats 由歌词均分兜底。
- **长时间轴已验收（引擎级 + 真实 m4a，T5）**：180s / 150 字 / 0.6s 慢拍实测冷布局 42.6ms（首次）/ 4.8ms（缓存）、物理全程 86–129ms、抽帧均值 6.57–12.34ms/帧、弹珠全程在画内、JS 堆 21MB、导出 192.1–208.1s（≤270s）。**T5 已补真实 180s m4a 解码实测**：179.88s / 48kHz / 2ch 解码 310.7ms，堆 21.9MB 无膨胀（§6.4d）；`verify:long` 需先开 `bun run dev` + `bun run serve` 与 Chrome，属按需验证。
- **拨片击退回弹是渲染层解析响应，不是动态刚体（设计取舍）**：拨片在物理世界仍是静态 OBB，受击时 `_onHit` 立即关闭该片碰撞并把球弹向下一片，击退只改变渲染姿态（`recoil`），因此不会产生「拨片回弹二次撞球」或改变弹道/时序/穿透判定；代价是拨片不会因球的推力连续摆动，也无法在编辑器里调弹簧参数（本次需求未要求）。上限 8.5px 小于布局最小净空 10px，后移后不会与相邻拨片 OBB 重叠；F 架为纯金属件（不参与碰撞），外伸约 `16·pk`（样板 16px），在极限密排时会被相邻拨片玻璃遮挡但不穿模。
- **F 架与弹簧细节尺寸较小**：1080×1920 下样板拨片仅 66×28，螺丝直径约 8px、弹簧线圈 12px，需放大/近看才能辨认；已把竖脊外移 16px、弹簧与螺丝加粗并加垫圈提高可读性，实拍放大截图可确认，若需更醒目可整体放大 F 架（会进一步外扩金属件轮廓）。
- **2D 回退与 WebGL 的 F 架位置略有差异**：WebGL 的 F 架固定在墙上（不随拨片位移，弹簧压缩）；2D 回退为了简化把 F 架画在拨片局部坐标系内（随拨片一起位移，弹簧长度仍随 `recoil` 变化），落点/尺寸比例一致。
- **轨道支架数量稀疏与视觉尺度（P1-7）**：受布局净空/前后弧线/末段正面入射约束，50×9 尺寸下 demo（36 字）只放得下 2 个轨道（node 14/35），球 80 等小球档会更多；把轨道放大（≥56×10）或净空加大都会让 demo 轨道数降为 0–1，当前固定 50×9/净空 4/间隔 ≥4 段。轨道为物理静态 OBB（不参与击退/回弹），视觉按演示视频画浅蓝斜纹胶囊 + 深色钢托边（用户文字称「黑色金属轨道支架」，颜色可按反馈调整）。
- **烟雾尾迹与火花为渲染层确定性特效（P1-7）**：烟雾由 `sim.trail` 采样驱动、火花由 `sim.hits` 派生的确定性粒子驱动，均不参与物理/时序；`sim.trail` 每次 `reset()` 清空、最多保留 700 点（约 11.7s 飞行轨迹），长停顿/停靠期间不采样。火花只在拨片命中时迸发，轨道命中无火花。
- **节拍算法（P1-4 已完成，T3 补真实样本）**：`analyzeRhythm` = legacy 全频带 + 低/中/高三频段融合稀疏补漏（§6.4b），demo 52 拍基线不漂移；真实歌曲回归见 §6.4c（7 首真实样本 + 内置 2 首共 9 首硬门槛全过，其中 4 首 300+ 拍快歌时序 max 84–95ms 记 WARN，衍生 T10）；无节拍兜底已达标（默认档 36/36），节拍分析失败仍走兜底。
- **`scatter` 句（P1-5 已复核）**：`verify:probe` 实测当前后段「夜色慢慢白」x = 88 / 223 / 421 / 851 / 383（跨度 763px，跨左右两侧）；P1-2 自适应重排后不再落中路。后续布局改动若影响 scatter 跨度，请复跑 `verify:probe` 复核。
- **字色对比（P1-5 已复核）**：`night` 暗夜配色实拍（`output/verify-frames/p16-night-gl-hit.png` / `p16-night-2d-hit.png` / `run_night-gl-hit.png`）：未撞淡玉底 + 墨青字可读，亮态粉彩玻璃 + 白字 + 柔光可读。
- **移动端 / 无 WebGL 自动验证**：无 WebGL 回退已由 `verify:render` 自动验证；P0 仅桌面 Chrome 验证，移动端放 P2（T8）。
- **导出循环必须彻底停机（v3.1 已修复并纳入回归）**：`exportVideo()` 的 rAF 链若不在结束时停止，会在导出结束后继续以 60fps 重绘终帧到共享画布，污染预览并让同页后续导出的成片随机穿插终帧（与导出格式无关）。现由 `done` 标志 + `finally` 中 `cancelAnimationFrame/clearInterval` + `stream.getTracks().stop()` 兜底，`verify:export2` 守护。捕获优先 `captureStream(0)` + 显式 `requestFrame()`；**不支持 `requestFrame` 的内核回退 `captureStream(fps)` 自动捕获**（仍保留导出结束后停机的保证），此时 `tick` 节流仍按 fps 生效，可能出现内核自动捕获的重复帧（与原实现相同）。
- **界面重构属壳层改动（v3.2）**：`App.vue`/`style.css`/四页/新组件的改动不进入 `render/*` 与成片画布；`verify:render`/`verify:export`/`verify:export2` 已回归确认成片与导出链路不变。界面对验证脚本的可见契约：`select[title="导出格式"]`（webm/mp4 option）、`button:has-text("导出视频")`、导出后 `a[download="reel.webm|mp4"]` visible、导出成功不弹遮挡模态层；后续改界面不得破坏。吉祥物 `MarbleMascot.vue` ≤760px 隐藏，`prefers-reduced-motion` 下关闭循环动画；`docs/screenshots/` 6 张截图已按 v3.2 新界面重截，`preview.webp` 动画仍为 v3.0 录制（待重录）。
- **访客归属隔离是匿名级，不是账号级（v3.6 / R1-01）**：访客 id 是浏览器 `localStorage` 随机值，清缓存 / 换浏览器 / 换设备即视为新访客（旧作品不会再出现，也不可恢复访问）；同一浏览器的不同标签页共享同一访客 id。请求头可被伪造，只用于「避免作品互相串看/误删」而非安全鉴权；真正多设备同步/私有作品仍需平台 OIDC 登录。历史无主数据（`visitor_id IS NULL`，含本地 `id_demo_frost`）保留在库中但不再对外可见；验证脚本改为为当前访客现建夹具（`scripts/verify/fixture-video.mjs`）。
- **存储 URL 归一化的前提（v3.6 / R1-02）**：只对本机回环地址（`127.0.0.1` / `localhost` / `[::1]`）的 `/api/` 项目存储地址剥离 origin 存相对路径；**线上平台存储地址 `https://adep.top/api/v1/projects/<uuid>/files/...` 与前端域名不同源（线上文件服务在 `adep.top`，不在 `music-reel.adep.top`），必须保留绝对地址**；外部 CDN / 直链同样保持绝对地址。相对路径仅用于本地：`adep serve` 与前端同源；`bun run dev` 由 `vite.config.js` 的 `adepLocalStorage()` 中间件（仅 `apply: 'serve'`）直接读取 `.adep/sim/storage/local/` 兜底，不依赖 8787 端口。线上若切换自定义存储域名，保持 `getUrl()` 返回的绝对地址即可（不要改成相对路径，否则 404）。
- **线上存储与站点不同源，浏览器取音频字节必须走同源代理（v3.7）**：线上项目存储直链在 `https://adep.top`，响应不带 CORS 头，`fetch` 直接读会被拦。`web/src/audioSource.js` 的 `fetchAudioBytes()` 对跨域项目存储地址改走 `GET /api/audio?path=<path>&offset=&len=`（每次 1MB，JSON+base64），节拍分析与离线混音导出都依赖它；若下游给存储配置了 CORS 或做了 `/api/v1/projects` 反代，可放开直连（代理保留为兜底）。外部 AI 服务商直链仍需服务方带 CORS 才可分析节拍。`/api/audio` 只放行 `songs/ videos/ assets/` 下的单层文件名，不暴露其它路径；对象本身即 public 存储桶文件，不做访客归属校验。
- **编排台一屏布局的适用条件（v3.6 / R1-04）**：仅 ≥1081px 桌面宽度启用（`body.app-editor` + `--topbar-h`）；≤1080px 移动/窄屏仍为文档流，页面可正常滚动。桌面端在编排台路由隐藏页脚；出现拦截横幅或舞台提示条时舞台按剩余高度继续缩放。`verify:render` / `verify:export` 依赖 `#/editor/<id>` 与 `select[title="导出格式"]`、`button:has-text("导出视频")`、导出后 `a[download]` 等可见契约保持不变。
- **AI 配置是「用户自带」模式（v3.4）**：弹窗配置只存用户浏览器 `localStorage`（含明文 API Key，取舍与本地存储密钥一致：不上传落库、不写日志、响应不回显、可「清空」）；生成时 Key 经 HTTPS 随请求发给本站云函数再转发到用户填写的 API 地址，介意可自托管并改用站点 env。安全口径：请求里带用户配置（`provider/base/key` 任一非空）时**整份**以用户为准，绝不把站点 env 的 `MUSIC_API_KEY` 发往用户指定主机；配置不合法返回 `AI_CONFIG_INVALID` 且不回退 env。上游协议需为 Suno 兼容形状（`POST {base}/generate` → `id`，`GET {base}/feed/{id}` → `status/audio_url/duration/lyrics`，完成态无歌词时回查 `{origin}/v1/audio/music/{id}`），其他形状需自行套桥接。平台出网依赖 `ctx.cloud.fetch` 失败后回退 `globalThis.fetch`（与 TTS 同策略）；本地 `adep serve` 的 `globalThis.fetch` 受 `FUNCTIONS_FETCH_ALLOWLIST` 约束，本地验证自定义主机（含 mock）需把主机加入 `.env` 白名单（已加 `127.0.0.1,localhost`，不进平台 env）。`provider-test` 只 GET base 做可达性/鉴权初判（404/405/400 视为可达），不代表 `/generate` 一定可用。
- **示例作品会写入项目库（v3.4）**：访客首次点「一键体验示例作品」会经 `POST /api/songs` + `POST /api/videos` 各建一条记录（标题「示例作品 · 月光落在旧窗台」），之后复用本机缓存 id；若用户改过/删除该示例则再新建一条。示例依赖 `public/assets/audio/piano-slow-fast.m4a` 与 5 句固定歌词（36 字，满足 marbleFrost ≤150 字与慢段字距门槛）。
- **线上大文件必须分片 + `/api/audio` 小分片并发（v3.8 / R3-01 / R3-02）**：平台单帧 RPC >8MB 失败（实测 8MB 请求 500「RPC 帧编码后 11184939 字节，超过上限 8388608」）、函数内存 128MB；因此 >3MB 歌曲/成片一律走分片上传（3MB/片，存 `.partN` + 清单），`storage.put` 也受同帧上限约束，不能在函数内把分片合成单对象。读取侧 `/api/audio` 改用服务端 Range 从 `adep.top` 公开直链取数（实测 `via: "range"` 生效；`adep.top` 无 CORS 头、OPTIONS 404，浏览器只能经同源代理取字节）。平台对大响应体耗时超线性增长（1MB ≈8–10s 易 504；128KB ≈0.2–0.8s），故默认 128KB、上限 256KB、前端并发 6 路 + 3 次重试；本机/线上实测走查环境经网关有效吞吐约 200KB/s，14MB 成片在作品库组装成可播放 Blob 约 84s（正常宽带会明显更快），期间显示封面海报、不阻塞其它卡片；若后续平台提供存储 CORS 或直传签名可用，可放开直连并把代理保留为兜底。
- **toast 定位与 toast 自身不遮挡契约（v3.8 / R3-03）**：桌面编排台（`body.app-editor` + ≥1081px）`.toast-host` 固定在顶栏下方标题行空白带横向排布（`top: calc(var(--topbar-h) + 4px)`，`max-width: min(600px, 100vw - 560px)`）；移动端右下角（right 12 / bottom 14）；其它页右下（right 20 / bottom 22）。`functional.mjs` D4 校验 toast 与 `.play-btn` / `.status-chip` / `.export-btn` / `.download-btn` / `.stage` / `.insp-tabs` / `.topbar-right` / `.brand` / 标题输入框均不相交（`hits=[]`）。后续调整 toast 样式须保持 D4 通过。
- **移动端首页与顶栏（v3.8 / R3-04 / R3-05）**：≤760px 隐藏 `.float-chip.c2`（保留 c1/c3）；顶栏 `.ai-cfg-btn` 在 ≤760px 只显示「AI」短标签（`ai-cfg-long`/`ai-cfg-short` 切换）；`functional.mjs` D1/D2 校验浮签不压 `.mock-caption`/`.mock-sub`、AI 按钮完整在 390px 视口内且无横向溢出。
- **线上大文件边界（v3.9 / R4-08）**：线上已实测 10.09MB/60s WAV 上传（14.6s，4 片）与 28.83MB/60s 成片（10 片，导出 92.4s，其中上传约 31s）。**180s 长曲（~78MB / 26 片）未在线上实测**：按实测 ~0.95MB/s 上行估算上传约 80–90s，作品库首次组装 / 下载需经 `/api/audio` 128KB×并发 6 取回全量字节（走查网络 28.8MB 需 170s，78MB 预计 8 分钟级）；长曲线上体验属未验收边界，本地引擎级 `verify:long` 已通过。
- **作品库分片成片懒加载的取舍（v3.9 / R4-02）**：打开作品库不再预取成片（`/api/audio` 0 请求），悬停 / 下载时才组装（悬停显示「正在加载成片…」，下载按钮显示百分比进度并复用已组装 Blob）；代价是首次悬停 / 下载需等待组装（走查网络 14MB≈83s、28.8MB≈170s），悬停后鼠标移开不自动播放（字节已缓存，再次悬停即播）。`<video>` 只能单 URL 播放，分片成片必须先经同源代理取回拼 Blob；若平台后续给存储开 CORS 或支持直传 / 流式响应，只需改 `web/src/mediaSource.js`。
- **上传并发与带宽、残留分片（v3.9 / R4-04）**：分片上传并发 3 路（`UPLOAD_CONCURRENCY=3`）+ 单片最多 2 次重试（500/1500ms 退避，4xx 不重试）；线上上传总时长由上行带宽决定，与串行相当，并发主要提升弱网抖动下的成功率。若上传中途彻底失败，已传的 `.partN` 对象可能残留（清单未落库时不会被引用），需要时手动 `adep storage rm`。
- **friendlyError 与 console.warn（v3.9 / R4-01）**：每次错误提示会向 `console.warn` 写一条 `[friendlyError]`（技术原文，便于排查），`capture/functional` 只把 `console.error` 计为错误；未识别的纯英文错误统一显示中文兜底（默认「操作失败，请稍后重试」），可能牺牲少量具体性，但不再泄露英文原文。
- **浏览器验证依赖**：`verify:render` / `verify:export` / `verify:export2` 需要本机 dev server、`playwright-core`、Chrome（`CHROME_PATH` 可指定）与 ffmpeg/ffprobe（`verify:export2` 抽帧断言用），不是硬门槛。
- **GitHub 同步链路**：本机 `github.com` HTTPS/网页直连不稳定，仓库 `github` remote 走 SSH 443（`git@github-music-reel:adep-top/music-reel.git`，deploy key `~/.ssh/id_ed25519_music_reel_github`）；`origin` 仍是自建 Gitea。Social preview 只能网页上传，尚未做（O5）。
- **开源源码域名的发音源白名单占位**：文档/示例统一用 `music-bridge.example.com` 占位，真实内网地址不写入仓库。
- **文档同步**：每次改动后需更新 §6 数字、README 与路线图状态。

---

- **单字念白来源为公开词典发音（P1-8 + T1/T2）**：百度 `fanyi.baidu.com/gettts` 对单字覆盖最全（有道对「窗/念」等单字返回 500），均无需 key。**T1**：平台 dev/prod env 已写入 `FUNCTIONS_FETCH_ALLOWLIST=music-bridge.example.com,fanyi.baidu.com,dict.youdao.com`；**已发布上线**：`bun --bun adep publish --only functions && --only frontend` 后线上实测 `/api/tts?ch=窗` 返回 `{ok:true,source:"baidu",cached:true}`；踩坑「平台运行时未注入 `FUNCTIONS_FETCH_ALLOWLIST` 且 `cloud.fetch` 报 `FN_FETCH_FORBIDDEN`」已在 `fetchAudio` 用 `globalThis.fetch` 原生回退兜底，失败响应带 `diag[]` 便于线上排查。**T2**：云函数按字 KV 缓存（30 天）；本地 `adep serve` 实测首次回源、二次缓存命中。`vite.config.js` 的 `/baidutts`、`/dictvoice` 仅 dev 代理兜底，生产构建不存在；若两者皆不可用，预览与导出静默降级为仅瓷片叮当声，不中断流程。**T4**：多音字用「原字=同音字」纠正（单字 TTS 本身无上下文）；英文/数字/生僻字仍按原字送 TTS，可能读成字母或无声，属已知边界。**T7**：`config.voice = { enabled, gain, overrides }`，旧作品缺省开启/0.8/无纠正。**T6**：MP4 导出依赖浏览器 `MediaRecorder` 支持 H.264/AAC（Chromium 159 实测可用，不支持时下拉置灰，仍可导出 WebM）。。发音音色/语速为词典默认值、未做用户可调；单字发音时长约 0.43s，密集快段（间隔 <0.5s）相邻字尾音可能轻微重叠。

## 8. 交付物

- v3.9 第 4 轮评审体验与性能优化：`web/src/ui.js`（`friendlyError` / `fmtBytes`）、`web/src/api.js`（`request()` 网络错误 `NETWORK_ERROR` 与 `BAD_RESPONSE`、`uploadParts` 并发 3 路 + 重试、`uploadFile`/`uploadResultFile` 接入、`UPLOAD_CONCURRENCY`）、`web/src/mediaSource.js`（`fetchBytes`/`blobFor`/`downloadMedia` 进度回调与 `blobListeners`）、`web/src/pages/Gallery.vue`（懒加载、`loadingMap`/「正在加载成片…」、下载百分比与 title 字节、friendlyError）、`web/src/pages/Editor.vue`（`exportPhase`/`exportBtnText`/`exportBarPct` 阶段文案）、`web/src/pages/Composer.vue` / `Home.vue` / `web/src/components/AiConfigDialog.vue`（friendlyError 接入）、`web/src/aiConfig.js`（`closeAiConfig()` 失焦）、`web/src/App.vue`（`.ai-cfg-btn:focus:not(:focus-visible)`）、`web/src/style.css`（`.thumb-loading`/`.thumb-spin`/actions 不换行/移动空态压缩）、`scripts/verify/verify-ux.mjs`（新建 42 项）、`scripts/verify/verify-all.mjs` + `package.json`（`verify:ux`）、`scripts/review/functional.mjs`（E1–E5 + A5 等待加固）、`scripts/review/capture.mjs`（transient 网络标记）、`scripts/review/prod-e2e.mjs`（导出阶段 `exportPhases`、作品库懒加载断言）、`README.md`、`docs/requirements-marbleFrost.md` v3.9、`docs/plan-marbleFrost.md` v1.18、`docs/reviews/round-4-result.md`
- v3.8 第 3 轮评审修复：`functions/songs.ts` / `functions/videos.ts`（`upload-chunk` / `upload-complete` / `upload-result-chunk` / `upload-result-complete` + `audioParts` / `resultParts`）、`functions/audio.ts`（重写：服务端 Range 128KB + 原生 fetch 优先 + `via`/`ms` 诊断）、`database/schema.sql`（`songs.parts_json`、`videos.result_parts_json`；prod 已 migrate）、`web/src/mediaSource.js`（新建，统一 `fetchBytes`/`fetchAudioBytes`/`playableUrl`/`downloadMedia`）、`web/src/audioSource.js`（删除）、`web/src/api.js`（`uploadFile` / `uploadResultFile` 分片 + 进度）、`web/src/pages/Composer.vue`（分片上传进度 + 试听 `playableUrl` + R3-07 风格 4 列）、`web/src/pages/Editor.vue`（节拍分析 `fetchAudioBytes`、导出上传分片、初始音频 `playableUrl`、R3-06 画面 tab 选图行）、`web/src/render/exporter.js`（`audioParts` + `fetchAudioBytes` / `playableUrl`）、`web/src/pages/Gallery.vue`（分片成片 `playableUrl` 预览 + `downloadMedia` 下载）、`web/src/App.vue` + `web/src/style.css`（R3-03 toast 改位、R3-04 隐藏 c2、R3-05 短标签、R3-07 网格）、`scripts/verify/verify-isolation.mjs`（66 项，含分片上传/缺片/越权/旧记录兼容）、`scripts/review/functional.mjs`（D1–D4）、`scripts/review/capture.mjs`（R3-08 HTTP ≥400 记录）、`scripts/review/prod-e2e.mjs`（新建，线上 export/big 端到端）、`docs/reviews/round-3-result.md`
- v3.7 线上跨域修复 + 第 2 轮评审：`functions/_shared/util.ts`（`toStoredUrl` 只相对化回环地址）、`functions/audio.ts`（新建，`/api/audio` 分片代理）、`functions/repo.ts`（新建，`/api/repo` Star 计数 KV 代理）、`web/src/audioSource.js`（新建，`fetchAudioBytes`/`storagePathOf`）、`web/src/pages/Editor.vue`（节拍分析走 `fetchAudioBytes`）、`web/src/render/exporter.js`（离线混音走 `fetchAudioBytes`）、`web/src/components/RepoStar.vue`（改同源 `/api/repo`）、`scripts/verify/verify-isolation.mjs`（44 项）、`scripts/review/functional.mjs`（C8 + HTTP 错误 URL 记录 + C2/C6 断言）、`scripts/review/capture.mjs`（媒体 ERR_ABORTED 过滤）、`docs/reviews/round-2.md`（第 2 轮评审报告 + 证据 `docs/reviews/round-2/shots/`）
- v3.6 第 1 轮评审修复：`functions/_shared/util.ts`（`VISITOR_HEADER`/`visitorIdOf`/`visitorRequiredResp`/`notFoundResp`/`toStoredUrl`/`fromStoredUrl`）、`functions/{videos,songs,assets}.ts`（按访客归属过滤与校验、URL 相对落库与读取归一化、新作品默认 `marbleFrost`）、`database/schema.sql`（`visitor_id` 列 + 三张表索引）、`web/src/api.js`（`getVisitorId`/`visitorId`/请求头）、`web/src/demo.js`（同访客复用示例作品）、`web/src/router.js`（回顶 + `clearToasts`）、`web/src/ui.js`（`clearToasts`）、`web/src/App.vue`（`body.app-editor` + `--topbar-h`）、`web/src/pages/Editor.vue`（标题 textarea 自适应、歌词跟随只滚列表、物理说明折叠、模板卡结构、404 兜底面板）、`web/src/pages/{Composer,Home,Gallery}.vue`（播放器/缩略图/时长 chip 接入）、`web/src/components/{AudioPlayer,DraftThumb,MarbleMascot}.vue`（新建/改造）、`web/src/style.css`（一屏工作台、吉祥物避让、模板卡、insp-more、dur-chips、错误面板）、`vite.config.js`（dev 存储文件中间件）、`scripts/verify/verify-isolation.mjs`（新建，44 项）、`scripts/verify/fixture-video.mjs`（新建）、`scripts/verify/{verify-all,verify-ai-config,export-webm,export-twice}.mjs`、`package.json`（`verify:isolation`）、`scripts/review/functional.mjs`（C1–C7 复核项）、`docs/reviews/round-1.md`（修复记录）
- v3.4 前端 AI 配置 + 一键示例作品：`functions/_shared/aiConfig.ts`（新建）、`functions/_shared/util.ts`（`externalFetch`/`withTimeout`）、`functions/songs.ts`（`aiConfig` 覆盖、`POST /api/songs/status`、`POST /api/songs/provider-test`、友好错误）、`web/src/aiConfig.js`（新建）、`web/src/components/AiConfigDialog.vue`（新建）、`web/src/demo.js`（新建）、`web/src/App.vue`（顶栏 AI 配置按钮 + 弹窗）、`web/src/components/Icon.vue`（gear/help/external/key/eyeOff）、`web/src/api.js`（`songs.poll`/`songs.testProvider`）、`web/src/pages/Composer.vue`（AI 状态条/自动弹窗/示例直进/轮询）、`web/src/pages/Home.vue`（主按钮一键示例）；验收 `scripts/verify/verify-ai-config.mjs`（41 项）、`verify-ai-config-ui.mjs`（33 项 + `output/verify-ai/` 截图）、`verify-all.mjs`/`package.json`（`verify:ai`）；文档同步 README/需求/路线图/AGENTS/`.env.example`
- 验收脚本：`scripts/verify/`（`verify:marble` 硬门槛 + `verify:probe` / `verify:sweep` / `verify:long` / `verify:render` / `verify:export` / **`verify:export2`（v3.1 同页连续导出回归）** 按需 + **T2 `verify:tts` 13 项 / T4·T7 `verify:voice` 11 项 / T3 `verify:rhythm` / T9 `verify:all`**）+ fixture `scripts/verify/fixtures/` 与 `samples/rhythm/README.md`
- v3.1 修复：`web/src/render/exporter.js`（`done` 标志 + `cancelAnimationFrame` + `finally` 清理 + `stream.getTracks().stop()`；`captureStream(0)` + 显式 `requestFrame()`，不支持时回退 `captureStream(fps)`）、`scripts/verify/export-twice.mjs`（新建）、`scripts/verify/verify-all.mjs`（接入 `verify:export2`）、`package.json`（`verify:export2`）；回归产物 `output/marbleFrost-export-1.webm` / `marbleFrost-export-2.mp4`（不入库）
- T1–T7/T9 新增/更新代码：`functions/tts.ts`（KV 缓存/响应头兼容/Referer）、`web/src/render/voice.js`（`parseVoiceOverrides`/`ttsCharFor`/`normalizeVoicePrefs`）、`web/src/render/exporter.js`（`exportFormats`/`{format}`/`{voice}`）、`web/src/pages/Editor.vue`（单字念白控件组 + 导出格式下拉）、`functions/videos.ts`（mp4 扩展名）、`scripts/verify/verify-tts.mjs`、`verify-voice.mjs`、`rhythm-samples.mjs`、`verify-all.mjs`、`verify-long.mjs`（`--audio`）、`package.json`、`.github/workflows/verify.yml`、`.env.example`（gitignore 忽略 `public/assets/audio/long-*.m4a`、`samples/rhythm/*`）
- P1-5 收尾新增/更新：`scripts/verify/render-frames.mjs`（2D 回退 + night 自动抽帧与方差门槛）；实拍 `output/verify-frames/run_2d-*.png`、`run_night-gl-hit.png`、`p16-night-*.png`；`verify:probe` 复核 scatter 跨度 88–851px
- P1-4 新增/更新代码：`web/src/render/marbleRun.js`（`analyzeRhythm` 多频段融合）、`scripts/verify/fixtures/rhythm-fixtures.mjs`（新建）、`scripts/verify/verify-marble.mjs` 第十段 8 项、`AGENTS.md`（新建）
- P1-8 新增/更新代码：`functions/tts.ts`（新建）、`web/src/render/voice.js`（新建）、`vite.config.js`（`/baidutts`、`/dictvoice` 代理）、`web/src/render/marblePhysics.js`（hit 加 `text`）、`web/src/render/exporter.js`（离线混音念白）、`web/src/pages/Editor.vue`（预取 + 同步播放 + 提示）、`web/src/render/engine.js`（`_drawFrostChars` 旁字）、`scripts/verify/verify-marble.mjs` 第九段 3 项；截图 `output/verify-frames/p17-*.png`
- P1-7 新增/更新代码：`marbleRun.js`（`RAIL_GEOM`/`railGeomFor`/`attachRunRails`/`tryPlaceRail`、`computeRunNodes` 末尾挂 `.rail`）；`marblePhysics.js`（`rails`/`railHits`/`railTarget`/`trail`、`_recordTrail`、`_railCenter`、`_onRailHit`、`_kickToRail`、`_kickRun(opts.skipRail)`、轨道接触分支、`state()` 追加 `railHits`/`trail`）；`marbleFx.js`（新建）；`engine.js`（`_drawFrostRails`/`_drawFrostSmokeTrail`/`_drawFrostSparks`、sig 纳入 rail）；`verify-marble.mjs` 第八段（16 项）；截图 `output/verify-frames/p15-*.png`
- P1-6 新增/更新代码：`marblePhysics.js`（`FROST_RECOIL` / `frostRecoilOffset`、`state()` 输出 `recoil`/`ballRecoil`）；`marbleGlass.js`（F 形金属架 / 螺旋弹簧 / 螺丝垫圈、固定墙上 + 弹簧压缩）；`engine.js`（`_marbleVisualState`、2D 回退 F 架）；`Editor.vue` 提示；`verify-marble.mjs` 第七段（13 项）
- P1-3 新增/更新代码：`web/src/render/marbleLimits.js`（输入校验规则，编辑器/上传页/验收共用）；`web/src/render/marbleRun.js` 抽出 `planRunTiming`；`Editor.vue` 输入拦截横幅与 `engine.setMarbleBlocked`；`Composer.vue` 范围说明与预估提示；`scripts/verify/verify-long.mjs`
- 发布物料（v3.3）：`docs/social-preview.png`（1280×640）；`~/.workbuddy/内容/P10-music-reel/` 的成片/封面/拼图按 Aurora Glass 新 UI 重制（见 `docs/TODO.md` O4/O5）
- 开源发布（v3.0）：`web/src/components/RepoStar.vue`、`docs/screenshots/` 6 张、`preview.webp`、`docs/evidence/v0.1.0/`、`samples/rhythm/SOURCES.md`、GitHub 仓 https://github.com/adep-top/music-reel + Release v0.1.0；宣传物料与发布文档在 `~/.workbuddy/内容/P10-music-reel/`（横屏 41.7s / 竖屏 24.4s、横竖封面、拼图、选题卡/状态/发布基线/发布文档）
- v3.2 界面重构：`web/src/style.css`（全量重写为 Aurora Glass 设计系统）、`web/src/App.vue`、`web/src/ui.js`、`web/src/components/{Icon,ToggleSwitch,ConfirmDialog,MarbleMascot}.vue`（新建）、`web/src/components/{ToastHost,RangeField}.vue`（重写）、`web/src/pages/{Home,Composer,Editor,Gallery}.vue`（重写）；`docs/screenshots/` 6 张截图已按新界面重截（home/composer/gallery/editor-marbleFrost-hit/editor-marbleFrost-late/star-hover，1440×900，README 表已同步）；`preview.webp` 动画仍为 v3.0 录制（可选待重录）
- 文档：`README.md`（功能与验收）、`docs/requirements-marbleFrost.md`（本文，需求基线 + 实现地图）、`docs/plan-marbleFrost.md`（决策记录 + P0/P1/P2 路线图）、`docs/TODO.md`（T1–T10 / O1–O5 待办清单）、`AGENTS.md`（AI 协作者规则）
- 成片：`output/marbleFrost-sample.mp4`（30s，H.264 + AAC 160k，faststart；由 webm 转码）、`output/marbleFrost-sample.webm`（VP9，`verify:export` 最近一次产物）与 `output/marbleFrost-mp4-ui.mp4`（T6 编辑器直出 MP4 样例，H.264 + AAC，MediaRecorder 录制）；`output/verify-frames/` 为抽帧/界面截图（验证产物，含 P1-2 球 80/160/260 档位截图 `p12-b*.png`、P1-3 输入拦截/恢复/上传页提示截图 `p13-editor-input-blocked.png`、`p13-editor-input-ok.png`、`p13-composer-hint.png`、P1-6 `p14-*.png`（F 架/击退回弹关键帧与 2D 回退））
- P1-2 容量复扫报告：`output/verify-sweep/report-p12.md`（未进 git，可用 `bun run verify:sweep -- --out=report-p12.md` 重现）
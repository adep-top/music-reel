# Music Reel · 音乐情绪卡片 MV 生成器

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/adep-top/music-reel?display_name=tag&sort=semver)](https://github.com/adep-top/music-reel/releases)
[![Stars](https://img.shields.io/github/stars/adep-top/music-reel?style=flat)](https://github.com/adep-top/music-reel/stargazers)
[![Runtime](https://img.shields.io/badge/runtime-Bun%20%2B%20Vue%203%20%2B%20Vite-6bd4ff)](https://github.com/adep-top/music-reel)

![Music Reel 3D 纸墙 · 弹珠落片](docs/screenshots/drop-stage.png)

把一段音乐（**AI 按提示词生成**，或**自己上传**）自动编排成一支带歌词卡片的竖屏音乐短片：雾感磨砂背景、飘落落叶 / 光斑 / 气泡，每句歌词一张错落旋转的半透明毛玻璃卡片，随音乐逐句浮现；也可以切换到「弹珠落片」模板，让一颗虹彩弹珠在真实 2D 刚体物理（planck.js / Box2D）下受重力飞行、逐片命中绕枢轴铰接的玻璃瓷拨片，边落边弹出清脆的叮当声。最后代码合成导出 1080×1920 成片（默认 WebM VP9，浏览器支持时可直出 MP4 H.264/AAC）。

**在线示例**：https://music-reel.adep.top · **源码仓库**：https://github.com/adep-top/music-reel

**本地试验功能** · 打开「月光落在旧窗台」示例，点画面下的「播放」看金球、蓝球轮流接拍。球碰到斜板就弹起，慢段跨大弧，快段沿同侧连跳再折返。点「换一套」可以换路线，接拍时间不变。已有自定义分球的作品可手动开启「双球合奏」。若要跟随声部，选「分球方式 → 动态合奏」。根据上传音乐估计主伴声部，停奏时落球，回归时新球接拍：声部停顿时那颗球会从画面下方退出，下次起音时新球再从上方落下，不会在半空里空等。可循环试听、改派起音和导入精确事件。[使用说明、JSON 示例与验收记录](docs/design-dynamic-ensemble.md)。

## 🚀 一键部署到 adep（推荐）

**[👉 点这里，把这个仓库变成你自己的在线应用](https://adep.top/dashboard?importRepo=https%3A%2F%2Fgithub.com%2Fadep-top%2Fmusic-reel.git)**

没有账号？点上面的链接，系统会引导你注册，注册完成后自动弹出导入窗口——仓库地址已填好，点「创建」即可：函数入库 + 自动建表 + 前端发布，参数表单按 `data.yml` 弹出。

## 玩法

> **v3.220 移动端横滑根治续修**：431–980px（横屏手机/窄平板）下顶栏右侧组内容最小宽度 ≈537px 装不进视口，曾把整页撑到可左右滑动（v3.218 只挪行未消根因）；现在该区间顶栏组内允许折行、导航链接逐项换行，并加 `html overflow-x:clip` 全宽度兜底。7 路由 × 320–1480 共 21 档宽度实测零横向溢出；未改引擎/拍点/碰撞/物理，`md-v40` / level 13 不变。

> **v3.212 移动端 <360px 顶栏回到「全部可达」**：320px 小屏下顶栏五入口曾因单行放不下把最右「主题挑战」裁掉 17px（不可见也不可点）；现在 ≤360px 导航支持横向轻滑浏览全部入口，既保持单行不占两行、又不丢任何一项。`verify:topbar` 新增 320px「末项可滚到」断言；未改引擎/拍点/碰撞/物理，无需升级。

> **v3.204 创作引导与质量对照**：效果模式档位显示「默认 / 实验」徽标，侧栏新增「三步出片」引导与当前模式提示；新增 `bun run review:drop-quality`（需先 `bun run dev`）把同一作品按经典 / 多球 / 原版风味三态在真实关卡固定 5 个时间点抽帧，输出联系表、逐帧 PNG 与指标，供后续视觉打磨做前后对照。夹具只读舞台输出，不改拍点、碰撞、物理、配置或引擎。v3.204 已上线（`12ee51e`，线上 `index-CE_5LGc0.js` / `Drop-D_TOg2eo.js`，`md-v39` / level 12 不变，`verify:prod-markers` 与 `release --status` 通过）。

> **v3.205 发布门禁收口**：`verify:ai-music-e2e` 导出段已做 envLimited 感知——导出前探测 WebCodecs/MediaRecorder 编码能力，点导出前等按钮可用并确认导出真正启动（避开静默重建窗口），轮询终态时进度停滞或超时按环境限制跳过并 exit 0，不再 600s 空等拖死常规 `bun run release`；只改门禁脚本，未动产品代码。
>
> **v3.211 发布门禁提速（≤5 分钟目标）**：`bun run release` 的完整 `verify:all` 前置于门禁默认并行调度（并发默认 3；带墙钟门槛的导出时长测试 export-webm/export-twice/效果模式切换与布局/物理/异常/verify-ux/250 快照保持独占串行，其余步骤并发；`--serial` 或 `VERIFY_ALL_SERIAL=1` 退回串行，`VERIFY_ALL_JOBS` 可调并发）；实测主树完整 verify:all 从 348.1s 降到 **195s**，`bun run release --dry-run` fullgate **190.6s**、启动到发布后复核 214s，整次发布预计约 3.7 分钟（≤5 分钟目标）。`publish.mjs` 在 meta/账本记录 `totalMs` 与 5 分钟目标（超出只 warn），`bun run release --status` 显示最近发布耗时；新增 `verify-release-parallel` 门禁守护并行口径与发布默认不跳过 fullgate。步骤集合/门槛/失败判定不变，未改引擎/拍点/碰撞/物理。

> **增量续跑（2027-01-02，本地迭代提速）**：`bun run verify:all -- --resume=.adep/verify-last.json` 跳过上轮报告全绿步骤（全绿时秒级通过；每轮自动留 `.adep/verify-last.json` 基线，`--resume=` 免记路径；`--only=<脚本名,...>` 只跑指定步骤；`--force` 忽略续跑重跑全部）。发布门禁（`bun run release` fullgate）仍全量跑，续跑仅用于本地快速迭代。
> **增量续跑（本地迭代提速，2027-01-02）**：`bun run verify:all -- --resume=.adep/verify-last.json` 跳过上轮报告全绿步骤（全绿时秒级通过；每轮自动留 `.adep/verify-last.json` 基线，`--resume=` 免记路径）；`--only=<脚本名,...>` 只跑指定步骤；`--force` 忽略续跑重跑全部。发布门禁（`bun run release` fullgate）仍全量跑，续跑仅用于本地快速迭代。

> **v3.210 导入歌词自动过护栏（RS-01）**：纸墙初始化歌词时，对导入/旧作品配置里的时序超域（快段长句/短句、慢段字距）自动走 `fitLyricsToGuard` 句内分段，仅通过校验时自动套用并保留原文可一键恢复（`lyricsFit` 说明卡 + `lyricsOrig`）；未放宽任何阈值。真实歌曲 10 首复跑导出守卫 10/10、探针 7/7 done；`verify-drop-lyrics` 增补快段护栏纯函数与浏览器场景 D。未改引擎/拍点/碰撞/物理，`md-v40` / level 13 不变。

> **v3.209 多球碰撞目标原版风味定稿**：多球模式移除「原版风味」切换开关，碰撞目标统一为原版（v1）分段道具（不再固定 `bar` 墙架/机关），墙面装饰/贴纸回 v1 口径（贴纸不再整列为多球球道让位，歌词保留多球可读性兜底）；多球 `LEVEL_VERSION=13`、`CACHE_VERSION=md-v40`；`bun run review:drop-quality` 改为经典 / 多球两态对照；经典 v1 链路逐字节不变，拍点/碰撞数量/物理/导出不变。

> **v3.208 碰撞道具默认回退 v1 外观**：乐器机关缺省档改为「关闭机关」，碰撞道具默认显示 v1 原有道具外观（不再是全员钢琴键）；修复「关闭机关」切换无效与机关配置重开丢失，旧作品默认 `auto` 读取时迁移为 `off`；想用机关演出可在「乐器机关」面板显式选「画风自动 / 自定义映射」。未改拍点、碰撞、物理或引擎；`CONFIG_VERSION` 升至 2（读取侧内存迁移，不落库）。

> **v3.207 真实歌曲经典模式质量回归**：新增 `bun run review:drop-quality-real`（需先 `bun run dev`）：10 首真实歌曲语料（慢歌 / 快歌 / 长句 / 纯音乐）在经典单球下各抽起始帧 + 5 个固定采样点，输出 6 帧 PNG、联系表、报告与问题清单列（导出守卫 / 可选 `--with-export` 导出探针）到 `output/review/real-songs/`（不入库）；问题清单草稿见 `docs/reviews/real-songs-quality.md`。夹具只读舞台，不改拍点、碰撞、物理或引擎；`Drop.vue` 新增 DEV-only `window.__dropBtnState` 诊断句柄（不进产物）。

> **v3.206 转化漏斗埋点**：示例→播放→换一套→导出开始/成功→分享六事件接线（Home/Composer/AiConfigDialog/Drop/Gallery），客户端攒批离屏上送、服务端 `/api/funnel` 落 `funnel_events` 表（访客/账号归属取自身份层，全部尽力而为、不阻塞主流程）；新增 `bun run verify:funnel` 并接入 `verify:all`。数据只用于后续主流程优化决策。
>
> **v3.203 原版风味边界收紧**：多球「原版风味」只调整非碰撞墙面装饰、贴纸与歌词排版；球实际撞击的目标道具保持多球原生选择（双球合奏保持固定墙架 `bar` + `motif`），不改成经典模式的图片立牌/彩色道具。同时修复原版风味开关的布尔下发与配置持久化；拍点、碰撞与弹道不变。**v3.202 起**默认经典单球；经典模式隐藏并禁用舞台「双球合奏」，内置示例只在显式选择「多球增强」时自动启用双球。已保存的显式多球配置保持原选择。v3.203 已上线（`e8ab3aa`，线上 `index-CAs-JgjR.js` / `Drop-BNBKKa6W.js`，`md-v39` / level 12 不变）。

1. **音乐台**：两种方式拿到曲目——
   - **AI 生成（v3.124 重设计）**：填主题 / 意象，点选情绪 / 风格 / 时长预设 chip，选人声或纯音乐；核心表单改双栏紧凑布局，提示词输入框与「生成音乐」按钮同屏可见，操作栏桌面吸顶 / 移动端吸底常驻，滚动也不会丢失生成入口；提交后右侧「生成控制台」显示渐变环形进度动画、百分比、四阶段时间线、预计剩余与已等待时间，操作栏按钮同步显示进度填充与倒计时。进度与剩余时间优先采用服务商真值（若提供），否则按真实已等待时间做诚实估算并明确标注「预计」（绝不伪报 100%）；刷新页面后自动续查未完成任务，不重复扣费。点右上角「AI 配置」（或音乐台状态条「配置 AI 服务」）在弹窗里填**你自己的 AI API 地址与 Key**——每个字段都标出对应的环境变量名、带「如何申请 / 获取」跳转链接，帮助按钮 `?` 悬浮（移动端点按）显示配置教程；支持密码显隐、测试连接、清空与保存（配置只保存在本机浏览器 localStorage，生成时随请求转发，不写入数据库）。未配置也能直接点首页「一键体验示例作品」，或弹窗底部「载入示例作品，先体验完整流程」：一键创建「弹珠落片 · 霜玻风铃」完整案例（30s 钢琴曲 + 5 句 36 字 + 粉紫配色）并直接进入 3D 纸墙编排台（`#/drop/:id`）跑通预览 → 调参 → 导出。
   - **上传音乐**：把 mp3 / wav / m4a / ogg 拖进上传区（或点击选择），粘贴纯文本或 LRC 歌词（实时统计句数/字数）；**没填歌词也能傻瓜式一键生成**——点主按钮「一键生成 MV 视频」（`data-testid="one-click-mv"`）一次完成：上传 → 新建草稿作品 → 进入 3D 纸墙编排台（`#/drop/:id`，先展示 loading 遮罩「正在读取作品 / 对齐音乐节拍 / 比选镜头最稳的一版」）→ 停在可试听、可拖动、可换一套的**实时预览**（不会自动导出、也不会自动上传）；确认效果满意后点右上角「导出并保存」，才逐帧渲染（带导出遮罩/进度/取消）→ 上传 → 保存进作品库并出现「下载成片」。也可点次按钮「上传并继续」直接进编排台手动调整。**v3.114 起一键生成不再带 `?autoExport=1` 自动出片**（该 query 只在旧版编排台 `#/editor-legacy` 作历史回归保留）。**纯音乐默认不生成、不渲染歌词**（上传页「渲染歌词」「自动生成歌词」开关默认关、用户可随时开启；两开关联动：打开自动生成会同步打开渲染，关闭渲染会同步关闭自动生成；顶层开关在纸墙同样生效）。**v3.117 起纸墙体验补丁**：首次打开有缓存起音表时首建即带吸附；无缓存曲后台人声分析回来改为静默重建（旧舞台继续可见可播，新舞台就绪后原子切换，不再闪第二次整屏遮罩）；自动精简后的歌词可在说明卡里展开查看原始歌词并一键恢复完整版；纸墙桌面端 toast 移到顶栏下方居中，导出成功提示不再贴底被裁。**v3.116 起超长歌词不再死拦截**：上传页守卫或纸墙会自动调用 `fitLyricsToGuard`（`web/src/lyricFit.js`）按时间轴均匀选句并做句内分段，把歌词缩到 ≤150 字（守单句 ≤20 字、原节奏阈值，不改字序、保留原时间轴），页面顶部给出「自动精简为 X 字 / Y 句」说明卡；纯音乐顶部说明卡可一键「启用歌词」并自动精简；`__dropTiming` 记录 `lyricsSource/lyricsOff/lyricsFit/lyricsStyle/lyricTexts`，门禁 `bun run verify:drop-lyrics`（61 项：30 纯函数 + 31 浏览器；含 485 字 / 41 句固定夹具全路径断言）并串入 `verify:all`。**v3.120 起自动歌词可换氛围词风格**：纸墙说明卡内三枚 chips（温柔晚风 / 夜色星河 / 海风海岸），切换即时按节拍重建并把所选风格随作品配置持久化，刷新保持；不显式选择时仍是默认套，旧作品与旧门禁逐字不变。关闭歌词渲染时仍保留玻璃球 + 钢琴拨片的氛围弹跳（`buildAmbientLines` 生成不可见占位拨片，无任何歌词文字），不再是空背景。旧 v3.16 自动补词改为显式开关控制；成片音轨只含歌曲原声 + 瓷片叮当声（v3.18 已移除 TTS 念白）。
2. **3D 纸墙（默认方案，v3.29 起）**（`#/drop/:id`）：**新作品从上传、一键生成、首页示例作品、作品库进来默认就是这一套**（`/editor/:id` 旧链接自动跳到这里）；内置 [GordenSun/marble-drop-mv](https://github.com/GordenSun/marble-drop-mv)（MIT）的 3D 纸墙引擎——米/紫纸墙上手写歌名 + 黄马克笔划线，一颗玻璃弹珠沿金属轨道滚进画面，在墙上的 3D 小道具（小鼓、镲片、云朵、雨伞、星星、行星…）之间一路弹跳下落，歌词一句句浮现在墙上，墙上的白描边贴纸、雨丝/花瓣/星星氛围随歌词关键词切换，最后球落回开头的轨道口、首尾帧相接。道具/墙色/氛围/贴纸按歌词关键词自动搭配（照搬参考项目 `auto_plan.py` 的分段与配色规则）；页面上可预览、拖动定位、点「换一套」换 seed 重排，导出复用 WebCodecs 精确帧通道。
   - **控制面板（v3.200）**：侧栏顶部为常驻播放坞（播放/进度/速度/画质 + 分组导航），调节任意参数时无需滚回顶部即可播放；参数按「画面与风格 / 多球与机关 / 节拍与对位 / 歌词与适配 / 分段与墙色 / 校验与作品」分组，可快捷跳转或手动收起。移动端播放坞贴在顶栏下方，与底部导出条互不遮挡。
   - **效果模式（v3.198）**：侧栏「效果模式」默认「经典效果」——走 v1（多球改造前）同款引擎与编排，生成与 v1 分支一致的 MV；「多球增强」为可选实验特性，显式开启后按声部/数量分球并启用新视觉层。**v3.204 起**档位带「默认 / 实验」徽标，侧栏播放坞下方有「三步出片」引导与当前模式胶囊。选择随 `video.config.drop.renderMode` 保存，两套引擎与布局缓存按引擎版本隔离。**v3.209 起多球模式固定原版风味**：不再提供「原版风味」切换开关，碰撞目标统一为原版（v1）分段道具（`sec.prop` 轮换，含图片立牌，不再使用多球固定 `bar` 墙架/机关），墙面装饰与贴纸回 v1 口径（贴纸不再整列为球道让位，歌词保留可读性兜底）；只改视觉层，拍点、碰撞数量、物理/弹道与导出不变。多球 `LEVEL_VERSION=13`、`CACHE_VERSION=md-v40`。
   - **画风模板（v3.110）**：纸墙侧栏「画风模板」9 档——`auto`（跟歌词换主题）+ 星轨漫游 / 月面静海 / 甜点小屋 / 糖果玩具 / 春日花信 / 秋日信笺 / 冬雪铃音 / 深海漫游。每套锁一组主题+色板+球色+墙色+氛围，切换后整台重建约 1s；**只换视觉不改拍点**，碰撞次数与拍点仍 1:1（门禁 `verify:drop-styles` 断言每套全部贴拍）。
   - **对位校准台（v3.23）**：时间轴上方是整曲波形（峰值 + 人声起音刻度 + 段落分界线 + 逐句竖线 + 播放头）——拖竖线改该句、点空白跳转；右侧「相位」滑杆 −300…+300ms 调全局音画偏移（**只改渲染时刻、不重建关卡，拖动零延迟**），旁边「按人声建议」用人声起音自动估一个偏移、「撤销逐句微调」一键归零、「逐字吸附」开关把每个字在 ±80ms 内吸到最近的元音起音（中置声道 + 1–4kHz 能量判定，不下载任何模型）；面板显示「吸附 N/M 字 · 平均 x ms · 最大 y ms」。所有编辑项自动保存到作品配置，刷新后仍在。
   - **歌词与分段**：歌词面板可直接搜 lrclib（免 key，按歌名/歌手/时长匹配，列出同步与纯文本结果）、粘贴 LRC / SRT / VTT（自动识别格式）或选文件导入，也能一键「恢复歌曲歌词」；分段表里每句可改墙色、道具、节奏密度，改过的段标「手动」并 `auto:false`（不再被自动方案覆盖），点 `↺` 恢复自动。
   - **排不下时的提示与出路（v3.60）**：歌词过长 / 过快排不下时，提示卡给中文可读归因与具体数字（句长、字间隔、对应 BPM，如「0.41s < 0.8s」），不再只给灰按钮或裸技术码；技术码只收在折叠的「诊断详情」里。可救的长句可一键「自动拆成短句」（按拍点拆 6–9 字，守字序、不丢字、不改文字，拆完重跑校验直接可用）；单字密度到极限（字间隔 <0.45s）拆句也缓解不了时，引导切纯音乐模式或换歌词，不产出破片成片。承诺域：快段长句 ≥0.8s、快段短句 ≥0.45s、慢段 ≥0.5s、慢段长句 ≥0.7s。
   - **自检报告（v3.27）**：导出成功后页面出现「自检报告」卡，可下载同名 `.md` / `.json`——记录相位、吸附字数与低置信字、起音来源、分段手调与失效、预检空白帧与首尾差、真实帧数/体积/编码通道与版本号；结论分「告警（warn，影响交付判断）」与「提示（info，知道就行）」，想批量复盘或贴进工单直接复制正文即可。样片脚本 `bun scripts/review/drop-calib-sample.mjs --auto` 会把报告与成片一起落到 `output/`。
   - **打开速度（v3.32）**：进编排台先「算」再「建」——用引擎自带的纯 JS 关卡模块预算 5 个候选 seed 的片头镜头横移（`camShift`），挑最小的一版只建 1 个舞台（原来要真建 3 个）；选中的 seed 记住，复访直接跳过比选。**布局结论服务端化（P2-57）**：首建的 seed/入选版号/配置哈希除本机 localStorage 外落服务端 `drop_layouts`，同一作品换浏览器/清缓存/换会话可复用锁版结论（键与本地缓存同源、按访客归属隔离、撞键不抢他人行，服务端挂了/慢了 ≤1200ms 静默回落本地+重建，不阻断建台）。引擎资源（`/marble-drop/`）与带 hash 的打包产物（`/assets/`）由 Service Worker 缓存，手写体按频次三片按需加载（热片 129KB 永远下，中片/扩片按 `unicode-range` 按需）。进站空闲时还会预热引擎自己的静态资源（`web/src/enginePrefetch.js`，three/手写体/关卡模块 1078KB），线上冷启动 16.3s → 1.7–2.5s。另有 `public/_headers` 下发缓存头（`/assets/*` immutable、HTML 与 `/sw.js` no-cache、`/marble-drop/*` 10 分钟、`/release-manifest.json` max-age=60 不 immutable），二次进入 20.9s → **0.43s**。改引擎文件时记得递增 `public/sw.js` 的 `CACHE_VERSION`。
   - **导出条（v3.30 / v3.83）**：页面右上是「氛围底 / 格式 / 下载 / 导出并保存」一条胶囊——氛围底是只铺页面的背景（不进成片），格式选 MP4/WEBM，导出中按钮内显示真实进度：**编码 x/y 帧**（精确帧通道逐帧真值；实时录制通道无逐帧总数只显百分比并标注通道）· **上传成片**（分片通道 `a/b 片`；直传/单次通道只显百分比）；可点「取消导出」中止（不登记成片、不留孤儿；取消面板写明已传临时分片不合成成片、不登记作品，属服务端临时对象、当前无即时删除接口、随定期清理回收），失败按编码/配额/网络超时/5xx 四类给可读归因；非取消失败编码产物与本地下载链接保留到底，可反复「只重试上传」不重编码（产物仅在取消 / 成功 / 新一轮导出 / 卸载时释放）；非取消失败面板显示暂扣积分与「放弃并退款」入口，关页/卸载退款走 keepalive 通道，服务端 30min TTL 自动退兜底；直传签发与登记 JSON POST 带 30s 硬超时兜底，连接挂起不会让导出永久挂死；在途切路由 / 关标签页会被拦；`window.__dropExport()` 可查 `encodeRuns/uploadRuns/phase/frames/parts/uploadMode/lastError/cancelled`。导出后出现薄荷色「下载」。**v3.121 起移动端导出条吸底常驻**：≤760px 导出条 `position:fixed` 贴底（`env(safe-area-inset-bottom)` 留白 + 毛玻璃 + 上边分隔），页面底部按实测条高预留空隙，遮罩取消按钮与 toast 层级在条之上；桌面端仍在头部右侧原位不变；回归 `bun run verify:mobile-sticky-export`（32 项）。
- **预览循环播放（v3.115）**：3D 纸墙实时预览播放到结尾（或音频先播完）会自动回到第一帧继续播放，直到用户点「暂停」；暂停后按钮立刻变回「播放」，再点从暂停处续播。回归见 `bun run verify:preview-loop`。
- **一键生成 / 导出中的加载遮罩与离屏渲染（v3.113 / P2-77）**：导入 mp3 一键生成 MV 进入纸墙页后，成片逐帧渲染改画**离屏 canvas**，可见预览画面不再被快速刷帧；预览区覆盖 `.export-mask` 生成中遮罩——SVG 进度环（确定态显百分比、无真值阶段 indeterminate 旋转）+ 阶段标题（预检画面 / 准备高清渲染舞台 / 逐帧渲染成片 / 上传成片）+ 真值进度条 + 已用秒数 + 「取消生成」按钮，顶部导出条与取消入口保持可用；导出中播放、滑杆、分段、氛围底与侧栏统一锁定（不可点）；`?autoExport=1` 的 loading 遮罩与导出遮罩无缝衔接（去掉 250ms 空等、预检→预扣→渲染不再闪断）；`window.__dropExport()` 与底部导出条口径不变。回归见 `bun run verify:drop`（含遮罩可见 / 阶段标题 / 控件禁用 / 动画与取消入口 / 可见预览 canvas 不快速刷帧 + 遮罩内取消反证）。
- **移动端导出能力（v3.95 / v3.96 / P2-62）**：导出格式可用性由浏览器 `MediaRecorder.isTypeSupported` 实测判定；能力不足时不再只置灰——默认格式不支持自动落到可用格式，部分格式被禁即出中文说明（具体格式 + 桌面版 Chrome / Edge / Safari 指引），全部不可用时按钮禁用并给可读面板（三个出口：已有成片下载「本会话 blob 或作品行 `result_url`」/ 复制分享链接 / 去作品库查看）。能力矩阵（桌面 Chrome / Safari / WebKit 模拟三档实测，Android Chrome / iPhone Safari 未真机验证）见 `docs/research/mobile-export-matrix.md`；真机 MP4 出片验证待接入 iPhone 后补测。负向回归 `bun run verify:export-unsupported`（stub `isTypeSupported→false`，13 项）。
- **手机浏览器体验（v3.108 / P2-72）**：手机已是主入口，按 320/360/390 与横屏逐页量过再改：触屏上所有输入框/下拉/文本域 ≥16px（iOS Safari 聚焦不再整页放大）、按钮与胶囊 ≥40px、滑杆拇指 22px、按压有 `:active` 反馈且 `touch-action: manipulation` 去掉双击缩放延迟；顶栏/页面/页脚/Toast 适配刘海与底部手势条安全区；纸墙编排台改 `100dvh` 单层滚动、9:16 预览按屏高收紧（844 高约 265×472），导出栏在 320/360/390 分别 3/2/2 行；**v3.121 起该导出栏在窄屏 fixed 吸底常驻**（贴底 + 安全区留白 + 毛玻璃，页面底部预留等高空隙，末尾内容不遮挡、遮罩取消按钮与 toast 在条之上）；AI 配置在窄屏变底部抽屉、保存栏吸底常驻；分享页带 `theme-color`、安全区与 46px 按钮。**边界**：以上均为 Playwright 模拟实测，iOS/Android 真机浏览器尚未验证；口径与实测数字见 `docs/plan-marbleFrost.md` P2-72 节。
- **作品分享（v3.89 / v3.91 / v3.92 / v3.93 / v3.98 / v3.99 / P2-59 · P2-60 · P2-61 · P2-64 · P2-65）**：导出后的作品可在作品库卡片或导出面板点「分享」开启公开只读链接——导出登记成功后当前会话即回写服务端作品行，分享入口随报告卡出现，不必刷新页面；时长 chip 优先取成片时长（`config_json.exportDurationMs`），取不到才回落歌曲时长并标「约 N 秒」（旧分享快照保持旧值）；陌生人无痕打开 `https://<站点>/api/share/<code>` 即可直接播放成片（分片成片只给逐片下载入口，静态页不做 MSE 拼播），页面带真实标题、时长、句数、字数与 OG 卡片信息；作者可随时关闭，旧链接显示「作者已停止分享」（410）；作品删除后旧链接进 404 可读页。**媒体实时取当前作品导出**：重导后同一链接的播放器 / 封面 / 下载 / OG 跟随最新成片，不读旧快照；标题与 meta 仍走快照。分片成片逐片列出下载（入口数 == 片数），part0 不得当完整成片。媒体 URL 一律经 `storage.getUrl` 规范化为平台公共直链（相对/裸路径不允许自拼站点域），复验校验 content-type，200 的 `text/html` 外壳不算通过。**封面识别兼容 `%2F` 编码**（`shares%2F<code>.jpg` 与 `shares/` 同认）；媒体 URL 带 `?v=<updated_at>` 缓存击穿串，重导后 URL 变化、浏览器/CDN 旧 1h 副本必然 miss。链接与二维码均在本地生成（无第三方二维码服务），分享页与接口响应不含账号 / 访客 / 邮箱标识。分享页走云函数路由（`/s/*` 命中 SPA 回退、`site/` 前缀发布会清掉非构建文件，故不写静态 HTML 到站点目录）；页面服务端渲染 HTML 依赖平台 ADR-0049 非 JSON 响应体透传。
- **智能封面（v3.144 / v3.145）**：导出封面按真实碰撞候选自动选取——引擎只读透出碰撞时刻与强度，前端先剔除空白/近白/近黑帧再回 1080×1920 出图；纸墙可点选 6 张候选帧并下载封面。分享弹层可上传自定义封面，旧分享链接立即跟随新封面。回归 `bun run verify:cover` 与 `bun run verify:share`。
- **智能电影运镜（v3.154）**：纸墙可切换稳定跟随、电影运镜、微距特写、合奏全景、高潮环绕或自动档位。镜头计划只用真实拍点生成确定性锚点，不改拍点、弹道与物理；档位进入布局缓存键。回归 `bun run verify:camera`。
- **超丝滑慢动作预览（v3.155）**：纸墙预览支持 0.25× / 0.5× / 1×，用于检查弹跳、换手与撞击细节；音频保持原速参考，导出节奏不变。回归 `bun run verify:slowmo`。
- **弹珠材质系统（v3.156）**：纸墙可切换水晶、液态金属、黑曜石、琉璃、发光能量球或陶瓷弹珠；「画风默认」会继承画风的材质偏好（深海漫游默认液态金属）。材质随版本、个人模板和导出报告保存，只改球体外观与命中光效。回归 `bun run verify:material`。
- **乐器机关（v3.157）**：纸墙碰撞道具可变成钢琴键、木琴片、风铃、鼓面、齿轮、水晶、花朵或灯泡；支持画风自动、自定义映射或关闭，并按主旋律、伴奏、和声、鼓点四个声部分配。机关由真实命中后演出，不改拍点、弹道、碰撞数量与物理；映射随作品、版本和模板保存。回归 `bun run verify:instrument`。
- **音乐结构识别（v3.161）**：纸墙可显示「音乐结构（候选）」：按真实起音密度与波形能量包络识别前奏 / 主歌 / 副歌 / 尾奏，证据不足不虚构；分段列表显示结构标签，可人工改判并随作品保存。只作候选标注，不改拍点、歌词分词或碰撞数量。回归 `bun run verify:structure`。
- **音乐可视化诊断时间线（v3.164）**：纸墙新增「诊断时间线」卡，整合起音、结构、分段、歌词、异常、低置信、吸附偏差与运镜锚点，提供整曲 / 近景 / 逐击缩放、局部循环与「只看有问题的地方」跳转。事件点击跳到可复现时间点，普通起音不标为问题；只做诊断与预览，不绕过导出预检。回归 `bun run verify:diagnostic`。
- **MIDI 文件导入（v3.163）**：合奏面板导入入口同时接受 `.json` 与 `.mid/.midi`；MIDI 分轨解析成与多轨事件表兼容的事件，轨道名按白名单映射主旋律 / 伴奏 / 和声 / 鼓点，无名轨按序号交替。事件时刻不插值、不抽稀、不静默合并，同轨同刻按既有规则合并、跨轨同刻保留；首版仍限制两轨。回归 `bun run verify:midi`。
- **场景世界系统（v3.162）**：首批落地「云端音乐盒」与「赛博都市」两个差异明显场景；场景只覆盖主题、色板、墙色、光线、道具与氛围，不改拍点、弹道或碰撞。场景随作品保存，变化自动失效旧布局缓存，未知场景回落无场景。回归 `bun run verify:scenes`。
- **音乐驱动环境（v3.167）**：纸墙新增「音乐驱动环境」卡，自动 / 柔和 / 关闭三档，背景环境光与星点随音乐强度有界叠加，幅度有上下限、低频不整屏抖动；只改环境外观，不改拍点、弹道或碰撞。回归 `bun run verify:music-ambient`。
- **弹珠个性化（v3.166）**：纸墙新增「弹珠个性化」卡，无 / 柔和 / 明亮拖尾与可选名称标签，默认按声部配色、手动颜色覆盖优先；标签只进预览与可选成片层、不遮挡歌词，只改球体外观与拖尾。回归 `bun run verify:ball-identity`。
- **拆分 Drop.vue 首步（v3.171）**：成片自检报告卡抽成独立纯展示组件 `web/src/components/drop/QualityReport.vue`，`Drop.vue` 只保留编排与动作分发，报告卡 DOM 与文案不变。回归 `bun run verify:drop-split`。
- **配置版本迁移（v3.170）**：作品配置新增 `configVersion`，读取侧自动合并默认值、兼容旧结构不白屏，新写入落库；新增 `docs/current-state.md` 集中记录当前版本与状态。回归 `bun run verify:config-migration`。
- **编码后复核补音频削波（v3.175）**：成片解码时统计音频峰值与硬 / 接近满幅采样占比，硬削波提示「可能爆音」、接近满幅只作提示，未采样或解码失败不误判；报告与 Markdown 新增「音频削波」。回归 `bun run verify:postcheck`。
- **拆分 Drop.vue 二/三步（v3.174）**：渲染前预检卡与智能封面卡抽成独立纯展示组件 `web/src/components/drop/PrecheckCard.vue` 与 `CoverCard.vue`，动作 emit 回父页面；修复引擎 `scene.js` 的 `trailOf` 作用域回归，SW 缓存升 `md-v36`。回归 `bun run verify:drop-split`。
- **拆分 Drop.vue 四步（v3.177）**：「分段方案」卡抽成独立纯展示组件 `web/src/components/drop/SectionPanel.vue`，墙色 / 道具 / 节奏编辑、恢复自动、清失效动作 emit 回父页面；修复导出链路 `anomalyInfo` 作用域回归与诊断时间线重复 key 警告。回归 `bun run verify:drop-split` 与 `bun run verify:drop`。
- **拆分 Drop.vue 五步（v3.178）**：「诊断时间线」卡抽成独立纯展示组件 `web/src/components/drop/DiagnosticTimeline.vue`，缩放 / 只看问题 / 清除循环 / 事件跳转动作 emit 回父页面；`diagnosticTimeline.js` 新增导出 `PROBLEM_KINDS`。回归 `bun run verify:drop-split`、`bun run verify:diagnostic` 与 `bun run verify:drop`。
- **拆分 Drop.vue 六步（v3.179）**：「音乐结构（候选）」卡抽成独立纯展示组件 `web/src/components/drop/StructureCard.vue`，结构标签修改动作 emit 回父页面。回归 `bun run verify:structure`、`bun run verify:drop-split` 与 `bun run verify:drop`。
- **拆分 Drop.vue 七步（v3.180）**：「作品版本」卡（含个人模板）抽成独立纯展示组件 `web/src/components/drop/VersionPanel.vue`，撤销 / 重做 / 副本 / 恢复导出 / 保存版本 / 版本恢复删除 / 模板增删改动作 emit 回父页面。回归 `bun run verify:versions`、`bun run verify:preset`、`bun run verify:drop-split` 与 `bun run verify:drop`。
- **拆分 Drop.vue 八步（v3.181）**：「歌词」卡抽成独立纯展示组件 `web/src/components/drop/LyricPanel.vue`，换歌词 / 检索 / 应用结果 / 导入文本 / 选择文件 / 恢复歌曲歌词动作 emit 回父页面。回归 `bun run verify:drop-lyrics`、`bun run verify:drop-split` 与 `bun run verify:drop`。
- **拆分 Drop.vue 九步（v3.182）**：「播放控制」卡抽成独立纯展示组件 `web/src/components/drop/PlaybackControls.vue`，播放 / 换一套 / 速度 / 画质 / 拖进度动作 emit 回父页面。回归 `bun run verify:slowmo`、`bun run verify:preview-quality` 与 `bun run verify:drop-split`。
- **拆分 Drop.vue 十步（v3.183）**：「纯音乐说明卡 + 歌词适配说明卡」抽成独立纯展示组件 `web/src/components/drop/LyricNotes.vue`，启用歌词 / 换歌词 / 切纯音乐 / 切氛围词 / 恢复完整歌词动作 emit 回父页面。回归 `bun run verify:drop-lyrics`、`bun run verify:drop-split` 与 `bun run verify:all`。
- **拆分 Drop.vue 十一步（v3.184）**：「运镜方式」卡抽成独立纯展示组件 `web/src/components/drop/CameraModePanel.vue`，切换运镜动作 emit 回父页面。回归 `bun run verify:camera`、`bun run verify:drop-split` 与 `bun run verify:all`。
- **拆分 Drop.vue 十二步（v3.185）**：「场景世界」卡抽成独立纯展示组件 `web/src/components/drop/SceneWorldPanel.vue`，切换场景动作 emit 回父页面。回归 `bun run verify:scenes`、`bun run verify:drop-split` 与 `bun run verify:all`。
- **拆分 Drop.vue 十三步（v3.186）**：「音乐驱动环境 / 创意片头片尾 / 机关连锁」三张同构档位卡统一抽成通用纯展示组件 `web/src/components/drop/ModePanel.vue`，切换动作 emit 回父页面。回归 `bun run verify:music-ambient`、`bun run verify:intro-outro`、`bun run verify:chain`、`bun run verify:drop-split` 与 `bun run verify:all`。
- **拆分 Drop.vue 十四步（v3.187）**：「弹珠个性化」卡抽成独立纯展示组件 `web/src/components/drop/BallIdentityPanel.vue`，切换拖尾动作 emit 回父页面。回归 `bun run verify:ball-identity`、`bun run verify:drop-split` 与 `bun run verify:all`。
- **拆分 Drop.vue 十五步（v3.188）**：「弹珠材质」卡抽成独立纯展示组件 `web/src/components/drop/MaterialPanel.vue`，切换材质动作 emit 回父页面。回归 `bun run verify:material`、`bun run verify:drop-split` 与 `bun run verify:all`。
- **拆分 Drop.vue 十六步（v3.189）**：「乐器机关」卡抽成独立纯展示组件 `web/src/components/drop/InstrumentPanel.vue`，切机关模式 / 声部映射动作 emit 回父页面。回归 `bun run verify:instrument`、`bun run verify:drop-split` 与 `bun run verify:all`。
- **拆分 Drop.vue 十七步（v3.190）**：「超域守卫」卡抽成独立纯展示组件 `web/src/components/drop/FrostGuardCard.vue`，自动拆句 / 自动精简 / 换歌词 / 切纯音乐动作 emit 回父页面。回归 `bun run verify:drop-split` 与 `bun run verify:all`。
- **拆分 Drop.vue 十八步（v3.191）**：「画风模板」卡抽成独立纯展示组件 `web/src/components/drop/StyleTemplatePanel.vue`，切换画风动作 emit 回父页面。回归 `bun run verify:drop-styles`、`bun run verify:drop-split` 与 `bun run verify:all`。
- **拆分 Drop.vue 十九步（v3.193）**：「相位与对位校准」卡抽成独立纯展示组件 `web/src/components/drop/AlignmentPanel.vue`，对位 / A-B / 相位滑杆 / 拖波形 / 吸附开关动作 emit 回父页面（画布经 `canvas-ready` 回传父页面绘制）。回归 `bun run verify:drop:calib`、`bun run verify:drop-split` 与 `bun run verify:all`。
- **拆分 Drop.vue 二十步（v3.194）**：「分球方式」卡抽成独立纯展示组件 `web/src/components/drop/SplitPanel.vue`（复用 `EnsemblePanel`），切分球 / 双球合奏 / 动态合奏 / 声部开关 / 球数 / 试听 / 音色 / 重试保存动作 emit 回父页面。回归 `bun run verify:drop`、`bun run verify:drop-split` 与 `bun run verify:all`。
- **E-31 二十组件全部接入（v3.196）**：二十个纯展示组件已全部 import 并接入 `Drop.vue`，卡片 markup 全部外移、DOM / data-testid 不变，`verify:drop-split` 全绿；接入过程同时补齐方案 / 多比例 / 音乐结构 / 风格对比 / 慢动作 / 预览画质 / 编码后复核 / 导出前预估等此前「模块 + 离线门禁就绪但未接入」的功能接线（进 cfg / snapshotDrop / 导出报告），并修复三处接入引入的运行时回归（`normalizeInstrument` 未导入、`ModePanel.info` computed 传函数、`previewQualityReason` computed 赋值）。`verify:scheme` / `verify:estimate` / `verify:export-ratios` / `verify:compare` / `verify:slowmo` / `verify:preview-quality` / `verify:postcheck` / `verify:structure` 全绿，`bun run build` 通过（manifest 8/8）。`verify:drop` 浏览器段建台 / 多球 / 合奏 / 缓存 / 版本 / 取消断言通过，导出编码链路因无头 Chrome 缺视频编码器 / 本地存储配额报「编码失败」（环境限制，非代码回归）。
- **每周主题挑战（v3.173）**：新增 `#/challenges`，展示当前与往期主题、投稿入口与投稿列表；管理员在运营后台发布 / 结束主题，投稿基于用户主动公开的作品、归属校验、不自动公开任何草稿，主题结束不再接受新投稿、历史保留；投稿列表按访客聚合且不泄露归属。回归 `bun run verify:challenges`。
- **分享扩展（v3.169）**：分享弹层新增「作品嵌入」代码复制与「下载分享海报」（封面 + 标题 + 本地二维码拼 1080×1920 竖版海报）；新增创作者主页 `#/profile` 集中展示当前访客主动公开的作品，服务端按访客隔离、不泄露归属。回归 `bun run verify:share-ext`。
- **作品嵌入分片渐进播放（v3.195）**：分享页对分片成片保持只读下载口径；`embed=1`（`?embed=1` 或 `x-share-embed: 1`）时追加「浏览器内播放」入口，客户端按序 concat 全部分片为单一 blob 再交给 `<video>`，失败回退提示改为下载全部分片，不做不可靠 MSE 拼播。分享弹层对分片作品自动生成带 `embed=1` 的嵌入代码。回归 `bun run verify:share`。
- **创意片头片尾（v3.168）**：纸墙新增「创意片头片尾」卡，关闭 / 柔和 / 开启三档；片头弹珠从音乐盒出发、片尾落入收藏杯并汇聚成图案，只叠加视觉演出，不吞掉最后一个真实命中、不改弹道、碰撞数量或物理，循环导出兼容。回归 `bun run verify:intro-outro`。
- **机关连锁反应（v3.165）**：纸墙新增「机关连锁」卡，自动 / 柔和 / 关闭三档，高潮段按命中密度自适应连锁；连锁只由真实命中触发、不补点不延迟命中，引擎叠加相邻机关发光，不改命中选点、弹道、碰撞数量或物理。回归 `bun run verify:chain`。
- **多比例智能导出（v3.160）**：导出条可选 9:16（默认）、1:1、16:9、4:5、3:4；选择后按真实画幅重建导出舞台，成片、封面与自检报告均按所选比例输出，比例随作品配置保存。不改拍点、弹道、碰撞数量或物理。回归 `bun run verify:export-ratios`。
- **移动端自适应预览画质（v3.159）**：纸墙预览提供完整 / 均衡 / 流畅三档，自动档按设备能力与播放实测给出初值，用户可覆盖；切档只降低预览像素比、阴影、粒子与反射开销，不改拍点、弹道、碰撞数量、物理或导出配置。导出不受预览档影响，报告记录预览档与实测 fps。回归 `bun run verify:preview-quality`。
- **弹珠视觉异常检测（v3.158）**：渲染前以 30Hz 确定性采样检查悬空停滞、球体遮挡、镜头丢球、视觉拥挤、镜头突跳与异常弹道；只作预检与导出报告提示，不阻断导出，可忽略单类并记录在报告中。计划运镜锚点不算突跳；检测只读关卡，不改排布、弹道或物理。回归 `bun run verify:anomaly`。
- **智能精彩片段（v3.147 / v3.152）**：上传完整歌曲后按真实起音推荐 15/30/60 秒候选，先试听再确认；确认后客户端裁成独立 WAV 并创建草稿进入 3D 纸墙。片段窗口内的真实起音会平移成新歌 0 基拍点，避免开头静置；来源、范围与命中数进入模板。不自动导出。回归 `bun run verify:highlight`。
- **一首歌三方案（v3.148）**：音乐台提供治愈版、合奏版、炫酷版三张轻量方案卡。用户选中后只创建一个草稿和一个 WebGL 舞台；方案只改画风与分球策略，自检报告记录已选方案。回归 `bun run verify:scheme`。
- **作品版本管理（v3.150）**：纸墙侧栏「作品版本」卡提供撤销 / 重做（只回放编排配置，不改拍点）、另存为副本（服务端新建草稿）、保存当前版本与恢复上次导出配置；导出成功后显示「已导出 / 有未导出的修改」状态，帮助用户放心修改已满意的作品。回归 `bun run verify:versions` 与 `bun run verify:drop`。
- **导出前预估（v3.149）**：导出条基于本设备至少 3 次同档真实导出样本估算体积与耗时区间；样本来自成功导出的真实字节和编码耗时，不足时显示「暂无法估算」，不自动推进导出、不写入自检报告。回归 `bun run verify:estimate`。
- **编码后媒体复核（v3.151）**：成片上传前用 Mediabunny 解码复核真实媒体帧数、视频时长、识别帧率、音频时长、音视频偏差、黑帧与冻结帧；结果进入自检报告。解码失败或环境不支持时不阻断导出。回归 `bun run verify:postcheck` 与 `bun run verify:export:precise`。
- **一键做同款（v3.146）**：公开分享页提供「用我的音乐做同款」，用户上传自己的音频后创建新草稿并进入 3D 纸墙。服务端只复制公开画风、基础视觉、分球策略与碰撞音色白名单；原歌曲、歌词、相位、分段、手工校对、score、identity、成片与封面不复制，且不自动导出。回归 `bun run verify:share`。
- **个人模板收藏（v3.152）**：纸墙「个人模板」卡可保存当前画风、分球、球数和合奏策略，支持重命名、删除和应用；本机最多 10 条。模板只覆盖视觉与编排白名单，不改歌词、相位、分段、拍点或物理。回归 `bun run verify:preset`。
- **同曲风格对比（v3.153）**：纸墙可按当前舞台真实渲染的同一撞击时刻生成最多三种内置画风预览；确认后才应用并重建，不会同时创建多个 WebGL 舞台。回归 `bun run verify:compare`。
- **模板市场（v3.176）**：新增 `#/templates`，展示站内精选模板（治愈 / 合奏 / 炫酷三套）与本机收藏模板；应用模板走 `api.videos.create` 新建空草稿并跳编排台，不覆盖任何作品、不带歌曲，精选模板只含视觉与编排白名单字段。入口在「我的公开」页与桌面导航（窄屏隐藏保 320 单行）。回归 `bun run verify:template-market`。
- **社区模板（v3.192）**：模板市场新增用户发布模板：`functions/templates.ts` 提供发布 / 版本 +1 / 软下架 / 举报去重接口，服务端二次清洗视觉与编排白名单（不落歌词、分段、起音、音频、归属），列表不回显 owner、跨归属读写一律 404；`TemplateMarket.vue` 增社区模板区（应用 / 举报）、本机模板「发布到社区」与「我发布的模板」（版本 / 下架）。回归 `bun run verify:templates`、`bun run verify:template-market`。
   - **手写体三片（v3.52）**：`public/marble-drop/fonts/` 的字体不是全量单文件，按真实中文频次切成同族三片——**热片** `ZCOOLKuaiLe-Regular.woff2`（频次前 1200 字 + ASCII + 标点，129.2KB，无 `unicode-range`，永远下载，也是唯一 preload/空闲预热目标）、**次高频片** `ZCOOLKuaiLe-Mid.woff2`（318.6KB，`HANDFONT-MID-RANGE` 按需）、**扩展片** `ZCOOLKuaiLe-Ext.woff2`（412.6KB，`HANDFONT-EXT-RANGE` 按需，生僻字）。三片 range 两两互斥、并集 = 字体全部展示字形；频次依据来自 wordfreq 派生表 `scripts/build/data/zhfreq-wordfreq.json`（交叉校验见 `docs/research/hand-font-frequency.md`）。由 `scripts/build/subset-hand-font.py` 从 `ZCOOLKuaiLe-Regular.ttf` 生成（需 fonttools + brotli，`bun run font:check` 校验并集/互斥/字形/宽度一致）；换字库或调 N 必须重跑生成器并递增 `sw.js` 的 `CACHE_VERSION`（现 `md-v10`）。
   - **贴纸整包直取（v3.49）**：每个主题的 16 张贴纸不再逐张下载——`scripts/build/pack-stickers.mjs` 把它们**按字节原样首尾拼接**成 `public/marble-drop/icons/_pack/<theme>.bin`（+ 一份偏移表 json），引擎只发 1 个请求拿整包，再按切片 `Blob.slice + createImageBitmap` 就地解码。零重编码、像素与逐张下载完全一致（同帧 A/B 对比：平均通道差 0.77/765、差异像素 0.6%），纹理数量与显存也不变。同一份作品引擎请求 25 → 9 个，建台 496 → 250ms（本地）。改贴纸图必须重跑 `bun run stickers:pack`，`bun run stickers:check` 会逐块比对字节（`build` 脚本已串上打包）。
   - **贴纸按需解码（v3.50）**：整包仍是 1 个请求，但解码移出建台关键路径——一级只解首帧 T0 画面内可见的贴纸（判据与镜头 cull 同一套 +2px 余量），其余沿镜头行进顺序在首帧之后分 `requestAnimationFrame` 批后台解（每批 2 张、批间让出）；未解码的贴纸组照建、先隐藏，纹理到位再显示，不会「后补弹入」。建台只等一级解完；导出 / 预检 / 自动导出抽帧前会 `await ensureStickers()` 等全解完。`?stickerAll=1` 可强制旧行为做同帧像素对比。本地 52 拍示例：一级 6 张 / 二级 14 张，A/B t=8/16s 逐像素一致（差异 0）。**v3.50.1**：修掉慢字体冷启动下的 TDZ 竞态（注册表提到两个 IIFE 之前声明，二级 `stickersReady` 绝不 reject、异常只 warn），一级 aspect 改由 `host.build` 传入的 w/h 计算（与镜头 cull 同口径）；新增 `bun run verify:stickers`（竞态 / 一级收敛 / A-B 像素 / 导出前全解 4 断言）；`sw.js` 缓存版本升 `md-v7`。
   - **贴纸 8+8 分档评估否决（v3.51 / 第 58 轮）**：离线脚本 `scripts/build/sticker-hit-stats.mjs`（250 关 / 15,337 贴 / 20 主题，产物 `docs/research/sticker-hit-stats.md`）验证「常用 8 + 稀有 8」分档——首帧 core 覆盖率仅 **52.4%**（248/250 关首帧有 core 外贴纸），判据一不满足；虽然整包字节收益 49.8% 满足判据二，但两条全满足才做。**结论：不拆 `core.bin`/`rare.bin`，请求数维持整包 1 + json，`CACHE_VERSION` 不随贴纸分档递增**；贴纸总量到此不再拆档。
   - **贴纸整包等待期预取（v3.53 / P2-37）**：主题由歌词+节拍确定性决定，离线 250 关度量（`scripts/build/theme-predict-stats.mjs`，产物 `docs/research/theme-predict-stats.md`）证明主题集合可在建台前复算；音乐台节拍/歌词就位后，空闲低优先级把预测主题的整包 `_pack/<theme>.json`+`.bin` 抓进 HTTP 缓存，进纸墙时引擎直接命中。失败静默、省流/2G 跳过、已进纸墙不重复抓、同主题去重；`?noPrefetchStickers=1` 仅作 A/B 对照。记录带身份 key（`song:<id>` / 缺 id 指纹）防跨作品残留，`__dropTiming.prefetch` 的 `record` 为 `matched/stale/none`，记录预测/实际/命中/浪费主题与字节（`wastedBytes`）及 `predictedDurationMs` 供线上对照。纯音乐 / 无歌词不预取；进纸墙后改词 / 拖句 / 重切段致漂移只计 `wastedBytes`、不二次预取。durationMs 敏感性：±5% 时长偏差主题集合不变，缺值落 30000 时 18.4% 关漂移（离线聚合）。线上长曲（312 拍 / 9 段）禁 SW ×3：命中均值 buildMs 6291 / stageMs 3478 / firstFrame 31，未命中 6726 / 3995 / 581，stageMs −12.9%、首帧贴纸 29–34ms vs 356–748ms。props 立牌经 `scripts/build/props-hit-stats.mjs`（`docs/research/props-hit-stats.md`）评估不集中（13.6% 关含图片组、组内均匀轮换），不做整包/分档预取。
- **预取同源取包复核（v3.56 / P2-38）**：v3.53 预测端按段主题全集预测，尾奏/落位刷掉的主题会被白抓；本轮把「引擎采样窗口内哪些主题会被取包」抽成 `level.js` 导出的共享纯函数（`stickerSamplingWindow` / `secIndexAt` / `candidateThemesInWindow`），引擎采样循环与建台前预测端走同一份取包条件（不另写尾奏启发式，预测端不跑 buildLevel）。250 关快照改动前后全等（hits/secs/stickers/decals 0 差异），离线 `wastedBytes=0`、`missedThemes=0`；线上 52 拍命中均值 buildMs 950（基线 1069）、312 拍命中 6 次均值 6360 / 中位 6294（基线 6291），命中组 `wastedThemes` 全空。实际集合观测改为引擎落位贴纸文件归属主题（`host.info.stickerFiles` → `marbleDrop.js` → `Drop.vue` 路径归主题）。**字体中片命中率度量（只出报告）**：`scripts/build/font-mid-hit-stats.mjs` 三语料（demo 5 / 自动池 68 / docs 引文 2714 旁证 / 离线 250 / 线上 51 全为 demo+夹具），结论 **B 不再动**——真实用户语料缺失，抬热片 N 净账不成立（热片全访客均摊、中片节省只覆盖触发作品），扩片维持按需；中片内部切点曲线（报告 §9）：max rank P50 1611–2614 / P90 2322–3838，任一切点只需 mid-top 的作品 ≤27.3%（离线 POOL 0%），未达 ≥60% 阈值，长尾分散、内部切不出高频上层。报告 `docs/research/font-mid-hit-stats.md`。本轮改了 `public/marble-drop/js/level.js` + `host.html`，`CACHE_VERSION` 升 `md-v9`。
- **长曲建台剖析 + three 包体度量（v3.57 / P2-39）**：先度量后动手，本轮不落地建台优化。`?profile=1` 开关下把 stageMs 拆成 buildLevel / Stage 构造 / setLevel（几何/字体/贴纸等待）分段，52/120/312/485 拍各 3 次实测——312 拍 buildLevel 占 stageMs 98.4%，是单版贵不是版数失控（长曲已被 `staleStop`/`deadlineMs` 压住 1–4.7 版）；decorate 一次性后处理仅 2–9ms。要省 ≥700ms 就得改布局搜索/采样算法，会移动排布输出、无法保证快照逐字段一致与 violations 不升，故**不落地**。three 按需 bundle 实测仅省 14.2% raw / 12.6% gzip，vendor 已走 HTTP 缓存，不值得改 importmap。报告 `docs/research/drop-build-profile.md`；本轮改 `public/marble-drop/js/level.js` + `scene.js` + `host.html`，`CACHE_VERSION` 升 `md-v10`。线上 prod 禁 SW 冷 context：312 拍 ×3 `levelBuild` 均值 2596ms（used 5、viol 3、hits 485），52 拍 ×3 均值 20ms（used 1、viol 0、hits 81），短曲不退步；`patrol:prod:quick` functional 35/0、17 图 0 错。
   - **字体与贴纸并行（v3.48）**：引擎建台不再「等字体→建几何→拉贴纸」串着走——`scene.js` 的 `setLevel` 现在先同时发起手写体加载与 16 张贴纸纹理请求，几何构建照旧并行，只在进行文字排版前 `await fontReady`、贴材质前 `await stickersReady`。本地干净环境 52 拍示例建台 2368ms → **496ms**（warm 411ms），贴纸首个请求从 726ms 提前到 **180ms**、16 张在 185ms 内并发收完（原来串到 1934ms）。改引擎文件记得递增 `public/sw.js` 的 `CACHE_VERSION`（现 `md-v4`）。
   - **长曲建台（v3.42）**：3 分钟以上的歌（312 拍 / 450+ 次碰撞）建台从 128.7s 压到 19.3s（线上实测，本地干净环境 8.9s）——关卡 tries 加了「连续 3 版无改善就收 + 时间预算」，预算按拍数缩放（短曲仍 24 版，>240 拍 6 版、候选 seed 2 个，选 seed 用 2 版粗算）。`window.__dropTiming` 现在拆出 `pickMs`（比选）/ `stageMs`（iframe 真建）/ `levelBuild`（跑了几版、耗时）/ `violations`，排障先看这四项。改引擎文件记得递增 `public/sw.js` 的 `CACHE_VERSION`（现 `md-v4`）。
   - **首屏分包（v3.36）**：路由除首页外全部改成按需加载（`web/src/router.js`），首屏包 1233.9KB → 224.0KB（gzip 87.8KB），three（约 600KB，只有旧版编排台用）不再随首屏下载；新增 `web/src/idle.js` 统一「空闲 + 省流/2G 跳过」闸门，`routeWarmup.js` 在空闲时预热默认落点（纸墙）的 chunk。上传成片的分片请求带单请求超时（45s/片、合片 120s），卡住的连接会被中断重试，不再让「上传成片」永久停在一个百分比。
- **对位可靠性（v3.25）**：①「一键自动对位」把歌词检索 → 人声起音 → 相位估计 → 逐字吸附 → 抽帧预检串成一次点击，跑完给报告（相位/吸附/低置信字数/空白帧/首尾差/来源/耗时），并可「A/B 试听」同一句（先原相位、再对齐后）用人耳判断；② 吸附给每个字打置信度，弱起音或贴着 ±80ms 窗口边缘的（`conf < 0.35`）在波形上用琥珀点标出来、不静默算「已对齐」；③ 分段的手动设置按「该段起点时间」记着，拖竖线 / 换歌词导致段落重切时仍跟着原来那段走，段被并掉则原地失效并提示「N 段设置已失效」；④ 人声起音表（含量化波形缩略）首次分析后随歌入库（`POST /api/songs/onsets`），再打开作品直接命中——不下载整段音频、不跑 FFT，波形照常画。
   - **预检 / 安全区 / 循环**：导出前自动抽 7 帧做预检（亮度 σ 判空白墙 + 首尾帧差判能否无缝循环），不通过会拦下（可勾「忽略预检」强行导出）；预览可叠加短视频平台安全区（上 8% / 下 20%，只做提示不进成片）；「首尾无缝循环」开启后成片末尾 0.5s 会把片头帧按平方曲线叠回，循环播放不跳帧；页面级「氛围底」用 butterchurn 铺一层随音乐起伏的着色器背景（只做页面背景，不进成片）。
3. **旧版 2D 编排台（已停用，v3.29 归档）**（`#/editor-legacy/:id`，仅保留历史链接排查与回归测试，页面顶部有「已停用」横幅可一键跳到纸墙）：左侧按句编辑歌词与时间戳（当前播放句高亮 + 节拍条动画，点时间芯片把该句起点卡到当前进度，可增删句子）；中间实时预览竖屏成片，带调色盘辉光与沉浸预览（`F`），下方是带节拍刻度的可拖动时间轴；快捷键 `空格` 播放/暂停、`R` 重播、`Esc` 退出沉浸。右侧检查器分「风格 / 画面 / 物理 / 声音」四个标签：10 套模板卡片（主推 `marbleFrost` 整行推荐 + 9 套卡面模板，各带一句中文说明）、4 套配色（「换一换」随机）、背景/粒子/卡片/文字、气泡球与弹珠物理（球径 / 重力 / 恢复推荐值）、节拍分析状态与「重新分析」；草稿自动保存。预览循环播放，改参数自动从头重播，进入页面即尝试自动播放。
4. **导出**：Canvas 逐帧绘制 + 代码合成视频（默认 WebM VP9/VP8；`exporter.exportFormats()` 检测到 H.264/AAC 支持时编辑器可选 MP4，Chromium 159 实测直出 `video/mp4;codecs=avc1.42e01e,mp4a.40.2`；30fps）。**第 40 轮 R9 导出通道升级为「WebCodecs 精确帧优先 + MediaRecorder 回退」**：新增 `web/src/render/preciseExport.js`（Mediabunny）按帧序号 `add(i/fps, 1/fps)` 编码，时间戳不取真实时钟，故帧数恒等于 时长×fps、成片 PTS 严格等间隔、播放器可精确 seek；WebM 走 VP9+Opus、MP4 走 H.264+AAC 且 `fastStart:'in-memory'`（`moov` 前置秒开）；同机 30s/900 帧实测精确通道 **900/900 帧、14.0s**，回退录制通道 **668/900 帧、31.1s**（真实时钟抓帧丢帧）；WebCodecs 缺失 / 编码报错 / 离线混音失败自动回退旧链路（按钮文案区分「编码中」与「渲染中」，`window.__FORCE_RECORDER__=true` 可强制回退便于巡检）；`bun run verify:export:precise`（`FORMAT=mp4` 出 MP4、`LEGACY=1` 验回退）断言帧数、音轨编码与 `moov` 位置。画布捕获优先 `captureStream(0)` + 导出循环每帧显式 `requestFrame()`（不支持 `requestFrame` 的内核回退 `captureStream(fps)` 自动捕获），导出循环用 `done` 标志 + `cancelAnimationFrame`/`clearInterval` 在 `finally` 中彻底停机并停止捕获轨，避免结束后残留 rAF 循环把画布重绘成终帧、污染同页后续导出的成片；弹珠模板会在导出前预跑整条物理时间轴，用 `OfflineAudioContext` 把原曲与全部命中叮当声离线混成一条音轨录进成片；成片与封面帧存入项目存储。导出按钮按阶段显示文案：**渲染中 x% → 上传成片 x%（直传进度，≤49MiB）/ 保存中…（登记，网络波动重试 i/2）→ 上传成片 i/n（>49MiB 或直传失败回退分片，单片失败自动重试）**；导出完成会撒礼花、弹出「下载成片」按钮（不遮挡再导出），作品库可筛选/搜索/悬停预览 / 下载 / 分享 / 删除 / 继续编辑；列表按更新时间倒序、**真分页**（`updated_at DESC, id DESC` 复合游标 + 「加载更多」，服务端 `total` 报真实总数，条数 chip 写「共 N 个作品」/ 筛选态「筛选 X 个（共 N）」，某页失败明确「还有 N 个作品没加载出来」并给重试，不把残缺列表当全部），加载失败时错误面板带「重试」按钮（防连点），删除确认写明误删不可恢复；删除时关联数据（布局缓存 / 分享行 / 存储对象）清理失败**不再静默**——作品照常删除，同时以非阻塞面板如实提示「部分关联数据清理失败，将在后台定期回收时处理」（不写「已彻底清除」），服务端响应带 `warnings:[{scope,code}]` 并落结构化日志。**第 5 轮接入平台 ST-125 直传直取**：≤49MiB 的歌曲/成片由云函数签发公开可见上传直传 URL（`getUploadUrl(..., { visibility: 'public' })`），浏览器 XHR `PUT` 直传到存储（按钮/进度条显示「上传中 x%」「上传成片 x%」，失败自动回退单次 / 分片上传）；**第 6 轮（R6-01~R6-04）**：直传 PUT 对 `NETWORK_ERROR`/`TIMEOUT`/HTTP 5xx 最多重试 2 次（退避 1s/2s，每次重试都重新 `POST upload-url` 换新凭证；4xx 不重试直接回退；`ABORTED` 不重试不回退），重试期间进度不归零并显示「上传中/上传成片 44% · 网络波动重试 1/2」，回退分片前提示「改用分片上传 1/n」；导出码率按曲长自适应（`pickVideoBitrate`：目标单文件 ≤42MiB，30s 仍封顶 6Mbps、180s ≈1.83Mbps），180s 成片 ≈33–35MiB 也能走直传单文件；删除作品/歌曲时 best-effort 清理存储对象（单文件/封面/全部分片）与关联 `uploads` 行，`upload-url` 签发前顺带惰性清扫过期凭证（未消费 >24h 先删对象再删行；已消费 >7 天只删行；每次最多 20 行）；成片落库为单文件公开直链（无 `resultParts`），作品库 `<video src=直链>` 悬停即播（秒开，不再拼 Blob），下载 `fetch(直链)`→Blob 并显示百分比进度；>49MiB 或直传失败回退分片（>49MiB 的 `.wav` 先尝试客户端 16-bit 重打包）；旧分片记录与 `/api/audio` 128KB Range 代理保留兼容。作品库对分片成片**懒加载**：打开列表不预取成片字节（封面 poster 直接显示），悬停卡片才按需组装并显示「正在加载成片…」轻量提示，点下载时按钮显示百分比进度；全站错误提示统一经 `friendlyError` 转为中文（网络异常 →「网络开小差了，请检查网络后重试」，5xx →「服务暂时不可用，请稍后重试」，中文业务提示原样保留，英文原文只进 console.warn）。 **第 7 轮（R7-01~R7-05）**：直传登记（`songs/upload-complete`、`videos/:id/result`）对 `NETWORK_ERROR`/`TIMEOUT`/5xx 最多重试 2 次（退避 1s/2s，只重发同一 uploadId 的登记 POST、不重传文件本体；UI 显示「保存中… · 网络波动重试 i/2」），首次登记实际成功但响应丢失（409 `UPLOAD_USED`）时按 uploadId/path 回读恢复已建记录（`{via:'direct', already:true}`），服务端 `claimDirectUpload` 幂等（产物在库则不插行/不覆盖/不写 parts，产物不存在允许重新登记，不同访客仍 403/404）；`xhrPut` 去掉固定 180s 总超时改为 45s 进度看门狗（持续有进度永不超时，停滞 45s 才 abort 走重签重试），直传阈值 45MiB → **49MiB**；封面 PUT 复用同一 URL 最多重试 2 次（500/1000ms，4xx 直接跳过）；**超大无损 WAV 客户端 16-bit 重打包**（`web/src/audioRepack.js`）：>49MiB 的 `.wav`（如 48kHz/24bit 立体声 180s ≈51.8MB）在浏览器解码后重打包为 16-bit PCM WAV（保持原采样率/声道/时长，180s 48kHz 立体声 ≈33MB）→ 走直传单文件，UI 显示「转换中…」→「无损大文件已转为 16-bit WAV 直传（xx MB）」，重打包后仍超限/解码失败/非 WAV 则原样分片并提示「大文件改用分片上传」；`request()` 对 GET/PUT/DELETE 遇 `NETWORK_ERROR`/502/503/504 自动重试 1 次（600ms），POST 不重试。

- **作品库批量管理（v3.125 / P2-83）**：`#/gallery` 工具栏点「批量管理」进入多选模式，勾选卡片或点「全选当前筛选（N 个）」后点「删除所选」，二次确认写明数量与「删除后无法恢复」；后端 `POST /api/videos/batch-delete` 逐条按访客归属校验并复用单删同一套级联清理（布局缓存 / 分享记录 / 成片与封面存储对象），前端按 10 条一批串行执行并实时显示进度条，只按真实删除结果移除卡片，部分失败保留失败项可重试，级联清理失败照旧非阻塞如实告知。全选仅覆盖当前筛选已加载作品，未加载需先「加载更多」。回归见 `bun run verify:gallery-batch`。

## 界面截图

| 首页 | 音乐台 |
| --- | --- |
| ![首页](docs/screenshots/home.png) | ![音乐台](docs/screenshots/composer.png) |

| 快歌超域守卫卡（句长 / 字间隔 / BPM + 拆句 / 纯音乐入口） | 自动拆句后正常进纸墙的成品画面 |
| --- | --- |
| ![守卫卡](docs/screenshots/drop-guard.png) | ![纸墙成品](docs/screenshots/drop-stage.png) |

| 作品库 | 顶栏「开源 + Star」悬停 |
| --- | --- |
| ![作品库](docs/screenshots/gallery.png) | ![开源入口](docs/screenshots/star-hover.png) |

> 以上 6 张截图为 v0.3.0 按线上 3D 纸墙真实页面重截（1440×900，`scripts/review/refresh-assets.mjs`；含首页顶栏「开源 + Star」与页脚「源码已开源」）。弹珠落片动态预览见仓库根 `preview.webp`（640×1136 动画 WebP，v0.3.0 从纸墙重录：95 帧 / 13.1s / 2.77MiB，按实时帧间隔编码）。社交预览图 `docs/social-preview.png`（1280×640）同步按新 UI 重制。

## 特性

- **积分中心与平台支付（2026-12-22）**：顶栏新增「积分」入口，打开页面内浮层即可完成购买积分与订单查看，全程不离开 `music-reel.adep.top`。当前启用**微信支付**（内嵌 `<iframe src="https://adep.top/pay/:orderNo?token=…">` 托管收银台扫码）与**支付宝**（跳转收银台，新窗口打开平台托管页自动拉起支付宝扫码）；渠道启停由 adep 平台统一控制（平台 `payment-methods` 目录 + 管理后台 `payment.channel.*.enabled` 开关），项目侧无渠道开关，前端只在平台返回多个渠道时展示单选并记住选择。支付宝跳转收银台下单统一传 `returnMode=platform`：支付成功后先回 adep 平台托管页 `/pay/:orderNo`（醒目「支付成功，已确认到账」），平台页通知原积分中心标签立即查单入账并聚焦/自动关闭支付标签（关不掉时有兜底提示，3 秒倒计时返回或点按钮回积分中心），不再留下两个积分中心标签页（旧 `#/pay-return/<orderId>` 桥接页与 `PayReturn.vue` 已无调用方，于 2026-12-24 清理移除）。点击套餐 → 后端 `POST /api/points/order { packageId, channel }` 调 adep 平台项目支付 API 创建收款单（本地订单 id 作为 `outTradeNo`）；平台收银台在支付成功/关闭时通过 `postMessage`（仅发往 `returnUrl` 所属 origin）通知外层页面，外层校验 `event.origin === 'https://adep.top'` 与 `outTradeNo` 后调 `POST /api/points/order-status` 向平台查单核验并幂等入账（同时有 2.5s 轮询兜底），余额与订单状态实时刷新。平台侧支持**沙盒支付渠道**（`ADEP_PAYMENT_CHANNEL=sandbox`，服务端显式配置且项目命中平台白名单时可用）：收银台显示「沙盒测试 · 不产生真实扣款 / 模拟支付成功」按钮，走与真实支付完全相同的履约 + 回调链路，便于不花钱联调；切换真实渠道只需把项目 env `ADEP_PAYMENT_CHANNEL` 改为 `wechatpay` 或 `alipay`。数据表 `points_accounts / points_orders / points_ledger / points_holds`：流水记变动后余额（`balance_after`）、业务类型/单号（`biz_type`/`biz_id`）与备注，`reason` 覆盖充值/消费/退款/赠送/过期/管理员调整，新旧双唯一索引兜底幂等入账与扣费；`points_holds` 记录预扣→结算→退款生命周期。云函数 `points`、`points-pay-notify`，消费底座 helper 在 `functions/_shared/points.ts`（原子预扣/结算/退款，余额不足拒绝、并发不负余额、业务键幂等），`GET /api/points/ledger` 提供隔离分页流水与余额。支付回调不信任 body 金额/状态，一律凭平台查单确认 `paid|fulfilled` 且业务单号/平台单号/金额/项目一致后入账。**首个积分消费场景（PAY-02）**：站点统一 AI 音乐生成按首扣积分（env `AI_MUSIC_POINTS_COST` 缺省 10、0 免费、非法回落默认），预扣→成功结算→失败退款幂等；用户自带 Key（BYOK）与站点未配置时不扣费；`requestId` 幂等键防重复扣费，`GET /api/points` 下发 `pricing { aiMusicCost, siteConfigured }`，前端展示本次消耗与余额，余额不足拦截并打开积分中心。**账单与消费记录（PAY-03）**：积分中心拆为「充值 / 充值记录 / 积分明细」页签；订单支持分页与状态筛选（待支付 / 已支付 / 已关闭 / 已退款），待支付可继续支付、刷新状态或主动关单（关单前先向平台核验，已支付则按正常入账不误关）；明细按类型与时间范围筛选，后端汇总累计充值 / 消费 / 当前余额随筛选更新，可导出 CSV（UTF-8 BOM、转义与防公式注入、文件名含日期）；订单详情抽屉展示完整单号、时间线、金额、积分与收银台入口。环境变量见 `.env.example` 末尾（`ADEP_PAYMENT_BASE_URL / ADEP_PAYMENT_PROJECT_ID / ADEP_PAYMENT_API_KEY / ADEP_PAYMENT_CHANNEL / AI_MUSIC_POINTS_COST / APP_PUBLIC_URL`，全部 `clientVisible=false`），出网白名单 `FUNCTIONS_FETCH_ALLOWLIST` 需含 `adep.top`。**发票申请与记录（PAY-05）**：积分中心新增「发票」页签，抬头管理（个人/企业、名称、税号企业必填、邮箱、电话、地址、开户行、账号、默认抬头）、可开票已支付订单多选与合计、提交申请、申请记录与状态（待处理/处理中/已开具/已驳回）、驳回原因展示、已开具发票私有下载；充值记录已支付订单可「申请开票」并预选。发票链路服务端代理平台发票 API，项目 Key 只在服务端请求头、`externalUserRef` 强制取自 `x-visitor-id`，不下发前端；无新增环境变量，复用同一组 `ADEP_PAYMENT_*` 配置。**发票互锁与体验增强（P10-T1，参照 image-text-edit）**：`GET /api/invoices/eligible-orders` 过滤平台 `status=refunded` 与本地 `points_orders.status=refunded`（按 `outTradeNo` 对齐本地订单号）并同步扣减 `total`；`POST /api/invoices` 提交前 `assertOrdersInvoiceable` 预检，已退款 / 不在平台可开票列表返回 `409 INVOICE_ORDER_NOT_ELIGIBLE` 且不发起申请；共享 `findActiveInvoiceApplicationForOrder`（按访客分页扫描申请记录，最多 20 页 × 100 = 2000 条，超限 fail-closed 抛 `503 INVOICE_LOOKUP_INCOMPLETE`）与 `findOrdersByAnyIds` 已就绪（本站暂无管理员主动退款入口，退款发起侧互锁待有入口时接入）；发票页签补开票备注（≤200 字）、可开票订单分页加载更多、申请总数与轮询提示、提交成功含申请号并高亮、已退款订单不可开票文案。**运营与风控增强（PAY-07）**：待支付订单超时惰性归位（前端倒计时，已付不误关）、下单按访客限流（超限 `429 RATE_LIMITED`）、积分批次 FIFO 扣减与惰性过期 sweep（绝不负余额）、兑换码发放（幂等 / 次数上限 / 可禁用）、退款逆向撤销未消费剩余（已消费不追回、转人工）、异常告警（本地 `[points-alert]` + 可选 webhook，失败容错不阻断主流程）；全部能力由 env 开关与默认值控制，口径见 `docs/points-payment.md` PAY-07 节。**账号登录绑定与资产归并（PAY-09）**：平台账号授权跳转 → 一次性 code 服务端换票 → 游客资产（余额/订单/流水/扣减/批次/歌曲/视频/素材/上传）幂等归并到账号，跨设备登录恢复；冲突拒绝——游客已绑另一账号 `409 ACCOUNT_VISITOR_CONFLICT`、账号间互并 `409 ACCOUNT_CONFLICT`、平台 merge 失败不落绑定不发会话；身份解析按会话归属（`x-adep-session`，服务端只存 sha256 摘要），伪造 `x-visitor-id` 无效，会话撤销/过期 401 不回落游客态；`account_audit` 记录登录/冲突/失败/退出，不落明文 token/code/Key/邮箱；前端顶栏与积分中心有登录/退出入口与归并提示，退出时清 token、轮换访客 id 并刷新，不残留他人资产。配置复用 `ADEP_PAYMENT_*`（允许 `ADEP_ACCOUNT_*` 覆盖），Key 只在服务端；会话有效期 `ACCOUNT_SESSION_DAYS`（缺省 30 天），回调 origin 可用 `ADEP_ACCOUNT_REDIRECT_ORIGIN` 覆盖。平台账号接口上线前不发布音乐站；生产三表幂等迁移与 `deploy` / `site:deploy` / 线上只读冒烟待上线后执行，口径见 `docs/points-payment.md` PAY-09 节。**积分中心独立页（PAY-13）**：`#/points` 独立页面承载购买、充值记录、积分明细、发票、兑换码五页签；支持 `?tab=orders&order=...`、`?tab=invoices&invoice=...` 深链与刷新保持；顶栏积分入口直达页面（余额不足仍可唤起旧浮层）；账号归属提示、发票状态手动刷新与 10s 自动轮询、状态变化提示与已开具下载。**高清导出付费档位（PAY-12）**：导出工具条画质默认「标准（免费）」保持不变；选择「高清（6 积分/次，`EXPORT_HD_POINTS_COST` 可覆盖）」时按 `videoId:attemptId` 幂等预扣积分（余额不足 402 拦截不产出成品），成片上传成功后结算、失败/取消/离开页面自动退款。非取消补上传失败面板显示真实暂扣分值 +「放弃并退款」按钮；关页/切路由/卸载退款走 `fetch keepalive` 可靠通道（身份靠自定义 header，不用 sendBeacon）；服务端 30 分钟 TTL 惰性自动退（`created_at + TTL`，四入口清扫，`EXPORT_HOLD_TIMEOUT_MINUTES` 可覆盖），`GET /api/points` 下发当前预扣 `expiresAt`。另设只读观测路由 `GET /api/points-ops/residue` 统计 `.res.part` 临时分片残留（只列举不删对象，巡检报表 warn 不影响退出码）；最高 12Mbps 码率 + 192kbps 音频；积分中心充值页展示积分用途与当前预计可用次数；`verify:export-pay` / `verify:points-ops` / `verify:residue-local` 覆盖。**每日资金对账与补单（PAY-11）**：定时比对平台项目支付订单与本地 `points_orders`，识别漏单 / 金额或状态不一致 / 本地已付平台未付 / 长期 pending / 已退款未冲正等差异并按指纹去重告警；受保护端点（`x-reconcile-secret`，不接受访客头替代）提供手动重跑、单笔重查（`recheck`，复用既有 sync/退款链路不绕过校验）与幂等补入账（`credit`），对账运行与修复审计落库；平台已付本地无单只告警不自动补建，金额不一致不自动修复。**已上线（2026-12-22）**：平台订单列表接口 adep `76ff06bf` + 镜像 `adep:incr-20261222-100029`，音乐站迁移 5 表并发布 `points-reconcile v2`，GitHub Actions 每日 08:30（北京）对账 `points-reconcile.yml`；`verify:reconcile` 84 项全绿，线上 run `50954150955` 成功（仅余 1 笔测试单 `stale_pending`），详见 `docs/points-payment.md`。**运营后台与积分看板（PAY-14）**：新增 `#/ops` 管理页与受保护云函数 `points-ops`（`x-ops-secret` 常量时间鉴权，缺省回落 `POINTS_RECONCILE_SECRET`/`POINTS_ADMIN_SECRET`，未配置 503、缺错 401）；兑换码后台化（`MR-XXXX-XXXX-XXXX`，服务端仅存 sha256 哈希与末 4 位掩码，明文只在创建响应显示一次，支持批次/面额/次数上限/有效期/启停；同访客同码幂等、耗尽/过期/禁用明确拒绝，旧 env 兑换码兼容），人工发放按 `requestId` 全局幂等（跨归属复用 409）并写 `ops_grant` 流水与审计，操作审计覆盖 `voucher_create/voucher_disable/voucher_enable/manual_grant`；运营看板展示账户/总余额/期间发放扣减退款净增/付费账号/客单价/已支付与待支付订单/过期积分/生效兑换码/最近对账/日趋势/最近流水与审计，支持单归属查询；管理密钥仅存标签页 `sessionStorage`，退出清除。`verify:points-ops` 77 项全绿；线上 API 23/23、浏览器 26/26，详见 `docs/points-payment.md` PAY-14 节。**PAY-09/PAY-10 闭环验收（2026-12-22）**：超级管理员真实账号回跳登录/游客 50 分资产归并验收通过（`/api/auth/me` 200 `loggedIn:true`，刷新保持）；生产真实 AI API `100.64.0.2:43140` 配置后测试访客真实生成扣 10 分（余额 0）、`songs v29` 约 20s 回存 266777 bytes 并结算；测试发票管理员审核/开具后下载 502 经 `ca5e066` 修复（`invoices v9`），私有下载 200/880 bytes PDF。普通非管理员账号（aaa）退出超级管理员会话后授权回跳同样端到端通过（`/api/auth/me` 200、`externalUserRef=adep_user_E964J1UXbYqhq3G6A5R2W8WABfgfjhx3`、刷新保持）。**真实付费账号 aaa 闭环补验（2026-12-22）**：¥1 订单 `ORD-20261222-8942532b83` 入账 10 分后真实 AI《雨夜霓虹》失败，`songs v38` 失败终态自愈补退 10 分（流水 `id_6a689fed4614457af151`）；真实发票申请 `PIV-20261222-40334b4c96` 经管理端上传 868 bytes 测试 PDF（标注非真实税务发票）并开具 `20261222000000000002`，用户侧私有下载 200/868 bytes，积分中心显示已开具与正确时间并可下载（`PointsCenter.vue` 修复 ISO 时间 1970）；跨设备新会话登录余额/发票/下载一致。仅余 PAY-08 支付宝商户额度。
- **第 8 轮 · 节拍预分析 + 入库缓存（v3.14）**：上传前在浏览器本地用原算法预分析节拍（「分析节拍中…」→「节拍已预分析 · N 拍」），随歌写入 `songs.rhythm_json`（失败/超时静默不阻断上传）；编辑器打开时若缓存版本匹配直接应用、**不再整段下载音频**，秒出「节拍已对齐 · 312 拍」（线上 51.8MB 24bit WAV：弱网整段下载分析 **182.2s → 1.5s**，`rhythmSource=cache`、`audioByteFetches=0`）；老歌 / AI 生成歌 / 版本不匹配自动回退旧「下载+分析」并尽力回写（`POST /api/songs/rhythm`）；同会话音频交接（单条 ≤40MiB 内存缓存，Editor 卸载释放）让导出离线混音与分片导出**零网络下载**（线上 `audioByteFetchesThroughExport=0`）。算法版本常量 `RHYTHM_VERSION` 前后端同步（`web/src/render/marbleRun.js` 与 `functions/_shared/rhythm.ts`）。**预分析结果延迟到登记阶段才读取**（直传 PUT / 分片全传完后最多等 3s），大文件上传期间预分析并行推进、慢设备 >3s 也不丢；内置示例曲内置 `DEMO_RHYTHM`（52 拍）随 `POST /api/songs` 入库，历史 12 首无主示例歌已通过 `scripts/maintenance/backfill-legacy-rhythm.mjs` 回填 `rhythm_json`，打开即命中缓存零整段下载。
- **v0.2.0 · 直传直取与稳定性大版本**：把第 1–7 轮严格评审修复与体验升级收口为可复现发布——≤49MiB 歌曲/成片/封面走平台 ST-125 直传直取（直链 `<video>` 悬停秒播、`fetch(直链)` 下载/试听/节拍/离线混音），直传 PUT / 登记 / 封面 / 幂等请求均有界重试、45s 停滞看门狗、登记幂等恢复，删除与过期 `uploads` 自动回收存储对象，180s 长曲自适应码率 ≈33MiB 直传，51.8MB 24bit WAV 客户端重打包 16-bit 后直传；配套 `bun run patrol:prod` 线上巡检与 GitHub Actions 每日巡检。详见 [`docs/releases/v0.2.0.md`](docs/releases/v0.2.0.md) 与 [`CHANGELOG.md`](CHANGELOG.md)。
- **3D 纸墙渲染器（v3.22，内置开源引擎）**：`web/src/render/mdPlan.js` 把本项目已有的「歌词时间轴 + 节拍表」翻译成 [GordenSun/marble-drop-mv](https://github.com/GordenSun/marble-drop-mv) 的关卡数据（主题关键词打分 / 分段 / 天气覆盖 / 道具轮换 / 轨道），`web/src/render/marbleDrop.js` 把引擎放进视口外同源 iframe 逐帧驱动并取像素（不污染主包、不动全局），`#/drop/:id` 是它的工作台页面；引擎与素材（three、站酷快乐体、320 张贴纸、64 张图片立牌）在 `public/marble-drop/`，许可见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。**v3.198 起经典模式使用 `public/marble-drop/classic/`（v1 引擎 `LEVEL_VERSION=2`，与 v1 逐字节同源，仅共享主引擎的字体/贴纸/道具/vendor three）+ `web/src/render/mdPlanClassic.js`；多球模式沿用 `public/marble-drop/` 与 `mdPlan.js`（`LEVEL_VERSION=13`，v3.209 起原版风味定稿：碰撞目标与墙面统一 v1 口径，无切换开关）**。仍是纯代码渲染：iframe 里 three.js 逐帧出画面，不调用任何文生视频模型。
- **纸墙多球（v3.130）**。在「画风模板」下选择「自动 · 按声部」或「按数量」。默认按四个频段分配已有起音，用 1–4 颗球表示有碰撞的组。百分比表示频段功率占比，主球在强拍推镜时受到强调。禁用一带后，起音并入最近可用带，选择随作品保存。按数量可选择 1–6 球轮转或自动推荐。分析不可用时保留数量选择并说明原因。两种模式都保留原声，不分离乐器。
- **纸墙合奏（v3.140 / v3.142）**。「双球合奏」按原起音交替分球，「动态合奏」按声部安排出场。两种模式共用原纸墙和固定斜板。`level.js` 按起音间隔、强弱和布局种子排落点，按进出速度差确定板面法线。常规跳跃用单球的重力值，过密或过疏的拍点按飞行时间调整弧高，超长延音在墙前滑行。自选模式使用金色细环、蓝色条纹和独立出场。混音保持一音一撞，只有手动确认的齐奏或独立事件表允许跨轨同拍多撞。默认仅播原曲，碰撞音色可分别调节。声部在本机按 44.1 kHz 估计，分析失败回退原分球方式。**自动分声时，可见延音只由真实起音决定**：一个声部在最后一击后最多留 2 秒，两次起音相隔 ≥1.75 秒就拆成两次出场（旧球从下方退出、新球从上方落下），估计出来的频带活跃区间不再让球在半空空等；导入事件表仍按作者声明的 `endMs` 执行。导出复用预览的分球结果。若引擎版本或每球撞击数与编排不符，页面会提示刷新并阻止保存错误布局。歌词随镜头显示在音片下方，贴纸为球道留出空间。镜头随出场声部调整，原曲固定，画面和碰撞声随相位滑杆移动。导入前核对轨道名和事件数，再点「确认导入」。编排设置自动保存，失败可重试。此前版本的桌面离线工作台已实测 1080×1920 MP4 和两种 WebM 导出，实时录制有掉帧。三四轨仅开发环境试验，正式服务端到端、真机和人工准确率待验。
- **拍点与取景**。`mdPlan.js` 按毫秒生成网格，120 ms 连击逐点保留，强度取实测值。长音空档不插点，少于 4 个有效输入点才走均匀兜底。段间轨道只用真实空档，快句排不下时换行寻位。多球镜头在碰撞点越界时修正取景，球色余辉持续 0.9 秒，球灯随换手平滑过渡。每拍只由一颗球碰撞。排布时按实际接触角度避开其他球的轨迹，开场滑轨和退场也参与检查。缺少整组图片道具时用音符道具。
- **缓存**。`songs.bands_json` 增加起音时间序列摘要，布局缓存区分合并后每颗球的归属。旧缓存未命中时自动重算。`BANDS_VERSION=2`、`ENSEMBLE_VERSION=3`、`LEVEL_VERSION=10`、SW `md-v27`，节拍检测仍为 `RHYTHM_VERSION=2`。详见[多球设计与验收](docs/design-multi-balls.md)。
- **对位与歌词工具链（v3.23，浏览器内纯函数）**：**起音表缓存**：`onsetsPayload()/onsetsFromPayload()`（`ONSET_VERSION=1`，超 96KB 先丢波形缩略再丢整块，坏版本一律 null）配合 `functions/_shared/onsets.ts` 入库校验，命中缓存时 `Drop.vue` 不 fetch 音频、不跑 FFT，波形直接用 int8 量化缩略（1400 列约 5KB）重绘。`web/src/render/audioAlign.js` 自带迭代 radix-2 FFT（512 点 / 256 跳、分析采样率降到 ~22kHz）——16 个对数子带覆盖 1–4kHz，按「中置声道能量占比」给每帧加权（人声居中、伴奏多在两侧），`log1p` 压动态后取 superflux 峰值得到起音表；`estimateGlobalOffset` 用 20ms 三角核把「逐字时间 ↔ 最近起音」做加权重合（2ms 步进 + 偏移惩罚），`snapUnits` 在 ±80ms 内把每个字吸到最强起音并守住同句字序，`shiftLines` 平移歌词行、`peakEnvelope` 出波形缩略；`web/src/lyricsSources.js` 解析 LRC（多时间戳、`[offset:+500]` 按提前语义、卡拉 OK 标签清理）/ SRT / VTT / 纯文本，并向 lrclib 多轮降级检索（实测响应带 `access-control-allow-origin: *`，浏览器直连、不需云函数代理）。`Drop.vue` 里相位偏移只参与时间换算 `stageTimeAt(v) = v − offset/1000`，与「重建关卡」像素级等价但零延迟；`ambient.js` 动态加载 `butterchurn` + `butterchurnPresetsMinimal`（MIT，不进首屏包，关闭开关则不下载），音频图 `createMediaElementSource → AnalyserNode → destination`（必须接回目的地，否则整页没声），22s 换一次预设。 v3.27 起，导出时把这份起音统计与对位结果一起写进成片自检报告（`web/src/render/exportReport.js`），报告里的 `onsets` 字段与页面同源。
- **界面（Aurora Glass 设计系统，v3.2 重构）**：深空紫底 + 极光柔光/星点背景、磨砂玻璃面板、樱粉→长春花蓝→天青渐变主色、宋体衬线展示标题、40+ 统一线性 SVG 图标、胶囊导航与页面过渡；底部常驻弹珠吉祥物「小弹珠」（瞳孔跟随鼠标、眨眼、随播放/导出/排不下切换表情并说台词，点击随机卖萌，≤760px 自动隐藏）；导出成功礼花 + 堆叠 Toast；响应式适配 1200 / 1080 / 760px 与 `prefers-reduced-motion` 降级。界面只做壳层，不影响成片画面与任何渲染/物理/导出逻辑。
- **需求与实现文档**：`marbleFrost`（弹珠落片 · 霜玻风铃）的总体需求、硬约束、代码地图与验收基线见 [`docs/requirements-marbleFrost.md`](docs/requirements-marbleFrost.md)；优先级路线图与 P0/P1/P2 行动计划见 [`docs/plan-marbleFrost.md`](docs/plan-marbleFrost.md)。
- **技术栈**：前端 Vue 3 + vue-router + Vite，帧合成引擎为纯函数 Canvas 渲染（同一份 `(config, ms)` 可在编辑器预览与导出逐帧复现）；弹珠模板物理用 **planck.js 1.5**（Box2D 2D 刚体引擎，纯 ESM、无 WASM/异步初始化）；玻璃折射版额外用 **three.js 0.187**（WebGL `MeshPhysicalMaterial.transmission` 真折射玻璃）做渲染层；后端 Bun 云函数 + SQLite。
- **两条生成路径**：提示词谱曲（适配层可插拔）/ 已有音频改造，同一套编排与导出管线。
- **AI 服务前端配置（v3.4 / P2-66）**：站点 env 的 5 个音乐配置（`MUSIC_PROVIDER / MUSIC_API_BASE / MUSIC_API_KEY / MUSIC_MODEL / MUSIC_STYLE_DEFAULT`）全部可在前端弹窗配置：字段旁有环境变量徽标、https 申请/获取链接与 `?` 帮助悬浮教程；支持「测试连接」、密码显隐与清空。云函数优先用请求里的用户配置、否则回落站点 env；**安全口径**：用户自带 API 地址时整份配置以用户提交为准，绝不把站点 env 的 `MUSIC_API_KEY` 发往用户主机，Key 不落库、不写日志、不回显。上游协议为 Suno 兼容桥接形状（`POST {base}/generate`、`GET {base}/feed/{id}`）；平台出网在 `ctx.cloud.fetch` 受限时自动回退 `globalThis.fetch`（本地 `adep serve` 需把目标主机写进 `FUNCTIONS_FETCH_ALLOWLIST`）。**P2-66 回存三道闸**：下载回存前先校验 content-type 必须 `audio/*`、魔数必须识别为有效音频、MP3/WAV 实测时长须达下限；`duration_ms` 只取音频字节实测（不信服务商回声），解析不出按失败；OGG/FLAC 只识别魔数、fail-closed。AI 生成下限 **30s**，与纸墙 `marbleLimits.minDurationMs` 同源（`verify:ai-music-flow` 断言两侧一致；env `AI_MUSIC_MIN_SECONDS` 可覆盖）；余额不足 402 带 `needed/balance` 透传并出可读面板。生产 `POST /api/songs/generate` 未造会话实测；纯音乐通常仅 4.7–6.8s，提示词须带歌词。
- **一键体验示例作品（v3.4）**：`web/src/demo.js` 预置完整 `marbleFrost` 示例（`piano-slow-fast.m4a` 30s、5 句 36 字、球 160 / 重力 680），入口在首页主按钮、音乐台「载入示例作品」与未配置自动弹窗底部；同一浏览器复用本机缓存 id，不重复占库。
- **十套视觉模板**（v3.20 收敛掉 `marble`/`marbleGlass`、旧作品自动归一化为 `marbleFrost`；v3.110 把卡面扩到 9 套——新增 `aurora` / `candy` / `bloom`，见 `web/src/render/cardTemplates.js`）：
  - **弹珠落片 · 霜玻风铃**（marbleFrost，主推）：霜玻璃窗墙 + 每片由墙上 **F 形金属架**固定的拨片（击退 + 弹簧回弹）+ 未撞呈淡玉/白瓷、撞后点亮为各自专属彩色的玻璃拨片 + 拨片旁白色衬线单字歌词 + 固定金属轨道支架 + 烟雾尾迹 + 拨片背面火花 + 肥皂泡虹彩弹珠 + 飘落枫叶；共用 planck 物理、瓷片叮当声与导出管线（细节见下方「霜玻风铃渲染层」）。
  - **雾感毛玻璃**（mist）：毛玻璃卡 + 真实缩略图模糊快照 + 逐字卡拉OK高亮 + 前/下句预览。
  - **风铃挂卡**（wind）：黄铜弧形挂杆 + 逐字吊卡摆动 + 节拍泛光 + 气泡球；超 12 字自动改用宽横卡，不再随机散卡重叠。
  - **霓虹描边**（neon）：合成波暗底 + 透视网格 + 霓虹灯管字闪烁 + 底部进度灯管。
  - **胶片怀旧**（film）：齿孔胶片带 + 漏光 + 帧号/REC 标记 + 暖棕衬线打字机字幕 + 颗粒/划痕/暗角。
  - **舞台聚光**（stage）：三束追光 + 浮尘 + 幕布 + 聚光衬线大字扫光 + 进度金线。
  - **极简卡片**（clean）：瑞士极简纸卡 + 深墨水逐字点亮 + 编号/进度条（plain 模式自动改浅色字）。
  - **极光星轨**（aurora，v3.110）：深空渐变 + 三团模糊极光雾 + 细亮丝 + 相位闪烁星点；歌词是发光白字逐字点亮，下方星座轨跟着唱到的位置亮起，文字区有上下渐隐压暗衬。
  - **糖果甜系**（candy，v3.110）：奶油粉彩底 + 漂移彩点阵 + 带阴影/高光/糖针的软糖；歌词写在会轻摇的糖果药丸卡上，逐字转深色，底部糖果进度条。
  - **花信手账**（bloom，v3.110）：纸纹底 + 水彩晕染 + 压花标本 + 极淡稿线；歌词是一张带和纸胶带、左下小花章的纸笺，衬线墨字随进度扫过高亮。
  - 所有卡面模板共用 `lyricState` 时间轴分句：长句自动折行、长英文单词折行、无歌词时只画卡面背景、`night` 深色配色自动适配。
- **弹珠物理与碰撞**（marble，`web/src/render/marblePhysics.js` + `marbleLayout.js`）：
  - 布局：纵向间距按歌词节奏间隔加权（密近疏远），横向递推小幅蜿蜒、相邻片横向差受限；拨片倾角跟随相邻段方向，段首 / 长句 / 多字更大更近，形成近 / 中 / 远三层；背景空拨片自动避让主拨片；
  - 刚体世界：弹珠是带连续碰撞检测（bullet CCD）的刚体圆，飞行段只受重力（680 px/s²）支配；每片歌词拨片是绕顶部黑珠用 `RevoluteJoint` 铰接的动态刚体，带回正弹簧阻尼，命中后由真实角冲量驱动余摆；
  - 命中判定：由 planck 的 `begin-contact` 接触回调给出真实接触点/法线（不再用时间窗 + 半径估算），并通过碰撞分组过滤保证只与当前目标拨片碰撞，不误碰其它拨片、不穿模；
  - 弹射：每次命中后按抛体运动解算下一段初速度（含接触提前量迭代补偿），让球在下一句歌词时间点落到下一片拨片；实测命中时序误差 ≤ 55ms（常见 0–40ms）；
  - 节奏变化：每段飞行按段索引的黄金比低差异序列确定性编排三种节奏——「冲刺」起步慢飘、飞行中段一次向下加速并横向甩尾（快）；「托慢」先快弹出去、后半程被空气托住缓缓飘落（慢）；「弹停」命中后小球先在拨片上轻轻弹起悬停片刻再落回重新弹射（慢）；中段脉冲在解算初速度时按剩余时间解析扣除，仍按歌词时刻命中；
  - 拟人镜头跟拍（`engine.js` `_updateMarbleCamera`）：不再把弹珠钉死在画面固定位置，而是二阶弹簧-阻尼云台（0.9Hz / ζ≈0.6）带动相机位置与速度——球加速时镜头被甩在后面，球慢下来或折返时追上并略微过冲；先对球速做 τ≈150ms 低通模拟反应延迟，再按平滑速度做前视预判；叠加低频手持微晃（摇得越快手越不稳）与命中瞬间的轻抖；画面四周设软弹簧安全框，球快贴边时镜头慌忙加速追回；1/120s 固定子步 + 时间戳确定性推进，预览 / 重播 / 导出行为一致（实测屏幕中弹珠在画面 14%–56% 高度间游走，命中后镜头过冲约 380px）；
  - 确定性：固定步长 1/240s + 确定性布局，重播 / 拖动 / 循环回绕 / 导出逐帧完全可复现；向后跳转自动重置重放。
- **玻璃瓷拨片材质**：纯 Canvas 2D 分层合成透明玻璃瓷器质感——半透明彩色瓷胎、底部透光聚光（caustic）、左上釉面柔光、斜向折射光带、菲涅尔渐变亮边 + 外发光、内圈倒角线、顶部釉面高光条与高光点；命中瞬间外发光环加强。歌词拨片用完整效果，背景装饰片用轻量效果省 GPU；命中瞬间在接触点（物理回调给出的真实坐标）放出透过玻璃散射的闪光环与星芒。
- **碰撞叮当声（v3.18 已移除 TTS 单字念白）**：命中时用 WebAudio 模态合成清脆的瓷片/玻璃声——非谐波泛音列（1 / 2.01 / 2.76 / 4.1 / 5.4 / 6.63 / 8.93 倍频）+ 低频瓷腔"当"声 + 极短高通噪声敲击瞬态，高次泛音衰减更快；按节点序号映射 C5–C7 五声音阶，力度由碰撞速度决定，按拨片横向位置立体声声像，经压缩总线防破音；预览实时播放与导出离线混音共用同一套合成函数。成片音轨 = 歌曲原声 + 瓷片叮当声；**不再用 TTS 朗读歌词**（人声只来自歌曲本身演唱），拨片旁文字与歌词卡片仍照常显示。
- **弹珠物理可调**：`config.physics` 保存 `gravity`（300–1400 px/s²，默认 680）、`restitution`（弹珠弹性 0–0.9，默认 0.56）、`springHz`（拨片回摆频率 0.6–3 Hz，默认 1.5）、`springZeta`（回摆阻尼 0.03–0.4，默认 0.1）；缺省或越界自动回落/夹紧，改参数后物理世界重建并从头重播，命中时序默认重力下实测 ≤ 46ms，全参数范围（重力 300–1400 等极端组合）最坏 ≤ 75ms。仅旧 `marble`/`marbleGlass` 模板的旧作品配置兼容对应（当前模板已收敛到 `marbleFrost`，编辑器不对其他模板展示物理设置）；`marbleFrost`（按字落片）拨片物理为静态刚体，受击后走 F 形弹簧架解析击退回弹（P1-6），弹性与回摆参数不适用（编辑器已隐藏）；球大小 80–260 与重力 300–1400 已全范围开放（P1-2：真扩重力 `gEff = gravity × 0.8` 300→240、1400→1120，拨片按球径等比例缩放），个别组合排不下时由容量守卫拦截并提示（全网格实测见 `docs/requirements-marbleFrost.md` §6.6）。
- **玻璃折射渲染层**（Three.js，`web/src/render/marbleGlass.js`，仅用于 `marbleFrost`；旧 `marble`/`marbleGlass` 模板已删除，读取旧作品/草稿时由 `normalizeTemplate` 自动归一化为 `marbleFrost`）：
  - 物理与 2D 版完全共用 `MarbleSimulation`，姿态、命中、火花、叮当声逐帧一致，编辑器「弹珠物理」滑杆同样生效；
  - 拨片：圆角矩形 `ExtrudeGeometry` 带斜切倒角 + `MeshPhysicalMaterial`（`transmission` 0.72 / `ior` 1.5 / `clearcoat` / 按配色 `attenuationColor` 染色），带轻微色散（`dispersion` 0.7）；每片独立材质做命中自发光脉冲与已过淡化；
  - 弹珠：高透折射球 + 虹彩薄膜（`iridescence`）+ 室内环境反射 + 明显色散（`dispersion` 3.2），玻璃染色随当前配色主题变化（粉紫 / 薄荷 / 暖橘 / 暗夜各一色），几何缩放做呼吸与命中脉冲；
  - 命中特效（`_drawGlassHitFx`，约 680ms 生命周期，位于歌词文字下层不遮字）：物理接触点向外扩展的 9 道折线裂纹 + 两道弧形裂环（深色折射边垫底再叠白亮裂丝）、朝角冲量方向的回摆玻璃轮廓残影（前 320ms）、表面折射波纹细环与中心闪光；
  - 画面分层：先把主画布底图 + 粒子 + 墙面 + 背景空拨片 + 命中火花合成到 2D 背景层，作为 WebGL 场景背景贴图（CanvasTexture）供玻璃真实折射；Three.js 渲染完直接 `drawImage` 回主画布，再叠 2D 歌词文字与命中光环——导出仍走 `canvas.captureStream`，无需改动录屏管线；预览实测 1080×1920 约 60fps。
- **霜玻风铃渲染层**（marbleFrost，`web/src/render/engine.js` + `marbleGlass.js` 的 `style='frost'`）：
  - 背景：默认载入 AI 生成的结霜窗玻璃写实底图（`public/assets/bg/frost-glass.jpg`，1080×1920；用户上传自定义背景图时优先用上传图），叠冷调渐变与雾化；`_drawFrostWall` 按 400×360 错缝网格画玻璃分格缝（深缝 + 亮边）、斜向冷白光带与暗角；
  - 背景弧线：`_drawFrostRacks` 只在墙面留几道若隐若现的暗色弧线做工业纹理，不再有挂轨挂钩/圆头等任何金属钉饰；场景里出现的每一片拨片都对应一个歌词字、都会真实碰撞，没有任何不参与碰撞的装饰拨片；
  - F 形金属架 + 弹簧击退回弹（P1-6）：`marbleGlass.js` 霜玻风铃分支移除旧单根螺纹钢筋，改为独立 `bracketGroups` 的 F 形钢架（竖脊外移 `16·pk`、从 `-ch/2-4·pk` 到 `ch/2+34·pk`，底端沿 −z 弯入墙面并带法兰；两道横臂位于 `y=-0.32ch/+0.22ch` 伸到 `+0.18cw`；每道横臂外段套 4.5 圈螺旋弹簧，击退时压缩 −36%、回弹舒展；横臂末端在拨片正面是两颗内六角螺丝：深色垫圈 + 亮钢螺丝头 + 内六角孔），全部按 `pk=ch/28` 缩放，F 架固定在墙上不随拨片位移；`marblePhysics.js` 的 `frostRecoilOffset(tMs, pk)` 按真实命中时刻给出欠阻尼弹簧响应（峰值 7.5px·pk、封顶 8.5px < 净空 10px、3.4Hz、ζ=0.28，约 63ms 达峰、反向过冲约 −3px、1400ms 归零），`state()` 输出 `paddles[].recoil` 与 `ballRecoil`（球停在拨片上时随片位移），`engine._marbleVisualState` 只把偏移叠加到渲染坐标——物理 OBB / 弹道 / 穿透 / 时序口径不变；2D 回退 `_drawMarbleRun2D` 按同比例画 F 架/弹簧/螺丝；`verify:marble` 第七段 13 项校验覆盖解析模型、状态输出与 runWait 随片位移；
  - 固定轨道支架 + 烟雾尾迹 + 火花（P1-7）：`marbleRun.js` 的 `RAIL_GEOM`（球 160 时 50×9、净空 ≥4px、间隔 ≥4 段、末段正面入射 ≥0.6）在 `computeRunNodes` 末尾挂 `.rail`（demo 2 个：node 14/35）；`marblePhysics.js` 把轨道建为静态 OBB、两级弹射 `_kickToRail → _onRailHit → _kickRun(skipRail)` 并记录 `railHits` / `trail`（每 4 步采样、≤700 点）；`marbleFx.js` 提供确定性 `spawnSparkBurst` / `sparkPoint`；`engine.js` 的 `_drawFrostRails`（浅蓝斜纹胶囊+钢托边+铆钉，静态）、`_drawFrostSmokeTrail`、`_drawFrostSparks`（WebGL 在背景层/`_drawGlassHitFx` 后，2D 回退同位置）；`verify:marble` 第八段 16 项校验。
  - 拨片旁文字（P1-8，v3.18 已移除单字念白）：`marblePhysics._onHit` 的 runStyle 命中事件仍携带 `text: node.text`，`engine._drawFrostChars` 把歌词字显示在拨片旁边的白色衬线标签（局部 −y 外缘偏移 `ch/2 + fs·0.74`、正立微随倾角、暗色描边 + 投影，命中后上弹放大 + 配色柔光），WebGL 与 2D 回退共用；`verify:marble` 第九段 2 项校验命中文字与旁字。原 TTS 念白模块 `web/src/render/voice.js`、`functions/tts.ts`、`/api/tts` 已删除。
  - 按字落片 + 节奏分析（`web/src/render/marbleRun.js`）：`analyzeRhythm` 从音频 10ms 步进的对数能量包络里提取击键 onset（相对前 140ms 最低点跃升 ≥ 1.3dB 的局部峰值，最小间隔 120ms；P1-4 起叠加低/中/高三频段 biquad 融合，在相邻拍间隔 >650ms 的稀疏区补漏，`score = 0.75·low + 0.55·mid + 0.45·high ≥ 3.0dB`、与既有拍保持 ≥130ms），按局部击键间隔判定快/慢段（< 420ms 为快段）并做 3 点中值平滑；编辑器加载 `marbleFrost` 作品时自动解码音频分析并把 `{beats, fast, beatPeriod}` 写入 `config.rhythm`（预览与离线导出共用）；
  - 逐字拨片排布（固定拨片 · 正中撞点 · 长阶梯 / 横排 / 散落之字 / 快段窄阶梯）：每句歌词拆成单字、一字一片，字的时刻吸附到节拍上，场景里出现的每一片都会被球撞到（未碰暗、碰后常亮）；拨片固定不摇摆；**拨片按球径等比例缩放**（P1-2）：球 160 时 66×28（圆角 `min(config.card.radius, 9)`），一般档位 `cw = round(66·R/49.6)`、`ch = round(cw·28/66)`（球 80→33×14、球 260→107×45），长边恒为球径的 0.665 倍，所以「正面长边正中间」的撞点两侧始终留出余量，圆角 / 厚度 / 倒角 / 刻字字号 / 钢筋法兰等五金随片高同比例缩放；每片的摆放位置、倾角各不相同，**球每一次都撞在每片正面长边正中间**（球心沿拨片法线外推到 `ch/2 + R + 1` 处，`topBall` / `_topCenter` 同语义）；**快段节拍自动合并**（击键间隔 <380ms 的连续快拍两两并成 ~0.45–0.5s 一拍，慢段原样保留；真实 demo 的 52 拍并成 43 拍），歌词时间表相应重排（默认 demo：月光落在旧窗台@0.4s / 风把思念轻轻吹来@6s / 夜色慢慢白@13.2s / 雨滴敲醒沉睡的街@17.6s[快] / 月光还是那么温柔@22.8s，共 5 句 36 字）；
  - 逐片摆放算法（第十二轮「乱中有序」· `placeLine` + `placeChar`）：每句按 `patterns = ['stairR','row','scatter','stairL']` 轮换样式（快句固定 `fast`），**任何样式都不再量化落差、不再共用同一倾角**——逐片给出「理想落差 / 理想倾角 / 理想拍距」再按比例回退（落差 ×0.92→0.08、倾角理想值→×0.62→0→反向），并叠加逐片确定性微抖动（横向 ±6px、纵向 ±8px、拍距权重 0.78–1.22），所以每级台阶的高低、每片的倾斜、片与片的间距片片不同；`stairR/stairL` 是**带弧度的长阶梯**（首级陡、中段坡度沿 `bend` 弯折成弧形/直线，一路走到底）、`row` 是**波浪横排**（正弦波谷形，纵向 11–45px 起伏，跨度 ~770px）、`scatter` 是**左右两侧随机落点的大之字折返**、`fast` 是**快段窄阶梯**（横向 75–101px/字、纵向 29–50px/字，之字连续弹落）；句首先看上一片的出射方向，若那一侧横向行程不足 360px（上一句收在中路）就改探另一侧，再从探步片朝场地更宽的一侧横跨——探步片（k=0）与第二片（k=1）做两步前瞻，两级都通过才接受；**只返回通过 `validPlacement` 校验的位置，绝不返回未校验位置**；P1-2 自适应重排：逐句按样式候选队列做 DFS 回溯（预算 120 节点），句内 `placeLine` 支持换侧探步 + 12 档横向放宽，仍不行才退 `free` 兜底，全失败才交给容量守卫拦截；算力用**确定性调用次数预算**兜底（第一轮 60k 次校验 / 单句 1500 次；被截断则放宽单句预算补跑一轮，再不行走逐片兜底），同输入恒同结果。真实 demo 五句实测样式：`stairR`（月光落在旧窗台）→ `row`（风把思念轻轻吹来）→ `scatter`（夜色慢慢白）→ `fast`（雨滴敲醒沉睡的街）→ `stairL`（月光还是那么温柔）；
  - 零穿模（分层验收口径）：**布局层硬性**——一字一片零丢字、100% 命中、片间净空 ≥10px，`validPlacement` 与物理起止接触点对齐（起点 `topBall(prev, R, 0.5)`、落点 `topBall(node, R, −2)`），校验端点到其它片 ≥ R+6、弦线/弧线距其它片 ≥ R+5、本片不挡上一段弧线 ≥ R+8、头尾自身片弧线 ≥ R+0.4（出发）/ ≥ R−2.6（落点，对应 2px 嵌入），并叠加外接圆/包围盒快筛与弧线早停；**物理层容差**——240Hz 每个子步计算球心到各拨片 OBB 的穿透深度，最大 ≤2px（贴面停靠可连续多帧），超过 2px 的帧数必须为 0；**排不下时编辑器守卫拦截预览与导出并提示，绝不静默丢字**（如球 200 → 24/36 字拦截、球 160/重力 300 → 10/36 字拦截）。默认 demo 配置（球 160、重力 680、真实节拍表）36 字 36 片、五句样式与基线一致（拨片间最小间隙 13.81px），240Hz 逐帧模拟命中时刻最大误差 21.7ms（p95 20ms、均值 11.3ms）、最大穿透 0px（对齐后全部达标档位实测 0–0.1px）；布局构建有同输入 LRU 缓存（编辑器守卫与引擎共用），150 字场景冷启动 1–8ms、最坏排不下档位约 150ms；`bun run verify:marble` 为硬门槛（布局 + 物理 + 时序 + P1-2 扩展域与性能断言 + P1-3 上传歌曲验收矩阵）；输入范围由 `marbleLimits.js` 统一校验（曲长 30–180s、歌词 ≤150 字、单句 ≤20 字；慢段相邻 ≥0.5s 且长句 ≥0.7s、快段长句 ≥0.8s；超范围在编辑器直接拦截、不进入排布，上传页给出预估提示），放行后的实际排布仍由容量守卫兜底，`bun run verify:render` / `bun run verify:export` 为浏览器按需验证（需先 `bun run dev`）；
  - 重力真扩（P1-2）：run 模式有效重力 `gEff = gravity × 0.8`（不再 clamp，300→240、1400→1120；布局与物理共用同一公式），`runWait` 让长停顿的球先静止等待、再走 ≤0.9s 的小弧，避免大抛物线穿过下方拨片；每片的最终落差另受 `dropCapOf`（由 `gEff·dt²` 推出，保证弹射初速向上、不穿脚下源片）约束；慢段一字一拍、轻弹不高弹，快段连续弹落；
  - 每片专属彩色 + 晶莹剔透材质（第十二轮）：`engine.js` 的 `_frostRunColors` 从主题主色（`palette.cardColors[0]`）取色相，按黄金角 137.5° 步进色相、饱和度 62–80% / 明度 70–78% 微差逐片生成互不相同的颜色（至少 48 个候选，第 i 片用第 i 个）——**36 片 36 个颜色，相邻两片色相相差明显**（颜色同时流向 3D 材质、柔光晕 `_drawFrostLitGlow`、刻字 `_drawFrostChars` 与 2D 回退层）；`marbleGlass.js` 的 frost 材质走「晶莹剔透彩玻」参数（transmission 0.86、thickness 22、roughness 0.05、attenuationDistance 22、clearcoat 1、envMapIntensity 1.55、dispersion 1.1、iridescence 0.3）；暗 / 亮状态机：未碰撞的拨片是不发光的玉片/白瓷玻璃（淡玉色 `#dcebe4` 掺 45% 本色、transmission 0.80、roughness 0.16、bumpScale 0.9、thickness 18、attenuationDistance 60、自发光为 0），旁字是拨片旁的白色衬线标签（未撞白字+暗色描边）；命中后 150ms 内点亮成**这片自己的颜色**并发光（`litColor = lighten(hex,0.30)`、`litEmissive = lighten(hex,0.12)`、transmission 0.9、roughness 0.04、bumpScale 0.35、thickness 24、attenuationDistance 22、iridescence 0.37、emissiveIntensity 0.62 + 0.85·flash），命中瞬间尺寸脉冲 + 背景柔光晕 + 玻璃裂纹特效，之后保持常亮；歌词字浮在拨片旁边保持正立，命中后上弹放大并带配色柔光（`_drawFrostChars`，P1-8）；
  - 真实三维分层与光影（`marbleGlass.js`）：透视相机（fov 按焦距 1500px 反算，墙面处 1 单位 = 1 画布像素）——**墙板在 z=0、拨片悬在墙前 46px、弹珠在最前 120px**，拨片/弹珠用 `k=(D−z)/D` 做透视补偿，投影与 2D 物理平面逐像素对齐又保留真实遮挡；拨片由 **F 形金属架**挂墙（竖脊底端沿 −z 穿入墙体 26px 带贴墙法兰圈，两道横臂上的螺旋弹簧与正面内六角螺丝锁紧拨片；P1-6 起替代旧钢筋）；**每片插进墙里的深浅有 ±4.5px 的确定性微差**（`group.position.z` 抖动、投影补偿 `k=(D−Z_CARD−zj)/D` 与钢筋长度/法兰位置同步补偿，看起来像人一片片按进去的）；左上斜射主光带 VSM 软阴影（radius 7 / blurSamples 14，2048 阴影贴图）投在墙面 `ShadowMaterial` 接收层上——每片拨片、钢筋、弹珠都在墙上拖出右下方柔和影子，一眼看出「离墙悬着」；玉片材质加程序噪声 `bumpMap + roughnessMap` 做磨砂颗粒与高光破碎；
  - 主拨片与弹珠：WebGL 层切到 `frost` 材质，每片独立材质逐帧切换暗/亮参数；弹珠切到 `bubble` 肥皂泡材质（高透、薄膜虹彩、强色散），2D 层另叠 12 段彩虹膜弧、柔光与左上镜面高光弧，以及 12 个上升小气泡；
  - 前景：`_drawFrostLeaves` 按 7 列 × 5 片绘制确定性飘落的五裂橙色枫叶（叶脉 + 暖色柔光），越靠下越淡，速度受 `config.particles.speed` 影响；
  - 无 WebGL 时回退到专用 2D 画法 `_drawMarbleRun2D`（同样的玉瓷玻璃暗态 / 彩色发光亮态、F 形金属架/弹簧/螺丝、固定轨道支架、烟雾尾迹、拨片背面火花、拨片旁单字标签，底图仍为霜玻璃）；预览 60fps 左右，30s 成片导出约 33s。
- **四套配色**：粉紫 / 薄荷 / 暖橘 / 暗夜，每句卡片从主题色板取柔和色相。
- **三类装饰粒子**：落叶 / 气泡 / 光斑，数量与速度可调，可开关。
- **歌词三种显示**：卡片歌词 / 纯文字 / 隐藏；支持 LRC 时间戳解析，纯文本按时长均分时间点。
- **预览循环**：音频循环回绕后物理模拟自动重置、从头重新依次碰撞发声；空闲演示相位在曲目时长内循环（静音演示）；拖动进度 / 改参数重播时不会把跳过的命中声一次性连播。
- **全程代码合成视频**：不调用任何文生视频模型，帧全部由浏览器 Canvas 渲染；AI 仅用于可选的音乐生成。
- **内置示例曲**：`public/assets/audio/demo.m4a`（30s 治愈纯音乐）与 `public/assets/audio/piano-slow-fast.m4a`（30s 代码合成的钢琴演示曲：慢板 0.8s/拍 → 快板琶音 0.24s/拍 → 回到慢板，配「按字落片」示例作品 `id_demo_frost`），零外部依赖即可演示闭环。

## 实测指标（v0.2.0，线上 https://music-reel.adep.top）

| 指标 | 实测 | 说明 |
| --- | --- | --- |
| 14MB 成片直传上传 | **13.8–15.5s** | 单次 XHR PUT 直传存储（第 6 轮 13.8s / 第 7 轮 15.5s / 巡检首跑 14.4s），耗时受走查机上行带宽封顶 |
| 作品库悬停首播就绪 | **0.7–1.9s** | `<video src=直链>` + `preload="metadata"`（第 7 轮 0.7s、第 6 轮 1.4s、基线 1.9s；巡检首跑 0.5s）；第 4 轮分片组装需 82.9s |
| 14MB 成片下载（未预组装） | 37.9–40.6s | `fetch(直链)` 流式读 Blob + 百分比进度（第 4 轮经 `/api/audio` 组装 82.9s） |
| 180s 长曲成片 | **1.83Mbps / 1080×1920 VP9 / ≈33.16MiB** | `pickVideoBitrate` 自适应码率（第 6 轮线上 34,768,347 字节）；走直传单文件 `direct-single`，不再分片；第 7 轮 24bit WAV 源成片 32.91MiB、悬停 0.1s |
| 51.8MB 24bit/48kHz 立体声 180s WAV | 重打包 **32.9MB** → 直传 **32.9MiB 成片** | 客户端 16-bit 重打包后直传单文件：上传 32.3s、试听 0.6s、节拍「节拍已对齐 · 312 拍」、成片直传、悬停 0.1s、`/api/audio` 0 次 |
| 180s 长曲编辑器打开节拍就绪（51.8MB 24bit WAV → 32.9MiB 直传） | **1.5s · 缓存命中 · 0 次整段音频下载** | 第 8 轮：上传前本地预分析 312 拍随歌入库（`rhythm` 2674 字节）；`rhythmSource=cache`、`rhythmResolveMs 0`、`mountToRhythmResolvedMs 647ms`、`engineMs 245ms`、`audioByteFetchesThroughExport=0`（编辑器打开 + 导出全程零整段音频字节请求）；对比第 7 轮弱网整段下载分析 **182.2s**（↓99.2%） |
| 本地单测 / 构建 | 全绿 | `verify:ai` 42 / `verify:isolation` 179 / `verify:ux` 185 / **`verify:no-tts` 14** / `verify:marble` / `verify:rhythm` 5/9 / **`verify:auto` 38** / **`verify:points` 44** / **`verify:points-music` 45** / **`verify:points-bills` 57** / **`verify:invoices` 74** / **`verify:points-risk` 54** / **`verify:points-mp` 53**；`vite build` 通过 |
| 无歌词一键生成 MV（v3.16，`hx.mp3` 89.9s 实测） | **一键：上传 → 自动氛围歌词 18 句 / 90 字 → 拨片 90/90 → 自动导出约 96s 出下载成片** | 无歌词 `marbleFrost` 不再 0 节点（修复无拨片/弹珠卡住）；`verify:auto:e2e` 10/10（无歌词 30s 示例曲自动生成 10 句 / 40 字、拨片 40/40、自动导出完成）；console 0 错 |
| 纯音乐默认不生成/不渲染歌词 + 氛围弹跳（v3.17 / v3.19） | **上传后默认 0 句纯音乐（不显示歌词），但保留玻璃球 + 钢琴拨片的氛围弹跳**；上传页/编辑器可单独开启「自动生成歌词」「渲染歌词」 | 上传页与编辑器开关默认关闭；无歌词/关闭渲染时 `engine._ambientMarbleLines()` 用 `buildAmbientLines`（零宽占位拨片，不画旁字）走 `_drawMarble` 玻璃层，保留球与拨片；成片音轨仍为原曲 + 瓷片叮当；进入编排台 / 一键生成先显示 loading SVG 动画遮罩，导出逐帧渲染后让出主线程恢复时间；`verify:auto:e2e` 21/21、`verify:auto` 38/38、`verify:no-tts` 14/14、`verify:all -- --no-browser` 全绿 |
| 巡检（本地全量 / GitHub Actions） | **266.8s · `ok: true`**（本地全量）<br>**11m10s · success**（CI `--quick`，run 50785268968） | functional **35/35**（本地 133.7s；CI 485.8s）· capture **20 图**无错（本地 32.8s；CI 122.9s）· prod-e2e export **45.2s**（渲染 30.8s + 上传 14.4s `direct-single`、悬停 0.5s、下载 35.8s、13.35MiB、`/api/audio` 0 次）；走查自动清理 10 videos / 10 songs / 11 visitors（CI 7+2 videos / 7+2 songs），删后 prod 零残留（`visitor_id IS NOT NULL` 0、`uploads` 0、存储无文件） |
| 巡检回归（R8 上线后全量 `patrol:prod`） | **248.7s · `ok: true`** | functional **35/35**（112.2s，errors 0，清理 8 访客 7 videos / 7 songs）· capture **20 图**无错（32.5s，清理 2/2）· prod-e2e export **44.2s**（渲染 30.8s + 上传 13.4s `direct-single`、悬停 2.4s、下载 38.6s、13.42MiB、`/api/audio` 0 次，清理 1/1）；跑后 prod 访客行 0 / `uploads` 0 / 存储无文件 |

> 逐轮对比与证据见 [`docs/reviews/round-7-result.md`](docs/reviews/round-7-result.md)、[`docs/reviews/round-6-result.md`](docs/reviews/round-6-result.md) 与 [`docs/releases/v0.2.0.md`](docs/releases/v0.2.0.md)；本地 30s 导出回归 `verify:export` 32.5s / 14,057,642 字节（13.41MiB）；R9 精确帧通道 `verify:export:precise` 14.0s / 900 帧 / 18.21MiB（WebM）、13.9s / 900 帧 / 21.88MiB（MP4，`moov` 前置），回退通道同机 31.1s / 668 帧（丢 26%）。

- **免费领积分：公众号关注奖励 / 每日签到（2026-12-22，参照 image-text-edit）**：积分中心新增「免费领积分」页签（`#/points?tab=earn`），参照 `image-text-edit` 接入 adep 平台通用 app-rewards 服务（`/api/v1/wechat/app-rewards/*`）：关注公众号一次性领 **25 积分**，之后每天签到再领 **2 积分**（分值以平台下发为准，缺省兜底 25/2），积分直接进入本应用积分账本并可消费 AI 音乐生成 / 高清导出；页内同时保留兑换码充值卡片。**仅登录账号可领**（owner 取会话 `account_ref`，不信任请求体 userId；未登录 `401 LOGIN_REQUIRED`），奖励绑定账号跨设备同步，游客充值与订单不受影响。后端 `functions/_shared/mpRewards.ts` + `functions/points.ts` 的 `POST /api/points/mp-status|mp-qrcode|mp-claim-follow|mp-checkin`；本地 `points_mp_claims(owner_id, claim_key)` 幂等台账 + 流水 `reason=mp_follow|mp_checkin`（关注终身一次、签到按北京时间自然日一次，平台重放不重复加分）；前端二维码展示期每 3s 轮询关注状态，扫码关注成功后自动领取；未配置 `ADEP_MP_REWARDS_APP_SECRET` 时只提示服务未配置，不阻塞其它功能。配置：平台 super_admin 登记 `appKey=music-reel`（`followPoints:25, checkinPoints:2`）→ `ADEP_MP_REWARDS_APP_SECRET=<secret> node scripts/set-mp-rewards-secret.mjs --all` 写本地 `.env` 与线上 prod env（`isSecret=true`）→ 迁移 `points_mp_claims` → 发布 functions。口径与步骤见 `docs/points-payment.md`「免费领积分」节；`verify:points-mp` 53 项不联网回归。2026-12-22 已上线：平台登记 `music-reel`（25/2）、prod env 写入（secret 仅掩码）、迁移 `points_mp_claims`、发布 `points v22` 等 12 函数与 SPA（`index-BRMA9tu9.js`）。
- **游客付费后登录引导（2026-12-23，PAY-17，对齐 image-text-edit）**：游客支付成功后，积分中心在到账提示下展示 `guest-paid-login-cta` 卡片，说明「积分仅保存在本浏览器，清除浏览器数据或更换设备将无法找回」，提供「登录账号保存积分」按钮走平台账号授权并自动归并；点击「暂不登录」可关闭，登录后自动隐藏，重新发起支付时清除旧提示。游客账号栏与 `/points` 页头同步标注「仅本浏览器保存 / 登录后自动归并」。本站游客身份是浏览器本地持久 visitor id，没有服务端 7 天过期令牌，因此不展示到期倒计时；后端归并逻辑沿用既有 PAY-09（`verify:account` 覆盖平台 merge 失败兜底）。回归：`bun run verify:points-page` 新增 4e 节 8 项，`verify:points` / `verify:account` / `verify:points-mp` / `bunx --bun vite build` 全绿；口径见 `docs/points-payment.md`「游客付费后登录引导与资产保存提示」节。

## 本地运行

```bash
# ① 安装依赖（Vue 3 / vue-router / Vite，云函数宿主为 Bun）
bun install

# ② 开发模式：Vite dev server，/api/* 自动代理到云函数，带热重载
bun run dev                   # http://127.0.0.1:5173

# ③ 生产构建 + 完整版 serve（函数 + 静态 site/ + SQLite，需 Bun 宿主）
bun run build                 # 产物输出到 site/（index.html + 资源 + 示例音频）
bun run serve                 # http://127.0.0.1:8787

# ④ Docker 一键运行（容器内先 build 出 site/，再由 adep serve 托管）
cp .env.example .env          # 按需改端口（缺省 8108）
docker compose up --build     # http://localhost:8108
```

⚠️ **serve 需 Bun 宿主**：`@adep/cli` 的 dist 为 bun build 产物，scripts 已显式 `bun --bun adep serve …`。前端发布前需先 `bun run build` 生成 `site/`。

### 发布（统一入口）

```bash
bun run release                 # 统一发布入口：隔离 worktree 构建 → 发布锁互斥 → 前置完整 verify:all 门禁（独立 dev server 跑含浏览器段的 verify:all，失败中止不上传）→ 上传 → 线上身份复核 → 账本/身份表；本机 fake-ip 环境自动兜底 DNS（探测到 198.18.0.0/15 解析才注入仓库内补丁，公网解析正常不动），无需手工 NODE_OPTIONS
bun run release --only functions # 只发布云函数（不跑前端门禁，账本/meta 记 fullGate=skipped）
bun run release --dry-run       # 只在隔离 worktree 构建 + 本地预检，不实际上传
bun run release --skip-full-gate # 逃生开关：跳过前置完整 verify:all 门禁（日志 warn + 账本/meta 留 fullGate=skipped 痕迹，不静默）；env RELEASE_FULL_GATE=0 同效
bun run release --simulate-gate-fail # 反证开关：强制门禁失败，验证 upload 前中止、无线上部署、锁/worktree 已清理
bun run release --status        # 只读诊断：锁持有者判活 / worktree 残留 / 上次发布结果与中止阶段 / 线上 manifest vs HEAD（不取锁、不建 worktree、不上传）
bun run verify:prod-markers      # 只读核对线上标记 / 版本 / 缓存头 / index chunk md5 完整性（发布后复核、巡检常驻）
bun run patrol:lite              # 弱网最小判活（只读、无浏览器、预算 50,000B）：以 release-manifest.json 清单为准，chunk HEAD 探活 + 版本 + 8 标记 + 缓存头；任一失败 exit 1
bun run dev:worktree            # 仓库外隔离 worktree 起 dev server（--branch / --detached / --port），端口被占拒绝并打印占用者
```

- 禁止并行 agent / 多条线裸跑 `adep publish` / `adep site deploy`：最后发布者会静默覆盖他人产物。`bun run release` 默认发当前 HEAD，`--sha=` 仅用于补发历史 commit。发布后门禁复核最多 3 轮退避重试，仍有 unknown 非零退出（meta 记 `verificationComplete:false` + `unknownItems`；`--only functions` 为 `null`），复核线上标记命中 / sw·level 版本一致 / 缓存头正确 / **线上 index·Drop chunk 名 == 本次 worktree 构建名**（确定性打包）/ index chunk md5 与清单一致。身份表落 `output/release/<时间戳>/meta.json`。发布锁按进程启动时间 + 命令指纹判活（pid 复用不误判、只探活不 kill），中断后 `--status` 可查停在哪一步。
- **runtime 可追溯**：`release-manifest.json` 记构建解释器身份 `runtime={exec,node,bun}`（schema 2）；本次发布与账本上次记录不一致只打 warn + 记账（`runtimeChanged`），**不 fatal、不拦截**；`verify:prod-markers` 不一致只 warn、exit 0，旧清单/账本缺 `runtime` 记 unknown 不判红。CI / 账号化构建按该字段锁解释器（同 node/bun 实现 + 版本），不让 bun/shim 混进构建链。口径详见 `docs/research/release-pipeline.md` 与 `docs/research/release-atomicity.md`。

### 验证（marbleFrost）

```bash
bun run patrol:prod       # 线上巡检（全量）：线上 prod 依次跑 functional 35 项 + capture 20 图 + prod-e2e --case=export；任一步失败/errors 非空/非 direct-single 即非零退出；报告写 output/patrol/<时间戳>/（不入库）；走查自动清理 prod 访客数据（约 4–5 分钟）
bun run patrol:prod:quick # 线上快速巡检：functional + capture + prod-e2e 建台观测判定（本地约 3 分钟；GitHub Actions patrol.yml 每日 09:17 北京时间跑此档，CI 实测 10–11 分钟，失败时若有 FEISHU_WEBHOOK secret 推飞书）。v3.61 起跑 functional 前先探关键资源速率：单资源 >8s 判环境受限（envLimited:true，逐 step 标 skipped-by-env，0 退出不记 PASS）；带宽正常但真失败仍非零退出。本地复现弱网：`bun scripts/review/patrol.mjs --base=http://127.0.0.1:5173 --throttle=80`
> GitHub Actions `patrol.yml` 链路（v3.107 / P2-71）：手装 bun 后必须补 `bunx` 软链（发行包只有 `bun` 本体），apt 依赖含 `ffmpeg`（prod-e2e 用 `ffprobe` 校验成片）；巡检口径：D2 按 P2-65 ④ 只验 AI 图标 + `aria-label` + ≥32×32，悬停首播计时从 `hover()` 落定后起算（`polling: 50`），只读 GET 接口撞平台网关 5xx 收尾同头复探 2xx 才记瞬态。
bun run ab:stage -- --url=https://music-reel.adep.top/#/drop/:id --runs=3 --fixture=312  # 同会话交错 A/B 对照：对指定 URL/夹具各跑 N 次，输出六段 stage 子段与 levelBuild 中位对比表；--variantA/--variantB 传变体 query（默认 A 空、B stickerAll=1），--out 落 json 报告。可比口径只有 levelBuild.ms 与同会话交错 A/B；跨时段 buildMs/stageMs 绝对值不可比
bun scripts/review/fast-song-measure.mjs --out=output/bench/fast-song-timing.json  # 快歌时序离线度量（无浏览器，复用 verify:marble 的 runCase + 240Hz 子步）：扫 375/250/220ms 连续多句与对照档，输出命中率、P50/P90/P95/max、超 40ms 字数与占比、净空/穿透与校验结论；静默破片（未丢字且校验放行却 >40ms/穿透超差/净空<10px）才非零退出
bun scripts/research/fast-song-domain.mjs --out=output/bench/fast-song-domain.json  # 375ms 长句承诺域离线可行性研究（无浏览器，复用 verify/lib.mjs 同一份物理口径）：R1 密度自适应/R2 分级轨道/R3 拍子合并三路线量化 + 物理边界推导；结论数据否决不落地（报告 docs/research/fast-song-domain.md）
bun scripts/research/fast-song-gate.mjs --out=output/bench/fast-song-gate.json  # 快段长句门限下探评估（无浏览器）：10/11/12 字 × 700–800ms 每格 5 组扫参 + 只读 project.sqlite 真实病例统计；本轮结论维持 ≥0.8s（报告 docs/research/fast-song-domain.md P2-44 节）
bun run verify:static-hygiene  # P2-70 静态产物卫生：本地 `site/` 必须 0 违例（源码目录/src、.vue、.DS_Store、.hosting.json、tsconfig.json、裸 package.json、.env、node_modules）+ 线上逐条探测已知残渣路径（判据=content-type+首字节，200 但 SPA 壳不算泄露），`leak` → exit 1；发布链路的 precheck 里已用同一份规则硬拦（`scripts/release/static-hygiene.mjs` 单一逻辑源），`site/` 不是「随便放」的目录
bun run report:storage   # P2-69 存储治理只读盘点（不删任何对象）：默认真跑现拉平台全量清单（`adep storage ls --json`，无分页，实测 2272ms / 1352 对象 / 385KB）→ 从线上真身 index.html 递归算引用闭包（静态/动态 import + CSS url() + release-manifest 的 chunks/others）→ 出四张表（保留/候选/不确定/总计）；候选 = 不在闭包 + `updatedAt` 早于 7 天 + 指纹名，`site/marble-drop/**` 整前缀保留、`videos/ songs/ shares/ uploads/` 命中即 exit 2；拉不到重试 3 次后 exit 1（不静默用旧快照），`--from-file=<snapshot>` 离线重放、`--self-test` 夹具自检、`--max-age-days 0` 看规划池；报告 docs/p269-storage-inventory.md
bun run verify:all       # 一键：verify:ai + isolation + points + ux + no-tts + auto + marble + rhythm + build；dev server 在线时追加 verify:render / verify:export / verify:export2（-- --no-browser 跳过浏览器段，供 CI）
bun run verify:ai        # AI 音乐前端配置 + 云函数解析单测（42 项，不联网：字段元数据/校验/优先级/密钥隔离/生成链路/provider-test/续查）
bun run verify:mp3-duration # P2-66 MP3/WAV 帧解析 + 魔数 + 时长门槛纯函数（不联网：Xing/逐帧、WAV dataSize、OGG/FLAC fail-closed、解析误差对照 ffprobe 基线）
bun run verify:ai-progress  # P2-82 AI 生成进度与预计剩余时间纯函数门禁（假时钟 15 项：单调渐近/真值优先/终态/边界）
bun run verify:composer-ui  # P2-82 音乐台重设计静态结构门禁（双栏一屏/常驻操作栏/控制台动画与 ETA/刷新续查/后端进度透出）
bun run verify:ai-music-flow # P2-66 AI 音乐生成链路离线门禁：成功/失败 stub 真链路 + 实测时长落库 + 预扣退回 + 30s 下限与纸墙 minDurationMs 同源断言（不联网）
bun run verify:ai-music-e2e # P2-66 AI 音乐浏览器闭环门禁（需 bun run dev）：配置→生成→实测时长→纸墙→导出→分享 + HTML 失败终态 + 402 余额不足面板断言；实测约 26s；v3.205 起导出段 envLimited 感知（缺编码器/导出未启动时按环境限制跳过、不再 600s 空等），AI_E2E_EXPORT_TIMEOUT_MS 可覆盖总时限，进 verify:all 浏览器段 optional
bun run verify:isolation # 访客归属隔离 + 存储 URL 归一化 + 分片上传 + 直传签发/归属/登记（含幂等恢复）+ 删除清理/惰性清扫单测（179 项，不联网：跨访客读/改/删/成片登记被拒、历史无主隐藏、URL 相对化、分片上传/缺片/越权/旧记录兼容；第 6 节 33 项覆盖直传：无访客 400、平台无 public 能力静默回退、路径/扩展名、未 PUT 登记 400、跨访客盗用凭证 403 不消费、重复登记幂等 already:true 且记录数不增（R7-01）、成片/封面双凭证、旧分片清零；第 7 节 R6-02 删除清理 19 项：直传/分片成片与歌曲回收对象、list 前缀残留分片、相邻 id 不误删、/assets 站内与 site/ 不可删、单对象失败不阻断、B 删 A 对象留存、upload 凭证行一并删；第 8 节 R6-03 惰性清扫 14 项：过期未消费对象在/不在、未过期保留、已消费 7 天内/外、每次最多 20 行、新签发凭证保留、remove 抛错/表查询抛错吞掉不阻塞签发；第 9 节 R7-01 登记幂等与崩溃恢复 14 项：歌曲/成片凭证重放 already:true 不插行不覆盖不写 parts、B 访客 403/404、凭证已用但歌曲产物不存在→重新登记插入、成片 result_url 非本凭证 path→重新登记覆盖并清旧分片；第 11 节 P2-57 布局结论服务端缓存：owner 归属隔离、非法载荷 400 不落库、幂等更新、删除作品级联清理且不删他人行）
bun run verify:ux        # 体验/性能单测（185 项，不联网：friendlyError 中文错误映射不漏英文、分片并发 3 路乱序合并、单片失败重试/4xx 不重试、onProgress 单调、小文件单次上传兼容、request 层网络/响应异常归一；第 6/7 节 21 项覆盖 ≤49MiB 直传优先（签发→XHR PUT 带进度→登记、不带访客头）、PUT 失败回退单次/分片、DIRECT_UPLOAD_UNAVAILABLE 回退分片、登记失败回退、>49MiB 仍走分片并发≤3、mediaSource 直链优先 fetch 失败回退 /api/audio、旧 .partN 直接走代理；第 6.5 节 R6-01 重试 22 项：网络错误后重试成功只登记 1 次且每次重新签发新 uploadId、TIMEOUT/503 重试、403 不重试直接回退、连续 3 次网络错误退避 1s+2s 后回退分片并发布 fallback 事件、ABORTED 不重试不回退、成片重试封面失败跳过；第 6.6 节 R6-04 码率 9 项：30s 封顶 6Mbps / 60s 5.74Mbps / 180s 1,829,341bps / 600s 触底 1.5Mbps / 单调不增；第 6.7 节 R7-01 登记重试 7 项：登记第 1 次 NETWORK_ERROR 第 2 次成功仍直传不落分片且只重发同一 uploadId、登记 409 UPLOAD_USED 回读恢复、成片登记重试/回读；第 6.8 节 R7-02 假时钟 12 项：持续有进度 200s 不超时、停滞 44% 后 45s 看门狗 abort 重新签发重试且进度单调不归零、49MiB 边界、>49MiB .wav 重打包不可用回退提示；第 6.9 节 R7-03 封面重试 8 项：封面第 1 次网络错第 2 次成功带 coverUploadId、成片 PUT 仅 1 次、同 URL、403 不重试；第 6.10 节 R7-04 重打包 36 项：encodeWav16/probeWavHeader/shouldRepackWav/repackWav16/prepareLargeWavUpload（成功 notice「（x MB）」/tooBig/失败）/uploadFile 集成（48kHz 原采样率解码、PUT 4044 字节、未回退）；第 6.11 节 R7-05 幂等请求重试 12 项：GET/PUT/DELETE 遇 504/503/502/断网重试 1 次、POST 不重试、404 不重试、ABORTED 不重试）
bun run verify:no-tts    # 无 TTS 单字念白回归（14 项，不联网：voice.js/tts.ts 已删，Editor/exporter 不引用念白，仅保留原声 + 瓷片叮当）
bun run verify:prod-markers # 只读线上身份校验：8 条源码标记 + sw/level 版本 + 静态缓存头 + 账本 chunk 身份比对；硬红 exit 1，环境不可达记 unknown exit 0（已挂 patrol:prod:quick；--adopt 认领他人正常发布）
bun run verify:dns-patch   # 运维11 release fake-ip DNS 兜底离线门禁（47 项：fake-ip 边界/决策矩阵/env 解析/NODE_OPTIONS 幂等注入/node 子进程补丁语义/反证，不联网）
bun run verify:wait-predicates # 等待谓词跨页残留陷阱回归（H21 / v3.68，浏览器按需：legacy→gallery + 列表接口延迟 3s；旧反例 <300ms 命中 cards=0 复现陷阱、新判据卡片数==响应条数、0 条可读红；音乐台点作品库真跳转）
bun run verify:gallery-batch # P2-83 作品库批量删除（需 bun run dev，浏览器按需，36 项：静态口径 + 后端 400/归属隔离/重复幂等/级联三 scope 告警/删行失败 + 浏览器勾选/全选 12 条跨 10+2 分批/筛选态全选/部分失败保留/390×844 无溢出；本地 sim 造数，不造生产）
bun run verify:gallery   # 作品库全生命周期 + 规模与删除诚实性（需 bun run dev，浏览器按需，56 项：空态/多条/搜索/占位/排序 + 删除闭环四项（列表移除/分享 404/布局与分享行清空/存储列举）+ 确认文案不可恢复 + 500/中断错误态重试（错误态与列表互斥）+ 62 条跨 50 线游标分页（total 真值/无重无漏/同 updated_at 组跨线不丢/加载更多/第二页失败可读重试）+ 删除告警三 scope 面板（列表不被吞、禁「彻底」「已清理」）+ ≥30 条规模；本地 sim 造数据，不造生产）
bun run verify:topbar    # 顶栏窄屏分层常驻断言（需 bun run dev，浏览器按需：320 纯图标 ✦ / 360·375·390 显余额数字，四档无横向溢出、五入口在视口、首链接完整可见；等 account-entry 落定后稳态取样）
bun run verify:wechat-login  # 微信登录交互回归（需 bun run dev：桌面弹窗握手/取消恢复/跨刷新提示、普通手机降级与微信引导、微信内置浏览器入口与 mode=wechat）
bun run verify:mobile-sticky-export # P2-10 纸墙导出条吸底常驻（需 bun run dev，浏览器按需：390×844 / 360×800 各 14 项——fixed 贴底常驻、无溢出、主按钮可见未禁、安全区规则、末尾不遮挡、遮罩取消按钮不被压、toast 层级更高；桌面 1440×900 4 项：非 fixed、留头部原位、按钮可见、无溢出）
bun run verify:ops-entry  # canOps 页脚入口显隐（需 bun run dev，浏览器按需：运营态可见并直达 #/ops，非运营态链接不进 DOM）
bun run verify:prod-markers-env # prod-markers 抓取判定离线反证（stub：取不到记 unknown 不派生「不一致」红，真缺标记才红；不联网）
bun run verify:ai-ui          # AI 配置弹窗 + 示例作品全流程浏览器回归（手动门禁，未纳入 verify:all：需静态站 bun run build && bun run serve，与 verify:all 的 dev 5173 是两套服务模型；BASE_URL 指向静态站点；含字段徽标/申请链接/帮助悬浮/持久化/测试连接/生成→编排台/移动端不溢出）
bun run verify:points-mp # 免费领积分（公众号关注奖励 / 每日签到）单测（53 项，不联网：平台契约/凭据头/仅登录领取/缺分值兜底/错误口径/本地幂等/账号隔离/签到跨天/入账异常回滚重试）
bun run verify:points    # 积分流水底座单测（44 项，不联网：迁移结构与旧数据兼容、并发消费不负余额、重复扣费/退款幂等、余额不足拒绝、流水隔离与 balance_after 对账、充值入账兼容写新字段）
bun run verify:points-music # PAY-02 站点统一 AI 音乐生成扣费链路单测（45 项，不联网：定价默认/覆盖/0 免费/非法回落、BYOK 不扣、402 无副作用、成功结算、失败退款幂等、同 requestId 不重复扣费、跨访客 409、未配置不扣）
bun run verify:points-bills # PAY-03 账单与消费记录单测（57 项，不联网：订单分页/状态筛选/跨访客隔离、关单前平台核验（已支付不误关、终态不可重复操作、refunded 口径）、汇总与余额对账、CSV BOM/转义/防公式注入/中文表头/文件名）
bun run verify:invoices # PAY-05 发票申请与记录单测（74 项，不联网：配置缺失 fail loud、访客强制 x-visitor-id、Key 仅服务端、抬头校验/映射/CRUD、可开票订单（已退款过滤与 total 扣减）、提交前预检 409 不 POST、申请金额不信客户端、409 透传、跨访客隔离、私有下载 base64/文件名安全、未开具/越权 403·404、502 友好文案、状态标签映射、开票/退款互锁 helper（分页匹配 + 2000 条 fail-closed 503））
bun run verify:points-risk # PAY-07 运营风控单测（54 项，不联网：订单超时归位/已付不误关、限流 429 与隔离、批次 FIFO/过期 sweep 幂等/不负余额/提醒读数、兑换码幂等/耗尽/禁用/批次、退款未消费撤销/已消费不扣负/重复幂等/转人工、告警 webhook 触发/脱敏/容错/0 关闭）
bun run verify:account  # PAY-09 账号登录绑定与资产归并单测（本地内存 mock DB + 本地 HTTP mock 平台，不联网：配置 503/开放重定向与 state 校验/URL 不含 Key、会话只存摘要、逐表迁移与对账流水、平台 merge 方向、幂等不重复加余额、跨设备余额相加、失败不落库、两类冲突 409、伪造访客头越权、撤销/过期 401、退出轮换 visitor、前端静态断言）
bun run verify:rhythm    # 真实歌曲节拍回归（samples/rhythm/ + 内置 demo/piano-slow-fast；需 ffmpeg；--strict 失败退出码 1）
bun run verify:auto      # 无歌词自动氛围歌词单测（150 项：快/慢/无节拍/30–180s/混合节拍 × 三套词风（温柔晚风/夜色星河/海风海岸），校验通过且节点数==字数、确定性、默认套逐字不变、非法风格回落；不联网）
bun run verify:fast-song-guard # 快歌长句拦截可读提示 + 一键拆句回归（不联网：超域必出可读提示含数字与动作入口、技术码不进主文案、拆句字数守恒/多重集/顺序一致、校验层×容量守卫口径一致；可修复档拆后一字一片、片片必撞、时序 ≤40ms、无超容差穿透）
bun run verify:auto:e2e  # 一键生成 MV 端到端（21 项，需先 bun run dev：loading 遮罩 + 默认纯音乐保留球与拨片 + 一键导出出下载成片 + 开启自动歌词拨片就位 + 0 次 TTS 念白请求）
bun run verify:drop      # 3D 纸墙版端到端（需先 bun run dev，内置示例等起音进入预览后导出）：关卡建成 / 碰撞 ≥8 且 ≥1 次每秒 / 分段 ≥2 / 无 2.6s 以上空墙 / 抽 4 帧有内容 / 导出走精确帧且帧数=时长×30 / 成片三个时间点画面不同（静帧守卫）/ 自检报告帧数与体积对得上且无 NaN / 进度序列单调不减、N==dropTries 真值、无脏文本、ETA 只在 ≥1 秒出现 / 落库；P2-57 追加：首建 build 后全新上下文二次进入 server-cache（seed/version/hits 逐字段相等、锁版 locked=true、used=1、pickMs=0，语义字段为准；buildMs 含 iframe/GL 冷启动噪声仅参考）/ 跨访客读不到 entry / 拦断 /api/layouts 仍建台成功且 read=fail / 撞键 PUT 归属保护（B 抢行 409 OWNED_BY_OTHER、A 行未被改写、B 带 videoId PUT 404）
bun run scripts/verify/drop-resilience.mjs # 建台可恢复三反证（需先 bun run dev）：模拟失败后重试救回 / 阻断引擎脚本非白屏 / 390×844 窄屏无溢出；证据落 output/p253/
bun run verify:align     # 对位纯函数单测（75 项，不联网）：LRC/SRT/VTT/纯文本解析 / lrclib 检索（注入 mock）/ 合成谐波起音误差 ≤25ms / 噪声下仍抓全 / 逐字吸附与超窗不吸 / 相位估计 / 关卡 offset·lineShifts·分段覆盖 / 成片自检报告判定与文件名清洗
bun run verify:preview-loop # 预览播完自动回到第一帧循环、暂停后停住（需先 bun run dev）
bun run verify:drop:calib # 校准台端到端（32 项，需先 bun run dev）：相位不重建且「偏移 +N 一帧 == 提前 N 播放一帧」/ 起音与吸附统计 / 拖竖线改句 / 分段改墙色标 auto:false 且段落重切不串段 / 一键自动对位报告与 A/B / 安全区两层 / 预检 7 帧 / 氛围底持续渲染 / LRC 导入与恢复 / lrclib 结果 / 刷新后配置仍在且起音命中缓存（不下载音频）
bun run verify:marble    # 硬门槛：纯布局 + 240Hz 物理模拟（无浏览器，秒级，失败退出码 1）
bun run verify:render-mode # 39 项，v1 经典效果默认、多球可选、经典引擎/编排与 v1 逐字节同源、经典隐藏双球入口、多球碰撞目标为原版分段道具且无风味开关、默认/实验徽标、三步出片引导、质量夹具注册与 SW 前缀
bun run verify:render-mode:browser # 16 项，需先 bun run dev：经典建台→切多球→切回经典，宿主 iframe/引擎版本/画面非空白、普通播放入口与双球入口显隐、引导与默认/实验标识
bun run review:drop-quality # 需先 bun run dev：人工视觉评审夹具，经典 / 多球（原版风味）两态 × 5 个真实关卡时间点抽帧，输出联系表、逐帧 PNG、报告与指标到 output/（不入库）
bun run review:drop-quality-real # 需先 bun run dev：真实歌曲语料（10 首）经典模式质量回归，抽帧 + 联系表 + 导出守卫/可选导出探针到 output/review/real-songs/（不入库）
bun run verify:wall-stability # 5 项，需先 bun run dev：多球强拍俯仰跳变 ≤0.06 rad、墙面贴纸纵横比 0.94~1.06（防压扁）
bun run verify:control-panel # 静态 15 项 + 桌面/移动端实测：常驻播放坞、分组导航、漏迁样式补齐、紧凑排版
bun run verify:drop-hits   # 31 项，119/120/121/130 ms 边界、长音留空和真实起音
bun run verify:multi-balls # 442 项，含 49 组多球逐拍接触与 120 Hz 跨球穿模检查、歌词、轨道、镜头、缓存键和长曲预算
bun run verify:ensemble # 斜板法向反弹、连续弧线、长音、120 Hz 避障、同拍齐奏与声部校对；含 sustain 段：频带一直活跃也不许把球留在半空空等
ENSEMBLE_HX="$HOME/Desktop/hx.mp3" bun run verify:ensemble # 可选，复算本地样曲与五种子
bun run verify:ensemble:blind "$HOME/Desktop/hx.mp3" # 本机双人盲听，各自打开 output/ensemble 下的 blind-A.html 或 blind-B.html
bun run verify:ensemble:review "$HOME/Desktop/hx.mp3" output/ensemble/review-A.json output/ensemble/review-B.json # 两人分别下载标注后复算，缺项退出 2
bun run verify:ensemble:proof # 离线时序样片，设置 ENSEMBLE_HX 后另出两段原声试排
bun run verify:ensemble:storage # 临时 SQLite 跨连接回读与访客隔离
bun run verify:ensemble:workbench --demo # 打开 output/ensemble/moonlight.html，在本机预览和导出示例，无线上写入
# 下载后将文件放到下列路径，替换为本次真实编码帧数与文件字节数
bun run verify:ensemble:song-clip public/assets/audio/piano-slow-fast.m4a output/ensemble/moonlight-duet.mp4 969 23580138 --demo
bun run verify:ensemble:workbench # 打开 output/ensemble/workbench.html 复验改派、重挂、导入和本机导出
bun run verify:ensemble:workbench "$HOME/Desktop/hx.mp3" --detached # 打开 isolated.html 实测双球 30 秒，导出后下载性能报告。含音频，勿公开
bun run verify:ensemble:song-clip "$HOME/Desktop/hx.mp3" output/ensemble/ensemble-song.mp4 2777 42731150 # 末两项换成本次报告的帧数和字节数
bun run verify:ensemble:preview # 生成 output/ensemble/preview.html，打开后可实录 WebM
bun run verify:ensemble:clip output/ensemble/webgl-{precise,recorder,return}.webm # 保存试录后检查帧、颜色和音轨
bun run verify:ensemble:clip output/ensemble/workbench-81.mp4 # 81 撞工作台试片，音色开启，默认音量与相位
bun run verify:ensemble:browser # 本地 dev server，保存、刷新、双通道导出
bun run verify:bands       # 52 项，声部归属、平滑、异常音频、确定性及旧缓存失效
bun run verify:determinism # 建台确定性离线探针（不联网）：假时钟（每次 +10^9）/ 锁版复现 / 旧 deadlineMs 忽略三档，52/312 拍逐字段一致；已串进 verify:all 非浏览器段
bun run marble:snapshot   # 250 关离线排布一致性快照（无浏览器，纯 CPU ~172–296s；停止判据不依赖墙钟）：复算 hits/secs/stickers/decals 对 output/bench/snapshot-baseline.json，逐字段比对，不一致非零退出；--production-budget 观测真实预算（退出 0）；--write 显式覆盖基线；已串进 verify:all 非浏览器段（基线在 output/ 不入库：缺失时 verify:all 自动跳过并打印提示，--with-snapshot 强制）。当前基线 sha256 6f24f348…c5177（2026-12-28 按 v3.109–v3.112 真实拍点 1:1 / 零插值 / 不抽稀 / 真空档轨道刷新，250/250 逐字段一致）
bun run verify:probe     # 布局探针：打印五句样式、逐字坐标与回退原因
bun run verify:sweep     # 容量扫描：球 80–260 × 重力 300–1400 网格（去 clamp 后 1064 组/场景），5 个核心场景（约 5–6 分钟；可 -- --only=demo 单跑）
bun run verify:long      # P1-3 长时间轴：180s / 150 字冷布局、物理全程、抽帧与相机跟随、JS 堆、真实导出 180s（≤270s；-- --export=0 跳过录制；-- --audio=/assets/audio/long-180s.m4a 用真实编码 m4a 测解码内存）
bun run verify:long:real # 同上 + 真实 180s m4a（先用 ffmpeg 由 piano-slow-fast.m4a 循环生成 public/assets/audio/long-180s.m4a，该文件不入库）
bun run dev              # 另开终端起 dev server 后：
bun run verify:render    # 浏览器按需：抽帧到 output/verify-frames/，打印 WebGL 背景/帧耗时/弹珠屏幕范围；并自动跑 2D 回退 + night 配色抽帧与方差检查（空帧/误走 WebGL 退出码 1）
bun run verify:export    # 浏览器按需：为当前访客现建样板作品（scripts/verify/fixture-video.mjs）后走完整导出（门槛 ≤1.5×曲长）
bun run verify:export2   # 浏览器按需：旧编排台合并导出——首轮断言未手动选择时默认 WebM（UI 截图 + marbleFrost-sample.webm + 计时 ≤1.5×曲长），同页切 MP4 第二次导出，ffmpeg 抽帧断言片中没有终帧副本穿插、PTS 不回退（防「残留 rAF 循环污染画布」回归；需 ffmpeg/ffprobe）
bun run verify:export:precise            # R9：精确帧通道断言（帧数=时长×fps、VP9+Opus、耗时≤曲长）；FORMAT=mp4 验 H.264+AAC+moov 前置；LEGACY=1 强制回退录制通道对照
bun scripts/verify/verify-ai-config-ui.mjs   # 浏览器端到端（36 项，需先 build + serve；BASE_URL 可指线上/本地；状态条断言按站点是否已配置 AI 分支，FORCE_SITE_UNCONFIGURED=1 兜底未配置态）：AI 配置弹窗/帮助悬浮与点按/申请链接/测试连接/保存持久化/用自备 mock 桥接跑通生成→编排台/一键示例作品桌面与移动端；截图 output/verify-ai/
bun scripts/review/functional.mjs --base=http://127.0.0.1:5173   # 评审走查（35 项：桌面 A1–A10 + 移动 B1–B3 + 第 1 轮修复复核 C1–C8 + 第 3 轮 UI 回归 D1–D4 + 第 4 轮优化回归 E1–E5 + 第 5 轮直传回归 F1–F4：直链成片 <video src=adep.top> 且打开无 /api/audio 预取 / 悬停即播 / fetch 直链下载字节一致 / 歌曲优先直传（本地真实跨域预检 204+PUT 201、线上 route 拦截校验 XHR PUT 与不落旧 multipart））
bun scripts/review/prod-e2e.mjs --base=https://music-reel.adep.top --case=export --out=docs/reviews/round-5/shots --tag=prod5   # 线上真实端到端：示例导出（「渲染中 x%」→「上传成片 x%」直传进度）→ 单文件直链登记 → 下载 ffprobe → 作品库打开无 /api/audio 预取 → <video> 直链悬停即播 → fetch(直链) 下载校验（含 512KB Range 网络采样）
bun scripts/review/prod-e2e.mjs --base=https://music-reel.adep.top --case=big --file=output/review-r3/big-60s.wav --out=docs/reviews/round-5/shots --tag=prod5   # 线上 10MB 音频：直传单 PUT（「上传中 x%」）→ 直链试听 → 节拍分析（直链 fetch，0 次 /api/audio）→ 导出 → 作品库 + 下载校验
bun scripts/review/prod-e2e.mjs --base=https://music-reel.adep.top --case=big --file=public/assets/audio/long-180s.m4a --title="长曲直传实测 180s" --out=docs/reviews/round-6/shots --tag=prod6fix   # 线上 180s 长曲（R6-04）：成片应 ≤45MiB 且直传单文件（出现「改用分片上传」即失败）
bun scripts/review/wav-repack-e2e.mjs --base=https://music-reel.adep.top --file=output/review-r7/long-180s-24bit.wav --out=docs/reviews/round-7/shots --tag=prod7wav   # 线上 51.8MB 24bit 48kHz 立体声 180s WAV（R7-04）：Composer 重打包 16-bit（「转换中…」→「无损大文件已转为 16-bit WAV 直传（xx MB）」）→ 直传单 PUT（无分片）→ 直链试听 → 节拍 → 导出成片 ≤45MiB 直传单文件 → 作品库悬停秒播；生成 51.8MB 样本：ffmpeg -i public/assets/audio/long-180s.m4a -c:a pcm_s24le -ar 48000 -ac 2 output/review-r7/long-180s-24bit.wav
bun scripts/review/capture.mjs --out=output/review-r2 --tag=r2      # 评审全页截图（桌面 + 移动 + 溢出/报错报告；ERR_NETWORK_CHANGED 等设备网络切换瞬态单独记入 transient，不算应用错误）
bun run verify:stickers   # 贴纸按需解码回归（竞态/一级收敛/A-B 像素/导出前全解，需先 bun run dev）
bun run stickers:check    # 贴纸整包逐块字节比对（20 主题）
bun run font:check        # 手写体三片并集/互斥/字形/逐字宽度一致性
bun scripts/review/refresh-assets.mjs --base=https://music-reel.adep.top   # 按线上 3D 纸墙刷新发布物料：重截 docs/screenshots/ 6 张（1440×900）+ 重录 preview.webp（640×1136 / 95 帧 / 13.1s）+ 重制 docs/social-preview.png（1280×640）；结束清理走查访客数据
bun scripts/review/patrol.mjs --base=https://music-reel.adep.top --quick  # 巡检入口（等价 bun run patrol:prod:quick；--out= 指定报告目录，默认 output/patrol/<时间戳>）
```

口径、基线与已知边界见 `docs/requirements-marbleFrost.md` §6；路线图见 `docs/plan-marbleFrost.md`。浏览器验证需要 `playwright-core`（devDependency）与本机 Chrome/Chromium，可用 `CHROME_PATH` 指定。

### macOS 上排查 Chromium 启动失败

在项目根目录跑下面的检查。它使用项目的启动器打开空白页，输出浏览器版本和 WebGL 2 是否可用，无需启动开发服务器。

```sh
node --input-type=module -e 'import { launchBrowser } from "./scripts/verify/browser.mjs"; const b = await launchBrowser(); try { const p = await b.newPage(); console.log(b.version(), await p.evaluate(() => !!document.createElement("canvas").getContext("webgl2"))) } finally { await b.close() }'
```

- 提示找不到浏览器或 `Executable doesn't exist` 时，运行 `bunx playwright-core install chromium` 补齐当前依赖对应的 Chrome 和 Headless Shell。
- 若启动即 `SIGABRT`，且 macOS 崩溃报告含 `_RegisterApplication` 和 `TransformProcessType`，在普通 macOS 终端用同一条命令对照。若仅在 Codex 受限会话失败，检查是否拒绝了 `com.apple.coreservices.launchservicesd`。本机的 `:workspace` 沙箱还会拒绝本地监听（`listen EPERM`）和 Headless Shell 的 Mach 端口注册。
- 在允许访问上述系统服务和本地端口的会话中启动 `bun run dev`，再运行 `bun run verify:topbar`。若 Vite 改用 5174，运行 `DEV_URL=http://127.0.0.1:5174 bun run verify:topbar`。无需更改系统安全设置。

## 目录结构（@adep/cli canonical）

```
music-reel/
├── adep.config.ts          # 结构声明：name / template / functionsDir / functions_prefix
├── package.json            # dev / build / preview + 容器入口（adep serve 口径）
├── vite.config.js          # Vue 3 插件 + adep() 云函数代理；构建产物输出到 site/
├── index.html              # SPA 入口（挂载 #app，加载 /web/src/main.js）
├── database/schema.sql     # 项目库结构（gitsync 与 serve --schema 同吃，幂等）
├── data.yml                # 模板参数声明（一键导入时弹参数表单）
├── CHANGELOG.md            # 更新日志（v0.2.0 起）
├── docs/                   # 需求与实现文档（requirements-marbleFrost.md）+ 路线图（plan-marbleFrost.md）+ releases/v0.2.0.md + reviews/（逐轮评审与结果）
├── .github/workflows/      # verify.yml（push/PR 无浏览器验证）+ patrol.yml（每日 09:17 线上巡检 + 手动触发 + 可选飞书失败通知）
├── scripts/verify/         # 可入库验收脚本（verify:marble / verify:isolation / verify:points / verify:points-music / verify:points-bills / verify:ux / probe / render / export）与 demo fixture
├── scripts/review/         # 评审与巡检脚本：patrol.mjs（patrol:prod）/ cleanup.mjs（访客数据清理）/ refresh-assets.mjs（发版物料）/ functional.mjs / capture.mjs / prod-e2e.mjs / wav-repack-e2e.mjs
├── scripts/maintenance/    # 维护脚本：backfill-legacy-rhythm.mjs（历史示例歌 rhythm_json 回填，--local/--prod/--both/--print）、backfill-legacy-points-balance.mjs（历史积分流水 balance_after 幂等回填，--prod/--print）
├── functions/              # 云函数（.ts，HTTP 触发，前缀 /api）
│   ├── songs.ts            # 音乐：AI 生成适配层（用户 aiConfig 覆盖 / 续查 / 连接测试）/ 上传 / 列表 / 详情
│   ├── videos.ts           # 视频项目：CRUD / 配置 / 成片登记与上传
│   ├── assets.ts           # 背景图等素材上传与列表
│   ├── lyrics.ts           # 歌词解析：LRC / 纯文本 → 句子结构
│   ├── auth.ts            # 账号登录/绑定/归并/退出（me/start/callback/logout）
│   └── _shared/            # util.ts（id/时间/文本/歌词/路径 + externalFetch 出网兜底）、aiConfig.ts（音乐配置校验/优先级/错误翻译）、points.ts（积分账户/流水/预扣-结算-退款/订单分页筛选/主动关单核验/流水区间汇总/隔离查询）、payments.ts（平台支付下单/查单/单号金额校验）、aiProgress.ts（v3.124 AI 生成进度与预计剩余时间纯函数：按 created_at 估算 + provider 真值优先）、identity.ts（会话身份解析：token 摘要/失效响应/归属判定）、account.ts（账号配置/平台换票合并/审计/本地资产事务迁移/绑定编排/会话签发撤销）
├── public/                 # Vite 原样拷贝的静态资源
│   └── assets/audio/demo.m4a
├── web/src/                # 前端源码（Vue 3 + vue-router）
│   ├── main.js / App.vue / router.js / api.js / state.js / ui.js / aiConfig.js（AI 配置状态与字段元数据）/ demo.js（内置示例作品）/ points.js（积分状态与标签映射）/ pointsCsv.js（明细 CSV 导出纯函数）/ account.js（账号响应式状态/登录跳转/退出复位）
│   ├── components/         # Icon 图标 / ToggleSwitch 开关 / RangeField 滑杆 / ConfirmDialog 确认弹层 / ToastHost / MarbleMascot 吉祥物 / RepoStar / AiConfigDialog AI 配置弹窗 / PointsCenter 积分中心（充值/充值记录/积分明细页签 + 订单抽屉）
│   ├── pages/              # Home 首页 / Composer 音乐台 / Editor 编排台 / Gallery 作品库 / AuthCallback 平台回跳换票归并页
│   └── render/             # themes 主题（10 套模板 + 旧键归一化）/ cardTemplates 9 套卡面模板 / particles 粒子 / engine 帧合成引擎 / marbleRun 节拍与逐字排布 / marbleLayout 弹珠布局 / marblePhysics planck 物理 / marbleGlass Three.js 玻璃折射层 / marbleFx 火花特效 / pluck 瓷片叮当声 / exporter 导出器
├── site/                   # vite build 产物（git / docker 忽略，发布时生成）
├── Dockerfile              # oven/bun:1，容器内 build 后 adep serve
├── compose.yaml            # 8108:8787 + env_file + .env 只读挂入 + app-data 卷 + ADEP_PUBLIC_URL + bun 探针
├── .env.example            # APP_PORT + 模板参数注释形态默认值
├── .dockerignore / .gitignore / LICENSE / preview.webp
```

## 模板参数（data.yml）

| 环境变量 | 说明 | 默认 |
|---|---|---|
| `MUSIC_PROVIDER` | 音乐服务商：`none` / `suno-compatible` / `suno` / `custom`（`suno-compatible` 为 Easel / 桥接认的值；上游只接受 `suno`/`custom` 时选 `suno`） | `none` |
| `MUSIC_API_BASE` | 外部音乐服务 API 地址（含路由前缀，如 `http://music-bridge.example.com:43140/suno`） | 空 |
| `MUSIC_MODEL` | 桥接实际模型（如 `minimax-music-3`） | `minimax-music-3` |
| `MUSIC_STYLE_DEFAULT` | 默认风格提示词 | 抒情，钢琴与人声，治愈氛围 |
| `AI_MUSIC_POINTS_COST` | 站点统一 AI 音乐生成每首扣积分（PAY-02）；缺省 `10`，设 `0` 免费；非法值/负数/非整数回落默认 `10`；BYOK 与站点未配置时不扣费 | `10` |
| `ADEP_ACCOUNT_BASE_URL` / `ADEP_ACCOUNT_PROJECT_ID` / `ADEP_ACCOUNT_API_KEY` | 平台账号服务（PAY-09）；缺省回落 `ADEP_PAYMENT_*`，生产复用支付 env 无需新增；Key 只在服务端请求头，不下发前端 / 授权 URL / 日志 | 回落 `ADEP_PAYMENT_*` |
| `ADEP_ACCOUNT_REDIRECT_ORIGIN` | 登录回调允许 origin；开放重定向防护仅同域 + 本机回环（127.0.0.1/localhost）；缺省回落 `APP_PUBLIC_URL` | `APP_PUBLIC_URL` |
| `ACCOUNT_SESSION_DAYS` | 账号会话有效期（天）；过期 / 撤销后旧 token 一律 401，不回落游客态；剩余不足一半时滑动续期一个完整周期；`logout { all: true }` 撤销该账号全部会话 | `30` |
| `ACCOUNT_WECHAT_LOGIN` | 微信登录入口开关：`off`/`false`/`0`/`disabled` 强制关闭（前端降级通用「登录」），`on`/`true`/`1` 强制开启，留空按平台公开能力端点探测（5 分钟缓存 + 并发合并，失败降级 false） | 留空（自动探测） |
| `POINTS_RECONCILE_SECRET` | 对账受保护端点密钥（PAY-11）；缺省回落 `POINTS_ADMIN_SECRET`；两者都未配置 → 端点 503；常量时间比较，明文只在平台 secret 配置 | 空 |
| `POINTS_RECONCILE_ENABLED` | 对账开关；缺省 `1`，`0` 时 `/run` 返回 200 skipped disabled，不执行 / 不告警 / 不落 run | `1` |
| `POINTS_RECONCILE_LOOKBACK_HOURS` | 无范围参数时的扫描窗口（小时）；缺省 `48` | `48` |
| `POINTS_RECONCILE_LOCK_TTL_SECONDS` | 对账 / 修复并发锁过期时间（秒）；缺省 `600`，过期锁可抢占 | `600` |
| `POINTS_RECONCILE_ALERT_DEDUPE_HOURS` | 同一差异指纹告警去重窗口（小时）；缺省 `24`，窗口外可再告警 | `24` |
| `POINTS_RECONCILE_MAX_DIFFS` | 响应 / 落库差异样例上限；缺省 `200`，summary 仍计全量 | `200` |
| `ADEP_MP_REWARDS_BASE_URL` / `ADEP_MP_REWARDS_APP_KEY` | 免费领积分（公众号关注奖励 / 每日签到）平台地址与应用标识；缺省 `https://adep.top` / `music-reel`，服务端读取 | `https://adep.top` / `music-reel` |
| `ADEP_MP_REWARDS_APP_SECRET` | 平台 app-rewards 应用密钥（secret，仅服务端）；缺失时「免费领积分」返回 `503 MP_REWARD_CONFIG_MISSING` 不在前端暴露，其它积分功能不受影响；用 `scripts/set-mp-rewards-secret.mjs` 写入 | 空 |

> `MUSIC_API_KEY` 属于凭据类参数，**不进 data.yml**，在平台控制台标为 secret 配置；桥接默认不校验，以后设了 `BRIDGE_TOKEN` 再填。出网需在 `FUNCTIONS_FETCH_ALLOWLIST` 白名单内填桥接主机（**v3.18 已移除 TTS 单字念白与 `functions/tts.ts`，不再需要放行发音源**）。
>
> **用户级前端配置（v3.4）**：以上 5 个环境变量都可以由访客在页面弹窗里临时填写（存本机 localStorage），优先级高于站点 env；请求带了 `aiConfig` 时整份以用户配置为准（不混用站点 `MUSIC_API_KEY`）。站点 env 仍可选作为「默认 AI 服务」兜底，缺省 `MUSIC_PROVIDER=none` 时前端会引导配置或载入示例作品。
>
> **异步任务链路**：生成接口先落 `running` 并记录外部任务 ID，前端轮询详情时向后端续查；任务完成后由函数把桥接内网地址的音频下载下来回存项目存储，前端拿到的始终是项目存储直链。

### 后端接口（前缀 `/api`）

| 函数 | 方法 / 路径 | 职责 |
|---|---|---|
| `songs` | `GET /api/songs`、`GET /api/songs?id=`（**均返回 `rhythm`：`{version, beats, fast, beatPeriod, count?}` 或 `null`**）、`POST /api/songs/generate`、`POST /api/songs/status`、`POST /api/songs/provider-test`、**`POST /api/songs/rhythm`（R8：body `{id, rhythm}`，需访客本人歌曲；非本人/不存在/无主 404，缺 id 400 `ID_REQUIRED`，非法 400 `BAD_RHYTHM`，仅更新 `rhythm_json`，返回 `{ok:true, rhythm}`）**、**`POST /api/songs/upload-url`（R5 直传签发：需访客，返回 `{uploadId, uploadUrl, path:'songs/up_<uploadId>.<ext>', expiresAt}`；`uploadUrl` 带 `x-visibility=public` 签名，TTL 900s，`uploads` 表记归属）**、`POST /api/songs/upload-complete`（**接受可选 `rhythm` 落库**；**不带 `total` = 直传登记**：校验 uploadId 归属/用途/路径/对象存在 → `audio_url` 为平台公开直链、`parts_json=NULL`、`via:'direct'`；带 `total` 为旧分片合并）、`POST /api/songs/upload`（≤3MB 单次，保留；接受可选 `rhythm`）、`POST /api/songs/upload-chunk`（旧分片，保留）、`POST /api/songs`、`DELETE /api/songs?id=` | 歌曲元数据与音频文件（按 `x-visitor-id` 归属隔离，跨访客 404）；≤49MiB 前端优先直传（单文件公开直链，`audioParts=null`）；直传不可用/失败自动回退：>3MB 分片存 `songs/up_<uploadId>.part<index>`，完成后 `audio_url=part0`、`parts_json={mime, urls}`，接口返回 `audioParts`；`generate` 可带 `aiConfig` 覆盖站点配置；`status` 带用户配置续查；`provider-test` 测试用户 AI 地址可达性/鉴权初判 |
| `videos` | `GET /api/videos`、`GET /api/videos?id=`、`POST /api/videos`、`PUT /api/videos/:id`、`DELETE /api/videos/:id`、**`POST /api/videos/:id/upload-url`（R5 直传签发：校验作品归属，别人的作品/无访客 404；body `{ext?, withCover?}`，返回成片 `{uploadId, uploadUrl, path:'videos/<id>.<ext>'}` + 可选封面 `cover:{uploadId, uploadUrl, path:'videos/<id>-cover.jpg'}`）**、`POST /api/videos/:id/result`（**带 `uploadId`/`coverUploadId` = 直传登记**：双凭证校验归属/用途/对象存在 → `result_url`/`cover_url` 为平台公开直链、`result_parts_json=NULL`、`status=exported`；不带 uploadId 为旧外部 URL 行为）、`POST /api/videos/:id/upload-result`（≤3MB 单次，保留）、`POST /api/videos/:id/upload-result-chunk`（旧分片，保留）、`POST /api/videos/:id/upload-result-complete`（旧分片合并，保留） | 视频项目与配置、成片上传；≤49MiB 成片走直传单文件（无 `resultParts`，`<video src>` 直链流式播放/悬停即播）；>49MiB 或直传失败回退分片存 `videos/<id>.res.part<index>`，完成后 `result_url=part0`、`result_parts_json={mime, urls}`、`status=exported`、`cover_url`，接口返回 `resultParts` |
| `assets` | `GET /api/assets`、`POST /api/assets` | 项目素材 |
| `lyrics` | `POST /api/lyrics/parse` | 歌词结构化 |
| `points` | `GET /api/points`（余额/订单/渠道/`pricing`/`ledger`/`expiry` 过期提醒/`redeemEnabled`）、`GET /api/points/orders`（`limit/offset/status` 分页筛选）、`GET /api/points/ledger`、`GET /api/points/ledger-summary`（流水区间/类型汇总）、`POST /api/points/order`（限流校验）、`POST /api/points/redeem`（兑换码发放）、`POST /api/points/order-status`、`POST /api/points/order-close`（仅本人 pending 可关，关单前平台核验，已支付按入账不误关；跨访客 404、终态 409）、`POST /api/points/mp-status`、`POST /api/points/mp-qrcode`、`POST /api/points/mp-claim-follow`、`POST /api/points/mp-checkin`（免费领积分：公众号关注奖励 / 每日签到，仅登录会话 `401 LOGIN_REQUIRED`，`points_mp_claims` 本地幂等） | 积分账户 / 充值订单 / 流水 / 批次；严格按 `x-visitor-id` 隔离（mp-* 仅登录账号），详见 `docs/points-payment.md` |
| `points-pay-notify` | `POST /api/points-pay-notify` | 支付回调入口；不信任 body 金额/状态，凭平台查单 `paid|fulfilled` 与单号/金额/项目一致后幂等入账 |
| `invoices` | `GET/POST /api/invoices/titles`、`PUT/DELETE /api/invoices/titles/:titleId`、`GET /api/invoices/eligible-orders`、`POST/GET /api/invoices`、`GET /api/invoices/:applicationId`、`GET /api/invoices/:applicationId/file` | 发票服务端代理：抬头 CRUD / 可开票订单（已退款过滤并扣减 total）/ 申请提交（提交前预检 409 `INVOICE_ORDER_NOT_ELIGIBLE`）/ 记录 / 私有下载；按会话归属（无会话按 `x-visitor-id`）隔离，项目 Key 仅服务端；文件 JSON+base64（`no-store`，≤10 MiB，文件名安全），详见 `docs/points-payment.md` PAY-05 节（含互锁小节） |
| `auth` | `GET /api/auth/me`、`GET /api/auth/adep/start`、`POST /api/auth/adep/callback`、`POST /api/auth/logout` | 账号登录 / 绑定 / 资产归并 / 退出：会话身份解析（`x-adep-session`，服务端只存 sha256 摘要）；授权跳转防开放重定向与 state 校验；换票成功签发会话（`Cache-Control: no-store`，token 仅本次响应出现）；游客跨账号绑定 / 账号互并 409 拒绝；`account_audit` 审计落库；详见 `docs/points-payment.md` PAY-09 节 |
| `audio` | `GET /api/audio?path=&offset=&len=` | 媒体分片代理（JSON+base64，默认 128KB / 上限 256KB）：**平台 ST-125 起 `adep.top` 存储路由已带 CORS（ACAO `*`、expose `content-range/accept-ranges/content-length/content-type`），单文件直链浏览器可直接 `fetch` / `<video>/<audio>` 流式播放，不再经此代理**；此接口仅作兜底（直链 fetch 失败时回退）与旧 `.partN` 分片记录取字节；服务端对公开直链带 `Range: bytes=` 取分片（`via:'range'`，失败回退 `storage.get`）；只放行 `songs/ videos/ assets/` 下的单层文件名（含 `.partN`） |
| `repo` | `GET /api/repo` | GitHub Star 计数同源代理：服务端拉取 `api.github.com` 并 KV 缓存 6h（陈旧缓存 30 天回退），上游失败返回 `stars: null`，浏览器不再直连 GitHub（匿名限流 60 次/时/IP） |

### 数据模型（SQLite，见 `database/schema.sql`）

- **songs**：id / visitor_id（匿名访客归属）/ title / source(`ai`|`upload`) / prompt / external_id（外部任务 ID）/ audio_url / parts_json（分片清单 `{"mime","urls"}`；单文件为 NULL）/ duration_ms / lyrics_json / **rhythm_json（R8：节拍缓存 JSON `{version, beats, fast, beatPeriod, count?}`，≤32KB，非法静默 null，老歌为 NULL）** / status / error / created_at。
- **videos**：id / visitor_id / title / song_id / config_json / status(`draft`|`exported`) / result_url / result_parts_json（成片分片清单 `{"mime","urls"}`；单文件为 NULL）/ cover_url / created_at / updated_at。`config_json` 存视觉配置（模板 / 配色 / 背景 / 粒子 / 卡片 / 文字 / 气泡球 / 歌词模式）与 `overrideLines`（覆盖原曲的时间戳歌词 `[{ startMs, text }]`）。
- **assets**：id / visitor_id / kind / name / url / created_at。
- **uploads（R5，第 5 轮新增）**：id（= uploadId，24 hex）/ visitor_id / kind（`song` | `video-result` | `video-cover`）/ video_id / path（如 `songs/up_<id>.m4a`、`videos/<id>.webm`、`videos/<id>-cover.jpg`）/ ext / mime / created_at / used_at（NULL 未登记；登记后置位，重复登记 409 `UPLOAD_USED`）；签发时写归属，登记时校验 uploadId 归属 + 用途 + 路径一致 + 对象已 PUT 存在（`storage.list(path)` 精确匹配），通过后才落 `audio_url`/`result_url` 并消费凭证。
- **媒体读取与分片（R3-01 / R3-02 / R4-02 / R4-04 / R4-05）**：前端 `web/src/mediaSource.js` 统一处理单文件与分片记录——`playableUrl(url, parts)` 单文件原样返回直链、分片经 `/api/audio` 并发取回拼 Blob URL（缓存）；`downloadMedia(url, parts, filename, onProgress)` 分片拼 Blob 触发下载并按已取回片数回报进度（作品库按钮显示「下载中 xx%」，悬停已组装则复用缓存直接落盘）；`fetchAudioBytes` 供节拍分析与离线混音。上传侧 `web/src/api.js` `uploadParts` 分片并发 3 路（`UPLOAD_CONCURRENCY=3`，按 `index` 落对象、完成顺序无关；网络/5xx/429 单片最多重试 2 次，4xx 不重试），`uploadFile`（歌曲）与 `uploadResultFile`（成片）共用；≤3MB 仍走单次上传。旧单文件记录（无 `parts_json` / `result_parts_json`）完全兼容。**线上实测边界**：10.09MB/60s WAV 上传（4 片）与 28.88MB 成片（10 片）已验证；180s 长曲（~78MB / 26 片）未在线上实测（按并发 3 路估算上传 ~30–45s，作品库首次组装/下载需经 `/api/audio` 取回全量字节，弱网下需数分钟）。
- **直传直取链路（R5 / 第 5 轮，平台 ST-125）**：前端 `api.js` 对 ≤49MiB（`DIRECT_UPLOAD_LIMIT = 49MiB`）歌曲/成片优先直传——`POST /api/songs/upload-url` 或 `POST /api/videos/:id/upload-url` 签发 → `xhrPut(uploadUrl, file)`（只设 `content-type`，不设 `x-visitor-id`；`onprogress` 回报 0–99% 写入「上传中 x%」「上传成片 x%」）→ `upload-complete`/`result` 带 `uploadId` 登记；PUT 失败（CORS/403/405/网络/登记失败）自动回退旧单次 / 分片上传，`DIRECT_UPLOAD_UNAVAILABLE`（平台不支持 public 直传时函数返回 HTTP 200 非错误）静默回退且只记 `console.info`；超过 49MiB（且非可重打包的 `.wav`）直接走分片（平台单对象上限 50MiB）。读取侧 `mediaSource.js` 的 `fetchStorageBytes` 对单文件直链优先直接 `fetch`（CORS 失败回退 `/api/audio`），旧 `.partN` 分片对象维持走代理；`downloadMedia` 对单文件走 `fetchBlobWithProgress`（`content-length` + 流式读取回报百分比），带 `parts` 仍逐片组装；Gallery 对单文件 `<video :src=resultUrl>` 直接流式播放与悬停即播（`preload="metadata"`），不再拼 Blob。
- **存储 URL**：本机回环地址（`127.0.0.1:<port>` / `localhost`）落库只存相对路径（`/api/v1/projects/local/files/...`），读取时同样归一化；线上平台存储地址（`https://adep.top/api/v1/projects/<uuid>/files/...`）与外部 CDN 直链保持绝对地址（平台文件服务与前端域名不同源）。

### 已知限制（v3.14 / 第 8 轮后）

- **节拍缓存与同会话交接边界（R8，v3.15）**：`rhythm_json` 只缓存 `RHYTHM_VERSION=1` 的结果（上限 32KB / 10000 拍 / 30 分钟，版本不匹配自动重算并回写）；**无节拍（空 beats）校验不通过不入库**，走歌词均分兜底、每次打开回退（不缓存负结果）。预分析在选文件后并行、失败/超时（20s）不阻断上传；等待只发生在登记/合并阶段（PUT 或分片完成后最多 3s，上传字节期间并行推进），仍无结果则该歌首次打开走回退。访客自己上传的历史歌 / AI 生成歌（`rhythm=null`）首次打开仍下载整段音频分析并回写一次；内置示例曲 `DEMO_RHYTHM` 随创建入库、12 首历史无主示例歌已回填 `rhythm_json`，直接命中缓存。`GET /api/songs` 列表当前返回完整 `rhythm`（312 拍 ≈2.6KB，未做列表精简）。同会话音频交接只在当前标签页内存保留**单条**原始音频（≤40MiB，按 `audioUrl`，分片歌曲 `part0` 同键），刷新/切歌/离开编辑器即释放，不落盘；>40MiB 原文件不缓存（导出回退网络/分片）。**改动节拍算法或参数必须同步递增前端 `web/src/render/marbleRun.js` 与服务端 `functions/_shared/rhythm.ts` 的 `RHYTHM_VERSION`**，否则编辑器会用旧缓存结果。
- **仅 >49MiB 且无法 16-bit 重打包的音频仍走分片**：平台直传 PUT 单对象上限 50MiB，前端直传阈值 `DIRECT_UPLOAD_LIMIT = 49MiB`（留 1MiB 余量）。第 7 轮（R7-04）起，>49MiB 的 `.wav`（如 48kHz/24bit 立体声 180s ≈51.8MB）会在浏览器端解码重打包为 16-bit PCM WAV（`web/src/audioRepack.js`：`probeWavHeader` 读原采样率构造 `OfflineAudioContext` 避免被重采样到 44.1kHz + `encodeWav16` 纯 JS 写 RIFF；180s 48kHz 立体声 = 34,560,044 字节 32.96MiB）→ 走直传单文件；16-bit 量化为有损降位（动态范围 144dB→96dB，听感无影响，非位精确原件）。仍走分片的只剩：① >49MiB 且无法重打包的音频（重打包后仍 >49MiB 如 ≥96kHz 高采样率、解码失败、非 `.wav` 超大音频）；② 直传 PUT 连续 3 次失败（每次重签，连续 45s 无进度才算停滞）或登记 3 次都失败且回读不到 → 回退分片，「改用分片上传 i/n」提示不静默跳变。**已删除「>~270s 曲目仍走分片」这条不成立限制**（支持域 30–180s，`MARBLE_LIMITS.maxDurationMs=180000`）。导出码率按曲长自适应（`pickVideoBitrate`，目标单文件 ≤42MiB；30s 封顶 6Mbps、180s ≈1.83Mbps），180s 成片 33–35MiB ≤45MiB 走直传单文件 + 直链悬停秒播；分片成片仍懒加载（悬停/下载时经 `/api/audio` 128KB Range 代理组装）。
- **直传 PUT 重试与停滞看门狗（R6-01 / R7-02）**：仅对 `NETWORK_ERROR`/`TIMEOUT`/HTTP 5xx 最多重试 2 次（退避 1s/2s，每次重新签发新 uploadId + 新签名 URL）；4xx 确定性拒绝不重试直接回退旧单次/分片；`ABORTED` 不重试也不回退。`xhrPut` 无固定总超时（`xhr.timeout=0`），由 `upload.onprogress` 看门狗判定：连续 45s（`DIRECT_STALL_TIMEOUT_MS`）无进度才 abort 并以 `TIMEOUT` 重试；持续有进度则再慢也不超时（弱网 33–49MiB 不会被 180s 误杀）；真·连接半死挂起最长 45s 后中断。
- **直传登记重试与幂等恢复（R7-01）**：PUT 成功后登记（`songs/upload-complete`、`videos/:id/result`）遇 `NETWORK_ERROR`/`TIMEOUT`/5xx 最多重试 2 次（退避 1s/2s，只重发同一 uploadId 的登记 POST、不重传文件本体；UI「保存中… · 网络波动重试 i/2」）；登记遇 409 `UPLOAD_USED`（首次实际成功但响应丢失）时回读 `GET /api/songs` / `GET /api/videos/:id` 找回已建记录（`already:true`）；服务端 `claimDirectUpload` 幂等（凭证已用且归属/kind/videoId/path 匹配 + 产物在库 → `already:true`，不插行/不覆盖/不写 parts；产物不存在允许重新登记；不同访客 403/404）。极端情况登记 3 次都失败且回读不到会保守回退分片重复上传一次（罕见）。
- **封面 PUT 有界重试（R7-03）**：封面（`videos/<id>-cover.jpg`）复用同一 cover URL 最多重试 2 次（退避 500ms/1000ms，4xx 立即跳过），不重发成片 PUT / 不重签；仍失败才跳过封面（作品无封面，不阻塞成片）。
- **幂等 HTTP 方法 request 层重试（R7-05）**：`request()` 对 GET/PUT/DELETE 遇 `NETWORK_ERROR` 或 HTTP 502/503/504 自动重试 1 次（延迟 600ms），仍失败按原错误抛出；POST 不自动重试（避免重复创建生成/登记）。
- **存储回收与 `uploads` 惰性清扫（R6-02 / R6-03）**：删除作品/歌曲时 best-effort `storage.remove` 清理单文件/封面/全部 `.partN`/`videos/<id>.*` 前缀残留与关联 `uploads` 行（站内 `/assets/...` 与 `site/` 不可删，单对象失败不阻断响应）；未消费 `uploads` 行超过 24h 在下一次 `upload-url` 签发前顺带清扫（先 remove 对象再删行，每次最多 20 行），已消费行 7 天后只删行不删对象；清扫异常一律吞掉不阻塞签发。**没有独立定时任务**：长期无人上传时过期凭证/对象会滞留到下次签发才被清理；直传失败但对象已 PUT 的残留也靠 24h 清扫回收。
- **直传依赖平台 `getUploadUrl(..., { visibility: 'public' })`（ST-125）**：旧版平台 / 本地 `adep serve` 返回的签名 URL 不含 `x-visibility=public` 时，云函数返回 `{ ok: true, code: 'DIRECT_UPLOAD_UNAVAILABLE' }`（HTTP 200 非错误），前端自动回退旧上传路径，功能不受影响（本地 dev 即走此回退，51.8MB WAV 重打包后本地 11 片分片 e2e 验证通过）。
- **上传凭证 15 分钟有效**：`upload-url` 签发 TTL 900s；登记后 `used_at` 置位并幂等（同归属重放返回 `already:true`，不同访客 403）；若上传中断/放弃，`uploads` 表会留一条未消费记录（由 24h 惰性清扫回收）。
- **走查环境带宽**：`adep.top` 直传直取耗时主要取决于本机带宽（走查机实测上行 ≈0.65–1.13MB/s、下行 ≈0.15–0.43MB/s）：14MB 成片上传 13.4–15.1s（第 4 轮 5 片 14.3s，基本被带宽封顶；直传省去 4 次 RPC 往返与分片清单）、悬停首播就绪 0.7–3.3s（第 4 轮组装 82.9s）、下载 35–42s（第 4 轮经代理组装 82.9s）、10MB 歌曲上传 13.9–16.3s（第 4 轮 14.6s）、试听就绪 0s（直链 `<audio>`）；第 7 轮线上指标见 `docs/reviews/round-7-result.md`。

## 数据与鉴权说明

当前版本为**匿名访客级隔离**：浏览器首次访问生成随机访客 id（`localStorage['music-reel-visitor-id']`），每次请求带 `x-visitor-id` 头；`songs` / `videos` / `assets` 的列表只返回本访客数据，详情/更新/删除/成片登记对非归属访客一律 404，历史无主（`visitor_id IS NULL`）数据不再对外可见；「一键体验示例作品」按访客复用一条。清缓存 / 换浏览器即视为新访客（旧作品不可见、不可恢复），请求头可伪造，因此这是「防止作品互相串看/误删」的产品隔离而非安全鉴权。涉及多设备同步 / 私有作品的场景，后续按平台 OIDC 登录教程接入（静态站开 SPA 回退、未登录放显性登录入口、登录前匿名数据并入）。

## 后续可扩展

完整候选清单见 [`docs/roadmap-enhancements.md`](docs/roadmap-enhancements.md)。当前仍为待拍板路线，主要包括：

- **创作门槛**：15/30/60 秒精彩片段、一曲三方案、导出前预估（v3.149 首闭环已落地）。
- **视觉表达**：智能电影运镜、乐器机关、弹珠材质、场景世界、创意片头片尾。
- **音乐理解**：歌曲结构识别、MIDI 轨道映射、可视化诊断时间线、弹珠视觉异常检测。
- **作品管理**：智能封面、撤销重做、另存副本、历史版本、多比例导出。
- **导出质量**：渲染前后双层质量检测、移动端自适应画质、云端渲染 Worker。
- **分享增长**：一键做同款、个人模板收藏、创作者主页、可视化海报、模板市场。

以上条目尚未进入需求基线；实现前会按项目硬约束重新拍板范围，并保持拍点、碰撞数量、歌词完整性与确定性不退化。

## License

[MIT](LICENSE)

纸墙工作台在未播放且时间轴位于起点时展示淡入后的静止预览；开始播放和导出仍从真实起点运行。运行 `bun run verify:drop` 可检查初始预览画布及拆分面板的按钮样式（需先启动本地开发服务）。

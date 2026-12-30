# music-reel · 后续 TODO 清单（T1–T10 / O1–O5 / P6–P7）

- 版本：v1.7（2026-12-22）｜来源：P1 全清后的下一步建议评审（上线可用性 / 真实素材泛化 / 产出兼容性 / 工程化）+ 开源发布收尾
- 扩展规划：P7 体验扩展与下一阶段路线已整理到 [`roadmap-enhancements.md`](roadmap-enhancements.md)，待拍板后才会进入实现排期。
- 本轮进展：T1–T7/T9 ✅；T3 ✅（7 首 CC0 真实样本 + 内置 2 首共 9 首跑通，硬门槛 9/9，5 PASS + 4 WARN 见下）；T8 暂不排期；O1–O5 全部完成（O5 四平台已发布：B站公开可读、抖音/小红书审核中、视频号已发表）；T10（快歌时序优化，跟进 T3 观察）待排期
- 关联文档：[`requirements-marbleFrost.md`](requirements-marbleFrost.md)（需求基线）、[`plan-marbleFrost.md`](plan-marbleFrost.md)（路线图，§4 P2 / §6 P3 / §7 P4 指向本文）、[`roadmap-enhancements.md`](roadmap-enhancements.md)（P7 候选扩展）、[`points-payment.md`](points-payment.md)（积分支付现状）、[`../AGENTS.md`](../AGENTS.md)（强制规则：需求变更须同步回写文档）
- 状态图例：☐ 待做｜◐ 进行中｜✅ 已完成（完成时在这一行写日期、改动文件与实测数字，并同步需求文档 / 路线图 / README）

## P0 —— 上线前必须处理

| ID | 事项 | 现状与问题 | 验收标准 | 状态 |
| --- | --- | --- | --- | --- |
| T1 | 生产单字念白链路 | `/baidutts`、`/dictvoice` 只是 Vite dev 代理，生产构建不存在；平台 env（dev/prod）原为 0 键，`FUNCTIONS_FETCH_ALLOWLIST` 未配置 → 云函数 `cloud.fetch` 被禁，线上念白静默降级 | 平台 dev/prod env 写入 `FUNCTIONS_FETCH_ALLOWLIST=music-bridge.example.com,fanyi.baidu.com,dict.youdao.com`；`.env`/`.env.example` 同步；本地 `adep serve` 实测 `/api/tts?ch=窗` → `ok:true`；`bun --bun adep publish --only functions && --only frontend` 后线上实测 `/api/tts?ch=窗` → `{ok:true,source:"baidu",cached:true}`（新字 `cached:false`）。**线上踩坑**：平台运行时未把 `FUNCTIONS_FETCH_ALLOWLIST` 注入 `process.env` 且 `ctx.cloud.fetch` 抛 `FN_FETCH_FORBIDDEN`，已在 `functions/tts.ts` 的 `fetchAudio` 加 `globalThis.fetch` 原生回退与失败 `diag[]` 诊断；`verify:tts` 13 项通过 | ✅ 2026-12-21（`functions/tts.ts`、`functions/tts.ts` 发布；线上 https://music-reel.adep.top 已验） |
| T2 | 念白服务端按字缓存 | 每次请求都回源公开词典接口，慢且易触发限流 | `functions/tts.ts` 用 `ctx.cloud.kv` 按字缓存（`tts:v1:<字>`，TTL 30 天），命中不再回源；KV 异常不影响出音；`verify:tts` 13 项（命中/回填/有道兜底/无 KV/KV 抛错/双源失败不缓存/入参校验）。**实测**：本地 `adep serve` 首次 `source:baidu,cached:false`、第二次 `cached:true`；并修复平台 `cloud.fetch` 响应头是普通对象导致取不到音频、百度源需 `Referer` 两个真实运行时问题 | ✅ 2026-12-21（`functions/tts.ts`、`scripts/verify/verify-tts.mjs`） |

## P1 —— 质量泛化

| ID | 事项 | 现状与问题 | 验收标准 | 状态 |
| --- | --- | --- | --- | --- |
| T3 | 真实歌曲节拍回归样本 | 现有 6 条节拍夹具全为合成音频；真实混音下的人声清唱/钢琴召回率未知 | 新增 `verify:rhythm`（`scripts/verify/rhythm-samples.mjs`）：ffmpeg 解码 → `analyzeRhythm` → 22 字×N 拍 `runCase`，硬门槛=不丢字+全命中+穿透≤2px，时序 max ≤80ms 记 PASS、>80ms 记 WARN。`samples/rhythm/` 已放 7 首 CC0 真实音频（`mdn/webaudio-examples`，清单见 `samples/rhythm/SOURCES.md`，音频照 .gitignore 不入库），连内置 2 首共 9 首：硬门槛 **9/9 通过**，5 PASS + 4 WARN（bass 87.5 / clav 84.2 / horns 90 / outfoxing 95ms，p95 25–55.8ms）；详细表见需求文档 §6.4c | ✅ 2026-12-21（`samples/rhythm/SOURCES.md`、`.gitignore`、`scripts/verify/rhythm-samples.mjs`） |
| T4 | 多音字 / 非汉字发音纠正 | `firstChar` 取首字直接送 TTS，多音字（长/重/行/了）脱离上下文可能读错 | 编辑器新增「多音字发音纠正」（`原字=同音字`，空格/逗号/分号分隔，存 `config.voice.overrides`）；`voice.js` 的 `parseVoiceOverrides`/`ttsCharFor` 统一预览与离线导出用字；`verify:voice` 11 项；浏览器实测「夜=叶」触发 `/api/tts?ch=叶`。英文/数字/生僻字仍按原字送 TTS，已在需求文档写明边界 | ✅ 2026-12-21（`voice.js`、`Editor.vue`、`exporter.js`） |
| T5 | 180s 真实歌曲解码内存实测 | `verify:long` 用 8kHz 静音 WAV，未覆盖真实编码音频解码 | `verify:long --audio=/assets/audio/long-180s.m4a`（ffmpeg 循环 `piano-slow-fast.m4a` 生成 180s AAC m4a，2.86MB，gitignore 不入库）；实测解码 179.88s/48kHz/2ch/310.7ms、JS 堆 21.9→21.9MB、导出 208.1s（≤270s）/78.5MB/抽帧 11.08ms/帧、无报错；记入需求文档 §6.4d 与风险表 | ✅ 2026-12-21（`verify-long.mjs`、`package.json` `verify:long:real`） |

## P2 —— 体验与工程化（可暂缓）

| ID | 事项 | 现状与问题 | 验收标准 | 状态 |
| --- | --- | --- | --- | --- |
| T6 | 导出 MP4 选项 | 现在只出 WebM（VP9），导入部分剪辑软件/平台不兼容 | `exporter.exportFormats()` 检测 `MediaRecorder.isTypeSupported` MP4（avc1+mp4a）；编辑器导出格式下拉 WEBM/MP4（不支持置灰）；`exportVideo({format})`、下载/上传文件名随 blob 类型 `reel.mp4`/`reel.webm`，`videos.ts` 存储路径按 MIME 用 `.mp4`/`.webm`。Chrome 实测 MP4：32.1s、19.6MB、`video/mp4;codecs=avc1.42e01e,mp4a.40.2`、`ftypisom`、无报错；WebM 默认路径仍由 `verify:export` 覆盖（31.1s） | ✅ 2026-12-21（`exporter.js`、`Editor.vue`、`functions/videos.ts`）；**v3.1 补修**：同页第二次及以后导出成片随机穿插终帧（导出循环残留 rAF 持续 `render(total)` 抢画布）→ `done` 标志 + `cancelAnimationFrame` + `finally` 清理 + `stream.getTracks().stop()`；捕获改 `captureStream(0)` + 显式 `requestFrame()`（不支持回退 `captureStream(fps)`）；新增 `verify:export2`（第 1 次 WebM 30.9s/733 帧、第 2 次 MP4 31.1s/724 帧，`backwards=0 dups=0 injected=0`） |
| O1 | 开源到 GitHub | 仓库原仅托管在自建 Gitea，无公开门面 | `gh repo create adep-top/music-reel --public`，topics/homepage（https://music-reel.adep.top）齐全，MIT LICENSE + v0.1.0 Release；`opensource_check.sh` 脱敏通过（私网 `100.64.0.2` 替换为 `music-bridge.example.com`）；GitHub SSH 443 deploy key 推送 `b9328e1` | ✅ 2026-12-21（https://github.com/adep-top/music-reel） |
| O2 | 开源门面（README + Star 入口） | 需要让访客一键导入、看截图、点 Star | README 徽章/封面图 `preview.webp`/6 张界面截图/一键导入；新增 `web/src/components/RepoStar.vue`（6h localStorage 缓存、失败静默、0 星文案、≤560px 只留图标），顶栏 + 页脚「源码已开」；已发布线上并实测悬停（`docs/evidence/v0.1.0/star-hover-{prod,local}.png`） | ✅ 2026-12-21（`RepoStar.vue`、`App.vue`、`style.css`、`docs/screenshots/*`、`preview.webp`） |
| O3 | 项目截图与预览图更新 | 旧截图无 Star 入口、无动图预览 | 1440×900@2x 重截 6 张（home/composer/gallery/editor 命中/editor 后段/star-hover）入 `docs/screenshots/`；动画 `preview.webp`（60 帧 640×1136 1.80MB）重制；Star 悬停用 route mock 验证 0 星文案 | ✅ 2026-12-21 |
| O4 | 宣传物料（横竖视频 + 封面 + 拼图 + 发布文档；v3.2 Aurora Glass 后已重制） | viral-app-pipeline 八阶段交付缺成片与配套文档 | `~/.workbuddy/内容/P10-music-reel/`：`视频/横屏-B站.mp4`（41.7s，wb 5 镜口播+字幕+BGM）、`视频/竖屏-抖音小红书.mp4`（24.4s）、`封面/封面-横-1920x1080.png`、`封面-竖-1080x1920.png`、`拼图/拼图-横/竖屏.png`、`选题卡/状态/发布基线/发布文档.md`；wb qa 无黑场/闪烁/空白、响度 -14 LUFS；**v3.3 按 Aurora Glass 新 UI（`7b70e43`）重录 `hd-home-3`/`hd-editor-3`/`vt-stage-3`、theme 改深空紫配色并重新渲染两版成片（41.7s / 24.4s），横竖封面与拼图同步重制** | ✅ 2026-12-21（待发布：四平台需当次授权） |
| O5 | GitHub Social preview + 四平台发布 | Social preview 只能网页上传；四平台发布需用户当次明确授权与登录态 | Social preview ✅ 2026-12-21 经 Edge 上传（图存 `docs/social-preview.png`，1280×640），`github.com/adep-top/music-reel` 的 `og:image` 已变为 `https://repository-images.githubusercontent.com/1504771214/f0975425-dc40-4fa1-8cd6-b6c258d875dd`；四平台发布 ✅ 2026-12-21（preflight FAIL 0 / WARN 1）：**B站** BV1yhUdzuECz 公开可读（42s/1920×1080，标题逐字一致，创作声明含AI生成内容，分区科技数码，8 标签，简介含 `/s/mp_bili`）；**抖音**审核中（标题「弹珠把歌词一颗颗撞出声」，自主声明内容由AI生成，3:4 + 4:3 双封面自定义）；**小红书**审核中（标题 17/20 字，笔记含AI合成内容，默认首帧封面）；**视频号**已发表（视频标注含AI生成内容，短标题「弹珠把歌词一颗颗撞出声」，位置不显示，不勾原创）。记录与证据：`~/.workbuddy/内容/P10-music-reel/{发布文档.md,发布基线.md,状态.md,发布证据/}`；T+48h/+7d 回读播放/赞藏待补。**小红书限流处置（2026-12-21 06:42）**：小红书判定「外部平台信息/搜索引导」（正文「搜『Music Reel』或『云柯驿站』」+ 竖屏视频画面/字幕/口播含品牌名、网址、搜索引导）→ 限制推荐与搜索展示；决定不申诉，重制**合规版竖屏** `视频/竖屏-抖音小红书-合规版.mp4`（25.2s：scene-0/1 顶部改「纯代码渲染」、scene-4 尾屏改「换你的歌试试 / 评论区报歌名 / 开源 · MIT」、shot-2/5 旁白与字幕重写并重新合成、BGM 铺满 756 帧；wb qa 756 帧一致、-14 LUFS、-2 dBFS），小红书正文删去搜索引导；待人工删旧笔记后用合规版重发（抖音审核中用的是旧版竖屏，若驳回同换合规版） | ✅ 2026-12-21（`发布文档.md`、`发布基线.md`、`状态.md`、`发布证据/*`、`~/.workbuddy/内容/P10-music-reel/视频/竖屏-抖音小红书-合规版.mp4`、本文件） |
| T7 | 声音可调 | 念白音量固定 0.8、不可关闭、无叮当/念白比例 | `config.voice = { enabled, gain, overrides }`（旧作品缺省开启/0.8/无纠正，gain 夹 0–1.5）；编辑器「单字念白」控件组（开关/音量 0–1.2）；`playHitSounds` 与 `renderMixedTrack` 共用 `normalizeVoicePrefs`，关闭后导出不混念白；`verify:voice` 覆盖归一化 | ✅ 2026-12-21（`voice.js`、`Editor.vue`、`exporter.js`） |
| T8 | 多比例导出与移动端验收 | 画布固定 1080×1920；P0 只验桌面 Chrome | 16:9 / 1:1 布局参数按画布尺寸泛化；iOS Safari / Android Chrome 预览帧率与导出成功率记录（原路线图 P2，暂不排期） | ◐ 2026-12-28：P2-72 已补手机浏览器布局/触控/安全区（320/360/390 + 横屏 Playwright 模拟实测，见 `plan-marbleFrost.md` P2-72）；**真机帧率与导出成功率仍未验**，多比例导出未做；2026-12-28 v3.110 模板扩充（纸墙 9 档画风 + 卡面 9 套）已在 390×844 模拟实测模板卡与三套新卡面，仍非真机；2026-12-28 v3.111 修好器乐曲碰撞点零插值（钢琴曲 89.9s：假点 41→0、碰撞 219→170、violations 4→0，门禁 verify:drop-hits 22/22），真机听感待用户手机复测；2026-12-28 v3.112 再修「有音无撞」（同一钢琴曲 236 起音覆盖率 70.8%→100%、hits 170→236、violations 0，密集曲不再放轨道段），真机听感仍待手机复测 |
| T10 | 快歌命中时序优化（T3 观察衍生） | 300+ 拍密集快歌（bass/clav/horns/outfoxing）时序 max 84–95ms、超过 80ms 观测线（p95 仍 25–55.8ms），硬门槛不受影响 | 针对密集快段调优 `planRunTiming` 吸附/布局落点，使真实样本时序 max ≤80ms 全 PASS；作为 P2 follow-up 不阻塞发布 | ☐ |
| P2-53-D | 单版内部再切让出（物理循环分片） | 为让被合并掉的 `2/6`、`5/6` 也落帧，拟把 `generate()` 内 457 次碰撞模拟循环再分片让出 | 已评估，见 [plan P2-53](plan-marbleFrost.md)「已评估、决定不做」段 | ❌ 不做（已评估 2026-12-24，用户拍板；要动 240Hz 子步 / 457 次碰撞 / ≤2px 穿透判定层，需重跑 `marble:snapshot` + `verify:determinism` + `verify:marble` 全量，风险收益不成比，按 H17 记「不值」，终局不再提议） |
| P2-54-3 | 巡检平台假活判据（`PLATFORM_CLOSED`） | 事故期间 lite / prod-markers 把平台进程态坏误报成产物问题；已在清单 / 标记判定前置 body 断言 | 见 [requirements](requirements-marbleFrost.md) v3.77 P2-54-3 段；夹具反证 `output/p254/` | ✅ 已完成（2026-12-24）；铁律：先看 body 再看状态码，healthy ≠ 能用；新判据不吞 `MANIFEST_MISSING` 等真产物问题 |
| T9 | 一键验收 `verify:all` 与 CI | 验证命令分散、无 CI | `bun run verify:all` 串起 tts/voice/marble/rhythm/build（dev server 在线时追加 render/export，`--no-browser` 跳过）；`.github/workflows/verify.yml`（setup-bun → `bun install` → `verify:all -- --no-browser`）；本地全量实测通过（export 31.1s、errors none） | ✅ 2026-12-21（`scripts/verify/verify-all.mjs`、`package.json`、`.github/workflows/verify.yml`） |

## 建议顺序

1. T1 → T2（上线能不能出声）── 已完成并上线
0. 收尾：O1–O5 全部完成（Social preview + B站/抖音/小红书/视频号四平台发布）；T10（快歌时序）待排期，后续按 T+48h/+7d 回读数据
2. T5 → T3（真实素材与长曲稳定性）
3. T4 → T7（编辑体验与发音正确性）
4. T6 → T9（产出兼容与工程化）
5. T8 留在路线图 P2，有真机需求再排

## P3 —— 积分商业化扩展（2026-12-22 规划，PAY-01~PAY-08）

> 来源：积分支付上线后的下一步规划评审。当前已具备：积分账户、充值订单、充值入账流水、微信支付（支付宝暂停启用）。
> 原则：先补积分消费闭环与账单明细，再做平台级发票申请；所有涉及金额/积分的写入都要幂等、可审计、只允许访客访问自己的数据。

| ID | 事项 | 目标与范围 | 验收标准 | 依赖 / 状态 |
| --- | --- | --- | --- | --- |
| PAY-01 | 积分流水与消费底座 | 扩展 `points_ledger`：`balance_after`、`biz_type`、`biz_id`、`memo`，统一 `reason`：`pay / consume / refund / grant / expire / admin_adjust`；建幂等唯一约束；`functions/_shared/points.ts` 新增原子消费（余额不足拒绝、预扣/结算/退款）与流水查询 helper；生产库幂等迁移 | 迁移无数据丢失且可重复执行；并发消费不会负余额；同一业务键重复扣费/退款只生效一次；充值入账兼容旧流水；`GET /api/points` 或新接口能返回流水与变动后余额 | 无 / ✅ 2026-12-22（`database/schema.sql`、`functions/_shared/points.ts`、`functions/points.ts`、`scripts/verify/verify-points.mjs`、`package.json`、`scripts/verify/verify-all.mjs`；`verify:points` 43 项通过：并发 10×30 仅 3 笔成功且余额 10 不负、重复扣费/退款幂等、余额不足拒绝、流水隔离与 `balance_after` 对账、入账兼容写新字段；生产库已迁移、受影响云函数已发布） |
| PAY-02 | 首个积分消费场景（站点统一 AI 音乐生成） | 定价集中可配置（默认站点统一 AI 生成 10 积分/首，可用 env 覆盖）；用户自带 AI API Key 不扣积分；生成任务采用预扣→成功结算→失败退款；UI 明确展示本次消耗积分与余额；相关文档同步 | 余额不足拦截并提示充值；生成失败自动退回；重复提交/重试不重复扣费；自带 Key 路径不扣积分；线上冒烟记录（可用测试访客） | PAY-01 / ✅ 2026-12-22（`functions/_shared/aiConfig.ts`、`functions/songs.ts`、`functions/points.ts`、`web/src/points.js`、`web/src/pages/Composer.vue`、`scripts/verify/verify-points-music.mjs`、`package.json`、`scripts/verify/verify-all.mjs`、`.env.example`；`verify:points-music` 45 项通过：定价默认/覆盖/0 免费/非法回落、BYOK 不扣、余额不足 402 无歌曲/任务/负余额/消费流水、成功结算余额不变、失败退款且重复轮询幂等、同 requestId 不重复扣费、跨访客撞 id 409、站点未配置不扣费；线上冒烟：`GET /api/points` 下发 `pricing {aiMusicCost:10, siteConfigured:false}`，未配置生成返回 `PROVIDER_NONE` 且流水/余额为空，BYOK 不可达失败 `points {cost:0, charged:false, balance:0}` 无消费流水，测试歌曲已清理；函数 songs v18 / points v7、前端 `index-LtnvGydO.js` 已发布） |
| PAY-03 | 积分中心账单与消费记录 | 积分中心新增页签「充值记录 / 积分明细」：展示充值订单（渠道、平台单号、状态、时间、继续支付/刷新/关闭）与全量流水（用途、±积分、变动后余额、关联业务/订单、时间）；支持类型/时间筛选、月度汇总（累计充值/累计消费/当前余额）、明细导出 CSV、订单详情抽屉；移动端适配 | 数据严格按访客隔离；流水逐笔可追溯且累计与余额对账一致；待支付/已支付/已关闭/已退款状态展示正确；CSV 中文表头无乱码；浏览器与线上验证通过 | PAY-01 / ✅ 2026-12-22（`functions/points.ts`、`functions/_shared/points.ts`、`database/schema.sql`、`web/src/components/PointsCenter.vue`、`web/src/points.js`、`web/src/api.js`、`web/src/pointsCsv.js`、`scripts/verify/verify-points-bills.mjs`、`scripts/verify/verify-all.mjs`、`package.json`；`verify:points-bills` 57 项通过：订单分页/状态筛选/跨访客隔离、关单前平台核验（已支付按入账不误关、终态不可重复操作、refunded 落本地口径）、流水汇总与余额对账、CSV BOM/转义/防公式注入/中文表头；`verify:points` 44 项、`verify:points-music` 45 项无回归，`bun run build` 通过；线上冒烟见 `docs/points-payment.md` PAY-03 节） |
| PAY-04 | 平台发票数据模型与申请 API（adep 平台） | 平台侧新增发票抬头、发票申请、申请-订单关联表（如 `invoice_titles / invoice_applications / invoice_orders`）；项目 API（项目 Key + `externalUserRef`）支持抬头保存、可开票订单查询、提交申请、按访客查申请与下载；校验仅已支付且未开票订单可申请、金额=订单实付合计、防重复开票、状态机 `pending → issuing → issued / rejected`；管理端 API 审核/填发票号/上传电子发票/驳回原因；敏感字段加密、文件私有访问；单测与接口文档 | 非本项目/非本访客订单不可开票；重复提交/重复订单开票被拒；金额、状态机与失败回滚测试全过；`pnpm typecheck` / billing 测试通过；`docs:endpoints` 同步；迁移幂等上线 | 无（平台仓库，独立 worktree）/ ✅ 2026-12-22（adep 提交 `b1cc28ac`/`eb54dc27`/`f12243e4`；SQLite 迁移 `0138_productive_dark_phoenix.sql`、PG 迁移 `0121_fast_vindicator.sql`，新增 `invoice_titles`/`invoice_applications`/`invoice_orders`；项目 API + super_admin 管理 API、状态机、加密抬头与私有文件、审计；billing 测试 49 文件/700 例全绿，db parity 157/157，docs:endpoints/error-codes 同步；已发布生产并验证新表与路由挂载；任务卡 BILL-043） |
| PAY-05 | 音乐站发票申请与记录 | 新增云函数代理平台发票 API（项目 Key 仅在服务端）；积分中心新增「发票」页签：抬头管理（个人/企业、名称、税号、邮箱、地址电话、开户行账号）、可开票已支付订单多选与合计、提交申请、申请记录与状态、驳回原因展示、已开具发票下载；订单列表加「申请开票」入口；表单校验与移动端适配 | 只能选择本人已支付且未开票订单；企业抬头必填税号；提交幂等；状态/下载权限严格隔离；本地 mock 与线上（或平台测试单）验证通过；文档同步 | PAY-03、PAY-04 / ✅ 2026-12-22（`functions/invoices.ts`、`functions/_shared/invoices.ts`、`functions/_shared/util.ts`（下载回退补 headers 复制）、`web/src/api.js`、`web/src/points.js`、`web/src/ui.js`、`web/src/components/PointsCenter.vue`、`scripts/verify/verify-invoices.mjs`、`package.json`、`scripts/verify/verify-all.mjs`；`verify:invoices` 50 项通过：配置缺失 503 fail loud、访客强制 x-visitor-id、Key 仅服务端请求头且响应不泄露、抬头双重校验与字段映射、抬头 CRUD、可开票订单映射、申请提交金额不信客户端、非法入参拒绝、409 重复开票透传、列表/详情/跨访客隔离、已开具文件 base64 下载与文件名安全、未开具/越权 403/404、网络异常 502 友好文案、状态/类型标签映射；`verify:points`/`verify:points-music`/`verify:points-bills`/`verify:ux` 无回归，`bun run build` 通过；线上冒烟见 `docs/points-payment.md` PAY-05 节） |
| PAY-06 | 平台管理端发票审核 UI | adep 管理端新增发票管理页签/页面：按状态/项目/访客/时间筛选；查看抬头、关联订单与金额；上传电子发票文件、填写发票号码/备注、通过并开具或驳回；权限受管理员鉴权；操作留审计记录 | 仅管理员可访问；状态流转与后端 API 一致；上传/下载文件可用且私有；审核操作写审计日志；UI 无 console 错误与明显溢出 | PAY-04 / ✅ 2026-12-22（adep 提交 `6cb90bfc`/`59a6f043`/`6b1bcaa4`；管理端 `/admin/invoices` 新增「空间发票 / 项目发票」页签，支持状态/项目/访客/起止时间筛选、分页、详情、开始处理、上传电子发票（PDF/OFD/PNG/JPEG ≤10MB）、20 位发票号+管理员备注开具、驳回释放订单、私有下载；后端补 `from/to` 与 `admin_note`（SQLite `0139_futuristic_sebastian_shaw.sql`、PG `0122_chief_iron_patriot.sql`），项目侧不透出管理员备注；billing 49 文件/705 例全绿，db parity 157/157，typecheck/build/validate:docs 通过；已发布生产 `adep:incr-20261222-060621`，线上 `adep.top`/`/admin/invoices` 200，迁移列 `admin_note` 已存在，前端产物含「项目发票」；任务卡 BILL-044） |
| PAY-07 | 运营与风控增强 | 待支付订单超时自动归位（本地关闭 + 前端倒计时提示）；下单频率限制；积分有效期/过期提醒与 FIFO 扣减策略；赠送/兑换码发放流水；退款逆向处理策略（未消费撤销、已消费处理口径）与基础实现；支付回调/主动查单异常日志告警 | 每项有明确配置开关与幂等边界；过期/退款不产生负余额或重复流水；限流与告警测试通过；文档补齐风险与运营口径 | PAY-01 / ✅ 2026-12-22（`database/schema.sql`（`points_lots`/`points_lot_usages`/`points_redeem_codes` 三表 + `points_orders.expires_at` 列与索引）、`functions/_shared/points.ts`（TTL 惰性扫描、限流、批次 FIFO、过期 sweep、`grantPoints`、兑换码 `redeemPoints`、退款逆向 `revokePaidOrderRefund`、告警 `alertPointsAnomaly`）、`functions/points.ts`（扫描/限流/兑换码端点/过期读数接线）、`functions/points-pay-notify.ts`（统一查单观察 refunded + 告警）、`web/src/api.js`、`web/src/points.js`、`web/src/components/PointsCenter.vue`（倒计时/过期提醒/兑换码 UI）、`scripts/verify/verify-points-risk.mjs`、`package.json`、`scripts/verify/verify-all.mjs`、`.env.example`、`docs/points-payment.md`、`docs/requirements-marbleFrost.md`、`docs/plan-marbleFrost.md`、`README.md`；`verify:points-risk` 54 项通过：TTL 关闭/已付不误关/0 关闭、限流 429 与 retryAfter/访客隔离/窗口/0 关闭、FIFO 顺序/到期 sweep 幂等/不负余额/提醒读数/0 永不过期、兑换码幂等/耗尽/未知禁用/批次/非法配置、退款未消费撤销/已消费不扣负/重复幂等/开关转人工/无批次兼容、告警 webhook 触发/脱敏/失败容错/0 关闭；`verify:points`/`verify:points-music`/`verify:points-bills`/`verify:invoices` 无回归，`bun run build` 通过；生产迁移已执行（3 表 + 1 列，25 条语句幂等），函数 `points` v10 / `points-pay-notify` v10 与站点 SPA 已发布；线上冒烟（测试访客 `smoke_pay07_1797891602`）：`GET /api/points` 空态 `balance:0`/`orders:[]`、`expiry {expiringSoonPoints:0, earliestExpireAt:null, expireDays:365, remindDays:7, expireEnabled:true}`、`redeemEnabled:false`；兑换码任意码 `404 REDEEM_DISABLED`；无访客头 `400 VISITOR_REQUIRED`；下单 p10 → `pending` 且 `expiresAt` 为 30 分钟后，查单 `pending`，主动关单 `closed`，订单列表与流水汇总（全 0）一致；前端包含 `redeemEnabled/expiringSoonPoints/expiry-notice/order-countdown/redeem-box`；限流上限在线上未压测（本地 verify 覆盖 429/隔离/窗口/0 关闭）） |
| PAY-08 | 支付宝重新启用（外部依赖） | 平台 `payment.channel.alipay.enabled=true` + `ALIPAY_*` 凭据 + `ALIPAY_CHECKOUT_MODE=redirect`；渠道启停由平台 `payment-methods` 控制，项目 env `ADEP_PAYMENT_CHANNELS` 已废弃 | 线上 `GET /api/points` 返回两渠道；真实收银台可扫码；文档更新 | ✅ 2026-12-24 完成（平台开关/凭据/容器已核对，线上 `channels:["wechatpay","alipay"]`，真单探测支付宝收银台「扫一扫付款 1.00 元」正常无额度拦截，测试单已关闭；见 `docs/points-payment.md`） |

### P3 建议执行顺序

1. PAY-01 → PAY-02 → PAY-03：先把积分消费、流水与账单中心跑通。
2. PAY-04 → PAY-05 → PAY-06：平台发票后端 → 音乐站申请入口 → 管理端审核闭环。
3. PAY-07：运营与风控增强（可与发票并行，但排在核心闭环之后）。
4. PAY-08：等支付宝商户资料/额度就绪后再启动，不阻塞其他项。


## P4 —— 积分资产安全与资金闭环（2026-12-22 规划，PAY-09~PAY-11）

> 来源：PAY-01~PAY-07 上线后的下一步评审。核心判断：在继续铺消费场景和运营后台之前，先解决「付费资产跨设备找不回」「生产真实闭环未验」「资金差异无自动兜底」三项风险。P1 候选（消费场景扩容、独立积分页、运营后台）待本阶段完成后再排。

| ID | 事项 | 目标与范围 | 验收标准 | 依赖 / 状态 |
| --- | --- | --- | --- | --- |
| PAY-09 | 账号登录绑定与积分资产归并（P0） | 接入平台账号登录（契约：`/auth/authorize` 授权跳转 + `/auth/exchange` 一次性 code 换票 + `/external-users/merge` 归属合并，服务端 Bearer Key）；保留 `x-visitor-id` 游客态；登录后把当前访客的余额、订单、流水、积分批次、歌曲/视频/素材/上传归并到账号名下；跨设备登录可恢复；冲突规则：游客已绑另一账号 409 `ACCOUNT_VISITOR_CONFLICT`、账号间互并 409 `ACCOUNT_CONFLICT`、同访客同账号幂等、平台 merge 失败不落库不发会话；防冒领（伪造访客头无效、会话撤销/过期 401 不回落游客态）与 `account_audit` 审计；归属标识稳定为 `adep_user_<平台userId>`，兼容历史 visitor 数据 | 同一账号换浏览器/设备登录后余额、订单、发票记录一致；游客先付款再登录绑定不丢资产；已绑定数据不能被伪造 visitor 头或另一账号访问；前端有登录/退出/绑定提示，退出后不泄露他人资产；本地测试、构建、生产迁移与线上验证通过；文档同步 | PAY-01~07 已完成 / ✅ 2026-12-22（music-reel `7dba5af`/`762e913`/`dec6608`/`16d8c0d`/`560f14f`；adep `b10b4519`/`07097c6c`，billing 50 文件/724 例、db parity 158/158；`verify:account` 82 项全绿；平台镜像 `adep:incr-20261222-092816` 已上线 `project_auth_codes`，音乐站生产迁移新建 `account_sessions`/`account_bindings`/`account_audit` 三表，函数 `auth v1`/`points v11` 等 10 个上线，SPA 从干净 HEAD 重新构建发布；线上 `/api/auth/me` 匿名态、`start` 返回平台授权 URL 且不含 Key、无效会话 401 `SESSION_INVALID`、无效 code 400 `ACCOUNT_CODE_INVALID`、只读冒烟 37/37 通过；**真实超级管理员账号回跳端到端验收通过（2026-12-22）**：内置浏览器 `#/points` 游客余额 50 点顶栏「登录」→ 平台会话自动授权回跳 → 显示「已登录：超级管理员 · 积分与订单已绑定账号」「资产归属：平台账号（跨设备同步；游客资产已归并）」且余额 50；`/api/auth/me` 带 `x-adep-session` 200 `loggedIn:true loginEnabled:true`（`account.id=meHIcx9eXvuMlVKZM5aCuH94dg4Rx3kE`、`externalUserRef=adep_user_meHIcx9eXvuMlVKZM5aCuH94dg4Rx3kE`、`displayName=超级管理员`）；刷新保持；**普通非管理员账号回跳端到端验收通过**：退出管理员与平台超级管理员会话后，在 `adep.top` 以普通账号（displayName=aaa、email=842269153@qq.com、id=E964J1UXbYqhq3G6A5R2W8WABfgfjhx3）账户密码登录，从音乐站点击登录 → 自动授权回跳 → 显示「已登录：aaa · 积分与订单已绑定账号」「资产归属：平台账号」；`/api/auth/me` 带 `x-adep-session` 200 `loggedIn:true loginEnabled:true`、`externalUserRef=adep_user_E964J1UXbYqhq3G6A5R2W8WABfgfjhx3`，刷新保持；测试结束时平台与音乐站保持普通账号登录态，原超级管理员会话已通过 UI 退出；补充新会话第二设备回跳实测：新 cookie jar 登录 aaa → authorize 302 code → 新访客 callback 换票成功，`/api/auth/me` 200、余额 10、已开具发票与 868 bytes PDF 下载均一致） |

| PAY-10 | 生产真实闭环验收与双仓推送（P0） | ① 核查并配置站点统一 AI 音乐生成服务（若缺真实供应商密钥需向用户索取，禁止伪造）；用测试访客线上跑通「成功生成扣 10 积分」与「失败生成自动退款」并核对流水；② 用管理员账号在 `adep.top/admin/invoices` 审核已有测试申请，走完「开始处理 → 上传电子发票 → 开具 → 音乐站用户侧私有下载」；③ 推送 music-reel 与 adep 本地提交并确认远端分支；④ 把支付/积分只读冒烟纳入日常巡检或可重复脚本 | 成功/失败扣费与退款流水在线上可复核且测试数据清理（测试发票保留审核记录并说明）；管理端开票后音乐站可下载同一文件；两仓库本地提交已 push；线上 `GET /api/points`、积分中心页面、`/admin/invoices` 正常；结果写入 `docs/points-payment.md`；缺密钥/管理员登录态时及时向用户说明阻塞 | PAY-02/05/06 / ✅ 2026-12-22 完成：`smoke:points` 37 项只读冒烟接入 patrol 且线上 37/37；双仓 push 完成；**真实 AI 音乐生成已跑通**：真实 API `100.64.0.2:43140` 配置，测试访客 `v_smoke_ai_real_20261222` 人工发放 10 分，预扣 10 分（余额 0）→ `songs v29`（`timeoutMs=120000`、下载超时 90s，`5662aa2`）约 20s 回存 266777 bytes 并 settle，歌曲 succeeded（失败退款由 `verify:points-music` 45 项覆盖）；**发票审核/开具/下载已跑通**：管理员已审核测试申请 `3a64228c-f65c-4d9c-9a94-9acdb1342c9b` 并开具，下载 502 经 `ca5e066` 修复（`invoices v9`）后返回 200/880 bytes PDF；**PAY-09 真实账号回跳验收通过**（超级管理员账号，游客 50 分归并保留、刷新保持）。普通非管理员真实账号（aaa）回跳验收同样通过；**真实付费账号闭环补验完成**：¥1 订单 `ORD-20261222-8942532b83` 入账 10 分，真实 AI《雨夜霓虹》失败后 `songs v38` 失败终态自愈补退 10 分（流水 `id_6a689fed4614457af151`，预扣单 `refunded`）；真实发票申请 `PIV-20261222-40334b4c96` 经管理端处理/上传 868 bytes 测试 PDF/开具 `20261222000000000002` 后状态 `issued`，用户侧私有下载 200/868 bytes，积分中心显示已开具与正确时间并可下载；跨设备新会话登录余额/发票一致；`verify:points`/`points-music`/`invoices`/`points-page` 全绿；现仅余 PAY-08 支付宝（外部额度） |

| PAY-11 | 每日资金对账与补单（P0） | 新增定时对账任务（平台定时触发器或等价机制）：比对平台项目支付订单与本地 `points_orders` / `points_ledger`，识别「平台已支付本地未入账 / 金额或状态不一致 / 本地已付平台未付 / 长期 pending / 已退款未冲正」；输出结构化对账报告与差异清单（持久化或管理端可见），差异触发 `[points-alert]` 告警；提供受保护的「单笔重查 / 幂等补入账」入口（复用 `syncOrderWithPlatform` / `creditPaidOrder`，不绕过金额与归属校验）；支持按日/按订单范围手动重跑 | mock 平台测试覆盖各类差异与补单幂等、重复跑不重复入账/告警；定时任务可重复执行且锁/去重明确；无差异时静默成功并留摘要；线上（可先用测试访客/沙盒或只读扫描）验证报告产出与告警容错；文档与 Runbook 更新 | PAY-01/07、PAY-10 部分依赖 / ✅ 2026-12-22 已上线：adep 平台订单列表接口 `76ff06bf`（生产镜像 `adep:incr-20261222-100029`）、音乐站生产迁移新建 5 表、`bun run deploy` 发布 `points-reconcile v2` 等 11 函数、GitHub Actions 每日对账 `points-reconcile.yml`（run `50954150955` success，`diffCount=1, stale_pending=1` 为唯一平台未支付测试单；历史 10 条测试 pending 已经 repair/recheck 清理 9 条）、终态一致误报修复 `96fc217`；`database/schema.sql`（5 表 + 索引）、`functions/_shared/reconcile.ts`、`functions/points-reconcile.ts`、`.github/workflows/points-reconcile.yml`、`scripts/verify/verify-reconcile.mjs`（84 项：鉴权/禁用/锁抢占与释放/无差异静默/9 类差异识别/终态一致不误报/分页拉全/告警去重窗口内外与脱敏/webhook 容错/credit 与 recheck 幂等/金额不一致拒绝/未付 409/退款冲正幂等/404/并发修复锁/范围北京日界与 31 天上限/只读结构/静态断言）；`verify:points`/`points-music`/`points-bills`/`invoices`/`points-risk`/`account`/`isolation` 无回归，`bun run build` 通过；线上首次对账暴露并修复「本地 closed + 平台 closed 误报 status_mismatch」，修复后复跑无告警（告警去重生效 `newDiffCount=0, alertedCount=0`）；限制：平台已付本地无单只告警不自动补建、金额不一致不自动修复；`POINTS_RECONCILE_SECRET` 仅在平台加密 env 与 GitHub secret |

### P4 建议执行顺序

1. PAY-09：先解决付费资产归属（账号绑定 + 合并规则）。
2. PAY-10 前半：确认站点 AI 服务配置并完成真实扣费/退款、发票审核下载验收；缺外部条件时立即向用户说明并继续可做部分。
3. PAY-11：每日对账与补单，随后 PAY-10 收尾 push 与巡检接入。
4. P4 完成后再排 P1：消费场景扩容、积分中心独立页、运营后台。


## P5 —— 积分商业化体验与运营（2026-12-22 规划，PAY-12~PAY-14）

> 来源：P4 资金闭环上线后的下一步规划。目标：让积分「有处可花、好花、好运营」，同时不破坏免费基础体验。PAY-10 外部阻塞项已于 2026-12-22 全部解除（真实 AI 扣费链路、管理员发票审核/下载、超级管理员账号回跳均验收通过），仅 PAY-08 支付宝商户额度仍为外部阻塞，不阻塞本阶段；PAY-09 超级管理员与普通非管理员真实账号回跳均已端到端验收。

| ID | 事项 | 目标与范围 | 验收标准 | 依赖 / 状态 |
| --- | --- | --- | --- | --- |
| PAY-12 | 消费场景扩容与充值转化引导（P1） | 在保留现有免费基础导出/功能不变的前提下，新增至少一个自包含、可实际扣积分的付费消费档位（优先评估「高码率/高清导出」或等价低风险能力，避免依赖外部 AI 供应商）；统一走预扣→成功结算→失败退款与幂等业务键；定价集中可配置（env 覆盖）；购买弹窗展示「积分能做什么、各档位消耗、当前积分预计可用次数」，余额不足时引导充值 | 免费路径无回归；新增付费档位线上可成功扣积分、失败/取消自动退回、重复提交不重复扣费、余额不足 402 拦截且不产出成品；价格与预计次数显示正确；`verify:*` 回归、build、生产迁移/部署与线上冒烟通过；文档同步 | PAY-01/02 / ✅ 2026-12-22（高清导出付费档 6 积分/次，`EXPORT_HD_POINTS_COST` 可覆盖；`verify:export-pay` 38 项全绿：定价/402/预扣/结算/退款/幂等/跨访客 404/免费档/超时自动退款；线上 `GET /api/points` 下发 `pricing.exportHdCost=6`，标准导出仍免费；见 `docs/points-payment.md` PAY-12 节） |
| PAY-13 | 积分中心独立页面与发票闭环体验（P1） | 新增独立路由 `#/points`（保留顶栏积分入口跳转/兼容现有浮层入口），页面承载购买、充值记录、积分明细、发票、兑换码等页签，支持 URL 深链（如 `#/points?tab=orders&order=...`、`?tab=invoices`）与移动端布局；订单/发票入口可直达对应页签；发票申请提交后可刷新/轮询状态，已开具文件可下载，状态变化有清晰站内提示；账号登录状态与积分资产归属提示展示在页面内 | 直接访问深链能打开对应页签；刷新页面状态保持；移动端无横向溢出且关键操作可点；发票状态刷新/下载与当前接口一致；免费功能与既有浮层入口无回归；`verify:ux`/积分套件/build/线上验收通过；文档同步 | PAY-03/05/09 / ✅ 2026-12-22（独立路由 `#/points` 承载 5 页签：购买/充值记录/积分明细/发票/兑换码；支持 `?tab=&order=&invoice=` 深链与刷新保持；顶栏积分入口跳独立页，旧浮层入口保留；账号登录态与游客/账号资产归属页内展示；发票申请手动刷新 + pending/issuing 10s 自动轮询、状态变化 notice+toast、已开具下载；`verify:points-page` 31 项全绿；见 `docs/points-payment.md` PAY-13 节） |
| PAY-14 | 运营后台：兑换码/活动发放与积分看板（P1） | 将兑换码从静态 env 升级为数据库/管理端可管理的活动配置（创建批次、面额、次数上限、有效期、停用、批量导出码、使用记录、审计），保留 env 方式兼容开关；支持按账号/访客人工发放积分（补偿/活动，写 `grant` 流水与审计、幂等业务键）；新增项目积分运营看板：充值金额/已支付订单数、付费账号数、客单价、积分发放/消费/退款/过期、待支付与对账最近结果；管理入口受管理员鉴权（平台 super_admin 或受保护 ops 接口） | 非管理员不可访问运营接口/页面；兑换码创建/停用/耗尽/过期/同访客幂等测试通过；人工发放不重复、不产生负余额、有审计记录；看板数据与积分/订单表对账一致；旧 env 兑换码兼容；平台与音乐站部署及线上验收通过；文档同步 | PAY-07/09/11 / ✅ 2026-12-22（`functions/points-ops.ts` + `_shared/ops.ts` + `_shared/voucher.ts`：常量时间 `x-ops-secret` 鉴权（fallback `POINTS_RECONCILE_SECRET`/`POINTS_ADMIN_SECRET`）、兑换码后台哈希存储（`MR-XXXX-XXXX-XXXX`，明文仅创建时返回一次）、启用/禁用/核销幂等/次数/过期、人工发放按 requestId 全局幂等并写审计、看板（账户/余额/发放/扣减/退款/净增/付费账号/客单价/待支付/过期/兑换码/最近对账/日趋势）+ 单归属查询；前端 `#/ops` `OpsPage.vue` 门禁（密钥仅 sessionStorage）与看板/生成/停用/发放/审计；`verify:points-ops` 77 项全绿并接入 `verify:all`；线上 23/23 API + 26/26 浏览器验收；见 `docs/points-payment.md` PAY-14 节） |

### P5 建议执行顺序

1. PAY-12：新增一个真正能消耗积分的自包含档位，并补购买页转化说明。
2. PAY-13：把积分中心升级为可深链的独立页面，补发票状态与移动端体验。
3. PAY-14：后台化兑换码/发放与运营看板，替代静态 env 配置。
4. 每项完成后更新 `https://music-reel.adep.top/`（涉及平台侧则同时更新 `https://adep.top/`）并提交/推送。

## P6 —— 多球引擎与分球策略（2026-12-28 拍板，M1~M5）

> 来源：`docs/design-multi-balls.md` v3（已拍板）。默认走"按声部分球"，A 档按数量保留可切换。

| ID | 事项 | 目标与范围 | 验收标准 | 依赖 / 状态 |
| --- | --- | --- | --- | --- |
| MB-1 | 多球骨架（M1） | `level.js` 单状态机拆 N 状态机、道具带 `ball` 属主、`lv.balls[]`、链 0 独占轨道；`mdPlan` 轮转分链（A 档） | `verify:multi-balls` 248/248；`verify:drop-hits` 23/23 不回归 | P2-78 / ✅（v3.126） |
| MB-2 | 声部分球（M2） | `analyzeBands`（STFT 4 带 / zΔ 归属 / 2s 窗口活跃声部 / 7 音滑动众数 / 旋律球判定）+ B 档 plan + `songs.bands_json` 缓存 | `verify:bands` 29/29；hx 236 起音实测 199ms / 3 活跃声部 / 旋律=和声 / 换手 45%→12% | MB-1 / ✅（v3.126） |
| MB-3 | 渲染与相机（M3） | 多 ball group、球径球色按 band、包络相机（旋律球推镜加倍）、球灯跟最近碰撞 | 浏览器真链路多球可见 + `__dropTiming.perBall` 观测；390×844 双帧留 M5 | MB-1 / ✅（v3.126） |
| MB-4 | 交互与缓存（M4） | 分球方式（按声部/按数量）+ 球数步进 + 声部说明行 + 指纹加 `split/balls/off` + `__dropTiming` 观测 + 文档四件套回写 | 切策略/改球数/禁用声部真重建且 `hits` 守恒；指纹隔离；`LEVEL_VERSION` 3 / `md-v18` | MB-2 / ✅（v3.126） |
| MB-5 | 真机与导出（M5） | 250 关快照基线重建、导出/报告/分享回归、手机帧率与听感、巡检、`bands_json` 线上迁移 | 250 关快照按新语义重建（hits/secs 0 差异，仅 stickers/decals 坐标漂移）；线上 `bands_json` 已迁移；functions 发 `2e80365`；前端发 `7260b10`（fullgate 49 步全绿，md-v18 / level 3），`verify:prod-markers` 全绿；真机帧率听感待用户手机实测 | MB-4 / ✅（v3.127） |

## P7 —— 体验扩展与下一阶段路线（2026-12-31 建议，待拍板）

> 详情、条目 ID、验收方向和分阶段执行顺序见 [`roadmap-enhancements.md`](roadmap-enhancements.md)。本表只保留索引，不复制完整范围。

| 优先级 | 主题 | 候选条目 | 状态 |
| --- | --- | --- | --- |
| P0 | 合奏稳定性收口 | 动态合奏真机帧率、独立听评、实际像素遮挡、生产上传与缓存复验 | ☐ 待做 |
| P1 | 高价值快速改进 | 智能封面（E-16）、作品版本管理（E-17）、成片质量双层检测（E-19） | ☐ 待拍板 |
| P2 | 创作门槛 | 精彩片段（E-14）、一曲三方案（E-15）、导出前预估（E-20） | ☐ 待拍板 |
| P3 | 视觉表达 | 智能电影运镜（E-01）、乐器机关（E-02）、弹珠材质（E-03） | ☐ 待拍板 |
| P4 | 专业音乐 | 音乐结构识别（E-10）、MIDI 导入（E-11）、诊断时间线（E-12） | ☐ 待拍板 |
| P5 | 传播扩展 | 一键做同款（E-23）、模板收藏（E-24）、创作者主页（E-26） | ☐ 待拍板 |
| P6 | 平台化 | 场景世界（E-04）、云端渲染（E-22）、模板市场（E-30） | ☐ 待拍板 |

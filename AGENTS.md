# music-reel — AI 协作者指南

## 1. 项目速览

- 音乐情绪卡片 MV 生成器：Vue 3 + Vite 前端（`web/src/`），ADEP 云函数（`functions/`，前缀 `/api`），`adep.config.ts`、`vite.config.js`。
- 视觉模板：`engine.js` 的 2D 合成 + `marbleGlass.js` 的 Three.js 玻璃渲染；`marbleFrost`（弹珠落片 · 霜玻风铃）是当前主力模板，核心文件：
  - `web/src/render/marbleRun.js`：`analyzeRhythm` 节拍分析、`buildRunNodes` 逐字布局、`attachRunRails` 固定轨道支架
  - `web/src/render/marblePhysics.js`：planck.js 物理、命中事件、弹簧击退回弹、轨道与尾迹采样
  - `web/src/render/marbleFx.js`：确定性火花特效（v3.18 起已移除 TTS 单字念白，成片仅原声 + 瓷片叮当）
  - `web/src/render/engine.js`：渲染（WebGL 与 2D 回退）、`_drawFrostChars` 旁字、轨道/烟雾/火花绘制
  - `web/src/render/exporter.js`：离线音轨混音 + WebM 导出；`web/src/pages/Editor.vue`：预览、守卫与导出入口
- 文档唯一真相源：`docs/requirements-marbleFrost.md`（需求基线 + 实现地图 + 实测）、`docs/plan-marbleFrost.md`（路线图与行动计划）、`README.md`（使用与实现说明）。

## 2. 强制规则：需求变更必须同步回写文档

**以后所有需求更改或新增，除了落地代码，必须同时回写同步到项目相关文档**，不允许只改代码不更新文档。具体地：

1. 代码与测试落地后，同步更新 `docs/requirements-marbleFrost.md`（版本号递增、变更摘要、硬约束/视觉项、代码地图、实测、风险、变更时间线）；
2. 同步更新 `docs/plan-marbleFrost.md`（对应 P0/P1/P2 条目完成状态、实现要点、验收结果、取舍与限制）；
3. 同步更新 `README.md` 中受影响的模板说明/渲染层说明/验证命令；
4. 若改动了用户可见设置或提示，同步更新 `web/src/pages/Editor.vue` 中的提示文案；
5. 提交信息中说明本次需求变更与文档回写范围，`output/` 目录不入库。

## 3. 硬约束（不得破坏）

**完整约束见 `docs/AGENTS-constraints.md`**（原 §3 全量迁移，避免超 Orca 项目指令预算 32KB）。摘要：

- **渲染**：全部代码渲染（Canvas/Three.js/WebAudio/命令行合成），严禁文生视频模型。
- **marbleFrost 核心**：一字一片、片片必被撞、不静默丢字；弹珠 240Hz 子步穿透单步 ≤2px；默认 demo 36/36 命中、时序 ≤40ms。
- **3D 纸墙对位**：分段按 `startSec` 时间锚点（`ANCHOR_TOL=4s`）；人声起音表随歌入库，改 `analyzeVocal` 必须递增 `ONSET_VERSION`；全局相位只走渲染时刻换算；`estimateGlobalOffset` 用未吸附时间轴估；`snapUnits` 限 ±80ms。
- **默认方案 = 3D 纸墙**：产品默认 `#/drop/:id`；`/editor/:id` redirect 到 `/drop/:id`；一键生成不自动导出（只建草稿跳纸墙，用户确认后才导出）。
- **成片自检报告**：导出成功必生成 md+json 报告（帧数/体积取实际值，判据分级，无 NaN/undefined）。
- **建台**：先算后建（预算 camShift 再建唯一舞台）；停止判据不依赖墙钟（tries + staleStop + violations===0）；引擎预热 `prefetchDropEngine()`；静态缓存头保留 `/assets/*` immutable。
- **首屏按需分包**：只有 Home 静态 import，Composer/Editor/Gallery/Drop 动态 import；three 只在旧编排台与引擎 iframe。
- **模板只换视觉不改拍点**：`DROP_STYLES` 只覆盖 theme/wall/light/fx 等，禁止改拍点/碰撞/分词；auto 保持旧歌词驱动。
- **碰撞点只落真实拍点**：零插值（不补空档）；一个音节一次碰撞不抽稀（`DROP_BEAT_MIN_GAP` ≤ analyzeRhythm 最小间隔，`plan.minGap` 同值）；轨道只在真空档；改 `analyzeRhythm` 递增 `RHYTHM_VERSION`。
- **关卡版数预算**：tries 按拍数（≤120 拍 24 版 / 120–240 拍 8 版 / >240 拍 6 版）；布局跨会话缓存键含作品 id+句数+段数+拍数+配置哈希；改 `public/marble-drop/*` 递增 `public/sw.js` 的 `CACHE_VERSION`。
- **布局结论服务端化**：`drop_layouts` 表；键单一真相源 `layoutCacheKey`/`fpIdent`；归属隔离（owner 取自 identity，跨访客未命中）；PUT 不得抢他人行（409 OWNED_BY_OTHER）；读 ≤1200ms 写 ≤2500ms 静默回落。
- **建台优化不降质**：250 关快照逐字段一致、violations 不升、buildMs 不退步；`?profile=1` 诊断默认关。
- **进度真值**：版次只来自引擎 `onProgress`；N 取 `plan.tries`；禁假 ETA；主线程不让出 >1.5s（rAF 对齐 + 超时兜底）；失败路径可恢复（重试/纯音乐/诊断折叠）。
- **导出可感知可恢复**：进度取真值回调；签发/登记带 30s 硬超时；取消不注册成片、退预扣；失败分五类；两条 catch 同步 exportObs.phase；在途路由拦截。
- **作品分享闭环**：`GET /api/share/<code>` 服务端渲染 HTML；三态（active 200/revoked 410/404）；媒体取当前作品行；URL 经 `resolvePublicUrl`；封面带 `?v=<updated_at>` 击穿；OG 真值可 curl 验；二维码本地生成。
- **积分预扣**：非取消失败面板显真实暂扣 + 退款按钮；退款 keepalive + 自定义 header；TTL 30min 清扫；残留只读盘点（count>200 或 bytes>200MB 记 warn）。
- **运营入口**：`canOps` 只由服务端 env `OPS_ACCOUNT_REFS` 判定；页脚运营入口 `v-if="canOps"`；`#/ops` 保留直达。
- **建台观测**：`__dropTiming.stage` 六段；巡检同会话 ≥3 次中位对基线；单跑 buildMs 阈值降为 90s 卡死守卫。
- **带宽受限不判代码失败**：导航不用 networkidle 主门槛；`gotoReady` 走 domcontentloaded + 显式选择器；受限标 `envLimited` 0 退出不记 PASS。
- **GitHub Actions 巡检**：手解压 bun 软链 bunx；apt 含 ffmpeg；路由回顶 `resetScrollTopInstant()`；移动端 AI 入口只图标。
- **等待谓词**：路由切换 + 数据就绪 + 元素就绪三条件；禁空态/加载态当正向门槛；选择器路由唯一；反证接口延迟 3s。
- **超域可读**：被拦输入给中文归因 + 可执行建议 + 动作入口；技术码只进折叠诊断。
- **静态站卫生**：`site/` 只放发布产物；源码/配置/密钥一律不进；发布后 `verify:static-hygiene`。
- **存储治理只读盘点**：`report:storage` 四张表；候选三条件（不在闭包 + 超 7 天 + 指纹名）；禁新增删除接口。
- **手写体三片**：热片无 unicode-range 永远下载；三片互斥并集 = TTF 全部展示字形；改完 `font:check` + 递增 CACHE_VERSION。
- **节拍缓存（R8）**：改 `analyzeRhythm` 递增 `RHYTHM_VERSION`；上传 rhythm 经 `sanitizeRhythm` 校验；缓存优先零下载由 verify 断言守护。
- **导出遮罩离屏**：成片逐帧离屏 canvas；`.export-mask` 遮罩真值进度；导出中控件禁用；`exporting` 不回落。


## 4. 必跑验证

```bash
bun run patrol:prod                        # 线上巡检（全量，约 4–5 分钟）：线上 prod 跑 functional 35 项 + capture 20 图 + prod-e2e --case=export；任一步失败/errors 非空/非 direct-single 即非零退出；报告写 output/patrol/<时间戳>/（不入库）；走查自动清理 prod 访客数据
bun run patrol:prod:quick                  # 线上快速巡检：functional + capture + prod-e2e 建台观测判定（stage 子段中位对基线出「正常/退化/环境」行，落 patrol-summary；本地约 3 分钟；GitHub Actions .github/workflows/patrol.yml 每日 09:17 北京时间跑此档，CI 实测 10–11 分钟，失败且配置 FEISHU_WEBHOOK secret 时推飞书，run 50785268968 首绿）
bun run verify:all -- --no-browser          # 一键：AI 配置 + isolation + ux + no-tts + auto + marble + 真实歌曲节拍 + 构建（不带 --no-browser 且 dev server 在线时追加 render/export/export2）
bun run verify:drop                        # 3D 纸墙版（#/drop/:id）端到端 25 项（含导出后自检报告帧数/体积/无 NaN 断言 + 进度序列/单调不减/N==dropTries 真值/无脏文本断言）：需 dev server，含导出帧数与「非静帧」守卫
bun run verify:export-unsupported          # P2-62 导出能力全不可用态负向断言：stub isTypeSupported→false 降级面板可读/按钮禁用/无脏文本，撤 stub 正常态恢复（需 dev server）
bun run verify:align                       # 3D 纸墙对位纯函数单测（75 项，不联网）：LRC/SRT/VTT 解析 / lrclib 检索（注入 mock）/ 合成起音误差 ≤25ms / 逐字吸附与置信度 / 相位估计 / 关卡 offset·lineShifts·分段覆盖（时间锚点）/ 起音缓存载荷校验 / 成片自检报告判定与文件名
bun run verify:drop:calib                   # 3D 纸墙校准台端到端（32 项，需 dev server）：相位不重建且同帧等价 / 吸附统计 / 拖句 / 分段 auto:false 且段落重切不串段 / 一键自动对位 + A/B / 安全区 / 预检 / 氛围底 / 歌词导入 / 刷新后配置仍在且起音命中缓存（不下载音频）
bun run verify:marble                      # 布局/物理/时序/F 架/轨道/特效/旁字/多频段节拍 硬门槛
bun run verify:determinism                  # 建台确定性离线探针：假时钟/锁版复现/旧 deadlineMs 忽略，52/312 拍逐字段一致；串进 verify:all 非浏览器段
bun run marble:snapshot                     # 250 关离线排布一致性快照（无浏览器 ~172–296s，停止判据不依赖墙钟；H17：必须复算对基线，不能只用零 diff 佐证；--production-budget 观测真实预算；--write 覆盖基线；串进 verify:all 非浏览器段，基线 output/bench/snapshot-baseline.json 在 output/ 下不入库——缺失时 verify:all 自动跳过（CI 即如此，不再 6 分钟必红），本地有基线照旧强制跑，--with-snapshot 可强制）
bun run verify:auto                        # 无歌词自动氛围歌词（38 项：校验通过 + buildRunNodes 完整排片 + 确定性）
bun run verify:fast-song-guard             # 快歌长句拦截可读提示 + 一键拆句（不联网：可读提示含数字与入口 / 技术码不进主文案 / 拆句守恒与口径一致 / 拆后一字一片必撞 ≤40ms）
bun scripts/research/fast-song-gate.mjs     # 快段长句门限（MARBLE_LIMITS.fastMinGapMs=800）下探评估（离线）：10/11/12 字 × 700–800ms 每格 5 组扫参 + 只读 .adep/data/project.sqlite 病例统计；当前结论维持 ≥0.8s（报告 docs/research/fast-song-domain.md P2-44 节）
bun run verify:auto:e2e                    # 一键生成 MV 端到端 21 项（需 dev server：loading 遮罩 → 纯音乐默认保留球/拨片 → 自动导出；再开自动歌词拨片就位）
bun run scripts/verify/drop-resilience.mjs # P2-53 建台可恢复三反证（需 dev server）：①模拟失败后重试救回（hits>0）②阻断 level.js 非白屏可读面板 ③390×844 窄屏无横向溢出；证据落 output/p253/（不入库）
bun run verify:ai                        # AI 音乐前端配置 + 云函数解析单测（字段元数据/校验/env 优先级/密钥隔离/生成链路，不联网）
bun run verify:mp3-duration               # P2-66 MP3/WAV 帧解析 + 魔数 + 时长门槛纯函数（不联网）
bun run verify:ai-music-flow               # P2-66 AI 音乐生成链路离线门禁：成功/失败 stub 真链路 + 实测落库 + 预扣退回 + 30s 同源断言（不联网）
bun run verify:ai-music-e2e                # P2-66 AI 音乐浏览器闭环门禁（需 dev server）：配置→生成→实测时长→纸墙→导出→分享 + HTML 失败 + 402 面板断言；实测约 26s
bun run verify:no-tts                      # 无 TTS 单字念白回归（14 项，不联网）
bun run release                           # 统一发布入口：干净工作树 + 发布锁 + 隔离 worktree 构建 + 前置完整 verify:all 门禁（fullgate：独立 dev server 跑含浏览器段的 verify:all，失败中止不上传）+ 线上身份复核 + 账本/身份表；默认前端，--only functions 发函数，--dry-run 只构建预检不上传，--skip-full-gate 跳过门禁（留痕不静默），--simulate-gate-fail 反证门禁失败；本机 fake-ip 环境自动兜底 DNS（探测到 198.18.0.0/15 解析才注入仓库内 `scripts/release/dns-patch.cjs`，公网解析正常不动；开关 `RELEASE_DNS_PATCH=0` 关闭、`=1` 强制，目标 IP/域名集 env 覆盖，账本/meta 记 `dnsPatch`）
bun run verify:dns-patch                  # 运维11 release fake-ip DNS 兜底离线门禁（47 项，不联网：fake-ip 边界/决策矩阵/env 解析/NODE_OPTIONS 幂等注入/node 子进程补丁语义/反证）
bun run verify:prod-markers                # 只读线上身份校验：8 条标记 + 版本 + 缓存头；标记缺失/版本/缓存头不符 exit 1，环境不可达记 unknown exit 0
bun run patrol:lite                        # 弱网最小判活（只读、无浏览器、预算 50,000B）：以 release-manifest.json 为准，chunk HEAD 探活 + 版本 + 8 标记 + 缓存头；任一不可达/缺清单/清单陈旧/版本不符/标记缺失即 exit 1
bun run dev:worktree [--branch=<名>|--detached] [--port=5174]  # 仓库外隔离 worktree + node_modules 软链 + dev server；端口已有实例拒绝并打印占用者
bun run verify:stickers                    # 贴纸按需解码回归（竞态/一级收敛/A-B 像素/导出前全解，需 dev server）
bun run verify:wait-predicates             # 等待谓词跨页残留陷阱回归（H21：legacy→gallery + 列表接口延迟 3s，旧反例 <300ms 命中 cards=0、新判据条数一致、0 条可读红；④音乐台点作品库真跳转，需 dev server）
bun run report:storage                     # P2-69 存储治理只读盘点（0 删除）：默认真跑现拉 `adep storage ls --json` 全量（无分页）→ 线上 index.html 递归引用闭包 → 四张表；候选=不在闭包+超 7 天+指纹名，`site/marble-drop/**` 整前缀保留、`videos/songs/shares/uploads` 命中 exit 2；拉不到重试 3 次后 exit 1 不静默用旧快照，`--from-file` 离线重放、`--self-test` 自检
bun run verify:gallery                     # P2-67 作品库全生命周期（需 dev server）：空态/多条/搜索/占位/updated_at 排序 + 删除闭环四项（列表移除双验、分享 404、布局/分享行清空、存储列举 0 命中）+ 确认文案不可恢复 + 500/中断错误态重试 + ≥30 条规模；本地 sim 造数，不造生产
bun run verify:share                       # P2-59 作品分享闭环：三态页面/归属隔离/OG 口径/无泄漏（离线 mock DB，不联网）
bun run verify:ai-ui                      # AI 配置弹窗 + 示例作品全流程浏览器回归（手动门禁，不纳入 verify:all 浏览器段：需静态站 bun run build && bun run serve，与 dev 5173 两套服务模型、双份 sim 库/配额；离线口径由 verify:ai 覆盖。含字段徽标/申请链接/帮助悬浮/持久化/测试连接/生成→编排台/移动端不溢出）
bun run stickers:check                     # 贴纸整包逐块字节比对（20 主题）
bun run font:check                        # 手写体三片并集/互斥/字形/逐字宽度一致性
bun run verify:rhythm                      # 真实歌曲节拍回归（需 ffmpeg；samples/rhythm/ 放真实音频）
bun run verify:render                      # 需先 bun run dev（127.0.0.1:5173）；WebGL + 2D 回退 + night 抽帧
bun run verify:export                      # 端到端导出 WebM（需 dev server，≤45s）
bun run verify:export2                     # 同页连续导出回归：WebM→MP4 无终帧副本穿插 / PTS 不回退（需 dev server + ffmpeg）
bun run verify:long -- --export=0          # 180s / 150 字长曲验收
bunx --bun vite build                      # 生产构建
```

- 提交前只 `git add` 代码、脚本、测试与文档，**不要 add `output/`**（验证截图/巡检报告目录，未跟踪）。
- **本地红先排环境，再怀疑代码（v3.49 踩实）**：①`.adep/sim/storage` 有 1GB 项目配额，跑多了会 `STORAGE_QUOTA_EXCEEDED` 让成片/歌曲上传 500，`find .adep/sim/storage/local -name '*.res.part*' -delete` + 删旧产物即可；②`verify:drop` 的「成片已保存到作品库（resultUrl）」偶发假红是 3MB×3 并发分片随机丢一片（改前提交同样复现，与代码无关），重跑即可；③dev server 跑久了函数路由会陈旧（`songs/onsets`、`videos/:id/upload-url` 无端 404），复核前先重启并确保**只有一个** dev server 实例。
- 本地 dev server 默认 `bun run dev`（`http://127.0.0.1:5173/`）；改动 `vite.config.js` 后需重启生效。
- 发版物料刷新：`bun scripts/review/refresh-assets.mjs --base=https://music-reel.adep.top`（重截 `docs/screenshots/` 6 张 1440×900、重录 `preview.webp`、重制 `docs/social-preview.png`，结束清理走查访客数据）；线上巡检脚本与清理工具在 `scripts/review/{patrol,cleanup,functional,capture,prod-e2e,drop-build-observe,drop-build-ab,fast-song-measure}.mjs` + 基线 `drop-build-baseline.json`；`fast-song-measure.mjs` 是快歌时序离线度量（先量后改，复用 verify-marble 同一份 `runCase` + 240Hz 子步），仅在数据证明支持域内 >40ms/丢字/静默破片时才动排片/节拍映射层；承诺支持域：快段长句（≥10 字）≥800ms、短句（6–9 字）≥450ms，子 380ms 节拍两两合并到 ~0.45–0.5s 一拍，更低由校验/容量守卫拦截，不承诺时序，发版说明在 `CHANGELOG.md` + `docs/releases/`，版本号见 `package.json`。
- **节拍缓存（R8）**：改动 `analyzeRhythm` 算法/参数时必须同步递增 `RHYTHM_VERSION`（`web/src/render/marbleRun.js` 与 `functions/_shared/rhythm.ts`），否则编辑器会命中旧缓存；上传链路（直传/分片/multipart/`POST /api/songs`）的 `rhythm` 字段统一经 `sanitizeRhythm` 校验（≤32KB、≤10000 拍、版本匹配，非法静默 null）；编辑器缓存优先零下载（`rhythmSource=cache`、`audioByteFetches=0`）由 `verify:ux` §8 / `verify:isolation` §10 / `prod-e2e` R8 断言守护；线上大文件节拍缓存回归：`bun scripts/review/prod-e2e.mjs --case=big --file=output/review-r7/long-180s-24bit.wav --expectBeats=312 --cleanup --out=docs/reviews/round-8/shots --tag=<tag>`（断言 `rhythmSource=cache`、导出前后整段音频字节请求 0、`mountToRhythmResolvedMs<=2000`）；`wav-repack-e2e.mjs` 支持 `--cleanup`（prod 默认清理）。 历史示例歌/内置示例曲节拍缓存：内置示例曲 `web/src/demo.js` 的 `DEMO_RHYTHM` 随 `POST /api/songs` 入库；如需回填 `rhythm_json IS NULL` 的站内示例歌运行 `bun scripts/maintenance/backfill-legacy-rhythm.mjs --local|--prod|--both`（仅补 NULL，不覆盖已有缓存）。
- **导出/一键生成遮罩与离屏渲染（v3.113 / P2-77）**：成片逐帧必须画离屏 canvas（`document.createElement('canvas')`，尺寸 `EXPORT.w/h`），不得再往可见预览 canvas 刷帧；导出/生成中必须有 `.export-mask[data-testid=export-mask]` 遮罩（阶段标题 + 环形/条形真值进度 + 已用秒数 + `[data-testid=cancel-export-overlay]` 取消），无真值阶段走 indeterminate，禁止造百分比/假推进；导出中播放 `[data-testid=play-btn]`、seek、侧栏 `.drop-side.locked` 必须禁用；预检→预扣→runExport 全程 `exporting` 不得回落；`verify:drop` 常驻断言遮罩可见、控件禁用、可见预览 canvas 像素签名不快速变化与遮罩内取消反证。

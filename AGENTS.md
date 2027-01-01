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

**完整命令清单见 `docs/AGENTS-verify.md`**（原 §4 全量迁移）。高频核心：

```bash
bun run verify:all -- --no-browser   # 一键门禁（AI 配置 + isolation + ux + no-tts + auto + marble + 节拍 + 构建）
bun run verify:drop                  # 3D 纸墙端到端 25 项（需 dev server，含导出自检报告断言）
bun run patrol:prod                  # 线上巡检（全量 4–5 分钟，functional + capture + prod-e2e）
bun run patrol:prod:quick            # 线上快速巡检（本地约 3 分钟，CI 每日跑此档）
bun run release                      # 统一发布入口（干净树 + 门禁 + 构建 + 上传，--only functions 发函数）
bunx --bun vite build                # 生产构建
```

**本地红先排环境再怀疑代码（v3.49 踩实）**：①`.adep/sim/storage` 配额满会 500，`find .adep/sim/storage/local -name '*.res.part*' -delete` + 删旧产物；②`verify:drop`「成片已保存」偶发假红是分片随机丢一片，重跑即可；③dev server 跑久了函数路由陈旧，复核前先重启且**只有一个** dev server。

- 提交前只 `git add` 代码、脚本、测试与文档，**不要 add `output/`**（验证截图/巡检报告目录，未跟踪）。

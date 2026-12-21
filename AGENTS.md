# music-reel — AI 协作者指南

## 1. 项目速览

- 音乐情绪卡片 MV 生成器：Vue 3 + Vite 前端（`web/src/`），ADEP 云函数（`functions/`，前缀 `/api`），`adep.config.ts`、`vite.config.js`。
- 视觉模板：`engine.js` 的 2D 合成 + `marbleGlass.js` 的 Three.js 玻璃渲染；`marbleFrost`（弹珠落片 · 霜玻风铃）是当前主力模板，核心文件：
  - `web/src/render/marbleRun.js`：`analyzeRhythm` 节拍分析、`buildRunNodes` 逐字布局、`attachRunRails` 固定轨道支架
  - `web/src/render/marblePhysics.js`：planck.js 物理、命中事件、弹簧击退回弹、轨道与尾迹采样
  - `web/src/render/marbleFx.js`：确定性火花特效；`web/src/render/voice.js` + `functions/tts.ts`：单字念白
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

- **全部代码渲染**：Canvas / Three.js / WebAudio / 命令行合成，严禁调用文生视频模型生成视频。
- `marbleFrost`：一字一片、片片必被撞、不静默丢字；排不下由编辑器容量守卫拦截预览与导出；弹珠 240Hz 子步穿透单步 ≤2px 且 >2px 帧数为 0；默认 demo 36 字 36/36 命中、时序 ≤40ms。
- 弹簧击退回弹只作用于渲染姿态（`state().paddles[].recoil`），不改变物理 OBB / 弹道 / 时序；固定轨道支架为零位移静态 OBB。
- 单字念白是叠加音层，不替代瓷片叮当声；发音不可用时静默降级，不阻断预览/导出。`config.voice = { enabled, gain, overrides }` 控制念白开关/音量/多音字纠正（`原字=同音字`），预览与导出离线混音共用 `normalizeVoicePrefs`。
- 导出默认 WebM；MP4 仅在浏览器 `MediaRecorder.isTypeSupported` 支持 H.264/AAC 时可选（不支持置灰）。
- 凭据类参数通过环境变量或 `~/.config` 引用，不写入代码、提示词或文档。
- **AI 配置必须前端可配**：项目涉及 AI 配置（如 `MUSIC_*`）时，必须支持用户在前端弹窗里配置（存本机浏览器、随请求转发，不落库），每个字段旁带「如何申请 / 获取」跳转链接与 `?` 帮助按钮（悬浮/点按显示教程），字段标题标明对应环境变量名；用户自带 API 地址时绝不混用站点 env 密钥（`functions/_shared/aiConfig.ts` + `web/src/aiConfig.js` + `web/src/components/AiConfigDialog.vue`）。

## 4. 必跑验证

```bash
bun run patrol:prod                        # 线上巡检（全量，约 4–5 分钟）：线上 prod 跑 functional 35 项 + capture 20 图 + prod-e2e --case=export；任一步失败/errors 非空/非 direct-single 即非零退出；报告写 output/patrol/<时间戳>/（不入库）；走查自动清理 prod 访客数据
bun run patrol:prod:quick                  # 线上快速巡检（本地约 3 分钟；GitHub Actions .github/workflows/patrol.yml 每日 09:17 北京时间跑此档，CI 实测 10–11 分钟，失败且配置 FEISHU_WEBHOOK secret 时推飞书，run 50785268968 首绿）
bun run verify:all -- --no-browser          # 一键：AI 配置 + tts 缓存 + 念白偏好 + marble + 真实歌曲节拍 + 构建（不带 --no-browser 且 dev server 在线时追加 render/export）
bun run verify:marble                      # 布局/物理/时序/F 架/轨道/特效/念白/多频段节拍 硬门槛
bun run verify:auto                        # 无歌词自动氛围歌词（38 项：校验通过 + buildRunNodes 完整排片 + 确定性）
bun run verify:auto:e2e                    # 一键生成 MV 端到端（需 dev server：无歌词上传 → 一键生成 → 自动歌词/拨片/自动导出）
bun run verify:ai                        # AI 音乐前端配置 + 云函数解析单测（字段元数据/校验/env 优先级/密钥隔离/生成链路，不联网）
bun run verify:tts / verify:voice          # 云函数 KV 缓存单测 / 多音字纠正与念白偏好单测（不联网）
bun run verify:rhythm                      # 真实歌曲节拍回归（需 ffmpeg；samples/rhythm/ 放真实音频）
bun run verify:render                      # 需先 bun run dev（127.0.0.1:5173）；WebGL + 2D 回退 + night 抽帧
bun run verify:export                      # 端到端导出 WebM（需 dev server，≤45s）
bun run verify:export2                     # 同页连续导出回归：WebM→MP4 无终帧副本穿插 / PTS 不回退（需 dev server + ffmpeg）
bun run verify:long -- --export=0          # 180s / 150 字长曲验收
bunx --bun vite build                      # 生产构建
```

- 提交前只 `git add` 代码、脚本、测试与文档，**不要 add `output/`**（验证截图/巡检报告目录，未跟踪）。
- 本地 dev server 默认 `bun run dev`（`http://127.0.0.1:5173/`）；改动 `vite.config.js` 后需重启生效。
- 发版物料刷新：`bun scripts/review/refresh-assets.mjs --base=https://music-reel.adep.top`（重截 `docs/screenshots/` 6 张 1440×900、重录 `preview.webp`、重制 `docs/social-preview.png`，结束清理走查访客数据）；线上巡检脚本与清理工具在 `scripts/review/{patrol,cleanup,functional,capture,prod-e2e}.mjs`，发版说明在 `CHANGELOG.md` + `docs/releases/`，版本号见 `package.json`。
- **节拍缓存（R8）**：改动 `analyzeRhythm` 算法/参数时必须同步递增 `RHYTHM_VERSION`（`web/src/render/marbleRun.js` 与 `functions/_shared/rhythm.ts`），否则编辑器会命中旧缓存；上传链路（直传/分片/multipart/`POST /api/songs`）的 `rhythm` 字段统一经 `sanitizeRhythm` 校验（≤32KB、≤10000 拍、版本匹配，非法静默 null）；编辑器缓存优先零下载（`rhythmSource=cache`、`audioByteFetches=0`）由 `verify:ux` §8 / `verify:isolation` §10 / `prod-e2e` R8 断言守护；线上大文件节拍缓存回归：`bun scripts/review/prod-e2e.mjs --case=big --file=output/review-r7/long-180s-24bit.wav --expectBeats=312 --cleanup --out=docs/reviews/round-8/shots --tag=<tag>`（断言 `rhythmSource=cache`、导出前后整段音频字节请求 0、`mountToRhythmResolvedMs<=2000`）；`wav-repack-e2e.mjs` 支持 `--cleanup`（prod 默认清理）。 历史示例歌/内置示例曲节拍缓存：内置示例曲 `web/src/demo.js` 的 `DEMO_RHYTHM` 随 `POST /api/songs` 入库；如需回填 `rhythm_json IS NULL` 的站内示例歌运行 `bun scripts/maintenance/backfill-legacy-rhythm.mjs --local|--prod|--both`（仅补 NULL，不覆盖已有缓存）。

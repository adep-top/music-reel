# music-reel 必跑验证（完整版）

> 本文件由 AGENTS.md §4 拆分而来（原 12.8KB）。AGENTS.md 只留高频核心命令，
> 低频/专用命令以本文件为准。

## 4. 必跑验证

```bash
bun run patrol:prod                        # 线上巡检（全量，约 4–5 分钟）：线上 prod 跑 functional 35 项 + capture 20 图 + prod-e2e --case=export；任一步失败/errors 非空/非 direct-single 即非零退出；报告写 output/patrol/<时间戳>/（不入库）；走查自动清理 prod 访客数据
bun run patrol:prod:quick                  # 线上快速巡检：functional + capture + prod-e2e 建台观测判定（stage 子段中位对基线出「正常/退化/环境」行，落 patrol-summary；本地约 3 分钟；GitHub Actions .github/workflows/patrol.yml 每日 09:17 北京时间跑此档，CI 实测 10–11 分钟，失败且配置 FEISHU_WEBHOOK secret 时推飞书，run 50785268968 首绿）
bun run verify:all -- --no-browser
# bun run verify:suggest [--report <verify-all 报告.json>] [--baseline <sha>]   # 建议首测：改动路径→场景映射（读 scenario-registry.json），共享基建/未映射自动回退全量；--report 记录建议集合漏了哪些全量失败          # 一键：AI 配置 + isolation + ux + no-tts + auto + marble + 真实歌曲节拍 + 构建（不带 --no-browser 且 dev server 在线时追加 render/export2——export2 已含 export 首轮默认 WebM 场景）
bun run verify:all -- --no-browser --resume=.adep/verify-last.json   # 增量续跑（本地迭代提速）：跳过上轮报告全绿步骤，全绿时秒级通过；每轮自动留 .adep/verify-last.json 基线（--resume= 免记路径）；--only=<脚本名,...> 只跑指定步骤；--force 忽略续跑重跑全部；发布门禁（release fullgate）仍全量
bun run verify:all -- --no-browser --resume=.adep/verify-last.json   # 增量续跑（本地迭代提速）：跳过上轮报告全绿步骤，全绿时秒级通过；每轮自动留 .adep/verify-last.json 基线（--resume= 免记路径）；--only=<脚本名,...> 只跑指定步骤；--force 忽略续跑重跑全部；发布门禁（release fullgate）仍全量
bun run verify:drop                        # 3D 纸墙版（#/drop/:id）端到端（全量 135 项：主流程恒跑 + 六个反证段；反证按 --scenario=encode-fail,upload-fail,upload-fail-twice,cancel-leave,cancel-overlay,multi-ball 逗号选择，开发迭代约 3× 提速，断言不变）：需 dev server，含导出帧数与「非静帧」守卫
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
bun run release                           # 统一发布入口：干净工作树 + 发布锁 + 隔离 worktree 构建 + 前置完整 verify:all 门禁（fullgate：独立 dev server 跑含浏览器段的 verify:all（v3.211 起默认并行 fullgate ~190s、整次发布 ~3.7 分钟、`--serial` 逃生、meta 记 totalMs/5min 预算告警），失败中止不上传）+ 线上身份复核 + 账本/身份表；默认前端，--only functions 发函数，--dry-run 只构建预检不上传，--skip-full-gate 跳过门禁（留痕不静默），--simulate-gate-fail 反证门禁失败；本机 fake-ip 环境自动兜底 DNS（探测到 198.18.0.0/15 解析才注入仓库内 `scripts/release/dns-patch.cjs`，公网解析正常不动；开关 `RELEASE_DNS_PATCH=0` 关闭、`=1` 强制，目标 IP/域名集 env 覆盖，账本/meta 记 `dnsPatch`）
bun run verify:dns-patch                  # 运维11 release fake-ip DNS 兜底离线门禁（47 项，不联网：fake-ip 边界/决策矩阵/env 解析/NODE_OPTIONS 幂等注入/node 子进程补丁语义/反证）
bun run verify:release-parallel           # v3.211 发布并行提速静态门禁（23 项，不联网）：verify:all 默认可并行 + --serial/VERIFY_ALL_SERIAL/VERIFY_ALL_JOBS（开关解析走 serial-mode.mjs 表驱动纯函数：未设/0/1/false/true/CLI 优先/非法值逐一验证，非法值 exit 2 不静默）+ 墙钟门槛步骤独占集合（P0-2：export-webm 并入 export-twice，19 步、产物清单/默认格式断言迁移）+ release 默认不跳过 fullgate 且 exit 0 外显式核对报告/浏览器段/步骤记录
bun run verify:prod-markers                # 只读线上身份校验：8 条标记 + 版本 + 缓存头；标记缺失/版本/缓存头不符 exit 1，环境不可达记 unknown exit 0
bun run patrol:lite                        # 弱网最小判活（只读、无浏览器、预算 50,000B）：以 release-manifest.json 为准，chunk HEAD 探活 + 版本 + 8 标记 + 缓存头；任一不可达/缺清单/清单陈旧/版本不符/标记缺失即 exit 1
bun run dev:worktree [--branch=<名>|--detached] [--port=5174]  # 仓库外隔离 worktree + node_modules 软链 + dev server；端口已有实例拒绝并打印占用者
bun run verify:stickers                    # 贴纸按需解码回归（竞态/一级收敛/A-B 像素/导出前全解，需 dev server）
bun run verify:wait-predicates             # 等待谓词跨页残留陷阱回归（H21：legacy→gallery + 列表接口延迟 3s，旧反例 <300ms 命中 cards=0、新判据条数一致、0 条可读红；④音乐台点作品库真跳转，需 dev server）
bun run report:storage                     # P2-69 存储治理只读盘点（0 删除）：默认真跑现拉 `adep storage ls --json` 全量（无分页）→ 线上 index.html 递归引用闭包 → 四张表；候选=不在闭包+超 7 天+指纹名，`site/marble-drop/**` 整前缀保留、`videos/songs/shares/uploads` 命中 exit 2；拉不到重试 3 次后 exit 1 不静默用旧快照，`--from-file` 离线重放、`--self-test` 自检
bun run verify:gallery                     # P2-67 作品库全生命周期（需 dev server）：空态/多条/搜索/占位/updated_at 排序 + 删除闭环四项（列表移除双验、分享 404、布局/分享行清空、存储列举 0 命中）+ 确认文案不可恢复 + 500/中断错误态重试 + ≥30 条规模；本地 sim 造数，不造生产
bun run verify:share                       # P2-59 作品分享闭环：三态页面/归属隔离/OG 口径/无泄漏（离线 mock DB，不联网）
bun run verify:ai-ui                      # AI 配置弹窗 + 示例作品全流程浏览器回归（需静态站 bun run build && bun run serve，dev 5173 服务模型下断言口径不同——实测 .song-card 不出现，不硬塞；离线口径由 verify:ai 覆盖。含字段徽标/申请链接/帮助悬浮/持久化/测试连接/生成→编排台/移动端不溢出）。verify:all 浏览器段：静态站（VERIFY_ALL_STATIC_URL，默认 http://127.0.0.1:8787）在场时自动纳入，否则跳过留痕不判红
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

### 冷布局基准对机器负载敏感（2027-01-02 实测）

`verify-marble` 的「布局耗时」冷跑断言（demo 36 字 ≤50ms、球 200 ≤600ms）在机器负载高时会虚高 2–3 倍：负载 ~40 时实测冷 133.9ms/1800.9ms（超预算 2.7–3x），负载回落同脚本冷 7.9ms/576.7ms（全绿）。**排障顺序**：先看 `uptime` 负载与并行进程（另一会话的 vitest/server 会顶高负载），负载 >~20 时把该红判为环境抖动而非代码回归——T10 修复提交（418ba5a）发布门禁即因此误红，单独重跑 verify-marble 全绿后等负载 <15 重发。不要为过门放宽断言。

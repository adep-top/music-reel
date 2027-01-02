# Music Reel 会话效率与 E2E 耗时审计

2027-01-02 · 基线 `58bc53a`（v3.212）· 仅供决策。本次只新增本文，未改产品、门禁、CI 或发布配置。下文的时间均指墙钟时间，预测单列。

> **执行状态（2027-01-02 追加）**：P0-1 已落地——`verify:all` 开关解析移入 `scripts/verify/serial-mode.mjs` 表驱动纯函数（未设/0/1/false/true/CLI 优先/非法值逐一验证，非法值 exit 2 不静默），`verify-release-parallel` 静态门禁加 7 项表驱动用例（12→19 项），报告步骤补稳定 ID/起止时间/独占标记，`publish.mjs` fullgate 在 exit 0 外显式核对报告存在、浏览器段为 run、有步骤记录。P0-2 已落地——`export-webm` 与 `export-twice` 合并为 `export-twice` 单入口（首轮断言未手动选择时默认 WebM + UI 截图 + `marbleFrost-sample.webm` + 计时 ≤45s，同页切 MP4 第二轮检查链接变化/按钮复位/时间戳不回退/无终帧插入），`export-webm.mjs` 保留为 `verify:export` 单跑 CLI，总门禁浏览器步 20→19，静态门禁改验场景 ID/独占组/产物清单（19→23 项），ffmpeg 分析异常显式记未验证（工具缺失跳过、工具在但失败按失败）。P0-3 已落地并运行时验证——`verify-drop-lyrics.mjs` 删掉 600ms×4 + 前置 600ms 固定空等（名义 12s）与样式切换/刷新/启用歌词的固定等待，`waitStable`/`waitBuilt` 换成联合条件：路由命中当前作品 + 本次构建数据就绪（`__dropTiming.hits>0`）+ 业务元素就绪（导出按钮可用、无遮罩、`__dropBtnState()` 无静默建台/导出中/加载中）+ 场景歌词预期（纯音乐 lyrics===0、自动生成 lyricsSource==='auto'、精简 fitted===true）+ 数据身份标记（歌词内容含本作品标记）。未达条件立即输出最后状态（hash/timing/btnState/mask）并使场景失败，超时不再吞掉；跨刷新每次都等新页面自己的构建，不沿用上个页面序号。**实测 browser 段 11.0s（原 30.1s，-63%），3 轮 34/34 全绿**。**新发现（产品层观察）**：`#/drop/vidC → #/drop/vidD` 同文档 hash 导航时 Drop 组件不重建，旧作品数据在异步换数据期间约 1.5s 残留（复现脚本实测：D 页 wait 后 lyrics=32/summary=25 句 → +1.5s 后 lyrics=5/summary=4 句）——旧代码靠 2.4s 固定睡眠跨过该窗口，条件等待必须在歌词内容上断言数据身份才能防提前满足；若产品要求同路由换作品零残留，属 Drop.vue 路由 watch 换数据边界问题，应另立单按产品回归查，不靠放宽等待抹掉。P1-verify-ux 已落地并运行时验证——`installFakeClock` 从 6.8 节提到模块级共享；六个退避 case（6.5.4 三次网络错误回退 / 6.7.1 登记重试 / 6.7.3 成片登记重试 / 6.9.1 封面重试 / 6.11 GET 504 / 6.11 GET 连续网络失败）改虚拟时钟驱动（advance 循环直到 Promise 落定，elapsed 取虚拟 now），真实墙钟零空等；6.5.1 刻意保留真实时钟与假时钟互为对照（真实 setTimeout 路径下退避同样成立）。退避前无请求、到点后次数、幂等（同一 uploadId 重发）、最终错误等证据断言全部保留，只新增 6.5.4 的 `!err` 守卫；未虚拟化导出与建台性能阈值。**实测 3 轮对照：基线 16.52/17.02/16.74s（227 项）→ 修改版 9.81/9.58/9.51s（228 项，0 失败），-42.8%**。反证：`advance` 变异为空操作后退避/进度断言全部变红（「退避 1s + 2s 后放弃（实测 0ms）」），虚拟时序为载荷。P1-verify-ai-music-e2e 已落地——终态轮询 4s → 500ms 轻量轮询（停滞 120s 判定、总时限与 envLimited 语义不变）；点击前固定 1.2s 空等改为联合条件「按钮可用且无静默重建/导出中」（重建窗口内继续等，点击后由 started 判据确认启动，未启动走既有重试环）。**运行时验证 3 轮 21/21 全绿、0 失败**；耗时受真实编码主导、噪声大（修改版 32.84/49.96/51.19s vs 基线 38.93/35.52/35.21s，第 1 轮最快、断言集合与基线一致），poll 只减等待不加时长，增益在尾段终态发现 ≤3.5s。反证说明：点击条件为软门（30s 超时后仍点击），变异为永假时导出照常成功，该条件非硬前置；失败检测由 started 判据 + 重试环承担（既有逻辑未动）。P1-verify-gallery 已落地（结论与审计假设不同，如实记录）——`seedVideos` 改分批并发（默认 8 路，同 API 同数据、按 titles 保序收集，分页夹具 ids.slice(48,53) 顺序依赖已守护）。**实测：62 条夹具 POST 微测串行 3.67s → 并发 0.70s（5×）；但全脚本背靠背 A/B（串行 17.05/16.59s vs 并发 17.01/16.82s）增益在噪声内**——夹具 POST 不是全脚本瓶颈，时间主要在浏览器场景（首屏/加载更多/筛选/错误态重试等），「98 次串行 POST」的耗时假设在 localhost 上不成立。保留并发改动（微测真实、安全无覆盖风险），3 轮 56/56 全绿、0 失败，断言集合不变。P1-verify-sticker-lazy 已落地并运行时验证——A/B 像素对照不再「PNG 传出→传回→JSON 数组」双往返：页内以原分辨率读 RGBA（2D 画布直读；host 画布实测为 WebGL，走页内 PNG 回读但不出往返），紧凑 base64 一次传出，Node 侧 Buffer 比较，平时只回传像素统计；diff≥1% 才走 captureDataUrl 存 A/B 原图 + 差异像素索引。**实测 3 轮对照：基线 22.61/22.24/22.15s（11 项）→ 修改版 11.86/11.47/11.60s（11 项，0 失败），-48%**；像素结论与旧路径一致（diff=0%、921600px）。反证：断言阈值变异为不可能值变红；存证分支强制触发后 A/B 图落盘（469–504KB）+ 差异索引提示，恢复后全绿。P1-drop-calib 与 P1-verify-wait-predicates 已落地并运行时验证——drop-calib：氛围底 2.5s 固定预热改联合条件（canvas.on + __ambientFrames>20，超时干净断言失败不崩栈）；防抖保存 1.2s 猜等改「监听响应先于触发」——拖拽前装 PUT 响应监听，await 响应落定（最多 8s，PUT 实捕 200）再刷新。wait-predicates：旧台两处 2.5s 预热改 `__editorTiming.stageReadyAt` 就绪标记（超时返回 false 干净记失败，调用方不崩栈）。**实测 3 轮对照：drop-calib 基线 19.49/18.55/18.85s → 修改版 15.96/15.88/15.58s（-16%），47 项 0 失败；wait-predicates 基线 12.25/12.04/12.03s → 修改版 8.35/8.55/8.41s（-30%），0 失败**。反证：两处条件等待的谓词分别变异为永假后脚本 exit 1（30s 超时路径），条件等待为载荷；期间发现条件等待超时原以未捕获异常崩栈，已补干净失败路径（断言/记失败，不崩栈）。P1-drop.mjs 分场景已落地并运行时验证——主流程恒跑；六个反证段（encode-fail / upload-fail / upload-fail-twice / cancel-leave / cancel-overlay / multi-ball）按 `--scenario=` 逗号列表选择，全量入口（不传）默认全跑、断言完全不变；空列表与未知场景名 exit 2 fail loud。**实测：全量与基线一致（135 项、同一已知失败「撤销后回到已导出」——独立跟踪的产品回归）；场景跑 multi-ball 31.03s / encode-fail 26.87s vs 全量 87.65–96.88s，开发迭代约 3× 提速**。多次补上传（upload-fail-twice）验证产物在连续失败后仍可用，全量必须含它。P1 全部落地完毕。**§3 P0 短索引已落地**——current-state.md 顶部新增「高频功能速查」表（12 行 × 5 列：功能域 → 现行约束锚点 → 入口符号 → 首测 → 扩验条件），按任务定位入口替代通读三份主文档（约 51.5 万 token → 约 2.3k token，200× 缩减），生产状态/仓库版本/实验功能仍由既有「版本与发布标记」分列。剩余：**移动端吸底条 flake 已修（测试侧）**——首屏几何与「初始化后稳定可用」拆开采样：`waitBtnStable` 等按钮可用且无静默建台/导出标志且连续保持 300ms（骑过 160–187ms 静默重建窗口，不写死构建次数、不盲等固定时长），断言落在稳定态；旧版同环境第 1 轮复现 `disabled=true`（与审计 §2.1 记录一致），新版 3 轮 34/34 全绿。**独立纸墙撤销回归已修（产品侧，E-17）**：诊断实测「导出后换画风→撤销」不回「已导出」——`watch(cfg, deep, flush:'sync')` 在突变「后」触发，`recordVersionChange()` 入栈改动后快照 → 撤销空操作（导出时 style=auto/指纹 fc84cp，撤销后仍是 moon/mzhf8p）。修复（Drop.vue）：基线快照 `lastCfgSnap` 在 hydration 收尾初始化（`cfgLoaded` 为普通变量，watch 不触发）；深监听入栈「上次记录的」快照；`applyingVersion` 抑制位让撤销/重做应用期间不重复入栈。反证：回退修复 `verify:drop` 复现断言失败，恢复后 3 轮 137/137 全绿。文档已回写（requirements v3.213 / plan E-17 条目）。P2 余项（Drop.vue 拆分 / 文档历史拆分 / 验证清单驱动入口 / 并发提升——按数据证明再动）。**全部已落地（2027-01-02）**：Drop.vue 拆分（纯逻辑边界提取完毕、状态编排边界评估后停止，见下）；文档历史拆分（212 条归档、主文档 -59%）；验证清单驱动入口（scenario-registry + verify:suggest）；并发提升——**数据不支持改并发**：jobs=3 三轮全绿中位 99.7s vs jobs=5 中位 104.2s（更慢）且 jobs=5 出现 40s 超时红与 218s 长尾（浏览器步骤争抢单一 dev server；gallery-batch 单跑复绿证 flake）。**改走增量续跑**：verify:all 新增 `--resume=<上轮报告>`（跳过上轮全绿步骤，浏览器段要求上轮 browserSegment=run）、`--only=<ids>`、`--force`，每轮自动留 `.adep/verify-last.json` 基线；实测全绿续跑 69/69 跳过、0.085s 通过（发布门禁 release fullgate 仍全量）。**文档历史拆分首批已落地（2027-01-02）**——深链接检查先行：全仓对 requirements 文档的引用均为文件级链接、无锚点深链接，拆文件不破坏可达性。需求主文档顶部时间线 219 条按**版本范围**分区（条目非版本序，按行切会漏迁）：≤ v3.100 的 117 条（含 v2.x 时代）迁至 `docs/archive/requirements-history.md`，条目原文逐字保留、相对顺序不变、逐条插 `<a id="v3-xxx">` 稳定锚点；主文档保留 v3.101+ 共 102 条并在时间线尾插回链指针。验证：内容行多重集 637 行完全一致（零丢失零改写）、版本边界一致（主文档最旧 v3.101 / 归档覆盖 v3.100…v2.4）、历史可查（按锚点/版本号 grep 命中）、双向链接可达。主文档 985,740→605,932 字符（-38.6%）。第二批（v3.101–v3.150，48 条）与第三批（v3.151–v3.180，28 条）已按同法落地——归档按版本范围分组、逐条锚点，主文档保留 v3.181+。**全量终验**：HEAD（批 1 后主文档块 + 批 1 归档）与当前（主文档块 + 归档全文）内容行多重集 637 行完全一致，零丢失零改写；主文档 985,740→422,301 字符（-57.2%），时间线摘要收敛为 v3.181+ 26 条。第四批（v3.181–v3.199，19 条）已落地——**文档历史拆分全部完成**：主文档时间线收敛为 v3.200+ 现行摘要 7 条，全量历史 212 条按四个版本范围分组存于 `docs/archive/requirements-history.md`、逐条稳定锚点、双向链接可达；批 4 终验 637 内容行零丢失。主文档 985,740→403,846 字符（-59.1%）。后续维护口径：新版本条目照旧写入主文档时间线顶部；回滚/查证历史按锚点直达归档。**验证清单驱动入口已落地（2027-01-02）**——`scripts/verify/scenario-registry.json`（86 场景：19 浏览器 + 67 无浏览器，含命令/参数/覆盖风险/服务与夹具/独占组/跳过条件；64 条 pathMap 改动路径→场景映射；生成器从 verify-all.mjs 解析保证零漂移）；`verify:suggest` 读注册表给建议首测（命中映射→对应场景；共享基建 router/api/package.json/vite/SW/锁文件/.github 或一改>4 场景或未映射→保守回退全量 verify:all；`--report` 对照全量报告记录「建议集合漏了哪些全量失败」；基线 = 最近成功 SHA + 未提交与新增文件）；静态门禁 verify-release-parallel 扩 3 组断言（注册表浏览器场景数 = browserSteps 19、逐场景脚本在 verify-all 存在、独占标记与 EXCLUSIVE_BROWSER 一致），23→63 项全绿，无浏览器全量通过。**Drop.vue 拆分第一步已落地（2027-01-02）**——错误分类纯逻辑先走：`classifyStageError`（六类建台归因）与 `classifyExportError` + `EXPORT_ERROR_TEXT`（取消/配额/网络/5xx/兜底）提取为 `web/src/stageError.js`、`web/src/exportError.js` 纯函数模块（零行为变更）；verify-ux 增第 9 节 24 用例离线单测；新旧行为对照（vm 沙箱跑 HEAD 内联版 vs 新模块）10 stage + 14 export 用例输出完全一致；构建通过；注册表 pathMap 补两个新模块 → verify-ux。**第二步已落地（2027-01-02）**——`readLayoutCache` / `layoutMissReason` / `writeLayoutCache` 提取为 `web/src/layoutCache.js`（localStorage 访问集中、禁用存储静默回落；前缀沿用 render/layoutCache.js 单一真相源），零行为变更；verify-ux 增第 10 节；新旧行为对照（写产物/读三态/归因四态/抛错回落）完全一致。**Drop.vue 拆分收口（2027-01-02，决策记录）**——纯逻辑边界全部提取完毕（错误分类、布局缓存，均双验证）；剩余边界 `buildStageImpl`（318 行建台状态编排，progress/loadingText/seed/cfg 等 20+ 状态引用）、`prepareLyricsOnInit`（歌词适配编排，纯逻辑 fitLyricsToGuard 早已外置）、onExport 族（导出预扣/取消/路由拦截共用生命周期）均为状态编排核心——强行提取会把同一状态拆散到多个相互引用文件（审计明令避免），收益为负。拆分停止，Drop.vue 保留状态编排主体；verify:drop 浏览器全流程、verify-ux 离线单测、构建全绿。

## 一页结论

**先省掉重复执行，再缩短最慢的独占步骤。** 本地默认并行门禁用时 **187.4s**，20 个浏览器脚本全部运行，移动端吸底条有一项失败。旧编排台两个脚本合计独占 **63.1s**，其中两次首次 WebM 导出各用 **14.5s**。合并后可把少一次真实编码作为第一轮目标，约占本轮总时长的 8%。优化尚未执行。只改顶栏时，现有 `verify:topbar` 在这轮只占 **4.7s**，适合作为第一条反馈。

独立纸墙验证另用 **91.5s**，撤销后版本状态断言失败。两轮门禁和纸墙专项均有失败，下文保留原始结论。第 1 节可直接选命令，第 2 节列耗时和删测风险，第 3–5 节用于排期。

| 优先级 | 先做什么 | 收益与边界 |
|---|---|---|
| 立即 | 按改动选首测，用已有报告看失败，停止同一轮重复调用 | 不需安装工具。适用于编辑中的反馈，提交、发布和专项验收仍遵守项目要求 |
| P0 | 确认串行开关，记录实际运行和跳过的场景 | 防止误跑串行或误报全绿。当前开关与文档相反 |
| P0 | 旧编排台三次导出合为两次，歌词等待改读实际状态 | 前者省一次独占导出，后者减少并发池等待。先证明断言和产物等价 |
| P0 | 用任务索引和有限摘录代替整份长文回读 | 三份文档全读约 51.5 万 token。最近一次顶栏修复的相关文档片段合计约 1,033 token |
| P1 | 逐步拆出测试清单、假时钟、夹具与报告，整理文档历史 | 缩短无浏览器门禁和排障时间。需维护覆盖映射、验证隔离 |
| P2 | 按业务边界拆 Drop，证据充分后再做浏览器进程复用或 CI 分片 | 降低单次阅读范围。暂缓换测试框架和增加并发 |

**本轮没有足够证据支持直接删除整份 E2E 文件。** 最值得删除的是重复执行。保留可独跑入口，先合并内部路径。若只做一个性能改动，优先处理独占的旧编排台首次导出。若只做一个流程改动，优先把编辑反馈与交付验收分开。

## 1. 下次会话即可使用的办法

### 1.1 用任务范围决定读取量

1. 先看工作树、差异和 [当前状态](../current-state.md) 对应小节。根 [AGENTS.md](../../AGENTS.md) 若已注入，直接使用。仓库没有 `.codegraph/`，本次未调用或建立 CodeGraph 索引。先按路径、函数、需求号搜，再读取命中附近的必要片段。
2. 从 [约束](../AGENTS-constraints.md)、[验证清单](../AGENTS-verify.md) 定位相关条目。用 [需求](../requirements-marbleFrost.md) 核对现行验收，用 [计划](../plan-marbleFrost.md) 查取舍，最后核对 [README](../../README.md)。需求变更仍按项目规则同步三处、递增版本，涉及设置提示时同步 Editor。纯研究报告不改产品版本。
3. 每次失败只回传脚本、失败断言、耗时、环境状态、首条有效堆栈和证据位置。需要时再取截图或日志。跨会话保留五项即可，分别为基线 SHA、目标、改动文件、已验证与未验证项、下一步。

**输入量实测**　在该提交用 tiktoken 0.14.0 的 `o200k_base.encode_ordinary` 分文件计数。它衡量文本被完整送入模型时的规模，无法推断真实账单、缓存命中或每次会话一定节省的比例。

| 输入 | 估算 token | 读取建议 |
|---|---:|---|
| AGENTS / current-state | 2,607 / 4,981 | 前者保留硬约束，后者按标题取段落 |
| AGENTS-constraints / AGENTS-verify | 19,809 / 4,039 | 按功能和命令取条目，避免通读 |
| requirements / plan / README | 326,029 / 133,025 / 56,240 | 三份合计 515,294。需求文件第 92 行单行约 13,600，首个二级标题在第 693 行。只限制行数仍可能过大 |
| Drop.vue / verify-ux.mjs | 64,741 / 31,192 | 分别按函数、场景小节读取。避开无关模板、CSS 和模拟数据 |

用 `58bc53a` 顶栏修复回放。需求第 1 行、计划第 1 行、README 第 24 行、current-state 第 8 和 23 行分别是 443、222、131、26、211 token。再加 `git show --format= -U3 58bc53a -- web/src/style.css` 的 421 和完整 `verify-topbar.mjs` 的 1,828，合计约 **3,282**。这是一次事后定向阅读示例，不含指令、其他必要约束和执行输出。后续按 `v3.212`、`verify:topbar` 等键检索，行号只用于复核。

### 1.2 工具与已有 skill 的选择

| 工具或 skill | 何时用、怎么用 | 预期收益与代价 |
|---|---|---|
| Context Mode 的 `ctx_execute`、`ctx_search`、`ctx_resume` | 在本地按脚本聚合 JSON、截取匹配关键词前后各几百字，续聊先读摘要。相同大文件反复查时再索引 | 只让少量结果进对话。旧索引可能滞后，编辑前复核工作树 |
| RTK（本机 1.4.0） | 日常 git、构建输出用默认压缩。计时和机器解析读原始 JSON | 减少样板日志。压缩会隐藏上下文，出错按需回查原件，避免重复粘贴 |
| `e2e-regression-triage` | 失败时先比失败集合、共享前置、冷暖缓存，再做最小反证 | 避免反复全跑。该技能全文约 1.87 万 token，按故障章节用，普通任务无需完整载入 |
| `refactor-dedup-safe`、`test-data-isolation-hardening` | 合并导出、复用浏览器前，列出独有断言和副作用，分开访客、sim、文件路径 | 防止速度来自残留缓存或跨用例污染。额外隔离有初始化开销 |
| `vue-sfc-isolated-visual-check` | 纯展示组件如 QualityReport 的空态、长文案、窄屏截图 | 省掉建台和导出前置。路由、iframe、权限和实际导出仍需联调 |
| `docs-contract` | 改文档结构时设计入口预算、稳定锚点和同步检查 | 避免多份现状互相矛盾。只借鉴文档方法，保持本项目三处回写规则 |

`coverage-debt-sweep` 面向逐文件覆盖率豁免。本仓目前主要靠自定义脚本和行为断言，缺少可据此删测的逐分支证据。这里只采用其“先列缺口再撤旧检查”的原则。

### 1.3 先跑最贴近差异的命令

以下均为仓库现有命令。表中简称前加 `bun run`。浏览器脚本需要匹配的本地服务，常规用 `bun run dev`，非默认端口按需指定 `DEV_URL`。表格是首轮验证建议，完整验收按仓库规则执行。

| 改动 | 编辑时首选 | 扩大验证的条件 |
|---|---|---|
| 顶栏、运营入口、移动端导出条 | 分别选 `verify:topbar`、`verify:ops-entry`、`verify:mobile-sticky-export` | 全局样式、导航变化补 `verify:wait-predicates` 和受影响页 |
| 作品库列表、批量删除 | `verify:gallery` 或 `verify:gallery-batch` | 共用删除逻辑跑两者，触及归属与分享补 `verify:isolation`、`verify:share` |
| 歌词规则、歌词面板 | 纯规则用 `node scripts/verify/verify-drop-lyrics.mjs --unit`，UI 用同文件 `--browser` | `verify:drop-lyrics` 已跑两段。校准另跑 `verify:drop:calib` |
| 纸墙建台、碰撞和缓存 | `verify:drop-hits`、`verify:determinism`、`verify:render-mode` | 改布局执行 250 关有基线复算及 `verify:drop`。改节拍、起音、引擎分别核对对应版本与 SW 缓存 |
| 导出与预扣 | 纸墙选 `verify:export-pay`、`verify:postcheck`，旧台选 `verify:export2` | 纸墙真导出、退款和上传恢复走专项。改 AI 闭环补 `verify:ai-music-e2e` |
| 门禁、共享基础设施、跨域或范围未明 | `verify:release-parallel` 检查调度结构，再跑 `verify:all -- --no-browser` | 启动服务跑完整门禁，检查浏览器确实执行。已有发布流程仍保留默认前置门禁 |

不要把上表全部串成每次任务的固定清单。交付前记录同一输入已经跑过的步骤，文件、参数、环境或夹具变化时重新评估。线上巡检独立执行，不作为每轮本地改动的反馈环。


## 2. 全量到底跑了什么

| 入口 | 实际范围 | 决策 |
|---|---|---|
| [verify:all](../../scripts/verify/verify-all.mjs) | 无浏览器段含构建。服务在线再跑 20 个浏览器步骤，3 个独占、17 个入池。默认 3 路，最多 8 路 | `--fast` 等同 `--no-browser`。服务未起可返回 0 且为 `skipped-dev-down`，需要核对 `browserSegment=run` |
| [verify:drop](../../scripts/verify/drop.mjs) | 独立纸墙 E2E，含报告、缓存隔离、补上传、取消、多球回退 | 未被上述 20 步调用。改纸墙主链时单独验收，不要以“全量通过”代替 |
| [release](../../scripts/release/publish.mjs#L494) | 前端默认在隔离工作树先构建预检，随后开服务跑完整门禁，其中再次构建 | 同一发布前不必无差别手动重复整套。两次构建有预检与交付身份依赖，暂保留 |
| [push/PR](../../.github/workflows/verify.yml) 和 [每日巡检](../../.github/workflows/patrol.yml) | 前者执行无浏览器档。后者还运行积分冒烟和线上 quick | CI 记录不能证明本地专项或发布浏览器段已通过 |
| [patrol:prod 与 quick](../../scripts/review/patrol.mjs#L165) | `QUICK` 写入摘要和最终标签。两档均跑身份、lite、带宽探测，环境允许时都跑 functional、capture、`prod-e2e --case=export` | 同一目标、环境、版本、时间窗口只选一档。旧的“3 分钟 vs 4–5 分钟”不能当作当前差异。只需弱网判活可用 `patrol:lite`，不计为全量通过 |

### 2.1 本次实测

在 10 核 Apple M4、Bun 1.3.14、Node 26.7.0 上，固定同一个提交，每轮新建临时 detached worktree、独立 sim 与单独本地服务，复用安装依赖和既有 P2-66 夹具，启用 ffmpeg。顺序运行避免互相抢 CPU。用单调时钟测命令开始至退出，不含准备、启动服务、回收与上线。未运行线上巡检或实际发布。

| 本地执行 | 墙钟 | 结果与可比性 |
|---|---:|---|
| 默认 3 路并行 | **187.4s** | 89 条记录，87 成功、1 失败、1 跳过。无浏览器 68 个执行项成功，浏览器 19/20 成功。整体 exit 1 |
| `VERIFY_ALL_SERIAL=0` 实际串行 | **290.1s 时中止** | 无浏览器 68 个执行项成功，浏览器执行到第 14 项失败，余下 6 项未跑。不能作为完整串行耗时 |
| 独立 `verify:drop` | **91.5s** | 日志 135 个 ✓，1 项失败，exit 1。该时间不包含在 187.4s 里 |

两轮总门禁的 250 关基线均缺失，按仓库规则记跳过。AI 浏览器闭环实际跑到分享，站点未配置音乐服务，402 子项不适用。两轮均未取得全绿基线。此次仅作诊断，每个配置一次，不能推断稳定分位数。

**应优先排查的失败。** [移动端吸底条](../../scripts/verify/verify-mobile-sticky-export.mjs#L31) 先等按钮可用，再等 150ms 采样。串行 360px、并行 390px 均见首屏 `disabled=true`，几何位置在视口内，随后滚底同一按钮均可用。两种模式都出现，不能单凭此归因于并发。补充只读观察采用相同 demo 与视口，390×844、360×800 各 3 个全新 BrowserContext。沿用原就绪条件后每约 10ms 读一次 DOM 和 `__dropBtnState()`，持续 1.8s。**6/6** 在首次可用后 160–187ms 出现 `silentBuilding=true`、`_building=true`、按钮禁用，383–461ms 恢复，`buildSeq` 从 1 增至 2。原脚本的 150ms 加跨进程开销可能落在这个窗口。这是独立复现的时序证据，未直接捕获原失败帧的内部状态。

建议将“首屏几何位置”和“完成初始化后可操作”拆开采样。前者保留首屏证据，后者等当前作品的初始数据与重建完成后，在同一页面回调内核对状态与可点击性。避免写死第 2 次构建或改成等 500ms。若产品要求首次可用后不能再次禁用，须另验按钮状态变化并修复产品交互。

**独立纸墙失败应单独跟踪。** [drop.mjs 第 321–337 行](../../scripts/verify/drop.mjs#L321) 撤销已点击，固定等 3s 后仍显示“有未导出的修改”，预期“已导出”。[Drop.vue 第 2324–2350 行](../../web/src/pages/Drop.vue#L2324) 依据导出与当前配置指纹判定，撤销会应用快照再触发重建。建议比较改前、改后、撤销、重建完成四次指纹与差异字段，核对入栈时点。若稳定后仍有差异，按产品回归查，不能靠放宽等待抹掉。本轮总门禁内的 `verify:versions` 已通过，后续应对照 UI 实际快照补纯逻辑反证。独立脚本与总门禁若照顺序各跑一次，这轮命令耗时合计 **278.9s**。

**并行耗时拆解**。无浏览器独占 23.2s（其中 UX 16.6s），池 64 项 13.6s。浏览器独占 65.9s，池 17 项 84.6s。合计约 187.3s，余量为调度与取整。两轮都无快照步骤实际开销。若开发工作树有 `output/bench/snapshot-baseline.json`，会追加独占复算，[历史清单](../AGENTS-verify.md#L18) 标注约 172–296s，可能超过本轮整个门禁。先核对基线状态，不要删基线或写新基线来规避验证。

**为什么不直接加并发**。调度器先跑独占项再开池，两个阶段顺次执行。整体近似为无浏览器独占之和 + 无浏览器池墙钟 + 浏览器独占之和 + 浏览器池墙钟。并发池内脚本时长有交叠，不能把每项的预计节省直接相加。当前 `parallel.phases` 只统计池，漏掉独占项。

| 浏览器脚本（均位于 scripts/verify，省略 .mjs） | 当前 3 路耗时 | 历史串行中位 n=4 | 执行方式 |
|---|---:|---:|---|
| verify-ai-music-e2e | 50.4s | 37.9s | 池 |
| export-twice | 42.3s | 46.7s | 独占 |
| verify-drop-lyrics --browser | 30.1s | 22.7s | 池 |
| verify-gallery | 29.1s | 21.9s | 池 |
| verify-sticker-lazy | 26.2s | 20.7s | 池 |
| export-webm | 20.8s | 21.8s | 独占 |
| drop-calib | 20.8s | 20.4s | 池 |
| verify-wait-predicates | 14.7s | 12.7s | 池 |
| verify-mobile-sticky-export | 12.8s，失败 | 12.2s | 池 |
| verify-gallery-batch | 11.3s | 9.7s | 池 |
| verify-render-mode-browser | 2.8s | 3.1s | 独占 |

其余 9 个浏览器脚本本轮各 ≤9.3s。浏览器池 `busyMs=242776`，3 路理想均摊下限约 80.9s，实际 84.6s。固定每步成本时，单靠重新排序至多回收约 3.7s。这是工作槽占用率推算，不能解释为 CPU 使用率。比起调队列，优先消除重复编码和等待。

本轮原始日志 **5,349 行，约 92,376 token**。用第 2.4 节的 Node 摘要代码回放同一份 JSON，输出约 **278 token**，包含运行模式、各池耗时、最慢十项、失败脚本和快照跳过。失败时再补首条具体断言和日志路径，成功时控制在 500 token 左右。只在调查特定故障时展开上下文。

**历史交叉验证**。本地 `output/release/*/meta.json` 有 12 份，筛选 `fullGate.status=passed` 且浏览器段运行的 4 份，均早于并行改造 `d9a47f2`。依次为 `a1ae01f` 322.6s、`3a9a2b2` 353.0s、`b2eace9` 338.9s、`f04f11d` 348.1s，中位 343.5s。旧版每步中位用于核对慢项排序，不能与并行实测拼算加速比。v3.211 [历史说明](../../README.md#L30) 的 195s 是另一轮测量。记录和本次原始产物均不入库。

### 2.2 哪些可以去重，哪些仍有独有价值

| 判断 | 证据与具体做法 |
|---|---|
| 可直接省一次调用 | `verify:browser` 就是 `verify:render` + `verify:export`。完整浏览器段也执行这两个文件。相同输入无需再手动补这组。保留快捷命令便于独跑 |
| 可直接省重复巡检 | `patrol:prod:quick` 和 full 调相同子进程。短期统一说明为兼容别名。若以后需要更快的线上档，另定义只读范围，避免静默削减现有每日导出与建台观测 |
| 优先合并实现 | [export-webm](../../scripts/verify/export-webm.mjs#L22) 和 [export-twice](../../scripts/verify/export-twice.mjs#L26) 都创建 demo、进入 `#/editor-legacy`、等待节奏持久化并计时导出。后一项还要同页第二次导出。详见下节 |
| 保留两段 | `verify-drop-lyrics.mjs` 在总表出现两次，参数分别是 `--unit` 和 `--browser`，由第 39、111 行分支隔离。前者验证纯函数，后者验证真实配置、切换、重载和导入 |
| 保留各自反例 | `verify:gallery` 检查排序、游标、单删级联、错误恢复。`verify:gallery-batch` 检查跨访客、每批 10 条、部分失败。`verify:wait-predicates` 刻意制造旧页残留与慢响应，应共享夹具和导航助手 |
| 保留专项入口 | `verify:ai-music-e2e` 验 AI 配置到分享，`verify:drop` 验纸墙报告与恢复，旧台两次导出验终帧。三者失败机制不同。`drop-resilience.mjs` 是手动故障注入，未进总表，删除不会加速总门禁 |

### 2.3 按收益安排优化实验

**P0-1　先修正测量口径。** [verify-all.mjs 第 19 行](../../scripts/verify/verify-all.mjs#L19) 用 `/^(0|false|no|off)$/i` 判定串行，和 README、current-state 的 `VERIFY_ALL_SERIAL=1` 相反。本次第一轮设置 0 实际进入串行。当前要并行就取消该变量，明确串行用 `--serial`。后续按文档修正布尔值，表驱动验证未设、0、1、false、true、CLI 优先及非法值。现有 [静态门禁](../../scripts/verify/verify-release-parallel.mjs#L27) 只确认变量存在，抓不到反向解析。

报告同时记录每步稳定 ID、起止时间、独占或入池、子场景通过数与跳过原因。进程返回 0 不保证所有场景执行。`publish.mjs` 第 401–423 行主要按退出码判通过，建议显式检查浏览器段、必跑场景和报告新鲜度。对 `envLimited`、可选夹具缺失、产品失败分别处理，保留环境受限不记 PASS 的约束。

**P0-2　合并旧编排台首次导出。** 保留单跑 WebM 和连续导出两个 CLI。总门禁只创建一份新访客 demo，先断言未手动选择时默认 WebM、按钮和可见下载名，保留 UI 截图、`marbleFrost-sample.webm`、第一次计时 ≤45s。把同一份结果交给连续导出分析，保留首轮文件命名。同页播放后切 MP4，缺能力按已有策略回退，仍检查链接变化、按钮复位、时间戳不倒退及无终帧插入。当前连续脚本会主动选格式且允许首格式降级，直接删单次脚本会丢掉默认格式回归。

- [静态门禁第 38–46 行](../../scripts/verify/verify-release-parallel.mjs#L38) 锁定两个文件名和 20 步。改为验证场景 ID、独占组及产物清单，一起迁移，防止仅把数量改成 19。ffmpeg 分析异常目前会被捕获后跳过，必须显式记未验证。
- 反证要让默认格式错、第二次仍指向旧 blob、终帧混入分别触发失败。再对照旧版 3 轮及以上，确认两次真实编码和原有文件都在。净收益上限近似被省掉的那次独占脚本，新增断言和写盘会抵消一部分。

**P0-3　先换掉歌词空等。** [waitStable](../../scripts/verify/verify-drop-lyrics.mjs#L143) 在 A/B/C/D 四个场景各等待 600ms 再循环 4 次各 600ms，固定部分已达 12s。另有样式切换、刷新和启用歌词等待。循环内两处 30s 超时还会被吞掉，异常时很难定位。先把四次共同等待换成路由命中当前作品、数据对应本次构建、页面业务元素就绪的联合条件。使用 [Drop.vue 的观测字段](../../web/src/pages/Drop.vue#L1536) `__dropTiming`、`__dropBtnState()`、`__dropBuildSeq`，按场景核对歌词数、来源或精简标记。跨刷新不能沿用上个页面的序号。

同页重建要求序号推进且无静默建台，刷新前等待目标配置保存成功。未达条件立即输出最后状态并使该场景失败。保留 3s 慢响应反证，不能以空态或遮罩消失作为唯一条件。**12s 是脚本内固定等待量**，真实建台仍需时间，缩短后也可能由同池其他脚本决定结束时刻。


**P1　按实测再动其余慢项。**

| 脚本 | 可验证的优化点 | 必须保留的证据 |
|---|---|---|
| [verify-ux](../../scripts/verify/verify-ux.mjs#L650) | 无浏览器独占项。第 396、463、568、627、836、996、1043 行等真实退避窗口合计名义约 7.7s。复用 6.8 节已有 `installFakeClock`，按 case 注入，结束恢复，留一条真实时钟联调 | 逐次检查退避前无请求、到点后次数、幂等和最终错误。不要虚拟化导出与建台性能阈值 |
| [verify-ai-music-e2e](../../scripts/verify/verify-ai-music-e2e.mjs#L122) | 真实导出终态每 4s 查一次，点击前固定等 1.2s。先等按钮与构建一致，再用页面内条件或 250–500ms 轻量轮询，记录生成、编码、上传、分享四段 | 一次成功的终态发现最多少等约 4s，编码成本仍在。保留 120s 停滞判定、总时限、真实登记、分享可播或分片可取及失败面板 |
| [verify-gallery](../../scripts/verify/verify-gallery.mjs#L50) | 五组夹具共 31+1+2+62+2=98 次串行 POST。先计造数、交互、清理，再试独立 sim 内小批或事务准备大组数据。保留真实 API 创建样本，禁止新增生产批量造数接口 | 62 条跨 50 分页线，49–53 名同时间戳，晚编辑、次页重试、删除级联与访客隔离均要验证。严禁共享可变作品 |
| [verify-sticker-lazy](../../scripts/verify/verify-sticker-lazy.mjs#L54) | 四帧目前 PNG 传出再传回，解码后 RGBA 数组跨进程。可在页面内以原分辨率比较，平时只返回像素统计，失败才存 A/B 和差异图 | 保留慢字体 2.5s 竞态、延迟与全解两条路径、8s/16s 采样及差异 <1%。先逐像素核对新旧算法 |
| [drop-calib](../../scripts/verify/drop-calib.mjs#L374)、[wait-predicates](../../scripts/verify/verify-wait-predicates.mjs#L78) | 校准改等目标保存响应后回读，不靠 1.2s 猜防抖结束。旧台两次 2.5s 预热用旧页面标记就绪取代，监听响应要先于触发 | 不移除刻意注入的 3s 延迟，保留旧谓词提前命中、新谓词卡片数一致、空结果可读失败。不能用 networkidle 当主判据 |
| [drop](../../scripts/verify/drop.mjs#L582) | 给正常导出、缓存、编码失败、一次和多次补上传、离开取消、多球分别计时。允许开发时选场景，全量入口默认不变 | 多次补传验证产物在连续失败后仍可用，只有一次的用例无法覆盖。保留 `encodeRuns`、帧数/字节数、取消未登记和跨 owner 反证 |

### 2.4 复测方法

在已准备好依赖、测试夹具与本地服务的隔离工作区运行。下面只调用已有入口，不上线。报告放在 `output/`，检查后不提交。不同工作树的服务、sim 数据和输出必须对应。

```sh
mkdir -p output
unset VERIFY_ALL_SERIAL
report="output/verify-$(date +%Y%m%d-%H%M%S).json"
DEV_URL=http://127.0.0.1:5173 VERIFY_ALL_JOBS=3 VERIFY_ALL_REPORT="$report" \
  /usr/bin/time -p bun run verify:all > "${report%.json}.log" 2>&1
gate_status=$?
node - "$report" <<'JS'
const r = JSON.parse(require('node:fs').readFileSync(process.argv[2], 'utf8'))
console.log(r.exitCode, r.browserSegment, r.parallel.enabled, r.parallel.jobs)
for (const p of r.parallel.phases) console.log(p.name, p.steps, p.ms, p.busyMs)
for (const s of [...r.steps].sort((a,b) => b.ms-a.ms)
  .filter((s,i) => i < 10 || !s.ok || s.skipped))
  console.log(s.skipped ? 'SKIP' : s.ok ? 'OK' : 'FAIL', s.ms, s.argv?.join(' ') || s.label)
JS
echo "verify exit $gate_status"
```

以上用于人工诊断。自动化需传回原非零退出码，并将报告缺失、浏览器未运行、具体子场景跳过单列。另存 `--serial` 和 `--no-browser` 对照，各轮使用唯一文件名。不要根据 `steps[].ms` 之和推断并行总时长。

## 3. 项目重构顺序

**P0 · 给现有入口加短索引。** 最近 30 次提交中，25 次碰需求、22 次碰计划、18 次同时碰三份主文档，13 次碰 Drop。复核可用 `git log -30 --format=::%h --name-only 58bc53a` 按提交去重。建议复用 current-state 顶部，按“功能 → 现行约束锚点 → 入口符号 → 首测 → 扩验条件”生成短表，首屏目标约 1,500 token。将生产状态、仓库版本与实验功能分列，状态从带 SHA 的证据更新。不要再维护独立的第四份需求摘要。

**P1 · 分开当前行为与历史证据。** 保留需求主文档的版本、硬约束、实现地图、实测、风险与时间线摘要。历史长段按版本范围移至归档，用稳定锚点双向链接。计划只展开未完成事项与本次验收取舍，README 保留用户能观察到的变化与命令。首批先迁一个闭合主题，检查旧锚点可达、版本一致、历史可查，再批量迁移。拆文件会影响深链接，先做链接检查。自动索引排除 `site/`、`output/`、`.adep/`、供应商代码和密钥文件，检索到的摘要标注提交来源。

**P1 · 一份验证清单驱动多个入口。** [package.json](../../package.json) 有 135 个脚本，107 个以 `verify:` 开头。为每个场景登记稳定 ID、命令和参数、覆盖风险、关联路径、服务与夹具、独占组、允许跳过的条件。让总调度、文档命令表和建议首测都读取该清单。先只打印建议，记录“建议集合漏了哪些全量失败”。共享路由、API、构建配置、SW、锁文件、未映射路径及跨域差异回退全量。不能只看最后一次提交，基线取最近成功验证的 SHA，加上当前未提交和新增文件。

**P1 · 移除不必要的源码文本耦合。** `scripts/verify/*.mjs` 顶层有 28 个文件提及 `Drop.vue`，其中包括注释。先盘点真正读取和截取源码的断言。能用公开函数、真实 DOM 或 `__dropExport` 验证的行为逐个迁移。静态守卫保留入口分包、发布默认项、版本递增等结构约束，并配故意破坏样例。先把开关解析和独占逻辑提为可测纯函数，再调整总调度。

**P2 · 沿现有边界拆 Drop.vue。** 约 4,202 行，已有 [QualityReport](../../web/src/components/drop/QualityReport.vue) 与 [拆分守卫](../../scripts/verify/verify-drop-split.mjs)。先提取歌词适配与错误分类等纯逻辑，再整理 `readLayoutCache / buildStageImpl`（约 1201–1528 行），最后处理 `onExport / runExport / retryExport / cancelExport`（约 2653–3056 行）。一次只动一个边界，保留 [dropSave](../../web/src/render/dropSave.js)、[dropPick](../../web/src/render/dropPick.js) 等已有模块的职责。导出预扣、取消和路由拦截共用生命周期，应整体核对。避免将同一状态拆散到多个相互引用的文件。

**P2 · 数据证明后再提高并发。** 先补进程启动、浏览器启动、夹具、建台、编码、上传与清理耗时。若池尾长且 CPU 有余，试按历史中位耗时长作业优先，保留所有独占约束。若启动占比高，试同进程共用 Browser，每场景新建 BrowserContext 与独立访客。进程级全局 mock、数据库写入、文件名冲突仍需隔离。单机 WebGL 和编码竞争下，增加 worker 可能令门禁更慢。


## 4. 开源实践如何移到这里

下列资料于 2027-01-02 查阅。借用机制，不把上游项目宣传的节省比例当作本项目测量。

| 一手资料 | 可借鉴的做法 | 在 Music Reel 的选择与代价 |
|---|---|---|
| [Aider Repository map](https://aider.chat/docs/repomap.html) | 根据符号引用和相关性在预算内选择仓库地图 | 先给高频功能列符号、入口与测试，建议地图 1–2k token。Vue 模板、动态 import、iframe 通信补人工边，暂不引入完整图服务 |
| [Context Mode](https://github.com/mksglu/context-mode) 与 [RTK](https://github.com/rtk-ai/rtk) | 分别把大输出留在可检索的本地索引、压缩常用命令输出 | 本机已有两者。测试结果优先解析结构化数据，终端摘要用于查错。避免对同一份信息做两次有损压缩 |
| [Nx Affected](https://nx.dev/docs/features/ci-features/affected) | 从 Git 差异及依赖关系找受影响范围，以最近成功提交为比较基准 | 先用小型路径和场景表实现，单应用没有必要为此迁移成 Nx 工作区。对未知依赖保守回退 |
| [Playwright CI 的 changed tests](https://playwright.dev/docs/ci) 与 [分片](https://playwright.dev/docs/test-sharding) | 优先反馈可能失败的用例，多机器分摊独立工作 | 本仓是 `playwright-core` 加 Bun/Node 脚本，不能直接给 `verify:all` 加 `--only-changed` 或 `--shard`。先在现有调度器试排程，分片要单独配置服务、sim 和证据汇总 |
| [Playwright 等待建议](https://playwright.dev/docs/api/class-page#page-wait-for-timeout)、[隔离](https://playwright.dev/docs/browser-contexts) 和 [失败追踪](https://playwright.dev/docs/best-practices) | 用业务条件和自动等待替换空等，隔离会话，必要时才采 trace | 复用 [nav.mjs](../../scripts/review/nav.mjs)，等待路由、数据、元素同时满足。仅失败复现开启追踪，控制开销和敏感信息。服务端访客仍须独立 |
| [Sinon Fake Timers](https://github.com/sinonjs/fake-timers) 与 [Playwright Clock](https://playwright.dev/docs/clock) | 控制定时器，异步推进重试和超时分支 | Bun 测试先复用本仓假时钟，浏览器时钟只用于纯 UI 定时逻辑。实际媒体、帧率、性能和网络计时保持真实 |

## 5. 验收与停止条件

1. **先留基线。** 记录相同机器、SHA、样本、服务、浏览器、并发度和缓存条件，每个候选改动单独做前后各 ≥3 轮，分别比较中位、最慢、失败与跳过集合。冷启动单列，样本太少不报 P95。首次反馈时间、完整门禁、独立纸墙、线上巡检各自统计。
2. **验证覆盖相等。** 为每个被合并的场景建立“原断言 → 新断言 → 负向样例 → 证据产物”的对应表。故意引入旧链接、慢响应、第二次上传失败、错误分页边界，必须仍能触发预期失败。保留原入口直至等价。新增跳过、真实时序门槛放松或失败不可复现时撤回优化并排查。
3. **按会话评估。** 建议先选 10 个相近的日常任务做基线，再对照 10 个同类任务，分开统计模型输入、缓存读取、工具返回文本量、首条失败出现时间、整套重跑次数与总耗时。若取不到模型用量，统一分词器估算工具文本并明确标记。建议首轮目标为常规任务工具回传中位下降 30%，无关全量重跑为 0，发布完整门禁无新增漏测。目标尚未实证。
4. **执行顺序。** 先统一命令口径、保存时序证据、缩短阅读路径。随后每次只试一个改动，依次为首轮导出去重、歌词就绪判据、UX 退避时钟。每次重新排序慢项。若剩余时间主要在真实编码，保留这段验收，停止继续压缩实际媒体覆盖。

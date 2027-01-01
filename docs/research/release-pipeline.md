# 发布流程收口与线上产物可验（P2-50 / v3.74）

> 记录真实事故、根因、统一发布入口设计、校验口径与残余边界。脚本实现：`scripts/release/`（`publish.mjs` / `identity.mjs` / `markers.json`），只读巡检：`scripts/verify/verify-prod-markers.mjs`。

## 1. 真实事故（2026-12-23）

- **现象**：P2-49 补丁 `348914a`（布局缓存键补贴纸/立牌清单签名）双推上线后，评审侧核对发现线上 `Drop-*.js` 一度回退成不含清单签名的旧构建：`index-LS30NMkZ.js` → `Drop-DkByLnwd.js`，只有自检报告 markdown 的 `##`，没有签名拼接模板 `` `${c}##${u}` ``；`mr-drop-layout` 键前缀仍在，说明是 `fadcdf5` 时代的构建。
- **根因**：并行 points 线在**同一工作树**里 `bun run build` + `adep publish`，谁最后发布谁覆盖；页面照跑、行为静默回退，不报错。用户侧重新 `adep publish --only frontend` 才修回，线上现为 `Drop-DcsJN5T7.js` 含签名拼接。
- **为什么拦不住**：`adep` CLI 不提供「线上版本 / sha」能力（`adep --help` 只有 login/publish/sync/db/storage/site/logs…；`adep publish` 输出明确「版本/reused 未返回（该通道不产生版本号）」）；原先发布后没有任何机器可读的身份核对，回退只能靠人翻 bundle。

## 2. 平台侧权威身份来源

`bun --bun adep site info --json` 返回平台侧权威文件清单：

```json
{
  "ok": true,
  "data": {
    "config": { "enabled": true, "spaMode": true },
    "siteUrl": "https://music-reel.apps.jajabjbj.top/",
    "files": [{ "path": "site/assets/index-…js", "size": 273027, "updatedAt": "2026-12-23T13:56:56.291Z", "contentType": "…" }]
  }
}
```

- **发布前**读一次取基线身份（index/Drop chunk 名 + size + 最新 `updatedAt`；同名遗留 chunk 按 `updatedAt` 取最新），meta 标 `baselineSource: 'platform-site-info'`；本地账本（`output/release/ledger.json`，gitignored）记录最近本机发布身份，供巡检比对。
- **发布后**再读一次，核验平台清单里 index/Drop 产物存在；size/updatedAt 落身份表观测。commit 区间拿不到 sha 时记 `unknown` + 可见的 `--since`，不编造版本号。

> **chunk 名是确定性产物，但确定性只在「同一构建命令 + 同一 runtime」内成立（实测结论，含一次错误归因修正）**：同一 commit + 同一 committed 输入，在两棵独立干净 worktree 各自 `bun run build`，文件名集合 `diff` 为空、`index.html` 完全一致，`index-DTGUuMU6.js` md5 `b3eb33adc8cd8c90f9e83c8d9964fbda`、`Drop-_BBuxRJx.js` md5 `5521fb4255dc62f9a4b13920bd3fb24a` 两棵一致；同 commit 的**主工作树 `bun run build` == 隔离 worktree 构建 == 线上产物**（同名 `index-DTGUuMU6.js` / `Drop-_BBuxRJx.js`，已在 `2bafa7a` 复核）。
>
> **但 `bunx --bun vite build`（bun runtime 跑 vite）在同一个干净工作树上会稳定产出另一套 chunk 名**：`index-EPlJ28wY.js`（md5 `f87c15bce6421f8abc37092bc9c8f8b8`）/ `Drop-DcsJN5T7.js`，与 node runtime 版语义等价但 minifier 变量重命名不同（体积 273,027B vs 273,031B），两套各自连跑两次逐字节一致 —— 即「同内容、不同 runtime，两个稳定产物」。
>
> 因此 §1 事故里线上那份 `index-EPlJ28wY.js` 的**根因是构建 runtime/命令不一致**（`verify:all` 那时用 `bunx --bun vite build` 直接写主树 `site/`，随后被 `adep publish` 发上线），**不是**「脏树残留」、**也不是**「构建不稳定 / 打包顺序噪声」（后两条都已被实测推翻，请在文档与汇报里不要再复用）。对应收口：`verify:all` 的构建步骤已改为 `bun run build`（与 `release` 同一条命令，主树 `site/` 不再出现第二套 chunk 名）。发布后仍硬断言「线上 index/Drop 名 == 本次 worktree 构建名」，这条断言正好能拦住「用另一套 runtime 产物发布」；site info 的 size/updatedAt 仅作辅助观测。

## 3. 统一发布入口 `bun run release`

流程（`scripts/release/publish.mjs`）：默认不带参数即发布当前 **HEAD**；`--sha=` 仅用于补发历史 commit（隔离 worktree 按该 sha 构建），正常发布不加。`--only functions` 跳过前端门禁，`verificationComplete=null`。

1. **主工作树干净才放行**：`git status --porcelain` 存在已跟踪改动即拒绝（未跟踪文件不阻塞）。
2. **外部发布锁**：锁文件在系统临时目录（仓库外），记 `pid / sha / startedAt / hostname / cwd`；持锁存活且 <20min 第二条被拒并打印持锁者；死 PID 或 >20min 判定 stale，警告后抢占。
3. **基线 site info**（§2）。
4. **仓库外 detached worktree**：`git worktree add --detach`，`node_modules` 软链主工作区（不复制 587MB），`.env` 只读复制（内容不进日志 / meta / 文档）。
5. **worktree 内 `bun run build`**；构建后 `git status --porcelain` 检测跟踪文件改动（贴纸包 / 字体重生成若动了跟踪文件属异常，拒绝发布）。
6. **本地预检**：标记必须在本地产物命中；此阶段线上仍是旧产物，不参与 chunk 名比对。
7. **上传**：默认前端 `adep site deploy <worktree>/site --spa`（预构建直传，避免 CLI 按 npm 探测 manager 的二次构建；实测该通道保留 `public/_headers` 缓存头与 SPA 回退，见 §6）；functions 需 `--only functions` 显式开关，走 `adep publish --only functions`，且跳过前端身份断言。
8. **发布后复核（门禁，非巡检口径）**：再读 site info + 跑身份校验，线上标记命中 / sw·level 版本一致 / 缓存头正确，平台清单含线上 index 与 Drop 产物，**且线上 index/Drop 名 == 本次 worktree 构建名**。发布是显式动作：拿不到确定结论（仍 `unknown`）不许判通过——最多 3 轮（间隔 5s / 10s，总 <40s）退避重试，仍有 unknown 则非零退出、可读红列出未决项与下一步；meta 记 `verificationComplete:false` + `unknownItems`。`chunkCheck` 不替代该判定。硬红（标记缺失/版本不符/chunk 不符/头不符）同样中止并出可读红。
9. **账本 + 身份表**：`output/release/ledger.json`（最近 50 条 `{sha, at, indexJs, dropJs, swVersion, levelVersion}`）；`output/release/<时间戳>/meta.json`（基线 / 本地 / 线上身份、`chunkCheck`、`verificationComplete`、`unknownItems`、`verifyAttempts`、逐条标记、缓存头、垃圾文件观测、commit 区间；`--only functions` 时 `verificationComplete=null`、`chunkCheck=null`）。
10. `finally` 清理 worktree、删 `.env` 副本、释放锁。中止走 `throw ReleaseError` + 顶层 catch 收尾退出，**保证 finally 一定执行**（不再用 `process.exit(1)` 跳过收尾）。

`package.json` 别名：`deploy` / `site:deploy` / `frontend:deploy` 全部收编到 `bun run release`（functions / frontend 对应 `--only`），不再保留裸 `adep publish` 入口。

## 4. 只读线上身份校验 `bun run verify:prod-markers`

- 与发布入口共用 `scripts/release/identity.mjs` 同一套判定，不写两份逻辑。
- 标记清单 `scripts/release/markers.json`：sw `CACHE_VERSION`、level `LEVEL_VERSION` 为版本比对（正则捕获值 vs 仓库源码解析值）；其余为存在性标记（`deadlineIgnored` / `lockVersion` / `staleStop` / `mr-drop-layout` / `layoutSource` / 签名模板 `` `${c}##${u}` ``）。
- 判定分级：chunk 完整下到、标记缺失 / 版本不符 / chunk 身份不符 / 缓存头不符 = 硬红（退出 1）；下载失败 / 超时 = 环境不可达，记 `unknown`（退出 0，不记 PASS）。
- **门禁 vs 巡检口径区分**：`verify:prod-markers` / patrol 是只读巡检，弱网记 `unknown` / `skipped-by-env` 且 0 退出（H20，不变）；`bun run release` 是显式发布动作，发布后复核拿不到确定结论即非零退出，不许把「验不了」当成「通过」。
- **账本比对**：有本机账本时，线上 index/Drop 名必须等于账本最近一次本机发布记录；不一致出可读红（「线上产物不是本机账本记录的那次发布，可能被并行线/其它机器覆盖」+ 下一步：正常发布走 `bun run release`；确认是他人正常发布则 `bun run verify:prod-markers --adopt` 认领并写账本）。无账本时明确说明跳过该项，不静默算通过；不一致**不降为 warn**。
- **破缓存**：`level.js`（`/marble-drop/*` 仅 `max-age=600`）、`/index.html`、`/` 等非 immutable 抓取带 `?v=<运行戳>`，避免 CDN/本地缓存返回 10 分钟内旧副本误判；`/assets/*` 按 immutable-by-name、`/sw.js` 按 no-cache 不加破缓存（代码注释写明理由）。
- 缓存头实测：`/assets/*` immutable 一年、`/index.html` `/` `/sw.js` no-cache、`/marble-drop/*` `max-age=600`。大体积 assets index 的头检测走 **HEAD** 只读响应头（弱网不拉 273KB body；HEAD 不支持/405 或失败再回落 GET）；`/index.html`、`/`、`/sw.js` 体小保持 GET。实测 HEAD 0B / 0.45s，GET 273,031B / 13.74s。

## 4.1 产物清单 release-manifest（P2-52 / v3.77）

P2-51 遗留：lite 取 Drop 名依赖 `adep site info`，无 adep 时回落下载 273KB index 体，有/无 adep 实测 174,628B / 447,659B，结论随机器环境漂移。P2-52 收口为：**产物自带清单，判活以清单为准，判活脚本不解析 bundle 体、不依赖 adep CLI**。

`bun run build` 由 `scripts/build/release-manifest-plugin.mjs`（`apply:'build'`）在 bundle 落地后写 `site/release-manifest.json`（产物的一部分，只随 build/release 生成，禁手工上传、禁手改）：

| 字段 | 含义 |
| --- | --- |
| `schema` | 清单版本号（当前 1） |
| `builtFrom.sha` | 构建时 `git rev-parse HEAD` |
| `builtFrom.dirty` | 构建目录有无已跟踪改动（`git status --porcelain`，忽略 `??`） |
| `builtFrom.branch` | 分支名；detached HEAD 记 `null` |
| `builtAt` | 构建时间 ISO |
| `chunks.index` / `chunks.drop` | `{name, bytes, md5}`：index / Drop chunk 裸文件名、字节数、md5 |
| `others` | assets 下其余 js/css `{name, bytes, md5}`，供 HEAD 探活 |
| `versions.sw` / `versions.level` | 从仓内 `public/sw.js` / `level.js` 现解析，不写死 |
| `markers` | `[{id, target, kind, expected, hit}]`，在本地产物逐条实测命中 |

**构建守门**：index/Drop chunk 找不到、任一 required 标记未命中、清单写不出来 → 构建直接失败，不许带残缺清单发布。

**防陈旧断言（门禁与巡检两侧）**：
- **发布门禁**（`publish.mjs` 步骤 10）：线上 manifest 的 `builtFrom.sha` == 本次 worktree sha；`chunks.index/drop.name` == 本次构建名；`versions` == 仓内。任一不符 → fatal、不记账本（与现有门禁同级，不降 warn）。meta 记 `manifestCheck:{shaMatch, chunksMatch, versionsMatch, manifestBytes}`；`--only functions` 置 `null`。
- **只读巡检**（`identity.mjs` / `verify:prod-markers` / `patrol:lite`）：清单存在；index 名 == 线上 HTML 引用；drop 名 == 实际 Drop；`builtFrom.sha` vs 账本最新 sha（账本缺失记 info 不红）；versions vs 仓内；清单标记 id 集合与仓内 `markers.json` 一致、每条 `hit===true`，且**清单声明与线上实际 grep 结论一致**（不一致红，不许只信一边）。
- **清单缓存头**：`public/_headers` 规定 `/release-manifest.json` = `public, max-age=60`，**不得 immutable**（清单随每次构建变，immutable 会让老访客拿旧清单对新 chunk）；SW 只缓存 `/marble-drop/` 与 `/assets/`，不纳管清单。

## 5. 接入巡检

`scripts/review/patrol.mjs` 在 envLimited 提前退出**之前**先跑 `prod-markers` step（纯 HTTP，不依赖浏览器与带宽探测），结果进 `patrol-summary.prodMarkers`；环境受限跳过其余 step 时，prod-markers 的硬红仍让巡检非零退出。`patrol:prod:quick`（含 CI `patrol.yml`）自动带上。

## 6. 实测与反证（证据 `output/p250/`，不入库）

**真发布（2026-12-23，sha `43e45c6a02d6`，HEAD 干净树，不带 `--sha`，前端）**：`bun run release` 跑通 exit 0；身份表 `output/release/2026-12-23T17-00-05-796Z/meta.json`，账本 `output/release/ledger.json` 最新条目即该 sha。
- 本地/线上身份：`index-DTGUuMU6.js` / `Drop-_BBuxRJx.js` / `sw md-v12` / `level LEVEL_VERSION=1`；`chunkCheck={indexMatch:true, dropMatch:true}`，`verificationComplete:true`，8 条标记全 hit、4 条缓存头全 ok，复核 1 轮通过。
- 通道判据（`adep site deploy <dir> --spa`）：未知路径 `/p2-50-spa-check` 返回 200 + `index.html`（SPA 回退在位）；`/assets/*` immutable、`/index.html` `/` `/sw.js` no-cache、`/marble-drop/js/level.js` `max-age=600` 均保留。
- `verify:prod-markers` 带账本比对 exit 0，输出「chunk 身份：index=✓ 相等 drop=✓ 相等」。
- 平台 RPC 在慢网下偶发 `502 HOSTING_UPLOAD_FAILED` / `SERVER_UNREACHABLE`；第三轮复核曾撞上「发布后即刻复查全部 502、8 标记 + 4 头全 unknown，脚本却 exit 0 报完成」的假绿，已由门禁重试 + `verificationComplete` 判定堵上（见 §3 步骤 8、§4）。

**反证**：
- ① 标记缺失：`--simulate-missing-marker=drop-signature-template` 强制判缺失 → exit 1，可读红指明 chunk、标记、正则与下一步；不落生产脏改动、不重复真发布。
- ② 陈旧 chunk：`--simulate-stale-online-chunk` 强制 chunk 身份不符 → exit 1，可读红含期望/实际；带账本与不带账本两种模式均验证。
- ③ 认领：`--adopt` 跳过账本比对并把当前线上身份落账，exit 0，账本最新记录身份不变。
- ④a 活锁：持锁存活时第二条 `release` 被拒，打印 pid / sha / 起始时间 / 主机名。
- ④b stale 锁：死 PID + 1h 前时间戳 → 判定 stale（age=3600s）警告后抢占。
- ⑤ 构建失败收尾：`--simulate-build-fail` 在锁已持、worktree 已建后抛错 → exit 1，`finally` 确认锁文件与 worktree 目录均已清理（无残留 worktree、锁目录为空）。
- ⑥ 平台不可达（门禁失败路径，第三轮新增）：`--simulate-verify-unreachable` 模拟发布后复查全部 unknown → 跳过真实二次部署，门禁最多 3 轮（5s/10s）退避后仍 12 项未决，exit 非零，可读红列出去向与下一步；meta 落 `verificationComplete:false` + `unknownItems:[12 项]` + `verifyAttempts:[3 轮]`，`chunkCheck=null`，**不记账本**。证据 `output/p250/unreachable.log`。

**回归**：`verify:determinism` 10/10；`verify:all -- --no-browser` exit 0；`verify:drop` 22/0（1005 帧 / 24.34MiB / 8.4s，报告 ok，resultUrl 落库）；`verify:stickers` 基线 3/3 全绿（见 §8）。

**⑥ 长曲线上 e2e（带宽受限，skipped-by-env）**：本轮 `wav-repack-e2e --case=big --expectBeats=312` 未跑。实测关键资源 `three.module.min.js` 691,648B 下载 37.9s ≈ **18.2 KB/s**（受限线 8s），51.8MB 长曲样本上传/回放不可行；记 `skipped-by-env`，**不记 PASS**。带宽恢复后补跑 `layoutSource`（首建 build / 后续 cache）与 `levelBuild.ms`。

## 6.1 P1-6 完整 verify:all 前置门禁（v3.118 落地）

**位置**：`bun run release` 流程在「worktree 构建 → 跟踪文件改动检测 → 本地标记预检（assertHygiene + evaluateIdentity 本地标记）」之后、「`adep site deploy` 上传」之前，插入 `fullgate` 阶段；锁 `phase=fullgate`，`--status` 可诊断。

**跑法**：
- 从候选端口 `5199, 5200, …, 5206` 经 `lsof -iTCP:LISTEN` 挑第一个空闲端口（`--strictPort --host 127.0.0.1`），不占主 dev 5173 / `dev:worktree` 5174。
- dev server 以 `detached` 进程组在 worktree 内启动；HTTP 轮询最长 30s 就绪后才开跑。sim 库与模拟存储都在 worktree 的 `.adep/`（gitignored，随 worktree 回收），不写主工作树、不触达生产数据。
- 在 worktree 内 `spawnSync` 跑 `bun run verify:all`，环境注入 `DEV_URL=http://127.0.0.1:<port>` 与 `VERIFY_ALL_REPORT=<报告路径>`；门禁 verdict = verify:all 退出码。
- 回收：`finally` 先 SIGTERM 整组，宽限 5s 后 SIGKILL 整组；即使 verify 抛错也保证进程组被清。

**观测与留痕**：
- `verify-all.mjs` 新增可选报告（`VERIFY_ALL_REPORT` 未设置时行为/输出完全不变）：逐步 `{label, ms, ok, browser, optional, skipped}` + `browserSegment`（`disabled` / `skipped-dev-down` / `run`）+ `exitCode`；ms 为该步真实 wall-clock。
- 账本 `output/release/ledger.json` 条目：`fullGate:{status, ms, port, browserSegment, reason, steps, exitCode}`（steps 为报告步骤条数）。
- 身份表 `output/release/<ts>/meta.json`：完整 `fullGate` 对象（含逐步骤耗时数组、`reportFile` 路径、`url`）。
- `ms` 为门禁阶段真实 wall-clock 差值（`Date.now()`），不估算。

**逃生开关**：
- `--skip-full-gate` 或 env `RELEASE_FULL_GATE=0|false|no|off`：跳过门禁；CLI 显式覆盖 env。跳过显式 `warn` 打印原因，账本/meta 记 `status:'skipped'`，不静默。
- `--only functions` 不跑前端门禁，记 `skipped`（原因 `--only functions 不跑前端门禁`）。

**反证开关**：`--simulate-gate-fail` 强制 `status:'failed'`（不启 dev server、不跑 verify），用于验证：发布在 upload 前中止、线上无新部署、锁文件与 worktree 由 `finally` 清理、退出非零。

**口径约束**：未放宽任何既有门禁阈值；verify:all 的非浏览器硬门槛、浏览器段 optional 失败口径与手动跑一致；本轮不改 `public/marble-drop/*`、未升 `CACHE_VERSION`、不碰扣费/积分/发票、`functions/` 未动、无新增 npm 依赖。

**实测记录（2026-12-28，HEAD `a89de429a201`）**：
- **默认门禁**：独立 dev server `127.0.0.1:5199`，`verify:all` exit 0，总耗时 **272,245ms（272.2s）**，浏览器段 `run`，44 步全绿（30 非浏览器 + 14 浏览器）。浏览器段耗时：抽帧 7,846 / 预览循环 8,559 / 歌词链路 17,019 / 导出 WebM 20,963 / 连续导出 46,621 / 坠落校准台 19,977 / AI 音乐闭环 26,864 / 贴纸 17,794 / 等待谓词 12,751 / 作品库 23,123 / 顶栏 4,687 / 运营入口 3,197 / 导出不可用态 6,228 / 卡面模板 1,063（ms）。250 关快照步 `skipped`（基线 gitignored、worktree 缺失，CI 口径自动跳过）。
- **反证 `--simulate-gate-fail`**：exit 1，中止阶段 `fullgate`；日志 0 条上传；`git worktree list` 仅主树、locks 无 `release.lock`；账本 49 条未增、无新 meta；线上无新部署。
- **发布身份**：`index-C4zyQcRQ.js` / `Drop-l12k_qvg.js`，sw `md-v17`、level `2`；账本 `fullGate={passed, ms:272245, port:5199, browserSegment:run, steps:44, exitCode:0}`，meta `output/release/2026-12-28T08-11-23-272Z/meta.json`。
- **逃生开关**：`--skip-full-gate` 实测账本/meta `fullGate={status:skipped, reason:--skip-full-gate, ms:0, steps:0}`，meta `output/release/2026-12-28T08-14-56-773Z/meta.json`。
- **线上复测**：`verify:prod-markers` 全绿（8 标记 + 4 缓存头 + chunk 身份 + manifest sha `a89de429a201`）；首页/纸墙冒烟 200、HTML 壳 0 脏文本。
- **隔离口径**：门禁只播种浏览器 e2e 夹具 `output/p266/fixtures`（白名单）；不播种 250 关快照基线与证据产物。

## 6.2 运维11 release fake-ip DNS 兜底（v3.122 落地）

**背景**：本机 Clash TUN 把 `adep.top` / `music-reel.adep.top` / `www.adep.top` 解析为 fake-ip `198.18.0.x`（198.18.0.0/15）且间歇 TLS 超时；此前发布靠手工 `NODE_OPTIONS="--require /tmp/adep-dns-patch.cjs" bun run release`，补丁在 /tmp 不入库、换机即丢。本轮补丁收进仓库并由发布链路自动兜底。

**机制**：
- 补丁本体 `scripts/release/dns-patch.cjs`（CJS，可 `--require` 预加载）：monkey-patch `dns.lookup`，映射域名集返回固定 IP（默认 `47.119.137.242`），支持 `options.all`，其余域名透传原始解析。
- 决策/注入层 `scripts/release/dnsPatch.mjs`：`isFakeIp`（198.18.0.0/15）、原始解析器探测、`decide` 决策矩阵、`buildNodeOptions`（NODE_OPTIONS 幂等拼接）、`childEnv`（子进程 env 注入）。
- `publish.mjs` 启动早期只读探测映射域名解析：任一域名落在 fake-ip 段（或 env 强制）→ 本进程 `installInProcess` 预加载补丁，并给所有子进程（`adep` CLI、`bun run build`、fullgate dev server / `verify:all`）注入 `NODE_OPTIONS=--require <repo>/scripts/release/dns-patch.cjs` + `RELEASE_DNS_PATCH=1`；公网解析正常时完全不动（不改 NODE_OPTIONS、不置兜底 env）；解析失败安全回落、不劫持。

**开关（env）**：

| env | 取值 | 行为 |
|---|---|---|
| `RELEASE_DNS_PATCH` | `0/false/no/off` | 关闭兜底，不打补丁 |
| `RELEASE_DNS_PATCH` | `1/true/yes/on/enabled` | 强制启用（reason=`forced`） |
| `RELEASE_DNS_PATCH` | 缺省 / 空 | auto：探测到 fake-ip 段才启用（reason=`fake-ip`），公网解析 `not-fake-ip`，解析失败 `resolve-error` |
| `RELEASE_DNS_PATCH_TARGET` | IPv4 | 覆盖固定目标 IP；旧别名 `RELEASE_FAKE_IP_TARGET` 同效；非法 IPv4 回落默认 `47.119.137.242` |
| `RELEASE_DNS_PATCH_HOSTS` | 逗号分隔域名 | 覆盖映射域名集；空集回落默认 `adep.top,music-reel.adep.top,www.adep.top` |

非法开关值回落 auto、非法目标 IP 回落默认，stderr 可读告警，不抛异常中断发布。

**账本 / 身份表字段**：`output/release/ledger.json` 条目与 `output/release/<ts>/meta.json` 增
`dnsPatch:{applied:boolean, reason:'fake-ip'|'forced'|'not-fake-ip'|'disabled'|'resolve-error', target, hosts, ips:{host:ip[]}}`。

**覆盖范围与边界（实测口径）**：
- node 子进程受补丁覆盖：`node_modules/.bin/adep` 为 node shim，经 `--require` 加载补丁后 `dns.lookup` 命中映射；进程内 node 风格 DNS 消费同样被补丁覆盖。
- bun 运行时 fetch 不经 `node:dns.lookup`（探针实测 bun 忽略 NODE_OPTIONS `--require`：marker 文件未写），故补丁不拦截 bun 自身 fetch；发布链路中的 bun 子进程（build / verify:all）不访问 `adep.top`，注入对 bun 为无害空操作。`verify:prod-markers` 走 bun fetch，环境不可达按既有口径记 unknown 不判红。
- 离线门禁 `verify:dns-patch`（`bun run verify:dns-patch`，47 项，串入 `verify:all` 无浏览器段）：fake-ip 边界 / 决策矩阵 / env 解析 / NODE_OPTIONS 幂等注入 / node 子进程映射固定与 all 形态 / 非映射 localhost 透传 / 反证。

**实测记录（2026-12-28，commit `b064a9672407`）**：不加 NODE_OPTIONS 直接 `bun run release`；本机探测三域均为公网 `47.119.137.242`，决策 `not-fake-ip`，`dnsPatch.applied=false`、`reason=not-fake-ip`，未注入 NODE_OPTIONS、未置兜底 env；fullgate 46 步 / 273,328ms / exitCode 0（浏览器段 run，端口 5199），新 DNS 兜底步 64ms ok；`verify:prod-markers` 全绿；线上冒烟首页与 `/drop/test-smoke` 200 `text/html` 1054B、0 处 `NaN/undefined/Infinity`。`dnsPatch` 记录：`{applied:false, reason:"not-fake-ip", target:"47.119.137.242", hosts:["adep.top","music-reel.adep.top","www.adep.top"], ips:{"adep.top":["47.119.137.242"],"music-reel.adep.top":["47.119.137.242"],"www.adep.top":["47.119.137.242"]}}`；身份表 `output/release/2026-12-28T10-26-27-838Z/meta.json`。本轮本机未命中 fake-ip 段，启用路径（`reason=fake-ip/forced`、映射返回目标 IP）由离线门禁决策矩阵 + 真实 node 子进程断言覆盖，未在真实 release 中触发。

## 7. 残余边界（如实写明）

- **平台不回版本号 / sha**：身份核对 = chunk 名相等断言 + 源码标记 + 版本号 + 缓存头；site info 的 size/updatedAt 仅辅助观测。
- **账本比对的盲区**：①账本只在本机、gitignored，换机 / 清 `output/` 后基线丢失，verify 明确跳过该项；②账本被覆盖/清空后同样跳过；③他人在另一台机器正常发布后，本机账本与线上会不符，需 `--adopt` 认领（不是错误）；④跨主机同时发布本仓库，锁不覆盖，靠发布后复核 + 巡检发现覆盖。
- **macOS 垃圾文件随发布上传**：线上清单存在 `site/.DS_Store`（6148B，2026-12-20）。发布流程只在 meta 记 `junkFiles` 观测项，**不在发布流程里加删除逻辑**（平台侧操作，风险大于收益）。
- **functions 发布不写前端账本**：`--only functions` 跳过前端身份断言、不覆盖前端 chunk 身份记录。
- 并发发布的根因（同树并行 build/publish）由发布锁在本机单 host 兜底。
- **250 关快照基线陈旧（P1-6 门禁实测发现，预存债务）**：本机 `output/bench/snapshot-baseline.json`（2026-12-22 生成）对当前源码 250/250 关排布不一致，主树本地复跑 `marble:snapshot` 同样红（非本轮回归、非 worktree 环境差异；快照固定 seed 确定性生成，两次新鲜快照一致）。CI/门禁因基线 gitignored、缺失自动跳过该步，不拦截发布；确认排布为预期后需 `bun run marble:snapshot --write` 刷新基线。

## 8. 贴纸按需解码基线（`verify:stickers`，3/3 全绿）

慢字体竞态（woff2 延迟 2500ms）下连跑 3 次，日志在 `output/p250/stickers/run-1..3.log`：

| 轮次 | A 侧 awaited/deferred | firstFrame/allMs | A hidden | B hidden | A/B 像素差 t=8/16s | pageerror |
|---|---|---|---|---|---|---|
| 1 | 6 / 14 | 30 / 132 | 0/25 | 0/25 | 0% / 0% | 0 |
| 2 | 6 / 14 | 24 / 116 | 0/25 | 0/25 | 0% / 0% | 0 |
| 3 | 6 / 14 | 26 / 115 | 0/25 | 0/25 | 0% / 0% | 0 |

**竞态未复现（如实写明）**：本地 3/3 全绿，`__host.stickerStats` 未就绪的竞态**没有在本地复现**；不能写成「已修复竞态」。按根因可能性把断言改严，不是把「读不到」放宽成通过：
- `waitHost` 双条件：`__host.ready` **且** `typeof stickerStats === 'function'`，避免舞台重建换帧后读到旧 `contentWindow`（P2-49 竞态收口：B 侧曾在 `ensureStickers` 后读 `stickerStats` 拿到 `undefined`）。
- `ensure` / `readStats` 缺方法时**显式抛错**（`host/ensureStickers 未就绪` / `host/stickerStats 未就绪`），不返回静默空值。
- B 侧（`?stickerAll=1` 全解对照）同样挂 `pageerror` 监听并断言 0 错误；A/B t=8s / t=16s 逐像素差异 <1%（实测 0%）。
- `ensureStickers` 后重读一次 stats，断言无残留 `visible=false`。

## 9. v3.211 发布门禁并行提速（≤5 分钟目标）

- **基线**：v3.210 上线（`2027-01-01T12-41-53-444Z`）的 fullGate=**348,149ms**（无浏览器 68 步 60.7s + 浏览器 20 步 281.6s 逐同步串行），整次 `bun run release` ~6 分钟，超过用户 5 分钟目标。
- **方案（不放宽门槛、不删步骤）**：`scripts/verify/verify-all.mjs` 默认并行（`runPool`，并发默认 3，`VERIFY_ALL_JOBS` 调 1–8，`--serial` / `VERIFY_ALL_SERIAL=1` 退回串行）。带墙钟门槛的步骤独占串行：无浏览器 `verify-marble` / `verify-multi-balls` / `verify-anomaly` / `verify-ux` / `snapshot-250`；浏览器 `export-webm`（≤1.5×曲长）/ `export-twice`（首次 ≤1.5×曲长）/ `verify-render-mode-browser`（并发下曾见一次 waitMode 超时）。其余 64 个无浏览器 + 17 个浏览器步骤并发；失败判定不变（任一步非零则等已启动子进程退出后 finish(code)）。报告新增 `parallel: { enabled, jobs, phases[] }`。`publish.mjs` 写 `totalMs` + `budget(targetMs=300000, overBudget)`（超出仅 warn 不阻断），`--status` 显示最近发布 total。新增 `verify-release-parallel`（12 项静态门禁）守护并行/独占集合与发布默认不跳过 fullgate。
- **实测（2027-01-01，commit `2645d17`）**：主树完整 `verify:all`（含浏览器段）**195s**（原 348.1s）；`--no-browser` **38s**（原 ~61s）；`bun run release --dry-run`（隔离 worktree，未上传、旧线上 sha 使末尾清单门禁按预期中止）fullgate **190.6s**（unit pool 15.0s / browser pool 79.1s + 独占导出 21.1s + 43.8s + 效果模式 3.0s），从启动到发布后复核 **214s**，报告 89 步全绿（20 浏览器 + 68 无浏览器 + 1 快照跳过）；预计真发布含上传与线上复核 ~3.7 分钟（≤5 分钟目标）。

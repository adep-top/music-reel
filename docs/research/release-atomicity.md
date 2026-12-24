# 发布原子性 + 中断可恢复（P2-63）

> 口径：先量后改，不预设结论。本文记录平台侧代码事实、探针口径、两组实测窗口真值、结论取舍与已落地的可恢复改造。

## 1. 背景：本轮真实事故现场（2026-12-24，用户亲读）

1. 第一次 `bun run release` 被拒：锁内是 **pid 47846**、sha 已是新提交、起始 16:02:41Z；`ps` 查该 pid **不存在**（死进程），发布器按「存活 <20min 拒绝」不放行。
2. 清锁后第二次：`worktree 创建失败：… is a missing but already registered worktree`（`$TMPDIR/music-reel-release/worktrees/04264d27aaa7`），`git worktree add` 被残留注册顶死；人工 `rm -rf` 该目录 + `git worktree prune` 才过。
3. 第三次开始上传，中途 `SERVER_UNREACHABLE` 断掉；16:29–16:49 约 20 分钟处于「`/` 引用已是新 `index-B075e3A5.js`，`/release-manifest.json` 还是旧 4da19d8 / `index-D6IZeNpJ.js`」。当时逐字节核对线上 chunk md5 与本地一致（良性清单滞后），但同一机理下更坏的一格（引用了不存在/非 200 的 chunk）此前未被排除。
4. 第四次发布才完成，`verify:prod-markers` 全绿。

## 2. 平台侧代码事实（本轮只读，未改 `~/works/adep`）

- 我们的 release 走 `adep site deploy <builtDir> --spa`（`scripts/release/publish.mjs`），**不是** `adep publish --only frontend`。
- `packages/cli/src/hosting.ts` 的 `hostingDeploy()`：`collectSiteFiles()` 深度优先 `readdir` 遍历 → 逐文件「size 相同才拉回比 sha256，相同则 `reused`」→ **逐个串行 PUT `/api/v1/projects/:pid/files`**，最后 `PUT /hosting` 开开关。**全程没有任何删除/清理动作，也没有整目录原子切点**；`index.html` 只是 473 个文件之一，谁先落盘谁先生效。
- 服务器侧「先写后清」的 `exportFrontendSite()`（`server/domains/storage/hosting/site-export.ts`：并发 PUT 全部新文件 → `list(site/)` → `remove` 不在新集合的旧文件）只服务 `publish --only frontend` 路径，**我们 release 不走它**。这条差异顺带解释：我们的 release 路径从不删旧 hashed bundle，旧包一直堆在项目存储（2026-12-24 量 1178 文件 / 151.1MB）——**只记录，本轮不清理、不加删除**。
- 上传顺序来自 `readdir` dfs 顺序（APFS 下按名字哈希，非稳定字典序、非契约）；本轮日志里根目录文件（`release-manifest.json`、`sw.js`）是最后才传，这是当前文件系统的偶然顺序，不是承诺。
- 观察：`hostingDeploy` 增量比对在本轮两次成功发布都报「472 变更 / 0 复用」，即已存在对象的 sha256 复用未命中（每文件重新 PUT）；该行为属平台 CLI/存储口径，本轮不动，仅留痕。

## 3. 探针口径（`scripts/release/atomicity-probe.mjs`，`bun run release:atomicity-probe`）

真实发布进行中每 200ms 轮询四件事，全部 `cache: 'no-store'` + 时间戳 query 绕缓存：

1. `GET /` 引用的 index chunk 名（正则 `assets/index-*.js`）；
2. `GET /release-manifest.json` 的 `builtFrom.sha`、`chunks.index.name`、`chunks.drop.name`；
3. 被引用 index chunk 的 HTTP 状态 + content-length（`Range: bytes=0-0`；200 与 206 都算健康，404/5xx/超时 0 记非 200）；
4. `GET /sw.js` 的 `CACHE_VERSION`。

不一致窗口分段：`indexMismatch`（HTML 引用名 ≠ manifest 声明名）、`chunkBad`（被引用 chunk 非 200/206）。另记 index 改名时刻、manifest 跟上时刻。原始时序 JSONL + `summary.json` 落 `output/release-atomicity/<label>-<时间戳>/`（不入库）。

## 4. 两组实测窗口真值（2026-12-24，生产）

### 4.1 对照组（无构建差异发布，源码 bundle 名不变）

- 探针 `control`：300 采样，窗口 17:04:46–17:09:47。
- 结果：**0 段 indexMismatch**；唯一一段 3.7s 的 `chunkBad` 是首页/清单/ chunk 同时抓取失败（`indexName=null`，平台 502 风暴期的环境噪声，非引用了存在性存疑的 chunk）。
- 被引用 chunk 在所有拿到名字的样本上状态均为 206；发布两次被平台 502 中断、重试累计复用上传后，线上身份始终一致（`verify:prod-markers` 绿）。

### 4.2 真实 chunk 名变化发布（探针 `chunks`）

- 为让 bundle hash 真变，在 `web/src/App.vue` 页脚品牌 span 加了一个不可见 `data-probe="p263-b"` 标记（测完回退，不保留）。
- 探针 `chunks`：995 采样，窗口 17:31:22–17:36:22。
- index 改名：`index-B075e3A5.js` → **`index-BrzFp708.js`**（Drop：`Drop-CKGwTJVQ.js` → `Drop-xIXW5-ke.js`）。
- 不一致段：**1 段，17:32:05.793Z → 17:35:55.803Z，230s（771 采样）**，原因仅 `indexMismatch`（HTML 已是新名，manifest 仍是旧名）。
- **`chunkBadSegments = []`，`anyChunkNon200 = false`**：HTML 切到新 chunk 的第一帧（17:32:05.793）新 chunk 就已返回 206；全程**没有任何一帧引用了不存在 / 非 200 的 chunk**。
- manifest 跟上时刻：17:35:56.268Z（此时 manifest sha 同步到新提交 `1a5f7e9`，index/drop 名一致）。

### 4.3 结论（按数据，不预设）

- **本轮实测不存在「引用缺失 chunk」的窗口**：assets 目录在 dfs 顺序里先于 `index.html` 落盘，新 chunk 先就位、HTML 后切；旧 chunk 又从不被删除，旧 HTML 引用也始终有效。
  - **口径边界（不许当保证读）**：这是 **N=1 次改名发布**的观测结果，且落盘先后取决于 `readdir` 的当前顺序（§2 已声明非契约）。也就是说「HTML 不会先切到还没传完的 chunk」目前是**顺序运气**，不是平台或发布器给出的原子性保证；一旦文件系统/CLI 遍历顺序变化让 `index.html` 先落盘，同一机理仍可能出现「HTML 引用尚未到位的 chunk」。
  - **触发条件（何时必须改）**：任一次探针出现 `chunkBadSegments` 非空（HTML 引用名对应的 chunk 404/非 200），或 `indexMismatch` 之外的 `chunkStatus` 异常，即视为窗口真实存在 → 改走两段式（先只传 `assets/*` + 旧 `index.html`/`manifest`/`sw.js`，确认新 chunk 全部 200 后再传根文件）。当前数据不支持它，故本轮不做。
- 唯一被实测到的是**清单滞后**：HTML 新名已生效、`release-manifest.json` 仍是旧名，持续约 230s。这期间浏览器加载的是完整可用的新 bundle；清单只供判活/巡检/发布门禁读，不被浏览器消费，对访客无可见影响。
- 因此**本轮不做两段式部署**（先传资产、最后传 index.html/manifest/sw.js）：数据未显示需要它来消除缺失 chunk 窗口；清单滞后属平台上传顺序的既有机理，平台侧顺序本轮不许动。若未来实测出现「HTML 引用 chunk 404 / 非 200」段，再按两段式（或 SW 兜底）评估。

## 5. 已落地的可恢复改造（与窗口测量无关，按任务必做）

### 5.1 发布锁：进程指纹判活 + phase 记录

- 锁内容除 `pid` 外加 **进程启动时间 `lstart` + 命令行指纹 `command`**（macOS `ps -p <pid> -o lstart=,command=`；命令指纹取前 80 字符前缀比对）。
- 判活三态：`free` / `occupied` / `stale`。`occupied` = pid 存活 **且** lstart 与命令指纹都匹配 **且** age < 20min；任一不满足即 `stale`，分三类依据：死进程 / pid 复用（存活但指纹不符）/ 超时。**只 `kill -0` 探活，绝不 kill 持有者进程**。
- 锁内加 `phase` 字段：`baseline | worktree | build | precheck | upload | verify | done | error`，发布过程中逐步更新；中断后 `--status` 能看出停在哪一步。另留 `last-attempt.json`（锁释放后保留，被下一次 `acquireLock` 覆盖）记上次尝试阶段。

### 5.2 本发布器 worktree 残留自动清理

- 发布开始前 `pruneOwnWorktrees()`：只处理 `$TMPDIR/music-reel-release/worktrees/` 前缀、且注册项指向该前缀的 worktree；`git worktree list` 里非该前缀的一律不碰；`git worktree prune` 只兜底清理缺失项。

### 5.3 只读 `bun run release --status`

纯只读诊断（不取锁、不建 worktree、不上传），打印：

1. 锁持有者：pid / lstart / 命令 / sha / phase / 起始时刻 / 判活结论与依据；
2. 本发布器 worktree 数量与路径、是否残留；
3. 上次发布结果：`output/release/ledger.json` 最近一条 + 最新 `meta.json` 的 `verificationComplete` / `unknownItems`，以及上次尝试中止阶段；
4. 线上现状（manifest sha / chunk 名）与本地 HEAD 差异。

### 5.4 清单完整性门禁（`verify:prod-markers`）

新增判据：HTML 引用的 index chunk 必须 == manifest `chunks.index.name`，且该 chunk **200/206 + md5 与清单记录相等**。名级比对之外再加逐字节完整性校验；chunk 没抓到（环境问题）记 `unknown` 不判红。反证开关 `--simulate-stale-index-md5`（强制判 md5 不符 → exit 1），撤回后恢复 exit 0。

### 5.5 反证实测（本地真跑）

- **② 占用进程指纹匹配**：起 `sleep 300`，把其真实 pid / lstart / command 写进锁 → `--status` 判「占用中」，`release` 拒绝并打印指纹依据；全程未 kill 该进程。
- **③ pid 复用（存活但指纹不符）**：同 pid、伪造 lstart 写锁 → 判 `stale` 并抢占，打印判定依据（实测 lstart/command 两侧对照）。
- **死进程**：pid 不存在 → 判 `stale`（死进程）。
- **④ 中断可恢复**：`--simulate-abort=<phase>`（默认关闭、关闭零开销）在指定阶段抛错；`baseline` / `worktree` 两阶段实测后锁已释放、worktree 无残留、`last-attempt` 记到对应阶段；第二次发布不被残锁卡死（对照组与探针 B 均真实发布成功）。
- **⑤ 门禁反证**：`--simulate-stale-index-md5` 注入不一致 exit 1；撤回后 `verify:prod-markers` exit 0。
- **⑤' 真实字节反证（不经 `--simulate` 开关）**：把 `site/` 复制到临时目录、往 `assets/index-B075e3A5.js` 追加一行注释、用 `python3 -m http.server` 起本地站，`verify:prod-markers --base=…` 实测 **exit 1** 且报「清单完整性不符 [index]：chunk … 200 但 md5 不符（清单 3441ff14c4，线上 f07aa4ae24）」；把副本换成未篡改字节后 `indexMd5=✓`（此时仅 `sha=✗`，因为副本里是旧清单，与完整性判据无关）。说明该判据读的是真实响应字节，不是恒绿装饰。
- **⑥ 跨 TMPDIR 的 worktree 残留**：在外来路径（`/tmp/othertmp/music-reel-release/worktrees/…`）造一个「注册在、目录已删」的残留后跑 `release --dry-run`，发布前 `git worktree prune` 兜底清掉缺失项、发布正常 exit 0（`git worktree list` 只剩主工作树）。前缀内的残留由 `pruneOwnWorktrees` 显式 `remove --force`；「注册在、目录还在」的残留不会顶死发布（每次用新随机目录），只是占 TMPDIR 空间，未加删除。

## 6. 边界与未决

- 不改前端产物行为、不动 `public/marble-drop/*`（`LEVEL_VERSION=1`、`CACHE_VERSION=md-v16` 维持）；不新增 npm 依赖；不碰积分/发票；不删生产任何存储对象（旧 bundle 堆积只记录）。
- 发布仍走 `bun run release`；双推不 force；`output/` 不入库。
- 平台上传 502 本轮多次出现（失败点逐次不同，瞬态）；发布器当前未对单文件 PUT 做重试，复用已上传对象依赖平台 sha256 比对——若后续 502 成为常态，再评估发布器层重试（本轮不做）。
- 真机（iPhone / Android）导出能力矩阵与 100MB 音频上传仍记「未真机验证」，口径不变。

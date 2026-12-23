# 建台确定性收口报告（P2-49 / v3.70）

> 口径：停止判据不得依赖墙钟；同一输入必须恒产同一版；跨会话复用是第二收益、不替代确定性。方案＝**确定性预算**（不做「最少版数下限」）。基线 HEAD `2b0fa38`；快照基线 sha256 `211b99a28b0d0726a01bd54a3b4e81f10f9199c3ae0100f1e59178a968bec922`。

## 1. 改法

### 1.1 停止判据去墙钟（`public/marble-drop/js/level.js`）

- 导出 `LEVEL_VERSION = 1`（改排布/选点/选版语义就递增；布局缓存键含该版本标识）。
- `buildLevel` 的继续/停止只允许由：
  1. `tries`（按拍数的版数上限，来自 `mdPlan.dropTries`）；
  2. 连续 `staleStop`（3）版无改善；
  3. `violations === 0` 提前收；
  决定。**禁止任何 `Date.now()` / `performance.now()` 参与继续/停止判断**；墙钟只进 `lv.build.ms` 观测字段。
- 旧调用方（旧视频 config / 旧 localStorage）仍可能带 `plan.deadlineMs`：引擎忽略，并在 `lv.build.deadlineIgnored = true`（值 >0 才标 true），不改选版结果。
- 新增 `plan.lockVersion`（整数 ∈ [0, tries)）：命中布局缓存时只跑那一版；`generate(plan, ev, beats, seed0 + a*1000, dir, items)` 的 seed / 方向与全量搜索完全一致，保证像素级同布局。
- `lv.build` 字段：`tries / used / evals:[{version, violations}] / locked / version（入选版号 bestA）/ versionCap / deadlineIgnored / ms / prof`。

### 1.2 预算口径（`web/src/render/mdPlan.js` / `web/src/render/dropPick.js`）

- `dropTries` 去掉所有 `deadlineMs`：≤120 拍 24 版 / 120–240 拍 8 版 / >240 拍 6 版；选 seed 档 >120 拍 `{tries:2}`（不再靠 1200ms 超时收手）。
- `dropPick.js` 注释与 budget 类型同步去掉 deadlineMs；导出 `loadLevelModule()` 与 `getLevelVersion()`（取不到退 0）。

### 1.3 跨会话布局缓存（`web/src/pages/Drop.vue`）

- 前缀 `mr-drop-layout:`；键＝
  `mr-drop-layout:<作品 id 或 fp:句数:字数:时长>:v<LEVEL_VERSION>:<句数>:<段数>:<拍数>:<时长ms>:<配置哈希>`
  配置哈希覆盖逐句微调（lineShifts）、分段手动覆盖（Wall/prop/fx）、吸附开关与起音表条数、歌词全文。换歌词 / 换作品 / 改段落 / 改吸附 / 引擎改版立刻失效，不把旧 `camShift` 结论套到新歌词（沿用 v3.32 键口径教训）。
- 命中时跳过 `pickBestSeed` 多版比选，`data.plan.lockVersion = 缓存版号`；首建后写 `{seed, version, at}`；命中条目不回写。旧 `mr-drop-seed:` 缓存保留兜底。
- `__dropTiming` 可观测：`layoutSource: 'cache' | 'build'`、`layoutCacheKey`、`layoutVersion`、`layoutUsed`（`hit` 或失效原因）、`layoutMissReason`（`engine-version` / `song-mismatch` / `none`）。

### 1.4 确定性离线探针（`scripts/verify/verify-determinism.mjs`，`bun run verify:determinism`）

挂进 `verify:all` 非浏览器段。三档断言 × 两档夹具（52 拍/30s、312 拍/180s）：

1. **假时钟**：`Date.now` / `performance.now` 替换为每次调用 +10^9，再 `buildLevel`，与正常时钟逐字段一致；
2. **锁版复现**：全量搜索入选版号经 `lockVersion` 锁定只跑那一版，布局逐字段一致；
3. **旧字段忽略**：`plan.deadlineMs = 5000` 被忽略，`deadlineIgnored=true`，且选版结果不变。
另断言 `LEVEL_VERSION` 已导出且 ≥1。

## 2. 实证结果

### 2.1 不同负载同一输入同结果（双负载）

312 拍 / 180s 合成关，空闲 vs 8×`yes` CPU 压满各跑一次：

| 负载 | hits | secs | stickers | decals | used | version | violations | levelBuild ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 空闲 | 81 | 3 | 21 | 6 | 4 | 0 | 1 | 2134.2 |
| 8×`yes` 压满 | 81 | 3 | 21 | 6 | 4 | 0 | 1 | 4682.7 |

逐字段一致；墙钟只影响观测 ms，不影响选版。

### 2.2 压满状态复跑快照

| 运行 | 耗时 | skipped | 基线 sha | 复算 sha | 结论 |
| --- | --- | --- | --- | --- | --- |
| 空闲复算 | 166694ms | 0 | `211b99a2…bec922` | `211b99a2…bec922` | 逐字段一致 |
| 8×`yes` 压满复算 | 286689ms | 0 | `211b99a2…bec922` | `211b99a2…bec922` | 逐字段一致 |
| `verify:all` 非浏览器段内复算 | 175963ms | 0 | 同上 | 同上 | 逐字段一致 |

### 2.3 离线探针（`verify:determinism`）

- 短曲 52 拍 / 30s：假时钟版号 0 vs 0，used 1/1；锁版 `locked=true version=0 used=1`；旧 `deadlineMs` 忽略 `deadlineIgnored=true`。
- 长曲 312 拍 / 180s：假时钟版号 2 vs 2，used 6/6；锁版 `locked=true version=2 used=1`；旧 `deadlineMs` 忽略 `deadlineIgnored=true used=6`。
- `LEVEL_VERSION` v1 断言通过；探针全过。

### 2.4 长曲离线 A/B（H17 20% 红线口径）

312 拍 80 关合成夹具，stash 基线对照（去墙钟前 vs 改后，同一批输入）：

| 口径 | 基线 | 改后 | 说明 |
| --- | --- | --- | --- |
| levelBuild 中位 | 1127ms | 1040ms | **used 分布两版逐档完全一致** → 单关工作量没变，中位差异物理上只能是测量时的机器负载噪声（±10% 量级），**不能归因成「去时间化后更快」** |
| levelBuild 最大 | 4794ms | 5551ms | **真实代价体现在尾部**：最大关 +15.8%，仍 < 20% 红线 |
| used 分布 | `{1:27, 2:12, 3:3, 4:19, 5:9, 6:10}` | `{1:27, 2:12, 3:3, 4:19, 5:9, 6:10}` | 逐档一致，无「少跑几版省时间」 |

0 关漂移基线；尾部最大关 +15.8% < 20%，未触发 H17 停发条件。

**长曲真实样本本地实测**（`wav-repack-e2e --file=output/review-r7/long-180s-24bit.wav`，312 拍 / 457 hits / 10 段）：`levelBuild={tries:6, used:4, version:0, ms:3384, deadlineIgnored:false}`（第 4 版因 `staleStop` 收手），`pickMs 3720`、`stageMs 3854`、`buildMs 7595`，`rhythmSource=cache`，导出 41.75MB / 72.8s，errors `[]`——长曲 `levelBuild ≤8s`、`buildMs ≤30s` 两条门槛都有实测支撑。

单夹具 `ab-timing.mjs`：52 拍 44.9 → 72.5ms（used=1 两版同，噪声档）；312 拍 1531.8 → 1639.5ms（+7.0%，used 4 两版同，同样含负载噪声）。

### 2.5 浏览器 A/B（`drop-build-ab.mjs --fixture=312 --runs=2`）

| 变体 | levelBuild 中位 | 基线（线上 long 中位） | 判定 |
| --- | --- | --- | --- |
| A（默认） | 2411ms | 2558ms | 正常（×0.94） |
| B（`stickerAll=1`） | 2393ms | 2558ms | 正常（×0.94） |

### 2.6 缓存命中收益（同会话真实 reload）

52 拍示例作品，首建 → `page.reload()` 二次访问：

| 访问 | layoutSource | locked | levelBuild ms | stageMs | buildMs | hits | secs | stickers | decals |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 首建 | build | false | 14 | 288 | 483 | 81 | 3 | 21 | 6 |
| reload | cache | true | 9 | 218 | 237 | 81 | 3 | 21 | 6 |

`hits/secs/stickers/decals` 两版逐字段一致；命中跳过 `pickBestSeed` 比选，只跑缓存版号。

### 2.7 生产预算模式观测（`--production-budget`）

236/250 关 used < tries；0 关漂移基线；buildMs 中位 181ms、最大 6897ms（< `wav-repack-e2e` 长曲 `levelBuild.ms ≤8s` 门槛）。

### 2.8 线上冷启动实测（prod，52 拍示例作品，独立导航 ×3）

`prod-e2e.mjs --case=export` 三样本（navId 互不相同，hits 81 一致）：

| 样本 | layoutSource | layoutUsed | layoutVersion | used | levelBuild ms | buildMs |
| --- | --- | --- | --- | --- | --- | --- |
| 1 首建 | build | none | 0 | 1 | 14 | 10695（冷 GL/资源竞争） |
| 2 reload | cache | hit | 0 | 1 | 11 | 317 |
| 3 reload | cache | hit | 0 | 1 | 13 | 282 |

stage 子段判定：正常（levelBuild 中位 13ms / 基线 20ms）。缓存命中二次访问跳过 seed 比选并锁版，`buildMs` 由 10695ms 降到 317/282ms（首建墙钟主要落在 iframe 装载 + GL 冷编译，非排布搜索）。

## 3. 时间影响与结论

- **确定性是主目标**：墙钟退出停止判据后，同一输入在空闲 / 压满 / 假时钟下产出逐字段一致的布局；慢机只拉长 `levelBuild.ms` 观测值，不再把选版结果拉低。
- **性能未触红线**：长曲离线 80 关 used 分布两版逐档一致，中位 1127→1040ms 的差异属测量负载噪声（±10% 量级，非去时间化带来的提速）；真实代价在尾部，最大关 4794→5551ms（**+15.8%**），仍 < 20%。浏览器 312 夹具中位 2393–2411ms 对照线上基线 2558ms 正常；长曲真实样本本地实测 levelBuild 3384ms / buildMs 7595ms，在 ≤8s / ≤30s 门槛内。缓存命中二次访问 `levelBuild` / `stageMs` / `buildMs` 均下降。
- **残余边界**：①缓存命中前首次建台仍走完整比选，慢机 / 高负载下首次墙钟更长（只影响观测，不影响选版）；②长曲跑满版数的绝对时长风险由 e2e 长曲 `levelBuild.ms ≤8s` / `buildMs ≤30s` 断言守护；③缓存只在同作品 + 同引擎版本 + 同配置哈希命中。
- **未改动的硬约束**：240Hz 子步 / ≤2px 穿透 / violations 门槛 / 容量守卫 / `verify:fast-song-guard` 一致性；快照基线未重建（改后结果与旧基线逐字段一致）。

## 4. 线上复核结论与残余项

- 线上巡检：`functional` 35/0、`prod-e2e export` ok=true（24.28MiB / 39.9s，direct-single，stage 正常）；`capture` 出现 1 条 `three.module.min.js net::ERR_ABORTED`（同历史字体/图片 abort 同类：快速导航中止在途请求，资源本体 200 691648B 完好，非代码回归）。第二轮巡检线上带宽受限（three 9.3s / 73KB/s），按 H20 标 `skipped-by-env`，0 退出不计 PASS。
- 线上冷启动缓存命中已验证（§2.8）：首建 `build/none` → reload `cache/hit`，排布逐字段一致，levelBuild 14→11/13ms。
- **残余项**：长曲（312 拍）线上 `wav-repack-e2e` big-case 本轮因线上链路受限（three 9.5–22.9s）未复跑；离线最大关 levelBuild 5551ms、生产预算模式最大 6897ms，仍 < 8s 门槛。带宽恢复后应复跑 big-case 确认 `levelBuild.ms ≤8s` / `buildMs ≤30s`；若线上长曲 levelBuild 抬升 ≥20%，交回数字与「抬阈值 / 接受 / 别的方案」选项。

### 4.1 v3.72 收尾补丁后的线上复核（2026-12-23）

- **缓存键清单签名已上线**：线上 `Drop-*.js` 含 `icons##props` 签名拼接；`sw.js` 仍 `md-v12`（本轮只碰 `web/src`，未改 `public/marble-drop/*`，不升版）。
- **二次访问缓存命中（首轮巡检报告 `patrol-e2e-export-report.json`）**：首建 `layoutSource=build / layoutUsed=none`，`buildMs 2229ms`、`levelBuild 23ms`、hits 81；两次独立导航（navId 互不相同）`layoutSource=cache / layoutUsed=hit / layoutVersion=0`，`buildMs 357 / 313ms`、levelBuild 中位 19ms——命中跳过 seed 比选并锁版，排布逐字段一致。
- **首轮巡检（发布后平台 502 抖动）**：`functional` 34 PASS / 1 FAIL（A1 桌面路由滚动回顶 `scrollY=190`，0 console error；同轮 B1 移动端 `scrollY=0` 通过；A1 未触及的代码路径本轮未改）；`capture` 62 条错误全部为 API/资源 `http 502`（`/api/videos` `/api/repo` `/api/points` `/api/auth/me` 及在途 chunk）；`prod-e2e` 在导出上传阶段 `fatal: Failed to fetch`（502 抖动）。事后复测上述端点与 chunk 全部 `200`，判定为发布后平台网关瞬时抖动，非本轮代码回归。
- **第二轮巡检（环境受限）**：three 691,648B / 11.203s ≈ **60.3 KB/s**（复测 vendor three 49s ≈ 14.1KB/s），按 H20 标 `skipped-by-env`，functional/capture/e2e 全部跳过、0 退出、不计 PASS；带宽恢复后需补跑一轮全绿。
- **独立复核（评审侧，同日第三批，链路仍受限 three 691,648B/21.17s ≈ 32 KB/s）**：
  - 发布链核对发现线上 `Drop-*.js` 一度回退到不含清单签名的旧构建（另有并行线在同一工作树构建/发布），已从 `348914a` 重新 `adep publish --only frontend`；当前线上 `Drop-DcsJN5T7.js` 含签名拼接 `${c}##${u}` 与 `mr-drop-layout`，`sw.js` `md-v12`、`marble-drop/js/level.js` 含 `LEVEL_VERSION = 1`。
  - `functional.mjs --base=https://music-reel.adep.top --cleanup`：**35/35 PASS、errors 空**，A1 桌面路由滚动回顶 `scrollY=0`（首轮 502 时段的 A1 失败不复现）。
  - `prod-e2e --case=export`：ok=true、`errors` 空、`rhythmSource=cache`、`resultUrl` 到位、导出 35.1s / 上传 24.4s；`__dropTiming` 三次独立导航（navId 互不相同）：首建 `build/none` `buildMs 88947ms`（其中 `setLevelDetail.stickerWaitMs 69974ms`，即受限链路拉贴纸整包，`levelBuild` 仅 21ms）→ 两次 reload `cache/hit` `buildMs 622 / 350ms`、`levelBuild` 中位 18ms，hits 81 三次一致；stage 判定「正常（levelBuild 中位 18ms / 基线 20ms）」。
  - 结论：确定性收口与布局缓存在线上生效；受限链路下首建墙钟不作为回归判据（H18/H20），可比指标 `levelBuild` 正常。

## 5. 发布范围（如实记录，避免追责无据）

- 本轮发布产物 = 主线两笔 `268677d`（P2-49 主体）+ `fadcdf5`（观测收口）**叠加两笔并行线提交**：`2814fbf`（`feat(points): 游客付费后登录引导与资产保存提示`，`PointsCenter.vue` / `PointsPage.vue`）与 `50ad438`（`feat(points): 支付渠道改由 adep 平台统一启停`，`functions/_shared/payments.ts` / `functions/points.ts` / `PointsCenter.vue`）。发布时工作树已含这两笔，线上 `assets/index-*.js` 确实含 `guest-paid-login-cta`；`--only frontend` 只上传静态站点，并行线的 functions 后端变更不在本次前端发布范围。
- 这两笔 points 改动**都不是本轮 P2-49 改的**，但由本轮发布带上线；本轮未碰其功能代码，只如实记录归属。其回归 `verify:points-page` 与 `verify:points-mp` 已跑通（复跑全绿）。
- 本轮前端未碰积分/发票功能逻辑；`public/marble-drop/*` 本轮仅 `level.js` 语义变更，`CACHE_VERSION md-v11 → md-v12`；v3.72 收尾补丁只碰 `web/src`，未再改 `public/marble-drop/*`，版本维持 `md-v12`。

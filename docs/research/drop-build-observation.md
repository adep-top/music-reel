# 建台观测口径固化（P2-40 / v3.58 / 第 64 轮）

> 口径：把 P2-39 的 gated 剖析升级为**默认轻量埋点**，巡检判定从「单跑 `buildMs` 绝对值」改为「≥3 次中位 stage 子段 + 相对基线」，自动分辨「波动 vs 回归」。
> 机器可读数据：`docs/research/drop-build-observation.json`；离线/浏览器原始夹具在 `output/bench/`（gitignored，不入库）。

## 1. 背景与问题

P2-39 复核发现：线上 312 拍 `buildMs` 报 10.5 / 26.2 / 23.7s，另跑又出 44.3 / 20.8s，而 `levelBuild.ms` 始终 2541–2668ms；52 拍控制组 `levelBuild` 20→14ms，但 `stageMs` 756→2781ms。抬升全在「iframe 装载 + three 解析 + GL/着色器编译」，但**没有自动手段分辨「这次是波动还是回归」**。原 `prod-e2e` 硬断言 `buildMs ≤12000ms` 本身是 flaky 源：headless SwiftShader 冷编译 + 资源竞争可把 `buildMs` 抬到 20–44s，而 `levelBuild` 稳定 2.55s，绝对值门槛分不出波动与退化。

## 2. 观测口径

### 2.1 六段拆分（`__dropTiming.stage`，不依赖 `?profile=1`）

| 子段 | 含义 |
| --- | --- |
| `iframeBoot` | iframe 文档装载 → 宿主就绪 |
| `libParse` | three + 引擎脚本下载/解析/编译 |
| `glInit` | GL 上下文 + 着色器编译（Stage 构造） |
| `levelBuild` | `buildLevel` tries 循环 |
| `setLevel` | 几何/字体等待/贴纸等待（`setLevelDetail` 细分 `geo/fontWait/stickerWait`） |
| `other` | 对账残差（跨时钟缝隙等，\|六段和 − stageMs\| < 5% 落这里） |

**约束**：六段之和必须对回 `stageMs`（残差落 `other`）；取不到写 `null`（禁止 0 / `NaN`）；埋点整体 try/catch 静默，异常不影响建台；只用 `performance.now()` 差值，不做高频采样、不上报网络、不新增阻塞请求。跨 iframe 时间基准各自对齐（iframe 内部条目只在 iframe 时钟内相减，跨时钟缝隙落 `other`）。`?profile=1` 的逐版明细语义保留、不合并；默认 `profile:null`。

### 2.2 判定模型

`scripts/review/drop-build-observe.mjs`（`median/pickClass/classifyStage/formatVerdict`）+ 仓内基线 `drop-build-baseline.json`：

| 档 | 条件 | levelBuild 中位基线 | 回归比 | 环境带 |
| --- | --- | --- | --- | --- |
| short | beats ≤ 120 | 20ms | 1.9 | iframeBoot 2000ms / glInit 2500ms |
| long | beats > 120 | 2558ms | 1.9 | iframeBoot 2000ms / glInit 2500ms |

三分类：
- **`regression`**：`levelBuild` 中位 > 基线中位 × 1.9（真回归）；
- **`environment`**：`levelBuild` 未退化，但 `iframeBoot`/`glInit` 中位超环境带（冷缓存 / headless GL 编译，不报警）；
- **`ok`**：levelBuild 在基线 ×1.9 内且无环境带越界；
- **`unknown`**：levelBuild 或 stage 字段缺失，本轮不报警。

判定结论落 report json 与 `patrol-summary.json` 的 `stageVerdict/stageSegments/stageSamples`，输出一行中文「stage 子段：正常 / 退化（哪一段）/ 环境」。

### 2.3 单跑绝对值门槛降级为卡死守卫

- 原断言 `buildMs ≤12000ms` → 现仅保留 **90s 卡死守卫**（`buildMs >90000ms` 才 fail）。
- **为什么不是把阈值调大蒙过去**：headless 冷 GL/资源竞争对 `buildMs` 的抬升是环境性、不可控的，调大阈值只会把真回归也放过去；退化只认 `levelBuild` 中位（纯建台逻辑时长，不受 GL/网络影响）。`iframeBoot/glInit` 抬升归环境，不报警。

### 2.4 采样独立性

每次采样必须是独立文档导航：`navId`（`performance.timeOrigin`）三次互不相同，任一重复即判 reload 未生效、直接失败，不得把同一份 timing 重复计为 3 个样本。

## 3. 线上实测（prod，禁 SW 冷 context，2026-12-22）

探针访客测后已清理（DB `mr-*`/`v_*` 计数 0）。

### 3.1 52 拍（hits 81 / sections 3 / used 1 / violations 0）

| run | buildMs | stageMs | iframeBoot | libParse | glInit | levelBuild | setLevel | other | fontWait |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 49132 | 48923 | 12188 | 29 | 43 | 19 | 36517 | 126 | 36483 |
| 2 | 24809 | 24590 | 5356 | 26 | 44 | 13 | 19017 | 133 | 18980 |
| 3 | 2062 | 1863 | 86 | 41 | 36 | 12 | 1554 | 133 | 1525 |

`levelBuild` 中位 **13ms**（基线 20，×0.65）；summary verdict = **environment**（iframeBoot 中位 5356ms 超环境带，不报警）。

### 3.2 312 拍（hits 485 / sections 9 / used 5 / violations 3）

| run | buildMs | stageMs | iframeBoot | libParse | glInit | levelBuild | setLevel | other | fontWait |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 21691 | 18620 | 4516 | 64 | 45 | 2560 | 11185 | 248 | 11143 |
| 2 | 10601 | 7859 | 1077 | 33 | 35 | 2605 | 3866 | 242 | 3840 |
| 3 | 41794 | 38784 | 8336 | 27 | 33 | 2668 | 27489 | 232 | 27449 |

`levelBuild` 中位 **2605ms**（基线 2558，×1.02，无回归）；summary verdict = **environment**（iframeBoot 中位 4516ms 超环境带，levelBuild 未退化）。

**观察**：headless 下 `setLevel.fontWaitMs` 是 setLevel 主要成分；iframeBoot / fontWait 随冷 GL、资源竞争大幅波动，levelBuild 稳定。`prefetch.record=matched`、`wastedBytes=0`。

## 4. 本地夹具 A/B（dev 5173 warm，同会话交错）

`bun run ab:stage -- --runs=3 --fixture=312`（`--url` 指线上作品页；`--variantA/--variantB` 传变体 query，默认 A 空、B `stickerAll=1`；`--out` 落 json）。

| 夹具 | 变体 | buildMs | stageMs | levelBuild | iframeBoot | libParse | glInit | setLevel | other |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 52 | A | 198 | 233 | 11 | 2.4 | 31.8 | 23.6 | 9.1 | 95.1 |
| 52 | B | 183 | 216 | 75 | 2.6 | 30.2 | 21.2 | 8.5 | 73.0 |
| 120 | A | 197 | 230 | 58 | 3.4 | 30.6 | 21.0 | 9.1 | 109.9 |
| 120 | B | 198 | 234 | 61 | 1.9 | 30.2 | 21.1 | 8.0 | 105.7 |
| 312 | A | 1964 | 1997 | 1751 | 2.3 | 30.5 | 21.6 | 16.3 | 188.1 |
| 312 | B | 2182 | 2218 | 1953 | 2.0 | 33.1 | 20.7 | 11.3 | 190.8 |

### 4.1 夹具伪迹警告（重要）

本地合成夹具的 `levelBuild` 随种子起伏：52 拍 A 组 `[11, 10, 169]`，120 夹具 58/61 超 short 基线 20×1.9=38ms。这是**夹具伪迹**（随机种子偏重），不是回归。**巡检基线判定不得被本地夹具触发**；夹具 verdict 仅作对照参考，不作巡检回归信号。

## 5. 两处 bug 修复

1. **时钟口径**：初版误用父页时钟减 iframe navigation/resource 条目，导致 `libParse` 虚高（>stageMs）。改为 iframe 时钟内相减（`readyAtIframe = win.performance.now()`），跨时钟缝隙落 `other`。
2. **reload 假样本**：同 hash URL 的 `page.goto` 只触发 hashchange、不重载文档，3 个样本会是同一份 `__dropTiming`，中位判据失去吸收噪声的意义。改为显式 `page.reload()`，并加 `navId` 互不相同硬断言。

## 6. 质量复核与版本

- 250 关离线快照复跑 `output/bench/snapshot-after-p240.json`，sha256 `211b99a28b0d0726a01bd54a3b4e81f10f9199c3ae0100f1e59178a968bec922`，与 `snapshot-baseline.json` 逐字段一致（hits/secs/stickers/decals，0 关差异）。
- 改 `public/marble-drop/host.html` + `js/scene.js` → `sw.js` `CACHE_VERSION md-v10 → md-v11`；线上 `sw.js` 已 curl 核对为 `md-v11`。
- 回归：`verify:drop` 22、`verify:auto:e2e` 21、`verify:auto` 38、`verify:marble`、`verify:stickers`、`verify:drop:calib` 32、`verify:align` 75、`verify:no-tts` 14、`verify:ai`、`stickers:check` 20、`font:check` 全绿；`prod-e2e` 三样本 `navId` 互不相同，判定行落 `patrol-summary.json`。

## 7. 边界与遗留

- **`patrol:prod:quick` 带宽恢复后复跑已全绿（2026-12-23，`output/patrol/20261222-172622/patrol-summary.json`）**：functional 35/35、capture 21 图、prod-e2e export `ok=true`（**1005 帧** / 25,460,721B ≈24.28MiB / 33.53s，render 11.4s / upload 24.2s，帧数 ffprobe `nb_frames` 实测），errors 0。stage 判定正常（short · 52 拍）：`levelBuild` 中位 **11ms**（基线 20ms，采样 11/12/11），iframeBoot 8.7ms / glInit 25.5ms 均在环境带内；`navId` 三次互不相同。此前观测窗口平台静态带宽抖动（vendor three 691KB curl 35–47s ≈15KB/s、`networkidle` 30s 超时）为平台托管带宽问题，非代码回归；恢复后 three.module.min.js 691,648B / 1.38s ≈500KB/s。
- **`ab:stage` 夹具复跑（2026-12-23，本地 dev，每变体 2 次）**：312 拍 A 中位 2363ms / B 2349.5ms（基线 2558，×0.92 内无回归）；52 拍 A 41.5ms / B 39ms，慢样本 67/65ms 为本地夹具种子伪迹（见 §4.1），线上 patrol 52 拍 `levelBuild` 中位 11ms 正常。明细见 `docs/research/fast-song-guard-ux.md` §6.2 与 `output/bench/ab-stage-{52,312}-p241.json`。
- **可比口径纪律**：跨时段 `buildMs/stageMs` 绝对值不可比；可比只有 `levelBuild.ms` 与同会话交错 A/B。

# 贴纸主题可预测性统计（P2-37 · v3.53 闸门评估）

> 离线脚本：`scripts/build/theme-predict-stats.mjs`（只读 level.js / mdPlan.js / icons 清单与整包字节，不联网）。样本 250 关（拍数 52 / 120 / 312，跳过 0 关）。
> 无线上/真实作品样本：prod 作品库按访客隔离，匿名访问返回空；本地 sim 残留以夹具为主、无可用歌词+节拍样本。结论仅基于离线 250 关 POOL 样本。

## 1. 闸门指标（三类口径分开）

- **严格命中率（A ⊆ P，每关全部主题都对）**：250/250 = **100.0%**。
- **主题级 precision / recall（宏平均）**：precision **100.0%**、recall **100.0%**；预测主题 340 次、实际主题 340 次、交集 340 次。
- **字节加权 precision / recall**：precision **100.0%**、recall **100.0%**；预测字节 186813340B、实际字节 186813340B、交集字节 186813340B。

## 2. 分拍数档

| 拍数 | 关数 | 严格命中率 | precision | recall | 浪费字节/关 |
|---|---|---|---|---|---|
| 52 | 90 | 100.0% | 100.0% | 100.0% | 0B |
| 120 | 80 | 100.0% | 100.0% | 100.0% | 0B |
| 312 | 80 | 100.0% | 100.0% | 100.0% | 0B |

## 3. 浪费口径

- 预测了但实际没用上的字节合计 **0B**，均值 **0B/关**；0/250 关存在预测浪费。

## 4. 主题频次（实际用到的关数 / 预测浪费的关数）

- **music**：实际 101 关 / 浪费 0 关（pack 496510B）
- **stage**：实际 12 关 / 浪费 0 关（pack 552443B）
- **love**：实际 10 关 / 浪费 0 关（pack 465276B）
- **heartbreak**：实际 13 关 / 浪费 0 关（pack 461228B）
- **rain**：实际 12 关 / 浪费 0 关（pack 575035B）
- **sunny**：实际 13 关 / 浪费 0 关（pack 479628B）
- **night**：实际 10 关 / 浪费 0 关（pack 523772B）
- **sea**：实际 13 关 / 浪费 0 关（pack 516964B）
- **winter**：实际 13 关 / 浪费 0 关（pack 619027B）
- **autumn**：实际 13 关 / 浪费 0 关（pack 599652B）
- **spring**：实际 15 关 / 浪费 0 关（pack 606036B）
- **campus**：实际 12 关 / 浪费 0 关（pack 548952B）
- **city**：实际 10 关 / 浪费 0 关（pack 587780B）
- **travel**：实际 12 关 / 浪费 0 关（pack 570771B）
- **home**：实际 15 关 / 浪费 0 关（pack 684620B）
- **guofeng**：实际 15 关 / 浪费 0 关（pack 645207B）
- **dream**：实际 12 关 / 浪费 0 关（pack 620576B）
- **animals**：实际 12 关 / 浪费 0 关（pack 548784B）
- **toys**：实际 12 关 / 浪费 0 关（pack 621473B）
- **food**：实际 15 关 / 浪费 0 关（pack 573914B）

## 5. 闸门结论

**判定：✅ 可全量预取**

- 严格命中率 100.0% ≥80%：主题集合可由建台前数据预测，可全量预取预测主题 pack。

## 6. 口径与局限

- **100% 是构造等价，不是真实分布命中率**：预测器与实际关卡都来自同一份 buildDropData 纯函数，给定 lines + rhythm + durationMs 主题集合必然一致，所以离线严格命中率恒为 100%；这个数字证明的是「主题分配是确定性纯函数、建台前输入齐备即可复算」，**不能**刻画真实歌词分布下的预测漂移。
- 预测器复用 buildDropData 同一份实现（scoreThemes / pickTheme / 分段规则），未复制关键词表；预测输入仅歌词行 + 节拍 + 时长（建台前可得）。
- 离线 POOL 短语按关键词构造，关键词密度高于真实口语化歌词；真实歌词关键词稀疏时会落到兜底主题（ranked / CYCLE），预测器同样计算该兜底，但离线样本无法覆盖「歌词在预测后被改写 / 手动分段覆盖」的分歧。
- 主题归属与 seed 无关（seed 只影响道具轮换游标与球色），离线实测主题集合不随 seed 变。
- 真实世界的预测偏差由线上 __dropTiming.prefetch（predicted / actual / hitThemes / wastedThemes / wastedBytes）持续对照度量；若线上 wastedBytes 持续偏高，应回退为不预取。

## 7. durationMs 敏感性扫描（P2-37 收口）

> 同一份歌词 + 节拍，预测侧 durationMs 相对实际值取不同系数（以及缺值落 30000 的极端）；段边界随时长挪动，段数/主题集合可能随之变化。下表统计主题集合相对基线（×1.0）变了几关、各增/减几个主题、浪费字节（预测了基线实际没用的）与漏预测字节（基线实际没预测到的）。

| 时长系数 | 关数 | 主题集合变化关数 | 变化率 | 新增主题合计 | 移除主题合计 | 浪费字节 | 漏预测字节 |
|---|---|---|---|---|---|---|---|
| ×0.9 | 250 | 62 | 24.8% | 62 | 0 | 30783620B | 0B |
| ×0.95 | 250 | 0 | 0.0% | 0 | 0 | 0B | 0B |
| ×1 | 250 | 0 | 0.0% | 0 | 0 | 0B | 0B |
| ×1.05 | 250 | 0 | 0.0% | 0 | 0 | 0B | 0B |
| ×1.1 | 250 | 0 | 0.0% | 0 | 0 | 0B | 0B |
| 缺值落 30000 | 250 | 46 | 18.4% | 38 | 8 | 18867380B | 3972080B |

- 取值口径对齐：Composer 预取只信入库 song.durationMs（缺省 30000），与 Drop 侧 song.durationMs || video.durationMs || 30000 同一优先级；不再用本地 fileDurMs 估算顶替 Drop 看不到的时长。
- 预测记录带 predictedDurationMs 便于线上对照；进纸墙后改歌词 / 拖句 / 重新切段导致主题漂移，预取那包计入 wastedBytes 观测，不做二次预取。

## 8. 浏览器实测（本地 dev 5173 / prod，冷 context、block SW）

> 本节为手工维护的实测记录（脚本 `--write-md` 只重生成 §1–§7，不覆盖本节）。

### 8.1 52 拍示例（本地，hit/miss 各 ×3）

- **hit**：预取空闲段 `night.json` 606B @1.407–1.490s、`night.bin` 523,166B @1.408–1.492s；`buildMs 624/523/492`、`stageMs 362/305/287`、`pickMs 247/206/193`、`firstFrameMs 69/64/56`；`predicted=actual=["night"]`、`hitThemes=["night"]`、`wastedBytes=0`。
- **miss**：引擎按需 `night.bin` @2.245–2.274s；`buildMs 501/506/497`、`stageMs 290/296/287`、`firstFrameMs 58/58/56`。
- 本地 dev 网络快，两组 `buildMs`/`firstFrameMs` 差距小；hit 组 `buildMs` 略高于 miss（624/523/492 vs 501/506/497）属快网噪声，不构成预取拖慢的证据。

### 8.2 52 拍示例（prod，禁 SW 冷 context ×3，访客已清理 8/8/8）

- **命中组**：`buildMs 1197/1058/952`（均值 1069）、`stageMs 969/730/749`（816）、`pickMs 201/273/194`、`firstFrameMs 26/28/23`、`allMs 125/126/115`；`night.json` 606B @3.27–4.29s、`night.bin` 523,166B @3.30–4.94s，纸墙段缓存再校验 @5.66–9.12s（body 走缓存）；`wastedBytes=0`。
- **未命中组**：`buildMs 1674/1634/1434`（均值 1581）、`stageMs 1476/1436/1195`（1369）、`pickMs 188/190/227`、`firstFrameMs 808/1212/377`、`allMs 900/null/477`；`night.bin` 523,166B @3.00–3.17s 冷下。
- 对照 v3.52 基线 `buildMs 1566/1755/1953`（均值 1758）：命中组均值 **−39.2%**，未命中组 −10.1% 同档；首帧贴纸命中 23–28ms vs 未命中 377–1212ms；miss run2 `allMs=null`（二级解码时序字段缺一次，best-effort 口径内）。

### 8.3 300 拍长曲夹具（本地，180s / 150 字 / 300 拍 / 9 段，hit/miss 各 ×3）

- 预测主题：`night` + `music`（2 个）；hit 组预取 `night.json` 606B + `night.bin` 523,166B + `music.json` 590B + `music.bin` 495,920B ≈ **1,020,282B**（空闲段 @1.58–1.72s）。
- **hit**：`buildMs 10955/10962/10838`（均值 10918）、`pickMs 4916/5017/4896`（4943）、`stageMs 6028/5933/5928`（5963）、`firstFrameMs 39/78/76`（64.3）；`record=matched`、`predicted=actual=["night","music"]`、`wastedBytes=0`。
- **miss**：`buildMs 11635/11260/11037`（均值 11311）、`pickMs 5265/4891/4991`（5049）、`stageMs 6355/6357/6036`（6249）、`firstFrameMs 49/89/73`（70.3）；`record=none`；drop-stage 观测到 night 包冷下，music 尾奏包在快照窗内未被引擎请求。
- 差值（hit − miss）：`buildMs` −393ms（**−3.5%**）、`stageMs` −286ms（**−4.6%**）、`firstFrameMs` −6ms（本地快网，差距不显著）。
- 现状备注：本关 `music` 为尾奏段（170.57s 起），贴纸未在引擎落地、引擎未请求 music 包；按段主题预测抓到的 music 包在本关属潜在浪费，离线口径不可见，线上以 `prefetch.actual`/`wastedBytes` 持续观测；本轮不改引擎排布。

### 8.4 不预取边界（真实现状）

- **纯音乐 / 无歌词**（`lines` 空）：`predictThemes` 返回空，**不预取**；空记录落窗供 Drop 对照（`record=matched`、`predicted=[]`），避免读到上一首残留。
- **进纸墙后改歌词 / 拖句 / 重新切段**：主题可能漂移，预取那一包计入 `wastedBytes` 观测，不当缺陷、**不做二次预取**。
- **saveData / 2G**：`warmupBlocked()` 跳过，不预取。
- **跨作品残留防护**：记录带身份 key（`song:<id>`，缺 id 退 `fp:<句数>:<歌词总长>:<时长>` 指纹）；Drop 侧 key 不匹配记 `record='stale'`（predicted=[]、wastedBytes=0），无记录记 `record='none'`，匹配记 `record='matched'`。

### 8.5 300 拍长曲夹具（线上 prod，禁 SW 冷 context ×3，312 拍 / 485 命中 / 9 段，访客已清理 6/6）

- **命中组**（真实上传长曲 + showSong 触发预取）：`buildMs 6540/6181/6153`（均值 6291）、`pickMs 2940/2722/2749`（2804）、`stageMs 3589/3447/3397`（3478）、`firstFrameMs 34/29/30`（31）；`record=matched`、`predicted=actual=["night","music"]`、`wastedBytes=0`。预取空闲段 `night.json` 606B + `night.bin` 523,166B + `music.json` 590B + `music.bin` 495,920B ≈ **1,020,282B**（@5.81–9.43s）。
- **未命中组**（`?noPrefetchStickers=1` 上传同一长曲）：`buildMs 6779/6698/6701`（均值 6726）、`pickMs 2712/2729/2725`（2722）、`stageMs 4058/3960/3966`（3995）、`firstFrameMs 356/748/638`（580.7）；`record=none`。drop-stage 观测到 night 包冷下（523,772B）；miss run1 同时下 music 包（495,920B @12.52s），run2/3 music 包在快照窗内未被请求（二级解码延后，best-effort 口径内）。
- 差值（hit − miss）：`buildMs` −435ms（**−6.5%**）、`stageMs` −517ms（**−12.9%**）、`firstFrameMs` −550ms（31 vs 581）；pickMs 两组接近（2804 vs 2722，快网噪声）。
- 与本地长曲对照：线上 stageMs 预取收益更明显（本地 −4.6%、线上 −12.9%）；首帧贴纸命中 29–34ms vs 未命中 356–748ms。


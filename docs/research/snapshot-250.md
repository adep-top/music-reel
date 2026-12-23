# 250 关离线排布一致性快照（P2-48 / v3.69，返工修正确定性口径）

> 配套脚本：`scripts/build/snapshot-250.mjs`（npm `marble:snapshot`）。
> 边界：本轮只改 `scripts/**` + 文档 + `package.json`；未动 `web/src/*`、`public/marble-drop/*`；`CACHE_VERSION` 维持 `md-v11`；未发布。

## 1. 口径与样本

- **250 关全部为「程序合成句」**，不代表真实歌词分布：
  - 52 拍 / 30s × 90 例、120 拍 / 70s × 80 例、312 拍 / 180s × 80 例（合计 250）；
  - `seed = k + 1`，句数 `nLines = 4 + k % 4`；主题词取自内置 40 条池；
  - 每关走 `mdPlan.js` `buildDropData` → `level.js` `buildLevel`，抽 `beats / T0 / T1 / loop / hits / secs / stickers / decals`（坐标/尺寸保留 4 位小数，与历史基线同口径）。
- **与 H17 的关系**：H17 要求「任何建台提速不得以排布质量为代价」。排布一致性必须用本脚本复算、逐字段比对基线，**不能只用「`web/src`/`public` 零 diff」佐证**——零 diff 只能证明没改文件，证明不了 `buildLevel` 输出未变（依赖版本、缓存、机器速度都可能影响）。
- **基线位置**：`output/bench/snapshot-baseline.json`。`output/` 已 gitignore，基线随产物不入库；历史交叉件 `snapshot-after.json` / `snapshot-after-p240.json` / `snapshot-after-instr.json` 与本基线同 sha。

## 2. 确定性口径（P2-48 返工修正）

### 2.1 旧基线在长曲档存在 deadline 依赖（实测事实，不美化）

`level.js` 的 `buildLevel` 有 `plan.deadlineMs` 硬时间预算（`mdPlan.dropTries`：≤120 拍 `{tries:24,deadline:0}`、120–240 拍 `{tries:8,deadlineMs:3500}`、>240 拍 `{tries:6,deadlineMs:5000}`），提前停在更少的版本时 `used < tries`。**`used` 取决于机器快慢**：同一曲子在不同机器 / 不同负载下会漂移。

实测（探针 `output/p248-probe/level243.mjs`，#243 / 312 拍）：

```
plan 预算：tries=6 deadlineMs=5000
生产预算 #1：used=4/6 buildMs=6103 decals[16].x=-0.0140 violations=5
生产预算 #2：used=4/6 buildMs=6116 decals[16].x=-0.0140 violations=5
生产预算 #3：used=5/6 buildMs=6975 decals[16].x=-35.9970 violations=4
禁用 deadline #1：used=6/6 buildMs=8136 decals[16].x=-35.9970 violations=4
禁用 deadline #2：used=6/6 buildMs=6627 decals[16].x=-35.9970 violations=4
```

- 基线 `decals[16].x=-35.997` 是「跑满 tries」的结果；慢一拍的机器只跑 4 版 → 落到更差的一版（violations 4→5，decal x 移动 36px）。
- 手工复跑旧口径：**1/250 关漂移（#243，514 处字段差异，全为 `decals[*].x/y`）**，例如 `decals[16]: 旧={"text":"记得关注","x":-35.997,…} → 新={"text":"记得关注","x":-0.014,…}`。历史上「sha 一致」有一部分是机器快、deadline 没触发的运气。

### 2.2 门禁口径：时间预算出局，只钉排布搜索结果

- 默认 `buildSnapshot()` 里 `data.plan.deadlineMs = 0`：wall-clock 预算不参与搜索，保留 `tries` / `staleStop` 语义；快照内容不再依赖机器快慢。注释写明该口径理由。
- 按实测，禁用 deadline 的结果**等于**旧基线 `211b99a2…bec922`（基线本就是跑满 tries 的产物），不需要重建基线。
- **两次连跑复算均与基线一致**：

| 轮次 | 关数 | skipped | 基线 sha | 复算 sha | 耗时 |
| --- | --- | --- | --- | --- | --- |
| 第 1 次 | 250 | 0 | `211b99a2…bec922` | `211b99a2…bec922` | 296.1s（与构建并发、CPU 争抢） |
| 第 2 次 | 250 | 0 | `211b99a2…bec922` | `211b99a2…bec922` | 171.8s |

- 成本如实记录：禁用 deadline 后长曲跑满 tries，整轮比「带生产预算」慢（本机生产预算档中位 81ms / 最大 3553ms，整轮 175.9s；确定性口径整轮 171.8–296.1s，视 CPU 负载）。

## 3. `--production-budget` 信息模式（产品侧观测口，不参与断言）

`bun run marble:snapshot --production-budget`：保留 mdPlan 真实预算，逐关记录 `used/tries/buildMs/violations`，汇总「`used < tries` 的关数 / 关号 / 其中与基线不同的关号」，退出 0、不报错。

本机本轮实测（与基线逐字段比对）：

- `used < tries`：**236 / 250** 关；其中**与基线排布不同：0 关**。
- 312 拍档：多数 `used=3–5/6`，buildMs 中位 81ms、最大 3553ms；#243 本机 `used=6/6`，未漂移。
- 说明：236 关早停里绝大多数是 52 拍档 `staleStop`（连续 3 版无改善）触发，不是 deadline；长曲档的 deadline 早停才是慢机掉排布的风险点（见 `known-limits.md` §3）。

## 4. 用法

```bash
bun run marble:snapshot                 # 确定性只读校验（deadlineMs=0）：sha256 + 逐字段比对基线；不一致非零退出
bun run marble:snapshot --write         # 显式更新基线（写前打印 当前 sha / 新 sha / 差异关数）
bun run marble:snapshot --production-budget  # 信息模式：真实预算观测，退出 0
bun run marble:snapshot --baseline <path> [--out <path>]   # 路径按 cwd 解析
```

- 不一致时按「关号 → 字段 → 数组下标」定位：标量 `beats/T0/T1/loop`；数组 `hits/secs/stickers/decals` 定位到第几条，打印旧值 / 新值；末尾汇总「差异关数 + 差异字段计数」。
- 脚本不静默覆盖：没带 `--write` 只比对、不写文件。

## 5. 已知缺口

- 样本是程序合成句，不覆盖真实歌词分布；真实排布质量由线上 `wastedThemes/missedThemes` 与 `prod-e2e` 观测兜底。
- 仓内快照基线本身不入库（`output/` gitignore）；新环境首次需要先在已知一致的版本上 `--write` 落基线，或从发布物料取回基线件。**CI 行为（v3.73）**：`verify:all` 在基线缺失时自动跳过 `marble:snapshot` 并打印提示（CI 无基线，不再复算 ~348s 后 exit 2），本地有基线时照旧强制跑；`--with-snapshot` 可强制；`MARBLE_SNAPSHOT_BASELINE` 可覆盖基线路径。
- 长曲 `deadlineMs` 在慢机可能落到更低 tries 版本（violations 上升）；本轮未改预算，遗留候选 P2-49（是否加「最少版数下限」/ 跨会话复用），等拍板。

# 250 关离线排布一致性快照（P2-48 / v3.69）

> 配套脚本：`scripts/build/snapshot-250.mjs`（npm `marble:snapshot`）。
> 边界：本轮只改 `scripts/**` + 文档 + `package.json`；未动 `web/src/*`、`public/marble-drop/*`；`CACHE_VERSION` 维持 `md-v11`；未发布。

## 1. 口径与样本

- **250 关全部为程序合成句**，不代表真实歌词分布：
  - 52 拍 / 30s × 90 例、120 拍 / 70s × 80 例、312 拍 / 180s × 80 例（合计 250）；
  - `seed = k + 1`，句数 `nLines = 4 + k % 4`；主题词取自内置 40 条池；
  - 每关走 `mdPlan.js` `buildDropData` → `level.js` `buildLevel`，抽 `beats / T0 / T1 / loop / hits / secs / stickers / decals`（坐标/尺寸保留 4 位小数，与历史基线同口径）。
- **与 H17 的关系**：H17 要求「任何建台提速不得以排布质量为代价」。排布一致性必须用本脚本复算、逐字段比对基线，**不能只用「`web/src`/`public` 零 diff」佐证**——零 diff 只能证明没改文件，证明不了 `buildLevel` 输出未变（依赖版本、缓存、顺序都可能影响）。
- **基线位置**：`output/bench/snapshot-baseline.json`。`output/` 已 gitignore，基线随产物不入库；历史交叉件 `snapshot-after.json` / `snapshot-after-p240.json` / `snapshot-after-instr.json` 与本基线同 sha。

## 2. 用法

```bash
bun run marble:snapshot                 # 默认只读校验：复算 250 关，整文件 sha256 对基线；不一致逐字段打印差异，非零退出
bun run marble:snapshot --write         # 显式覆盖基线（写前打印 当前 sha / 新 sha / 差异关数）
bun run marble:snapshot --baseline <path> --out <path>   # 自定义基线/产物路径（路径按 cwd 解析，绝对路径原样）
```

- 不一致时按「关号 → 字段 → 数组下标」定位：标量 `beats/T0/T1/loop`；数组 `hits/secs/stickers/decals` 定位到第几条，打印旧值 / 新值；末尾汇总「差异关数 + 差异字段计数」。
- 脚本不静默覆盖：没带 `--write` 只比对、不写文件。

## 3. 自证结果

### 3.1 干净环境复算（与基线一致）

| 项 | 值 |
| --- | --- |
| 关数 | 250 |
| skipped | 0 |
| 基线 sha256 | `211b99a28b0d0726a01bd54a3b4e81f10f9199c3ae0100f1e59178a968bec922` |
| 复算 sha256 | `211b99a2…bec922`（逐字段一致） |
| 耗时 | 160.2s（首跑）/ 183.3s（`verify:all` 段内，纯 CPU） |

### 3.2 故意改常量反证（`level.js` `G` 28 → 29）

改一处重力常量后重跑，脚本**不只报 hash 不同**，而是逐关逐字段定位：

```
复算完成：250 关，skipped 0，耗时 169230ms
基线 sha256：211b99a28b0d0726a01bd54a3b4e81f10f9199c3ae0100f1e59178a968bec922
复算 sha256：5e6aa9e2df39e745585dd0105ae344cb0fb3e479c7f34609813448ff70d39729

关 #0（beats=52）90 处差异：
  - hits[0]: 旧={"t":0.6,"x":8.2623,"y":-2.2339,"prop":"piano","sec":0} → 新={"t":0.6,"x":8.428,"y":-2.3141,"prop":"piano","sec":0}
  - hits[1]: 旧={"t":0.8885,"x":9.2143,"y":-2.508,"prop":"piano","sec":0} → 新={"t":0.8885,"x":9.38,"y":-2.5882,"prop":"piano","sec":0}
  - hits[2]: 旧={"t":1.177,"x":10.1664,"y":-2.782,"prop":"piano","sec":0} → 新={"t":1.177,"x":10.3321,"y":-2.8623,"prop":"piano","sec":0}
  - hits[3]: 旧={"t":1.754,"x":6.8843,"y":-3.332,"prop":"piano","sec":0} → 新={"t":1.754,"x":7.05,"y":-3.4123,"prop":"piano","sec":0}
  …（secs / stickers / decals 同口径逐条定位）

━━━ 汇总 ━━━
差异关数：250（关 #0, 1, 2, 3, …）
差异字段计数：65311
✗ 快照与基线不一致（未带 --write，未覆盖基线）
```

- 反证通过：差异可定位到具体关、具体字段、数组下标与旧/新值，不是只抛一个 hash 不匹配。
- 还原：`git checkout -- public/marble-drop/js/level.js`，`git diff -- public/` 为空，`G` 回到 28，`CACHE_VERSION` 保持 `md-v11`（还原后不算改引擎，不升版）。
- 说明：受纯 CPU 成本约束（每轮 ~160–183s），还原后未再跑一轮满 250 关；前置干净跑的复算 sha 已与基线一致，且还原为字节级回到 HEAD 文件。

## 4. 成本与挂载取舍

- 250 关离线建台纯 CPU ~160–183s，`verify:marble` 是 2s 级纯函数夹具回归，故快照**挂在 `verify:all` 非浏览器段默认跑**（`verify-all.mjs` 紧随 `verify:marble` 之后），不塞进 `verify:marble` 拖慢其秒级反馈。
- CI / 本地 `verify:all -- --no-browser` 会带上这 ~3 分钟；若后续要压 CI 时长，可再评估拆成独立门禁步骤，但 H17 口径不变：建台/布局改动后必须复算对基线。

## 5. 已知缺口

- 样本是程序合成句，不覆盖真实歌词分布；真实排布质量由线上 `wastedThemes/missedThemes` 与 `prod-e2e` 观测兜底。
- 仓内快照基线本身不入库（`output/` gitignore）；新环境首次需要先在已知一致的版本上 `--write` 落基线，或从发布物料取回基线件。

# 巡检「带宽受限不得判为代码失败」改造（v3.61 / 第 67 轮）

> 配套：本轮只改 `scripts/review/*` 与文档，未动 `web/src/*`、`public/marble-drop/*`；`CACHE_VERSION` 维持 `md-v11`。
> 验收三类证据：①限速 → `envLimited:true`、0 退出、逐 step 标 `skipped-by-env`；②真红反证 → 正常带宽下注入失败必须非零退出；③正常带宽线上 `patrol:prod:quick` 全绿。
> 状态标签语义（v3.62 口径）：`skipped-by-env` = 该 step **完全没跑**（`sec:0, skipped:true`）；`degraded-by-env` = 该 step **跑了**但在弱网下缩窄范围 / 放宽断言（当前无 step 使用，预留后续弱网「只断言挂载与节拍就绪」降级执行）。
> 原始记录（gitignored，不入库）：`output/patrol/env-limit/`、`output/patrol/20261222-184550/`、`output/patrol/negative-stdout.log`。

## 1. 背景与问题

平台静态带宽抖动时（历史实测 8–88KB/s），`three.module.min.js`（691,648B）与首屏 bundle 拉不完。旧巡检脚本 `functional.mjs` / `capture.mjs` 大量把 `page.goto(..., { waitUntil: 'networkidle' })` 当导航门槛：

- `networkidle` 要求 500ms 内无网络连接；大资源卡在途中永不空闲，30s 超时即记 fail；
- 于是**环境噪声被当成代码红**：同一版本在快网全绿、慢网 functional/capture 报 FAIL，但 `prod-e2e` 那次反而 ok，判定被带宽波动污染；
- 旧流程也没有「先探速、受限即跳过」的闸门，限速窗口里空跑 20min 子步骤最后落一个假红。

## 2. 改前 / 改后判定对比

| 环节 | 改前（v3.60 及以前） | 改后（v3.61） |
| --- | --- | --- |
| 导航主门槛 | `waitUntil: 'networkidle'`，网络不空闲就超时 fail | `domcontentloaded` + 显式关键选择器就绪（首页 `.entry-card/.topbar`、音乐台 `.seg/#up-title`、作品库 `.g-card/.page-root`、旧编排台 `.studio-bar/.page-root`）；选择器 60s 兜底 |
| networkidle 角色 | 判定主门槛，超时=失败 | 降级为可选短等待（5s），`catch` 忽略，失败不影响判定 |
| 「页面已渲染/数据已到」保证 | 隐式靠 networkidle | 显式 `locator.waitFor` / `waitForFunction` / `waitForURL` 顶上，**断言不删、不放宽、不 catch 吞掉** |
| 慢网闸门 | 无；直接跑子步骤，超时记 fail | 跑 functional 前先探关键资源速率：`three.module.min.js` + 首屏 `index-*.js`（dev 回退 `/web/src/main.js`）；单资源 >8s 判环境受限 |
| 受限结论 | 记 PASS/FAIL 混在步骤里 | `envLimited:true`，逐资源 `bytes / durationSec / bytesPerSec` 落 summary；functional/capture/prod-e2e 均标 `skipped-by-env`（当次完全未跑，`sec:0, skipped:true`）；**0 退出，绝不记 PASS** |
| 真失败 | 非零退出 | 带宽正常但真失败仍**非零退出**（反证见 §5），不把 fail 全吞 |

## 3. 改动文件

- **`scripts/review/nav.mjs`（新增）**：公共导航与探测层
  - `gotoReady(page, url, { selector|readyFn, timeout=60000, idle, idleTimeout=5000 })`：domcontentloaded → 显式选择器/函数就绪 → 可选短 networkidle；
  - `reloadReady(page, { selector })`：替代旧 `page.reload({ waitUntil:'networkidle' })`；
  - `applyThrottle(page, kbps)`：CDP `Network.emulateNetworkConditions`（本地复现弱网用）；
  - `probeResources(page, base, { throttleKbps })`：页面上下文 fetch（渲染器发起，CDP 限速才生效；`page.request.get` 走独立通道不受限速），逐资源记 `bytes/durationSec/bytesPerSec/limited`；阈值 `SLOW_RESOURCE_SEC=8`；探测失败按受限处理（不能在没证明健康时放行真红）。
- **`scripts/review/functional.mjs`**：21 处 `networkidle` 导航全部换成 `gotoReady` + 路由选择器；原有断言与等待保留。
- **`scripts/review/capture.mjs`**：9 处 `networkidle` 导航（含 1 处 `reload`）换成 `gotoReady` / `reloadReady`。
- **`scripts/review/prod-e2e.mjs`**：巡检第三步，3 处 `networkidle` 导航（首页 / 作品库 / 音乐台）换成 `gotoReady`；`refresh-assets.mjs`、`wav-repack-e2e.mjs` 不在巡检闸门路径，本轮未动。
- **`scripts/review/patrol.mjs`**：functional 前加速率前置探测；受限分支跳过/降级 step 并 0 退出；健康分支维持原有 `step.ok` 判定，任一真失败非零退出。

速率公式：`bytesPerSec = bytes / durationSec`（B/s）；受限判据 `durationSec > 8s`（等价速率 < `bytes/8` B/s，three 691,648B ≈ <84.4KB/s）。

## 4. 验收 A：限速 → 环境受限、0 退出（本地 dev + CDP 限速）

命令（本地 dev `http://127.0.0.1:5173`，只一个实例）：

```bash
bun scripts/review/patrol.mjs --base=http://127.0.0.1:5173 --throttle=15 \
  --out=output/patrol/env-limit --tag=envlimit
```

stdout 原文（关键行）：

```
[patrol] 环境探测：环境受限（实测 4.5 / 2.5 KB/s，单资源阈值 8s），非代码失败：跳过 step
  · three.module.min.js: 691648B · 148.882s · 5 KB/s
  · main.js(dev): 7380B · 2.93s · 2 KB/s
[patrol] functional → skipped-by-env：环境受限（实测 4.5 / 2.5 KB/s，单资源阈值 8s），非代码失败：跳过 step
[patrol] capture → skipped-by-env：环境受限（实测 4.5 / 2.5 KB/s，单资源阈值 8s），非代码失败：跳过 step
[patrol] prod-e2e-export → skipped-by-env：环境受限（实测 4.5 / 2.5 KB/s，单资源阈值 8s），非代码失败：跳过 step

[patrol] 环境受限：非代码失败，0 退出（step 已标 skipped-by-env，不计 PASS）· 总耗时 152.5s · 报告 .../output/patrol/env-limit/patrol-summary.json
EXIT=0
```

summary 关键字段：`envLimited: true`；three `bytes=691648`、`durationSec=148.882`、`bytesPerSec=4646`（≈4.5KB/s）、`limited=true`；三个 step 的 `status` 均为 `skipped-by-env`（v3.62 起；历史受限样本曾把 e2e 记为 `degraded-by-env`，当次同样 `sec:0, skipped:true` 未跑，属标签名不副实，已更正），`ok=false`、`skipped=true`，未记 PASS。

> 注：CDP `emulateNetworkConditions` 在 localhost 上吞吐 cap 偏松（80KB/s 档实测落到 148KB/s、未破 8s 阈值；15KB/s 档 three 落 4.5KB/s / 148.9s，确定性受限）。记录以实测 `bytesPerSec` 为准；探测 fetch 等整包取完才计时长，受限样本总耗时偏长属预期。

## 5. 验收 B：真红反证（正常带宽注入失败，必须非零退出）

限速分支不会吞掉真失败：在 `functional.mjs` 临时注入一条非空 `errors`（验证后已撤回，提交不留脏断言），本地 dev 正常带宽跑：

```bash
bun scripts/review/functional.mjs --base=http://127.0.0.1:5173 --out=output/patrol/negative --tag=negative
```

结果：**`EXIT=1`**，报告 `errors` 非空：

```
"errors": [
  "[反证注入] 故意非空，验证真红判定（提交前撤回）"
]
```

撤回后 `grep 反证注入 scripts/review/functional.mjs` 无命中；`verify:fast-song-guard` 复跑通过（33/33 拆后命中、max 16.7ms、0 穿透帧）。

## 6. 验收 C：正常带宽线上 `patrol:prod:quick` 全绿

发布后用新脚本跑线上（`output/patrol/20261222-184550/`，总耗时 297.7s；前置探测 three 691,648B / 0.215s ≈3142KB/s、index 271,834B / 0.021s ≈12641KB/s，`envLimited=false`）：

| step | 结论 | 关键数字 |
| --- | --- | --- |
| functional | OK / exit 0 | 35 PASS / 0 FAIL，errors 0（123.8s）；清理访客 8、成片 7、歌曲 7 |
| capture | OK / exit 0 | 21 图，errors 0，overflow 0（40.8s）；清理访客 2、成片 2、歌曲 2 |
| prod-e2e-export | OK / exit 0 | `ok=true`，导出 **1005 帧** / 25,460,721B（≈24.28MiB）/ 33.5s；render 8.7s、upload 24.8s、`direct-single`（127.3s） |

建台判定（stage 子段中位 vs 基线）：

- `stageVerdict.verdict = ok`，结论行「stage 子段：正常（levelBuild 中位 11ms / 基线 20ms）」；
- 52 拍三次采样 `levelBuild`：11 / 11 / 10ms（中位 11ms，基线 20ms，×0.55 无回归）；
- `navId` 三次互不相同：`1797965321847.9` / `1797965325884.1` / `1797965327950.4`。

> 复跑说明：本轮改造期间另有两次线上巡检因**瞬时环境抖动**落红——一次 capture 字体 `net::ERR_ABORTED`（单独复跑 21 图 0 错）、一次 functional A9 作品卡未按时加载 + 一次 `ERR_CONNECTION_CLOSED`（后端/网络瞬断，单独复跑 30 项全过、A9 total=3）。均非导航回归；A9 已补显式「作品卡/空态就绪」等待。终跑 `20261222-184550` 三项全绿。

## 7. 口径边界与复现

- 受限只针对**关键资源下载速率**；探测本身失败（拿不到/超时）按受限处理，避免没证明健康就放行真红。
- dev 模式无打包 index bundle，探测回退 `/web/src/main.js` 且该项非决定性（`hard:false`），失败不单独判受限。
- 本地复现弱网：`patrol.mjs --base=<dev> --throttle=<kbps>`（CDP `Network.emulateNetworkConditions`，限速只作用于资源探测，页面骨架先不限速拉取；localhost 上吞吐 cap 偏松，确定性受限用 `--throttle=15`）。
- 本轮未改时序/物理/排布判据：≤40ms 命中时序、240Hz 子步、≤2px 穿透、`violations` 门槛、容量守卫门限均未动；250 关快照 sha256 `211b99a28b0d0726a01bd54a3b4e81f10f9199c3ae0100f1e59178a968bec922` 与基线逐字段一致。
- 巡检脚本改动不涉及前端产物，无需重新 publish；线上 `patrol:prod:quick` 已用新脚本真跑一次（§6）。

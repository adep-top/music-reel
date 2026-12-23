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

- **发布前**读一次取基线身份（index/Drop chunk 名 + size + 最新 `updatedAt`），meta 标 `baselineSource: 'platform-site-info'`；本地账本（`output/release/ledger.json`，gitignored）退为可选审计。
- **发布后**再读一次，核验平台清单里 index/Drop 产物存在；size/updatedAt 落身份表观测。commit 区间拿不到 sha 时记 `unknown` + 可见的 `--since`，不编造版本号。

> **chunk 名不作相等断言（实测结论）**：同 sha 两次构建产出的 chunk 名不稳定（打包产物含上游打包顺序噪声，连续两次构建可复现一致、间隔构建则变名）。因此「线上 chunk 名 == 本地构建名」不能当断言；线上身份以「源码标记命中 + sw/level 版本一致 + 缓存头正确」为准，site info 的 size/updatedAt 与 chunk 名仅作辅助观测。

## 3. 统一发布入口 `bun run release`

流程（`scripts/release/publish.mjs`）：

1. **主工作树干净才放行**：`git status --porcelain` 存在已跟踪改动即拒绝（未跟踪文件不阻塞）。
2. **外部发布锁**：锁文件在系统临时目录（仓库外），记 `pid / sha / startedAt / hostname / cwd`；持锁存活且 <20min 第二条被拒并打印持锁者；死 PID 或 >20min 判定 stale，警告后抢占。
3. **基线 site info**（§2）。
4. **仓库外 detached worktree**：`git worktree add --detach`，`node_modules` 软链主工作区（不复制 587MB），`.env` 只读复制（内容不进日志 / meta / 文档）。
5. **worktree 内 `bun run build`**；构建后 `git status --porcelain` 检测跟踪文件改动（贴纸包 / 字体重生成若动了跟踪文件属异常，拒绝发布）。
6. **本地预检**：标记必须在本地产物命中；chunk 名解析落账。
7. **上传**：默认前端 `adep site deploy <worktree>/site --spa`（预构建直传，避免 CLI 按 npm 探测 manager 的二次构建）；functions 需 `--only functions` 显式开关，走 `adep publish --only functions`。
8. **发布后复核**：再读 site info + 跑身份校验，线上标记命中 / sw·level 版本一致 / 缓存头正确，且平台清单含线上 index 与 Drop 产物；不通过即中止并出可读红。chunk 名跨构建不稳定，不作相等断言（§2）。
9. **账本 + 身份表**：`output/release/ledger.json`（最近 50 条 `{sha, at, indexJs, dropJs, swVersion, levelVersion}`）；`output/release/<时间戳>/meta.json`（基线 / 本地 / 线上身份、逐条标记、缓存头、垃圾文件观测、commit 区间）。
10. `finally` 清理 worktree、删 `.env` 副本、释放锁。

`package.json` 别名：`deploy` / `site:deploy` / `frontend:deploy` 全部收编到 `bun run release`（functions / frontend 对应 `--only`），不再保留裸 `adep publish` 入口。

## 4. 只读线上身份校验 `bun run verify:prod-markers`

- 与发布入口共用 `scripts/release/identity.mjs` 同一套判定，不写两份逻辑。
- 标记清单 `scripts/release/markers.json`：sw `CACHE_VERSION`、level `LEVEL_VERSION` 为版本比对（正则捕获值 vs 仓库源码解析值）；其余为存在性标记（`deadlineIgnored` / `lockVersion` / `staleStop` / `mr-drop-layout` / `layoutSource` / 签名模板 `` `${c}##${u}` ``）。
- 判定分级：chunk 完整下到、标记缺失 = 硬红（退出 1）；下载失败 / 超时 = 环境不可达，记 `unknown`（退出 0，不记 PASS）。
- 账本仅作审计记录：`output/release/ledger.json` 记历史发布身份，不参与线上 chunk 名比对（chunk 名不稳定，见 §2）；无账本时明确说明跳过，不静默算通过。
- 缓存头实测：`/assets/*` immutable 一年、`/index.html` `/` `/sw.js` no-cache。

## 5. 接入巡检

`scripts/review/patrol.mjs` 在 envLimited 提前退出**之前**先跑 `prod-markers` step（纯 HTTP，不依赖浏览器与带宽探测），结果进 `patrol-summary.prodMarkers`；环境受限跳过其余 step 时，prod-markers 的硬红仍让巡检非零退出。`patrol:prod:quick`（含 CI `patrol.yml`）自动带上。

## 6. 实测与反证（证据 `output/p250/evidence.json`，不入库）

- 线上基线：`index-EPlJ28wY.js` / `Drop-DcsJN5T7.js` / `sw md-v12` / `level LEVEL_VERSION=1`；8 条标记 + 4 组缓存头全绿，exit 0。
- 反证①（标记缺失）：`--simulate-missing-marker=drop-signature-template` 强制判缺失 → exit 1，可读红指明 chunk、标记、正则与下一步；不落生产脏改动、不重复真发布。
- 反证②a（活锁）：持锁存活时第二条 `release` 被拒，打印 pid / sha / 起始时间 / 主机名。
- 反证②b（stale 锁）：死 PID + 1h 前时间戳 → 判定 stale（age=3600s）警告后抢占。
- 回归：`verify:determinism` 10/10；`verify:all -- --no-browser` exit 0；`verify:drop` 22/0（1005 帧 / 24.34MiB / 8.4s，报告 ok，resultUrl 落库）；`verify:stickers` 2/2（diff 0%、hidden=0、无 pageerror）。

## 7. 残余边界（如实写明）

- **平台不回版本号 / sha**：身份核对只能比对源码标记 + 版本号 + 缓存头；chunk 名已实测跨构建不稳定（见 §2），不作相等断言，仅以 site info 的 size/updatedAt 辅助观测。
- **macOS 垃圾文件随发布上传**：线上清单存在 `site/.DS_Store`（6148B，2026-12-20）。发布流程只在 meta 记 `junkFiles` 观测项，**不在发布流程里加删除逻辑**（平台侧操作，风险大于收益）。
- **账本是本机 gitignored 文件**：换机器 / 清 `output/` 后账本基线丢失，verify 跳过该项；平台侧 site info 仍是主判据。
- **functions 发布不写前端账本**：`--only functions` 不覆盖前端 chunk 身份记录。
- 并发发布的根因（同树并行 build/publish）由发布锁在本机单 host 兜底；跨主机同时发布本仓库的情形，锁不覆盖，靠发布后 site info 复核 + 巡检标记发现覆盖。

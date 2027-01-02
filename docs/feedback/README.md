# music-reel 反馈通道（设计 §4.2）

本目录是 owner 软件工厂反馈机制在 music-reel 的接入点，只放约定与脱敏样本，不放业务功能代码。

| 通道 | 入口 | 说明 |
|---|---|---|
| 开发摩擦 | `outbox/README.md` + `outbox/<event_id>.md` | 开发任务收口前写待投递凭据；工厂 `scripts/collect-feedback.mjs` 转为 PF 卡草稿并过 `scripts/check-feedback.ts` |
| CI 失败 | `.github/workflows/verify.yml`、`patrol.yml` 的只读步骤 + `ci/extract-events.mjs` | 从 `verify-all-report.json` / `patrol-summary.json` 的失败步骤只抽白名单字段，产出 `artifacts/feedback/events.ndjson`（CI artifact `feedback-events`，保留 14 天） |
| 巡检 | 工厂 `scripts/import-patrol.mjs` 读取 `patrol-summary.json` 错误段 | 与 CI 步骤共享同一份摘要，但独立导入为 patrol 通道事件 |

## 样本说明

- `outbox/mr-20270103-adep-serve-10s.md`：真实形状 outbox 样本（来源是已记录的本地 `adep serve` 10s 硬上限摩擦；脱敏，含来源、绕行与损耗说明，`fixture: false`）。
- `ci/events.ndjson`：由**现有 CI 产物** `/tmp/patrol-art/20270102-085845/patrol-summary.json`（GitHub Actions `patrol.yml` 下载报告）经 `docs/feedback/ci/extract-events.mjs --patrol-summary ...` 生成的真实形状事件（1 条，`channel: ci`，`error_code: CI_STEP_FAILED`，`step: prod-e2e-export`）。事件只含步骤、错误码、归一消息、计数、脱敏复现与 artifact 定位符；不含完整 URL、访客 ID、Cookie/鉴权头、密钥、用户内容、原始日志或堆栈。字段白名单见抽取器头部注释。

复现样本生成（只读本地 artifact，不访问生产）：

```sh
node docs/feedback/ci/extract-events.mjs \
  --patrol-summary /tmp/patrol-art/20270102-085845/patrol-summary.json \
  --out /tmp/ci-events.ndjson
```

> 注意：`/tmp/patrol-art` 是历史 CI 报告副本，不入库；本目录 `ci/events.ndjson` 是它的脱敏事件样本。仓库不配置任何反馈 webhook，不向平台写数据。

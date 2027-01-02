---
event_id: mr-20270103-adep-serve-10s
app: music-reel
channel: dev
kind: dx
severity: P2
domain: local-dev
contract: adep.serve.function-timeout
code: LOCAL_SERVE_TIMEOUT_10S
fingerprint: local-dev/adep.serve.function-timeout/timeout/serve-10s-vs-prod-120s/v1
first_seen: '2027-01-03T00:35:00+08:00'
last_seen: '2027-01-03T00:35:00+08:00'
review_due: '2027-01-10T00:35:00+08:00'
app_ref: ee46f5c
adep_ref: unknown
source: 'docs/AGENTS-constraints.md#L58; docs/requirements-marbleFrost.md; functions/songs.ts#L13'
evidence: docs/feedback/outbox/mr-20270103-adep-serve-10s.md
loss: '30s+ AI 音乐本地回存 e2e 无法在 adep serve 复验（本地函数 10s 被硬截断），只能改到生产冒烟或跳过本地复验；每次相关变更多 1 轮生产往返，本地门禁对长音频回存链路覆盖为零'
workaround: '长音频/回存验证改走生产只读冒烟，或用 <10s 返声的 mock 上游夹具替代；生产实测不在本地门禁内'
workaround_expires: '2027-02-28'
fixture: false
---

# mr-20270103-adep-serve-10s 本地 adep serve 函数 10s 硬上限与生产预算口径不一致

## ① 最小重现

- **最小重现**：本地 `bun --bun adep serve ...` 下运行 30s+ AI 音乐生成/回存链路（上游返回或音频下载超过 10s），本地函数在 10s 被硬截断；同一契约在生产声明预算 120s、ceiling 180s（见 `docs/AGENTS-constraints.md` L58 与 `docs/requirements-marbleFrost.md`「平台实测备注」）。`functions/songs.ts` L13 注释亦明确为长链路预留墙钟以避开平台默认 10s 超时。
- **期望**：本地 dev server 的函数墙钟与平台声明预算同源或可配置；至少文档明示本地 10s 硬上限，不至于让本地 e2e 静默失败。
- **实际**：`dev.ts:504` 10s 硬上限写死；长音频自动回存无法在本地复验，`docs/AGENTS-constraints.md` 已把「生产真调未造会话实测」列为已知限制。
- **绕行代价**：长音频回存链的验证改走生产只读冒烟或跳过本地门禁，每次相关变更多 1 轮人工/生产往返；本地 `verify:all` 对这条链路没有有效断言（损耗：本地覆盖 0，单次变更约多 0.5–1 人时往返）。
- **workaround 到期**：`2027-02-28`。

## ② 契约核对

- **对照契约**：`adep.serve.function-timeout` 本地 serve 运行时墙钟，对照生产声明预算 120s / ceiling 180s（`docs/AGENTS-constraints.md`、`docs/requirements-marbleFrost.md`）。
- **观察事实**：本地 10s 硬截断是 music-reel 文档已记录的实测；`adep_ref` 未知（`unknown`），未核对平台是否已有公开配置项，因此仅作 `signal` 候选，不进入确认缺陷。
- **排除项核对**：不是上游音乐服务故障、不是应用参数错、不是测试环境瞬时网络错误；差异在本地 serve 与生产运行时超时口径。

## ③ 方案与裁决

- **建议**：若平台允许，本地 serve 函数超时可通过参数/env 配置并与生产声明预算同源；若短期不改，文档明确「本地 10s 硬上限 + 长链路必须生产/mock 验证」。
- **验收方向**：本地以 >10s 延迟 mock 上游复现红；本地 serve 调整或文档补齐后同一夹具通过，且不改变生产超时口径。
- **裁决记录**：待 Chief / adep lead 分诊；本文件只是 outbox 待投递凭据，不代表已建 PF 卡或已确认平台缺陷。

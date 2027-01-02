# music-reel 开发摩擦 outbox 约定

> 依据：owner 软件工厂设计 §4.2「三个入口与归因」的开发摩擦通道、§4.1「一条反馈的身份与落点」。
> 当前阶段 outbox 是**待投递凭据**，不是正式 PF 卡；正式编号由 adep lead 独占分配。接收后来源只留原始观察和指针，不在本目录维护第二份状态机。

## 什么时候写

满足任意一条就写，不要求已经确定是平台缺陷：

1. **平台不该这么难用**：完成同类事情需要明显超出合理范围的步骤、试错或手工绕行；
2. **临时 workaround**：应用侧为了绕过平台限制做了本地补丁/降级/额外重试，需要留到期日；
3. **契约与实际不符**：文档/类型/错误码/超时/限额与真实行为不一致，或本地与生产口径分叉。

开发任务收口前必须核对本目录：计划/交付报告收口栏填写 `feedback: <event_id>` 或 `none + 检查范围`（例：`none（已查本地 dev/serve、CI 报告、patrol 摘要，无新摩擦）`）。漏填退回；安全可绕行的项附 workaround 到期日，不让问题消失。

**不是所有失败都写 outbox**：应用自身参数错、反代拦截、测试环境瞬时故障、合法拒绝（如超限返回明确 413）不写；只记原始观察，不在这里下「平台缺陷」终局结论。

## 文件格式

- 路径：`docs/feedback/outbox/<event_id>.md`，一个事件一份文件，文件名即 `event_id`；
- `event_id` 编码「仓库 + 来源任务/步骤 + 尝试号」，建议 `mr-outbox-<YYYYMMDD>-<slug>`；
- frontmatter 字段（机器读取，简单 YAML 标量）：

```yaml
---
event_id: mr-outbox-20270103-example
app: music-reel
channel: dev                 # 固定 dev
kind: dx                     # defect | extension | docs | dx（候选，分诊可改）
severity: P2                 # P0/P1/P2 候选
domain: local-dev            # 候选域，不是终局归属
contract: adep.serve.function-timeout
code: LOCAL_SERVE_TIMEOUT_10S
fingerprint: <域>/<契约>/<失败阶段>/<归一症状>/<契约大版本>   # 排除应用名、用户、时间、请求 ID
first_seen: '2027-01-03T00:35:00+08:00'
last_seen: '2027-01-03T00:35:00+08:00'
review_due: '2027-01-10T00:35:00+08:00'   # P1 1 个工作日、P2 7 天内首次结论
app_ref: ee46f5c             # 应用版本/提交；未知写 unknown
adep_ref: unknown            # 平台版本/提交；未知写 unknown，且不能进入确认缺陷
source: <文档/代码/命令来源指针>
evidence: docs/feedback/outbox/<event_id>.md
loss: <预计损耗：多花的步骤/时间/覆盖缺口>
workaround: <当前绕行；无写 none>
workaround_expires: 'YYYY-MM-DD'   # 有绕行时必填到期日
fixture: false
---
```

正文按 PF 卡结构写三段：

1. **① 最小重现**：最小步骤/命令、期望、实际、绕行代价（带到期日）；
2. **② 契约核对**：对照的契约版本或文档指针、观察到的事实；未知标 `unclassified`/`unknown`，不臆测；
3. **③ 方案与裁决**：应用侧建议与最小修复方向；留待 Chief/lead 分诊，不填终局 `decision`。

## 脱敏硬规则

禁止写入：Cookie、鉴权头、签名 URL 查询串、密钥/token、用户内容、原始堆栈、完整请求体、访客 ID、真实邮箱/手机号。来源只写仓库相对路径、commit、artifact 定位符或文档章节；示例用 `fixture://...` 或 `artifact://...`。违反即视为不可投递。

## 采集与校验

工厂仓只读采集脚本把 outbox 转为 PF 卡草稿并过 `scripts/check-feedback.ts`：

```sh
node scripts/collect-feedback.mjs \
  --outbox /Users/yunke/orca/workspaces/music-reel/phase3-feedback/docs/feedback/outbox \
  --out fixtures/feedback/phase3/cards --date 20270103 --check
```

脚本按 `event_id` 去重（同键重放不增事件），按归一指纹合并主卡草稿；不修改本目录源文件。

## 当前样本

- `mr-20270103-adep-serve-10s.md`：真实形状样本，来源是 music-reel 已记录的开发摩擦（本地 `adep serve` 函数 10s 硬上限与生产 120s/180s 预算口径不一致），已脱敏并附来源与损耗说明；`fixture: false`，不是阶段一合成夹具。

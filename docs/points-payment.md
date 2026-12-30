# 积分中心与平台支付（2026-12-22）

## 流程

1. 用户在 `https://music-reel.adep.top` 顶栏点「积分」→ 打开页面内浮层（`PointsCenter.vue`，`div` 遮罩层，不离开本域名）。
2. 选择支付方式（**微信支付** / **支付宝**，记住上次选择）与套餐（`p10 10 积分/¥1`、`p60 60 积分/¥5`、`p150 150 积分/¥10`）→ `POST /api/points/order { packageId, channel }`：
   - 本地建 `points_orders` pending 记录（本地 id 作为平台 `outTradeNo`，`externalUserRef=x-visitor-id`）；
   - 后端校验 `channel` 仅允许 `wechatpay|alipay`（未传沿用 env `ADEP_PAYMENT_CHANNEL`；env 为 `sandbox` 时强制沙盒，前端不能绕过联调配置）；
   - 用项目 API Key 调 adep 平台 `POST /api/v1/projects/:projectId/payments/orders`，保存平台单号与收银台地址 `payUrl`；
   - 平台下单失败则本地关单，返回安全文案。
3. 支付浮层按订单渠道呈现：
   - **微信支付**：内嵌 `<iframe src="https://adep.top/pay/:orderNo?token=…">`，平台收银台把 `weixin://` 码串在本地用 `qrcode-generator` 渲染为二维码；
   - **支付宝（平台 `ALIPAY_CHECKOUT_MODE=redirect` 跳转收银台）**：订单下单由 `_shared/payments.ts` 固定 `returnMode: 'platform'`、`returnUrl` 为 `${APP_PUBLIC_URL}/#/points`；`payUrl` 统一保存平台托管收银页 `https://adep.top/pay/:orderNo?token=…`。浮层展示「使用支付宝完成支付」面板与「打开支付宝收银台」按钮——点击用 `window.open(url, 'music-reel-alipay')` 打开平台页（保留 opener 关系），平台页自动拉起支付宝渠道收银台；支付成功后支付宝先回平台 `/pay/:orderNo?returned=1` 成功态（醒目绿色对勾 +「支付成功，已确认到账」），平台页向原积分中心标签 postMessage（`source=adep-checkout`）通知到账、聚焦原标签并自动 `window.close()` 关掉支付标签（关不掉时平台页显示兜底提示，3 秒倒计时 / 按钮返回 `#/points`）；原标签 `onMessage` 校验来源与订单号后立即查单入账并弹「充值成功」确认弹窗。**旧 pending 订单兼容**：早期指向 `#/pay-return/<orderId>` 桥接页的支付宝订单仍由 `PayReturn.vue` 通知原标签并自关；新订单不再生成该桥接地址。若平台后续切到当面付二维码模式，则保存/渲染托管收银页 `payUrl` 内嵌 iframe 二维码；
   - **沙盒渠道（`sandbox`）**：显示「沙盒测试 · 不产生真实扣款」与「模拟支付成功（沙盒）」按钮。
4. 平台支付状态变更（支付成功 / 关闭）时，收银台向 `window.parent` 发送 `postMessage`：
   `{ source: 'adep-checkout', type: 'payment-status', orderNo, outTradeNo, status, paid, closed, amountMinor, currency, channel }`，
   `targetOrigin` 取自订单 `returnUrl` 的 origin（不向任意域广播）。
5. 外层页面校验 `event.origin === 'https://adep.top'`、`source/type` 与当前订单 `outTradeNo` 后，调用 `POST /api/points/order-status`：
   - 后端向平台 `GET .../order-by-out-trade?outTradeNo=` 查单，确认 `paid|fulfilled` 且业务单号 / 平台单号 / 金额 / 项目一致；
   - 事务内 CAS `pending → paid` 成功才给 `points_accounts` 加余额、写 `points_ledger (reason=pay, order_id 唯一)`，重复调用 / 平台回调并发只入账一次。
   - 平台关闭 / 退款则本地关单；外层浮层同时有 2.5s 轮询兜底，支付成功后刷新余额与订单列表。
6. 平台支付回调 `POST /api/points-pay-notify`（`callbackUrl`）只把 `body.outTradeNo` 当线索，同样走平台查单核验 + 幂等入账，不信任回调 body 里的金额或状态。

## 沙盒支付渠道（平台）

- 平台 env：`PAYMENT_SANDBOX_ENABLED=true`、`PAYMENT_SANDBOX_PROJECT_IDS=<逗号分隔项目 ID>`（缺省关闭 / 空名单 fail closed）。
- 仅白名单项目可创建 `channel=sandbox` 订单；沙盒渠道不注册进全局渠道表，普通空间订单 / `payment-methods` 不可见。
- 模拟支付端点：`POST /api/v1/project-payments/checkout/:orderNo/sandbox-pay { token }`，必须持有该订单 checkout token 且订单 `channel=sandbox`；幂等，走与真实回调相同的履约（`billing.order.fulfilled` 审计 + 应用回调）。
- 切换真实支付：把项目 env `ADEP_PAYMENT_CHANNEL` 从 `sandbox` 改为 `wechatpay` 或 `alipay`，无需改代码；平台真实渠道凭据已在生产配置（2026-12-22 已切 `wechatpay`，实测新订单 `channel=wechatpay`，平台收银台返回 `weixin://wxpay/bizpayurl` 码串并由前端本地渲染二维码）。
- **渠道启停只由 adep 平台控制（唯一真相源）**：`GET /api/points` 的 `channels` 直接来自平台公开目录 `GET https://adep.top/api/v1/billing/payment-methods`，项目侧不再有 `ADEP_PAYMENT_CHANNELS` 之类的应用内开关（该 env 已废弃，代码不再读取）。平台侧双门控 = 渠道凭据已配 + 管理后台开关 `payment.channel.<id>.enabled`；平台目录不可达时服务端回落 `['wechatpay']` 并照常出页面，下单再校验，避免把前端卡死。
- **当前状态（2026-12-24 复核）**：微信支付 + 支付宝均启用（平台 `payment.channel.alipay.enabled=true`、`ALIPAY_APPID/PRIVATE_KEY/PUBLIC_KEY` 已配、`ALIPAY_CHECKOUT_MODE=redirect`），线上 `GET /api/points` 返回 `channels:["wechatpay","alipay"]`，前端在超过 1 个渠道时展示单选并记住选择。
- **支付宝支付链路**：下单 `channel=alipay` → 平台 `alipay.trade.page.pay`（`checkoutMode=redirect`）→ `payUrl` 是平台托管收银页 `https://adep.top/pay/:orderNo`，前端新窗口打开并自动拉起支付宝收银台扫码；支付成功后回平台成功态 → 通知原积分中心标签查单入账 + 自动关闭支付标签（PAY-20）。查单仍走 `refresh=1` 主动查单（`alipay.trade.query`）。若要改成站内二维码，把平台 `ALIPAY_CHECKOUT_MODE` 切 `qr` 即可，项目侧无需改代码。

## 环境变量（music-reel 生产，全部 clientVisible=false，密钥仅服务端）

| 键 | 值/说明 |
| --- | --- |
| `ADEP_PAYMENT_BASE_URL` | `https://adep.top` |
| `ADEP_PAYMENT_PROJECT_ID` | `0e8976ca-11fb-4201-a78c-ed517de12335`（music-reel） |
| `ADEP_PAYMENT_API_KEY` | 平台项目 API Key（secret；label `music-reel-points-sandbox-2026-12-22`，masked `0083***oXPU`） |
| `ADEP_PAYMENT_CHANNEL` | 仅联调开关：设为 `sandbox` 时强制走沙盒；真实渠道启停不由本应用控制 |
| `ADEP_PAYMENT_CHANNELS` | **已废弃**（渠道启停改由 adep 平台 `payment-methods` 目录 + 管理后台开关控制；代码不再读取该 env，生产也不再配置） |
| `APP_PUBLIC_URL` | `https://music-reel.adep.top` |
| `AI_MUSIC_POINTS_COST` | 站点统一 AI 音乐生成每首扣积分（PAY-02）；缺省 `10`，设 `0` 免费；非法值 / 负数 / 非整数回落默认 `10`。BYOK 与站点未配置音乐服务时不扣费 |
| `FUNCTIONS_FETCH_ALLOWLIST` | 追加 `adep.top`（原 `100.64.0.2,fanyi.baidu.com,dict.youdao.com`） |
| `POINTS_RECONCILE_SECRET` | 对账受保护端点密钥（PAY-11）；缺省回落 `POINTS_ADMIN_SECRET`；两者都未配置 → 端点 503 `RECONCILE_NOT_CONFIGURED`；常量时间比较，明文只在平台 secret 配置，不进前端 / 日志 / 仓库 |
| `POINTS_RECONCILE_ENABLED` | 对账开关；缺省 `1`，`0` 时 `/run` 返回 200 `{ok:true,skipped:true,reason:'disabled'}`，不执行 / 不告警 / 不落 run |
| `POINTS_RECONCILE_LOOKBACK_HOURS` | 无 from/to/date/orderId 时的扫描窗口（小时）；缺省 `48` |
| `POINTS_RECONCILE_LOCK_TTL_SECONDS` | 对账 / 单笔修复并发锁过期时间（秒）；缺省 `600`，过期锁可被抢占，finally 只释放 owner 匹配行 |
| `POINTS_RECONCILE_ALERT_DEDUPE_HOURS` | 同一差异指纹告警去重窗口（小时）；缺省 `24`，窗口内不重复告警，窗口外可再告警，`alert_count` 累计 |
| `POINTS_RECONCILE_MAX_DIFFS` | 响应 / 落库差异样例上限；缺省 `200`，summary 仍计全量 |

## 数据库（生产已迁移，PAY-01 幂等结构）

- `points_accounts(visitor_id PK, balance, updated_at)`
- `points_orders(id PK, visitor_id, package_id, points, amount_fen, status, platform_order_no, pay_url, channel, created_at, updated_at, paid_at)`
- `points_ledger(id PK, visitor_id, delta, reason, order_id, biz_type, biz_id, memo, balance_after, created_at)`
  - `reason` 取值：`pay`（充值入账）/ `consume`（消费扣减）/ `refund`（退款回补）/ `grant`（赠送发放）/ `expire`（过期扣减）/ `admin_adjust`（管理员调整）；旧 `spend` 已归并为 `consume`。
  - `balance_after`：该笔变动后余额；存量历史行由维护脚本按 `created_at, id` 顺序累计 delta 回填（只补 `IS NULL` 行，重复执行不覆盖）。
  - 索引：`idx_points_ledger_visitor(visitor_id, created_at DESC)`、`idx_points_ledger_reason(visitor_id, reason)`；唯一索引 `idx_points_ledger_order_reason(order_id, reason)`（旧充值入账兜底）+ `idx_points_ledger_biz(biz_type, biz_id, reason)`（新消费/退款业务键兜底）。
- `points_holds(id PK, visitor_id, biz_type, biz_id, amount, status, ledger_id, memo, created_at, settled_at, refunded_at)`
  - `status`：`held`（已预扣）/ `settled`（已结算）/ `refunded`（已退款）；唯一索引 `idx_points_holds_biz(biz_type, biz_id)` 保证同一业务键只预扣一次，`idx_points_holds_visitor` 按访客查询。
- `points_reconcile_runs(id PK, trigger, scope_json, status, started_at, finished_at, platform_count, local_count, diff_count, new_diff_count, alerted_count, summary_json, error)`（PAY-11）
  - `trigger`：`schedule` / `manual`；`status`：`ok` / `diff` / `error`；无差异也落一条 `ok` 摘要；平台拉取失败写 `error` + 摘要（不含 Key）。
- `points_reconcile_diffs(id PK, run_id, type, order_id, platform_order_no, severity, fingerprint, message, detail_json, created_at)`（PAY-11）
  - 索引 `run_id` / `order_id` / `fingerprint`；`severity`：`warn` / `error`；`detail_json` 含本地 / 平台关键字段，不落 Key。
- `points_reconcile_locks(lock_key PK, owner, expires_at, created_at)`（PAY-11）：并发锁；过期可抢占，finally 只删 owner 匹配行。
- `points_reconcile_alerts(fingerprint PK, last_alerted_at, last_run_id, alert_count)`（PAY-11）：告警去重记录，窗口外可再告警并累计计数。
- `points_reconcile_repairs(id PK, order_id, mode, before_status, after_status, credited, result, detail_json, created_at)`（PAY-11）：受保护修复审计，`mode`：`recheck` / `credit`，`result`：`ok` / `conflict` / `error`，不落 Key。

迁移语句全部幂等：新列由迁移按 `CREATE TABLE` 声明自动补齐缺列（缺列才补）；归一/补齐 `UPDATE` 带 `IS NULL` 守卫，可重复执行、不丢数据、不覆盖已有余额。

### 存量流水 `balance_after` 回填（维护脚本）

迁移通道的 SQL 守卫不支持相关子查询（别名 `.列` 会被判为跨 schema 限定），运行余额回填放在 `scripts/maintenance/backfill-legacy-points-balance.mjs`：按访客分组、`created_at + id` 顺序累计 delta，只写 `balance_after IS NULL` 的行；幂等，可安全重跑、不覆盖已有值。

```bash
bun scripts/maintenance/backfill-legacy-points-balance.mjs --prod   # 线上 prod（adep db exec --sql）
bun scripts/maintenance/backfill-legacy-points-balance.mjs --print  # 只算计划，不改库
```

## 消费底座 helper（`functions/_shared/points.ts`，PAY-01）

- `holdPoints({ visitor, bizType, bizId, amount, memo })`：事务内条件 `UPDATE points_accounts SET balance = balance - ? WHERE visitor_id = ? AND balance >= ?` 扣减；余额不足抛 `PointsBalanceError`（`INSUFFICIENT_POINTS`）回滚，并发绝不产生负余额；写 `consume` 流水（`delta=-amount`，`balance_after`）与 `held` 预扣单；同一业务键重复预扣返回 `already:true`，不重复扣费（唯一索引兜底）。
- `settleHold({ visitor, bizType, bizId })`：预扣单确认消费，只翻 `settled` 状态、不动余额；重复结算幂等返回。
- `refundHold({ visitor, bizType, bizId, memo })`：回补入账（账户缺失则建账），写 `refund` 流水（`delta=+amount`，`balance_after`），预扣单置 `refunded`；已退款幂等返回，不重复加余额。
- `applyLedgerChange({ visitor, reason, delta, bizType, bizId, memo })`：通用原子记账（入账 upsert、扣减条件守卫），供 `grant / expire / admin_adjust` 等场景复用；`reason` 必须在合法取值内。
- `listLedger(ctx, visitor, { reason, from, to, limit, offset })`：严格按访客隔离，支持 `reason` / 起止时间筛选与分页（`limit` 1–100，缺省 20）；每条流水返回 `balanceAfter`。

## 首个消费场景：站点统一 AI 音乐生成（PAY-02）

- **扣费口径**：仅当解析出的音乐配置 `source === 'env'`（站点统一）且单价 `> 0` 时扣积分；用户自带 Key（`source === 'user'`，BYOK）与站点未配置音乐服务时**不扣费**；单价 `0` 为免费。统一 `bizType='ai_music'`，`bizId=歌曲 id`，memo 可读（`AI 音乐生成 · <标题>`）。
- **预扣→结算→退款**：创建任务前 `holdPoints` 预扣；余额不足返回 `402 INSUFFICIENT_POINTS`（带 `needed` / `balance`），且**不落歌曲 / 任务、不产生负余额或消费流水**；生成成功 `settleHold`（只翻状态不动余额）；创建任务失败、服务商返回 `failed`、异常失败均 `refundHold`（幂等，重复轮询不会重复加余额）。
- **幂等键 `requestId`**：可选，合法字符 `8–64`（字母 / 数字 / `-` / `_`）；同访客同 `requestId` 重复调用返回既有歌曲且不再次扣费；跨访客撞 id 返回 `409 SONG_ID_CONFLICT`；未传沿用 `genId()`。前端同一次提交重试复用同一 `requestId`，任务终态后清空。
- **定价下发**：`GET /api/points` 响应追加 `pricing { aiMusicCost, siteConfigured }`；前端音乐台展示「本次消耗 X 积分 · 当前余额 Y」（BYOK 显示不扣积分、免费显示站点统一生成 · 免费），提交 / 失败后刷新余额；402 拦截并打开积分中心。
- **定价配置**：env `AI_MUSIC_POINTS_COST`（缺省 10；0=免费；非法 / 负数 / 非整数回落 10），前后端同一口径（`functions/_shared/aiConfig.ts` 的 `resolveAiMusicCost / resolveMusicPricing`，前端兜底常量 `DEFAULT_AI_MUSIC_COST`）。

## 查询接口

- `GET /api/points`：余额 + 套餐 + 最近订单 + 渠道 + `pricing { aiMusicCost, siteConfigured }`，响应追加最近 20 条 `ledger`（流水视图含 `balanceAfter`）。
- `GET /api/points/orders`：充值订单分页 + 状态筛选，严格按 `x-visitor-id` 隔离；查询参数 `limit`（1–100，缺省 20）、`offset`、`status`（`pending` / `paid` / `closed` / `refunded`，非法 400 `BAD_STATUS`）；响应 `{ items, total, limit, offset }`，订单视图含套餐积分、金额、渠道、平台单号、状态、创建/支付时间与收银台入口 `payUrl`。
- `POST /api/points/order-close`：主动关闭本人待支付订单；请求体 `{ orderId }`。仅本人 `pending` 可关；关闭前先向平台 `order-by-out-trade?refresh=1` 核验一次：平台已支付（`paid|fulfilled`）则按正常幂等入账并返回 `paid:true`，避免误关已付订单；平台关闭 / 退款 / 取消 / 过期则本地落对应终态（`refunded` 保留退款口径，不折叠成 `closed`）；已支付 / 已关闭 / 已退款订单 409 `ORDER_NOT_CLOSABLE` 不可重复操作；跨访客或不存在 404 `ORDER_NOT_FOUND`；无访客头 400 `VISITOR_REQUIRED`。
- `GET /api/points/ledger`：分页流水 + 当前余额；查询参数 `reason`（非法 400 `BAD_REASON`）、`from` / `to`（毫秒时间戳，非法 400 `BAD_RANGE`）、`limit` / `offset`；无 `x-visitor-id` 返回 400 `VISITOR_REQUIRED`，跨访客不泄露任何流水。
- `GET /api/points/ledger-summary`：流水区间 / 类型汇总（后端聚合，不依赖前端翻页）；参数与 `ledger` 同口径（`reason` / `from` / `to`）。响应 `{ balance, recharge, consume, refund, grant, expire, adminAdjust, count }`：`recharge`=pay 正数和、`consume`=consume 扣减绝对值和、`refund`=refund 正数和、`grant`=grant 正数和、`expire`=expire 扣减绝对值、`adminAdjust`=管理员调整净额；`balance` 取账户当前余额。

## PAY-03 账单与消费记录（2026-12-22）

- **积分中心页签**：「充值」（保留现有套餐 / 渠道 / 收银台 iframe 流程）、「充值记录」、「积分明细」；结构便于后续 PAY-05 追加「发票」页签。
- **充值记录**：展示套餐积分、金额、渠道、平台单号、状态、创建 / 支付时间；待支付支持「继续支付 / 刷新状态 / 关闭订单」；点击订单打开详情抽屉（完整本地单号、平台单号、时间线、金额、积分、渠道、收银台入口）；状态口径：`pending` 待支付 / `paid` 已支付 / `closed` 已关闭 / `refunded` 已退款。
- **积分明细**：全量流水分页加载更多；列用途 `memo`、类型中文标签、±积分、变动后余额、关联业务类型 / 单号 / 订单、时间；支持按类型（pay/consume/refund/grant/expire/admin_adjust）与起止日期筛选；汇总卡片（累计充值 / 累计消费 / 当前余额）随筛选更新；「导出 CSV」拉取当前筛选全量结果（上限 1000 行）导出：UTF-8 BOM（Excel/WPS 中文不乱码）、逗号 / 引号 / 换行正确转义、`= + - @` 开头前置单引号防公式注入、中文表头、文件名含日期 `积分明细-YYYYMMDD.csv`。
- **兼容与体验**：不破坏 PAY-02 支付轮询、postMessage 核验、支付宝跳转与订单继续支付；空态 / 错误态友好；窄屏单列、横向不溢出、按钮可点、抽屉可用；aria-label 完备，Esc 先关抽屉再关浮层。
- **测试**：`verify:points-bills` 57 项（订单分页 / 状态筛选 / 跨访客隔离、关单前平台核验：已支付按入账不误关、终态不可重复操作、refunded 落本地口径、汇总与余额对账、CSV BOM / 转义 / 防公式注入 / 中文表头 / 文件名）；`verify:points` 44 项、`verify:points-music` 45 项无回归，`bun run build` 通过。
- **线上冒烟（2026-12-22，https://music-reel.adep.top）**：
  - 发布：functions 已发布（`points` v8，assets/audio/lyrics/points-pay-notify/repo/songs/videos 同步）；站点 SPA 上线，bundle `index-DeRKGvDg.js`，首页 `200`，静态包包含「充值记录」「积分明细」页签文案。
  - 全新测试访客空态：`GET /api/points` `balance:0`、`orders:[]`；`GET /api/points/orders?limit=20` `items:[] total:0`；`GET /api/points/ledger-summary` `balance/recharge/consume/refund/grant/expire/adminAdjust/count` 全 0。
  - 既有测试访客（`smoke_channels_20261222`）：3 笔 `pending` 订单，状态标签「待支付」，操作块含继续支付 / 刷新状态 / 关闭订单；详情抽屉展示状态、套餐积分、金额、渠道、本地单号、平台单号、创建 / 支付时间与继续支付 / 关闭订单入口；Esc 先关抽屉。
  - 保护口径：无访客头 `400 VISITOR_REQUIRED`；非法 `status` `400 BAD_STATUS`；跨访客或不存在 `404 ORDER_NOT_FOUND`；非法 `reason` `400 BAD_REASON`；非法时间戳 `400 BAD_RANGE`。
  - 浏览器：headless 390px 打开 `#/points`，三页签渲染、订单 / 明细空态、汇总卡片（累计充值 / 累计消费 / 当前余额）与「导出 CSV」按钮在；积分中心面板无横向溢出；console 0 报错。
  - **未在生产实测**：生产尚无真实支付 / 消费流水，明细带数据列表、真实入账与扣费 / 退款链路未在生产跑通，由本地 `verify:points` / `verify:points-music` / `verify:points-bills` 覆盖；待有真实订单后按本节口径复核 `consume` / `refund` 与幂等。

## PAY-05 发票申请与记录（2026-12-22）

### 服务端代理（`functions/invoices.ts` + `functions/_shared/invoices.ts`）

- **配置复用，无新 env**：发票链路复用既有支付 env `ADEP_PAYMENT_BASE_URL / ADEP_PAYMENT_PROJECT_ID / ADEP_PAYMENT_API_KEY`；项目 Key 只从服务端 `ctx.env` 读取并出现在平台请求 `Authorization: Bearer …` 头，**绝不下发前端、不写日志、不进响应**。缺配置时 fail loud：`503 INVOICE_NOT_CONFIGURED`。
- **访客隔离**：每个请求严格从 `x-visitor-id` 取访客并作为 `externalUserRef` 转发平台；不接受客户端 body / query 传入的访客标识或项目标识；无访客头 `400 VISITOR_REQUIRED`。跨访客读取抬头 / 申请 / 发票文件一律 `404`。
- **代理路由**（平台基址 `https://adep.top`，项目路径 `/api/v1/projects/:projectId/invoices/...`）：

| 方法与路径 | 说明 | 入参 / 出参要点 |
| --- | --- | --- |
| `GET /api/invoices/titles` | 本人发票抬头列表 | 出参 `titles[]`：`id/titleType/title/taxId/email/phone/address/bankName/bankAccount/isDefault/createdAt/updatedAt` |
| `POST /api/invoices/titles` | 新增抬头 | body `{ titleType, title, taxId, email, phone, address, bankName, bankAccount, isDefault }`；出参 `title` |
| `PUT /api/invoices/titles/:titleId` | 修改抬头 | 入参同上；出参 `title`；越权 / 不存在 `404` |
| `DELETE /api/invoices/titles/:titleId` | 删除抬头 | 越权 / 不存在 `404` |
| `GET /api/invoices/eligible-orders` | 本人已支付且未开票订单 | query `limit`（1–100，缺省 20）/ `offset`；出参 `{ orders, total }`，订单 `{ id, orderNo, outTradeNo, itemType, subject, amountMinor, currency, status, paidAt, createdAt }` |
| `POST /api/invoices` | 提交开票申请 | body `{ titleId, orderIds[], note }`；金额由平台按订单实付合计，代理不信客户端金额；出参 `application` |
| `GET /api/invoices` | 申请记录列表 | query `limit` / `offset`；出参 `{ applications, total }` |
| `GET /api/invoices/:applicationId` | 申请详情 | 出参 `application`：`id/applyNo/title/amountMinor/currency/status/invoiceNo/rejectReason/note/hasFile/fileName/fileSize/fileContentType/orders[]/createdAt/issuedAt/rejectedAt` |
| `GET /api/invoices/:applicationId/file` | 私有下载电子发票 | 仅 `issued` 且归属本访客可下；响应 JSON + base64 `{ fileName, fileSize, fileContentType, dataBase64 }`，`cache-control: no-store`；不产生公开 URL；文件上限 10 MiB；未开具 `403`、越权 `404` |

- **校验口径（前端 + 服务端双重）**：抬头类型 `personal|company`；抬头名称 1–100 字符；**企业抬头税号必填**（15–20 位大写字母 / 数字）；邮箱必填且格式合法；电话 3–40 位数字 / `+` / `-` / 空格；地址 ≤200；开户行 ≤100；银行账号 ≤60；申请 `titleId` 必填；`orderIds` 非空字符串数组、去重、上限 50 笔；备注 ≤200。
- **错误透传与兜底**：平台 4xx 错误码与中文文案透传（如重复开票 `409 INVOICE_ORDER_ALREADY_APPLIED`），不泄露上游地址 / Key / 内部细节；平台 401 按配置问题回落 `503`；超时 / 网络异常 / 上游 5xx 回落友好 `502 INVOICE_GATEWAY_ERROR`。

### 前端页面（`PointsCenter.vue` / `api.js` / `points.js` / `ui.js`）

- **发票页签**：积分中心在「充值 / 充值记录 / 积分明细」基础上新增「发票」页签，现有三页签功能与样式不回归。
  - **抬头管理**：个人 / 企业切换；名称、税号（企业必填）、邮箱、电话、地址、开户行、账号、默认抬头；保存 / 编辑 / 删除（删除两步确认）；校验失败在表单内明确提示。
  - **可开票订单**：展示本人已支付且未开票订单（订单号 / 平台单号 / 套餐 / 金额 / 时间）；支持多选与全选，实时显示合计金额；无抬头 / 无订单 / 无选择时禁用提交并给出引导。
  - **提交申请**：调用云函数提交，提交中防重复点击；成功后刷新申请列表与可开票订单、清空选择并提示；重复 / 并发冲突（`409`）友好提示「订单已申请开票」并刷新列表。
  - **申请记录**：申请号 / 抬头 / 金额 / 关联订单 / 状态（待处理 `pending` / 处理中 `issuing` / 已开具 `issued` / 已驳回 `rejected`）/ 申请时间；驳回展示 `rejectReason`；已开具展示发票号与「下载电子发票」按钮（base64 解码 → Blob → 浏览器保存，文件名安全）。
- **充值记录入口**：已支付订单行与详情抽屉加「申请开票」按钮；点击切到发票页签并尽量预选该订单；若已不可开票（已申请 / 非已支付）则提示。
- **体验**：移动端适配；空态 / 错误态 / 加载态友好；基础无障碍（`aria-label`、表单标签、Esc 先关抬头弹窗再关抽屉再关浮层）；不破坏 PAY-03 订单抽屉 / CSV 导出 / 汇总卡片 / 支付轮询。

### 测试与线上冒烟

- **本地回归（不联网）**：`scripts/verify/verify-invoices.mjs` 50 项——配置缺失 503 fail loud、缺访客拒绝、Key 仅服务端请求头且响应不泄露、`externalUserRef` 强制来自访客头、抬头校验与字段映射、抬头 CRUD、可开票订单映射、申请金额不信客户端、非法入参拒绝、409 重复开票透传、列表 / 详情 / 跨访客隔离、已开具文件 base64 内容与文件名安全、未开具 / 越权 403·404、网络异常 502 友好文案、状态 / 类型标签映射；已接入 `package.json`（`verify:invoices`）与 `verify:all`。`verify:points` / `verify:points-music` / `verify:points-bills` / `verify:ux` 无回归，`bun run build` 通过。
- **线上冒烟（2026-12-22，测试访客 `smoke_e88afc0e276a4285`）**：
  - `GET /api/invoices/titles`、`GET /api/invoices/eligible-orders`、`GET /api/invoices` 均 200；可开票订单 1 笔（`ORD-20261221-dc3c187f74`，Music Reel · 10 积分，100 分，`fulfilled`，2026-12-21 支付）。
  - 个人抬头保存 `POST /api/invoices/titles` 200；提交开票申请 `POST /api/invoices` 200，**申请 ID `3a64228c-f65c-4d9c-9a94-9acdb1342c9b`，状态 `pending`**（留给 PAY-06 管理端测试：查看 / 驳回释放订单）。
  - 申请详情 `GET /api/invoices/:id` 200；未开具文件下载：本人 404 `BILLING_PROJECT_INVOICE_FILE_NOT_FOUND`、越权访客 404 `BILLING_PROJECT_INVOICE_NOT_FOUND`；越权访客读详情同样 404，访客隔离生效。
  - 线上静态包包含「发票」页签；headless 打开积分中心 → 发票页签，面板渲染「发票抬头 / 可开票订单 / 合计 / 提交开票申请 / 申请记录」，**console / pageerror 0 条**。
- **测试申请处置**：冒烟产生的测试申请保留在生产，后续由管理端（PAY-06）驳回释放对应订单，不手工删除生产数据；平台开具回填（发票号 / 电子发票文件）与真实下载链路未在生产跑通，由本地 verify 覆盖。

### 开票 / 退款互锁与体验增强（对齐 image-text-edit P10-T1，2026-12-22）

- **互锁口径**（参考 `image-text-edit` P10-T1「充值退款与发票互锁」）：
  - `INVOICE_ACTIVE_APPLICATION_STATUSES = pending / issuing / issued`（占用订单；`rejected` 视为释放订单）。
  - **`GET /api/invoices/eligible-orders`**：代理在返回前再过滤一层——平台 `status=refunded` 的订单剔除；平台订单的 `outTradeNo`（= 本地 `points_orders.id`）回查本地 `points_orders.status=refunded` 的也剔除；被过滤笔数同步从 `total` 扣减。
  - **`POST /api/invoices` 提交前预检（`assertOrdersInvoiceable`）**：① 入参直接命中本地已退款订单（本地单号或 `platform_order_no`）→ `409 INVOICE_ORDER_NOT_ELIGIBLE`「已退款订单不能申请开票」；② 分页拉取平台可开票列表（100/页，最多 20 页 = 2000 条），任一 `orderId` 不在列表（已退款 / 已开票 / 状态不符）→ `409 INVOICE_ORDER_NOT_ELIGIBLE`「所选订单已退款、已申请开票或当前状态不可开票，请刷新可开票订单列表后重试」；③ 列表映射出的 `outTradeNo` 再回查本地仍为 `refunded` → 同上 409。预检不通过不会 POST 提交申请。
  - **共享 helper**：`functions/_shared/points.ts` 新增 `findOrdersByAnyIds(ctx, ids)`（`id IN (...) OR platform_order_no IN (...)`，去重、最多 100 个）；`functions/_shared/invoices.ts` 新增 `isActiveInvoiceApplicationStatus` / `InvoiceOrderRef` / `invoiceApplicationMatchesOrder`（按 `outTradeNo`、平台 `orderNo`、平台订单 `orderId` 匹配）/ `findActiveInvoiceApplicationForOrder(ctx, cfg, owner, ref)`（按归属访客分页扫描申请列表，最多 20 页 × 100 = 2000 条；扫描完仍未命中且超限 → `503 INVOICE_LOOKUP_INCOMPLETE`「发票申请记录超过 2000 条，无法自动确认开票状态，请人工核实后再退款」，fail-closed 不静默视为未开票）。`functions/invoices.ts` 的 `safeError` 保留 `INVOICE_LOOKUP_INCOMPLETE` 的 503。
- **退款发起侧互锁的现状**：参考项目在 `admin-orders` 退款前调用 `findActiveInvoiceApplicationForOrder`，命中有效申请返回 `409 PAYMENT_ORDER_INVOICED`，查询失败 / 超限按 fail-closed 返回 `503 PAYMENT_REFUND_INVOICE_CHECK_FAILED` / `INVOICE_LOOKUP_INCOMPLETE`。music-reel **没有管理员主动退款 / 原路退款入口**（`points.ts` 仅 `export-refund` 消费预扣退款；`points-ops.ts` 只有看板 / 审计 / 兑换码 / 人工发放；`revokePaidOrderRefund` 是平台已通知退款后的逆向撤销），因此该侧暂无可接入点。已移植并测试 `findActiveInvoiceApplicationForOrder`；**以后若新增管理端退款入口，必须在发起退款前调用它**：命中有效申请 → `409 PAYMENT_ORDER_INVOICED`，查询异常或 `INVOICE_LOOKUP_INCOMPLETE` → fail-closed 返回 503，不得先退后查。
- **前端体验增强（`PointsCenter.vue`）**：开票申请新增备注输入（`note`，≤200 字，随申请提交）；可开票订单 100 条/页 + 「加载更多（还有 N 笔）」并展示过滤后总数，从充值记录带入的预选订单支持跨页查找；申请记录展示「共 N 条申请 · 有申请正在处理中，页面会自动刷新进度」；提交成功提示含申请号并高亮新申请行；`INVOICE_ORDER_NOT_ELIGIBLE` 显示明确文案并刷新可开票列表；文案明确「仅显示已支付且未申请开票的充值订单（已退款订单不可开票）」、从充值记录带入不可开票时提示包含「订单已退款」、已退款订单详情抽屉提示「该订单已退款……已退款订单不可申请开票」；修复 `submitInvoice` 误写 `eligibleError.value` 的响应式缺陷（改用 `submitError` / `submitOk`）。
- **测试与上线**：`bun run verify:invoices` 74 项（原 50 项 + 互锁 24 项：已退款过滤与 total 扣减、本地/平台滞后订单提交预检 409 且不 POST、`findOrdersByAnyIds`、`findActiveInvoiceApplicationForOrder` 分页匹配 + rejected 释放 + 2000 条 fail-closed 503）；`bun run verify:points-page` 新增 4d 8 项静态断言；`bunx --bun vite build` 通过。2026-12-22 已上线：`invoices v12` 发布，SPA 构建 `2026-12-22T09:54:13.834Z`；线上 `GET /api/invoices/eligible-orders`（只读冒烟访客）200 `{ok:true,orders:[],total:0}`。

## PAY-07 运营与风控增强（2026-12-22）

> 目标：在 PAY-01/02/03/05 底座上补齐订单超时归位、下单限流、积分有效期与 FIFO 扣减、兑换码发放、退款逆向、异常告警六类风控能力；每项都有 env 开关与幂等边界，过期 / 退款绝不产生负余额或重复流水。

### 环境变量（全部 `clientVisible=false`，服务端读取；均可 0 关闭）

| 键 | 缺省 / 取值 | 说明 |
| --- | --- | --- |
| `POINTS_ORDER_TTL_MINUTES` | `30`，`0`=关闭超时/倒计时 | 待支付订单超时时间（分钟）；订单视图下发 `expiresAt`，惰性扫描本人超时 pending 订单归位 |
| `POINTS_ORDER_RATE_LIMIT_PER_HOUR` | `10`，`0`=关闭限流 | 下单频率上限：按访客统计窗口内订单数，超限 `429 RATE_LIMITED` + `retryAfter` 秒，不调用平台、不产生订单 |
| `POINTS_ORDER_RATE_WINDOW_MINUTES` | `60` | 限流窗口（分钟） |
| `POINTS_EXPIRE_DAYS` | `365`，`0`=永不过期 | 积分批次有效期；正流入账生成批次时按此计算 `expires_at`，`0` 为 `null`（永不过期） |
| `POINTS_EXPIRE_REMIND_DAYS` | `7` | 过期提醒提前天数；`GET /api/points` 回传临近过期读数 |
| `POINTS_REFUND_REVOKE_ENABLED` | `1`，`0`=只标记退款转人工 | 已支付订单平台退款时，是否自动撤销该充值批次的未消费剩余 |
| `POINTS_ALERT_ENABLED` | `1`，`0`=仅本地日志 | 异常告警是否推送远程 webhook |
| `POINTS_ALERT_WEBHOOK_URL` | 空 | 告警 webhook 地址；留空不远程推送；失败只记日志、不阻断主流程 |
| `POINTS_REDEEM_ENABLED` | `0`，关闭 | 兑换码入口是否启用；未启用前端不展示兑换框 |
| `POINTS_REDEEM_CODES` | 空 | 兑换码配置 `CODE:POINTS[:MAX_USES]`，逗号分隔；`MAX_USES` 缺省 `0`=不限次数；非法条目 fail loud（告警日志）且不生效 |

### 数据模型（`database/schema.sql`，幂等迁移，兼容存量库）

- `points_orders` 新增 `expires_at INTEGER`（毫秒；`null`=未开启超时/永不过期）。
- `points_lots(id PK, visitor_id, reason, biz_type, biz_id, points, remaining, expires_at, status, created_at)`：积分批次。每笔正流入账（充值入账 / 兑换码 / 赠送 / 退款补回）生成一批，记来源、剩余与到期时间；`status`：`active` / `expired` / `revoked`。索引 `idx_points_lots_visitor(visitor_id, expires_at)`、唯一 `idx_points_lots_biz(biz_type, biz_id, reason)` 兜底来源幂等。
- `points_lot_usages(id PK, lot_id, visitor_id, biz_type, biz_id, amount, created_at)`：批次使用记录，记录每次消费从哪些批次扣了多少，供退款冲正恢复 / 对账；唯一 `idx_points_lot_usages_biz(lot_id, biz_type, biz_id)`。
- `points_redeem_codes(code PK, points, max_uses, used_count, enabled, created_at)`：兑换码与已用次数；`max_uses=0` 不限次数；原子扣减耗尽 `409`。
- **历史兼容**：旧数据 / 无批次的历史余额按「永不过期遗留余额」兼容，不强制迁移改写；扣减时若批次不足，差额视为扣自遗留余额，不追记批次。

### 1. 待支付订单超时自动归位

- **下发**：下单按 `POINTS_ORDER_TTL_MINUTES` 计算 `expires_at`（`0` 为 `null`）；订单视图 `orderView` 带 `expiresAt`。
- **惰性扫描**：`GET /api/points` 与 `GET /api/points/orders` 读取前调用 `sweepExpiredOrders`，每轮上限 10 笔；逐笔向平台核验：
  - 平台已支付（`paid|fulfilled`）→ 按正常幂等入账，**不误关**；
  - 平台仍 pending → 本地 CAS 关闭；
  - 平台关闭 / 退款 → 落对应终态；
  - 查单异常 → 记 `ORDER_SWEEP_FAILED` 告警，跳过该笔，**不阻断列表**。
- **前端**：充值收银台 / 订单列表 / 详情抽屉展示待支付倒计时；到点自动触发查单 / 关单并刷新；已过期 / 已关闭显示正确；浮层卸载时清理定时器。`POINTS_ORDER_TTL_MINUTES=0` 时不开启超时与倒计时。

### 2. 下单频率限制

- `POST /api/points/order` 创建订单前 `checkOrderRateLimit`：按访客统计窗口（`POINTS_ORDER_RATE_WINDOW_MINUTES`）内订单数，达到上限（`POINTS_ORDER_RATE_LIMIT_PER_HOUR`）抛 `OrderRateLimitError` → `429 RATE_LIMITED`，响应带 `retryAfter`（秒）；**不调用平台、不产生订单**。
- 按 `x-visitor-id` 隔离；窗口外旧订单不占额度；并发 / 重复提交由数据库计数兜底，基本限制不可绕过；`limit=0` 关闭限流。

### 3. 积分有效期 / 过期提醒 / FIFO 扣减

- **入账生成批次**：充值入账（`reason=pay`，`biz_type=order`）、`grantPoints`（赠送 / 兑换码等）落批次，`expires_at` 按 `POINTS_EXPIRE_DAYS` 计算（`0` 为 `null` 永不过期）。
- **FIFO 扣减**：`holdPoints` 预扣时按「先到期先扣（`expires_at` 升序，永不过期批次排最后）」消耗批次，写 `points_lot_usages`；批次不足部分扣自遗留余额，不追记。
- **惰性过期 sweep**：`sweepExpiredLots` 对已到期且有剩余的批次，幂等写 `reason=expire` 流水（`biz_type=lot`、`biz_id=批次id`，唯一索引兜底）；条件守卫扣余额**绝不产生负余额**，批次剩余置 `0`、`status=expired`；重复请求不重复过期；余额不足 / 并发撞唯一索引记 `EXPIRE_SWEEP_FAILED` 告警，不阻断其余批次。
- **提醒读数**：`GET /api/points` 回传 `expiry { expiringSoonPoints, earliestExpireAt, expireDays, remindDays, expireEnabled }`；前端积分中心在临近过期时展示「有 X 积分将在 Y 天内过期」。过期 / 扣减后流水、余额、批次三者一致。

### 4. 赠送 / 兑换码发放流水

- **通用发放 helper**：`grantPoints(ctx, { visitor, amount, reason, bizType, bizId, memo, expiresAt })`——入账 upsert + 写 `grant` 流水 + 生成积分批次（遵循有效期）；同 `(visitor, biz_type, biz_id, reason)` 已有发放流水返回 `already:true`，不重复加积分；供运营脚本 / 兑换码 / 赠送场景复用。
- **兑换码接口**：`POST /api/points/redeem { code }`（`redeemPoints`）：
  - `POINTS_REDEEM_ENABLED=0` → `404 REDEEM_DISABLED`；
  - 未知 / 禁用码 → `404 REDEEM_CODE_NOT_FOUND`；
  - 同访客同码已有 `grant/redeem` 流水 → `already:true`，不重复扣次数 / 加积分；
  - 次数耗尽（`max_uses` 已达上限）→ `409 REDEEM_CODE_EXHAUSTED`；
  - 发放走 `reason=grant`、`biz_type=redeem`、`biz_id=code` 流水并生成积分批次；
  - 配置解析严格：`CODE` 字母 / 数字 / `-` / `_` 1–64，`POINTS` 正整数，`MAX_USES` 非负整数；非法条目计入告警并排除，不生效。
- **前端**：兑换码启用时在充值页签展示兑换码输入与兑换按钮（未启用不渲染）；成功 / 重复 / 错误分别提示并刷新余额与明细；不破坏现有充值 / 发票页签。

### 5. 退款逆向处理策略与基础实现

- **开关**：`POINTS_REFUND_REVOKE_ENABLED=1`（缺省）自动撤销；`0` 只标记退款并转人工审核，不动余额。
- **触发路径**：平台订单在后续查单 / 回调中变为 `refunded` 时——`syncOrderWithPlatform`（主动查单 / 订单状态）、`points-pay-notify`（回调）统一观察；已支付订单触发 `revokePaidOrderRefund`，待支付订单仅落 `refunded` 口径。既有 pending / paid 行为不回归。
- **撤销口径**：
  - 找到对应充值批次（`biz_type=order`、`biz_id=订单id`），**仅撤销该批次未消费剩余（remaining）**；
  - 已消费部分**绝不把余额扣成负数**：差额不追扣，余额扣到 0 为止，记 `REFUND_CONSUMED_MANUAL` 告警并转人工审核口径；
  - 同订单退款冲正幂等：唯一流水键（`biz_type=order`、`biz_id=订单id`、`reason=refund`）+ 订单状态 CAS；重复调用不重复扣、不重复退款流水；
  - 兼容无批次历史订单：标记人工审核（`no_lot`），**不误扣其他订单积分**；
  - 撤销后批次剩余置 `0`、`status=revoked`，订单落 `refunded`。

### 6. 支付回调 / 主动查单异常日志告警

- **`alertPointsAnomaly(ctx, type, detail)`**：
  - 本地一律 `console.error` 前缀 `[points-alert]`，结构化 `{ type, at, detail }`，剔除 `apiKey / token / authorization / secret / key` 等敏感字段，不落完整敏感数据；
  - `POINTS_ALERT_ENABLED !== '0'` 且配置了 `POINTS_ALERT_WEBHOOK_URL` 时 POST JSON 到 webhook（5s 超时）；webhook 超时 / 失败只记日志，**绝不阻断主流程**；env `0` 关闭远程告警。
- **已接入路径**：回调验单失败（`VERIFY_FAILED`）、金额 / 单号不一致（`AMOUNT_MISMATCH`，平台核验失败抛错）、查单平台异常（`PLATFORM_QUERY_FAILED`）、已关闭订单收到已支付（`CLOSED_ORDER_PAID`）、退款已消费转人工（`REFUND_CONSUMED_MANUAL`）、订单超时扫描失败（`ORDER_SWEEP_FAILED`）、兑换码配置非法（`REDEEM_CONFIG_INVALID`）、过期 sweep 失败（`EXPIRE_SWEEP_FAILED`）。

### 运营与风控 Runbook（口径速查）

- **订单超时归位**：无需定时任务，读单时惰性扫描；若大量 pending 堆积，先在平台侧核对真实支付状态，再依赖扫描归位；前端倒计时仅提示，关单以平台核验为准。
- **下单限流**：默认 1 小时 10 笔；误拦访客等窗口过去即可，或临时把 `POINTS_ORDER_RATE_LIMIT_PER_HOUR` 调高；限流只拦下单，不影响既有订单查询 / 支付。
- **积分有效期**：默认批次 365 天过期，7 天前在积分中心提醒；历史遗留余额不强制过期；过期 sweep 惰性执行，临近月底可关注 `EXPIRE_SWEEP_FAILED` 告警。
- **兑换码**：默认关闭；启用后在 `POINTS_REDEEM_CODES` 配 `CODE:POINTS[:MAX_USES]`；同码同访客幂等，跨访客受 `MAX_USES` 限制；配置非法会写 `REDEEM_CONFIG_INVALID` 告警，需核对格式。
- **退款逆向**：默认自动撤销未消费部分；已消费部分不追回、转人工审核；无批次老订单不扣其他积分；重复退款由唯一流水键幂等。需要人工介入的情形见 `REFUND_CONSUMED_MANUAL` 告警明细（订单号 / 原因 / 已撤销金额 / 批次剩余）。
- **告警通道**：`POINTS_ALERT_WEBHOOK_URL` 填企业机器人 / 运维 webhook；`POINTS_ALERT_ENABLED=0` 仅留本地日志；告警通道故障不影响下单 / 支付 / 扣费主流程。

### 测试

- 新增 `scripts/verify/verify-points-risk.mjs`（`bun run verify:points-risk`，本地内存 mock DB + 本地平台 / webhook，不联网）：54 项断言覆盖 TTL 关闭 / 已付不误关 / 0 关闭、限流 429 与 retryAfter / 访客隔离 / 窗口 / 0 关闭、FIFO 顺序 / 到期 sweep 幂等 / 不负余额 / 提醒读数 / 0 永不过期、兑换码幂等 / 次数耗尽 / 未知禁用 / 批次生成 / 非法配置、退款未消费撤销 / 已消费不扣负 / 重复幂等 / 开关转人工 / 无批次兼容、告警 webhook 触发 / 脱敏 / 失败容错 / 0 关闭。
- 已接入 `package.json`（`verify:points-risk`）与 `verify:all`；`verify:points` / `verify:points-music` / `verify:points-bills` / `verify:invoices` 无回归，`bun run build` 通过。
- **线上冒烟（2026-12-22，测试访客 `smoke_pay07_1797891602`，站点 `music-reel.adep.top`）**：生产迁移已执行（`points_lots / points_lot_usages / points_redeem_codes` 3 表 + `points_orders.expires_at` 列与索引，25 条幂等语句）；函数 `points` v10、`points-pay-notify` v10 与站点 SPA 已发布。
  - `GET /api/points` 空态：`balance:0`、`orders:[]`、`ledger:[]`、`expiry { expiringSoonPoints:0, earliestExpireAt:null, expireDays:365, remindDays:7, expireEnabled:true }`、`redeemEnabled:false`；`pricing { aiMusicCost:10, siteConfigured:false }` 不回归。
  - 兑换码：`POST /api/points/redeem` 任意码 → `404 REDEEM_DISABLED`（未启用）；无访客头 → `400 VISITOR_REQUIRED`。
  - 业务不回归：`POST /api/points/order {packageId:"p10"}` → `pending`、`channel=wechatpay`、`expiresAt` 为 30 分钟后；`order-status` → `pending`；`order-close` → `closed`；订单列表状态与 `expiresAt` 正确；`ledger-summary` 全 0，无垃圾流水。
  - 前端包含 `redeemEnabled / expiringSoonPoints / expiry-notice / order-countdown / redeem-box` 标记。
  - **未在生产压测**：限流 429 / 窗口隔离、兑换码次数耗尽、退款逆向撤销、过期 sweep 真实链路由本地 `verify:points-risk` 覆盖；生产尚无真实支付 / 消费 / 退款流水，待有真实订单后按本节口径复核。

## 验收记录（2026-12-22）

- API 冒烟：`GET /api/points` 套餐 3 档；`POST /api/points/order {packageId:"p10"}` → `channel=sandbox`、平台单 `ORD-20261221-*`、`payUrl` 主机 `adep.top`；伪造回调返回 `paid:false` 余额保持 0；平台沙盒模拟支付后平台单 `fulfilled`，平台回调自动入账余额 10，重复 `order-status`/`points-pay-notify` 均不再加余额。
- 浏览器端到端：`music-reel.adep.top` 点击「积分」→ 浮层 → 购买体验包 → iframe 内显示「Music Reel · 10 积分」「沙盒测试 · 不产生真实扣款」「模拟支付成功（沙盒）」→ 点击后外层收到 postMessage 并显示「支付成功，已到账 10 积分」，余额 0→10，订单列表出现「10 积分 · ¥1 · 已支付」。

## 充值成功确认弹窗验收（2026-12-24，PAY-19）

- 问题：到账后只有页内小号绿色提示条（`points-notice`），用户容易误以为支付没成功。
- 修复：`PointsCenter.vue` 新增全屏固定定位的成功弹窗（`data-testid="pay-success-modal"`，`role="dialog" aria-modal="true"`，`z-index 6000`）：对勾徽标 +「支付成功 / 充值成功」+ 大号 `+N 积分` +「已到账 · 当前余额 X 积分」+ 实付金额 / 支付渠道 / 订单号；主按钮「好的，知道了」（自动聚焦，确认后关闭）+「查看充值记录」（关闭并切订单页签）；Esc / 点击遮罩也可关闭。支付宝回跳 `onPaid`、订单刷新 `refreshOrder`、关单核验 `closeOrder` 三条到账路径统一走 `announcePaid()`（先刷新余额与订单再弹窗，保留游客登录引导）。
- 实测：`verify:points-page` 新增 4g 节 10 项全绿、`verify:points` 无回归、`bun run build` 通过；浏览器端到端 15 项全绿（mock 平台 + 模拟支付宝回跳：弹窗文案与数据、确认按钮自动聚焦、点击确认关闭且余额 10、停留购买页签、Esc 关闭、查看充值记录切 `tab=orders`、无页面错误）；桌面 1280×860 / 移动 390×844 截图目检通过。

## 支付宝回跳自动关闭验收（2026-12-24）

- 问题：支付宝跳转收银台支付完成后，`returnUrl` 原指 `/#/points`，新开的支付标签与原来的积分中心标签都停在 `#/points?tab=recharge`，出现两个重复标签页。
- 修复：支付宝订单 `returnUrl` 改为 `/#/pay-return/<orderId>`（其他渠道不变）；新增懒加载桥接页 `web/src/pages/PayReturn.vue`（路由 `#/pay-return/:orderId?`）；`PointsCenter.vue` 改用 `window.open(url, 'music-reel-alipay')` 打开支付宝并监听回跳通知三路（BroadcastChannel / storage / opener postMessage）立即查单入账。
- 实测：`bun run verify:points-page` 新增 4f 节 10 项全绿；`bun run verify:points` 无回归；`bun run build` 通过（`PayReturn` 独立懒加载 chunk，不拖首屏包）；浏览器端到端 12 项全绿（mock 平台 + 模拟支付宝收银台回跳）：新标签打开支付宝 → 回跳 `#/pay-return/ord?charset=...` → 支付标签自动关闭 → 原标签显示「支付成功，已到账 10 积分」、支付浮层收起、查单触发 1 次、无页面错误；直接打开桥接页（非脚本打开、无法自关）显示兜底出口并可跳转积分中心。

## 双渠道选择验收（2026-12-22）

- 积分中心购买区在启用多渠道时显示「微信支付 / 支付宝」单选并记住选择；当前默认仅启用微信支付，因此购买区不显示渠道切换；`POST /api/points/order` 接收 `channel`，非法值返回 `400 INVALID_CHANNEL`，未启用的渠道返回 `400 CHANNEL_UNAVAILABLE`。
- 微信支付：仍内嵌 `adep.top` 托管收银台 iframe 渲染二维码，`postMessage` + 2.5s 轮询（`refresh=1`）自动入账。
- 支付宝（PAY-20 起）：下单传 `returnMode: 'platform'`，响应 `payUrl` 统一为平台托管页 `/pay/:orderNo`（即使渠道为 `checkoutMode=redirect` 也不再保存渠道 `checkoutUrl`）；浮层展示支付宝引导面板与「打开支付宝收银台」（新窗口），由平台页自动拉起渠道并完成成功态/通知原标签/自动关闭；原标签在后台暂停轮询、回到前台立即查单确认。历史 pending 订单仍可走托管页或旧 `#/pay-return` 桥接页。
- 线上冒烟（2026-12-22，visitor `smoke_channels_20261222`）：`channel=paypal` → `400 INVALID_CHANNEL`；`channel=alipay` → `200`、`order.channel=alipay`、`payUrl` 主机 `openapi.alipay.com`、`method=alipay.trade.page.pay` 且带签名；`channel=wechatpay` → `200`、`order.channel=wechatpay`、`payUrl` 主机 `adep.top`（托管收银页）。以上为启用支付宝当次的记录。
- 停用支付宝后复验（2026-12-22）：`GET /api/points` 返回 `channels:["wechatpay"]`；`channel=alipay` → `400 CHANNEL_UNAVAILABLE`「支付宝暂未启用，请使用微信支付」；`channel=paypal` → `400 INVALID_CHANNEL`；`channel=wechatpay` → `200`、`channel=wechatpay`、`payUrl` 主机 `adep.top`。云函数 `points v5` / `points-pay-notify v5` 已上线，前端 408 文件已发布（构建于 2026-12-21T19:33:04.960Z，线上入口 `assets/index-Chq14vFq.js`）。云函数 `points v4` / `points-pay-notify v4` 已上线，前端 408 文件已发布（构建于 2026-12-21T19:27:01.793Z），线上资源已含 `channel-wechatpay` / `channel-alipay` / `pay-alipay-panel` / `pay-alipay-link`。

## PAY-02 线上冒烟（2026-12-22）

- 本地回归：`verify:points-music` 45 项通过（定价默认 10 / env 覆盖 / 0 免费 / 非法与负数回落、BYOK 不扣、余额不足 402 无歌曲/任务/负余额/消费流水、成功结算余额不变、失败退款且重复轮询幂等、同 requestId 不重复扣费、跨访客 409、站点未配置不扣费）；`verify:points` 44 项无回归；`bun run build` 通过。
- 线上（全新测试访客，未留测试垃圾数据）：
  - `GET /api/points` 下发 `pricing { aiMusicCost: 10, siteConfigured: false }`（线上未配 `MUSIC_PROVIDER`）；
  - 站点未配置直接生成 → `PROVIDER_NONE`，流水为空、余额 0，未创建歌曲；
  - BYOK 携带不可达地址生成 → 条目落 `failed`，响应 `points { cost: 0, charged: false, balance: 0 }`，无 consume 流水；测试歌曲已 DELETE 清理，冒烟访客 songs 列表为空；
  - 前端包 `assets/index-LtnvGydO.js` 已含 `aiMusicCost / INSUFFICIENT_POINTS / requestId` 逻辑；headless 打开 `#/composer` 无 console 报错（站点未配置时定价提示按口径隐藏）。
- **未在生产实测项**：线上站点音乐服务未配置，`402 INSUFFICIENT_POINTS` 拦截与真实站点统一生成的扣费 / 退款链路未在生产跑通；该路径由本地 `verify:points-music` 覆盖。配置站点 env 后如需复测，用测试访客走一次成功生成（核对 consume 1 条、余额扣减）与一次失败生成（核对 refund 1 条、余额回补、重复轮询幂等），事后清理测试歌曲。


## 平台侧发票闭环发布记录（PAY-04 / PAY-06，2026-12-22）

- **PAY-04 平台发票后端**（adep `b1cc28ac` / `eb54dc27` / `f12243e4`）：`invoice_titles / invoice_applications / invoice_orders` 三表 + 项目 API + super_admin 管理 API + 状态机 + EnvCipher 加密 + 私有文件 + 审计；`bunx vitest run server/domains/billing` 49 文件 / 700 例通过，db parity 157/157；已部署生产并验证三表与路由挂载。
- **PAY-06 平台管理端 UI**（adep `6cb90bfc` / `59a6f043` / `6b1bcaa4`）：`/admin/invoices` 新增「空间发票 / 项目发票」页签，项目发票支持状态 / 项目 / 访客 / 起止时间筛选、分页、详情、开始处理、上传电子发票、20 位发票号 + 管理员备注开具、驳回释放订单、私有下载；后端补 `from/to` 与 `admin_note` 字段（SQLite `0139_futuristic_sebastian_shaw.sql`、PG `0122_chief_iron_patriot.sql`，项目侧不透出管理员备注）；billing 49 文件 / 705 例通过，typecheck、Nuxt 构建、db parity 157/157、validate:docs 通过。
- **部署验收**：生产镜像 `adep:incr-20261222-060621`（`git.a.jajabjbj.top:6602/a/adep:latest` / `20261222-pay06-invoices`，回滚锚点 `rollback-20261222-0610`），`adep-app` running/healthy，`https://adep.top/` 200、`/admin/invoices` 200、`/api/v1/admin/project-invoices` 401（鉴权守卫生效）；生产 SQLite `invoice_applications.admin_note` 列已存在，前端产物含「项目发票」；测试申请 `3a64228c-f65c-4d9c-9a94-9acdb1342c9b` 保留待管理端审核测试。

## PAY-09 账号登录绑定与资产归并（2026-12-22）

> 目标：解决付费资产跨设备找不回的问题——游客先充值 / 开票再登录绑定，资产自动归并到账号；同一账号换浏览器 / 设备可恢复；已绑定数据不能被伪造访客头或另一账号访问；冲突拒绝留审计，会话失效不回落游客态。

### 登录与归并流程

1. 前端顶栏 / 积分中心点「登录」→ 生成随机 state（sessionStorage `music-reel-auth-state`）→ `GET /api/auth/adep/start` 换取平台授权 URL（带 `redirect_uri`、`state`；项目 Key 不进 URL）→ 跳转平台授权。
2. 平台回跳 `/auth/callback?code=&state=`：回调页校验 state 与 sessionStorage 一致 → `POST /api/auth/adep/callback { code }`（带当前 `x-visitor-id`）。
3. 服务端用 Bearer Key 调平台 exchange 换账号（`adep_user_<平台userId>`），校验归属标识形状；按绑定规则判定冲突；正常游客先调平台 merge（`fromRef=游客, toRef=账号`，幂等），成功后本地事务迁移全部资产，写绑定记录与审计，签发会话 token（`mrs_` + 32 字节 base64url，服务端只存 sha256 摘要）。
4. 前端保存 token，刷新账号身份与积分 / 订单 / 发票数据；登录后所有数据请求由服务端按会话归属，前端不把访客头改成账号 ref。

### 数据模型（`database/schema.sql`，幂等迁移，兼容存量库）

- `account_sessions(id PK, token_hash UNIQUE, account_ref, adep_user_id, display_name, email, expires_at, revoked_at, created_at, last_seen_at)`：会话；`token_hash` 唯一兜底重放；过期 / 撤销即失效。
- `account_bindings(id PK, account_ref, visitor_id UNIQUE, adep_user_id, merge_summary JSON, created_at, updated_at)`：访客 ↔ 账号绑定；一个访客只绑一个账号。
- `account_audit(id PK, action, account_ref, visitor_id, outcome, detail, created_at)`：登录成功 / 绑定冲突 / 归并失败 / 退出审计；不落明文 token / code / Key / 邮箱。

### 本地归并范围

平台侧订单 / 发票抬头 / 申请由平台 merge 迁移；本地迁移以下表：

- 无业务唯一键，整体改归属：`songs / assets / videos / uploads / points_orders`。
- 带业务唯一键：`points_ledger / points_holds / points_lots / points_lot_usages`——目标账号已有同业务键行时跳过源行（幂等可重复执行）。
- `points_accounts`：两账户都有余额则相加到目标、删除源行；仅源行有数据则改归属。
- 追加一条 `account_merge` 对账流水：`reason=admin_adjust`、`biz_type=account_merge`、`biz_id=<mergeId>`、`delta=0`、`balance_after=合并后余额`、`memo=账号绑定资产合并`；同 mergeId 重复执行不重复写。

### 冲突策略

- **游客已绑另一账号**：`409 ACCOUNT_VISITOR_CONFLICT`（中文：当前游客资产已绑定其他账号，请退出原账号或清除本地数据后再登录）；写审计 `login_conflict_visitor`，不调平台合并、不改本地数据、不发 token。
- **同一游客同账号重复登录**：幂等，不重复迁移、不重复加余额、不重复写对账流水，仍签发新会话。
- **账号间互并**：当前游客标识本身是 `adep_user_` 开头且与目标账号不同 → `409 ACCOUNT_CONFLICT`；相同则仅建会话。
- **平台 merge 失败**：不落绑定、不发会话，审计 `login_merge_failure`，返回 `502 ACCOUNT_GATEWAY_ERROR`。

### 防越权与身份解析

- 会话 token 头 `x-adep-session`；`resolveIdentity`：无 token 保持游客态（owner=访客头）；有 token 但不存在 / 已撤销 / 已过期 → `401 SESSION_INVALID`，绝不回落游客态、绝不信任伪造的 `x-visitor-id`；有效会话 owner=账号 ref，访客头仅用于绑定 / 展示。
- 持账号 A 会话 + 伪造访客头 B，仍只返回 A 数据；纯访客头读不到已归并的账号数据；撤销 / 过期 token 401，旧游客 / 新游客名下无账号资产。
- `points-pay-notify` 按订单行自身 visitor_id 工作，不随会话归属改动。

### 退出与会话过期

- `POST /api/auth/logout`：有 token 置 `revoked_at`、审计 `logout`；无 token 也 200 幂等。
- 前端退出：撤销会话 → 清 token → 复位账号 UI → 轮换本地访客 id → 刷新页面；积分中心 / 发票数据不残留他人资产。
- 会话有效期 `ACCOUNT_SESSION_DAYS`（缺省 30 天）；过期后重新走登录流程。

### 配置（全部服务端，`clientVisible=false`）

| 键 | 缺省 | 说明 |
| --- | --- | --- |
| `ADEP_ACCOUNT_BASE_URL` / `ADEP_ACCOUNT_PROJECT_ID` / `ADEP_ACCOUNT_API_KEY` | 回落 `ADEP_PAYMENT_*` | 平台账号服务；生产复用支付 env，无需新增；Key 只在服务端请求头 |
| `ADEP_ACCOUNT_REDIRECT_ORIGIN` | `APP_PUBLIC_URL`（`https://music-reel.adep.top`） | 登录回调允许 origin；开放重定向防护：仅允许同域 + 本机回环（127.0.0.1 / localhost） |
| `ACCOUNT_SESSION_DAYS` | `30` | 会话有效期（天） |

### 测试与迁移

- 新增 `scripts/verify/verify-account.mjs`（本地内存 mock DB + 本地 HTTP mock 平台，不联网）：配置缺失 503、开放重定向 / state 校验、URL 不含 Key、me 未登录 / 无效 token 401；换票后会话只存摘要、逐表迁移与对账流水、平台 merge 方向与 Key 仅服务端、绑定与审计；同访客同账号幂等；跨设备合并余额相加；平台失败不落库；游客跨账号冲突 409、账号互并拒绝；伪造访客头越权、撤销 / 过期 401；前端静态断言（登录 / 退出 / 回调 / 清理 / 轮换 visitor）。接入 `package.json` `verify:account` 与 `verify:all`。
- 回归：`verify:points` / `verify:points-music` / `verify:points-bills` / `verify:invoices` / `verify:points-risk` 全绿；`bun run build` 通过。
- 生产迁移：`bun --bun adep db migrate database/schema.sql --plan` 复核后 `--confirm-db music-reel`（三张新表幂等创建，兼容存量库）。平台账号接口上线前不发布音乐站；上线后再执行迁移、`bun run deploy`、`bun run site:deploy` 与线上只读冒烟。


## PAY-09 生产上线记录（2026-12-22）

- **平台侧**：adep `b10b4519`（`project_auth_codes` 双 schema 迁移 SQLite `0140_closed_the_enforcers.sql` / PG `0123_elite_loa.sql`）与 `07097c6c`（`GET /projects/:projectId/auth/authorize`、`POST /auth/exchange`、`POST /external-users/merge`）；billing 50 文件 / 724 例全绿，db parity 158/158，validate:docs 通过。生产镜像 `adep:incr-20261222-092816`（`:latest` / `:20261222-pay09-auth`，回滚锚点 `:rollback-20261222-0930`）已切换，`health:200`、`exchange/merge` 未带项目 Key 返回 401、`project_auth_codes` 表存在。
- **music-reel 侧**：生产迁移新建 `account_sessions` / `account_bindings` / `account_audit` 三表（新建表 3 / 新增列 0 / 跳过 11）；`bun run deploy` 发布 10 个函数（新增 `auth v1`，更新 `points v11`、`invoices v3`、`songs v22`、`videos v22`、`assets v20`、`audio v21`、`lyrics v20`、`repo v17`、`points-pay-notify v11`）；SPA 从干净 HEAD worktree 重新构建并 `site:deploy`（避免带入其他未提交改动），首页包 `index-CF7JJLA-.js`。
- **线上只读冒烟**：`GET /api/auth/me`（游客）→ `loggedIn:false, loginEnabled:true`；`GET /api/auth/adep/start` → 平台 `adep.top` authorize URL，含 state 且不含项目 Key；带伪造/无效 `x-adep-session` 请求 `/api/points` → 401 `SESSION_INVALID`；无效 code 调 `/api/auth/adep/callback` → 400 `ACCOUNT_CODE_INVALID`；首页 200。**真实账号回跳端到端验收（2026-12-22 完成）**：在内置浏览器打开 `https://music-reel.adep.top/#/points`，游客余额 50 时点击顶栏「登录」→ 命中平台现有超级管理员会话自动授权回跳 → 音乐站显示「已登录：超级管理员 · 积分与订单已绑定账号」与「资产归属：平台账号（跨设备同步；游客资产已归并）」，余额 50 保留；`/api/auth/me` 带 `x-adep-session` 返回 200 `loggedIn:true, loginEnabled:true`，`account{ id: meHIcx9eXvuMlVKZM5aCuH94dg4Rx3kE, externalUserRef: adep_user_meHIcx9eXvuMlVKZM5aCuH94dg4Rx3kE, displayName: 超级管理员, email: adep@foxmail.com }`；刷新页面登录态保持。**普通非管理员账号回跳端到端验收（2026-12-22 追加）**：先通过 UI 退出音乐站管理员与平台 `adep.top` 超级管理员会话，在 `adep.top` 用普通账号（`displayName: aaa`、`email: 842269153@qq.com`、`id: E964J1UXbYqhq3G6A5R2W8WABfgfjhx3`）账户密码登录，再从音乐站点击登录 → 自动走平台授权回跳 → 音乐站显示「已登录：aaa · 积分与订单已绑定账号」「资产归属：平台账号」；`/api/auth/me` 带 `x-adep-session` 返回 200 `loggedIn:true loginEnabled:true`，`externalUserRef=adep_user_E964J1UXbYqhq3G6A5R2W8WABfgfjhx3`；刷新后登录态保持。测试结束时平台与音乐站保持该普通账号登录态，原超级管理员会话已通过 UI 退出。**跨设备一致性实测（2026-12-22 追加）**：用全新 cookie jar 模拟第二设备，经平台邮箱密码登录 aaa → `/api/auth/adep/start` → 平台 authorize 302 回跳（state 一致）→ 新访客 `v_fresh_device_verify_20261222` 调 `/api/auth/adep/callback` 换票成功，`externalUserRef=adep_user_E964J1UXbYqhq3G6A5R2W8WABfgfjhx3`；新会话 `/api/auth/me` 返回 `loggedIn:true`，余额 10、已开具发票与 868 bytes PDF 下载结果均与内置浏览器 aaa 会话一致。

## PAY-09 微信登录弹窗接入（2026-12-30）

- **平台前置（adep）**：`authorize` 支持 `prompt=login`（强制登录页，防共用设备静默登成平台现有会话）与 `auto=wechat`（登录页首屏自动拉起微信扫码 / 微信内 H5），非法值 400，去登录页时 `callbackURL` 剔除 `prompt` / `auto` 防回环；项目换票过滤 `*.social.adep.invalid` 微信占位邮箱为 `null`；不改 iframe 安全头 / 不下放平台 token。
- **music-reel 后端**：`GET /api/auth/me` 新增 `wechatLoginEnabled`（探测平台公开端点 `/api/v1/wechat/login/status` 与 `/api/v1/auth/registration-invite/status`，5 分钟缓存，失败降级 false）；`GET /api/auth/adep/start` 支持 `mode=wechat`（授权 URL 追加 `prompt=login&auto=wechat`，非法 mode 400 `BAD_MODE`，旧调用 URL 不变）；`platformExchange` 对占位邮箱再兜底过滤一次。
- **music-reel 前端**：桌面浏览器点「微信登录」同步 `window.open('/#/auth/popup?return=…')` 弹窗（保留 `window.opener`）→ `AuthPopup` 调 `start(mode=wechat)` 跳平台 → 登录完成平台 302 回弹窗 `/#/auth/callback` → 弹窗换票写同源 `localStorage` 后 `postMessage({ source:'music-reel-auth', type:'success'|'error' })` 通知主页并关窗 → 主页校验 origin/source/窗口后刷新并停在当前路由；移动端 / 微信内置浏览器 / 弹窗被拦走整页跳转（回跳前路由）；平台未开微信能力或普通手机浏览器降级通用「登录」。弹窗消息不携带 token / code / 邮箱；等待中禁用按钮、手动关窗延迟 1 秒判取消、10 分钟超时复位、失败 toast 后按钮恢复。
- **验证**：`verify:account` 覆盖能力探测、`mode=wechat`、占位邮箱兜底与前端静态断言；`verify:points-page` / `bun run build` 通过。方案见 `docs/wechat-login-plan.md`；上线顺序先 adep 后 music-reel，待真实微信扫码联调。
- **后续优化（2026-12-30）**：
  - 会话滑动续期：`resolveIdentity` 在会话有效期剩余不足一半时自动顺延一个完整 `ACCOUNT_SESSION_DAYS` 周期并更新 `last_seen_at`；过期 / 撤销仍 401 不回落游客态。
  - 退出全部设备：`POST /api/auth/logout { all: true }` 撤销该账号全部未撤销会话（返回 `revoked` 数，审计记「退出全部设备」）；前端积分中心账号栏提供「退出全部设备」按钮，与顶栏 / 积分中心普通退出均先二次确认（`ConfirmDialog`）。
  - 登录方式审计：`POST /api/auth/adep/callback` 接受可选 `mode`（`wechat` / 空，其余 400 `BAD_MODE`），`login_success` 审计 detail 区分「微信登录并归并资产 / 账号绑定并归并资产」；前端在弹窗与整页登录开始时把方式写入 sessionStorage 并在回调页取出传递。
  - 能力探测优化：`wechatLoginAvailable` 增加同 baseUrl 并发 in-flight 合并（并发 `me` 只探测一次）与 `ACCOUNT_WECHAT_LOGIN` 显式开关（`off/false/0/disabled` 强制关闭、`on/true/1` 强制开启，优先于缓存与探测，关闭时不请求平台端点）。
  - 体验补强：弹窗登录成功后登录提示写入 sessionStorage 并在主页 reload 后展示（toast 不跨刷新）；手动关窗提示「已取消登录」、弹窗被拦提示并回退当前页；普通手机浏览器（平台已开微信）在积分中心展示到微信打开 / 电脑扫码的引导；弹窗失败保留重试。
  - 回归：`verify:account` 新增并发合并 / 缓存命中 / 环境开关 / 登录方式审计 / 滑动续期 / 退出全部设备与前端静态断言；新增 `verify:wechat-login`（需 dev server）并接入 `verify:all` 浏览器段。
  - 平台登录页回跳提示：adep 登录页识别项目账号授权 `callbackURL` 的 `redirect_uri` host，展示「正在为 <host> 登录，完成后将授权并返回该站点」；adep `e2e/wechat/qr-login.spec.ts` 实跑 23/23 通过（含 `auto=wechat` 与回跳提示用例）。

### 生产部署（2026-12-30）

- **adep 平台**：推送 `gitea/main` 提交 `0161027ee`（`feat(auth): 项目账号授权登录页显示回跳站点提示`，含 docs/llms.txt 与 e2e），Gitea Actions run `3994` 构建并部署成功；线上 `/api/v1/health` 核对 `commit=0161027eefd9f376b21d80af2307356b90345517`。随后其他工作流继续推送 `gitea/main`（均已包含 `0161027ee` 且未改动登录页/授权域），后续 CI 生效后版本会前进，本次提交保持祖先关系。线上登录页 SSR 实测：带项目授权 `callbackURL` 时渲染 `data-testid="project-auth-return-hint"` 且文案为「正在为 music-reel.adep.top 登录，完成后将授权并返回该站点。」；普通 `/login` 不出现该提示。
- **music-reel 提交**：`25f5e74`（`feat(auth): 微信登录弹窗/能力探测/滑动续期/退出全部设备`）。发布时仅提交本次相关文件（README/package.json/verify-all/api.js 逐 hunk 暂存，未混入工作区其他 ensemble/marble 未发布改动）；其余已跟踪 WIP 在发布期间 `git stash`，完成后恢复原状。
- **云函数发布**：`bun run release --only functions` 成功（2026-12-30T03:15:29Z，14 个函数更新，`auth v22`，发布摘要：新增 0 / 更新 14 / 未变 0 / 数据库无漂移）。
- **前端发布**：`bun run release` 成功（2026-12-30T03:24:48Z，sha `25f5e74dd5b3`，`index-BxfLtwdC.js` / `Drop-BGbereGS.js`，`sw=md-v20 level=4`；fullgate 52 步通过 467669ms，`verificationComplete=true`，`unknownItems=[]`，身份表 `output/release/2026-12-30T03-24-48-865Z/meta.json`）。线上 `/release-manifest.json` 与首页引用一致，`AuthPopup-BaL7XEwG.js` 产物存在且 index chunk 含 `wechatLoginEnabled` / `auth/popup` / `music-reel-wechat-login` / `wechat-browser-guide` 标记。
- **线上冒烟**：`GET /api/auth/me`（游客）→ `loggedIn:false, loginEnabled:true, wechatLoginEnabled:true`；`GET /api/auth/adep/start?mode=wechat` → `adep.top` authorize URL 含 `prompt=login&auto=wechat` 且不含项目 Key，URL 解码后 `redirect_uri=https://music-reel.adep.top/#/auth/callback`；非法 `mode=oops` → `400 BAD_MODE`；`bun run smoke:points -- --base=https://music-reel.adep.top` 37/37 通过；在干净 `25f5e74` worktree 跑 `verify:prod-markers` 全绿（工作区含未发布的 md-v24/level 8 WIP 时该脚本按源码期望报版本不符属预期，不代表线上异常）。真实浏览器冒烟（Playwright 无头）：首页顶栏显示「微信登录」→ 点击打开同源弹窗 `/#/auth/popup?return=%2F` → 跳转 `https://adep.top/login` 且 `auto=wechat` 生效、回跳提示显示 `music-reel.adep.top`。**真实微信扫码完成登录并回跳归并资产的端到端验收待人工用微信扫码补做**（自动冒烟只走到平台登录页，不代替真实扫码）。

## PAY-10 生产真实闭环验收（2026-12-22，已完成；仅余 PAY-08 支付宝外部依赖）

- **已完成（基础）**：① 新增可重复只读冒烟 `scripts/verify/smoke-points-prod.mjs`（`bun run smoke:points -- --base=https://music-reel.adep.top`，37 项：积分概览 / 订单 / 流水 / 汇总 / 发票空态 / 账号 me 与授权 URL / 无效会话 401 / 首页静态；只发 GET、不产生订单/流水/发票），并接入 `.github/workflows/patrol.yml` 每日巡检；线上实跑 **37/37 通过**。② 双仓 push：`music-reel` main 推送 `origin`（Gitea）与 `github`（GitHub）；`adep` main 推送 `gitea/main`（具体见提交与远端分支）。
- **真实 AI 音乐生成扣费（已解除）**：生产配置真实 API `100.64.0.2:43140`；用测试访客 `v_smoke_ai_real_20261222` 人工发放 10 分后跑通真实生成——预扣 10 分后余额 0，`songs v29`（新增 `timeoutMs=120000`、下载超时 90s，`5662aa2`）在约 20s 内把生成音频回存项目存储（266777 bytes）并 `settle`，歌曲 `succeeded`；`GET /api/points` 的 `pricing.siteConfigured` 已为 true。失败退款逻辑由 `verify:points-music` 45 项本地覆盖。
- **管理员发票审核 / 开具 / 私有下载（已解除）**：管理员已登录 `https://adep.top/admin/invoices` 对测试申请 `3a64228c-f65c-4d9c-9a94-9acdb1342c9b`（访客 `smoke_e88afc0e276a4285`）走完「开始处理 → 上传电子发票 → 开具」；此前下载 502 已由 `ca5e066`（兼容平台 `cloud.fetch` 普通对象响应头）修复并部署 `invoices v9`，修复后音乐站侧私有下载返回 **200 / 880 bytes PDF**。
- **PAY-09 真实平台账号回跳登录（已解除）**：内置浏览器打开 `#/points`，游客余额 50 → 顶栏「登录」→ 命中平台现有超级管理员会话自动授权回跳 → 显示「已登录：超级管理员 · 积分与订单已绑定账号」「资产归属：平台账号（跨设备同步；游客资产已归并）」且余额保持 50；`/api/auth/me` 带 `x-adep-session` 返回 200 `loggedIn:true loginEnabled:true account{id:meHIcx9eXvuMlVKZM5aCuH94dg4Rx3kE, externalUserRef:adep_user_meHIcx9eXvuMlVKZM5aCuH94dg4Rx3kE, displayName:超级管理员, email:adep@foxmail.com}`；刷新后登录态保持。
- **真实付费账号 aaa 闭环补验（2026-12-22）**：① 真实 ¥1 买 10 积分订单本地单 `id_6abff5e29fe583c846a0` / 平台单 `ORD-20261222-8942532b83` 状态 `paid`，入账流水 `id_29abf5c454f6e97d8819`（+10）。② 在 `#/composer` 发起真实 AI 音乐《雨夜霓虹》预扣 10 分（消费流水 `id_b96e062683d4f1deb130`，歌曲 `r_15a9b3cb044b0b30f5da5d5e`），下载超时落 `failed`；`functions/songs.ts` 新增失败终态详情查询幂等自愈退款（`songs v38`），随后查询触发补退流水 `id_6a689fed4614457af151`（+10，memo「AI 音乐生成失败退款」），预扣单 `id_06b8615cfce3d085679b` 置 `refunded`，余额恢复 10。排查确认退款事务失败根因是平台 `adep-app` 项目 DB 共享连接在事务中途被打断后残留事务（`cannot start a transaction within a transaction`），`docker restart adep-app` 后恢复；同时 `restoreLotUsages` 事务内删除统一改走 `db.writeQuery`。③ `Composer.vue` 修复站点 AI 状态条误报并改为串行 `setTimeout` 退避轮询（3s/5s/8s）避免请求堆积；`PointsCenter.vue` 发票时间兼容平台 ISO 字符串并优先展示 `issuedAt`，修复已开具时间显示 `1970-01-01 08:00`。④ 真实订单发票：对 `ORD-20261222-8942532b83` 建个人抬头 `aaa` / `842269153@qq.com` 并提交申请 `PIV-20261222-40334b4c96`（applicationId `02df5494-e63a-43f1-bc57-1de6cb035245`，¥1）；管理端「开始处理 → 上传 868 bytes 测试电子发票 PDF → 开具发票号 `20261222000000000002`」，状态 `issued`、`hasFile:true`；用户侧 `/api/invoices` 显示 `issued`，私有下载 200 / 868 bytes / `%PDF-` / `application/pdf`，积分中心发票页显示「已开具」「2026-12-22 13:04」，点击「下载电子发票」提示「电子发票已下载」，可开票订单 0。⑤ 跨设备一致性实测见 PAY-09 节；回归 `verify:points` / `verify:points-music`（含断点自愈）/ `verify:invoices` / `verify:points-page` 全绿，`bun run build` + `site:deploy` 上线（构建 `2026-12-22T05:06:27.383Z`）。
- **未伪造**：未创建管理员会话、未写入假税务发票、未改生产订单状态；本轮上传的 868 bytes PDF 在文件内容中明确标注 `TEST E-INVOICE - NOT A REAL TAX INVOICE` / `PAY-10`，仅作系统联调样本，测试申请与数据保留在生产库并在此说明。
- **仍遗留**：仅 PAY-08 支付宝商户资料/收款额度未就绪，`ADEP_PAYMENT_CHANNELS` 仍仅 `wechatpay`（外部依赖，不阻塞 PAY-09/PAY-10 验收；超级管理员与普通非管理员真实账号回跳均已端到端验证）。

## PAY-11 每日资金对账与补单（2026-12-22，已上线并线上验收）

### 架构

- 共享纯逻辑：`functions/_shared/reconcile.ts`（配置 / 范围解析 / 数据拉取 / 匹配 / 差异识别 / 锁 / 告警去重 / 运行流程 / 只读报告），便于单测 mock；HTTP 薄封装：`functions/points-reconcile.ts`（受保护端点鉴权、错误映射、`no-store`）。
- 配置复用 `resolvePaymentConfig(ctx)`（`ADEP_PAYMENT_*`）；平台订单列表契约：`GET /api/v1/projects/:projectId/payments/orders?from=&to=&status=&limit=&offset=`（闭区间按创建时间；`limit` 默认 200、最大 500；订单按 created 倒序）。单笔查单复用既有 `GET /projects/:projectId/payments/order-by-out-trade?outTradeNo=<本地订单id>&refresh=1`（`platformFindOrder`）。
- 拉取：平台订单分页拉完（每页 500，安全上限 20 页防失控）；本地 `points_orders` 按 `created_at` 范围（单笔按 `id` / `platform_order_no`）。匹配键：优先本地 `platform_order_no === platform.orderNo`，否则 `local.id === platform.outTradeNo`（outTradeNo 即本地订单 id）。
- 运行流程：取锁 → 拉取 → 计算 diffs → 写 run（无差异也写 `ok` 摘要）→ 写 diff 行（受 `POINTS_RECONCILE_MAX_DIFFS` 控制）→ 按指纹去重告警 → 释放锁。平台拉取失败：写 run `status=error` + 摘要（不含 Key），触发 `reconcile_platform_error` 告警（遵循去重），返回 502 `RECONCILE_PLATFORM_ERROR`。
- 报告结构：run 元数据 + `summary`（`platformCount / localCount / diffCount / newDiffCount / alertedCount / diffTypes` 计数 + 范围）+ `diffs`（受上限）；只读端点不下发 Key。

### 差异类型

| 类型 | severity | 含义 | 自动处置边界 |
| --- | --- | --- | --- |
| `platform_paid_local_missing` | error | 平台 `paid/fulfilled`，本地无任何匹配订单 | **不自动补建**（缺本地套餐 / 归属），告警 + 报告，人工核查 |
| `pending_platform_paid` | error | 本地 `pending`，平台 `paid/fulfilled` | 可由 `recheck` / `credit` 补入账（复用既有校验，不绕过） |
| `amount_mismatch` | error | 双方都有但 `local.amount_fen !== platform.amountMinor` | **不自动修复**，人工核查 |
| `local_paid_platform_unpaid` | error | 本地 `paid`，平台 `pending/closed` | 不自动修复 |
| `stale_pending` | warn | 本地 `pending`，平台 `pending/closed`（或超时未付；平台 paid 归入 `pending_platform_paid`） | `recheck` 可按 TTL / 平台终态关单 |
| `refund_not_reversed` | error | 平台 `refunded`，本地 `paid` | `recheck` 触发退款冲正（复用 PAY-07 退款逆向，幂等） |
| `local_refunded_platform_not_refunded` | error | 本地 `refunded`，平台仍 `paid/fulfilled` | 不自动修复 |
| `platform_order_missing` | error | 本地订单在平台列表无匹配（或本地 `platform_order_no` 指向不存在的平台单） | `recheck` 按 `outTradeNo` 单笔核验（可能落在窗口外 / 平台缺失），报告中说明 |
| `status_mismatch` | error | 其他状态不一致（如本地 `closed`、平台 `paid/fulfilled`） | 人工核查 |

> 边界 / 分页导致偶发未匹配时以单笔 `recheck` 为准；对账本身不自动入账。

### 告警与去重

- 每条差异计算指纹 `type:<orderId | platformOrderNo | outTradeNo>`；同指纹在 `POINTS_RECONCILE_ALERT_DEDUPE_HOURS`（缺省 24h）窗口内不重复告警，窗口外可再告警，`alert_count` 累计。
- 告警经 `alertPointsAnomaly(ctx, 'reconcile_diff', {...})`（既有 `[points-alert]` 前缀）；平台错误指纹 `reconcile_platform_error`。告警体只含类型 / 指纹 / 订单标识 / 摘要，显式剔除密钥字段，不打印 Key。
- 告警 webhook 失败不阻断 run 落库（既有 alert 容错：5s 超时、失败只记日志）；无差异静默成功，不调告警。

### 并发锁

- 对账锁键 `daily`；单笔修复锁键 `repair:<orderId>`。过期（`POINTS_RECONCILE_LOCK_TTL_SECONDS`，缺省 600s）可被条件抢占；`finally` 只释放 owner 匹配行。
- 已锁且未过期：`/run` 返回 200 `{ok:true, skipped:true, locked:true}`，不产生 run / 告警；修复并发冲突返回 409 `RECONCILE_LOCKED`。

### 受保护接口（`https://music-reel.adep.top`）

所有路由只认请求头 `x-reconcile-secret`（env `POINTS_RECONCILE_SECRET`，fallback `POINTS_ADMIN_SECRET`），常量时间比较；**不接受** `x-visitor-id` / 会话替代。未配置 503 `RECONCILE_NOT_CONFIGURED`；缺失 / 错误 401 `RECONCILE_UNAUTHORIZED`。所有响应 `Cache-Control: no-store`；错误统一 `{ok:false,error,message}`。

| 路由 | 方法 | 入参 | 返回 / 错误码 |
| --- | --- | --- | --- |
| `/api/points-reconcile/run` | POST | `{date?, from?, to?, orderId?, platformOrderNo?}` | 200 `{ok:true, run, summary, diffCount, newDiffCount, alertedCount, diffs}`；跳过 `{ok:true, skipped:true, locked|disabled, reason}`；400 `RECONCILE_BAD_RANGE / RECONCILE_BAD_DATE / RECONCILE_RANGE_TOO_WIDE`；503 `RECONCILE_PAYMENT_NOT_CONFIGURED`；502 `RECONCILE_PLATFORM_ERROR` |
| `/api/points-reconcile/repair` | POST | `{orderId, mode:'recheck'\|'credit'}` | 200 `{ok:true, mode, orderId, beforeStatus, afterStatus, credited, balance?, result, already?}`；404 `RECONCILE_ORDER_NOT_FOUND`；409 `RECONCILE_NOT_PAID / RECONCILE_LOCKED`；金额 / 单号不一致 409 `PAYMENT_VERIFY_FAILED`（不补入账） |
| `/api/points-reconcile/runs` | GET | `limit?`, `offset?` | 200 `{ok:true, items, total, limit, offset}` |
| `/api/points-reconcile/latest` | GET | — | 200 `{ok:true, run}`（空态 `run:null`） |
| `/api/points-reconcile/runs/:id` | GET | run id | 200 `{ok:true, run, diffs}`；404 `RECONCILE_RUN_NOT_FOUND` |

`date` 为 `YYYY-MM-DD`，按北京时间（UTC+8）当日 `[00:00, 次日00:00)`；`from/to` 支持毫秒时间戳或 ISO 8601；窗口最大 31 天；`orderId` / `platformOrderNo` 单笔；缺省窗口 = 现在往前 `POINTS_RECONCILE_LOOKBACK_HOURS`（缺省 48h）。

curl 示例（密钥从环境变量取，不写进命令历史 / 文件 / 日志；占位符 `<RECONCILE_SECRET>` 不代表真实值）：

```bash
# 手动重跑当日对账
curl -sS -X POST "https://music-reel.adep.top/api/points-reconcile/run" \
  -H "x-reconcile-secret: $POINTS_RECONCILE_SECRET" \
  -H "Content-Type: application/json" \
  --data '{"date":"2026-12-22"}'

# 单笔重查（平台最新状态：已付幂等入账 / pending 按 TTL / refunded 冲正 / closed 关单）
curl -sS -X POST "https://music-reel.adep.top/api/points-reconcile/repair" \
  -H "x-reconcile-secret: $POINTS_RECONCILE_SECRET" \
  -H "Content-Type: application/json" \
  --data '{"orderId":"<本地订单 id>","mode":"recheck"}'

# 只读：最近一次对账
curl -sS "https://music-reel.adep.top/api/points-reconcile/latest" \
  -H "x-reconcile-secret: $POINTS_RECONCILE_SECRET"
```

### 定时任务与 secret 配置

- `.github/workflows/points-reconcile.yml`：`on.schedule` cron `30 0 * * *`（每日 00:30 UTC = 08:30 北京时间）；`workflow_dispatch` 手动触发（inputs：`date` / `orderId`，可选）。
- 用 `curl` POST `/api/points-reconcile/run`，Header `x-reconcile-secret: ${{ secrets.POINTS_RECONCILE_SECRET }}`；响应存 `reconcile-report.json`，Python 解析打印 `runId / status / diffCount / newDiffCount / alertedCount / diffTypes`（不打印 secret）；HTTP 非 2xx 或 `status=error` 退出 1；artifact `reconcile-report.json` 保留 30 天；`if: failure()` 可选飞书通知（复用 `FEISHU_WEBHOOK` secret，未配置跳过）。
- **secret 未配置时显式失败**（不静默成功假绿）：工作流在调用前判断 `POINTS_RECONCILE_SECRET` 为空即 `::error::` 退出 1。
- 平台侧需在 GitHub 仓库 Secrets 配置 `POINTS_RECONCILE_SECRET`（与音乐站 env 同一值）；`FEISHU_WEBHOOK` 可选。

### 手动重跑与补单 Runbook

1. **查最近对账**：`GET /api/points-reconcile/latest`（或 `/runs` 列表），看 `status`、`diffCount`、`diffTypes` 与逐条 `diffs`。
2. **按日 / 单笔重跑**：`POST /run` 带 `date` 或 `orderId`；重复跑不重复入账、不重复告警（去重窗口内）。
3. **单笔重查**：`POST /repair {orderId, mode:'recheck'}` —— 复用 `syncOrderWithPlatform`：平台已付幂等入账、`pending` 按 TTL 规则、`refunded` 触发退款冲正、`closed` 关单；金额 / 归属 / 单号校验不绕过。
4. **幂等补入账**：`POST /repair {orderId, mode:'credit'}` —— 仅本地 `pending` 且平台 `paid/fulfilled`；先单笔查单 + `assertPlatformOrderMatches` 校验；本地已 `paid` 返回 `already:true` 不重复加积分；平台未付 409 `RECONCILE_NOT_PAID`；金额 / 单号不一致 409 拒绝补入账。
5. **审计**：每次修复写 `points_reconcile_repairs`（前后状态 / 是否入账 / 结果 / 明细），不落 Key；`repair:<orderId>` 锁防并发。
6. 修复后建议对该订单再 `POST /run {orderId}` 复核，或按上面只读接口查看最新报告。

### 限制与线上观测

- **平台已付本地无单只告警、不自动补建**：缺本地套餐与归属，人工核查后再补单。
- **金额不一致不自动修复**：以平台金额为准的人工处理。
- 对账 / 修复不绕过 PAY-07 的金额、归属、单号校验；任何入账都走既有幂等流水 / 批次链路。
- 线上剩余 1 笔 `stale_pending` 为 2026-12-21 测试访客的未支付测试单（平台仍 pending），历史 10 笔测试 pending 已经 `repair {mode:'recheck'}` 清理 9 笔、1 笔平台仍 pending 保留观察；不影响真实用户订单。

### 上线记录（2026-12-22）

- **平台**：adep main `76ff06bf` 提供只读订单分页端点 `GET /api/v1/projects/:projectId/payments/orders`；生产镜像 `adep:incr-20261222-100029` 切换为 `:latest` / `:20261222-pay11-reconcile`，回滚锚点 `:rollback-20261222-1001`；无 Key 访问返回 401。
- **音乐站**：生产迁移新建 5 表（`points_reconcile_runs / diffs / locks / alerts / repairs`，新增列 0、跳过 14）；`bun run deploy` 发布 `points-reconcile v2` 等 11 个函数；`POINTS_RECONCILE_SECRET` 已写入平台加密 env 与 GitHub repo secret（值不回显，仅存在于这两处）。
- **线上验收**：无 secret 调 `/latest` → 401；GitHub Actions `.github/workflows/points-reconcile.yml` run `50953205419` 首次运行成功但暴露「本地 closed + 平台 closed 误报 `status_mismatch`」；修复 `96fc217` 后 `verify:reconcile` 84 项全绿，重新发布并复跑 run `50953867624` success（`platformCount=17, localCount=17, diffCount=10, newDiffCount=0, alertedCount=0, diffTypes={stale_pending:10}`，验证告警去重生效）；对历史 10 笔测试 pending 执行受保护 `repair/recheck` 10 笔（9 笔归位、1 笔平台仍 pending）；再次对账 run `50954150955` success：`diffCount=1, diffTypes={stale_pending:1}`。
- **故障容错**：平台接口不可用时 run 落 `status=error` 并返回 502 `RECONCILE_PLATFORM_ERROR`，告警记录原因且不打印 Key（本地 mock 覆盖）；工作流非 2xx / `status=error` 退出 1。


## PAY-12 高清导出付费档位（2026-12-22，已上线）

### 产品口径
- **免费基础导出不变**：画质默认「标准（免费）」，码率口径与之前完全一致（30s 封顶 6Mbps、按曲长自适应，目标 ≤42MiB）。
- **高清导出**：用户在导出工具条「画质」选择「高清（N 积分）」后，按次预扣积分；最高 12Mbps、音频 192kbps、目标体积 ≤64MiB（30s 约 45MiB 可直传；更长歌曲走分片上传）。默认单价 **6 积分/次**，`EXPORT_HD_POINTS_COST` 可覆盖（0=免费，负数/非数字回落默认）。
- **购买弹窗（积分中心充值页）**：新增「积分能做什么」卡片，展示 AI 音乐生成 / 高清导出各档位单价与「当前积分预计可用次数」；高清积分不足时提示「再充 X 积分即可解锁一次高清导出」并引导购买套餐。

### 接口与幂等
| 路由 | 入参 | 返回 / 错误 |
| --- | --- | --- |
| `POST /api/points/export-hold` | `{ videoId, attemptId }` | 200 `{ok, free, attemptId, amount, balance, already, holdStatus}`；余额不足 **402 `INSUFFICIENT_POINTS`**（附 `needed/balance`，不产生预扣/流水/成品）；作品非本人 404 `VIDEO_NOT_FOUND`；非法 attemptId 400 `BAD_EXPORT_ATTEMPT` |
| `POST /api/points/export-settle` | `{ videoId, attemptId }` | 成片登记成功后调用；200 `{ok, settled, already, balance}`；重复结算幂等；已退款 409 `EXPORT_HOLD_REFUNDED` |
| `POST /api/points/export-refund` | `{ videoId, attemptId }` | 导出失败/取消/离开页面调用；200 `{ok, refunded, already, balance}`；重复退款幂等；已结算 409 `EXPORT_ALREADY_SETTLED` |

- 业务键 `biz_type=video_export`、`biz_id=<videoId>:<attemptId>`（`points_holds` 唯一索引兜底）；预扣写 `consume` 流水、退款写 `refund` 流水，复用 PAY-01 FIFO 批次链路。
- 兜底：`GET /api/points` 与下一次预扣会把本人超过 `EXPORT_HOLD_TIMEOUT_MINUTES`（缺省 60 分钟）仍未结算/未退款的预扣单自动退款并标记 `refunded`。
- `GET /api/points` 的 `pricing` 新增 `exportHdCost`；`web/src/render/exporter.js` 的 `exportVideo({ highQuality })` 走高清码率档，免费标准档逻辑不变。

### 验收读数
- `bun run verify:export-pay` **38 项全绿**（定价/env 覆盖/0=免费/非法回落、标准码率无回归、高清码率提升、402 不扣费、重复预扣不重复扣分、结算/退款幂等、跨访客 404、免费档空操作、超时自动退款）；`verify:ux`、`verify:points-music` 无回归，`bun run build` 通过。
- 生产环境变量均为可选：`EXPORT_HD_POINTS_COST`（缺省 6）、`EXPORT_HOLD_TIMEOUT_MINUTES`（缺省 60）。
- **上线后补验（2026-12-22，随 PAY-14 后台兑换码）**：线上用测试兑换码给两个测试访客各兑 6 积分，完整走通 `export-hold → export-settle`（余额 6→0、重复预扣/结算幂等、流水 `video_export consume -6`）与 `export-hold → export-refund`（余额 0→6、重复退款幂等），**10/10 通过**；同时在线上发现并修复「余额恰好用完时同一 attemptId 重复预扣误返回 402」的边界问题（幂等判断提前到余额校验之前，`8ff6b22`，`verify:export-pay` 新增 3 项覆盖，现 38 项全绿）。

## PAY-13 积分中心独立页与发票体验（2026-12-22，已上线）

- **独立路由**：`#/points` 由 `web/src/pages/PointsPage.vue` 承载，页面头部显示返回首页、快捷入口（购买积分 / 充值记录 / 积分明细 / 发票 / 兑换码）与当前账号/游客身份；顶栏积分入口改为跳转 `#/points`；`PointsCenter.vue` 新增 `embedded` 模式复用同一套购买/订单/明细/发票/兑换码逻辑，原 `openPointsCenter()` 模态浮层保留供 Composer / Drop 余额不足时快捷唤起。
- **深链与刷新保持**：支持 `#/points?tab=recharge|orders|ledger|invoices|redeem`、`#/points?tab=orders&order=<本地单号|商户单号|平台单号>`（自动加载订单并打开详情抽屉，多取 100 条兜底查找；不存在/不属于本人给出明确提示）、`#/points?tab=invoices&invoice=<申请id>`（定位并高亮申请）；独立页内切页签/打开订单会写回地址栏（`history.replaceState`，不触发重挂载），刷新后保持当前页签/订单。
- **账号归属**：页面头部与页内账号条均展示登录状态；游客提示「资产归属：当前游客（仅本浏览器可见）」并说明登录后归并；已登录提示「资产归属：平台账号（跨设备同步；游客资产已归并）」。
- **发票体验**：申请记录新增「刷新状态」按钮；存在 `pending` / `issuing` 申请时独立页每 10s 自动轮询（页面不可见/收银台浮层打开时跳过，组件卸载清理定时器）；状态变化写 `notice` + `toast`（如「已开具（可下载电子发票）」）；已开具且有文件可下载；页签/深链支持移动端布局（≤640px 媒体查询）。
- **验收读数**：`bun run verify:points-page` 全绿（路由/旧浮层兼容/深链/5 页签/账号归属/发票刷新与轮询/移动端样式）；`verify:account`、`verify:points-bills`、`verify:points-risk` 无回归；`bun run build` 通过；线上部署后浏览器验收读数见最终汇报。

## PAY-14 积分运营后台与积分看板（2026-12-22，已上线）

### 数据模型
- `points_ops_vouchers`：`id / code_hash UNIQUE / code_mask / points / max_uses / used_count / status / note / batch_id / expires_at / created_by / created_at / disabled_at`，索引 `(status, created_at)`。仅存 sha256 哈希与 `MR-****-****-末4位` 掩码，明文只在创建响应返回一次。
- `points_ops_audit`：`id / actor / action / target / detail / created_at`，索引 `created_at`；动作 `voucher_create`（仅存掩码/面额/数量/批次，绝不存明文）、`voucher_disable`、`voucher_enable`、`manual_grant`；`actor` 取 `x-ops-actor`（前端 `encodeURIComponent`，服务端解码清洗，最多 32 字，缺省 `ops-admin`）。

### 后端接口（`functions/points-ops.ts` + `functions/_shared/{ops,voucher}.ts`）
- **鉴权**：全部路由先校验 `x-ops-secret`（常量时间比较）；密钥解析顺序 `POINTS_OPS_SECRET` → `POINTS_RECONCILE_SECRET` → `POINTS_ADMIN_SECRET`；未配置 `503 OPS_NOT_CONFIGURED`、缺失/错误 `401 OPS_UNAUTHORIZED`，未知路由无密钥也先 401；不接受访客头/账号会话替代。响应 `Cache-Control: no-store`，错误统一 `{ ok:false, error, message }`，不返回哈希/明文/密钥、不打印日志。
- `GET /api/points-ops/dashboard?days=7..90&owner=`：汇总（账户数、总余额、期间发放/扣减/退款/净增、已支付订单数与金额、付费账号数、客单价、期间支付、待支付订单、期间过期积分、生效兑换码/已核销次数、最近对账 run 状态/差异数/时间）、按北京时间日界的日趋势、最近流水 20/订单 20/兑换码 ≤100/审计 30；传 `owner` 返回单归属余额 + 流水 20 + 订单 10 + 兑换记录 10（非法归属 400 `OPS_BAD_OWNER`）。
- `GET /api/points-ops/audit?limit=`：最近审计日志 1..200。
- `POST /api/points-ops/vouchers`：`{ points(1..100000), count(1..50), maxUses(0..1000), expiresAt(可选且必须未来), note? }` → 返回批次与明文 `codes` 一次；生成 `MR-XXXX-XXXX-XXXX`（32 字符表，12 位约 60bit）。写 `voucher_create` 审计。
- `POST /api/points-ops/vouchers/:id/status`：`{ status: 'active' | 'disabled' }`，幂等；仅状态变化时写 `voucher_enable` / `voucher_disable` 审计。
- `POST /api/points-ops/grants`：`{ owner(v_... / adep_user_...), points(1..100000), requestId(8..64 安全字符), note? }`；`points_ledger` 以 `biz_type='ops_grant', biz_id=requestId, reason='grant'` 全局查重——同归属重复请求返回 200 `already:true` 不加分，跨归属复用 409 `OPS_GRANT_CONFLICT`；入账走既有 `grantPoints` 批次链路并写 `manual_grant` 审计。
- **兑换码核销（`_shared/points.ts` `redeemPoints`）**：规范化（trim/大写/去空白）后按哈希查后台码，不受 env `POINTS_REDEEM_ENABLED` 限制；校验 active/过期/次数；同访客以 `biz_type='redeem', biz_id='voucher:<id>'` 幂等；`writeQuery` 原子自增 `used_count` 防超发后再 `grantPoints`；未知码才回落原 env 兑换码逻辑（旧开关与旧测试保持兼容）。`GET /api/points` 的 `redeemEnabled = env 开关 || 存在有效后台码`。

### 管理入口前端（`#/ops`，`web/src/pages/OpsPage.vue`）
- 页脚新增「运营后台」入口；页面未通过密钥校验前只显示门禁页，不请求/不渲染任何运营数据；密钥通过 `x-ops-secret` 头发送，只存本标签页 `sessionStorage`（不落 localStorage、不硬编码进构建），退出清除并回到门禁。
- 看板卡片 + 近 14 天发放/扣减条形趋势；单归属查询；兑换码批量生成（明文仅本批显示一次 + 复制全部 + 刷新后只剩掩码列表）与启用/禁用；人工发放（自动生成 `requestId`、成功/幂等/冲突 toast）；最近审计与最近流水表格；760px/440px 移动端适配。

### 测试与线上验收读数（2026-12-22）
- `bun run verify:points-ops` **77 项全绿**（鉴权/常量时间/回落/未知路由先鉴权；后台码仅哈希与掩码、明文一次、审计不含明文；核销幂等/次数/过期/禁用/启用/env 旧码兼容；人工发放幂等/跨归属冲突/审计；看板聚合与新增指标/owner 查询/缺省 30 天；前端门禁/sessionStorage/无硬编码密钥/移动端静态断言）；已接入 `verify:all` 与 `package.json`。
- 回归：`verify:export-pay` 38 项、`verify:points-ops` 77 项、`verify:all --no-browser` 通过、`bun run build` 通过。
- 生产迁移：`adep db migrate database/schema.sql --plan` 确认仅 `+table points_ops_vouchers` / `+table points_ops_audit`；`--confirm-db music-reel` 执行结果 **新建表 2、新增列 0、已存在跳过 19**。
- 生产 env：`POINTS_OPS_SECRET` 为随机 48 位 hex，写入平台 prod 加密 env（仅 `~/.config/music-reel/ops-secret.env` 本机 600 权限保存，供人工登录运营后台；未写入仓库/提示词/记忆）；未改平台 `adep` 代码，本轮无 `adep.top` 发布。
- 部署：`bun run deploy` 发布 12 函数（最终 `points v17`、`points-ops v2`，`assets v24 / audio v26 / auth v6 / invoices v8 / lyrics v25 / points-pay-notify v16 / points-reconcile v5 / repo v22 / songs v27 / videos v27`）；`bun run site:deploy` 上线 SPA（构建 `2026-12-22T03:06:43.813Z`）。
- 线上 API **23/23 通过**：无密钥/错误密钥/未知路由均 401，正确密钥 200（看板字段含 `latestReconcile` 等）；批量生成 2 张测试码、列表仅掩码、无哈希/明文；测试访客兑 7 分成功、同访客重复兑幂等不加分、他人用耗尽码 409 `REDEEM_CODE_EXHAUSTED`、禁用后兑换 404 不加分；人工发放 12 分、同 `requestId` 幂等、跨归属 409 `OPS_GRANT_CONFLICT`；单归属余额/流水一致；审计含 `voucher_create/voucher_disable/manual_grant` 且中文操作人解码正确；响应不含密钥/哈希/明文。
- 线上浏览器 **26/26 通过**（无头 Chrome）：页脚入口与源码链接、`#/ops` 门禁、错误密钥提示、正确密钥进入看板、密钥仅 sessionStorage、UI 生成兑换码仅显示一次明文、掩码列表、UI 禁用生效、审计出现禁用记录、UI 人工发放与归属查询余额一致、审计出现发放记录、退出清除密钥；390px 移动端 `#/ops` 门禁/看板与 `#/points?tab=invoices` 横向溢出均为 **0px**。
- 线上 PAY-12 真实预扣/结算/退款 **10/10**（见 PAY-12 节补验）；`smoke:points` **37/37**；首页 HTTP 200；`GET /api/points-reconcile/latest` 无密钥 HTTP 401。

### 限制与注意
- 运营后台为单密钥模式（`x-ops-secret`），没有平台 `super_admin` 细粒度角色；密钥泄露需在平台 env 轮换 `POINTS_OPS_SECRET` 并通知运营重新登录（会话自动 401 退出）。审计操作人来自前端自报 `x-ops-actor`，已清洗但非强身份。
- 看板聚合按单次最多读取 accounts 5000 / ledger 10000 / orders 5000 / audit 500 行设计，适合当前项目规模；数据量放大后需改为 SQL 聚合分页。
- 兑换码明文仅创建时返回一次，遗失只能禁用后重新生成；禁用/过期/耗尽不删除记录。人工发放 `requestId` 全局唯一且跨归属冲突，重试请复用同一 `requestId`。
- PAY-10 外部阻塞已全部解除（2026-12-22）：站点 AI 真实 API 已配置并跑通测试访客真实生成扣 10 分/结算（`songs v29` 约 20s 回存 266777 bytes，歌曲 succeeded）；管理员已走完测试发票审核/开具，下载 502 修复（`ca5e066`，`invoices v9`）后返回 200/880 bytes PDF；真实超级管理员账号回跳登录/资产归并验收通过。超级管理员与普通非管理员真实账号回跳均已端到端验收；现仅余 PAY-08 支付宝商户额度（外部依赖）。

## 支付查单健壮性加固（2026-12-22，已上线）

- **现象**：真实微信支付订单 `id_6abff5e29fe583c846a0`（平台单 `ORD-20261222-8942532b83`，¥1.00 / 10 积分，账号 `aaa`）在平台收银台 iframe 已显示「✅ 支付成功」时，订单实际已在 11:42:15 入账（`points_ledger` +10，余额 10），但外层积分页可能短时（甚至在请求悬挂时持续）停在「等待支付… / 查询中…」与余额 0。
- **加固**：
  - 前端 `api.points.syncOrder` 增加 20s 请求超时，避免挂起请求让 `syncing` 一直为 true、轮询全部被跳过；
  - `PointsCenter.vue` 增加 `syncQueued`：轮询与平台 `postMessage` 在途期间不丢触发，当前查单结束后立即补查一次；
  - `functions/points.ts` 增加 `export const timeoutMs = 30000`，覆盖平台 `refresh=1` 渠道刷新（外部查单本身 12s 超时）的耗时。
- **回归与验收**：`verify:points`、`verify:reconcile`、`verify:points-page`（新增 3 项查单健壮性断言）、`verify:account`、`verify:points-risk` 全绿；`bun run build` 通过；`points v19` 与站点构建 `2026-12-22T03:46:03.811Z` 已上线；线上刷新积分页显示 `aaa`、余额 `10`，订单 `status=paid`，`/api/points/order-status` 返回 `paid:true`；`smoke:points` 37/37 通过。

## 免费领积分：公众号关注奖励 / 每日签到（2026-12-22，WECHAT-APP-REWARD）

对接 adep 平台通用「公众号关注奖励 / 每日签到」服务（`/api/v1/wechat/app-rewards/*`）：用户关注平台服务号一次性领积分，之后每天签到领积分；积分直接进入本应用积分账本，可消费 AI 音乐生成 / 高清导出，也可与充值积分合并使用。

### 架构与分工
- **平台侧**：管公众号带参二维码、扫码关注绑定（`subscribe` / `SCAN` 事件）、按 `(appKey, userId, reason, periodKey)` 幂等发放并记账；应用凭据 `X-Adep-App-Key` + `X-Adep-App-Secret`。
- **本应用侧**：`functions/_shared/mpRewards.ts`（平台客户端 + 本地入账幂等）、`functions/points.ts` 新增 4 个 `mp-*` 路由、`database/schema.sql` 新增 `points_mp_claims`；前端积分中心新增「免费领积分」页签（`tab=earn`）。
- **奖励口径**：关注一次性 +25 分、每日签到 +2 分（以平台下发 `followPoints` / `checkinPoints` 为准；平台字段缺失时兜底 25 / 2）。签到按北京时间自然日一次（平台返回 `periodKey=YYYY-MM-DD`）。
- **仅登录账号可领**：owner 取服务端会话 `account_ref`（`adep_user_<平台 userId>`），**不接受 body 里的 userId / owner**；未登录返回 `401 LOGIN_REQUIRED`，不请求平台。奖励绑定账号跨设备同步，避免游客清本地存储反复领取；游客充值 / 订单 / 兑换码不受影响。

### 接口（`functions/points.ts`，均 POST、均要求登录会话）
| 路由 | 说明 |
| --- | --- |
| `POST /api/points/mp-status` | 读关注 / 签到状态、奖励分值、公众号信息（`account / bound / followed / followClaimed / checkedInToday / followPoints / checkinPoints / dateKey`） |
| `POST /api/points/mp-qrcode` | 签发公众号关注带参二维码（`scene / qrImageUrl / expiresAt / account / followPoints / checkinPoints`） |
| `POST /api/points/mp-claim-follow` | 领取一次性关注奖励：平台 `claim-follow` → 本地 `creditMpReward` → 返回 `outcome / points / credited / balance` 与最新状态 |
| `POST /api/points/mp-checkin` | 每日签到：平台 `checkin` → 本地 `creditMpReward`（`claim_key=mp_checkin:<periodKey>`）→ 返回同上 |

前端 `web/src/api.js` 对应 `api.points.mpStatus / mpQrcode / mpClaimFollow / mpCheckin`。

### 本地数据模型与幂等
- `points_mp_claims`：`owner_id / claim_key / platform_entry_id / points / created_at`，主键 `(owner_id, claim_key)`；`mp_follow` 终身一行，`mp_checkin:YYYY-MM-DD` 每天一行。
- `creditMpReward`：先 `INSERT OR IGNORE INTO points_mp_claims` 占位，`changes=1` 才调 `grantPoints`（`reason=mp_follow|mp_checkin`、`biz_type='mp_reward'`、`biz_id=<owner>:<claimKey>`，同时生成积分批次与 `points_ledger` 流水，`balance_after` 照常写）；`changes=0` 视为本地已入账（重复点击 / 平台 `replayed`）→ 不再加分。入账异常时删除台账行并抛出，重试可成功且事务回滚不会重复加分。
- 流水 `reason` 白名单新增 `mp_follow` / `mp_checkin`（计入流水汇总的「赠送发放」，前端标签分别为「关注公众号奖励」「每日签到奖励」）。
- 平台错误码归一：`APP_REWARD_NOT_FOLLOWED → 409 MP_REWARD_NOT_FOLLOWED`；`QR_RATE_LIMITED → 429 MP_REWARD_RATE_LIMITED`；`APP_AUTH_* → 503 MP_REWARD_CONFIG_MISSING`；`WECHAT_MP_UNAVAILABLE / APP_REWARD_* → 503 MP_REWARD_UNAVAILABLE`；网络故障不透传内部细节；`timeoutMs=30000` 不变，平台单次请求超时 10s。

### 前端（`PointsCenter.vue` / `PointsPage.vue`）
- 积分中心新增「免费领积分」页签（`?tab=earn`，独立页快捷导航同步新增入口）：左卡片为关注公众号 / 每日签到任务（未登录→「登录账号后领取」；未关注→获取关注二维码并每 3s 轮询状态；扫码关注成功后自动领取 +25；已领关注奖励→展示每日签到按钮与「今日已签到 ✓」），右卡片为兑换码充值（与兑换码页签同源逻辑）。
- 未配置 `ADEP_MP_REWARDS_APP_SECRET` 时卡片显示「公众号奖励服务未配置」+ 重试，不影响其它积分功能；关窗 / 卸载停止轮询；账号登录态切换时重置任务状态并重新拉取。

### 配置与上线步骤
1. 平台 `super_admin` 登记应用（secret 只在创建响应出现一次）：
   `POST /api/v1/admin/wechat/app-rewards/apps`，body `{"appKey":"music-reel","name":"Music Reel","followPoints":25,"checkinPoints":2}`；丢了可 `PATCH .../apps/music-reel {"rotateSecret":true}` 轮换。
2. 写密钥：`ADEP_MP_REWARDS_APP_SECRET=<secret> node scripts/set-mp-rewards-secret.mjs --all`（写本地 `.env` 与平台 `music-reel` 项目 `prod` env，`isSecret=true`，回读只能看到掩码；校验原有键无丢失）。
3. 迁移数据库（新增 `points_mp_claims` 表，幂等）→ 发布云函数（`points` 含新路由）。
4. 平台前提：已开启 `WECHAT_MP_ENABLED` 且公众号 AppID/Secret 已配置；云函数出网白名单含 `adep.top`（当前已含）。
5. 环境变量（全部服务端）：`ADEP_MP_REWARDS_BASE_URL`（缺省 `https://adep.top`）、`ADEP_MP_REWARDS_APP_KEY`（缺省 `music-reel`）、`ADEP_MP_REWARDS_APP_SECRET`（必填，缺失时 `503 MP_REWARD_CONFIG_MISSING`）。

### 测试
- `bun run verify:points-mp`（新增，不联网）：53 项全绿——结构断言（schema / 路由 / 登录门槛 / 前端页签与轮询 / env 与配置脚本）、平台契约（凭据头、userId 只取会话归属、忽略 body.userId、缺分值兜底、qrcode body 仅 userId）、错误口径（未登录 401 / 未关注 409 / 缺密钥 503 / 网络故障 503 不泄露细节）、入账幂等（关注首次 +25、平台重放不重复加、账号隔离、签到首次 +2 / 同日重放不加 / 跨天 +2、入账异常回滚台账后可重试）。
- 回归：`verify:points`、`verify:points-page`、`bunx --bun vite build` 全绿。

### 上线记录（2026-12-22）
- **平台登记**：以平台 `super_admin` 短窗口登记 `music-reel` app-rewards 应用（`followPoints=25 / checkinPoints=2`，响应后立即恢复 `ops@jajabjbj.top` 为 `user` 并复核 `/api/v1/admin/*` 重新返回 403 `AUTH_FORBIDDEN`）；应用凭据校验 `GET /api/v1/wechat/app-rewards/accounts` 200（`followPoints=25 / checkinPoints=2 / accounts=1`），`status` 探针 200 `bound=false / checkedInToday=false`。
- **环境变量**：`scripts/set-mp-rewards-secret.mjs --all` 写入本地 `.env` 与线上 `music-reel` prod env（`ADEP_MP_REWARDS_BASE_URL / APP_KEY / APP_SECRET`，secret 仅掩码不回显，prod env 共 15 键）。
- **数据库迁移**：`adep db migrate database/schema.sql --confirm-db music-reel` → 新建表 1（`points_mp_claims`）、新增列 0、已存在跳过 21。
- **云函数**：`bun run deploy` 发布 12 函数（`points v22` 含 `mp-*` 路由、`invoices v12`、`songs v39`、`assets v29`、`audio v30`、`auth v10`、`lyrics v29`、`points-ops v6`、`points-pay-notify v20`、`points-reconcile v9`、`repo v26`、`videos v31`）；env 写入后复跑发布无变更（平台 env 动态生效）。
- **前端**：从干净 HEAD `50bce2e` 临时 worktree 构建并 `site deploy site --spa`（构建 `2026-12-22T09:54:13.834Z`，线上 `index-BRMA9tu9.js / index-B4-lLFan.css`，首屏包不含 `WebGLRenderer`）。
- **线上冒烟**：`smoke:points` 37/37；`POST /api/points/mp-status` 未登录 401 `LOGIN_REQUIRED`；`GET /api/invoices/eligible-orders` 200；`verify:points-mp` 53 项、`verify:invoices` 74 项本地回归通过。真实公众号关注/签到需登录账号后扫码完成（本轮未执行真实扫码）。

## 游客付费后登录引导与资产保存提示（2026-12-23，PAY-17，参照 image-text-edit）

### 背景与取舍
- image-text-edit 2026-12-23 的游客积分优化包含：游客令牌 7 天到期文案、付费成功登录强引导、游客配额限流降级文案、平台归并失败兜底测试。
- music-reel 的游客身份是浏览器本地持久 visitor id（非 `ite_guest` 7 天 KV 令牌），**没有服务端到期时间**，因此不照搬到期倒计时与配额降级文案；后端归并已由 PAY-09 覆盖（含平台 merge 失败不落绑定/不发 token），**无需改后端**。
- 本次只迁适用且必要的两点：游客付费成功后的强登录引导、游客资产仅本机保存的风险提示。

### 前端改动
- `web/src/components/PointsCenter.vue`：新增 `guestPaidCta` 状态与 `markGuestPaidCta()`（`onPaid`、`refreshOrder` 返回 paid、`closeOrder` 核验 paid 三处触发；`startPay` 清空；`watch(accountState.loggedIn)` 登录后隐藏）。未登录时在到账提示下方显示 `data-testid="guest-paid-login-cta"` 卡片：「请登录账号保存本次积分」+「当前积分仅保存在本浏览器，清除浏览器数据或更换设备将无法找回；登录后自动归并到账号并跨设备同步」，按钮 `guest-paid-login-btn` 调 `loginWithAdep`，另有「暂不登录」关闭。
- 游客账号栏文案改为「资产归属：当前游客（仅本浏览器保存）。清除浏览器数据或更换设备将无法找回；登录后积分 / 订单 / 发票跨设备同步，游客先充值 / 开票再登录会自动归并到账号。」
- `web/src/pages/PointsPage.vue` 页头游客身份改为「当前为游客资产 · 仅本浏览器保存 · 登录后自动归并」。

### 验证
- `scripts/verify/verify-points-page.mjs` 新增 4e 节 8 项断言（状态/触发点/登录后隐藏/重新支付清理/登录按钮/风险文案/页头提示）。
- 通过：`bun scripts/verify/verify-points-page.mjs`、`bun run verify:points`、`bun run verify:account`、`bun run verify:points-mp`、`bunx --bun vite build`（`index-Ds-ZfJIJ.js` / `index-B-jKu-wU.css`）。
- 未改云函数、数据库与环境变量，无需迁移或发布 functions；前端可按常规 `site:deploy` 发布。

## PAY-20 平台托管收银页统一回跳验收（2026-12-24）

- 背景：PAY-18 的项目内桥接页解决了支付宝回跳重复标签，但每个接入项目都要自建桥接页；adep 平台 BILL-045 已把回跳收口到统一托管收银页 `adep.top/pay/:orderNo`（`returnMode: 'platform'`）。
- 变更：`functions/_shared/payments.ts` 透传 `returnMode`；`functions/points.ts` 下单统一 `returnMode: 'platform'`、`returnUrl= #/points`、`payUrl= created.payUrl`；`PointsCenter.vue` 的 `isAlipayRedirect` 改为按 `channel === 'alipay'` 判断（平台托管页不误入 iframe），复用既有 opener `postMessage` 监听 + `window.open(payUrl, 'music-reel-alipay')` + `announcePaid()` 成功弹窗；`PayReturn.vue` 与 `#/pay-return/:orderId?` 路由当时保留兼容旧 pending 订单（已于 2026-12-24 晚清理移除，见「旧支付回跳逻辑清理」）。
- 实测：`bun run verify:points-page` 4f 节 10 项全绿（新平台口径 + channel 判断 + 旧桥接兼容）、`bun run verify:points` 全绿、`bun run verify:points-bills` 全绿、`bun run build` 通过（markers 8/8）。平台侧 BILL-045 已上线（镜像 `20261224-bill045`，commit `037ca115f`），生产 `/pay/ORDERCHECK` HTTP 200、openapi 含 `returnMode`、成功文案在线上 chunk；真扫码支付闭环待支付宝商户额度恢复后回归。

## 支付宝重新启用验收（PAY-08 解除，2026-12-24）

- 触发：支付宝商户侧收款额度已恢复（此前提示「该商家收款额度已暂调整为 0」）。
- 现状核实（未改代码，均为读取验证）：平台 `system_settings` 中 `payment.channel.alipay.enabled=true`；生产 `/opt/adep/.env` 的 `ALIPAY_APPID=2021007104696074`、`ALIPAY_PRIVATE_KEY/PUBLIC_KEY` 已配、`ALIPAY_CHECKOUT_MODE=redirect`，且运行容器 `adep-app` 已加载这 4 个变量；`GET https://adep.top/api/v1/billing/payment-methods` 返回 `wechatpay / alipay / corporate_transfer`；音乐站 `GET /api/points` 返回 `channels:["wechatpay","alipay"]`。
- 线上真单探测（测试访客 `verify_alipay_20261224`）：`POST /api/points/order {packageId:p10, channel:alipay}` → 200，`payUrl=https://adep.top/pay/ORD-20261224-fc6cb8d95b?token=…`（PAY-20 平台托管页）；平台 checkout 返回 `checkoutMode=redirect`、`returnMode=platform`、`return_url` 指回平台页 `&returned=1`；签名后的 `openapi.alipay.com/gateway.do` 地址在真实浏览器打开即进入支付宝收银台「扫一扫付款 1.00 元 / 收款方 *驿柯」，无「收款额度为 0」拦截页。测试单已用 `POST /api/points/order-close` 关闭归位，未产生扣款。
- 结论：支付宝对用户可见可选、下单与收银台链路正常；是否真正到账仍需一次真实小额扫码（人工）。如需复核可再下一笔 ¥1 测试单扫码支付，走 PAY-20 平台成功态 → 原标签弹「充值成功」→ 自动关闭支付标签。

## 旧支付回跳逻辑清理（2026-12-24 晚）

- 背景：PAY-18 的 `#/pay-return/:orderId` 桥接页已被 PAY-20 平台托管收银页（`returnMode=platform` → 回平台 `/pay/:orderNo` → postMessage 通知原标签 + 自动关闭支付标签）完全取代，历史 pending 单 TTL 30 分钟早已过期关闭，旧桥接链路无任何调用方。
- 移除：
  - 删除 `web/src/pages/PayReturn.vue`；`web/src/router.js` 去掉 `PayReturn` 懒加载与 `#/pay-return/:orderId?` 路由。
  - `web/src/components/PointsCenter.vue` 去掉 `PAY_RETURN_CHANNEL` / `PAY_RETURN_STORAGE_KEY`、`payReturnChannel`、`onPayReturnNotice/onPayReturnMessage/onPayReturnStorage` 三个回跳监听及 `BroadcastChannel` / `storage` 挂载与卸载清理；保留平台托管页 `message`（`adep-checkout`）与可见性刷新。
  - `functions/_shared/payments.ts`：`platformCreateOrder` 去掉可选 `returnMode` 入参，请求体固定 `returnMode: 'platform'`；`functions/points.ts` 去掉传参并更新注释。
  - `scripts/verify/verify-points-page.mjs`：4f 节旧桥接 3 条正向断言改为「旧桥接页/路由/三路监听已移除」负向断言，returnMode 断言改为校验 `_shared/payments.ts` 固定值。
  - 文档：`docs/plan-marbleFrost.md` / `docs/requirements-marbleFrost.md` 中「保留桥接页兼容旧 pending 单」口径回写为已移除。
- 实测：`node scripts/verify/verify-points-page.mjs` 全绿、`bun run build` 通过（`index-jOgNzDJt.js`，markers 8/8）；未新增 env / 依赖 / 数据表。`functions/_shared/payments.ts` 改为固定 `returnMode=platform`，需重发 `points` 云函数；`PayReturn` 路由移除需重发前端。

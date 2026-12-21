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
   - **支付宝（平台 `ALIPAY_CHECKOUT_MODE=redirect` 跳转收银台）**：订单 `payUrl` 保存平台返回的支付宝 `checkoutUrl`，浮层展示「使用支付宝完成支付」面板与「打开支付宝收银台」按钮（新窗口打开支付宝，支付完成后回跳 `https://music-reel.adep.top/#/points`）；若平台后续切到当面付二维码模式，则保存托管收银页 `payUrl` 并继续内嵌 iframe 渲染二维码；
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
- 双渠道选择（2026-12-22 晚，2026-12-22 深夜更新：**支付宝暂停启用**）：支付宝商户侧提示「该商家收款额度已暂调整为 0，请联系商家补全资料提升收款额度」，因此当前线上默认**只启用微信支付**，前端不展示渠道切换；支付宝代码与下单/查单能力保留，等资料额度就绪后再启用。
- 可选渠道由项目 env `ADEP_PAYMENT_CHANNELS`（逗号分隔，缺省取默认渠道 `ADEP_PAYMENT_CHANNEL`）控制：`GET /api/points` 返回 `channels`；前端只在超过 1 个渠道时显示单选。当前未配置该 env（默认仅 `wechatpay`），请求 `channel=alipay` 返回 `400 CHANNEL_UNAVAILABLE`「支付宝暂未启用，请使用微信支付」。
- 以后重新启用支付宝：补全支付宝商户资料/提升收款额度（如需当面付二维码再单独签约，并把平台 `ALIPAY_CHECKOUT_MODE` 切到 `qr`）后，在音乐站项目 env 设置 `ADEP_PAYMENT_CHANNELS=wechatpay,alipay` 即可恢复渠道选择，无需改代码；跳转模式前端新窗口打开平台返回的支付宝收银台地址，查单仍走 `refresh=1` 主动查单（`alipay.trade.query`）。

## 环境变量（music-reel 生产，全部 clientVisible=false，密钥仅服务端）

| 键 | 值/说明 |
| --- | --- |
| `ADEP_PAYMENT_BASE_URL` | `https://adep.top` |
| `ADEP_PAYMENT_PROJECT_ID` | `0e8976ca-11fb-4201-a78c-ed517de12335`（music-reel） |
| `ADEP_PAYMENT_API_KEY` | 平台项目 API Key（secret；label `music-reel-points-sandbox-2026-12-22`，masked `0083***oXPU`） |
| `ADEP_PAYMENT_CHANNEL` | 当前 `wechatpay`（默认渠道；设为 `sandbox` 时强制沙盒，改回即恢复真实渠道） |
| `ADEP_PAYMENT_CHANNELS` | 未配置（缺省仅默认渠道 `wechatpay`；支付宝暂停启用；以后设 `wechatpay,alipay` 重新开启） |
| `APP_PUBLIC_URL` | `https://music-reel.adep.top` |
| `AI_MUSIC_POINTS_COST` | 站点统一 AI 音乐生成每首扣积分（PAY-02）；缺省 `10`，设 `0` 免费；非法值 / 负数 / 非整数回落默认 `10`。BYOK 与站点未配置音乐服务时不扣费 |
| `FUNCTIONS_FETCH_ALLOWLIST` | 追加 `adep.top`（原 `100.64.0.2,fanyi.baidu.com,dict.youdao.com`） |

## 数据库（生产已迁移，PAY-01 幂等结构）

- `points_accounts(visitor_id PK, balance, updated_at)`
- `points_orders(id PK, visitor_id, package_id, points, amount_fen, status, platform_order_no, pay_url, channel, created_at, updated_at, paid_at)`
- `points_ledger(id PK, visitor_id, delta, reason, order_id, biz_type, biz_id, memo, balance_after, created_at)`
  - `reason` 取值：`pay`（充值入账）/ `consume`（消费扣减）/ `refund`（退款回补）/ `grant`（赠送发放）/ `expire`（过期扣减）/ `admin_adjust`（管理员调整）；旧 `spend` 已归并为 `consume`。
  - `balance_after`：该笔变动后余额；存量历史行由维护脚本按 `created_at, id` 顺序累计 delta 回填（只补 `IS NULL` 行，重复执行不覆盖）。
  - 索引：`idx_points_ledger_visitor(visitor_id, created_at DESC)`、`idx_points_ledger_reason(visitor_id, reason)`；唯一索引 `idx_points_ledger_order_reason(order_id, reason)`（旧充值入账兜底）+ `idx_points_ledger_biz(biz_type, biz_id, reason)`（新消费/退款业务键兜底）。
- `points_holds(id PK, visitor_id, biz_type, biz_id, amount, status, ledger_id, memo, created_at, settled_at, refunded_at)`
  - `status`：`held`（已预扣）/ `settled`（已结算）/ `refunded`（已退款）；唯一索引 `idx_points_holds_biz(biz_type, biz_id)` 保证同一业务键只预扣一次，`idx_points_holds_visitor` 按访客查询。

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

## 验收记录（2026-12-22）

- API 冒烟：`GET /api/points` 套餐 3 档；`POST /api/points/order {packageId:"p10"}` → `channel=sandbox`、平台单 `ORD-20261221-*`、`payUrl` 主机 `adep.top`；伪造回调返回 `paid:false` 余额保持 0；平台沙盒模拟支付后平台单 `fulfilled`，平台回调自动入账余额 10，重复 `order-status`/`points-pay-notify` 均不再加余额。
- 浏览器端到端：`music-reel.adep.top` 点击「积分」→ 浮层 → 购买体验包 → iframe 内显示「Music Reel · 10 积分」「沙盒测试 · 不产生真实扣款」「模拟支付成功（沙盒）」→ 点击后外层收到 postMessage 并显示「支付成功，已到账 10 积分」，余额 0→10，订单列表出现「10 积分 · ¥1 · 已支付」。

## 双渠道选择验收（2026-12-22）

- 积分中心购买区在启用多渠道时显示「微信支付 / 支付宝」单选并记住选择；当前默认仅启用微信支付，因此购买区不显示渠道切换；`POST /api/points/order` 接收 `channel`，非法值返回 `400 INVALID_CHANNEL`，未启用的渠道返回 `400 CHANNEL_UNAVAILABLE`。
- 微信支付：仍内嵌 `adep.top` 托管收银台 iframe 渲染二维码，`postMessage` + 2.5s 轮询（`refresh=1`）自动入账。
- 支付宝：下单响应 `checkout.checkoutMode=redirect` + `checkout.checkoutUrl` 时保存该地址；浮层展示支付宝引导面板与「打开支付宝收银台」（新窗口），页面在后台暂停轮询、回到前台立即查单确认；旧 pending 托管页订单仍可走托管页。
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

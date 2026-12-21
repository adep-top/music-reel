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
- 双渠道选择（2026-12-22 晚）：项目 env `ADEP_PAYMENT_CHANNEL` 仍作为默认渠道（`wechatpay`），用户在积分中心可切「微信支付 / 支付宝」；后端按请求 `channel` 下单，沙盒 env 仍强制走沙盒。支付宝当前平台为 `ALIPAY_CHECKOUT_MODE=redirect`，前端新窗口打开平台返回的支付宝收银台地址，不把支付宝页面塞进 iframe；查单仍走 `refresh=1` 主动查单（支付宝 `alipay.trade.query`），回调丢失也能到账。

## 环境变量（music-reel 生产，全部 clientVisible=false，密钥仅服务端）

| 键 | 值/说明 |
| --- | --- |
| `ADEP_PAYMENT_BASE_URL` | `https://adep.top` |
| `ADEP_PAYMENT_PROJECT_ID` | `0e8976ca-11fb-4201-a78c-ed517de12335`（music-reel） |
| `ADEP_PAYMENT_API_KEY` | 平台项目 API Key（secret；label `music-reel-points-sandbox-2026-12-22`，masked `0083***oXPU`） |
| `ADEP_PAYMENT_CHANNEL` | 当前 `wechatpay`（默认渠道；前端可另选支付宝；设为 `sandbox` 时强制沙盒，改回即恢复真实渠道） |
| `APP_PUBLIC_URL` | `https://music-reel.adep.top` |
| `FUNCTIONS_FETCH_ALLOWLIST` | 追加 `adep.top`（原 `100.64.0.2,fanyi.baidu.com,dict.youdao.com`） |

## 数据库（生产已迁移）

`points_accounts(visitor_id PK, balance, updated_at)`、`points_orders(id PK, visitor_id, package_id, points, amount_fen, status, platform_order_no, pay_url, channel, created_at, updated_at, paid_at)`、`points_ledger(id PK, visitor_id, delta, reason, order_id, created_at)`，索引 `idx_points_orders_visitor`、`idx_points_ledger_visitor`、唯一索引 `idx_points_ledger_order_reason(order_id, reason)`。

## 验收记录（2026-12-22）

- API 冒烟：`GET /api/points` 套餐 3 档；`POST /api/points/order {packageId:"p10"}` → `channel=sandbox`、平台单 `ORD-20261221-*`、`payUrl` 主机 `adep.top`；伪造回调返回 `paid:false` 余额保持 0；平台沙盒模拟支付后平台单 `fulfilled`，平台回调自动入账余额 10，重复 `order-status`/`points-pay-notify` 均不再加余额。
- 浏览器端到端：`music-reel.adep.top` 点击「积分」→ 浮层 → 购买体验包 → iframe 内显示「Music Reel · 10 积分」「沙盒测试 · 不产生真实扣款」「模拟支付成功（沙盒）」→ 点击后外层收到 postMessage 并显示「支付成功，已到账 10 积分」，余额 0→10，订单列表出现「10 积分 · ¥1 · 已支付」。

## 双渠道选择验收（2026-12-22）

- 积分中心购买区新增「微信支付 / 支付宝」单选，默认微信支付并记住上次选择；`POST /api/points/order` 接收 `channel`，非法值返回 `400 INVALID_CHANNEL`。
- 微信支付：仍内嵌 `adep.top` 托管收银台 iframe 渲染二维码，`postMessage` + 2.5s 轮询（`refresh=1`）自动入账。
- 支付宝：下单响应 `checkout.checkoutMode=redirect` + `checkout.checkoutUrl` 时保存该地址；浮层展示支付宝引导面板与「打开支付宝收银台」（新窗口），页面在后台暂停轮询、回到前台立即查单确认；旧 pending 托管页订单仍可走托管页。
- 线上冒烟（2026-12-22，visitor `smoke_channels_20261222`）：`channel=paypal` → `400 INVALID_CHANNEL`；`channel=alipay` → `200`、`order.channel=alipay`、`payUrl` 主机 `openapi.alipay.com`、`method=alipay.trade.page.pay` 且带签名；`channel=wechatpay` → `200`、`order.channel=wechatpay`、`payUrl` 主机 `adep.top`（托管收银页）。云函数 `points v4` / `points-pay-notify v4` 已上线，前端 408 文件已发布（构建于 2026-12-21T19:27:01.793Z），线上资源已含 `channel-wechatpay` / `channel-alipay` / `pay-alipay-panel` / `pay-alipay-link`。

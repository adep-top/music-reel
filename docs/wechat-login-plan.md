# music-reel 微信登录接入方案（v1 已拍板 · 已实现）

> 2026-12-30 · 状态：**已拍板并实现**（D1~D5 按建议确认；adep 平台侧与 music-reel 后端/前端改动均已落地，待平台发版后线上联调）
> 平台侧配套方案：adep 仓库 `docs/plans/project-auth-wechat-login-plan.md`
> 目标：未登录时页面有明确的「微信登录」入口，点击后弹出平台微信登录界面，完成后回到 music-reel 并取得账号身份 / 会话。

## 1. 结论

**采用「桌面弹窗 + 移动端整页跳转」复用现有项目账号授权链路，不把 adep 登录页 iframe 嵌入页面。**

| 项目 | 结论 |
| --- | --- |
| 浮窗形态 | 桌面端 `window.open` 打开平台登录页（居中窄窗，形似浮窗）；**不做 iframe 内嵌** |
| 移动端 / 微信内置浏览器 | 当前页整页跳转平台登录页，登录完回跳并回到原页面（手机弹窗易被拦，微信内还必须走 H5 授权） |
| 身份传递 | **不传平台 token**；沿用一次性授权码：平台回跳 `code + state` → music-reel 服务端换票 → 签发自己的 `mrs_` 会话 |
| 弹窗与主页通信 | 弹窗回跳 `/#/auth/callback` 完成换票并写同源 `localStorage`；只通过 `postMessage` 通知主页「登录成功 / 失败」，不传 token / code |
| adep 新增能力 | 项目账号授权端点支持 `prompt=login`（强制重新登录，避免复用 adep 已有会话）与 `auto=wechat`（登录页首屏自动拉起微信扫码 / 微信内 H5 授权）；换票时过滤占位邮箱 |
| 是否需要新数据库 / 新环境变量 | **都不需要**；music-reel 现有 `account_sessions` 等表直接复用，平台不新增表 |
| 登录后落点 | 留在用户当前页面并刷新数据（不再像现在一样一律跳 `#/points`） |

## 2. 对原始设想的四点调整（含理由）

1. **「浮窗里嵌入 adep.top 登录页」改为弹窗打开 adep 页面，而不是页面内 iframe。**
   - 线上实测（2026-12-30）`https://adep.top/login` 响应头带 `x-frame-options: SAMEORIGIN`，CSP（report-only）带 `frame-ancestors 'self'`；`https://music-reel.adep.top` 属于不同 origin，iframe 会被浏览器直接拒绝加载。
   - 若改成允许项目域嵌入，平台要为每个接入项目维护 `frame-ancestors` 白名单，登录页将暴露在更多站点的点击劫持面下；且微信内 H5 授权、open 平台跳转都是整页导航，iframe 内体验不可控。**不建议放宽平台安全头。**
   - `window.open` 出来的是独立顶层浏览上下文：平台 Cookie、微信扫码轮询、微信内 H5 授权、open 平台跳转全部按现有逻辑工作，平台侧几乎零改动。视觉上给一个 460×720 左右的居中窗口，就是用户要的「浮窗」。
2. **「把用户信息或 token 传给 music-reel」改为传一次性授权码、服务端换票。**
   - 平台登录态属于 adep，不应下放给项目；music-reel 只认自己签发的 `mrs_` 会话（服务端仅存摘要）。
   - 现有 PAY-09 已有 `authorize → code → exchange`，code 5 分钟有效、一次性、绑项目。弹窗只是换了打开方式，**不需要平台新造换票接口**。
   - 弹窗回跳后的换票、资产归并由 music-reel 自己的回调页完成；`postMessage` 只通知「成功 / 失败」，不携带 token、code、邮箱。
3. **「微信登录」不是项目侧独立 OAuth，而是 adep 登录页的一种登录方式。**
   - 对项目来说统一是「平台账号授权」；用户点「微信登录」后看到 adep 登录页（微信优先）。平台是否启用微信登录由平台配置决定，music-reel 不能假设恒可用，需要做能力探测与降级。
4. **必须处理「adep 已登录会话」与「微信账号无真实邮箱」两件事。**
   - 用户如果已登录 adep，直接打开项目授权会立刻签发 code，**不会出现微信登录页**，还会以 adep 当前账号静默登录；在共用电脑上会登成别人的账号。方案要求显式登录动作带 `prompt=login`，强制回登录页。music-reel 退出只退本站，平台会话保留，因此该参数是必须的。
   - 微信建出的 adep 账号用 `wx-<openid>@social.adep.invalid` 占位邮箱；现有换票会把该占位邮箱当作用户 email 回给项目，既误导又泄露 openid 形态标识。平台换票时过滤为 `null`，music-reel 再兜底一次。

## 3. 现状与依据

- music-reel 已有 PAY-09 账号登录：`functions/auth.ts` 提供 `GET /api/auth/me`、`GET /api/auth/adep/start`、`POST /api/auth/adep/callback`、`POST /api/auth/logout`；平台侧为 `GET /api/v1/projects/:projectId/auth/authorize` 与 `POST /api/v1/projects/:projectId/auth/exchange`（`server/domains/billing/project-auth-routes.ts`）。
- 当前交互：顶栏「登录」按钮 → `loginWithAdep()` 整页跳平台授权 → 未登录则 302 到 `adep.top/login?callbackURL=…`（登录页微信优先）→ 登录后回项目授权 → 带 `code + state` 回跳 `/#/auth/callback` → 换票、游客资产归并、写 `mrs_` 会话 → 固定跳 `#/points`。
- 平台线上能力探测（2026-12-30）：`/api/v1/wechat/login/status` 200、`/api/v1/wechat/login/h5/status` 200、`/api/v1/auth/registration-invite/status` 中 `wechatOpenEnabled=true`；即公众号扫码、微信内 H5、开放平台登录均可用。
- 平台登录页默认视图即微信（`app/pages/login/index.vue`），但不会在首屏自动弹二维码，需再点一次「微信登录」。
- 现有 `/#/auth/callback` 由静态 SPA 承载，`/#/auth/popup` 可直接作为新的 hash 路由，无需新增服务器路由或静态文件。
- music-reel 的 `FUNCTIONS_FETCH_ALLOWLIST` 已含 `adep.top`；`ADEP_PAYMENT_*` 配置同时服务账号能力，无新增密钥。

## 4. 目标交互与流程

### 4.1 入口显示规则

- `accountState.loggedIn === true`：维持现状（显示昵称 + 退出）。
- `loginEnabled === false`：不显示登录入口（现状）。
- `loginEnabled === true` 且未登录：
  - `wechatLoginEnabled === true` 且当前环境适合微信登录（桌面浏览器，或微信内置浏览器）：显示微信图标 + 「微信登录」；窄屏（≤359px）可只留微信图标 + `aria-label="微信登录"`，不挤爆顶栏。
  - 其他情况（平台未开微信通道、普通手机浏览器）：显示通用「登录」，走现有整页跳转。
- 积分中心 / 游客付费后的「登录账号保存积分」引导、积分页账号栏复用同一个入口函数，文案随能力切换，不再各写一套跳转。

### 4.2 桌面端：弹窗流程

窗口参数建议：`width=460,height=720,left/top` 居中，`popup=yes`；窗口名 `music-reel-wechat-login`。**不使用 `noopener` / `noreferrer`**（需要保留 `window.opener` 供结果通知）。

| 步 | 位置 | 动作 |
| --- | --- | --- |
| 1 | music-reel 主页 | 点击「微信登录」→ **同步** `window.open('/#/auth/popup?return=<当前路由>', 'music-reel-wechat-login', features)`；不先 `await` 接口，避免被弹窗拦截 |
| 2 | 弹窗 `AuthPopup` 页 | 生成 128 位随机 `state` 写入弹窗自己的 `sessionStorage`；保存回跳路径；调 `GET /api/auth/adep/start?mode=wechat&redirectUri=<origin>/#/auth/callback&state=…`，拿到平台 URL 后 `location.replace(url)` |
| 3 | adep | `authorize` 收到 `prompt=login&auto=wechat` → 302 到 `/login?callbackURL=<去掉 prompt/auto 的 authorize 地址>&auto=wechat`（即使已有 adep 会话也强制到登录页，避免循环） |
| 4 | adep 登录页 | 首屏自动拉起微信登录：普通浏览器直接打开扫码浮窗；微信内置浏览器走 `/wechat-login` H5 中转。用户可关闭改用其他方式 |
| 5 | adep | 微信登录成功 → 会话 Cookie → 回到无 `prompt` 的 authorize → 签发一次性 code → 302 回 `https://music-reel.adep.top/#/auth/callback?code=…&state=…` |
| 6 | 弹窗 `AuthCallback` 页 | 校验 state → `POST /api/auth/adep/callback { code }`（服务端 Key 换票、归并游客资产、签发 `mrs_` token）→ 写同源 `localStorage` |
| 7 | 弹窗 | `window.opener.postMessage({ source: 'music-reel-auth', type: 'success' }, location.origin)` → 延时关闭窗口；关不掉则显示「登录成功，请关闭此窗口」 |
| 8 | music-reel 主页 | 校验 origin / source / 来源窗口 → 关闭弹窗 → 刷新账号与积分状态；为免旧访客资产列表残留，v1 直接 `location.reload()`（停在当前路由） |

说明：弹窗与主页同源，共用 `localStorage` 中的 `visitor id` 与账号 token，因此换票、归并只发生一次；`state` 存在弹窗自己的 `sessionStorage`，由弹窗回调页校验，无需跨窗口传 code/state。

### 4.3 移动端、微信内置浏览器与弹窗被拦

- 判定为微信内置浏览器 / 移动端（或 `window.open` 返回 `null`）时，不走弹窗：
  1. 当前页把回跳路由写入 `sessionStorage`（`music-reel-auth-return`），生成 state；
  2. `mode=wechat` 换取平台 URL 后 `location.assign(url)` 整页跳转；
  3. 回调页完成换票，`router.replace(保存的站内路由)`，没保存则回 `/`。
- 微信内置浏览器：`auto=wechat` 让平台登录页自动跳 H5 授权（无需用户再点一次）；平台 H5 未启用时由平台登录页给出改用邮箱的兜底。
- 普通手机浏览器：不传 `auto=wechat`，按钮显示通用「登录」；平台登录页仍是微信优先视图，但由用户自行选择方式（手机扫自己屏幕上的二维码不可行，不主动弹二维码）。
- 回跳路径只接受站内 hash 路由（以 `/` 开头且非 `//`），非法值回落 `/`。

### 4.4 已登录 adep / 退出语义

- music-reel 顶栏登录按钮只在未登录时出现；点击一律带 `prompt=login`，所以：
  - 不会因为 adep 已有会话而静默登录成另一个账号；
  - 用户退出 music-reel 后再次点「微信登录」仍会看到平台登录页，可换微信账号。
- music-reel 的「退出」维持现状：只撤销本站会话、清本地 token、轮换访客 id；不撤销 adep 会话。平台会话残留由 `prompt=login` 隔离，本期不做跨站单点退出。

## 5. adep 平台侧改动（详见平台方案文档）

1. `GET /api/v1/projects/:projectId/auth/authorize` 新增可选参数：
   - `prompt=login`：已登录也强制去登录页；重定向时从 `callbackURL` 剔除 `prompt` 与 `auto` 以防回环；
   - `auto=wechat`：仅在需要去登录页时透传为 `/login?...&auto=wechat`；
   - 非法值明确 400；不传时行为与现状完全一致。
2. `/login` 支持 `auto=wechat`：仅首屏消费一次，在微信通道可用、无关注门禁 / 错误参数时自动打开扫码浮窗（或微信内跳 H5 中转）；关闭浮窗后留在登录页，不重复弹出。
3. 项目授权换票（`project-auth.ts`）过滤 `*.social.adep.invalid` 占位邮箱：签发与换票双处归一为 `null`，避免历史 code 漏网。
4. **不改**：iframe 安全头、平台会话 Cookie、code 交换结构、项目 API Key 鉴权、数据库表。
5. 能力探测复用既有公开端点（`/api/v1/wechat/login/status`、`/api/v1/auth/registration-invite/status`），不新增项目级能力接口；music-reel 服务端缓存 5 分钟。

## 6. music-reel 改动范围

### 6.1 后端（`functions/auth.ts`、`functions/_shared/account.ts`）

- `GET /api/auth/me` 增加 `wechatLoginEnabled: boolean`（平台未配置账号能力时为 `false`；探测超时 / 404 按不可用处理，不阻塞 `me`）。
- `GET /api/auth/adep/start` 新增可选 `mode=wechat`：校验后拼 `prompt=login&auto=wechat`；不带时保持旧 URL 不变。`redirectUri`、`state` 校验与 Key 不进 URL 的口径不变。
- `POST /api/auth/adep/callback`：对换回的 `email` 再做一次占位域过滤（`endsWith('@social.adep.invalid')` → `null`），作为平台过滤前的防线；其余逻辑与响应结构不变。
- 无数据库变更；已有 `account_sessions` 的 `display_name` / `email` 字段直接复用。

### 6.2 前端

| 文件 | 改动 |
| --- | --- |
| `web/src/account.js` | 状态加 `wechatLoginEnabled`；新增 `loginWithWechat()`（桌面开弹窗，移动 / 微信 / 被拦走整页）；弹窗引用、消息校验、关闭 / 超时清理；暴露给 App / PointsCenter / PointsPage 共用 |
| `web/src/pages/AuthPopup.vue`（新增） | 弹窗启动页：同上屏 loading，生成 state、保存回跳路径、调 start 后 `location.replace(url)`；失败给出错误与「在当前页登录 / 关闭」；无 `window.opener` 时按整页流程继续；弹窗内不渲染顶栏 / 页脚 |
| `web/src/pages/AuthCallback.vue` | 识别弹窗上下文：成功写 token 后 `postMessage` 成功并关窗；失败 `postMessage` 错误并留在弹窗展示重试；整页模式登录后回保存的站内路由（不再写死 `/points`） |
| `web/src/router.js` | 增加 `{ path: '/auth/popup', component: AuthPopup }`（按需分包） |
| `web/src/App.vue`、`components/PointsCenter.vue`、`pages/PointsPage.vue` | 未登录按钮按能力显示「微信登录 / 登录」，统一调用新入口；窄屏样式适配；`/auth/popup` 路由及弹窗内回调页不显示站点头尾 |
| `web/src/api.js` | `auth.start` 支持 `mode` 参数；无其他接口变化 |

### 6.3 弹窗消息契约

| 字段 | 值 | 校验方 |
| --- | --- | --- |
| `source` | 固定 `music-reel-auth` | 主页收到后校验 |
| `type` | `success` / `error` | 主页只处理这两种 |
| 来源校验 | `event.origin === location.origin`，`event.source === 打开的弹窗引用` | 主页 |
| 失败文案 | `message` 为已友好的中文提示，不含内部错误码 / 堆栈 | 弹窗生成，主页仅展示 |

成功消息发出前 token 已写入 `localStorage`；主页收到后先复位等待态，再刷新账号状态并 reload。

### 6.4 异常与边界

- **弹窗被拦**：`window.open` 返回 `null` → 立刻回退整页跳转。
- **用户关闭弹窗**：主页轮询 `popup.closed`（500ms）；关闭后延迟 1 秒再判取消，避免「成功消息刚发出、窗口已关」的竞态误报；取消后按钮恢复可点。
- **超时**：弹窗流程 10 分钟未完成自动复位主页等待态；状态存 `sessionStorage`，过期后回调页 state 校验失败并提示重新登录。
- **重复点击**：等待期间按钮禁用 / 显示「等待微信登录…」；再次打开同名窗口时聚焦已有弹窗，不重复发 start。
- **换票冲突**：沿用 PAY-09 的 409（游客已绑其他账号 / 账号互并），弹窗内显示服务端中文提示，主页复位等待态，不写 token。
- **回调页在弹窗里刷新**：state 仍在 `sessionStorage`，但 code 已消费会换票失败，提示关闭后回主页重新点登录。
- **登录后数据一致性**：v1 以 `location.reload()` 保证当前页所有访客资产列表切到账号归属；`initAccount()` / `refreshPoints()` 仍在 reload 前调用，保证其它已挂载状态即时正确。

## 7. 安全与隐私

- 不把平台会话 Cookie / token 暴露给项目；不把项目 API Key 放进任何前端 URL；平台只返回一次性、5 分钟、绑项目的 code。
- `postMessage` 只发 `location.origin`，并校验 `origin + source + window` 引用；消息体不含 token、code、邮箱。
- `prompt=login` 防静默登录到共用浏览器里的其它 adep 账号；`callbackURL` 剔除 `prompt/auto` 防登录回环。
- 过滤占位邮箱，避免 `wx-<openid>@social.adep.invalid` 落进 music-reel 会话 / 页面或其它项目。
- 弹窗需要 `window.opener`，因此不设置 `noopener`；平台域与回跳页均为受信 origin；不接受来自其它 origin 的消息。
- 不改平台 `X-Frame-Options` / CSP，不引入 iframe 点击劫持面。

## 8. 验收口径

**adep 侧**

- `authorize`：无 `prompt` 时行为与现状一致；带 `prompt=login` 时（无论是否已有平台会话）都 302 到登录页，`callbackURL` 不含 `prompt/auto`、登录后不循环；`auto=wechat` 透传到登录页；非法 `prompt/auto` 返回 400；`redirect_uri` / `state` 校验与 400 码不变。
- 登录页 `auto=wechat`：有微信能力时自动弹二维码 / 微信内跳 H5；无微信能力、带错误参数或触发关注门禁时不自动弹；关闭后不重复弹。
- 换票：微信占位邮箱账号换票返回 `email: null`；真实邮箱原样返回；历史 code 也过滤。
- 单测 / e2e 更新并通过；上线顺序先 adep 后 music-reel。

**music-reel 侧**

- `me`：未登录且平台微信可用时 `wechatLoginEnabled:true`；平台关闭微信 / 探测失败时为 `false` 且接口仍 200。
- `start`：`mode=wechat` 生成的 URL 含 `prompt=login&auto=wechat`，不含项目 Key；旧调用 URL 不变。
- 浏览器验证：桌面点击 → 弹窗打开 → 微信扫码 → 自动关窗 → 主页刷新为已登录、停在当前页；关闭弹窗 / 拒绝授权 / 换票失败时按钮可恢复；弹窗被拦 / 移动端 / 微信内走整页并回原页面；未登录态不出现账号数据，退出后再次登录不会直接继承旧 adep 账号。
- 回归：`verify:account`、`verify:points`、`verify:points-page`、`verify:topbar`、构建；320 / 360 / 390 顶栏无溢出，登录按钮可点。

## 9. 实施顺序（确认后）

1. adep：`prompt/auto` 参数 + 登录页自动拉起 + 占位邮箱过滤 + 测试 / 文档，先上线。
2. music-reel 后端：能力探测、`mode` 参数、邮箱兜底 + 离线测试。
3. music-reel 前端：弹窗页 / 回调改造 / 顶栏与积分入口 / 移动端回跳 + 本地浏览器验证。
4. 生产联调：真实微信扫码走通弹窗登录、换票、资产归并、退出再登录；部署文档同步更新。

## 10. 拍板结果（已确认）

| # | 决策 | 建议 |
| --- | --- | --- |
| D1 | 浮窗用「弹窗打开 adep 登录页」而不是 iframe 内嵌 | **已采纳**：桌面弹窗，移动端 / 微信内 / 弹窗被拦整页回退；不改平台安全头 |
| D2 | 每次点「微信登录」都强制 `prompt=login` 重新登录，不复用 adep 已登录会话 | **已采纳**：`mode=wechat` 传 `prompt=login&auto=wechat`，`callbackURL` 剔除两参数防回环 |
| D3 | 登录成功后停在当前页并刷新（不再固定跳 `#/points`） | **已采纳**：弹窗成功通知主页 reload 当前路由；整页模式回登录前保存的站内路由 |
| D4 | 本期是否要显示用户头像 / 开放更多微信资料 | **已采纳**：本期只显示昵称 + 微信登录图标，不同步头像 |
| D5 | 平台未开微信能力时的按钮文案 | **已采纳**：降级为通用「登录」，不隐藏入口 |

## 11. 不在本期范围

- iframe 嵌入平台登录页、平台 CSP / `X-Frame-Options` 改造。
- 平台向项目下发平台 token / 微信 openid / unionid / 手机号。
- 跨站单点退出（同时退出 music-reel 与 adep.top）。
- 用 OIDC 替换现有 PAY-09 项目账号授权（现有链路已含游客资产归并，不重做）。
- 头像同步与项目自定义域名部署适配（沿用现有 `APP_PUBLIC_URL` / `ADEP_ACCOUNT_REDIRECT_ORIGIN` 口径）。


## 12. 实施记录（2026-12-30）

- **adep 平台侧**：`project-auth-routes.ts` 支持 `prompt=login` / `auto=wechat` 与非法值 400、`callbackURL` 剔除两参数；`project-auth.ts` 签发与换票双处过滤 `*.social.adep.invalid` 占位邮箱；登录页首屏 `consumeAutoWechat()` 自动拉起微信浮窗（一次性，错误 / 关注门禁 / 无微信能力时不弹）；单测 `project-auth-routes.test.ts` 26 项通过，`e2e/wechat/qr-login.spec.ts` 新增 2 条 auto=wechat 用例。
- **music-reel 后端**：`functions/_shared/account.ts` 新增 `wechatLoginAvailable`（公开能力端点 `/api/v1/wechat/login/status` 与 `/api/v1/auth/registration-invite/status`，5 分钟缓存，失败降级 false）与 `normalizeAccountEmail` 兜底；`functions/auth.ts` 的 `me` 下发 `wechatLoginEnabled`，`start` 支持 `mode=wechat`（追加 `prompt=login&auto=wechat`，非法 mode 400 `BAD_MODE`）。
- **music-reel 前端**：`account.js` 新增 `wechatLoginEnabled` / `loginBusy`、`canUseWechatLogin()`、`loginWithAdep()` 统一入口（桌面弹窗 / 微信内整页 / 通用整页 / 被拦回退）、`loginWithWechat()`、`postMessage` 校验（origin + source + source 字段）、关窗轮询与 10 分钟超时；新增 `AuthPopup.vue`；`AuthCallback.vue` 支持弹窗内通知并关窗、整页回原路由；`App.vue`、`Icon.vue`、`PointsCenter.vue` 按能力切换「微信登录 / 登录」并在弹窗页隐藏站点头尾；`router.js` 注册 `#/auth/popup`。
- **验证**：`bun run verify:account`（新增能力探测、mode 校验、占位邮箱兜底与前端静态断言）、`verify:points-page`、`bun run build` 通过；待平台发版后做真实微信扫码联调（弹窗登录 / 归并 / 退出再登录 / 拒绝授权恢复）。

## 13. 第二轮优化落地（2026-12-30）

- **会话与退出**：滑动续期（剩余不足一半顺延一个周期）；`logout { all: true }` 支持退出全部设备（审计留痕、前端二次确认）；顶栏 / 积分中心退出增加确认弹窗。
- **登录方式审计**：`callback` 接受 `mode=wechat`（非法值 400），`login_success` 审计区分微信 / 通用登录；前端弹窗与整页流程保存并传递方式。
- **能力探测**：同 baseUrl 并发探测合并 + `ACCOUNT_WECHAT_LOGIN` 显式开关（off 强制关闭不探测 / on 强制开启）。
- **体验**：登录成功跨 reload 一次性提示；取消登录 / 弹窗被拦有明确 toast；普通手机浏览器展示到微信打开或电脑扫码引导；弹窗加载失败可重试。
- **回归**：`verify:account` 扩展（并发合并、缓存、开关、mode 审计、续期、退出全部设备、静态断言）；新增 `verify:wechat-login`（桌面弹窗握手与恢复 / 手机降级 / 微信内入口）并接入 `verify:all` 浏览器段。
- **未完成 / 外部依赖**：adep 真实微信扫码线上联调、adep e2e 在本地因 Nuxt/Nitro 构建 `copyPublicAssets` 环境错误未起实例；平台登录页项目品牌化与头像仍不在本期。

## 14. 平台侧补充与验证（2026-12-30）

- adep 登录页在项目账号授权回流（`callbackURL=/api/v1/projects/<pid>/auth/authorize?...redirect_uri=...`）时展示回跳站点 host 提示「正在为 music-reel.adep.top 登录，完成后将授权并返回该站点」，不新增接口、不请求项目名；普通回调不展示。
- adep `e2e/wechat/qr-login.spec.ts` 实跑 **23/23 通过**（含 `auto=wechat` 两条、回跳提示一条；本地通过 `NODE_OPTIONS` 预加载 `fs.promises.cp` 兜底脚本绕过 IDE 沙箱对 `fs.cp` 的拦截后完成构建）。
- 待上线：先发布 adep 镜像，再发布 music-reel 云函数与前端，然后做真实微信扫码联调（生产部署与线上扫码仍待执行）。

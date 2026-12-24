// PAY-13 积分中心独立页回归（静态结构断言，不联网）：路由/深链/页签/账号归属提示/发票刷新与轮询/旧浮层兼容。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

let fails = 0
const ok = (c, m) => { if (c) console.log('  ✓', m); else { fails++; console.error('  ✗', m) } }
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const router = read('../../web/src/router.js')
const app = read('../../web/src/App.vue')
const page = read('../../web/src/pages/PointsPage.vue')
const payReturn = read('../../web/src/pages/PayReturn.vue')
const center = read('../../web/src/components/PointsCenter.vue')
const points = read('../../web/src/points.js')
const drop = read('../../web/src/pages/Drop.vue')
const composer = read('../../web/src/pages/Composer.vue')
const apiJs = read('../../web/src/api.js')
const pointsFn = read('../../functions/points.ts')

console.log('\n== 1. 独立路由与顶栏入口 ==')
ok(router.includes("const PointsPage = () => import('./pages/PointsPage.vue')"), 'router 懒加载 PointsPage')
ok(/\{\s*path:\s*'\/points',\s*component:\s*PointsPage\s*\}/.test(router), '路由 #/points 渲染独立页 PointsPage（不再挂 Home）')
ok(app.includes('function goPoints()') && app.includes('@click="goPoints"'), '顶栏积分入口点击跳转独立页')
ok(!/if \(route\.path === '\/points'\) openPointsCenter\(\)/.test(app), '不再在 /points 自动弹旧浮层（避免与独立页重复）')
ok(center.includes('v-if="embedded || pointsUi.open"') && points.includes('export function openPointsCenter()'), '旧浮层入口保留（embedded 参数复用同一组件）')
ok(drop.includes('openPointsCenter()') && composer.includes('openPointsCenter()'), 'Drop/Composer 余额不足仍可快捷唤起浮层（兼容）')

console.log('\n== 2. 深链支持 ==')
ok(page.includes("q('tab')") && page.includes("q('order')") && page.includes("q('invoice')"), 'PointsPage 读取 ?tab / ?order / ?invoice')
ok(page.includes(':initial-tab="initialTab"') && page.includes(':initial-order="initialOrder"'), '初始页签/订单透传 PointsCenter')
ok(page.includes('data-testid="points-nav-orders"') && page.includes('data-testid="points-nav-invoices"'), '购买/充值记录/积分明细/发票/兑换码快捷入口（含订单与发票直达）')
ok(center.includes('function syncEmbeddedUrl') && center.includes('window.history.replaceState'), '独立页页签/订单状态写回地址栏（刷新保持）')
ok(center.includes('function initDeepLink') && center.includes("want === 'orders'") && center.includes('detailOrder.value = found'), '深链 ?tab=orders&order=... 自动加载并打开订单详情')
ok(center.includes('props.initialOrder') && center.includes('o.id === key || o.orderNo === key || o.platformOrderNo === key'), '订单深链按本地单号/商户单号/平台单号查找')
ok(center.includes('未找到对应订单'), '深链订单不存在/不属于本人时有明确提示')

console.log('\n== 3. 页签与账号归属 ==')
for (const id of ['recharge', 'orders', 'ledger', 'invoices', 'redeem']) {
  ok(center.includes(`id: '${id}'`), `页签包含 ${id}`)
}
ok(center.includes('data-testid="tab-pane-redeem"') && center.includes('data-testid="redeem-input"'), '兑换码独立页签 + 输入框')
ok(page.includes('accountState.loggedIn') && page.includes('points-page-identity'), '页面头部展示账号登录状态')
ok(center.includes('data-testid="account-ownership-hint"') && center.includes('资产归属：当前游客') && center.includes('资产归属：平台账号'), '页面内展示游客/账号资产归属提示')
ok(center.includes('账号已绑定') && center.includes('accountState'), '保留账号已绑定标识')

console.log('\n== 4. 发票刷新/轮询/下载 ==')
ok(center.includes('data-testid="invoice-refresh"') && center.includes('async function refreshInvoices()'), '发票申请记录提供手动刷新状态按钮')
ok(center.includes('function startInvoicePoll()') && center.includes('setInterval(') && center.includes('loadApplications(true)'), '处理中申请自动轮询（10s）')
ok(center.includes("a.status === 'pending' || a.status === 'issuing'"), '仅 pending/issuing 申请触发轮询')
ok(center.includes('发票状态更新：') && center.includes('toast(`发票状态更新'), '状态变化有站内提示（notice + toast）')
ok(center.includes('app.status === \'issued\' && app.hasFile') && center.includes('downloadInvoice(app)'), '已开具可下载电子发票')
ok(center.includes('function parseTimeMs(v)') && center.includes('const t = Date.parse(v)'), '发票时间兼容平台 ISO 字符串，避免显示 1970')
ok(center.includes('fmtDateTime(app.issuedAt || app.createdAt)'), '已开具申请优先展示开具时间，未开具回退申请时间')
ok(center.includes('invoiceFocusId') && center.includes('is-focused'), '?invoice= 深链定位并高亮对应申请')
ok(center.includes('stopInvoicePoll()'), '组件卸载清理轮询定时器')

console.log('\n== 4b. 支付查单健壮性 ==')
ok(apiJs.includes("syncOrder: (orderId) => request('points/order-status'") && apiJs.includes('timeoutMs: 20000'), '前端查单请求带 20s 超时，避免永久停在查询中')
ok(center.includes('let syncQueued = false') && center.includes('if (syncing.value) {') && center.includes('syncQueued = true'), '查单在途时保留 postMessage/轮询触发，结束后补查')
ok(pointsFn.includes('export const timeoutMs = 30000'), 'points 云函数超时 30s，覆盖平台刷新查单耗时')

console.log('\n== 4c. 站点统一 AI 音乐状态提示 ==')
ok(composer.includes('siteAiReady') && composer.includes('站点统一 AI 音乐服务已启用'), '站点已配置 AI 时状态条不再误报「尚未配置」')
ok(composer.includes('无需填写 Key') && composer.includes('每次生成消耗'), '站点 AI 启用时明确告知无需 Key 与积分消耗')
ok(composer.includes('使用自带 Key') && composer.includes('v-else>尚未配置 AI 音乐服务'), '未配置时保留配置引导，已配置站点时仍可切自带 Key')
ok(!composer.includes('setInterval(async') && composer.includes('串行轮询') && composer.includes('setTimeout(run, delay)'), 'AI 生成轮询改为串行 setTimeout，避免请求重叠堆积')
ok(composer.includes('AI 正在谱曲'), '轮询期间展示谱曲进度提示而非停留提交中')

console.log('\n== 4d. 发票互锁与体验增强（对齐 image-text-edit P10-T1） ==')
ok(center.includes('data-testid="invoice-note"') && center.includes('INVOICE_NOTE_MAX'), '开票申请支持备注输入（最多 200 字）')
ok(center.includes("String(invoiceState.note || '').trim()") && center.includes('orderIds: [...invoiceState.selected], note }'), '提交申请携带备注 note')
ok(center.includes('async function loadEligibleMore()') && center.includes('data-testid="invoice-eligible-more"'), '可开票订单支持分页「加载更多」')
ok(center.includes('data-testid="invoice-apps-total"') && center.includes('hasProcessingInvoiceApps'), '申请记录展示总条数与处理中自动刷新提示')
ok(center.includes("code === 'INVOICE_ORDER_NOT_ELIGIBLE'") && center.includes('所选订单已退款或当前状态不可开票'), '不可开票错误码有明确文案并刷新可开票列表')
ok(center.includes('开票申请已提交${app.applyNo') && center.includes('highlightAppId'), '提交成功提示含申请号并高亮新申请')
ok(center.includes('已退款订单不可开票') && center.includes('已退款订单不可申请开票'), '已退款订单不可开票提示（可开票列表 + 订单详情）')
ok(!center.includes('eligibleError.value'), '提交校验/错误写入响应式字段（不再误用 eligibleError.value）')

console.log('\n== 4e. 游客付费后强登录引导（对齐 image-text-edit 2026-12-23 优化） ==')
ok(center.includes('const guestPaidCta = ref(false)') && center.includes('function markGuestPaidCta()'), '游客付费引导状态与标记函数存在')
ok((center.match(/markGuestPaidCta\(\)/g) || []).length >= 4, '支付成功回调 / 订单刷新 / 关单核验均已触发游客登录引导')
ok(center.includes('if (res?.paid) {\n      notice.value = `支付成功，已到账 ${res.order?.points ?? order.points} 积分`\n      markGuestPaidCta()'), '订单刷新支付成功时展示引导')
ok(center.includes('watch(() => accountState.loggedIn') && center.includes('guestPaidCta.value = false'), '登录后自动隐藏游客引导')
ok(center.includes('guestPaidCta.value = false') && center.includes('function startPay') , '重新发起支付时清除旧引导')
ok(center.includes('data-testid="guest-paid-login-cta"') && center.includes('data-testid="guest-paid-login-btn"') && center.includes('@click="loginWithAdep"'), '引导卡片提供登录按钮触发平台账号登录')
ok(center.includes('清除浏览器数据或更换设备将无法找回') && center.includes('登录账号保存积分'), '游客资产提示明确本机保存风险与登录保存收益')
ok(page.includes('当前为游客资产 · 仅本浏览器保存 · 登录后自动归并'), '独立页头部同步游客保存提示')

console.log('\n== 4f. 支付宝回跳自动关闭支付标签 ==')
ok(router.includes("const PayReturn = () => import('./pages/PayReturn.vue')"), 'router 懒加载回跳桥接页 PayReturn（不拖首屏包）')
ok(/\{\s*path:\s*'\/pay-return\/:orderId\?',\s*component:\s*PayReturn\s*\}/.test(router), '路由 #/pay-return/:orderId? 渲染桥接页')
ok(pointsFn.includes('/#/pay-return/${encodeURIComponent(orderId)}') && pointsFn.includes("effectiveChannel === 'alipay'"), '支付宝订单 returnUrl 指向桥接页（其他渠道仍回 #/points）')
ok(center.includes("window.open(url, ALIPAY_WINDOW_NAME)") && !/data-testid="pay-alipay-link"[^>]*\n?[^<]*target="_blank"/.test(center), '支付宝收银台用 window.open 打开（保留脚本打开关系，回跳页可自关）')
ok(center.includes('<button type="button" class="pay-alipay-btn" data-testid="pay-alipay-link" @click="openAlipay">'), '支付宝引导按钮改为 button（不再 target=_blank 硬开新标签）')
ok(center.includes("new BroadcastChannel(PAY_RETURN_CHANNEL)") && center.includes('onPayReturnMessage') && center.includes('onPayReturnStorage'), '原标签三路监听回跳通知（BroadcastChannel / opener postMessage / storage）')
ok(center.includes('支付宝标签会自动关闭并回到本页'), '支付宝引导文案说明会自动关闭支付标签')
ok(payReturn.includes('window.close()') && payReturn.includes('notifyOriginalTab()') && payReturn.includes('BroadcastChannel'), '桥接页通知原标签后尝试自动关闭自身')
ok(payReturn.includes('api.points.syncOrder(orderId)') && payReturn.includes('.catch(() => undefined)'), '桥接页顺手触发幂等查单（原标签已关闭也能入账）')
ok(payReturn.includes('data-testid="pay-return-fallback"') && payReturn.includes('data-testid="pay-return-go"'), '自动关闭被浏览器拦截时有兜底出口，不白屏卡住')

console.log('\n== 5. 移动端布局与构建 ==')
ok(center.includes('.points-page-wrap .points-panel.embedded') && center.includes('@media (max-width: 640px)'), '独立页嵌入样式 + 移动端媒体查询')
ok(page.includes('@media (max-width: 640px)'), '独立页头部移动端适配')

if (fails) { console.error(`\n✗ verify:points-page 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:points-page 全部通过')

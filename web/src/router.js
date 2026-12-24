// Hash 路由：#/、#/composer、#/drop/:id（默认编排台 = 3D 纸墙）、#/gallery
// v3.28 起默认生成效果就是 3D 纸墙：/editor/:id 一律转到 /drop/:id，
// 旧版编排台只在 /editor-legacy/:id 保留（回归与旧链接兼容，页面自带「已停用」提示）。
import { createRouter, createWebHashHistory } from 'vue-router'
// v3.35 首屏分包：只有落地页（Home）走静态引入，其余页面全部按需加载。
// 分包前 index-*.js 是 1.2MB 单包——里面有大头是旧版编排台的 three（~600KB）、引擎与 7 套卡面、
// 纸墙的 mdPlan/对位/导出器，只看首页的人也要全下完才能交互。分包后首屏只剩公共壳。
const Composer = () => import('./pages/Composer.vue')
const Editor = () => import('./pages/Editor.vue')
const Gallery = () => import('./pages/Gallery.vue')
const Drop = () => import('./pages/Drop.vue')
const AuthCallback = () => import('./pages/AuthCallback.vue')
const PointsPage = () => import('./pages/PointsPage.vue')
const PayReturn = () => import('./pages/PayReturn.vue')
const OpsPage = () => import('./pages/OpsPage.vue')
import Home from './pages/Home.vue'
import { clearToasts } from './ui.js'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: Home },
    { path: '/composer', component: Composer },
    // 旧链接一律落到 3D 纸墙（默认方案）
    { path: '/editor/:id', redirect: (to) => `/drop/${to.params.id}` },
    { path: '/editor', redirect: '/composer' },
    // 旧版编排台：仅保留给回归测试与历史链接排查，产品入口不再指向这里
    { path: '/editor-legacy/:id', component: Editor, props: true },
    { path: '/gallery', component: Gallery },
    // 3D 纸墙编排台（默认）：新作品的生成、试听、对位校准、导出都在这里
    { path: '/drop/:id', component: Drop, props: true },
    // 账号登录回调（平台回跳携带 code/state；页面内完成换票与归并）
    { path: '/auth/callback', component: AuthCallback },
    // PAY-13 积分中心独立页面（可深链 ?tab=orders&order=...）；旧浮层入口保留供页面内快捷唤起
    { path: '/points', component: PointsPage },
    // 支付宝收银台支付成功后的回跳桥接页：通知原标签查单并自动关闭支付标签（支付宝会在 return_url 后追加查询参数）
    { path: '/pay-return/:orderId?', component: PayReturn },
    // PAY-14 积分运营后台（#/ops）：页面本身门禁 + 所有 /api/points-ops/* 接口强制 x-ops-secret 鉴权与审计
    { path: '/ops', component: OpsPage },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

// R1-03 / R1-11：路由切换后回到页面顶部，并清理上一页遗留的轻提示（带 hash 锚点的跳转交给浏览器默认行为）
router.afterEach((to, _from, failure) => {
  if (failure) return
  clearToasts()
  if (to.hash) return
  if (typeof window === 'undefined') return
  window.scrollTo(0, 0)
  // 页面切换有 out-in 过渡：下一帧再兜一次，避免新页面挂载后仍停在中段
  requestAnimationFrame(() => {
    if (!to.hash) window.scrollTo(0, 0)
  })
})

export default router
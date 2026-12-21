// Hash 路由：#/、#/composer、#/editor/:id、#/gallery、#/drop/:id
import { createRouter, createWebHashHistory } from 'vue-router'
import Home from './pages/Home.vue'
import Composer from './pages/Composer.vue'
import Editor from './pages/Editor.vue'
import Gallery from './pages/Gallery.vue'
import Drop from './pages/Drop.vue'
import { clearToasts } from './ui.js'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: Home },
    { path: '/composer', component: Composer },
    { path: '/editor/:id', component: Editor, props: true },
    { path: '/editor', component: Editor, props: true },
    { path: '/gallery', component: Gallery },
    // 小球坠落（3D 纸墙）编排台：同一首歌唱片的另一种成片风格
    { path: '/drop/:id', component: Drop, props: true },
    // 积分中心（模态浮层由 App 挂载；独立路径用于回跳 / 直达时自动打开浮层）
    { path: '/points', component: Home },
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
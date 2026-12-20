// Hash 路由：#/、#/composer、#/editor/:id、#/gallery
import { createRouter, createWebHashHistory } from 'vue-router'
import Home from './pages/Home.vue'
import Composer from './pages/Composer.vue'
import Editor from './pages/Editor.vue'
import Gallery from './pages/Gallery.vue'

export default createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: Home },
    { path: '/composer', component: Composer },
    { path: '/editor/:id', component: Editor, props: true },
    { path: '/editor', component: Editor, props: true },
    { path: '/gallery', component: Gallery },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
// Hash 路由：#/、#/composer、#/editor/:id、#/gallery
import { renderHome } from './pages/home.js?v=16'
import { renderComposer } from './pages/composer.js?v=16'
import { renderEditor } from './pages/editor.js?v=16'
import { renderGallery } from './pages/gallery.js?v=16'

const routes = [
  { re: /^#\/?$/, page: renderHome },
  { re: /^#\/composer\/?$/, page: renderComposer },
  { re: /^#\/editor\/([\w-]+)\/?$/, page: renderEditor },
  { re: /^#\/editor\/?$/, page: renderEditor },
  { re: /^#\/gallery\/?$/, page: renderGallery },
]

export function resolveRoute() {
  const hash = location.hash || '#/'
  const [path] = hash.split('?')
  for (const r of routes) {
    const m = path.match(r.re)
    if (m) return { page: r.page, params: m.slice(1) }
  }
  return { page: renderHome, params: [] }
}

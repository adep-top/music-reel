import { resolveRoute } from './router.js?v=16'

function mount() {
  const app = document.getElementById('app')
  app.innerHTML = ''
  const { page, params } = resolveRoute()
  Promise.resolve(page(app, params)).catch((err) => {
    app.innerHTML = ''
    const box = document.createElement('div')
    box.className = 'panel error'
    box.textContent = `页面加载失败：${err.message}`
    app.append(box)
  })
}

window.addEventListener('hashchange', mount)
mount()

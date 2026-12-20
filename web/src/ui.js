// 轻量 DOM 工具。
export function $(sel, root = document) { return root.querySelector(sel) }

export function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'html') el.innerHTML = v
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v)
    else if (k === 'value') el.value = v
    else el.setAttribute(k, v)
  }
  for (const c of [].concat(children)) {
    if (c == null || c === false) continue
    el.append(c.nodeType ? c : document.createTextNode(c))
  }
  return el
}

export function fmtTime(ms) {
  if (!ms || ms < 0) return '0:00'
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

let toastTimer
export function toast(msg) {
  let bar = $('.toast')
  if (!bar) {
    bar = h('div', { class: 'toast' })
    bar.style.cssText = 'position:fixed;left:50%;bottom:40px;transform:translateX(-50%);background:rgba(0,0,0,.8);padding:10px 16px;border-radius:12px;font-size:13px;z-index:99'
    document.body.append(bar)
  }
  bar.textContent = msg
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => bar.remove(), 2200)
}

import { api } from '../api.js?v=11'
import { h, fmtDate, toast } from '../ui.js?v=11'

export async function renderGallery(container) {
  container.append(h('h2', { style: 'margin:0 0 18px' }, ['作品库']))
  const grid = h('div', { class: 'gallery-grid' })
  container.append(grid)

  let videos = []
  try {
    videos = (await api.videos.list()).videos || []
  } catch (err) {
    container.append(h('div', { class: 'panel error' }, [err.message]))
    return
  }

  if (!videos.length) {
    container.append(h('div', { class: 'panel', style: 'text-align:center;color:var(--muted)' }, [
      '还没有作品，', h('a', { href: '#/composer', style: 'color:var(--accent)' }, ['去音乐台创作 →']),
    ]))
    return
  }

  const refresh = async () => {
    grid.innerHTML = ''
    const list = (await api.videos.list()).videos || []
    list.forEach((v) => grid.append(card(v, refresh)))
  }
  videos.forEach((v) => grid.append(card(v, refresh)))
}

function card(v, refresh) {
  const thumb = h('div', { class: 'thumb' })
  if (v.resultUrl) {
    const vid = h('video', { src: v.resultUrl, controls: true, muted: true, loop: true })
    thumb.append(vid)
  } else if (v.coverUrl) {
    thumb.append(h('img', { src: v.coverUrl, alt: v.title }))
  } else {
    thumb.append(h('div', { style: 'width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:34px' }, ['🎵']))
  }

  const actions = h('div', { class: 'actions' }, [
    h('a', { class: 'btn', href: `#/editor/${v.id}` }, ['✏️ 编辑']),
  ])
  if (v.resultUrl) {
    actions.append(h('a', { class: 'btn', href: v.resultUrl, download: 'reel.webm', target: '_blank' }, ['⬇️ 下载']))
  }
  const del = h('button', { class: 'btn danger' }, ['🗑 删除'])
  del.addEventListener('click', async () => {
    if (!confirm(`确定删除「${v.title}」？`)) return
    try {
      await api.videos.remove(v.id)
      toast('已删除')
      refresh()
    } catch (err) { toast(err.message) }
  })
  actions.append(del)

  return h('div', { class: 'g-card' }, [
    thumb,
    h('div', { class: 'body' }, [
      h('p', { class: 'title' }, [v.title]),
      h('p', { class: 'meta' }, [
        h('span', { class: 'badge' + (v.status === 'exported' ? ' exported' : '') }, [v.status === 'exported' ? '已导出' : '草稿']),
        ` · ${fmtDate(v.updatedAt)}`,
      ]),
    ]),
    actions,
  ])
}

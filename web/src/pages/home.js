import { api } from '../api.js?v=10'
import { h, fmtDate } from '../ui.js?v=10'

export async function renderHome(container) {
  container.append(
    h('div', { class: 'hero' }, [
      h('h1', {}, ['把音乐变成一支情绪卡片 MV']),
      h('p', {}, ['AI 生成或上传一段音乐，自动配上雾感毛玻璃歌词卡片与飘落粒子，导出竖屏成片。']),
    ]),
    h('div', { class: 'entry-grid' }, [
      h('a', { class: 'entry-card', href: '#/composer?mode=ai' }, [
        h('div', { class: 'icon' }, ['✨']),
        h('h3', {}, ['提示词生成音乐']),
        h('p', {}, ['描述情绪与风格，AI 谱曲后再编排成片']),
      ]),
      h('a', { class: 'entry-card', href: '#/composer?mode=upload' }, [
        h('div', { class: 'icon' }, ['🎧']),
        h('h3', {}, ['上传音乐成片']),
        h('p', {}, ['上传已有曲目与歌词，直接进入编排台']),
      ]),
    ]),
  )

  try {
    const { videos } = await api.videos.list()
    if (videos?.length) {
      container.append(h('h3', { style: 'margin:10px 0 14px' }, ['最近作品']))
      const grid = h('div', { class: 'gallery-grid' })
      videos.slice(0, 4).forEach((v) => grid.append(miniCard(v)))
      container.append(grid)
    }
  } catch { /* 离线时静默 */ }
}

function miniCard(v) {
  return h('a', { class: 'g-card', href: `#/editor/${v.id}` }, [
    h('div', { class: 'thumb' }, [
      v.coverUrl
        ? h('img', { src: v.coverUrl, alt: v.title })
        : h('div', { style: 'width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:34px' }, ['🎵']),
    ]),
    h('div', { class: 'body' }, [
      h('p', { class: 'title' }, [v.title]),
      h('p', { class: 'meta' }, [`${v.status === 'exported' ? '已导出' : '草稿'} · ${fmtDate(v.updatedAt)}`]),
    ]),
  ])
}

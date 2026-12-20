// 本地暂存：编排草稿（未入库前的临时配置 / 选中歌曲）。
const KEY = 'music-reel-draft'

export const draft = {
  load() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {} } catch { return {} }
  },
  save(patch) {
    localStorage.setItem(KEY, JSON.stringify({ ...draft.load(), ...patch }))
  },
  clear() { localStorage.removeItem(KEY) },
}

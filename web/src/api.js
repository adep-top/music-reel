// 云函数调用封装：前缀 /api，与 functions/ 下文件名对齐。
const BASE = '/api'

// ---------- 匿名访客标识（R1-01） ----------
// 首次访问生成并持久化在 localStorage；每次请求随 x-visitor-id 头上送，云函数按它隔离歌曲 / 作品 / 素材。
export const VISITOR_ID_KEY = 'music-reel-visitor-id'
const VISITOR_ID_RE = /^[A-Za-z0-9_-]{8,64}$/
let memoryVisitorId = ''

function newVisitorId() {
  const bytes = new Uint8Array(12)
  const c = globalThis.crypto
  if (c?.getRandomValues) c.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  return 'v_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function getVisitorId() {
  let id = ''
  try { id = localStorage.getItem(VISITOR_ID_KEY) || '' } catch { /* 忽略隐私模式 */ }
  if (!VISITOR_ID_RE.test(id)) {
    id = memoryVisitorId || newVisitorId()
    memoryVisitorId = id
    try { localStorage.setItem(VISITOR_ID_KEY, id) } catch { /* 忽略 */ }
  }
  return id
}

// 模块加载即生成并落盘，保证页面脚本 / 同源请求在首次 API 调用前就能读到同一个访客 id
export const visitorId = getVisitorId()

async function request(fn, opts = {}) {
  const { method = 'GET', json, form, query } = opts
  let url = `${BASE}/${fn}`
  if (query && Object.keys(query).length) {
    url += (url.includes('?') ? '&' : '?') + new URLSearchParams(query).toString()
  }
  const init = { method, headers: { 'x-visitor-id': getVisitorId() } }
  if (form) init.body = form
  else if (json) {
    init.body = JSON.stringify(json)
    init.headers['content-type'] = 'application/json'
  }
  const resp = await fetch(url, init)
  let data = {}
  try { data = await resp.json() } catch { /* 非 JSON 响应 */ }
  if (!resp.ok || data.ok === false) {
    const err = new Error(data.message || data.error || `HTTP ${resp.status}`)
    err.code = data.code || data.error
    throw err
  }
  return data
}

export const api = {
  songs: {
    list: () => request('songs'),
    get: (id) => request('songs', { query: { id } }),
    generate: (body) => request('songs/generate', { method: 'POST', json: body }),
    poll: (id, aiConfig) => request('songs/status', { method: 'POST', json: { id, aiConfig } }),
    testProvider: (aiConfig) => request('songs/provider-test', { method: 'POST', json: { aiConfig } }),
    upload: (form) => request('songs/upload', { method: 'POST', form }),
    create: (body) => request('songs', { method: 'POST', json: body }),
    remove: (id) => request('songs', { method: 'DELETE', query: { id } }),
  },
  videos: {
    list: () => request('videos'),
    get: (id) => request('videos', { query: { id } }),
    create: (body) => request('videos', { method: 'POST', json: body }),
    update: (id, body) => request(`videos/${id}`, { method: 'PUT', json: body }),
    remove: (id) => request(`videos/${id}`, { method: 'DELETE' }),
    result: (id, body) => request(`videos/${id}/result`, { method: 'POST', json: body }),
    uploadResult: (id, form) => request(`videos/${id}/upload-result`, { method: 'POST', form }),
  },
  assets: {
    list: (kind) => request('assets', { query: kind ? { kind } : {} }),
    upload: (form) => request('assets', { method: 'POST', form }),
  },
  lyrics: {
    parse: (body) => request('lyrics/parse', { method: 'POST', json: body }),
  },
}

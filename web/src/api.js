// 云函数调用封装：前缀 /api，与 functions/ 下文件名对齐。
const BASE = '/api'

async function request(fn, opts = {}) {
  const { method = 'GET', json, form, query } = opts
  let url = `${BASE}/${fn}`
  if (query && Object.keys(query).length) {
    url += (url.includes('?') ? '&' : '?') + new URLSearchParams(query).toString()
  }
  const init = { method }
  if (form) init.body = form
  else if (json) {
    init.body = JSON.stringify(json)
    init.headers = { 'content-type': 'application/json' }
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

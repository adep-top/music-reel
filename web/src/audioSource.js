// 取音频原始字节（节拍分析 / 离线混音导出用）。
// - 同源地址（/assets/...、本地 /api/...）或本机回环地址：直接 fetch；
// - 线上项目存储直链在平台存储域名（https://adep.top/api/v1/projects/<uuid>/files/...），与站点不同源且无 CORS 头，
//   走云函数分片代理 /api/audio?path=...&offset=...&len=...（JSON+base64），拼回完整 ArrayBuffer；
// - 其它外链（如 AI 服务商直链）先尝试直接 fetch（服务方带 CORS 时可用），失败原样抛错由调用方降级。
const CHUNK = 1024 * 1024
const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\]|::1)$/

/** 从存储直链解析出对象路径（songs/id_x.m4a）；不是项目存储地址返回 null。 */
export function storagePathOf(url) {
  try {
    const u = new URL(url, location.href)
    const m = u.pathname.match(/\/api\/v1\/projects\/[^/]+\/files\/(.+)$/)
    return m ? decodeURIComponent(m[1]) : null
  } catch {
    return null
  }
}

function b64ToBytes(b64) {
  const bin = atob(b64 || '')
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function fetchViaProxy(path) {
  const parts = []
  let total = Infinity
  let offset = 0
  while (offset < total) {
    const res = await fetch(`/api/audio?path=${encodeURIComponent(path)}&offset=${offset}&len=${CHUNK}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const j = await res.json()
    if (!j?.ok) throw new Error(j?.error || 'AUDIO_PROXY_FAILED')
    total = j.total
    const bytes = b64ToBytes(j.b64)
    if (!bytes.length) break
    parts.push(bytes)
    offset += bytes.length
  }
  const out = new Uint8Array(offset)
  let pos = 0
  for (const p of parts) { out.set(p, pos); pos += p.length }
  return out.buffer
}

export async function fetchAudioBytes(url) {
  const u = new URL(url, location.href)
  const sameOrigin = u.origin === location.origin || LOOPBACK.test(u.hostname)
  if (sameOrigin) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`音频获取失败（${res.status}）`)
    return res.arrayBuffer()
  }
  const path = storagePathOf(url)
  if (path) return fetchViaProxy(path)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`音频获取失败（${res.status}）`)
  return res.arrayBuffer()
}

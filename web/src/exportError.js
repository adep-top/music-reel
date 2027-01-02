// 导出失败分类（从 Drop.vue 提取的纯函数，审计 P2 Drop.vue 拆分第一步）
// classifyExportError：取消 / 编码 / 配额 / 网络超时 / 服务端 5xx / 兜底编码（技术码只进折叠诊断）。
// EXPORT_ERROR_TEXT：分类 → 面板标题与可读归因（纯数据）。
import { EXPORT_CANCELLED } from './render/exporter.js'

export function classifyExportError(err) {
  const code = String(err?.code || '')
  const status = Number(err?.status) || 0
  if (code === EXPORT_CANCELLED || code === 'ABORTED') return 'cancelled'
  if (code === 'STORAGE_QUOTA_EXCEEDED' || status === 413 || status === 507 || /quota.?exceeded|storage quota/i.test(String(err?.message || ''))) return 'quota'
  if (code === 'NETWORK_ERROR' || code === 'TIMEOUT' || status === 408 || status === 429) return 'network'
  if (status >= 500) return 'server'
  return 'encode'
}

export const EXPORT_ERROR_TEXT = {
  encode: { title: '编码失败', reason: '当前浏览器可能缺少所需的视频编码器，或渲染中途出错。可重新编码，或换一种导出格式再试。' },
  quota: { title: '存储空间不足', reason: '成片超过服务端存储配额，建议降低码率或缩短时长后重试。' },
  network: { title: '网络超时或中断', reason: '上传连接在单片 45 秒 / 合片 120 秒内未完成，或网络被断开；恢复网络后可只重试上传，已编码的成片仍在本机。' },
  server: { title: '服务暂时不可用', reason: '服务端返回 5xx，稍后可只重试上传。' },
  cancelled: { title: '已取消', reason: '已取消，未生成成片；已上传的临时分片不会合成成片、也不登记作品，属于服务端临时对象，当前无即时删除接口，随服务端定期清理回收。本次高清导出积分已退回。' },
}

// AI 音乐服务的前端配置：保存在浏览器 localStorage（不上传落库），随生成请求以 aiConfig 传给云函数。
// 字段与站点环境变量一一对应，云函数侧解析逻辑见 functions/_shared/aiConfig.ts。
import { reactive } from 'vue'

export const AI_CONFIG_KEY = 'music-reel-ai-config'

export const AI_DEFAULTS = {
  provider: 'suno-compatible',
  base: '',
  key: '',
  model: 'minimax-music-3',
  styleDefault: '抒情，钢琴与人声，治愈氛围',
}

export const AI_PROVIDER_OPTIONS = [
  { value: 'suno-compatible', label: 'suno-compatible · Suno 兼容桥接（推荐）' },
  { value: 'suno', label: 'suno · 上游仅接受 suno 时选择' },
  { value: 'custom', label: 'custom · 自定义兼容服务' },
]

const README_URL = 'https://github.com/adep-top/music-reel#模板参数datayml'

/**
 * 弹窗字段元数据：
 * - envKey：对应的环境变量名（与 README「模板参数」一致，方便自托管用户对照）；
 * - help：帮助按钮（?）悬浮 / 点按显示的教程文案；
 * - apply：字段旁「如何申请 / 获取」跳转链接。
 */
export const AI_FIELDS = [
  {
    key: 'provider',
    label: '服务商类型',
    envKey: 'MUSIC_PROVIDER',
    type: 'select',
    options: AI_PROVIDER_OPTIONS,
    help: '选择你的音乐服务使用的协议类型。自建或第三方「Suno 兼容桥接」选 suno-compatible（推荐，默认）；服务方文档明确要求传 suno 或 custom 时选对应项。生成时站点会向「API 地址 + /generate」提交任务，并轮询「API 地址 + /feed/任务 ID」。',
    apply: { label: '服务商类型说明', url: README_URL },
  },
  {
    key: 'base',
    label: 'API 地址（含路由前缀）',
    envKey: 'MUSIC_API_BASE',
    type: 'url',
    placeholder: 'http://your-bridge.example.com:43140/suno',
    help: '填写服务接口的完整基址：必须以 http:// 或 https:// 开头，并包含路由前缀（例如自建桥接的 /suno），末尾不要加斜杠。填好后可以点左下角「测试连接」检查地址是否可达。',
    apply: { label: '接口地址格式说明', url: README_URL },
  },
  {
    key: 'key',
    label: 'API Key（访问令牌）',
    envKey: 'MUSIC_API_KEY',
    type: 'password',
    placeholder: '粘贴你的 API Key / 桥接令牌（可留空）',
    help: '服务商发给你的密钥，生成时以 Authorization: Bearer <Key> 随请求发送。使用第三方 Suno 兼容服务时请到对应服务商控制台创建 Key；自建桥接填桥接配置的令牌（未设置令牌可留空）。密钥只保存在当前浏览器 localStorage，随生成请求经本网站云函数转发，不会写入项目数据库，也不会展示给其他人。',
    apply: { label: '去 MiniMax 开放平台申请 Key', url: 'https://platform.minimaxi.com/user-center/basic-information/interface-key' },
  },
  {
    key: 'model',
    label: '模型名称',
    envKey: 'MUSIC_MODEL',
    type: 'text',
    placeholder: 'minimax-music-3',
    help: '创建任务时传给服务的模型名，默认 minimax-music-3。不同服务商支持的模型名不同（例如 MiniMax 的 music-3.0-free / music-2.6 等），请以服务商文档为准；不确定时保留默认值即可。',
    apply: { label: '查看可用模型与参数', url: 'https://platform.minimaxi.com/docs/api-reference/music-generation.md' },
  },
  {
    key: 'styleDefault',
    label: '默认风格提示词',
    envKey: 'MUSIC_STYLE_DEFAULT',
    type: 'text',
    placeholder: '抒情，钢琴与人声，治愈氛围',
    help: '每次生成都会自动拼接到提示词末尾的风格描述，用来稳定曲风，可以留空。例如「抒情，钢琴与人声，治愈氛围」；在音乐台点选的情绪与风格仍会一并传给服务。',
    apply: { label: '查看填写建议', url: 'https://github.com/adep-top/music-reel#玩法' },
  },
]

/** 规整一份配置（只保留已知字段，去首尾空白，限制长度）。 */
export function normalizeAiConfig(raw) {
  const out = { ...AI_DEFAULTS }
  if (!raw || typeof raw !== 'object') return out
  const limits = { provider: 40, base: 500, key: 1000, model: 120, styleDefault: 200 }
  for (const [k, max] of Object.entries(limits)) {
    if (typeof raw[k] === 'string') out[k] = raw[k].trim().slice(0, max)
  }
  if (!out.provider || out.provider === 'none') out.provider = AI_DEFAULTS.provider
  if (!out.model) out.model = AI_DEFAULTS.model
  return out
}

export function isValidBaseUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim())
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname
  } catch {
    return false
  }
}

/** 用户是否已配置到可用的程度（填了合法的 API 地址）。 */
export function hasUserAiConfig(cfg) {
  const c = cfg || {}
  return c.provider !== 'none' && isValidBaseUrl(c.base)
}

/** 转成发给云函数 / 用于判断配置状态的请求体；未配置时返回 null（让云函数走站点 env 兜底）。 */
export function toRequestConfig(cfg) {
  if (!hasUserAiConfig(cfg)) return null
  return {
    provider: cfg.provider || 'suno-compatible',
    base: String(cfg.base || '').trim().replace(/\/+$/, ''),
    key: String(cfg.key || '').trim(),
    model: String(cfg.model || '').trim() || AI_DEFAULTS.model,
    styleDefault: String(cfg.styleDefault || '').trim(),
  }
}

/** 只显示主机 + 路径，便于在界面提示当前指向哪里。 */
export function shortBase(cfg) {
  try {
    const u = new URL(String(cfg?.base || ''))
    return `${u.host}${u.pathname === '/' ? '' : u.pathname}`
  } catch {
    return String(cfg?.base || '')
  }
}

export function loadAiConfig() {
  try {
    return normalizeAiConfig(JSON.parse(localStorage.getItem(AI_CONFIG_KEY) || 'null'))
  } catch {
    return { ...AI_DEFAULTS }
  }
}

export function clearStoredAiConfig() {
  try { localStorage.removeItem(AI_CONFIG_KEY) } catch { /* 忽略隐私模式写入失败 */ }
}

/** 全局响应式状态：顶栏按钮、音乐台状态条、配置弹窗共用同一份。 */
export const aiConfigState = reactive({
  open: false,
  config: loadAiConfig(),
  savedAt: 0,
})

export function saveAiConfig(cfg) {
  const next = normalizeAiConfig(cfg)
  try { localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(next)) } catch { /* 忽略写入失败 */ }
  aiConfigState.config = next
  aiConfigState.savedAt = Date.now()
  return next
}

export function clearAiConfig() {
  clearStoredAiConfig()
  aiConfigState.config = { ...AI_DEFAULTS }
  aiConfigState.savedAt = Date.now()
}

export function openAiConfig() {
  aiConfigState.open = true
}

export function closeAiConfig() {
  aiConfigState.open = false
  // R4-06：关闭弹窗后让仍持有焦点的顶栏 AI 按钮失焦——鼠标 / 触摸关闭不再残留粉色 focus ring；
  // 真正的键盘操作仍可通过 Tab 聚焦，由 :focus-visible 正常显示焦点环
  try {
    const el = document.activeElement
    if (el && el !== document.body && (el.classList?.contains('ai-cfg-btn') || el.closest?.('.ai-cfg-btn'))) el.blur()
  } catch { /* 忽略 */ }
}
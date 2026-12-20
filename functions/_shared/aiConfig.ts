// AI 音乐服务配置解析：站点 env 兜底 + 用户在前端「AI 配置」弹窗里填写的配置覆盖。
// 只放纯函数（不依赖 ctx / 数据库），云函数与单测共用（scripts/verify/verify-ai-config.mjs）。

export const MUSIC_PROVIDERS = ['suno-compatible', 'suno', 'custom'] as const
export const DEFAULT_MUSIC_MODEL = 'minimax-music-3'
export const DEFAULT_MUSIC_STYLE = '抒情，钢琴与人声，治愈氛围'

export interface MusicRuntimeConfig {
  enabled: boolean
  provider: string
  base: string
  key: string
  model: string
  styleDefault: string
  source: 'none' | 'env' | 'user'
}

export interface MusicConfigError {
  code: string
  message: string
}

export interface NormalizedUserMusicConfig {
  provider: string
  base: string
  key: string
  model: string
  styleDefault: string
}

function clean(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

/** 只接受 http(s) 绝对地址，避免 file:/data:/javascript: 等意外协议。 */
export function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname
  } catch {
    return false
  }
}

/** 判断请求里是否带了用户自己的 AI 配置（provider / base / key 任一非空即视为用户配置）。 */
export function hasUserMusicConfig(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false
  const o = raw as Record<string, unknown>
  return ['provider', 'base', 'key'].some((k) => clean(o[k], 1000) !== '')
}

/**
 * 校验并规整前端提交的用户配置。
 * 任何一项不合法都返回可读中文错误（不回显 key），由调用方转成 400 / 提示。
 */
export function normalizeUserMusicConfig(
  raw: unknown,
): { ok: true; config: NormalizedUserMusicConfig } | { ok: false; error: MusicConfigError } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: { code: 'AI_CONFIG_INVALID', message: 'AI 配置格式不正确' } }
  }
  const o = raw as Record<string, unknown>

  let provider = clean(o.provider, 40).toLowerCase() || 'suno-compatible'
  if (provider === 'auto') provider = 'suno-compatible'
  if (provider === 'none') {
    return {
      ok: false,
      error: { code: 'AI_CONFIG_INVALID', message: '服务商不能为 none；不想配置 API 时可以直接载入示例作品体验' },
    }
  }
  if (!(MUSIC_PROVIDERS as readonly string[]).includes(provider)) {
    return {
      ok: false,
      error: { code: 'AI_CONFIG_INVALID', message: `不支持的服务商「${provider}」，可选：${MUSIC_PROVIDERS.join(' / ')}` },
    }
  }

  const base = clean(o.base, 500).replace(/\/+$/, '')
  if (!base) {
    return {
      ok: false,
      error: { code: 'AI_CONFIG_INVALID', message: '请填写 API 地址（例如 http://your-bridge.example.com:43140/suno）' },
    }
  }
  if (!isValidHttpUrl(base)) {
    return {
      ok: false,
      error: { code: 'AI_CONFIG_INVALID', message: 'API 地址格式不正确：需以 http:// 或 https:// 开头，并包含完整主机与路由前缀' },
    }
  }

  return {
    ok: true,
    config: {
      provider,
      base,
      key: clean(o.key, 1000),
      model: clean(o.model, 120) || DEFAULT_MUSIC_MODEL,
      styleDefault: clean(o.styleDefault, 200),
    },
  }
}

/** 读取站点项目 env（.env / 平台 env）里的默认音乐服务配置。 */
export function readEnvMusicConfig(env: Readonly<Record<string, string>> | undefined): MusicRuntimeConfig {
  const e = env || {}
  const provider = clean(e.MUSIC_PROVIDER, 40).toLowerCase() || 'none'
  const enabled = provider !== '' && provider !== 'none'
  return {
    enabled,
    provider,
    base: clean(e.MUSIC_API_BASE, 500).replace(/\/+$/, ''),
    key: clean(e.MUSIC_API_KEY, 1000),
    model: clean(e.MUSIC_MODEL, 120) || DEFAULT_MUSIC_MODEL,
    styleDefault: clean(e.MUSIC_STYLE_DEFAULT, 200),
    source: enabled ? 'env' : 'none',
  }
}

/**
 * 解析本次请求实际使用的音乐服务配置。
 * 安全约束：用户自带 API 地址时整份配置以用户提交为准——绝不把站点 env 里的 MUSIC_API_KEY
 * 拼到用户指定的主机上（否则恶意 base 可套走站点密钥）。
 */
export function resolveMusicConfig(
  env: Readonly<Record<string, string>> | undefined,
  userRaw: unknown,
): { config: MusicRuntimeConfig; error?: MusicConfigError } {
  if (hasUserMusicConfig(userRaw)) {
    const n = normalizeUserMusicConfig(userRaw)
    if (!n.ok) {
      return {
        config: { enabled: false, provider: 'none', base: '', key: '', model: DEFAULT_MUSIC_MODEL, styleDefault: '', source: 'none' },
        error: n.error,
      }
    }
    const c = n.config
    return {
      config: {
        enabled: true,
        provider: c.provider,
        base: c.base,
        key: c.key,
        model: c.model,
        styleDefault: c.styleDefault,
        source: 'user',
      },
    }
  }
  return { config: readEnvMusicConfig(env) }
}

/** 把上游 HTTP 状态码翻译成用户能照着排查的中文提示（不带任何密钥）。 */
export function friendlyMusicHttpError(status: number, action = '请求'): string {
  if (status === 401 || status === 403) {
    return `AI 音乐服务鉴权失败（HTTP ${status}）：请检查 API Key 是否正确、是否有调用该模型的权限`
  }
  if (status === 404) {
    return `AI 音乐服务接口不存在（HTTP 404）：请检查 API 地址是否包含正确路由前缀（如 /suno）`
  }
  if (status === 429) {
    return 'AI 音乐服务限流或额度不足（HTTP 429）：请稍后重试，或检查服务商账户余额'
  }
  if (status >= 500) {
    return `AI 音乐服务暂时不可用（HTTP ${status}）：请稍后重试`
  }
  return `AI 音乐服务${action}失败（HTTP ${status}）`
}
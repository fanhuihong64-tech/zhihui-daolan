/** 极简 Cookie 读写（只有会话与 2FA 两个 Cookie，不值得再引一个插件）。 */

export function parseCookies(header: string | undefined): Map<string, string> {
  const jar = new Map<string, string>()
  if (!header) return jar
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    const name = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (!jar.has(name)) {
      try {
        jar.set(name, decodeURIComponent(value))
      } catch {
        // 无法解码的 Cookie 直接忽略
      }
    }
  }
  return jar
}

export interface CookieOptions {
  /** 秒；0 表示删除 */
  maxAge: number
  secure: boolean
  path?: string
}

/** HttpOnly + SameSite=Lax：脚本读不到，跨站表单带不上。生产加 Secure。 */
export function serializeCookie(name: string, value: string, options: CookieOptions): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path ?? '/'}`,
    `Max-Age=${Math.max(0, Math.floor(options.maxAge))}`,
    'HttpOnly',
    'SameSite=Lax',
  ]
  if (options.secure) parts.push('Secure')
  return parts.join('; ')
}

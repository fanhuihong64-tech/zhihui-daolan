import type { FastifyServerOptions } from 'fastify'

/** 日志里一律打码的字段：口令、令牌、验证码、密钥、Cookie。路径语法见 pino redact（fast-redact）。 */
const SECRET_KEYS = [
  'password',
  'currentPassword',
  'newPassword',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'resetToken',
  'recoveryCode',
  'recoveryCodes',
  'otpauthUrl',
  'totp',
  'totpCode',
  'otp',
  'secret',
  'totpSecret',
  'authorization',
  'cookie',
  'licenseKey',
]

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  // 验证码字段名就叫 code，但错误对象的 code 是错误码要保留，所以只打码请求体里的
  'input.code',
  'body.code',
  '*.input.code',
  '*.body.code',
  ...SECRET_KEYS,
  ...SECRET_KEYS.map((key) => `*.${key}`),
  ...SECRET_KEYS.map((key) => `*.*.${key}`),
]

/** 查询串里这些参数的值打码（找回密码、邀请链接把令牌放在 URL 里） */
const SECRET_QUERY = /([?&](?:token|code|password|secret|otp|key)=)[^&#]*/gi

export function redactUrl(url: string | undefined): string | undefined {
  return url?.replace(SECRET_QUERY, '$1[REDACTED]')
}

interface RequestLike {
  method?: string
  url?: string
  hostname?: string
  ip?: string
  headers?: Record<string, unknown>
}

/**
 * api 进程的 pino 配置：结构化 JSON，打码敏感字段，请求只记方法、路径（查询串里的令牌打码）、来源 IP 与 UA。
 * trace_id 由 Fastify 的 requestIdLogLabel 写入；登录后的请求再由 app.ts 补 tenant_id、user_id。
 */
export function loggerOptions(level: string, serviceName: string, version: string) {
  return {
    level,
    base: { service: serviceName, version },
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    serializers: {
      req(request: RequestLike) {
        return {
          method: request.method,
          url: redactUrl(request.url),
          remoteAddress: request.ip,
          userAgent: request.headers?.['user-agent'],
        }
      },
    },
  } satisfies FastifyServerOptions['logger'] & object
}

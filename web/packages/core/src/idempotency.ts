/**
 * 幂等键：所有写接口接受 `Idempotency-Key` 请求头，24 小时内同键重复提交返回同一结果。
 * 同一个键配上不同的请求内容视为误用（服务端返回 IDEMPOTENCY_KEY_REUSED）。
 * 这里只放与存储无关的纯工具；键的存取在 api 层（D3 落 PG）。
 */

import { uuidv7 } from './id.js'

export const IDEMPOTENCY_HEADER = 'Idempotency-Key'
export const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_\-:.]{8,128}$/

/** 生成一个新的幂等键（前端每次"发起一个新操作"时生成一次，重试时复用）。 */
export function generateIdempotencyKey(): string {
  return uuidv7()
}

/** 8–128 位，只允许字母数字与 `_ - : .`。 */
export function isValidIdempotencyKey(value: unknown): value is string {
  return typeof value === 'string' && IDEMPOTENCY_KEY_PATTERN.test(value)
}

/** 键在存储中的作用域：同一租户、同一操作下才算"同一个键"。 */
export function idempotencyScope(parts: {
  tenantId: string
  operation: string
  key: string
}): string {
  return `${parts.tenantId}:${parts.operation}:${parts.key}`
}

/** 键排序后的稳定 JSON，保证同样内容的请求体得到同样的指纹。 */
export function stableStringify(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`
}

/** 请求指纹：SHA-256(操作 + 稳定序列化的请求体)，十六进制。 */
export async function fingerprintRequest(operation: string, body: unknown): Promise<string> {
  const data = new TextEncoder().encode(`${operation}\n${stableStringify(body)}`)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

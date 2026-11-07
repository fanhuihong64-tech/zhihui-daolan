import { ORPCError } from '@orpc/server'
import { type ErrorKey, errorCatalog } from '@zhijing/contract'

/** 按契约错误目录构造错误（status 与 message 取自目录，界面按 key 渲染原因与下一步）。 */
export function contractError(
  key: ErrorKey,
  data?: Record<string, unknown>,
): ORPCError<string, unknown> {
  const def = errorCatalog[key]
  return new ORPCError(key, {
    status: def.status,
    message: def.reason,
    ...(data === undefined ? {} : { data }),
  })
}

import { ORPCError } from '@orpc/server'
import { errorCatalog, type ProcedureMeta } from '@zhijing/contract'
import { fingerprintRequest, idempotencyScope, isValidIdempotencyKey } from '@zhijing/core'
import type { RequestContext } from '../context.js'

function contractError(key: 'IDEMPOTENCY_KEY_REUSED' | 'IDEMPOTENCY_IN_PROGRESS') {
  return new ORPCError(key, { status: errorCatalog[key].status, message: errorCatalog[key].reason })
}

export interface IdempotentCall<R> {
  context: RequestContext
  path: readonly string[]
  meta: ProcedureMeta
  input: unknown
  /** 执行后续中间件与业务处理 */
  next: () => Promise<R>
  /** 从结果里取出输出（用于保存） */
  outputOf: (result: R) => unknown
  /** 用保存的输出直接构造结果（重放） */
  replay: (output: unknown) => R | PromiseLike<R>
}

/**
 * 幂等中间件（契约 meta.idempotent = true 的写接口）：
 * - 没带 Idempotency-Key：照常执行（键是可选的，前端 SDK 会为每个新操作自动带上）
 * - 键格式不对：VALIDATION_FAILED
 * - 首次：执行业务，成功后保存结果；失败则释放键，允许用同一个键重试
 * - 24h 内同键同内容：直接返回第一次的结果，不再执行
 * - 同键不同内容：IDEMPOTENCY_KEY_REUSED；第一次还在处理：IDEMPOTENCY_IN_PROGRESS
 * 作用域 = 租户 + 操作（契约路径）+ 键；指纹 = SHA-256(操作 + 稳定序列化的入参)。
 */
export async function runIdempotent<R>(call: IdempotentCall<R>): Promise<R> {
  const { context, path, meta, input, next, outputOf, replay } = call
  const key = context.idempotencyKey
  const store = context.idempotency
  const tenantId = context.principal?.tenantId
  if (!meta.idempotent || key === undefined || !store || !tenantId) return next()

  if (!isValidIdempotencyKey(key)) {
    throw new ORPCError('VALIDATION_FAILED', {
      status: errorCatalog.VALIDATION_FAILED.status,
      message: errorCatalog.VALIDATION_FAILED.reason,
      data: { issues: [{ path: ['Idempotency-Key'], message: '8–128 位字母、数字或 _ - : .' }] },
    })
  }

  const operation = path.join('.')
  const scope = idempotencyScope({ tenantId, operation, key })
  const fingerprint = await fingerprintRequest(operation, input)
  const begun = await store.begin({ tenantId, scope, operation, fingerprint })
  switch (begun.kind) {
    case 'replay':
      context.logger.info({ operation, idempotencyKey: key }, '幂等重放：返回首次结果')
      return replay(begun.response)
    case 'mismatch':
      throw contractError('IDEMPOTENCY_KEY_REUSED')
    case 'in_progress':
      throw contractError('IDEMPOTENCY_IN_PROGRESS')
    case 'started':
      break
  }

  try {
    const result = await next()
    await store.complete({ tenantId, scope, response: outputOf(result) ?? null })
    return result
  } catch (error) {
    await store.release({ tenantId, scope }).catch((releaseError: unknown) => {
      context.logger.error({ err: releaseError, operation }, '释放幂等键失败')
    })
    throw error
  }
}

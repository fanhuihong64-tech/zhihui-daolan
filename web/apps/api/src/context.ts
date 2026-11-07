import type { Permission } from '@zhijing/contract'
import type { IdempotencyStore } from '@zhijing/db'
import type { FastifyBaseLogger, FastifyRequest } from 'fastify'

/** 已认证的调用者。D7 由会话（Better Auth）解析，现阶段由 resolvePrincipal 注入。 */
export interface Principal {
  userId: string
  tenantId: string
  permissions: ReadonlySet<Permission>
}

/** 每个 oRPC 过程拿到的上下文。 */
export interface RequestContext {
  traceId: string
  logger: FastifyBaseLogger
  principal: Principal | null
  idempotencyKey: string | undefined
  /** 幂等键存储（PG：idempotency_keys）。未提供时幂等中间件不生效（仅限单测）。 */
  idempotency?: IdempotencyStore | undefined
}

export type ResolvePrincipal = (
  request: FastifyRequest,
) => Principal | null | Promise<Principal | null>

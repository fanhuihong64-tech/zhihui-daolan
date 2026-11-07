import { and, eq, lt, sql } from 'drizzle-orm'
import type { Database } from './client.ts'
import { idempotencyKeys } from './schema.ts'
import { withTenant } from './tenant.ts'

export interface IdempotencyBeginInput {
  tenantId: string
  /** @zhijing/core idempotencyScope({ tenantId, operation, key }) */
  scope: string
  operation: string
  /** @zhijing/core fingerprintRequest(operation, body) */
  fingerprint: string
}

export type IdempotencyBeginResult =
  /** 第一次见到这个键：执行业务，结束后 complete（成功）或 release（失败） */
  | { kind: 'started' }
  /** 同键同内容已完成：直接返回当时的结果 */
  | { kind: 'replay'; response: unknown }
  /** 同键不同内容：误用 */
  | { kind: 'mismatch' }
  /** 同键的第一次请求还在处理中 */
  | { kind: 'in_progress' }

export interface IdempotencyStore {
  begin(input: IdempotencyBeginInput): Promise<IdempotencyBeginResult>
  complete(input: { tenantId: string; scope: string; response: unknown }): Promise<void>
  /** 业务失败：删掉记录，允许客户端用同一个键重试 */
  release(input: { tenantId: string; scope: string }): Promise<void>
}

/** idempotency_keys 表的实现（RLS 下按租户隔离）。过期（默认 24h）的记录视为不存在。 */
export class PgIdempotencyStore implements IdempotencyStore {
  readonly #db: Database
  readonly #ttlSeconds: number

  constructor(db: Database, ttlSeconds = 24 * 60 * 60) {
    this.#db = db
    this.#ttlSeconds = ttlSeconds
  }

  begin(input: IdempotencyBeginInput): Promise<IdempotencyBeginResult> {
    return withTenant(this.#db, input.tenantId, async (tx) => {
      // 过期的同键记录先清掉，让它像从没出现过
      await tx
        .delete(idempotencyKeys)
        .where(
          and(eq(idempotencyKeys.scope, input.scope), lt(idempotencyKeys.expiresAt, sql`now()`)),
        )
      const inserted = await tx
        .insert(idempotencyKeys)
        .values({
          tenantId: input.tenantId,
          scope: input.scope,
          operation: input.operation,
          fingerprint: input.fingerprint,
          expiresAt: sql`now() + make_interval(secs => ${this.#ttlSeconds})`,
        })
        .onConflictDoNothing({ target: idempotencyKeys.scope })
        .returning({ id: idempotencyKeys.id })
      if (inserted.length > 0) return { kind: 'started' as const }

      const [existing] = await tx
        .select({
          fingerprint: idempotencyKeys.fingerprint,
          status: idempotencyKeys.status,
          response: idempotencyKeys.response,
        })
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.scope, input.scope))
      if (!existing) return { kind: 'in_progress' as const } // 并发下刚被删除，按处理中对待
      if (existing.fingerprint !== input.fingerprint) return { kind: 'mismatch' as const }
      if (existing.status === 'completed')
        return { kind: 'replay' as const, response: existing.response }
      return { kind: 'in_progress' as const }
    })
  }

  async complete(input: { tenantId: string; scope: string; response: unknown }): Promise<void> {
    await withTenant(this.#db, input.tenantId, (tx) =>
      tx
        .update(idempotencyKeys)
        .set({ status: 'completed', response: input.response ?? null, completedAt: sql`now()` })
        .where(eq(idempotencyKeys.scope, input.scope)),
    )
  }

  async release(input: { tenantId: string; scope: string }): Promise<void> {
    await withTenant(this.#db, input.tenantId, (tx) =>
      tx
        .delete(idempotencyKeys)
        .where(
          and(eq(idempotencyKeys.scope, input.scope), eq(idempotencyKeys.status, 'in_progress')),
        ),
    )
  }
}

/** 定时清理过期的幂等键（zhijing_relay 执行，策略只允许它碰已过期的行）。 */
export async function purgeExpiredIdempotencyKeys(pool: {
  query: (text: string) => Promise<{ rowCount: number | null }>
}): Promise<number> {
  const { rowCount } = await pool.query('delete from idempotency_keys where expires_at < now()')
  return rowCount ?? 0
}

import { sql } from 'drizzle-orm'
import type { Database, Transaction } from './client.ts'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class TenantContextError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TenantContextError'
  }
}

/**
 * 在一个事务里以某租户身份执行：先 `SET LOCAL app.tenant_id`（等价于 set_config(..., true)），
 * 事务结束自动失效，连接归还池子后不会把租户带给下一个请求。
 * RLS 策略只认这个设置，所以业务代码即使漏写 where tenant_id 也越不了界。
 */
export async function withTenant<T>(
  db: Database,
  tenantId: string,
  fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  if (!UUID_PATTERN.test(tenantId)) throw new TenantContextError(`非法的租户 ID：${tenantId}`)
  return db.transaction(async (tx) => {
    await setTenant(tx, tenantId)
    return fn(tx)
  })
}

/** 在已有事务里切换租户（仅限事务内生效）。一般用 withTenant，这个留给需要自己管事务的场景。 */
export async function setTenant(tx: Transaction, tenantId: string): Promise<void> {
  if (!UUID_PATTERN.test(tenantId)) throw new TenantContextError(`非法的租户 ID：${tenantId}`)
  await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`)
}

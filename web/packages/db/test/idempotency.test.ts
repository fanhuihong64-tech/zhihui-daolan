import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PgIdempotencyStore, purgeExpiredIdempotencyKeys } from '../src/idempotency.ts'
import { dbAvailable, openTestDatabase, seedTwoTenants, TENANT_A, TENANT_B } from './helpers.ts'

describe.skipIf(!dbAvailable)('幂等键存储（idempotency_keys）', () => {
  let ctx: Awaited<ReturnType<typeof openTestDatabase>>
  let store: PgIdempotencyStore

  beforeAll(async () => {
    ctx = await openTestDatabase()
    await seedTwoTenants(ctx.database.adminUrl)
    store = new PgIdempotencyStore(ctx.db)
  })
  afterAll(async () => {
    await ctx?.close()
  })

  const input = (key: string, fingerprint = 'fp-1', tenantId = TENANT_A) => ({
    tenantId,
    scope: `${tenantId}:project.create:${key}`,
    operation: 'project.create',
    fingerprint,
  })

  it('首次 → started；处理中 → in_progress；完成后同内容 → replay 原结果', async () => {
    expect(await store.begin(input('k-0001'))).toEqual({ kind: 'started' })
    expect(await store.begin(input('k-0001'))).toEqual({ kind: 'in_progress' })
    await store.complete({
      tenantId: TENANT_A,
      scope: input('k-0001').scope,
      response: { id: 'p1' },
    })
    expect(await store.begin(input('k-0001'))).toEqual({ kind: 'replay', response: { id: 'p1' } })
  })

  it('同键不同内容 → mismatch', async () => {
    await store.begin(input('k-0002', 'fp-a'))
    expect(await store.begin(input('k-0002', 'fp-b'))).toEqual({ kind: 'mismatch' })
  })

  it('业务失败 release 后可用同键重试', async () => {
    expect(await store.begin(input('k-0003'))).toEqual({ kind: 'started' })
    await store.release({ tenantId: TENANT_A, scope: input('k-0003').scope })
    expect(await store.begin(input('k-0003'))).toEqual({ kind: 'started' })
  })

  it('过期（24h TTL）后视为新键', async () => {
    const shortLived = new PgIdempotencyStore(ctx.db, 1)
    expect(await shortLived.begin(input('k-0004'))).toEqual({ kind: 'started' })
    await new Promise((resolve) => setTimeout(resolve, 1_100))
    expect(await shortLived.begin(input('k-0004', 'fp-other'))).toEqual({ kind: 'started' })
  })

  it('租户之间互不可见', async () => {
    const scope = `${TENANT_A}:project.create:k-0005`
    await store.begin({ ...input('k-0005'), scope })
    // B 用同样的 scope 字符串也读不到 A 的记录（RLS）；唯一约束冲突时按处理中对待，不泄露内容
    const asB = await store.begin({ ...input('k-0005', 'fp-1', TENANT_B), scope })
    expect(asB.kind).not.toBe('replay')
  })

  it('投递角色只能清理已过期的键', async () => {
    const shortLived = new PgIdempotencyStore(ctx.db, 1)
    await shortLived.begin(input('k-0006'))
    await new Promise((resolve) => setTimeout(resolve, 1_100))
    const purged = await purgeExpiredIdempotencyKeys(ctx.relayPool)
    expect(purged).toBeGreaterThanOrEqual(1)
    const { rows } = await ctx.relayPool.query('select count(*)::int as n from idempotency_keys')
    expect(rows[0].n).toBe(0) // 未过期的对投递角色不可见
  })
})

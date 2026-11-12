import { randomUUID } from 'node:crypto'
import { createPool, DEMO_TENANT, purgeExpiredCredentialTombstones } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * 返工二 P1：墓碑 90 天清理由 relay 角色执行。0032 只给 relay 授了 DELETE，
 * 又没给绕开租户策略的清理策略，purge 会报 permission denied 并让每次
 * maintenance 任务失败收场。本用例用 relay 池真调 purge：过期的删、未过期的留。
 */
describe.skipIf(!hasTestDatabase())('凭据墓碑过期清理（relay 角色）', () => {
  let database: TestDatabase
  let adminPool: pg.Pool
  let relayPool: pg.Pool

  beforeAll(async () => {
    database = await createTestDatabase({ seed: true })
    adminPool = createPool({ url: database.adminUrl, applicationName: 'test-admin', max: 2 })
    relayPool = createPool({ url: database.relayUrl, applicationName: 'test-relay', max: 2 })
    const rows = [
      { days: 100 },
      { days: 120 },
      { days: 1 },
    ]
    for (const { days } of rows) {
      await adminPool.query(
        `insert into device_credential_tombstones
           (credential_id, device_id, tenant_id, algorithm, public_key, deleted_at)
         values ($1, $2, $3, 'ed25519', 'test-key', now() - make_interval(days => $4))`,
        [randomUUID(), randomUUID(), DEMO_TENANT.id, days],
      )
    }
  }, 60_000)

  afterAll(async () => {
    await adminPool?.end()
    await relayPool?.end()
    await database?.drop()
  })

  it('relay 池 purge 不报错，删掉 2 行过期墓碑、留下 1 行未过期的', async () => {
    const purged = await purgeExpiredCredentialTombstones(relayPool)
    expect(purged).toBe(2)
    const { rows } = await adminPool.query<{ count: string }>(
      'select count(*)::text as count from device_credential_tombstones',
    )
    expect(Number(rows[0]?.count)).toBe(1)
  })
})

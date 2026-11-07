import { verifyPassword } from 'better-auth/crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bootstrapTenant } from '../src/bootstrap.ts'
import { createTestDatabase, type TestDatabase } from '../src/testing.ts'
import { dbAvailable } from './helpers.ts'

describe.skipIf(!dbAvailable)('私有化首次安装：bootstrapTenant', () => {
  let database: TestDatabase
  let client: pg.Client

  beforeAll(async () => {
    database = await createTestDatabase()
    client = new pg.Client({ connectionString: database.adminUrl })
    await client.connect()
  })
  afterAll(async () => {
    await client?.end()
    await database?.drop()
  })

  const input = {
    tenantName: '某某文旅集团',
    tenantSlug: 'acme-travel',
    features: ['release'],
    admin: { identifier: 'Admin@Example.com', password: 'initial-Passw0rd!' },
  }

  it('建租户、管理员与客户管理员成员资格', async () => {
    const result = await bootstrapTenant(client, input)
    expect(result.createdUser).toBe(true)
    const tenant = await client.query(
      'select name, slug, kind, features from tenants where id = $1',
      [result.tenantId],
    )
    expect(tenant.rows[0]).toMatchObject({
      slug: 'acme-travel',
      kind: 'customer',
      features: ['release'],
    })
    const member = await client.query(
      'select role_key, status from memberships where tenant_id = $1 and user_id = $2',
      [result.tenantId, result.userId],
    )
    expect(member.rows[0]).toEqual({ role_key: 'tenant.admin', status: 'active' })
  })

  it('重跑幂等：同一租户与账号，不改已有密码，只更新名称与功能包', async () => {
    const first = await bootstrapTenant(client, input)
    const again = await bootstrapTenant(client, {
      ...input,
      tenantName: '某某文旅集团（改名）',
      features: ['release', 'ops'],
      admin: { ...input.admin, password: 'another-Passw0rd!' },
    })
    expect(again).toEqual({ ...first, createdUser: false })
    const user = await client.query<{ password_hash: string }>(
      'select password_hash from users where id = $1',
      [first.userId],
    )
    const hash = user.rows[0]?.password_hash as string
    expect(await verifyPassword({ hash, password: 'initial-Passw0rd!' })).toBe(true)
    const tenants = await client.query(
      "select name, features from tenants where slug = 'acme-travel'",
    )
    expect(tenants.rows).toEqual([{ name: '某某文旅集团（改名）', features: ['release', 'ops'] }])
  })

  it('非法 slug、账号、过短密码拒绝', async () => {
    await expect(bootstrapTenant(client, { ...input, tenantSlug: 'Bad Slug' })).rejects.toThrow()
    await expect(
      bootstrapTenant(client, { ...input, admin: { ...input.admin, identifier: 'nope' } }),
    ).rejects.toThrow()
    await expect(
      bootstrapTenant(client, { ...input, admin: { ...input.admin, password: 'short' } }),
    ).rejects.toThrow()
  })
})

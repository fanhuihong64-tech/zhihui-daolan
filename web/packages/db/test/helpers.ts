import pg from 'pg'
import { createDatabase, createPool } from '../src/client.ts'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '../src/testing.ts'

export const dbAvailable = hasTestDatabase()

export const TENANT_A = '019a5d00-0000-7000-8000-00000000000a'
export const TENANT_B = '019a5d00-0000-7000-8000-00000000000b'

/** 用管理账号（绕过 RLS）建两个租户、各两个项目，作为隔离测试的基础数据。 */
export async function seedTwoTenants(adminUrl: string) {
  const client = new pg.Client({ connectionString: adminUrl })
  await client.connect()
  try {
    for (const [tenantId, slug] of [
      [TENANT_A, 'tenant-a'],
      [TENANT_B, 'tenant-b'],
    ] as const) {
      await client.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
        tenantId,
        `租户 ${slug}`,
        slug,
      ])
      for (const n of [1, 2]) {
        await client.query(
          'insert into projects (tenant_id, name, code, status) values ($1, $2, $3, $4)',
          [tenantId, `${slug} 项目 ${n}`, `${slug.toUpperCase()}-${n}`, 'active'],
        )
      }
    }
  } finally {
    await client.end()
  }
}

export async function openTestDatabase(options: { seed?: boolean } = {}) {
  const database: TestDatabase = await createTestDatabase(options)
  const appPool = createPool({ url: database.appUrl, applicationName: 'test-app', max: 4 })
  const relayPool = createPool({ url: database.relayUrl, applicationName: 'test-relay', max: 4 })
  return {
    database,
    appPool,
    relayPool,
    db: createDatabase(appPool),
    async close() {
      await appPool.end()
      await relayPool.end()
      await database.drop()
    },
  }
}

/** Drizzle 把驱动错误包成 "Failed query: …"，原始 PG 错误在 cause 里；断言时两层一起看。 */
export async function failureOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    const outer = error instanceof Error ? error.message : String(error)
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : ''
    return `${outer}\n${cause}`
  }
  throw new Error('预期失败，但执行成功了')
}

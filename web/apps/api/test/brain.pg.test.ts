import { createDatabase, createPool, sql, systemHealthChecks, withTenant } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const PLATFORM = '019a5d00-0000-7000-8000-00000000b001'
const CUSTOMER = '019a5d00-0000-7000-8000-00000000b002'

/**
 * B3-4 迁移 0035：巡检结果表只给平台方看；没有租户上下文的 worker 可写（巡检在 worker 里跑），
 * 客户租户既读不到也写不进。平台方租户查询函数在没有租户上下文时也能用（告警收件人）。
 */
describe.skipIf(!hasTestDatabase())('B3-4 巡检结果表（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let db: ReturnType<typeof createDatabase>

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query(
      `insert into tenants (id, name, slug, kind) values ($1, '平台方', 'brain-platform', 'platform')`,
      [PLATFORM],
    )
    await admin.query(
      `insert into tenants (id, name, slug, kind) values ($1, '客户', 'brain-customer', 'customer')`,
      [CUSTOMER],
    )
    pool = createPool({ url: database.appUrl })
    db = createDatabase(pool)
  })

  afterAll(async () => {
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('没有租户上下文的 worker 能写，平台方读得到，客户读不到也写不进', async () => {
    await db.insert(systemHealthChecks).values({
      checkKey: 'database',
      status: 'ok',
      message: '数据库可连',
      details: { slowQueries: 0 },
    })

    const platformRows = await withTenant(db, PLATFORM, (tx) =>
      tx.select().from(systemHealthChecks),
    )
    expect(platformRows).toHaveLength(1)
    expect(platformRows[0]?.message).toBe('数据库可连')

    const customerRows = await withTenant(db, CUSTOMER, (tx) =>
      tx.select().from(systemHealthChecks),
    )
    expect(customerRows).toHaveLength(0)

    await expect(
      withTenant(db, CUSTOMER, (tx) =>
        tx.insert(systemHealthChecks).values({
          checkKey: 'redis',
          status: 'ok',
          message: '客户不该写进来',
        }),
      ),
    ).rejects.toThrow()
  })

  it('平台方租户查询函数在没有租户上下文时返回平台方', async () => {
    const { rows } = await db.execute<{ id: string | null }>(
      sql`select app_brain_platform_tenant_id() as id`,
    )
    expect(rows[0]?.id).toBe(PLATFORM)
  })

  it('状态只允许 ok / warn / error', async () => {
    await expect(
      db.insert(systemHealthChecks).values({
        checkKey: 'bad',
        status: 'fine',
        message: '非法状态',
      }),
    ).rejects.toThrow()
  })
})

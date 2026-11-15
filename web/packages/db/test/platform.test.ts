import { sql } from 'drizzle-orm'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withTenant } from '../src/tenant.ts'
import {
  dbAvailable,
  failureOf,
  openTestDatabase,
  seedTwoTenants,
  TENANT_A,
  TENANT_B,
} from './helpers.ts'

const PLATFORM = '019a5d00-0000-7000-8000-0000000000f0'

/** 平台跨客户汇总（ADR-008）：app_platform_* 只在平台方租户的事务里返回数据，客户租户一律 42501。 */
describe.skipIf(!dbAvailable)('平台跨客户汇总函数（迁移 0015）', () => {
  let ctx: Awaited<ReturnType<typeof openTestDatabase>>

  beforeAll(async () => {
    ctx = await openTestDatabase()
    await seedTwoTenants(ctx.database.adminUrl)
    const admin = new pg.Client({ connectionString: ctx.database.adminUrl })
    await admin.connect()
    try {
      await admin.query(
        `insert into tenants (id, name, slug, kind) values ($1, '平台方', 'platform', 'platform')`,
        [PLATFORM],
      )
    } finally {
      await admin.end()
    }
  })
  afterAll(async () => {
    await ctx?.close()
  })

  const asTenant = <T>(tenantId: string, query: ReturnType<typeof sql>) =>
    withTenant(ctx.db, tenantId, async (tx) => (await tx.execute(query)).rows as T[])

  it('平台方能读到全部客户单位与项目（不含平台租户自己）', async () => {
    const customers = await asTenant<{ id: string; projects: string }>(
      PLATFORM,
      sql`select id, projects from app_platform_customers()`,
    )
    expect(customers.map((c) => c.id).sort()).toEqual([TENANT_A, TENANT_B].sort())
    expect(customers.every((c) => Number(c.projects) === 2)).toBe(true)

    const projects = await asTenant<{ tenant_id: string }>(
      PLATFORM,
      sql`select tenant_id from app_platform_projects()`,
    )
    expect(projects).toHaveLength(4)
    expect(new Set(projects.map((p) => p.tenant_id))).toEqual(new Set([TENANT_A, TENANT_B]))

    const tenant = await asTenant<{ id: string; kind: string }>(
      PLATFORM,
      sql`select id, kind from app_platform_tenant(${TENANT_B}::uuid)`,
    )
    expect(tenant).toEqual([{ id: TENANT_B, kind: 'customer' }])
    expect(await asTenant(PLATFORM, sql`select * from app_platform_devices(50)`)).toEqual([])
  })

  it('平台方读「各项目有没有待发布改动」不报列名歧义（0048 修 0042）', async () => {
    const rows = await asTenant<{ project_id: string; pending: boolean }>(
      PLATFORM,
      sql`select project_id, pending from app_platform_publish_pending()`,
    )
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(typeof row.pending).toBe('boolean')
    expect(
      await failureOf(asTenant(TENANT_A, sql`select * from app_platform_publish_pending()`)),
    ).toMatch(/platform tenant required/)
  })

  it('客户租户调用任何 app_platform_* 都被拒（42501），也不能开户', async () => {
    for (const query of [
      sql`select * from app_platform_customers()`,
      sql`select * from app_platform_projects()`,
      sql`select * from app_platform_devices(10)`,
      sql`select * from app_platform_tenant(${TENANT_B}::uuid)`,
      sql`select app_platform_create_customer('越权客户', 'sneaky', '{}')`,
    ]) {
      expect(await failureOf(asTenant(TENANT_A, query))).toMatch(/platform tenant required/)
    }
    const { rows } = await ctx.appPool.query(
      `select count(*)::int as n from pg_catalog.pg_proc where proname = 'app_platform_customers'`,
    )
    expect(rows[0].n).toBe(1)
  })

  it('没有设租户的事务同样被拒', async () => {
    expect(
      await failureOf(
        ctx.db.transaction((tx) => tx.execute(sql`select * from app_platform_customers()`)),
      ),
    ).toMatch(/platform tenant required|tenant/)
  })

  it('平台方开通客户：新租户为 customer，随即出现在汇总里', async () => {
    const created = await asTenant<{ id: string }>(
      PLATFORM,
      sql`select app_platform_create_customer('新开客户', 'fresh-customer', array['guide']) as id`,
    )
    const id = created[0]?.id
    expect(id).toBeTruthy()
    const customers = await asTenant<{ id: string; slug: string }>(
      PLATFORM,
      sql`select id, slug from app_platform_customers()`,
    )
    expect(customers.find((c) => c.id === id)?.slug).toBe('fresh-customer')
  })

  it('平台目录：人人可读，只有平台方可写', async () => {
    const types = await asTenant<{ key: string }>(
      TENANT_A,
      sql`select key from device_types order by sort`,
    )
    expect(types.map((t) => t.key)).toEqual(expect.arrayContaining(['guide']))
    expect(
      await failureOf(
        asTenant(
          TENANT_A,
          sql`insert into device_types (key, name, screen) values ('sneaky', '越权类型', '{"width":1,"height":1}')`,
        ),
      ),
    ).toMatch(/row-level security/)
    await asTenant(
      PLATFORM,
      sql`insert into device_types (key, name, screen) values ('kiosk-test', '测试类型', '{"width":1080,"height":1920}')`,
    )
    const after = await asTenant<{ key: string }>(
      TENANT_B,
      sql`select key from device_types where key = 'kiosk-test'`,
    )
    expect(after).toHaveLength(1)
  })

  it('设备位不给类型时由触发器补成「导览屏」', async () => {
    const rows = await withTenant(ctx.db, TENANT_A, async (tx) => {
      const project = (await tx.execute(sql`select id from projects limit 1`)).rows[0] as {
        id: string
      }
      return (
        await tx.execute(
          sql`insert into device_slots (tenant_id, project_id, name)
              values (${TENANT_A}, ${project.id}, '测试设备位')
              returning (select key from device_types where id = device_type_id) as type_key`,
        )
      ).rows
    })
    expect(rows[0]).toEqual({ type_key: 'guide' })
  })
})

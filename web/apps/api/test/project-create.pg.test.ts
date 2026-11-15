import type { AddressInfo } from 'node:net'
import { type Permission, PROJECT_PERMISSIONS } from '@zhijing/contract'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, toUserFacingError } from '@zhijing/sdk'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal, type Principal } from '../src/context.js'
import { InMemoryIdempotencyStore } from '../src/idempotency/memory-store.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000e1'
const OTHER_TENANT = '019a5d00-0000-7000-8000-0000000000e2'
const PLATFORM_TENANT = '019a5d00-0000-7000-8000-0000000000e4'
const USER = '019a5d00-0000-7000-8000-0000000000e3'

const keyOf = (error: unknown) => toUserFacingError(error as Error).key

describe.skipIf(!hasTestDatabase())('project.create（单位里新建项目，PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let client: ReturnType<typeof createZhijingClient>
  let active: Principal

  beforeAll(async () => {
    database = await createTestDatabase({ seed: false })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query(
      `insert into tenants (id, name, slug) values ($1, '向导测试', 'wizard-test')`,
      [TENANT],
    )
    await admin.query(`insert into tenants (id, name, slug) values ($1, '别家', 'wizard-other')`, [
      OTHER_TENANT,
    ])
    await admin.query(
      `insert into tenants (id, name, slug, kind) values ($1, '知径平台', 'wizard-platform', 'platform')`,
      [PLATFORM_TENANT],
    )
    await admin.query(
      `insert into users (id, email, display_name) values ($1, 'wizard-test@example.com', '向导测试员')`,
      [USER],
    )
    await admin.query(
      `insert into projects (tenant_id, name, code, status) values ($1, '别家项目', 'OTHER-1', 'active')`,
      [OTHER_TENANT],
    )

    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    active = createPrincipal({ userId: USER, tenantId: TENANT })
    app = await buildApp({
      logger: false,
      projects: new PgProjectRepository(db),
      idempotency: new InMemoryIdempotencyStore(),
      resolvePrincipal: () => active,
    })
    await app.listen({ host: '127.0.0.1', port: 0 })
    client = createZhijingClient({
      baseUrl: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`,
    })
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  const asUser = (permissions: readonly Permission[]) => {
    active = createPrincipal({ userId: USER, tenantId: TENANT, permissions: new Set(permissions) })
  }

  const projectCount = async (tenantId: string) =>
    Number(
      (
        await admin.query<{ n: string }>(
          `select count(*)::text as n from projects where tenant_id = $1 and deleted_at is null`,
          [tenantId],
        )
      ).rows[0]?.n ?? '0',
    )

  it('只给名称：建成功，短码自动生成且合法，简称取名称前 12 字，预置点位类型已种下', async () => {
    asUser(PROJECT_PERMISSIONS.concat('project.project.create'))
    const created = await client.project.create({ name: '滨江国家湿地公园游客服务中心' })

    expect(created.name).toBe('滨江国家湿地公园游客服务中心')
    expect(created.code).toMatch(/^P-[A-Z2-7]{6}$/)
    expect(created.shortName).toBe('滨江国家湿地公园游客服务')
    expect(created.tenantId).toBe(TENANT)
    expect(created.status).toBe('draft')

    const { rows } = await admin.query<{ name: { zh: string } }>(
      `select name from poi_types where project_id = $1 and deleted_at is null order by sort`,
      [created.id],
    )
    expect(rows.length).toBe(13)
    expect(rows[0]?.name.zh).toBe('景点')

    const outbox = await admin.query(`select type from outbox where payload->>'projectId' = $1`, [
      created.id,
    ])
    expect(outbox.rows).toEqual([{ type: 'project.project.created' }])

    const audit = await admin.query(
      `select action, target_type, target_id, target_label, after
         from audit_events
        where tenant_id = $1 and target_id = $2 and action = 'project.created'`,
      [TENANT, created.id],
    )
    expect(audit.rows).toHaveLength(1)
    expect(audit.rows[0]).toMatchObject({
      action: 'project.created',
      target_type: 'project',
      target_id: created.id,
      target_label: created.name,
      after: { name: created.name, code: created.code, shortName: created.shortName },
    })
  }, 60_000)

  it('短码自动生成：同一单位内不重复，已有项目不受影响', async () => {
    asUser(PROJECT_PERMISSIONS.concat('project.project.create'))
    const before = await admin.query<{ id: string; code: string; updated_at: Date }>(
      `select id, code, updated_at from projects where tenant_id = $1 and deleted_at is null`,
      [TENANT],
    )
    const a = await client.project.create({ name: '同名项目' })
    const b = await client.project.create({ name: '同名项目' })
    expect(a.code).not.toBe(b.code)
    expect(a.code).toMatch(/^P-[A-Z2-7]{6}$/)

    const after = await admin.query<{ id: string; code: string; updated_at: Date }>(
      `select id, code, updated_at from projects where tenant_id = $1 and deleted_at is null`,
      [TENANT],
    )
    for (const row of before.rows) {
      const now = after.rows.find((r) => r.id === row.id)
      expect(now?.code).toBe(row.code)
      expect(now?.updated_at.toISOString()).toBe(row.updated_at.toISOString())
    }
  })

  it('显式短码撞了 → NAME_TAKEN(field: code)，不替用户换字', async () => {
    asUser(PROJECT_PERMISSIONS.concat('project.project.create'))
    await client.project.create({ name: '甲馆', code: 'WIZ-1' })
    const error = await client.project
      .create({ name: '乙馆', code: 'WIZ-1' })
      .catch((e: unknown) => e)
    expect(keyOf(error)).toBe('NAME_TAKEN')
    expect((error as { data?: { field?: string } }).data?.field).toBe('code')
    // 失败不留半截项目、也不占预置类型
    const rows = await admin.query(
      `select 1 from projects where tenant_id = $1 and name = '乙馆'`,
      [TENANT],
    )
    expect(rows.rowCount).toBe(0)
  })

  it('幂等键重复：只建一个项目，第二次返回同一结果', async () => {
    asUser(PROJECT_PERMISSIONS.concat('project.project.create'))
    const context = { idempotencyKey: 'wizard-create-001' }
    const first = await client.project.create({ name: '幂等项目' }, { context })
    const second = await client.project.create({ name: '幂等项目' }, { context })
    expect(second.id).toBe(first.id)
    const rows = await admin.query(
      `select 1 from projects where tenant_id = $1 and name = '幂等项目'`,
      [TENANT],
    )
    expect(rows.rowCount).toBe(1)
  })

  it('没有 project.project.create 的账号（项目管理员）被拒，也不留下项目', async () => {
    asUser(PROJECT_PERMISSIONS)
    const before = await projectCount(TENANT)
    const error = await client.project.create({ name: '越权项目' }).catch((e: unknown) => e)
    expect(keyOf(error)).toBe('PERMISSION_DENIED')
    expect(await projectCount(TENANT)).toBe(before)
  })

  it('跨租户看不到：新建的项目在别家单位取不到、列表里也没有', async () => {
    asUser(PROJECT_PERMISSIONS.concat('project.project.create'))
    const created = await client.project.create({ name: '只属于本家' })
    active = createPrincipal({ userId: USER, tenantId: OTHER_TENANT })
    const error = await client.project.get({ id: created.id }).catch((e: unknown) => e)
    expect(keyOf(error)).toBe('PROJECT_NOT_FOUND')
    const list = await client.project.list({ limit: 100 })
    expect(list.items.map((item) => item.id)).not.toContain(created.id)
  })

  it('平台方租户里建项目：403，且不留下项目', async () => {
    // 平台租户的成员也有 project.project.create，但客户的项目要在客户页建
    active = createPrincipal({ userId: USER, tenantId: PLATFORM_TENANT })
    const before = await projectCount(PLATFORM_TENANT)
    const error = await client.project.create({ name: '平台不该建项目' }).catch((e: unknown) => e)
    expect(keyOf(error)).toBe('PERMISSION_DENIED')
    expect(await projectCount(PLATFORM_TENANT)).toBe(before)
    expect(before).toBe(0)
  })

  it('简称显式填了就照用；紧迫的 12 字上限由契约拦', async () => {
    asUser(PROJECT_PERMISSIONS.concat('project.project.create'))
    const created = await client.project.create({ name: '很长很长的项目名称', shortName: '短名' })
    expect(created.shortName).toBe('短名')
  })
})

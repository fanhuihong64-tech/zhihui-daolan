import { eventSchemas, projectSchema } from '@zhijing/contract'
import { createDatabase, createPool, DEMO_TENANT } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'

const OTHER_TENANT = '019a5d00-0000-7000-8000-000000000002'

describe.skipIf(!hasTestDatabase())(
  'PgProjectRepository（PostgreSQL 18，RLS 生效的应用账号）',
  () => {
    let database: TestDatabase
    let pool: pg.Pool
    let admin: pg.Client
    let repository: PgProjectRepository

    beforeAll(async () => {
      database = await createTestDatabase({ seed: true })
      admin = new pg.Client({ connectionString: database.adminUrl })
      await admin.connect()
      await admin.query(`insert into tenants (id, name, slug) values ($1, '另一家客户', 'other')`, [
        OTHER_TENANT,
      ])
      await admin.query(
        `insert into projects (tenant_id, name, code, status) values ($1, '别家项目', 'OTHER-1', 'active')`,
        [OTHER_TENANT],
      )
      pool = createPool({ url: database.appUrl })
      repository = new PgProjectRepository(createDatabase(pool))
    })
    afterAll(async () => {
      await pool?.end()
      await admin?.end()
      await database?.drop()
    })

    async function listAll(tenantId: string, status?: 'draft' | 'active' | 'archived') {
      const ids: string[] = []
      let cursor: string | undefined
      let pages = 0
      do {
        const page = await repository.list({ tenantId, limit: 10, cursor, status })
        if (!page.ok) throw new Error(page.error)
        for (const item of page.value.items)
          expect(projectSchema.safeParse(item).success).toBe(true)
        ids.push(...page.value.items.map((item) => item.id))
        cursor = page.value.nextCursor ?? undefined
        pages += 1
      } while (cursor)
      return { ids, pages }
    }

    it('游标分页走完种子数据：25 条、3 页、从新到旧、只含本租户', async () => {
      const { ids, pages } = await listAll(DEMO_TENANT.id)
      expect(pages).toBe(3)
      expect(ids).toHaveLength(25)
      expect([...ids].sort().reverse()).toEqual(ids)
    })

    it('按状态筛选', async () => {
      const page = await repository.list({ tenantId: DEMO_TENANT.id, limit: 100, status: 'draft' })
      expect(page.ok && page.value.items.length).toBe(4) // 第 1、8、15、22 个
      expect(page.ok && page.value.items.every((item) => item.status === 'draft')).toBe(true)
    })

    it('坏游标 → INVALID_CURSOR', async () => {
      expect(
        await repository.list({ tenantId: DEMO_TENANT.id, limit: 10, cursor: 'garbage' }),
      ).toEqual({
        ok: false,
        error: 'INVALID_CURSOR',
      })
    })

    it('另一租户只看到自己的 1 个项目', async () => {
      const { ids } = await listAll(OTHER_TENANT)
      expect(ids).toHaveLength(1)
    })

    it('软删除的项目不出现在列表里', async () => {
      const { rows } = await admin.query(
        `update projects set deleted_at = now() where tenant_id = $1 and code = 'DEMO-025' returning id`,
        [DEMO_TENANT.id],
      )
      const { ids } = await listAll(DEMO_TENANT.id)
      expect(ids).not.toContain(rows[0].id)
      expect(ids).toHaveLength(24)
      await admin.query(`update projects set deleted_at = null where id = $1`, [rows[0].id])
    })

    it('create：项目与 project.project.created 事件同事务写入，事件符合契约', async () => {
      const result = await repository.create({
        tenantId: DEMO_TENANT.id,
        name: '常德规划馆',
        code: 'CD-PLAN',
        traceId: 'trace-create-1',
      })
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(projectSchema.parse(result.value)).toMatchObject({
        code: 'CD-PLAN',
        version: 0,
        status: 'draft',
      })

      const { rows } = await admin.query(
        `select id, tenant_id, type, payload, trace_id, occurred_at from outbox where payload->>'projectId' = $1`,
        [result.value.id],
      )
      expect(rows).toHaveLength(1)
      const event = {
        id: rows[0].id,
        type: rows[0].type,
        tenantId: rows[0].tenant_id,
        occurredAt: rows[0].occurred_at.toISOString(),
        traceId: rows[0].trace_id,
        payload: rows[0].payload,
      }
      expect(eventSchemas['project.project.created'].parse(event).payload).toEqual({
        projectId: result.value.id,
        name: '常德规划馆',
      })
    })

    it('create 失败（短码重复）：返回 PROJECT_CODE_TAKEN，不留下事件', async () => {
      const before = (await admin.query('select count(*)::int as n from outbox')).rows[0].n
      const result = await repository.create({
        tenantId: DEMO_TENANT.id,
        name: '重复',
        code: 'CD-PLAN',
      })
      expect(result).toEqual({ ok: false, error: 'PROJECT_CODE_TAKEN' })
      expect((await admin.query('select count(*)::int as n from outbox')).rows[0].n).toBe(before)
    })

    it('不同租户可以用同一个短码', async () => {
      const result = await repository.create({
        tenantId: OTHER_TENANT,
        name: '别家规划馆',
        code: 'CD-PLAN',
      })
      expect(result.ok).toBe(true)
    })
  },
)

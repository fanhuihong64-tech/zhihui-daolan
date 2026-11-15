import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, createPool } from '../src/client.ts'
import {
  deviceSlots,
  outbox,
  projects,
  routeRecomputeResults,
  spaceEditOperations,
  spaces,
  tenants,
} from '../src/schema.ts'
import { TenantContextError, withTenant } from '../src/tenant.ts'
import {
  dbAvailable,
  failureOf,
  openTestDatabase,
  seedTwoTenants,
  TENANT_A,
  TENANT_B,
} from './helpers.ts'

describe.skipIf(!dbAvailable)('RLS 多租户隔离（应用角色 zhijing_app）', () => {
  let ctx: Awaited<ReturnType<typeof openTestDatabase>>

  beforeAll(async () => {
    ctx = await openTestDatabase()
    await seedTwoTenants(ctx.database.adminUrl)
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('应用角色不是超级用户、没有 BYPASSRLS，表都启用了 FORCE RLS', async () => {
    const { rows } = await ctx.appPool.query(
      'select rolsuper, rolbypassrls from pg_roles where rolname = current_user',
    )
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false })
    const tables = await ctx.appPool.query(
      `select relname, relrowsecurity, relforcerowsecurity from pg_class
        where relname in ('tenants', 'projects', 'outbox', 'idempotency_keys') order by relname`,
    )
    for (const row of tables.rows) {
      expect(row, row.relname).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true })
    }
  })

  it('凡是带 tenant_id 的表都启用了 FORCE RLS 与 tenant_isolation 策略，应用角色没有 TRUNCATE', async () => {
    const { rows } = await ctx.appPool.query(
      `select c.relname, c.relrowsecurity, c.relforcerowsecurity,
              exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname in ('tenant_isolation', 'audit_read')) as policy,
              has_table_privilege(current_user, c.oid, 'TRUNCATE') as can_truncate
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'
          and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
        order by c.relname`,
    )
    expect(rows.map((row) => row.relname)).toEqual(
      expect.arrayContaining([
        'activation_codes',
        'assets',
        'audit_events',
        'basemap_versions',
        'device_commands',
        'device_credentials',
        'device_groups',
        'device_heartbeats',
        'device_slots',
        'devices',
        'knowledge_chunks',
        'knowledge_entries',
        'knowledge_revisions',
        'memberships',
        'notifications',
        'poi_types',
        'pois',
        'release_artifacts',
        'releases',
        'roles',
        'rollout_targets',
        'rollouts',
        'route_edges',
        'route_networks',
        'route_nodes',
        'routes',
        'spaces',
        'terminal_customization_versions',
        'terminal_customizations',
        'project_brands',
        'project_languages',
        'poi_texts',
        'poi_text_revisions',
        'poi_aliases',
        'media_assets',
        'poi_media',
        'import_batches',
        'import_rows',
        'import_templates',
        'glossary_terms',
        'lexicon_entries',
        'tenant_secrets',
        'speech_provider_configs',
        'audio_assets',
        'tts_jobs',
        'tts_job_items',
        'tts_usage',
        'phrase_categories',
        'phrases',
        'phrase_texts',
        'project_poi_icons',
        'poi_playback',
        'assist_requests',
        'assist_settings',
        'assist_escalations',
      ]),
    )
    for (const row of rows) {
      expect(row, row.relname).toMatchObject({
        relrowsecurity: true,
        relforcerowsecurity: true,
        policy: true,
        can_truncate: false,
      })
    }
  })

  it('PostGIS 点按 SRID 4326 写入并原样读回（经纬度不被交换）', async () => {
    const row = await withTenant(ctx.db, TENANT_A, async (tx) => {
      const [project] = await tx.select().from(projects).limit(1)
      if (!project) throw new Error('缺少夹具项目')
      await tx
        .update(projects)
        .set({ center: { lng: 112.523_456, lat: 27.895_123 } })
        .where(eq(projects.id, project.id))
      const [updated] = await tx.select().from(projects).where(eq(projects.id, project.id))
      const [srid] = (
        await tx.execute(sql`select ST_SRID(center) as srid from projects where id = ${project.id}`)
      ).rows
      return { center: updated?.center, srid: (srid as { srid: number }).srid }
    })
    expect(row.center).toEqual({ lng: 112.523_456, lat: 27.895_123 })
    expect(row.srid).toBe(4326)
  })

  it('新表（操作记录 / 重算结果）同样跨租户读不到', async () => {
    const spaceId = '019a5d00-0000-7000-8000-0000000000d1'
    const slotId = '019a5d00-0000-7000-8000-0000000000d2'
    await withTenant(ctx.db, TENANT_A, async (tx) => {
      const [project] = await tx.select().from(projects).limit(1)
      if (!project) throw new Error('缺少夹具项目')
      await tx.insert(spaces).values({
        id: spaceId,
        tenantId: TENANT_A,
        projectId: project.id,
        kind: 'area',
        name: { zh: '隔离测试空间' },
      })
      await tx.insert(deviceSlots).values({
        id: slotId,
        tenantId: TENANT_A,
        projectId: project.id,
        name: '隔离测试设备位',
        spaceId,
        x: 1,
        y: 2,
      })
      await tx.insert(spaceEditOperations).values({
        tenantId: TENANT_A,
        projectId: project.id,
        spaceId,
        batchId: '019a5d00-0000-7000-8000-0000000000d3',
        kind: 'poi_move',
        targetType: 'poi',
        targetIds: [],
        before: [],
        after: [],
      })
      await tx.insert(routeRecomputeResults).values({
        tenantId: TENANT_A,
        projectId: project.id,
        spaceId,
        slotId,
        networkVersion: 1,
        graphHash: 'test',
        unit: 'px',
        originX: 1,
        originY: 2,
        routes: [],
      })
    })
    expect(
      await withTenant(ctx.db, TENANT_B, (tx) => tx.select().from(spaceEditOperations)),
    ).toEqual([])
    expect(
      await withTenant(ctx.db, TENANT_B, (tx) => tx.select().from(routeRecomputeResults)),
    ).toEqual([])
    const own = await withTenant(ctx.db, TENANT_A, (tx) => tx.select().from(spaceEditOperations))
    expect(own).toHaveLength(1)
  })

  it('没设置租户：一行都看不到（不是报错，也不是看到全部）', async () => {
    expect(await ctx.db.select().from(projects)).toEqual([])
    expect(await ctx.db.select().from(tenants)).toEqual([])
  })

  it('忘写 where 条件：租户 A 也只拿到自己的数据', async () => {
    const rows = await withTenant(ctx.db, TENANT_A, (tx) => tx.select().from(projects))
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.tenantId === TENANT_A)).toBe(true)
    const own = await withTenant(ctx.db, TENANT_A, (tx) => tx.select().from(tenants))
    expect(own.map((row) => row.id)).toEqual([TENANT_A])
  })

  it('明确查询租户 B 的数据：A 查不到、改不了、删不掉', async () => {
    const result = await withTenant(ctx.db, TENANT_A, async (tx) => {
      const read = await tx.select().from(projects).where(eq(projects.tenantId, TENANT_B))
      const updated = await tx
        .update(projects)
        .set({ name: '被篡改' })
        .where(eq(projects.tenantId, TENANT_B))
        .returning()
      const deleted = await tx.delete(projects).where(eq(projects.tenantId, TENANT_B)).returning()
      return { read, updated, deleted }
    })
    expect(result).toEqual({ read: [], updated: [], deleted: [] })
    const bRows = await withTenant(ctx.db, TENANT_B, (tx) => tx.select().from(projects))
    expect(bRows).toHaveLength(2)
    expect(bRows.some((row) => row.name === '被篡改')).toBe(false)
  })

  it('以 A 的身份写入 B 的数据被策略拒绝（WITH CHECK）', async () => {
    expect(
      await failureOf(
        withTenant(ctx.db, TENANT_A, (tx) =>
          tx.insert(projects).values({ tenantId: TENANT_B, name: '越界', code: 'X-1' }),
        ),
      ),
    ).toMatch(/row-level security/)
    expect(
      await failureOf(
        withTenant(ctx.db, TENANT_A, (tx) =>
          tx
            .insert(outbox)
            .values({ tenantId: TENANT_B, type: 'project.project.created', payload: {} }),
        ),
      ),
    ).toMatch(/row-level security/)
    // 把自己的行改成 B 的也不行
    expect(
      await failureOf(
        withTenant(ctx.db, TENANT_A, (tx) =>
          tx.update(projects).set({ tenantId: TENANT_B }).where(eq(projects.code, 'TENANT-A-1')),
        ),
      ),
    ).toMatch(/row-level security/)
  })

  it('SET LOCAL 只在事务内有效：连接归还池子后不会把租户带给下一次查询', async () => {
    const pool = createPool({ url: ctx.database.appUrl, max: 1 })
    const db = createDatabase(pool)
    try {
      expect(await withTenant(db, TENANT_A, (tx) => tx.select().from(projects))).toHaveLength(2)
      // 同一条物理连接（池子只有 1 条）
      expect(await db.select().from(projects)).toEqual([])
      const { rows } = await pool.query(`select current_setting('app.tenant_id', true) as t`)
      expect(rows[0].t ?? '').toBe('')
    } finally {
      await pool.end()
    }
  })

  it('应用角色不能关闭行安全、不能 TRUNCATE、不能切到别的角色', async () => {
    const client = await ctx.appPool.connect()
    try {
      await client.query('set row_security = off')
      await expect(client.query('select * from projects')).rejects.toThrow(/row-level security/)
      await client.query('reset row_security')
      await expect(client.query('truncate projects')).rejects.toThrow(/permission denied/)
      await expect(client.query('set role zhijing_relay')).rejects.toThrow(/permission denied/)
      await expect(client.query('create table evil (id int)')).rejects.toThrow(/permission denied/)
    } finally {
      client.release()
    }
  })

  it('非法租户 ID 在进事务前就被拒绝（防止注入或空值）', async () => {
    await expect(withTenant(ctx.db, '', async () => 1)).rejects.toBeInstanceOf(TenantContextError)
    await expect(withTenant(ctx.db, "x' or 1=1 --", async () => 1)).rejects.toBeInstanceOf(
      TenantContextError,
    )
  })

  it('投递角色可跨租户读 outbox，但看不到业务表', async () => {
    await withTenant(ctx.db, TENANT_A, (tx) =>
      tx
        .insert(outbox)
        .values({ tenantId: TENANT_A, type: 'project.project.created', payload: {} }),
    )
    await withTenant(ctx.db, TENANT_B, (tx) =>
      tx
        .insert(outbox)
        .values({ tenantId: TENANT_B, type: 'project.project.created', payload: {} }),
    )
    const { rows } = await ctx.relayPool.query('select distinct tenant_id from outbox')
    expect(rows.map((row) => row.tenant_id).sort()).toEqual([TENANT_A, TENANT_B])
    await expect(ctx.relayPool.query('select * from projects')).rejects.toThrow(/permission denied/)
    // 应用角色只能写 outbox，不能读（事件只由投递器读取）
    expect(await failureOf(withTenant(ctx.db, TENANT_A, (tx) => tx.select().from(outbox)))).toMatch(
      /permission denied/,
    )
  })

  it('updated_at 由触发器维护', async () => {
    const [before] = await withTenant(ctx.db, TENANT_A, (tx) =>
      tx.select().from(projects).where(eq(projects.code, 'TENANT-A-2')),
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    const [after] = await withTenant(ctx.db, TENANT_A, (tx) =>
      tx
        .update(projects)
        .set({ name: '改名', version: sql`${projects.version} + 1` })
        .where(eq(projects.code, 'TENANT-A-2'))
        .returning(),
    )
    expect(after?.updatedAt.getTime()).toBeGreaterThan(before?.updatedAt.getTime() ?? 0)
    expect(after?.version).toBe(1)
  })
})

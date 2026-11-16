import type { AddressInfo } from 'node:net'
import { createDatabase, createPool, withTenant } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { PgAssetRepository } from '../src/modules/content/repository.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { SpaceEditor } from '../src/modules/space/editor.pg.js'
import { PoiEditor } from '../src/modules/space/poi-editor.pg.js'
import { backfillPresetPoiTypes, PRESET_POI_TYPES } from '../src/modules/space/poi-type-presets.js'
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000d2'

/**
 * 点位简化 A 组服务端验收：预置类型、类型增删改/合并/排序/删除转移、
 * 建点位按名称猜类型（猜准已确认、猜不准归景点待确认）、人工改类型即确认、
 * 标签与临时关闭/开放时间回读。
 */
describe.skipIf(!hasTestDatabase())('点位类型管理与自动猜类型（PostgreSQL + SDK）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let client: ZhijingClient
  const ids = {} as Record<'project' | 'space', string>

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'poi_types' })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
      TENANT,
      'd2',
      'd2',
    ])
    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const assets = new PgAssetRepository(db)
    const projects = new PgProjectRepository(db)
    const spaces = new PgSpaceRepository(db, assets)
    const storage = new MemoryObjectStorage()
    const editor = new SpaceEditor({ db, storage, assets, spaces, projects })
    // 走仓储建项目：预置类型应随项目一起种下
    const created = await projects.create({
      tenantId: TENANT,
      name: '类型测试园区',
      code: 'PT',
    })
    if (!created.ok) throw new Error('建项目失败')
    ids.project = created.value.id
    app = await buildApp({
      logger: false,
      projects,
      spaces,
      spaceEditor: editor,
      poiEditor: new PoiEditor({ db, assets, spaces: editor }),
      assets,
      storage,
      resolvePrincipal: () =>
        createPrincipal({ userId: null as never, tenantId: TENANT, stepUpAt: new Date() }),
    })
    await app.listen({ host: '127.0.0.1', port: 0 })
    client = createZhijingClient({
      baseUrl: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`,
    })
    const space = await client.space.create({
      projectId: ids.project,
      kind: 'area',
      name: { zh: '主园区' },
    })
    ids.space = space.id
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('新项目自带预置常用类型（13 个，含景点/卫生间/停车场）', async () => {
    const types = await client.poi.types({ projectId: ids.project })
    expect(types.items).toHaveLength(13)
    expect(types.items.map((t) => t.name.zh)).toContain('景点')
    expect(types.items.map((t) => t.name.zh)).toContain('卫生间')
    expect(types.items.map((t) => t.name.zh)).toContain('停车场')
  })

  it('建点位不选类型：按名称猜——停车场猜准已确认，无名点位归景点待确认', async () => {
    const parking = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '西停车场' },
      pixel: { x: 10, y: 10 },
    })
    const types = await client.poi.types({ projectId: ids.project })
    const parkingType = types.items.find((t) => t.name.zh === '停车场')
    expect(parking.typeId).toBe(parkingType?.id)
    expect(parking.typeUnconfirmed).toBe(false)

    const unknown = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '无名小筑' },
      pixel: { x: 20, y: 20 },
    })
    const scenic = types.items.find((t) => t.name.zh === '景点')
    expect(unknown.typeId).toBe(scenic?.id)
    expect(unknown.typeUnconfirmed).toBe(true)

    // 人工改类型即确认
    const fixed = await client.poi.update({
      id: unknown.id,
      expectedVersion: unknown.version,
      typeId: parkingType?.id,
    })
    expect(fixed.typeUnconfirmed).toBe(false)
  })

  it('类型增改：打字即建、同名拦截、改名换图标', async () => {
    const created = await client.poi.createType({
      projectId: ids.project,
      name: { zh: '茶室' },
    })
    expect(created.iconKey).toBeNull() // 茶室不在关键词表里，图标留空（终端按点位名兜底）
    await expect(
      client.poi.createType({ projectId: ids.project, name: { zh: '茶室' } }),
    ).rejects.toMatchObject({ code: 'NAME_TAKEN' })
    const updated = await client.poi.updateType({
      id: created.id,
      expectedVersion: created.version,
      name: { zh: '茶室雅座' },
      iconKey: 'ic_poi_rest',
    })
    expect(updated.name.zh).toBe('茶室雅座')
    expect(updated.iconKey).toBe('ic_poi_rest')
  })

  it('合并：点位全转到目标类型，源类型消失', async () => {
    const types = await client.poi.types({ projectId: ids.project })
    const from = types.items.find((t) => t.name.zh === '茶室雅座')
    const to = types.items.find((t) => t.name.zh === '休息区')
    const poi = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '临湖茶室' },
      pixel: { x: 30, y: 30 },
      typeId: from?.id,
    })
    const merged = await client.poi.mergeTypes({
      fromId: from?.id as string,
      toId: to?.id as string,
    })
    expect(merged.movedPois).toBe(1)
    const after = await client.poi.get({ id: poi.id })
    expect(after.typeId).toBe(to?.id)
    const list = await client.poi.types({ projectId: ids.project })
    expect(list.items.some((t) => t.id === from?.id)).toBe(false)
  })

  it('删除：点位自动转移（给目标转目标、不给转未分类）；排序生效', async () => {
    const types = await client.poi.types({ projectId: ids.project })
    const shop = types.items.find((t) => t.name.zh === '购物')
    const food = types.items.find((t) => t.name.zh === '餐饮')
    const poi = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '纪念品店' },
      pixel: { x: 40, y: 40 },
      typeId: shop?.id,
    })
    const del = await client.poi.deleteType({
      id: shop?.id as string,
      expectedVersion: shop?.version as number,
      transferToId: food?.id,
    })
    expect(del.movedPois).toBe(1)
    expect((await client.poi.get({ id: poi.id })).typeId).toBe(food?.id)

    const rest = await client.poi.types({ projectId: ids.project })
    const reversed = [...rest.items].reverse()
    const reordered = await client.poi.reorderTypes({
      projectId: ids.project,
      ids: reversed.map((t) => t.id),
    })
    expect(reordered.items.map((t) => t.id)).toEqual(reversed.map((t) => t.id))
  })

  it('标签多选、临时关闭带原因、开放时间回读', async () => {
    const poi = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '山顶索道' },
      pixel: { x: 50, y: 50 },
      tags: ['亲子线路', '必看'],
    })
    expect(poi.tags).toEqual(['亲子线路', '必看'])
    const closed = await client.poi.update({
      id: poi.id,
      expectedVersion: poi.version,
      status: 'closed',
      closedReason: { zh: '设备检修，暂停开放' },
      openHours: [{ days: [1, 2, 3, 4, 5], open: '09:00', close: '17:00' }],
    })
    expect(closed.status).toBe('closed')
    expect(closed.closedReason?.zh).toBe('设备检修，暂停开放')
    expect(closed.openHours).toEqual([{ days: [1, 2, 3, 4, 5], open: '09:00', close: '17:00' }])
  })

  it('删除/合并类型：被转移点位写 space.poi.changed 事件；排序写 poi_type.reordered 审计（R32）', async () => {
    const from = await client.poi.createType({ projectId: ids.project, name: { zh: '事件甲类' } })
    const to = await client.poi.createType({ projectId: ids.project, name: { zh: '事件乙类' } })
    const poi = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '事件验证点' },
      pixel: { x: 60, y: 60 },
      typeId: from.id,
    })
    const eventsForPoi = async () =>
      (
        await admin.query<{ n: number }>(
          `select count(*)::int as n from outbox
            where tenant_id = $1 and type = 'space.poi.changed'
              and payload -> 'poiIds' @> to_jsonb(array[$2::text])`,
          [TENANT, poi.id],
        )
      ).rows[0]?.n ?? 0
    const beforeMerge = await eventsForPoi()
    await client.poi.mergeTypes({ fromId: from.id, toId: to.id })
    expect(await eventsForPoi()).toBeGreaterThan(beforeMerge)

    const del = await client.poi.createType({ projectId: ids.project, name: { zh: '事件丙类' } })
    const poi2 = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '事件验证点二' },
      pixel: { x: 70, y: 70 },
      typeId: del.id,
    })
    const eventsForPoi2 = async () =>
      (
        await admin.query<{ n: number }>(
          `select count(*)::int as n from outbox
            where tenant_id = $1 and type = 'space.poi.changed'
              and payload -> 'poiIds' @> to_jsonb(array[$2::text])`,
          [TENANT, poi2.id],
        )
      ).rows[0]?.n ?? 0
    const beforeDelete = await eventsForPoi2()
    const freshDel = (await client.poi.types({ projectId: ids.project })).items.find(
      (t) => t.id === del.id,
    )
    await client.poi.deleteType({
      id: del.id,
      expectedVersion: freshDel?.version as number,
      transferToId: to.id,
    })
    expect(await eventsForPoi2()).toBeGreaterThan(beforeDelete)

    const list = await client.poi.types({ projectId: ids.project })
    await client.poi.reorderTypes({
      projectId: ids.project,
      ids: list.items.map((t) => t.id),
    })
    const audits = await admin.query<{ n: number }>(
      `select count(*)::int as n from audit_events where tenant_id = $1 and action = 'poi_type.reordered'`,
      [TENANT],
    )
    expect(audits.rows[0]?.n).toBeGreaterThanOrEqual(1)
  })

  it('类型名称多语种：按语种合并（只传 ja 不丢 en、null 删语种、zh 不能空、版本冲突照旧）', async () => {
    const created = await client.poi.createType({
      projectId: ids.project,
      name: { zh: '多语种类型', en: 'Multi' },
    })
    // 只传 { ja }：en 保持，ja 新增
    const withJa = await client.poi.updateType({
      id: created.id,
      expectedVersion: created.version,
      name: { zh: '多语种类型', ja: '多言語' },
    })
    expect(withJa.name).toEqual({ zh: '多语种类型', en: 'Multi', ja: '多言語' })

    // 传 { en: null }：删 en，zh 与 ja 留着
    const withoutEn = await client.poi.updateType({
      id: created.id,
      expectedVersion: withJa.version,
      name: { zh: '多语种类型', en: null },
    })
    expect(withoutEn.name).toEqual({ zh: '多语种类型', ja: '多言語' })

    // 中文不能空：空串在契约层就被拒，服务端也挡住只有空白的改名
    await expect(
      client.poi.updateType({
        id: created.id,
        expectedVersion: withoutEn.version,
        name: { zh: '' },
      } as never),
    ).rejects.toBeTruthy()
    const db = createDatabase(pool)
    const assets = new PgAssetRepository(db)
    const projects = new PgProjectRepository(db)
    const spacesRepo = new PgSpaceRepository(db, assets)
    const spaceEditor = new SpaceEditor({
      db,
      storage: new MemoryObjectStorage(),
      assets,
      spaces: spacesRepo,
      projects,
    })
    const poiEd = new PoiEditor({ db, assets, spaces: spaceEditor })
    const actor = { tenantId: TENANT, userId: null, scope: undefined }
    await expect(
      poiEd.updateType(actor, {
        id: created.id,
        expectedVersion: withoutEn.version,
        name: { zh: '   ' },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    await expect(
      poiEd.updateType(actor, {
        id: created.id,
        expectedVersion: withoutEn.version,
        name: { zh: null } as never,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })

    // 版本冲突照旧
    await expect(
      client.poi.updateType({
        id: created.id,
        expectedVersion: withoutEn.version + 100,
        name: { zh: '多语种类型' },
      }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
  })

  it('老客户端带全量 name 的更新结果不变', async () => {
    const created = await client.poi.createType({
      projectId: ids.project,
      name: { zh: '老客户端类型', en: 'Legacy' },
    })
    const updated = await client.poi.updateType({
      id: created.id,
      expectedVersion: created.version,
      name: { zh: '老客户端类型', en: 'Legacy 2' },
    })
    expect(updated.name).toEqual({ zh: '老客户端类型', en: 'Legacy 2' })
    const onlyZh = await client.poi.createType({
      projectId: ids.project,
      name: { zh: '纯中文类型' },
    })
    const renamed = await client.poi.updateType({
      id: onlyZh.id,
      expectedVersion: onlyZh.version,
      name: { zh: '纯中文类型改' },
    })
    expect(renamed.name).toEqual({ zh: '纯中文类型改' })
  })

  it('存量项目补种：只补缺失的预置类型、同名不重种、再补为 0（R17）', async () => {
    const db = createDatabase(pool)
    const before = (await client.poi.types({ projectId: ids.project })).items
    const have = new Set(before.map((t) => t.name.zh))
    const missing = PRESET_POI_TYPES.filter((t) => !have.has(t.name))
    const added = await withTenant(db, TENANT, (tx) =>
      backfillPresetPoiTypes(tx, TENANT, ids.project),
    )
    expect(added).toBe(missing.length)
    const after = (await client.poi.types({ projectId: ids.project })).items
    for (const preset of PRESET_POI_TYPES)
      expect(after.filter((t) => t.name.zh === preset.name)).toHaveLength(1)
    const again = await withTenant(db, TENANT, (tx) =>
      backfillPresetPoiTypes(tx, TENANT, ids.project),
    )
    expect(again).toBe(0)
  })

  it('类型改/删/合并/建/排序越权：限定项目的成员动别的项目类型一律 404（R18）', async () => {
    const db = createDatabase(pool)
    const assets = new PgAssetRepository(db)
    const projects = new PgProjectRepository(db)
    const spacesRepo = new PgSpaceRepository(db, assets)
    const spaceEditor = new SpaceEditor({
      db,
      storage: new MemoryObjectStorage(),
      assets,
      spaces: spacesRepo,
      projects,
    })
    const poiEd = new PoiEditor({ db, assets, spaces: spaceEditor })
    const other = await projects.create({ tenantId: TENANT, name: '乙项目', code: 'PT-B' })
    if (!other.ok) throw new Error('建乙项目失败')
    const otherTypes = (
      await admin.query<{ id: string; version: number }>(
        `select id, version from poi_types where project_id = $1 and deleted_at is null order by sort`,
        [other.value.id],
      )
    ).rows
    const [typeB1, typeB2] = otherTypes
    const scopedActor = {
      tenantId: TENANT,
      userId: null,
      scope: {
        kind: 'projects' as const,
        projectIds: [ids.project],
        regions: [],
        userId: '019a5d00-0000-7000-8000-0000000000aa',
      },
    }
    await expect(
      poiEd.updateType(scopedActor, {
        id: typeB1?.id as string,
        expectedVersion: typeB1?.version as number,
        name: { zh: '越权改名' },
      }),
    ).rejects.toMatchObject({ code: 'POI_TYPE_NOT_FOUND' })
    await expect(
      poiEd.deleteType(scopedActor, {
        id: typeB1?.id as string,
        expectedVersion: typeB1?.version as number,
      }),
    ).rejects.toMatchObject({ code: 'POI_TYPE_NOT_FOUND' })
    await expect(
      poiEd.mergeTypes(scopedActor, { fromId: typeB1?.id as string, toId: typeB2?.id as string }),
    ).rejects.toMatchObject({ code: 'POI_TYPE_NOT_FOUND' })
    await expect(
      poiEd.createType(scopedActor, { projectId: other.value.id, name: { zh: '越权新建' } }),
    ).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' })
    await expect(
      poiEd.reorderTypes(scopedActor, {
        projectId: other.value.id,
        ids: [typeB1?.id as string],
      }),
    ).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' })
    // 对照：全范围调用者能正常改，证明 404 来自范围而不是数据缺失
    const renamed = await poiEd.updateType(
      { tenantId: TENANT, userId: null, scope: undefined },
      {
        id: typeB1?.id as string,
        expectedVersion: typeB1?.version as number,
        name: { zh: '乙类改名' },
      },
    )
    expect(renamed.name.zh).toBe('乙类改名')
  })
})

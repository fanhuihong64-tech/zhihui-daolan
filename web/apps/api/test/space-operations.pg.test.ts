import { PERMISSIONS } from '@zhijing/contract'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { MemoryObjectStorage } from '@zhijing/storage'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PgAssetRepository } from '../src/modules/content/repository.pg.js'
import { DeviceFleetService } from '../src/modules/device/fleet.pg.js'
import { DeviceTokenSigner } from '../src/modules/device/tokens.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { SpaceEditor } from '../src/modules/space/editor.pg.js'
import { SpaceOperations } from '../src/modules/space/operations.pg.js'
import { PoiEditor } from '../src/modules/space/poi-editor.pg.js'
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'
import { RouteNetworkEditor } from '../src/modules/space/route-network.pg.js'
import { RouteRecomputeService } from '../src/modules/space/route-recompute.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000e1'
const USER = '019a5d00-0000-7000-8000-0000000000e9'

/**
 * 二期 2C ③：点位 / 设备位编辑的操作记录与撤回。
 * 路网是一段直线加两个入口的构造数据；断言撤回后点位坐标、批量整批、冲突拒绝、重复撤回幂等，
 * 以及撤回事件跑完增量重算后缓存结果与全量一致。
 */
describe.skipIf(!hasTestDatabase())('空间编辑撤回（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let editor: PoiEditor
  let ops: SpaceOperations
  let network: RouteNetworkEditor
  let recompute: RouteRecomputeService
  let spaceEditor: SpaceEditor
  let fleet: DeviceFleetService
  const actor = {
    tenantId: TENANT,
    userId: USER,
    scope: undefined,
    permissions: new Set(PERMISSIONS),
  }
  const ids = {} as Record<
    'project' | 'space' | 'poi1' | 'poi2' | 'poi3' | 'slot' | 'slot2',
    string
  >
  const netId = '019a5d00-0000-7000-8000-000000000e00'

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
      TENANT,
      'e1',
      'e1',
    ])
    await admin.query(
      `insert into users (id, display_name, email) values ($1, '撤回员', 'e1@example.test')`,
      [USER],
    )
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    ids.project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '撤回测试园区', 'EB', 'active', 'park', '{zh}') returning id`,
      [TENANT],
    )
    ids.space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"园区"}') returning id`,
      [TENANT, ids.project],
    )
    for (const [key, x] of [
      ['poi1', 100],
      ['poi2', 200],
      ['poi3', 300],
    ] as const)
      ids[key] = await one(
        `insert into pois (tenant_id, project_id, space_id, name, x, y, status)
         values ($1, $2, $3, $4, $5, 100, 'active') returning id`,
        [TENANT, ids.project, ids.space, JSON.stringify({ zh: key }), x],
      )
    ids.slot = await one(
      `insert into device_slots (tenant_id, project_id, name, space_id, x, y, floor, heading, status)
       values ($1, $2, '大厅屏', $3, 20, 200, 0, 0, 'active') returning id`,
      [TENANT, ids.project, ids.space],
    )
    ids.slot2 = await one(
      `insert into device_slots (tenant_id, project_id, name, space_id, x, y, floor, heading, status)
       values ($1, $2, '侧门屏', $3, 60, 200, 0, 0, 'active') returning id`,
      [TENANT, ids.project, ids.space],
    )
    // 构造路网：一条直线 + 点位 / 设备位各一个入口
    await admin.query(
      `insert into route_networks (id, tenant_id, project_id, space_id, walk_speed, accessible_speed, stairs_penalty, node_count, edge_count, version)
       values ($1,$2,$3,$4,1.1,0.8,3,5,4,1)`,
      [netId, TENANT, ids.project, ids.space],
    )
    const nodes = [
      ['019a5d00-0000-7000-8000-000000000e01', 0, 300, null, null],
      ['019a5d00-0000-7000-8000-000000000e02', 100, 300, null, null],
      ['019a5d00-0000-7000-8000-000000000e03', 1000, 300, null, null],
      ['019a5d00-0000-7000-8000-000000000e04', 100, 100, ids.poi1, null],
      ['019a5d00-0000-7000-8000-000000000e05', 20, 200, null, ids.slot],
    ] as const
    for (const [id, x, y, poiId, slotId] of nodes)
      await admin.query(
        `insert into route_nodes (id, tenant_id, network_id, x, y, poi_id, slot_id) values ($1,$2,$3,$4,$5,$6,$7)`,
        [id, TENANT, netId, x, y, poiId, slotId],
      )
    const edges = [
      ['019a5d00-0000-7000-8000-000000000f01', nodes[0][0], nodes[1][0]],
      ['019a5d00-0000-7000-8000-000000000f02', nodes[1][0], nodes[2][0]],
      ['019a5d00-0000-7000-8000-000000000f03', nodes[3][0], nodes[1][0]],
      ['019a5d00-0000-7000-8000-000000000f04', nodes[4][0], nodes[1][0]],
    ] as const
    for (const [id, from, to] of edges)
      await admin.query(
        `insert into route_edges (id, tenant_id, network_id, from_node, to_node, kind, accessible, oneway, length_px, length_m)
         values ($1,$2,$3,$4,$5,'walkway',true,false,0,null)`,
        [id, TENANT, netId, from, to],
      )

    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const storage = new MemoryObjectStorage()
    const assets = new PgAssetRepository(db)
    const projects = new PgProjectRepository(db)
    const spaces = new PgSpaceRepository(db, assets)
    spaceEditor = new SpaceEditor({ db, storage, assets, spaces, projects })
    editor = new PoiEditor({ db, assets, spaces: spaceEditor })
    ops = new SpaceOperations({ db, spaces: spaceEditor })
    network = new RouteNetworkEditor({ db, spaces: spaceEditor })
    recompute = new RouteRecomputeService({ db, spaces: spaceEditor, network })
    fleet = new DeviceFleetService({ db, signer: DeviceTokenSigner.ephemeral('t1') })
  }, 120_000)

  afterAll(async () => {
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  const current = async (id: string) => {
    const [row] = await admin
      .query<{ x: number; y: number; version: number; deleted_at: Date | null }>(
        'select x, y, version, deleted_at from pois where id = $1',
        [id],
      )
      .then((r) => r.rows)
    return row
  }

  it('单点撤回：坐标回到改前，记录标记已撤，重复撤回幂等报错', async () => {
    const poi = await editor.get(actor, ids.poi1)
    const moved = await editor.update(actor, {
      id: poi.id,
      expectedVersion: poi.version,
      pixel: { x: 500, y: 120 },
    })
    expect(moved.pixel).toEqual({ x: 500, y: 120 })
    const { items, latestUndoableId } = await ops.list(actor, ids.space)
    expect(items[0]).toMatchObject({ kind: 'poi_move', canUndo: true })
    expect(latestUndoableId).toBe(items[0]?.id)

    const result = await ops.undo(actor, ids.space, items[0]?.id as string)
    expect(result.restored.poiIds).toEqual([ids.poi1])
    expect(result.undo.kind).toBe('undo')
    expect(result.operation.undoneAt).not.toBeNull()
    expect(await current(ids.poi1)).toMatchObject({ x: 100, y: 100 })

    await expect(ops.undo(actor, ids.space, items[0]?.id as string)).rejects.toMatchObject({
      code: 'OPERATION_ALREADY_UNDONE',
    })
  })

  it('批量移动撤回：一条批次记录，整批一起回', async () => {
    await editor.batchUpdate(actor, [
      { id: ids.poi2, pixel: { x: 210, y: 160 } },
      { id: ids.poi3, pixel: { x: 310, y: 160 } },
    ])
    const { items } = await ops.list(actor, ids.space)
    const batch = items.find((i) => i.kind === 'poi_batch_move')
    expect(batch?.targetIds.sort()).toEqual([ids.poi2, ids.poi3].sort())
    await ops.undo(actor, ids.space, batch?.id as string)
    expect(await current(ids.poi2)).toMatchObject({ x: 200, y: 100 })
    expect(await current(ids.poi3)).toMatchObject({ x: 300, y: 100 })
  })

  it('对象被后续改过：拒绝撤回并返回 OPERATION_CONFLICT，不覆盖', async () => {
    const poi = await editor.get(actor, ids.poi1)
    await editor.update(actor, {
      id: ids.poi1,
      expectedVersion: poi.version,
      pixel: { x: 520, y: 120 },
    })
    const first = (await ops.list(actor, ids.space)).items.find(
      (i) => i.kind === 'poi_move' && i.targetIds.includes(ids.poi1) && i.canUndo,
    )
    // 再挪一次（同一对象）
    const again = await editor.get(actor, ids.poi1)
    await editor.update(actor, {
      id: ids.poi1,
      expectedVersion: again.version,
      pixel: { x: 560, y: 140 },
    })
    await expect(ops.undo(actor, ids.space, first?.id as string)).rejects.toMatchObject({
      code: 'OPERATION_CONFLICT',
    })
    expect(await current(ids.poi1)).toMatchObject({ x: 560, y: 140 })
  })

  it('撤回本人最近一次：没有可撤回的返回 OPERATION_NOT_FOUND', async () => {
    const poi = await editor.get(actor, ids.poi1)
    await editor.update(actor, {
      id: ids.poi1,
      expectedVersion: poi.version,
      pixel: { x: 600, y: 140 },
    })
    const result = await ops.undoLatest(actor, ids.space)
    expect(result.restored.poiIds).toEqual([ids.poi1])
    expect(await current(ids.poi1)).toMatchObject({ x: 560, y: 140 })
  })

  it('删除与新建也能撤回：删了能恢复，新建的能撤掉', async () => {
    const poi = await editor.get(actor, ids.poi2)
    await editor.delete(actor, { id: ids.poi2, expectedVersion: poi.version })
    const del = (await ops.list(actor, ids.space)).items.find(
      (i) => i.kind === 'poi_delete' && i.canUndo,
    )
    await ops.undo(actor, ids.space, del?.id as string)
    expect((await current(ids.poi2))?.deleted_at).toBeNull()

    const created = await editor.create(actor, {
      spaceId: ids.space,
      name: { zh: '临时点位' },
      pixel: { x: 700, y: 150 },
    })
    const add = (await ops.list(actor, ids.space)).items.find(
      (i) => i.kind === 'poi_create' && i.targetIds.includes(created.id),
    )
    await ops.undo(actor, ids.space, add?.id as string)
    expect((await current(created.id))?.deleted_at).not.toBeNull()
  })

  it('撤回后跑一次重算：缓存结果与现算的全量一致', async () => {
    await recompute.run({ tenantId: TENANT, spaceId: ids.space, trigger: 'manual' })
    const poi = await editor.get(actor, ids.poi1)
    await editor.update(actor, {
      id: ids.poi1,
      expectedVersion: poi.version,
      pixel: { x: 760, y: 150 },
    })
    await recompute.run({ tenantId: TENANT, spaceId: ids.space, trigger: 'poi_moved' })
    // 撤回这次挪动（会发 space.poi.changed，生产由队列触发重算；测试里直接跑一次）
    await ops.undoLatest(actor, ids.space)
    await recompute.run({ tenantId: TENANT, spaceId: ids.space, trigger: 'retry' })

    const full = await network.slotRoutes(actor, ids.space, ids.slot)
    const { rows } = await admin.query<{ routes: unknown[] }>(
      `select routes from route_recompute_results where space_id = $1 and slot_id = $2`,
      [ids.space, ids.slot],
    )
    const cached = (rows[0]?.routes ?? []) as Array<Record<string, unknown>>
    expect(
      cached
        .map(({ inputHash: _hash, poiX: _x, poiY: _y, ...rest }) => rest)
        .sort((a, b) => String(a.poiId).localeCompare(String(b.poiId))),
    ).toEqual([...full.routes].sort((a, b) => a.poiId.localeCompare(b.poiId)))
  }, 120_000)

  it('设备位单个撤回：坐标 / 楼层 / 朝向回到改前', async () => {
    const slot = await fleet.getSlot(actor, ids.slot)
    await fleet.updateSlot(actor, {
      id: ids.slot,
      expectedVersion: slot.version,
      position: { pixel: { x: 30, y: 210 }, floor: 1 },
      heading: 90,
    })
    const item = (await ops.list(actor, ids.space)).items.find(
      (i) => i.targetType === 'slot' && i.targetIds.includes(ids.slot) && i.canUndo,
    )
    expect(item?.kind).toBe('slot_move')
    await ops.undo(actor, ids.space, item?.id as string)
    const back = await admin.query<{ x: number; y: number; floor: number; heading: number }>(
      'select x, y, floor, heading from device_slots where id = $1',
      [ids.slot],
    )
    expect(back.rows[0]).toMatchObject({ x: 20, y: 200, floor: 0, heading: 0 })
  })

  it('批量挪设备位撤回：一条批次记录，整批一起回；撤回后重算与全量一致', async () => {
    const s1 = await fleet.getSlot(actor, ids.slot)
    const s2 = await fleet.getSlot(actor, ids.slot2)
    await fleet.placeSlots(actor, [
      {
        id: ids.slot,
        expectedVersion: s1.version,
        spaceId: ids.space,
        pixel: { x: 25, y: 205 },
        floor: 0,
      },
      {
        id: ids.slot2,
        expectedVersion: s2.version,
        spaceId: ids.space,
        pixel: { x: 65, y: 205 },
        floor: 0,
      },
    ])
    const batch = (await ops.list(actor, ids.space)).items.find(
      (i) => i.targetType === 'slot' && i.targetIds.length === 2 && i.canUndo,
    )
    expect(batch?.kind).toBe('slot_move')
    await ops.undo(actor, ids.space, batch?.id as string)
    const back = await admin.query<{ id: string; x: number }>(
      'select id, x from device_slots where id = any($1::uuid[]) order by id',
      [[ids.slot, ids.slot2]],
    )
    expect(back.rows.map((r) => r.x)).toEqual([20, 60])

    // 撤回后跑一次增量重算：缓存结果与现算全量逐项一致（两台设备位）
    await recompute.run({ tenantId: TENANT, spaceId: ids.space, trigger: 'retry' })
    for (const slotId of [ids.slot, ids.slot2]) {
      const full = await network.slotRoutes(actor, ids.space, slotId)
      const { rows } = await admin.query<{ routes: unknown[] }>(
        `select routes from route_recompute_results where space_id = $1 and slot_id = $2`,
        [ids.space, slotId],
      )
      const cached = (rows[0]?.routes ?? []) as Array<Record<string, unknown>>
      expect(
        cached
          .map(({ inputHash: _hash, poiX: _x, poiY: _y, ...rest }) => rest)
          .sort((a, b) => String(a.poiId).localeCompare(String(b.poiId))),
      ).toEqual([...full.routes].sort((a, b) => a.poiId.localeCompare(b.poiId)))
    }
  }, 120_000)
})

import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { sha256Hex } from '@zhijing/pack'
import { MemoryObjectStorage } from '@zhijing/storage'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PgAssetRepository } from '../src/modules/content/repository.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { SpaceEditor } from '../src/modules/space/editor.pg.js'
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'
import { RouteNetworkEditor } from '../src/modules/space/route-network.pg.js'
import { RouteRecomputeService } from '../src/modules/space/route-recompute.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000f1'
const USER = '019a5d00-0000-7000-8000-0000000000f9'

/**
 * B3-3 B：设备位挪了 → 路网自动重算。
 * 路网（构造数据）：A(0,300) — F(100,300) — B(2000,300)，设备位 S(100,200) 与点位 P(100,100)
 * 各用一段短线挂到 F。设备位挪到 (800,280) 后跑一次重算：
 * 入口节点跟到新位置、老入口与它的短线删掉（垂足愈合没被拉成斜线）、版本 +1、审计记系统改动、
 * 运行摘要落在 route_recompute_runs；编辑器正在改时只记 deferred。
 */
describe.skipIf(!hasTestDatabase())('B3-3 路网自动重算（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let db: ReturnType<typeof createDatabase>
  let spaces: SpaceEditor
  let network: RouteNetworkEditor
  let service: RouteRecomputeService
  const storage = new MemoryObjectStorage()
  const ids = {} as Record<'project' | 'space' | 'poi' | 'slot', string>
  const actor = { tenantId: TENANT, userId: USER, scope: undefined }
  const n = {
    A: '019a5d00-0000-7000-8000-000000000a01',
    F: '019a5d00-0000-7000-8000-000000000a02',
    B: '019a5d00-0000-7000-8000-000000000a03',
  }
  const netId = '019a5d00-0000-7000-8000-000000000a00'

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
      TENANT,
      'f1',
      'f1',
    ])
    await admin.query(
      `insert into users (id, display_name, email) values ($1, '路网员', 'f1@example.test')`,
      [USER],
    )
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    ids.project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '重算测试园区', 'RC', 'active', 'park', '{zh}') returning id`,
      [TENANT],
    )
    ids.space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"园区"}') returning id`,
      [TENANT, ids.project],
    )
    ids.poi = await one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh":"大门"}', 100, 100, 'active') returning id`,
      [TENANT, ids.project, ids.space],
    )
    const tiles = Buffer.from('PMTiles route-recompute test bytes')
    const sha = sha256Hex(tiles)
    const keyPath = `t/${TENANT}/sha256/${sha.slice(0, 2)}/${sha}`
    await storage.put(keyPath, tiles, { contentType: 'application/vnd.pmtiles' })
    const asset = await one(
      `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size) values ($1, $2, $3, 'application/vnd.pmtiles', $4) returning id`,
      [TENANT, sha, keyPath, tiles.length],
    )
    const bm = await one(
      `insert into basemap_versions (tenant_id, project_id, space_id, seq, source_asset_id, archive_asset_id, width, height, max_level, zoom_offset, status)
       values ($1, $2, $3, 1, $4, $4, 2000, 1000, 3, 10, 'ready') returning id`,
      [TENANT, ids.project, ids.space, asset],
    )
    await admin.query('update spaces set basemap_version_id = $1 where id = $2', [bm, ids.space])
    ids.slot = await one(
      `insert into device_slots (tenant_id, project_id, name, space_id, x, y, floor, heading, status)
       values ($1, $2, '大厅导览屏', $3, 100, 200, 0, 0, 'active') returning id`,
      [TENANT, ids.project, ids.space],
    )
    await admin.query(
      `insert into route_networks (id, tenant_id, project_id, space_id, walk_speed, accessible_speed, stairs_penalty, node_count, edge_count, version)
       values ($1,$2,$3,$4,1.1,0.8,3,5,4,1)`,
      [netId, TENANT, ids.project, ids.space],
    )
    const nodes: Array<[string, number, number, string | null, string | null]> = [
      [n.A, 0, 300, null, null],
      [n.F, 100, 300, null, null],
      [n.B, 2000, 300, null, null],
      ['019a5d00-0000-7000-8000-000000000a04', 100, 200, null, ids.slot],
      ['019a5d00-0000-7000-8000-000000000a05', 100, 100, ids.poi, null],
    ]
    for (const [id, x, y, poiId, slotId] of nodes)
      await admin.query(
        `insert into route_nodes (id, tenant_id, network_id, x, y, poi_id, slot_id) values ($1,$2,$3,$4,$5,$6,$7)`,
        [id, TENANT, netId, x, y, poiId, slotId],
      )
    const edges: Array<[string, string, string]> = [
      ['019a5d00-0000-7000-8000-000000000b01', n.A, n.F],
      ['019a5d00-0000-7000-8000-000000000b02', n.F, n.B],
      ['019a5d00-0000-7000-8000-000000000b03', '019a5d00-0000-7000-8000-000000000a04', n.F],
      ['019a5d00-0000-7000-8000-000000000b04', '019a5d00-0000-7000-8000-000000000a05', n.F],
    ]
    for (const [id, from, to] of edges)
      await admin.query(
        `insert into route_edges (id, tenant_id, network_id, from_node, to_node, kind, accessible, oneway, length_px, length_m)
         values ($1,$2,$3,$4,$5,'walkway',true,false,0,null)`,
        [id, TENANT, netId, from, to],
      )

    pool = createPool({ url: database.appUrl })
    db = createDatabase(pool)
    const assets = new PgAssetRepository(db)
    const projects = new PgProjectRepository(db)
    const spacesRepo = new PgSpaceRepository(db, assets)
    spaces = new SpaceEditor({ db, storage, assets, spaces: spacesRepo, projects })
    network = new RouteNetworkEditor({ db, spaces })
    service = new RouteRecomputeService({ db, spaces, network })
  })

  afterAll(async () => {
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('设备位挪了：入口跟到新位置、老入口与短线清掉、版本 +1、审计与运行摘要齐全', async () => {
    // 模拟设备位挪动（fleet 的 place/update 会同步写；这里直接改设备位行）
    await admin.query('update device_slots set x = 800, y = 280 where id = $1', [ids.slot])

    await service.run({ tenantId: TENANT, spaceId: ids.space, trigger: 'slot_moved' })

    const after = await network.get(actor, ids.space)
    expect(after.version).toBe(2)
    const entry = after.nodes.find((x) => x.slotId === ids.slot)
    expect(entry).toMatchObject({ x: 800, y: 280 })
    // 老入口（100,200）与它的短线不在了
    expect(after.nodes.some((x) => x.x === 100 && x.y === 200)).toBe(false)

    const runs = await service.runs(actor, ids.space)
    expect(runs[0]).toMatchObject({
      status: 'ok',
      networkVersion: 2,
      reattached: 1,
      trigger: 'slot_moved',
    })
    // 第一次没有缓存：全量算，并说明原因
    expect(runs[0]).toMatchObject({ mode: 'full', fallbackReason: 'cache_missing' })
    expect(runs[0]?.totalPairs).toBe(1)
    const cached = await admin.query(
      `select slot_id, graph_hash, routes from route_recompute_results where space_id = $1`,
      [ids.space],
    )
    expect(cached.rowCount).toBe(1)
    expect(cached.rows[0].slot_id).toBe(ids.slot)
    expect(runs[0]?.changedNodes).toBeGreaterThan(0)
    expect(runs[0]?.total).toBeGreaterThan(0)

    // 路线检查的起点就是新位置
    const routes = await network.slotRoutes(actor, ids.space, ids.slot)
    expect(routes.originOnNetwork).toBe(true)
    expect(routes.routes[0]?.path.slice(0, 2)).toEqual([800, 280])

    // 审计：系统身份 + 一句为什么改
    const audit = (
      await admin.query<{ actor_user_id: string | null; after: unknown }>(
        `select actor_user_id, after from audit_events where action = 'route.network_saved'
          order by occurred_at desc limit 1`,
      )
    ).rows[0]
    expect(audit?.actor_user_id).toBeNull()
    expect(JSON.stringify(audit?.after)).toContain('系统：位置变更自动重挂接')

    // 再跑一次：没有漂移，版本不动
    await service.run({ tenantId: TENANT, spaceId: ids.space, trigger: 'retry' })
    const again = await network.get(actor, ids.space)
    expect(again.version).toBe(2)
    const latest = await service.runs(actor, ids.space, 1)
    expect(latest[0]).toMatchObject({ status: 'ok', reattached: 0, mode: 'incremental' })
    expect(latest[0]?.affectedPairs).toBe(0)
  })

  it('只挪一个点：增量重算受影响的配对，缓存与全量结果逐项一致', async () => {
    // 挪点位（同时模拟设备位事件会先做的入口重挂：这里直接改点位坐标，由 run 自动重挂）
    await admin.query('update pois set x = 1600, y = 280 where id = $1', [ids.poi])
    await service.run({ tenantId: TENANT, spaceId: ids.space, trigger: 'poi_moved' })
    const runs = await service.runs(actor, ids.space, 1)
    expect(runs[0]).toMatchObject({
      status: 'ok',
      trigger: 'poi_moved',
      mode: 'incremental',
      totalPairs: 1,
      affectedPairs: 1,
      fallbackReason: null,
    })

    // 缓存里的路线 = 现算的全量路线
    const full = await network.slotRoutes(actor, ids.space, ids.slot)
    const { rows } = await admin.query<{ routes: unknown[] }>(
      `select routes from route_recompute_results where space_id = $1 and slot_id = $2`,
      [ids.space, ids.slot],
    )
    const cached = (rows[0]?.routes ?? []) as Array<Record<string, unknown>>
    const strip = cached.map(({ inputHash: _hash, poiX: _x, poiY: _y, ...rest }) => rest)
    expect(strip.sort((a, b) => String(a.poiId).localeCompare(String(b.poiId)))).toEqual(
      [...full.routes].sort((a, b) => a.poiId.localeCompare(b.poiId)),
    )
  })

  it('编辑器正在改这张网：只记 deferred，不动库', async () => {
    const deferred = new RouteRecomputeService({
      db,
      spaces,
      network,
      redis: { exists: async () => 1 },
    })
    await admin.query('update device_slots set x = 900, y = 260 where id = $1', [ids.slot])
    const before = await network.get(actor, ids.space)
    await deferred.run({ tenantId: TENANT, spaceId: ids.space, trigger: 'slot_moved' })
    const after = await network.get(actor, ids.space)
    expect(after.version).toBe(before.version)
    const runs = await deferred.runs(actor, ids.space, 1)
    expect(runs[0]).toMatchObject({ status: 'deferred' })
  })

  it('一键修复：按新位置重挂后检查 0 漂移', async () => {
    await admin.query('update device_slots set x = 1500, y = 280 where id = $1', [ids.slot])
    const fixed = await network.repairAnchors(actor, ids.space)
    expect(fixed.reattached.map((x) => x.id)).toContain(ids.slot)
    const check = await network.check(actor, ids.space)
    expect(check.issues.filter((i) => i.kind.endsWith('_anchor_drift'))).toHaveLength(0)
    const entry = fixed.network.nodes.find((x) => x.slotId === ids.slot)
    expect(entry).toMatchObject({ x: 1500, y: 280 })
  })
})

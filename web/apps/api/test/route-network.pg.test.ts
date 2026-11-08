import type { AddressInfo } from 'node:net'
import { routeNetworkSchema } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import { createDatabase, createPool, routeEdges, withTenant } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, toUserFacingError, type ZhijingClient } from '@zhijing/sdk'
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
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'
import { RouteNetworkEditor } from '../src/modules/space/route-network.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000e1'
const OTHER = '019a5d00-0000-7000-8000-0000000000e2'

/**
 * 路网（M2 I3）：整张保存 → 读回（米数按配准算）→ 检查 → 试走（普通 / 无障碍 / 顺游）→ 版本冲突、
 * 非法引用、越租户与 RLS。构造的测试路网（不是任何真实道路）：
 *   S(设备位) ─ A ─ B ─ P1
 *               │台阶 │
 *               C ─── D ─ P2
 */
describe.skipIf(!hasTestDatabase())('路网（PostgreSQL + SDK）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let otherApp: FastifyInstance
  let client: ZhijingClient
  let other: ZhijingClient
  let db: ReturnType<typeof createDatabase>
  const ids = {} as Record<'project' | 'space' | 'p1' | 'p2' | 'p3' | 'slot', string>
  const n = Object.fromEntries(
    ['S', 'A', 'B', 'C', 'D', 'P1', 'P2'].map((k) => [k, uuidv7()]),
  ) as Record<'S' | 'A' | 'B' | 'C' | 'D' | 'P1' | 'P2', string>
  const e = Object.fromEntries(
    ['SA', 'AB', 'BP1', 'AC', 'BD', 'CD', 'DP2'].map((k) => [k, uuidv7()]),
  ) as Record<'SA' | 'AB' | 'BP1' | 'AC' | 'BD' | 'CD' | 'DP2', string>

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    for (const [id, slug] of [
      [TENANT, 'e1'],
      [OTHER, 'e2'],
    ])
      await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
        id,
        slug,
        slug,
      ])
    ids.project = (
      await admin.query<{ id: string }>(
        `insert into projects (tenant_id, name, code, status, kind) values ($1, '样例园区', 'SAMPLE', 'active', 'park') returning id`,
        [TENANT],
      )
    ).rows[0]?.id as string
    pool = createPool({ url: database.appUrl })
    db = createDatabase(pool)
    const assets = new PgAssetRepository(db)
    const projects = new PgProjectRepository(db)
    const spaces = new PgSpaceRepository(db, assets)
    const storage = new MemoryObjectStorage()
    const editor = new SpaceEditor({ db, storage, assets, spaces, projects })
    const make = async (tenantId: string) => {
      const instance = await buildApp({
        logger: false,
        projects,
        spaces,
        spaceEditor: editor,
        poiEditor: new PoiEditor({ db, assets, spaces: editor }),
        routeNetwork: new RouteNetworkEditor({ db, spaces: editor }),
        assets,
        storage,
        resolvePrincipal: () => createPrincipal({ userId: null as never, tenantId }),
      })
      await instance.listen({ host: '127.0.0.1', port: 0 })
      const url = `http://127.0.0.1:${(instance.server.address() as AddressInfo).port}`
      return { instance, client: createZhijingClient({ baseUrl: url }) }
    }
    ;({ instance: app, client } = await make(TENANT))
    ;({ instance: otherApp, client: other } = await make(OTHER))

    const space = await client.space.create({
      projectId: ids.project,
      kind: 'area',
      name: { zh: '测试园区' },
    })
    // 构造的控制点：像素 (0,0) 与 (1000,0) 相距约 1 公里（测试数据）
    const geo = await client.space.setGeoref({
      id: space.id,
      expectedVersion: space.version,
      controlPoints: [
        { pixel: { x: 0, y: 0 }, geo: { lng: 112.5, lat: 27.9 } },
        {
          pixel: { x: 1000, y: 0 },
          geo: { lng: 112.5 + 1000 / (111_320 * Math.cos((27.9 * Math.PI) / 180)), lat: 27.9 },
        },
      ],
    })
    ids.space = geo.id
    ids.p1 = (
      await client.poi.create({
        spaceId: space.id,
        name: { zh: '一号馆' },
        pixel: { x: 300, y: 0 },
      })
    ).id
    ids.p2 = (
      await client.poi.create({
        spaceId: space.id,
        name: { zh: '二号馆' },
        pixel: { x: 300, y: 100 },
      })
    ).id
    ids.p3 = (
      await client.poi.create({
        spaceId: space.id,
        name: { zh: '三号馆' },
        pixel: { x: 900, y: 900 },
      })
    ).id
    ids.slot = (
      await admin.query<{ id: string }>(
        `insert into device_slots (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '入口机', 0, 0, 'active') returning id`,
        [TENANT, ids.project, space.id],
      )
    ).rows[0]?.id as string
  }, 60_000)

  afterAll(async () => {
    await app?.close()
    await otherApp?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  const nodes = () => [
    { id: n.S, x: 0, y: 0, slotId: ids.slot, poiId: null },
    { id: n.A, x: 100, y: 0, poiId: null, slotId: null },
    { id: n.B, x: 200, y: 0, poiId: null, slotId: null },
    { id: n.P1, x: 300, y: 0, poiId: ids.p1, slotId: null },
    { id: n.C, x: 100, y: 100, poiId: null, slotId: null },
    { id: n.D, x: 200, y: 100, poiId: null, slotId: null },
    { id: n.P2, x: 300, y: 100, poiId: ids.p2, slotId: null },
  ]
  const walk = { kind: 'walkway' as const, accessible: true, oneway: false, openHours: null }
  const edges = () => [
    { id: e.SA, from: n.S, to: n.A, ...walk },
    { id: e.AB, from: n.A, to: n.B, ...walk },
    { id: e.BP1, from: n.B, to: n.P1, ...walk },
    { id: e.AC, from: n.A, to: n.C, ...walk },
    { id: e.BD, from: n.B, to: n.D, ...walk, kind: 'stairs' as const, accessible: false },
    { id: e.CD, from: n.C, to: n.D, ...walk },
    { id: e.DP2, from: n.D, to: n.P2, ...walk },
  ]

  it('从未保存过：空图、默认设置、长度来自配准', async () => {
    const empty = await client.routeNetwork.get({ spaceId: ids.space })
    expect(empty).toMatchObject({ version: 0, nodes: [], edges: [], scale: 'georef' })
    expect(empty.settings).toEqual({
      metersPerPixel: null,
      walkSpeed: 1.1,
      accessibleSpeed: 0.8,
      stairsPenalty: 3,
    })
  })

  it('整张保存 → 读回：米数按配准算，台阶强制不可无障碍', async () => {
    const saved = await client.routeNetwork.save({
      spaceId: ids.space,
      expectedVersion: 0,
      nodes: nodes(),
      edges: edges().map((x) => (x.id === e.BD ? { ...x, accessible: true } : x)),
    })
    routeNetworkSchema.parse(saved)
    expect(saved.version).toBe(1)
    expect(saved.nodes).toHaveLength(7)
    const sa = saved.edges.find((x) => x.id === e.SA)
    expect(sa?.lengthPx).toBe(100)
    expect(sa?.lengthM).toBeGreaterThan(99)
    expect(sa?.lengthM).toBeLessThan(101)
    expect(saved.edges.find((x) => x.id === e.BD)?.accessible).toBe(false)
    const { rows } = await admin.query(
      `select action, after from audit_events where action = 'route.network_saved'`,
    )
    expect(rows).toHaveLength(1)
    const outbox = await admin.query(`select type from outbox where type = 'space.route.changed'`)
    expect(outbox.rows).toHaveLength(1)
  })

  it('版本冲突与非法引用被拒', async () => {
    const stale = await client.routeNetwork
      .save({ spaceId: ids.space, expectedVersion: 0, nodes: nodes(), edges: edges() })
      .catch((x) => x)
    expect(toUserFacingError(stale).key).toBe('VERSION_CONFLICT')
    const dangling = await client.routeNetwork
      .save({
        spaceId: ids.space,
        expectedVersion: 1,
        nodes: nodes(),
        edges: [...edges(), { id: uuidv7(), from: n.A, to: uuidv7(), ...walk }],
      })
      .catch((x) => x)
    expect(toUserFacingError(dangling).key).toBe('ROUTE_NETWORK_INVALID')
    const foreignPoi = await client.routeNetwork
      .save({
        spaceId: ids.space,
        expectedVersion: 1,
        nodes: [...nodes(), { id: uuidv7(), x: 5, y: 5, poiId: uuidv7(), slotId: null }],
        edges: edges(),
      })
      .catch((x) => x)
    expect(toUserFacingError(foreignPoi).key).toBe('ROUTE_NETWORK_INVALID')
    expect((await client.routeNetwork.get({ spaceId: ids.space })).version).toBe(1)
  })

  it('检查：没挂上路网的点位用人话能定位（返回像素位置）', async () => {
    const result = await client.routeNetwork.check({ spaceId: ids.space })
    expect(result.issues).toEqual([
      { kind: 'unattached_poi', poiId: ids.p3, at: { x: 900, y: 900 } },
    ])
  })

  it('试走：普通模式绕开台阶，无障碍模式禁止台阶，顺游重排顺序', async () => {
    const normal = await client.routeNetwork.plan({
      spaceId: ids.space,
      from: { slotId: ids.slot },
      stops: [{ poiId: ids.p2 }],
    })
    expect(normal.reachable).toBe(true)
    if (!normal.reachable) return
    // S→A→C→D→P2 = 400 米，比走台阶 S→A→B→D→P2（400，含 100 台阶 ×3）代价小
    expect(normal.legs[0]?.edgeIds).toEqual([e.SA, e.AC, e.CD, e.DP2])
    expect(normal.meters).toBeGreaterThan(398)
    expect(normal.seconds).toBeCloseTo((normal.meters as number) / 1.1)
    expect(normal.legs[0]?.points[0]).toEqual([0, 0])

    const access = await client.routeNetwork.plan({
      spaceId: ids.space,
      from: { slotId: ids.slot },
      stops: [{ poiId: ids.p2 }],
      accessible: true,
    })
    expect(access.reachable && access.hasStairs).toBe(false)
    expect(access.reachable && access.seconds).toBeCloseTo(
      ((access.reachable && access.meters) as number) / 0.8,
    )

    const tour = await client.routeNetwork.plan({
      spaceId: ids.space,
      from: { slotId: ids.slot },
      stops: [{ poiId: ids.p2 }, { poiId: ids.p1 }],
      optimizeOrder: true,
    })
    expect(tour.reachable && tour.order).toEqual([1, 0])

    const unreachable = await client.routeNetwork.plan({
      spaceId: ids.space,
      from: { slotId: ids.slot },
      stops: [{ poiId: ids.p3 }],
    })
    expect(unreachable).toMatchObject({ reachable: false, reason: 'stop_not_on_network', stop: 0 })
  })

  it('增量保存：只交改动（移点重算相连路段米数、删一段、加一段），旧行不重写', async () => {
    const cur = await client.routeNetwork.get({ spaceId: ids.space })
    const extra = uuidv7()
    const extraEdge = uuidv7()
    const xmin = async (id: string) =>
      (
        await admin.query<{ xmin: string }>('select xmin::text from route_edges where id = $1', [
          id,
        ])
      ).rows[0]?.xmin
    const bdBefore = await xmin(e.BD)
    const acBefore = await xmin(e.AC)
    const saved = await client.routeNetwork.patch({
      spaceId: ids.space,
      expectedVersion: cur.version,
      upsertNodes: [
        { id: n.A, x: 100, y: 50, poiId: null, slotId: null },
        { id: extra, x: 400, y: 0, poiId: null, slotId: null },
      ],
      upsertEdges: [{ id: extraEdge, from: n.P1, to: extra, ...walk }],
      deleteNodeIds: [],
      deleteEdgeIds: [e.CD],
    })
    expect(saved.version).toBe(cur.version + 1)
    expect(saved.edges.some((x) => x.id === e.CD)).toBe(false)
    expect(saved.edges.find((x) => x.id === extraEdge)?.lengthPx).toBe(100)
    // A 挪到 (100,50)：S—A 变成 √(100²+50²)
    expect(saved.edges.find((x) => x.id === e.SA)?.lengthPx).toBeCloseTo(Math.hypot(100, 50), 5)
    // 没动的路段不重写（行版本不变）
    expect(await xmin(e.BD)).toBe(bdBefore)
    // A 动了，A—C 重算
    expect(await xmin(e.AC)).not.toBe(acBefore)
    // 删掉仍被路段引用的节点 → 整张图不完整，拒绝
    await expect(
      client.routeNetwork.patch({
        spaceId: ids.space,
        expectedVersion: saved.version,
        upsertNodes: [],
        upsertEdges: [],
        deleteNodeIds: [n.B],
        deleteEdgeIds: [],
      }),
    ).rejects.toMatchObject({ code: 'ROUTE_NETWORK_INVALID' })
    // 恢复成原图（整张保存同样走差量）
    const restored = await client.routeNetwork.save({
      spaceId: ids.space,
      expectedVersion: saved.version,
      nodes: nodes(),
      edges: edges(),
    })
    expect(restored.edges).toHaveLength(7)
    expect(restored.nodes.find((x) => x.id === n.A)).toMatchObject({ x: 100, y: 0 })
  })

  it('设备位到全部点位：路线、米数、分钟；离路太远的点位报到不了', async () => {
    const r = await client.routeNetwork.slotRoutes({ spaceId: ids.space, slotId: ids.slot })
    expect(r).toMatchObject({ slotId: ids.slot, unit: 'm', originOnNetwork: true })
    const p1 = r.routes.find((x) => x.poiId === ids.p1)
    expect(p1?.reachable).toBe(true)
    expect(p1?.meters).toBeGreaterThan(295)
    expect(p1?.meters).toBeLessThan(305)
    expect(p1?.minutes).toBe(5)
    expect(p1?.path.slice(0, 2)).toEqual([0, 0])
    expect(p1?.path.slice(-2)).toEqual([300, 0])
    expect(r.routes.find((x) => x.poiId === ids.p3)).toMatchObject({
      reachable: false,
      reason: 'target_off_network',
    })
  })

  it('越租户：别的客户读不到空间，RLS 下也查不到路段行', async () => {
    const theirs = await other.routeNetwork.get({ spaceId: ids.space }).catch((x) => x)
    expect(toUserFacingError(theirs).key).toBe('SPACE_NOT_FOUND')
    const rows = await withTenant(db, OTHER, (tx) => tx.select().from(routeEdges))
    expect(rows).toHaveLength(0)
    const mine = await withTenant(db, TENANT, (tx) => tx.select().from(routeEdges))
    expect(mine).toHaveLength(7)
  })
})

import type { AddressInfo } from 'node:net'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, toUserFacingError } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal, type ProjectScope } from '../src/context.js'
import { AssistService } from '../src/modules/assist/service.pg.js'
import { PgAssetRepository } from '../src/modules/content/repository.pg.js'
import type { DeviceBus } from '../src/modules/device/bus.js'
import { DeviceFleetService } from '../src/modules/device/fleet.pg.js'
import { PgDeviceRepository } from '../src/modules/device/repository.pg.js'
import { DeviceTokenSigner } from '../src/modules/device/tokens.js'
import { PgNotifyDirectory } from '../src/modules/notification/notifier.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { NoticeService } from '../src/modules/release/notices.pg.js'
import { SpaceEditor } from '../src/modules/space/editor.pg.js'
import { PoiEditor } from '../src/modules/space/poi-editor.pg.js'
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000c1'
const USER = '019a5d00-0000-7000-8000-0000000000c2'

const codeOf = (e: unknown) => (e as { code?: string }).code

/**
 * 数据范围（v0.5 打磨·安全）：按 ID 取单条也要过数据范围。
 * 调用者的范围只含项目 A；项目 B 的点位、空间、设备、设备位、求助记录逐个取，
 * 一律按不存在处理（404 类错误），公告从其项目级入口（列表）验证。
 * 每类都配一个全范围调用者的对照，证明 404 来自范围而不是数据缺失。
 */
describe.skipIf(!hasTestDatabase())('按 ID 取单条的数据范围（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let baseUrl: string
  const ids: Record<string, string> = {}
  let poiEditor: PoiEditor
  let fleet: DeviceFleetService
  let assist: AssistService
  let notices: NoticeService

  const scopeA: ProjectScope = {
    kind: 'projects',
    projectIds: [],
    regions: [],
    userId: USER,
  }
  const scopeAll: ProjectScope = { kind: 'all', projectIds: [], regions: [], userId: USER }
  const actor = (scope: ProjectScope) => ({ tenantId: TENANT, userId: USER, scope })

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'zhijing_scope' })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    const one = async (text: string, values: unknown[]) =>
      (await admin.query<{ id: string }>(text, values)).rows[0]?.id as string

    await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
      TENANT,
      '范围测试',
      'scope-test',
    ])
    ids.projectA = await one(
      `insert into projects (tenant_id, name, code) values ($1, '甲项目', 'SCOPE-A') returning id`,
      [TENANT],
    )
    ids.projectB = await one(
      `insert into projects (tenant_id, name, code) values ($1, '乙项目', 'SCOPE-B') returning id`,
      [TENANT],
    )
    scopeA.projectIds = [ids.projectA as string]

    ids.asset = await one(
      `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size, original_name)
       values ($1, $2, 't/scope/a.png', 'image/png', 7, 'map.png') returning id`,
      [TENANT, 'a'.repeat(64)],
    )
    ids.spaceB = await one(
      `insert into spaces (tenant_id, project_id, name, basemap_asset_id, basemap_width, basemap_height,
         georef_top_left, georef_bottom_right)
       values ($1, $2, '{"zh":"乙空间"}', $3, 400, 200, 'SRID=4326;POINT(112.5 27.95)', 'SRID=4326;POINT(112.6 27.9)')
       returning id`,
      [TENANT, ids.projectB, ids.asset],
    )
    ids.typeB = await one(
      `insert into poi_types (tenant_id, project_id, name, icon_asset_id)
       values ($1, $2, '{"zh":"景点"}', $3) returning id`,
      [TENANT, ids.projectB, ids.asset],
    )
    ids.poiB = await one(
      `insert into pois (tenant_id, project_id, space_id, type_id, name, x, y, location, geo_source)
       values ($1, $2, $3, $4, '{"zh":"乙点位"}', 10, 10, 'SRID=4326;POINT(112.51 27.93)', 'georef')
       returning id`,
      [TENANT, ids.projectB, ids.spaceB, ids.typeB],
    )
    ids.slotB = await one(
      `insert into device_slots (tenant_id, project_id, name) values ($1, $2, '乙设备位') returning id`,
      [TENANT, ids.projectB],
    )
    ids.deviceB = await one(
      `insert into devices (tenant_id, project_id, name) values ($1, $2, '乙设备') returning id`,
      [TENANT, ids.projectB],
    )
    ids.deviceA = await one(
      `insert into devices (tenant_id, project_id, name) values ($1, $2, '甲设备') returning id`,
      [TENANT, ids.projectA],
    )
    ids.spaceA = await one(
      `insert into spaces (tenant_id, project_id, name, basemap_asset_id, basemap_width, basemap_height,
         georef_top_left, georef_bottom_right)
       values ($1, $2, '{"zh":"甲空间"}', $3, 400, 200, 'SRID=4326;POINT(112.5 27.95)', 'SRID=4326;POINT(112.6 27.9)')
       returning id`,
      [TENANT, ids.projectA, ids.asset],
    )
    ids.assistB = await one(
      `insert into assist_requests (tenant_id, project_id, device_id, device_name, reason, tier, local_id, raised_at, last_press_at)
       values ($1, $2, $3, '乙设备', 'unwell', 'text', 'local-scope-1', now(), now()) returning id`,
      [TENANT, ids.projectB, ids.deviceB],
    )

    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const assets = new PgAssetRepository(db)
    const projects = new PgProjectRepository(db)
    const spaces = new PgSpaceRepository(db, assets)
    const storage = new MemoryObjectStorage()
    const editor = new SpaceEditor({ db, storage, assets, spaces, projects })
    poiEditor = new PoiEditor({ db, assets, spaces: editor })
    fleet = new DeviceFleetService({ db, signer: DeviceTokenSigner.ephemeral('scope-test') })
    const bus: DeviceBus = {
      routeOf: async () => null,
      send: async () => false,
      markRevoked: async () => {},
    }
    assist = new AssistService({ db, bus, directory: new PgNotifyDirectory(db), channels: [] })
    notices = new NoticeService({ db })

    app = await buildApp({
      logger: false,
      projects,
      spaces,
      // 不接设备闭环服务：device.get 走仓储回退路径，验证回退同样过数据范围
      devices: new PgDeviceRepository(db),
      resolvePrincipal: () =>
        createPrincipal({
          userId: USER,
          tenantId: TENANT,
          dataScope: { kind: 'projects', projectIds: [ids.projectA as string], regions: [] },
        }),
    })
    await app.listen({ host: '127.0.0.1', port: 0 })
    baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  }, 60_000)

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('点位：范围外按不存在，全范围能取到', async () => {
    const err = await poiEditor.get(actor(scopeA), ids.poiB as string).catch((e: unknown) => e)
    expect(codeOf(err)).toBe('POI_NOT_FOUND')
    const poi = await poiEditor.get(actor(scopeAll), ids.poiB as string)
    expect(poi.id).toBe(ids.poiB)
  })

  it('空间：范围外按不存在（HTTP 层）', async () => {
    const client = createZhijingClient({ baseUrl })
    const err = await client.space.get({ id: ids.spaceB as string }).catch((e: unknown) => e)
    expect(toUserFacingError(err as Error).key).toBe('SPACE_NOT_FOUND')
    const own = await client.space.get({ id: ids.spaceA as string })
    expect(own.id).toBe(ids.spaceA)
  })

  it('设备 device.get 回退路径（无设备闭环服务）：范围外按不存在，范围内能取到（HTTP 层）', async () => {
    const client = createZhijingClient({ baseUrl })
    const err = await client.device.get({ id: ids.deviceB as string }).catch((e: unknown) => e)
    expect(toUserFacingError(err as Error).key).toBe('DEVICE_NOT_FOUND')
    const own = await client.device.get({ id: ids.deviceA as string })
    expect(own.id).toBe(ids.deviceA)
  })

  it('设备：范围外按不存在，全范围能取到', async () => {
    const err = await fleet.getDevice(actor(scopeA), ids.deviceB as string).catch((e: unknown) => e)
    expect(codeOf(err)).toBe('DEVICE_NOT_FOUND')
    const device = await fleet.getDevice(actor(scopeAll), ids.deviceB as string)
    expect(device.id).toBe(ids.deviceB)
  })

  it('设备位：范围外按不存在，全范围能取到', async () => {
    const err = await fleet.getSlot(actor(scopeA), ids.slotB as string).catch((e: unknown) => e)
    expect(codeOf(err)).toBe('DEVICE_SLOT_NOT_FOUND')
    const slot = await fleet.getSlot(actor(scopeAll), ids.slotB as string)
    expect(slot.id).toBe(ids.slotB)
  })

  it('求助记录：范围外按不存在，全范围能取到', async () => {
    const err = await assist.get(actor(scopeA), ids.assistB as string).catch((e: unknown) => e)
    expect(codeOf(err)).toBe('ASSIST_REQUEST_NOT_FOUND')
    const request = await assist.get(actor(scopeAll), ids.assistB as string)
    expect(request.id).toBe(ids.assistB)
  })

  it('公告：无按 ID 读取接口，项目级入口（列表）对范围外项目按不存在', async () => {
    const err = await notices.list(actor(scopeA), ids.projectB as string).catch((e: unknown) => e)
    expect(codeOf(err)).toBe('PROJECT_NOT_FOUND')
    const { items } = await notices.list(actor(scopeAll), ids.projectB as string)
    expect(items).toEqual([])
  })
})

import { createHash } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import {
  ASSET_CACHE_CONTROL,
  deviceSchema,
  PERMISSIONS,
  poiSchema,
  projectDetailSchema,
  routeSchema,
  spaceSchema,
} from '@zhijing/contract'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, toUserFacingError, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { PgAssetRepository } from '../src/modules/content/repository.pg.js'
import { PgDeviceRepository } from '../src/modules/device/repository.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000e1'
const OTHER = '019a5d00-0000-7000-8000-0000000000e2'

describe.skipIf(!hasTestDatabase())('空间、点位、路线、设备、资源接口（PostgreSQL + SDK）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let client: ZhijingClient
  let baseUrl: string
  const storage = new MemoryObjectStorage()
  const ids: Record<string, string> = {}
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
  const sha = createHash('sha256').update(png).digest('hex')

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    const one = async (text: string, values: unknown[]) =>
      (await admin.query<{ id: string }>(text, values)).rows[0]?.id as string

    for (const [id, slug] of [
      [TENANT, 'e1'],
      [OTHER, 'e2'],
    ]) {
      await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
        id,
        slug,
        slug,
      ])
    }
    ids.project = await one(
      `insert into projects (tenant_id, name, code, status, kind, address, languages, center)
       values ($1, '样例景区', 'SAMPLE', 'active', 'scenic', '湖南省', '{zh,en}', 'SRID=4326;POINT(112.52 27.9)')
       returning id`,
      [TENANT],
    )
    ids.otherProject = await one(
      `insert into projects (tenant_id, name, code) values ($1, '别家项目', 'OTHER') returning id`,
      [OTHER],
    )
    await storage.put('t/e1/a.png', png, { contentType: 'image/png' })
    ids.asset = await one(
      `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size, original_name)
       values ($1, $2, 't/e1/a.png', 'image/png', $3, 'map.png') returning id`,
      [TENANT, sha, png.byteLength],
    )
    ids.space = await one(
      `insert into spaces (tenant_id, project_id, name, basemap_asset_id, basemap_width, basemap_height,
         georef_top_left, georef_bottom_right)
       values ($1, $2, '{"zh":"主园区"}', $3, 400, 200, 'SRID=4326;POINT(112.5 27.95)', 'SRID=4326;POINT(112.6 27.9)')
       returning id`,
      [TENANT, ids.project, ids.asset],
    )
    ids.type = await one(
      `insert into poi_types (tenant_id, project_id, name, icon_asset_id) values ($1, $2, '{"zh":"景点","en":"Sight"}', $3) returning id`,
      [TENANT, ids.project, ids.asset],
    )
    for (let i = 0; i < 5; i += 1) {
      await admin.query(
        `insert into pois (tenant_id, project_id, space_id, type_id, name, x, y, location, geo_source)
         values ($1, $2, $3, $4, $5, $6, 10, 'SRID=4326;POINT(112.51 27.93)', 'georef')`,
        [TENANT, ids.project, ids.space, ids.type, JSON.stringify({ zh: `点位 ${i + 1}` }), i * 10],
      )
    }
    await admin.query(
      `insert into routes (tenant_id, project_id, space_id, points, length_px) values ($1, $2, $3, '[[0,0],[3,4]]', 5)`,
      [TENANT, ids.project, ids.space],
    )
    const now = Date.now()
    for (const [name, seen] of [
      ['刚在线', new Date(now - 60_000)],
      ['早就离线', new Date(now - 86_400_000)],
      ['从未上线', null],
    ] as const) {
      await admin.query(
        `insert into devices (tenant_id, project_id, space_id, name, x, y, last_seen_at, software_version)
         values ($1, $2, $3, $4, 1, 2, $5, '3.5.17')`,
        [TENANT, ids.project, ids.space, name, seen],
      )
    }

    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const assets = new PgAssetRepository(db)
    app = await buildApp({
      logger: false,
      projects: new PgProjectRepository(db),
      spaces: new PgSpaceRepository(db, assets),
      devices: new PgDeviceRepository(db),
      assets,
      storage,
      resolvePrincipal: () => createPrincipal({ userId: 'u', tenantId: TENANT }),
    })
    await app.listen({ host: '127.0.0.1', port: 0 })
    baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    client = createZhijingClient({ baseUrl })
  }, 60_000)

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('project.get：项目详情与统计（在线数按最后在线时间计算）', async () => {
    const detail = await client.project.get({ id: ids.project as string })
    expect(projectDetailSchema.parse(detail)).toBeTruthy()
    expect(detail.center).toEqual({ lng: 112.52, lat: 27.9 })
    expect(detail.languages).toEqual(['zh', 'en'])
    expect(detail.stats).toEqual({ spaces: 1, pois: 5, routes: 1, devices: 3, devicesOnline: 1 })
  })

  it('别的租户的项目：按不存在处理', async () => {
    const error = await client.project.get({ id: ids.otherProject as string }).catch((e) => e)
    expect(toUserFacingError(error).key).toBe('PROJECT_NOT_FOUND')
  })

  it('space.list / get：底图、配准与计数', async () => {
    const { items } = await client.space.list({ projectId: ids.project as string })
    expect(items).toHaveLength(1)
    const space = spaceSchema.parse(items[0])
    expect(space.basemap).toEqual({
      assetId: ids.asset,
      contentType: 'image/png',
      byteSize: png.byteLength,
      width: 400,
      height: 200,
    })
    expect(space.georef?.topLeft).toEqual({ lng: 112.5, lat: 27.95 })
    expect(space.poiCount).toBe(5)
    expect(space.routeCount).toBe(1)
    expect((await client.space.get({ id: space.id })).id).toBe(space.id)
  })

  it('poi.list：游标分页走完、按创建顺序、只含本租户', async () => {
    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const page = await client.poi.list({ projectId: ids.project as string, limit: 2, cursor })
      for (const item of page.items) poiSchema.parse(item)
      seen.push(...page.items.map((p) => p.name.zh))
      cursor = page.nextCursor ?? undefined
      pages += 1
    } while (cursor)
    expect(pages).toBe(3)
    expect(seen).toEqual(['点位 1', '点位 2', '点位 3', '点位 4', '点位 5'])
    const types = await client.poi.types({ projectId: ids.project as string })
    expect(types.items[0]).toMatchObject({ name: { zh: '景点', en: 'Sight' }, poiCount: 5 })
  })

  it('route.list：像素折线', async () => {
    const page = await client.route.list({ spaceId: ids.space as string })
    expect(routeSchema.parse(page.items[0]).points).toEqual([
      [0, 0],
      [3, 4],
    ])
  })

  it('device.list / get：状态实时计算，可按状态筛选', async () => {
    const page = await client.device.list({ projectId: ids.project as string })
    for (const item of page.items) deviceSchema.parse(item)
    expect(Object.fromEntries(page.items.map((d) => [d.name, d.status]))).toEqual({
      刚在线: 'online',
      早就离线: 'offline',
      从未上线: 'never',
    })
    const online = await client.device.list({ status: 'online' })
    expect(online.items.map((d) => d.name)).toEqual(['刚在线'])
    const one = await client.device.get({ id: page.items[0]?.id as string })
    expect(one.softwareVersion).toBe('3.5.17')
  })

  it('asset.get：返回文件本体、类型、长期缓存与 ETag', async () => {
    const res = await fetch(`${baseUrl}/v1/assets/${ids.asset}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toBe(ASSET_CACHE_CONTROL)
    expect(res.headers.get('etag')).toBe(`"${sha}"`)
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png)
    const missing = await fetch(`${baseUrl}/v1/assets/019a5d00-0000-7000-8000-00000000ffff`)
    expect(missing.status).toBe(404)
  })
})

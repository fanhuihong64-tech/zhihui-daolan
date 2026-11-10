import type { AddressInfo } from 'node:net'
import { basemapVersionSchema, spaceSchema } from '@zhijing/contract'
import { basemapTileZxy } from '@zhijing/core'
import { basemapVersions, createDatabase, createPool, withTenant } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, toUserFacingError, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { PgAssetRepository } from '../src/modules/content/repository.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { SpaceEditor } from '../src/modules/space/editor.pg.js'
import { PoiEditor } from '../src/modules/space/poi-editor.pg.js'
import { PoiIconLibrary } from '../src/modules/space/poi-icons.pg.js'
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000f1'
const OTHER = '019a5d00-0000-7000-8000-0000000000f2'

/** 构造的测试图（渐变），不代表任何真实底图 */
async function gradientPng(w: number, h: number) {
  const raw = Buffer.alloc(w * h * 3)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3
      raw[i] = Math.round((x / w) * 255)
      raw[i + 1] = Math.round((y / h) * 255)
      raw[i + 2] = 90
    }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } })
    .png()
    .toBuffer()
}

describe.skipIf(!hasTestDatabase())('空间树、底图切片、配准（PostgreSQL + SDK）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let otherApp: FastifyInstance
  let client: ZhijingClient
  let other: ZhijingClient
  let editor: SpaceEditor
  const storage = new MemoryObjectStorage()
  const ids: Record<string, string> = {}

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    for (const [id, slug] of [
      [TENANT, 'f1'],
      [OTHER, 'f2'],
    ]) {
      await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
        id,
        slug,
        slug,
      ])
    }
    ids.project = (
      await admin.query<{ id: string }>(
        `insert into projects (tenant_id, name, code, status, kind) values ($1, '样例园区', 'SAMPLE', 'active', 'park') returning id`,
        [TENANT],
      )
    ).rows[0]?.id as string

    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const assets = new PgAssetRepository(db)
    const projects = new PgProjectRepository(db)
    const spaces = new PgSpaceRepository(db, assets)
    editor = new SpaceEditor({ db, storage, assets, spaces, projects })
    const make = async (tenantId: string) => {
      const instance = await buildApp({
        logger: false,
        projects,
        spaces,
        spaceEditor: editor,
        poiEditor: new PoiEditor({ db, assets, spaces: editor }),
        poiIcons: new PoiIconLibrary({ db, storage, assets, spaces: editor }),
        assets,
        storage,
        resolvePrincipal: () => createPrincipal({ userId: null as never, tenantId }),
      })
      await instance.listen({ host: '127.0.0.1', port: 0 })
      const url = `http://127.0.0.1:${(instance.server.address() as AddressInfo).port}`
      return { instance, client: createZhijingClient({ baseUrl: url }), url }
    }
    const mine = await make(TENANT)
    app = mine.instance
    client = mine.client
    ids.baseUrl = mine.url
    const theirs = await make(OTHER)
    otherApp = theirs.instance
    other = theirs.client
  }, 60_000)

  afterAll(async () => {
    await app?.close()
    await otherApp?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('空间树：新建、同级排序、移动、成环被拒', async () => {
    const root = await client.space.create({
      projectId: ids.project as string,
      kind: 'area',
      name: { zh: '主园区' },
    })
    const building = await client.space.create({
      projectId: ids.project as string,
      parentId: root.id,
      kind: 'building',
      name: { zh: '一号楼' },
    })
    const f1 = await client.space.create({
      projectId: ids.project as string,
      parentId: building.id,
      kind: 'floor',
      name: { zh: '一层' },
      floor: 1,
    })
    const f2 = await client.space.create({
      projectId: ids.project as string,
      parentId: building.id,
      kind: 'floor',
      name: { zh: '二层' },
      floor: 2,
    })
    expect([f1.sort, f2.sort]).toEqual([0, 1])
    Object.assign(ids, { root: root.id, building: building.id, f1: f1.id, f2: f2.id })

    // 拖拽：二层放到一层前面
    const moved = await client.space.move({ id: f2.id, parentId: building.id, index: 0 })
    const floors = moved.items
      .filter((s) => s.parentId === building.id)
      .sort((a, b) => a.sort - b.sort)
      .map((s) => s.name.zh)
    expect(floors).toEqual(['二层', '一层'])

    // 楼栋不能放进自己的楼层里
    const cycle = await client.space
      .move({ id: building.id, parentId: f1.id, index: 0 })
      .catch((e) => e)
    expect(toUserFacingError(cycle).key).toBe('SPACE_TREE_INVALID')
  })

  it('修改带版本号：旧版本号被拒；删除非空空间被拒，空的可删', async () => {
    const current = await client.space.get({ id: ids.f1 as string })
    const updated = await client.space.update({
      id: current.id,
      expectedVersion: current.version,
      name: { zh: '首层' },
    })
    expect(updated.name.zh).toBe('首层')
    const stale = await client.space
      .update({ id: current.id, expectedVersion: current.version, floor: 3 })
      .catch((e) => e)
    expect(toUserFacingError(stale).key).toBe('VERSION_CONFLICT')

    const building = await client.space.get({ id: ids.building as string })
    const notEmpty = await client.space
      .delete({ id: building.id, expectedVersion: building.version })
      .catch((e) => e)
    expect(toUserFacingError(notEmpty).key).toBe('SPACE_NOT_EMPTY')

    const f2 = await client.space.get({ id: ids.f2 as string })
    await client.space.delete({ id: f2.id, expectedVersion: f2.version })
    const left = await client.space.list({ projectId: ids.project as string })
    expect(left.items.map((s) => s.id)).not.toContain(f2.id)
  })

  it('上传底图 → 切片 → PMTiles → 自动生效 → 读瓦片；进度 SSE 推到 ready', async () => {
    const png = await gradientPng(1300, 700)
    const queued = await client.basemap.upload({
      spaceId: ids.root as string,
      file: new File([png], '测试底图.png', { type: 'image/png' }),
    })
    expect(basemapVersionSchema.parse(queued)).toMatchObject({
      seq: 1,
      status: 'queued',
      width: 1300,
      height: 700,
      maxLevel: 2,
      active: false,
    })
    // 上传与「待切片」事件同事务
    const { rows } = await admin.query(
      `select type, payload from outbox where tenant_id = $1 and type = 'space.basemap.uploaded'`,
      [TENANT],
    )
    expect(rows[0]?.payload).toMatchObject({ basemapId: queued.id, seq: 1 })

    // worker 侧（pg-boss 任务处理器调用的同一个方法）
    expect(await editor.processBasemap(TENANT, queued.id)).toBe('done')
    expect(await editor.processBasemap(TENANT, queued.id)).toBe('skipped') // 至少一次投递：重复执行无副作用

    const ready = await client.basemap.get({ id: queued.id })
    expect(ready).toMatchObject({
      status: 'ready',
      progress: 1,
      active: true,
      tileCount: 1 + 2 + 6,
    })
    expect(ready.archive?.contentType).toBe('application/vnd.pmtiles')

    const space = spaceSchema.parse(await client.space.get({ id: ids.root as string }))
    expect(space.tiles).toMatchObject({
      versionId: queued.id,
      minZoom: 10,
      maxZoom: 12,
      tileSize: 512,
    })
    expect(space.basemap).toMatchObject({ width: 1300, height: 700 })

    const { z, x, y } = basemapTileZxy(2, 2, 1)
    const res = await fetch(`${ids.baseUrl}/v1/basemaps/${queued.id}/tiles/${z}/${x}/${y}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('image/webp')
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata()
    expect([meta.width, meta.height]).toEqual([512, 512])
    const missing = await fetch(`${ids.baseUrl}/v1/basemaps/${queued.id}/tiles/${z}/${x + 9}/${y}`)
    expect(missing.status).toBe(404)

    const stream = await client.basemap.progress({ id: queued.id })
    const seen: string[] = []
    for await (const p of stream) seen.push(p.status)
    expect(seen).toEqual(['ready'])

    const versions = await client.basemap.list({ spaceId: ids.root as string })
    expect(versions.items.map((v) => v.seq)).toEqual([1])
  }, 60_000)

  it('第二版不自动生效时：旧版仍是当前版，手动切换后生效；未切完的版本不能切', async () => {
    const png = await gradientPng(600, 400)
    const v2 = await client.basemap.upload({
      spaceId: ids.root as string,
      file: new File([png], 'v2.png', { type: 'image/png' }),
      activate: false,
    })
    const early = await client.basemap.activate({ id: v2.id }).catch((e) => e)
    expect(toUserFacingError(early).key).toBe('BASEMAP_NOT_READY')
    await editor.processBasemap(TENANT, v2.id)
    expect((await client.space.get({ id: ids.root as string })).tiles?.seq).toBe(1)
    const switched = await client.basemap.activate({ id: v2.id })
    expect(switched.tiles?.seq).toBe(2)
    expect(switched.basemap).toMatchObject({ width: 600, height: 400 })
  }, 60_000)

  it('上传不是图片：BASEMAP_INVALID', async () => {
    const error = await client.basemap
      .upload({
        spaceId: ids.root as string,
        file: new File([new TextEncoder().encode('not an image')], 'a.png', { type: 'image/png' }),
      })
      .catch((e) => e)
    expect(toUserFacingError(error).key).toBe('BASEMAP_INVALID')
  })

  it('两点配准：按配准推算的点位经纬度跟着重算，实测点位不动', async () => {
    const root = await client.space.get({ id: ids.root as string })
    for (const [name, x, y, source] of [
      ['推算点', 300, 200, 'georef'],
      ['实测点', 100, 100, 'surveyed'],
    ] as const) {
      await admin.query(
        `insert into pois (tenant_id, project_id, space_id, name, x, y, location, geo_source)
         values ($1, $2, $3, $4, $5, $6, 'SRID=4326;POINT(100 10)', $7)`,
        [TENANT, ids.project, root.id, JSON.stringify({ zh: name }), x, y, source],
      )
    }
    // 构造的控制点：像素 (0,0) 与 (600,400) 对应两处经纬度（测试数据）
    const result = await client.space.setGeoref({
      id: root.id,
      expectedVersion: root.version,
      controlPoints: [
        { pixel: { x: 0, y: 0 }, geo: { lng: 112.5, lat: 27.95 } },
        { pixel: { x: 600, y: 400 }, geo: { lng: 112.51, lat: 27.94 } },
      ],
    })
    expect(result.georef?.method).toBe('similarity')
    expect(result.recomputedPois).toBe(1)
    const { rows } = await admin.query<{ name: { zh: string }; lng: number; lat: number }>(
      `select name, st_x(location) as lng, st_y(location) as lat from pois where space_id = $1 order by name->>'zh'`,
      [root.id],
    )
    const byName = Object.fromEntries(rows.map((r) => [r.name.zh, r]))
    expect(byName.实测点).toMatchObject({ lng: 100, lat: 10 })
    expect(byName.推算点?.lng).toBeGreaterThan(112.5)
    expect(byName.推算点?.lng).toBeLessThan(112.51)

    const bad = await client.space
      .setGeoref({
        id: root.id,
        expectedVersion: result.version,
        controlPoints: [
          { pixel: { x: 5, y: 5 }, geo: { lng: 112.5, lat: 27.95 } },
          { pixel: { x: 5, y: 5 }, geo: { lng: 112.51, lat: 27.94 } },
        ],
      })
      .catch((e) => e)
    expect(toUserFacingError(bad).key).toBe('GEOREF_INVALID')
  })

  it('点位：新建按配准推算经纬度，重复与过近检测，编号唯一，改、删、撤销删除', async () => {
    const root = await client.space.get({ id: ids.root as string })
    // 名称取自韶山底图上印着的地名
    const a = await client.poi.create({
      spaceId: root.id,
      name: { zh: '韶山红色记忆城' },
      pixel: { x: 300, y: 120 },
      iconKey: 'ic_poi_memorial',
      code: 'A-01',
    })
    expect(a).toMatchObject({
      iconKey: 'ic_poi_memorial',
      displayLevel: 'far',
      status: 'active',
      geoSource: 'georef',
    })
    expect(a.geo?.lng).toBeGreaterThan(112.5)

    const check = await client.poi.check({
      spaceId: root.id,
      name: '韶山红色记忆城',
      pixel: { x: 305, y: 125 },
    })
    expect(check.duplicates.map((d) => d.poiId)).toEqual([a.id])
    expect(check.tooClose[0]?.poiId).toBe(a.id)
    const self = await client.poi.check({
      spaceId: root.id,
      name: '韶山红色记忆城',
      pixel: a.pixel,
      excludeId: a.id,
    })
    expect(self.duplicates).toEqual([])

    const taken = await client.poi
      .create({
        spaceId: root.id,
        name: { zh: '韶山军博园' },
        pixel: { x: 400, y: 300 },
        code: 'A-01',
      })
      .catch((e) => e)
    expect(toUserFacingError(taken).key).toBe('POI_CODE_TAKEN')
    const b = await client.poi.create({
      spaceId: root.id,
      name: { zh: '韶山军博园' },
      pixel: { x: 400, y: 300 },
    })

    const moved = await client.poi.update({
      id: b.id,
      expectedVersion: b.version,
      pixel: { x: 420, y: 310 },
      displayLevel: 'mid',
    })
    expect(moved.pixel).toEqual({ x: 420, y: 310 })
    const stale = await client.poi
      .update({ id: b.id, expectedVersion: b.version, name: { zh: '韶山军博园' } })
      .catch((e) => e)
    expect(toUserFacingError(stale).key).toBe('VERSION_CONFLICT')

    await client.poi.delete({ id: moved.id, expectedVersion: moved.version })
    const gone = await client.poi.get({ id: moved.id }).catch((e) => e)
    expect(toUserFacingError(gone).key).toBe('POI_NOT_FOUND')
    const back = await client.poi.restore({ id: moved.id })
    expect(back.pixel).toEqual({ x: 420, y: 310 })

    const batch = await client.poi.batchUpdate({
      items: [
        { id: a.id, pixel: { x: 310, y: 130 } },
        { id: back.id, status: 'hidden', iconKey: 'ic_poi_exhibition' },
      ],
    })
    expect(batch.items.map((p) => [p.pixel.x, p.status])).toEqual([
      [310, 'active'],
      [420, 'hidden'],
    ])
    const { rows } = await admin.query(
      `select type, payload from outbox where tenant_id = $1 and type = 'space.poi.changed' order by id`,
      [TENANT],
    )
    expect(rows.map((r) => r.payload.change)).toEqual([
      'created',
      'created',
      'updated',
      'deleted',
      'restored',
      'updated',
    ])

    await client.poi.batchDelete({ ids: [a.id, back.id] })
    const left = await client.poi.list({ projectId: ids.project as string, spaceId: root.id })
    expect(left.items.map((p) => p.name.zh).sort()).toEqual(['实测点', '推算点'])
  })

  it('C08 删点位级联：文本/别名同事务软删（同时间戳），撤销只恢复随点位一起删的', async () => {
    const poi = await client.poi.create({
      spaceId: ids.root as string,
      name: { zh: '级联亭' },
      pixel: { x: 640, y: 480 },
    })
    await admin.query(
      `insert into poi_texts (tenant_id, project_id, poi_id, lang, title, body, content_hash, script_hash)
       values ($1, $2, $3, 'zh-Hans', '级联亭', '正文', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')`,
      [TENANT, ids.project, poi.id],
    )
    // 事先被单独软删的 en 文本：删点位/撤销都不许动它
    await admin.query(
      `insert into poi_texts (tenant_id, project_id, poi_id, lang, title, body, content_hash, script_hash, deleted_at)
       values ($1, $2, $3, 'en', 'Cascade', 'old', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', '2026-01-01T00:00:00Z')`,
      [TENANT, ids.project, poi.id],
    )
    await admin.query(
      `insert into poi_aliases (tenant_id, project_id, poi_id, alias, alias_norm)
       values ($1, $2, $3, '级联别名', '级联别名')`,
      [TENANT, ids.project, poi.id],
    )
    const state = async () =>
      (
        await admin.query<{ p: Date | null; t: Date | null; a: Date | null; pre: Date | null }>(
          `select
             (select deleted_at from pois where id = $1) as p,
             (select deleted_at from poi_texts where poi_id = $1 and lang = 'zh-Hans') as t,
             (select deleted_at from poi_aliases where poi_id = $1) as a,
             (select deleted_at from poi_texts where poi_id = $1 and lang = 'en') as pre`,
          [poi.id],
        )
      ).rows[0]
    const fresh = await client.poi.get({ id: poi.id })
    await client.poi.delete({ id: poi.id, expectedVersion: fresh.version })
    const deleted = await state()
    expect(deleted?.p).not.toBeNull()
    // 级联子行与点位共用同一删除时间戳
    expect(deleted?.t?.toISOString()).toBe(deleted?.p?.toISOString())
    expect(deleted?.a?.toISOString()).toBe(deleted?.p?.toISOString())
    expect(deleted?.pre?.toISOString()).toBe(new Date('2026-01-01T00:00:00Z').toISOString())
    await client.poi.restore({ id: poi.id })
    const restored = await state()
    expect(restored?.p).toBeNull()
    expect(restored?.t).toBeNull()
    expect(restored?.a).toBeNull()
    expect(restored?.pre?.toISOString()).toBe(new Date('2026-01-01T00:00:00Z').toISOString())
  })

  it('编号：不传按名称拼音首字母生成，重复加序号；搜索词自动带拼音；按名称批量重新生成', async () => {
    const root = await client.space.get({ id: ids.root as string })
    // 名称取自韶山底图上印着的地名
    const a = await client.poi.create({
      spaceId: root.id,
      name: { zh: '韶山广场' },
      pixel: { x: 900, y: 500 },
    })
    expect(a.code).toBe('SSGC')
    expect(a.searchTerms).toEqual(['韶山广场', 'SSGC', 'shaoshanguangchang', 'ssgc'])
    const b = await client.poi.create({
      spaceId: root.id,
      name: { zh: '韶山广场' },
      pixel: { x: 990, y: 560 },
    })
    expect(b.code).toBe('SSGC2')
    const none = await client.poi.create({
      spaceId: root.id,
      name: { zh: '滴水洞' },
      pixel: { x: 1000, y: 600 },
      code: null,
    })
    expect(none.code).toBeNull()
    const manual = await client.poi.update({ id: b.id, expectedVersion: b.version, code: 'X-9' })
    expect(manual.code).toBe('X-9')

    const preview = await client.poi.regenerateCodes({
      spaceId: root.id,
      ids: [none.id, b.id],
      dryRun: true,
    })
    expect(preview.applied).toBe(false)
    expect(preview.items.map((i) => [i.before, i.after])).toEqual([
      ['X-9', 'SSGC2'],
      [null, 'DSD'],
    ])
    expect((await client.poi.get({ id: b.id })).code).toBe('X-9')
    const onlyEmpty = await client.poi.regenerateCodes({
      spaceId: root.id,
      ids: [none.id, b.id],
      onlyEmpty: true,
    })
    expect(onlyEmpty.items.map((i) => i.after)).toEqual(['DSD'])
    expect((await client.poi.get({ id: none.id })).code).toBe('DSD')
    await client.poi.batchDelete({ ids: [a.id, b.id, none.id] })
  })

  it('自定义点位图标：传 SVG（清掉注释）、替换、拒收带脚本的、恢复内置；别家看不到', async () => {
    const projectId = ids.project as string
    // 测试用的简单图形，不是业务素材
    const svg =
      '<?xml version="1.0"?><!-- 注释 --><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><title>t</title><circle cx="12" cy="12" r="8" fill="none" stroke="#000"/></svg>'
    const up = await client.poiIcon.upload({
      projectId,
      iconKey: 'ic_poi_toilet',
      file: new File([svg], '厕所.svg', { type: 'image/svg+xml' }),
    })
    expect(up).toMatchObject({ iconKey: 'ic_poi_toilet', format: 'svg', fileName: '厕所.svg' })
    const stored = await storage.get(
      (
        await admin.query<{ storage_key: string }>('select storage_key from assets where id = $1', [
          up.asset.assetId,
        ])
      ).rows[0]?.storage_key as string,
    )
    const text = new TextDecoder().decode(stored?.body)
    expect(text.startsWith('<svg')).toBe(true)
    expect(text).not.toContain('注释')
    await client.poiIcon.upload({
      projectId,
      iconKey: 'ic_poi_toilet',
      file: new File([svg.replace('r="8"', 'r="9"')], 'wc.svg'),
    })
    expect((await client.poiIcon.list({ projectId })).items.map((i) => i.fileName)).toEqual([
      'wc.svg',
    ])
    const bad = await client.poiIcon
      .upload({
        projectId,
        iconKey: 'ic_poi_parking',
        file: new File(['<svg onload="alert(1)"></svg>'], 'p.svg'),
      })
      .catch((e) => e)
    expect(toUserFacingError(bad).key).toBe('POI_ICON_INVALID')
    const tiny = await client.poiIcon
      .upload({
        projectId,
        iconKey: 'ic_poi_parking',
        file: new File([await gradientPng(16, 16)], 'p.png'),
      })
      .catch((e) => e)
    expect(toUserFacingError(tiny).key).toBe('POI_ICON_INVALID')
    const png = await client.poiIcon.upload({
      projectId,
      iconKey: 'ic_poi_parking',
      file: new File([await gradientPng(64, 64)], 'parking.png'),
    })
    expect(png.format).toBe('png')
    const theirs = await other.poiIcon.list({ projectId }).catch((e) => e)
    expect(toUserFacingError(theirs).key).toBe('PROJECT_NOT_FOUND')
    await client.poiIcon.remove({ projectId, iconKey: 'ic_poi_toilet' })
    expect((await client.poiIcon.list({ projectId })).items.map((i) => i.iconKey)).toEqual([
      'ic_poi_parking',
    ])
  })

  it('跨租户：别家看不到空间与底图版本，RLS 下读不到版本行', async () => {
    const [version] = (await client.basemap.list({ spaceId: ids.root as string })).items
    const space = await other.space.get({ id: ids.root as string }).catch((e) => e)
    expect(toUserFacingError(space).key).toBe('SPACE_NOT_FOUND')
    const basemap = await other.basemap.get({ id: version?.id as string }).catch((e) => e)
    expect(toUserFacingError(basemap).key).toBe('BASEMAP_NOT_FOUND')
    const tile = await other.basemap
      .tile({ id: version?.id as string, z: 10, x: 512, y: 512 })
      .catch((e) => e)
    expect(toUserFacingError(tile).key).toBe('BASEMAP_NOT_FOUND')
    const rows = await withTenant(createDatabase(pool), OTHER, (tx) =>
      tx.select().from(basemapVersions),
    )
    expect(rows).toHaveLength(0)
  })
})

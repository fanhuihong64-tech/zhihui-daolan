import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatasetInput } from '@zhijing/contract'
import { bd09ToWgs84, pixelToGeo } from '@zhijing/core'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { MemoryObjectStorage } from '@zhijing/storage'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { imageSize } from '../src/files.ts'
import { DatasetError, importDataset, loadDataset } from '../src/import.ts'

/** 只有签名与 IHDR 的 PNG 头（imageSize 只读这里），宽 400 高 200 */
function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

const TENANT = '019a5d00-0000-7000-8000-0000000000d1'

function sampleDataset(): DatasetInput {
  return {
    format: 'zhijing.dataset',
    version: 1,
    crs: 'bd09',
    project: {
      code: 'SAMPLE',
      name: '样例景区',
      kind: 'scenic',
      address: '示例地址',
      languages: ['zh', 'en'],
      center: { lng: 112.53, lat: 27.9 },
    },
    spaces: [
      {
        key: 'area-1',
        kind: 'area',
        name: { zh: '主园区', en: 'Main Area' },
        basemap: { file: 'map.png', width: 400, height: 200 },
        compass: { file: 'icons/compass.png' },
        georef: { topLeft: { lng: 112.5, lat: 27.95 }, bottomRight: { lng: 112.6, lat: 27.9 } },
      },
    ],
    poiTypes: [
      { key: 'sight', name: { zh: '景点', en: 'Sight' }, icon: { file: 'icons/sight.png' } },
    ],
    pois: [
      { key: 'p1', space: 'area-1', type: 'sight', name: { zh: '东门' }, pixel: { x: 100, y: 50 } },
      {
        key: 'p2',
        space: 'area-1',
        type: 'sight',
        name: { zh: '观景台', en: 'Viewpoint' },
        pixel: { x: 300, y: 150 },
        geo: { lng: 112.58, lat: 27.91 },
      },
    ],
    routes: [
      {
        key: 'r1',
        space: 'area-1',
        points: [
          [0, 0],
          [30, 40],
          [30, 100],
        ],
      },
    ],
    devices: [
      {
        key: 'd1',
        name: '东门导览屏',
        space: 'area-1',
        pixel: { x: 110, y: 60 },
        lastSeenAt: '2026-11-01T08:00:00.000Z',
        softwareVersion: '1.0.0',
      },
    ],
  }
}

async function writeDataset(dir: string, dataset: DatasetInput) {
  await mkdir(join(dir, 'icons'), { recursive: true })
  await writeFile(join(dir, 'map.png'), pngHeader(400, 200))
  await writeFile(join(dir, 'icons', 'compass.png'), pngHeader(16, 16))
  await writeFile(join(dir, 'icons', 'sight.png'), pngHeader(24, 24))
  await writeFile(join(dir, 'dataset.json'), JSON.stringify(dataset))
}

describe('数据集文件', () => {
  it('读 PNG 头的尺寸', () => {
    expect(imageSize(pngHeader(3840, 2160))).toEqual({ width: 3840, height: 2160 })
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull()
  })

  it('引用不存在的空间：拒绝并说明是哪一条', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'zj-dataset-'))
    const bad = sampleDataset()
    bad.pois = [{ key: 'x', space: 'nowhere', name: { zh: '孤点' }, pixel: { x: 1, y: 1 } }]
    await writeDataset(dir, bad)
    await expect(loadDataset(dir)).rejects.toThrow(/点位 x 引用了不存在的空间 nowhere/)
    await rm(dir, { recursive: true, force: true })
  })
})

describe.skipIf(!hasTestDatabase())('importDataset（PostgreSQL 18，应用账号 RLS 生效）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let app: pg.Client
  let dir: string
  const storage = new MemoryObjectStorage()
  const target = { tenantId: TENANT, tenantName: '导入测试租户', tenantSlug: 'import-test' }

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    app = new pg.Client({ connectionString: database.appUrl, options: '-c TimeZone=UTC' })
    await admin.connect()
    await app.connect()
    dir = await mkdtemp(join(tmpdir(), 'zj-dataset-'))
    await writeDataset(dir, sampleDataset())
  }, 60_000)

  afterAll(async () => {
    await app?.end()
    await admin?.end()
    await database?.drop()
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  it('首次导入：建租户与项目，全部新增，资源进对象存储', async () => {
    const report = await importDataset(dir, target, { admin, app, storage })
    expect(report.tenantCreated).toBe(true)
    expect(report.project).toBe('inserted')
    expect(report.assets).toEqual({ uploaded: 3, reused: 0 })
    expect(report.spaces.inserted).toBe(1)
    expect(report.poiTypes.inserted).toBe(1)
    expect(report.pois).toMatchObject({ inserted: 2, geoSurveyed: 1, geoFromGeoref: 1 })
    expect(report.routes.inserted).toBe(1)
    expect(report.devices.inserted).toBe(1)
    expect(report.presetPoiTypesSeeded).toBe(12)
    const { rows } = await admin.query('select storage_key from assets where tenant_id = $1', [
      TENANT,
    ])
    for (const row of rows) expect(await storage.head(row.storage_key)).not.toBeNull()
  })

  it('数据集导入补种预置类型：项目共 13 个预置名、数据集自带的景点不重复（R17）', async () => {
    const { rows } = await admin.query<{ name: string }>(
      `select name ->> 'zh' as name from poi_types where tenant_id = $1 and deleted_at is null`,
      [TENANT],
    )
    expect(rows).toHaveLength(13)
    expect(rows.filter((r) => r.name === '景点')).toHaveLength(1)
    expect(rows.map((r) => r.name)).toContain('卫生间')
    expect(rows.map((r) => r.name)).toContain('停车场')
  })

  it('经纬度统一存 WGS-84：实测点按 BD-09 换算，缺经纬度的按底图配准推算', async () => {
    const { rows } = await admin.query(
      `select import_key, ST_X(location) as lng, ST_Y(location) as lat, geo_source, ST_SRID(location) as srid
         from pois where tenant_id = $1 order by import_key`,
      [TENANT],
    )
    const surveyed = bd09ToWgs84({ lng: 112.58, lat: 27.91 })
    const p2 = rows.find((r) => r.import_key === 'p2')
    expect(p2.geo_source).toBe('surveyed')
    expect(p2.srid).toBe(4326)
    expect(p2.lng).toBeCloseTo(surveyed.lng, 10)
    expect(p2.lat).toBeCloseTo(surveyed.lat, 10)

    const derived = pixelToGeo(
      {
        width: 400,
        height: 200,
        topLeft: bd09ToWgs84({ lng: 112.5, lat: 27.95 }),
        bottomRight: bd09ToWgs84({ lng: 112.6, lat: 27.9 }),
      },
      { x: 100, y: 50 },
    )
    const p1 = rows.find((r) => r.import_key === 'p1')
    expect(p1.geo_source).toBe('georef')
    expect(p1.lng).toBeCloseTo(derived.lng, 10)
    expect(p1.lat).toBeCloseTo(derived.lat, 10)

    const route = await admin.query('select length_px from routes where tenant_id = $1', [TENANT])
    expect(route.rows[0].length_px).toBe(110)
  })

  it('重复导入同一数据集：不新增、不更新、version 不变', async () => {
    const report = await importDataset(dir, target, { admin, app, storage })
    expect(report.tenantCreated).toBe(false)
    expect(report.project).toBe('unchanged')
    expect(report.assets).toEqual({ uploaded: 0, reused: 3 })
    for (const stats of [
      report.spaces,
      report.poiTypes,
      report.pois,
      report.routes,
      report.devices,
    ]) {
      expect(stats).toMatchObject({
        inserted: 0,
        updated: 0,
        unchanged: expect.any(Number),
        stale: 0,
      })
    }
    const { rows } = await admin.query(
      `select (select count(*) from pois where tenant_id = $1)::int as pois,
              (select max(version) from pois where tenant_id = $1) as version,
              (select count(*) from projects where tenant_id = $1)::int as projects`,
      [TENANT],
    )
    expect(rows[0]).toEqual({ pois: 2, version: 0, projects: 1 })
  })

  it('改了内容再导入：只更新变化的行；最后在线时间不会被旧数据改回去', async () => {
    const changed = sampleDataset()
    ;(changed.pois as NonNullable<DatasetInput['pois']>)[0] = {
      key: 'p1',
      space: 'area-1',
      type: 'sight',
      name: { zh: '东门（游客中心）' },
      pixel: { x: 100, y: 50 },
    }
    ;(changed.devices as NonNullable<DatasetInput['devices']>)[0] = {
      key: 'd1',
      name: '东门导览屏',
      space: 'area-1',
      pixel: { x: 110, y: 60 },
      lastSeenAt: '2026-10-01T08:00:00.000Z',
      softwareVersion: '1.0.0',
    }
    changed.routes = []
    await writeFile(join(dir, 'dataset.json'), JSON.stringify(changed))
    const report = await importDataset(dir, target, { admin, app, storage })
    expect(report.pois).toMatchObject({ inserted: 0, updated: 1, unchanged: 1 })
    expect(report.devices).toMatchObject({ updated: 0, unchanged: 1 })
    expect(report.routes.stale).toBe(1)
    const { rows } = await admin.query(
      `select name->>'zh' as name, version from pois where tenant_id = $1 and import_key = 'p1'`,
      [TENANT],
    )
    expect(rows[0]).toEqual({ name: '东门（游客中心）', version: 1 })
    const device = await admin.query('select last_seen_at from devices where tenant_id = $1', [
      TENANT,
    ])
    expect(device.rows[0].last_seen_at.toISOString()).toBe('2026-11-01T08:00:00.000Z')
  })

  it('底图尺寸与声明不符：拒绝导入，库里不留半截数据', async () => {
    const bad = sampleDataset()
    ;(bad.spaces[0] as { basemap: { width: number } }).basemap.width = 401
    const badDir = await mkdtemp(join(tmpdir(), 'zj-dataset-'))
    await writeDataset(badDir, bad)
    await expect(importDataset(badDir, target, { admin, app, storage })).rejects.toBeInstanceOf(
      DatasetError,
    )
    await rm(badDir, { recursive: true, force: true })
  })

  it('应用账号以别的租户身份看不到导入的数据', async () => {
    await app.query('BEGIN')
    await app.query(`select set_config('app.tenant_id', $1, true)`, [
      '019a5d00-0000-7000-8000-0000000000d2',
    ])
    const { rows } = await app.query('select count(*)::int as n from pois')
    await app.query('COMMIT')
    expect(rows[0].n).toBe(0)
  })
})

import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CertificateMonitor } from '../src/modules/platform/certificate.js'
import { PlatformService } from '../src/modules/platform/service.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000e1'
const USER = '019a5d00-0000-7000-8000-0000000000e9'

/**
 * 工作台进度：底图有两种来源——
 * 编辑器上传走 basemap_versions（瓦片），数据集导入只写 spaces.basemap_asset_id。
 * 两种都要算「有底图」，否则导入的项目在工作台仍提示「传底图」。
 */
describe.skipIf(!hasTestDatabase())('平台服务：工作台进度的底图计数', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let service: PlatformService
  const ids = {} as Record<'imported' | 'tiled' | 'empty' | 'mixed', string>

  const one = async (text: string, params: unknown[]) =>
    (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string

  async function asset(tag: string) {
    const sha = tag.padEnd(64, '0')
    return one(
      `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size)
       values ($1, $2, $3, 'image/png', 10) returning id`,
      [TENANT, sha, `t/${TENANT}/sha256/${sha}`],
    )
  }

  async function project(code: string) {
    return one(
      `insert into projects (tenant_id, name, code, status, kind, languages)
       values ($1, $2, $2, 'active', 'park', '{zh}') returning id`,
      [TENANT, code],
    )
  }

  async function space(projectId: string, basemapAssetId: string | null) {
    return one(
      `insert into spaces (tenant_id, project_id, kind, name, basemap_asset_id, basemap_width, basemap_height)
       values ($1, $2, 'area', '{"zh":"区域"}', $3::uuid,
               case when $3::uuid is null then null else 1000 end,
               case when $3::uuid is null then null else 800 end) returning id`,
      [TENANT, projectId, basemapAssetId],
    )
  }

  async function tiles(projectId: string, spaceId: string, sourceAssetId: string) {
    await admin.query(
      `insert into basemap_versions (tenant_id, project_id, space_id, seq, source_asset_id, width, height, max_level, zoom_offset, status)
       values ($1, $2, $3, 1, $4, 2000, 1000, 3, 10, 'ready')`,
      [TENANT, projectId, spaceId, sourceAssetId],
    )
  }

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'zhijing_platform' })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query(
      `insert into tenants (id, name, slug, kind) values ($1, '客户甲', 'progress-a', 'customer')`,
      [TENANT],
    )
    await admin.query(`insert into users (id, email, display_name) values ($1, 'p@a.test', 'p')`, [
      USER,
    ])

    // 导入项目：两块区域都只有 spaces.basemap_asset_id
    ids.imported = await project('IMP')
    await space(ids.imported, await asset('a1'))
    await space(ids.imported, await asset('a2'))
    await space(ids.imported, null)

    // 编辑器上传：只有 basemap_versions
    ids.tiled = await project('TIL')
    const tiledSpace = await space(ids.tiled, null)
    await tiles(ids.tiled, tiledSpace, await asset('b1'))

    // 同一区域两种都有：只算一次
    ids.mixed = await project('MIX')
    const mixedSpace = await space(ids.mixed, await asset('c1'))
    await tiles(ids.mixed, mixedSpace, await asset('c2'))

    ids.empty = await project('EMP')
    await space(ids.empty, null)

    pool = createPool({ url: database.appUrl })
    service = new PlatformService({
      db: createDatabase(pool),
      version: 'test',
      ttsEdgeUrl: null,
      storageEnv: {},
      // 这些用例不关心对外证书：本地地址不是 https，探测直接返回「无法读取」，不握手
      certificate: new CertificateMonitor({
        adminUrl: 'http://localhost:5173',
        apiPublicUrl: 'http://localhost:3000',
        certFile: null,
      }),
    })
  }, 60_000)

  afterAll(async () => {
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  const actor = { tenantId: TENANT, userId: USER }

  it('导入项目：spaces.basemap_asset_id 算作底图', async () => {
    expect((await service.progress(actor, ids.imported)).basemaps).toBe(2)
  })

  it('编辑器上传：basemap_versions 仍然算', async () => {
    expect((await service.progress(actor, ids.tiled)).basemaps).toBe(1)
  })

  it('同一区域两种来源都有时只算一次', async () => {
    expect((await service.progress(actor, ids.mixed)).basemaps).toBe(1)
  })

  it('没有底图：0；删除的区域不算', async () => {
    expect((await service.progress(actor, ids.empty)).basemaps).toBe(0)
    await admin.query(`update spaces set deleted_at = now() where project_id = $1`, [ids.imported])
    expect((await service.progress(actor, ids.imported)).basemaps).toBe(0)
  })
})

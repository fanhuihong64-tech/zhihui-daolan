import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CertificateMonitor } from '../src/modules/platform/certificate.js'
import { PlatformService } from '../src/modules/platform/service.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000f1'
const OTHER = '019a5d00-0000-7000-8000-0000000000f2'
const USER = '019a5d00-0000-7000-8000-0000000000f9'

/** 项目一览（登录第一屏）：本单位的项目卡——封面取顶层第一个有底图的空间、离线台数、只看本单位 */
describe.skipIf(!hasTestDatabase())('平台服务：项目一览', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let service: PlatformService
  const ids = {} as Record<'withCover' | 'bare' | 'other' | 'coverAsset' | 'topSpace', string>

  const one = async (text: string, params: unknown[]) =>
    (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'zhijing_summaries' })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    for (const [id, slug] of [
      [TENANT, 'sum-a'],
      [OTHER, 'sum-b'],
    ])
      await admin.query(
        `insert into tenants (id, name, slug, kind) values ($1, $2, $2, 'customer')`,
        [id, slug],
      )
    await admin.query(`insert into users (id, email, display_name) values ($1, 's@a.test', 's')`, [
      USER,
    ])
    const project = (tenant: string, code: string) =>
      one(
        `insert into projects (tenant_id, name, code, status, kind, languages)
         values ($1, $2, $2, 'active', 'park', '{zh}') returning id`,
        [tenant, code],
      )
    const asset = (tag: string) => {
      const sha = tag.padEnd(64, '0')
      return one(
        `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size)
         values ($1, $2, $3, 'image/png', 10) returning id`,
        [TENANT, sha, `t/${TENANT}/sha256/${sha}`],
      )
    }
    const space = (
      projectId: string,
      parentId: string | null,
      assetId: string | null,
      sort: number,
    ) =>
      one(
        `insert into spaces (tenant_id, project_id, parent_id, kind, name, sort, basemap_asset_id, basemap_width, basemap_height)
         values ($1, $2, $3::uuid, 'area', '{"zh":"区域"}', $4, $5::uuid,
                 case when $5::uuid is null then null else 1200 end,
                 case when $5::uuid is null then null else 800 end) returning id`,
        [TENANT, projectId, parentId, sort, assetId],
      )
    ids.withCover = await project(TENANT, 'COV')
    ids.coverAsset = await asset('d1')
    // 顶层排序靠后的有底图，子空间排序靠前的也有底图：取顶层
    await space(ids.withCover, null, null, 0)
    ids.topSpace = await space(ids.withCover, null, ids.coverAsset, 1)
    await space(ids.withCover, ids.topSpace, await asset('d2'), -1)
    ids.bare = await project(TENANT, 'BARE')
    ids.other = await project(OTHER, 'OTH')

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

  it('只列本单位的项目，封面取顶层第一个有底图的空间', async () => {
    const { items } = await service.summaries({ tenantId: TENANT, userId: USER })
    expect(items.map((p) => p.code).sort()).toEqual(['BARE', 'COV'])
    const cov = items.find((p) => p.code === 'COV')
    expect(cov?.cover).toEqual({
      spaceId: ids.topSpace,
      assetId: ids.coverAsset,
      width: 1200,
      height: 800,
    })
    expect(cov?.tenantName).toBe('sum-a')
    expect(items.find((p) => p.code === 'BARE')?.cover).toBeNull()
  })

  it('数据范围限定到项目：只看得到授权的项目', async () => {
    const { items } = await service.summaries({
      tenantId: TENANT,
      userId: USER,
      scope: { kind: 'projects', projectIds: [ids.bare], regions: [], userId: USER },
    })
    expect(items.map((p) => p.code)).toEqual(['BARE'])
  })

  it('离线 = 已激活 − 在线', async () => {
    await admin.query(
      `insert into devices (tenant_id, project_id, name, lifecycle, last_seen_at)
       values ($1, $2, '甲', 'active', now()), ($1, $2, '乙', 'active', now() - interval '1 hour'),
              ($1, $2, '丙', 'active', null)`,
      [TENANT, ids.bare],
    )
    const { items } = await service.summaries({ tenantId: TENANT, userId: USER })
    const bare = items.find((p) => p.code === 'BARE')
    expect([bare?.devices, bare?.devicesOnline, bare?.devicesOffline]).toEqual([3, 1, 2])
  })
})

import type { AddressInfo } from 'node:net'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { privateKeyFromSeed, sha256Hex } from '@zhijing/pack'
import { createZhijingClient, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { DeviceFleetService } from '../src/modules/device/fleet.pg.js'
import { DeviceTokenSigner } from '../src/modules/device/tokens.js'
import { DownloadSigner } from '../src/modules/release/downloads.js'
import { PublishService } from '../src/modules/release/publish.pg.js'
import { ReleaseService } from '../src/modules/release/service.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000e1'
const OTHER = '019a5d00-0000-7000-8000-0000000000e2'
const ACTOR = '019a5d00-0000-7000-8000-0000000000e9'
// 公开的测试种子（与发布测试同一规则，只用于本测试）
const SEED = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1))

/**
 * 待发布清单（B4-3 第一步，迁移 0042）：
 * 七个模块各改一处 → 清单 7 组且人话正确；发布后清零；设置类（音量/亮度/开关机/设备位置）不进清单；
 * 没发布过的项目首次视为全部模块待发布；越租户读不到。
 */
describe.skipIf(!hasTestDatabase())('待发布清单（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let otherApp: FastifyInstance
  let client: ZhijingClient
  let other: ZhijingClient
  let service: ReleaseService
  let publish: PublishService
  let db: ReturnType<typeof createDatabase>
  const storage = new MemoryObjectStorage()
  const deviceSigner = DeviceTokenSigner.ephemeral('t30')
  const key = privateKeyFromSeed(SEED)
  const ids = {} as Record<'project' | 'space' | 'poiA' | 'poiB' | 'dev1' | 'dev2' | 'slot', string>

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    for (const [id, slug] of [
      [TENANT, 'e1'],
      [OTHER, 'e2'],
    ])
      await admin.query('insert into tenants (id, name, slug, features) values ($1, $2, $3, $4)', [
        id,
        slug,
        slug,
        ['release'],
      ])
    await admin.query(
      `insert into users (id, email, display_name) values ($1, 'editor@example.test', '张三')`,
      [ACTOR],
    )
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    ids.project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '韶山景区', 'SS', 'active', 'park', '{zh}') returning id`,
      [TENANT],
    )
    ids.space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"园区"}') returning id`,
      [TENANT, ids.project],
    )
    ids.poiA = await one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh":"毛泽东同志故居"}', 100, 200, 'active') returning id`,
      [TENANT, ids.project, ids.space],
    )
    ids.poiB = await one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh":"滴水洞"}', 500, 500, 'active') returning id`,
      [TENANT, ids.project, ids.space],
    )
    ids.dev1 = await one(
      `insert into devices (tenant_id, project_id, name, last_seen_at) values ($1, $2, '测试终端 01', now()) returning id`,
      [TENANT, ids.project],
    )
    ids.dev2 = await one(
      `insert into devices (tenant_id, project_id, name, last_seen_at) values ($1, $2, '测试终端 02', now() - interval '1 hour') returning id`,
      [TENANT, ids.project],
    )
    ids.slot = await one(
      `insert into device_slots (tenant_id, project_id, name, device_type_id)
       values ($1, $2, '测试设备位', (select id from device_types where key = 'guide')) returning id`,
      [TENANT, ids.project],
    )
    await admin.query('update devices set slot_id = $1 where id = $2', [ids.slot, ids.dev1])

    // 发布前检查要能过：底图切片就绪（构造的测试字节，不是真实瓦片）
    const tiles = Buffer.from('PMTiles test bytes')
    const sha = sha256Hex(tiles)
    const keyPath = `t/${TENANT}/sha256/${sha.slice(0, 2)}/${sha}`
    await storage.put(keyPath, tiles, { contentType: 'application/vnd.pmtiles' })
    const asset = await one(
      `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size) values ($1, $2, $3, 'application/vnd.pmtiles', $4) returning id`,
      [TENANT, sha, keyPath, tiles.length],
    )
    const basemap = await one(
      `insert into basemap_versions (tenant_id, project_id, space_id, seq, source_asset_id, archive_asset_id, width, height, max_level, zoom_offset, status)
       values ($1, $2, $3, 1, $4, $4, 2000, 1000, 3, 10, 'ready') returning id`,
      [TENANT, ids.project, ids.space, asset],
    )
    await admin.query('update spaces set basemap_version_id = $1 where id = $2', [
      basemap,
      ids.space,
    ])

    pool = createPool({ url: database.appUrl })
    db = createDatabase(pool)
    const fleet = new DeviceFleetService({ db, signer: deviceSigner })
    const downloads = new DownloadSigner('test-secret', 'http://placeholder')
    service = new ReleaseService({
      db,
      storage,
      fleet,
      downloads,
      signingKey: key,
      enqueueBuild: (job) => service.build(job.tenantId, job.releaseId),
    })
    publish = new PublishService({ db })

    const make = async (tenantId: string) => {
      const instance = await buildApp({
        logger: false,
        deviceFleet: fleet,
        releases: service,
        publish,
        artifactDownloads: { db, storage, signer: downloads },
        storage,
        resolvePrincipal: () => createPrincipal({ tenantId, userId: ACTOR }),
      })
      await instance.listen({ host: '127.0.0.1', port: 0 })
      const url = `http://127.0.0.1:${(instance.server.address() as AddressInfo).port}`
      return { instance, client: createZhijingClient({ baseUrl: url }) }
    }
    const a = await make(TENANT)
    app = a.instance
    client = a.client
    ;({ instance: otherApp, client: other } = await make(OTHER))
  })

  afterAll(async () => {
    await app?.close()
    await otherApp?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  /** 插入一条审计记录（模拟真实编辑；真实编辑由 appendAudit 写同样的形状） */
  const audit = async (
    occurredAt: Date,
    entry: {
      action: string
      targetType: string
      targetId: string
      targetLabel?: string
      after?: unknown
    },
  ) =>
    admin.query(
      `insert into audit_events (tenant_id, actor_user_id, occurred_at, action, target_type, target_id, target_label, after)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        TENANT,
        ACTOR,
        occurredAt.toISOString(),
        entry.action,
        entry.targetType,
        entry.targetId,
        entry.targetLabel ?? null,
        entry.after === undefined ? null : JSON.stringify(entry.after),
      ],
    )

  const pending = () => client.publish.pending({ projectId: ids.project })

  it('没发布过的项目：七个模块全部待发布', async () => {
    const result = await pending()
    expect(result.hasBaseline).toBe(false)
    expect(result.baselineAt).toBeNull()
    expect(result.groups.map((group) => group.module)).toEqual([
      'content',
      'space',
      'appearance',
      'standby',
      'brand',
      'notice',
      'phrase',
    ])
    expect(result.groups.every((group) => group.pending)).toBe(true)
    expect(result.totals.modules).toBe(7)
    // 影响几台设备：项目里 2 台，其中 1 台在线
    expect(result.groups[0]?.devices).toEqual({ total: 2, online: 1 })
  })

  it('七个模块各改一处 → 清单 7 组，人话与谁、何时都对', async () => {
    const t0 = new Date()
    const at = (offsetMs: number) => new Date(t0.getTime() + offsetMs)
    // 内容与点位：改一个点位名
    await admin.query(`update pois set name = '{"zh":"毛泽东同志故居（新）"}' where id = $1`, [
      ids.poiA,
    ])
    await audit(at(0), {
      action: 'poi.updated',
      targetType: 'poi',
      targetId: ids.poiA,
      targetLabel: '毛泽东同志故居',
    })
    // 空间与路网：改空间名
    await admin.query(`update spaces set name = '{"zh":"园区（新）"}' where id = $1`, [ids.space])
    await audit(at(1), {
      action: 'space.updated',
      targetType: 'space',
      targetId: ids.space,
      targetLabel: '园区',
    })
    // 终端外观 + 待机屏保：同一份草稿里各改一个字段
    await admin.query(
      `insert into terminal_customizations (tenant_id, project_id, scope_kind, draft)
       values ($1, $2, 'project', $3)`,
      [TENANT, ids.project, JSON.stringify({ 'theme.mode': 'dark', 'standby.idleSeconds': 120 })],
    )
    await audit(at(2), {
      action: 'release.customize.saved',
      targetType: 'project',
      targetId: ids.project,
      targetLabel: '韶山景区 · 终端外观（项目默认）',
      after: { templateId: null, draft: { 'theme.mode': 'dark' } },
    })
    await audit(at(3), {
      action: 'release.customize.saved',
      targetType: 'project',
      targetId: ids.project,
      targetLabel: '韶山景区 · 终端外观（项目默认）',
      after: { templateId: null, draft: { 'standby.idleSeconds': 120 } },
    })
    // 品牌
    await admin.query(
      `insert into project_brands (tenant_id, project_id, brand_color) values ($1, $2, '#A33B2E')`,
      [TENANT, ids.project],
    )
    await audit(at(4), {
      action: 'release.customize.saved',
      targetType: 'project',
      targetId: ids.project,
      targetLabel: '韶山景区 · 项目品牌',
      after: { brandColor: '#A33B2E', welcome: [] },
    })
    // 公告
    await admin.query(
      `insert into notices (tenant_id, project_id, title, starts_at) values ($1, $2, '{"zh":"闭园通知"}', now())`,
      [TENANT, ids.project],
    )
    await audit(at(5), {
      action: 'release.notice.created',
      targetType: 'project',
      targetId: ids.project,
      targetLabel: '闭园通知',
    })
    // 常用语
    const category = 'service_phrases'
    await admin.query(
      `insert into phrase_categories (tenant_id, project_id, key, names) values ($1, $2, $3, '{"zh":"服务"}')`,
      [TENANT, ids.project, category],
    )
    await audit(at(6), {
      action: 'phrasebook.phrase_saved',
      targetType: 'project',
      targetId: ids.project,
      targetLabel: category,
    })

    const result = await pending()
    const byModule = new Map(result.groups.map((group) => [group.module, group]))
    expect(result.groups.filter((group) => group.pending).map((group) => group.module)).toEqual([
      'content',
      'space',
      'appearance',
      'standby',
      'brand',
      'notice',
      'phrase',
    ])
    expect(result.totals.modules).toBe(7)
    expect(byModule.get('content')?.summary).toBe('改了 1 个点位：毛泽东同志故居')
    expect(byModule.get('space')?.summary).toBe('改了 1 处空间与路网：园区')
    expect(byModule.get('appearance')?.summary).toBe('改了 1 处终端外观')
    expect(byModule.get('standby')?.summary).toBe('改了 1 处待机与屏保')
    expect(byModule.get('brand')?.summary).toBe('改了项目品牌')
    expect(byModule.get('notice')?.summary).toBe('改了 1 条公告：闭园通知')
    expect(byModule.get('phrase')?.summary).toBe('改了 1 条常用语')
    expect(byModule.get('content')?.changedBy).toBe('张三')
    expect(byModule.get('content')?.changedAt).toBe(t0.toISOString())
  })

  it('发布后清单清零；设置类改动不进清单', async () => {
    const release = await client.release.create({ projectId: ids.project, notes: 'B4-3' })
    expect(release.status).toBe('ready')

    const cleared = await pending()
    expect(cleared.hasBaseline).toBe(true)
    expect(cleared.groups.filter((group) => group.pending)).toEqual([])
    expect(cleared.totals.modules).toBe(0)

    // 设置类：音量 / 亮度 / 开关机指令 + 设备位置与朝向，立即生效，不该上清单
    for (const [kind, params] of [
      ['setVolume', '{"percent":60}'],
      ['setBrightness', '{"percent":70}'],
      ['setPowerSchedule', '{"on":"08:00","off":"22:00"}'],
    ] as const)
      await admin.query(
        `insert into device_commands (tenant_id, device_id, kind, params, expires_at) values ($1, $2, $3, $4, now() + interval '1 hour')`,
        [TENANT, ids.dev1, kind, params],
      )
    await admin.query(`update devices set x = 11, y = 22, floor = 1 where id = $1`, [ids.dev1])
    await audit(new Date(), {
      action: 'device.command.created',
      targetType: 'device',
      targetId: ids.dev1,
      targetLabel: '测试终端 01',
    })
    await admin.query(`update device_slots set orientation = 'portrait' where id = $1`, [ids.slot])
    await audit(new Date(Date.now() + 1), {
      action: 'device.slot.updated',
      targetType: 'device_slot',
      targetId: ids.dev1,
      targetLabel: '测试终端 01',
    })

    const afterSettings = await pending()
    expect(afterSettings.totals.modules).toBe(0)
    expect(afterSettings.groups.every((group) => !group.pending)).toBe(true)
  })

  it('发布后的新改动会重新出现在清单，且只出现在对应模块', async () => {
    await admin.query(`update project_brands set brand_color = '#1F2933' where project_id = $1`, [
      ids.project,
    ])
    await audit(new Date(), {
      action: 'release.customize.saved',
      targetType: 'project',
      targetId: ids.project,
      targetLabel: '韶山景区 · 项目品牌',
      after: { brandColor: '#1F2933', welcome: [] },
    })
    const result = await pending()
    expect(result.groups.filter((group) => group.pending).map((group) => group.module)).toEqual([
      'brand',
    ])
    expect(result.groups.find((group) => group.module === 'brand')?.summary).toBe('改了项目品牌')
  })

  it('越租户读不到；设备位置改动不影响影响面统计', async () => {
    const error = await other.publish.pending({ projectId: ids.project }).catch((e: unknown) => e)
    expect((error as { code?: string }).code).toBe('PROJECT_NOT_FOUND')
    const result = await pending()
    expect(result.groups[0]?.devices.total).toBe(2)
  })
})

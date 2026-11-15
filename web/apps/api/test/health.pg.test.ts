import type { AddressInfo } from 'node:net'
import { ROLE_TEMPLATES } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, toUserFacingError, type ZhijingClient } from '@zhijing/sdk'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal, type Principal } from '../src/context.js'
import { PgDeviceRepository } from '../src/modules/device/repository.pg.js'
import { HealthService } from '../src/modules/health/service.pg.js'
import { CertificateMonitor } from '../src/modules/platform/certificate.js'
import { PlatformService } from '../src/modules/platform/service.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000e1'
const OTHER = '019a5d00-0000-7000-8000-0000000000e2'
const USER = '019a5d00-0000-7000-8000-0000000000b1'

const rolePermissions = (key: string) =>
  new Set(ROLE_TEMPLATES.find((r) => r.key === key)?.permissions ?? [])
const adminPrincipal = (): Principal => createPrincipal({ tenantId: TENANT })
const viewerPrincipal = (): Principal =>
  createPrincipal({
    tenantId: TENANT,
    roleKey: 'tenant.viewer',
    permissions: rolePermissions('tenant.viewer'),
  })

/**
 * 项目健康检查（PostgreSQL）：六项检查各自正反例、概览只带前 5 条 + 游标翻页、
 * viewer 可读、无权限被拒、数据范围外返回 PROJECT_NOT_FOUND。
 */
describe.skipIf(!hasTestDatabase())('项目健康检查（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let client: ZhijingClient
  let principal: Principal = adminPrincipal()

  const ids = {} as Record<
    | 'project'
    | 'projectBare'
    | 'spaceWithRoute'
    | 'spaceRouteFailed'
    | 'spaceNoRoute'
    | 'poiNameMissing'
    | 'poiUnplaced'
    | 'poiNoMedia'
    | 'poiWithImage'
    | 'poiWithVideo'
    | 'poiNoEnglish'
    | 'poiEnglishTitleOnly'
    | 'poiNoDefaultBody'
    | 'poiNoNetwork'
    | 'poiHidden'
    | 'deviceOnline'
    | 'deviceOffline'
    | 'deviceNever'
    | 'deviceRetired'
    | 'deviceBehind'
    | 'deviceCurrent'
    | 'deviceBadHash'
    | 'deviceNoTarget',
    string
  >

  const one = async (text: string, params: unknown[]) =>
    (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string

  const makePoi = (
    spaceId: string,
    name: Record<string, string>,
    options: { placed?: boolean; location?: boolean; status?: string } = {},
  ) =>
    one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, placed, status, location, geo_source)
       values ($1, $2, $3, $4::jsonb, 100, 200, $5, $6,
         case when $7 then ST_SetSRID(ST_MakePoint(120.1, 30.2), 4326) else null end,
         case when $7 then 'surveyed' else null end)
       returning id`,
      [
        TENANT,
        ids.project,
        spaceId,
        JSON.stringify(name),
        options.placed ?? true,
        options.status ?? 'active',
        options.location ?? true,
      ],
    )

  let mediaSeq = 0
  const attachMedia = async (poiId: string, kind: 'image' | 'video', tag: string) => {
    mediaSeq += 1
    const sha = mediaSeq.toString(16).padStart(64, '0')
    const assetId = await one(
      `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size)
       values ($1, $2, $3, $4, 10) returning id`,
      [TENANT, sha, `t/${TENANT}/${sha}`, kind === 'image' ? 'image/webp' : 'video/mp4'],
    )
    const mediaId = await one(
      `insert into media_assets (tenant_id, project_id, kind, asset_id, sha256, title)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [TENANT, ids.project, kind, assetId, sha, `${kind} ${tag}`],
    )
    await admin.query(
      `insert into poi_media (tenant_id, project_id, poi_id, media_id, role)
       values ($1, $2, $3, $4, $5)`,
      [TENANT, ids.project, poiId, mediaId, kind === 'image' ? 'cover' : 'video'],
    )
  }

  const makeDevice = (
    name: string,
    options: { seenMinutesAgo?: number | null; contentVersion?: string | null; lifecycle?: string },
  ) =>
    one(
      `insert into devices (tenant_id, project_id, name, lifecycle, last_seen_at, content_version)
       values ($1, $2, $3, $4,
         case when $5::int is null then null else now() - ($5::int * interval '1 minute') end,
         $6)
       returning id`,
      [
        TENANT,
        ids.project,
        name,
        options.lifecycle ?? 'active',
        options.seenMinutesAgo === undefined
          ? 1
          : options.seenMinutesAgo === null
            ? null
            : options.seenMinutesAgo,
        options.contentVersion ?? null,
      ],
    )

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'zhijing_health' })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    for (const [id, slug] of [
      [TENANT, 'health-a'],
      [OTHER, 'health-b'],
    ])
      await admin.query(
        `insert into tenants (id, name, slug, kind) values ($1, $2, $2, 'customer')`,
        [id, slug],
      )
    await admin.query(`insert into users (id, email, display_name) values ($1, 'h@a.test', 'h')`, [
      USER,
    ])

    ids.project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages)
       values ($1, '健康景区', 'HLT', 'active', 'scenic', '{zh-Hans,en}') returning id`,
      [TENANT],
    )
    ids.projectBare = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages)
       values ($1, '空项目', 'BARE', 'active', 'scenic', '{zh-Hans}') returning id`,
      [TENANT],
    )
    ids.spaceWithRoute = await one(
      `insert into spaces (tenant_id, project_id, kind, name)
       values ($1, $2, 'area', '{"zh-Hans":"有路网的园区"}'::jsonb) returning id`,
      [TENANT, ids.project],
    )
    ids.spaceRouteFailed = await one(
      `insert into spaces (tenant_id, project_id, kind, name)
       values ($1, $2, 'area', '{"zh-Hans":"路网重算失败的园区"}'::jsonb) returning id`,
      [TENANT, ids.project],
    )
    ids.spaceNoRoute = await one(
      `insert into spaces (tenant_id, project_id, kind, name)
       values ($1, $2, 'area', '{"zh-Hans":"没问题园区"}'::jsonb) returning id`,
      [TENANT, ids.project],
    )

    ids.poiNameMissing = await makePoi(ids.spaceNoRoute, { 'zh-Hans': '' })
    ids.poiUnplaced = await makePoi(
      ids.spaceNoRoute,
      { 'zh-Hans': '待落位点位' },
      { placed: false },
    )
    ids.poiNoMedia = await makePoi(ids.spaceNoRoute, { 'zh-Hans': '缺图点位' })
    ids.poiWithImage = await makePoi(ids.spaceNoRoute, { 'zh-Hans': '有图点位' })
    ids.poiWithVideo = await makePoi(ids.spaceNoRoute, { 'zh-Hans': '有视频点位' })
    ids.poiNoEnglish = await makePoi(ids.spaceNoRoute, { 'zh-Hans': '没英文点位' })
    ids.poiEnglishTitleOnly = await makePoi(ids.spaceNoRoute, { 'zh-Hans': '只有英文标题点位' })
    ids.poiNoDefaultBody = await makePoi(ids.spaceNoRoute, { 'zh-Hans': '没默认语种正文点位' })
    ids.poiNoNetwork = await makePoi(ids.spaceNoRoute, { 'zh-Hans': '没问题空间点位' })
    ids.poiHidden = await makePoi(
      ids.spaceNoRoute,
      { 'zh-Hans': '' },
      { placed: false, status: 'hidden' },
    )

    // 6 个没有图、但资料齐全的点位：让缺图项超过概览的 5 条预览，验证翻页
    for (let i = 1; i <= 6; i++) await makePoi(ids.spaceNoRoute, { 'zh-Hans': `缺图景区点位 ${i}` })

    // 待办条 / progress 的 missing_en 要求默认语种正文非空；先给每个点位写一段默认语种正文
    await admin.query(
      `insert into poi_texts (tenant_id, project_id, poi_id, lang, title, body, script, content_hash, script_hash)
       select $1, $2, p.id, 'zh-Hans', '点位标题', '默认语种正文',
              '', repeat('e', 64), repeat('f', 64)
       from pois p
       where p.project_id = $2 and p.id <> $3`,
      [TENANT, ids.project, ids.poiNoDefaultBody],
    )
    // 英文：除了「没英文点位」和「只有英文标题点位」，其余都有英文正文。
    // 只有标题的点位按 B10 算「有英文」，不应出现在没英文清单里。
    await admin.query(
      `insert into poi_texts (tenant_id, project_id, poi_id, lang, title, body, script, content_hash, script_hash)
       select $1, $2, p.id, 'en-US', 'Title', 'English body',
              'English narration script', repeat('a', 64), repeat('b', 64)
       from pois p
       where p.project_id = $2 and p.id <> $3 and p.id <> $4`,
      [TENANT, ids.project, ids.poiNoEnglish, ids.poiEnglishTitleOnly],
    )
    await admin.query(
      `insert into poi_texts (tenant_id, project_id, poi_id, lang, title, body, script, content_hash, script_hash)
       values ($1, $2, $3, 'en-US', 'Title only', '', '', repeat('c', 64), repeat('d', 64))`,
      [TENANT, ids.project, ids.poiEnglishTitleOnly],
    )

    await attachMedia(ids.poiWithImage, 'image', 'img-a')
    await attachMedia(ids.poiWithVideo, 'video', 'vid-a')
    // 其余点位的图：缺照片 = 「缺照片点位」「有视频点位」、6 个缺口点位和隐藏点位
    const mediaPois = [
      ids.poiNameMissing,
      ids.poiUnplaced,
      ids.poiNoEnglish,
      ids.poiEnglishTitleOnly,
      ids.poiNoDefaultBody,
      ids.poiNoNetwork,
    ]
    for (const [index, poiId] of mediaPois.entries())
      await attachMedia(poiId, 'image', `img-b${index}`)

    // 路网：与概览运行提醒同一张 route_recompute_runs，每个空间只认最近一次
    await admin.query(
      `insert into route_recompute_runs (tenant_id, project_id, space_id, status, issues, trigger)
       values ($1, $2, $3, 'ok', 2, 'manual'),
              ($1, $2, $4, 'failed', 0, 'manual'),
              ($1, $2, $5, 'ok', 0, 'manual')`,
      [TENANT, ids.project, ids.spaceWithRoute, ids.spaceRouteFailed, ids.spaceNoRoute],
    )

    await makeDevice('在线终端', { seenMinutesAgo: 1, contentVersion: 'v5 ffffff' })
    ids.deviceOnline = await one(
      `select id from devices where project_id = $1 and name = '在线终端'`,
      [ids.project],
    )
    ids.deviceOffline = await makeDevice('离线终端', {
      seenMinutesAgo: 120,
      contentVersion: 'v5 ffffff',
    })
    ids.deviceNever = await makeDevice('从未上线终端', {
      seenMinutesAgo: null,
      contentVersion: 'v5 ffffff',
    })
    ids.deviceRetired = await makeDevice('已退役终端', {
      seenMinutesAgo: null,
      contentVersion: null,
      lifecycle: 'retired',
    })
    ids.deviceBehind = await makeDevice('落后终端', { contentVersion: 'v4 aaaa1111' })
    ids.deviceCurrent = await makeDevice('最新终端', { contentVersion: 'v5 ffffff' })
    ids.deviceBadHash = await makeDevice('同版不同内容终端', { contentVersion: 'v5 000000' })
    ids.deviceNoTarget = await makeDevice('从没下发过的终端', { contentVersion: 'v1 111111' })

    const contentHash = 'ffffff'.padEnd(64, '0')
    const releaseId = await one(
      `insert into releases (tenant_id, project_id, seq, status, content_hash, key_id, signature, manifest)
       values ($1, $2, 5, 'ready', $3, 'k', 'sig', '{}'::jsonb) returning id`,
      [TENANT, ids.project, contentHash],
    )
    const rolloutId = await one(
      `insert into rollouts (tenant_id, project_id, release_id, target_kind, target_label, status)
       values ($1, $2, $3, 'all', '全部终端', 'running') returning id`,
      [TENANT, ids.project, releaseId],
    )
    for (const deviceId of [ids.deviceBehind, ids.deviceCurrent, ids.deviceBadHash])
      await admin.query(
        `insert into rollout_targets (tenant_id, rollout_id, device_id, status)
         values ($1, $2, $3, 'active')`,
        [TENANT, rolloutId, deviceId],
      )

    pool = createPool({ url: database.appUrl })
    const instance = await buildApp({
      logger: false,
      health: new HealthService({ db: createDatabase(pool) }),
      resolvePrincipal: () => principal,
    })
    await instance.listen({ host: '127.0.0.1', port: 0 })
    app = instance
    client = createZhijingClient({
      baseUrl: `http://127.0.0.1:${(instance.server.address() as AddressInfo).port}`,
    })
  }, 90_000)

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('概览：六项按固定顺序，数量与对象对得上', async () => {
    const health = await client.health.overview({ projectId: ids.project })
    expect(health.status).toBe('issues')
    expect(health.checks.map((c) => c.kind)).toEqual([
      'poi_info',
      'poi_media',
      'poi_english',
      'route',
      'device_offline',
      'device_version',
    ])
    expect(health.total).toBe(health.checks.reduce((sum, c) => sum + c.count, 0))
    expect(health.checks.map((c) => c.count)).toEqual([2, 9, 1, 2, 2, 2])
  })

  it('点位缺名称 / 未落位：只报在役点位，隐藏点位不算', async () => {
    const check = healthCheck(await overview(), 'poi_info')
    expect(check.items.map((i) => i.id).sort()).toEqual(
      [ids.poiNameMissing, ids.poiUnplaced].sort(),
    )
    expect(check.items.find((i) => i.id === ids.poiNameMissing)?.detail).toBe('缺名称')
    expect(check.items.find((i) => i.id === ids.poiUnplaced)?.detail).toBe('未落位')
    expect(check.items.find((i) => i.id === ids.poiNameMissing)?.label).toBe('未命名点位')
  })

  it('缺照片：有图片的点位不算，只有视频也算缺照片；概览只带前 5 条并给游标', async () => {
    const check = healthCheck(await overview(), 'poi_media')
    expect(check.count).toBe(9)
    expect(check.items).toHaveLength(5)
    expect(check.nextCursor).not.toBeNull()
    expect(check.items.map((i) => i.id)).not.toContain(ids.poiWithImage)
    expect(check.items.map((i) => i.id)).toContain(ids.poiWithVideo)

    const seen: string[] = []
    let cursor: string | undefined
    do {
      const page = await client.health.check({
        projectId: ids.project,
        kind: 'poi_media',
        ...(cursor ? { cursor } : {}),
        limit: 3,
      })
      seen.push(...page.items.map((i) => i.id))
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    expect(seen).toHaveLength(9)
    expect(new Set(seen).size).toBe(9)
    expect(seen).toContain(ids.poiNoMedia)
    expect(seen).not.toContain(ids.poiWithImage)
  })

  it('没英文：与待办条 / progress 同一个 B10 口径；标题也算有英文，项目没启用英文时为 0', async () => {
    const check = healthCheck(await overview(), 'poi_english')
    expect(check.items.map((i) => i.id)).toEqual([ids.poiNoEnglish])
    expect(check.items.map((i) => i.id)).not.toContain(ids.poiEnglishTitleOnly)
    expect(check.items.map((i) => i.id)).not.toContain(ids.poiNoDefaultBody)
    const bare = await client.health.overview({ projectId: ids.projectBare })
    expect(healthCheck(bare, 'poi_english').count).toBe(0)
    expect(bare.status).toBe('ready')
    expect(bare.total).toBe(0)
  })

  it('缺照片、没英文与 progress（待办条的数据源）逐条一致', async () => {
    const db = createDatabase(pool)
    const platform = new PlatformService({
      db,
      version: 'test',
      ttsEdgeUrl: null,
      storageEnv: {},
      certificate: new CertificateMonitor({
        adminUrl: 'http://localhost:5173',
        apiPublicUrl: 'http://localhost:3000',
        certFile: null,
      }),
    })
    const progress = await platform.progress({ tenantId: TENANT, userId: USER }, ids.project)
    const health = await overview()
    expect(progress.poisMissingPhoto).toBe(healthCheck(health, 'poi_media').count)
    expect(progress.poisMissingEn).toBe(healthCheck(health, 'poi_english').count)
    expect(progress.poisMissingPhoto).toBe(9)
    expect(progress.poisMissingEn).toBe(1)
  })

  it('路网：与运行提醒同一张 route_recompute_runs，列出有问题的空间', async () => {
    const check = healthCheck(await overview(), 'route')
    expect(check.items.map((i) => i.id).sort()).toEqual(
      [ids.spaceWithRoute, ids.spaceRouteFailed].sort(),
    )
    expect(check.items.find((i) => i.id === ids.spaceWithRoute)?.detail).toBe('路网检查有 2 处问题')
    expect(check.items.find((i) => i.id === ids.spaceRouteFailed)?.detail).toBe('路网重算失败')
    expect(check.items.find((i) => i.id === ids.spaceWithRoute)?.spaceName).toBe('有路网的园区')
    expect(check.items.map((i) => i.id)).not.toContain(ids.spaceNoRoute)
  })

  it('设备离线：离线与从未上线都算，退役不算', async () => {
    const check = healthCheck(await overview(), 'device_offline')
    expect(check.items.map((i) => i.id).sort()).toEqual([ids.deviceOffline, ids.deviceNever].sort())
    expect(check.items.find((i) => i.id === ids.deviceNever)?.detail).toBe('从未上线')
    expect(check.items.find((i) => i.id === ids.deviceOffline)?.detail).toMatch(/^最后在线 /)
    expect(check.items.map((i) => i.id)).not.toContain(ids.deviceRetired)
    expect(check.items.map((i) => i.id)).not.toContain(ids.deviceOnline)

    // 与设备列表（待办条「台屏离线」的数据源）同一口径：offline + never
    const repo = new PgDeviceRepository(createDatabase(pool))
    const now = new Date()
    const offline = await repo.list({
      tenantId: TENANT,
      projectId: ids.project,
      status: 'offline',
      limit: 100,
      now,
    })
    const never = await repo.list({
      tenantId: TENANT,
      projectId: ids.project,
      status: 'never',
      limit: 100,
      now,
    })
    if (!offline.ok || !never.ok) throw new Error('设备列表读取失败')
    // 概览页的「台屏离线」只数在役设备，退役设备不进待办；这里同样只取 active
    const same = [...offline.value.items, ...never.value.items]
      .filter((d) => d.lifecycle === 'active')
      .map((d) => d.id)
      .sort()
    expect(check.items.map((i) => i.id).sort()).toEqual(same)
  })

  it('设备内容版本落后：按该设备最新下发目标比较，哈希对不上也算', async () => {
    const check = healthCheck(await overview(), 'device_version')
    expect(check.items.map((i) => i.id).sort()).toEqual(
      [ids.deviceBehind, ids.deviceBadHash].sort(),
    )
    expect(check.items.find((i) => i.id === ids.deviceBehind)?.detail).toBe('当前 v4，最新 v5')
    expect(check.items.find((i) => i.id === ids.deviceBadHash)?.detail).toBe('当前 v5，最新 v5')
    expect(check.items.map((i) => i.id)).not.toContain(ids.deviceCurrent)
    expect(check.items.map((i) => i.id)).not.toContain(ids.deviceNoTarget)
  })

  it('权限：viewer 能看，没有 project.project.read 被拒', async () => {
    principal = viewerPrincipal()
    const allowed = await client.health.overview({ projectId: ids.project })
    expect(allowed.status).toBe('issues')

    principal = createPrincipal({ tenantId: TENANT, permissions: new Set() })
    const denied = await client.health.overview({ projectId: ids.project }).catch((e: unknown) => e)
    expect(toUserFacingError(denied).key).toBe('PERMISSION_DENIED')
    principal = adminPrincipal()
  })

  it('数据范围与不存在的项目：一律 PROJECT_NOT_FOUND', async () => {
    principal = createPrincipal({
      tenantId: TENANT,
      dataScope: { kind: 'projects', projectIds: [ids.projectBare], regions: [] },
    })
    const outside = await client.health
      .overview({ projectId: ids.project })
      .catch((e: unknown) => e)
    expect(toUserFacingError(outside).key).toBe('PROJECT_NOT_FOUND')
    principal = adminPrincipal()

    const missing = await client.health.overview({ projectId: uuidv7() }).catch((e: unknown) => e)
    expect(toUserFacingError(missing).key).toBe('PROJECT_NOT_FOUND')
  })

  it('其他单位的项目看不到', async () => {
    const foreign = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages)
       values ($1, '别家项目', 'OTH', 'active', 'scenic', '{zh-Hans}') returning id`,
      [OTHER],
    )
    const denied = await client.health.overview({ projectId: foreign }).catch((e: unknown) => e)
    expect(toUserFacingError(denied).key).toBe('PROJECT_NOT_FOUND')
  })

  it('非法游标被拒，单项接口与概览同一口径', async () => {
    const bad = await client.health
      .check({ projectId: ids.project, kind: 'poi_media', cursor: 'not-a-cursor' })
      .catch((e: unknown) => e)
    expect(toUserFacingError(bad).key).toBe('INVALID_CURSOR')

    const page = await client.health.check({
      projectId: ids.project,
      kind: 'poi_media',
      limit: 100,
    })
    expect(page.count).toBe(9)
    expect(page.items).toHaveLength(9)
    expect(page.nextCursor).toBeNull()
  })

  async function overview() {
    return client.health.overview({ projectId: ids.project })
  }
})

function healthCheck(
  health: Awaited<ReturnType<ZhijingClient['health']['overview']>>,
  kind: (typeof health.checks)[number]['kind'],
) {
  const check = health.checks.find((c) => c.kind === kind)
  if (!check) throw new Error(`没有 ${kind}`)
  return check
}

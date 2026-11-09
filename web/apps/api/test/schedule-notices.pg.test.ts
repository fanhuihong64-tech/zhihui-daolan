import type { AddressInfo } from 'node:net'
import { auditEvents, createDatabase, createPool, eq, withTenant } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { privateKeyFromSeed, sha256Hex } from '@zhijing/pack'
import { createZhijingClient, toUserFacingError, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { DeviceFleetService } from '../src/modules/device/fleet.pg.js'
import { DeviceTokenSigner } from '../src/modules/device/tokens.js'
import { DownloadSigner } from '../src/modules/release/downloads.js'
import { NoticeService } from '../src/modules/release/notices.pg.js'
import { ReleaseService } from '../src/modules/release/service.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000e1'
const USER = '019a5d00-0000-7000-8000-0000000000aa'
const SEED = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1))

/**
 * 定时发布与公告（迁移 0021）：公告增删改与校验、未发布提示、待发布的建 / 改 / 取消、
 * 到点执行（重复执行不重复发）、执行时复核创建人（停用 / 退租 / 失去发布权限都落 failed）、
 * 失败后「立即发布」手动补发、maintain 兜底执行。数据都是构造的测试数据。
 */
describe.skipIf(!hasTestDatabase())('定时发布与公告（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let client: ZhijingClient
  let service: ReleaseService
  let db: ReturnType<typeof createDatabase>
  const storage = new MemoryObjectStorage()
  const deviceSigner = DeviceTokenSigner.ephemeral('t1')
  const key = privateKeyFromSeed(SEED)
  const ids = {} as Record<'project' | 'space' | 'poi' | 'slot' | 'device' | 'group', string>

  const inOneHour = () => new Date(Date.now() + 3600_000).toISOString()
  const inTenMinutes = () => new Date(Date.now() + 600_000).toISOString()
  const tenMinutesAgo = () => new Date(Date.now() - 600_000).toISOString()

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query('insert into tenants (id, name, slug, features) values ($1, $2, $3, $4)', [
      TENANT,
      'e1',
      'e1',
      ['release'],
    ])
    await admin.query('insert into users (id, email, display_name) values ($1, $2, $3)', [
      USER,
      'admin@example.test',
      '测试管理员',
    ])
    await admin.query(
      `insert into memberships (tenant_id, user_id, role_key, data_scope, status)
       values ($1, $2, 'tenant.publisher', '{"kind":"all","projectIds":[],"regions":[]}', 'active')`,
      [TENANT, USER],
    )
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    ids.project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '测试景区', 'TST', 'active', 'scenic', '{zh-Hans,en}') returning id`,
      [TENANT],
    )
    ids.space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh-Hans":"园区"}') returning id`,
      [TENANT, ids.project],
    )
    ids.poi = await one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh-Hans":"一号馆"}', 100, 200, 'active') returning id`,
      [TENANT, ids.project, ids.space],
    )
    // 让项目可发布：底图切片就绪（构造的测试字节）
    const tiles = Buffer.from('PMTiles test bytes')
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
      `insert into device_slots (tenant_id, project_id, name) values ($1, $2, '游客中心 01') returning id`,
      [TENANT, ids.project],
    )
    ids.device = await one(
      `insert into devices (tenant_id, project_id, name, slot_id) values ($1, $2, '测试终端 01', $3) returning id`,
      [TENANT, ids.project, ids.slot],
    )
    ids.group = await one(
      `insert into device_groups (tenant_id, project_id, name, device_ids) values ($1, $2, '东门组', $3) returning id`,
      [TENANT, ids.project, [ids.device]],
    )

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
    const notices = new NoticeService({ db })
    const instance = await buildApp({
      logger: false,
      deviceFleet: fleet,
      releases: service,
      notices,
      artifactDownloads: { db, storage, signer: downloads },
      storage,
      resolvePrincipal: () => createPrincipal({ tenantId: TENANT }),
    })
    await instance.listen({ host: '127.0.0.1', port: 0 })
    app = instance
    client = createZhijingClient({
      baseUrl: `http://127.0.0.1:${(instance.server.address() as AddressInfo).port}`,
    })
  })

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  const auditActions = async (targetAction: string) =>
    withTenant(db, TENANT, async (tx) => {
      const rows = await tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(eq(auditEvents.action, targetAction as never))
      return rows.length
    })

  it('公告增删改：范围展示名、状态按时间算、乐观锁', async () => {
    const created = await client.notice.create({
      projectId: ids.project,
      title: { 'zh-Hans': '临时闭园', en: 'Closed today' },
      body: { 'zh-Hans': '因天气原因今日闭园。' },
      level: 'important',
      startsAt: tenMinutesAgo(),
      endsAt: inOneHour(),
    })
    expect(created.scopeLabel).toBe('全部设备')
    expect(created.status).toBe('active')
    expect(created.version).toBe(0)

    const upcoming = await client.notice.create({
      projectId: ids.project,
      title: { 'zh-Hans': '明日活动' },
      body: { 'zh-Hans': '明天上午有活动。' },
      startsAt: inOneHour(),
      endsAt: null,
    })
    expect(upcoming.status).toBe('upcoming')

    const grouped = await client.notice.create({
      projectId: ids.project,
      title: { 'zh-Hans': '东门封闭' },
      body: { 'zh-Hans': '东门临时封闭。' },
      scopeKind: 'group',
      scopeGroupId: ids.group,
      startsAt: tenMinutesAgo(),
      endsAt: null,
    })
    expect(grouped.scopeLabel).toBe('设备组 东门组')

    const slotted = await client.notice.create({
      projectId: ids.project,
      title: { 'zh-Hans': '本机维护' },
      body: { 'zh-Hans': '这台机器下午维护。' },
      scopeKind: 'slot',
      scopeSlotId: ids.slot,
      startsAt: tenMinutesAgo(),
      endsAt: null,
    })
    expect(slotted.scopeLabel).toBe('设备位 游客中心 01')

    const updated = await client.notice.update({
      id: created.id,
      expectedVersion: 0,
      level: 'normal',
    })
    expect(updated.level).toBe('normal')
    expect(updated.version).toBe(1)
    const stale = await client.notice
      .update({ id: created.id, expectedVersion: 0, level: 'important' })
      .catch((e) => e)
    expect(toUserFacingError(stale).key).toBe('VERSION_CONFLICT')

    await client.notice.delete({ id: upcoming.id })
    const list = await client.notice.list({ projectId: ids.project })
    expect(list.items.map((n) => n.id)).not.toContain(upcoming.id)
    expect(list.items).toHaveLength(3)
    expect(await auditActions('release.notice.created')).toBe(4)
    expect(await auditActions('release.notice.updated')).toBe(1)
    expect(await auditActions('release.notice.deleted')).toBe(1)
  })

  it('公告校验：缺默认语言标题、失效不晚于生效、范围不存在', async () => {
    const noDefault = await client.notice
      .create({
        projectId: ids.project,
        title: { en: 'Only English' },
        body: { en: 'Body' },
        startsAt: tenMinutesAgo(),
        endsAt: null,
      })
      .catch((e) => e)
    expect(toUserFacingError(noDefault).key).toBe('NOTICE_INVALID')

    const badWindow = await client.notice
      .create({
        projectId: ids.project,
        title: { 'zh-Hans': '时间不对' },
        body: { 'zh-Hans': '正文' },
        startsAt: inOneHour(),
        endsAt: tenMinutesAgo(),
      })
      .catch((e) => e)
    expect(badWindow).toBeInstanceOf(Error)

    const badGroup = await client.notice
      .create({
        projectId: ids.project,
        title: { 'zh-Hans': '组不存在' },
        body: { 'zh-Hans': '正文' },
        scopeKind: 'group',
        scopeGroupId: '019a5d00-0000-7000-8000-000000000099',
        startsAt: tenMinutesAgo(),
        endsAt: null,
      })
      .catch((e) => e)
    expect(toUserFacingError(badGroup).key).toBe('DEVICE_GROUP_NOT_FOUND')

    const badSlot = await client.notice
      .create({
        projectId: ids.project,
        title: { 'zh-Hans': '位不存在' },
        body: { 'zh-Hans': '正文' },
        scopeKind: 'slot',
        scopeSlotId: '019a5d00-0000-7000-8000-000000000099',
        startsAt: tenMinutesAgo(),
        endsAt: null,
      })
      .catch((e) => e)
    expect(toUserFacingError(badSlot).key).toBe('DEVICE_SLOT_NOT_FOUND')
  })

  it('未发布提示：发布前为真，发布后变假，再改公告又变真', async () => {
    const before = await client.notice.list({ projectId: ids.project })
    expect(before.unpublishedChanges).toBe(true)
    expect(before.lastPublishedAt).toBeNull()
    const release = await client.release.create({ projectId: ids.project, notes: '首版' })
    expect(release.status).toBe('ready')
    const after = await client.notice.list({ projectId: ids.project })
    expect(after.unpublishedChanges).toBe(false)
    expect(after.lastPublishedAt).not.toBeNull()
    const any = after.items[0] as { id: string; version: number }
    await client.notice.update({ id: any.id, expectedVersion: any.version, level: 'important' })
    const again = await client.notice.list({ projectId: ids.project })
    expect(again.unpublishedChanges).toBe(true)
  })

  it('待发布：时间校验、改时间、取消后不执行', async () => {
    const past = await client.scheduledPublish
      .create({ projectId: ids.project, scheduledAt: tenMinutesAgo(), notes: '' })
      .catch((e) => e)
    expect(toUserFacingError(past).key).toBe('SCHEDULED_PUBLISH_TIME_INVALID')
    const tooFar = await client.scheduledPublish
      .create({
        projectId: ids.project,
        scheduledAt: new Date(Date.now() + 91 * 24 * 3600_000).toISOString(),
        notes: '',
      })
      .catch((e) => e)
    expect(toUserFacingError(tooFar).key).toBe('SCHEDULED_PUBLISH_TIME_INVALID')

    const created = await client.scheduledPublish.create({
      projectId: ids.project,
      scheduledAt: inOneHour(),
      notes: '明早发',
      rollout: null,
    })
    expect(created.status).toBe('pending')
    expect(created.rollout).toBeNull()
    const moved = await client.scheduledPublish.update({
      id: created.id,
      scheduledAt: inTenMinutes(),
    })
    expect(moved.scheduledAt).not.toBe(created.scheduledAt)
    const cancelled = await client.scheduledPublish.cancel({ id: created.id })
    expect(cancelled.status).toBe('cancelled')
    expect(await service.executeDueSchedule(TENANT, created.id)).toBe('gone')
    const again = await client.scheduledPublish.cancel({ id: created.id }).catch((e) => e)
    expect(toUserFacingError(again).key).toBe('SCHEDULED_PUBLISH_STATE_INVALID')
    expect(await auditActions('release.schedule.created')).toBe(1)
    expect(await auditActions('release.schedule.cancelled')).toBe(1)
  })

  it('到点执行：生成版本并回填，重复执行不重复发；未到期不动', async () => {
    const future = await client.scheduledPublish.create({
      projectId: ids.project,
      scheduledAt: inOneHour(),
      notes: '还没到',
      rollout: { targetKind: 'all' },
    })
    expect(future.rollout).toMatchObject({ targetKind: 'all', switchWhen: 'idle' })
    expect(await service.executeDueSchedule(TENANT, future.id)).toBe('not-due')

    const due = await client.scheduledPublish.create({
      projectId: ids.project,
      scheduledAt: inTenMinutes(),
      notes: '到点发',
      rollout: null,
    })
    await admin.query(
      "update scheduled_publishes set scheduled_at = now() - interval '1 minute' where id = $1",
      [due.id],
    )
    const before = (await client.release.list({ projectId: ids.project })).items.length
    expect(await service.executeDueSchedule(TENANT, due.id)).toBe('executed')
    expect(await service.executeDueSchedule(TENANT, due.id)).toBe('gone')
    const after = (await client.release.list({ projectId: ids.project })).items.length
    expect(after).toBe(before + 1)
    const list = await client.scheduledPublish.list({ projectId: ids.project })
    const row = list.items.find((s) => s.id === due.id)
    expect(row?.status).toBe('executed')
    expect(row?.releaseId).not.toBeNull()
    expect(row?.releaseSeq).not.toBeNull()
    expect(await auditActions('release.schedule.executed')).toBe(1)
    await client.scheduledPublish.cancel({ id: future.id })
  })

  it('执行时复核创建人：成员停用 / 账号停用 / 失去发布权限都落 failed 且不重试', async () => {
    const mk = async () => {
      const s = await client.scheduledPublish.create({
        projectId: ids.project,
        scheduledAt: inTenMinutes(),
        notes: '复核用',
        rollout: null,
      })
      await admin.query(
        "update scheduled_publishes set scheduled_at = now() - interval '1 minute' where id = $1",
        [s.id],
      )
      return s
    }
    const byMember = await mk()
    await admin.query(
      "update memberships set status = 'disabled' where tenant_id = $1 and user_id = $2",
      [TENANT, USER],
    )
    expect(await service.executeDueSchedule(TENANT, byMember.id)).toBe('failed')
    await admin.query(
      "update memberships set status = 'active' where tenant_id = $1 and user_id = $2",
      [TENANT, USER],
    )

    const byUser = await mk()
    await admin.query("update users set status = 'disabled' where id = $1", [USER])
    expect(await service.executeDueSchedule(TENANT, byUser.id)).toBe('failed')
    await admin.query("update users set status = 'active' where id = $1", [USER])

    const byRole = await mk()
    await admin.query(
      "update memberships set role_key = 'tenant.viewer' where tenant_id = $1 and user_id = $2",
      [TENANT, USER],
    )
    expect(await service.executeDueSchedule(TENANT, byRole.id)).toBe('failed')
    await admin.query(
      "update memberships set role_key = 'tenant.publisher' where tenant_id = $1 and user_id = $2",
      [TENANT, USER],
    )

    const list = await client.scheduledPublish.list({ projectId: ids.project })
    const failed = list.items.filter((s) => s.status === 'failed')
    expect(failed.map((s) => s.error).join('；')).toContain('成员')
    expect(failed.map((s) => s.error).join('；')).toContain('账号已停用')
    expect(failed.map((s) => s.error).join('；')).toContain('没有发布权限')
    expect(await auditActions('release.schedule.failed')).toBe(3)

    // 失败的手动补发：以当前操作人身份执行成功
    const target = failed[0] as { id: string }
    const done = await client.scheduledPublish.runNow({ id: target.id })
    expect(done.status).toBe('executed')
    expect(done.releaseId).not.toBeNull()
  })

  it('maintain 兜底：到点的待发布被维护循环执行', async () => {
    const s = await client.scheduledPublish.create({
      projectId: ids.project,
      scheduledAt: inTenMinutes(),
      notes: '兜底',
      rollout: null,
    })
    await admin.query(
      "update scheduled_publishes set scheduled_at = now() - interval '1 minute' where id = $1",
      [s.id],
    )
    await service.maintain([TENANT])
    const list = await client.scheduledPublish.list({ projectId: ids.project })
    expect(list.items.find((x) => x.id === s.id)?.status).toBe('executed')
  })
})

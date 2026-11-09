import type { AddressInfo } from 'node:net'
import { ROLE_TEMPLATES } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import { auditEvents, createDatabase, createPool, eq, withTenant } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, toUserFacingError, type ZhijingClient } from '@zhijing/sdk'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal, type Principal } from '../src/context.js'
import { InsightService } from '../src/modules/insight/service.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000f1'
const USER = '019a5d00-0000-7000-8000-0000000000aa'

const rolePermissions = (key: string) =>
  new Set(ROLE_TEMPLATES.find((r) => r.key === key)?.permissions ?? [])
const adminPrincipal = (): Principal => createPrincipal({ tenantId: TENANT })
const viewerPrincipal = (): Principal =>
  createPrincipal({
    tenantId: TENANT,
    roleKey: 'tenant.viewer',
    permissions: rolePermissions('tenant.viewer'),
  })
const publisherPrincipal = (): Principal =>
  createPrincipal({
    tenantId: TENANT,
    roleKey: 'tenant.publisher',
    permissions: rolePermissions('tenant.publisher'),
  })

/** 上海时区今天/昨天的日期串与某时刻 ISO（按本地 Asia/Shanghai 构造，测试机时区不限）。 */
function shanghaiDay(offsetDays: number): string {
  const now = new Date(Date.now() + offsetDays * 86400_000)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}
/** 上海时区某天某小时对应的 UTC ISO（用 +08:00 偏移构造，上海无夏令时）。 */
function shanghaiTime(dayOffset: number, hour: number, minute = 0): string {
  return `${shanghaiDay(dayOffset)}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+08:00`
}

/**
 * 数据统计（迁移 0023）：上报幂等、时钟偏差按接收时间切日、时区切日、补报重算、
 * 时长封顶、热门点位/设备位/语言分布、导出审计、权限（viewer/publisher 只读）与数据范围。
 */
describe.skipIf(!hasTestDatabase())('数据统计（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let client: ZhijingClient
  let service: InsightService
  let principal: Principal = adminPrincipal()
  const ids = {} as Record<
    | 'project'
    | 'project2'
    | 'space'
    | 'poi'
    | 'slot'
    | 'slot2'
    | 'slot3'
    | 'device'
    | 'device2'
    | 'device3',
    string
  >

  const ev = (
    type: string,
    sessionId: string,
    occurredAt: string,
    extra: Record<string, unknown> = {},
  ) => ({
    id: uuidv7(),
    type,
    sessionId,
    lang: 'zh-Hans',
    releaseSeq: 3,
    occurredAt,
    objectId: null,
    durationMs: null,
    completed: null,
    toLang: null,
    ...extra,
  })

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query('insert into tenants (id, name, slug, features) values ($1, $2, $3, $4)', [
      TENANT,
      'f1',
      'f1',
      ['core'],
    ])
    await admin.query('insert into users (id, email, display_name) values ($1, $2, $3)', [
      USER,
      'admin@example.test',
      '测试管理员',
    ])
    await admin.query(
      `insert into memberships (tenant_id, user_id, role_key, data_scope, status)
       values ($1, $2, 'tenant.admin', '{"kind":"all","projectIds":[],"regions":[]}', 'active')`,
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
    ids.slot = await one(
      `insert into device_slots (tenant_id, project_id, name) values ($1, $2, '游客中心 01') returning id`,
      [TENANT, ids.project],
    )
    ids.slot2 = await one(
      `insert into device_slots (tenant_id, project_id, name) values ($1, $2, '东门 02') returning id`,
      [TENANT, ids.project],
    )
    ids.device = await one(
      `insert into devices (tenant_id, project_id, name, slot_id) values ($1, $2, '测试终端 01', $3) returning id`,
      [TENANT, ids.project, ids.slot],
    )
    ids.project2 = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '补报景区', 'TST2', 'active', 'scenic', '{zh-Hans}') returning id`,
      [TENANT],
    )
    ids.slot3 = await one(
      `insert into device_slots (tenant_id, project_id, name) values ($1, $2, '补报终端位') returning id`,
      [TENANT, ids.project2],
    )
    ids.device3 = await one(
      `insert into devices (tenant_id, project_id, name, slot_id) values ($1, $2, '补报终端', $3) returning id`,
      [TENANT, ids.project2, ids.slot3],
    )
    ids.device2 = await one(
      `insert into devices (tenant_id, project_id, name, slot_id) values ($1, $2, '测试终端 02', $3) returning id`,
      [TENANT, ids.project, ids.slot2],
    )

    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    service = new InsightService({ db })
    const instance = await buildApp({
      logger: false,
      insight: service,
      resolvePrincipal: () => principal,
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

  const s1 = uuidv7()
  let batchACache: ReturnType<typeof buildBatchA> | null = null
  const buildBatchA = () => ({
    events: [
      ev('session.started', s1, shanghaiTime(0, 10, 0)),
      ev('poi.opened', s1, shanghaiTime(0, 10, 1), { objectId: ids.poi }),
      ev('narration.played', s1, shanghaiTime(0, 10, 3), { objectId: ids.poi, completed: true }),
      ev('narration.played', s1, shanghaiTime(0, 10, 5), { objectId: ids.poi, completed: false }),
      ev('route.generated', s1, shanghaiTime(0, 10, 6), { objectId: ids.poi }),
      ev('qr.handoff', s1, shanghaiTime(0, 10, 7), { objectId: ids.poi }),
      ev('notice.opened', s1, shanghaiTime(0, 10, 8), { objectId: 'notice-1' }),
      ev('assist.requested', s1, shanghaiTime(0, 10, 9)),
      ev('language.changed', s1, shanghaiTime(0, 10, 10), { toLang: 'en' }),
      ev('session.ended', s1, shanghaiTime(0, 10, 10), { durationMs: 600_000 }),
    ],
  })
  const batchA = () => (batchACache ??= buildBatchA())

  it('上报幂等：同批重发不重复计数', async () => {
    const first = await service.ingestBatch(TENANT, ids.device, batchA() as never)
    expect(first.inserted).toBe(10)
    const again = await service.ingestBatch(TENANT, ids.device, batchA() as never)
    expect(again.inserted).toBe(0)
    expect(again.duplicates).toBe(10)
  })

  it('汇总与概览：使用次数、平均停留、听完率、语言分布', async () => {
    await service.maintain([TENANT])
    const o = await client.insight.overview({
      projectId: ids.project,
      from: shanghaiDay(0),
      to: shanghaiDay(0),
    })
    expect(o.sessions).toBe(1)
    expect(o.endedSessions).toBe(1)
    expect(o.avgSessionMs).toBe(600_000)
    expect(o.poiOpens).toBe(1)
    expect(o.narrationPlays).toBe(2)
    expect(o.narrationCompleted).toBe(1)
    expect(o.completionRate).toBe(0.5)
    expect(o.routes).toBe(1)
    expect(o.qrHandoffs).toBe(1)
    expect(o.assistRequests).toBe(1)
    expect(o.noticeOpens).toBe(1)
    expect(o.languages).toEqual([{ lang: 'zh-Hans', sessions: 1 }])
  })

  it('时区切日：上海时间 00:30 的事件算今天，不算昨天', async () => {
    const s3 = uuidv7()
    await service.ingestBatch(TENANT, ids.device, {
      events: [ev('session.started', s3, shanghaiTime(0, 0, 30))],
    } as never)
    await service.maintain([TENANT])
    const trend = await client.insight.trend({
      projectId: ids.project,
      from: shanghaiDay(-1),
      to: shanghaiDay(0),
      granularity: 'day',
    })
    expect(trend.buckets.find((b) => b.bucket === shanghaiDay(-1))?.sessions).toBe(0)
    expect(trend.buckets.find((b) => b.bucket === shanghaiDay(0))?.sessions).toBe(2)
  })

  it('时钟偏差超 24 小时：按接收时间切日', async () => {
    const s4 = uuidv7()
    await service.ingestBatch(TENANT, ids.device, {
      events: [ev('session.started', s4, shanghaiTime(-10, 10, 0))],
    } as never)
    await service.maintain([TENANT])
    const trend = await client.insight.trend({
      projectId: ids.project,
      from: shanghaiDay(-10),
      to: shanghaiDay(0),
      granularity: 'day',
    })
    expect(trend.buckets.find((b) => b.bucket === shanghaiDay(-10))?.sessions).toBe(0)
    expect(trend.buckets.find((b) => b.bucket === shanghaiDay(0))?.sessions).toBe(3)
  })

  it('补报重算：旧事件（24 小时内）晚到后按其发生日重算', async () => {
    const s2 = uuidv7()
    // 20 小时前开始、5 分钟会话；若起止跨上海日界（如 19:55–20:00 运行），整体前移 10 分钟，保证同一天且仍在 24 小时内
    const shDay = (d: Date) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(d)
    let start = new Date(Date.now() - 20 * 3600_000)
    if (shDay(start) !== shDay(new Date(start.getTime() + 300_000))) {
      start = new Date(start.getTime() - 600_000)
    }
    const end = new Date(start.getTime() + 300_000)
    await service.ingestBatch(TENANT, ids.device3, {
      events: [
        ev('session.started', s2, start.toISOString()),
        ev('session.ended', s2, end.toISOString(), { durationMs: 300_000 }),
      ],
    } as never)
    await service.maintain([TENANT])
    const day = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(start)
    const o = await client.insight.overview({
      projectId: ids.project2,
      from: day,
      to: day,
    })
    expect(o.sessions).toBe(1)
    expect(o.avgSessionMs).toBe(300_000)
  })

  it('时长封顶：5 小时的会话按 2 小时计', async () => {
    const s5 = uuidv7()
    await service.ingestBatch(TENANT, ids.device2, {
      events: [
        ev('session.started', s5, shanghaiTime(0, 9, 0)),
        ev('session.ended', s5, shanghaiTime(0, 14, 0), { durationMs: 5 * 3600_000 }),
      ],
    } as never)
    await service.maintain([TENANT])
    const o = await client.insight.overview({
      projectId: ids.project,
      from: shanghaiDay(0),
      to: shanghaiDay(0),
      slotId: ids.slot2,
    })
    expect(o.sessions).toBe(1)
    expect(o.avgSessionMs).toBe(2 * 3600_000)
  })

  it('热门点位与设备位对比、按小时分布', async () => {
    const top = await client.insight.topPois({
      projectId: ids.project,
      from: shanghaiDay(-1),
      to: shanghaiDay(0),
    })
    expect(top.items[0]).toMatchObject({
      poiId: ids.poi,
      name: '一号馆',
      opens: 1,
      narrationPlays: 2,
      narrationCompleted: 1,
      routes: 1,
    })
    const slots = await client.insight.slots({
      projectId: ids.project,
      from: shanghaiDay(-1),
      to: shanghaiDay(0),
    })
    expect(slots.items.find((s) => s.slotId === ids.slot)?.sessions).toBe(3)
    expect(slots.items.find((s) => s.slotId === ids.slot2)?.sessions).toBe(1)
    const hours = await client.insight.trend({
      projectId: ids.project,
      from: shanghaiDay(0),
      to: shanghaiDay(0),
      granularity: 'hour',
    })
    expect(hours.buckets).toHaveLength(24)
    expect(hours.buckets.find((b) => b.bucket === '10')?.sessions).toBeGreaterThanOrEqual(1)
    expect(hours.buckets.find((b) => b.bucket === '09')?.sessions).toBeGreaterThanOrEqual(1)
  })

  it('导出 CSV 记审计；viewer / publisher 能看不能导出', async () => {
    const out = await client.insight.exportCsv({
      projectId: ids.project,
      from: shanghaiDay(-1),
      to: shanghaiDay(0),
    })
    expect(out.csv).toContain('日期,使用次数')
    expect(out.csv).toContain(shanghaiDay(0))
    const db = createDatabase(pool)
    const audits = await withTenant(db, TENANT, async (tx) =>
      tx
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(eq(auditEvents.action, 'insight.exported' as never)),
    )
    expect(audits.length).toBe(1)

    principal = viewerPrincipal()
    const o = await client.insight.overview({
      projectId: ids.project,
      from: shanghaiDay(0),
      to: shanghaiDay(0),
    })
    expect(o.sessions).toBeGreaterThan(0)
    const deniedViewer = await client.insight
      .exportCsv({ projectId: ids.project, from: shanghaiDay(0), to: shanghaiDay(0) })
      .catch((e: unknown) => e)
    expect(toUserFacingError(deniedViewer).key).toBe('PERMISSION_DENIED')

    principal = publisherPrincipal()
    const deniedPublisher = await client.insight
      .exportCsv({ projectId: ids.project, from: shanghaiDay(0), to: shanghaiDay(0) })
      .catch((e: unknown) => e)
    expect(toUserFacingError(deniedPublisher).key).toBe('PERMISSION_DENIED')
    principal = adminPrincipal()
  })

  it('数据范围外与非法范围被拒', async () => {
    principal = createPrincipal({
      tenantId: TENANT,
      dataScope: { kind: 'projects', projectIds: [uuidv7()], regions: [] },
    })
    const notFound = await client.insight
      .overview({ projectId: ids.project, from: shanghaiDay(0), to: shanghaiDay(0) })
      .catch((e: unknown) => e)
    expect(toUserFacingError(notFound).key).toBe('PROJECT_NOT_FOUND')
    principal = adminPrincipal()
    const badRange = await client.insight
      .overview({ projectId: ids.project, from: shanghaiDay(0), to: shanghaiDay(-1) })
      .catch((e: unknown) => e)
    expect(toUserFacingError(badRange).key).toBe('INSIGHT_RANGE_INVALID')
  })

  it('原始事件 90 天清理：汇总保留、原始行删掉', async () => {
    const oldId = uuidv7()
    await admin.query(
      `insert into insight_events (id, tenant_id, project_id, device_id, slot_id, session_id, type, lang, occurred_at, received_at, eff_at, day)
       values ($1, $2, $3, $4, $5, $6, 'session.started', 'zh-Hans', now() - interval '100 days', now() - interval '100 days', now() - interval '100 days', (now() - interval '100 days')::date)`,
      [oldId, TENANT, ids.project, ids.device, ids.slot, uuidv7()],
    )
    const fresh = new InsightService({ db: createDatabase(pool) })
    const r = await fresh.maintain([TENANT])
    expect(r.cleaned).toBeGreaterThanOrEqual(1)
    const left = await admin.query('select count(*)::int as n from insight_events where id = $1', [
      oldId,
    ])
    expect(left.rows[0]?.n).toBe(0)
  })
})

import type { AddressInfo } from 'node:net'
import { createDatabase, createPool, PgIdempotencyStore } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { hashPassword } from 'better-auth/crypto'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { pino } from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { LogMessageChannel } from '../src/auth/channel.js'
import { Directory } from '../src/auth/directory.js'
import { AuthService } from '../src/auth/service.js'
import { CertificateMonitor } from '../src/modules/platform/certificate.js'
import { projectCodeFromName } from '../src/modules/platform/codes.js'
import { PlatformService } from '../src/modules/platform/service.pg.js'

const PLATFORM = '019a5d00-0000-7000-8000-000000000101'
const PLATFORM_USER = '019a5d00-0000-7000-8000-000000000109'
const EXISTING = '019a5d00-0000-7000-8000-000000000111'
const PLATFORM_LOGIN = 'platform@p.test'
const PLATFORM_PASSWORD = 'Platform-Pass-2026!'
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/
const CODE = /^[A-Z0-9-]{2,32}$/

interface Reply {
  status: number
  body: Record<string, unknown> & { code?: string; data?: Record<string, unknown> }
  cookies: string[]
}

/**
 * 平台开通客户二期的接口行为：
 * - 只给名称就能开通，单位标识由服务端生成且唯一；
 * - 显式传标识/短码照用，撞了才是 NAME_TAKEN；
 * - 管理员可留到后面；密码留空返回一次性密码，能直接登录；
 * - 平台可以给已有客户加项目/加管理员，自动短码同客户内唯一、幂等键只建一个。
 */
describe.skipIf(!hasTestDatabase())('平台开通客户：只填名称与后续加项目/管理员', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let baseUrl: string
  let token: string

  async function call(
    method: string,
    path: string,
    body?: unknown,
    options: { cookie?: string; idempotencyKey?: string } = {},
  ) {
    const headers: Record<string, string> = {}
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (options.cookie) headers.cookie = `zj_session=${options.cookie}`
    if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await response.text()
    return {
      status: response.status,
      body: text ? JSON.parse(text) : {},
      cookies: response.headers.getSetCookie(),
    } satisfies Reply
  }

  function cookieValue(reply: Reply): string {
    const raw = reply.cookies.find((c) => c.startsWith('zj_session='))
    if (!raw) throw new Error('响应里没有 zj_session')
    return decodeURIComponent(raw.slice('zj_session='.length).split(';')[0] as string)
  }

  async function login(identifier: string, password: string) {
    const reply = await call('POST', '/v1/auth/login', { identifier, password })
    expect(reply.status, JSON.stringify(reply.body)).toBe(200)
    return cookieValue(reply)
  }

  const create = (body: unknown) => call('POST', '/v1/platform/customers', body, { cookie: token })

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'zhijing_platform_customers' })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query(
      `insert into tenants (id, name, slug, kind, features)
       values ($1, '知径平台', 'platform', 'platform', '{release,ops,ai,voice,platform}')`,
      [PLATFORM],
    )
    await admin.query(
      `insert into users (id, email, display_name, password_hash) values ($1, $2, '平台管理员', $3)`,
      [PLATFORM_USER, PLATFORM_LOGIN, await hashPassword(PLATFORM_PASSWORD)],
    )
    await admin.query(
      `insert into memberships (tenant_id, user_id, role_key, status)
       values ($1, $2, 'platform.superadmin', 'active')`,
      [PLATFORM, PLATFORM_USER],
    )
    // 已有客户与项目：开通新客户不能动它
    await admin.query(
      `insert into tenants (id, name, slug, kind) values ($1, '老客户', 'existing-customer', 'customer')`,
      [EXISTING],
    )
    await admin.query(
      `insert into projects (tenant_id, name, code, status, kind)
       values ($1, '老项目', 'OLD-CODE', 'active', 'park')`,
      [EXISTING],
    )

    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const channel = new LogMessageChannel(pino({ level: 'silent' }))
    const auth = new AuthService({
      db,
      secret: 'test-secret-0123456789abcdef0123456789',
      adminUrl: 'http://admin.test',
      channel,
      ipAttemptsPerMinute: 1000,
    })
    app = await buildApp({
      logger: false,
      auth,
      directory: new Directory(db, auth),
      idempotency: new PgIdempotencyStore(db),
      platform: new PlatformService({
        db,
        version: 'test',
        ttsEdgeUrl: null,
        storageEnv: {},
        certificate: new CertificateMonitor({
          adminUrl: 'http://localhost:5173',
          apiPublicUrl: 'http://localhost:3000',
          certFile: null,
        }),
      }),
    })
    await app.listen({ host: '127.0.0.1', port: 0 })
    baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    token = await login(PLATFORM_LOGIN, PLATFORM_PASSWORD)
  }, 90_000)

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('只给名称：开通成功，标识合法且唯一，不建管理员与项目', async () => {
    const first = await create({ name: '只填名字的客户' })
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    const one = first.body as {
      customer: { id: string; slug: string }
      projectId: string | null
      adminCreated: boolean
      generatedPassword: string | null
    }
    expect(one.customer.slug).toMatch(SLUG)
    expect(one.projectId).toBeNull()
    expect(one.adminCreated).toBe(false)
    expect(one.generatedPassword).toBeNull()

    const second = await create({ name: '只填名字的客户' })
    expect(second.status, JSON.stringify(second.body)).toBe(200)
    const two = second.body as { customer: { id: string; slug: string } }
    expect(two.customer.slug).toMatch(SLUG)
    expect(two.customer.slug).not.toBe(one.customer.slug)
    // 同名第二次：自动加 -2
    expect(two.customer.slug).toBe(`${one.customer.slug}-2`)

    const members = await admin.query<{ count: string }>(
      `select count(*) from memberships where tenant_id = $1`,
      [one.customer.id],
    )
    expect(members.rows[0]?.count).toBe('0')
    const projects = await admin.query<{ count: string }>(
      `select count(*) from projects where tenant_id = $1`,
      [one.customer.id],
    )
    expect(projects.rows[0]?.count).toBe('0')
  })

  it('可读标识：中文取拼音首字母，中文加数字保留数字', async () => {
    const reply = await create({ name: '验收视口390客户' })
    expect(reply.status, JSON.stringify(reply.body)).toBe(200)
    expect((reply.body as { customer: { slug: string } }).customer.slug).toBe('yssk390kh')

    // 生僻字不在首字母表里：退回 c- + 随机，仍然合法
    const rare = await create({ name: '龘' })
    expect(rare.status, JSON.stringify(rare.body)).toBe(200)
    expect((rare.body as { customer: { slug: string } }).customer.slug).toMatch(/^c-[a-z2-7]{6}$/)
  })

  it('旧的全量传参照旧可用：显式标识、管理员与第一个项目都照用', async () => {
    const reply = await create({
      name: '显式开通的客户',
      slug: 'explicit-customer',
      features: ['release', 'voice'],
      admin: {
        identifier: 'explicit-admin@zj.test',
        displayName: '显式管理员',
        password: 'Explicit-Pass-2026',
      },
      project: { name: '显式项目', code: 'EX-CODE', shortName: '显式', kind: 'park' },
    })
    expect(reply.status, JSON.stringify(reply.body)).toBe(200)
    const body = reply.body as {
      customer: { id: string; slug: string }
      projectId: string
      adminCreated: boolean
      generatedPassword: string | null
    }
    expect(body.customer.slug).toBe('explicit-customer')
    expect(body.projectId).toBeTruthy()
    expect(body.adminCreated).toBe(true)
    expect(body.generatedPassword).toBeNull()

    const project = await admin.query<{ code: string; short_name: string }>(
      `select code, short_name from projects where id = $1`,
      [body.projectId],
    )
    expect(project.rows[0]).toEqual({ code: 'EX-CODE', short_name: '显式' })
    // 显式密码照用
    await login('explicit-admin@zj.test', 'Explicit-Pass-2026')

    // 显式标识撞了才报 NAME_TAKEN
    const dup = await create({ name: '撞标识的客户', slug: 'explicit-customer' })
    expect(dup.status).toBe(409)
    expect(dup.body.code).toBe('NAME_TAKEN')

    // 同一客户内显式短码撞了同样报 NAME_TAKEN
    const dupCode = await call(
      'POST',
      `/v1/platform/customers/${body.customer.id}/projects`,
      { name: '撞短码的项目', code: 'EX-CODE' },
      { cookie: token },
    )
    expect(dupCode.status).toBe(409)
    expect(dupCode.body.code).toBe('NAME_TAKEN')
  })

  it('密码留空：返回一次性密码，能用它登录；不留明文', async () => {
    const reply = await create({
      name: '自动密码客户',
      admin: { identifier: 'auto-pass@zj.test' },
    })
    expect(reply.status, JSON.stringify(reply.body)).toBe(200)
    const body = reply.body as {
      customer: { id: string }
      adminCreated: boolean
      generatedPassword: string
    }
    expect(body.adminCreated).toBe(true)
    expect(body.generatedPassword).toHaveLength(16)
    // 能登录（不把密码写进断言输出）
    await login('auto-pass@zj.test', body.generatedPassword)
    const hash = await admin.query<{ password_hash: string }>(
      `select password_hash from users where email = 'auto-pass@zj.test'`,
    )
    expect(hash.rows[0]?.password_hash ?? '').not.toContain(body.generatedPassword)
  })

  it('给已有客户加管理员：账号已存在时只加成员资格、不改密码', async () => {
    const created = await create({ name: '加管理员的客户' })
    const customerId = (created.body as { customer: { id: string } }).customer.id

    const first = await call(
      'POST',
      `/v1/platform/customers/${customerId}/admins`,
      { identifier: 'shared-admin@zj.test', displayName: '共享管理员' },
      { cookie: token },
    )
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    const firstBody = first.body as { adminCreated: boolean; generatedPassword: string }
    expect(firstBody.adminCreated).toBe(true)
    expect(firstBody.generatedPassword).toHaveLength(16)
    await login('shared-admin@zj.test', firstBody.generatedPassword)

    // 授权操作要留痕：目标是被加的客户，after 里不放密码
    const audit = await admin.query<{ after: Record<string, unknown> }>(
      `select after from audit_events
       where tenant_id = $1 and action = 'platform.customer.admin_added' and target_id = $2
       order by id desc limit 1`,
      [PLATFORM, customerId],
    )
    expect(audit.rows[0]?.after).toMatchObject({
      userId: expect.any(String),
      account: 'shared-admin@zj.test',
      adminCreated: true,
    })
    expect(JSON.stringify(audit.rows[0]?.after)).not.toContain(firstBody.generatedPassword)

    // 同一账号加到另一个客户：不新建账号、密码不变
    const other = await create({ name: '另一个客户' })
    const otherId = (other.body as { customer: { id: string } }).customer.id
    const again = await call(
      'POST',
      `/v1/platform/customers/${otherId}/admins`,
      { identifier: 'shared-admin@zj.test' },
      { cookie: token },
    )
    expect(again.status, JSON.stringify(again.body)).toBe(200)
    expect(again.body.adminCreated).toBe(false)
    expect(again.body.generatedPassword).toBeNull()
    await login('shared-admin@zj.test', firstBody.generatedPassword)

    const againAudit = await admin.query<{ after: Record<string, unknown> }>(
      `select after from audit_events
       where tenant_id = $1 and action = 'platform.customer.admin_added' and target_id = $2
       order by id desc limit 1`,
      [PLATFORM, otherId],
    )
    expect(againAudit.rows[0]?.after).toMatchObject({
      account: 'shared-admin@zj.test',
      adminCreated: false,
    })
    expect(JSON.stringify(againAudit.rows[0]?.after)).not.toContain(firstBody.generatedPassword)
  })

  it('给客户建项目：只给名称，短码自动且同客户内唯一，简称取名称前 12 字', async () => {
    const created = await create({ name: '建项目的客户' })
    const customerId = (created.body as { customer: { id: string } }).customer.id
    const name = '一二三四五六七八九十十一十二十三'
    const first = await call(
      'POST',
      `/v1/platform/customers/${customerId}/projects`,
      { name },
      { cookie: token },
    )
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    const one = first.body as { projectId: string; code: string; shortName: string }
    expect(one.code).toMatch(CODE)
    expect(one.code).toBe(projectCodeFromName(name))
    expect(one.shortName).toBe('一二三四五六七八九十十一')

    const second = await call(
      'POST',
      `/v1/platform/customers/${customerId}/projects`,
      { name: '第二个项目' },
      { cookie: token },
    )
    expect(second.status, JSON.stringify(second.body)).toBe(200)
    const two = second.body as { code: string }
    expect(two.code).toMatch(CODE)
    expect(two.code).not.toBe(one.code)

    // 客户详情带上这两个项目
    const detail = await call('GET', `/v1/platform/customers/${customerId}`, undefined, {
      cookie: token,
    })
    expect(detail.status, JSON.stringify(detail.body)).toBe(200)
    const d = detail.body as {
      projects: Array<{ id: string; code: string }>
      members: unknown[]
    }
    const secondId = (second.body as { projectId: string }).projectId
    expect(d.projects.map((p) => p.id).sort()).toEqual([one.projectId, secondId].sort())
    expect(d.members).toHaveLength(0)
  })

  it('生僻字项目名取不到可读短码：退回 P- + 随机', async () => {
    const created = await create({ name: '生僻字短码客户' })
    const customerId = (created.body as { customer: { id: string } }).customer.id
    const reply = await call(
      'POST',
      `/v1/platform/customers/${customerId}/projects`,
      { name: '龘' },
      { cookie: token },
    )
    expect(reply.status, JSON.stringify(reply.body)).toBe(200)
    expect((reply.body as { code: string }).code).toMatch(/^P-[A-Z2-7]{6}$/)
  })

  it('幂等键重复只建一个项目', async () => {
    const created = await create({ name: '幂等建项目客户' })
    const customerId = (created.body as { customer: { id: string } }).customer.id
    const key = 'idem-project-0001'
    const body = { name: '幂等项目' }
    const a = await call('POST', `/v1/platform/customers/${customerId}/projects`, body, {
      cookie: token,
      idempotencyKey: key,
    })
    const b = await call('POST', `/v1/platform/customers/${customerId}/projects`, body, {
      cookie: token,
      idempotencyKey: key,
    })
    expect(a.status, JSON.stringify(a.body)).toBe(200)
    expect(b.status, JSON.stringify(b.body)).toBe(200)
    expect((a.body as { projectId: string }).projectId).toBe(
      (b.body as { projectId: string }).projectId,
    )
    const count = await admin.query<{ count: string }>(
      `select count(*) from projects where tenant_id = $1 and deleted_at is null`,
      [customerId],
    )
    expect(count.rows[0]?.count).toBe('1')
  })

  /** 幂等表里不能出现一次性明文密码 */
  async function expectNoStoredPassword(password: string) {
    const rows = await admin.query<{ count: string }>(
      `select count(*) from idempotency_keys where response::text like '%' || $1 || '%'`,
      [password],
    )
    expect(rows.rows[0]?.count).toBe('0')
  }

  it('开通客户的一次性密码不落幂等表：同键重放返回 null，第一次的密码仍能登录', async () => {
    const key = 'idem-pass-customer-01'
    const body = { name: '幂等密码客户', admin: { identifier: 'idem-pass-customer@zj.test' } }
    const first = await call('POST', '/v1/platform/customers', body, {
      cookie: token,
      idempotencyKey: key,
    })
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    const password = (first.body as { generatedPassword: string }).generatedPassword
    expect(password).toHaveLength(16)
    await expectNoStoredPassword(password)
    // 白名单按契约过程名匹配：库里记的正是这个操作
    const operation = await admin.query<{ operation: string }>(
      `select operation from idempotency_keys where operation = 'platform.createCustomer' limit 1`,
    )
    expect(operation.rows[0]?.operation).toBe('platform.createCustomer')

    // 同一个键重放：结果照回放，但密码不再给第二次
    const replay = await call('POST', '/v1/platform/customers', body, {
      cookie: token,
      idempotencyKey: key,
    })
    expect(replay.status, JSON.stringify(replay.body)).toBe(200)
    expect(replay.body.generatedPassword).toBeNull()
    await expectNoStoredPassword(password)

    // 第一次返回的密码仍能登录
    await login('idem-pass-customer@zj.test', password)
  })

  it('加管理员的一次性密码不落幂等表：同键重放返回 null，第一次的密码仍能登录', async () => {
    const created = await create({ name: '幂等密码管理员客户' })
    const customerId = (created.body as { customer: { id: string } }).customer.id
    const key = 'idem-pass-admin-01'
    const body = { identifier: 'idem-pass-admin@zj.test' }
    const first = await call('POST', `/v1/platform/customers/${customerId}/admins`, body, {
      cookie: token,
      idempotencyKey: key,
    })
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    const password = (first.body as { generatedPassword: string }).generatedPassword
    expect(password).toHaveLength(16)
    await expectNoStoredPassword(password)
    const operation = await admin.query<{ operation: string }>(
      `select operation from idempotency_keys where operation = 'platform.createCustomerAdmin' limit 1`,
    )
    expect(operation.rows[0]?.operation).toBe('platform.createCustomerAdmin')

    const replay = await call('POST', `/v1/platform/customers/${customerId}/admins`, body, {
      cookie: token,
      idempotencyKey: key,
    })
    expect(replay.status, JSON.stringify(replay.body)).toBe(200)
    expect(replay.body.generatedPassword).toBeNull()
    await expectNoStoredPassword(password)

    await login('idem-pass-admin@zj.test', password)
  })

  it('客户身份调平台接口被拒；已有客户与项目不受影响', async () => {
    const created = await create({ name: '越权测试客户' })
    const customerId = (created.body as { customer: { id: string } }).customer.id
    const adminReply = await call(
      'POST',
      `/v1/platform/customers/${customerId}/admins`,
      { identifier: 'customer-caller@zj.test' },
      { cookie: token },
    )
    const customerToken = await login(
      'customer-caller@zj.test',
      (adminReply.body as { generatedPassword: string }).generatedPassword,
    )
    const denied = await call(
      'POST',
      `/v1/platform/customers/${customerId}/projects`,
      { name: '越权项目' },
      { cookie: customerToken },
    )
    expect(denied.status).toBe(403)

    const existing = await admin.query<{ name: string; code: string; slug: string }>(
      `select p.name, p.code, t.slug from projects p join tenants t on t.id = p.tenant_id where p.tenant_id = $1`,
      [EXISTING],
    )
    expect(existing.rows).toEqual([{ name: '老项目', code: 'OLD-CODE', slug: 'existing-customer' }])
  })
})

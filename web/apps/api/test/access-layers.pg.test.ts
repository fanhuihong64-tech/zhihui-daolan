import type { AddressInfo } from 'node:net'
import { sessionSchema } from '@zhijing/contract'
import { createDatabase, createPool } from '@zhijing/db'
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
import { PgAssetRepository } from '../src/modules/content/repository.pg.js'
import { PgDeviceRepository } from '../src/modules/device/repository.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000d1'
const TENANT_P = '019a5d00-0000-7000-8000-0000000000d9'
// 测试口令只在本测试库里存在，用完即删
const PASSWORD = 'Ink-Wash-2026!'

interface Reply {
  status: number
  body: Record<string, unknown> & { code?: string; data?: Record<string, unknown> }
  cookies: string[]
}

/**
 * 二期 2B：系统层与项目层分开。
 * - 系统管理员（tenant.admin）登录落在系统层，可以进任意项目、再返回系统。
 * - 项目管理员（project.admin）只有项目级权限：登录直接落到自己的项目，调系统级接口被拒，
 *   进入范围外的项目被拒，项目列表只含自己的。
 * - 只读成员（tenant.viewer）同样没有系统层访问权。
 */
describe.skipIf(!hasTestDatabase())('系统层与项目层（访问视图、进入项目、返回系统、越权）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let baseUrl: string
  const projects: Record<'a1' | 'a2' | 'b1', string> = { a1: '', a2: '', b1: '' }
  const devices: Record<'a1' | 'a2', string> = { a1: '', a2: '' }
  const channel = new LogMessageChannel(pino({ level: 'silent' }))

  async function call(method: string, path: string, body?: unknown, cookie?: string) {
    const headers: Record<string, string> = {}
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (cookie) headers.cookie = `zj_session=${cookie}`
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

  async function login(identifier: string, password = PASSWORD) {
    const reply = await call('POST', '/v1/auth/login', { identifier, password })
    expect(reply.status, JSON.stringify(reply.body)).toBe(200)
    return cookieValue(reply)
  }

  async function sessionOf(token: string) {
    const reply = await call('GET', '/v1/auth/session', undefined, token)
    expect(reply.status, JSON.stringify(reply.body)).toBe(200)
    return sessionSchema.parse(reply.body)
  }

  async function addUser(email: string, roleKey: string, dataScope: unknown) {
    const hash = await hashPassword(PASSWORD)
    const { rows } = await admin.query<{ id: string }>(
      `insert into users (email, display_name, password_hash) values ($1, $2, $3) returning id`,
      [email, email.split('@')[0], hash],
    )
    const userId = rows[0]?.id as string
    await admin.query(
      `insert into memberships (tenant_id, user_id, role_key, data_scope) values ($1, $2, $3, $4)`,
      [TENANT, userId, roleKey, JSON.stringify(dataScope)],
    )
    return userId
  }

  const projectScope = (...ids: string[]) => ({ kind: 'projects', projectIds: ids, regions: [] })
  const allScope = { kind: 'all', projectIds: [], regions: [] }

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'zhijing_access' })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    // 功能包全开，保证项目管理员拿到完整的项目级权限（release / ops / ai / voice 不被套餐过滤掉）
    await admin.query(
      `insert into tenants (id, name, slug, kind, features)
       values ($1, '访问层测试', 'access-layers', 'customer', '{release,ops,ai,voice}')`,
      [TENANT],
    )
    await admin.query(
      `insert into tenants (id, name, slug, kind) values ($1, '平台方', 'access-platform', 'platform')`,
      [TENANT_P],
    )
    const one = async (text: string, values: unknown[]) =>
      (await admin.query<{ id: string }>(text, values)).rows[0]?.id as string
    projects.a1 = await one(
      `insert into projects (tenant_id, name, code, status) values ($1, '甲项目', 'ACC-A1', 'active') returning id`,
      [TENANT],
    )
    projects.a2 = await one(
      `insert into projects (tenant_id, name, code, status) values ($1, '乙项目', 'ACC-A2', 'active') returning id`,
      [TENANT],
    )
    projects.b1 = await one(
      `insert into projects (tenant_id, name, code, status) values ($1, '丙项目', 'ACC-B1', 'active') returning id`,
      [TENANT],
    )
    devices.a1 = await one(
      `insert into devices (tenant_id, project_id, name) values ($1, $2, '甲设备') returning id`,
      [TENANT, projects.a1],
    )
    devices.a2 = await one(
      `insert into devices (tenant_id, project_id, name) values ($1, $2, '乙设备') returning id`,
      [TENANT, projects.a2],
    )

    await addUser('sysadmin@c.test', 'tenant.admin', allScope)
    await addUser('pm-single@c.test', 'project.admin', projectScope(projects.a1))
    await addUser('pm-multi@c.test', 'project.admin', projectScope(projects.a1, projects.a2))
    await addUser('viewer@c.test', 'tenant.viewer', allScope)

    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const auth = new AuthService({
      db,
      secret: 'test-secret-0123456789abcdef0123456789',
      adminUrl: 'http://admin.test',
      channel,
      ipAttemptsPerMinute: 1000,
    })
    const assets = new PgAssetRepository(db)
    app = await buildApp({
      logger: false,
      projects: new PgProjectRepository(db),
      spaces: new PgSpaceRepository(db, assets),
      devices: new PgDeviceRepository(db),
      assets,
      auth,
      directory: new Directory(db, auth),
    })
    await app.listen({ host: '127.0.0.1', port: 0 })
    baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  }, 60_000)

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('系统管理员：登录落在系统层；能进项目、能返回系统，访问视图随会话变化', async () => {
    const token = await login('sysadmin@c.test')
    const session = await sessionOf(token)
    expect(session.access?.level).toBe('system')
    expect(session.access?.canEnterSystem).toBe(true)
    expect(session.access?.activeProjectId).toBeNull()
    expect(session.access?.landing).toEqual({ kind: 'system' })
    expect(session.access?.projects.map((p) => p.id).sort()).toEqual(
      [projects.a1, projects.a2, projects.b1].sort(),
    )
    expect(session.access?.projects.every((p) => p.roleKey === 'tenant.admin')).toBe(true)

    const entered = await call('POST', '/v1/auth/enter-project', { projectId: projects.a2 }, token)
    expect(entered.status, JSON.stringify(entered.body)).toBe(200)
    expect(entered.body.access).toMatchObject({
      level: 'project',
      canEnterSystem: true,
      activeProjectId: projects.a2,
      landing: { kind: 'system' },
    })
    // 进入项目后服务端记住当前项目（GET session 一致）
    expect((await sessionOf(token)).access?.activeProjectId).toBe(projects.a2)

    // 系统级接口在项目层照样能调：层级闸看的是系统级权限，不是「现在在哪一层」
    expect((await call('GET', '/v1/members', undefined, token)).status).toBe(200)

    const back = await call('POST', '/v1/auth/enter-system', {}, token)
    expect(back.status, JSON.stringify(back.body)).toBe(200)
    expect(back.body.access).toMatchObject({
      level: 'system',
      canEnterSystem: true,
      activeProjectId: null,
    })

    // 进入不存在的项目：403，错误码明确
    const missing = await call(
      'POST',
      '/v1/auth/enter-project',
      { projectId: '019a5d00-0000-7000-8000-0000000000ff' },
      token,
    )
    expect(missing.status).toBe(403)
    expect(missing.body.code).toBe('PROJECT_ACCESS_DENIED')

    const audit = await admin.query<{ action: string }>(
      `select action from audit_events where tenant_id = $1 order by id`,
      [TENANT],
    )
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['auth.project.entered', 'auth.system.entered']),
    )
  })

  it('项目管理员（单项目）：登录直接落到自己的项目，没有系统层访问权', async () => {
    const token = await login('pm-single@c.test')
    const session = await sessionOf(token)
    expect(session.role.key).toBe('project.admin')
    expect(session.access).toMatchObject({
      level: 'project',
      canEnterSystem: false,
      activeProjectId: projects.a1,
      landing: { kind: 'project', projectId: projects.a1 },
    })
    expect(session.access?.projects).toEqual([
      { id: projects.a1, name: '甲项目', roleKey: 'project.admin' },
    ])
    // 项目级权限点生效（套餐全开），系统级权限点一个都没有
    expect(session.permissions).toContain('space.poi.create')
    expect(session.permissions).toContain('release.version.publish')
    expect(session.permissions).not.toContain('identity.member.read')
    expect(session.permissions).not.toContain('project.project.create')
    expect(session.permissions).not.toContain('content.voice.provider')

    // 返回系统：403
    const denied = await call('POST', '/v1/auth/enter-system', {}, token)
    expect(denied.status).toBe(403)
    expect(denied.body.code).toBe('SYSTEM_ACCESS_DENIED')

    // 调系统级接口：403。系统级路由要求系统级权限点，项目管理员一个都没有
    for (const [method, path] of [
      ['GET', '/v1/members'],
      ['GET', '/v1/roles'],
      ['GET', '/v1/audit-events'],
      ['POST', '/v1/roles'],
    ] as const) {
      const reply = await call(
        method,
        path,
        method === 'POST' ? { name: 'x', permissions: [] } : undefined,
        token,
      )
      expect(reply.status, `${method} ${path}`).toBe(403)
      expect(reply.body.code, `${method} ${path}`).toBe('PERMISSION_DENIED')
    }
    // 平台运营接口同样进不去（客户单位没开通 platform 功能包，报 FEATURE_NOT_ENABLED）
    const platformReply = await call('GET', '/v1/platform/customers', undefined, token)
    expect(platformReply.status).toBe(403)
    expect(['FEATURE_NOT_ENABLED', 'PERMISSION_DENIED']).toContain(platformReply.body.code)
  })

  it('项目管理员：项目列表与项目详情只含范围内；进范围外的项目被拒', async () => {
    const token = await login('pm-single@c.test')
    const list = await call('GET', '/v1/projects', undefined, token)
    expect(list.status, JSON.stringify(list.body)).toBe(200)
    expect((list.body.items as { id: string }[]).map((p) => p.id)).toEqual([projects.a1])
    expect((await call('GET', `/v1/projects/${projects.a2}`, undefined, token)).status).toBe(404)

    // 项目范围外的项目：空间 / 点位列表按项目不存在处理
    for (const path of ['/v1/spaces', '/v1/pois']) {
      const reply = await call('GET', `${path}?projectId=${projects.a2}`, undefined, token)
      expect(reply.status, path).toBe(404)
      expect(reply.body.code, path).toBe('PROJECT_NOT_FOUND')
    }
    // 范围内空列表：能读，不报错
    expect(
      (await call('GET', `/v1/spaces?projectId=${projects.a1}`, undefined, token)).status,
    ).toBe(200)

    // 设备列表按项目 + 数据范围过滤：问乙项目只会返回空
    const devicesOfA2 = await call('GET', `/v1/devices?projectId=${projects.a2}`, undefined, token)
    expect(devicesOfA2.status).toBe(200)
    expect((devicesOfA2.body.items as { id: string }[]).map((d) => d.id)).toEqual([])
    const devicesOfA1 = await call('GET', `/v1/devices?projectId=${projects.a1}`, undefined, token)
    expect((devicesOfA1.body.items as { id: string }[]).map((d) => d.id)).toEqual([devices.a1])

    // 进入范围外的项目：403（不是 404，明确告诉前端越权）
    const denied = await call('POST', '/v1/auth/enter-project', { projectId: projects.a2 }, token)
    expect(denied.status).toBe(403)
    expect(denied.body.code).toBe('PROJECT_ACCESS_DENIED')
    // 进入范围内：成功
    const allowed = await call('POST', '/v1/auth/enter-project', { projectId: projects.a1 }, token)
    expect(allowed.status, JSON.stringify(allowed.body)).toBe(200)
    expect(allowed.body.access).toMatchObject({
      level: 'project',
      activeProjectId: projects.a1,
    })
  })

  it('项目管理员（多项目）：记住上次进入的项目，下次登录直接落到那里', async () => {
    const token = await login('pm-multi@c.test')
    const first = await sessionOf(token)
    expect(first.access?.canEnterSystem).toBe(false)
    expect(first.access?.projects.map((p) => p.id).sort()).toEqual(
      [projects.a1, projects.a2].sort(),
    )
    expect(first.access?.landing?.kind).toBe('project')
    expect([projects.a1, projects.a2]).toContain(
      first.access?.landing?.kind === 'project' ? first.access.landing.projectId : '',
    )

    const entered = await call('POST', '/v1/auth/enter-project', { projectId: projects.a2 }, token)
    expect(entered.status, JSON.stringify(entered.body)).toBe(200)
    expect((await sessionOf(token)).access?.activeProjectId).toBe(projects.a2)

    // 重新登录：上次进入的乙项目成为落地层
    const again = await login('pm-multi@c.test')
    const landed = await sessionOf(again)
    expect(landed.access).toMatchObject({
      level: 'project',
      activeProjectId: projects.a2,
      landing: { kind: 'project', projectId: projects.a2 },
    })
  })

  it('只读成员：只有项目级权限，同样进不了系统层；项目范围按数据范围给', async () => {
    const token = await login('viewer@c.test')
    const session = await sessionOf(token)
    expect(session.access?.canEnterSystem).toBe(false)
    expect(session.access?.level).toBe('project')
    expect(session.access?.landing?.kind).toBe('project')
    // 数据范围 all：项目列表含全部三个项目
    expect(session.access?.projects.map((p) => p.id).sort()).toEqual(
      [projects.a1, projects.a2, projects.b1].sort(),
    )
    // 成员 / 角色 / 审计：403（只读角色没有系统级权限点）
    const members = await call('GET', '/v1/members', undefined, token)
    expect(members.status).toBe(403)
    expect(members.body.code).toBe('PERMISSION_DENIED')
    expect((await call('POST', '/v1/auth/enter-system', {}, token)).body.code).toBe(
      'SYSTEM_ACCESS_DENIED',
    )
    // 项目列表本身不受影响
    const projectsList = await call('GET', '/v1/projects', undefined, token)
    expect((projectsList.body.items as { id: string }[]).length).toBe(3)
  })

  it('旧角色行为不变：内容编辑仍能读写项目内容，但仍改不了系统设置', async () => {
    await addUser('editor@c.test', 'tenant.editor', projectScope(projects.a1))
    const token = await login('editor@c.test')
    const session = await sessionOf(token)
    expect(session.permissions).toContain('space.poi.create')
    expect(session.permissions).not.toContain('identity.member.read')
    expect(session.access?.canEnterSystem).toBe(false)
    expect((await call('GET', '/v1/projects', undefined, token)).status).toBe(200)
    expect((await call('GET', '/v1/members', undefined, token)).body.code).toBe('PERMISSION_DENIED')
  })
})

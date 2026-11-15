import type { AddressInfo } from 'node:net'
import { sessionSchema } from '@zhijing/contract'
import { createDatabase, createPool, ensureDevAdmin } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { hashPassword } from 'better-auth/crypto'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { pino } from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { LogMessageChannel } from '../src/auth/channel.js'
import { currentTotp } from '../src/auth/crypto.js'
import { Directory } from '../src/auth/directory.js'
import { AuthService } from '../src/auth/service.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'

const TENANT_A = '019a5d00-0000-7000-8000-0000000000f1'
const TENANT_B = '019a5d00-0000-7000-8000-0000000000f2'
const TENANT_C = '019a5d00-0000-7000-8000-0000000000f3'
const TENANT_P = '019a5d00-0000-7000-8000-0000000000f9'
// 测试口令只在本测试库里存在，用完即删
const PASSWORD = 'Ink-Wash-2026!'

interface Reply {
  status: number
  body: Record<string, unknown> & { code?: string; data?: Record<string, unknown> }
  cookies: string[]
}

describe.skipIf(!hasTestDatabase())(
  '身份与权限（登录、锁定、2FA、step-up、权限闸、数据范围、预览、审计）',
  () => {
    let database: TestDatabase
    let admin: pg.Client
    let pool: pg.Pool
    let app: FastifyInstance
    let baseUrl: string
    const channel = new LogMessageChannel(pino({ level: 'silent' }))
    const projectIds: string[] = []

    /** 发请求；cookie 为会话令牌（zj_session 的值）或完整 Cookie 头。 */
    async function call(method: string, path: string, body?: unknown, cookie?: string) {
      const headers: Record<string, string> = {}
      if (body !== undefined) headers['content-type'] = 'application/json'
      if (cookie) headers.cookie = cookie.includes('=') ? cookie : `zj_session=${cookie}`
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

    function cookieValue(reply: Reply, name: string): string {
      const raw = reply.cookies.find((c) => c.startsWith(`${name}=`))
      if (!raw) throw new Error(`响应里没有 ${name}`)
      return decodeURIComponent(raw.slice(name.length + 1).split(';')[0] as string)
    }

    async function login(identifier: string, password = PASSWORD) {
      const reply = await call('POST', '/v1/auth/login', { identifier, password })
      expect(reply.status, JSON.stringify(reply.body)).toBe(200)
      return cookieValue(reply, 'zj_session')
    }

    async function stepUp(token: string) {
      const reply = await call('POST', '/v1/auth/step-up', { password: PASSWORD }, token)
      expect(reply.status, JSON.stringify(reply.body)).toBe(200)
    }

    async function addUser(email: string, tenantId: string, roleKey: string, dataScope?: unknown) {
      const hash = await hashPassword(PASSWORD)
      const { rows } = await admin.query<{ id: string }>(
        `insert into users (email, display_name, password_hash) values ($1, $2, $3)
       on conflict (email) where email is not null do update set display_name = excluded.display_name
       returning id`,
        [email, email.split('@')[0], hash],
      )
      const userId = rows[0]?.id as string
      await admin.query(
        `insert into memberships (tenant_id, user_id, role_key, data_scope) values ($1, $2, $3, $4)`,
        [
          tenantId,
          userId,
          roleKey,
          JSON.stringify(dataScope ?? { kind: 'all', projectIds: [], regions: [] }),
        ],
      )
      return userId
    }

    beforeAll(async () => {
      database = await createTestDatabase({ prefix: 'zhijing_auth' })
      admin = new pg.Client({ connectionString: database.adminUrl })
      await admin.connect()
      for (const [id, slug, features] of [
        [TENANT_A, 'auth-a', '{release}'],
        [TENANT_B, 'auth-b', '{}'],
        [TENANT_C, 'auth-c', '{}'],
      ] as const) {
        await admin.query(
          `insert into tenants (id, name, slug, kind, features) values ($1, $2, $3, 'customer', $4)`,
          [id, `租户 ${slug}`, slug, features],
        )
      }
      for (const [name, code, region] of [
        ['甲项目', 'A-1', 'R1'],
        ['乙项目', 'A-2', 'R2'],
      ]) {
        const { rows } = await admin.query<{ id: string }>(
          `insert into projects (tenant_id, name, code, status, region) values ($1, $2, $3, 'active', $4) returning id`,
          [TENANT_A, name, code, region],
        )
        projectIds.push(rows[0]?.id as string)
      }
      await admin.query(
        `insert into projects (tenant_id, name, code, status) values ($1, '丙项目', 'B-1', 'active')`,
        [TENANT_B],
      )
      await admin.query(
        `insert into tenants (id, name, slug, kind) values ($1, '平台方', 'auth-platform', 'platform')`,
        [TENANT_P],
      )
      await ensureDevAdmin(admin, TENANT_A, { identifier: 'admin@a.test', password: PASSWORD })
      const adminId = (
        await admin.query<{ id: string }>(`select id from users where email = 'admin@a.test'`)
      ).rows[0]?.id
      await admin.query(
        `insert into memberships (tenant_id, user_id, role_key) values ($1, $2, 'tenant.viewer')`,
        [TENANT_B, adminId],
      )
      await addUser('viewer@a.test', TENANT_A, 'tenant.viewer')
      await addUser('locked@a.test', TENANT_A, 'tenant.viewer')
      // 平台超级管理员（同时是 B 的成员）与平台客服（只读代入）
      await addUser('owner@p.test', TENANT_P, 'platform.superadmin')
      await admin.query(
        `insert into memberships (tenant_id, user_id, role_key)
           select $1, id, 'tenant.viewer' from users where email = 'owner@p.test'`,
        [TENANT_B],
      )
      await addUser('support@p.test', TENANT_P, 'platform.support')
      // 平台客服同时是 B、C 两个客户单位的成员（登录落地：上次使用的客户单位）
      await addUser('dual@p.test', TENANT_P, 'platform.support')
      for (const tenantId of [TENANT_B, TENANT_C])
        await admin.query(
          `insert into memberships (tenant_id, user_id, role_key)
             select $1, id, 'tenant.viewer' from users where email = 'dual@p.test'`,
          [tenantId],
        )
      // 两个客户单位的成员、没有上次记录：落到第一个客户单位
      await addUser('both@a.test', TENANT_B, 'tenant.viewer')
      await addUser('scoped@a.test', TENANT_A, 'tenant.viewer', {
        kind: 'projects',
        projectIds: [projectIds[0]],
        regions: [],
      })
      await addUser('region@a.test', TENANT_A, 'tenant.viewer', {
        kind: 'regions',
        projectIds: [],
        regions: ['R2'],
      })

      pool = createPool({ url: database.appUrl })
      const db = createDatabase(pool)
      const auth = new AuthService({
        db,
        secret: 'test-secret-0123456789abcdef0123456789',
        adminUrl: 'http://admin.test',
        channel,
        ipAttemptsPerMinute: 1000,
      })
      app = await buildApp({
        logger: false,
        projects: new PgProjectRepository(db),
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

    it('未登录：受保护接口 401；没有任何默认身份', async () => {
      expect((await call('GET', '/v1/projects')).body.code).toBe('UNAUTHENTICATED')
      expect((await call('GET', '/v1/auth/session')).status).toBe(401)
      expect((await call('GET', '/v1/projects', undefined, 'not-a-real-token')).status).toBe(401)
    })

    it('登录：HttpOnly 会话 Cookie；会话里的权限点已按套餐过滤', async () => {
      const reply = await call('POST', '/v1/auth/login', {
        identifier: 'ADMIN@a.test',
        password: PASSWORD,
      })
      expect(reply.status).toBe(200)
      expect(reply.body.status).toBe('signed_in')
      const raw = reply.cookies.find((c) => c.startsWith('zj_session='))
      expect(raw).toMatch(/HttpOnly/)
      expect(raw).toMatch(/SameSite=Lax/)
      const session = sessionSchema.parse(
        (await call('GET', '/v1/auth/session', undefined, cookieValue(reply, 'zj_session'))).body,
      )
      expect(session.tenant.id).toBe(TENANT_A)
      expect(session.role.key).toBe('tenant.admin')
      expect(session.tenants.map((t) => t.id).sort()).toEqual([TENANT_A, TENANT_B].sort())
      expect(session.permissions).toContain('release.version.publish')
      // 租户 A 没开通 ops 功能包：客户管理员模板里有，但不生效
      expect(session.permissions).not.toContain('ops.ticket.manage')
    })

    it('密码错误：统一提示；连续 5 次锁定，锁定期内正确密码也进不去', async () => {
      const wrong = await call('POST', '/v1/auth/login', {
        identifier: 'nobody@a.test',
        password: 'x',
      })
      expect(wrong.body.code).toBe('INVALID_CREDENTIALS')
      for (let i = 1; i <= 4; i++) {
        const r = await call('POST', '/v1/auth/login', {
          identifier: 'locked@a.test',
          password: 'Wrong-pass-1',
        })
        expect(r.body.code).toBe('INVALID_CREDENTIALS')
      }
      const fifth = await call('POST', '/v1/auth/login', {
        identifier: 'locked@a.test',
        password: 'Wrong-pass-1',
      })
      expect(fifth.status).toBe(423)
      expect(fifth.body.code).toBe('ACCOUNT_LOCKED')
      const right = await call('POST', '/v1/auth/login', {
        identifier: 'locked@a.test',
        password: PASSWORD,
      })
      expect(right.body.code).toBe('ACCOUNT_LOCKED')
      expect(Number(right.body.data?.retryAfterSeconds)).toBeGreaterThan(0)
    })

    it('权限闸：只读角色看项目可以，看成员 403', async () => {
      const token = await login('viewer@a.test')
      expect((await call('GET', '/v1/projects', undefined, token)).status).toBe(200)
      const denied = await call('GET', '/v1/members', undefined, token)
      expect(denied.status).toBe(403)
      expect(denied.body.code).toBe('PERMISSION_DENIED')
      expect(denied.body.data?.permission).toBe('identity.member.read')
    })

    it('数据范围：指定项目 / 指定区域只看得到范围内的项目', async () => {
      const scoped = await login('scoped@a.test')
      const list = await call('GET', '/v1/projects', undefined, scoped)
      expect((list.body.items as { id: string }[]).map((p) => p.id)).toEqual([projectIds[0]])
      expect((await call('GET', `/v1/projects/${projectIds[1]}`, undefined, scoped)).status).toBe(
        404,
      )

      const region = await login('region@a.test')
      const byRegion = await call('GET', '/v1/projects', undefined, region)
      expect((byRegion.body.items as { id: string }[]).map((p) => p.id)).toEqual([projectIds[1]])
    })

    it('step-up：敏感操作先要二次验证；授权不能超出自己', async () => {
      const token = await login('admin@a.test')
      const body = { name: '巡检员', permissions: ['project.project.read', 'device.unit.read'] }
      expect((await call('POST', '/v1/roles', body, token)).body.code).toBe('STEP_UP_REQUIRED')
      const bad = await call('POST', '/v1/auth/step-up', { password: 'Wrong-pass-1' }, token)
      expect(bad.body.code).toBe('INVALID_CREDENTIALS')
      await stepUp(token)
      const created = await call('POST', '/v1/roles', body, token)
      expect(created.status, JSON.stringify(created.body)).toBe(200)
      expect(created.body.builtIn).toBe(false)
      const exceeding = await call(
        'POST',
        '/v1/roles',
        { name: '越权', permissions: ['platform.tenant.manage'] },
        token,
      )
      expect(exceeding.body.code).toBe('GRANT_EXCEEDS_OWN')
      const roles = await call('GET', '/v1/roles', undefined, token)
      const keys = (roles.body.items as { key: string }[]).map((r) => r.key)
      expect(keys).toContain('tenant.admin')
      expect(keys.some((k) => k.startsWith('platform.'))).toBe(false)
    })

    it('双因素：绑定、恢复码、登录第二步', async () => {
      const token = await login('viewer@a.test')
      await stepUp(token)
      const setup = await call('POST', '/v1/auth/two-factor/setup', {}, token)
      expect(setup.status).toBe(200)
      const secret = setup.body.secret as string
      expect(setup.body.otpauthUrl).toMatch(/^otpauth:\/\/totp\//)
      expect(
        (await call('POST', '/v1/auth/two-factor/enable', { code: '000000' }, token)).body.code,
      ).toBe('INVALID_TWO_FACTOR_CODE')
      const enabled = await call(
        'POST',
        '/v1/auth/two-factor/enable',
        { code: await currentTotp(secret) },
        token,
      )
      const codes = enabled.body.recoveryCodes as string[]
      expect(codes).toHaveLength(10)

      const first = await call('POST', '/v1/auth/login', {
        identifier: 'viewer@a.test',
        password: PASSWORD,
      })
      expect(first.body.status).toBe('two_factor_required')
      expect(first.cookies.some((c) => c.startsWith('zj_session='))).toBe(false)
      const challenge = `zj_2fa=${encodeURIComponent(cookieValue(first, 'zj_2fa'))}`
      const wrong = await call('POST', '/v1/auth/login/two-factor', { code: '000000' }, challenge)
      expect(wrong.body.code).toBe('INVALID_TWO_FACTOR_CODE')
      const ok = await call(
        'POST',
        '/v1/auth/login/two-factor',
        { code: await currentTotp(secret) },
        challenge,
      )
      expect(ok.body.status).toBe('signed_in')
      // 挑战用过即作废
      expect(
        (
          await call(
            'POST',
            '/v1/auth/login/two-factor',
            { code: await currentTotp(secret) },
            challenge,
          )
        ).status,
      ).toBe(400)

      // 恢复码只能用一次
      for (const expected of ['signed_in', 'INVALID_TWO_FACTOR_CODE']) {
        const again = await call('POST', '/v1/auth/login', {
          identifier: 'viewer@a.test',
          password: PASSWORD,
        })
        const c = `zj_2fa=${encodeURIComponent(cookieValue(again, 'zj_2fa'))}`
        const r = await call('POST', '/v1/auth/login/two-factor', { recoveryCode: codes[0] }, c)
        expect(r.body.code ?? r.body.status).toBe(expected)
      }
    })

    it('切换租户：租户取自会话；不是成员的租户切不过去', async () => {
      const token = await login('admin@a.test')
      const switched = await call('POST', '/v1/auth/tenant', { tenantId: TENANT_B }, token)
      expect(switched.status).toBe(200)
      expect((switched.body.tenant as { id: string }).id).toBe(TENANT_B)
      expect((switched.body.role as { key: string }).key).toBe('tenant.viewer')
      const projects = await call('GET', '/v1/projects', undefined, token)
      expect((projects.body.items as { code: string }[]).map((p) => p.code)).toEqual(['B-1'])
      expect((await call('GET', '/v1/members', undefined, token)).status).toBe(403)
      const denied = await call('POST', '/v1/auth/tenant', { tenantId: TENANT_C }, token)
      expect(denied.body.code).toBe('NOT_A_MEMBER')
      // 登录落地：记住了上次使用的单位，再登录直接落到 B
      const again = await login('admin@a.test')
      const landed = sessionSchema.parse(
        (await call('GET', '/v1/auth/session', undefined, again)).body,
      )
      expect(landed.tenant.id).toBe(TENANT_B)
      // 后续用例按 A 的管理员身份走：直接把「上次单位」改回 A（不走切换，免得在 A 里多一条切换审计）
      await admin.query(`update users set last_tenant_id = $1 where email = 'admin@a.test'`, [
        TENANT_A,
      ])
    })

    it('登录落地：有平台身份一律落平台总控系统层，纯客户单位账号仍落上次单位', async () => {
      // 只有平台身份（不属于任何客户单位）：落到平台总控
      const support = await login('support@p.test')
      const onlyPlatform = sessionSchema.parse(
        (await call('GET', '/v1/auth/session', undefined, support)).body,
      )
      expect(onlyPlatform.tenant.id).toBe(TENANT_P)
      expect(onlyPlatform.tenant.kind).toBe('platform')
      expect(onlyPlatform.access).toMatchObject({
        level: 'system',
        activeProjectId: null,
        landing: { kind: 'system' },
      })
      // 代客户进入过某个单位（不是成员）也不改落地：下次仍回平台总控
      expect((await call('POST', '/v1/auth/tenant', { tenantId: TENANT_C }, support)).status).toBe(
        200,
      )
      expect(
        sessionSchema.parse(
          (await call('GET', '/v1/auth/session', undefined, await login('support@p.test'))).body,
        ).tenant.id,
      ).toBe(TENANT_P)

      // 平台超管同时是 B 的成员、且有上次客户单位记录：仍落平台总控系统层，不再进 B
      await admin.query(`update users set last_tenant_id = $1 where email = 'owner@p.test'`, [
        TENANT_B,
      ])
      const owner = await login('owner@p.test')
      const session = sessionSchema.parse(
        (await call('GET', '/v1/auth/session', undefined, owner)).body,
      )
      expect(session.tenant.id).toBe(TENANT_P)
      expect(session.tenant.kind).toBe('platform')
      expect(session.access).toMatchObject({
        level: 'system',
        activeProjectId: null,
        landing: { kind: 'system' },
      })
      expect(session.platform?.role.key).toBe('platform.superadmin')
      expect(session.onBehalf).toBe(false)

      // 登录后自己进 B：刷新会话保持在 B（落地规则只在登录那一刻生效），不是被打回总控
      const entered = await call('POST', '/v1/auth/tenant', { tenantId: TENANT_B }, owner)
      expect(entered.status, JSON.stringify(entered.body)).toBe(200)
      const stayed = sessionSchema.parse(
        (await call('GET', '/v1/auth/session', undefined, owner)).body,
      )
      expect(stayed.tenant.id).toBe(TENANT_B)
      expect(stayed.tenant.kind).toBe('customer')

      // 平台只读角色（platform.support）同时属于两个客户单位：同样落平台总控
      const dual = await login('dual@p.test')
      const readOnly = sessionSchema.parse(
        (await call('GET', '/v1/auth/session', undefined, dual)).body,
      )
      expect(readOnly.tenant.id).toBe(TENANT_P)
      expect(readOnly.tenant.kind).toBe('platform')
      expect(readOnly.platform?.role.key).toBe('platform.support')
      expect(readOnly.access).toMatchObject({
        level: 'system',
        activeProjectId: null,
        landing: { kind: 'system' },
      })
      // 进客户单位再刷新会话：保持所进单位
      expect((await call('POST', '/v1/auth/tenant', { tenantId: TENANT_C }, dual)).status).toBe(200)
      expect(
        sessionSchema.parse((await call('GET', '/v1/auth/session', undefined, dual)).body).tenant
          .id,
      ).toBe(TENANT_C)

      // 没有平台身份的客户单位账号：规则不变，落第一个/上次使用的客户单位
      const both = await login('both@a.test')
      const firstCustomer = sessionSchema.parse(
        (await call('GET', '/v1/auth/session', undefined, both)).body,
      )
      expect(firstCustomer.tenant.kind).toBe('customer')
      expect(firstCustomer.platform).toBeNull()
      expect([TENANT_A, TENANT_B]).toContain(firstCustomer.tenant.id)
    })

    it('平台超管进入客户单位：代入客户管理员，审计记 auth.tenant.entered，写操作标「代客户操作」', async () => {
      const owner = await login('owner@p.test')
      const entered = await call('POST', '/v1/auth/tenant', { tenantId: TENANT_C }, owner)
      expect(entered.status, JSON.stringify(entered.body)).toBe(200)
      const session = sessionSchema.parse(entered.body)
      expect(session.tenant.id).toBe(TENANT_C)
      expect(session.role.key).toBe('tenant.admin')
      expect(session.onBehalf).toBe(true)
      await stepUp(owner)
      const role = await call(
        'POST',
        '/v1/roles',
        { name: '代建角色', permissions: ['project.project.read'] },
        owner,
      )
      expect(role.status, JSON.stringify(role.body)).toBe(200)
      const { rows } = await admin.query<{ action: string; on_behalf: boolean }>(
        `select action, on_behalf from audit_events where tenant_id = $1 order by id`,
        [TENANT_C],
      )
      expect(rows).toEqual(
        expect.arrayContaining([
          { action: 'auth.tenant.entered', on_behalf: true },
          { action: 'role.created', on_behalf: true },
        ]),
      )
      // 客户自己的成员在 A 里的写操作不带标记
      const own = await admin.query<{ n: number }>(
        `select count(*)::int as n from audit_events where tenant_id = $1 and on_behalf`,
        [TENANT_A],
      )
      expect(own.rows[0]?.n).toBe(0)
    })

    it('其他平台角色进入客户单位：只读代入；不是平台成员进不去', async () => {
      const support = await login('support@p.test')
      const entered = await call('POST', '/v1/auth/tenant', { tenantId: TENANT_B }, support)
      expect(entered.status, JSON.stringify(entered.body)).toBe(200)
      expect((entered.body.role as { key: string }).key).toBe('tenant.viewer')
      expect((await call('GET', '/v1/members', undefined, support)).status).toBe(403)
      const scoped = await login('scoped@a.test')
      expect(
        (await call('POST', '/v1/auth/tenant', { tenantId: TENANT_C }, scoped)).body.code,
      ).toBe('NOT_A_MEMBER')
    })

    it('以角色视角查看：权限变成该角色的，且任何写操作都被拒绝', async () => {
      const token = await login('admin@a.test')
      const started = await call('POST', '/v1/auth/preview', { roleKey: 'tenant.viewer' }, token)
      expect(started.status, JSON.stringify(started.body)).toBe(200)
      expect((started.body.preview as { key: string }).key).toBe('tenant.viewer')
      expect((await call('GET', '/v1/members', undefined, token)).body.code).toBe(
        'PERMISSION_DENIED',
      )
      const write = await call('POST', '/v1/auth/tenant', { tenantId: TENANT_B }, token)
      expect(write.body.code).toBe('READ_ONLY_PREVIEW')
      const stopped = await call('DELETE', '/v1/auth/preview', undefined, token)
      expect(stopped.body.preview).toBeNull()
      expect((await call('GET', '/v1/members', undefined, token)).status).toBe(200)
    })

    it('成员：邀请发出设置密码链接；弱密码被拒；设置后能登录；最后一位管理员不能停用', async () => {
      const token = await login('admin@a.test')
      await stepUp(token)
      const invited = await call(
        'POST',
        '/v1/members',
        { identifier: 'new@a.test', displayName: '新成员', roleKey: 'tenant.editor' },
        token,
      )
      expect(invited.status, JSON.stringify(invited.body)).toBe(200)
      expect(invited.body.status).toBe('invited')
      const message = channel.sent.findLast((m) => m.to === 'new@a.test')
      const resetToken = new URL(message?.link as string).searchParams.get('token') as string
      const weak = await call('POST', '/v1/auth/password/reset', {
        token: resetToken,
        newPassword: 'short',
      })
      expect(weak.body.code).toBe('WEAK_PASSWORD')
      const set = await call('POST', '/v1/auth/password/reset', {
        token: resetToken,
        newPassword: PASSWORD,
      })
      expect(set.status).toBe(200)
      expect(
        (
          await call('POST', '/v1/auth/password/reset', {
            token: resetToken,
            newPassword: PASSWORD,
          })
        ).body.code,
      ).toBe('INVALID_RESET_TOKEN')
      await login('new@a.test')

      const members = await call('GET', '/v1/members', undefined, token)
      const items = members.body.items as {
        id: string
        email: string
        version: number
        status: string
      }[]
      expect(items.find((m) => m.email === 'new@a.test')?.status).toBe('active')
      const me = items.find((m) => m.email === 'admin@a.test')
      const last = await call(
        'POST',
        `/v1/members/${me?.id}/disable`,
        { expectedVersion: me?.version },
        token,
      )
      expect(last.body.code).toBe('LAST_ADMIN')
    })

    it('找回密码：账号存在与否返回相同结果', async () => {
      const a = await call('POST', '/v1/auth/password/reset-request', {
        identifier: 'admin@a.test',
      })
      const b = await call('POST', '/v1/auth/password/reset-request', {
        identifier: 'ghost@a.test',
      })
      expect(a.status).toBe(200)
      expect(b.body).toEqual(a.body)
    })

    it('审计：登录、失败、权限变更都有记录；只看得到本租户；表只追加不可改', async () => {
      const token = await login('admin@a.test')
      const page = await call('GET', '/v1/audit-events?limit=100', undefined, token)
      const actions = new Set((page.body.items as { action: string }[]).map((e) => e.action))
      for (const action of [
        'auth.login.succeeded',
        'auth.step_up.succeeded',
        'role.created',
        'member.invited',
        'auth.preview.started',
        'auth.preview.stopped',
      ]) {
        expect(actions, action).toContain(action)
      }
      // 切到 B 的事件只在 B 里
      expect(actions).not.toContain('auth.tenant.switched')
      // 游标分页
      const first = await call('GET', '/v1/audit-events?limit=2', undefined, token)
      const second = await call(
        'GET',
        `/v1/audit-events?limit=2&cursor=${first.body.nextCursor}`,
        undefined,
        token,
      )
      expect((second.body.items as { id: string }[])[0]?.id).not.toBe(
        (first.body.items as { id: string }[])[0]?.id,
      )

      // 账号级的失败记录存在，但不属于任何租户
      const failed = await admin.query(
        `select count(*)::int as n from audit_events where action = 'auth.login.locked' and tenant_id is null`,
      )
      expect(failed.rows[0].n).toBeGreaterThan(0)

      const app = new pg.Client({ connectionString: database.appUrl })
      await app.connect()
      try {
        await expect(app.query(`update audit_events set action = 'x'`)).rejects.toThrow(
          /permission denied/,
        )
        await expect(app.query(`delete from audit_events`)).rejects.toThrow(/permission denied/)
      } finally {
        await app.end()
      }
      // 管理账号（表属主）也改不了：触发器拦截
      await expect(admin.query(`update audit_events set action = 'x'`)).rejects.toThrow(/只追加/)
    })

    it('登出：会话立即失效', async () => {
      const token = await login('admin@a.test')
      const out = await call('POST', '/v1/auth/logout', {}, token)
      expect(out.status).toBe(200)
      expect(out.cookies.some((c) => c.startsWith('zj_session=;') && c.includes('Max-Age=0'))).toBe(
        true,
      )
      expect((await call('GET', '/v1/auth/session', undefined, token)).status).toBe(401)
    })
  },
)

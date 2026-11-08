import type { AddressInfo } from 'node:net'
import { createDatabase, createPool, ensureDevAdmin, type OutboxEvent } from '@zhijing/db'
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
import { Notifier, PgNotifyDirectory } from '../src/modules/notification/notifier.js'
import { PgNotificationRepository } from '../src/modules/notification/repository.pg.js'
import { MemoryRealtimeHub } from '../src/realtime/hub.js'

const TENANT_A = '019a5d00-0000-7000-8000-0000000000e1'
const TENANT_B = '019a5d00-0000-7000-8000-0000000000e2'
const PASSWORD = 'Ink-Wash-2026!'

/** 读 SSE：把收到的文本累积起来，按需等待某段内容出现 */
function openStream(baseUrl: string, token: string) {
  const controller = new AbortController()
  let text = ''
  let done = false
  const ready = fetch(`${baseUrl}/v1/realtime/stream`, {
    headers: { cookie: `zj_session=${token}`, accept: 'text/event-stream' },
    signal: controller.signal,
  }).then(async (response) => {
    const reader = (response.body as ReadableStream<Uint8Array>).getReader()
    const decoder = new TextDecoder()
    void (async () => {
      try {
        for (;;) {
          const { value, done: end } = await reader.read()
          if (end) break
          text += decoder.decode(value)
        }
      } catch {}
      done = true
    })()
    return response
  })
  return {
    ready,
    get text() {
      return text
    },
    get done() {
      return done
    },
    async waitFor(predicate: () => boolean, ms = 3000) {
      const until = Date.now() + ms
      while (!predicate()) {
        if (Date.now() > until) return false
        await new Promise((r) => setTimeout(r, 20))
      }
      return true
    },
    close: () => controller.abort(),
  }
}

describe.skipIf(!hasTestDatabase())('通知（领域事件生成）与实时通道（SSE 鉴权与过滤）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let baseUrl: string
  let notifier: Notifier
  const hub = new MemoryRealtimeHub()
  const signals: { tenantId: string; rows: { userId: string }[] }[] = []
  const users: Record<string, string> = {}

  async function call(method: string, path: string, body?: unknown, token?: string) {
    const headers: Record<string, string> = {}
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (token) headers.cookie = `zj_session=${token}`
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await response.text()
    return { status: response.status, body: text ? JSON.parse(text) : {} }
  }

  async function login(identifier: string) {
    const response = await fetch(`${baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier, password: PASSWORD }),
    })
    expect(response.status).toBe(200)
    const raw = response.headers.getSetCookie().find((c) => c.startsWith('zj_session='))
    return decodeURIComponent((raw as string).slice('zj_session='.length).split(';')[0] as string)
  }

  async function addUser(email: string, tenantId: string, roleKey: string) {
    const hash = await hashPassword(PASSWORD)
    const { rows } = await admin.query<{ id: string }>(
      `insert into users (email, display_name, password_hash) values ($1, $2, $3)
       on conflict (email) where email is not null do update set display_name = excluded.display_name
       returning id`,
      [email, email.split('@')[0], hash],
    )
    const userId = rows[0]?.id as string
    await admin.query(
      `insert into memberships (tenant_id, user_id, role_key) values ($1, $2, $3)`,
      [tenantId, userId, roleKey],
    )
    users[email] = userId
    return userId
  }

  /** 模拟 Outbox 投递器 + pg-boss：把未投递的事件交给通知生成器 */
  async function relay(type: string): Promise<OutboxEvent> {
    const { rows } = await admin.query(
      `select id, tenant_id, type, payload, occurred_at from outbox where type = $1 order by id desc limit 1`,
      [type],
    )
    const row = rows[0]
    expect(row, `outbox 里应有 ${type}`).toBeDefined()
    const event: OutboxEvent = {
      id: row.id,
      tenantId: row.tenant_id,
      type: row.type,
      occurredAt: row.occurred_at.toISOString(),
      payload: row.payload,
    }
    await notifier.handle(event)
    return event
  }

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'zhijing_notify' })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    for (const [id, slug] of [
      [TENANT_A, 'notify-a'],
      [TENANT_B, 'notify-b'],
    ] as const) {
      await admin.query(
        `insert into tenants (id, name, slug, kind, features) values ($1, $2, $3, 'customer', '{}')`,
        [id, `租户 ${slug}`, slug],
      )
    }
    await ensureDevAdmin(admin, TENANT_A, { identifier: 'admin@n.test', password: PASSWORD })
    users['admin@n.test'] = (
      await admin.query<{ id: string }>(`select id from users where email = 'admin@n.test'`)
    ).rows[0]?.id as string
    await addUser('admin2@n.test', TENANT_A, 'tenant.admin')
    await addUser('viewer@n.test', TENANT_A, 'tenant.viewer')
    await addUser('other@n.test', TENANT_B, 'tenant.admin')

    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const auth = new AuthService({
      db,
      secret: 'test-secret-0123456789abcdef0123456789',
      adminUrl: 'http://admin.test',
      channel: new LogMessageChannel(pino({ level: 'silent' })),
      ipAttemptsPerMinute: 1000,
    })
    const notifications = new PgNotificationRepository(db)
    notifier = new Notifier(notifications, new PgNotifyDirectory(db), async (tenantId, rows) => {
      signals.push({ tenantId, rows })
      hub.publish(tenantId, { kind: 'notification', rows })
    })
    app = await buildApp({
      logger: false,
      auth,
      directory: new Directory(db, auth),
      notifications,
      realtime: hub,
      realtimeRevalidateMs: 100,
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

  it('邀请成员：事件与写入同事务进 outbox；通知发给其他管理员，不发给操作人；重复投递不重复', async () => {
    const token = await login('admin@n.test')
    expect((await call('POST', '/v1/auth/step-up', { password: PASSWORD }, token)).status).toBe(200)
    const invited = await call(
      'POST',
      '/v1/members',
      { identifier: 'new@n.test', displayName: '新成员', roleKey: 'tenant.editor' },
      token,
    )
    expect(invited.status, JSON.stringify(invited.body)).toBe(200)

    const event = await relay('identity.member.invited')
    await notifier.handle(event) // 至少一次投递：再来一次
    const { rows } = await admin.query(
      `select user_id, category, title from notifications where event_id = $1`,
      [event.id],
    )
    expect(rows).toEqual([
      { user_id: users['admin2@n.test'], category: 'system', title: '已邀请「新成员」加入' },
    ])

    const admin2 = await login('admin2@n.test')
    const list = await call('GET', '/v1/notifications', undefined, admin2)
    expect(list.status).toBe(200)
    expect(list.body.items).toHaveLength(1)
    expect(list.body.items[0]).toMatchObject({
      category: 'system',
      link: '/settings/members',
      readAt: null,
    })
    expect(list.body.items[0].body).toContain('角色：内容编辑')
    expect(list.body.items[0].body).toContain('操作人：开发管理员')

    const count = await call('GET', '/v1/notifications/unread-count', undefined, admin2)
    expect(count.body).toMatchObject({ total: 1, byCategory: { system: 1, audit: 0 } })
    expect(
      (await call('GET', '/v1/notifications?category=audit', undefined, admin2)).body.items,
    ).toHaveLength(0)

    // 操作人自己、别的租户都看不到
    expect((await call('GET', '/v1/notifications', undefined, token)).body.items).toHaveLength(0)
    const other = await login('other@n.test')
    expect((await call('GET', '/v1/notifications', undefined, other)).body.items).toHaveLength(0)

    // 别人的通知 ID 标不了；自己的可以，重复标无副作用
    const id = list.body.items[0].id
    expect((await call('POST', '/v1/notifications/read', { ids: [id] }, token)).body.updated).toBe(
      0,
    )
    expect((await call('POST', '/v1/notifications/read', { ids: [id] }, admin2)).body.updated).toBe(
      1,
    )
    expect((await call('POST', '/v1/notifications/read', {}, admin2)).body.updated).toBe(0)
    expect(
      (await call('GET', '/v1/notifications/unread-count', undefined, admin2)).body.total,
    ).toBe(0)
  })

  it('改角色：被改的人收到"你的角色已改为"，其他管理员收到审计类通知', async () => {
    const token = await login('admin@n.test')
    await call('POST', '/v1/auth/step-up', { password: PASSWORD }, token)
    const members = await call('GET', '/v1/members', undefined, token)
    const viewer = (members.body.items as { id: string; email: string; version: number }[]).find(
      (m) => m.email === 'viewer@n.test',
    )
    const changed = await call(
      'PATCH',
      `/v1/members/${viewer?.id}/role`,
      { roleKey: 'tenant.editor', expectedVersion: viewer?.version },
      token,
    )
    expect(changed.status, JSON.stringify(changed.body)).toBe(200)
    const event = await relay('identity.member.role_changed')
    const { rows } = await admin.query(
      `select user_id, category, title from notifications where event_id = $1 order by title`,
      [event.id],
    )
    expect(rows).toEqual(
      expect.arrayContaining([
        { user_id: users['viewer@n.test'], category: 'audit', title: '你的角色已改为「内容编辑」' },
        {
          user_id: users['admin2@n.test'],
          category: 'audit',
          title: '「viewer」的角色改为「内容编辑」',
        },
      ]),
    )
    expect(rows.some((r) => r.user_id === users['admin@n.test'])).toBe(false)
  })

  it('实时通道：未登录 401；按租户与权限点过滤事件；通知只推给收件人', async () => {
    const anonymous = await fetch(`${baseUrl}/v1/realtime/stream`)
    expect(anonymous.status).toBe(401)
    await anonymous.body?.cancel()

    const a2 = openStream(baseUrl, await login('admin2@n.test'))
    const other = openStream(baseUrl, await login('other@n.test'))
    // viewer 刚被改成内容编辑：没有 identity.member.read
    const editor = openStream(baseUrl, await login('viewer@n.test'))
    for (const s of [a2, other, editor]) {
      const response = await s.ready
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toContain('text/event-stream')
      expect(await s.waitFor(() => s.text.includes('"kind":"ready"'))).toBe(true)
    }

    hub.publish(TENANT_A, {
      kind: 'event',
      event: {
        id: '019a5d00-0000-7000-8000-00000000e001',
        tenantId: TENANT_A,
        type: 'identity.member.invited',
        occurredAt: new Date().toISOString(),
        payload: {
          memberId: 'm',
          userId: 'u',
          displayName: 'x',
          roleKey: 'tenant.viewer',
          actorUserId: null,
        },
      },
    })
    hub.publish(TENANT_A, {
      kind: 'notification',
      rows: [
        {
          id: '019a5d00-0000-7000-8000-00000000e002',
          userId: users['admin2@n.test'] as string,
          category: 'system',
        },
      ],
    })
    expect(await a2.waitFor(() => a2.text.includes('00000000e001'))).toBe(true)
    expect(await a2.waitFor(() => a2.text.includes('00000000e002'))).toBe(true)
    await new Promise((r) => setTimeout(r, 200))
    expect(editor.text).not.toContain('00000000e001')
    expect(editor.text).not.toContain('00000000e002')
    expect(other.text).not.toContain('00000000e001')

    for (const s of [a2, other, editor]) s.close()
  })

  it('实时通道：登出后会话失效，推送在一个复核周期内结束', async () => {
    const token = await login('admin2@n.test')
    const s = openStream(baseUrl, token)
    await s.ready
    expect(await s.waitFor(() => s.text.includes('"kind":"ready"'))).toBe(true)
    expect((await call('POST', '/v1/auth/logout', {}, token)).status).toBe(200)
    expect(await s.waitFor(() => s.done, 3000)).toBe(true)
    expect(s.text).toContain('UNAUTHENTICATED')
    s.close()
    expect(hub.listenerCount(TENANT_A)).toBeLessThanOrEqual(1)
  })
})

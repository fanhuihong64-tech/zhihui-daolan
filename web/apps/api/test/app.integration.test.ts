import type { AddressInfo } from 'node:net'
import { Writable } from 'node:stream'
import { PERMISSIONS, projectSchema } from '@zhijing/contract'
import { createZhijingClient, toUserFacingError } from '@zhijing/sdk'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { InMemoryProjectRepository } from '../src/modules/project/repository.js'
import { DEMO_TENANT_ID, seedProjects } from '../src/modules/project/seed.js'

const OTHER_TENANT = '019a5d00-0000-7000-8000-000000000002'

/** 把 pino 输出收集成对象数组，用来断言日志里带 trace_id。 */
function captureLogs() {
  const lines: Array<Record<string, unknown>> = []
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      for (const line of String(chunk).split('\n').filter(Boolean)) lines.push(JSON.parse(line))
      callback()
    },
  })
  return { lines, stream }
}

describe('api 集成：Fastify + oRPC + SDK 全链路', () => {
  const logs = captureLogs()
  let app: FastifyInstance
  let baseUrl: string

  beforeAll(async () => {
    app = await buildApp({
      logger: { level: 'info', stream: logs.stream },
      // 两个租户的数据混在一起，验证租户隔离
      projects: new InMemoryProjectRepository([
        ...seedProjects(25, DEMO_TENANT_ID),
        ...seedProjects(3, OTHER_TENANT),
      ]),
      resolvePrincipal: (request) => {
        const auth = request.headers.authorization
        if (auth === 'Bearer admin') {
          return createPrincipal({ userId: 'u1', tenantId: DEMO_TENANT_ID })
        }
        if (auth === 'Bearer viewer-without-project') {
          return createPrincipal({ userId: 'u2', tenantId: DEMO_TENANT_ID, permissions: new Set() })
        }
        return null
      },
      version: '9.9.9-test',
    })
    await app.listen({ host: '127.0.0.1', port: 0 })
    baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await app.close()
  })

  it('/healthz 存活、/readyz 就绪', async () => {
    const health = await fetch(`${baseUrl}/healthz`)
    expect(health.status).toBe(200)
    expect(await health.json()).toEqual({ status: 'ok' })

    const ready = await fetch(`${baseUrl}/readyz`)
    expect(ready.status).toBe(200)
    expect(await ready.json()).toEqual({ status: 'ready', checks: [] })
  })

  it('system.health 公开可调，返回服务版本', async () => {
    const client = createZhijingClient({ baseUrl })
    const health = await client.system.health()
    expect(health.status).toBe('ok')
    expect(health.version).toBe('9.9.9-test')
    expect(Number.isNaN(Date.parse(health.time))).toBe(false)
  })

  it('project.list 游标分页走完全部数据，结果符合契约且只含本租户', async () => {
    const client = createZhijingClient({ baseUrl, headers: { authorization: 'Bearer admin' } })
    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const page = await client.project.list({ limit: 10, ...(cursor ? { cursor } : {}) })
      for (const item of page.items) expect(projectSchema.safeParse(item).success).toBe(true)
      seen.push(...page.items.map((item) => item.id))
      cursor = page.nextCursor ?? undefined
      pages += 1
    } while (cursor)

    expect(pages).toBe(3)
    expect(seen).toHaveLength(25)
    expect(new Set(seen).size).toBe(25)
    expect([...seen].sort().reverse()).toEqual(seen) // 新到旧
  })

  it('查询参数按契约类型转换并过滤', async () => {
    const client = createZhijingClient({ baseUrl, headers: { authorization: 'Bearer admin' } })
    const drafts = await client.project.list({ status: 'draft', limit: 100 })
    expect(drafts.items.length).toBeGreaterThan(0)
    expect(drafts.items.every((item) => item.status === 'draft')).toBe(true)
  })

  it('未登录 → UNAUTHENTICATED；无权限点 → PERMISSION_DENIED（带所需权限点）', async () => {
    const anonymous = createZhijingClient({ baseUrl })
    const e1 = toUserFacingError(await anonymous.project.list({}).catch((e: unknown) => e))
    expect(e1).toMatchObject({ key: 'UNAUTHENTICATED', status: 401 })

    const viewer = createZhijingClient({
      baseUrl,
      headers: { authorization: 'Bearer viewer-without-project' },
    })
    const e2 = toUserFacingError(await viewer.project.list({}).catch((e: unknown) => e))
    expect(e2).toMatchObject({
      key: 'PERMISSION_DENIED',
      status: 403,
      data: { permission: 'project.project.read' },
    })
  })

  it('非法入参 → VALIDATION_FAILED（字段级 issues）；坏游标 → INVALID_CURSOR', async () => {
    const res = await fetch(`${baseUrl}/v1/projects?limit=1000`, {
      headers: { authorization: 'Bearer admin' },
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as {
      code: string
      data: { issues: Array<{ path: unknown[] }> }
    }
    expect(body.code).toBe('VALIDATION_FAILED')
    expect(body.data.issues[0]?.path).toEqual(['limit'])

    const client = createZhijingClient({ baseUrl, headers: { authorization: 'Bearer admin' } })
    const e = toUserFacingError(
      await client.project.list({ cursor: 'garbage' }).catch((x: unknown) => x),
    )
    expect(e).toMatchObject({ key: 'INVALID_CURSOR', status: 400 })
  })

  it('trace_id：沿用上游 traceparent，回传响应头，并出现在请求日志里', async () => {
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736'
    const res = await fetch(`${baseUrl}/v1/system/health`, {
      headers: { traceparent: `00-${traceId}-00f067aa0ba902b7-01` },
    })
    expect(res.headers.get('x-trace-id')).toBe(traceId)

    const generated = await fetch(`${baseUrl}/v1/system/health`)
    expect(generated.headers.get('x-trace-id')).toMatch(/^[0-9a-f]{32}$/)

    const requestLogs = logs.lines.filter((line) => line.trace_id === traceId)
    expect(requestLogs.length).toBeGreaterThanOrEqual(2) // incoming request + request completed
  })

  it('未定义的路径返回 404', async () => {
    const res = await fetch(`${baseUrl}/v1/nope`)
    expect(res.status).toBe(404)
  })
})

describe('/readyz 依赖不可用时返回 503', () => {
  it('列出失败的检查项', async () => {
    const app = await buildApp({
      logger: false,
      readinessChecks: [
        { name: 'postgres', check: async () => {} },
        {
          name: 'redis',
          check: async () => {
            throw new Error('连接被拒绝')
          },
        },
      ],
    })
    const res = await app.inject({ method: 'GET', url: '/readyz' })
    expect(res.statusCode).toBe(503)
    expect(res.json()).toEqual({
      status: 'not_ready',
      checks: [
        { name: 'postgres', ok: true },
        { name: 'redis', ok: false },
      ],
    })
    await app.close()
  })
})

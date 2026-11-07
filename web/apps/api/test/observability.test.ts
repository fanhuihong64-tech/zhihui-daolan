import { Writable } from 'node:stream'
import type { FastifyInstance } from 'fastify'
import { pino } from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { DEMO_TENANT_ID } from '../src/modules/project/seed.js'
import { loggerOptions, redactUrl } from '../src/observability/logging.js'
import { routeLabel } from '../src/observability/metrics.js'
import { tracesExporter } from '../src/observability/telemetry.js'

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

const report = (extra: Record<string, unknown> = {}) => ({
  kind: 'error',
  message: 'Cannot read properties of undefined',
  path: '/projects?token=should-not-leak#x',
  occurredAt: '2026-11-08T02:00:00.000Z',
  ...extra,
})

describe('可观测性：日志脱敏', () => {
  it('口令、令牌、验证码、Cookie 打码，错误码保留', () => {
    const logs = captureLogs()
    const logger = pino(loggerOptions('info', 'zhijing-api', 'test'), logs.stream)
    logger.info(
      {
        input: { identifier: 'a@b.c', password: 'p@ss', code: '123456' },
        body: { token: 'reset-token-value' },
        err: { code: 'RATE_LIMITED' },
        req: { headers: { cookie: 'zj_session=abc', authorization: 'Bearer x' } },
      },
      'x',
    )
    const line = JSON.stringify(logs.lines[0])
    for (const secret of ['p@ss', '123456', 'reset-token-value', 'zj_session=abc', 'Bearer x'])
      expect(line).not.toContain(secret)
    expect(line).toContain('RATE_LIMITED')
    expect(line).toContain('a@b.c')
  })

  it('URL 查询串里的令牌打码', () => {
    expect(redactUrl('/reset-password?token=abc&lang=zh')).toBe(
      '/reset-password?token=[REDACTED]&lang=zh',
    )
    expect(redactUrl('/v1/projects')).toBe('/v1/projects')
  })
})

describe('可观测性：指标路由标签与追踪开关', () => {
  it('ID 段归一成 :id，去掉查询串', () => {
    expect(routeLabel('/v1/projects/019a5d00-0000-7000-8000-000000000001/spaces?x=1')).toBe(
      '/v1/projects/:id/spaces',
    )
    expect(routeLabel('/v1/devices/12345')).toBe('/v1/devices/:id')
    expect(routeLabel('/v1/system/health')).toBe('/v1/system/health')
  })

  it('OTEL_TRACES_EXPORTER 默认 none，非法值报错', () => {
    expect(tracesExporter({})).toBe('none')
    expect(tracesExporter({ OTEL_TRACES_EXPORTER: 'console' })).toBe('console')
    expect(tracesExporter({ OTEL_TRACES_EXPORTER: 'OTLP' })).toBe('otlp')
    expect(() => tracesExporter({ OTEL_TRACES_EXPORTER: 'jaeger' })).toThrow()
  })
})

describe('可观测性：/metrics 与前端错误上报', () => {
  const logs = captureLogs()
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildApp({
      logger: { level: 'info', stream: logs.stream },
      metricsToken: 'metrics-test-token',
      metricsSources: {
        pools: { app: { totalCount: 3, idleCount: 2, waitingCount: 0 } },
        queues: async () => [
          {
            name: 'domain-events',
            queuedCount: 4,
            activeCount: 1,
            deferredCount: 0,
            failedCount: 0,
          },
        ],
      },
      resolvePrincipal: (request) =>
        request.headers.authorization === 'Bearer admin'
          ? createPrincipal({ userId: 'u-admin', tenantId: DEMO_TENANT_ID })
          : null,
    })
  })
  afterAll(() => app.close())

  it('/metrics 需要令牌；带令牌时输出请求、连接池、队列、SSE 指标', async () => {
    expect((await app.inject({ url: '/metrics' })).statusCode).toBe(401)
    await app.inject({ url: '/v1/system/health' })
    const res = await app.inject({
      url: '/metrics',
      headers: { authorization: 'Bearer metrics-test-token' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.body).toContain(
      'zhijing_http_requests_total{method="GET",route="/v1/system/health",status_code="200"} 1',
    )
    expect(res.body).toContain('zhijing_http_request_duration_seconds_bucket')
    expect(res.body).toContain('zhijing_db_pool_connections{pool="app",state="idle"} 2')
    expect(res.body).toContain('zhijing_queue_jobs{queue="domain-events",state="queued"} 4')
    expect(res.body).toContain('zhijing_sse_connections 0')
    // 探针本身不计入请求指标
    expect(res.body).not.toContain('route="/metrics"')
  })

  it('前端错误：写 warn 日志（裁掉查询串，带租户、用户、trace_id），计数', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/system/client-errors',
      headers: { authorization: 'Bearer admin', 'content-type': 'application/json' },
      payload: report({ traceId: 'abcdef0123456789' }),
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ accepted: true })
    const line = logs.lines.find((l) => l.msg === '前端错误')
    expect(line).toMatchObject({
      level: 40,
      tenant_id: DEMO_TENANT_ID,
      user_id: 'u-admin',
      trace_id: res.headers['x-trace-id'],
      client_trace_id: 'abcdef0123456789',
      client_error: { kind: 'error', path: '/projects' },
    })
    expect(JSON.stringify(logs.lines)).not.toContain('should-not-leak')
    const metrics = await app.inject({
      url: '/metrics',
      headers: { authorization: 'Bearer metrics-test-token' },
    })
    expect(metrics.body).toContain('zhijing_client_errors_total{kind="error"} 1')
  })

  it('前端错误：未登录也收，超过每分钟 30 条返回 RATE_LIMITED，字段超长拒收', async () => {
    const send = (payload: unknown) =>
      app.inject({
        method: 'POST',
        url: '/v1/system/client-errors',
        headers: { 'content-type': 'application/json' },
        remoteAddress: '10.9.9.9',
        payload: JSON.stringify(payload),
      })
    expect((await send(report({ message: 'x'.repeat(1001) }))).statusCode).toBe(400)
    const codes: number[] = []
    for (let i = 0; i < 31; i++) codes.push((await send(report())).statusCode)
    expect(codes.slice(0, 29).every((c) => c === 200)).toBe(true)
    const last = await send(report())
    expect(last.statusCode).toBe(429)
    expect(last.json()).toMatchObject({ code: 'RATE_LIMITED' })
  })
})

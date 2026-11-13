import type { AddressInfo } from 'node:net'
import { DEMO_TENANT } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import type { FastifyInstance } from 'fastify'
import { pino } from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { createPrincipal } from '../src/context.js'
import { createInfrastructure, type Infrastructure } from '../src/infra/infrastructure.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'

const redisUrl = process.env.TEST_REDIS_URL
const logger = pino({ level: 'silent' })

/**
 * B2-3 Server-Timing：业务响应必须带 db/app/total 三段耗时，
 * 且查库的接口 db 段 > 0（证明连接池计时真的归集到了请求）。
 */
describe.skipIf(!hasTestDatabase() || !redisUrl)('Server-Timing 响应头', () => {
  let database: TestDatabase
  let infra: Infrastructure
  let app: FastifyInstance
  let baseUrl: string

  beforeAll(async () => {
    database = await createTestDatabase({ seed: true })
    const config = {
      ...loadConfig({ NODE_ENV: 'test' }),
      database: {
        adminUrl: database.adminUrl,
        appUrl: database.appUrl,
        relayUrl: database.relayUrl,
      },
      redisUrl: redisUrl as string,
    }
    infra = createInfrastructure(config, logger)
    app = await buildApp({
      logger: false,
      projects: new PgProjectRepository(infra.db),
      idempotency: infra.idempotency,
      readinessChecks: infra.readinessChecks,
      resolvePrincipal: () => createPrincipal({ userId: 'u1', tenantId: DEMO_TENANT.id }),
    })
    await app.listen({ host: '127.0.0.1', port: 0 })
    baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  }, 60_000)

  afterAll(async () => {
    await app?.close()
    await infra?.close()
    await database?.drop()
  })

  it('查库接口带 db/app/total 三段，db>0 且 total≥db', async () => {
    const res = await fetch(`${baseUrl}/v1/projects`)
    expect(res.status).toBe(200)
    const header = res.headers.get('server-timing')
    expect(header).toBeTruthy()
    const parts = Object.fromEntries(
      (header ?? '').split(',').map((seg) => {
        const [name, dur] = seg.trim().split(';dur=')
        return [name, Number(dur)]
      }),
    ) as Record<string, number>
    expect(parts.db).toBeGreaterThan(0)
    expect(parts.app).toBeGreaterThanOrEqual(0)
    expect(parts.total).toBeGreaterThanOrEqual(parts.db ?? 0)
  })

  it('S2：auth 与 device-auth 前缀不发 Server-Timing（防账号枚举弱信号）', async () => {
    for (const path of ['/v1/auth/session', '/v1/device-auth/token']) {
      const res = await fetch(`${baseUrl}${path}`)
      expect(res.headers.get('server-timing')).toBeNull()
    }
  })
})

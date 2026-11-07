import type { AddressInfo } from 'node:net'
import { PERMISSIONS } from '@zhijing/contract'
import { DEMO_TENANT } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient } from '@zhijing/sdk'
import type { FastifyInstance } from 'fastify'
import { pino } from 'pino'
import { createClient } from 'redis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { createPrincipal } from '../src/context.js'
import {
  createInfrastructure,
  type Infrastructure,
  realtimeChannel,
} from '../src/infra/infrastructure.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'

const redisUrl = process.env.TEST_REDIS_URL
const logger = pino({ level: 'silent' })

describe.skipIf(!hasTestDatabase() || !redisUrl)('api + PostgreSQL + Redis 全链路', () => {
  let database: TestDatabase
  let infra: Infrastructure
  let app: FastifyInstance
  let baseUrl: string
  let repository: PgProjectRepository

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
    repository = new PgProjectRepository(infra.db)
    app = await buildApp({
      logger: false,
      projects: repository,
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

  it('/readyz：postgres、redis 与对象存储都就绪', async () => {
    // Redis 是后台连接的，给它一点时间
    let body: unknown
    for (let i = 0; i < 50; i += 1) {
      const res = await fetch(`${baseUrl}/readyz`)
      body = await res.json()
      if (res.status === 200) break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    expect(body).toEqual({
      status: 'ready',
      checks: [
        { name: 'postgres', ok: true },
        { name: 'redis', ok: true },
        { name: 'storage', ok: true },
      ],
    })
  })

  it('SDK 调 project.list：路由与 SDK 不变，数据来自 PostgreSQL 种子', async () => {
    const client = createZhijingClient({ baseUrl })
    const page = await client.project.list({ limit: 5 })
    expect(page.items).toHaveLength(5)
    expect(page.items[0]?.code).toBe('DEMO-025')
    expect(page.nextCursor).not.toBeNull()
  })

  it('写入 → outbox → 投递器 → pg-boss 消费者与 Redis 实时频道都收到事件', async () => {
    const received: string[] = []
    infra.events.on('project.project.created', async (event) => {
      received.push(event.id)
    })
    const subscriber = createClient({ url: redisUrl as string })
    await subscriber.connect()
    const published: Array<{ id: string; type: string }> = []
    await subscriber.subscribe(realtimeChannel(DEMO_TENANT.id), (message) => {
      published.push(JSON.parse(message))
    })
    await infra.startWorkers(logger)

    const created = await repository.create({
      tenantId: DEMO_TENANT.id,
      name: '实时推送测试',
      code: 'RT-1',
    })
    expect(created.ok).toBe(true)

    for (let i = 0; i < 100 && (published.length === 0 || received.length === 0); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    expect(published).toHaveLength(1)
    expect(published[0]?.type).toBe('project.project.created')
    expect(received).toEqual([published[0]?.id])
    await subscriber.close()
  }, 30_000)
})

describe.skipIf(!hasTestDatabase())('/readyz：Redis 不可用时 503', () => {
  it('列出失败项', async () => {
    const database = await createTestDatabase()
    const config = {
      ...loadConfig({ NODE_ENV: 'test' }),
      database: {
        adminUrl: database.adminUrl,
        appUrl: database.appUrl,
        relayUrl: database.relayUrl,
      },
      redisUrl: 'redis://127.0.0.1:1', // 没有服务
    }
    const infra = createInfrastructure(config, logger)
    const app = await buildApp({ logger: false, readinessChecks: infra.readinessChecks })
    try {
      const res = await app.inject({ method: 'GET', url: '/readyz' })
      expect(res.statusCode).toBe(503)
      expect(res.json().checks).toEqual([
        { name: 'postgres', ok: true },
        { name: 'redis', ok: false },
        { name: 'storage', ok: true },
      ])
    } finally {
      await app.close()
      await infra.close()
      await database.drop()
    }
  }, 30_000)
})

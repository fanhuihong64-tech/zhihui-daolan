import {
  createBoss,
  createDatabase,
  createPool,
  type Database,
  type EventSink,
  ensureQueues,
  type OutboxEvent,
  OutboxRelay,
  PgIdempotencyStore,
  pgBossSink,
  pingDatabase,
  purgeExpiredIdempotencyKeys,
  purgePublishedOutbox,
  QUEUES,
} from '@zhijing/db'
import { createObjectStorage, type ObjectStorage } from '@zhijing/storage'
import type { FastifyBaseLogger } from 'fastify'
import { createClient } from 'redis'
import type { ApiConfig } from '../config.js'
import { validateEvent } from '../events.js'
import { DomainEventBus } from '../jobs/domain-events.js'
import type { MetricsSources } from '../observability/metrics.js'
import type { ReadinessCheck } from '../plugins/health.js'
import { RedisRealtimeHub, realtimeChannel } from '../realtime/hub.js'

export type RedisClient = ReturnType<typeof createClient>

export { realtimeChannel }

/** 投递目标：Redis 发布（实时推送扇出）。 */
export function redisSink(redis: RedisClient): EventSink {
  return {
    name: 'redis',
    async deliver(event: OutboxEvent) {
      await redis.publish(realtimeChannel(event.tenantId), JSON.stringify(event))
    },
  }
}

export interface Infrastructure {
  db: Database
  /** pg-boss（入队用；worker 只在 startWorkers 之后消费） */
  boss: ReturnType<typeof createBoss>
  idempotency: PgIdempotencyStore
  redis: RedisClient
  /** 对象存储（STORAGE_DRIVER=fs | s3） */
  storage: ObjectStorage
  events: DomainEventBus
  /** 实时推送（SSE）的消息源：专用 Redis 订阅连接 */
  realtime: RedisRealtimeHub
  readinessChecks: ReadinessCheck[]
  /** /metrics 数据源：连接池与队列积压 */
  metricsSources: MetricsSources
  /** 启动后台工作：Outbox 投递器、pg-boss（领域事件消费、定时维护） */
  startWorkers(logger: FastifyBaseLogger): Promise<void>
  close(): Promise<void>
}

/**
 * 进程级基础设施：应用连接池（zhijing_app，RLS 生效）、投递连接池（zhijing_relay）、Redis、pg-boss、Outbox 投递器。
 * 创建时不阻塞等待 Redis：连不上时 /readyz 报未就绪，连上后自动恢复。
 */
export function createInfrastructure(config: ApiConfig, logger: FastifyBaseLogger): Infrastructure {
  const appPool = createPool({
    url: config.database.appUrl,
    applicationName: `${config.serviceName}`,
    statementTimeoutMs: 15_000,
  })
  const relayPool = createPool({
    url: config.database.relayUrl,
    applicationName: `${config.serviceName}-relay`,
    max: 4,
  })
  const db = createDatabase(appPool)

  const redis: RedisClient = createClient({
    url: config.redisUrl,
    // 断线时命令立即失败（就绪检查要的是"现在能不能用"），不在内存里排队
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 3_000,
      reconnectStrategy: (retries) => Math.min(200 * 2 ** retries, 10_000),
    },
  })
  let lastRedisError = 0
  redis.on('error', (error: unknown) => {
    if (Date.now() - lastRedisError > 30_000) logger.warn({ err: error }, 'Redis 连接异常')
    lastRedisError = Date.now()
  })
  redis
    .connect()
    .catch((error: unknown) => logger.warn({ err: error }, 'Redis 首次连接失败，后台重试'))

  const storage = createObjectStorage(config.storageEnv)
  logger.info({ driver: storage.driver }, '对象存储已就绪')

  const events = new DomainEventBus()
  const realtime = new RedisRealtimeHub(redis.duplicate())
  const boss = createBoss({
    url: config.database.relayUrl,
    applicationName: `${config.serviceName}-boss`,
  })
  boss.on('error', (error) => logger.error({ err: error }, 'pg-boss 出错'))
  const relay = new OutboxRelay({
    pool: relayPool,
    sinks: [pgBossSink(boss), redisSink(redis)],
    validate: validateEvent,
    logger,
  })
  let workersStarted = false

  return {
    db,
    boss,
    idempotency: new PgIdempotencyStore(db),
    redis,
    storage,
    events,
    realtime,
    readinessChecks: [
      { name: 'postgres', check: () => pingDatabase(appPool) },
      {
        name: 'redis',
        check: async () => {
          if ((await redis.ping()) !== 'PONG') throw new Error('Redis PING 未返回 PONG')
        },
      },
      // 对象存储：读一个固定 key 的元数据；不存在返回 null 即可用，连不上或无权限会抛错
      { name: 'storage', check: async () => void (await storage.head('health/readyz')) },
    ],
    metricsSources: {
      pools: { app: appPool, relay: relayPool },
      queues: async () => {
        if (!workersStarted) return []
        const stats = await Promise.all(
          Object.values(QUEUES).map((name) => boss.getQueueStats(name).catch(() => [])),
        )
        return stats.flat()
      },
    },

    async startWorkers(workerLogger) {
      await boss.start()
      await ensureQueues(boss)
      await boss.work<OutboxEvent>(QUEUES.domainEvents, { batchSize: 10 }, async (jobs) => {
        for (const job of jobs) await events.dispatch(job.data)
      })
      await boss.schedule(QUEUES.maintenance, '*/15 * * * *')
      await boss.work(QUEUES.maintenance, async () => {
        const outbox = await purgePublishedOutbox(relayPool)
        const keys = await purgeExpiredIdempotencyKeys(relayPool)
        workerLogger.info({ outbox, idempotencyKeys: keys }, '定时清理完成')
      })
      relay.start()
      workersStarted = true
      workerLogger.info('Outbox 投递器与 pg-boss 已启动')
    },

    async close() {
      if (workersStarted) {
        await relay.stop()
        await boss.stop({ graceful: true, timeout: 10_000 })
      }
      await realtime.close()
      if (redis.isOpen) await redis.close()
      else redis.destroy()
      await appPool.end()
      await relayPool.end()
    },
  }
}

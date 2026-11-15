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
  purgeExpiredCredentialTombstones,
  purgeExpiredIdempotencyKeys,
  purgeExpiredMediaUploads,
  purgePublishedOutbox,
  purgeSpaceEditOperations,
  QUEUES,
} from '@zhijing/db'
import { createObjectStorage, type ObjectStorage } from '@zhijing/storage'
import type { FastifyBaseLogger } from 'fastify'
import { createClient } from 'redis'
import type { ApiConfig } from '../config.js'
import { validateEvent } from '../events.js'
import { DomainEventBus } from '../jobs/domain-events.js'
import type { MetricsSources } from '../observability/metrics.js'
import { instrumentPool } from '../observability/request-timing.js'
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
  startWorkers(
    logger: FastifyBaseLogger,
    track?: ((jobKey: string, fn: () => Promise<void>) => Promise<void>) | undefined,
  ): Promise<void>
  /** 给 Outbox 投递器套运行追踪（server.ts 建好 JobTracker 后调用） */
  setTrackRun(track: (<T>(jobKey: string, fn: () => Promise<T>) => Promise<T>) | undefined): void
  close(): Promise<void>
}

/**
 * 给 Redis 客户端挂 error 监听（限频 warn，30 秒最多一条）并原样返回。
 * 这不是可选装饰：node-redis 是 EventEmitter，没有 error 监听时 emit('error')
 * 会直接抛成未捕获异常、整个进程退出。主客户端一直挂着（见下），但
 * duplicate() 出来的新客户端不继承任何监听——P3 返工五的正式机事故正是
 * 如此：重建 Redis 容器时两个 duplicate 客户端先后无监听报错，进程退出、
 * 接口 502、上行消费中断，靠 restart 策略才恢复。凡是新建/复制客户端，
 * 一律先过这里再用。
 */
export function logRedisErrors(client: RedisClient, logger: FastifyBaseLogger): RedisClient {
  let last = 0
  client.on('error', (error: unknown) => {
    if (Date.now() - last > 30_000) logger.warn({ err: error }, 'Redis 连接异常')
    last = Date.now()
  })
  return client
}

/** 复制一个带 error 监听的 Redis 客户端（duplicate 不继承监听，见 logRedisErrors）。 */
export function duplicateRedisClient(source: RedisClient, logger: FastifyBaseLogger): RedisClient {
  return logRedisErrors(source.duplicate(), logger)
}

/**
 * 进程级基础设施：应用连接池（zhijing_app，RLS 生效）、投递连接池（zhijing_relay）、Redis、pg-boss、Outbox 投递器。
 * 创建时不阻塞等待 Redis：连不上时 /readyz 报未就绪，连上后自动恢复。
 */
export function createInfrastructure(config: ApiConfig, logger: FastifyBaseLogger): Infrastructure {
  // 连接池参数（第七件·12）：生产机 CPU 被超卖（steal 70%+），建连与排队都比正常机器慢，
  // 原默认「等连接 5 秒超时 + 无保底连接 + 空闲 30 秒全关」会把慢放大成 pg-pool
  // "timeout exceeded when trying to connect" 的 500。故：
  // - connectionTimeoutMillis 5s → 15s：池满排队时给在途慢查询留出跑完的时间，
  //   而不是让新请求 5 秒就整批失败（语句本身另有 15s statement_timeout 兜底）。
  // - min：app 池保底 2 条、relay 池保底 1 条常驻，空闲期过后突发请求不必现场建连
  //   （慢机上建连要 fork + 认证，冷启动排队正是超时高发段）。
  // - idleTimeoutMillis 30s → 60s：建连贵，空闲连接多留一会儿，减少反复建连的抖动；
  //   60s 仍足够短，不会长期占着 PG 的连接名额。
  // - app 池 max 10 → 20：同一进程里 HTTP 与后台 worker（上行消费、领域事件）共用此池，
  //   10 条在瓦片/列表并发下偏紧；PG 侧 max_connections=100，api 进程两个池加 pg-boss
  //   自有池合计上限约 34，留有余量。relay 池只跑 Outbox 投递与定时清理，max 4 维持。
  const appPool = createPool({
    url: config.database.appUrl,
    applicationName: `${config.serviceName}`,
    max: 20,
    min: 2,
    idleTimeoutMillis: 60_000,
    connectionTimeoutMillis: 15_000,
    statementTimeoutMs: 15_000,
    onError: (error) => logger.error({ err: error }, '应用连接池出错'),
  })
  const relayPool = createPool({
    url: config.database.relayUrl,
    applicationName: `${config.serviceName}-relay`,
    max: 4,
    min: 1,
    idleTimeoutMillis: 60_000,
    connectionTimeoutMillis: 15_000,
    onError: (error) => logger.error({ err: error }, '投递连接池出错'),
  })
  const db = createDatabase(appPool)
  // Server-Timing 的 DB 耗时归集（B2-3）：两个池的新连接都包一层查询计时
  instrumentPool(appPool)
  instrumentPool(relayPool)

  const redis: RedisClient = createClient({
    url: config.redisUrl,
    // 断线时命令立即失败（就绪检查要的是"现在能不能用"），不在内存里排队
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 3_000,
      reconnectStrategy: (retries) => Math.min(200 * 2 ** retries, 10_000),
    },
  })
  logRedisErrors(redis, logger)
  redis
    .connect()
    .catch((error: unknown) => logger.warn({ err: error }, 'Redis 首次连接失败，后台重试'))

  const storage = createObjectStorage(config.storageEnv)
  logger.info({ driver: storage.driver }, '对象存储已就绪')

  const events = new DomainEventBus()
  const realtime = new RedisRealtimeHub(duplicateRedisClient(redis, logger))
  const boss = createBoss({
    url: config.database.relayUrl,
    applicationName: `${config.serviceName}-boss`,
    onError: (error) => logger.error({ err: error }, 'pg-boss 出错'),
  })
  let trackRun: (<T>(jobKey: string, fn: () => Promise<T>) => Promise<T>) | undefined
  const relay = new OutboxRelay({
    pool: relayPool,
    sinks: [pgBossSink(boss), redisSink(redis)],
    validate: validateEvent,
    logger,
    trackRun: (fn) => (trackRun ? trackRun('outbox-relay', fn) : fn()),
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

    setTrackRun(track) {
      trackRun = track
    },

    async startWorkers(workerLogger, track) {
      const run = (key: string, fn: () => Promise<void>) => (track ? track(key, fn) : fn())
      await boss.start()
      await ensureQueues(boss)
      await boss.work<OutboxEvent>(QUEUES.domainEvents, { batchSize: 10 }, async (jobs) => {
        await run('domain-events', async () => {
          for (const job of jobs) await events.dispatch(job.data)
        })
      })
      await boss.schedule(QUEUES.maintenance, '*/15 * * * *')
      await boss.work(QUEUES.maintenance, async () => {
        await run('maintenance', async () => {
          const outbox = await purgePublishedOutbox(relayPool)
          const keys = await purgeExpiredIdempotencyKeys(relayPool)
          const tombstones = await purgeExpiredCredentialTombstones(relayPool)
          // 过期没传完的分片：先删分片对象，再让行随之消失（行已在上面删掉，这里按返回的清单清对象）
          const operations = await purgeSpaceEditOperations(relayPool, {
            retentionDays: config.editOperationRetentionDays,
            keepPerSpace: config.editOperationKeepPerSpace,
          })
          const uploads = await purgeExpiredMediaUploads(relayPool)
          let uploadParts = 0
          for (const upload of uploads) {
            const count = Math.ceil(upload.received / upload.chunkSize)
            for (let index = 0; index < count; index += 1) {
              await storage
                .delete(`media-uploads/${upload.tenantId}/${upload.uploadId}/${index}.part`)
                .catch(() => {})
              uploadParts += 1
            }
          }
          workerLogger.info(
            {
              outbox,
              idempotencyKeys: keys,
              tombstones,
              operations,
              uploads: uploads.length,
              uploadParts,
            },
            '定时清理完成',
          )
        })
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

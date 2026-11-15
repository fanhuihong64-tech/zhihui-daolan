import type pg from 'pg'
import { PgBoss } from 'pg-boss'
import type { EventSink, OutboxEvent } from './outbox.ts'

/** pg-boss 所在 schema（迁移 0000 建好，归 zhijing_relay 所有）。 */
export const BOSS_SCHEMA = 'pgboss'

/** 全部队列在这里登记，启动时幂等创建。 */
export const QUEUES = {
  /** 领域事件：Outbox 投递器写入，各模块订阅处理（至少一次，消费端按事件 ID 去重） */
  domainEvents: 'domain-events',
  /** 领域事件重试耗尽后进入死信队列，人工排查后可 redrive */
  domainEventsDead: 'domain-events-dead',
  /** 定时维护：清理已投递的 outbox 与过期幂等键 */
  maintenance: 'maintenance',
  /** 底图切片（M2）：一张图一个任务，单 worker 串行跑（libvips 自己多线程）；失败重试 2 次 */
  basemapTiles: 'basemap-tiles',
  /** 讲解音频合成（M2 I4）：一条语言内容一个任务；限速、熔断在服务里做；可重试错误指数退避 5 次 */
  ttsSynthesize: 'tts-synthesize',
  ttsSynthesizeDead: 'tts-synthesize-dead',
  /** 常用短语音频合成（实时语音翻译第一期）：一条「短语 × 语种」一个任务；与讲解音频同样退避 5 次 */
  phraseSynthesize: 'phrase-synthesize',
  phraseSynthesizeDead: 'phrase-synthesize-dead',
  /** 发布版本生成（M3）：收集、签名、完整包与差分包进对象存储；失败重试 1 次 */
  releaseBuild: 'release-build',
  /** 定时发布（迁移 0021）：延时任务，到点唤醒执行一条待发布；不重试（执行失败落在业务表里） */
  releaseSchedule: 'release-schedule',
  /** 视频转 H.264 1080p（迁移 0017）：一条视频一个任务，单 worker 串行跑（ffmpeg 自己多线程）；失败在服务里记原因不重试 */
  mediaTranscode: 'media-transcode',
  /** 现场求助超时升级（迁移 0022）：建单时排一个 60 秒后的检查；仍待接则升级通知更多人。失败重试 3 次 */
  assistEscalate: 'assist-escalate',
  /**
   * 路网自动重算（B3-3）：设备位 / 点位挪动、路网保存后按空间排一个任务（singletonKey = spaceId，
   * 2 秒防抖）；重挂漂移的入口、算全部设备位的路线并记运行摘要。CPU 活，单 worker 串行。
   */
  routeRecompute: 'route-recompute',
  /**
   * 健康巡检（B3-4）：每 5 分钟检查数据库、Redis、对象存储、队列、下发与路网，
   * 结果写 system_health_checks，状态变化发站内通知。只在跑 worker 的实例上执行一次（pg-boss 定时任务）。
   */
  healthPatrol: 'health-patrol',
  /** 素材缩略图派生（迁移 0041，B4-1）：一张图一个任务，一次解码出三档 WebP；失败在服务里记原因不重试 */
  mediaDerive: 'media-derive',
} as const

export interface CreateBossOptions {
  /** zhijing_relay 的连接串 */
  url: string
  applicationName?: string
  /** 是否运行 pg-boss 自身的维护、定时任务（只做投递 / 只入队的进程可关） */
  supervise?: boolean
  schedule?: boolean
  max?: number
  /** pg-boss 的池级错误：记录日志用，不抛到进程级；其内部连接池会按自身机制重连 */
  onError?: (error: Error) => void
}

/** 默认只记一行，别把整条连接串带出来 */
function logBossError(error: Error) {
  console.error(`[db] pg-boss 出错（队列会按自身机制重连）：${error.message}`)
}

export function createBoss(options: CreateBossOptions): PgBoss {
  const boss = new PgBoss({
    connectionString: options.url,
    schema: BOSS_SCHEMA,
    application_name: options.applicationName ?? 'zhijing-boss',
    max: options.max ?? 5,
    // schema 已由迁移建好；表结构由 pg-boss 自己建与升级
    createSchema: false,
    migrate: true,
    supervise: options.supervise ?? true,
    schedule: options.schedule ?? true,
  })
  // pg-boss 继承 EventEmitter：没挂 error 监听时，池被服务端掐断会直接炸掉进程。
  // 这里只记录并让 pg-boss 自己重连；入队 / 取任务本身的错误仍按原样抛给调用方。
  boss.on('error', (error: Error) => {
    try {
      ;(options.onError ?? logBossError)(error)
    } catch {
      // 日志本身出错也不能抛到进程级
    }
  })
  return boss
}

/** 幂等创建全部队列（领域事件带指数退避重试与死信）。 */
export async function ensureQueues(boss: PgBoss): Promise<void> {
  await boss.createQueue(QUEUES.domainEventsDead, { retentionSeconds: 14 * 24 * 3600 })
  await boss.createQueue(QUEUES.domainEvents, {
    retryLimit: 8,
    retryDelay: 2,
    retryBackoff: true,
    retryDelayMax: 3600,
    deadLetter: QUEUES.domainEventsDead,
  })
  await boss.createQueue(QUEUES.maintenance, { retryLimit: 1 })
  await boss.createQueue(QUEUES.assistEscalate, { retryLimit: 3, retryDelay: 5 })
  await boss.createQueue(QUEUES.mediaTranscode, { retryLimit: 1, expireInSeconds: 3600 })
  await boss.createQueue(QUEUES.mediaDerive, { retryLimit: 1, expireInSeconds: 600 })
  await boss.createQueue(QUEUES.basemapTiles, {
    retryLimit: 2,
    retryDelay: 30,
    // 20000 像素级的大图切片要几分钟，给足一小时
    expireInSeconds: 3600,
  })
  await boss.createQueue(QUEUES.ttsSynthesizeDead, { retentionSeconds: 14 * 24 * 3600 })
  await boss.createQueue(QUEUES.ttsSynthesize, {
    retryLimit: 4,
    retryDelay: 5,
    retryBackoff: true,
    retryDelayMax: 600,
    expireInSeconds: 600,
    deadLetter: QUEUES.ttsSynthesizeDead,
  })
  await boss.createQueue(QUEUES.phraseSynthesizeDead, { retentionSeconds: 14 * 24 * 3600 })
  await boss.createQueue(QUEUES.phraseSynthesize, {
    retryLimit: 4,
    retryDelay: 5,
    retryBackoff: true,
    retryDelayMax: 600,
    expireInSeconds: 600,
    deadLetter: QUEUES.phraseSynthesizeDead,
  })
  await boss.createQueue(QUEUES.releaseBuild, {
    retryLimit: 1,
    retryDelay: 30,
    expireInSeconds: 3600,
  })
  await boss.createQueue(QUEUES.releaseSchedule, { retryLimit: 0, expireInSeconds: 900 })
  await boss.createQueue(QUEUES.routeRecompute, {
    retryLimit: 2,
    retryDelay: 10,
    expireInSeconds: 120,
  })
  await boss.createQueue(QUEUES.healthPatrol, {
    retryLimit: 1,
    retryDelay: 30,
    expireInSeconds: 120,
  })
}

/**
 * 投递目标：把事件写进 pg-boss 的 domain-events 队列。
 * 用投递器事务的连接写入，"入队"与"标记 outbox 已投递"在同一个事务里，不会丢也不会多。
 */
export function pgBossSink(boss: PgBoss): EventSink {
  return {
    name: 'pg-boss',
    async deliver(event: OutboxEvent, client: pg.ClientBase) {
      await boss.send(QUEUES.domainEvents, event as unknown as object, {
        db: { executeSql: (text, values) => client.query(text, values as unknown[]) },
      })
    },
  }
}

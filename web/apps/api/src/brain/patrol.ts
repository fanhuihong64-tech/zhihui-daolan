import type { StatsFs } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { memoryUsage } from 'node:process'
import { type Database, sql, withTenant } from '@zhijing/db'
import type { ObjectStorage } from '@zhijing/storage'
import { BRAIN_TASKS, type BrainTask, DEAD_LETTER_QUEUES, registeredQueues } from './registry.js'
import { describeError, type JobTracker } from './tracking.js'

/**
 * 健康巡检（B3-4）：一次跑完全部检查项，返回结果；落库、告警由 BrainService 做。
 * 单次目标 ≤ 2 秒：只读查询 + 少量计数，不扫大表、不看单个设备明细。
 */

export type CheckStatus = 'ok' | 'warn' | 'error'

export interface CheckResult {
  key: string
  name: string
  status: CheckStatus
  message: string
  details?: Record<string, unknown> | undefined
}

/** 与租户有关的异常：除平台级巡检外，还要给该租户的管理员发一条站内通知 */
export interface TenantIssue {
  tenantId: string
  key: string
  name: string
  status: CheckStatus
  message: string
  count: number
  link: string
  permission: 'device.slot.manage' | 'space.route.manage'
}

export interface QueueStatsLike {
  name: string
  queuedCount: number
  activeCount: number
  deferredCount: number
  failedCount: number
  readyOldestSeconds: number | null
}

export interface BossLike {
  getQueueStats(name: string): Promise<QueueStatsLike[]>
}

export interface BrainRedisLike {
  isReady: boolean
  ping(): Promise<string>
}

export interface PatrolOptions {
  /** 当前 api 版本（写进进程检查的 details） */
  version: string
  instance: string
  /** DEVICE_GATEWAY_URL（ws:// 或 wss://） */
  gatewayUrl: string | null
  /** 内容包签名密钥是否配置；没配时发布不可用 */
  signingConfigured: boolean
  /** 磁盘检查的分区（对象存储目录；S3 驱动时是本机临时目录） */
  storageDir: string
  /** 服务启动时间（毫秒），用作「从没跑过」任务的宽限期 */
  startedAt: number
}

export interface PatrolDeps {
  db: Database
  redis?: BrainRedisLike | undefined
  storage: ObjectStorage
  boss: BossLike
  tracker: JobTracker
  /** 当前有设备的租户（巡检只查这些租户的明细；平台租户没有设备） */
  tenants: () => Promise<string[]>
  options: PatrolOptions
  log?: { warn(obj: unknown, msg: string): void } | undefined
  fetch?: typeof fetch | undefined
  now?: (() => Date) | undefined
}

export interface PatrolRun {
  results: CheckResult[]
  tenantIssues: TenantIssue[]
  durationMs: number
}

const STORAGE_PROBE_KEY = 'health/patrol/probe.txt'
const SLOW_QUERY_SECONDS = 5
const QUEUE_BACKLOG_WARN = 100
const QUEUE_WAIT_WARN_SECONDS = 300
const OUTBOX_WAIT_WARN_SECONDS = 120
const ROLLOUT_STUCK_MINUTES = 30
const DISK_WARN_RATIO = 0.15
const DISK_ERROR_RATIO = 0.05
const EVENT_LOOP_WARN_MS = 200
const RSS_WARN_BYTES = 1.5 * 1024 * 1024 * 1024

export class BrainPatrol {
  readonly #db: Database
  readonly #redis: BrainRedisLike | undefined
  readonly #storage: ObjectStorage
  readonly #boss: BossLike
  readonly #tracker: JobTracker
  readonly #tenants: () => Promise<string[]>
  readonly #options: PatrolOptions
  readonly #log: PatrolDeps['log']
  readonly #fetch: typeof fetch
  readonly #now: () => Date
  readonly #loopDelay = monitorEventLoopDelay({ resolution: 20 })
  readonly #queueCache = new Map<string, QueueStatsLike[] | Error>()

  constructor(deps: PatrolDeps) {
    this.#db = deps.db
    this.#redis = deps.redis
    this.#storage = deps.storage
    this.#boss = deps.boss
    this.#tracker = deps.tracker
    this.#tenants = deps.tenants
    this.#options = deps.options
    this.#log = deps.log
    this.#fetch = deps.fetch ?? fetch
    this.#now = deps.now ?? (() => new Date())
    this.#loopDelay.enable()
  }

  close(): void {
    this.#loopDelay.disable()
  }

  async run(): Promise<PatrolRun> {
    const started = performance.now()
    this.#queueCache.clear()
    const tenants = await this.#tenants().catch((error: unknown) => {
      this.#log?.warn({ err: error }, '巡检读取租户列表失败')
      return [] as string[]
    })

    const tenantIssues: TenantIssue[] = []
    const results = await Promise.all([
      this.#safe('database', '数据库', () => this.#checkDatabase()),
      this.#safe('redis', 'Redis', () => this.#checkRedis()),
      this.#safe('storage', '对象存储', () => this.#checkStorage()),
      this.#safe('disk', '磁盘空间', () => this.#checkDisk()),
      this.#safe('queues', '任务队列', () => this.#checkQueues()),
      this.#safe('dead_letters', '死信队列', () => this.#checkDeadLetters()),
      this.#safe('outbox', '事件投递', () => this.#checkOutbox(tenants)),
      this.#safe('gateway', '设备网关', () => this.#checkGateway()),
      this.#safe('devices', '设备在线', () => this.#checkDevices(tenants)),
      this.#safe('rollout', '内容下发', () => this.#checkRollout(tenants, tenantIssues)),
      this.#safe('route', '路网重算', () => this.#checkRoute(tenants, tenantIssues)),
      this.#safe('signing', '内容包签名', async () => this.#checkSigning()),
      this.#safe('process', '进程', async () => this.#checkProcess()),
      this.#safe('jobs', '后台任务', () => this.#checkJobs()),
    ])

    return { results, tenantIssues, durationMs: Math.round(performance.now() - started) }
  }

  async #safe(key: string, name: string, check: () => Promise<CheckResult>): Promise<CheckResult> {
    try {
      return await check()
    } catch (error) {
      const message = describeError(error)
      this.#log?.warn({ check: key, err: error }, '巡检项执行失败')
      return { key, name, status: 'error', message: `${name}检查失败：${message}` }
    }
  }

  async #checkDatabase(): Promise<CheckResult> {
    const { rows } = await this.#db.execute<{ slow: number; connections: number }>(sql`
      select
        count(*) filter (
          where state = 'active' and now() - query_start > interval '${sql.raw(String(SLOW_QUERY_SECONDS))} seconds'
            and pid <> pg_backend_pid()
        )::int as slow,
        count(*)::int as connections
      from pg_stat_activity
      where datname = current_database()
    `)
    const slow = Number(rows[0]?.slow ?? 0)
    const connections = Number(rows[0]?.connections ?? 0)
    return {
      key: 'database',
      name: '数据库',
      status: slow > 0 ? 'warn' : 'ok',
      message: slow > 0 ? `数据库可连，有 ${slow} 条慢查询（超过 5 秒）` : '数据库可连，没有慢查询',
      details: { slowQueries: slow, connections },
    }
  }

  async #checkRedis(): Promise<CheckResult> {
    if (!this.#redis) {
      return { key: 'redis', name: 'Redis', status: 'error', message: '没有配置 Redis 连接' }
    }
    const started = performance.now()
    const pong = await withTimeout(this.#redis.ping(), 1_500, 'Redis PING 超时')
    if (pong !== 'PONG') throw new Error(`Redis PING 返回 ${pong}`)
    return {
      key: 'redis',
      name: 'Redis',
      status: 'ok',
      message: 'Redis 可连',
      details: { ms: Math.round(performance.now() - started) },
    }
  }

  async #checkStorage(): Promise<CheckResult> {
    const started = performance.now()
    const body = new TextEncoder().encode(this.#now().toISOString())
    await this.#storage.put(STORAGE_PROBE_KEY, body, { contentType: 'text/plain' })
    const stored = await this.#storage.get(STORAGE_PROBE_KEY)
    if (!stored) throw new Error('写入后读不到探针对象')
    await this.#storage.delete(STORAGE_PROBE_KEY)
    return {
      key: 'storage',
      name: '对象存储',
      status: 'ok',
      message: `对象存储可读写（${this.#storage.driver}，${Math.round(performance.now() - started)} 毫秒）`,
      details: { driver: this.#storage.driver },
    }
  }

  async #checkDisk(): Promise<CheckResult> {
    // 只读：不清目录、不建目录。存储目录可能还没建（第一次上传前不存在）或容器里不可写，
    // 这时量最近存在的上级目录所在的文件系统，别把「还没写东西 / 挂载只读」报成巡检失败。
    const { stats, measuredPath } = await statfsNearest(this.#options.storageDir)
    const total = stats.blocks * stats.bsize
    const free = stats.bavail * stats.bsize
    const ratio = total > 0 ? free / total : 0
    const percent = Math.round(ratio * 1000) / 10
    const status: CheckStatus =
      ratio < DISK_ERROR_RATIO ? 'error' : ratio < DISK_WARN_RATIO ? 'warn' : 'ok'
    return {
      key: 'disk',
      name: '磁盘空间',
      status,
      message:
        status === 'ok'
          ? `剩余 ${percent}%`
          : `剩余 ${percent}%，${status === 'error' ? '已低于 5%' : '已低于 15%'}，请清理磁盘`,
      details: {
        path: this.#options.storageDir,
        measuredPath,
        totalBytes: total,
        freeBytes: free,
        freePercent: percent,
      },
    }
  }

  async #queueStats(name: string): Promise<QueueStatsLike[]> {
    const cached = this.#queueCache.get(name)
    if (cached instanceof Error) throw cached
    if (cached) return cached
    try {
      const list = await this.#boss.getQueueStats(name)
      this.#queueCache.set(name, list)
      return list
    } catch (error) {
      this.#queueCache.set(name, error instanceof Error ? error : new Error(String(error)))
      throw error
    }
  }

  async #checkQueues(): Promise<CheckResult> {
    const names = registeredQueues()
    const details: Record<string, unknown>[] = []
    const failures: string[] = []
    let backlog = 0
    let oldest = 0
    let worst: CheckStatus = 'ok'
    for (const name of names) {
      try {
        const list = await this.#queueStats(name)
        const stats = list.at(-1)
        if (!stats) continue
        const queued = Number(stats.queuedCount ?? 0) + Number(stats.deferredCount ?? 0)
        backlog += queued
        oldest = Math.max(oldest, Number(stats.readyOldestSeconds ?? 0))
        details.push({
          queue: name,
          queued,
          active: Number(stats.activeCount ?? 0),
          failed: Number(stats.failedCount ?? 0),
          oldestWaitSeconds: stats.readyOldestSeconds ?? null,
        })
      } catch (error) {
        failures.push(`${name}：${describeError(error)}`)
      }
    }
    if (failures.length) {
      return {
        key: 'queues',
        name: '任务队列',
        status: 'error',
        message:
          failures.length === names.length
            ? `任务队列读不到，pg-boss 表可能不存在（${failures[0]}）`
            : `${failures.length} 个队列读不到（${failures[0]}）`,
        details: { failures },
      }
    }
    if (backlog > QUEUE_BACKLOG_WARN || oldest > QUEUE_WAIT_WARN_SECONDS) worst = 'warn'
    return {
      key: 'queues',
      name: '任务队列',
      status: worst,
      message:
        worst === 'ok'
          ? '队列没有积压'
          : `排队 ${backlog} 个任务，最久等待 ${formatDuration(oldest * 1000)}`,
      details: { queues: details },
    }
  }

  async #checkDeadLetters(): Promise<CheckResult> {
    const all: { queue: string; count: number }[] = []
    for (const dead of DEAD_LETTER_QUEUES) {
      const list = await this.#queueStats(dead.queue).catch(() => [])
      const stats = list.at(-1)
      const count = stats ? Number(stats.queuedCount ?? 0) + Number(stats.deferredCount ?? 0) : 0
      all.push({ queue: dead.queue, count })
    }
    const total = all.reduce((sum, item) => sum + item.count, 0)
    return {
      key: 'dead_letters',
      name: '死信队列',
      status: total > 0 ? 'warn' : 'ok',
      message: total > 0 ? `死信队列有 ${total} 条任务，需要人工确认后重新入队` : '没有死信',
      details: { queues: all },
    }
  }

  async #checkOutbox(tenants: string[]): Promise<CheckResult> {
    let pending = 0
    let oldest = 0
    for (const tenantId of tenants) {
      const { rows } = await withTenant(this.#db, tenantId, (tx) =>
        tx.execute<{ pending: number; oldest_seconds: number | null }>(sql`
          select count(*)::int as pending,
                 extract(epoch from now() - min(created_at))::float8 as oldest_seconds
            from outbox
           where published_at is null and available_at <= now()
        `),
      )
      pending += Number(rows[0]?.pending ?? 0)
      oldest = Math.max(oldest, Number(rows[0]?.oldest_seconds ?? 0))
    }
    return {
      key: 'outbox',
      name: '事件投递',
      status: oldest > OUTBOX_WAIT_WARN_SECONDS ? 'warn' : 'ok',
      message:
        pending === 0
          ? '没有待投递的事件'
          : oldest > OUTBOX_WAIT_WARN_SECONDS
            ? `${pending} 条事件没投出去，最久等了 ${formatDuration(oldest * 1000)}`
            : `${pending} 条事件待投递，最长等待 ${formatDuration(oldest * 1000)}`,
      details: { pending, oldestWaitSeconds: oldest },
    }
  }

  async #checkGateway(): Promise<CheckResult> {
    const url = gatewayHealthUrl(this.#options.gatewayUrl)
    if (!url) {
      return {
        key: 'gateway',
        name: '设备网关',
        status: 'ok',
        message: '没有配置设备网关（不影响后台）',
      }
    }
    const started = performance.now()
    const response = await this.#fetch(url, { signal: AbortSignal.timeout(2_000) })
    if (!response.ok) throw new Error(`网关健康口返回 ${response.status}`)
    return {
      key: 'gateway',
      name: '设备网关',
      status: 'ok',
      message: `网关可连（${Math.round(performance.now() - started)} 毫秒）`,
      details: { url },
    }
  }

  async #checkDevices(tenants: string[]): Promise<CheckResult> {
    let total = 0
    let online = 0
    let disconnects = 0
    for (const tenantId of tenants) {
      const { rows } = await withTenant(this.#db, tenantId, (tx) =>
        tx.execute<{ total: number; online: number; disconnects: number }>(sql`
          select count(*) filter (where lifecycle = 'active')::int as total,
                 count(*) filter (where lifecycle = 'active' and last_seen_at > now() - interval '300 seconds')::int as online,
                 count(*) filter (where last_disconnected_at > now() - interval '1 hour')::int as disconnects
            from devices
           where deleted_at is null
        `),
      )
      total += Number(rows[0]?.total ?? 0)
      online += Number(rows[0]?.online ?? 0)
      disconnects += Number(rows[0]?.disconnects ?? 0)
    }
    const allOffline = total > 0 && online === 0
    return {
      key: 'devices',
      name: '设备在线',
      status: allOffline ? 'warn' : 'ok',
      message: allOffline
        ? `全部 ${total} 台设备离线`
        : `${online} / ${total} 台在线，过去一小时断线 ${disconnects} 次`,
      details: { total, online, disconnectsLastHour: disconnects },
    }
  }

  async #checkRollout(tenants: string[], issues: TenantIssue[]): Promise<CheckResult> {
    let stuck = 0
    let failing = 0
    const byTenant: Record<string, { stuck: number; failing: number }> = {}
    for (const tenantId of tenants) {
      const { rows } = await withTenant(this.#db, tenantId, (tx) =>
        tx.execute<{ stuck: number; failing: number }>(sql`
          select count(*) filter (
                   where status in ('downloading', 'verifying')
                     and updated_at < now() - interval '${sql.raw(String(ROLLOUT_STUCK_MINUTES))} minutes'
                 )::int as stuck,
                 count(distinct device_id) filter (
                   where status = 'failed' and updated_at > now() - interval '1 hour'
                 )::int as failing
            from rollout_targets
        `),
      )
      const row = { stuck: Number(rows[0]?.stuck ?? 0), failing: Number(rows[0]?.failing ?? 0) }
      if (row.stuck === 0 && row.failing === 0) continue
      stuck += row.stuck
      failing += row.failing
      byTenant[tenantId] = row
      issues.push({
        tenantId,
        key: 'rollout',
        name: '内容下发',
        status: 'warn',
        message: `${row.stuck} 台卡在下载、${row.failing} 台连续失败`,
        count: row.stuck + row.failing,
        link: '/release',
        permission: 'device.slot.manage',
      })
    }
    return {
      key: 'rollout',
      name: '内容下发',
      status: stuck > 0 || failing > 0 ? 'warn' : 'ok',
      message:
        stuck === 0 && failing === 0
          ? '没有卡住或连续失败的下发'
          : `${stuck} 台卡在下载或校验超过 ${ROLLOUT_STUCK_MINUTES} 分钟，${failing} 台最近一小时下发失败`,
      details: { stuck, failing, byTenant },
    }
  }

  async #checkRoute(tenants: string[], issues: TenantIssue[]): Promise<CheckResult> {
    let failed = 0
    let withIssues = 0
    let deferred = 0
    const byTenant: Record<string, { failed: number; withIssues: number; deferred: number }> = {}
    for (const tenantId of tenants) {
      const { rows } = await withTenant(this.#db, tenantId, (tx) =>
        tx.execute<{ failed: number; with_issues: number; deferred: number }>(sql`
          with latest as (
            select distinct on (space_id) space_id, status, issues
              from route_recompute_runs
             order by space_id, created_at desc
          )
          select count(*) filter (where status = 'failed')::int as failed,
                 count(*) filter (where status = 'ok' and issues > 0)::int as with_issues,
                 count(*) filter (where status = 'deferred')::int as deferred
            from latest
        `),
      )
      const row = {
        failed: Number(rows[0]?.failed ?? 0),
        withIssues: Number(rows[0]?.with_issues ?? 0),
        deferred: Number(rows[0]?.deferred ?? 0),
      }
      if (row.failed === 0 && row.withIssues === 0 && row.deferred === 0) continue
      failed += row.failed
      withIssues += row.withIssues
      deferred += row.deferred
      byTenant[tenantId] = {
        failed: row.failed,
        withIssues: row.withIssues,
        deferred: row.deferred,
      }
      issues.push({
        tenantId,
        key: 'route',
        name: '路网重算',
        status: 'warn',
        message: `${row.failed} 个空间重算失败、${row.withIssues} 个空间路网检查有问题`,
        count: row.failed + row.withIssues,
        link: '/space',
        permission: 'space.route.manage',
      })
    }
    return {
      key: 'route',
      name: '路网重算',
      status: failed > 0 || withIssues > 0 ? 'warn' : 'ok',
      message:
        failed === 0 && withIssues === 0
          ? deferred > 0
            ? `没有失败；${deferred} 个空间正在编辑，重算稍后再跑`
            : '最近一次路网重算都正常'
          : `${failed} 个空间最近一次重算失败，${withIssues} 个空间路网检查有问题`,
      details: { failed, withIssues, deferred, byTenant },
    }
  }

  async #checkSigning(): Promise<CheckResult> {
    return {
      key: 'signing',
      name: '内容包签名',
      status: this.#options.signingConfigured ? 'ok' : 'error',
      message: this.#options.signingConfigured
        ? '内容包签名密钥已配置'
        : '内容包签名密钥没有配置，发布不可用',
    }
  }

  async #checkProcess(): Promise<CheckResult> {
    const rss = memoryUsage().rss
    const p99 = Math.round((this.#loopDelay.percentile(99) / 1e6) * 10) / 10
    const status: CheckStatus = p99 > EVENT_LOOP_WARN_MS || rss > RSS_WARN_BYTES ? 'warn' : 'ok'
    return {
      key: 'process',
      name: '进程',
      status,
      message:
        status === 'ok'
          ? `内存 ${Math.round(rss / 1024 / 1024)} MB，事件循环延迟 p99 ${p99} 毫秒`
          : `内存 ${Math.round(rss / 1024 / 1024)} MB，事件循环延迟 p99 ${p99} 毫秒，偏高`,
      details: {
        rssBytes: rss,
        eventLoopP99Ms: p99,
        uptimeSeconds: Math.round(process.uptime()),
        version: this.#options.version,
        instance: this.#options.instance,
      },
    }
  }

  async #checkJobs(): Promise<CheckResult> {
    const now = this.#now().getTime()
    const tasks: Record<string, unknown>[] = []
    const problems: string[] = []
    let worst: CheckStatus = 'ok'
    for (const task of BRAIN_TASKS) {
      const [latest, history] = await Promise.all([
        this.#tracker.latest(task.key),
        this.#tracker.history(task.key, 20),
      ])
      const failures = history.filter((run) => run.status === 'failed').length
      const successRate = history.length > 0 ? 1 - failures / history.length : null
      const backlog = task.queue ? await this.#backlog(task.queue) : 0
      const taskProblems: string[] = []
      const lastAt = latest ? Date.parse(latest.at) : null
      const expectedMs = task.expectedEverySeconds * 1_000
      const sinceLast = lastAt === null ? now - this.#options.startedAt : now - lastAt
      const shouldCheckFresh = task.kind !== 'queue' || backlog > 0 || task.backlogOnly !== true
      if (shouldCheckFresh && sinceLast > expectedMs * 3) {
        const never = lastAt === null
        taskProblems.push(
          never ? '还没有成功运行过' : `已 ${formatDuration(sinceLast)} 没有成功运行`,
        )
        if (sinceLast > expectedMs * 10) worst = 'error'
        else if (worst === 'ok') worst = 'warn'
      }
      if (history.length >= 5 && failures / history.length > 0.3) {
        taskProblems.push(`最近 ${history.length} 次失败 ${failures} 次`)
        if (worst === 'ok') worst = 'warn'
      }
      if (latest?.status === 'failed') {
        taskProblems.push(`最近一次失败：${latest.error ?? '原因未记录'}`)
        if (worst === 'ok') worst = 'warn'
      }
      if (taskProblems.length > 0) problems.push(`${task.name}（${taskProblems.join('，')}）`)
      tasks.push({
        key: task.key,
        name: task.name,
        kind: task.kind,
        cpuHeavy: task.cpuHeavy,
        lastRunAt: latest?.at ?? null,
        lastStatus: latest?.status ?? null,
        lastDurationMs: latest?.ms ?? null,
        lastError: latest?.error ?? null,
        runs: history.length,
        successRate,
        backlog,
        problems: taskProblems,
      })
    }
    return {
      key: 'jobs',
      name: '后台任务',
      status: worst,
      message:
        problems.length === 0
          ? `${BRAIN_TASKS.length} 个后台任务运行正常`
          : `${problems.length} 个任务需要注意：${problems.slice(0, 3).join('；')}`,
      details: { tasks },
    }
  }

  async #backlog(queue: string): Promise<number> {
    try {
      const list = await this.#queueStats(queue)
      const stats = list.at(-1)
      return stats ? Number(stats.queuedCount ?? 0) + Number(stats.deferredCount ?? 0) : 0
    } catch {
      return 0
    }
  }
}

/** ws://host/v1/device/connect → http://host/healthz */
export function gatewayHealthUrl(gatewayUrl: string | null): string | null {
  if (!gatewayUrl) return null
  try {
    const url = new URL(gatewayUrl)
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:'
    url.pathname = '/healthz'
    url.search = ''
    url.hash = ''
    return url.toString()
  } catch {
    return null
  }
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 秒'
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} 小时`
  return `${Math.round(hours / 24)} 天`
}

/**
 * 磁盘空间只读查询：statfs 需要一个存在的路径。从目标目录逐级往上找第一个存在的路径
 * （目录没建、路径中有一段是个文件都算），量它所在的文件系统；全程不创建、不写入。
 */
async function statfsNearest(target: string): Promise<{
  stats: StatsFs
  measuredPath: string
}> {
  let current = resolve(target)
  for (;;) {
    try {
      return { stats: await statfs(current), measuredPath: current }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'EACCES') throw error
      const parent = dirname(current)
      if (parent === current) throw error
      current = parent
    }
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export type { BrainTask }

import type {
  BrainCheck,
  BrainCheckStatus,
  BrainDeadLetter,
  BrainOverview,
  BrainRedriveInput,
  BrainRedriveOutput,
  BrainTaskView,
  NotificationCategory,
  Permission,
  TenantHealth,
  TenantHealthItem,
} from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import { type Database, desc, gte, sql, systemHealthChecks, withTenant } from '@zhijing/db'
import { appendAudit } from '../auth/access.js'
import { contractError } from '../auth/errors.js'
import type { NotificationRepository } from '../modules/notification/repository.js'
import {
  BrainPatrol,
  type BrainRedisLike,
  type CheckResult,
  type CheckStatus,
  type PatrolOptions,
  type QueueStatsLike,
  type TenantIssue,
} from './patrol.js'
import { BRAIN_TASKS, DEAD_LETTER_QUEUES } from './registry.js'
import type { BrainRedis, JobTracker } from './tracking.js'

export interface BrainBoss {
  getQueueStats(name: string): Promise<QueueStatsLike[]>
  redrive(name: string, options: { destination?: string; limit?: number }): Promise<number>
}

export interface BrainDirectory {
  usersWithPermission(tenantId: string, permission: Permission): Promise<string[]>
}

export type NotifySignal = (
  tenantId: string,
  rows: { id: string; userId: string; category: NotificationCategory }[],
) => Promise<void>

export interface BrainServiceDeps {
  db: Database
  redis?: BrainRedis | undefined
  storage: ConstructorParameters<typeof BrainPatrol>[0]['storage']
  boss: BrainBoss
  tracker: JobTracker
  notifications: NotificationRepository
  directory: BrainDirectory
  tenants: () => Promise<string[]>
  options: PatrolOptions
  signal?: NotifySignal | undefined
  log?: { warn(obj: unknown, msg: string): void } | undefined
  fetch?: typeof fetch | undefined
  now?: (() => Date) | undefined
}

const CHECK_STATE_PREFIX = 'zhijing:brain:check:'
const ALERT_DEDUPE_PREFIX = 'zhijing:brain:alert:'
const TENANT_STATE_PREFIX = 'zhijing:brain:tenantcheck:'
const KEEP_ROWS_PER_CHECK = 288
const ALERT_DEDUPE_SECONDS = 3600
const PATROL_LOCK_KEY = 'zhijing:brain:patrol:lock'
const PATROL_LOCK_SECONDS = 240

/**
 * 知径智慧导览大脑（B3-4 一期）：统一任务追踪的读侧、巡检落库与告警、死信重新入队。
 * 巡检只读；写的是 system_health_checks（平台级）和站内通知。失败不影响业务。
 */
export class BrainService {
  readonly #db: Database
  readonly #redis: BrainRedis | undefined
  readonly #boss: BrainBoss
  readonly #tracker: JobTracker
  readonly #notifications: NotificationRepository
  readonly #directory: BrainDirectory
  readonly #tenants: () => Promise<string[]>
  readonly #options: PatrolOptions
  readonly #signal: NotifySignal | undefined
  readonly #log: BrainServiceDeps['log']
  readonly #now: () => Date
  readonly #patrol: BrainPatrol
  #lockToken: string | null = null

  constructor(deps: BrainServiceDeps) {
    this.#db = deps.db
    this.#redis = deps.redis
    this.#boss = deps.boss
    this.#tracker = deps.tracker
    this.#notifications = deps.notifications
    this.#directory = deps.directory
    this.#tenants = deps.tenants
    this.#options = deps.options
    this.#signal = deps.signal
    this.#log = deps.log
    this.#now = deps.now ?? (() => new Date())
    this.#patrol = new BrainPatrol({
      db: deps.db,
      redis: deps.redis as BrainRedisLike | undefined,
      storage: deps.storage,
      boss: deps.boss,
      tracker: deps.tracker,
      tenants: deps.tenants,
      options: deps.options,
      log: deps.log,
      fetch: deps.fetch,
      now: deps.now,
    })
  }

  close(): void {
    this.#patrol.close()
  }

  /** 跑一次巡检：落库、按状态变化发站内通知。并发保护（多实例 / 手动触发）用 Redis 锁。 */
  async patrol(): Promise<{ durationMs: number; skipped: boolean }> {
    const locked = await this.#lock()
    if (!locked) return { durationMs: 0, skipped: true }
    try {
      const run = await this.#patrol.run()
      const runtime: CheckResult = {
        key: 'patrol_runtime',
        name: '巡检耗时',
        status: run.durationMs > 2_000 ? 'warn' : 'ok',
        message:
          run.durationMs > 2_000
            ? `本次巡检 ${run.durationMs} 毫秒，超过 2 秒`
            : `本次巡检 ${run.durationMs} 毫秒`,
        details: { durationMs: run.durationMs, instance: this.#options.instance },
      }
      const results = [...run.results, runtime]
      await this.#persist(results)
      await this.#alertChecks(results)
      await this.#alertTenants(run.tenantIssues)
      return { durationMs: run.durationMs, skipped: false }
    } finally {
      await this.#unlock()
    }
  }

  /** 后台「运行状态」：最近 24 小时巡检 + 任务追踪 + 队列积压 */
  async snapshot(actor: { tenantId: string }): Promise<BrainOverview> {
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(systemHealthChecks)
        .where(gte(systemHealthChecks.checkedAt, sql`now() - interval '24 hours'`))
        .orderBy(desc(systemHealthChecks.checkedAt)),
    )
    const grouped = new Map<string, typeof rows>()
    for (const row of rows) {
      const list = grouped.get(row.checkKey) ?? []
      list.push(row)
      grouped.set(row.checkKey, list)
    }
    const checks: BrainCheck[] = []
    for (const [key, list] of grouped) {
      const latest = list[0]
      if (!latest) continue
      checks.push({
        key,
        name: checkName(key),
        status: latest.status as BrainCheckStatus,
        message: latest.message,
        checkedAt: latest.checkedAt.toISOString(),
        history: [...list].reverse().map((row) => ({
          at: row.checkedAt.toISOString(),
          status: row.status as BrainCheckStatus,
        })),
      })
    }
    checks.sort((a, b) => checkOrder(a.key) - checkOrder(b.key))
    const counts = { ok: 0, warn: 0, error: 0 }
    for (const check of checks) counts[check.status] += 1
    const runtime = grouped.get('patrol_runtime')?.[0]
    const durationMs =
      runtime && typeof runtime.details === 'object' && runtime.details !== null
        ? Number((runtime.details as { durationMs?: unknown }).durationMs ?? 0) || null
        : null

    const stats = await this.#allQueueStats()
    const tasks = await this.#taskViews(stats)
    const deadLetters: BrainDeadLetter[] = DEAD_LETTER_QUEUES.map((dead) => ({
      queue: dead.queue,
      label: dead.label,
      count: queueCount(stats.get(dead.queue)),
    }))
    const live = BRAIN_TASKS.flatMap((task) => (task.queue ? [task.queue] : []))
    let queued = 0
    let oldest: number | null = null
    for (const name of new Set(live)) {
      const snapshot = stats.get(name)?.at(-1)
      if (!snapshot) continue
      queued += Number(snapshot.queuedCount ?? 0) + Number(snapshot.deferredCount ?? 0)
      const wait = snapshot.readyOldestSeconds ?? null
      if (wait !== null) oldest = Math.max(oldest ?? 0, Number(wait))
    }
    return {
      status: overall(counts),
      checkedAt: checks.length
        ? (checks
            .map((c) => c.checkedAt)
            .sort()
            .at(-1) ?? null)
        : null,
      durationMs,
      counts,
      checks,
      tasks,
      deadLetters,
      queueBacklog: { queued, oldestWaitSeconds: oldest },
      version: this.#options.version,
      nodeVersion: process.version,
      instance: this.#options.instance,
      uptimeSeconds: Math.round(process.uptime()),
    }
  }

  async patrolAndSnapshot(actor: { tenantId: string }): Promise<BrainOverview> {
    await this.patrol()
    return this.snapshot(actor)
  }

  /** 租户概览：只看自己项目有关的项（下发卡住、路网重算失败），不看平台级 */
  async tenantHealth(actor: { tenantId: string }): Promise<TenantHealth> {
    const items: TenantHealthItem[] = []
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const rollout = await tx.execute<{ stuck: number; failing: number }>(sql`
        select count(*) filter (
                 where status in ('downloading', 'verifying') and updated_at < now() - interval '30 minutes'
               )::int as stuck,
               count(distinct device_id) filter (
                 where status = 'failed' and updated_at > now() - interval '1 hour'
               )::int as failing
          from rollout_targets
      `)
      const stuck = Number(rollout.rows[0]?.stuck ?? 0)
      const failing = Number(rollout.rows[0]?.failing ?? 0)
      items.push({
        key: 'rollout',
        name: '内容下发',
        status: stuck > 0 || failing > 0 ? 'warn' : 'ok',
        message:
          stuck === 0 && failing === 0
            ? '没有卡住或连续失败的下发'
            : `${stuck} 台卡在下载或校验，${failing} 台最近一小时失败`,
        count: stuck + failing,
        link: '/release',
      })
      const route = await tx.execute<{ failed: number; with_issues: number }>(sql`
        with latest as (
          select distinct on (space_id) space_id, status, issues
            from route_recompute_runs
           order by space_id, created_at desc
        )
        select count(*) filter (where status = 'failed')::int as failed,
               count(*) filter (where status = 'ok' and issues > 0)::int as with_issues
          from latest
      `)
      const failed = Number(route.rows[0]?.failed ?? 0)
      const withIssues = Number(route.rows[0]?.with_issues ?? 0)
      items.push({
        key: 'route',
        name: '路网重算',
        status: failed > 0 || withIssues > 0 ? 'warn' : 'ok',
        message:
          failed === 0 && withIssues === 0
            ? '路网重算正常'
            : `${failed} 个空间重算失败，${withIssues} 个空间路网检查有问题`,
        count: failed + withIssues,
        link: '/space',
      })
    })
    return {
      status: items.some((item) => item.status === 'error')
        ? 'error'
        : items.some((item) => item.status === 'warn')
          ? 'warn'
          : 'ok',
      checkedAt: this.#now().toISOString(),
      items,
    }
  }

  /** 死信重新入队：按原队列投回去，写审计 */
  async redrive(
    actor: {
      tenantId: string
      userId: string
      ip?: string | undefined
      userAgent?: string | undefined
      traceId?: string | undefined
    },
    input: BrainRedriveInput,
  ): Promise<BrainRedriveOutput> {
    const dead = DEAD_LETTER_QUEUES.find((item) => item.queue === input.queue)
    if (!dead) throw contractError('VALIDATION_FAILED', { issues: [] })
    const moved = await this.#boss.redrive(dead.queue, {
      destination: dead.retryTo,
      limit: input.limit,
    })
    await withTenant(this.#db, actor.tenantId, (tx) =>
      appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'brain.dead_letter.redrive',
        targetType: 'queue',
        targetId: dead.queue,
        targetLabel: dead.label,
        after: { moved, destination: dead.retryTo },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      }),
    )
    return { moved, queue: dead.queue, destination: dead.retryTo }
  }

  async #persist(results: CheckResult[]): Promise<void> {
    const checkedAt = this.#now()
    try {
      await this.#db.insert(systemHealthChecks).values(
        results.map((result) => ({
          checkKey: result.key,
          status: result.status,
          message: result.message,
          details: (result.details ?? null) as never,
          checkedAt,
        })),
      )
      await this.#db.execute(sql`
        delete from system_health_checks c
         using (
           select id, row_number() over (partition by check_key order by checked_at desc) as rn
             from system_health_checks
         ) ranked
         where c.id = ranked.id and ranked.rn > ${KEEP_ROWS_PER_CHECK}
      `)
    } catch (error) {
      this.#log?.warn({ err: error }, '巡检结果写库失败')
      throw error
    }
  }

  async #alertChecks(results: CheckResult[]): Promise<void> {
    if (!this.#redis?.isReady) return
    for (const result of results) {
      const key = `${CHECK_STATE_PREFIX}${result.key}`
      const previous = parseStatus(await this.#redis.get(key).catch(() => null))
      await this.#redis.set(key, result.status, { EX: 7 * 24 * 3600 }).catch(() => null)
      if (!previous || previous === result.status) continue
      await this.#notifyPlatform(result, previous)
    }
  }

  async #notifyPlatform(result: CheckResult, previous: BrainCheckStatus): Promise<void> {
    if (!this.#redis?.isReady) return
    const dedupe = `${ALERT_DEDUPE_PREFIX}${result.key}:${result.status}`
    const first = await this.#redis
      .set(dedupe, '1', { NX: true, EX: ALERT_DEDUPE_SECONDS })
      .catch(() => null)
    if (first !== 'OK') return
    const platformTenantId = await this.#platformTenantId()
    if (!platformTenantId) return
    try {
      const users = await this.#directory.usersWithPermission(
        platformTenantId,
        'platform.tenant.read',
      )
      if (!users.length) return
      const recovered = result.status === 'ok'
      const eventId = uuidv7()
      const title = recovered
        ? `运行状态：${result.name}已恢复`
        : `运行状态：${result.name}${result.status === 'error' ? '异常' : '需要关注'}`
      const body = `${result.message}${recovered ? '' : `（此前：${statusLabel(previous)}）`}`
      const drafts = users.map((userId) => ({
        userId,
        category: 'system' as const,
        eventId,
        eventType: 'system.health.changed',
        title: title.slice(0, 120),
        body: body.slice(0, 500),
        link: '/platform/system',
      }))
      const inserted = await this.#notifications.insertForEvent(platformTenantId, drafts)
      if (inserted.length) await this.#signal?.(platformTenantId, inserted)
    } catch (error) {
      this.#log?.warn({ err: error, check: result.key }, '巡检告警通知发送失败')
    }
  }

  async #alertTenants(issues: TenantIssue[]): Promise<void> {
    if (!this.#redis?.isReady) return
    const tenants = await this.#tenants().catch(() => [] as string[])
    const byKey = new Map<string, TenantIssue>()
    for (const issue of issues) byKey.set(`${issue.tenantId}:${issue.key}`, issue)
    for (const tenantId of tenants) {
      for (const key of ['rollout', 'route'] as const) {
        const stateKey = `${TENANT_STATE_PREFIX}${tenantId}:${key}`
        const previous = parseStatus(await this.#redis.get(stateKey).catch(() => null))
        const issue = byKey.get(`${tenantId}:${key}`)
        const next: BrainCheckStatus = issue ? 'warn' : 'ok'
        if (previous === next) continue
        await this.#redis.set(stateKey, next, { EX: 7 * 24 * 3600 }).catch(() => null)
        if (!previous) continue
        const dedupe = `${ALERT_DEDUPE_PREFIX}tenant:${tenantId}:${key}:${next}`
        const first = await this.#redis
          .set(dedupe, '1', { NX: true, EX: ALERT_DEDUPE_SECONDS })
          .catch(() => null)
        if (first !== 'OK') continue
        await this.#notifyTenant(tenantId, key, issue ?? null).catch((error: unknown) =>
          this.#log?.warn({ err: error, tenantId, key }, '租户运行提醒发送失败'),
        )
      }
    }
  }

  async #notifyTenant(tenantId: string, key: 'rollout' | 'route', issue: TenantIssue | null) {
    const permission = key === 'rollout' ? 'device.slot.manage' : 'space.route.manage'
    const users = await this.#directory.usersWithPermission(tenantId, permission)
    if (!users.length) return
    const recovered = issue === null
    const name = key === 'rollout' ? '内容下发' : '路网重算'
    const eventId = uuidv7()
    const title = recovered ? `运行状态：${name}已恢复` : `运行状态：${name}需要关注`
    const body = recovered ? '之前卡住或失败的项目已恢复正常' : (issue?.message ?? '')
    const link = issue?.link ?? (key === 'rollout' ? '/release' : '/space')
    const drafts = users.map((userId) => ({
      userId,
      category: 'system' as const,
      eventId,
      eventType: 'system.health.changed',
      title,
      body: body.slice(0, 500),
      link,
    }))
    const inserted = await this.#notifications.insertForEvent(tenantId, drafts)
    if (inserted.length) await this.#signal?.(tenantId, inserted)
  }

  async #taskViews(stats: Map<string, QueueStatsLike[]>): Promise<BrainTaskView[]> {
    const out: BrainTaskView[] = []
    for (const task of BRAIN_TASKS) {
      const [latest, history] = await Promise.all([
        this.#tracker.latest(task.key),
        this.#tracker.history(task.key, 20),
      ])
      const failures = history.filter((run) => run.status === 'failed').length
      const stat = task.queue ? stats.get(task.queue)?.at(-1) : undefined
      out.push({
        key: task.key,
        name: task.name,
        kind: task.kind,
        description: task.description,
        cpuHeavy: task.cpuHeavy,
        expectedEverySeconds: task.expectedEverySeconds,
        timeoutSeconds: task.timeoutSeconds,
        retry: task.retry,
        lastRunAt: latest?.at ?? null,
        lastStatus: latest?.status ?? null,
        lastDurationMs: latest?.ms ?? null,
        lastError: latest?.error ?? null,
        runs: history.length,
        successRate: history.length ? 1 - failures / history.length : null,
        backlog: stat ? Number(stat.queuedCount ?? 0) + Number(stat.deferredCount ?? 0) : 0,
        oldestWaitSeconds: stat?.readyOldestSeconds ?? null,
      })
    }
    return out
  }

  async #allQueueStats(): Promise<Map<string, QueueStatsLike[]>> {
    const names = new Set<string>()
    for (const task of BRAIN_TASKS) if (task.queue) names.add(task.queue)
    for (const dead of DEAD_LETTER_QUEUES) names.add(dead.queue)
    const entries = await Promise.all(
      [...names].map(async (name) => {
        const list = await this.#boss.getQueueStats(name).catch(() => [] as QueueStatsLike[])
        return [name, list] as const
      }),
    )
    return new Map(entries)
  }

  async #platformTenantId(): Promise<string | null> {
    try {
      const { rows } = await this.#db.execute<{ id: string | null }>(
        sql`select app_brain_platform_tenant_id() as id`,
      )
      return rows[0]?.id ?? null
    } catch (error) {
      this.#log?.warn({ err: error }, '读取平台方租户失败')
      return null
    }
  }

  async #lock(): Promise<boolean> {
    if (!this.#redis?.isReady) return true
    const token = uuidv7()
    try {
      const result = await this.#redis.set(PATROL_LOCK_KEY, token, {
        NX: true,
        EX: PATROL_LOCK_SECONDS,
      })
      if (result !== 'OK') return false
      this.#lockToken = token
      return true
    } catch {
      return true
    }
  }

  async #unlock(): Promise<void> {
    if (!this.#redis?.isReady || !this.#lockToken) return
    try {
      // 只删自己的锁：万一上一把已过期、别的实例拿到了新锁，别误删
      const current = await this.#redis.get(PATROL_LOCK_KEY)
      if (current === this.#lockToken) await this.#redis.del(PATROL_LOCK_KEY)
    } catch {
      // 锁会在 EX 秒后自己过期
    } finally {
      this.#lockToken = null
    }
  }
}

function parseStatus(value: string | null): BrainCheckStatus | null {
  return value === 'ok' || value === 'warn' || value === 'error' ? value : null
}

function overall(counts: Record<BrainCheckStatus, number>): BrainCheckStatus {
  if (counts.error > 0) return 'error'
  if (counts.warn > 0) return 'warn'
  return 'ok'
}

function statusLabel(status: BrainCheckStatus): string {
  return status === 'ok' ? '正常' : status === 'warn' ? '需要注意' : '异常'
}

function queueCount(list: QueueStatsLike[] | undefined): number {
  const stats = list?.at(-1)
  return stats ? Number(stats.queuedCount ?? 0) + Number(stats.deferredCount ?? 0) : 0
}

const CHECK_NAMES: Record<string, string> = {
  database: '数据库',
  redis: 'Redis',
  storage: '对象存储',
  disk: '磁盘空间',
  queues: '任务队列',
  dead_letters: '死信队列',
  outbox: '事件投递',
  gateway: '设备网关',
  devices: '设备在线',
  rollout: '内容下发',
  route: '路网重算',
  signing: '内容包签名',
  process: '进程',
  jobs: '后台任务',
  patrol_runtime: '巡检耗时',
}

const CHECK_ORDER = [
  'database',
  'redis',
  'storage',
  'disk',
  'queues',
  'dead_letters',
  'outbox',
  'gateway',
  'devices',
  'rollout',
  'route',
  'signing',
  'process',
  'jobs',
  'patrol_runtime',
]

function checkName(key: string): string {
  return CHECK_NAMES[key] ?? key
}

function checkOrder(key: string): number {
  const index = CHECK_ORDER.indexOf(key)
  return index < 0 ? CHECK_ORDER.length : index
}

export type { CheckResult, CheckStatus }

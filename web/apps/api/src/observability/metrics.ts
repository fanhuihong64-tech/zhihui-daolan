import { Counter, collectDefaultMetrics, Gauge, Histogram, Registry } from 'prom-client'

/** 连接池快照（pg.Pool 的 totalCount / idleCount / waitingCount） */
export interface PoolLike {
  totalCount: number
  idleCount: number
  waitingCount: number
}

/** 队列快照：pg-boss getQueueStats 的子集 */
export interface QueueSnapshot {
  name: string
  queuedCount: number
  activeCount: number
  deferredCount: number
  failedCount: number
}

export interface MetricsSources {
  /** 数据库连接池：app（业务，RLS）、relay（Outbox 与 pg-boss 投递） */
  pools?: Record<string, PoolLike>
  /** 队列积压；只在运行 worker 的实例上有值，其他实例返回空数组 */
  queues?: () => Promise<QueueSnapshot[]>
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const OPAQUE = /^(?:\d+|[0-9a-f]{16,}|[A-Za-z0-9_-]{24,})$/

/**
 * 指标里的路由标签：去掉查询串，把 ID 段换成 :id，避免每个对象一条时间序列。
 * /v1/projects/019a…/spaces → /v1/projects/:id/spaces
 */
export function routeLabel(url: string): string {
  const path = url.split('?')[0] ?? '/'
  if (!path.startsWith('/v1/')) return path
  return path
    .split('/')
    .map((segment) => (UUID.test(segment) || OPAQUE.test(segment) ? ':id' : segment))
    .join('/')
}

/**
 * 每个 app 一个独立注册表（测试里同进程建多个 app 不会重名冲突）。
 * 指标名统一 zhijing_ 前缀；含义与告警建议见 docs/部署与运维.md。
 */
export function createMetrics(sources: MetricsSources = {}, openStreams?: () => number) {
  const registry = new Registry()
  collectDefaultMetrics({ register: registry, prefix: 'zhijing_' })

  const httpDuration = new Histogram({
    name: 'zhijing_http_request_duration_seconds',
    help: 'HTTP 请求耗时（秒），按方法、路由、状态码',
    labelNames: ['method', 'route', 'status_code'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  })
  const httpRequests = new Counter({
    name: 'zhijing_http_requests_total',
    help: 'HTTP 请求数，按方法、路由、状态码（错误率 = 5xx / 全部）',
    labelNames: ['method', 'route', 'status_code'] as const,
    registers: [registry],
  })
  const clientErrors = new Counter({
    name: 'zhijing_client_errors_total',
    help: '后台前端上报的错误数，按来源',
    labelNames: ['kind'] as const,
    registers: [registry],
  })
  new Gauge({
    name: 'zhijing_sse_connections',
    help: '当前打开的实时推送（SSE）连接数',
    registers: [registry],
    collect() {
      this.set(openStreams?.() ?? 0)
    },
  })
  if (sources.pools) {
    const pools = sources.pools
    new Gauge({
      name: 'zhijing_db_pool_connections',
      help: '数据库连接池连接数，state = total | idle | waiting（waiting 是排队等连接的请求）',
      labelNames: ['pool', 'state'] as const,
      registers: [registry],
      collect() {
        for (const [pool, p] of Object.entries(pools)) {
          this.set({ pool, state: 'total' }, p.totalCount)
          this.set({ pool, state: 'idle' }, p.idleCount)
          this.set({ pool, state: 'waiting' }, p.waitingCount)
        }
      },
    })
  }
  const jobRuns = new Counter({
    name: 'zhijing_job_runs_total',
    help: '后台任务运行次数，按任务与结果（成功 / 失败）',
    labelNames: ['job', 'status'] as const,
    registers: [registry],
  })
  const jobDuration = new Histogram({
    name: 'zhijing_job_duration_seconds',
    help: '后台任务单次耗时（秒），按任务',
    labelNames: ['job'] as const,
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 300, 1800, 3600],
    registers: [registry],
  })
  const jobLastSuccess = new Gauge({
    name: 'zhijing_job_last_success_timestamp_seconds',
    help: '后台任务最近一次成功的时间（Unix 秒）',
    labelNames: ['job'] as const,
    registers: [registry],
  })
  if (sources.queues) {
    const queues = sources.queues
    new Gauge({
      name: 'zhijing_queue_jobs',
      help: '任务队列积压（pg-boss），state = queued | active | deferred | failed',
      labelNames: ['queue', 'state'] as const,
      registers: [registry],
      async collect() {
        this.reset()
        const list = await queues().catch(() => [])
        for (const q of list) {
          this.set({ queue: q.name, state: 'queued' }, q.queuedCount)
          this.set({ queue: q.name, state: 'active' }, q.activeCount)
          this.set({ queue: q.name, state: 'deferred' }, q.deferredCount)
          this.set({ queue: q.name, state: 'failed' }, q.failedCount)
        }
      },
    })
  }

  return {
    registry,
    clientErrors,
    jobs: {
      inc(labels: { job: string; status: 'ok' | 'failed' }) {
        jobRuns.inc(labels)
      },
      observe(labels: { job: string }, seconds: number) {
        jobDuration.observe(labels, seconds)
      },
      setLastSuccess(labels: { job: string }, seconds: number) {
        jobLastSuccess.set(labels, seconds)
      },
    },
    observeRequest(method: string, url: string, statusCode: number, seconds: number) {
      const labels = { method, route: routeLabel(url), status_code: String(statusCode) }
      httpDuration.observe(labels, seconds)
      httpRequests.inc(labels)
    },
  }
}

export type Metrics = ReturnType<typeof createMetrics>

import { performance } from 'node:perf_hooks'
import type { BrainTask } from './registry.js'

/**
 * 后台任务运行追踪（B3-4）：
 * - Prometheus 指标：zhijing_job_runs_total{job,status}、zhijing_job_duration_seconds{job}、
 *   zhijing_job_last_success_timestamp_seconds{job}
 * - Redis 里每个任务最近 20 次运行（List，裁剪）+ 最近一次（String），不建大表
 *
 * 只记录、不吞错：任务照常抛出交给 pg-boss / 下一轮循环，追踪失败（Redis 断了）也不影响业务。
 */

/** 追踪只需要这几个 Redis 命令；server 里传 infra.redis，单测可传内存实现 */
export interface BrainRedis {
  isReady: boolean
  lPush(key: string, value: string): Promise<number>
  lTrim(key: string, start: number, stop: number): Promise<unknown>
  expire(key: string, seconds: number): Promise<unknown>
  lRange(key: string, start: number, stop: number): Promise<string[]>
  get(key: string): Promise<string | null>
  set(key: string, value: string, options?: { EX?: number; NX?: boolean }): Promise<string | null>
  del(key: string | string[]): Promise<number>
  ping(): Promise<string>
}

export interface JobMetricSet {
  inc(labels: { job: string; status: 'ok' | 'failed' }): void
  observe(labels: { job: string }, seconds: number): void
  setLastSuccess(labels: { job: string }, seconds: number): void
}

export interface JobRunRecord {
  /** 开始时间（ISO） */
  at: string
  status: 'ok' | 'failed'
  ms: number
  /** 哪个 api 实例跑的（多实例部署时区分） */
  instance: string
  error?: string | null
}

const RUNS_PREFIX = 'zhijing:brain:runs:'
const LATEST_PREFIX = 'zhijing:brain:latest:'
const KEEP_RUNS = 20
const RUNS_TTL_SECONDS = 7 * 24 * 3600

export const runHistoryKey = (job: string) => `${RUNS_PREFIX}${job}`
export const latestRunKey = (job: string) => `${LATEST_PREFIX}${job}`

export interface JobTrackerDeps {
  instance: string
  redis?: BrainRedis | undefined
  metrics?: JobMetricSet | undefined
  log?: { warn(obj: unknown, msg: string): void } | undefined
  now?: (() => Date) | undefined
}

export class JobTracker {
  readonly #instance: string
  readonly #redis: BrainRedis | undefined
  #metrics: JobMetricSet | undefined
  readonly #log: JobTrackerDeps['log']
  readonly #now: () => Date

  constructor(deps: JobTrackerDeps) {
    this.#instance = deps.instance
    this.#redis = deps.redis
    this.#metrics = deps.metrics
    this.#log = deps.log
    this.#now = deps.now ?? (() => new Date())
  }

  get instance() {
    return this.#instance
  }

  /** app 建好指标注册表后才能拿到 prom 指标（worker 在 buildApp 之后注册） */
  setMetrics(metrics: JobMetricSet | undefined): void {
    this.#metrics = metrics
  }

  /** 包一层：记指标与最近运行，成功返回原结果，失败原样抛出（交给队列重试 / 下一轮） */
  async run<T>(job: BrainTask, fn: () => Promise<T>): Promise<T> {
    const startedWall = this.#now()
    const started = performance.now()
    let status: 'ok' | 'failed' = 'ok'
    let error: string | null = null
    try {
      return await fn()
    } catch (e) {
      status = 'failed'
      error = describeError(e)
      throw e
    } finally {
      const ms = Math.round(performance.now() - started)
      this.#metrics?.inc({ job: job.key, status })
      this.#metrics?.observe({ job: job.key }, ms / 1000)
      if (status === 'ok')
        this.#metrics?.setLastSuccess({ job: job.key }, this.#now().getTime() / 1000)
      if (status === 'failed') this.#log?.warn({ job: job.key, err: error }, '后台任务失败')
      await this.#record(job.key, {
        at: startedWall.toISOString(),
        status,
        ms,
        instance: this.#instance,
        error,
      })
    }
  }

  /** 给 setInterval 用：失败只记录，不抛成未捕获异常 */
  async runSafely<T>(job: BrainTask, fn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await this.run(job, fn)
    } catch {
      return undefined
    }
  }

  /** 最近运行（新 → 旧） */
  async history(job: string, limit = KEEP_RUNS): Promise<JobRunRecord[]> {
    if (!this.#redis?.isReady) return []
    try {
      const raw = await this.#redis.lRange(runHistoryKey(job), 0, Math.max(0, limit - 1))
      return raw.flatMap((row) => parseRecord(row))
    } catch (error) {
      this.#log?.warn({ err: error, job }, '读取任务运行记录失败')
      return []
    }
  }

  async latest(job: string): Promise<JobRunRecord | null> {
    if (!this.#redis?.isReady) return null
    try {
      const raw = await this.#redis.get(latestRunKey(job))
      return raw ? (parseRecord(raw)[0] ?? null) : null
    } catch {
      return null
    }
  }

  async #record(jobKey: string, record: JobRunRecord): Promise<void> {
    if (!this.#redis?.isReady) return
    const json = JSON.stringify(record)
    try {
      await this.#redis.lPush(runHistoryKey(jobKey), json)
      await this.#redis.lTrim(runHistoryKey(jobKey), 0, KEEP_RUNS - 1)
      await this.#redis.expire(runHistoryKey(jobKey), RUNS_TTL_SECONDS)
      await this.#redis.set(latestRunKey(jobKey), json, { EX: RUNS_TTL_SECONDS })
    } catch (error) {
      this.#log?.warn({ err: error }, '写入任务运行记录失败')
    }
  }
}

function parseRecord(raw: string): JobRunRecord[] {
  try {
    const value = JSON.parse(raw) as Partial<JobRunRecord>
    if (typeof value.at !== 'string' || (value.status !== 'ok' && value.status !== 'failed'))
      return []
    return [
      {
        at: value.at,
        status: value.status,
        ms: typeof value.ms === 'number' ? value.ms : 0,
        instance: typeof value.instance === 'string' ? value.instance : 'unknown',
        error: typeof value.error === 'string' ? value.error : null,
      },
    ]
  } catch {
    return []
  }
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 500)
  const text = String(error)
  return text.length > 500 ? `${text.slice(0, 500)}…` : text
}

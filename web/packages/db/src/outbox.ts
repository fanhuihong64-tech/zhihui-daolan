import type pg from 'pg'
import type { Transaction } from './client.ts'
import { outbox } from './schema.ts'

/**
 * 写进 outbox 的事件，结构与 @zhijing/contract 的事件信封一致（id / type / tenantId / occurredAt / traceId / payload）。
 * 本包不依赖契约；调用方（api）负责用契约 schema 构造并校验。
 */
export interface OutboxEvent {
  id: string
  type: string
  tenantId: string
  occurredAt: string
  traceId?: string | undefined
  payload: unknown
}

/** 在业务事务里追加事件：业务写入成功则事件一定存在，业务回滚则事件一起消失。 */
export async function appendToOutbox(
  tx: Transaction,
  events: readonly OutboxEvent[],
): Promise<void> {
  if (events.length === 0) return
  await tx.insert(outbox).values(
    events.map((event) => ({
      id: event.id,
      tenantId: event.tenantId,
      type: event.type,
      payload: event.payload,
      traceId: event.traceId ?? null,
      occurredAt: new Date(event.occurredAt),
    })),
  )
}

/** 投递目标：pg-boss 队列、Redis 频道……投递失败抛错即可，投递器负责重试。 */
export interface EventSink {
  readonly name: string
  /** client 是投递器当前事务的连接；PG 内的目标（pg-boss）用它写入，就与"标记已投递"同一事务。 */
  deliver(event: OutboxEvent, client: pg.ClientBase): Promise<void>
}

export interface RelayLogger {
  info(obj: object, message: string): void
  warn(obj: object, message: string): void
  error(obj: object, message: string): void
}

export interface OutboxRelayOptions {
  /** zhijing_relay 角色的连接池（可跨租户读 outbox） */
  pool: pg.Pool
  sinks: readonly EventSink[]
  /** 投递前校验事件（如用契约 schema）；不合法的事件不会被投递，按失败处理并记录原因 */
  validate?: (event: OutboxEvent) => void
  batchSize?: number
  pollIntervalMs?: number
  /** 失败退避：min(maxBackoffMs, baseBackoffMs × 2^(attempts-1)) */
  baseBackoffMs?: number
  maxBackoffMs?: number
  logger?: RelayLogger
  /** 运行追踪（B3-4）：把每次轮询包一层，失败仍按原逻辑重试 */
  trackRun?: (<T>(run: () => Promise<T>) => Promise<T>) | undefined
}

interface OutboxDbRow {
  id: string
  tenant_id: string
  type: string
  payload: unknown
  trace_id: string | null
  occurred_at: Date
  attempts: number
}

export interface RelayRunResult {
  delivered: number
  failed: number
}

/**
 * Outbox 投递器：至少一次投递。
 * - 用 FOR UPDATE SKIP LOCKED 认领一批待投递事件，多实例并行也不会重复认领
 * - 每个事件一个 SAVEPOINT：投递到全部目标 → 标记 published_at；任一目标失败 → 回到 SAVEPOINT，记失败次数与退避时间
 * - 事件在外部目标（如 Redis）已送达但提交失败时会被再次投递 → 消费端按事件 ID 去重
 */
export class OutboxRelay {
  readonly #options: Required<Omit<OutboxRelayOptions, 'validate' | 'logger' | 'trackRun'>> &
    Pick<OutboxRelayOptions, 'validate' | 'logger' | 'trackRun'>
  #timer: NodeJS.Timeout | undefined
  #running: Promise<unknown> | undefined
  #stopped = true

  constructor(options: OutboxRelayOptions) {
    this.#options = {
      batchSize: 100,
      pollIntervalMs: 500,
      baseBackoffMs: 1_000,
      maxBackoffMs: 3_600_000,
      ...options,
    }
  }

  backoffMs(attempts: number): number {
    const { baseBackoffMs, maxBackoffMs } = this.#options
    return Math.min(maxBackoffMs, baseBackoffMs * 2 ** Math.max(0, attempts - 1))
  }

  /** 认领并投递一批。返回本批成功与失败数。 */
  async runOnce(): Promise<RelayRunResult> {
    const { pool, batchSize, sinks, validate, logger } = this.#options
    const client = await pool.connect()
    let delivered = 0
    let failed = 0
    try {
      await client.query('BEGIN')
      const { rows } = await client.query<OutboxDbRow>(
        `select id, tenant_id, type, payload, trace_id, occurred_at, attempts
           from outbox
          where published_at is null and available_at <= now()
          order by available_at, id
          limit $1
          for update skip locked`,
        [batchSize],
      )
      for (const row of rows) {
        const event: OutboxEvent = {
          id: row.id,
          type: row.type,
          tenantId: row.tenant_id,
          occurredAt: row.occurred_at.toISOString(),
          ...(row.trace_id ? { traceId: row.trace_id } : {}),
          payload: row.payload,
        }
        await client.query('SAVEPOINT relay_event')
        try {
          validate?.(event)
          for (const sink of sinks) await sink.deliver(event, client)
          await client.query(
            `update outbox set published_at = now(), attempts = attempts + 1, last_error = null where id = $1`,
            [row.id],
          )
          await client.query('RELEASE SAVEPOINT relay_event')
          delivered += 1
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT relay_event')
          const attempts = row.attempts + 1
          const delay = this.backoffMs(attempts)
          const message = error instanceof Error ? error.message : String(error)
          await client.query(
            `update outbox
                set attempts = $2, last_error = $3,
                    available_at = now() + make_interval(secs => $4::double precision / 1000)
              where id = $1`,
            [row.id, attempts, message.slice(0, 2000), delay],
          )
          failed += 1
          logger?.warn(
            { err: error, eventId: row.id, type: row.type, attempts, retryInMs: delay },
            '事件投递失败，稍后重试',
          )
        }
      }
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }
    return { delivered, failed }
  }

  /** 后台轮询：一批满了立刻接着取，取空了等 pollIntervalMs。 */
  start(): void {
    if (!this.#stopped) return
    this.#stopped = false
    const tick = async () => {
      if (this.#stopped) return
      let full = false
      try {
        const result = await (this.#options.trackRun
          ? this.#options.trackRun(() => this.runOnce())
          : this.runOnce())
        full = result.delivered + result.failed >= this.#options.batchSize
      } catch (error) {
        this.#options.logger?.error({ err: error }, 'Outbox 投递器出错，稍后重试')
      }
      if (!this.#stopped)
        this.#timer = setTimeout(schedule, full ? 0 : this.#options.pollIntervalMs)
    }
    const schedule = () => {
      this.#running = tick()
    }
    schedule()
  }

  async stop(): Promise<void> {
    this.#stopped = true
    if (this.#timer) clearTimeout(this.#timer)
    await this.#running
  }
}

/** 清理：已投递超过 retentionHours 的 outbox 行（zhijing_relay 执行）。返回删除行数。 */
export async function purgePublishedOutbox(pool: pg.Pool, retentionHours = 168): Promise<number> {
  const { rowCount } = await pool.query(
    `delete from outbox where published_at is not null and published_at < now() - make_interval(hours => $1)`,
    [retentionHours],
  )
  return rowCount ?? 0
}

/** 清理：超过保留期（默认 90 天）的设备凭据墓碑（0032，R3 返工）。返回删除行数。 */
export async function purgeExpiredCredentialTombstones(
  pool: pg.Pool,
  retentionDays = 90,
): Promise<number> {
  const { rowCount } = await pool.query(
    `delete from device_credential_tombstones where deleted_at < now() - make_interval(days => $1)`,
    [retentionDays],
  )
  return rowCount ?? 0
}

/** 一条被清掉的分片上传会话：调用方按它删掉对象存储里的 .part 分片。 */
export interface ExpiredMediaUpload {
  tenantId: string
  uploadId: string
  received: number
  chunkSize: number
}

/**
 * 清理：过期（默认 24 小时）的分片上传会话（0040，B4-1）。返回被删的会话，调用方再删分片对象。
 * 分片对象按 `序号` 平铺，序号数由 received / chunkSize 推出，不用列举目录。
 */
export async function purgeExpiredMediaUploads(pool: pg.Pool): Promise<ExpiredMediaUpload[]> {
  const { rows } = await pool.query<{
    tenant_id: string
    id: string
    received: string
    chunk_size: number
  }>(
    `delete from media_upload_sessions where expires_at < now()
     returning tenant_id, id, received, chunk_size`,
  )
  return rows.map((r) => ({
    tenantId: r.tenant_id,
    uploadId: r.id,
    received: Number(r.received),
    chunkSize: r.chunk_size,
  }))
}

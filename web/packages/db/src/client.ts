import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import * as schema from './schema.ts'

export type Schema = typeof schema
export type Database = NodePgDatabase<Schema> & { $client: pg.Pool }
/** 事务句柄（db.transaction 回调拿到的 tx）。 */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
/** 能执行查询的对象：库或事务。 */
export type Executor = Database | Transaction

export interface PoolOptions {
  /** 连接串，如 postgres://zhijing_app:***@localhost:5432/zhijing */
  url: string
  /** 出现在 pg_stat_activity.application_name，排查时分辨是谁的连接 */
  applicationName?: string
  max?: number
  /** 保底常驻连接数（默认 0）；>0 时池子不会在空闲后把连接全部关掉，突发请求不必现场建连 */
  min?: number
  /** 空闲连接保留时长（毫秒，默认 30 秒） */
  idleTimeoutMillis?: number
  /** 等待可用连接的超时（毫秒，默认 5 秒）；池满时排队超过这个时长直接报错 */
  connectionTimeoutMillis?: number
  /** 单条语句超时（毫秒），防止慢查询拖垮连接池；0 = 不限 */
  statementTimeoutMs?: number
}

/**
 * 建连接池。会话时区固定 UTC：timestamptz 进出都按 UTC 解释，与契约"一律 UTC"一致。
 */
export function createPool(options: PoolOptions): pg.Pool {
  const pool = new pg.Pool({
    connectionString: options.url,
    application_name: options.applicationName ?? 'zhijing',
    max: options.max ?? 10,
    min: options.min ?? 0,
    idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000,
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 5_000,
    options: '-c TimeZone=UTC',
    ...(options.statementTimeoutMs ? { statement_timeout: options.statementTimeoutMs } : {}),
  })
  // 空闲连接被服务器断开时 pg 会在池上抛 error；不处理会让进程崩溃
  pool.on('error', () => {})
  return pool
}

export function createDatabase(pool: pg.Pool): Database {
  return drizzle({ client: pool, schema }) as Database
}

/** 就绪检查用：能拿到连接并执行 select 1。 */
export async function pingDatabase(pool: pg.Pool): Promise<void> {
  await pool.query('select 1')
}

import { AsyncLocalStorage } from 'node:async_hooks'
import type pg from 'pg'

/**
 * 请求级耗时分解（B2-3）：给响应加 Server-Timing 头（db / app / total），
 * 正式环境排查「慢在数据库还是慢在应用」时不用猜。
 * - db：本请求内所有 PG 查询的累计耗时（连接池的 client.query 包一层计时，
 *   靠 AsyncLocalStorage 归到当前请求；请求外执行（后台任务）不计）。
 * - app：total − db（应用计算 + Redis + 序列化等的合计）。
 * - total：onRequest 到 onSend 的墙钟。
 * 计时只累加数字，不改变任何查询行为；拿不到上下文时静默跳过。
 */
export interface RequestTiming {
  startedAt: number
  dbMs: number
  dbQueries: number
  /** 业务自报的分段耗时（毫秒），如上传收尾的 probe / store / enqueue */
  marks: Record<string, number>
}

const storage = new AsyncLocalStorage<RequestTiming>()

/** 在请求入口调用：建立本请求的计时上下文 */
export function enterRequestTiming(): RequestTiming {
  const timing: RequestTiming = {
    startedAt: performance.now(),
    dbMs: 0,
    dbQueries: 0,
    marks: {},
  }
  storage.enterWith(timing)
  return timing
}

export function currentRequestTiming(): RequestTiming | undefined {
  return storage.getStore()
}

export function recordDbQuery(ms: number): void {
  const timing = storage.getStore()
  if (!timing) return
  timing.dbMs += ms
  timing.dbQueries += 1
}

/** 记一段业务耗时（同一名字累加）：uploadComplete 的 probe / store / enqueue 用它进 Server-Timing */
export function recordTimingMark(name: string, ms: number): void {
  const timing = storage.getStore()
  if (!timing) return
  timing.marks[name] = (timing.marks[name] ?? 0) + ms
}

/** 给连接池新建立的连接包一层查询计时（drizzle 走 promise 形式，不用回调） */
export function instrumentPool(pool: pg.Pool): void {
  pool.on('connect', (client) => {
    const original = client.query.bind(client) as (...args: unknown[]) => Promise<unknown> | unknown
    client.query = ((...args: unknown[]) => {
      const started = performance.now()
      const result = original(...args)
      if (result && typeof (result as { then?: unknown }).then === 'function')
        return (result as Promise<unknown>).then((value) => {
          recordDbQuery(performance.now() - started)
          return value
        })
      recordDbQuery(performance.now() - started)
      return result
    }) as typeof client.query
  })
}

/** 组 Server-Timing 头值：db;dur=.., app;dur=.., total;dur=..（一位小数毫秒） */
export function serverTimingHeader(timing: RequestTiming, totalMs: number): string {
  const db = Math.max(0, timing.dbMs)
  const app = Math.max(0, totalMs - db)
  const f = (n: number): string => (Math.round(n * 10) / 10).toString()
  const marks = Object.entries(timing.marks)
    .map(([name, ms]) => `, ${name};dur=${f(ms)}`)
    .join('')
  return `db;dur=${f(db)}, app;dur=${f(app)}, total;dur=${f(totalMs)}${marks}`
}

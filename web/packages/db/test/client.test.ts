import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createBoss, ensureQueues, QUEUES } from '../src/boss.ts'
import { createPool } from '../src/client.ts'
import { dbAvailable, openTestDatabase } from './helpers.ts'

async function waitFor(cond: () => boolean, timeoutMs: number, message: string) {
  const start = Date.now()
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error(message)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

/**
 * 数据库主动断开（Connection terminated unexpectedly）时，池与 pg-boss 都要有 error 监听：
 * 记日志、不抛到进程级，空闲连接坏了由池换新；查询本身的错误仍照常交给调用方。
 */
describe.skipIf(!dbAvailable)('连接被服务端断开时不崩', () => {
  let ctx: Awaited<ReturnType<typeof openTestDatabase>>
  let admin: pg.Client

  beforeAll(async () => {
    ctx = await openTestDatabase()
    admin = new pg.Client({ connectionString: ctx.database.adminUrl })
    await admin.connect()
  }, 60_000)

  afterAll(async () => {
    await admin?.end()
    await ctx?.close()
  })

  it('空闲连接被 pg_terminate_backend 掐断：监听收到错误，下一次查询换新连接成功', async () => {
    const errors: Error[] = []
    const pool = createPool({
      url: ctx.database.appUrl,
      applicationName: 'test-pool-error',
      max: 1,
      idleTimeoutMillis: 30_000,
      onError: (error) => errors.push(error),
    })
    try {
      const client = await pool.connect()
      const { rows } = await client.query<{ pid: number }>('select pg_backend_pid() as pid')
      const pid = rows[0]?.pid
      client.release()

      await admin.query('select pg_terminate_backend($1)', [pid])
      await waitFor(() => errors.length > 0, 5_000, '池的 error 监听没有收到断开')
      expect(errors[0]?.message).toMatch(/terminat|connection/i)

      const next = await pool.query<{ ok: number }>('select 1 as ok')
      expect(next.rows[0]?.ok).toBe(1)
    } finally {
      await pool.end()
    }
  })

  it('查询本身的错误仍照常抛给调用方，没有被监听吞掉', async () => {
    await expect(ctx.appPool.query('select * from no_such_table_for_pool_test')).rejects.toThrow(
      /no_such_table_for_pool_test/,
    )
  }, 15_000)

  it('pg-boss 的 error 事件只记录，之后仍能入队取任务', async () => {
    const errors: Error[] = []
    const boss = createBoss({
      url: ctx.database.relayUrl,
      applicationName: 'test-boss-error',
      supervise: false,
      schedule: false,
      max: 1,
      onError: (error) => errors.push(error),
    })
    try {
      await boss.start()
      await ensureQueues(boss)
      boss.emit('error', new Error('Connection terminated unexpectedly'))
      expect(errors).toHaveLength(1)

      await boss.send(QUEUES.maintenance, { probe: true })
      const jobs = await boss.fetch(QUEUES.maintenance, { batchSize: 1 })
      expect(jobs).toHaveLength(1)
    } finally {
      await boss.stop({ graceful: false })
    }
  }, 60_000)
})

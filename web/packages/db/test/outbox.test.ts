import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createBoss, ensureQueues, pgBossSink, QUEUES } from '../src/boss.ts'
import {
  appendToOutbox,
  type EventSink,
  type OutboxEvent,
  OutboxRelay,
  purgePublishedOutbox,
} from '../src/outbox.ts'
import { projects } from '../src/schema.ts'
import { withTenant } from '../src/tenant.ts'
import { dbAvailable, openTestDatabase, seedTwoTenants, TENANT_A, TENANT_B } from './helpers.ts'

let seq = 0
function event(tenantId: string, type = 'project.project.created'): OutboxEvent {
  seq += 1
  return {
    id: `019a6000-0000-7000-8000-${String(seq).padStart(12, '0')}`,
    type,
    tenantId,
    occurredAt: new Date().toISOString(),
    traceId: `trace-${seq}`,
    payload: { n: seq },
  }
}

function recordingSink(name = 'memory') {
  const delivered: OutboxEvent[] = []
  const sink: EventSink & { delivered: OutboxEvent[]; failNext: number } = {
    name,
    delivered,
    failNext: 0,
    async deliver(e) {
      if (sink.failNext > 0) {
        sink.failNext -= 1
        throw new Error('目标暂时不可用')
      }
      delivered.push(e)
    },
  }
  return sink
}

describe.skipIf(!dbAvailable)('Outbox：同事务写入 + 至少一次投递', () => {
  let ctx: Awaited<ReturnType<typeof openTestDatabase>>

  beforeAll(async () => {
    ctx = await openTestDatabase()
    await seedTwoTenants(ctx.database.adminUrl)
  })
  afterAll(async () => {
    await ctx?.close()
  })
  beforeEach(async () => {
    await ctx.relayPool.query('delete from outbox')
  })

  const pending = async () =>
    (await ctx.relayPool.query('select count(*)::int as n from outbox where published_at is null'))
      .rows[0].n as number

  it('业务写入与事件同事务：提交则都在，回滚则都不在', async () => {
    await withTenant(ctx.db, TENANT_A, async (tx) => {
      await tx.insert(projects).values({ tenantId: TENANT_A, name: '同事务', code: 'TX-OK' })
      await appendToOutbox(tx, [event(TENANT_A)])
    })
    expect(await pending()).toBe(1)

    await expect(
      withTenant(ctx.db, TENANT_A, async (tx) => {
        await appendToOutbox(tx, [event(TENANT_A)])
        // 短码重复 → 业务写入失败，事件必须一起回滚
        await tx.insert(projects).values({ tenantId: TENANT_A, name: '重复', code: 'TX-OK' })
      }),
    ).rejects.toThrow()
    expect(await pending()).toBe(1)
  })

  it('投递全部目标后标记 published_at，按顺序、跨租户', async () => {
    const events = [event(TENANT_A), event(TENANT_B), event(TENANT_A)]
    for (const e of events) await withTenant(ctx.db, e.tenantId, (tx) => appendToOutbox(tx, [e]))
    const sink = recordingSink()
    const relay = new OutboxRelay({ pool: ctx.relayPool, sinks: [sink] })
    expect(await relay.runOnce()).toEqual({ delivered: 3, failed: 0 })
    expect(sink.delivered.map((e) => e.id)).toEqual(events.map((e) => e.id))
    expect(sink.delivered[0]).toMatchObject({
      type: 'project.project.created',
      payload: { n: events[0]?.payload && (events[0].payload as { n: number }).n },
    })
    expect(await pending()).toBe(0)
    expect(await relay.runOnce()).toEqual({ delivered: 0, failed: 0 })
  })

  it('目标失败：记录次数与原因、退避后重试，最终送达（至少一次）', async () => {
    const e = event(TENANT_A)
    await withTenant(ctx.db, TENANT_A, (tx) => appendToOutbox(tx, [e]))
    const sink = recordingSink()
    sink.failNext = 1
    const relay = new OutboxRelay({ pool: ctx.relayPool, sinks: [sink], baseBackoffMs: 60_000 })
    expect(await relay.runOnce()).toEqual({ delivered: 0, failed: 1 })
    const { rows } = await ctx.relayPool.query<{
      attempts: number
      last_error: string
      wait: number
    }>(
      `select attempts, last_error, extract(epoch from available_at - now()) as wait from outbox where id = $1`,
      [e.id],
    )
    expect(rows[0]).toMatchObject({ attempts: 1, last_error: '目标暂时不可用' })
    expect(Number(rows[0]?.wait)).toBeGreaterThan(50)
    // 退避期内不会再取
    expect(await relay.runOnce()).toEqual({ delivered: 0, failed: 0 })
    await ctx.relayPool.query('update outbox set available_at = now() where id = $1', [e.id])
    expect(await relay.runOnce()).toEqual({ delivered: 1, failed: 0 })
    expect(sink.delivered.map((x) => x.id)).toEqual([e.id])
  })

  it('一个事件失败不影响同批其他事件', async () => {
    const events = [event(TENANT_A), event(TENANT_A), event(TENANT_A)]
    await withTenant(ctx.db, TENANT_A, (tx) => appendToOutbox(tx, events))
    const sink = recordingSink()
    sink.failNext = 1 // 第一个失败
    const relay = new OutboxRelay({ pool: ctx.relayPool, sinks: [sink] })
    expect(await relay.runOnce()).toEqual({ delivered: 2, failed: 1 })
    expect(sink.delivered.map((x) => x.id)).toEqual([events[1]?.id, events[2]?.id])
  })

  it('不合法的事件（校验失败）不投递，按失败处理', async () => {
    const e = event(TENANT_A, 'no.such.event')
    await withTenant(ctx.db, TENANT_A, (tx) => appendToOutbox(tx, [e]))
    const sink = recordingSink()
    const relay = new OutboxRelay({
      pool: ctx.relayPool,
      sinks: [sink],
      validate: (x) => {
        if (x.type !== 'project.project.created') throw new Error(`未登记的事件类型 ${x.type}`)
      },
    })
    expect(await relay.runOnce()).toEqual({ delivered: 0, failed: 1 })
    expect(sink.delivered).toEqual([])
  })

  it('多个投递器并行（SKIP LOCKED）：每个事件只被认领一次', async () => {
    const events = Array.from({ length: 40 }, () => event(TENANT_A))
    await withTenant(ctx.db, TENANT_A, (tx) => appendToOutbox(tx, events))
    const sink = recordingSink()
    const slow: EventSink = {
      name: 'slow',
      async deliver(e, client) {
        await new Promise((resolve) => setTimeout(resolve, 2))
        await sink.deliver(e, client)
      },
    }
    const relays = [1, 2, 3].map(
      () => new OutboxRelay({ pool: ctx.relayPool, sinks: [slow], batchSize: 10 }),
    )
    let total = 0
    for (let round = 0; round < 10 && total < 40; round += 1) {
      const results = await Promise.all(relays.map((relay) => relay.runOnce()))
      total += results.reduce((sum, r) => sum + r.delivered, 0)
    }
    expect(total).toBe(40)
    expect(new Set(sink.delivered.map((x) => x.id)).size).toBe(40)
    expect(sink.delivered).toHaveLength(40)
  })

  it('start/stop 后台轮询', async () => {
    const e = event(TENANT_B)
    await withTenant(ctx.db, TENANT_B, (tx) => appendToOutbox(tx, [e]))
    const sink = recordingSink()
    const relay = new OutboxRelay({ pool: ctx.relayPool, sinks: [sink], pollIntervalMs: 20 })
    relay.start()
    for (let i = 0; i < 100 && sink.delivered.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    await relay.stop()
    expect(sink.delivered.map((x) => x.id)).toEqual([e.id])
  })

  it('清理已投递超过保留期的事件', async () => {
    const e = event(TENANT_A)
    await withTenant(ctx.db, TENANT_A, (tx) => appendToOutbox(tx, [e]))
    await ctx.relayPool.query(
      `update outbox set published_at = now() - interval '8 days' where id = $1`,
      [e.id],
    )
    expect(await purgePublishedOutbox(ctx.relayPool, 168)).toBe(1)
  })

  describe('pg-boss 目标（与业务共用 PG，归 zhijing_relay 所有）', () => {
    let boss: ReturnType<typeof createBoss>

    beforeAll(async () => {
      boss = createBoss({ url: ctx.database.relayUrl, supervise: false, schedule: false })
      boss.on('error', () => {})
      await boss.start()
      await ensureQueues(boss)
    }, 60_000)
    afterAll(async () => {
      await boss?.stop({ graceful: false })
    })

    it('事件进入 domain-events 队列，与标记已投递同事务', async () => {
      const e = event(TENANT_A)
      await withTenant(ctx.db, TENANT_A, (tx) => appendToOutbox(tx, [e]))
      const relay = new OutboxRelay({ pool: ctx.relayPool, sinks: [pgBossSink(boss)] })
      expect(await relay.runOnce()).toEqual({ delivered: 1, failed: 0 })
      const jobs = await boss.fetch<OutboxEvent>(QUEUES.domainEvents, { batchSize: 10 })
      expect(jobs.map((job) => job.data.id)).toEqual([e.id])
      await boss.complete(
        QUEUES.domainEvents,
        jobs.map((job) => job.id),
      )
    })

    it('后一个目标失败时，已写入 pg-boss 的任务随 SAVEPOINT 一起撤销（不会多发）', async () => {
      const e = event(TENANT_A)
      await withTenant(ctx.db, TENANT_A, (tx) => appendToOutbox(tx, [e]))
      const failing = recordingSink('after-boss')
      failing.failNext = 1
      const relay = new OutboxRelay({ pool: ctx.relayPool, sinks: [pgBossSink(boss), failing] })
      expect(await relay.runOnce()).toEqual({ delivered: 0, failed: 1 })
      expect(await boss.fetch(QUEUES.domainEvents, { batchSize: 10 })).toEqual([])

      await ctx.relayPool.query('update outbox set available_at = now() where id = $1', [e.id])
      expect(await relay.runOnce()).toEqual({ delivered: 1, failed: 0 })
      const jobs = await boss.fetch<OutboxEvent>(QUEUES.domainEvents, { batchSize: 10 })
      expect(jobs.map((job) => job.data.id)).toEqual([e.id])
    })

    it('应用角色碰不到 pgboss schema', async () => {
      await expect(ctx.appPool.query('select * from pgboss.job limit 1')).rejects.toThrow(
        /permission denied/,
      )
    })
  })
})

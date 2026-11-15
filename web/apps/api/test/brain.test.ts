import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemoryObjectStorage } from '@zhijing/storage'
import { describe, expect, it } from 'vitest'
import {
  type BossLike,
  BrainPatrol,
  type BrainRedisLike,
  formatDuration,
  gatewayHealthUrl,
  type QueueStatsLike,
} from '../src/brain/patrol.js'
import { BRAIN_TASKS, DEAD_LETTER_QUEUES, registeredQueues } from '../src/brain/registry.js'
import { type BrainRedis, JobTracker } from '../src/brain/tracking.js'

/** 内存 Redis：只实现追踪与巡检用到的命令 */
class FakeRedis implements BrainRedis, BrainRedisLike {
  isReady = true
  pingFails = false
  readonly values = new Map<string, string>()
  readonly lists = new Map<string, string[]>()

  async ping() {
    if (this.pingFails) throw new Error('Redis 连不上')
    return 'PONG'
  }
  async lPush(key: string, value: string) {
    const list = this.lists.get(key) ?? []
    list.unshift(value)
    this.lists.set(key, list)
    return list.length
  }
  async lTrim(key: string, start: number, stop: number) {
    const list = this.lists.get(key) ?? []
    this.lists.set(key, list.slice(start, stop + 1))
    return 'OK'
  }
  async expire() {
    return 1
  }
  async lRange(key: string, start: number, stop: number) {
    return (this.lists.get(key) ?? []).slice(start, stop + 1)
  }
  async get(key: string) {
    return this.values.get(key) ?? null
  }
  async set(key: string, value: string, options?: { NX?: boolean }) {
    if (options?.NX && this.values.has(key)) return null
    this.values.set(key, value)
    return 'OK'
  }
  async del(key: string | string[]) {
    const keys = Array.isArray(key) ? key : [key]
    let removed = 0
    for (const item of keys) {
      if (this.values.delete(item)) removed += 1
      if (this.lists.delete(item)) removed += 1
    }
    return removed
  }
}

class FakeBoss implements BossLike {
  fail = false
  readonly queues = new Map<string, QueueStatsLike>()
  async getQueueStats(name: string) {
    if (this.fail) throw new Error('relation "pgboss.job_common" does not exist')
    const stats = this.queues.get(name)
    return stats ? [stats] : []
  }
}

/** 只回答巡检的只读聚合；withTenant 的事务也走这里 */
function fakeDb(row: Record<string, unknown> = {}) {
  const respond = { rows: [row] }
  const tx = { execute: async () => respond }
  return {
    execute: async () => respond,
    transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  } as never
}

class FailingStorage extends MemoryObjectStorage {
  override async put(): Promise<never> {
    throw new Error('存储只读')
  }
}

function makePatrol(options: {
  redis?: FakeRedis
  boss?: FakeBoss
  storage?: MemoryObjectStorage
  dbRow?: Record<string, unknown>
  signingConfigured?: boolean
  gatewayUrl?: string | null
  tracker?: JobTracker
  fetch?: typeof fetch
  startedAt?: number
  storageDir?: string
}) {
  const redis = options.redis ?? new FakeRedis()
  const boss = options.boss ?? new FakeBoss()
  const tracker =
    options.tracker ?? new JobTracker({ instance: 'test-1', redis: redis as BrainRedis })
  return new BrainPatrol({
    db: fakeDb(options.dbRow),
    redis,
    storage: options.storage ?? new MemoryObjectStorage(),
    boss,
    tracker,
    tenants: async () => [],
    options: {
      version: 'test',
      instance: 'test-1',
      gatewayUrl: options.gatewayUrl ?? null,
      signingConfigured: options.signingConfigured ?? true,
      storageDir: options.storageDir ?? '/tmp',
      startedAt: options.startedAt ?? Date.now(),
    },
    fetch: options.fetch ?? ((async () => new Response('ok', { status: 200 })) as typeof fetch),
  })
}

describe('B3-4 任务登记表', () => {
  it('任务标识不重复、队列名有效、CPU 重活都标了', () => {
    const keys = BRAIN_TASKS.map((task) => task.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const task of BRAIN_TASKS) {
      expect(task.name.length).toBeGreaterThan(0)
      expect(task.expectedEverySeconds).toBeGreaterThan(0)
      expect(task.timeoutSeconds).toBeGreaterThan(0)
      if (task.kind === 'queue' || task.kind === 'cron') expect(task.queue).toBeTruthy()
    }
    const cpu = BRAIN_TASKS.filter((task) => task.cpuHeavy).map((task) => task.key)
    expect(cpu).toEqual(
      expect.arrayContaining([
        'basemap-tiles',
        'release-build',
        'media-transcode',
        'route-recompute',
      ]),
    )
    for (const dead of DEAD_LETTER_QUEUES) {
      expect(registeredQueues()).toContain(dead.queue)
    }
  })
})

describe('B3-4 任务运行追踪', () => {
  it('成功与失败都写最近 20 次，失败原样抛出', async () => {
    const redis = new FakeRedis()
    const tracker = new JobTracker({ instance: 'api-1', redis: redis as BrainRedis })
    const task =
      BRAIN_TASKS.find((item) => item.key === 'release-tick') ??
      (() => {
        throw new Error('登记表缺少 release-tick')
      })()
    await expect(
      tracker.run(task, async () => {
        throw new Error('示例失败')
      }),
    ).rejects.toThrow('示例失败')
    await tracker.run(task, async () => 'ok')

    const history = await tracker.history(task.key)
    expect(history).toHaveLength(2)
    expect(history[0]?.status).toBe('ok')
    expect(history[1]?.status).toBe('failed')
    expect(history[1]?.error).toContain('示例失败')
    expect(history[0]?.instance).toBe('api-1')
    const latest = await tracker.latest(task.key)
    expect(latest?.status).toBe('ok')
  })

  it('只保留最近 20 次', async () => {
    const redis = new FakeRedis()
    const tracker = new JobTracker({ instance: 'api-1', redis: redis as BrainRedis })
    const task =
      BRAIN_TASKS.find((item) => item.key === 'health-patrol') ??
      (() => {
        throw new Error('登记表缺少 health-patrol')
      })()
    for (let i = 0; i < 25; i += 1) await tracker.run(task, async () => i)
    expect(await tracker.history(task.key, 20)).toHaveLength(20)
  })
})

describe('B3-4 巡检', () => {
  it('一切正常时全部 ok', async () => {
    const patrol = makePatrol({})
    const run = await patrol.run()
    expect(run.results.map((item) => item.key)).toEqual([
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
    ])
    for (const result of run.results) {
      expect(result.status, `${result.key}: ${result.message}`).toBe('ok')
    }
    expect(run.tenantIssues).toEqual([])
    patrol.close()
  })

  it('人为故障逐项报出来（队列表丢失、Redis 连不上、存储写不进、网关 503、没配签名密钥）', async () => {
    const redis = new FakeRedis()
    redis.pingFails = true
    const boss = new FakeBoss()
    boss.fail = true
    const patrol = makePatrol({
      redis,
      boss,
      storage: new FailingStorage(),
      dbRow: { slow: 3, connections: 12 },
      signingConfigured: false,
      gatewayUrl: 'wss://gateway.example.test/v1/device/connect',
      fetch: (async () => new Response('down', { status: 503 })) as typeof fetch,
      startedAt: Date.now() - 2 * 3600_000,
    })
    const run = await patrol.run()
    const byKey = new Map(run.results.map((item) => [item.key, item]))
    expect(byKey.get('database')?.status).toBe('warn')
    expect(byKey.get('redis')?.status).toBe('error')
    expect(byKey.get('storage')?.status).toBe('error')
    expect(byKey.get('queues')?.status).toBe('error')
    expect(byKey.get('queues')?.message).toContain('pg-boss 表可能不存在')
    expect(byKey.get('gateway')?.status).toBe('error')
    expect(byKey.get('signing')?.status).toBe('error')
    expect(byKey.get('jobs')?.status).toBe('error')
    patrol.close()
  })

  it('磁盘检查只读：存储目录不存在或建不出来（容器里非 root）也不报错', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zj-patrol-disk-'))
    try {
      // 用一个普通文件挡住路径：mkdir recursive 会 ENOTDIR（非 root 的 EACCES 同理），statfs 也不能直接量
      const blocker = join(root, 'blocker')
      await writeFile(blocker, 'x')
      const patrol = makePatrol({ storageDir: join(blocker, 'objects') })
      const run = await patrol.run()
      const disk = run.results.find((item) => item.key === 'disk')
      expect(disk?.status).toBe('ok')
      expect(disk?.details?.path).toBe(join(blocker, 'objects'))
      // 量的是最近存在的上级路径（文件本身也能 statfs），不是新建出来的目录
      expect(disk?.details?.measuredPath).toBe(blocker)
      await expect(stat(join(blocker, 'objects'))).rejects.toThrow()
      patrol.close()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('网关地址换算与时长人话', () => {
    expect(gatewayHealthUrl('wss://gw.example.test/v1/device/connect')).toBe(
      'https://gw.example.test/healthz',
    )
    expect(gatewayHealthUrl('ws://127.0.0.1:8080/v1/device/connect')).toBe(
      'http://127.0.0.1:8080/healthz',
    )
    expect(gatewayHealthUrl(null)).toBeNull()
    expect(formatDuration(5_000)).toBe('5 秒')
    expect(formatDuration(120_000)).toBe('2 分钟')
    expect(formatDuration(3 * 3600_000)).toBe('3 小时')
  })
})

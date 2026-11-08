import { DEVICE_REDIS_KEYS } from '@zhijing/contract'
import { createClient } from 'redis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  UPLINK_MAX_DELIVERIES,
  UplinkConsumer,
  type UplinkEntry,
  type UplinkProcessor,
} from '../src/modules/device/uplink.js'

const redisUrl = process.env.TEST_REDIS_URL
const quiet = { info() {}, warn() {}, error() {} }
const { uplinkStream: STREAM, uplinkGroup: GROUP } = DEVICE_REDIS_KEYS

/** 只记录收到哪些条目的处理器；fail 为真时抛错（模拟库不可用） */
function recorder(fail = () => false) {
  const handled: string[] = []
  return {
    handled,
    processor: {
      async handle(entry: UplinkEntry) {
        if (fail()) throw new Error('库暂不可用')
        handled.push(entry.id)
      },
    } as unknown as UplinkProcessor,
  }
}

const entry = (id: string): Record<string, string> => ({
  id,
  kind: 'event',
  deviceId: '019a5d00-0000-7000-8000-0000000000d1',
  tenantId: '019a5d00-0000-7000-8000-0000000000f1',
  node: 'n',
  at: new Date().toISOString(),
  data: '{}',
})

/** 上行流 XAUTOCLAIM：崩溃实例留下的未确认条目被接管；处理失败的条目不丢；毒消息到上限后确认丢弃。 */
describe.skipIf(!redisUrl)('上行流接管（Redis）', () => {
  let redis: ReturnType<typeof createClient>
  const run = Math.random().toString(36).slice(2, 8)

  beforeAll(async () => {
    redis = createClient({ url: redisUrl })
    await redis.connect()
    // 测试库（TEST_REDIS_URL）里的上行流每次从空开始
    await redis.del(STREAM)
    await redis.xGroupCreate(STREAM, GROUP, '0', { MKSTREAM: true })
  })

  afterAll(async () => {
    await redis?.del(STREAM)
    if (redis?.isOpen) await redis.close()
  })

  const pendingCount = async () => (await redis.xPending(STREAM, GROUP)).pending

  it('崩溃实例读走但没确认的条目：空闲超时后被另一实例接管处理并确认', async () => {
    await redis.xAdd(STREAM, '*', entry(`${run}-a`))
    await redis.xAdd(STREAM, '*', entry(`${run}-b`))
    // 实例甲读走后崩溃（不确认）
    await redis.xReadGroup(GROUP, 'crashed', { key: STREAM, id: '>' }, { COUNT: 10 })
    expect(await pendingCount()).toBe(2)

    const { handled, processor } = recorder()
    const consumer = new UplinkConsumer(redis, processor, 'survivor', quiet)
    // 还没空闲够：不接管
    expect(await consumer.reclaim(60_000)).toBe(0)
    expect(await consumer.reclaim(0)).toBe(2)
    expect(handled).toEqual([`${run}-a`, `${run}-b`])
    expect(await pendingCount()).toBe(0)
  })

  it('处理失败的条目留在待确认列表、去重标记撤掉；恢复后接管时真正处理一次', async () => {
    let down = true
    const { handled, processor } = recorder(() => down)
    const consumer = new UplinkConsumer(redis, processor, 'worker', quiet)
    await redis.xAdd(STREAM, '*', entry(`${run}-c`))
    const reply = (await redis.xReadGroup(GROUP, 'worker', { key: STREAM, id: '>' })) as Array<{
      messages: Array<{ id: string; message: Record<string, string> }>
    }>
    const msg = reply[0]?.messages[0] as { id: string; message: Record<string, string> }
    await consumer.processOne(msg.id, msg.message as unknown as UplinkEntry)
    expect(await pendingCount()).toBe(1)
    expect(await redis.exists(`zj:dev:seen:${run}-c`)).toBe(0)

    down = false
    expect(await consumer.reclaim(0)).toBe(1)
    expect(handled).toEqual([`${run}-c`])
    expect(await pendingCount()).toBe(0)
  })

  it(`毒消息：投递超过 ${UPLINK_MAX_DELIVERIES} 次仍失败的确认丢弃，不再反复接管`, async () => {
    const { processor } = recorder(() => true)
    const consumer = new UplinkConsumer(redis, processor, 'poison', quiet)
    await redis.xAdd(STREAM, '*', entry(`${run}-d`))
    await redis.xReadGroup(GROUP, 'poison', { key: STREAM, id: '>' })
    // 第一次读算 1 次投递，每次接管 +1：接管 4 次后共 5 次投递，仍留着
    for (let i = 0; i < UPLINK_MAX_DELIVERIES - 1; i++) await consumer.reclaim(0)
    expect(await pendingCount()).toBe(1)
    await consumer.reclaim(0)
    expect(await pendingCount()).toBe(0)
  })
})

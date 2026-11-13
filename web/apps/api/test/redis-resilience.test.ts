import { createClient } from 'redis'
import { describe, expect, it } from 'vitest'
import { duplicateRedisClient, logRedisErrors } from '../src/infra/infrastructure.js'
import { type HubMessage, RedisRealtimeHub, realtimeChannel } from '../src/realtime/hub.js'

const redisUrl = process.env.TEST_REDIS_URL
const TENANT = '019a5d00-0000-7000-8000-0000000000e1'
const DUP_NAME = 'zj-resilience-dup'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * P3 返工五：Redis 断线时 api 进程崩溃的回归测试。
 * 正式机事故：duplicate() 复制出的客户端不继承主客户端的 error 监听，
 * node-redis 在没有监听时 emit('error') 直接抛成未捕获异常、进程退出。
 * 本用例用生产同一条构造路径（duplicateRedisClient）建订阅客户端，
 * 从服务端 CLIENT KILL 精确杀掉这条连接（按连接名定位，不误伤别的
 * 客户端），断言：无未捕获异常、自动重连、订阅恢复投递。
 */
describe.skipIf(!redisUrl)('P3 Redis 断线韧性（duplicate 客户端）', () => {
  it('杀掉订阅连接：不崩、自动重连、重连后照常收到事件', async () => {
    const logger = { warn() {}, info() {}, error() {} }
    const uncaught: unknown[] = []
    const onUncaught = (e: unknown) => uncaught.push(e)
    process.on('uncaughtException', onUncaught)

    const main = logRedisErrors(
      createClient({
        url: redisUrl,
        disableOfflineQueue: true,
        socket: { reconnectStrategy: (r: number) => Math.min(100 * 2 ** r, 2_000) },
      }),
      logger as never,
    )
    await main.connect()
    const dup = duplicateRedisClient(main, logger as never)
    // 修复的直接证据：duplicate 出来的客户端身上有 error 监听
    expect(dup.listenerCount('error')).toBeGreaterThan(0)
    await dup.connect()
    await dup.sendCommand(['CLIENT', 'SETNAME', DUP_NAME])

    const hub = new RedisRealtimeHub(dup)
    const received: HubMessage[] = []
    const killDup = async () => {
      const list = String(await main.sendCommand(['CLIENT', 'LIST']))
      const line = list.split('\n').find((l) => l.includes(`name=${DUP_NAME}`))
      const id = line?.match(/id=(\d+)/)?.[1]
      expect(id, '应能按连接名找到 duplicate 连接').toBeTruthy()
      const killed = await main.sendCommand(['CLIENT', 'KILL', 'ID', String(id)])
      expect(Number(killed), '应恰好杀掉一条订阅连接').toBe(1)
    }
    const waitFor = async (ok: () => boolean, what: string) => {
      for (let i = 0; i < 100 && !ok(); i += 1) await sleep(100)
      expect(ok(), what).toBe(true)
    }
    const publish = (n: number) =>
      main.publish(
        realtimeChannel(TENANT),
        JSON.stringify({ type: 'test.ping', id: `e${n}`, payload: { n } }),
      )
    const receivedId = (n: number) =>
      received.some((m) => m.kind === 'event' && m.event.id === `e${n}`)

    try {
      const unsub = await hub.subscribe(TENANT, (m) => received.push(m))
      await publish(1)
      await waitFor(() => received.length === 1, '基线投递应到达')

      // 从服务端杀掉这条订阅连接：socket 意外关闭 → error 事件。
      // 没有监听时这一下就是未捕获异常（正式机就是这样退出的）。
      await killDup()
      // CLIENT KILL 的回复可能比 duplicate 客户端处理 socket 关闭更早返回，
      // 那一刻 dup.isReady 仍是断线前的 true。若以 isReady 作为「已重连」，
      // 会把这批发进正在关闭的连接；pub/sub 不重试，消息就丢了（实测空闲
      // 机器上 10 次里 6 次红）。断线期间丢消息是 pub/sub 的固有限制，
      // 本用例要证明的是订阅会恢复，所以以「消息真的到达」为准：重复发布
      // 探针，直到收到；总窗口与原来一致（10 秒），订阅没恢复仍会失败。
      let delivered = false
      for (let i = 0; i < 100 && !delivered; i += 1) {
        await publish(2)
        await sleep(100)
        delivered = receivedId(2)
      }
      expect(delivered, '重连后投递应恢复').toBe(true)
      expect(uncaught).toEqual([])
      await unsub()
    } finally {
      process.off('uncaughtException', onUncaught)
      await dup.quit().catch(() => {})
      await main.quit().catch(() => {})
    }
  }, 60_000)
})

/**
 * 不依赖 Redis 服务的直接证据：duplicate 出来的客户端带不带 error 监听。
 * 带监听时 emit('error') 只是走回调；裸 duplicate 则是 EventEmitter 的
 * 「无监听即抛」——正是正式机进程退出（Unhandled 'error' event）的机制。
 */
describe('P3 duplicate Redis 客户端的 error 监听（免 Redis 服务）', () => {
  const logger = { warn() {}, info() {}, error() {} }

  it('duplicateRedisClient 复制出的客户端带 error 监听，emit 不抛', () => {
    const dup = duplicateRedisClient(
      createClient({
        url: 'redis://127.0.0.1:1',
        disableOfflineQueue: true,
        socket: { reconnectStrategy: () => 1_000 },
      }),
      logger as never,
    )
    expect(dup.listenerCount('error')).toBeGreaterThan(0)
    expect(() => dup.emit('error', new Error('simulated'))).not.toThrow()
  })

  it('裸 duplicate 没有 error 监听，emit 直接抛（事故机制对照）', () => {
    const main = createClient({
      url: 'redis://127.0.0.1:1',
      disableOfflineQueue: true,
      socket: { reconnectStrategy: () => 1_000 },
    })
    const bare = main.duplicate()
    expect(bare.listenerCount('error')).toBe(0)
    expect(() => bare.emit('error', new Error('simulated'))).toThrow('simulated')
  })
})

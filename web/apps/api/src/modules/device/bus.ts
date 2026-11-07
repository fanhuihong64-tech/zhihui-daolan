import { DEVICE_CLOSE_CODES, DEVICE_REDIS_KEYS, DEVICE_TOKEN_TTL_SECONDS } from '@zhijing/contract'

/**
 * api → 网关（Redis）。网关节点订阅 zj:gw:<节点>；设备上线时网关写路由 zj:dev:route:<设备> = <节点>。
 * 消息结构两端约定（网关 internal/hub 解码同一结构）：
 *   { op: 'command', deviceId, envelope }      下发一条长连接消息（信封见契约 deviceEnvelopeSchema）
 *   { op: 'kick', deviceId, closeCode, reason } 断开该设备（吊销、退役）
 */
export type NodeMessage =
  | { op: 'command'; deviceId: string; envelope: Record<string, unknown> }
  | { op: 'kick'; deviceId: string; closeCode: number; reason: string }

export interface DeviceBus {
  /** 设备此刻连在哪个网关节点；不在线为 null */
  routeOf(deviceId: string): Promise<string | null>
  /** 发给设备所在节点；返回是否有节点收到 */
  send(deviceId: string, message: NodeMessage): Promise<boolean>
  /** 把凭据写进吊销表（TTL = 令牌最长寿命），网关验签后查这张表 */
  markRevoked(credentialIds: readonly string[]): Promise<void>
}

/** node-redis v5 客户端里用到的最小子集 */
export interface BusRedis {
  isReady: boolean
  get(key: string): Promise<string | null>
  publish(channel: string, message: string): Promise<number>
  set(key: string, value: string, options?: { EX?: number }): Promise<string | null>
}

export class RedisDeviceBus implements DeviceBus {
  readonly #redis: BusRedis
  constructor(redis: BusRedis) {
    this.#redis = redis
  }

  async routeOf(deviceId: string) {
    if (!this.#redis.isReady) return null
    return this.#redis.get(DEVICE_REDIS_KEYS.route(deviceId))
  }

  async send(deviceId: string, message: NodeMessage) {
    const node = await this.routeOf(deviceId)
    if (!node) return false
    const receivers = await this.#redis.publish(
      DEVICE_REDIS_KEYS.nodeChannel(node),
      JSON.stringify(message),
    )
    return receivers > 0
  }

  async markRevoked(credentialIds: readonly string[]) {
    for (const id of credentialIds)
      await this.#redis.set(DEVICE_REDIS_KEYS.revoked(id), '1', {
        EX: DEVICE_TOKEN_TTL_SECONDS + 60,
      })
  }
}

/** 没有 Redis 时（单测）：设备永远不在线，指令留在队列里。 */
export class NullDeviceBus implements DeviceBus {
  readonly sent: Array<{ deviceId: string; message: NodeMessage }> = []
  readonly revoked: string[] = []
  async routeOf() {
    return null
  }
  async send(deviceId: string, message: NodeMessage) {
    this.sent.push({ deviceId, message })
    return false
  }
  async markRevoked(ids: readonly string[]) {
    this.revoked.push(...ids)
  }
}

export const kickMessage = (deviceId: string, reason: 'revoked' | 'retired'): NodeMessage => ({
  op: 'kick',
  deviceId,
  closeCode: DEVICE_CLOSE_CODES.revoked,
  reason,
})

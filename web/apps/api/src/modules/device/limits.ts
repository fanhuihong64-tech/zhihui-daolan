import { FixedWindowLimiter } from '../../auth/rate-limit.js'

/** 跨实例共享的限流与一次性随机串（Redis 实现；单测与无 Redis 时用进程内实现）。 */
export interface DeviceGuards {
  /** 记一次；超限返回需要等待的秒数，否则 0。 */
  hit(key: string, limit: number, windowSeconds: number): Promise<number>
  /** 声明一个一次性随机串；已用过返回 false（防重放）。 */
  claimNonce(nonce: string, ttlSeconds: number): Promise<boolean>
}

/** 匿名期接口的限流额度（docs/历史/M1-实施计划.md §4）。 */
export const DEVICE_LIMITS = {
  registerPerIp: { limit: 30, windowSeconds: 600 },
  registerPerFingerprint: { limit: 6, windowSeconds: 600 },
  pollPerRegistration: { limit: 120, windowSeconds: 600 },
  activatePerRegistration: { limit: 5, windowSeconds: 600 },
  activatePerIp: { limit: 20, windowSeconds: 600 },
  tokenPerCredential: { limit: 30, windowSeconds: 600 },
  tokenPerIp: { limit: 600, windowSeconds: 600 },
  /** 凭据轮换：正常 30 天一次，失败重试也用不了几次 */
  rotatePerCredential: { limit: 10, windowSeconds: 600 },
  /** 查期望内容版本：收到「刷新内容」、开机、重连各一次，留重试余量 */
  contentPerDevice: { limit: 60, windowSeconds: 600 },
  nonceTtlSeconds: 600,
} as const

/** node-redis v5 客户端里本模块用到的最小子集 */
export interface RedisLike {
  isReady: boolean
  multi(): {
    incr(key: string): unknown
    expire(key: string, seconds: number, mode?: 'NX'): unknown
    ttl(key: string): unknown
    exec(): Promise<unknown[]>
  }
  set(key: string, value: string, options?: { NX?: boolean; EX?: number }): Promise<string | null>
}

export class RedisDeviceGuards implements DeviceGuards {
  readonly #redis: RedisLike
  constructor(redis: RedisLike) {
    this.#redis = redis
  }

  async hit(key: string, limit: number, windowSeconds: number) {
    const multi = this.#redis.multi()
    multi.incr(`zj:rl:${key}`)
    multi.expire(`zj:rl:${key}`, windowSeconds, 'NX')
    multi.ttl(`zj:rl:${key}`)
    const [count, , ttl] = (await multi.exec()) as [number, number, number]
    return Number(count) > limit ? Math.max(1, Number(ttl)) : 0
  }

  async claimNonce(nonce: string, ttlSeconds: number) {
    return (await this.#redis.set(`zj:nonce:${nonce}`, '1', { NX: true, EX: ttlSeconds })) === 'OK'
  }
}

export class MemoryDeviceGuards implements DeviceGuards {
  readonly #limiters = new Map<string, FixedWindowLimiter>()
  readonly #nonces = new Map<string, number>()

  async hit(key: string, limit: number, windowSeconds: number) {
    const id = `${limit}/${windowSeconds}`
    let limiter = this.#limiters.get(id)
    if (!limiter) {
      limiter = new FixedWindowLimiter(limit, windowSeconds * 1000)
      this.#limiters.set(id, limiter)
    }
    return limiter.hit(key)
  }

  async claimNonce(nonce: string, ttlSeconds: number) {
    const now = Date.now()
    const until = this.#nonces.get(nonce)
    if (until && until > now) return false
    this.#nonces.set(nonce, now + ttlSeconds * 1000)
    return true
  }
}

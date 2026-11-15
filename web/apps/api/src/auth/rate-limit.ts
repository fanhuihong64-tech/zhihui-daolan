/**
 * 固定窗口限流（按 IP 限制登录、找回密码的尝试频率）。
 * 账号级的失败锁定在数据库里（users.failed_login_count / locked_until），多实例共享；
 * 登录类限流的生产实现是 Redis 版（多实例共享计数，见下方 RedisFixedWindowLimiter），
 * FixedWindowLimiter 只作单进程回退（单测、无 Redis 的本地开发）。
 */
export class FixedWindowLimiter {
  readonly #limit: number
  readonly #windowMs: number
  readonly #hits = new Map<string, { count: number; resetAt: number }>()

  constructor(limit: number, windowMs: number) {
    this.#limit = limit
    this.#windowMs = windowMs
  }

  /** 记一次；超限时返回需要等待的秒数，否则返回 0。 */
  hit(key: string, now = Date.now()): number {
    const entry = this.#hits.get(key)
    if (!entry || entry.resetAt <= now) {
      this.#hits.set(key, { count: 1, resetAt: now + this.#windowMs })
      if (this.#hits.size > 10_000) this.#sweep(now)
      return 0
    }
    entry.count += 1
    return entry.count > this.#limit ? Math.ceil((entry.resetAt - now) / 1000) : 0
  }

  #sweep(now: number) {
    for (const [key, entry] of this.#hits) if (entry.resetAt <= now) this.#hits.delete(key)
  }
}

/** 异步限流口径：记一次，超限返回需等待的秒数，否则 0。与 FixedWindowLimiter 同口径。 */
export interface AsyncFixedWindowLimiter {
  hit(key: string): Promise<number>
}

/** node-redis 客户端里限流用到的最小子集（与 device/limits 的 RedisLike 同形）。 */
export interface RateLimitRedis {
  multi(): {
    incr(key: string): unknown
    expire(key: string, seconds: number, mode?: 'NX'): unknown
    ttl(key: string): unknown
    exec(): Promise<unknown[]>
  }
}

/**
 * Redis 固定窗口限流：计数键 zj:auth:rl:<key>，窗口到期自动清。
 * 与进程内版同口径（同 limit、同 window），差别只是计数在 Redis 里、多实例共享。
 */
export class RedisFixedWindowLimiter implements AsyncFixedWindowLimiter {
  readonly #redis: RateLimitRedis
  readonly #limit: number
  readonly #windowSeconds: number

  constructor(redis: RateLimitRedis, limit: number, windowMs: number) {
    this.#redis = redis
    this.#limit = limit
    this.#windowSeconds = Math.max(1, Math.round(windowMs / 1000))
  }

  async hit(key: string): Promise<number> {
    const redisKey = `zj:auth:rl:${key}`
    const multi = this.#redis.multi()
    multi.incr(redisKey)
    multi.expire(redisKey, this.#windowSeconds, 'NX')
    multi.ttl(redisKey)
    const [count, , ttl] = (await multi.exec()) as [number, number, number]
    return Number(count) > this.#limit ? Math.max(1, Number(ttl)) : 0
  }
}

/** 进程内回退：把同步的 FixedWindowLimiter 包成异步口径。 */
export class MemoryFixedWindowLimiter implements AsyncFixedWindowLimiter {
  readonly #inner: FixedWindowLimiter

  constructor(limit: number, windowMs: number) {
    this.#inner = new FixedWindowLimiter(limit, windowMs)
  }

  async hit(key: string): Promise<number> {
    return this.#inner.hit(key)
  }
}

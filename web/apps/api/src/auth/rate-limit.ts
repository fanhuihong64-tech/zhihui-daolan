/**
 * 进程内固定窗口限流（按 IP 限制登录、找回密码的尝试频率）。
 * 账号级的失败锁定在数据库里（users.failed_login_count / locked_until），多实例共享；
 * 这里的 IP 限流是第一道粗筛，多实例部署时每个实例各算各的，M1 换成 Redis。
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

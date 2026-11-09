import {
  type AssistSignalPayload,
  assistSignalPayloadSchema,
  type NotificationCategory,
} from '@zhijing/contract'
import type { OutboxEvent } from '@zhijing/db'
import type { createClient } from 'redis'

type RedisClient = ReturnType<typeof createClient>

/** 实时推送频道：每个租户一个（Outbox 投递器把领域事件发到这里，通知生成后也在这里发信号） */
export const realtimeChannel = (tenantId: string) => `zhijing:events:${tenantId}`

export type HubMessage =
  | { kind: 'event'; event: OutboxEvent }
  | {
      kind: 'notification'
      rows: { id: string; userId: string; category: NotificationCategory }[]
    }
  /** 现场求助通话信令（终端 → 接单人）：只推给 userId 本人 */
  | {
      kind: 'signal'
      tenantId: string
      userId: string
      deviceId: string
      signal: AssistSignalPayload
    }

export type HubListener = (message: HubMessage) => void

/** 实时消息源：按租户订阅；返回取消订阅 */
export interface RealtimeHub {
  subscribe(tenantId: string, listener: HubListener): Promise<() => Promise<void>>
}

/** 频道里的原始消息 → HubMessage；不认识的丢掉 */
export function parseHubMessage(raw: string): HubMessage | null {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>
    if (value.kind === 'notification' && Array.isArray(value.rows))
      return { kind: 'notification', rows: value.rows as never }
    if (
      value.kind === 'signal' &&
      typeof value.tenantId === 'string' &&
      typeof value.userId === 'string' &&
      typeof value.deviceId === 'string'
    ) {
      const signal = assistSignalPayloadSchema.safeParse(value.signal)
      if (!signal.success) return null
      return {
        kind: 'signal',
        tenantId: value.tenantId,
        userId: value.userId,
        deviceId: value.deviceId,
        signal: signal.data,
      }
    }
    if (typeof value.type === 'string' && typeof value.id === 'string' && value.payload)
      return { kind: 'event', event: value as unknown as OutboxEvent }
  } catch {}
  return null
}

/**
 * Redis 实现：一个专用订阅连接（订阅态的连接不能再发普通命令），同一租户的多个页面共用一次订阅，
 * 进程内扇出；最后一个页面断开时退订。
 */
export class RedisRealtimeHub implements RealtimeHub {
  readonly #subscriber: RedisClient
  readonly #listeners = new Map<string, Set<HubListener>>()
  #connecting: Promise<unknown> | undefined

  constructor(subscriber: RedisClient) {
    this.#subscriber = subscriber
  }

  async #ready() {
    if (this.#subscriber.isReady) return
    this.#connecting ??= this.#subscriber.connect().catch((error: unknown) => {
      this.#connecting = undefined
      throw error
    })
    await this.#connecting
  }

  async subscribe(tenantId: string, listener: HubListener) {
    await this.#ready()
    const channel = realtimeChannel(tenantId)
    let set = this.#listeners.get(channel)
    if (!set) {
      set = new Set()
      this.#listeners.set(channel, set)
      const target = set
      await this.#subscriber.subscribe(channel, (raw: string) => {
        const message = parseHubMessage(raw)
        if (message) for (const fn of target) fn(message)
      })
    }
    set.add(listener)
    return async () => {
      const current = this.#listeners.get(channel)
      if (!current) return
      current.delete(listener)
      if (current.size === 0) {
        this.#listeners.delete(channel)
        if (this.#subscriber.isReady) await this.#subscriber.unsubscribe(channel)
      }
    }
  }

  async close() {
    if (this.#subscriber.isOpen) await this.#subscriber.close()
    else this.#subscriber.destroy()
  }
}

/** 内存实现（单测与未配置 Redis 时） */
export class MemoryRealtimeHub implements RealtimeHub {
  readonly #listeners = new Map<string, Set<HubListener>>()

  async subscribe(tenantId: string, listener: HubListener) {
    const set = this.#listeners.get(tenantId) ?? new Set()
    set.add(listener)
    this.#listeners.set(tenantId, set)
    return async () => {
      set.delete(listener)
    }
  }

  publish(tenantId: string, message: HubMessage) {
    for (const fn of this.#listeners.get(tenantId) ?? []) fn(message)
  }

  listenerCount(tenantId: string) {
    return this.#listeners.get(tenantId)?.size ?? 0
  }
}

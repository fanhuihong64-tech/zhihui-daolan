import type { EventType } from '@zhijing/contract'
import type { OutboxEvent } from '@zhijing/db'

export type DomainEventHandler = (event: OutboxEvent) => Promise<void>

/**
 * 领域事件订阅表：模块在启动时登记"某类事件来了做什么"（如项目创建后初始化默认空间）。
 * 事件经 Outbox → pg-boss domain-events 队列到达，至少一次 → 处理函数必须幂等（按 event.id 去重）。
 * 处理函数抛错 → pg-boss 按队列配置指数退避重试，用尽后进死信队列。
 */
export class DomainEventBus {
  readonly #handlers = new Map<string, DomainEventHandler[]>()

  on(type: EventType, handler: DomainEventHandler): this {
    const list = this.#handlers.get(type) ?? []
    list.push(handler)
    this.#handlers.set(type, list)
    return this
  }

  async dispatch(event: OutboxEvent): Promise<number> {
    const handlers = this.#handlers.get(event.type) ?? []
    for (const handler of handlers) await handler(event)
    return handlers.length
  }
}

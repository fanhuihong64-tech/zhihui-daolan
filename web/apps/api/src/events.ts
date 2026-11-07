import { type DomainEvent, type EventType, eventSchemas } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import type { OutboxEvent } from '@zhijing/db'

type PayloadOf<T extends EventType> = Extract<DomainEvent, { type: T }>['payload']

/**
 * 按契约构造领域事件：类型、载荷都以 @zhijing/contract 的 events/ 为准，构造时即校验，
 * 不合法的事件根本进不了 outbox。
 */
export function buildEvent<T extends EventType>(
  type: T,
  input: { tenantId: string; traceId?: string | undefined; payload: PayloadOf<T> },
): OutboxEvent {
  const event = {
    id: uuidv7(),
    type,
    tenantId: input.tenantId,
    occurredAt: new Date().toISOString(),
    ...(input.traceId ? { traceId: input.traceId } : {}),
    payload: input.payload,
  }
  return eventSchemas[type].parse(event) as OutboxEvent
}

/** 投递前再校验一次（防止 outbox 里有旧版本或手工写入的脏数据）。 */
export function validateEvent(event: OutboxEvent): void {
  const schema = (eventSchemas as Record<string, (typeof eventSchemas)[EventType]>)[event.type]
  if (!schema) throw new Error(`未在契约中登记的事件类型：${event.type}`)
  schema.parse(event)
}

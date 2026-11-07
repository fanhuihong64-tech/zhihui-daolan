/**
 * 领域事件（M0 实施计划 §4.3）：Outbox 与实时推送共用同一份定义。
 * 事件名格式 `模块.对象.动词过去式`，载荷只放 ID 与变化的字段，订阅方按需再查。
 */

import { z } from 'zod'
import { idSchema, timestampSchema, versionSchema } from '../conventions/index.js'

export const EVENT_TYPE_PATTERN = /^[a-z][a-z0-9]*\.[a-z][a-z0-9]*\.[a-z][a-z0-9_]*$/

/** 事件信封：所有事件共用。 */
export function eventEnvelopeSchema<T extends string, P extends z.ZodType>(type: T, payload: P) {
  return z.object({
    id: idSchema.meta({ description: '事件 ID（UUIDv7），消费端据此去重' }),
    type: z.literal(type),
    tenantId: idSchema,
    occurredAt: timestampSchema,
    traceId: z.string().optional().meta({ description: '产生该事件的请求追踪号' }),
    payload,
  })
}

export const projectCreatedEvent = eventEnvelopeSchema(
  'project.project.created',
  z.object({ projectId: idSchema, name: z.string() }),
).meta({ id: 'ProjectCreatedEvent', title: '项目已创建' })

export const projectUpdatedEvent = eventEnvelopeSchema(
  'project.project.updated',
  z.object({ projectId: idSchema, version: versionSchema, changed: z.array(z.string()) }),
).meta({ id: 'ProjectUpdatedEvent', title: '项目已修改' })

export const eventSchemas = {
  'project.project.created': projectCreatedEvent,
  'project.project.updated': projectUpdatedEvent,
} as const

export type EventType = keyof typeof eventSchemas
export type DomainEvent = { [K in EventType]: z.infer<(typeof eventSchemas)[K]> }[EventType]

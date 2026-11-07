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

// ── identity：成员与角色（生成通知、实时刷新成员与角色列表）──
const actor = idSchema.nullable().meta({ description: '操作人账号 ID' })

export const memberInvitedEvent = eventEnvelopeSchema(
  'identity.member.invited',
  z.object({
    memberId: idSchema,
    userId: idSchema,
    displayName: z.string(),
    roleKey: z.string(),
    actorUserId: actor,
  }),
).meta({ id: 'MemberInvitedEvent', title: '已邀请成员' })

export const memberRoleChangedEvent = eventEnvelopeSchema(
  'identity.member.role_changed',
  z.object({
    memberId: idSchema,
    userId: idSchema,
    displayName: z.string(),
    fromRoleKey: z.string(),
    toRoleKey: z.string(),
    actorUserId: actor,
  }),
).meta({ id: 'MemberRoleChangedEvent', title: '成员角色已变更' })

export const memberDisabledEvent = eventEnvelopeSchema(
  'identity.member.disabled',
  z.object({
    memberId: idSchema,
    userId: idSchema,
    displayName: z.string(),
    actorUserId: actor,
  }),
).meta({ id: 'MemberDisabledEvent', title: '成员已停用' })

export const roleCreatedEvent = eventEnvelopeSchema(
  'identity.role.created',
  z.object({ roleKey: z.string(), name: z.string(), actorUserId: actor }),
).meta({ id: 'RoleCreatedEvent', title: '已新建角色' })

export const roleUpdatedEvent = eventEnvelopeSchema(
  'identity.role.updated',
  z.object({
    roleKey: z.string(),
    name: z.string(),
    changed: z.array(z.string()),
    actorUserId: actor,
  }),
).meta({ id: 'RoleUpdatedEvent', title: '角色已修改' })

export const eventSchemas = {
  'project.project.created': projectCreatedEvent,
  'project.project.updated': projectUpdatedEvent,
  'identity.member.invited': memberInvitedEvent,
  'identity.member.role_changed': memberRoleChangedEvent,
  'identity.member.disabled': memberDisabledEvent,
  'identity.role.created': roleCreatedEvent,
  'identity.role.updated': roleUpdatedEvent,
} as const

/**
 * 实时推送时谁能收到这类事件：订阅者必须有对应的读权限点（事件载荷虽只有 ID，也不该让无权者知道"发生了什么"）。
 */
export const eventReadPermission: Record<EventTypeKey, string> = {
  'project.project.created': 'project.project.read',
  'project.project.updated': 'project.project.read',
  'identity.member.invited': 'identity.member.read',
  'identity.member.role_changed': 'identity.member.read',
  'identity.member.disabled': 'identity.member.read',
  'identity.role.created': 'identity.role.read',
  'identity.role.updated': 'identity.role.read',
}
type EventTypeKey = keyof typeof eventSchemas

export type EventType = keyof typeof eventSchemas
export type DomainEvent = { [K in EventType]: z.infer<(typeof eventSchemas)[K]> }[EventType]

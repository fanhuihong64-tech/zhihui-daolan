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

// ── device：设备闭环（M1）──
const deviceRef = {
  deviceId: idSchema,
  projectId: idSchema,
  slotId: idSchema.nullable(),
  name: z.string(),
}

export const deviceActivatedEvent = eventEnvelopeSchema(
  'device.unit.activated',
  z.object({
    ...deviceRef,
    method: z.enum(['device_code', 'activation_code']),
    replacedDeviceId: idSchema.nullable(),
    actorUserId: actor,
  }),
).meta({ id: 'DeviceActivatedEvent', title: '设备已激活' })

export const deviceOnlineEvent = eventEnvelopeSchema(
  'device.unit.online',
  z.object({ ...deviceRef, gatewayNode: z.string() }),
).meta({ id: 'DeviceOnlineEvent', title: '设备已上线' })

export const deviceOfflineEvent = eventEnvelopeSchema(
  'device.unit.offline',
  z.object({ ...deviceRef, reason: z.string().nullable() }),
).meta({ id: 'DeviceOfflineEvent', title: '设备已离线' })

export const deviceRevokedEvent = eventEnvelopeSchema(
  'device.unit.revoked',
  z.object({ ...deviceRef, actorUserId: actor }),
).meta({ id: 'DeviceRevokedEvent', title: '设备凭据已吊销' })

export const deviceRetiredEvent = eventEnvelopeSchema(
  'device.unit.retired',
  z.object({ ...deviceRef, actorUserId: actor }),
).meta({ id: 'DeviceRetiredEvent', title: '设备已退役' })

export const deviceHealthChangedEvent = eventEnvelopeSchema(
  'device.unit.health_changed',
  z.object({
    ...deviceRef,
    from: z.enum(['unknown', 'ok', 'warning', 'critical']),
    to: z.enum(['unknown', 'ok', 'warning', 'critical']),
    issues: z.array(z.string()),
  }),
).meta({ id: 'DeviceHealthChangedEvent', title: '设备健康状态变化' })

export const deviceSlotUpdatedEvent = eventEnvelopeSchema(
  'device.slot.updated',
  z.object({
    slotId: idSchema,
    projectId: idSchema,
    change: z.enum([
      'created',
      'updated',
      'code_issued',
      'code_voided',
      'bound',
      'unbound',
      'retired',
      'deleted',
    ]),
    /** B3-3：位置变化时带上所在空间，路网自动重算按空间排队（旧消费端忽略） */
    spaceId: idSchema.optional(),
  }),
).meta({ id: 'DeviceSlotUpdatedEvent', title: '设备位已变化' })

export const deviceCommandCreatedEvent = eventEnvelopeSchema(
  'device.command.created',
  z.object({ commandId: idSchema, deviceId: idSchema, kind: z.string() }),
).meta({ id: 'DeviceCommandCreatedEvent', title: '指令已创建' })

export const deviceCommandUpdatedEvent = eventEnvelopeSchema(
  'device.command.updated',
  z.object({ commandId: idSchema, deviceId: idSchema, status: z.string() }),
).meta({ id: 'DeviceCommandUpdatedEvent', title: '指令状态已变化' })

// ── media：素材库（上传完成即可用，缩略图在后台异步派生；派生完通知后台刷新卡片）──
export const mediaDerivedEvent = eventEnvelopeSchema(
  'media.asset.derived',
  z.object({
    mediaId: idSchema,
    projectId: idSchema,
    status: z.enum(['ready', 'failed']),
    variants: z.int().nonnegative().meta({ description: '出了几档缩略图（失败时为 0）' }),
  }),
).meta({ id: 'MediaDerivedEvent', title: '素材缩略图已生成' })

// ── space：空间树与底图（后台据此刷新空间树、底图版本列表；底图上传后由 worker 切片）──
export const spaceChangedEvent = eventEnvelopeSchema(
  'space.space.changed',
  z.object({
    spaceId: idSchema,
    projectId: idSchema,
    change: z.enum(['created', 'updated', 'moved', 'deleted', 'georef']),
    actorUserId: actor,
  }),
).meta({ id: 'SpaceChangedEvent', title: '空间已变化' })

export const basemapUploadedEvent = eventEnvelopeSchema(
  'space.basemap.uploaded',
  z.object({ basemapId: idSchema, spaceId: idSchema, projectId: idSchema, seq: z.int() }),
).meta({ id: 'BasemapUploadedEvent', title: '底图已上传（待切片）' })

export const basemapUpdatedEvent = eventEnvelopeSchema(
  'space.basemap.updated',
  z.object({
    basemapId: idSchema,
    spaceId: idSchema,
    projectId: idSchema,
    status: z.enum(['queued', 'processing', 'ready', 'failed']),
    active: z.boolean(),
  }),
).meta({ id: 'BasemapUpdatedEvent', title: '底图版本状态变化' })

export const poiChangedEvent = eventEnvelopeSchema(
  'space.poi.changed',
  z.object({
    poiIds: z.array(idSchema),
    spaceId: idSchema,
    projectId: idSchema,
    change: z.enum(['created', 'updated', 'deleted', 'restored']),
    actorUserId: actor,
  }),
).meta({ id: 'PoiChangedEvent', title: '点位已变化' })

export const routeNetworkChangedEvent = eventEnvelopeSchema(
  'space.route.changed',
  z.object({
    spaceId: idSchema,
    projectId: idSchema,
    version: z.int(),
    nodeCount: z.int(),
    edgeCount: z.int(),
    actorUserId: actor,
  }),
).meta({ id: 'RouteNetworkChangedEvent', title: '路网已保存' })

export const contentImportAppliedEvent = eventEnvelopeSchema(
  'content.import.applied',
  z.object({
    batchId: idSchema,
    projectId: idSchema,
    created: z.int(),
    updated: z.int(),
    newPois: z.int(),
    undone: z.boolean(),
    actorUserId: actor,
  }),
).meta({ id: 'ContentImportAppliedEvent', title: '介绍表已导入 / 已撤销' })

export const voiceJobCreatedEvent = eventEnvelopeSchema(
  'content.voice.job_created',
  z.object({ jobId: idSchema, projectId: idSchema, items: z.int() }),
).meta({ id: 'VoiceJobCreatedEvent', title: '语音生成批次已创建（待入队）' })

export const phrasebookAudioQueuedEvent = eventEnvelopeSchema(
  'ai.phrasebook.audio_queued',
  z.object({ projectId: idSchema, textIds: z.array(idSchema) }),
).meta({ id: 'PhrasebookAudioQueuedEvent', title: '短语音频已排队（待入队合成）' })

// ── release：发布与下发（M3 I1）。进度事件按设备节流（终端每 5% 或 2 秒最多一次）──
export const releaseVersionUpdatedEvent = eventEnvelopeSchema(
  'release.version.updated',
  z.object({
    releaseId: idSchema,
    projectId: idSchema,
    seq: z.int(),
    status: z.enum(['building', 'ready', 'failed']),
    stage: z.string().nullable().meta({ description: '生成阶段：collect / sign / full / delta' }),
  }),
).meta({ id: 'ReleaseVersionUpdatedEvent', title: '发布版本状态变化' })

export const releaseRolloutUpdatedEvent = eventEnvelopeSchema(
  'release.rollout.updated',
  z.object({
    rolloutId: idSchema,
    projectId: idSchema,
    releaseId: idSchema,
    status: z.string(),
    deviceId: idSchema
      .nullable()
      .meta({ description: '哪台设备的状态变了；null 表示整体状态变化' }),
    targetStatus: z.string().nullable(),
    progress: z.int().nullable(),
  }),
).meta({ id: 'ReleaseRolloutUpdatedEvent', title: '下发进度变化' })

// ── assist：现场求助（后台任何页面弹窗响铃；按项目与 assist.request.handle 过滤推送）──
const assistBase = {
  requestId: idSchema,
  projectId: idSchema,
  deviceId: idSchema,
}

export const assistRequestRaisedEvent = eventEnvelopeSchema(
  'assist.request.raised',
  z.object({
    ...assistBase,
    reason: z.string(),
    tier: z.string(),
    raisedAt: timestampSchema,
    queued: z.boolean(),
  }),
).meta({ id: 'AssistRequestRaisedEvent', title: '有新的现场求助' })

export const assistRequestUpdatedEvent = eventEnvelopeSchema(
  'assist.request.updated',
  z.object({
    ...assistBase,
    status: z.string(),
    version: versionSchema,
    changed: z.array(z.string()),
    actorUserId: idSchema.nullable(),
  }),
).meta({ id: 'AssistRequestUpdatedEvent', title: '求助单已变化（接单、回复、解决、误报、重复按）' })

export const assistRequestEscalatedEvent = eventEnvelopeSchema(
  'assist.request.escalated',
  z.object({ ...assistBase, level: z.int().positive(), notified: z.int().nonnegative() }),
).meta({ id: 'AssistRequestEscalatedEvent', title: '求助超时无人接，已升级通知' })

// ── system：对外证书快到期（平台方租户）──
export const certificateExpiringEvent = eventEnvelopeSchema(
  'system.certificate.expiring',
  z.object({
    host: z.string().nullable().meta({ description: '握手用的域名' }),
    expiresAt: timestampSchema,
    daysLeft: z.int().meta({ description: '剩余天数；已过期为负数' }),
  }),
).meta({ id: 'CertificateExpiringEvent', title: '对外证书 14 天内到期' })

export const eventSchemas = {
  'content.import.applied': contentImportAppliedEvent,
  'content.voice.job_created': voiceJobCreatedEvent,
  'ai.phrasebook.audio_queued': phrasebookAudioQueuedEvent,
  'release.version.updated': releaseVersionUpdatedEvent,
  'release.rollout.updated': releaseRolloutUpdatedEvent,
  'media.asset.derived': mediaDerivedEvent,
  'space.route.changed': routeNetworkChangedEvent,
  'space.poi.changed': poiChangedEvent,
  'space.space.changed': spaceChangedEvent,
  'space.basemap.uploaded': basemapUploadedEvent,
  'space.basemap.updated': basemapUpdatedEvent,
  'device.unit.activated': deviceActivatedEvent,
  'device.unit.online': deviceOnlineEvent,
  'device.unit.offline': deviceOfflineEvent,
  'device.unit.revoked': deviceRevokedEvent,
  'device.unit.retired': deviceRetiredEvent,
  'device.unit.health_changed': deviceHealthChangedEvent,
  'device.slot.updated': deviceSlotUpdatedEvent,
  'device.command.created': deviceCommandCreatedEvent,
  'device.command.updated': deviceCommandUpdatedEvent,
  'project.project.created': projectCreatedEvent,
  'project.project.updated': projectUpdatedEvent,
  'identity.member.invited': memberInvitedEvent,
  'identity.member.role_changed': memberRoleChangedEvent,
  'identity.member.disabled': memberDisabledEvent,
  'identity.role.created': roleCreatedEvent,
  'identity.role.updated': roleUpdatedEvent,
  'assist.request.raised': assistRequestRaisedEvent,
  'assist.request.updated': assistRequestUpdatedEvent,
  'assist.request.escalated': assistRequestEscalatedEvent,
  'system.certificate.expiring': certificateExpiringEvent,
} as const

/**
 * 实时推送时谁能收到这类事件：订阅者必须有对应的读权限点（事件载荷虽只有 ID，也不该让无权者知道"发生了什么"）。
 */
export const eventReadPermission: Record<EventTypeKey, string> = {
  'content.import.applied': 'content.translation.read',
  'content.voice.job_created': 'content.voice.read',
  'ai.phrasebook.audio_queued': 'ai.livetranslate.use',
  'release.version.updated': 'release.version.read',
  'release.rollout.updated': 'release.rollout.read',
  'space.space.changed': 'space.space.read',
  'space.poi.changed': 'space.poi.read',
  'media.asset.derived': 'media.asset.read',
  'space.route.changed': 'space.route.read',
  'space.basemap.uploaded': 'space.space.read',
  'space.basemap.updated': 'space.space.read',
  'device.unit.activated': 'device.unit.read',
  'device.unit.online': 'device.unit.read',
  'device.unit.offline': 'device.unit.read',
  'device.unit.revoked': 'device.unit.read',
  'device.unit.retired': 'device.unit.read',
  'device.unit.health_changed': 'device.unit.read',
  'device.slot.updated': 'device.slot.read',
  'device.command.created': 'device.command.read',
  'device.command.updated': 'device.command.read',
  'project.project.created': 'project.project.read',
  'project.project.updated': 'project.project.read',
  'identity.member.invited': 'identity.member.read',
  'identity.member.role_changed': 'identity.member.read',
  'identity.member.disabled': 'identity.member.read',
  'identity.role.created': 'identity.role.read',
  'identity.role.updated': 'identity.role.read',
  'assist.request.raised': 'assist.request.handle',
  'assist.request.updated': 'assist.request.handle',
  'assist.request.escalated': 'assist.request.handle',
  'system.certificate.expiring': 'platform.tenant.read',
}
type EventTypeKey = keyof typeof eventSchemas

export type EventType = keyof typeof eventSchemas
export type DomainEvent = { [K in EventType]: z.infer<(typeof eventSchemas)[K]> }[EventType]

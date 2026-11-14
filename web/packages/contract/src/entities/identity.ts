import { z } from 'zod'
import { idSchema, timestampSchema, versionSchema } from '../conventions/index.js'
import { DATA_SCOPE_KINDS, FEATURES, PERMISSIONS } from '../permissions/index.js'

export const permissionSchema = z
  .enum(PERMISSIONS)
  .meta({ description: '权限点（模块.对象.操作）' })
export const featureSchema = z.enum(FEATURES).meta({ description: '套餐功能包' })
export const tenantKindSchema = z
  .enum(['platform', 'agent', 'customer'])
  .meta({ description: '租户类型：平台方、代理商、客户' })
export const roleLevelSchema = z
  .enum(['platform', 'agent', 'tenant', 'field'])
  .meta({ description: '角色层级' })

/** 数据范围：全部 / 指定项目 / 指定区域 / 仅自己创建的。 */
export const dataScopeSchema = z
  .object({
    kind: z.enum(DATA_SCOPE_KINDS),
    projectIds: z
      .array(idSchema)
      .max(500)
      .default([])
      .meta({ description: 'kind=projects 时生效' }),
    regions: z
      .array(z.string().min(1).max(64))
      .max(100)
      .default([])
      .meta({ description: 'kind=regions 时生效，行政区划代码或自定义区域名' }),
  })
  .meta({ id: 'DataScope', title: '数据范围' })

export type DataScope = z.infer<typeof dataScopeSchema>

export const tenantSummarySchema = z
  .object({
    id: idSchema,
    name: z.string(),
    kind: tenantKindSchema,
  })
  .meta({ id: 'TenantSummary', title: '租户（简要）' })

export const currentUserSchema = z
  .object({
    id: idSchema,
    displayName: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    twoFactorEnabled: z.boolean(),
  })
  .meta({ id: 'CurrentUser', title: '当前账号' })

export const roleRefSchema = z
  .object({ key: z.string(), name: z.string() })
  .meta({ id: 'RoleRef', title: '角色（引用）' })

/** 当前会话：账号、当前租户与可切换的租户、角色、生效权限点（已按套餐过滤）、数据范围。 */
export const sessionSchema = z
  .object({
    user: currentUserSchema,
    tenant: tenantSummarySchema,
    tenants: z.array(tenantSummarySchema),
    role: roleRefSchema,
    permissions: z.array(permissionSchema),
    features: z.array(featureSchema),
    dataScope: dataScopeSchema,
    platform: z
      .object({ tenantId: idSchema, tenantName: z.string(), role: roleRefSchema })
      .nullable()
      .meta({
        description:
          '账号是平台方成员时的平台身份：后台据此显示「返回总控」，并允许进入任一客户单位（代客户操作）',
      }),
    onBehalf: z
      .boolean()
      .meta({ description: '当前是以平台方身份进入的客户单位（不是这个单位的成员，全程审计）' }),
    preview: roleRefSchema
      .nullable()
      .meta({ description: '正在以哪个角色的视角预览（只读）；null 表示没有预览' }),
    stepUpValidUntil: timestampSchema
      .nullable()
      .meta({ description: '二次验证有效期；过期后敏感操作需重新验证' }),
    expiresAt: timestampSchema,
  })
  .meta({ id: 'Session', title: '会话' })

export type Session = z.infer<typeof sessionSchema>

export const loginResultSchema = z
  .discriminatedUnion('status', [
    z.object({ status: z.literal('signed_in'), session: sessionSchema }),
    z.object({
      status: z.literal('two_factor_required'),
      expiresAt: timestampSchema.meta({ description: '在此之前完成动态验证码验证' }),
    }),
  ])
  .meta({ id: 'LoginResult', title: '登录结果' })

export type LoginResult = z.infer<typeof loginResultSchema>

export const memberStatusSchema = z.enum(['active', 'invited', 'disabled'])

export const memberSchema = z
  .object({
    id: idSchema,
    userId: idSchema,
    displayName: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    role: roleRefSchema,
    dataScope: dataScopeSchema,
    status: memberStatusSchema,
    twoFactorEnabled: z.boolean(),
    lastLoginAt: timestampSchema.nullable(),
    createdAt: timestampSchema,
    version: versionSchema,
  })
  .meta({ id: 'Member', title: '成员' })

export type Member = z.infer<typeof memberSchema>

export const roleSchema = z
  .object({
    key: z.string().meta({ description: '内置角色为模板键（如 tenant.admin），自定义角色为 UUID' }),
    name: z.string(),
    description: z.string(),
    level: roleLevelSchema,
    builtIn: z.boolean(),
    permissions: z.array(permissionSchema),
    defaultScope: z.enum(DATA_SCOPE_KINDS),
    memberCount: z.int().nonnegative(),
    version: versionSchema.nullable().meta({ description: '自定义角色的版本号；内置角色为 null' }),
  })
  .meta({ id: 'Role', title: '角色' })

export type Role = z.infer<typeof roleSchema>

export const AUDIT_ACTIONS = [
  'auth.login.succeeded',
  'auth.login.failed',
  'auth.login.locked',
  'auth.logout',
  'auth.tenant.switched',
  'auth.password.reset_requested',
  'auth.password.reset',
  'auth.two_factor.enabled',
  'auth.two_factor.disabled',
  'auth.two_factor.failed',
  'auth.step_up.succeeded',
  'auth.preview.started',
  'auth.preview.stopped',
  'member.invited',
  'member.role_changed',
  'member.disabled',
  'role.created',
  'role.updated',
  'device.slot.created',
  'device.slot.updated',
  'device.slot.retired',
  'device.slot.deleted',
  'device.activation_code.issued',
  'device.activation_code.voided',
  'device.activated',
  'device.revoked',
  'device.retired',
  'device.deleted',
  'device.command.created',
  'device.command.cancelled',
  'space.created',
  'space.updated',
  'project.languages_updated',
  'project.updated',
  'content.text_saved',
  'content.status_changed',
  'content.glossary_saved',
  'content.glossary_deleted',
  'content.lexicon_saved',
  'content.lexicon_deleted',
  'content.import_applied',
  'content.import_undone',
  'voice.provider_configured',
  'voice.provider_selected',
  'voice.audio_selected',
  'voice.audio_locked',
  'voice.job_cancelled',
  'voice.job_retried',
  'media.uploaded',
  'media.replaced',
  'media.deleted',
  'media.updated',
  'media.poi_attached',
  'media.poi_detached',
  'media.poi_updated',
  'knowledge.entry_created',
  'knowledge.entry_updated',
  'knowledge.entry_deleted',
  'knowledge.document_uploaded',
  'knowledge.synced',
  'phrasebook.category_saved',
  'phrasebook.category_deleted',
  'phrasebook.phrase_saved',
  'phrasebook.phrase_deleted',
  'phrasebook.presets_imported',
  'phrasebook.audio_requested',
  'translate.provider_configured',
  'translate.provider_removed',
  'space.moved',
  'space.deleted',
  'space.georef_set',
  'space.basemap_uploaded',
  'space.basemap_activated',
  'poi.created',
  'poi.updated',
  'poi.deleted',
  'poi.restored',
  'space.operation_undone',
  'poi_type.created',
  'poi_type.updated',
  'poi_type.deleted',
  'poi_type.merged',
  'poi_type.reordered',
  'poi.icon.uploaded',
  'poi.icon.removed',
  'route.network_saved',
  'release.version.created',
  'release.rollout.created',
  'release.rollout.rollback',
  'release.rollout.paused',
  'release.rollout.resumed',
  'release.rollout.cancelled',
  'release.rollout.retried',
  'release.group.created',
  'release.group.updated',
  'release.group.deleted',
  'release.customize.saved',
  'release.customize.published',
  'release.customize.discarded',
  'release.notice.created',
  'release.notice.updated',
  'release.notice.deleted',
  'release.schedule.created',
  'release.schedule.updated',
  'release.schedule.cancelled',
  'release.schedule.executed',
  'release.schedule.failed',
  'insight.exported',
  'auth.tenant.entered',
  'platform.customer.created',
  'platform.template.created',
  'platform.device_type.saved',
  'platform.naming.saved',
  'assist.request.raised',
  'assist.request.merged',
  'assist.request.accepted',
  'assist.request.replied',
  'assist.request.resolved',
  'assist.request.false_alarm',
  'assist.request.escalated',
  'assist.settings.saved',
  'brain.dead_letter.redrive',
] as const

export const auditActionSchema = z.enum(AUDIT_ACTIONS).meta({ description: '审计动作' })

export const auditEventSchema = z
  .object({
    id: idSchema,
    occurredAt: timestampSchema,
    action: auditActionSchema,
    actor: z
      .object({ userId: idSchema, displayName: z.string() })
      .nullable()
      .meta({ description: '操作人；登录失败等未识别账号时为 null' }),
    targetType: z.string().nullable(),
    targetId: z.string().nullable(),
    targetLabel: z.string().nullable(),
    before: z.record(z.string(), z.unknown()).nullable(),
    after: z.record(z.string(), z.unknown()).nullable(),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    onBehalf: z.boolean().meta({ description: '是否为代客户操作' }),
  })
  .meta({ id: 'AuditEvent', title: '审计事件' })

export type AuditEvent = z.infer<typeof auditEventSchema>

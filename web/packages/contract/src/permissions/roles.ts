/**
 * 内置角色模板（M0 实施计划 §6.3）。模板写在契约里、不进数据库：全平台一致，升级时随代码走。
 * 客户管理员可以复制模板建自定义角色（存库、按租户隔离），但授予的权限点不能超出自己拥有的。
 */

import { type DataScopeKind, PERMISSIONS, type Permission } from './catalog.js'
import { PROJECT_PERMISSIONS } from './levels.js'

/** 角色所属层级：决定哪类租户可以使用这个模板。 */
export type RoleLevel = 'platform' | 'agent' | 'tenant' | 'field'

/** 租户类型：平台方、代理商、客户。 */
export type TenantKind = 'platform' | 'agent' | 'customer'

export interface RoleTemplate {
  key: string
  name: string
  level: RoleLevel
  description: string
  permissions: readonly Permission[]
  /** 新成员用这个角色时的默认数据范围 */
  defaultScope: DataScopeKind
}

const READ_ALL = PERMISSIONS.filter(
  (p) => p.endsWith('.read') && !p.startsWith('platform.') && p !== 'identity.audit.read',
)
const READ_CONTENT: Permission[] = [
  'project.project.read',
  'space.space.read',
  'space.poi.read',
  'space.route.read',
  'device.unit.read',
  'device.slot.read',
  'content.asset.read',
  'project.language.read',
  'content.translation.read',
  'content.voice.read',
  'content.knowledge.read',
  'media.asset.read',
  'release.notice.read',
]
const TENANT_ALL = PERMISSIONS.filter((p) => !p.startsWith('platform.') && !p.startsWith('agent.'))

function template(t: RoleTemplate): RoleTemplate {
  return { ...t, permissions: [...new Set(t.permissions)].sort() }
}

export const ROLE_TEMPLATES = [
  template({
    key: 'platform.superadmin',
    name: '平台超级管理员',
    level: 'platform',
    description: '全局管理，拥有全部权限点',
    permissions: PERMISSIONS,
    defaultScope: 'all',
  }),
  template({
    key: 'platform.operator',
    name: '平台运营',
    level: 'platform',
    description: '开通与管理客户、套餐，查看各客户概况',
    permissions: [
      'platform.tenant.read',
      'platform.tenant.manage',
      'identity.member.read',
      'identity.role.read',
      'identity.audit.read',
      ...READ_CONTENT,
    ],
    defaultScope: 'all',
  }),
  template({
    key: 'platform.support',
    name: '平台技术支持',
    level: 'platform',
    description: '排查设备与内容问题；代客户操作需客户授权且全程审计',
    permissions: [
      'platform.tenant.read',
      ...READ_ALL,
      'identity.audit.read',
      'device.unit.reboot',
      'device.unit.screenshot',
      'device.command.create',
    ],
    defaultScope: 'all',
  }),
  template({
    key: 'platform.finance',
    name: '平台财务',
    level: 'platform',
    description: '账单、用量与套餐到期',
    permissions: ['platform.tenant.read', 'platform.billing.read', 'identity.audit.read'],
    defaultScope: 'all',
  }),
  template({
    key: 'agent.admin',
    name: '代理商管理员',
    level: 'agent',
    description: '在平台给的配额内自建客户与项目',
    permissions: [
      'agent.customer.manage',
      ...READ_ALL,
      'project.project.create',
      'project.project.update',
      'identity.member.invite',
      'identity.member.update',
      'identity.audit.read',
    ],
    defaultScope: 'all',
  }),
  template({
    key: 'tenant.admin',
    name: '客户管理员',
    level: 'tenant',
    description: '管理本单位成员与角色，不能超出套餐',
    permissions: TENANT_ALL,
    defaultScope: 'all',
  }),
  template({
    key: 'project.admin',
    name: '项目管理员',
    level: 'tenant',
    description: '管理被分配项目里的空间、点位、内容、设备与发布；看不到系统设置和别人的项目',
    permissions: PROJECT_PERMISSIONS,
    defaultScope: 'projects',
  }),
  template({
    key: 'tenant.editor',
    name: '内容编辑',
    level: 'tenant',
    description: '改内容、提交发布，不能直接发布',
    permissions: [
      ...READ_CONTENT,
      'project.project.update',
      'space.space.manage',
      'space.poi.create',
      'space.route.manage',
      'content.asset.upload',
      'content.translation.edit',
      'content.translation.import',
      'content.translation.machine',
      'content.glossary.manage',
      'content.voice.generate',
      'content.voice.lexicon',
      'content.knowledge.manage',
      'ai.livetranslate.use',
      'media.asset.upload',
      'media.asset.manage',
      'release.version.read',
      'release.version.submit',
      'release.customize.edit',
      'release.rollout.read',
      'release.notice.manage',
    ],
    defaultScope: 'projects',
  }),
  template({
    key: 'tenant.publisher',
    name: '审核发布',
    level: 'tenant',
    description: '审批并发布',
    permissions: [
      ...READ_CONTENT,
      'content.translation.review',
      'release.version.read',
      'release.version.submit',
      'release.version.publish',
      'release.rollout.read',
      'release.rollout.manage',
      'release.rollout.rollback',
      'release.customize.edit',
      'release.notice.manage',
      'insight.stats.read',
    ],
    defaultScope: 'projects',
  }),
  template({
    key: 'tenant.viewer',
    name: '只读查看',
    level: 'tenant',
    description: '看看板、报表、设备状态',
    permissions: [...READ_CONTENT, 'ops.alert.read', 'insight.stats.read'],
    defaultScope: 'all',
  }),
  template({
    key: 'field.installer',
    name: '安装工',
    level: 'field',
    description: '只能激活设备、配网、上传安装照片',
    permissions: [
      'project.project.read',
      'space.space.read',
      'device.unit.read',
      'device.unit.activate',
      'device.slot.read',
      'content.asset.upload',
    ],
    defaultScope: 'projects',
  }),
  template({
    key: 'field.maintainer',
    name: '维保',
    level: 'field',
    description: '告警、工单、远程截屏与重启',
    permissions: [
      ...READ_CONTENT,
      'ops.alert.read',
      'ops.ticket.manage',
      'device.unit.reboot',
      'device.unit.screenshot',
      'device.command.read',
      'device.command.create',
      'release.rollout.read',
      'ai.livetranslate.use',
      'assist.request.handle',
    ],
    defaultScope: 'projects',
  }),
] as const satisfies readonly RoleTemplate[]

export type BuiltInRoleKey = (typeof ROLE_TEMPLATES)[number]['key']

export const ROLE_TEMPLATE_BY_KEY: ReadonlyMap<string, RoleTemplate> = new Map(
  ROLE_TEMPLATES.map((t) => [t.key, t]),
)

/** 某类租户可以使用的模板层级：平台方用平台角色，代理商用代理商与实施角色，客户用客户与实施角色。 */
export const LEVELS_BY_TENANT_KIND: Record<TenantKind, readonly RoleLevel[]> = {
  platform: ['platform'],
  agent: ['agent', 'field'],
  customer: ['tenant', 'field'],
}

export function templatesForTenant(kind: TenantKind): RoleTemplate[] {
  const levels = LEVELS_BY_TENANT_KIND[kind]
  return ROLE_TEMPLATES.filter((t) => levels.includes(t.level))
}

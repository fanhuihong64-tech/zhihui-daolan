/**
 * 权限点分层：系统级（system）与项目级（project）。
 *
 * 系统级 = 跨项目的事：客户与租户、成员与角色、授权许可与套餐、系统设置、平台运营、审计。
 * 项目级 = 某个项目里的事：空间与底图、点位与路线、多语言内容、媒体、语音、设备、发布、统计、运维。
 *
 * 分层的用途（二期 2B）：
 * - 判断账号能不能进「系统」层：生效权限里至少有一个系统级权限点（见 hasSystemAccess）。
 * - 内置角色「项目管理员」只拿项目级权限点，看不到也调不到系统级接口。
 * - 后台界面据此决定落地层；api 据此在系统级路由上再核一次访问权。
 *
 * 这张表是单一源：`satisfies Record<Permission, PermissionLevel>` 保证每个权限点都归了层，
 * 新增权限点忘了归层会编译失败；多写了未登记的权限点同样编译失败。
 */

import { PERMISSIONS, type Permission } from './catalog.js'

export type PermissionLevel = 'system' | 'project'

export const permissionLevels = {
  // ── 系统级：组织、成员、角色、会话、审计 ──
  'identity.organization.read': 'system',
  'identity.organization.update': 'system',
  'identity.member.read': 'system',
  'identity.member.invite': 'system',
  'identity.member.update': 'system',
  'identity.member.remove': 'system',
  'identity.role.read': 'system',
  'identity.role.manage': 'system',
  'identity.session.revoke': 'system',
  'identity.audit.read': 'system',
  'identity.role.preview': 'system',
  // ── 系统级：平台方、代理商 ──
  'platform.tenant.read': 'system',
  'platform.tenant.manage': 'system',
  'platform.billing.read': 'system',
  'agent.customer.manage': 'system',
  // ── 系统级：项目生命周期（跨项目，不属于某个项目里的事） ──
  'project.project.create': 'system',
  'project.project.archive': 'system',
  'project.project.delete': 'system',
  // ── 系统级：系统设置（语音提供方与密钥） ──
  'content.voice.provider': 'system',

  // ── 项目级：项目本身 ──
  'project.project.read': 'project',
  'project.project.update': 'project',
  'project.language.read': 'project',
  'project.language.update': 'project',
  // ── 项目级：空间、点位、路线 ──
  'space.space.read': 'project',
  'space.space.manage': 'project',
  'space.poi.read': 'project',
  'space.route.read': 'project',
  'space.poi.create': 'project',
  'space.poi.delete': 'project',
  'space.route.manage': 'project',
  // ── 项目级：设备 ──
  'device.unit.read': 'project',
  'device.unit.activate': 'project',
  'device.unit.reboot': 'project',
  'device.unit.screenshot': 'project',
  'device.unit.revoke': 'project',
  'device.unit.retire': 'project',
  'device.unit.delete': 'project',
  'device.slot.read': 'project',
  'device.slot.manage': 'project',
  'device.command.read': 'project',
  'device.command.create': 'project',
  // ── 项目级：内容 ──
  'content.asset.read': 'project',
  'content.asset.upload': 'project',
  'content.translation.read': 'project',
  'content.translation.edit': 'project',
  'content.translation.import': 'project',
  'content.translation.review': 'project',
  'content.translation.machine': 'project',
  'content.glossary.manage': 'project',
  'content.voice.read': 'project',
  'content.voice.generate': 'project',
  'content.voice.lexicon': 'project',
  'content.knowledge.read': 'project',
  'content.knowledge.manage': 'project',
  // ── 项目级：媒体库 ──
  'media.asset.read': 'project',
  'media.asset.upload': 'project',
  'media.asset.manage': 'project',
  // ── 项目级：发布 ──
  'release.version.read': 'project',
  'release.version.submit': 'project',
  'release.version.publish': 'project',
  'release.rollout.read': 'project',
  'release.rollout.manage': 'project',
  'release.rollout.rollback': 'project',
  'release.customize.edit': 'project',
  'release.notice.read': 'project',
  'release.notice.manage': 'project',
  // ── 项目级：统计、实时翻译、求助、运维 ──
  'insight.stats.read': 'project',
  'insight.stats.export': 'project',
  'ai.livetranslate.use': 'project',
  'ai.livetranslate.configure': 'project',
  'assist.request.handle': 'project',
  'assist.settings.manage': 'project',
  'ops.alert.read': 'project',
  'ops.ticket.manage': 'project',
} as const satisfies Record<Permission, PermissionLevel>

export function permissionLevelOf(permission: Permission): PermissionLevel {
  return permissionLevels[permission]
}

export function isSystemPermission(permission: Permission): boolean {
  return permissionLevelOf(permission) === 'system'
}

export function isProjectPermission(permission: Permission): boolean {
  return permissionLevelOf(permission) === 'project'
}

/** 全部系统级权限点。 */
export const SYSTEM_PERMISSIONS: readonly Permission[] = PERMISSIONS.filter(isSystemPermission)

/** 全部项目级权限点。 */
export const PROJECT_PERMISSIONS: readonly Permission[] = PERMISSIONS.filter(isProjectPermission)

/**
 * 账号能不能进「系统」层：生效权限里至少有一个系统级权限点。
 * 只有项目级权限的账号（如项目管理员）返回 false，登录后直接落到项目。
 */
export function hasSystemAccess(permissions: Iterable<Permission>): boolean {
  for (const permission of permissions) if (isSystemPermission(permission)) return true
  return false
}

/** 从一组权限点里挑出系统级的（授权校验与界面展示用）。 */
export function filterSystemPermissions(permissions: Iterable<Permission>): Permission[] {
  return [...permissions].filter(isSystemPermission)
}

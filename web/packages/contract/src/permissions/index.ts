/**
 * 权限点（M0 实施计划 §6.2）：格式 `模块.对象.操作`，全平台在此统一登记。
 * 每个接口在 meta.permission 声明所需权限点；新功能必须先登记权限点，
 * 契约测试会检查每个非公开接口都声明了已登记的权限点。
 */

export const PERMISSION_PATTERN = /^[a-z][a-z0-9]*\.[a-z][a-z0-9]*\.[a-z][a-z0-9]*$/

export const permissionCatalog = {
  // identity：组织、成员、角色、会话、审计
  'identity.organization.read': '查看组织信息',
  'identity.organization.update': '修改组织信息',
  'identity.member.read': '查看成员',
  'identity.member.invite': '邀请成员',
  'identity.member.update': '修改成员信息与角色',
  'identity.member.remove': '移除成员',
  'identity.role.read': '查看角色',
  'identity.role.manage': '创建、修改、删除角色',
  'identity.session.revoke': '强制下线会话',
  'identity.audit.read': '查看审计日志',
  // project：项目
  'project.project.read': '查看项目',
  'project.project.create': '创建项目',
  'project.project.update': '修改项目',
  'project.project.archive': '归档项目',
  'project.project.delete': '删除项目',
} as const satisfies Record<string, string>

export type Permission = keyof typeof permissionCatalog

export const PERMISSIONS = Object.keys(permissionCatalog) as Permission[]

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && Object.hasOwn(permissionCatalog, value)
}

/** 权限点所属模块（第一段），用于菜单分组与套餐功能包判断。 */
export function permissionModule(permission: Permission): string {
  return permission.slice(0, permission.indexOf('.'))
}

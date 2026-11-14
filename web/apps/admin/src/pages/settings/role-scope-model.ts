import type { Role } from '@zhijing/contract'

/**
 * 角色决定数据范围：客户单位的「项目管理员」默认就是「指定项目」。
 * 选了这类角色必须勾项目——一个都没勾时主按钮呈禁用形状（不弹说明）。
 */
export function needsProjectScope(role: Role | undefined): boolean {
  return role?.defaultScope === 'projects'
}

export function scopeReady(role: Role | undefined, projectIds: readonly string[]): boolean {
  return !needsProjectScope(role) || projectIds.length > 0
}

import type { Project } from '@zhijing/contract'
import { err, type Result } from '@zhijing/core'
import { projectCodeFromName, randomSlugTail, suffixedCode } from '../platform/codes.js'
import { shortNameFromName } from '../platform/service.pg.js'
import type { ProjectRepository } from './repository.js'

/**
 * 单位里新建项目（后台「新建项目」向导第 1 步）。
 *
 * - code 不给：自动生成候选编号，同一单位未删除项目内唯一；撞了换一个重试，有上限。
 * - code 显式填：撞了直接报 PROJECT_CODE_TAKEN（路由转成 NAME_TAKEN(field: code)），不替用户改字。
 * - shortName 不给：取名称去掉空白后的前 12 字（设备自动命名用，与平台建项目同一函数）。
 * - createdBy 写新建者：数据范围「仅自己创建的」与新建者进入项目都靠它。
 * - 平台方租户不建项目：客户的项目由平台在客户页建，仓储在同一个事务里拒绝。
 *
 * 预置点位类型、project.project.created 事件与 project.created 审计由仓储在同一个事务里写
 *（与平台建项目一致）。
 */

const MAX_CODE_ATTEMPTS = 8

/**
 * 生成候选编号（唯一的调用点）：与平台在客户页建项目共用 `platform/codes.ts`。
 * 先用名称的可读编号（拼音首字母大写+数字），撞了依次加 -2、-3…；
 * 最后两次退回 `P-` + 6 位随机，保证有上限地总能取到。
 */
function nextCandidate(name: string, attempt: number): string {
  if (attempt < MAX_CODE_ATTEMPTS - 2)
    return suffixedCode(projectCodeFromName(name), attempt + 1, 32)
  return `P-${randomSlugTail().toUpperCase()}`
}

export interface NewProjectInput {
  tenantId: string
  /** 新建者：写 createdBy，也是将来「仅自己创建的」数据范围的依据 */
  userId: string
  name: string
  shortName?: string | undefined
  code?: string | undefined
  traceId?: string | undefined
  ip?: string | undefined
  userAgent?: string | undefined
}

/**
 * 建项目。显式短码撞了返回 PROJECT_CODE_TAKEN；自动生成的短码撞了换一个重试，
 * 连续 MAX_CODE_ATTEMPTS 次都撞（几乎不可能）才返回同一个错误。平台方租户直接拒绝。
 */
export async function createTenantProject(
  repository: ProjectRepository,
  input: NewProjectInput,
): Promise<Result<Project, 'PROJECT_CODE_TAKEN' | 'PLATFORM_TENANT'>> {
  const shortName = input.shortName ?? shortNameFromName(input.name)
  const explicitCode = input.code
  const attempts = explicitCode === undefined ? MAX_CODE_ATTEMPTS : 1
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const result = await repository.create({
      tenantId: input.tenantId,
      name: input.name,
      code: explicitCode ?? nextCandidate(input.name, attempt),
      shortName,
      createdBy: input.userId,
      ...(input.traceId ? { traceId: input.traceId } : {}),
      ...(input.ip ? { ip: input.ip } : {}),
      ...(input.userAgent ? { userAgent: input.userAgent } : {}),
    })
    if (result.ok) return result
    // 平台方租户不是撞号，不重试
    if (result.error === 'PLATFORM_TENANT') return result
    // 显式填的短码撞了就说清楚，不替用户换字；自动生成的换一个再试
    if (explicitCode !== undefined) return result
  }
  return err('PROJECT_CODE_TAKEN' as const)
}

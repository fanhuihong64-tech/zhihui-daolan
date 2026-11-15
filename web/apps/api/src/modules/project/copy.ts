import type { Project } from '@zhijing/contract'
import type { ProjectScope } from '../../context.js'

/** 调用者：数据范围与审计字段都由会话给出，不信任入参。 */
export interface ProjectCopyActor {
  tenantId: string
  userId: string
  scope?: ProjectScope | undefined
  ip?: string | undefined
  userAgent?: string | undefined
  traceId?: string | undefined
}

export interface CopyProjectInput {
  /** 源项目 */
  sourceProjectId: string
  /** 新项目名（必填） */
  name: string
}

export interface CopiedCounts {
  spaces: number
  pois: number
  routes: number
  routeNetworks: number
  poiTypes: number
  media: number
  texts: number
}

export interface CopyProjectResult {
  project: Project
  counts: CopiedCounts
}

/**
 * 项目复制：把结构与内容搬到同一租户的新项目里，设备、成员、审计、发布记录一律不搬。
 * 实现必须在同一事务里建项目与全部内容，任何一步失败整体回滚，不留半个项目。
 */
export interface ProjectCopyService {
  copy(actor: ProjectCopyActor, input: CopyProjectInput): Promise<CopyProjectResult>
}

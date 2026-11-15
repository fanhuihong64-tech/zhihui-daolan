import { contractError } from '../../auth/errors.js'
import { projectScopeOf } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { DeviceRepository } from '../device/repository.js'
import type { SpaceRepository } from '../space/repository.js'
import type { ProjectCopyService } from './copy.js'
import { createTenantProject } from './create.pg.js'
import type { ProjectRepository } from './repository.js'

/** 项目详情的统计来自 space 与 device 模块各自的仓储接口，project 模块不直接查它们的表。 */
export interface ProjectStatsSources {
  spaces: Pick<SpaceRepository, 'countsForProject'>
  devices: Pick<DeviceRepository, 'countsForProject'>
}

export function createProjectRouter(
  repository: ProjectRepository,
  stats: ProjectStatsSources,
  copy?: ProjectCopyService | undefined,
) {
  return {
    create: guarded.project.create.handler(async ({ input, context, errors }) => {
      const principal = context.principal
      // guarded 已保证 principal 存在；租户与创建人一律取会话，不信任入参
      const result = await createTenantProject(repository, {
        tenantId: principal?.tenantId ?? '',
        userId: principal?.userId ?? '',
        name: input.name,
        ...(input.shortName ? { shortName: input.shortName } : {}),
        ...(input.code ? { code: input.code } : {}),
        traceId: context.traceId,
        ...(context.ip ? { ip: context.ip } : {}),
        ...(context.userAgent ? { userAgent: context.userAgent } : {}),
      })
      // 平台方租户没有项目：客户的项目在客户页「新建项目」建
      if (!result.ok && result.error === 'PLATFORM_TENANT')
        throw errors.PERMISSION_DENIED({ data: { permission: 'project.project.create' } })
      if (!result.ok) throw errors.NAME_TAKEN({ data: { field: 'code' } })
      return result.value
    }),
    list: guarded.project.list.handler(async ({ input, context, errors }) => {
      // guarded 已保证 principal 存在；租户隔离以调用者身份为准，不信任入参
      const tenantId = context.principal?.tenantId ?? ''
      const result = await repository.list({
        tenantId,
        scope: projectScopeOf(context.principal),
        ...input,
      })
      if (!result.ok) throw errors.INVALID_CURSOR()
      return result.value
    }),
    get: guarded.project.get.handler(async ({ input, context, errors }) => {
      const tenantId = context.principal?.tenantId ?? ''
      const project = await repository.get(tenantId, input.id, projectScopeOf(context.principal))
      if (!project) throw errors.PROJECT_NOT_FOUND({ data: { projectId: input.id } })
      const [space, device] = await Promise.all([
        stats.spaces.countsForProject(tenantId, project.id),
        stats.devices.countsForProject(tenantId, project.id),
      ])
      return {
        ...project,
        stats: { ...space, devices: device.devices, devicesOnline: device.online },
      }
    }),
    copy: guarded.project.copy.handler(async ({ input, context }) => {
      if (!copy) throw contractError('SERVICE_UNAVAILABLE')
      const principal = context.principal
      if (!principal) throw contractError('UNAUTHENTICATED')
      const result = await copy.copy(
        {
          tenantId: principal.tenantId,
          userId: principal.userId,
          scope: projectScopeOf(principal),
          ip: context.ip,
          userAgent: context.userAgent,
          traceId: context.traceId,
        },
        { sourceProjectId: input.id, name: input.name },
      )
      return result.project
    }),
  }
}

import { projectScopeOf } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { ProjectRepository } from '../project/repository.js'
import type { SpaceRepository } from './repository.js'

/** space / poi / route 三组接口。租户以调用者身份为准，不信任入参。 */
export function createSpaceRouters(repository: SpaceRepository, projects: ProjectRepository) {
  const tenantOf = (context: { principal: { tenantId: string } | null }) =>
    context.principal?.tenantId ?? ''

  return {
    space: {
      list: guarded.space.list.handler(async ({ input, context, errors }) => {
        const tenantId = tenantOf(context)
        if (!(await projects.get(tenantId, input.projectId, projectScopeOf(context.principal)))) {
          throw errors.PROJECT_NOT_FOUND({ data: { projectId: input.projectId } })
        }
        return { items: await repository.listSpaces(tenantId, input.projectId) }
      }),
      get: guarded.space.get.handler(async ({ input, context, errors }) => {
        const space = await repository.getSpace(tenantOf(context), input.id)
        if (!space) throw errors.SPACE_NOT_FOUND({ data: { spaceId: input.id } })
        return space
      }),
    },
    poi: {
      list: guarded.poi.list.handler(async ({ input, context, errors }) => {
        const tenantId = tenantOf(context)
        if (!(await projects.get(tenantId, input.projectId, projectScopeOf(context.principal)))) {
          throw errors.PROJECT_NOT_FOUND({ data: { projectId: input.projectId } })
        }
        const result = await repository.listPois({ tenantId, ...input })
        if (!result.ok) throw errors.INVALID_CURSOR()
        return result.value
      }),
      types: guarded.poi.types.handler(async ({ input, context, errors }) => {
        const tenantId = tenantOf(context)
        if (!(await projects.get(tenantId, input.projectId, projectScopeOf(context.principal)))) {
          throw errors.PROJECT_NOT_FOUND({ data: { projectId: input.projectId } })
        }
        return { items: await repository.listPoiTypes(tenantId, input.projectId) }
      }),
    },
    route: {
      list: guarded.route.list.handler(async ({ input, context, errors }) => {
        const tenantId = tenantOf(context)
        if (!(await repository.getSpace(tenantId, input.spaceId))) {
          throw errors.SPACE_NOT_FOUND({ data: { spaceId: input.spaceId } })
        }
        const result = await repository.listRoutes({ tenantId, ...input })
        if (!result.ok) throw errors.INVALID_CURSOR()
        return result.value
      }),
    },
  }
}

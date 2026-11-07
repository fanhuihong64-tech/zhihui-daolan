import { guarded } from '../../orpc/implementer.js'
import type { ProjectRepository } from './repository.js'

export function createProjectRouter(repository: ProjectRepository) {
  return {
    list: guarded.project.list.handler(async ({ input, context, errors }) => {
      // guarded 已保证 principal 存在；租户隔离以调用者身份为准，不信任入参
      const tenantId = context.principal?.tenantId ?? ''
      const result = await repository.list({ tenantId, ...input })
      if (!result.ok) throw errors.INVALID_CURSOR()
      return result.value
    }),
  }
}

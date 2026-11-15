import { contractError } from '../../auth/errors.js'
import { projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { HealthActor, HealthService } from './service.pg.js'

function actorOf(context: RequestContext): HealthActor {
  return { tenantId: context.principal?.tenantId ?? '', scope: projectScopeOf(context.principal) }
}

/** 项目健康检查（只读）：概览六项 + 单项翻页。权限与数据范围都在契约与服务层。 */
export function createHealthRouter(service: HealthService | undefined) {
  const need = () => {
    if (!service) throw contractError('SERVICE_UNAVAILABLE')
    return service
  }
  return {
    overview: guarded.health.overview.handler(({ input, context }) =>
      need().overview(actorOf(context), input.projectId),
    ),
    check: guarded.health.check.handler(({ input, context }) =>
      need().check(actorOf(context), input),
    ),
  }
}

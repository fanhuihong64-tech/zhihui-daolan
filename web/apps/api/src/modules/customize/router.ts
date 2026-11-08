import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { CustomizeActor, CustomizeService } from './service.pg.js'

function actorOf(context: RequestContext): CustomizeActor {
  const principal = context.principal as Principal
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    scope: projectScopeOf(principal),
    ip: context.ip,
    userAgent: context.userAgent,
    traceId: context.traceId,
  }
}

function need(service: CustomizeService | undefined): CustomizeService {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

/** 终端定制（M3）。业务规则在 CustomizeService 与契约 customize/，这里只做调用者身份转换。 */
export function createCustomizeRouter(service: CustomizeService | undefined) {
  return {
    overview: guarded.customize.overview.handler(({ input, context }) =>
      need(service).overview(actorOf(context), input.projectId),
    ),
    save: guarded.customize.save.handler(({ input, context }) =>
      need(service).save(actorOf(context), input),
    ),
    discard: guarded.customize.discard.handler(({ input, context }) =>
      need(service).discard(actorOf(context), input.id),
    ),
    publish: guarded.customize.publish.handler(({ input, context }) =>
      need(service).publish(actorOf(context), input),
    ),
    versions: guarded.customize.versions.handler(({ input, context }) =>
      need(service).versions(actorOf(context), input.id),
    ),
  }
}

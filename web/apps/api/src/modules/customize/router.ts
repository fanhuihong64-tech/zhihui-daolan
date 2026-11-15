import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { BrandService } from './brand.pg.js'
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
    applyToSlots: guarded.customize.applyToSlots.handler(({ input, context }) =>
      need(service).applyToSlots(actorOf(context), {
        ...input,
        canPublish: !!context.principal?.permissions.has('release.version.publish'),
      }),
    ),
    versions: guarded.customize.versions.handler(({ input, context }) =>
      need(service).versions(actorOf(context), input.id),
    ),
  }
}

/** 项目品牌（0018） */
export function createBrandRouter(service: BrandService | undefined) {
  const brand = () => {
    if (!service) throw contractError('SERVICE_UNAVAILABLE')
    return service
  }
  return {
    get: guarded.brand.get.handler(({ input, context }) =>
      brand().get(actorOf(context), input.projectId),
    ),
    save: guarded.brand.save.handler(({ input, context }) => brand().save(actorOf(context), input)),
    setLogo: guarded.brand.setLogo.handler(({ input, context }) =>
      brand().setLogo(actorOf(context), input),
    ),
  }
}

import { contractError } from '../auth/errors.js'
import type { Principal, RequestContext } from '../context.js'
import { guarded } from '../orpc/implementer.js'
import type { BrainService } from './service.pg.js'

function need(service: BrainService | undefined): BrainService {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

function actorOf(context: RequestContext) {
  const principal = context.principal as Principal
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    ip: context.ip,
    userAgent: context.userAgent,
    traceId: context.traceId,
  }
}

/** 知径智慧导览大脑（B3-4）：运行状态、立即巡检、死信重新入队、租户概览提醒 */
export function createBrainRouter(service: BrainService | undefined) {
  return {
    brain: {
      overview: guarded.brain.overview.handler(({ context }) =>
        need(service).snapshot(actorOf(context)),
      ),
      patrol: guarded.brain.patrol.handler(({ context }) =>
        need(service).patrolAndSnapshot(actorOf(context)),
      ),
      redrive: guarded.brain.redrive.handler(({ input, context }) =>
        need(service).redrive(actorOf(context), input),
      ),
      tenantHealth: guarded.brain.tenantHealth.handler(({ context }) =>
        need(service).tenantHealth(actorOf(context)),
      ),
    },
  }
}

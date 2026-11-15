import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { InsightActor, InsightService } from './service.pg.js'

function actorOf(context: RequestContext): InsightActor {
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

function need(service: InsightService | undefined): InsightService {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

/** 数据统计（迁移 0023）：只读汇总，导出记审计。业务规则都在 InsightService。 */
export function createInsightRouter(service: InsightService | undefined) {
  return {
    overview: guarded.insight.overview.handler(({ input, context }) =>
      need(service).overview(actorOf(context), input),
    ),
    trend: guarded.insight.trend.handler(({ input, context }) =>
      need(service).trend(actorOf(context), input),
    ),
    topPois: guarded.insight.topPois.handler(({ input, context }) =>
      need(service).topPois(actorOf(context), input),
    ),
    slots: guarded.insight.slots.handler(({ input, context }) =>
      need(service).slots(actorOf(context), input),
    ),
    exportCsv: guarded.insight.exportCsv.handler(({ input, context }) =>
      need(service).exportCsv(actorOf(context), input),
    ),
  }
}

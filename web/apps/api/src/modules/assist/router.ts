import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { AssistActor, AssistService } from './service.pg.js'

function actorOf(context: RequestContext): AssistActor {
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

function need(service: AssistService | undefined): AssistService {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

/** 现场求助。业务都在 AssistService，这里只做调用者身份转换。 */
export function createAssistRouter(service: AssistService | undefined) {
  return {
    list: guarded.assist.list.handler(({ input, context }) =>
      need(service).list(actorOf(context), input),
    ),
    active: guarded.assist.active.handler(({ context }) => need(service).active(actorOf(context))),
    get: guarded.assist.get.handler(({ input, context }) =>
      need(service).get(actorOf(context), input.id),
    ),
    stats: guarded.assist.stats.handler(({ input, context }) =>
      need(service).stats(actorOf(context), input),
    ),
    accept: guarded.assist.accept.handler(({ input, context }) =>
      need(service).accept(actorOf(context), input.id, input.handling),
    ),
    reply: guarded.assist.reply.handler(({ input, context }) =>
      need(service).reply(actorOf(context), input.id, input.text),
    ),
    resolve: guarded.assist.resolve.handler(({ input, context }) =>
      need(service).resolve(actorOf(context), input.id, input.note),
    ),
    markFalseAlarm: guarded.assist.markFalseAlarm.handler(({ input, context }) =>
      need(service).markFalseAlarm(actorOf(context), input.id, input.note),
    ),
    signal: guarded.assist.signal.handler(({ input, context }) => {
      const { id, ...signal } = input
      return need(service).signal(actorOf(context), id, signal)
    }),
    iceServers: guarded.assist.iceServers.handler(({ context }) =>
      need(service).iceServers(actorOf(context)),
    ),
    settings: guarded.assist.settings.handler(({ input, context }) =>
      need(service).settings(actorOf(context), input.projectId),
    ),
    saveSettings: guarded.assist.saveSettings.handler(({ input, context }) =>
      need(service).saveSettings(actorOf(context), input),
    ),
  }
}

import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { ContentActor } from '../content/texts.pg.js'
import type { SpeechTranslateService } from './service.pg.js'

function actorOf(context: RequestContext): ContentActor {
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

function need(service: SpeechTranslateService | undefined): SpeechTranslateService {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

/** 语音翻译提供方与一轮翻译（实时语音翻译第一期第 2 步）。业务都在 SpeechTranslateService。 */
export function createSpeechTranslateRouter(service: SpeechTranslateService | undefined) {
  return {
    status: guarded.speechTranslate.status.handler(({ context }) =>
      need(service).status(actorOf(context)),
    ),
    configure: guarded.speechTranslate.configure.handler(({ input, context }) =>
      need(service).configure(actorOf(context), input),
    ),
    remove: guarded.speechTranslate.remove.handler(({ context }) =>
      need(service).remove(actorOf(context)),
    ),
    turn: guarded.speechTranslate.turn.handler(({ input, context }) =>
      need(service).turn(actorOf(context), input),
    ),
  }
}

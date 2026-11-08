import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { ContentActor } from '../content/texts.pg.js'
import type { PhrasebookService } from './service.pg.js'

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

function need(service: PhrasebookService | undefined): PhrasebookService {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

/** 常用短语库（实时语音翻译第一期）。业务都在 PhrasebookService，这里只做调用者身份转换。 */
export function createPhrasebookRouter(service: PhrasebookService | undefined) {
  return {
    get: guarded.phrasebook.get.handler(({ input, context }) =>
      need(service).get(actorOf(context), input.projectId),
    ),
    importPresets: guarded.phrasebook.importPresets.handler(({ input, context }) =>
      need(service).importPresets(actorOf(context), input.projectId),
    ),
    saveCategory: guarded.phrasebook.saveCategory.handler(({ input, context }) =>
      need(service).saveCategory(actorOf(context), input),
    ),
    removeCategory: guarded.phrasebook.removeCategory.handler(({ input, context }) =>
      need(service).removeCategory(actorOf(context), input.id),
    ),
    savePhrase: guarded.phrasebook.savePhrase.handler(({ input, context }) =>
      need(service).savePhrase(actorOf(context), input),
    ),
    removePhrase: guarded.phrasebook.removePhrase.handler(({ input, context }) =>
      need(service).removePhrase(actorOf(context), input.id),
    ),
    generateAudio: guarded.phrasebook.generateAudio.handler(({ input, context }) =>
      need(service).generateAudio(actorOf(context), input),
    ),
  }
}

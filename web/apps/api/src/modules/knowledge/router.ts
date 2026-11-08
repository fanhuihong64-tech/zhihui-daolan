import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { KnowledgeActor, KnowledgeService } from './service.pg.js'

function actorOf(context: RequestContext): KnowledgeActor {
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

function need(service: KnowledgeService | undefined): KnowledgeService {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

/** 知识库与导览问答（M2 I5）。业务都在 KnowledgeService，这里只做调用者身份转换。 */
export function createKnowledgeRouter(service: KnowledgeService | undefined) {
  return {
    list: guarded.knowledge.list.handler(({ input, context }) =>
      need(service).list(actorOf(context), input),
    ),
    get: guarded.knowledge.get.handler(({ input, context }) =>
      need(service).get(actorOf(context), input.id),
    ),
    createFaq: guarded.knowledge.createFaq.handler(({ input, context }) =>
      need(service).createFaq(actorOf(context), input),
    ),
    update: guarded.knowledge.update.handler(({ input, context }) =>
      need(service).update(actorOf(context), input),
    ),
    delete: guarded.knowledge.delete.handler(({ input, context }) =>
      need(service).remove(actorOf(context), input.id),
    ),
    previewDocument: guarded.knowledge.previewDocument.handler(({ input, context }) =>
      need(service).previewDocument(actorOf(context), input),
    ),
    uploadDocument: guarded.knowledge.uploadDocument.handler(({ input, context }) =>
      need(service).uploadDocument(actorOf(context), input),
    ),
    syncStatus: guarded.knowledge.syncStatus.handler(({ input, context }) =>
      need(service).syncStatus(actorOf(context), input.projectId),
    ),
    sync: guarded.knowledge.sync.handler(({ input, context }) =>
      need(service).sync(actorOf(context), input.projectId),
    ),
    search: guarded.knowledge.search.handler(({ input, context }) =>
      need(service).search(actorOf(context), input),
    ),
    ask: guarded.knowledge.ask.handler(({ input, context }) =>
      need(service).ask(actorOf(context), input),
    ),
  }
}

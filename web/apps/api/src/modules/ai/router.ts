import { contractError } from '../../auth/errors.js'
import type { Principal } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { AiStatusService } from './service.pg.js'

/** AI 底层框架（目前只读状态）。框架默认关闭，状态接口不触发任何模型调用。 */
export function createAiRouter(service: AiStatusService | undefined) {
  return {
    status: guarded.ai.status.handler(({ context }) => {
      if (!service) throw contractError('SERVICE_UNAVAILABLE')
      const principal = context.principal as Principal
      return service.status({ tenantId: principal.tenantId, features: principal.features })
    }),
  }
}

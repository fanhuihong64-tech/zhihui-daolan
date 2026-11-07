import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  idSchema,
} from '../conventions/index.js'
import { auditActionSchema, auditEventSchema } from '../entities/identity.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

export const auditListOutputSchema = cursorPageSchema(auditEventSchema).meta({
  id: 'AuditEventPage',
  title: '审计日志（一页）',
})

export const audit = {
  list: base
    .meta({ permission: 'identity.audit.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/audit-events`,
      summary: '审计日志',
      description: '当前租户的审计事件，从新到旧，游标分页。审计表只追加，不可修改或删除。',
      tags: ['audit'],
    })
    .errors(errorsFor('INVALID_CURSOR'))
    .input(
      cursorPageInputSchema.extend({
        action: auditActionSchema.optional(),
        actorUserId: idSchema.optional(),
      }),
    )
    .output(auditListOutputSchema),
}

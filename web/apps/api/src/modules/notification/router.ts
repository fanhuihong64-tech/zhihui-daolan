import { contractError } from '../../auth/errors.js'
import type { RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { NotificationRepository, Recipient } from './repository.js'

function recipientOf(context: RequestContext): Recipient {
  const p = context.principal
  if (!p) throw contractError('UNAUTHENTICATED')
  return { tenantId: p.tenantId, userId: p.userId }
}

/** notification.*：只读写发给自己的通知 */
export function createNotificationRouter(repo: NotificationRepository) {
  return {
    list: guarded.notification.list.handler(({ input, context }) =>
      repo.list(recipientOf(context), {
        cursor: input.cursor,
        limit: input.limit,
        category: input.category,
        unreadOnly: input.unread === 'true',
      }),
    ),
    unreadCount: guarded.notification.unreadCount.handler(({ context }) =>
      repo.unreadCount(recipientOf(context)),
    ),
    markRead: guarded.notification.markRead.handler(async ({ input, context }) => ({
      updated: await repo.markRead(recipientOf(context), input),
    })),
  }
}

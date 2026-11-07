import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  idSchema,
} from '../conventions/index.js'
import {
  notificationCategorySchema,
  notificationSchema,
  unreadCountSchema,
} from '../entities/notification.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

/**
 * 通知：只读写"发给自己的"通知（按会话里的账号与当前租户），所以是仅需登录（session），
 * 不挂权限点；各类别的内容在生成时已按收件人的权限点筛过（见 api 的 notifier）。
 */
export const notification = {
  list: base
    .meta({ session: true })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/notifications`,
      summary: '我的通知',
      description: '发给当前账号（当前租户内）的通知，从新到旧，游标分页；可按类别、只看未读筛选。',
      tags: ['notification'],
    })
    .errors(errorsFor('INVALID_CURSOR'))
    .input(
      cursorPageInputSchema.extend({
        category: notificationCategorySchema.optional(),
        unread: z.enum(['true', 'false']).optional().meta({ description: 'true：只看未读' }),
      }),
    )
    .output(
      cursorPageSchema(notificationSchema).meta({ id: 'NotificationPage', title: '通知（一页）' }),
    ),

  unreadCount: base
    .meta({ session: true })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/notifications/unread-count`,
      summary: '未读通知数',
      description: '总数与按类别的未读数（铃铛角标与抽屉筛选用）。',
      tags: ['notification'],
    })
    .output(unreadCountSchema),

  markRead: base
    .meta({ session: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/notifications/read`,
      summary: '标记已读',
      description:
        '给 ids 时只标这些；不给 ids 时把（某类别的）全部未读标为已读。重复调用无副作用。',
      tags: ['notification'],
    })
    .input(
      z.object({
        ids: z.array(idSchema).min(1).max(200).optional(),
        category: notificationCategorySchema.optional(),
      }),
    )
    .output(z.object({ updated: z.number().int().min(0) })),
}

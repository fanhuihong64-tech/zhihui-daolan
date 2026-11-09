import { eventIterator } from '@orpc/contract'
import { z } from 'zod'
import { API_PREFIX, idSchema, timestampSchema } from '../conventions/index.js'
import { assistSignalPayloadSchema } from '../device/index.js'
import { notificationCategorySchema } from '../entities/notification.js'
import { base } from './base.js'

/**
 * 实时推送（SSE，见 ADR-006）：后台页面订阅当前租户的事件流。
 * - ready：连上了（重连后据此全量刷新一次）
 * - event：领域事件（只带 ID 与变化的字段，前端据此精确失效缓存）；按订阅者的权限点过滤
 * - notification：有发给"我"的新通知
 * - signal：现场求助通话信令（终端 → 接单人），只推给这张单的接单人
 */
export const realtimeMessageSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('ready'), at: timestampSchema }),
    z.object({
      kind: z.literal('event'),
      id: idSchema,
      type: z.string(),
      occurredAt: timestampSchema,
      payload: z.record(z.string(), z.unknown()),
    }),
    z.object({
      kind: z.literal('notification'),
      id: idSchema,
      category: notificationCategorySchema,
    }),
    z.object({
      kind: z.literal('signal'),
      deviceId: idSchema.meta({ description: '发信令的终端' }),
      signal: assistSignalPayloadSchema,
    }),
  ])
  .meta({ id: 'RealtimeMessage', title: '实时消息' })

export type RealtimeMessage = z.infer<typeof realtimeMessageSchema>

export const realtime = {
  stream: base
    .meta({ session: true })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/realtime/stream`,
      summary: '实时事件流（SSE）',
      description:
        '订阅当前租户的实时消息（text/event-stream）。按会话鉴权：会话失效或被踢下线时服务端结束流；客户端断线后指数退避重连。',
      tags: ['realtime'],
    })
    .output(eventIterator(realtimeMessageSchema)),
}

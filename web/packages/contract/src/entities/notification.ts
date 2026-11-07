import { z } from 'zod'
import { idSchema, timestampSchema } from '../conventions/index.js'

/** 通知类别：铃铛抽屉按它筛选 */
export const NOTIFICATION_CATEGORIES = ['device', 'release', 'system', 'audit'] as const
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number]

export const notificationCategoryLabels: Record<NotificationCategory, string> = {
  device: '设备',
  release: '发布',
  system: '系统',
  audit: '审计',
}

export const notificationCategorySchema = z
  .enum(NOTIFICATION_CATEGORIES)
  .meta({ description: '通知类别：设备、发布、系统、审计' })

/**
 * 站内通知：由领域事件（Outbox）生成，每个收件人一行；只能看到发给自己的。
 * 不造模拟通知——没有事件就没有通知。
 */
export const notificationSchema = z
  .object({
    id: idSchema,
    category: notificationCategorySchema,
    /** 来源事件类型，如 identity.member.role_changed */
    eventType: z.string(),
    title: z.string(),
    body: z.string().nullable(),
    /** 点击后去哪（后台内路径），如 /settings/members */
    link: z.string().nullable(),
    readAt: timestampSchema.nullable(),
    createdAt: timestampSchema,
  })
  .meta({ id: 'Notification', title: '通知' })

export type Notification = z.infer<typeof notificationSchema>

export const unreadCountSchema = z
  .object({
    total: z.number().int().min(0),
    byCategory: z.record(notificationCategorySchema, z.number().int().min(0)),
  })
  .meta({ id: 'NotificationUnreadCount', title: '未读通知数' })

export type UnreadCount = z.infer<typeof unreadCountSchema>

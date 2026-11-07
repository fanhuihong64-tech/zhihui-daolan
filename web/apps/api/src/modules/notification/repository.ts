import {
  NOTIFICATION_CATEGORIES,
  type Notification,
  type NotificationCategory,
  type UnreadCount,
} from '@zhijing/contract'
import { buildCursorPage, type CursorPage, decodeCursor, isUuidV7, uuidv7 } from '@zhijing/core'
import { contractError } from '../../auth/errors.js'

/** 游标里只有上一页最后一条的 ID */
export function parseCursor(cursor: string | undefined): string | undefined {
  if (cursor === undefined) return undefined
  const decoded = decodeCursor<{ id: string }>(cursor)
  if (!decoded.ok || !isUuidV7(decoded.value?.id)) throw contractError('INVALID_CURSOR')
  return decoded.value.id
}

/** 只针对"自己"：仓储的每个方法都按 (tenantId, userId) 取，不接受别人的 ID */
export interface Recipient {
  tenantId: string
  userId: string
}

export interface NotificationDraft {
  userId: string
  category: NotificationCategory
  eventId: string
  eventType: string
  title: string
  body: string | null
  link: string | null
}

export interface NotificationQuery {
  cursor?: string | undefined
  limit: number
  category?: NotificationCategory | undefined
  unreadOnly?: boolean | undefined
}

export interface NotificationRepository {
  list(who: Recipient, query: NotificationQuery): Promise<CursorPage<Notification>>
  unreadCount(who: Recipient): Promise<UnreadCount>
  markRead(
    who: Recipient,
    input: { ids?: readonly string[] | undefined; category?: NotificationCategory | undefined },
  ): Promise<number>
  /** 按事件写入（同一事件同一收件人只写一次）；返回真正新写入的行 */
  insertForEvent(
    tenantId: string,
    drafts: readonly NotificationDraft[],
  ): Promise<{ id: string; userId: string; category: NotificationCategory }[]>
}

export const emptyByCategory = (): Record<NotificationCategory, number> =>
  Object.fromEntries(NOTIFICATION_CATEGORIES.map((c) => [c, 0])) as Record<
    NotificationCategory,
    number
  >

/** 内存实现（仅单测） */
export class InMemoryNotificationRepository implements NotificationRepository {
  readonly rows: (Notification & { tenantId: string; userId: string; eventId: string })[] = []

  async list(who: Recipient, query: NotificationQuery) {
    const after = parseCursor(query.cursor)
    const items = this.rows
      .filter(
        (r) =>
          r.tenantId === who.tenantId &&
          r.userId === who.userId &&
          (!query.category || r.category === query.category) &&
          (!query.unreadOnly || r.readAt === null) &&
          (!after || r.id < after),
      )
      .sort((a, b) => (a.id < b.id ? 1 : -1))
      .slice(0, query.limit + 1)
      .map(({ tenantId: _t, userId: _u, eventId: _e, ...n }) => n)
    return buildCursorPage(items, query.limit, (last) => ({ id: last.id }))
  }

  async unreadCount(who: Recipient) {
    const byCategory = emptyByCategory()
    for (const r of this.rows)
      if (r.tenantId === who.tenantId && r.userId === who.userId && r.readAt === null)
        byCategory[r.category] += 1
    return { total: Object.values(byCategory).reduce((a, b) => a + b, 0), byCategory }
  }

  async markRead(
    who: Recipient,
    input: { ids?: readonly string[] | undefined; category?: NotificationCategory | undefined },
  ) {
    let n = 0
    const now = new Date().toISOString()
    for (const r of this.rows) {
      if (r.tenantId !== who.tenantId || r.userId !== who.userId || r.readAt !== null) continue
      if (input.ids && !input.ids.includes(r.id)) continue
      if (input.category && r.category !== input.category) continue
      r.readAt = now
      n += 1
    }
    return n
  }

  async insertForEvent(tenantId: string, drafts: readonly NotificationDraft[]) {
    const out: { id: string; userId: string; category: NotificationCategory }[] = []
    for (const d of drafts) {
      if (this.rows.some((r) => r.eventId === d.eventId && r.userId === d.userId)) continue
      const id = uuidv7()
      this.rows.push({
        id,
        tenantId,
        userId: d.userId,
        eventId: d.eventId,
        category: d.category,
        eventType: d.eventType,
        title: d.title,
        body: d.body,
        link: d.link,
        readAt: null,
        createdAt: new Date().toISOString(),
      })
      out.push({ id, userId: d.userId, category: d.category })
    }
    return out
  }
}

import type { Notification, NotificationCategory } from '@zhijing/contract'
import { buildCursorPage } from '@zhijing/core'
import {
  and,
  count,
  type Database,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  type NotificationRow,
  notifications,
  type SQL,
  sql,
  withTenant,
} from '@zhijing/db'
import {
  emptyByCategory,
  type NotificationDraft,
  type NotificationQuery,
  type NotificationRepository,
  parseCursor,
  type Recipient,
} from './repository.js'

function toNotification(row: NotificationRow): Notification {
  return {
    id: row.id,
    category: row.category as NotificationCategory,
    eventType: row.eventType,
    title: row.title,
    body: row.body,
    link: row.link,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }
}

/**
 * 通知仓储：在 withTenant 事务里读写（RLS 按租户隔离），每条查询再按 user_id = 调用者过滤，
 * 所以只能读到、标记"发给自己的"通知。
 */
export class PgNotificationRepository implements NotificationRepository {
  readonly #db: Database

  constructor(db: Database) {
    this.#db = db
  }

  async list(who: Recipient, query: NotificationQuery) {
    const afterId = parseCursor(query.cursor)
    return withTenant(this.#db, who.tenantId, async (tx) => {
      const where: SQL[] = [
        eq(notifications.tenantId, who.tenantId),
        eq(notifications.userId, who.userId),
      ]
      if (query.category) where.push(eq(notifications.category, query.category))
      if (query.unreadOnly) where.push(isNull(notifications.readAt))
      if (afterId) where.push(lt(notifications.id, afterId))
      const rows = await tx
        .select()
        .from(notifications)
        .where(and(...where))
        .orderBy(desc(notifications.id))
        .limit(query.limit + 1)
      return buildCursorPage(rows.map(toNotification), query.limit, (last) => ({ id: last.id }))
    })
  }

  async unreadCount(who: Recipient) {
    return withTenant(this.#db, who.tenantId, async (tx) => {
      const rows = await tx
        .select({ category: notifications.category, n: count() })
        .from(notifications)
        .where(
          and(
            eq(notifications.tenantId, who.tenantId),
            eq(notifications.userId, who.userId),
            isNull(notifications.readAt),
          ),
        )
        .groupBy(notifications.category)
      const byCategory = emptyByCategory()
      for (const r of rows) byCategory[r.category as NotificationCategory] = Number(r.n)
      return { total: Object.values(byCategory).reduce((a, b) => a + b, 0), byCategory }
    })
  }

  async markRead(
    who: Recipient,
    input: { ids?: readonly string[] | undefined; category?: NotificationCategory | undefined },
  ) {
    return withTenant(this.#db, who.tenantId, async (tx) => {
      const where: SQL[] = [
        eq(notifications.tenantId, who.tenantId),
        eq(notifications.userId, who.userId),
        isNull(notifications.readAt),
      ]
      if (input.ids) where.push(inArray(notifications.id, [...input.ids]))
      if (input.category) where.push(eq(notifications.category, input.category))
      const rows = await tx
        .update(notifications)
        .set({ readAt: sql`now()` })
        .where(and(...where))
        .returning({ id: notifications.id })
      return rows.length
    })
  }

  async insertForEvent(tenantId: string, drafts: readonly NotificationDraft[]) {
    if (drafts.length === 0) return []
    return withTenant(this.#db, tenantId, async (tx) => {
      const rows = await tx
        .insert(notifications)
        .values(drafts.map((d) => ({ ...d, tenantId })))
        .onConflictDoNothing({ target: [notifications.eventId, notifications.userId] })
        .returning({
          id: notifications.id,
          userId: notifications.userId,
          category: notifications.category,
        })
      return rows.map((r) => ({ ...r, category: r.category as NotificationCategory }))
    })
  }
}

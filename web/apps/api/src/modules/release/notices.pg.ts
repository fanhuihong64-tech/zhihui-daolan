import type { Notice, NoticeLevel, NoticeScopeKind, NoticeStatus } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import {
  and,
  type Database,
  desc,
  deviceGroups,
  deviceSlots,
  eq,
  gt,
  inArray,
  isNull,
  type NoticeRow,
  notices,
  projects,
  releases,
  sql,
  type Transaction,
  users,
  withTenant,
} from '@zhijing/db'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import { projectScopeCondition } from '../project/repository.pg.js'
import type { ReleaseActor } from './service.pg.js'

type Tx = Transaction

export interface NoticeServiceOptions {
  db: Database
  now?: () => Date
}

interface NoticeInput {
  title: Record<string, string>
  body: Record<string, string>
  level: NoticeLevel
  scopeKind: NoticeScopeKind
  scopeGroupId?: string | null | undefined
  scopeSlotId?: string | null | undefined
  startsAt: string
  endsAt?: string | null | undefined
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

function statusOf(row: NoticeRow, now: Date): NoticeStatus {
  if (row.endsAt && now >= row.endsAt) return 'expired'
  if (now < row.startsAt) return 'upcoming'
  return 'active'
}

/**
 * 项目公告（迁移 0021）：增删改 + 列表（含「未发布改动」提示）。
 * 公告只落库，终端靠内容包拿到——保存后要重新发布才上大屏；列表用「最近一个 ready 版本的创建时间」
 * 当水位线：这之后（含软删）的任何公告改动都算未发布。
 */
export class NoticeService {
  readonly #db: Database
  readonly #now: () => Date

  constructor(options: NoticeServiceOptions) {
    this.#db = options.db
    this.#now = options.now ?? (() => new Date())
  }

  async #project(tx: Tx, actor: ReleaseActor, projectId: string) {
    const [row] = await tx
      .select({ id: projects.id, name: projects.name, languages: projects.languages })
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          isNull(projects.deletedAt),
          projectScopeCondition(actor.scope),
        ),
      )
    if (!row) throw contractError('PROJECT_NOT_FOUND', { projectId })
    return row
  }

  async #noticeRow(tx: Tx, actor: ReleaseActor, id: string) {
    const [row] = await tx
      .select()
      .from(notices)
      .where(and(eq(notices.id, id), isNull(notices.deletedAt)))
    if (!row) throw contractError('NOTICE_NOT_FOUND', { noticeId: id })
    await this.#project(tx, actor, row.projectId).catch(() => {
      throw contractError('NOTICE_NOT_FOUND', { noticeId: id })
    })
    return row
  }

  /** 校验多语言与范围，返回范围的展示名。merged 是合并后的完整形状（改公告时先合并再校验）。 */
  async #validate(
    tx: Tx,
    project: { id: string; languages: string[] },
    merged: {
      title: Record<string, string>
      body: Record<string, string>
      scopeKind: NoticeScopeKind
      scopeGroupId: string | null
      scopeSlotId: string | null
      startsAt: Date
      endsAt: Date | null
    },
  ): Promise<string> {
    const issues: Array<{ field: string; message: string }> = []
    const languages = project.languages.length ? project.languages : ['zh-Hans']
    const defaultLang = languages[0] as string
    for (const lang of [...Object.keys(merged.title), ...Object.keys(merged.body)])
      if (!languages.includes(lang))
        issues.push({ field: 'title', message: `语种 ${lang} 不在本项目的语言里` })
    if (!merged.title[defaultLang]?.trim())
      issues.push({ field: 'title', message: `标题至少要有项目默认语言（${defaultLang}）` })
    if (merged.endsAt && merged.endsAt <= merged.startsAt)
      issues.push({ field: 'endsAt', message: '失效时间要晚于生效时间' })
    if (issues.length) throw contractError('NOTICE_INVALID', { issues } as never)

    if (merged.scopeKind === 'group') {
      const [group] = await tx
        .select({ name: deviceGroups.name })
        .from(deviceGroups)
        .where(
          and(
            eq(deviceGroups.id, merged.scopeGroupId as string),
            eq(deviceGroups.projectId, project.id),
            isNull(deviceGroups.deletedAt),
          ),
        )
      if (!group) throw contractError('DEVICE_GROUP_NOT_FOUND')
      return `设备组 ${group.name}`
    }
    if (merged.scopeKind === 'slot') {
      const [slot] = await tx
        .select({ name: deviceSlots.name })
        .from(deviceSlots)
        .where(
          and(
            eq(deviceSlots.id, merged.scopeSlotId as string),
            eq(deviceSlots.projectId, project.id),
            isNull(deviceSlots.deletedAt),
          ),
        )
      if (!slot) throw contractError('DEVICE_SLOT_NOT_FOUND')
      return `设备位 ${slot.name}`
    }
    return '全部设备'
  }

  async #toNotices(tx: Tx, rows: NoticeRow[]): Promise<Notice[]> {
    if (rows.length === 0) return []
    const now = this.#now()
    const userIds = [...new Set(rows.map((r) => r.createdBy).filter((x): x is string => !!x))]
    const names = new Map<string, string>()
    if (userIds.length)
      for (const u of await tx
        .select({ id: users.id, name: users.displayName })
        .from(users)
        .where(inArray(users.id, userIds)))
        names.set(u.id, u.name)
    const groupIds = [...new Set(rows.map((r) => r.scopeGroupId).filter((x): x is string => !!x))]
    const groupNames = new Map<string, string>()
    if (groupIds.length)
      for (const g of await tx
        .select({ id: deviceGroups.id, name: deviceGroups.name })
        .from(deviceGroups)
        .where(inArray(deviceGroups.id, groupIds)))
        groupNames.set(g.id, g.name)
    const slotIds = [...new Set(rows.map((r) => r.scopeSlotId).filter((x): x is string => !!x))]
    const slotNames = new Map<string, string>()
    if (slotIds.length)
      for (const s of await tx
        .select({ id: deviceSlots.id, name: deviceSlots.name })
        .from(deviceSlots)
        .where(inArray(deviceSlots.id, slotIds)))
        slotNames.set(s.id, s.name)
    return rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      title: r.title as Record<string, string>,
      body: r.body as Record<string, string>,
      level: r.level as NoticeLevel,
      scopeKind: r.scopeKind as NoticeScopeKind,
      scopeGroupId: r.scopeGroupId,
      scopeSlotId: r.scopeSlotId,
      scopeLabel:
        r.scopeKind === 'group'
          ? `设备组 ${groupNames.get(r.scopeGroupId ?? '') ?? ''}`.trim()
          : r.scopeKind === 'slot'
            ? `设备位 ${slotNames.get(r.scopeSlotId ?? '') ?? ''}`.trim()
            : '全部设备',
      startsAt: r.startsAt.toISOString(),
      endsAt: iso(r.endsAt),
      status: statusOf(r, now),
      version: r.version,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      createdBy: r.createdBy,
      createdByName: r.createdBy ? (names.get(r.createdBy) ?? null) : null,
    }))
  }

  async list(actor: ReleaseActor, projectId: string) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#project(tx, actor, projectId)
      const rows = await tx
        .select()
        .from(notices)
        .where(and(eq(notices.projectId, projectId), isNull(notices.deletedAt)))
        .orderBy(desc(notices.startsAt), desc(notices.id))
      const [lastReady] = await tx
        .select({ createdAt: releases.createdAt })
        .from(releases)
        .where(and(eq(releases.projectId, projectId), eq(releases.status, 'ready')))
        .orderBy(desc(releases.seq))
        .limit(1)
      let unpublishedChanges = false
      if (!lastReady) {
        unpublishedChanges = rows.length > 0
      } else {
        const [changed] = await tx
          .select({ id: notices.id })
          .from(notices)
          .where(and(eq(notices.projectId, projectId), gt(notices.updatedAt, lastReady.createdAt)))
          .limit(1)
        unpublishedChanges = !!changed
      }
      return {
        items: await this.#toNotices(tx, rows),
        unpublishedChanges,
        lastPublishedAt: lastReady ? lastReady.createdAt.toISOString() : null,
      }
    })
  }

  async create(actor: ReleaseActor, input: NoticeInput & { projectId: string }) {
    const created = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const project = await this.#project(tx, actor, input.projectId)
      const merged = {
        title: input.title,
        body: input.body,
        scopeKind: input.scopeKind,
        scopeGroupId: input.scopeKind === 'group' ? (input.scopeGroupId ?? null) : null,
        scopeSlotId: input.scopeKind === 'slot' ? (input.scopeSlotId ?? null) : null,
        startsAt: new Date(input.startsAt),
        endsAt: input.endsAt ? new Date(input.endsAt) : null,
      }
      await this.#validate(tx, project, merged)
      const [row] = await tx
        .insert(notices)
        .values({
          id: uuidv7(this.#now().getTime()),
          tenantId: actor.tenantId,
          projectId: project.id,
          title: merged.title,
          body: merged.body,
          level: input.level,
          startsAt: merged.startsAt,
          endsAt: merged.endsAt,
          scopeKind: merged.scopeKind,
          scopeGroupId: merged.scopeGroupId,
          scopeSlotId: merged.scopeSlotId,
          createdBy: actor.userId,
        })
        .returning()
      const notice = row as NoticeRow
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.notice.created',
        targetType: 'project',
        targetId: project.id,
        targetLabel: merged.title[project.languages[0] ?? 'zh-Hans'] ?? notice.id,
        after: {
          noticeId: notice.id,
          level: notice.level,
          scopeKind: notice.scopeKind,
          startsAt: notice.startsAt.toISOString(),
          endsAt: iso(notice.endsAt),
        },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return notice
    })
    return withTenant(
      this.#db,
      actor.tenantId,
      async (tx) => (await this.#toNotices(tx, [created]))[0] as Notice,
    )
  }

  async update(
    actor: ReleaseActor,
    input: Partial<NoticeInput> & { id: string; expectedVersion: number },
  ) {
    const updated = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const row = await this.#noticeRow(tx, actor, input.id)
      const project = await this.#project(tx, actor, row.projectId)
      const scopeKind = input.scopeKind ?? (row.scopeKind as NoticeScopeKind)
      const merged = {
        title: input.title ?? (row.title as Record<string, string>),
        body: input.body ?? (row.body as Record<string, string>),
        scopeKind,
        scopeGroupId:
          scopeKind === 'group'
            ? input.scopeGroupId !== undefined
              ? input.scopeGroupId
              : row.scopeGroupId
            : null,
        scopeSlotId:
          scopeKind === 'slot'
            ? input.scopeSlotId !== undefined
              ? input.scopeSlotId
              : row.scopeSlotId
            : null,
        startsAt: input.startsAt ? new Date(input.startsAt) : row.startsAt,
        endsAt:
          input.endsAt !== undefined ? (input.endsAt ? new Date(input.endsAt) : null) : row.endsAt,
      }
      await this.#validate(tx, project, merged)
      const [next] = await tx
        .update(notices)
        .set({
          title: merged.title,
          body: merged.body,
          level: input.level ?? (row.level as NoticeLevel),
          scopeKind: merged.scopeKind,
          scopeGroupId: merged.scopeGroupId,
          scopeSlotId: merged.scopeSlotId,
          startsAt: merged.startsAt,
          endsAt: merged.endsAt,
          version: sql`${notices.version} + 1`,
        })
        .where(and(eq(notices.id, row.id), eq(notices.version, input.expectedVersion)))
        .returning()
      if (!next) throw contractError('VERSION_CONFLICT', { currentVersion: row.version } as never)
      const after = next as NoticeRow
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.notice.updated',
        targetType: 'project',
        targetId: row.projectId,
        targetLabel: merged.title[project.languages[0] ?? 'zh-Hans'] ?? row.id,
        before: {
          noticeId: row.id,
          level: row.level,
          scopeKind: row.scopeKind,
          startsAt: row.startsAt.toISOString(),
          endsAt: iso(row.endsAt),
        },
        after: {
          noticeId: after.id,
          level: after.level,
          scopeKind: after.scopeKind,
          startsAt: after.startsAt.toISOString(),
          endsAt: iso(after.endsAt),
        },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return after
    })
    return withTenant(
      this.#db,
      actor.tenantId,
      async (tx) => (await this.#toNotices(tx, [updated]))[0] as Notice,
    )
  }

  async delete(actor: ReleaseActor, id: string) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const row = await this.#noticeRow(tx, actor, id)
      await tx
        .update(notices)
        .set({ deletedAt: this.#now(), version: sql`${notices.version} + 1` })
        .where(eq(notices.id, row.id))
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.notice.deleted',
        targetType: 'project',
        targetId: row.projectId,
        targetLabel: (row.title as Record<string, string>)['zh-Hans'] ?? row.id,
        before: { noticeId: row.id },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return { id }
    })
  }
}

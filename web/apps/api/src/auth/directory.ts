import {
  type AuditEvent,
  type DataScope,
  type Member,
  type Permission,
  type Role,
  templatesForTenant,
} from '@zhijing/contract'
import { buildCursorPage, type CursorPage, decodeCursor, isUuidV7 } from '@zhijing/core'
import {
  and,
  appendToOutbox,
  auditEvents,
  count,
  type Database,
  desc,
  eq,
  isNull,
  lt,
  memberships,
  ne,
  normalizeIdentifier,
  roles,
  type SQL,
  sessions,
  type Transaction,
  users,
  withTenant,
} from '@zhijing/db'
import type { Principal } from '../context.js'
import { buildEvent } from '../events.js'
import {
  appendAudit,
  effectivePermissions,
  parseDataScope,
  type ResolvedRole,
  readTenant,
  resolveRole,
  type TenantInfo,
} from './access.js'
import { contractError } from './errors.js'
import type { AuthService } from './service.js'
import { type Origin, originFields } from './service.js'

const ADMIN_ROLE = 'tenant.admin'

function parseCursor(cursor: string | undefined): string | undefined {
  if (cursor === undefined) return undefined
  const decoded = decodeCursor<{ id: string }>(cursor)
  if (!decoded.ok || !isUuidV7(decoded.value?.id)) throw contractError('INVALID_CURSOR')
  return decoded.value.id
}

/** 授权不能超出自己：要授予的权限点必须都在操作人当前生效的权限里（已含套餐过滤）。 */
function assertWithinGrant(actor: Principal, permissions: readonly Permission[]) {
  const exceeding = permissions.filter((p) => !actor.permissions.has(p))
  if (exceeding.length > 0) throw contractError('GRANT_EXCEEDS_OWN', { permissions: exceeding })
}

/**
 * 成员、角色、审计（租户内目录）。所有读写都在 withTenant 事务里（RLS 生效），租户取自调用者会话。
 */
export class Directory {
  readonly #db: Database
  readonly #auth: AuthService

  constructor(db: Database, auth: AuthService) {
    this.#db = db
    this.#auth = auth
  }

  #inTenant<T>(actor: Principal, fn: (tx: Transaction, tenant: TenantInfo) => Promise<T>) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const tenant = await readTenant(tx, actor.tenantId)
      if (!tenant) throw contractError('NOT_A_MEMBER')
      return fn(tx, tenant)
    })
  }

  // ───────────────────────── 成员 ─────────────────────────

  async listMembers(
    actor: Principal,
    query: { cursor?: string | undefined; limit: number; status?: Member['status'] | undefined },
  ): Promise<CursorPage<Member>> {
    const afterId = parseCursor(query.cursor)
    return this.#inTenant(actor, async (tx, tenant) => {
      const conditions: SQL[] = [eq(memberships.tenantId, tenant.id), isNull(memberships.deletedAt)]
      if (query.status) conditions.push(eq(memberships.status, query.status))
      if (afterId) conditions.push(lt(memberships.id, afterId))
      const rows = await tx
        .select({ m: memberships, u: users })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(...conditions))
        .orderBy(desc(memberships.id))
        .limit(query.limit + 1)
      const roleCache = new Map<string, ResolvedRole | null>()
      const items: Member[] = []
      for (const { m, u } of rows) {
        if (!roleCache.has(m.roleKey))
          roleCache.set(m.roleKey, await resolveRole(tx, tenant, m.roleKey))
        items.push(toMember(m, u, roleCache.get(m.roleKey) ?? null))
      }
      return buildCursorPage(items, query.limit, (last) => ({ id: last.id }))
    })
  }

  async invite(
    actor: Principal,
    input: {
      identifier: string
      displayName: string
      roleKey: string
      dataScope?: DataScope | undefined
    },
    origin: Origin,
  ): Promise<Member> {
    const id = normalizeIdentifier(input.identifier)
    if (!id) {
      throw contractError('VALIDATION_FAILED', {
        issues: [{ path: ['identifier'], message: '请输入 11 位手机号或有效邮箱' }],
      })
    }
    let link: string | null = null
    let tenantName = ''
    const member = await this.#inTenant(actor, async (tx, tenant) => {
      tenantName = tenant.name
      const role = await resolveRole(tx, tenant, input.roleKey)
      if (!role) throw contractError('ROLE_NOT_FOUND', { roleKey: input.roleKey })
      assertWithinGrant(actor, effectivePermissions(role, tenant))

      const column = id.kind === 'email' ? users.email : users.phone
      let [user] = await tx.select().from(users).where(eq(column, id.value))
      if (!user) {
        ;[user] = await tx
          .insert(users)
          .values({ [id.kind]: id.value, displayName: input.displayName })
          .returning()
      }
      if (!user) throw contractError('INTERNAL_ERROR')
      const [existing] = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(and(eq(memberships.tenantId, tenant.id), eq(memberships.userId, user.id)))
      if (existing) throw contractError('MEMBER_ALREADY_EXISTS')

      const dataScope = input.dataScope ?? { kind: role.defaultScope, projectIds: [], regions: [] }
      const [row] = await tx
        .insert(memberships)
        .values({
          tenantId: tenant.id,
          userId: user.id,
          roleKey: role.key,
          dataScope,
          status: user.passwordHash ? 'active' : 'invited',
          invitedBy: actor.userId,
        })
        .returning()
      if (!row) throw contractError('INTERNAL_ERROR')
      if (!user.passwordHash) link = await this.#auth.issueSetPasswordLink(user.id, tx)
      await appendAudit(tx, {
        tenantId: tenant.id,
        actorUserId: actor.userId,
        action: 'member.invited',
        targetType: 'member',
        targetId: row.id,
        targetLabel: user.displayName,
        after: { roleKey: role.key, dataScope },
        ...originFields(origin),
      })
      // 领域事件与写入同事务：生成通知、实时刷新成员列表
      await appendToOutbox(tx, [
        buildEvent('identity.member.invited', {
          tenantId: tenant.id,
          traceId: origin.traceId,
          payload: {
            memberId: row.id,
            userId: user.id,
            displayName: user.displayName,
            roleKey: role.key,
            actorUserId: actor.userId,
          },
        }),
      ])
      return toMember(row, user, role)
    })
    await this.#auth.channel.send({
      kind: 'member_invite',
      to: id.value,
      link: link ?? this.#auth.loginUrl,
      tenantName,
    })
    return member
  }

  async updateMemberRole(
    actor: Principal,
    input: {
      id: string
      roleKey: string
      dataScope?: DataScope | undefined
      expectedVersion: number
    },
    origin: Origin,
  ): Promise<Member> {
    return this.#inTenant(actor, async (tx, tenant) => {
      const current = await this.#loadMember(tx, tenant, input.id)
      const role = await resolveRole(tx, tenant, input.roleKey)
      if (!role) throw contractError('ROLE_NOT_FOUND', { roleKey: input.roleKey })
      assertWithinGrant(actor, effectivePermissions(role, tenant))
      if (current.m.roleKey === ADMIN_ROLE && role.key !== ADMIN_ROLE) {
        await this.#assertNotLastAdmin(tx, tenant, current.m.id)
      }
      const dataScope = input.dataScope ?? parseDataScope(current.m.dataScope)
      const [row] = await tx
        .update(memberships)
        .set({ roleKey: role.key, dataScope, version: current.m.version + 1 })
        .where(and(eq(memberships.id, input.id), eq(memberships.version, input.expectedVersion)))
        .returning()
      if (!row) throw versionConflict(current.m.version, current.m.updatedAt)
      await appendAudit(tx, {
        tenantId: tenant.id,
        actorUserId: actor.userId,
        action: 'member.role_changed',
        targetType: 'member',
        targetId: row.id,
        targetLabel: current.u.displayName,
        before: { roleKey: current.m.roleKey, dataScope: current.m.dataScope },
        after: { roleKey: row.roleKey, dataScope: row.dataScope },
        ...originFields(origin),
      })
      if (current.m.roleKey !== row.roleKey) {
        await appendToOutbox(tx, [
          buildEvent('identity.member.role_changed', {
            tenantId: tenant.id,
            traceId: origin.traceId,
            payload: {
              memberId: row.id,
              userId: row.userId,
              displayName: current.u.displayName,
              fromRoleKey: current.m.roleKey,
              toRoleKey: row.roleKey,
              actorUserId: actor.userId,
            },
          }),
        ])
      }
      return toMember(row, current.u, role)
    })
  }

  async disable(
    actor: Principal,
    input: { id: string; expectedVersion: number },
    origin: Origin,
  ): Promise<Member> {
    const member = await this.#inTenant(actor, async (tx, tenant) => {
      const current = await this.#loadMember(tx, tenant, input.id)
      if (current.m.roleKey === ADMIN_ROLE) await this.#assertNotLastAdmin(tx, tenant, current.m.id)
      const [row] = await tx
        .update(memberships)
        .set({ status: 'disabled', version: current.m.version + 1 })
        .where(and(eq(memberships.id, input.id), eq(memberships.version, input.expectedVersion)))
        .returning()
      if (!row) throw versionConflict(current.m.version, current.m.updatedAt)
      // 该成员在本租户的会话立即失效
      await tx
        .delete(sessions)
        .where(and(eq(sessions.userId, row.userId), eq(sessions.activeTenantId, tenant.id)))
      await appendAudit(tx, {
        tenantId: tenant.id,
        actorUserId: actor.userId,
        action: 'member.disabled',
        targetType: 'member',
        targetId: row.id,
        targetLabel: current.u.displayName,
        before: { status: current.m.status },
        after: { status: row.status },
        ...originFields(origin),
      })
      await appendToOutbox(tx, [
        buildEvent('identity.member.disabled', {
          tenantId: tenant.id,
          traceId: origin.traceId,
          payload: {
            memberId: row.id,
            userId: row.userId,
            displayName: current.u.displayName,
            actorUserId: actor.userId,
          },
        }),
      ])
      return toMember(row, current.u, await resolveRole(tx, tenant, row.roleKey))
    })
    return member
  }

  async #loadMember(tx: Transaction, tenant: TenantInfo, id: string) {
    const [found] = await tx
      .select({ m: memberships, u: users })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.tenantId, tenant.id),
          eq(memberships.id, id),
          isNull(memberships.deletedAt),
        ),
      )
    if (!found) throw contractError('MEMBER_NOT_FOUND', { memberId: id })
    return found
  }

  async #assertNotLastAdmin(tx: Transaction, tenant: TenantInfo, exceptMembershipId: string) {
    const [row] = await tx
      .select({ n: count() })
      .from(memberships)
      .where(
        and(
          eq(memberships.tenantId, tenant.id),
          eq(memberships.roleKey, ADMIN_ROLE),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
          ne(memberships.id, exceptMembershipId),
        ),
      )
    if ((row?.n ?? 0) === 0) throw contractError('LAST_ADMIN')
  }

  // ───────────────────────── 角色 ─────────────────────────

  async listRoles(actor: Principal): Promise<Role[]> {
    return this.#inTenant(actor, async (tx, tenant) => {
      const counts = await tx
        .select({ roleKey: memberships.roleKey, n: count() })
        .from(memberships)
        .where(
          and(
            eq(memberships.tenantId, tenant.id),
            isNull(memberships.deletedAt),
            ne(memberships.status, 'disabled'),
          ),
        )
        .groupBy(memberships.roleKey)
      const countOf = new Map(counts.map((c) => [c.roleKey, c.n]))
      const custom = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(and(eq(roles.tenantId, tenant.id), isNull(roles.deletedAt)))
        .orderBy(roles.createdAt)
      const keys = [
        ...templatesForTenant(tenant.kind).map((t) => t.key),
        ...custom.map((c) => c.id),
      ]
      const result: Role[] = []
      for (const key of keys) {
        const role = await resolveRole(tx, tenant, key)
        if (role) result.push(toRole(role, tenant, countOf.get(key) ?? 0))
      }
      return result
    })
  }

  async getRole(actor: Principal, key: string): Promise<Role> {
    const found = (await this.listRoles(actor)).find((r) => r.key === key)
    if (!found) throw contractError('ROLE_NOT_FOUND', { roleKey: key })
    return found
  }

  async createRole(
    actor: Principal,
    input: {
      name: string
      description: string
      permissions: Permission[]
      defaultScope: DataScope['kind']
    },
    origin: Origin,
  ): Promise<Role> {
    assertWithinGrant(actor, input.permissions)
    return this.#inTenant(actor, async (tx, tenant) => {
      const [row] = await tx
        .insert(roles)
        .values({
          tenantId: tenant.id,
          name: input.name,
          description: input.description,
          permissions: [...new Set(input.permissions)].sort(),
          defaultScope: input.defaultScope,
          createdBy: actor.userId,
        })
        .returning()
      if (!row) throw contractError('INTERNAL_ERROR')
      await appendAudit(tx, {
        tenantId: tenant.id,
        actorUserId: actor.userId,
        action: 'role.created',
        targetType: 'role',
        targetId: row.id,
        targetLabel: row.name,
        after: { permissions: row.permissions, defaultScope: row.defaultScope },
        ...originFields(origin),
      })
      await appendToOutbox(tx, [
        buildEvent('identity.role.created', {
          tenantId: tenant.id,
          traceId: origin.traceId,
          payload: { roleKey: row.id, name: row.name, actorUserId: actor.userId },
        }),
      ])
      const role = (await resolveRole(tx, tenant, row.id)) as ResolvedRole
      return toRole(role, tenant, 0)
    })
  }

  async updateCustomRole(
    actor: Principal,
    input: {
      key: string
      name?: string | undefined
      description?: string | undefined
      permissions?: Permission[] | undefined
      defaultScope?: DataScope['kind'] | undefined
      expectedVersion: number
    },
    origin: Origin,
  ): Promise<Role> {
    if (input.permissions) assertWithinGrant(actor, input.permissions)
    return this.#inTenant(actor, async (tx, tenant) => {
      const role = await resolveRole(tx, tenant, input.key)
      if (!role) throw contractError('ROLE_NOT_FOUND', { roleKey: input.key })
      if (role.builtIn) throw contractError('ROLE_NOT_EDITABLE')
      const [current] = await tx.select().from(roles).where(eq(roles.id, role.key))
      if (!current) throw contractError('ROLE_NOT_FOUND', { roleKey: input.key })
      const [row] = await tx
        .update(roles)
        .set({
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.description === undefined ? {} : { description: input.description }),
          ...(input.permissions === undefined
            ? {}
            : { permissions: [...new Set(input.permissions)].sort() }),
          ...(input.defaultScope === undefined ? {} : { defaultScope: input.defaultScope }),
          version: current.version + 1,
        })
        .where(and(eq(roles.id, role.key), eq(roles.version, input.expectedVersion)))
        .returning()
      if (!row) throw versionConflict(current.version, current.updatedAt)
      await appendAudit(tx, {
        tenantId: tenant.id,
        actorUserId: actor.userId,
        action: 'role.updated',
        targetType: 'role',
        targetId: row.id,
        targetLabel: row.name,
        before: {
          name: current.name,
          permissions: current.permissions,
          defaultScope: current.defaultScope,
        },
        after: { name: row.name, permissions: row.permissions, defaultScope: row.defaultScope },
        ...originFields(origin),
      })
      const changed = (['name', 'description', 'permissions', 'defaultScope'] as const).filter(
        (k) => JSON.stringify(current[k]) !== JSON.stringify(row[k]),
      )
      await appendToOutbox(tx, [
        buildEvent('identity.role.updated', {
          tenantId: tenant.id,
          traceId: origin.traceId,
          payload: { roleKey: row.id, name: row.name, changed, actorUserId: actor.userId },
        }),
      ])
      const [n] = await tx
        .select({ n: count() })
        .from(memberships)
        .where(and(eq(memberships.roleKey, row.id), ne(memberships.status, 'disabled')))
      return toRole((await resolveRole(tx, tenant, row.id)) as ResolvedRole, tenant, n?.n ?? 0)
    })
  }

  // ───────────────────────── 审计 ─────────────────────────

  async listAudit(
    actor: Principal,
    query: {
      cursor?: string | undefined
      limit: number
      action?: AuditEvent['action'] | undefined
      actorUserId?: string | undefined
    },
  ): Promise<CursorPage<AuditEvent>> {
    const afterId = parseCursor(query.cursor)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const conditions: SQL[] = [eq(auditEvents.tenantId, actor.tenantId)]
      if (query.action) conditions.push(eq(auditEvents.action, query.action))
      if (query.actorUserId) conditions.push(eq(auditEvents.actorUserId, query.actorUserId))
      if (afterId) conditions.push(lt(auditEvents.id, afterId))
      const rows = await tx
        .select({ e: auditEvents, actorName: users.displayName })
        .from(auditEvents)
        .leftJoin(users, eq(users.id, auditEvents.actorUserId))
        .where(and(...conditions))
        .orderBy(desc(auditEvents.id))
        .limit(query.limit + 1)
      const items: AuditEvent[] = rows.map(({ e, actorName }) => ({
        id: e.id,
        occurredAt: e.occurredAt.toISOString(),
        action: e.action as AuditEvent['action'],
        actor: e.actorUserId
          ? { userId: e.actorUserId, displayName: actorName ?? '已删除账号' }
          : null,
        targetType: e.targetType,
        targetId: e.targetId,
        targetLabel: e.targetLabel,
        before: (e.before as Record<string, unknown> | null) ?? null,
        after: (e.after as Record<string, unknown> | null) ?? null,
        ip: e.ip,
        userAgent: e.userAgent,
        onBehalf: e.onBehalf,
      }))
      return buildCursorPage(items, query.limit, (last) => ({ id: last.id }))
    })
  }
}

function versionConflict(currentVersion: number, updatedAt: Date) {
  return contractError('VERSION_CONFLICT', {
    currentVersion,
    updatedAt: updatedAt.toISOString(),
    updatedBy: null,
  })
}

function toMember(
  m: typeof memberships.$inferSelect,
  u: typeof users.$inferSelect,
  role: ResolvedRole | null,
): Member {
  return {
    id: m.id,
    userId: u.id,
    displayName: u.displayName,
    email: u.email,
    phone: u.phone,
    role: { key: m.roleKey, name: role?.name ?? '角色已失效' },
    dataScope: parseDataScope(m.dataScope),
    status: m.status as Member['status'],
    twoFactorEnabled: u.totpEnabledAt !== null,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
    version: m.version,
  }
}

function toRole(role: ResolvedRole, tenant: TenantInfo, memberCount: number): Role {
  return {
    key: role.key,
    name: role.name,
    description: role.description,
    level: role.level,
    builtIn: role.builtIn,
    permissions: effectivePermissions(role, tenant),
    defaultScope: role.defaultScope,
    memberCount,
    version: role.version,
  }
}

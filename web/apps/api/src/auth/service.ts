import {
  ACCESS_PROJECT_LIMIT,
  type AccessView,
  AUTH_POLICY,
  checkPasswordStrength,
  type Feature,
  hasSystemAccess,
  ROLE_TEMPLATE_BY_KEY,
  type Session,
  type TenantKind,
} from '@zhijing/contract'
import {
  and,
  asc,
  type Database,
  eq,
  gt,
  isNull,
  memberships,
  normalizeIdentifier,
  passwordResetTokens,
  projects,
  type SessionRow,
  sessions,
  sql,
  type Transaction,
  type UserRow,
  users,
  withTenant,
} from '@zhijing/db'
import type { Principal } from '../context.js'
import { projectScopeCondition } from '../modules/project/repository.pg.js'
import {
  type AuditEntry,
  appendAudit,
  effectivePermissions,
  parseDataScope,
  readTenant,
  resolveRole,
  type TenantInfo,
} from './access.js'
import type { MessageChannel } from './channel.js'
import {
  burnPasswordCheck,
  checkPassword,
  decryptSecret,
  encryptSecret,
  hashPassword,
  newRecoveryCodes,
  newToken,
  newTotpSecret,
  recoveryDigest,
  sha256,
  totpUrl,
  verifyTotp,
} from './crypto.js'
import { contractError } from './errors.js'
import {
  type AsyncFixedWindowLimiter,
  MemoryFixedWindowLimiter,
  type RateLimitRedis,
  RedisFixedWindowLimiter,
} from './rate-limit.js'

export interface AuthServiceOptions {
  db: Database
  /** 加密 TOTP 密钥用的服务端密钥（AUTH_SECRET） */
  secret: string
  channel: MessageChannel
  /** 后台网站地址，用来拼找回密码与邀请链接 */
  adminUrl: string
  now?: () => Date
  /** 同一 IP 每分钟登录类尝试上限，缺省取 AUTH_POLICY（测试可调大） */
  ipAttemptsPerMinute?: number
  /**
   * Redis（生产必传）：登录限流计数与 TOTP 已用验证码都记在这里，多实例共享。
   * 不传时回退进程内实现（单测与本地开发），口径不变但只在单进程内有效。
   */
  redis?: RateLimitRedis & {
    set(key: string, value: string, options?: { NX?: boolean; EX?: number }): Promise<string | null>
  }
}

/** 请求来源，写进审计。 */
export interface Origin {
  ip: string
  userAgent: string | undefined
  traceId: string
}

export interface MembershipTenant {
  tenantId: string
  tenantName: string
  tenantKind: TenantKind
  roleKey: string
}

/** 会话解析结果：principal 给中间件，renewed 表示需要刷新 Cookie（滑动续期）。 */
export interface ResolvedSession {
  principal: Principal
  session: SessionRow
  renewed: boolean
}

export type LoginOutcome =
  | { status: 'signed_in'; token: string; session: Session }
  | { status: 'two_factor_required'; token: string; expiresAt: Date }

const seconds = (n: number) => n * 1000

/**
 * 认证服务：登录、会话、双因素、二次验证、找回密码、切换租户、角色预览。
 * 密码学原语用 Better Auth（见 crypto.ts）；会话与账号表由本服务管理，接口全部经契约（auth.*）暴露。
 */
export class AuthService {
  readonly #db: Database
  readonly #secret: string
  readonly #channel: MessageChannel
  readonly #adminUrl: string
  readonly #now: () => Date
  readonly #ipLimiter: AsyncFixedWindowLimiter
  readonly #resetLimiter: AsyncFixedWindowLimiter
  readonly #redis: AuthServiceOptions['redis']
  /** 无 Redis 时的 TOTP 已用记录回退（键 → 过期时间戳） */
  readonly #totpUsedMemory = new Map<string, number>()

  constructor(options: AuthServiceOptions) {
    this.#db = options.db
    this.#secret = options.secret
    this.#channel = options.channel
    this.#adminUrl = options.adminUrl.replace(/\/$/, '')
    this.#now = options.now ?? (() => new Date())
    this.#redis = options.redis
    const ipLimit = options.ipAttemptsPerMinute ?? AUTH_POLICY.loginAttemptsPerMinutePerIp
    this.#ipLimiter = options.redis
      ? new RedisFixedWindowLimiter(options.redis, ipLimit, 60_000)
      : new MemoryFixedWindowLimiter(ipLimit, 60_000)
    this.#resetLimiter = options.redis
      ? new RedisFixedWindowLimiter(options.redis, 5, 15 * 60_000)
      : new MemoryFixedWindowLimiter(5, 15 * 60_000)
  }

  get channel() {
    return this.#channel
  }

  /** 后台登录页地址（邀请已有账号时发这个链接） */
  get loginUrl() {
    return `${this.#adminUrl}/login`
  }

  // ───────────────────────── 登录 ─────────────────────────

  async login(identifier: string, password: string, origin: Origin): Promise<LoginOutcome> {
    await this.#limitIp(origin.ip)
    const id = normalizeIdentifier(identifier)
    const user = id ? await this.#findUser(id.kind, id.value) : null
    if (!user?.passwordHash) {
      await burnPasswordCheck(password)
      await this.#audit({
        tenantId: null,
        actorUserId: user?.id ?? null,
        action: 'auth.login.failed',
        after: { reason: 'unknown_account', identifier: maskIdentifier(identifier) },
        ...originFields(origin),
      })
      throw contractError('INVALID_CREDENTIALS')
    }
    this.#assertNotLocked(user)
    if (user.status !== 'active') throw contractError('ACCOUNT_DISABLED')
    if (!(await checkPassword(user.passwordHash, password))) {
      await this.#recordFailure(user, origin, 'wrong_password')
    }

    const tenants = await this.userTenants(user.id)
    if (tenants.length === 0) throw contractError('NOT_A_MEMBER')

    if (user.totpEnabledAt) {
      const token = newToken()
      const expiresAt = new Date(
        this.#now().getTime() + seconds(AUTH_POLICY.twoFactorChallengeSeconds),
      )
      await this.#db.insert(sessions).values({
        userId: user.id,
        tokenHash: sha256(token),
        stage: 'two_factor',
        expiresAt,
        absoluteExpiresAt: expiresAt,
        ip: origin.ip,
        userAgent: origin.userAgent?.slice(0, 300) ?? null,
      })
      return { status: 'two_factor_required', token, expiresAt }
    }
    return this.#completeLogin(user, tenants, origin)
  }

  async verifyTwoFactor(
    challengeToken: string | undefined,
    input: { code: string } | { recoveryCode: string },
    origin: Origin,
  ): Promise<LoginOutcome> {
    await this.#limitIp(origin.ip)
    if (!challengeToken) throw contractError('INVALID_TWO_FACTOR_CODE')
    const [challenge] = await this.#db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.tokenHash, sha256(challengeToken)),
          eq(sessions.stage, 'two_factor'),
          gt(sessions.expiresAt, this.#now()),
        ),
      )
    const user = challenge ? await this.#userById(challenge.userId) : null
    if (!challenge || !user) throw contractError('INVALID_TWO_FACTOR_CODE')
    this.#assertNotLocked(user)
    if (!(await this.#checkSecondFactor(user, input))) {
      await this.#recordFailure(user, origin, 'wrong_two_factor', 'INVALID_TWO_FACTOR_CODE')
    }
    await this.#db.delete(sessions).where(eq(sessions.id, challenge.id))
    const tenants = await this.userTenants(user.id)
    if (tenants.length === 0) throw contractError('NOT_A_MEMBER')
    return this.#completeLogin(user, tenants, origin)
  }

  async #completeLogin(
    user: UserRow,
    tenants: MembershipTenant[],
    origin: Origin,
  ): Promise<LoginOutcome> {
    const tenant = await this.#landingTenant(user, tenants)
    const now = this.#now()
    const token = newToken()
    const [session] = await this.#db
      .insert(sessions)
      .values({
        userId: user.id,
        tokenHash: sha256(token),
        stage: 'active',
        activeTenantId: tenant.tenantId,
        expiresAt: new Date(now.getTime() + seconds(AUTH_POLICY.sessionIdleSeconds)),
        absoluteExpiresAt: new Date(now.getTime() + seconds(AUTH_POLICY.sessionAbsoluteSeconds)),
        ip: origin.ip,
        userAgent: origin.userAgent?.slice(0, 300) ?? null,
      })
      .returning()
    await this.#db
      .update(users)
      .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: now })
      .where(eq(users.id, user.id))
    // 被邀请的成员第一次登录即转为有效成员
    for (const t of tenants) {
      await withTenant(this.#db, t.tenantId, (tx) =>
        tx
          .update(memberships)
          .set({ status: 'active' })
          .where(
            and(
              eq(memberships.tenantId, t.tenantId),
              eq(memberships.userId, user.id),
              eq(memberships.status, 'invited'),
            ),
          ),
      )
    }
    await this.#audit({
      tenantId: tenant.tenantId,
      actorUserId: user.id,
      action: 'auth.login.succeeded',
      after: { twoFactor: user.totpEnabledAt !== null },
      ...originFields(origin),
    })
    const resolved = await this.#resolveRow(session as SessionRow)
    if (!resolved) throw contractError('NOT_A_MEMBER')
    return { status: 'signed_in', token, session: await this.describe(resolved) }
  }

  async #recordFailure(
    user: UserRow,
    origin: Origin,
    reason: string,
    errorKey: 'INVALID_CREDENTIALS' | 'INVALID_TWO_FACTOR_CODE' = 'INVALID_CREDENTIALS',
  ): Promise<never> {
    const [updated] = await this.#db
      .update(users)
      .set({ failedLoginCount: sql`${users.failedLoginCount} + 1` })
      .where(eq(users.id, user.id))
      .returning({ count: users.failedLoginCount })
    const count = updated?.count ?? 0
    const locked = count >= AUTH_POLICY.maxFailedAttempts
    if (locked) {
      await this.#db
        .update(users)
        .set({
          failedLoginCount: 0,
          lockedUntil: new Date(this.#now().getTime() + seconds(AUTH_POLICY.lockSeconds)),
        })
        .where(eq(users.id, user.id))
    }
    await this.#audit({
      tenantId: null,
      actorUserId: user.id,
      action:
        errorKey === 'INVALID_TWO_FACTOR_CODE' ? 'auth.two_factor.failed' : 'auth.login.failed',
      after: { reason, attempt: count },
      ...originFields(origin),
    })
    if (locked) {
      await this.#audit({
        tenantId: null,
        actorUserId: user.id,
        action: 'auth.login.locked',
        after: { lockSeconds: AUTH_POLICY.lockSeconds },
        ...originFields(origin),
      })
      throw contractError('ACCOUNT_LOCKED', { retryAfterSeconds: AUTH_POLICY.lockSeconds })
    }
    throw contractError(errorKey)
  }

  #assertNotLocked(user: UserRow) {
    const now = this.#now().getTime()
    if (user.lockedUntil && user.lockedUntil.getTime() > now) {
      throw contractError('ACCOUNT_LOCKED', {
        retryAfterSeconds: Math.ceil((user.lockedUntil.getTime() - now) / 1000),
      })
    }
  }

  async #limitIp(ip: string) {
    const wait = await this.#ipLimiter.hit(`ip:${ip}`)
    if (wait > 0) throw contractError('RATE_LIMITED', { retryAfterSeconds: wait })
  }

  /**
   * 记下「这个验证码已被这个账号用掉」：首次记入返回 true，已记过返回 false（重放）。
   * 键上带验证码摘要而不是明文；TTL 150 秒覆盖 ±1 个时间窗的最长可接受跨度，到期自动清。
   * 生产记 Redis（多实例共享），无 Redis 时回退进程内表。
   */
  async #claimTotpUse(userId: string, code: string): Promise<boolean> {
    const key = `zj:auth:totp:${userId}:${sha256(code)}`
    if (this.#redis) {
      return (await this.#redis.set(key, '1', { NX: true, EX: 150 })) === 'OK'
    }
    const now = Date.now()
    const until = this.#totpUsedMemory.get(key)
    if (until && until > now) return false
    this.#totpUsedMemory.set(key, now + 150_000)
    if (this.#totpUsedMemory.size > 10_000) {
      for (const [k, v] of this.#totpUsedMemory) if (v <= now) this.#totpUsedMemory.delete(k)
    }
    return true
  }

  async #checkSecondFactor(
    user: UserRow,
    input: { code: string } | { recoveryCode: string },
  ): Promise<boolean> {
    if (!user.totpSecret) return false
    if ('code' in input) {
      const ok = await verifyTotp(await decryptSecret(this.#secret, user.totpSecret), input.code)
      // 防重放：同一账号同一验证码只能成功用一次（窗口内重复提交按失败处理）
      return ok && (await this.#claimTotpUse(user.id, input.code))
    }
    const digest = recoveryDigest(input.recoveryCode)
    if (!user.recoveryCodes.includes(digest)) return false
    // 恢复码一次性：用掉即删（条件更新，防并发重复使用）
    const consumed = await this.#db
      .update(users)
      .set({ recoveryCodes: sql`array_remove(${users.recoveryCodes}, ${digest})` })
      .where(and(eq(users.id, user.id), sql`${digest} = any(${users.recoveryCodes})`))
      .returning({ id: users.id })
    return consumed.length === 1
  }

  // ───────────────────────── 会话 ─────────────────────────

  /** 按 Cookie 里的令牌解析会话；无效、过期、成员资格失效都返回 null。 */
  async resolve(token: string | undefined): Promise<ResolvedSession | null> {
    if (!token || token.length > 128) return null
    const now = this.#now()
    const [row] = await this.#db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.tokenHash, sha256(token)),
          eq(sessions.stage, 'active'),
          gt(sessions.expiresAt, now),
          gt(sessions.absoluteExpiresAt, now),
        ),
      )
    if (!row) return null
    const resolved = await this.#resolveRow(row)
    if (!resolved) {
      await this.#db.delete(sessions).where(eq(sessions.id, row.id))
      return null
    }
    // 滑动续期：距上次续期超过阈值才写库，不超过绝对有效期
    if (now.getTime() - row.lastSeenAt.getTime() > seconds(AUTH_POLICY.sessionRenewAfterSeconds)) {
      const expiresAt = new Date(
        Math.min(
          now.getTime() + seconds(AUTH_POLICY.sessionIdleSeconds),
          row.absoluteExpiresAt.getTime(),
        ),
      )
      await this.#db
        .update(sessions)
        .set({ lastSeenAt: now, expiresAt })
        .where(eq(sessions.id, row.id))
      return { ...resolved, session: { ...row, lastSeenAt: now, expiresAt }, renewed: true }
    }
    return resolved
  }

  /**
   * 实时通道定期复核：会话仍有效、仍在同一租户（被踢下线、登出、停用、切换租户都会变 false）。
   * 只读不续期——开着的推送连接不应让会话永不过期。
   */
  async isActive(sessionId: string, tenantId: string): Promise<boolean> {
    const now = this.#now()
    const [row] = await this.#db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(
          eq(sessions.id, sessionId),
          eq(sessions.stage, 'active'),
          eq(sessions.activeTenantId, tenantId),
          gt(sessions.expiresAt, now),
          gt(sessions.absoluteExpiresAt, now),
        ),
      )
    return Boolean(row)
  }

  async #resolveRow(row: SessionRow): Promise<ResolvedSession | null> {
    if (!row.activeTenantId) return null
    const tenantId = row.activeTenantId
    const user = await this.#userById(row.userId)
    if (user?.status !== 'active') return null
    return withTenant(this.#db, tenantId, async (tx) => {
      const tenant = await readTenant(tx, tenantId)
      if (!tenant) return null
      const [membership] = await tx
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.tenantId, tenantId),
            eq(memberships.userId, row.userId),
            eq(memberships.status, 'active'),
            isNull(memberships.deletedAt),
          ),
        )
      let roleKey = membership?.roleKey
      let dataScopeRaw: unknown = membership?.dataScope
      let onBehalf = false
      if (!membership) {
        // 平台成员代客户进入：不是这个单位的成员，按平台角色代入客户角色
        if (tenant.kind !== 'customer') return null
        const platform = await this.platformRole(row.userId)
        if (!platform) return null
        roleKey = AuthService.actingRoleFor(platform.roleKey)
        dataScopeRaw = { kind: 'all', projectIds: [], regions: [] }
        onBehalf = true
      }
      const role = await resolveRole(tx, tenant, roleKey as string)
      if (!role) return null
      const preview = row.previewRoleKey ? await resolveRole(tx, tenant, row.previewRoleKey) : null
      const acting = preview ?? role
      const principal: Principal = {
        userId: row.userId,
        tenantId,
        sessionId: row.id,
        roleKey: role.key,
        permissions: new Set(effectivePermissions(acting, tenant)),
        features: new Set<Feature>(['core', ...tenant.features]),
        dataScope: parseDataScope(dataScopeRaw),
        previewRoleKey: preview?.key ?? null,
        activeProjectId: row.activeProjectId ?? null,
        stepUpAt: row.stepUpAt,
        onBehalf,
      }
      return { principal, session: row, renewed: false }
    })
  }

  /** 组装契约里的 Session（给前端）：账号、租户、可切换租户、角色、生效权限、数据范围、预览。 */
  async describe(resolved: ResolvedSession): Promise<Session> {
    const { principal, session } = resolved
    const user = await this.#userById(principal.userId)
    if (!user) throw contractError('UNAUTHENTICATED')
    const tenants = await this.userTenants(principal.userId)
    const platform = await this.platformRole(principal.userId)
    const platformTenant = platform
      ? tenants.find((t) => t.tenantId === platform.tenantId)
      : undefined
    const { tenant, role, preview, access } = await withTenant(
      this.#db,
      principal.tenantId,
      async (tx) => {
        const tenant = (await readTenant(tx, principal.tenantId)) as TenantInfo
        const role = await resolveRole(tx, tenant, principal.roleKey)
        const preview = principal.previewRoleKey
          ? await resolveRole(tx, tenant, principal.previewRoleKey)
          : null
        const access = await this.#accessView(tx, principal, user.lastProjectId)
        return { tenant, role, preview, access }
      },
    )
    const stepUpUntil = principal.stepUpAt
      ? new Date(principal.stepUpAt.getTime() + seconds(AUTH_POLICY.stepUpSeconds))
      : null
    return {
      user: {
        id: user.id,
        displayName: user.displayName,
        email: user.email,
        phone: user.phone,
        twoFactorEnabled: user.totpEnabledAt !== null,
      },
      tenant: { id: tenant.id, name: tenant.name, kind: tenant.kind },
      tenants: [
        ...tenants.map((t) => ({ id: t.tenantId, name: t.tenantName, kind: t.tenantKind })),
        ...(principal.onBehalf ? [{ id: tenant.id, name: tenant.name, kind: tenant.kind }] : []),
      ],
      platform:
        platform && platformTenant
          ? {
              tenantId: platform.tenantId,
              tenantName: platformTenant.tenantName,
              role: {
                key: platform.roleKey,
                name: ROLE_TEMPLATE_BY_KEY.get(platform.roleKey)?.name ?? platform.roleKey,
              },
            }
          : null,
      onBehalf: principal.onBehalf === true,
      role: { key: principal.roleKey, name: role?.name ?? principal.roleKey },
      permissions: [...principal.permissions].sort(),
      features: [...principal.features].sort(),
      dataScope: principal.dataScope,
      access,
      preview: preview ? { key: preview.key, name: preview.name } : null,
      stepUpValidUntil: stepUpUntil && stepUpUntil > this.#now() ? stepUpUntil.toISOString() : null,
      expiresAt: session.expiresAt.toISOString(),
    }
  }

  /**
   * 访问视图（二期 2B）：当前层、能不能回系统、数据范围内可进入的项目、登录落地层。
   * - 系统级账号：落地永远是系统层（有平台身份的账号落地在平台总控，见 #landingTenant；
   *   当前层由会话的 active_project_id 决定）。
   * - 只有项目级权限的账号：canEnterSystem=false，永远算在项目层；没显式进入项目时，
   *   用登录落地项目（上次进入的、否则唯一/第一个）作为当前项目。
   * 项目列表只含数据范围内的项目，最多 ACCESS_PROJECT_LIMIT 个（完整列表走 project.list）。
   */
  async #accessView(
    tx: Transaction,
    principal: Principal,
    lastProjectId: string | null,
  ): Promise<AccessView> {
    const rows = await tx
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(
        and(
          eq(projects.tenantId, principal.tenantId),
          isNull(projects.deletedAt),
          projectScopeCondition({ ...principal.dataScope, userId: principal.userId }),
        ),
      )
      .orderBy(asc(projects.name), asc(projects.id))
      .limit(ACCESS_PROJECT_LIMIT)
    const canEnterSystem = hasSystemAccess(principal.permissions)
    const ids = new Set(rows.map((r) => r.id))
    const remembered = lastProjectId && ids.has(lastProjectId) ? lastProjectId : null
    const landingProjectId = remembered ?? rows[0]?.id ?? null
    const landing: AccessView['landing'] = canEnterSystem
      ? { kind: 'system' }
      : landingProjectId
        ? { kind: 'project', projectId: landingProjectId }
        : null
    const stored =
      principal.activeProjectId && ids.has(principal.activeProjectId)
        ? principal.activeProjectId
        : null
    const activeProjectId = canEnterSystem ? stored : (stored ?? landingProjectId)
    return {
      level: activeProjectId ? 'project' : canEnterSystem ? 'system' : 'project',
      canEnterSystem,
      activeProjectId,
      projects: rows.map((row) => ({
        id: row.id,
        name: row.name,
        // 角色预览期间权限取自被预览的角色，这里也保持一致
        roleKey: principal.previewRoleKey ?? principal.roleKey,
      })),
      landing,
    }
  }

  /**
   * 进入项目（二期 2B）：项目必须存在且在数据范围内，否则 PROJECT_ACCESS_DENIED（403）。
   * 会话记住当前项目；账号记住「上次进入的项目」，下次登录优先落到这里。
   */
  async enterProject(principal: Principal, projectId: string, origin: Origin): Promise<Session> {
    if (!principal.sessionId) throw contractError('UNAUTHENTICATED')
    const [project] = await withTenant(this.#db, principal.tenantId, (tx) =>
      tx
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(
          and(
            eq(projects.tenantId, principal.tenantId),
            eq(projects.id, projectId),
            isNull(projects.deletedAt),
            projectScopeCondition({ ...principal.dataScope, userId: principal.userId }),
          ),
        ),
    )
    if (!project) throw contractError('PROJECT_ACCESS_DENIED', { projectId })
    const [row] = await this.#db
      .update(sessions)
      .set({ activeProjectId: projectId })
      .where(eq(sessions.id, principal.sessionId))
      .returning()
    const resolved = row ? await this.#resolveRow(row) : null
    if (!resolved) throw contractError('NOT_A_MEMBER')
    await this.#db
      .update(users)
      .set({ lastProjectId: projectId })
      .where(eq(users.id, principal.userId))
    await this.#audit({
      tenantId: principal.tenantId,
      actorUserId: principal.userId,
      action: 'auth.project.entered',
      targetType: 'project',
      targetId: projectId,
      targetLabel: project.name,
      before: { projectId: principal.activeProjectId },
      after: { projectId },
      ...originFields(origin),
    })
    return this.describe(resolved)
  }

  /** 返回系统层：只有拥有系统级权限点的账号可以；项目管理员收到 SYSTEM_ACCESS_DENIED（403）。 */
  async enterSystem(principal: Principal, origin: Origin): Promise<Session> {
    if (!hasSystemAccess(principal.permissions)) throw contractError('SYSTEM_ACCESS_DENIED')
    if (!principal.sessionId) throw contractError('UNAUTHENTICATED')
    const [row] = await this.#db
      .update(sessions)
      .set({ activeProjectId: null })
      .where(eq(sessions.id, principal.sessionId))
      .returning()
    const resolved = row ? await this.#resolveRow(row) : null
    if (!resolved) throw contractError('NOT_A_MEMBER')
    await this.#audit({
      tenantId: principal.tenantId,
      actorUserId: principal.userId,
      action: 'auth.system.entered',
      before: { projectId: principal.activeProjectId },
      ...originFields(origin),
    })
    return this.describe(resolved)
  }

  async logout(principal: Principal, origin: Origin): Promise<void> {
    if (principal.sessionId) {
      await this.#db.delete(sessions).where(eq(sessions.id, principal.sessionId))
    }
    await this.#audit({
      tenantId: principal.tenantId,
      actorUserId: principal.userId,
      action: 'auth.logout',
      ...originFields(origin),
    })
  }

  /**
   * 登录落地：有平台身份（平台超级管理员或任何其他平台角色）→ 一律落平台总控的系统层，
   * 不管上次用过哪个客户单位；进客户单位/项目由用户自己选。没有平台身份时：
   * 属于客户单位的账号 → 上次使用的客户单位（还是成员时），没有记录则第一个客户单位；
   * 只有项目级权限的账号在访问视图里落到自己的项目层。上次记录指向代客户进入的单位
   * （不是成员）时不算，按没有记录处理。
   */
  async #landingTenant(user: UserRow, tenants: MembershipTenant[]): Promise<MembershipTenant> {
    const platform = await this.platformRole(user.id)
    const platformTenant = platform
      ? tenants.find((t) => t.tenantId === platform.tenantId)
      : undefined
    if (platformTenant) return platformTenant
    const own = tenants.filter((t) => t.tenantKind !== 'platform')
    const last = user.lastTenantId ? own.find((t) => t.tenantId === user.lastTenantId) : undefined
    if (last) return last
    const customer = own.find((t) => t.tenantKind === 'customer') ?? own[0]
    if (customer) return customer
    return tenants.find((t) => t.tenantKind === 'platform') ?? (tenants[0] as MembershipTenant)
  }

  /** 账号在平台方租户里的有效角色（SECURITY DEFINER 函数 app_user_platform_role）；不是平台成员为 null */
  async platformRole(userId: string): Promise<{ tenantId: string; roleKey: string } | null> {
    const result = await this.#db.execute<{ tenant_id: string; role_key: string }>(
      sql`select * from app_user_platform_role(${userId}::uuid)`,
    )
    const row = result.rows[0]
    return row ? { tenantId: row.tenant_id, roleKey: row.role_key } : null
  }

  /**
   * 平台成员进入一个自己不是成员的客户单位时，按平台角色代入的客户角色：
   * 平台超级管理员 → 客户管理员；其余平台角色 → 只读查看。全程记审计（auth.tenant.entered）。
   */
  static actingRoleFor(platformRoleKey: string): string {
    return platformRoleKey === 'platform.superadmin' ? 'tenant.admin' : 'tenant.viewer'
  }

  /** 账号有效成员资格所在的租户（唯一的跨租户读，走 SECURITY DEFINER 函数 app_user_tenants）。 */
  async userTenants(userId: string): Promise<MembershipTenant[]> {
    const result = await this.#db.execute<{
      tenant_id: string
      tenant_name: string
      tenant_kind: string
      role_key: string
    }>(sql`select * from app_user_tenants(${userId}::uuid)`)
    return result.rows.map((r) => ({
      tenantId: r.tenant_id,
      tenantName: r.tenant_name,
      tenantKind: r.tenant_kind as TenantKind,
      roleKey: r.role_key,
    }))
  }

  async switchTenant(principal: Principal, tenantId: string, origin: Origin) {
    const tenants = await this.userTenants(principal.userId)
    const member = tenants.find((t) => t.tenantId === tenantId)
    let onBehalf = false
    if (!member) {
      // 平台成员可以进入任一客户单位（代客户操作）：先在平台方事务里确认这个单位存在且是客户
      const platform = await this.platformRole(principal.userId)
      const target = platform
        ? await withTenant(this.#db, platform.tenantId, async (tx) => {
            const r = await tx.execute<{ id: string; kind: string }>(
              sql`select id, kind from app_platform_tenant(${tenantId}::uuid)`,
            )
            return r.rows[0]
          })
        : undefined
      if (target?.kind !== 'customer') throw contractError('NOT_A_MEMBER')
      onBehalf = true
    }
    if (!principal.sessionId) throw contractError('NOT_A_MEMBER')
    const [row] = await this.#db
      .update(sessions)
      .set({
        activeTenantId: tenantId,
        // 换单位必然换项目：当前项目清零，账号记住的「上次进入的项目」保留（落地时会校验范围）
        activeProjectId: null,
        previewRoleKey: null,
        stepUpAt: null,
      })
      .where(eq(sessions.id, principal.sessionId))
      .returning()
    const resolved = row ? await this.#resolveRow(row) : null
    if (!resolved) throw contractError('NOT_A_MEMBER')
    // 记住上次使用的客户单位（登录落地用）；平台方租户不记
    if (member?.tenantKind !== 'platform')
      await this.#db
        .update(users)
        .set({ lastTenantId: tenantId })
        .where(eq(users.id, principal.userId))
    await this.#audit({
      tenantId,
      actorUserId: principal.userId,
      action: onBehalf ? 'auth.tenant.entered' : 'auth.tenant.switched',
      onBehalf,
      before: { tenantId: principal.tenantId },
      after: { tenantId },
      ...originFields(origin),
    })
    return this.describe(resolved)
  }

  // ───────────────────────── 二次验证 ─────────────────────────

  async stepUp(
    principal: Principal,
    input: { code: string } | { password: string },
    origin: Origin,
  ): Promise<Date> {
    await this.#limitIp(origin.ip)
    const user = await this.#userById(principal.userId)
    if (!user || !principal.sessionId) throw contractError('UNAUTHENTICATED')
    this.#assertNotLocked(user)
    if ('code' in input) {
      if (!(await this.#checkSecondFactor(user, input))) {
        await this.#recordFailure(user, origin, 'step_up_code', 'INVALID_TWO_FACTOR_CODE')
      }
    } else {
      // 开了双因素的账号必须用动态验证码做二次验证
      if (user.totpEnabledAt || !user.passwordHash) throw contractError('INVALID_CREDENTIALS')
      if (!(await checkPassword(user.passwordHash, input.password))) {
        await this.#recordFailure(user, origin, 'step_up_password')
      }
    }
    const now = this.#now()
    await this.#db
      .update(sessions)
      .set({ stepUpAt: now })
      .where(eq(sessions.id, principal.sessionId))
    await this.#audit({
      tenantId: principal.tenantId,
      actorUserId: principal.userId,
      action: 'auth.step_up.succeeded',
      after: { method: 'code' in input ? 'totp' : 'password' },
      ...originFields(origin),
    })
    return new Date(now.getTime() + seconds(AUTH_POLICY.stepUpSeconds))
  }

  // ───────────────────────── 双因素 ─────────────────────────

  async setupTwoFactor(principal: Principal) {
    const user = await this.#userById(principal.userId)
    if (!user) throw contractError('UNAUTHENTICATED')
    const secret = newTotpSecret()
    await this.#db
      .update(users)
      .set({ totpPendingSecret: await encryptSecret(this.#secret, secret) })
      .where(eq(users.id, user.id))
    return { secret, otpauthUrl: totpUrl(secret, user.email ?? user.phone ?? user.id) }
  }

  async enableTwoFactor(principal: Principal, code: string, origin: Origin) {
    const user = await this.#userById(principal.userId)
    if (!user?.totpPendingSecret) throw contractError('INVALID_TWO_FACTOR_CODE')
    const secret = await decryptSecret(this.#secret, user.totpPendingSecret)
    if (!(await verifyTotp(secret, code))) throw contractError('INVALID_TWO_FACTOR_CODE')
    // 注：开通确认只是持有证明，不算一次认证使用，不占防重放记录；
    // 否则开通后同一时间窗内紧接着的首次登录会被误拦。防重放只管认证路径（见 #checkSecondFactor）。
    const codes = newRecoveryCodes(AUTH_POLICY.recoveryCodeCount)
    await this.#db
      .update(users)
      .set({
        totpSecret: user.totpPendingSecret,
        totpPendingSecret: null,
        totpEnabledAt: this.#now(),
        recoveryCodes: codes.map(recoveryDigest),
      })
      .where(eq(users.id, user.id))
    await this.#audit({
      tenantId: principal.tenantId,
      actorUserId: principal.userId,
      action: 'auth.two_factor.enabled',
      ...originFields(origin),
    })
    return codes
  }

  async disableTwoFactor(principal: Principal, origin: Origin) {
    const user = await this.#userById(principal.userId)
    if (!user?.totpEnabledAt) throw contractError('TWO_FACTOR_NOT_ENABLED')
    await this.#db
      .update(users)
      .set({ totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, recoveryCodes: [] })
      .where(eq(users.id, user.id))
    await this.#audit({
      tenantId: principal.tenantId,
      actorUserId: principal.userId,
      action: 'auth.two_factor.disabled',
      ...originFields(origin),
    })
  }

  // ───────────────────────── 找回密码 ─────────────────────────

  async requestPasswordReset(identifier: string, origin: Origin): Promise<void> {
    await this.#limitIp(origin.ip)
    const id = normalizeIdentifier(identifier)
    // 同一账号 15 分钟内最多 5 封，超出静默丢弃（结果一律"已受理"，不泄露账号是否存在）
    if (!id || (await this.#resetLimiter.hit(`${id.kind}:${id.value}`)) > 0) return
    const user = await this.#findUser(id.kind, id.value)
    if (user?.status !== 'active') return
    const link = await this.issueSetPasswordLink(user.id)
    await this.#channel.send({ kind: 'password_reset', to: id.value, link })
    await this.#audit({
      tenantId: null,
      actorUserId: user.id,
      action: 'auth.password.reset_requested',
      ...originFields(origin),
    })
  }

  /** 生成一次性设置密码链接（找回密码与邀请共用）。 */
  async issueSetPasswordLink(userId: string, tx: Database | Transaction = this.#db) {
    const token = newToken()
    await tx.insert(passwordResetTokens).values({
      userId,
      tokenHash: sha256(token),
      expiresAt: new Date(this.#now().getTime() + seconds(AUTH_POLICY.resetTokenSeconds)),
    })
    return `${this.#adminUrl}/reset-password?token=${encodeURIComponent(token)}`
  }

  async resetPassword(token: string, newPassword: string, origin: Origin): Promise<void> {
    await this.#limitIp(origin.ip)
    const [row] = await this.#db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.tokenHash, sha256(token)),
          isNull(passwordResetTokens.usedAt),
          gt(passwordResetTokens.expiresAt, this.#now()),
        ),
      )
    const user = row ? await this.#userById(row.userId) : null
    if (!row || !user) throw contractError('INVALID_RESET_TOKEN')
    const rules = checkPasswordStrength(
      newPassword,
      [user.email, user.phone].filter((v): v is string => v !== null),
    )
    if (rules.length > 0) throw contractError('WEAK_PASSWORD', { rules })
    const used = await this.#db
      .update(passwordResetTokens)
      .set({ usedAt: this.#now() })
      .where(and(eq(passwordResetTokens.id, row.id), isNull(passwordResetTokens.usedAt)))
      .returning({ id: passwordResetTokens.id })
    if (used.length !== 1) throw contractError('INVALID_RESET_TOKEN')
    await this.#db
      .update(users)
      .set({
        passwordHash: await hashPassword(newPassword),
        failedLoginCount: 0,
        lockedUntil: null,
      })
      .where(eq(users.id, user.id))
    // 改密后所有会话下线
    await this.#db.delete(sessions).where(eq(sessions.userId, user.id))
    await this.#audit({
      tenantId: null,
      actorUserId: user.id,
      action: 'auth.password.reset',
      ...originFields(origin),
    })
  }

  // ───────────────────────── 角色视角预览 ─────────────────────────

  async startPreview(principal: Principal, roleKey: string, origin: Origin) {
    if (!principal.sessionId) throw contractError('UNAUTHENTICATED')
    const sessionId = principal.sessionId
    const role = await withTenant(this.#db, principal.tenantId, async (tx) => {
      const tenant = await readTenant(tx, principal.tenantId)
      return tenant ? resolveRole(tx, tenant, roleKey) : null
    })
    if (!role) throw contractError('ROLE_NOT_FOUND', { roleKey })
    const [row] = await this.#db
      .update(sessions)
      .set({ previewRoleKey: role.key })
      .where(eq(sessions.id, sessionId))
      .returning()
    await this.#audit({
      tenantId: principal.tenantId,
      actorUserId: principal.userId,
      action: 'auth.preview.started',
      targetType: 'role',
      targetId: role.key,
      targetLabel: role.name,
      ...originFields(origin),
    })
    const resolved = row ? await this.#resolveRow(row) : null
    if (!resolved) throw contractError('UNAUTHENTICATED')
    return this.describe(resolved)
  }

  async stopPreview(principal: Principal, origin: Origin) {
    if (!principal.sessionId) throw contractError('UNAUTHENTICATED')
    const [row] = await this.#db
      .update(sessions)
      .set({ previewRoleKey: null })
      .where(eq(sessions.id, principal.sessionId))
      .returning()
    if (principal.previewRoleKey) {
      await this.#audit({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: 'auth.preview.stopped',
        targetType: 'role',
        targetId: principal.previewRoleKey,
        ...originFields(origin),
      })
    }
    const resolved = row ? await this.#resolveRow(row) : null
    if (!resolved) throw contractError('UNAUTHENTICATED')
    return this.describe(resolved)
  }

  // ───────────────────────── 内部 ─────────────────────────

  async #findUser(kind: 'email' | 'phone', value: string): Promise<UserRow | null> {
    const [row] = await this.#db
      .select()
      .from(users)
      .where(and(eq(kind === 'email' ? users.email : users.phone, value), isNull(users.deletedAt)))
    return row ?? null
  }

  async #userById(id: string): Promise<UserRow | null> {
    const [row] = await this.#db
      .select()
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
    return row ?? null
  }

  async #audit(entry: AuditEntry) {
    if (entry.tenantId) {
      await withTenant(this.#db, entry.tenantId, (tx) => appendAudit(tx, entry))
    } else {
      await this.#db.transaction((tx) => appendAudit(tx, entry))
    }
  }
}

export function originFields(origin: Origin) {
  return { ip: origin.ip, userAgent: origin.userAgent, traceId: origin.traceId }
}

/** 审计里不存完整登录标识：手机号留前三后四，邮箱只留首字母与域名。 */
export function maskIdentifier(raw: string): string {
  const value = raw.trim().slice(0, 254)
  if (value.includes('@')) {
    const [local = '', domain = ''] = value.split('@')
    return `${local.slice(0, 1)}***@${domain}`
  }
  return value.length >= 7 ? `${value.slice(0, 3)}****${value.slice(-4)}` : '***'
}

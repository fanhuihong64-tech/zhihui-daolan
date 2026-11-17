import { randomInt } from 'node:crypto'
import {
  type AuditEvent,
  CUSTOMIZE_TEMPLATES,
  DEFAULT_DEVICE_NAMING,
  DEVICE_ONLINE_WINDOW_SECONDS,
  type DeviceType,
  type PlatformCertificate,
  type PlatformCustomer,
  type PlatformCustomerAdmin,
  type PlatformCustomerDetail,
  type PlatformCustomerMember,
  type PlatformOverview,
  type PlatformProjectCreated,
  type PlatformSystem,
  type PlatformTemplate,
  type Project,
  type ProjectCover,
  type ProjectProgress,
  type ProjectSummary,
  ROLE_TEMPLATE_BY_KEY,
} from '@zhijing/contract'
import {
  and,
  appendToOutbox,
  asc,
  type Database,
  deviceTypes,
  eq,
  inArray,
  isNotNull,
  isNull,
  MIGRATIONS_TABLE,
  normalizeIdentifier,
  platformSettings,
  platformTemplates,
  projects,
  spaces,
  sql,
  type Transaction,
  withTenant,
} from '@zhijing/db'
import { appendAudit } from '../../auth/access.js'
import { hashPassword } from '../../auth/crypto.js'
import { contractError } from '../../auth/errors.js'
import type { ProjectScope } from '../../context.js'
import { buildEvent } from '../../events.js'
import { projectScopeCondition } from '../project/repository.pg.js'
import { seedPresetPoiTypes } from '../space/poi-type-presets.js'
import { attachProjectToCustomer } from './attach.pg.js'
import { CERT_ALERT_DAYS, type CertificateMonitor } from './certificate.js'
import {
  projectCodeFromName,
  randomSlugTail,
  shortNameFromName,
  slugFromName,
  suffixedCode,
} from './codes.js'

export { shortNameFromName }

/** 调用者：平台接口要求当前会话租户是平台方 */
export interface PlatformActor {
  tenantId: string
  userId: string
  scope?: ProjectScope | undefined
  ip?: string | undefined
  userAgent?: string | undefined
  traceId?: string | undefined
}

export interface PlatformServiceOptions {
  db: Database
  version: string
  /** Edge 朗读边车地址（TTS_EDGE_URL）；null = 没配 */
  ttsEdgeUrl: string | null
  /** STORAGE_DRIVER 等，用于系统页展示 */
  storageEnv: NodeJS.ProcessEnv
  /** 对外证书（读不到就是 unknown，不影响系统状态页打开） */
  certificate: CertificateMonitor
  /** 证书到期提醒写入失败只记日志，不影响页面 */
  log?: { warn: (obj: object, message: string) => void } | undefined
  fetch?: typeof fetch
  now?: () => Date
}

const UNIQUE_VIOLATION = '23505'
const INSUFFICIENT_PRIVILEGE = '42501'
/** 证书到期提醒的「已发过」标记：按到期日记，同一张证书只发一次 */
const CERT_REMINDER_KEY = 'system.certificate.reminder'

function pgCode(error: unknown): string | undefined {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return undefined
}

/** 撞到的唯一索引名（drizzle 会包一层，沿 cause 链找） */
function uniqueConstraint(error: unknown): string | undefined {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    const constraint = (e as { constraint?: unknown }).constraint
    if (typeof constraint === 'string') return constraint
  }
  return undefined
}

/** 自动编号撞名的重试上限：先加 -2/-3…，再退回随机尾巴 */
const MAX_NAMED_ATTEMPTS = 8

const PASSWORD_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

function passwordChar(alphabet: string): string {
  return alphabet[randomInt(alphabet.length)] ?? 'x'
}

/** 一次性初始密码：16 位，大小写与数字各至少一个；只在返回结果里出现一次，不写日志 */
function generatePassword(): string {
  const chars = [
    passwordChar('ABCDEFGHJKLMNPQRSTUVWXYZ'),
    passwordChar('abcdefghijkmnopqrstuvwxyz'),
    passwordChar('23456789'),
  ]
  while (chars.length < 16) chars.push(passwordChar(PASSWORD_LETTERS))
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1)
    const a = chars[i] as string
    chars[i] = chars[j] as string
    chars[j] = a
  }
  return chars.join('')
}

/**
 * 平台的两个审计动作（契约 AUDIT_ACTIONS 与后台审计标签里都已登记）。
 */
const PLATFORM_PROJECT_CREATED: AuditEvent['action'] = 'platform.project.created'
const PLATFORM_CUSTOMER_ADMIN_ADDED: AuditEvent['action'] = 'platform.customer.admin_added'

type NormalizedIdentifier = { kind: 'email' | 'phone'; value: string }

/**
 * 给客户加一个管理员成员资格：已有账号只加成员资格、不改密码；
 * 新账号没给密码时生成一次性密码（随结果返回一次，不入库明文）。
 */
async function ensureMember(
  tx: Transaction,
  input: {
    tenantId: string
    invitedBy: string
    identifier: NormalizedIdentifier
    displayName?: string | undefined
    password?: string | undefined
  },
): Promise<{ userId: string; created: boolean; generatedPassword: string | null }> {
  const column = input.identifier.kind === 'email' ? sql`email` : sql`phone`
  const existing = await tx.execute<{ id: string }>(
    sql`select id from users where ${column} = ${input.identifier.value}`,
  )
  const found = existing.rows[0]?.id
  if (found) {
    await tx.execute(
      sql`insert into memberships (tenant_id, user_id, role_key, status, invited_by)
          values (${input.tenantId}, ${found}, 'tenant.admin', 'active', ${input.invitedBy})
          on conflict (tenant_id, user_id)
          do update set role_key = 'tenant.admin', status = 'active'`,
    )
    return { userId: found, created: false, generatedPassword: null }
  }
  const secret = input.password ?? generatePassword()
  const passwordHash = await hashPassword(secret)
  const inserted = await tx.execute<{ id: string }>(
    sql`insert into users (${column}, display_name, password_hash)
        values (${input.identifier.value}, ${input.displayName?.trim() || '管理员'}, ${passwordHash})
        returning id`,
  )
  const userId = inserted.rows[0]?.id as string
  await tx.execute(
    sql`insert into memberships (tenant_id, user_id, role_key, status, invited_by)
        values (${input.tenantId}, ${userId}, 'tenant.admin', 'active', ${input.invitedBy})`,
  )
  return { userId, created: true, generatedPassword: input.password ? null : secret }
}

/** 在客户租户事务里建项目并生成预置点位类型；短码不给就生成，同客户内撞了换一个重试 */
async function createProjectRow(
  tx: Transaction,
  input: {
    tenantId: string
    name: string
    code?: string | undefined
    shortName?: string | undefined
    kind: Project['kind']
    createdBy: string
  },
): Promise<{ id: string; code: string; shortName: string | null }> {
  let code = input.code
  if (!code) {
    const base = projectCodeFromName(input.name)
    const candidates = Array.from({ length: MAX_NAMED_ATTEMPTS }, (_, i) =>
      suffixedCode(base, i + 1, 32),
    )
    candidates.push(`P-${randomSlugTail().toUpperCase()}`, `P-${randomSlugTail().toUpperCase()}`)
    for (const candidate of candidates) {
      const hit = await tx.execute<{ ok: number }>(
        sql`select 1 as ok from projects
            where tenant_id = ${input.tenantId} and code = ${candidate} and deleted_at is null`,
      )
      if (!hit.rows[0]) {
        code = candidate
        break
      }
    }
    if (!code) throw contractError('INTERNAL_ERROR')
  }
  const shortName = input.shortName ?? shortNameFromName(input.name)
  const [row] = await tx
    .insert(projects)
    .values({
      tenantId: input.tenantId,
      name: input.name,
      code,
      shortName,
      kind: input.kind,
      status: 'active',
      createdBy: input.createdBy,
    })
    .returning({ id: projects.id, code: projects.code, shortName: projects.shortName })
  if (!row) throw contractError('INTERNAL_ERROR')
  await seedPresetPoiTypes(tx, input.tenantId, row.id)
  return row
}

const num = (v: unknown) => Number(v ?? 0)
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null)

type Row = Record<string, unknown>

/**
 * 平台层服务（后台第二版）：平台总控的跨客户汇总与开户、平台目录（设备类型、命名规则、模板库），
 * 以及项目层的「修改项目」与「工作台进度」。
 *
 * 跨客户读一律在平台方租户的事务里调用 SECURITY DEFINER 函数 app_platform_*（ADR-008）：
 * 函数体先校验 app_current_tenant_is_platform()，客户租户的事务里调用直接被拒（42501 → PLATFORM_ONLY）。
 */
export class PlatformService {
  readonly #db: Database
  readonly #opts: PlatformServiceOptions
  readonly #now: () => Date

  constructor(options: PlatformServiceOptions) {
    this.#db = options.db
    this.#opts = options
    this.#now = options.now ?? (() => new Date())
  }

  /** 在平台方租户事务里执行；当前租户不是平台方时 PLATFORM_ONLY */
  async #asPlatform<T>(actor: PlatformActor, fn: (tx: Transaction) => Promise<T>): Promise<T> {
    try {
      return await withTenant(this.#db, actor.tenantId, async (tx) => {
        const check = await tx.execute<{ ok: boolean }>(
          sql`select app_current_tenant_is_platform() as ok`,
        )
        if (!check.rows[0]?.ok) throw contractError('PLATFORM_ONLY')
        return fn(tx)
      })
    } catch (error) {
      if (pgCode(error) === INSUFFICIENT_PRIVILEGE) throw contractError('PLATFORM_ONLY')
      throw error
    }
  }

  // ───────────────────────── 总控 ─────────────────────────

  async #voiceStatus(): Promise<PlatformOverview['voice']> {
    const url = this.#opts.ttsEdgeUrl
    if (!url) return { configured: false, reachable: null, detail: '没有配置朗读服务地址' }
    try {
      const res = await (this.#opts.fetch ?? fetch)(`${url.replace(/\/$/, '')}/healthz`, {
        signal: AbortSignal.timeout(2000),
      })
      return res.ok
        ? { configured: true, reachable: true, detail: '朗读服务正常' }
        : { configured: true, reachable: false, detail: `朗读服务返回 ${res.status}` }
    } catch {
      return { configured: true, reachable: false, detail: '朗读服务连不上' }
    }
  }

  /**
   * 平台总览的项目行：app_platform_projects() 给数字，pendingPublish 由水位函数单独给
   * （SECURITY DEFINER；客户租户里调用会被拒，只能平台方在平台事务里用）。
   */
  async #platformProjects(tx: Transaction): Promise<Row[]> {
    const rows = (await tx.execute<Row>(sql`select * from app_platform_projects()`)).rows
    const pendingRows = (
      await tx.execute<{ project_id: string; pending: boolean }>(
        sql`select project_id, pending from app_platform_publish_pending()`,
      )
    ).rows
    const pendingById = new Map(pendingRows.map((row) => [String(row.project_id), row.pending]))
    return rows.map((row) => ({
      ...row,
      publish_pending: pendingById.get(String(row.id)) ?? false,
    }))
  }

  async overview(actor: PlatformActor): Promise<PlatformOverview> {
    const [counts, voice] = await Promise.all([
      this.#asPlatform(actor, async (tx) => {
        const customers = (await tx.execute<Row>(sql`select * from app_platform_customers()`)).rows
        const list = await this.#platformProjects(tx)
        return {
          customers: customers.length,
          projects: list.length,
          devices: customers.reduce((s, r) => s + num(r.devices), 0),
          devicesOnline: customers.reduce((s, r) => s + num(r.devices_online), 0),
          pendingPublish: list.filter((r) => pending(r)).length,
        }
      }),
      this.#voiceStatus(),
    ])
    // 总览是平台上的人登录后的第一页：顺手检查一次证书（结果有缓存），
    // 让 14 天内到期这件事在没人打开系统状态页时也能提醒到；不阻塞总览返回
    void this.#watchCertificate(actor).catch((error: unknown) =>
      this.#opts.log?.warn({ err: error }, '证书检查失败'),
    )
    return {
      ...counts,
      devicesOffline: Math.max(0, counts.devices - counts.devicesOnline),
      voice,
      version: this.#opts.version,
      checkedAt: this.#now().toISOString(),
    }
  }

  async customers(actor: PlatformActor): Promise<{ items: PlatformCustomer[] }> {
    const rows = await this.#asPlatform(
      actor,
      async (tx) => (await tx.execute<Row>(sql`select * from app_platform_customers()`)).rows,
    )
    return { items: rows.map(toCustomer) }
  }

  async createCustomer(
    actor: PlatformActor,
    input: {
      name: string
      slug?: string | undefined
      features: string[]
      admin?:
        | { identifier: string; displayName?: string | undefined; password?: string | undefined }
        | undefined
      project?:
        | {
            name: string
            code?: string | undefined
            shortName?: string | undefined
            kind: Project['kind']
          }
        | undefined
    },
  ) {
    let identifier: NormalizedIdentifier | null = null
    if (input.admin) {
      identifier = normalizeIdentifier(input.admin.identifier)
      if (!identifier)
        throw contractError('VALIDATION_FAILED', {
          issues: [{ path: ['admin', 'identifier'], message: '手机号或邮箱格式不对' }],
        })
    }
    const explicitSlug = input.slug !== undefined
    const baseSlug = input.slug ?? slugFromName(input.name)
    let slug = baseSlug
    let slugAttempt = 0
    // 自动生成撞唯一索引时先加 -2/-3…，再换随机尾巴（事务已回滚，不会留下半截数据）
    for (let attempt = 0; attempt < 12; attempt += 1) {
      try {
        return await this.#asPlatform(actor, async (tx) => {
          const created = await tx.execute<{ id: string }>(
            sql`select app_platform_create_customer(${input.name}, ${slug}, ${sql.raw(
              `ARRAY[${input.features.map((f) => `'${f.replace(/'/g, '')}'`).join(',')}]::text[]`,
            )}) as id`,
          )
          const tenantId = created.rows[0]?.id as string
          // 平台方审计（当前事务租户 = 平台方）
          await appendAudit(tx, {
            tenantId: actor.tenantId,
            actorUserId: actor.userId,
            action: 'platform.customer.created',
            targetType: 'tenant',
            targetId: tenantId,
            targetLabel: input.name,
            after: { slug, features: input.features },
            ...(actor.ip ? { ip: actor.ip } : {}),
            userAgent: actor.userAgent,
            ...(actor.traceId ? { traceId: actor.traceId } : {}),
          })
          // 切到新客户：建管理员成员资格与第一个项目（RLS WITH CHECK 以新租户为准）
          await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`)
          let adminCreated = false
          let generatedPassword: string | null = null
          let userId: string | null = null
          if (input.admin && identifier) {
            const member = await ensureMember(tx, {
              tenantId,
              invitedBy: actor.userId,
              identifier,
              displayName: input.admin.displayName,
              password: input.admin.password,
            })
            adminCreated = member.created
            generatedPassword = member.generatedPassword
            userId = member.userId
          }
          let projectId: string | null = null
          if (input.project) {
            const p = await createProjectRow(tx, {
              tenantId,
              name: input.project.name,
              code: input.project.code,
              shortName: input.project.shortName,
              kind: input.project.kind,
              createdBy: userId ?? actor.userId,
            })
            projectId = p.id
          }
          await tx.execute(sql`select set_config('app.tenant_id', ${actor.tenantId}, true)`)
          if (projectId && input.project)
            await this.#auditProjectCreated(tx, actor, tenantId, projectId, input.project.name)
          const row = (
            await tx.execute<Row>(
              sql`select * from app_platform_customers() where id = ${tenantId}`,
            )
          ).rows[0] as Row
          return {
            customer: toCustomer(row),
            projectId,
            adminCreated,
            generatedPassword,
          }
        })
      } catch (error) {
        const constraint = uniqueConstraint(error)
        if (constraint === 'tenants_slug_key') {
          if (explicitSlug) throw contractError('NAME_TAKEN', { field: 'slug' })
          slugAttempt += 1
          slug =
            slugAttempt < MAX_NAMED_ATTEMPTS
              ? suffixedCode(baseSlug, slugAttempt + 1, 63)
              : `c-${randomSlugTail()}`
          continue
        }
        if (constraint === 'projects_tenant_code_key') {
          if (input.project?.code) throw contractError('NAME_TAKEN', { field: 'code' })
          continue
        }
        // 账号在并发下刚被别人建出来：重试会走「已有账号只加成员资格」
        if (constraint === 'users_email_key' || constraint === 'users_phone_key') continue
        throw error
      }
    }
    throw contractError('INTERNAL_ERROR')
  }

  /** 平台视角的单个客户：单位、项目与成员 */
  async customer(actor: PlatformActor, customerId: string): Promise<PlatformCustomerDetail> {
    const base = await this.#asPlatform(actor, async (tx) => {
      const row = (
        await tx.execute<Row>(sql`select * from app_platform_customers() where id = ${customerId}`)
      ).rows[0]
      if (!row) throw contractError('NOT_FOUND')
      const projects = (
        await tx.execute<Row>(
          sql`select * from app_platform_projects() where tenant_id = ${customerId}`,
        )
      ).rows
      // 成员要读客户租户的 memberships（RLS）：平台身份已校验过，临时切上下文再切回来
      await tx.execute(sql`select set_config('app.tenant_id', ${customerId}, true)`)
      const members = (
        await tx.execute<Row>(sql`
          select m.user_id, u.display_name, coalesce(u.email, u.phone) as account,
            m.role_key, m.status
          from memberships m join users u on u.id = m.user_id
          where m.tenant_id = ${customerId} and m.status <> 'disabled'
          order by m.created_at`)
      ).rows
      await tx.execute(sql`select set_config('app.tenant_id', ${actor.tenantId}, true)`)
      return { row, projects, members }
    })
    const covers = await withTenant(this.#db, customerId, (tx) =>
      coversOf(
        tx,
        base.projects.map((r) => String(r.id)),
      ),
    )
    return {
      customer: toCustomer(base.row),
      projects: base.projects.map((r) => toSummary(r, covers.get(String(r.id)) ?? null)),
      members: base.members.map(toMember),
    }
  }

  /** 平台给已有客户建项目：只给名称，短码与简称自动生成 */
  async createCustomerProject(
    actor: PlatformActor,
    input: {
      id: string
      name: string
      code?: string | undefined
      shortName?: string | undefined
      kind: Project['kind']
    },
  ): Promise<PlatformProjectCreated> {
    // 自动短码撞了（并发插入）就换一个重试；显式给的照旧报 NAME_TAKEN
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        return await this.#asPlatform(actor, async (tx) => {
          const customer = (
            await tx.execute<Row>(
              sql`select id from app_platform_customers() where id = ${input.id}`,
            )
          ).rows[0]
          if (!customer) throw contractError('NOT_FOUND')
          await tx.execute(sql`select set_config('app.tenant_id', ${input.id}, true)`)
          const row = await createProjectRow(tx, {
            tenantId: input.id,
            name: input.name,
            code: input.code,
            shortName: input.shortName,
            kind: input.kind,
            createdBy: actor.userId,
          })
          await tx.execute(sql`select set_config('app.tenant_id', ${actor.tenantId}, true)`)
          await this.#auditProjectCreated(tx, actor, input.id, row.id, input.name)
          return {
            projectId: row.id,
            name: input.name,
            code: row.code,
            shortName: row.shortName,
          }
        })
      } catch (error) {
        const constraint = uniqueConstraint(error)
        if (constraint === 'projects_tenant_code_key') {
          if (input.code) throw contractError('NAME_TAKEN', { field: 'code' })
          continue
        }
        throw error
      }
    }
    throw contractError('INTERNAL_ERROR')
  }

  /**
   * 平台给已有客户挂一个已有项目：整份复制到客户名下（源项目不动，设备与发布包不跟过来）。
   * 客户与源项目都在平台事务里校验；复制细节见 attach.pg.ts。
   */
  async attachCustomerProject(
    actor: PlatformActor,
    input: { id: string; sourceProjectId: string; name?: string | undefined },
  ): Promise<PlatformProjectCreated> {
    return this.#asPlatform(actor, async (tx) => {
      const customer = (
        await tx.execute<Row>(sql`select id from app_platform_customers() where id = ${input.id}`)
      ).rows[0]
      if (!customer) throw contractError('NOT_FOUND')
      const result = await attachProjectToCustomer(tx, actor, {
        customerId: input.id,
        sourceProjectId: input.sourceProjectId,
        ...(input.name ? { name: input.name } : {}),
      })
      // 复制结束后事务上下文停在客户租户，审计写回平台租户
      await tx.execute(sql`select set_config('app.tenant_id', ${actor.tenantId}, true)`)
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'platform.project.attached',
        targetType: 'project',
        targetId: result.projectId,
        targetLabel: result.name,
        before: { sourceProjectId: input.sourceProjectId },
        after: { tenantId: input.id, code: result.code, counts: result.counts },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return {
        projectId: result.projectId,
        name: result.name,
        code: result.code,
        shortName: result.shortName,
      }
    })
  }

  /** 平台给已有客户加管理员：已有账号只加成员资格、不改密码 */
  async createCustomerAdmin(
    actor: PlatformActor,
    input: {
      id: string
      identifier: string
      displayName?: string | undefined
      password?: string | undefined
    },
  ): Promise<PlatformCustomerAdmin> {
    const identifier = normalizeIdentifier(input.identifier)
    if (!identifier)
      throw contractError('VALIDATION_FAILED', {
        issues: [{ path: ['identifier'], message: '手机号或邮箱格式不对' }],
      })
    // 账号在并发下刚被人建出来：重试会走「已有账号只加成员资格」
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.#asPlatform(actor, async (tx) => {
          const customer = (
            await tx.execute<Row>(
              sql`select id, name from app_platform_customers() where id = ${input.id}`,
            )
          ).rows[0]
          if (!customer) throw contractError('NOT_FOUND')
          await tx.execute(sql`select set_config('app.tenant_id', ${input.id}, true)`)
          const member = await ensureMember(tx, {
            tenantId: input.id,
            invitedBy: actor.userId,
            identifier,
            displayName: input.displayName,
            password: input.password,
          })
          await tx.execute(sql`select set_config('app.tenant_id', ${actor.tenantId}, true)`)
          // 给客户加管理员是授权操作：留一条平台审计，after 里不放密码
          await appendAudit(tx, {
            tenantId: actor.tenantId,
            actorUserId: actor.userId,
            action: PLATFORM_CUSTOMER_ADMIN_ADDED,
            targetType: 'tenant',
            targetId: String(customer.id),
            targetLabel: String(customer.name),
            after: {
              userId: member.userId,
              account: identifier.value,
              adminCreated: member.created,
            },
            ...(actor.ip ? { ip: actor.ip } : {}),
            userAgent: actor.userAgent,
            ...(actor.traceId ? { traceId: actor.traceId } : {}),
          })
          return {
            userId: member.userId,
            adminCreated: member.created,
            generatedPassword: member.generatedPassword,
          }
        })
      } catch (error) {
        const constraint = uniqueConstraint(error)
        if (constraint === 'users_email_key' || constraint === 'users_phone_key') continue
        throw error
      }
    }
    throw contractError('NAME_TAKEN', { field: 'identifier' })
  }

  /** 平台审计：平台方在某个客户下建了项目 */
  async #auditProjectCreated(
    tx: Transaction,
    actor: PlatformActor,
    tenantId: string,
    projectId: string,
    name: string,
  ) {
    await appendAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: PLATFORM_PROJECT_CREATED,
      targetType: 'project',
      targetId: projectId,
      targetLabel: name,
      after: { tenantId },
      ...(actor.ip ? { ip: actor.ip } : {}),
      userAgent: actor.userAgent,
      ...(actor.traceId ? { traceId: actor.traceId } : {}),
    })
  }

  async projects(actor: PlatformActor): Promise<{ items: ProjectSummary[] }> {
    const rows = await this.#asPlatform(actor, (tx) => this.#platformProjects(tx))
    // 封面在各客户自己的租户事务里查（spaces 受 RLS 约束；平台身份已在上面校验过）
    const byTenant = new Map<string, string[]>()
    for (const r of rows) {
      const list = byTenant.get(String(r.tenant_id)) ?? []
      list.push(String(r.id))
      byTenant.set(String(r.tenant_id), list)
    }
    const covers = new Map<string, ProjectCover>()
    for (const [tenantId, ids] of byTenant)
      for (const [id, cover] of await withTenant(this.#db, tenantId, (tx) => coversOf(tx, ids)))
        covers.set(id, cover)
    return { items: rows.map((r) => toSummary(r, covers.get(String(r.id)) ?? null)) }
  }

  /** 平台视角取某个客户项目的封面：返回它所在的客户与底图资源，缩略图由资源模块生成 */
  async projectCover(
    actor: PlatformActor,
    projectId: string,
  ): Promise<{ tenantId: string; assetId: string }> {
    const rows = await this.#asPlatform(
      actor,
      async (tx) =>
        (await tx.execute<Row>(sql`select id, tenant_id from app_platform_projects()`)).rows,
    )
    const row = rows.find((r) => String(r.id) === projectId)
    if (!row) throw contractError('PROJECT_NOT_FOUND', { projectId })
    const tenantId = String(row.tenant_id)
    const cover = (await withTenant(this.#db, tenantId, (tx) => coversOf(tx, [projectId]))).get(
      projectId,
    )
    if (!cover) throw contractError('ASSET_NOT_FOUND', { projectId })
    return { tenantId, assetId: cover.assetId }
  }

  /** 本单位的项目一览（登录后第一屏）：和平台的项目卡同一形状，只含当前账号能看的项目 */
  async summaries(actor: PlatformActor): Promise<{ items: ProjectSummary[] }> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const scoped = projectScopeCondition(actor.scope)
      const rows = (
        await tx.execute<Row>(sql`
          select projects.id, projects.tenant_id, t.name as tenant_name, projects.name, projects.code,
            projects.short_name, projects.status, projects.kind, projects.updated_at,
            (select count(*) from pois x where x.project_id = projects.id and x.deleted_at is null) as pois,
            (select count(*) from device_slots s where s.project_id = projects.id and s.deleted_at is null
               and s.status <> 'retired') as slots,
            (select count(*) from devices d where d.project_id = projects.id and d.deleted_at is null
               and d.lifecycle = 'active') as devices,
            (select count(*) from devices d where d.project_id = projects.id and d.deleted_at is null
               and d.lifecycle = 'active'
               and d.last_seen_at > now() - make_interval(secs => ${DEVICE_ONLINE_WINDOW_SECONDS})) as devices_online,
            (select max(r.created_at) from releases r where r.project_id = projects.id and r.status = 'ready') as last_release_at,
            greatest(
              (select max(x.updated_at) from pois x where x.project_id = projects.id),
              (select max(pt.updated_at) from poi_texts pt join pois x on x.id = pt.poi_id
                 where x.project_id = projects.id),
              (select max(rn.updated_at) from route_networks rn
                 where rn.project_id = projects.id and rn.deleted_at is null)
            ) as content_changed_at,
            coalesce((
              select app_project_module_marks(projects.id) is distinct from b.module_marks
                from (select module_marks from publishes
                       where project_id = projects.id and status = 'done'
                       order by seq desc limit 1) b
            ), true) as publish_pending
          from projects join tenants t on t.id = projects.tenant_id
          where projects.deleted_at is null ${scoped ? sql`and ${scoped}` : sql``}
          order by projects.created_at`)
      ).rows
      const covers = await coversOf(
        tx,
        rows.map((r) => String(r.id)),
      )
      return { items: rows.map((r) => toSummary(r, covers.get(String(r.id)) ?? null)) }
    })
  }

  async devices(actor: PlatformActor, limit: number) {
    const rows = await this.#asPlatform(
      actor,
      async (tx) =>
        (await tx.execute<Row>(sql`select * from app_platform_devices(${limit + 1})`)).rows,
    )
    const since = this.#now().getTime() - DEVICE_ONLINE_WINDOW_SECONDS * 1000
    return {
      truncated: rows.length > limit,
      items: rows.slice(0, limit).map((r) => ({
        id: String(r.id),
        tenantId: String(r.tenant_id),
        tenantName: String(r.tenant_name),
        projectId: String(r.project_id),
        projectName: String(r.project_name),
        name: String(r.name),
        slotName: (r.slot_name as string | null) ?? null,
        deviceTypeName: (r.device_type_name as string | null) ?? null,
        online: r.last_seen_at ? new Date(r.last_seen_at as string).getTime() > since : false,
        lastSeenAt: iso(r.last_seen_at),
        health: String(r.health),
        softwareVersion: (r.software_version as string | null) ?? null,
        contentVersion: (r.content_version as string | null) ?? null,
      })),
    }
  }

  async templates(actor: PlatformActor): Promise<{ items: PlatformTemplate[] }> {
    return this.#asPlatform(actor, async (tx) => {
      // B1-2a：同一事务连接上顺序执行，不并发查询（pg@9 会报错）
      const own = await tx
        .select()
        .from(platformTemplates)
        .orderBy(asc(platformTemplates.createdAt))
      const types = await tx
        .select({ name: deviceTypes.name, templateId: deviceTypes.templateId })
        .from(deviceTypes)
      const usedBy = (id: string) => types.filter((t) => t.templateId === id).map((t) => t.name)
      return {
        items: [
          ...CUSTOMIZE_TEMPLATES.map((t) => ({
            id: t.id,
            name: t.name,
            description: t.description,
            builtIn: true,
            baseTemplateId: null,
            usedByTypes: usedBy(t.id),
            createdAt: null,
          })),
          ...own.map((t) => ({
            id: t.id,
            name: t.name,
            description: t.description,
            builtIn: false,
            baseTemplateId: t.baseTemplateId,
            usedByTypes: usedBy(t.id),
            createdAt: t.createdAt.toISOString(),
          })),
        ],
      }
    })
  }

  async createTemplate(
    actor: PlatformActor,
    input: { name: string; description: string; baseTemplateId: string },
  ): Promise<PlatformTemplate> {
    try {
      return await this.#asPlatform(actor, async (tx) => {
        const [row] = await tx
          .insert(platformTemplates)
          .values({ ...input, createdBy: actor.userId })
          .returning()
        if (!row) throw contractError('INTERNAL_ERROR')
        await appendAudit(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: 'platform.template.created',
          targetType: 'platform_template',
          targetId: row.id,
          targetLabel: row.name,
          after: { baseTemplateId: row.baseTemplateId },
          ...(actor.ip ? { ip: actor.ip } : {}),
          userAgent: actor.userAgent,
          ...(actor.traceId ? { traceId: actor.traceId } : {}),
        })
        return {
          id: row.id,
          name: row.name,
          description: row.description,
          builtIn: false,
          baseTemplateId: row.baseTemplateId,
          usedByTypes: [],
          createdAt: row.createdAt.toISOString(),
        }
      })
    } catch (error) {
      if (pgCode(error) === UNIQUE_VIOLATION) throw contractError('NAME_TAKEN', { field: 'name' })
      throw error
    }
  }

  async system(actor: PlatformActor): Promise<PlatformSystem> {
    const [db, voice, certificate] = await Promise.all([
      this.#asPlatform(actor, async (tx) => {
        const version = await tx.execute<{ v: string }>(
          sql`select current_setting('server_version') as v`,
        )
        const archive = await tx.execute<{ mode: string }>(
          sql`select current_setting('archive_mode') as mode`,
        )
        const archiver = await tx.execute<{ last: string | null; failed: number }>(
          sql`select last_archived_time as last, failed_count as failed from pg_stat_archiver`,
        )
        return {
          version: version.rows[0]?.v ?? '',
          archiveMode: archive.rows[0]?.mode ?? 'off',
          lastArchived: archiver.rows[0]?.last ?? null,
          failed: Number(archiver.rows[0]?.failed ?? 0),
        }
      }),
      this.#voiceStatus(),
      this.#watchCertificate(actor),
    ])
    const migrations = await this.#migrationInfo()
    const driver = this.#opts.storageEnv.STORAGE_DRIVER ?? 'fs'
    return {
      version: this.#opts.version,
      nodeVersion: process.version,
      database: { version: db.version, ...migrations },
      storage: {
        driver,
        detail:
          driver === 's3'
            ? `S3 兼容存储：${this.#opts.storageEnv.S3_BUCKET ?? '未设置桶'}`
            : `本机目录：${this.#opts.storageEnv.STORAGE_DIR ?? '默认数据目录'}`,
      },
      backup: {
        configured: db.archiveMode === 'on' || db.archiveMode === 'always',
        detail:
          db.archiveMode === 'off'
            ? '数据库没有开启 WAL 归档（按部署与运维文档开启）'
            : db.lastArchived
              ? `WAL 归档正常，最近一次 ${new Date(db.lastArchived).toISOString()}${db.failed ? `，失败 ${db.failed} 次` : ''}`
              : 'WAL 归档已开启，还没有归档记录',
      },
      voice,
      certificate,
      checkedAt: this.#now().toISOString(),
    }
  }

  /** 读对外证书；14 天内到期时发提醒 */
  async #watchCertificate(actor: PlatformActor): Promise<PlatformCertificate> {
    const certificate = await this.#opts.certificate.read()
    await this.#remindCertificateExpiry(actor, certificate)
    return certificate
  }

  /**
   * 对外证书 14 天内到期时发一条站内通知（平台方管理员）。
   * 先在平台设置里原子认领「这张证书已提醒过」（按到期日比对，并发开页面也只发一次），
   * 认领成功才写领域事件，由 Notifier 按权限发给平台上的人；写入失败只记日志，不影响系统状态页。
   */
  async #remindCertificateExpiry(actor: PlatformActor, certificate: PlatformCertificate) {
    const { expiresAt, daysLeft, host } = certificate
    if (!expiresAt || daysLeft === null || daysLeft > CERT_ALERT_DAYS) return
    const value = { expiresAt, notifiedAt: this.#now().toISOString() }
    try {
      await this.#asPlatform(actor, async (tx) => {
        const claimed = await tx
          .insert(platformSettings)
          .values({ key: CERT_REMINDER_KEY, value })
          .onConflictDoUpdate({
            target: platformSettings.key,
            set: { value, version: sql`${platformSettings.version} + 1` },
            setWhere: sql`${platformSettings.value}->>'expiresAt' is distinct from ${expiresAt}`,
          })
          .returning({ key: platformSettings.key })
        if (claimed.length === 0) return
        await appendToOutbox(tx, [
          buildEvent('system.certificate.expiring', {
            tenantId: actor.tenantId,
            payload: { host, expiresAt, daysLeft },
          }),
        ])
      })
    } catch (error) {
      this.#opts.log?.warn({ err: error }, '证书到期提醒写入失败')
    }
  }

  async #migrationInfo() {
    try {
      const rows = await this.#db.execute<{ tag: string }>(
        sql`select tag from ${sql.identifier(MIGRATIONS_TABLE)} order by tag`,
      )
      return { migrations: rows.rows.length, latest: rows.rows.at(-1)?.tag ?? '' }
    } catch {
      return { migrations: 0, latest: '' }
    }
  }

  // ───────────────────────── 设备类型与命名 ─────────────────────────

  async listDeviceTypes(
    actor: PlatformActor,
    input: { projectId?: string | undefined; includeDisabled?: boolean | undefined },
  ) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const platform = (
        await tx.execute<{ ok: boolean }>(sql`select app_current_tenant_is_platform() as ok`)
      ).rows[0]?.ok
      let hidden: string[] = []
      if (input.projectId) {
        const [project] = await tx
          .select({ hidden: projects.hiddenDeviceTypes })
          .from(projects)
          .where(
            and(
              eq(projects.id, input.projectId),
              isNull(projects.deletedAt),
              projectScopeCondition(actor.scope),
            ),
          )
        if (!project) throw contractError('PROJECT_NOT_FOUND', { projectId: input.projectId })
        hidden = project.hidden
      }
      const rows = await tx
        .select()
        .from(deviceTypes)
        .where(platform && input.includeDisabled ? undefined : eq(deviceTypes.status, 'active'))
        .orderBy(asc(deviceTypes.sort), asc(deviceTypes.createdAt))
      const names = await this.#templateNames(tx)
      const [naming] = await tx
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, 'device.naming'))
      return {
        items: rows.map((r) => toDeviceType(r, names, hidden)),
        naming: {
          pattern:
            (naming?.value as { pattern?: string } | undefined)?.pattern ?? DEFAULT_DEVICE_NAMING,
        },
      }
    })
  }

  async #templateNames(tx: Transaction): Promise<Map<string, string>> {
    const own = await tx
      .select({ id: platformTemplates.id, name: platformTemplates.name })
      .from(platformTemplates)
    return new Map<string, string>([
      ...CUSTOMIZE_TEMPLATES.map((t) => [t.id, t.name] as [string, string]),
      ...own.map((t) => [t.id, t.name] as [string, string]),
    ])
  }

  async createDeviceType(
    actor: PlatformActor,
    input: {
      name: string
      description?: string | undefined
      screen: DeviceType['screen']
      orientation: DeviceType['orientation']
      templateId?: string | null | undefined
    },
  ): Promise<DeviceType> {
    try {
      return await this.#asPlatform(actor, async (tx) => {
        const names = await this.#templateNames(tx)
        if (input.templateId && !names.has(input.templateId))
          throw contractError('VALIDATION_FAILED', {
            issues: [{ path: ['templateId'], message: '模板不存在' }],
          })
        const [max] = (
          await tx.execute<{ sort: number }>(
            sql`select coalesce(max(sort), 0) as sort from device_types`,
          )
        ).rows
        const [row] = await tx
          .insert(deviceTypes)
          .values({
            key: `custom-${crypto.randomUUID().slice(0, 8)}`,
            name: input.name,
            description: input.description ?? '',
            screen: input.screen,
            orientation: input.orientation,
            templateId: input.templateId ?? null,
            sort: Number(max?.sort ?? 0) + 10,
          })
          .returning()
        if (!row) throw contractError('INTERNAL_ERROR')
        await this.#auditCatalog(tx, actor, 'platform.device_type.saved', row.id, row.name)
        return toDeviceType(row, names, [])
      })
    } catch (error) {
      if (pgCode(error) === UNIQUE_VIOLATION) throw contractError('NAME_TAKEN', { field: 'name' })
      throw error
    }
  }

  async updateDeviceType(
    actor: PlatformActor,
    input: {
      id: string
      expectedVersion: number
      name?: string | undefined
      description?: string | undefined
      screen?: DeviceType['screen'] | undefined
      orientation?: DeviceType['orientation'] | undefined
      templateId?: string | null | undefined
      status?: DeviceType['status'] | undefined
    },
  ): Promise<DeviceType> {
    try {
      return await this.#asPlatform(actor, async (tx) => {
        const [current] = await tx.select().from(deviceTypes).where(eq(deviceTypes.id, input.id))
        if (!current) throw contractError('DEVICE_TYPE_NOT_FOUND')
        const names = await this.#templateNames(tx)
        if (input.templateId && !names.has(input.templateId))
          throw contractError('VALIDATION_FAILED', {
            issues: [{ path: ['templateId'], message: '模板不存在' }],
          })
        if (input.status === 'disabled' && current.key === 'guide')
          throw contractError('VALIDATION_FAILED', {
            issues: [{ path: ['status'], message: '导览屏是默认类型，不能停用' }],
          })
        const [row] = await tx
          .update(deviceTypes)
          .set({
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.screen !== undefined ? { screen: input.screen } : {}),
            ...(input.orientation !== undefined ? { orientation: input.orientation } : {}),
            ...(input.templateId !== undefined ? { templateId: input.templateId } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            version: sql`${deviceTypes.version} + 1`,
          })
          .where(and(eq(deviceTypes.id, input.id), eq(deviceTypes.version, input.expectedVersion)))
          .returning()
        if (!row)
          throw contractError('VERSION_CONFLICT', {
            currentVersion: current.version,
            updatedAt: current.updatedAt.toISOString(),
            updatedBy: null,
          })
        await this.#auditCatalog(tx, actor, 'platform.device_type.saved', row.id, row.name)
        return toDeviceType(row, names, [])
      })
    } catch (error) {
      if (pgCode(error) === UNIQUE_VIOLATION) throw contractError('NAME_TAKEN', { field: 'name' })
      throw error
    }
  }

  async setNaming(actor: PlatformActor, input: { pattern: string }) {
    return this.#asPlatform(actor, async (tx) => {
      await tx
        .insert(platformSettings)
        .values({ key: 'device.naming', value: { pattern: input.pattern } })
        .onConflictDoUpdate({
          target: platformSettings.key,
          set: { value: { pattern: input.pattern }, version: sql`${platformSettings.version} + 1` },
        })
      await this.#auditCatalog(tx, actor, 'platform.naming.saved', null, input.pattern)
      return { pattern: input.pattern }
    })
  }

  async #auditCatalog(
    tx: Transaction,
    actor: PlatformActor,
    action: 'platform.device_type.saved' | 'platform.naming.saved',
    targetId: string | null,
    label: string,
  ) {
    await appendAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action,
      targetType: action === 'platform.naming.saved' ? 'platform_setting' : 'device_type',
      ...(targetId ? { targetId } : {}),
      targetLabel: label,
      ...(actor.ip ? { ip: actor.ip } : {}),
      userAgent: actor.userAgent,
      ...(actor.traceId ? { traceId: actor.traceId } : {}),
    })
  }

  // ───────────────────────── 项目层 ─────────────────────────

  async updateProject(
    actor: PlatformActor,
    input: {
      id: string
      expectedVersion: number
      name?: string | undefined
      shortName?: string | null | undefined
      hiddenDeviceTypes?: string[] | undefined
    },
  ) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const [current] = await tx
        .select()
        .from(projects)
        .where(
          and(
            eq(projects.id, input.id),
            isNull(projects.deletedAt),
            projectScopeCondition(actor.scope),
          ),
        )
      if (!current) throw contractError('PROJECT_NOT_FOUND', { projectId: input.id })
      if (input.hiddenDeviceTypes?.length) {
        const known = await tx
          .select({ id: deviceTypes.id, key: deviceTypes.key })
          .from(deviceTypes)
        const ids = new Set(known.map((k) => k.id))
        const guide = known.find((k) => k.key === 'guide')?.id
        if (input.hiddenDeviceTypes.some((id) => !ids.has(id) || id === guide))
          throw contractError('DEVICE_TYPE_NOT_FOUND')
      }
      const [row] = await tx
        .update(projects)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.shortName !== undefined ? { shortName: input.shortName } : {}),
          ...(input.hiddenDeviceTypes !== undefined
            ? { hiddenDeviceTypes: [...new Set(input.hiddenDeviceTypes)] }
            : {}),
          version: sql`${projects.version} + 1`,
        })
        .where(and(eq(projects.id, input.id), eq(projects.version, input.expectedVersion)))
        .returning()
      if (!row)
        throw contractError('VERSION_CONFLICT', {
          currentVersion: current.version,
          updatedAt: current.updatedAt.toISOString(),
          updatedBy: null,
        })
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'project.updated',
        targetType: 'project',
        targetId: row.id,
        targetLabel: row.name,
        before: {
          name: current.name,
          shortName: current.shortName,
          hiddenDeviceTypes: current.hiddenDeviceTypes,
        },
        after: {
          name: row.name,
          shortName: row.shortName,
          hiddenDeviceTypes: row.hiddenDeviceTypes,
        },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return {
        id: row.id,
        tenantId: row.tenantId,
        name: row.name,
        code: row.code,
        timeZone: row.timeZone,
        status: row.status as Project['status'],
        kind: row.kind as Project['kind'],
        address: row.address,
        center: row.center,
        languages: row.languages as Project['languages'],
        shortName: row.shortName,
        hiddenDeviceTypes: row.hiddenDeviceTypes,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        version: row.version,
      } satisfies Project
    })
  }

  async progress(actor: PlatformActor, projectId: string): Promise<ProjectProgress> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const [project] = await tx
        .select({ id: projects.id, languages: projects.languages })
        .from(projects)
        .where(
          and(
            eq(projects.id, projectId),
            isNull(projects.deletedAt),
            projectScopeCondition(actor.scope),
          ),
        )
      if (!project) throw contractError('PROJECT_NOT_FOUND', { projectId })
      const lang = project.languages[0] ?? 'zh'
      const r = (
        await tx.execute<Row>(sql`
          select
            (select count(*) from spaces s where s.project_id = ${projectId} and s.deleted_at is null
               and (s.basemap_asset_id is not null or exists (
                 select 1 from basemap_versions b
                  where b.space_id = s.id and b.deleted_at is null))) as basemaps,
            (select count(*) from pois p where p.project_id = ${projectId} and p.deleted_at is null) as pois,
            (select count(distinct t.poi_id) from poi_texts t join pois p on p.id = t.poi_id
               where p.project_id = ${projectId} and p.deleted_at is null and t.lang = ${lang}
                 and char_length(trim(t.body)) > 0) as intro,
            (select count(distinct t.poi_id) from audio_assets a
               join poi_texts t on t.id = a.poi_text_id join pois p on p.id = t.poi_id
               where p.project_id = ${projectId} and p.deleted_at is null and t.lang = ${lang}
                 and a.asset_id is not null) as audio,
            (select count(*) from pois p where p.project_id = ${projectId} and p.deleted_at is null
               and not exists (select 1 from poi_media m join media_assets a on a.id = m.media_id
                 where m.poi_id = p.id and a.kind = 'image' and a.deleted_at is null)) as missing_photo,
            (select count(*) from pois p where p.project_id = ${projectId} and p.deleted_at is null
               and p.type_unconfirmed) as type_unconfirmed,
            (select count(*) from pois p where p.project_id = ${projectId} and p.deleted_at is null
               and exists (select 1 from poi_texts t where t.poi_id = p.id and t.lang = ${lang}
                     and char_length(trim(t.body)) > 0)
               and not exists (select 1 from poi_texts t where t.poi_id = p.id and t.lang like 'en%'
                     and (char_length(trim(t.body)) > 0 or char_length(trim(t.title)) > 0))) as missing_en,
            (select count(*) from device_slots s where s.project_id = ${projectId}
               and s.deleted_at is null and s.status <> 'retired') as slots,
            (select count(*) from devices d where d.project_id = ${projectId}
               and d.deleted_at is null and d.lifecycle = 'active') as devices,
            (select max(r.created_at) from releases r where r.project_id = ${projectId} and r.status = 'ready') as last_release_at,
            (select max(r.seq) from releases r where r.project_id = ${projectId} and r.status = 'ready') as last_release_seq,
            greatest(
              (select max(p.updated_at) from pois p where p.project_id = ${projectId}),
              (select max(t.updated_at) from poi_texts t join pois p on p.id = t.poi_id where p.project_id = ${projectId}),
              (select max(rn.updated_at) from route_networks rn
                 where rn.project_id = ${projectId} and rn.deleted_at is null)
            ) as changed_at`)
      ).rows[0] as Row
      return {
        projectId,
        basemaps: num(r.basemaps),
        pois: num(r.pois),
        poisWithIntro: num(r.intro),
        poisWithAudio: num(r.audio),
        poisMissingPhoto: num(r.missing_photo),
        poisMissingEn: (project.languages ?? []).some((l) => l.startsWith('en'))
          ? num(r.missing_en)
          : 0,
        poisTypeUnconfirmed: num(r.type_unconfirmed),
        slots: num(r.slots),
        devices: num(r.devices),
        lastReleaseAt: iso(r.last_release_at),
        lastReleaseSeq: r.last_release_seq === null ? null : num(r.last_release_seq),
        contentChangedAt: iso(r.changed_at),
      }
    })
  }
}

/** 是否有待发布改动：由模块水位判定（迁移 0042），没有完成过发布的项目算有 */
function pending(r: Row): boolean {
  return Boolean(r.publish_pending)
}

/** 每个项目的封面：第一个有底图的空间（顶层优先，再按排序与创建先后） */
async function coversOf(
  tx: Transaction,
  ids: readonly string[],
): Promise<Map<string, ProjectCover>> {
  const out = new Map<string, ProjectCover>()
  if (ids.length === 0) return out
  const rows = await tx
    .select({
      id: spaces.id,
      projectId: spaces.projectId,
      parentId: spaces.parentId,
      assetId: spaces.basemapAssetId,
      width: spaces.basemapWidth,
      height: spaces.basemapHeight,
      sort: spaces.sort,
    })
    .from(spaces)
    .where(
      and(
        inArray(spaces.projectId, [...ids]),
        isNull(spaces.deletedAt),
        isNotNull(spaces.basemapAssetId),
      ),
    )
    .orderBy(asc(spaces.sort), asc(spaces.id))
  const rank = (r: (typeof rows)[number]) => (r.parentId ? 1 : 0)
  for (const r of [...rows].sort((a, b) => rank(a) - rank(b))) {
    if (out.has(r.projectId) || !r.assetId || !r.width || !r.height) continue
    out.set(r.projectId, { spaceId: r.id, assetId: r.assetId, width: r.width, height: r.height })
  }
  return out
}

function toSummary(r: Row, cover: ProjectCover | null): ProjectSummary {
  const devices = num(r.devices)
  const online = num(r.devices_online)
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    tenantName: String(r.tenant_name),
    name: String(r.name),
    code: String(r.code),
    shortName: (r.short_name as string | null) ?? null,
    status: String(r.status),
    kind: String(r.kind),
    pois: num(r.pois),
    slots: num(r.slots),
    devices,
    devicesOnline: online,
    devicesOffline: Math.max(0, devices - online),
    lastReleaseAt: iso(r.last_release_at),
    pendingPublish: pending(r),
    updatedAt: iso(r.updated_at) as string,
    cover,
  }
}

function toCustomer(r: Row): PlatformCustomer {
  return {
    id: String(r.id),
    name: String(r.name),
    slug: String(r.slug),
    status: String(r.status),
    features: (r.features as string[] | null) ?? [],
    createdAt: iso(r.created_at) as string,
    projects: num(r.projects),
    slots: num(r.slots),
    devices: num(r.devices),
    devicesOnline: num(r.devices_online),
    members: num(r.members),
    adminAccount: (r.admin_label as string | null) ?? null,
  }
}

function toMember(r: Row): PlatformCustomerMember {
  const roleKey = String(r.role_key)
  return {
    userId: String(r.user_id),
    displayName: String(r.display_name ?? ''),
    account: (r.account as string | null) ?? null,
    roleKey,
    roleName: ROLE_TEMPLATE_BY_KEY.get(roleKey)?.name ?? roleKey,
    status: String(r.status),
  }
}

function toDeviceType(
  r: typeof deviceTypes.$inferSelect,
  templateNames: Map<string, string>,
  hidden: readonly string[],
): DeviceType {
  return {
    id: r.id,
    key: r.key,
    name: r.name,
    description: r.description,
    preset: r.preset,
    screen: r.screen as DeviceType['screen'],
    orientation: r.orientation as DeviceType['orientation'],
    templateId: r.templateId,
    templateName: r.templateId ? (templateNames.get(r.templateId) ?? null) : null,
    status: r.status as DeviceType['status'],
    sort: r.sort,
    hiddenInProject: hidden.includes(r.id),
    updatedAt: r.updatedAt.toISOString(),
    version: r.version,
  }
}

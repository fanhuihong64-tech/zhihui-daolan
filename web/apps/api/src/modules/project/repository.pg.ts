import type { Project } from '@zhijing/contract'
import { buildCursorPage, err, ok } from '@zhijing/core'
import {
  and,
  appendToOutbox,
  type Database,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  type ProjectRow,
  projects,
  type SQL,
  sql,
  withTenant,
} from '@zhijing/db'
import { appendAudit } from '../../auth/access.js'
import { buildEvent } from '../../events.js'
import { seedPresetPoiTypes } from '../space/poi-type-presets.js'
import {
  type CreateProjectInput,
  type ListProjectsQuery,
  type ProjectRepository,
  type ProjectScope,
  parseProjectCursor,
} from './repository.js'

/** 数据范围 → SQL 条件。范围为空列表时一个也看不到。 */
export function projectScopeCondition(scope: ProjectScope | undefined): SQL | undefined {
  if (!scope || scope.kind === 'all') return undefined
  if (scope.kind === 'own') return eq(projects.createdBy, scope.userId)
  const values = scope.kind === 'projects' ? scope.projectIds : scope.regions
  if (values.length === 0) return sql`false`
  return scope.kind === 'projects'
    ? inArray(projects.id, [...values])
    : inArray(projects.region, [...values])
}

/** PG 唯一约束冲突 */
const UNIQUE_VIOLATION = '23505'

/** 平台方租户里不建项目：客户的项目由平台在客户页「新建项目」建。 */
class PlatformTenantWriteError extends Error {}

function toProject(row: ProjectRow): Project {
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
  }
}

function pgCode(error: unknown): string | undefined {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return undefined
}

/**
 * PostgreSQL 实现。每个操作都在 withTenant 事务里执行（RLS 生效）；
 * 查询仍显式带 tenant_id 条件，命中 (tenant_id, id desc) 索引，RLS 只做兜底。
 */
export class PgProjectRepository implements ProjectRepository {
  readonly #db: Database

  constructor(db: Database) {
    this.#db = db
  }

  async list(query: ListProjectsQuery) {
    const cursor = parseProjectCursor(query.cursor)
    if (!cursor.ok) return cursor
    const conditions: SQL[] = [eq(projects.tenantId, query.tenantId), isNull(projects.deletedAt)]
    if (query.status) conditions.push(eq(projects.status, query.status))
    if (cursor.value) conditions.push(lt(projects.id, cursor.value))
    const scoped = projectScopeCondition(query.scope)
    if (scoped) conditions.push(scoped)

    const rows = await withTenant(this.#db, query.tenantId, (tx) =>
      tx
        .select()
        .from(projects)
        .where(and(...conditions))
        .orderBy(desc(projects.id))
        .limit(query.limit + 1),
    )
    return ok(buildCursorPage(rows.map(toProject), query.limit, (last) => ({ id: last.id })))
  }

  async get(tenantId: string, id: string, scope?: ProjectScope) {
    const [row] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(projects)
        .where(
          and(
            eq(projects.tenantId, tenantId),
            eq(projects.id, id),
            isNull(projects.deletedAt),
            projectScopeCondition(scope),
          ),
        ),
    )
    return row ? toProject(row) : null
  }

  async create(input: CreateProjectInput) {
    try {
      const project = await withTenant(this.#db, input.tenantId, async (tx) => {
        // 平台方租户没有项目（客户的项目在客户页建）；同一事务里判断，不硬编码租户
        const platform = await tx.execute<{ platform: boolean }>(
          sql`select app_current_tenant_is_platform() as platform`,
        )
        if (platform.rows[0]?.platform) throw new PlatformTenantWriteError()
        const [row] = await tx
          .insert(projects)
          .values({
            tenantId: input.tenantId,
            name: input.name,
            code: input.code,
            shortName: input.shortName ?? null,
            createdBy: input.createdBy ?? null,
            ...(input.timeZone ? { timeZone: input.timeZone } : {}),
            ...(input.status ? { status: input.status } : {}),
          })
          .returning()
        const created = toProject(row as ProjectRow)
        await seedPresetPoiTypes(tx, input.tenantId, created.id)
        // 与业务写入同一事务：项目建成则事件一定在，失败则一起回滚
        await appendToOutbox(tx, [
          buildEvent('project.project.created', {
            tenantId: input.tenantId,
            traceId: input.traceId,
            payload: { projectId: created.id, name: created.name },
          }),
        ])
        await appendAudit(tx, {
          tenantId: input.tenantId,
          actorUserId: input.createdBy ?? null,
          action: 'project.created',
          targetType: 'project',
          targetId: created.id,
          targetLabel: created.name,
          after: { name: created.name, code: created.code, shortName: created.shortName },
          ...(input.ip ? { ip: input.ip } : {}),
          userAgent: input.userAgent,
          ...(input.traceId ? { traceId: input.traceId } : {}),
        })
        return created
      })
      return ok(project)
    } catch (error) {
      if (error instanceof PlatformTenantWriteError) return err('PLATFORM_TENANT' as const)
      if (pgCode(error) === UNIQUE_VIOLATION) return err('PROJECT_CODE_TAKEN' as const)
      throw error
    }
  }
}

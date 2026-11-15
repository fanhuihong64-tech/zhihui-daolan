import type { Project } from '@zhijing/contract'
import {
  buildCursorPage,
  type CursorPage,
  decodeCursor,
  err,
  isUuidV7,
  ok,
  type Result,
  uuidv7,
} from '@zhijing/core'
import type { OutboxEvent } from '@zhijing/db'
import { buildEvent } from '../../events.js'

/** 数据范围（第 3 道闸）：调用者能看到哪些项目。不传等于全部（仅内部调用与单测）。 */
export interface ProjectScope {
  kind: 'all' | 'projects' | 'regions' | 'own'
  projectIds: readonly string[]
  regions: readonly string[]
  userId: string
}

export interface ListProjectsQuery {
  tenantId: string
  scope?: ProjectScope | undefined
  cursor?: string | undefined
  limit: number
  status?: Project['status'] | undefined
}

export interface CreateProjectInput {
  tenantId: string
  name: string
  code: string
  /** 项目简称（设备自动命名用）；不传存 null */
  shortName?: string | null | undefined
  /** 创建人：数据范围「仅自己创建的」与新建者进入项目都按它 */
  createdBy?: string | null | undefined
  timeZone?: string | undefined
  status?: Project['status'] | undefined
  /** 写进事件信封，便于从事件追溯到请求 */
  traceId?: string | undefined
  /** 审计用：请求来源（与 actor 一起写进 project.created） */
  ip?: string | undefined
  userAgent?: string | undefined
}

/**
 * 项目仓储接口。路由只依赖它：生产用 PostgreSQL 实现（PgProjectRepository），单测用内存实现。
 * 写操作在同一事务里写业务表与 outbox（project.project.created 等事件）。
 */
export interface ProjectRepository {
  list(query: ListProjectsQuery): Promise<Result<CursorPage<Project>, 'INVALID_CURSOR'>>
  /** 按 ID 取一个项目；不存在、不属于该租户或不在数据范围内时返回 null */
  get(tenantId: string, id: string, scope?: ProjectScope): Promise<Project | null>
  /** 单位里建项目；平台方租户不建项目（客户的项目由平台在客户页建） */
  create(
    input: CreateProjectInput,
  ): Promise<Result<Project, 'PROJECT_CODE_TAKEN' | 'PLATFORM_TENANT'>>
}

/** 游标 = 上一页最后一行的 ID（UUIDv7 有序 = 创建时间从新到旧），两种实现共用。 */
export function parseProjectCursor(
  cursor: string | undefined,
): Result<string | undefined, 'INVALID_CURSOR'> {
  if (cursor === undefined) return ok(undefined)
  const decoded = decodeCursor<{ id: string }>(cursor)
  if (!decoded.ok || !isUuidV7(decoded.value?.id)) return err('INVALID_CURSOR' as const)
  return ok(decoded.value.id)
}

/** 内存实现只认"全部"与"指定项目"（内存行没有区域与创建人），其他范围一律看不到。 */
function inMemoryScope(scope: ProjectScope | undefined, row: Project): boolean {
  if (!scope || scope.kind === 'all') return true
  if (scope.kind === 'projects') return scope.projectIds.includes(row.id)
  return false
}

/** 内存实现（单元测试用）。排序与游标语义与 PG 实现一致；写入的事件放在 events 里供断言。 */
export class InMemoryProjectRepository implements ProjectRepository {
  readonly #rows: Project[]
  readonly events: OutboxEvent[] = []

  constructor(rows: readonly Project[]) {
    this.#rows = [...rows]
    this.#sort()
  }

  #sort() {
    this.#rows.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
  }

  async list(query: ListProjectsQuery) {
    const cursor = parseProjectCursor(query.cursor)
    if (!cursor.ok) return cursor
    const afterId = cursor.value
    const rows = this.#rows.filter(
      (row) =>
        row.tenantId === query.tenantId &&
        (query.status === undefined || row.status === query.status) &&
        (afterId === undefined || row.id < afterId) &&
        inMemoryScope(query.scope, row),
    )
    return ok(
      buildCursorPage(rows.slice(0, query.limit + 1), query.limit, (last) => ({ id: last.id })),
    )
  }

  async get(tenantId: string, id: string, scope?: ProjectScope) {
    return (
      this.#rows.find(
        (row) => row.tenantId === tenantId && row.id === id && inMemoryScope(scope, row),
      ) ?? null
    )
  }

  async create(input: CreateProjectInput) {
    if (this.#rows.some((row) => row.tenantId === input.tenantId && row.code === input.code)) {
      return err('PROJECT_CODE_TAKEN' as const)
    }
    const now = new Date().toISOString()
    const project: Project = {
      id: uuidv7(),
      tenantId: input.tenantId,
      name: input.name,
      code: input.code,
      timeZone: input.timeZone ?? 'Asia/Shanghai',
      status: input.status ?? 'draft',
      kind: 'other',
      address: null,
      center: null,
      languages: ['zh'],
      shortName: input.shortName ?? null,
      hiddenDeviceTypes: [],
      createdAt: now,
      updatedAt: now,
      version: 0,
    }
    this.#rows.push(project)
    this.#sort()
    this.events.push(
      buildEvent('project.project.created', {
        tenantId: input.tenantId,
        traceId: input.traceId,
        payload: { projectId: project.id, name: project.name },
      }),
    )
    return ok(project)
  }
}

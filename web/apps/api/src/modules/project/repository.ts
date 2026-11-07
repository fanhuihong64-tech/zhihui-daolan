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

export interface ListProjectsQuery {
  tenantId: string
  cursor?: string | undefined
  limit: number
  status?: Project['status'] | undefined
}

export interface CreateProjectInput {
  tenantId: string
  name: string
  code: string
  timeZone?: string | undefined
  status?: Project['status'] | undefined
  /** 写进事件信封，便于从事件追溯到请求 */
  traceId?: string | undefined
}

/**
 * 项目仓储接口。路由只依赖它：生产用 PostgreSQL 实现（PgProjectRepository），单测用内存实现。
 * 写操作在同一事务里写业务表与 outbox（project.project.created 等事件）。
 */
export interface ProjectRepository {
  list(query: ListProjectsQuery): Promise<Result<CursorPage<Project>, 'INVALID_CURSOR'>>
  /** 按 ID 取一个项目；不存在或不属于该租户时返回 null */
  get(tenantId: string, id: string): Promise<Project | null>
  create(input: CreateProjectInput): Promise<Result<Project, 'PROJECT_CODE_TAKEN'>>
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
        (afterId === undefined || row.id < afterId),
    )
    return ok(
      buildCursorPage(rows.slice(0, query.limit + 1), query.limit, (last) => ({ id: last.id })),
    )
  }

  async get(tenantId: string, id: string) {
    return this.#rows.find((row) => row.tenantId === tenantId && row.id === id) ?? null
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

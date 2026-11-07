import type { Project } from '@zhijing/contract'
import {
  buildCursorPage,
  type CursorPage,
  decodeCursor,
  err,
  isUuidV7,
  ok,
  type Result,
} from '@zhijing/core'

export interface ListProjectsQuery {
  tenantId: string
  cursor?: string | undefined
  limit: number
  status?: Project['status'] | undefined
}

/** 项目仓储接口。D3 换成 PostgreSQL 实现，调用方不变。 */
export interface ProjectRepository {
  list(query: ListProjectsQuery): Promise<Result<CursorPage<Project>, 'INVALID_CURSOR'>>
}

/**
 * 内存实现（M0 D2 演示用）。排序：ID 倒序（UUIDv7 有序 = 创建时间从新到旧），
 * 游标 = 上一页最后一行的 ID，下一页取"ID 更小"的行——与将来 PG 上的索引范围扫描一致。
 */
export class InMemoryProjectRepository implements ProjectRepository {
  readonly #rows: Project[]

  constructor(rows: readonly Project[]) {
    this.#rows = [...rows].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
  }

  async list(query: ListProjectsQuery) {
    let afterId: string | undefined
    if (query.cursor !== undefined) {
      const decoded = decodeCursor<{ id: string }>(query.cursor)
      if (!decoded.ok || !isUuidV7(decoded.value.id)) return err('INVALID_CURSOR' as const)
      afterId = decoded.value.id
    }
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
}

import type { Poi, PoiType, Route, Space } from '@zhijing/contract'
import {
  buildCursorPage,
  type CursorPage,
  decodeCursor,
  err,
  isUuidV7,
  ok,
  type Result,
} from '@zhijing/core'

export interface ListPoisQuery {
  tenantId: string
  projectId: string
  spaceId?: string | undefined
  typeId?: string | undefined
  cursor?: string | undefined
  limit: number
}

export interface ListRoutesQuery {
  tenantId: string
  spaceId: string
  cursor?: string | undefined
  limit: number
}

export interface SpaceCounts {
  spaces: number
  pois: number
  routes: number
}

/**
 * 空间模块仓储：空间、点位类型、点位、路线。只读（M0）；写入目前只有数据集导入工具。
 * 游标 = 上一页最后一行的 ID（UUIDv7，按创建顺序从旧到新）。
 */
export interface SpaceRepository {
  listSpaces(tenantId: string, projectId: string): Promise<Space[]>
  getSpace(tenantId: string, id: string): Promise<Space | null>
  listPoiTypes(tenantId: string, projectId: string): Promise<PoiType[]>
  listPois(query: ListPoisQuery): Promise<Result<CursorPage<Poi>, 'INVALID_CURSOR'>>
  listRoutes(query: ListRoutesQuery): Promise<Result<CursorPage<Route>, 'INVALID_CURSOR'>>
  countsForProject(tenantId: string, projectId: string): Promise<SpaceCounts>
}

export function parseIdCursor(
  cursor: string | undefined,
): Result<string | undefined, 'INVALID_CURSOR'> {
  if (cursor === undefined) return ok(undefined)
  const decoded = decodeCursor<{ id: string }>(cursor)
  if (!decoded.ok || !isUuidV7(decoded.value?.id)) return err('INVALID_CURSOR' as const)
  return ok(decoded.value.id)
}

const byIdAsc = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

function page<T extends { id: string }>(rows: T[], cursor: string | undefined, limit: number) {
  const after = parseIdCursor(cursor)
  if (!after.ok) return after
  const rest = rows.filter((row) => after.value === undefined || row.id > after.value)
  return ok(buildCursorPage(rest.slice(0, limit + 1), limit, (last) => ({ id: last.id })))
}

/** 内存实现（单元测试用），排序与游标语义与 PG 实现一致。 */
export class InMemorySpaceRepository implements SpaceRepository {
  readonly #spaces: Space[]
  readonly #types: PoiType[]
  readonly #pois: Poi[]
  readonly #routes: Route[]

  constructor(
    data: { spaces?: Space[]; poiTypes?: PoiType[]; pois?: Poi[]; routes?: Route[] } = {},
  ) {
    this.#spaces = [...(data.spaces ?? [])].sort((a, b) => a.sort - b.sort)
    this.#types = [...(data.poiTypes ?? [])].sort((a, b) => a.sort - b.sort)
    this.#pois = [...(data.pois ?? [])].sort(byIdAsc)
    this.#routes = [...(data.routes ?? [])].sort(byIdAsc)
  }

  async listSpaces(tenantId: string, projectId: string) {
    return this.#spaces.filter((s) => s.tenantId === tenantId && s.projectId === projectId)
  }

  async getSpace(tenantId: string, id: string) {
    return this.#spaces.find((s) => s.tenantId === tenantId && s.id === id) ?? null
  }

  async listPoiTypes(tenantId: string, projectId: string) {
    return this.#types.filter((t) => t.tenantId === tenantId && t.projectId === projectId)
  }

  async listPois(query: ListPoisQuery) {
    const rows = this.#pois.filter(
      (p) =>
        p.tenantId === query.tenantId &&
        p.projectId === query.projectId &&
        (query.spaceId === undefined || p.spaceId === query.spaceId) &&
        (query.typeId === undefined || p.typeId === query.typeId),
    )
    return page(rows, query.cursor, query.limit)
  }

  async listRoutes(query: ListRoutesQuery) {
    const rows = this.#routes.filter(
      (r) => r.tenantId === query.tenantId && r.spaceId === query.spaceId,
    )
    return page(rows, query.cursor, query.limit)
  }

  async countsForProject(tenantId: string, projectId: string) {
    const own = <T extends { tenantId: string; projectId: string }>(rows: T[]) =>
      rows.filter((r) => r.tenantId === tenantId && r.projectId === projectId).length
    return { spaces: own(this.#spaces), pois: own(this.#pois), routes: own(this.#routes) }
  }
}

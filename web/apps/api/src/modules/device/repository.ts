import type { Device, DeviceStatus } from '@zhijing/contract'
import { buildCursorPage, type CursorPage, ok, type Result } from '@zhijing/core'
import type { ProjectScope } from '../../context.js'
import { parseIdCursor } from '../space/repository.js'

export interface ListDevicesQuery {
  tenantId: string
  projectId?: string | undefined
  status?: DeviceStatus | undefined
  slotId?: string | undefined
  /** 数据范围（第 3 道闸）；不传为全部 */
  scope?: ProjectScope | undefined
  cursor?: string | undefined
  limit: number
  /** 计算在线状态的"现在"（测试注入）；默认取服务器当前时间 */
  now?: Date | undefined
}

export interface DeviceCounts {
  devices: number
  online: number
}

/**
 * 设备仓储（device 模块）。在线状态不落库：按 last_seen_at 与 DEVICE_ONLINE_WINDOW_SECONDS 实时计算。
 * 游标 = 上一页最后一行的 ID（按创建顺序从旧到新）。
 */
export interface DeviceRepository {
  list(query: ListDevicesQuery): Promise<Result<CursorPage<Device>, 'INVALID_CURSOR'>>
  get(tenantId: string, id: string, now?: Date): Promise<Device | null>
  countsForProject(tenantId: string, projectId: string, now?: Date): Promise<DeviceCounts>
}

/** 内存实现（单元测试用）：行里的 status 视为已算好的值 */
export class InMemoryDeviceRepository implements DeviceRepository {
  readonly #rows: Device[]

  constructor(rows: readonly Device[] = []) {
    this.#rows = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))
  }

  async list(query: ListDevicesQuery) {
    const after = parseIdCursor(query.cursor)
    if (!after.ok) return after
    const rows = this.#rows.filter(
      (d) =>
        d.tenantId === query.tenantId &&
        (query.projectId === undefined || d.projectId === query.projectId) &&
        (query.status === undefined || d.status === query.status) &&
        (query.slotId === undefined || d.slotId === query.slotId) &&
        (query.scope?.kind !== 'projects' || query.scope.projectIds.includes(d.projectId)) &&
        (after.value === undefined || d.id > after.value),
    )
    return ok(
      buildCursorPage(rows.slice(0, query.limit + 1), query.limit, (last) => ({ id: last.id })),
    )
  }

  async get(tenantId: string, id: string) {
    return this.#rows.find((d) => d.tenantId === tenantId && d.id === id) ?? null
  }

  async countsForProject(tenantId: string, projectId: string) {
    const own = this.#rows.filter(
      (d) => d.tenantId === tenantId && d.projectId === projectId && d.lifecycle === 'active',
    )
    return { devices: own.length, online: own.filter((d) => d.status === 'online').length }
  }
}

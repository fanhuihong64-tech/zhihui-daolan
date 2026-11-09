import {
  assistTierFor,
  DEVICE_ONLINE_WINDOW_SECONDS,
  type Device,
  deviceStatusAt,
} from '@zhijing/contract'
import { buildCursorPage, ok } from '@zhijing/core'
import {
  and,
  asc,
  count,
  type Database,
  type DeviceRow,
  devices,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  projects,
  type SQL,
  sql,
  withTenant,
} from '@zhijing/db'
import { projectScopeCondition } from '../project/repository.pg.js'
import { parseIdCursor } from '../space/repository.js'
import type { DeviceRepository, ListDevicesQuery } from './repository.js'

export function toDevice(row: DeviceRow, now: Date): Device {
  return {
    id: row.id,
    tenantId: row.tenantId,
    projectId: row.projectId,
    spaceId: row.spaceId,
    name: row.name,
    model: row.model,
    serialNumber: row.serialNumber,
    assetTag: row.assetTag,
    position:
      row.x !== null && row.y !== null ? { pixel: { x: row.x, y: row.y }, floor: row.floor } : null,
    geo: row.location,
    status: deviceStatusAt(row.lastSeenAt, now, row.lastDisconnectedAt),
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
    softwareVersion: row.softwareVersion,
    contentVersion: row.contentVersion,
    ipAddress: row.ipAddress,
    os: row.os,
    slotId: row.slotId,
    lifecycle: row.lifecycle as Device['lifecycle'],
    activatedAt: row.activatedAt?.toISOString() ?? null,
    macAddress: row.macAddress,
    lastDisconnectedAt: row.lastDisconnectedAt?.toISOString() ?? null,
    health: row.health as Device['health'],
    healthIssues: (row.healthIssues ?? []) as Device['healthIssues'],
    telemetry: (row.telemetry ?? null) as Device['telemetry'],
    capabilities: (row.capabilities ?? null) as Device['capabilities'],
    assistTier: row.capabilities
      ? assistTierFor(row.capabilities as NonNullable<Device['capabilities']>)
      : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  }
}

/** 在线窗口的起点：last_seen_at 不早于它即为在线 */
const onlineSince = (now: Date) => new Date(now.getTime() - DEVICE_ONLINE_WINDOW_SECONDS * 1000)

export class PgDeviceRepository implements DeviceRepository {
  readonly #db: Database

  constructor(db: Database) {
    this.#db = db
  }

  async list(query: ListDevicesQuery) {
    const cursor = parseIdCursor(query.cursor)
    if (!cursor.ok) return cursor
    const now = query.now ?? new Date()
    const conditions: SQL[] = [eq(devices.tenantId, query.tenantId), isNull(devices.deletedAt)]
    if (query.projectId) conditions.push(eq(devices.projectId, query.projectId))
    if (query.slotId) conditions.push(eq(devices.slotId, query.slotId))
    const scoped = projectScopeCondition(query.scope)
    if (scoped)
      conditions.push(
        inArray(
          devices.projectId,
          this.#db.select({ id: projects.id }).from(projects).where(scoped),
        ),
      )
    // 在线：在窗口内有心跳，且之后没有断开
    const notDisconnected = sql`(${devices.lastDisconnectedAt} is null or ${devices.lastDisconnectedAt} < ${devices.lastSeenAt})`
    if (query.status === 'online')
      conditions.push(gte(devices.lastSeenAt, onlineSince(now)), notDisconnected)
    if (query.status === 'never') conditions.push(isNull(devices.lastSeenAt))
    if (query.status === 'offline') {
      conditions.push(
        and(
          isNotNull(devices.lastSeenAt),
          sql`(${devices.lastSeenAt} < ${onlineSince(now)} or ${devices.lastDisconnectedAt} >= ${devices.lastSeenAt})`,
        ) as SQL,
      )
    }
    if (cursor.value) conditions.push(gt(devices.id, cursor.value))
    const rows = await withTenant(this.#db, query.tenantId, (tx) =>
      tx
        .select()
        .from(devices)
        .where(and(...conditions))
        .orderBy(asc(devices.id))
        .limit(query.limit + 1),
    )
    return ok(
      buildCursorPage(
        rows.map((row) => toDevice(row, now)),
        query.limit,
        (last) => ({ id: last.id }),
      ),
    )
  }

  async get(tenantId: string, id: string, now = new Date()) {
    const [row] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(devices)
        .where(and(eq(devices.tenantId, tenantId), eq(devices.id, id), isNull(devices.deletedAt))),
    )
    return row ? toDevice(row, now) : null
  }

  async countsForProject(tenantId: string, projectId: string, now = new Date()) {
    return withTenant(this.#db, tenantId, async (tx) => {
      const base = and(
        eq(devices.tenantId, tenantId),
        eq(devices.projectId, projectId),
        isNull(devices.deletedAt),
      )
      const [all] = await tx.select({ n: count() }).from(devices).where(base)
      const [online] = await tx
        .select({ n: count() })
        .from(devices)
        .where(
          and(
            base,
            gte(devices.lastSeenAt, onlineSince(now)),
            sql`(${devices.lastDisconnectedAt} is null or ${devices.lastDisconnectedAt} < ${devices.lastSeenAt})`,
          ),
        )
      return { devices: all?.n ?? 0, online: online?.n ?? 0 }
    })
  }
}

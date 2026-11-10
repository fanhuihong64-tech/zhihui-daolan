import {
  assistTierFor,
  DEVICE_ONLINE_WINDOW_SECONDS,
  type Device,
  type DeviceConfigStatus,
  type DeviceDesiredConfig,
  deviceStatusAt,
} from '@zhijing/contract'
import { buildCursorPage, ok } from '@zhijing/core'
import {
  and,
  asc,
  count,
  type Database,
  type DeviceRow,
  deviceCommands,
  deviceSlots,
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
import { actualConfig, CONFIG_COMMAND_KINDS, configStatusFor, effectiveDesired } from './config.js'
import type { DeviceRepository, ListDevicesQuery } from './repository.js'

export function toDevice(
  row: DeviceRow,
  now: Date,
  config?: { desiredConfig: DeviceDesiredConfig; configStatus: DeviceConfigStatus | null },
): Device {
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
    ...(config ? { desiredConfig: config.desiredConfig, configStatus: config.configStatus } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  }
}

/**
 * 给设备行批量补上配置口径（0029）：期望配置（设备位优先合并）与派生同步状态。
 * 三笔批量查询（设备位期望、未完结配置指令、最近完结配置指令），不逐行查。
 * fleet 与仓储共用，保证设备详情、列表、认领结果口径一致。
 */
export async function withConfigState(
  db: Database,
  tenantId: string,
  rows: DeviceRow[],
  now: Date,
): Promise<Device[]> {
  if (!rows.length) return []
  const slotIds = [...new Set(rows.map((r) => r.slotId).filter((x): x is string => !!x))]
  const deviceIds = rows.map((r) => r.id)
  const { slotDesired, openDevices, lastFinished } = await withTenant(db, tenantId, async (tx) => {
    const slotDesired = new Map<string, DeviceDesiredConfig>()
    if (slotIds.length) {
      const slots = await tx
        .select({ id: deviceSlots.id, desiredConfig: deviceSlots.desiredConfig })
        .from(deviceSlots)
        .where(inArray(deviceSlots.id, slotIds))
      for (const s of slots) slotDesired.set(s.id, (s.desiredConfig ?? {}) as DeviceDesiredConfig)
    }
    const open = await tx
      .select({ deviceId: deviceCommands.deviceId })
      .from(deviceCommands)
      .where(
        and(
          inArray(deviceCommands.deviceId, deviceIds),
          inArray(deviceCommands.kind, [...CONFIG_COMMAND_KINDS]),
          inArray(deviceCommands.status, ['queued', 'delivered', 'acknowledged']),
        ),
      )
    const finished = await tx.execute<{ device_id: string; status: string }>(sql`
      select distinct on (device_id) device_id, status
        from device_commands
       where device_id in (${sql.join(
         deviceIds.map((id) => sql`${id}`),
         sql`, `,
       )})
         and kind in ('setVolume', 'setBrightness', 'setPowerSchedule')
         and status in ('succeeded', 'failed', 'rejected', 'expired')
       order by device_id, id desc`)
    return {
      slotDesired,
      openDevices: new Set(open.map((o) => o.deviceId)),
      lastFinished: new Map(finished.rows.map((r) => [r.device_id, r.status])),
    }
  })
  return rows.map((row) => {
    const desired = effectiveDesired(
      (row.desiredConfig ?? {}) as DeviceDesiredConfig,
      row.slotId ? slotDesired.get(row.slotId) : undefined,
    )
    return toDevice(row, now, {
      desiredConfig: desired,
      configStatus: configStatusFor({
        desired,
        actual: actualConfig({
          appliedConfig: (row.appliedConfig ?? {}) as Record<string, unknown>,
          telemetry: (row.telemetry ?? null) as Record<string, unknown> | null,
        }),
        hasOpenConfigCommand: openDevices.has(row.id),
        lastFinishedConfigStatus: lastFinished.get(row.id) ?? null,
      }),
    })
  })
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
    const decorated = await withConfigState(this.#db, query.tenantId, rows, now)
    return ok(buildCursorPage(decorated, query.limit, (last) => ({ id: last.id })))
  }

  async get(tenantId: string, id: string, now = new Date()) {
    const [row] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(devices)
        .where(and(eq(devices.tenantId, tenantId), eq(devices.id, id), isNull(devices.deletedAt))),
    )
    if (!row) return null
    const [device] = await withConfigState(this.#db, tenantId, [row], now)
    return device ?? null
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

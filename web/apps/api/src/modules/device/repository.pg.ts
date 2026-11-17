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
 * 批量查询（设备位期望、未完结/最近完结/最近失败/最近成功的配置指令，必要时加失败后心跳），不逐行查。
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
  const facts = await withTenant(db, tenantId, async (tx) => {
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
    // R7 口径补证：最近一次失败完结的配置指令、最近一次成功完结的配置指令，
    // 以及失败之后的心跳（判「实际曾追上过」用）。指令 id 是 uuidv7，大小即时间序。
    const failed = await tx.execute<{
      device_id: string
      id: string
      completed_at: Date | null
    }>(sql`
      select distinct on (device_id) device_id, id, completed_at
        from device_commands
       where device_id in (${sql.join(
         deviceIds.map((id) => sql`${id}`),
         sql`, `,
       )})
         and kind in ('setVolume', 'setBrightness', 'setPowerSchedule')
         and status in ('failed', 'rejected', 'expired')
       order by device_id, id desc`)
    const succeeded = await tx.execute<{ device_id: string; id: string }>(sql`
      select distinct on (device_id) device_id, id
        from device_commands
       where device_id in (${sql.join(
         deviceIds.map((id) => sql`${id}`),
         sql`, `,
       )})
         and kind in ('setVolume', 'setBrightness', 'setPowerSchedule')
         and status = 'succeeded'
       order by device_id, id desc`)
    const failedBy = new Map(failed.rows.map((r) => [r.device_id, r]))
    const succeededBy = new Map(succeeded.rows.map((r) => [r.device_id, r.id]))
    // 失败之后的心跳取证（F6）：只对「有失败、无更晚成功回执」且期望键只有音量/亮度
    // （心跳只报这两键，期望含别的键时心跳证明不了追平）的设备查。旧实现把全部候选
    // 设备的心跳按时间全局取 5000 条封顶，设备/心跳一多就把靠后设备的证据挤掉、
    // 误判「从未追上」。改成 SQL 里按设备聚合：每台候选设备只回一行——失败完结之后
    // 最新的一条心跳，以及「失败后是否出现过把期望键全部报到期望值的心跳」
    // （EXISTS 命中即止）。行数与候选设备数同量级，没有全局封顶；
    // device_heartbeats_device_idx (tenant_id, device_id, received_at) 现成支撑。
    const candidates = rows.flatMap((row) => {
      const f = failedBy.get(row.id)
      if (!f) return []
      const okId = succeededBy.get(row.id)
      if (okId && okId > f.id) return []
      const desired = effectiveDesired(
        (row.desiredConfig ?? {}) as DeviceDesiredConfig,
        row.slotId ? slotDesired.get(row.slotId) : undefined,
      )
      const keys = Object.keys(desired)
      if (!keys.length || keys.some((k) => k !== 'volume' && k !== 'brightness')) return []
      const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
      const volume = numOrNull(desired.volume)
      const brightness = numOrNull(desired.brightness)
      // 期望键在、但值不是数字：心跳只报数字，永远证明不了追平，与旧口径一致地不取证
      if (
        (desired.volume !== undefined && volume === null) ||
        (desired.brightness !== undefined && brightness === null)
      )
        return []
      return [
        {
          deviceId: row.id,
          failedAt: f.completed_at ? new Date(f.completed_at) : null,
          volume,
          brightness,
        },
      ]
    })
    const heartbeatFacts = new Map<
      string,
      { payload: unknown; receivedAt: Date; caughtUp: boolean }
    >()
    if (candidates.length) {
      const num = (key: string) =>
        sql`(case when h.payload ->> '${sql.raw(key)}' ~ '^-?[0-9]+(\\.[0-9]+)?([eE][+-]?[0-9]+)?$' then (h.payload ->> '${sql.raw(key)}')::float8 end)`
      const result = await tx.execute<{
        device_id: string
        latest_payload: unknown
        latest_at: Date | string | null
        caught_up: boolean
      }>(sql`
        select c.device_id,
               lat.payload as latest_payload,
               lat.received_at as latest_at,
               exists(
                 select 1
                   from device_heartbeats h
                  where h.device_id = c.device_id
                    and h.received_at > coalesce(c.failed_at, '-infinity'::timestamptz)
                    and (c.volume is null or ${num('volume')} = c.volume)
                    and (c.brightness is null or ${num('brightness')} = c.brightness)
               ) as caught_up
          from (values ${sql.join(
            candidates.map(
              (c) =>
                sql`(${c.deviceId}::uuid, ${c.failedAt}::timestamptz, ${c.volume}::float8, ${c.brightness}::float8)`,
            ),
            sql`, `,
          )}) as c(device_id, failed_at, volume, brightness)
          left join lateral (
            select h.payload, h.received_at
              from device_heartbeats h
             where h.device_id = c.device_id
               and h.received_at > coalesce(c.failed_at, '-infinity'::timestamptz)
             order by h.received_at desc
             limit 1
          ) lat on true`)
      for (const r of result.rows)
        heartbeatFacts.set(r.device_id, {
          payload: r.latest_payload,
          receivedAt: r.latest_at ? new Date(r.latest_at) : new Date(0),
          caughtUp: r.caught_up === true,
        })
    }
    return {
      slotDesired,
      openDevices: new Set(open.map((o) => o.deviceId)),
      lastFinished: new Map(finished.rows.map((r) => [r.device_id, r.status])),
      failedBy,
      succeededBy,
      heartbeatFacts,
    }
  })
  const { slotDesired, openDevices, lastFinished, failedBy, succeededBy, heartbeatFacts } = facts
  const desiredOf = (row: DeviceRow) =>
    effectiveDesired(
      (row.desiredConfig ?? {}) as DeviceDesiredConfig,
      row.slotId ? slotDesired.get(row.slotId) : undefined,
    )
  /** 失败之后实际曾追上：更晚的成功回执，或失败后有心跳把遥测键全部报到期望值（SQL 已按设备判好） */
  const recoveredAfterFailure = (row: DeviceRow): boolean => {
    const failed = failedBy.get(row.id)
    if (!failed) return false
    const okId = succeededBy.get(row.id)
    if (okId && okId > failed.id) return true
    return heartbeatFacts.get(row.id)?.caughtUp === true
  }
  return rows.map((row) => {
    const desired = desiredOf(row)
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
        recoveredAfterFailure: recoveredAfterFailure(row),
        deviceOnline: deviceStatusAt(row.lastSeenAt, now, row.lastDisconnectedAt) === 'online',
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
        // 已退役的不算在役设备：不计入总数和在线数（t3h）
        eq(devices.lifecycle, 'active'),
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

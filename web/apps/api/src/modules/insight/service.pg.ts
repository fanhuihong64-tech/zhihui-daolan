import type { DeviceUsageBatch } from '@zhijing/contract'
import {
  and,
  type Database,
  deviceSlots,
  devices,
  eq,
  gte,
  inArray,
  insightDailyHour,
  insightDailyPoi,
  insightDailyProject,
  insightDailySlot,
  insightEvents,
  insightRecomputeDays,
  isNull,
  lte,
  pois,
  projects,
  sql,
  withTenant,
} from '@zhijing/db'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import type { ProjectScope } from '../../context.js'
import { projectScopeCondition } from '../project/repository.pg.js'

export interface InsightActor {
  tenantId: string
  userId: string
  scope?: ProjectScope | undefined
  ip?: string | undefined
  userAgent?: string | undefined
  traceId?: string | undefined
}

export interface InsightServiceOptions {
  db: Database
  now?: () => Date
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void }
}

/** 单次会话时长封顶（毫秒）：卡住没正常结束的会话不把平均停留拉高。 */
export const SESSION_DURATION_CAP_MS = 2 * 3600 * 1000
/** 发生时间与接收时间偏差超过这个值，按接收时间切日（终端时钟明显不对）。 */
export const CLOCK_SKEW_MAX_MS = 24 * 3600 * 1000
/** 原始事件保留天数。 */
export const RAW_RETENTION_DAYS = 90
/** 清理时每批最多删的行数，避免长事务。 */
export const CLEANUP_BATCH = 5000

const DAY_MS = 24 * 3600 * 1000

/** 某瞬间在指定时区下的日期（yyyy-mm-dd）。 */
export function dayInZone(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

function assertRange(from: string, to: string): void {
  if (from > to) throw contractError('INSIGHT_RANGE_INVALID', { detail: '结束日期早于开始日期' })
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS
  if (Number.isNaN(span) || span > 366)
    throw contractError('INSIGHT_RANGE_INVALID', { detail: '范围最长 366 天' })
}

interface RangeInput {
  projectId: string
  from: string
  to: string
  slotId?: string | null
}

/**
 * 数据统计（迁移 0023）：终端互动事件入库（幂等）、按天汇总（可重算）、后台查询与导出。
 * 事件经网关长连接以 usageBatch 上报，uplink 消费端调用 ingestBatch；设备与设备位以库中为准。
 */
export class InsightService {
  readonly #db: Database
  readonly #now: () => Date
  readonly #log: InsightServiceOptions['log']
  #lastCleanupAt = 0

  constructor(options: InsightServiceOptions) {
    this.#db = options.db
    this.#now = options.now ?? (() => new Date())
    this.#log = options.log
  }

  // ── 入库 ──────────────────────────────────────────────

  /** 一批事件入库：按事件 ID 去重（on conflict do nothing），受影响的（项目，日期）登记待重算。 */
  async ingestBatch(
    tenantId: string,
    deviceId: string,
    batch: DeviceUsageBatch,
  ): Promise<{ inserted: number; duplicates: number }> {
    const receivedAt = this.#now()
    return withTenant(this.#db, tenantId, async (tx) => {
      const [device] = await tx
        .select({ projectId: devices.projectId, slotId: devices.slotId })
        .from(devices)
        .where(and(eq(devices.id, deviceId), isNull(devices.deletedAt)))
      if (!device) return { inserted: 0, duplicates: batch.events.length }
      const [project] = await tx
        .select({ timeZone: projects.timeZone })
        .from(projects)
        .where(eq(projects.id, device.projectId))
      const timeZone = project?.timeZone ?? 'Asia/Shanghai'

      let inserted = 0
      const days = new Set<string>()
      for (const e of batch.events) {
        const occurredAt = new Date(e.occurredAt)
        const effAt =
          Math.abs(occurredAt.getTime() - receivedAt.getTime()) > CLOCK_SKEW_MAX_MS
            ? receivedAt
            : occurredAt
        const day = dayInZone(effAt, timeZone)
        const rows = await tx
          .insert(insightEvents)
          .values({
            id: e.id,
            tenantId,
            projectId: device.projectId,
            deviceId,
            slotId: device.slotId,
            sessionId: e.sessionId,
            type: e.type,
            lang: e.lang,
            releaseSeq: e.releaseSeq,
            objectId: e.objectId,
            durationMs: e.durationMs,
            completed: e.completed,
            toLang: e.toLang,
            occurredAt,
            receivedAt,
            effAt,
            day,
          })
          .onConflictDoNothing({ target: insightEvents.id })
          .returning({ id: insightEvents.id })
        if (rows.length > 0) {
          inserted++
          days.add(day)
        }
      }
      for (const day of days) {
        await tx
          .insert(insightRecomputeDays)
          .values({ tenantId, projectId: device.projectId, day })
          .onConflictDoNothing()
      }
      return { inserted, duplicates: batch.events.length - inserted }
    })
  }

  // ── 汇总 ──────────────────────────────────────────────

  /** 整日重算：从原始表聚合覆盖四张汇总表；当天没有事件时清掉旧汇总行。 */
  async aggregateDay(tenantId: string, projectId: string, day: string): Promise<void> {
    await withTenant(this.#db, tenantId, async (tx) => {
      const [project] = await tx
        .select({ timeZone: projects.timeZone })
        .from(projects)
        .where(eq(projects.id, projectId))
      if (!project) return
      const tz = project.timeZone
      const cap = SESSION_DURATION_CAP_MS

      const agg = sql`
        count(*) filter (where type = 'session.started')::int as sessions,
        count(*) filter (where type = 'session.ended')::int as ended_sessions,
        coalesce(sum(least(duration_ms, ${cap})) filter (where type = 'session.ended'), 0)::bigint as duration_ms,
        count(*) filter (where type = 'poi.opened')::int as poi_opens,
        count(*) filter (where type = 'narration.played')::int as plays,
        count(*) filter (where type = 'narration.played' and completed is true)::int as completed,
        count(*) filter (where type = 'route.generated')::int as routes,
        count(*) filter (where type = 'qr.handoff')::int as qr,
        count(*) filter (where type = 'assist.requested')::int as assist,
        count(*) filter (where type = 'notice.opened')::int as notice_opens`

      // 项目级
      const projRows = (
        await tx.execute(sql`
        select ${agg} from insight_events where project_id = ${projectId} and day = ${day}`)
      ).rows as unknown as Array<Record<string, number>>
      const p = projRows[0]
      await tx
        .delete(insightDailyProject)
        .where(and(eq(insightDailyProject.projectId, projectId), eq(insightDailyProject.day, day)))
      if (
        p &&
        Number(p.sessions) +
          Number(p.poi_opens) +
          Number(p.plays) +
          Number(p.routes) +
          Number(p.qr) +
          Number(p.assist) +
          Number(p.notice_opens) >
          0
      ) {
        const langRows = (
          await tx.execute(sql`
          select lang, count(*)::int as n from insight_events
          where project_id = ${projectId} and day = ${day} and type = 'session.started'
          group by lang`)
        ).rows as unknown as Array<{ lang: string; n: number }>
        const languages: Record<string, number> = {}
        for (const r of langRows) languages[r.lang] = Number(r.n)
        await tx.insert(insightDailyProject).values({
          tenantId,
          projectId,
          day,
          sessions: Number(p.sessions),
          endedSessions: Number(p.ended_sessions),
          sessionDurationMs: Number(p.duration_ms),
          poiOpens: Number(p.poi_opens),
          narrationPlays: Number(p.plays),
          narrationCompleted: Number(p.completed),
          routes: Number(p.routes),
          qrHandoffs: Number(p.qr),
          assistRequests: Number(p.assist),
          noticeOpens: Number(p.notice_opens),
          languages,
          computedAt: this.#now(),
        })
      }

      // 设备位级
      await tx
        .delete(insightDailySlot)
        .where(and(eq(insightDailySlot.projectId, projectId), eq(insightDailySlot.day, day)))
      const slotRows = (
        await tx.execute(sql`
        select slot_id, ${agg} from insight_events
        where project_id = ${projectId} and day = ${day} and slot_id is not null
        group by slot_id`)
      ).rows as unknown as Array<Record<string, number | string>>
      for (const s of slotRows) {
        await tx.insert(insightDailySlot).values({
          tenantId,
          projectId,
          slotId: String(s.slot_id),
          day,
          sessions: Number(s.sessions),
          endedSessions: Number(s.ended_sessions),
          sessionDurationMs: Number(s.duration_ms),
          poiOpens: Number(s.poi_opens),
          narrationPlays: Number(s.plays),
          narrationCompleted: Number(s.completed),
          routes: Number(s.routes),
          qrHandoffs: Number(s.qr),
          assistRequests: Number(s.assist),
          noticeOpens: Number(s.notice_opens),
          computedAt: this.#now(),
        })
      }

      // 小时级（项目时区）
      await tx
        .delete(insightDailyHour)
        .where(and(eq(insightDailyHour.projectId, projectId), eq(insightDailyHour.day, day)))
      const hourRows = (
        await tx.execute(sql`
        select extract(hour from eff_at at time zone ${tz})::int as hour,
          count(*) filter (where type = 'session.started')::int as sessions,
          count(*) filter (where type = 'poi.opened')::int as poi_opens,
          count(*) filter (where type = 'route.generated')::int as routes
        from insight_events where project_id = ${projectId} and day = ${day}
        group by hour`)
      ).rows as unknown as Array<Record<string, number>>
      for (const h of hourRows) {
        await tx.insert(insightDailyHour).values({
          tenantId,
          projectId,
          day,
          hour: Number(h.hour),
          sessions: Number(h.sessions),
          poiOpens: Number(h.poi_opens),
          routes: Number(h.routes),
          computedAt: this.#now(),
        })
      }

      // 点位级
      await tx
        .delete(insightDailyPoi)
        .where(and(eq(insightDailyPoi.projectId, projectId), eq(insightDailyPoi.day, day)))
      const poiRows = (
        await tx.execute(sql`
        select object_id as poi_id,
          count(*) filter (where type = 'poi.opened')::int as opens,
          count(*) filter (where type = 'narration.played')::int as plays,
          count(*) filter (where type = 'narration.played' and completed is true)::int as completed,
          count(*) filter (where type = 'route.generated')::int as routes
        from insight_events
        where project_id = ${projectId} and day = ${day} and object_id is not null
          and type in ('poi.opened', 'narration.played', 'route.generated')
        group by object_id`)
      ).rows as unknown as Array<Record<string, number | string>>
      for (const r of poiRows) {
        await tx.insert(insightDailyPoi).values({
          tenantId,
          projectId,
          poiId: String(r.poi_id),
          day,
          opens: Number(r.opens),
          narrationPlays: Number(r.plays),
          narrationCompleted: Number(r.completed),
          routes: Number(r.routes),
          computedAt: this.#now(),
        })
      }
    })
  }

  /** 维护循环：重算待处理日期；原始事件过期清理（每实例至多每 6 小时一轮，分批删）。 */
  async maintain(tenantIds: string[]): Promise<{ recomputed: number; cleaned: number }> {
    let recomputed = 0
    let cleaned = 0
    // 清理节流按整轮算：先定本轮清不清，再对每个租户都清（原先在租户循环里置时间戳，只有第一个租户会被清）
    const cleanupDue = this.#now().getTime() - this.#lastCleanupAt > 6 * 3600 * 1000
    if (cleanupDue) this.#lastCleanupAt = this.#now().getTime()
    for (const tenantId of tenantIds) {
      const pending = await withTenant(this.#db, tenantId, (tx) =>
        tx
          .select({ projectId: insightRecomputeDays.projectId, day: insightRecomputeDays.day })
          .from(insightRecomputeDays)
          .limit(100),
      )
      for (const row of pending) {
        await this.aggregateDay(tenantId, row.projectId, row.day)
        await withTenant(this.#db, tenantId, (tx) =>
          tx
            .delete(insightRecomputeDays)
            .where(
              and(
                eq(insightRecomputeDays.projectId, row.projectId),
                eq(insightRecomputeDays.day, row.day),
              ),
            ),
        )
        recomputed++
      }
      if (cleanupDue) cleaned += await this.#cleanupTenant(tenantId)
    }
    return { recomputed, cleaned }
  }

  async #cleanupTenant(tenantId: string): Promise<number> {
    const cutoff = new Date(this.#now().getTime() - RAW_RETENTION_DAYS * DAY_MS)
    let total = 0
    for (let i = 0; i < 10; i++) {
      const n = await withTenant(this.#db, tenantId, async (tx) => {
        const res = await tx.execute(sql`
          delete from insight_events where id in (
            select id from insight_events where received_at < ${cutoff.toISOString()} limit ${CLEANUP_BATCH}
          )`)
        return res.rowCount ?? 0
      })
      total += n
      if (n < CLEANUP_BATCH) break
    }
    return total
  }

  // ── 查询 ──────────────────────────────────────────────

  async #project(actor: InsightActor, projectId: string) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const [row] = await tx
        .select({ id: projects.id, languages: projects.languages, timeZone: projects.timeZone })
        .from(projects)
        .where(
          and(
            eq(projects.id, projectId),
            isNull(projects.deletedAt),
            projectScopeCondition(actor.scope),
          ),
        )
      if (!row) throw contractError('PROJECT_NOT_FOUND', { projectId })
      return row
    })
  }

  async overview(actor: InsightActor, input: RangeInput) {
    assertRange(input.from, input.to)
    await this.#project(actor, input.projectId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const slotId = input.slotId ?? null
      const rows = slotId
        ? await tx
            .select()
            .from(insightDailySlot)
            .where(
              and(
                eq(insightDailySlot.projectId, input.projectId),
                eq(insightDailySlot.slotId, slotId),
                gte(insightDailySlot.day, input.from),
                lte(insightDailySlot.day, input.to),
              ),
            )
        : await tx
            .select()
            .from(insightDailyProject)
            .where(
              and(
                eq(insightDailyProject.projectId, input.projectId),
                gte(insightDailyProject.day, input.from),
                lte(insightDailyProject.day, input.to),
              ),
            )
      let sessions = 0,
        ended = 0,
        duration = 0,
        poiOpens = 0,
        plays = 0,
        completed = 0,
        routes = 0,
        qr = 0,
        assist = 0,
        noticeOpens = 0
      const languages: Record<string, number> = {}
      for (const r of rows) {
        sessions += r.sessions
        ended += r.endedSessions
        duration += r.sessionDurationMs
        poiOpens += r.poiOpens
        plays += r.narrationPlays
        completed += r.narrationCompleted
        routes += r.routes
        qr += r.qrHandoffs
        assist += r.assistRequests
        noticeOpens += r.noticeOpens
        if ('languages' in r) {
          for (const [lang, n] of Object.entries(r.languages as Record<string, number>))
            languages[lang] = (languages[lang] ?? 0) + n
        }
      }
      return {
        sessions,
        endedSessions: ended,
        avgSessionMs: ended > 0 ? duration / ended : 0,
        poiOpens,
        narrationPlays: plays,
        narrationCompleted: completed,
        completionRate: plays > 0 ? completed / plays : 0,
        routes,
        qrHandoffs: qr,
        assistRequests: assist,
        noticeOpens,
        languages: Object.entries(languages)
          .map(([lang, n]) => ({ lang, sessions: n }))
          .sort((a, b) => b.sessions - a.sessions),
      }
    })
  }

  async trend(actor: InsightActor, input: RangeInput & { granularity: 'day' | 'hour' }) {
    assertRange(input.from, input.to)
    await this.#project(actor, input.projectId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      if (input.granularity === 'hour') {
        const rows = await tx
          .select()
          .from(insightDailyHour)
          .where(
            and(
              eq(insightDailyHour.projectId, input.projectId),
              gte(insightDailyHour.day, input.from),
              lte(insightDailyHour.day, input.to),
            ),
          )
        const byHour = new Map<number, { sessions: number; poiOpens: number; routes: number }>()
        for (const r of rows) {
          const cur = byHour.get(r.hour) ?? { sessions: 0, poiOpens: 0, routes: 0 }
          cur.sessions += r.sessions
          cur.poiOpens += r.poiOpens
          cur.routes += r.routes
          byHour.set(r.hour, cur)
        }
        return {
          granularity: 'hour' as const,
          buckets: Array.from({ length: 24 }, (_, h) => {
            const cur = byHour.get(h) ?? { sessions: 0, poiOpens: 0, routes: 0 }
            return {
              bucket: String(h).padStart(2, '0'),
              sessions: cur.sessions,
              avgSessionMs: 0,
              poiOpens: cur.poiOpens,
              routes: cur.routes,
            }
          }),
        }
      }
      const slotId = input.slotId ?? null
      const rows = slotId
        ? await tx
            .select()
            .from(insightDailySlot)
            .where(
              and(
                eq(insightDailySlot.projectId, input.projectId),
                eq(insightDailySlot.slotId, slotId),
                gte(insightDailySlot.day, input.from),
                lte(insightDailySlot.day, input.to),
              ),
            )
        : await tx
            .select()
            .from(insightDailyProject)
            .where(
              and(
                eq(insightDailyProject.projectId, input.projectId),
                gte(insightDailyProject.day, input.from),
                lte(insightDailyProject.day, input.to),
              ),
            )
      const byDay = new Map(rows.map((r) => [r.day, r]))
      const buckets = []
      for (let d = input.from; d <= input.to; d = addDays(d, 1)) {
        const r = byDay.get(d)
        buckets.push({
          bucket: d,
          sessions: r?.sessions ?? 0,
          avgSessionMs: r && r.endedSessions > 0 ? r.sessionDurationMs / r.endedSessions : 0,
          poiOpens: r?.poiOpens ?? 0,
          routes: r?.routes ?? 0,
        })
      }
      return { granularity: 'day' as const, buckets }
    })
  }

  async topPois(actor: InsightActor, input: RangeInput) {
    assertRange(input.from, input.to)
    const project = await this.#project(actor, input.projectId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(insightDailyPoi)
        .where(
          and(
            eq(insightDailyPoi.projectId, input.projectId),
            gte(insightDailyPoi.day, input.from),
            lte(insightDailyPoi.day, input.to),
          ),
        )
      const byPoi = new Map<
        string,
        { opens: number; plays: number; completed: number; routes: number }
      >()
      for (const r of rows) {
        const cur = byPoi.get(r.poiId) ?? { opens: 0, plays: 0, completed: 0, routes: 0 }
        cur.opens += r.opens
        cur.plays += r.narrationPlays
        cur.completed += r.narrationCompleted
        cur.routes += r.routes
        byPoi.set(r.poiId, cur)
      }
      const top = [...byPoi.entries()]
        .sort((a, b) => b[1].opens - a[1].opens || b[1].plays - a[1].plays)
        .slice(0, 10)
      const ids = top.map(([id]) => id)
      const nameRows = ids.length
        ? await tx
            .select({ id: pois.id, name: pois.name })
            .from(pois)
            .where(and(eq(pois.projectId, input.projectId), inArray(pois.id, ids)))
        : []
      const names = new Map(nameRows.map((r) => [r.id, r.name as Record<string, string>]))
      const defaultLang = project.languages[0] ?? 'zh-Hans'
      return {
        items: top.map(([poiId, v]) => {
          const name = names.get(poiId)
          return {
            poiId,
            name: name
              ? (name[defaultLang] ?? name['zh-Hans'] ?? name.zh ?? Object.values(name)[0] ?? null)
              : null,
            opens: v.opens,
            narrationPlays: v.plays,
            narrationCompleted: v.completed,
            routes: v.routes,
          }
        }),
      }
    })
  }

  async slots(actor: InsightActor, input: Omit<RangeInput, 'slotId'>) {
    assertRange(input.from, input.to)
    await this.#project(actor, input.projectId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(insightDailySlot)
        .where(
          and(
            eq(insightDailySlot.projectId, input.projectId),
            gte(insightDailySlot.day, input.from),
            lte(insightDailySlot.day, input.to),
          ),
        )
      const bySlot = new Map<
        string,
        {
          sessions: number
          ended: number
          duration: number
          poiOpens: number
          routes: number
          assist: number
        }
      >()
      for (const r of rows) {
        const cur = bySlot.get(r.slotId) ?? {
          sessions: 0,
          ended: 0,
          duration: 0,
          poiOpens: 0,
          routes: 0,
          assist: 0,
        }
        cur.sessions += r.sessions
        cur.ended += r.endedSessions
        cur.duration += r.sessionDurationMs
        cur.poiOpens += r.poiOpens
        cur.routes += r.routes
        cur.assist += r.assistRequests
        bySlot.set(r.slotId, cur)
      }
      const ids = [...bySlot.keys()]
      const slotRows = ids.length
        ? await tx
            .select({ id: deviceSlots.id, name: deviceSlots.name })
            .from(deviceSlots)
            .where(inArray(deviceSlots.id, ids))
        : []
      const labels = new Map(slotRows.map((r) => [r.id, r.name]))
      return {
        items: [...bySlot.entries()]
          .map(([slotId, v]) => ({
            slotId,
            label: labels.get(slotId) ?? slotId,
            sessions: v.sessions,
            avgSessionMs: v.ended > 0 ? v.duration / v.ended : 0,
            poiOpens: v.poiOpens,
            routes: v.routes,
            assistRequests: v.assist,
          }))
          .sort((a, b) => b.sessions - a.sessions),
      }
    })
  }

  async exportCsv(actor: InsightActor, input: RangeInput) {
    assertRange(input.from, input.to)
    await this.#project(actor, input.projectId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      // 选了设备位就导出该设备位的按天明细，与页面筛选一致；否则导出全项目
      const slotId = input.slotId ?? null
      const rows = slotId
        ? await tx
            .select()
            .from(insightDailySlot)
            .where(
              and(
                eq(insightDailySlot.projectId, input.projectId),
                eq(insightDailySlot.slotId, slotId),
                gte(insightDailySlot.day, input.from),
                lte(insightDailySlot.day, input.to),
              ),
            )
        : await tx
            .select()
            .from(insightDailyProject)
            .where(
              and(
                eq(insightDailyProject.projectId, input.projectId),
                gte(insightDailyProject.day, input.from),
                lte(insightDailyProject.day, input.to),
              ),
            )
      const byDay = new Map(rows.map((r) => [r.day, r]))
      const lines = [
        '日期,使用次数,平均停留秒,点位打开,讲解播放,讲解听完,导航次数,扫码带走,求助,公告点开',
      ]
      for (let d = input.from; d <= input.to; d = addDays(d, 1)) {
        const r = byDay.get(d)
        const avgSec =
          r && r.endedSessions > 0
            ? Math.round(r.sessionDurationMs / r.endedSessions / 100) / 10
            : 0
        lines.push(
          [
            d,
            r?.sessions ?? 0,
            avgSec,
            r?.poiOpens ?? 0,
            r?.narrationPlays ?? 0,
            r?.narrationCompleted ?? 0,
            r?.routes ?? 0,
            r?.qrHandoffs ?? 0,
            r?.assistRequests ?? 0,
            r?.noticeOpens ?? 0,
          ].join(','),
        )
      }
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'insight.exported',
        targetType: 'project',
        targetId: input.projectId,
        ip: actor.ip,
        userAgent: actor.userAgent,
        traceId: actor.traceId,
        after: { from: input.from, to: input.to, slotId: input.slotId ?? null },
      })
      return {
        filename: `insight-${input.from}-${input.to}.csv`,
        csv: `${lines.join('\n')}\n`,
      }
    })
  }
}

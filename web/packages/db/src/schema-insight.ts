/**
 * 数据统计（迁移 0023）：终端匿名互动事件原始表 + 按天汇总表。
 * 与 schema.ts 同样的约定（UUIDv7、tenant_id + RLS、timestamptz）；RLS 与授权写在迁移 SQL 里。
 *
 * 口径：
 * - 原始事件保留 90 天，清理任务按接收时间分批删；汇总表长期保留。
 * - day / hour 按项目时区从 eff_at 切分：eff_at = 发生时间，但与接收时间偏差超过 24 小时时改用接收时间
 *   （终端时钟明显不对时不让数据落到错误的日子）。
 * - 平均停留只算有 session.ended 的会话，单次时长在汇总时封顶 2 小时。
 */

import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { deviceSlots, devices, projects, tenants } from './schema.ts'

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

const tenantColumn = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' })
const projectColumn = () =>
  uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' })

const count = (name: string) => integer(name).notNull().default(0)

/** 互动事件原始表：id 就是终端生成的事件 ID（UUIDv7），唯一约束兼去重。 */
export const insightEvents = pgTable(
  'insight_events',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    slotId: uuid('slot_id').references(() => deviceSlots.id, { onDelete: 'set null' }),
    sessionId: uuid('session_id').notNull(),
    type: text('type').notNull(),
    lang: text('lang').notNull(),
    releaseSeq: integer('release_seq'),
    objectId: text('object_id'),
    durationMs: bigint('duration_ms', { mode: 'number' }),
    completed: boolean('completed'),
    toLang: text('to_lang'),
    occurredAt: timestamptz('occurred_at').notNull(),
    receivedAt: timestamptz('received_at').notNull().defaultNow(),
    /** 切日用的有效时间：发生时间与接收时间偏差 ≤24 小时取发生时间，否则取接收时间。 */
    effAt: timestamptz('eff_at').notNull(),
    /** eff_at 在项目时区下的日期，入库时算好，汇总按它分组。 */
    day: date('day', { mode: 'string' }).notNull(),
  },
  (t) => [
    index('insight_events_project_time_idx').on(t.projectId, t.occurredAt),
    index('insight_events_received_idx').on(t.receivedAt),
    index('insight_events_project_day_idx').on(t.projectId, t.day),
  ],
)

/** 待重算日期：上报入库时按（项目，day）登记，汇总任务处理后删除。 */
export const insightRecomputeDays = pgTable(
  'insight_recompute_days',
  {
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    day: date('day', { mode: 'string' }).notNull(),
    markedAt: timestamptz('marked_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.day] })],
)

const aggregateColumns = () => ({
  sessions: count('sessions'),
  endedSessions: count('ended_sessions'),
  sessionDurationMs: bigint('session_duration_ms', { mode: 'number' }).notNull().default(0),
  poiOpens: count('poi_opens'),
  narrationPlays: count('narration_plays'),
  narrationCompleted: count('narration_completed'),
  routes: count('routes'),
  qrHandoffs: count('qr_handoffs'),
  assistRequests: count('assist_requests'),
  noticeOpens: count('notice_opens'),
  computedAt: timestamptz('computed_at').notNull().defaultNow(),
})

/** 项目 × 天汇总（含语言分布）。 */
export const insightDailyProject = pgTable(
  'insight_daily_project',
  {
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    day: date('day', { mode: 'string' }).notNull(),
    ...aggregateColumns(),
    /** { 语言: 会话数 }，按 session.started 的 lang 计。 */
    languages: jsonb('languages').notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [uniqueIndex('insight_daily_project_key').on(t.projectId, t.day)],
)

/** 设备位 × 天汇总。 */
export const insightDailySlot = pgTable(
  'insight_daily_slot',
  {
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => deviceSlots.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    ...aggregateColumns(),
  },
  (t) => [uniqueIndex('insight_daily_slot_key').on(t.projectId, t.slotId, t.day)],
)

/** 项目 × 天 × 小时（项目时区 0–23）汇总，供各时段分布。 */
export const insightDailyHour = pgTable(
  'insight_daily_hour',
  {
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    day: date('day', { mode: 'string' }).notNull(),
    hour: integer('hour').notNull(),
    sessions: count('sessions'),
    poiOpens: count('poi_opens'),
    routes: count('routes'),
    computedAt: timestamptz('computed_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('insight_daily_hour_key').on(t.projectId, t.day, t.hour)],
)

/** 点位 × 天汇总，供热门点位前 10。object_id 不是点位的外键（公告点开也记对象），只在汇总点位表时按点位过滤。 */
export const insightDailyPoi = pgTable(
  'insight_daily_poi',
  {
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    poiId: text('poi_id').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    opens: count('opens'),
    narrationPlays: count('narration_plays'),
    narrationCompleted: count('narration_completed'),
    routes: count('routes'),
    computedAt: timestamptz('computed_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('insight_daily_poi_key').on(t.projectId, t.poiId, t.day)],
)

export type InsightEventRow = typeof insightEvents.$inferSelect
export type InsightDailyProjectRow = typeof insightDailyProject.$inferSelect
export type InsightDailySlotRow = typeof insightDailySlot.$inferSelect
export type InsightDailyHourRow = typeof insightDailyHour.$inferSelect
export type InsightDailyPoiRow = typeof insightDailyPoi.$inferSelect

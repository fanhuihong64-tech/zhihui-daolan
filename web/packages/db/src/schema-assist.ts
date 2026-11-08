/**
 * 现场求助（迁移 0020，docs/现场求助与通话.md）。
 *
 * - assist_requests：求助单。终端经设备网关上行创建（同设备同本地去重键只建一次；60 秒内重复按合并进同一张未关闭的单），
 *   设备位、底图位置、设备名在创建时拍快照，设备换位后旧单仍指向当时的位置。管理员回的文字内联在 replies（jsonb）。
 * - assist_settings：每个项目一行：景区救援电话（随内容包下发）、首批与升级通知人、启用的通知通道。
 * - assist_escalations：通知记录。level 0 是创建时的首批通知，1 起是 60 秒无人接的升级；每条记通知了谁、各通道结果。
 */

import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { deviceSlots, devices, projects, spaces, tenants, users } from './schema.ts'

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

const base = () => ({
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
})

export const assistRequests = pgTable(
  'assist_requests',
  {
    ...base(),
    version: integer('version').notNull().default(0),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    slotId: uuid('slot_id').references(() => deviceSlots.id, { onDelete: 'set null' }),
    spaceId: uuid('space_id').references(() => spaces.id, { onDelete: 'set null' }),
    /** 快照：求助时的设备名、设备位名、底图像素位置 */
    deviceName: text('device_name').notNull(),
    slotName: text('slot_name'),
    x: doublePrecision('x'),
    y: doublePrecision('y'),
    floor: integer('floor').notNull().default(0),
    reason: text('reason').notNull(),
    tier: text('tier').notNull(),
    status: text('status').notNull().default('pending'),
    /** 终端本地去重键；merged_local_ids 是 60 秒内被合并进来的其他按压的键 */
    localId: text('local_id').notNull(),
    mergedLocalIds: text('merged_local_ids').array().notNull().default(sql`'{}'::text[]`),
    presses: integer('presses').notNull().default(1),
    raisedAt: timestamptz('raised_at').notNull(),
    lastPressAt: timestamptz('last_press_at').notNull(),
    receivedAt: timestamptz('received_at').notNull().defaultNow(),
    queued: boolean('queued').notNull().default(false),
    lang: text('lang'),
    handling: text('handling'),
    handledBy: uuid('handled_by').references(() => users.id, { onDelete: 'set null' }),
    acceptedAt: timestamptz('accepted_at'),
    closedAt: timestamptz('closed_at'),
    escalationLevel: integer('escalation_level').notNull().default(0),
    escalatedAt: timestamptz('escalated_at'),
    note: text('note'),
    replies: jsonb('replies').notNull().default(sql`'[]'::jsonb`),
  },
  (t) => [
    uniqueIndex('assist_requests_device_local_key').on(t.tenantId, t.deviceId, t.localId),
    index('assist_requests_project_idx').on(t.tenantId, t.projectId, t.receivedAt),
    index('assist_requests_device_idx').on(t.tenantId, t.deviceId, t.lastPressAt),
    index('assist_requests_open_idx')
      .on(t.tenantId, t.status, t.receivedAt)
      .where(sql`${t.status} in ('pending', 'handling')`),
    check(
      'assist_requests_reason_check',
      sql`${t.reason} in ('unwell', 'directions', 'lost', 'other')`,
    ),
    check('assist_requests_tier_check', sql`${t.tier} in ('video', 'voice', 'text', 'alarm')`),
    check(
      'assist_requests_status_check',
      sql`${t.status} in ('pending', 'handling', 'resolved', 'false_alarm')`,
    ),
    check(
      'assist_requests_handling_check',
      sql`${t.handling} is null or ${t.handling} in ('video', 'voice', 'text', 'onsite')`,
    ),
    check(
      'assist_requests_lifecycle_check',
      sql`(${t.status} = 'pending' and ${t.acceptedAt} is null and ${t.closedAt} is null) or (${t.status} = 'handling' and ${t.acceptedAt} is not null and ${t.closedAt} is null) or (${t.status} in ('resolved', 'false_alarm') and ${t.closedAt} is not null)`,
    ),
    check('assist_requests_presses_check', sql`${t.presses} >= 1`),
    check('assist_requests_local_id_check', sql`${t.localId} ~ '^[A-Za-z0-9_-]{8,64}$'`),
    check('assist_requests_position_pair_check', sql`(${t.x} is null) = (${t.y} is null)`),
  ],
)

export const assistSettings = pgTable(
  'assist_settings',
  {
    ...base(),
    version: integer('version').notNull().default(0),
    rescuePhone: text('rescue_phone'),
    primaryUserIds: uuid('primary_user_ids').array().notNull().default(sql`'{}'::uuid[]`),
    escalationUserIds: uuid('escalation_user_ids').array().notNull().default(sql`'{}'::uuid[]`),
    channels: text('channels').array().notNull().default(sql`'{inapp}'::text[]`),
    updatedBy: uuid('updated_by'),
  },
  (t) => [
    uniqueIndex('assist_settings_project_key').on(t.projectId),
    check(
      'assist_settings_rescue_phone_check',
      sql`${t.rescuePhone} is null or ${t.rescuePhone} ~ '^[0-9+() -]{3,32}$'`,
    ),
  ],
)

export const assistEscalations = pgTable(
  'assist_escalations',
  {
    ...base(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => assistRequests.id, { onDelete: 'cascade' }),
    level: integer('level').notNull(),
    /** initial = 创建时首批通知；timeout = 60 秒无人接升级 */
    cause: text('cause').notNull(),
    notifiedUserIds: uuid('notified_user_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** 各通道结果：[{ channel, delivered, skipped }] */
    channels: jsonb('channels').notNull().default(sql`'[]'::jsonb`),
  },
  (t) => [
    uniqueIndex('assist_escalations_level_key').on(t.requestId, t.level),
    index('assist_escalations_project_idx').on(t.tenantId, t.projectId, t.createdAt),
    check('assist_escalations_cause_check', sql`${t.cause} in ('initial', 'timeout')`),
    check('assist_escalations_level_check', sql`${t.level} >= 0`),
  ],
)

export type AssistRequestRow = typeof assistRequests.$inferSelect
export type AssistSettingsRow = typeof assistSettings.$inferSelect
export type AssistEscalationRow = typeof assistEscalations.$inferSelect

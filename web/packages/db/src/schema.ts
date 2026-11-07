/**
 * 数据库 schema（Drizzle）。表约定（ADR-005）：
 * - 主键 UUIDv7（库内默认 PG 18 原生 uuidv7()，应用也可自带）
 * - 业务表带 tenant_id，并启用 RLS（策略写在迁移 SQL 里，drizzle-kit 不负责）
 * - created_at / updated_at：timestamptz，连接会话固定 UTC；updated_at 由触发器维护
 * - version：乐观并发，每次修改 +1（由仓储在 WHERE version = 期望值 时递增）
 * - deleted_at：软删除，查询默认过滤
 *
 * outbox 与 idempotency_keys 是基础设施表：有 tenant_id 与 RLS，但不需要 version / deleted_at。
 */

import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

/** 所有可编辑实体共有的列。 */
function entityColumns() {
  return {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    version: integer('version').notNull().default(0),
    deletedAt: timestamptz('deleted_at'),
  }
}

/** 租户（客户）。租户自身的行也受 RLS 约束：只能看到 app.tenant_id 对应的那一行。 */
export const tenants = pgTable(
  'tenants',
  {
    ...entityColumns(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    status: text('status').notNull().default('active'),
  },
  (t) => [
    uniqueIndex('tenants_slug_key').on(t.slug),
    check('tenants_status_check', sql`${t.status} in ('active', 'suspended')`),
  ],
)

/** 项目：一个场所的全部空间、内容与设备的容器。 */
export const projects = pgTable(
  'projects',
  {
    ...entityColumns(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    code: text('code').notNull(),
    timeZone: text('time_zone').notNull().default('Asia/Shanghai'),
    status: text('status').notNull().default('draft'),
  },
  (t) => [
    // 同一租户内项目短码唯一（软删除的不占用）
    uniqueIndex('projects_tenant_code_key')
      .on(t.tenantId, t.code)
      .where(sql`${t.deletedAt} is null`),
    // 游标分页：租户内按 ID 倒序做索引范围扫描
    index('projects_tenant_id_idx').on(t.tenantId, t.id.desc()).where(sql`${t.deletedAt} is null`),
    check('projects_status_check', sql`${t.status} in ('draft', 'active', 'archived')`),
    check('projects_name_check', sql`char_length(${t.name}) between 1 and 100`),
  ],
)

/**
 * 事务外盒：业务写入时在同一事务里插入一行；投递器（zhijing_relay 角色）至少一次投递后标记 published_at。
 * id 即事件 ID（UUIDv7），消费端据此去重。
 */
export const outbox = pgTable(
  'outbox',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull(),
    traceId: text('trace_id'),
    occurredAt: timestamptz('occurred_at').notNull().defaultNow(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    availableAt: timestamptz('available_at').notNull().defaultNow(),
    publishedAt: timestamptz('published_at'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
  },
  (t) => [
    index('outbox_pending_idx').on(t.availableAt, t.id).where(sql`${t.publishedAt} is null`),
    index('outbox_published_at_idx').on(t.publishedAt).where(sql`${t.publishedAt} is not null`),
  ],
)

/**
 * 幂等键：scope = idempotencyScope({ tenantId, operation, key })，24 小时后过期。
 * fingerprint = fingerprintRequest(operation, body)，同键不同内容视为误用。
 */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(),
    operation: text('operation').notNull(),
    fingerprint: text('fingerprint').notNull(),
    status: text('status').notNull().default('in_progress'),
    response: jsonb('response'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    completedAt: timestamptz('completed_at'),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [
    uniqueIndex('idempotency_keys_scope_key').on(t.scope),
    index('idempotency_keys_expires_at_idx').on(t.expiresAt),
    check('idempotency_keys_status_check', sql`${t.status} in ('in_progress', 'completed')`),
  ],
)

export type TenantRow = typeof tenants.$inferSelect
export type ProjectRow = typeof projects.$inferSelect
export type NewProjectRow = typeof projects.$inferInsert
export type OutboxRow = typeof outbox.$inferSelect
export type IdempotencyKeyRow = typeof idempotencyKeys.$inferSelect

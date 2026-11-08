/**
 * 平台目录（后台第二版，迁移 0015）：全局表，不带 tenant_id。
 * 人人可读；只有当前事务租户是平台方时可写（RLS：app_current_tenant_is_platform()）。
 * 平台跨客户汇总不走这里，走 SECURITY DEFINER 函数 app_platform_*（ADR-008）。
 */
import { sql } from 'drizzle-orm'
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

/** 设备类型：预置 导览屏 / 信息发布屏 / 互动查询机 / 电子门牌，平台可增改停用。 */
export const deviceTypes = pgTable(
  'device_types',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    version: integer('version').notNull().default(0),
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    preset: boolean('preset').notNull().default(false),
    /** 默认屏幕规格（契约 DeviceScreen） */
    screen: jsonb('screen').notNull(),
    orientation: text('orientation').notNull().default('portrait'),
    /** 默认终端模板：内置模板 ID 或平台模板库的 UUID */
    templateId: text('template_id'),
    status: text('status').notNull().default('active'),
    sort: integer('sort').notNull().default(0),
  },
  (t) => [
    uniqueIndex('device_types_key_key').on(t.key),
    uniqueIndex('device_types_name_key').on(t.name),
  ],
)

/** 平台设置（键值），如设备命名规则 device.naming = { pattern } */
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(0),
})

/** 终端模板库：平台自建模板 = 一个内置模板 + 覆盖项 */
export const platformTemplates = pgTable(
  'platform_templates',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    version: integer('version').notNull().default(0),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    baseTemplateId: text('base_template_id').notNull(),
    patch: jsonb('patch').notNull().default(sql`'{}'::jsonb`),
    status: text('status').notNull().default('active'),
    createdBy: uuid('created_by'),
  },
  (t) => [uniqueIndex('platform_templates_name_key').on(t.name)],
)

export type DeviceTypeRow = typeof deviceTypes.$inferSelect
export type PlatformTemplateRow = typeof platformTemplates.$inferSelect

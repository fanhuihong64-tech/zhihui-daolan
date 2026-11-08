/**
 * 终端个性化定制（M3，迁移 0012）：每个项目 / 设备组 / 单台一份定制方案（草稿 + 已发布），发布历史只追加。
 * 平台默认与平台内置模板在契约里（@zhijing/contract 的 PLATFORM_CUSTOMIZATION / CUSTOMIZE_TEMPLATES），不进库。
 * 覆盖值存成叶子路径 → 值的扁平 JSON（契约 CustomizePatch），合并规则见契约 customize/merge.ts。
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
import { devices, projects, tenants, users } from './schema.ts'
import { deviceGroups, releases } from './schema-release.ts'

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

const tenantColumn = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' })

const TEMPLATE_IDS = sql`('map-dark', 'day-light', 'large-access', 'list-park')`

/** 定制方案：一层一行。作用对象删了（设备组 / 设备），这一层随之删除。 */
export const terminalCustomizations = pgTable(
  'terminal_customizations',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    version: integer('version').notNull().default(0),
    tenantId: tenantColumn(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    scopeKind: text('scope_kind').notNull(),
    scopeGroupId: uuid('scope_group_id').references(() => deviceGroups.id, {
      onDelete: 'cascade',
    }),
    scopeDeviceId: uuid('scope_device_id').references(() => devices.id, { onDelete: 'cascade' }),
    templateId: text('template_id'),
    draft: jsonb('draft').notNull().default(sql`'{}'::jsonb`),
    publishedTemplateId: text('published_template_id'),
    published: jsonb('published'),
    publishedVersion: integer('published_version').notNull().default(0),
    publishedAt: timestamptz('published_at'),
    publishedBy: uuid('published_by').references(() => users.id, { onDelete: 'set null' }),
    lastReleaseId: uuid('last_release_id').references(() => releases.id, { onDelete: 'set null' }),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    uniqueIndex('terminal_customizations_project_key')
      .on(t.projectId)
      .where(sql`${t.scopeKind} = 'project'`),
    uniqueIndex('terminal_customizations_group_key')
      .on(t.scopeGroupId)
      .where(sql`${t.scopeKind} = 'group'`),
    uniqueIndex('terminal_customizations_device_key')
      .on(t.scopeDeviceId)
      .where(sql`${t.scopeKind} = 'device'`),
    index('terminal_customizations_tenant_idx').on(t.tenantId, t.projectId),
    check(
      'terminal_customizations_scope_check',
      sql`(${t.scopeKind} = 'project' and ${t.scopeGroupId} is null and ${t.scopeDeviceId} is null)
        or (${t.scopeKind} = 'group' and ${t.scopeGroupId} is not null and ${t.scopeDeviceId} is null)
        or (${t.scopeKind} = 'device' and ${t.scopeDeviceId} is not null and ${t.scopeGroupId} is null)`,
    ),
    check(
      'terminal_customizations_template_check',
      sql`(${t.templateId} is null or (${t.scopeKind} = 'project' and ${t.templateId} in ${TEMPLATE_IDS}))
        and (${t.publishedTemplateId} is null or (${t.scopeKind} = 'project' and ${t.publishedTemplateId} in ${TEMPLATE_IDS}))`,
    ),
    check(
      'terminal_customizations_published_check',
      sql`(${t.publishedVersion} = 0) = (${t.published} is null)`,
    ),
    check(
      'terminal_customizations_json_check',
      sql`jsonb_typeof(${t.draft}) = 'object' and (${t.published} is null or jsonb_typeof(${t.published}) = 'object')`,
    ),
  ],
)

/** 发布历史：每次发布一行，只追加（应用账号只能补填 release_id）。 */
export const terminalCustomizationVersions = pgTable(
  'terminal_customization_versions',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    tenantId: tenantColumn(),
    customizationId: uuid('customization_id')
      .notNull()
      .references(() => terminalCustomizations.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    templateId: text('template_id'),
    patch: jsonb('patch').notNull(),
    notes: text('notes').notNull().default(''),
    releaseId: uuid('release_id').references(() => releases.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    uniqueIndex('terminal_customization_versions_key').on(t.customizationId, t.version),
    index('terminal_customization_versions_tenant_idx').on(t.tenantId, t.customizationId),
    check('terminal_customization_versions_notes_check', sql`char_length(${t.notes}) <= 200`),
    check('terminal_customization_versions_version_check', sql`${t.version} > 0`),
  ],
)

export type TerminalCustomizationRow = typeof terminalCustomizations.$inferSelect
export type TerminalCustomizationVersionRow = typeof terminalCustomizationVersions.$inferSelect

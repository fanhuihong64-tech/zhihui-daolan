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
import { deviceSlots, devices, projects, tenants, users } from './schema.ts'
import { deviceTypes } from './schema-platform.ts'
import { deviceGroups, releases } from './schema-release.ts'

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

const tenantColumn = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' })

const TEMPLATE_IDS = sql`('map-dark', 'day-light', 'large-access', 'list-park')`

/**
 * 定制方案：一层一行。作用对象删了（设备类型 / 设备组 / 设备位 / 设备），这一层随之删除。
 * 0018 起单台按「设备位」定制（scope_kind = 'slot'），未激活的设备位也能先定好；'device' 是 0012 的旧写法，只读兼容。
 */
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
    /** 0018：设备类型层（平台目录 device_types） */
    scopeDeviceTypeId: uuid('scope_device_type_id').references(() => deviceTypes.id, {
      onDelete: 'cascade',
    }),
    /** 0018：设备位层（单台；未激活也能定） */
    scopeSlotId: uuid('scope_slot_id').references(() => deviceSlots.id, { onDelete: 'cascade' }),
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
    uniqueIndex('terminal_customizations_type_key')
      .on(t.projectId, t.scopeDeviceTypeId)
      .where(sql`${t.scopeKind} = 'device_type'`),
    uniqueIndex('terminal_customizations_slot_key')
      .on(t.scopeSlotId)
      .where(sql`${t.scopeKind} = 'slot'`),
    index('terminal_customizations_tenant_idx').on(t.tenantId, t.projectId),
    check(
      'terminal_customizations_scope_check',
      sql`(${t.scopeKind} = 'project' and num_nonnulls(${t.scopeGroupId}, ${t.scopeDeviceId}, ${t.scopeDeviceTypeId}, ${t.scopeSlotId}) = 0)
        or (${t.scopeKind} = 'device_type' and ${t.scopeDeviceTypeId} is not null and num_nonnulls(${t.scopeGroupId}, ${t.scopeDeviceId}, ${t.scopeSlotId}) = 0)
        or (${t.scopeKind} = 'group' and ${t.scopeGroupId} is not null and num_nonnulls(${t.scopeDeviceId}, ${t.scopeDeviceTypeId}, ${t.scopeSlotId}) = 0)
        or (${t.scopeKind} = 'slot' and ${t.scopeSlotId} is not null and num_nonnulls(${t.scopeGroupId}, ${t.scopeDeviceId}, ${t.scopeDeviceTypeId}) = 0)
        or (${t.scopeKind} = 'device' and ${t.scopeDeviceId} is not null and num_nonnulls(${t.scopeGroupId}, ${t.scopeDeviceTypeId}, ${t.scopeSlotId}) = 0)`,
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

/**
 * 项目品牌（0018）：Logo 四种（横版 / 方版 × 浅底 / 深底，引用素材库 media_assets）、自动生成的终端顶栏与屏保尺寸、
 * 品牌色、欢迎语。每个项目至多一行。logos 形如 { horizontalLight: { mediaId, topbar: {assetId,width,height}, screensaver: {...} } }。
 */
export const projectBrands = pgTable(
  'project_brands',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    version: integer('version').notNull().default(0),
    tenantId: tenantColumn(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    logos: jsonb('logos').notNull().default(sql`'{}'::jsonb`),
    brandColor: text('brand_color'),
    /** 欢迎语：[{ lang, text }] */
    welcome: jsonb('welcome').notNull().default(sql`'[]'::jsonb`),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    uniqueIndex('project_brands_project_key').on(t.projectId),
    index('project_brands_tenant_idx').on(t.tenantId, t.projectId),
    check(
      'project_brands_color_check',
      sql`${t.brandColor} is null or ${t.brandColor} ~ '^#[0-9A-F]{6}$'`,
    ),
    check(
      'project_brands_json_check',
      sql`jsonb_typeof(${t.logos}) = 'object' and jsonb_typeof(${t.welcome}) = 'array'`,
    ),
  ],
)

export type ProjectBrandRow = typeof projectBrands.$inferSelect

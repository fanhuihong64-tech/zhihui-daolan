/**
 * 点位内容（迁移 0016）：项目自定义点位图标。图标位与图标集同一组键（ic_poi_*），
 * 项目上传了某个图标位的图就用上传的，没有就用内置墨白线性图标。删除 = 软删，回到内置图标。
 */

import { sql } from 'drizzle-orm'
import { check, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { assets, projects, tenants, users } from './schema.ts'

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

export const projectPoiIcons = pgTable(
  'project_poi_icons',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    version: integer('version').notNull().default(0),
    deletedAt: timestamptz('deleted_at'),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    iconKey: text('icon_key').notNull(),
    /** 图标库里的显示名（拖进来的文件名，可改）；与内置图标位无关 */
    name: text('name').notNull().default(''),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'restrict' }),
    format: text('format').notNull(),
    fileName: text('file_name').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    uniqueIndex('project_poi_icons_key')
      .on(t.tenantId, t.projectId, t.iconKey)
      .where(sql`${t.deletedAt} is null`),
    check('project_poi_icons_icon_key_check', sql`${t.iconKey} ~ '^ic_poi_[a-z_]+$'`),
    check('project_poi_icons_format_check', sql`${t.format} in ('svg', 'png')`),
  ],
)

export type ProjectPoiIconRow = typeof projectPoiIcons.$inferSelect

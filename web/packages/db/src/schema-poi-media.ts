/**
 * 点位图片视频的播放设置（迁移 0017）。
 *
 * 一个点位一行：自动轮播还是手动翻页、图片默认停留多久、讲解音频和视频声音怎么让路。
 * 每一项自己的设置（说明、停留秒数、视频播完下一项还是循环、静音）跟着 poi_media 的那一行走；
 * 播放顺序就是 poi_media.sort。没有这一行的点位按默认值播（自动轮播、每张 6 秒、播视频时暂停讲解）。
 */

import { sql } from 'drizzle-orm'
import { check, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { pois, projects, tenants } from './schema.ts'

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

export const poiPlayback = pgTable(
  'poi_playback',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    version: integer('version').notNull().default(0),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    poiId: uuid('poi_id')
      .notNull()
      .references(() => pois.id, { onDelete: 'cascade' }),
    /** auto = 自动轮播；manual = 游客自己翻页 */
    advance: text('advance').notNull().default('auto'),
    /** 图片默认停留毫秒（单张可在 poi_media.dwell_ms 里改） */
    imageMs: integer('image_ms').notNull().default(6000),
    /** pause_narration = 播视频时暂停讲解；mute_video = 讲解照常、视频静音 */
    narration: text('narration').notNull().default('pause_narration'),
    updatedBy: uuid('updated_by'),
  },
  (t) => [
    uniqueIndex('poi_playback_poi_key').on(t.poiId),
    check('poi_playback_advance_check', sql`${t.advance} in ('auto', 'manual')`),
    check('poi_playback_image_ms_check', sql`${t.imageMs} between 1000 and 120000`),
    check(
      'poi_playback_narration_check',
      sql`${t.narration} in ('pause_narration', 'mute_video')`,
    ),
  ],
)

export type PoiPlaybackRow = typeof poiPlayback.$inferSelect

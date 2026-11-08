/**
 * 常用短语库（实时语音翻译第一期，多语言与语音 §2.7、§6.4；迁移 0014）。
 *
 * 没有云端、终端也没有本地模型时，翻译退成「点选」：游客或工作人员点一条短语，屏幕显示双方语言并朗读。
 * 文档 §2.7 的提案是一张 `phrasebook_entries`（意图 × 语种一行）；实施拆成三张表：
 * - phrase_categories：分类（洗手间与设施、出入与方向……），名称按语种存 jsonb（短，跟着分类走，不单独审核）；
 * - phrases：一条短语 = 一个意图（toilet、exit……），属于一个分类，带排序与启用开关；
 * - phrase_texts：短语在一种语言下的文字与预生成音频（opus 给终端、mp3 给手机），一行 = 短语 × 语种。
 * 拆开的原因：每条短语要在各启用语种下各有文字与音频，音频状态（去重键、提供方、失败原因）跟着「短语 × 语种」走；
 * 合成一张表时排序、分类、启用会在每个语种行上重复，改一次要改 N 行。
 */

import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { assets, projects, tenants } from './schema.ts'

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

const entityColumns = () => ({
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(0),
  deletedAt: timestamptz('deleted_at'),
})

const scopedColumns = () => ({
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
})

/** 分类与短语意图的键：小写字母开头，字母数字下划线，≤ 32 位（与内容包分类键同一规则） */
const SLUG = `'^[a-z][a-z0-9_]{0,31}$'`

export const phraseCategories = pgTable(
  'phrase_categories',
  {
    ...entityColumns(),
    ...scopedColumns(),
    key: text('key').notNull(),
    /** 各语种名称：{ "zh-Hans": "洗手间与设施", "en": "Facilities", … } */
    names: jsonb('names').$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    sort: integer('sort').notNull().default(0),
    /** 从平台预置模板导入时记下模板键（再次导入据此跳过）；手建为空 */
    presetKey: text('preset_key'),
    createdBy: uuid('created_by'),
    updatedBy: uuid('updated_by'),
  },
  (t) => [
    uniqueIndex('phrase_categories_key').on(t.projectId, t.key).where(sql`${t.deletedAt} is null`),
    index('phrase_categories_project_idx').on(t.tenantId, t.projectId, t.sort),
    check('phrase_categories_key_check', sql.raw(`"key" ~ ${SLUG}`)),
  ],
)

export const phrases = pgTable(
  'phrases',
  {
    ...entityColumns(),
    ...scopedColumns(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => phraseCategories.id, { onDelete: 'cascade' }),
    /** 意图键（toilet、exit、lost_child……）：项目内唯一，终端与日后关键词识别按它对应 */
    intent: text('intent').notNull(),
    sort: integer('sort').notNull().default(0),
    /** 停用的短语保留文字与音频，但不下发到终端 */
    enabled: boolean('enabled').notNull().default(true),
    presetKey: text('preset_key'),
    createdBy: uuid('created_by'),
    updatedBy: uuid('updated_by'),
  },
  (t) => [
    uniqueIndex('phrases_intent_key').on(t.projectId, t.intent).where(sql`${t.deletedAt} is null`),
    index('phrases_category_idx').on(t.tenantId, t.categoryId, t.sort),
    check('phrases_intent_check', sql.raw(`"intent" ~ ${SLUG}`)),
  ],
)

export type PhraseAudioStatus = 'none' | 'pending' | 'ready' | 'failed'

export const phraseTexts = pgTable(
  'phrase_texts',
  {
    ...entityColumns(),
    ...scopedColumns(),
    phraseId: uuid('phrase_id')
      .notNull()
      .references(() => phrases.id, { onDelete: 'cascade' }),
    lang: text('lang').notNull(),
    text: text('text').notNull(),
    /** sha256(规范化文字)：判断文字有没有变 */
    textHash: text('text_hash').notNull(),
    /** 音频：none 未生成 · pending 排队中 · ready 可播放 · failed 失败（error_key 说原因）。「过期」按去重键现算，不落库 */
    audioStatus: text('audio_status').$type<PhraseAudioStatus>().notNull().default('none'),
    /** 当前音频的去重键（与讲解音频同一算法：提供方、音色、语速、音高、SSML、后处理版本、响度目标） */
    synthHash: text('synth_hash'),
    provider: text('provider'),
    voice: text('voice'),
    opusAssetId: uuid('opus_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    mp3AssetId: uuid('mp3_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    durationMs: integer('duration_ms'),
    loudnessLufs: real('loudness_lufs'),
    errorKey: text('error_key'),
    audioAt: timestamptz('audio_at'),
    createdBy: uuid('created_by'),
    updatedBy: uuid('updated_by'),
  },
  (t) => [
    uniqueIndex('phrase_texts_lang_key').on(t.phraseId, t.lang).where(sql`${t.deletedAt} is null`),
    index('phrase_texts_project_idx').on(t.tenantId, t.projectId, t.lang),
    index('phrase_texts_synth_idx').on(t.tenantId, t.synthHash),
    check('phrase_texts_text_check', sql`char_length(${t.text}) between 1 and 500`),
    check('phrase_texts_hash_check', sql.raw(`"text_hash" ~ '^[0-9a-f]{64}$'`)),
    check(
      'phrase_texts_audio_status_check',
      sql`${t.audioStatus} in ('none', 'pending', 'ready', 'failed')`,
    ),
  ],
)

export type PhraseCategoryRow = typeof phraseCategories.$inferSelect
export type PhraseRow = typeof phrases.$inferSelect
export type PhraseTextRow = typeof phraseTexts.$inferSelect

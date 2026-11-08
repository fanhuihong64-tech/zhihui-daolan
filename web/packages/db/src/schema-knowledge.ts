/**
 * 知识库（M2 I5，迁移 0010）：条目、分块、修订历史。为 M4 AI 向导员与终端「空间 AI 向导」打底。
 * 选型见 ADR-007：中文检索不靠数据库分词器，应用侧切词（@zhijing/guide）存进 terms / tf，BM25 在 SQL 里算；
 * 向量列不定维度、可为空（没有嵌入提供方时为空），按 embedding_model + embedding_dim 区分来源。
 */

import { sql } from 'drizzle-orm'
import {
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { assets, pois, projects, tenants } from './schema.ts'

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

/** pgvector 的 vector，不定维度（维度由嵌入提供方决定，存在 embedding_dim） */
export const vectorAny = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return 'vector'
  },
  toDriver(value) {
    return `[${value.join(',')}]`
  },
  fromDriver(value) {
    return value.slice(1, -1).split(',').filter(Boolean).map(Number)
  },
})

const tenantColumn = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' })
const projectColumn = () =>
  uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' })

export type KnowledgeKind = 'poi' | 'faq' | 'document'

/**
 * 知识条目：来源三种——点位多语言内容自动同步（poi，一个点位一条）、手工 FAQ（faq）、上传文档（document）。
 * revision 每次内容变化 +1，改前内容写进 knowledge_revisions。
 */
export const knowledgeEntries = pgTable(
  'knowledge_entries',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    version: integer('version').notNull().default(0),
    deletedAt: timestamptz('deleted_at'),
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    kind: text('kind').$type<KnowledgeKind>().notNull(),
    title: text('title').notNull(),
    /** FAQ 的问题（含同义问法，一行一个）；其余为空 */
    question: text('question').notNull().default(''),
    /** FAQ 的回答；文档为抽出的全文；点位为各语种内容拼起来的文字 */
    body: text('body').notNull().default(''),
    /** 适用语种（BCP-47）；空数组 = 不限 */
    langs: text('langs').array().notNull().default(sql`'{}'::text[]`),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    status: text('status').notNull().default('active'),
    /** 有效期：过期后不参与检索（总纲：知识库可设置有效期） */
    expiresAt: timestamptz('expires_at'),
    sourcePoiId: uuid('source_poi_id').references(() => pois.id, { onDelete: 'cascade' }),
    /** 来源内容的哈希：点位内容变了它就对不上，据此判断「待同步」 */
    sourceHash: text('source_hash'),
    docAssetId: uuid('doc_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    docName: text('doc_name'),
    docFormat: text('doc_format'),
    revision: integer('revision').notNull().default(1),
    createdBy: uuid('created_by'),
    updatedBy: uuid('updated_by'),
  },
  (t) => [
    index('knowledge_entries_project_idx')
      .on(t.tenantId, t.projectId, t.id)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('knowledge_entries_poi_key')
      .on(t.projectId, t.sourcePoiId)
      .where(sql`${t.sourcePoiId} is not null and ${t.deletedAt} is null`),
    check('knowledge_entries_kind_check', sql`${t.kind} in ('poi', 'faq', 'document')`),
    check('knowledge_entries_status_check', sql`${t.status} in ('active', 'archived')`),
    check('knowledge_entries_title_check', sql`char_length(${t.title}) between 1 and 200`),
    check('knowledge_entries_poi_check', sql`(${t.kind} = 'poi') = (${t.sourcePoiId} is not null)`),
    check(
      'knowledge_entries_doc_format_check',
      sql`${t.docFormat} is null or ${t.docFormat} in ('txt', 'md', 'docx', 'pdf')`,
    ),
  ],
)

/**
 * 分块：检索的单位。terms = 去重的检索词（GIN 索引，候选过滤）；tf = 词 → 次数（BM25）；token_count = 块长（词数）。
 * embedding 为空表示没有嵌入（未配置提供方或生成失败）。
 */
export const knowledgeChunks = pgTable(
  'knowledge_chunks',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    entryId: uuid('entry_id')
      .notNull()
      .references(() => knowledgeEntries.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    /** 这块文字的语种（点位内容按语种分块；文档与 FAQ 按检测结果，测不出为空） */
    lang: text('lang'),
    heading: text('heading').notNull().default(''),
    content: text('content').notNull(),
    terms: text('terms').array().notNull(),
    tf: jsonb('tf').$type<Record<string, number>>().notNull(),
    tokenCount: integer('token_count').notNull(),
    embedding: vectorAny('embedding'),
    embeddingModel: text('embedding_model'),
    embeddingDim: integer('embedding_dim'),
  },
  (t) => [
    uniqueIndex('knowledge_chunks_entry_seq_key').on(t.entryId, t.seq),
    index('knowledge_chunks_project_idx').on(t.tenantId, t.projectId),
    index('knowledge_chunks_terms_gin').using('gin', t.terms),
    check(
      'knowledge_chunks_embedding_check',
      sql`(${t.embedding} is null) = (${t.embeddingModel} is null) and (${t.embedding} is null) = (${t.embeddingDim} is null)`,
    ),
  ],
)

export interface KnowledgeSnapshot {
  title: string
  question: string
  body: string
  langs: string[]
  tags: string[]
  status: string
  expiresAt: string | null
}

/** 修订历史（只追加）：revision +1 时写入改前的内容 */
export const knowledgeRevisions = pgTable(
  'knowledge_revisions',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    tenantId: tenantColumn(),
    entryId: uuid('entry_id')
      .notNull()
      .references(() => knowledgeEntries.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    snapshot: jsonb('snapshot').$type<KnowledgeSnapshot>().notNull(),
    createdBy: uuid('created_by'),
  },
  (t) => [index('knowledge_revisions_entry_idx').on(t.entryId, t.revision)],
)

export type KnowledgeEntryRow = typeof knowledgeEntries.$inferSelect
export type KnowledgeChunkRow = typeof knowledgeChunks.$inferSelect

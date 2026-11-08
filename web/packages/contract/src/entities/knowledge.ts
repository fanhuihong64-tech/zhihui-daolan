/**
 * 知识库与导览问答（M2 I5）。问答回答的结构与 @zhijing/guide 的 GuideAnswer 同形：
 * 后台试验台、服务端接口与终端「空间 AI 向导」只认这一种结构（终端体验设计 §8.3）。
 */
import { z } from 'zod'
import { idSchema } from '../conventions/index.js'
import { languageSchema } from './common.js'
import { pixelVertexSchema } from './route.js'

export const knowledgeKindSchema = z.enum(['poi', 'faq', 'document']).meta({
  description: '来源：poi = 点位多语言内容自动同步；faq = 手工问答；document = 上传文档切块',
})

export const knowledgeStatusSchema = z
  .enum(['active', 'archived'])
  .meta({ description: 'active 参与检索；archived 停用（保留，不参与检索）' })

export const knowledgeSyncStateSchema = z
  .enum(['synced', 'stale'])
  .meta({ description: '点位条目：synced = 与点位内容一致；stale = 点位内容改过，待同步' })

export const knowledgeEntrySchema = z
  .object({
    id: idSchema,
    projectId: idSchema,
    kind: knowledgeKindSchema,
    title: z.string(),
    question: z.string().meta({ description: 'FAQ 的问题（一行一个问法）；其余为空' }),
    body: z.string().meta({ description: 'FAQ 回答 / 文档全文 / 点位内容拼成的文字' }),
    langs: z.array(languageSchema).meta({ description: '适用语种；空 = 不限' }),
    tags: z.array(z.string()),
    status: knowledgeStatusSchema,
    expiresAt: z.iso.datetime().nullable(),
    expired: z.boolean(),
    sourcePoiId: idSchema.nullable(),
    syncState: knowledgeSyncStateSchema.nullable(),
    docName: z.string().nullable(),
    docFormat: z.enum(['txt', 'md', 'docx', 'pdf']).nullable(),
    chunkCount: z.int().nonnegative(),
    embeddedCount: z
      .int()
      .nonnegative()
      .meta({ description: '已有向量的块数（没有嵌入提供方时为 0）' }),
    revision: z.int().positive(),
    version: z.int().nonnegative(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'KnowledgeEntry', title: '知识条目' })

export type KnowledgeEntry = z.infer<typeof knowledgeEntrySchema>

export const knowledgeChunkSchema = z
  .object({
    id: idSchema,
    seq: z.int().nonnegative(),
    lang: z.string().nullable(),
    heading: z.string(),
    content: z.string(),
    tokenCount: z.int().nonnegative(),
    embedded: z.boolean(),
  })
  .meta({ id: 'KnowledgeChunk', title: '知识分块' })

export type KnowledgeChunk = z.infer<typeof knowledgeChunkSchema>

export const highlightSegmentSchema = z.object({
  text: z.string(),
  hit: z.boolean().meta({ description: '命中检索词的字' }),
})

export const knowledgeHitSchema = z
  .object({
    entryId: idSchema,
    chunkId: idSchema,
    kind: knowledgeKindSchema,
    title: z.string(),
    heading: z.string().optional(),
    segments: z.array(highlightSegmentSchema).meta({ description: '命中片段（hit = 命中字）' }),
    score: z.number().meta({ description: '融合分（RRF）' }),
    bm25: z.number().nullable().meta({ description: '关键词 BM25 分；没命中关键词为 null' }),
    vector: z.number().nullable().meta({ description: '向量余弦相似度；没有嵌入为 null' }),
    poiId: idSchema.nullable(),
    terms: z.array(z.string()).meta({ description: '命中的检索词' }),
  })
  .meta({ id: 'KnowledgeHit', title: '知识检索命中' })

export type KnowledgeHit = z.infer<typeof knowledgeHitSchema>

export const embeddingInfoSchema = z
  .object({
    configured: z.boolean(),
    provider: z.string().nullable(),
    model: z.string().nullable(),
    dim: z.int().positive().nullable(),
  })
  .meta({ id: 'EmbeddingInfo', title: '嵌入提供方状态' })

export const guideLangSchema = z.enum(['zh', 'en', 'ja', 'ko'])

export const guideIntentSchema = z.enum([
  'facility',
  'goto',
  'hours',
  'intro',
  'knowledge',
  'handoff',
  'unknown',
])

export const guideAnswerSchema = z
  .object({
    question: z.string(),
    understanding: z.object({
      intent: guideIntentSchema,
      confidence: z.number().min(0).max(1),
      lang: guideLangSchema,
      facility: z.object({ key: z.string(), word: z.string() }).nullable(),
      place: z
        .object({
          poiId: idSchema,
          name: z.string(),
          matched: z.string(),
          score: z.number(),
          via: z.enum(['name', 'alias', 'pinyin', 'homophone']),
          generic: z.boolean(),
        })
        .nullable(),
      accessible: z.boolean(),
      cues: z.array(z.object({ key: z.string(), word: z.string() })),
      terms: z.array(z.string()),
      trace: z.array(z.string()).meta({ description: '判定过程，一句一条' }),
    }),
    text: z.string(),
    pois: z.array(
      z.object({
        poiId: idSchema,
        name: z.string(),
        role: z.enum(['target', 'alternative', 'help']),
        meters: z.number().nullable(),
        seconds: z.number().nullable(),
        reachable: z.boolean(),
      }),
    ),
    route: z
      .object({
        poiId: idSchema,
        points: z.array(pixelVertexSchema),
        meters: z.number().nullable(),
        seconds: z.number().nullable(),
        hasStairs: z.boolean(),
        accessible: z.boolean(),
      })
      .nullable(),
    sources: z.array(knowledgeHitSchema),
    suggestions: z.array(z.string()),
    provider: z.enum(['rules', 'rules+llm']),
  })
  .meta({ id: 'GuideAnswer', title: '导览问答回答' })

export type GuideAnswerDto = z.infer<typeof guideAnswerSchema>

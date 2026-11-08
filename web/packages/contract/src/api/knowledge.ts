/**
 * 知识库接口（M2 I5）：条目列表、FAQ 编辑、文档上传切块（先预览再入库）、点位内容同步、混合检索、导览问答。
 * 检索选型见 ADR-007；问答引擎是 @zhijing/guide 的规则版，无模型可用。
 */
import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  idSchema,
} from '../conventions/index.js'
import { languageSchema } from '../entities/common.js'
import {
  embeddingInfoSchema,
  guideAnswerSchema,
  guideLangSchema,
  knowledgeChunkSchema,
  knowledgeEntrySchema,
  knowledgeHitSchema,
  knowledgeKindSchema,
  knowledgeStatusSchema,
} from '../entities/knowledge.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

/** 文档上传上限 20 MB */
export const KNOWLEDGE_DOC_MAX_BYTES = 20 * 1024 * 1024

const tagsSchema = z.array(z.string().trim().min(1).max(30)).max(20)
const csv = (inner: z.ZodType<string[]>) =>
  z
    .union([
      inner,
      z.string().transform((s) =>
        s
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ])
    .optional()

const faqFields = {
  title: z.string().trim().min(1).max(200),
  question: z.string().max(2000).default(''),
  body: z.string().trim().min(1).max(20_000),
  langs: z.array(languageSchema).max(20).default([]),
  tags: tagsSchema.default([]),
  expiresAt: z.iso.datetime().nullable().default(null),
}

const chunkPreviewSchema = z.object({
  seq: z.int().nonnegative(),
  heading: z.string(),
  content: z.string(),
  chars: z.int().nonnegative(),
  lang: z.string().nullable(),
})

export const knowledge = {
  list: base
    .meta({ permission: 'content.knowledge.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/knowledge`,
      summary: '知识条目列表',
      description: '新的在前；可按来源、状态、标题关键字筛选。附各来源条目数。',
      tags: ['knowledge'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(
      cursorPageInputSchema.extend({
        projectId: idSchema,
        kind: knowledgeKindSchema.optional(),
        status: knowledgeStatusSchema.optional(),
        q: z.string().max(100).optional(),
      }),
    )
    .output(
      cursorPageSchema(knowledgeEntrySchema).extend({
        counts: z.object({
          poi: z.int(),
          faq: z.int(),
          document: z.int(),
        }),
      }),
    ),

  get: base
    .meta({ permission: 'content.knowledge.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/knowledge/{id}`,
      summary: '知识条目详情（含分块）',
      tags: ['knowledge'],
    })
    .errors(errorsFor('KNOWLEDGE_ENTRY_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(knowledgeEntrySchema.extend({ chunks: z.array(knowledgeChunkSchema) })),

  createFaq: base
    .meta({ permission: 'content.knowledge.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/knowledge/faq`,
      summary: '新建 FAQ',
      description: '问题一行一个问法（同义问法都写上，检索时都算）；回答按段落切块。',
      tags: ['knowledge'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema, ...faqFields }))
    .output(knowledgeEntrySchema),

  update: base
    .meta({ permission: 'content.knowledge.manage', idempotent: true })
    .route({
      method: 'PATCH',
      path: `${API_PREFIX}/knowledge/{id}`,
      summary: '修改知识条目',
      description:
        'FAQ 可改全部字段；文档可改标题、标签、适用语种、有效期、状态；点位条目只能改标签、适用语种、有效期、状态（内容随点位同步）。内容变化时修订号 +1。',
      tags: ['knowledge'],
    })
    .errors(errorsFor('KNOWLEDGE_ENTRY_NOT_FOUND', 'KNOWLEDGE_ENTRY_MANAGED', 'VERSION_CONFLICT'))
    .input(
      z.object({
        id: idSchema,
        expectedVersion: z.int().nonnegative(),
        title: faqFields.title.optional(),
        question: z.string().max(2000).optional(),
        body: z.string().trim().min(1).max(20_000).optional(),
        langs: z.array(languageSchema).max(20).optional(),
        tags: tagsSchema.optional(),
        status: knowledgeStatusSchema.optional(),
        expiresAt: z.iso.datetime().nullable().optional(),
      }),
    )
    .output(knowledgeEntrySchema),

  delete: base
    .meta({ permission: 'content.knowledge.manage', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/knowledge/{id}`,
      summary: '删除 FAQ 或文档条目',
      description: '点位条目不能删（随点位内容同步），可以停用。',
      tags: ['knowledge'],
    })
    .errors(errorsFor('KNOWLEDGE_ENTRY_NOT_FOUND', 'KNOWLEDGE_ENTRY_MANAGED'))
    .input(z.object({ id: idSchema }))
    .output(z.object({ id: idSchema })),

  previewDocument: base
    .meta({ permission: 'content.knowledge.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/knowledge/documents/preview`,
      summary: '文档切块预览（不入库）',
      description:
        'multipart 上传 txt / md / docx / pdf，抽出文字并按标题与段落切块，返回每块内容供确认。',
      tags: ['knowledge'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'KNOWLEDGE_DOCUMENT_INVALID'))
    .input(
      z.object({
        projectId: idSchema,
        file: z.file(),
        target: z.coerce.number().int().min(100).max(2000).optional(),
      }),
    )
    .output(
      z.object({
        name: z.string(),
        format: z.enum(['txt', 'md', 'docx', 'pdf']),
        chars: z.int().nonnegative(),
        chunks: z.array(chunkPreviewSchema),
        warnings: z.array(z.string()),
      }),
    ),

  uploadDocument: base
    .meta({ permission: 'content.knowledge.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/knowledge/documents`,
      summary: '上传文档入库',
      description: '与预览同样的抽取与切块；原文件存入资源库。配置了嵌入提供方时同时生成向量。',
      tags: ['knowledge'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'KNOWLEDGE_DOCUMENT_INVALID'))
    .input(
      z.object({
        projectId: idSchema,
        file: z.file(),
        title: z.string().trim().min(1).max(200).optional(),
        target: z.coerce.number().int().min(100).max(2000).optional(),
        tags: csv(tagsSchema),
        langs: csv(z.array(languageSchema).max(20)),
      }),
    )
    .output(knowledgeEntrySchema),

  syncStatus: base
    .meta({ permission: 'content.knowledge.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/knowledge/sync`,
      summary: '点位内容同步状态',
      description:
        '有多语言内容的点位中：已同步、待同步（内容改过）、未入库的数量；以及点位已删除、待清理的条目数。',
      tags: ['knowledge'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema }))
    .output(
      z.object({
        pois: z.int().meta({ description: '有内容的点位数' }),
        synced: z.int(),
        stale: z.int(),
        missing: z.int(),
        orphaned: z.int(),
        lastSyncedAt: z.iso.datetime().nullable(),
      }),
    ),

  sync: base
    .meta({ permission: 'content.knowledge.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/knowledge/sync`,
      summary: '同步点位内容到知识库',
      description: '按内容哈希比对：新增、更新、删除点位条目，没变的不动。问答时也会自动做一次。',
      tags: ['knowledge'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema }))
    .output(
      z.object({
        created: z.int(),
        updated: z.int(),
        removed: z.int(),
        unchanged: z.int(),
      }),
    ),

  search: base
    .meta({ permission: 'content.knowledge.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/knowledge/search`,
      summary: '知识检索（关键词 + 向量）',
      description:
        '关键词按 BM25 打分；配置了嵌入提供方时另走向量检索，两路按名次融合（RRF）。返回命中片段与各路分数。',
      tags: ['knowledge'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(
      z.object({
        projectId: idSchema,
        q: z.string().trim().min(1).max(200),
        lang: languageSchema.optional(),
        limit: z.coerce.number().int().min(1).max(20).default(8),
      }),
    )
    .output(
      z.object({
        terms: z.array(z.string()),
        embedding: embeddingInfoSchema,
        hits: z.array(knowledgeHitSchema),
      }),
    ),

  ask: base
    .meta({ permission: 'content.knowledge.read', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/knowledge/ask`,
      summary: '导览问答（规则版）',
      description:
        '以某个设备位为「您在这里」回答游客问句：找设施（路网最近）、去某地（路线）、开放时间与介绍（知识库）、兜底。不依赖模型。',
      tags: ['knowledge'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'DEVICE_SLOT_NOT_FOUND'))
    .input(
      z.object({
        projectId: idSchema,
        question: z.string().trim().min(1).max(200),
        slotId: idSchema.optional(),
        lang: guideLangSchema.optional(),
      }),
    )
    .output(
      guideAnswerSchema.extend({
        spaceId: idSchema.nullable(),
        slot: z
          .object({
            id: idSchema,
            name: z.string(),
            x: z.number().nullable(),
            y: z.number().nullable(),
            onNetwork: z.boolean(),
          })
          .nullable(),
        embedding: embeddingInfoSchema,
      }),
    ),
}

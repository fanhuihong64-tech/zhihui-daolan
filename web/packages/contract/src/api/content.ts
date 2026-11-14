/**
 * 多语言内容、介绍表导入、术语与读音词典、语音生成接口（多语言与语音 §2–§4、§7；M2 I4）。
 */
import { eventIterator } from '@orpc/contract'
import { z } from 'zod'
import { API_PREFIX, idSchema } from '../conventions/index.js'
import { languageSchema } from '../entities/common.js'
import {
  audioAssetSchema,
  contentMatrixSchema,
  contentRowSchema,
  generateResultSchema,
  glossaryTermSchema,
  importApplyResultSchema,
  importBatchSchema,
  importDiffSchema,
  importFieldSchema,
  importRowSchema,
  importUndoResultSchema,
  lexiconEntrySchema,
  poiTextFieldsSchema,
  poiTextRevisionSchema,
  poiTextSchema,
  poiTextStatusSchema,
  projectLanguageSchema,
  qualityIssueSchema,
  ttsJobSchema,
  voiceEstimateSchema,
  voiceHealthSchema,
  voiceOptionSchema,
  voiceScopeSchema,
  voiceStatusSchema,
} from '../entities/content.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

/** 介绍表上限（初始值，按实测调整）：20 MB、5 万行 */
export const IMPORT_MAX_BYTES = 20 * 1024 * 1024
export const IMPORT_MAX_ROWS = 50_000

const projectInput = z.object({ projectId: idSchema })

export const language = {
  list: base
    .meta({ permission: 'project.language.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/languages`,
      summary: '项目语种',
      description: '启用与停用的语种、默认语种、回退链、默认音色；按终端显示顺序。',
      tags: ['content'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(projectInput)
    .output(z.object({ items: z.array(projectLanguageSchema) })),

  update: base
    .meta({ permission: 'project.language.update', idempotent: true })
    .route({
      method: 'PUT',
      path: `${API_PREFIX}/projects/{projectId}/languages`,
      summary: '保存项目语种（整表）',
      description:
        '整表替换：恰好一个默认语种；回退链不能指向自己或成环。停用的语种保留内容，只是不发布到终端。项目的 languages 字段随之派生（默认语种在第一位）。',
      tags: ['content'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'LANGUAGE_INVALID'))
    .input(
      z.object({
        projectId: idSchema,
        items: z
          .array(
            projectLanguageSchema.omit({ sort: true }).partial({
              voice: true,
              voiceLocale: true,
              rate: true,
              pitch: true,
              formats: true,
              displayName: true,
              fallbackLang: true,
            }),
          )
          .min(1)
          .max(30),
      }),
    )
    .output(z.object({ items: z.array(projectLanguageSchema) })),
}

export const poiText = {
  matrix: base
    .meta({ permission: 'content.translation.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/content`,
      summary: '多语言内容表',
      description:
        '点位 × 语种：每格是该语种的内容（状态、字数、朗读时长估算、质检问题）与当前音频状态（可播放 / 过期 / 缺失 / 失败）。含待落位点位。',
      tags: ['content'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(projectInput)
    .output(contentMatrixSchema),

  ofPoi: base
    .meta({ permission: 'content.translation.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/pois/{poiId}/content`,
      summary: '一个点位的各语种内容与讲解音频',
      description:
        '点位面板「介绍与讲解」用：与内容表同一套格子（文字状态、当前音频、过期判断、当前声音），只取这一个点位。',
      tags: ['content'],
    })
    .errors(errorsFor('POI_NOT_FOUND'))
    .input(z.object({ poiId: idSchema }))
    .output(z.object({ languages: z.array(projectLanguageSchema), row: contentRowSchema })),

  upsert: base
    .meta({ permission: 'content.translation.edit', idempotent: true })
    .route({
      method: 'PUT',
      path: `${API_PREFIX}/pois/{poiId}/texts/{lang}`,
      summary: '保存一个语种的内容',
      description:
        '没有则新建，有则更新（带 expectedVersion 做乐观并发）。内容哈希没变时不增加修订号；讲解稿变了，该条音频标为过期。已锁定的内容要先解锁。人写的文字保存即为已审（可发布）；机器译稿改了仍是机器译稿，要点「通过」才算已审。',
      tags: ['content'],
    })
    .errors(errorsFor('POI_NOT_FOUND', 'VERSION_CONFLICT', 'LANGUAGE_INVALID'))
    .input(
      poiTextFieldsSchema.partial().extend({
        poiId: idSchema,
        lang: languageSchema,
        expectedVersion: z.int().nonnegative().optional(),
      }),
    )
    .output(poiTextSchema),

  setStatus: base
    .meta({ permission: 'content.translation.review', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/content/status`,
      summary: '批量改审核状态',
      description: '标记已审、锁定 / 解锁、退回待审。',
      tags: ['content'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(
      z.object({
        projectId: idSchema,
        ids: z.array(idSchema).min(1).max(5000),
        status: poiTextStatusSchema.exclude(['machine']),
      }),
    )
    .output(z.object({ updated: z.int() })),

  revisions: base
    .meta({ permission: 'content.translation.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/poi-texts/{id}/revisions`,
      summary: '修订历史',
      tags: ['content'],
    })
    .errors(errorsFor('POI_TEXT_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(z.object({ items: z.array(poiTextRevisionSchema) })),

  quality: base
    .meta({ permission: 'content.translation.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/content/quality`,
      summary: '内容质检',
      description:
        '长度、空白、重复、标点、朗读时长、残留原文、禁用写法（术语表）、缺讲解稿；另列出缺语种的点位。全部是规则，不依赖模型。',
      tags: ['content'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(projectInput)
    .output(
      z.object({
        issues: z.array(
          qualityIssueSchema.extend({ poiId: idSchema, poiTextId: idSchema, lang: z.string() }),
        ),
        missing: z.array(z.object({ lang: z.string(), poiIds: z.array(idSchema) })),
      }),
    ),

  machineTranslate: base
    .meta({ permission: 'content.translation.machine', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/content/machine-translate`,
      summary: '缺语种一键机器翻译草稿',
      description:
        '从默认语种译出草稿（状态「机器译稿待审」，术语表占位保护）。没有配置翻译提供方时返回 MT_NOT_CONFIGURED，界面改为提供「导出翻译工作表」。',
      tags: ['content'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'MT_NOT_CONFIGURED'))
    .input(
      z.object({
        projectId: idSchema,
        targetLang: languageSchema,
        poiIds: z.array(idSchema).max(5000).optional(),
      }),
    )
    .output(z.object({ drafted: z.int(), skipped: z.int() })),

  mtStatus: base
    .meta({ permission: 'content.translation.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/content/machine-translate/status`,
      summary: '机器翻译是否可用',
      tags: ['content'],
    })
    .input(z.object({}))
    .output(
      z.object({ configured: z.boolean(), provider: z.string().nullable(), reason: z.string() }),
    ),
}

export const glossary = {
  list: base
    .meta({ permission: 'content.translation.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/glossary`,
      summary: '术语表',
      tags: ['content'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(projectInput)
    .output(z.object({ items: z.array(glossaryTermSchema) })),
  save: base
    .meta({ permission: 'content.glossary.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/glossary`,
      summary: '新增或修改术语',
      description: '带 id 为修改。固定译法必须给出目标语种与译法。',
      tags: ['content'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'LANGUAGE_INVALID'))
    .input(
      glossaryTermSchema
        .partial({ id: true, caseSensitive: true, note: true, targetLang: true, translation: true })
        .extend({ projectId: idSchema }),
    )
    .output(glossaryTermSchema),
  remove: base
    .meta({ permission: 'content.glossary.manage', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/glossary/{id}`,
      summary: '删除术语',
      tags: ['content'],
    })
    .input(z.object({ id: idSchema }))
    .output(z.object({ removed: z.boolean() })),
}

export const lexicon = {
  list: base
    .meta({ permission: 'content.voice.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/lexicon`,
      summary: '读音词典',
      tags: ['content'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(projectInput)
    .output(z.object({ items: z.array(lexiconEntrySchema) })),
  save: base
    .meta({ permission: 'content.voice.lexicon', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/lexicon`,
      summary: '新增或修改读音',
      description: '保存后，包含这个词的讲解稿对应的音频标为过期（只重生成它们）。',
      tags: ['content'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(
      lexiconEntrySchema
        .partial({ id: true, alphabet: true, note: true })
        .extend({ projectId: idSchema }),
    )
    .output(z.object({ entry: lexiconEntrySchema, staled: z.int() })),
  remove: base
    .meta({ permission: 'content.voice.lexicon', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/lexicon/{id}`,
      summary: '删除读音',
      tags: ['content'],
    })
    .input(z.object({ id: idSchema }))
    .output(z.object({ removed: z.boolean(), staled: z.int() })),
}

export const contentImport = {
  upload: base
    .meta({ permission: 'content.translation.import', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/imports`,
      summary: '上传介绍表',
      description:
        'multipart 上传 xlsx / csv / docx / pdf / zip（≤ 20 MB、5 万行）。表格解析排法（宽表 / 长表 / 每语种一张工作表）、合并单元格、GBK / GB18030 编码；Word / PDF 有表格抽表格、没表格按「标题 + 段落」切分点位；zip 里的表格与文档同样识别，图片 / 音视频按文件名（如「名称-1.jpg」）配点位、入库时挂上。没有表头时按内容认列。列名智能映射（命中项目记住的映射时直接套用）；逐单元与整列投票识别语种（全部本地）；匹配点位（编号 → 外部键 → 名称 → 别名 → 模糊，不按坐标）；算出差异并给每行把握分。返回待确认的批次，不写内容。',
      tags: ['content'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'IMPORT_FILE_INVALID'))
    .input(
      z.object({
        projectId: idSchema,
        file: z.file(),
        encoding: z.enum(['auto', 'utf-8', 'gb18030']).default('auto'),
      }),
    )
    .output(importBatchSchema),

  get: base
    .meta({ permission: 'content.translation.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/imports/{id}`,
      summary: '导入批次',
      tags: ['content'],
    })
    .errors(errorsFor('IMPORT_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(importBatchSchema),

  remap: base
    .meta({ permission: 'content.translation.import', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/imports/{id}/mapping`,
      summary: '改列映射 / 语种 / 编码',
      description: '只需要传改了的列；重新匹配点位、重算差异。',
      tags: ['content'],
    })
    .errors(errorsFor('IMPORT_NOT_FOUND', 'IMPORT_NOT_READY', 'IMPORT_FILE_INVALID'))
    .input(
      z.object({
        id: idSchema,
        columns: z
          .array(
            z.object({
              sheet: z.string(),
              index: z.int().nonnegative(),
              field: importFieldSchema.nullable(),
              lang: languageSchema.nullable(),
            }),
          )
          .default([]),
        encoding: z.enum(['utf-8', 'gb18030']).optional(),
      }),
    )
    .output(importBatchSchema),

  rows: base
    .meta({ permission: 'content.translation.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/imports/{id}/rows`,
      summary: '导入单元（预览与核对）',
      tags: ['content'],
    })
    .errors(errorsFor('IMPORT_NOT_FOUND'))
    .input(
      z.object({
        id: idSchema,
        diff: importDiffSchema.optional(),
        needsDecision: z.coerce.boolean().optional(),
      }),
    )
    .output(z.object({ items: z.array(importRowSchema) })),

  resolve: base
    .meta({ permission: 'content.translation.import', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/imports/{id}/resolve`,
      summary: '核对：逐条或批量决定',
      description:
        '低置信语种选定语种；冲突选采用 / 跳过 / 仍然覆盖 / 保留后台；未匹配选新建（待落位）/ 跳过 / 改匹配到某点位。文件内重复：已匹配重复选定一行 apply（同组其余行自动跳过）；未匹配重复的主行之外可选 merge（并入主行，只建一个点位）/ skip / create。',
      tags: ['content'],
    })
    .errors(errorsFor('IMPORT_NOT_FOUND', 'IMPORT_NOT_READY'))
    .input(
      z.object({
        id: idSchema,
        items: z
          .array(
            z.object({
              rowId: idSchema,
              resolution: z
                .enum(['apply', 'skip', 'create', 'overwrite', 'keep', 'merge'])
                .optional(),
              poiId: idSchema.optional(),
              lang: languageSchema.optional(),
              /** 行内改名（R09）：改后按新名重新匹配、重算把握分并持久化 */
              title: z.string().max(200).optional(),
              /** 行内改类型（R09）：类型名，空串 = 清除类型列 */
              typeName: z.string().max(100).optional(),
            }),
          )
          .max(50_000),
      }),
    )
    .output(importBatchSchema),

  apply: base
    .meta({ permission: 'content.translation.import', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/imports/{id}/apply`,
      summary: '确认导入',
      description:
        '一个事务内写内容、修订快照、刷新点位名称缓存、标出过期音频，写 Outbox 事件 content.import.applied。未匹配且选了「新建」的，在 spaceId 里建待落位点位。成功后记住这张表的列映射。',
      tags: ['content'],
    })
    .errors(
      errorsFor(
        'IMPORT_NOT_FOUND',
        'IMPORT_NOT_READY',
        'SPACE_NOT_FOUND',
        'IMPORT_HAS_UNRESOLVED_RED',
      ),
    )
    .input(z.object({ id: idSchema, spaceId: idSchema.optional() }))
    .output(importApplyResultSchema),

  undo: base
    .meta({ permission: 'content.translation.import', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/imports/{id}/undo`,
      summary: '撤销最近一次导入',
      description:
        '被更新的内容按修订快照还原；导入新增的内容与新建的待落位点位软删除。导入之后又被人编辑过的条目保留不动，并逐条列出。',
      tags: ['content'],
    })
    .errors(errorsFor('IMPORT_NOT_FOUND', 'IMPORT_UNDO_UNAVAILABLE'))
    .input(z.object({ id: idSchema }))
    .output(importUndoResultSchema),

  latest: base
    .meta({ permission: 'content.translation.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/imports/latest`,
      summary: '最近一次导入',
      tags: ['content'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(projectInput)
    .output(z.object({ batch: importBatchSchema.nullable() })),

  template: base
    .meta({ permission: 'content.translation.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/imports/template`,
      summary: '标准导入模板',
      description:
        '下载标准模板（xlsx，base64）：编号、名称、英文名称、别名、类型、简介、介绍、英文介绍、讲解稿。默认不含坐标——位置在预览步的底图上点，或导入后到地图上落位。',
      tags: ['content'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(projectInput)
    .output(z.object({ fileName: z.string(), mimeType: z.string(), base64: z.string() })),

  place: base
    .meta({ permission: 'content.translation.import', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/imports/{id}/place`,
      summary: '预览步落位：给新建行定底图位置',
      description:
        '按行（同一行各语种单元共用一个位置）给新建点位定像素坐标；入库时按此落位，不再是待落位。传 pixel = null 取消。',
      tags: ['content'],
    })
    .errors(errorsFor('IMPORT_NOT_FOUND', 'IMPORT_NOT_READY'))
    .input(
      z.object({
        id: idSchema,
        items: z
          .array(
            z.object({
              rowId: idSchema,
              pixel: z.object({ x: z.number(), y: z.number() }).nullable(),
            }),
          )
          .min(1)
          .max(5000),
      }),
    )
    .output(importBatchSchema),
}

export const voice = {
  status: base
    .meta({ permission: 'content.voice.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/voice/status`,
      summary: '语音提供方与额度',
      description:
        '未配置时 ready = false，界面显示开通说明，其余功能不受影响。active 是生成时实际用的提供方（默认 Edge 朗读）。',
      tags: ['voice'],
    })
    .input(z.object({}))
    .output(voiceStatusSchema),

  select: base
    .meta({ permission: 'content.voice.provider', idempotent: true })
    .route({
      method: 'PUT',
      path: `${API_PREFIX}/voice/provider`,
      summary: '选择语音提供方',
      description:
        '只有 Edge 朗读（免费 · 非官方接口，需部署配置边车）。没部署边车时返回 TTS_NOT_CONFIGURED。选择记在租户的提供方配置行上（enabled）。',
      tags: ['voice'],
    })
    .errors(errorsFor('TTS_NOT_CONFIGURED'))
    .input(z.object({ kind: z.enum(['edge-readaloud']) }))
    .output(voiceStatusSchema),

  health: base
    .meta({ permission: 'content.voice.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/voice/health`,
      summary: 'Edge 朗读是否可用',
      description:
        '探一次朗读边车（3 秒超时）并看熔断状态：可用，或不可用的原因（部署没启用 / 连不上 / 连续失败暂停中）。',
      tags: ['voice'],
    })
    .input(z.object({}))
    .output(voiceHealthSchema),

  jobs: base
    .meta({ permission: 'content.voice.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/voice/jobs`,
      summary: '最近的生成批次',
      description:
        '新的在前，最多 10 个；给 poiId 只看包含这个点位的批次。离开页面再回来时据此接上进度。',
      tags: ['voice'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema, poiId: idSchema.optional() }))
    .output(z.object({ items: z.array(ttsJobSchema) })),

  voices: base
    .meta({ permission: 'content.voice.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/voice/voices`,
      summary: '可选音色',
      description: '已配置时读提供方的音色列表；未配置时返回空列表。',
      tags: ['voice'],
    })
    .input(z.object({ locale: z.string().max(20).optional() }))
    .output(z.object({ items: z.array(voiceOptionSchema) })),

  estimate: base
    .meta({ permission: 'content.voice.read', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/voice/estimate`,
      summary: '估算一批生成',
      description: '条数、去重后实际要合成的条数、计费字符、本月已用字符。',
      tags: ['voice'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(voiceScopeSchema)
    .output(voiceEstimateSchema),

  generate: base
    .meta({ permission: 'content.voice.generate', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/voice/generate`,
      summary: '批量生成讲解音频',
      description:
        '按去重哈希只合成变化的；已有同样稿子与音色参数的音频直接复用（force = true 时重新合成）。给了 voice 且不是语种默认声音时，这些条目记住单独选的声音，之后批量生成沿用；给语种默认声音即恢复跟随默认。没有配置提供方时不报错，返回 outcome = unconfigured。进度经 /v1/voice/jobs/{id}/progress（SSE）推送。',
      tags: ['voice'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(
      voiceScopeSchema.extend({
        voice: z.string().max(100).optional(),
        rate: z.number().min(0.5).max(2).optional(),
        idempotencyKey: z
          .string()
          .min(8)
          .max(128)
          .regex(/^[A-Za-z0-9_:.-]+$/)
          .optional()
          .meta({
            description:
              '幂等键（也可以走 Idempotency-Key 请求头）：同一个键重复提交返回同一个批次，不重复排队',
          }),
      }),
    )
    .output(generateResultSchema),

  job: base
    .meta({ permission: 'content.voice.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/voice/jobs/{id}`,
      summary: '生成批次',
      tags: ['voice'],
    })
    .errors(errorsFor('AUDIO_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(ttsJobSchema),

  progress: base
    .meta({ permission: 'content.voice.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/voice/jobs/{id}/progress`,
      summary: '生成进度（SSE）',
      description:
        '先推一次当前进度，有变化再推；结束（done / paused_quota / cancelled）后关闭。关掉页面再打开进度接着推。',
      tags: ['voice'],
    })
    .errors(errorsFor('AUDIO_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(eventIterator(ttsJobSchema)),

  cancel: base
    .meta({ permission: 'content.voice.generate', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/voice/jobs/{id}/cancel`,
      summary: '取消生成批次',
      description:
        '还没开始的条目作废（计入跳过），正在合成的那条做完就停；已结束的批次原样返回（重复调用不会出错）。',
      tags: ['voice'],
    })
    .errors(errorsFor('AUDIO_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(ttsJobSchema),

  retryFailed: base
    .meta({ permission: 'content.voice.generate', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/voice/jobs/{id}/retry-failed`,
      summary: '只重试失败项',
      description:
        '把这一批里失败的条目重新排队（成功的与跳过的保持原样，进度计数归位后继续跑）；没有失败项时原样返回。',
      tags: ['voice'],
    })
    .errors(errorsFor('AUDIO_NOT_FOUND', 'TTS_NOT_CONFIGURED'))
    .input(z.object({ id: idSchema }))
    .output(ttsJobSchema),

  audios: base
    .meta({ permission: 'content.voice.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/poi-texts/{poiTextId}/audios`,
      summary: '一条内容的全部音频（当前与历史候选）',
      tags: ['voice'],
    })
    .errors(errorsFor('POI_TEXT_NOT_FOUND'))
    .input(z.object({ poiTextId: idSchema }))
    .output(z.object({ items: z.array(audioAssetSchema) })),

  setCurrent: base
    .meta({ permission: 'content.voice.generate', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/audios/{id}/current`,
      summary: '设为当前',
      tags: ['voice'],
    })
    .errors(errorsFor('AUDIO_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(audioAssetSchema),

  lock: base
    .meta({ permission: 'content.voice.generate', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/audios/{id}/lock`,
      summary: '锁定 / 解锁音频',
      description: '锁定后批量生成跳过它；稿子变了只提示「稿已变、音频未更新」。',
      tags: ['voice'],
    })
    .errors(errorsFor('AUDIO_NOT_FOUND'))
    .input(z.object({ id: idSchema, locked: z.boolean() }))
    .output(audioAssetSchema),
}

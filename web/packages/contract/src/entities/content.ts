/**
 * 多语言内容、介绍表导入、讲解音频、媒体库的实体（多语言与语音 §2；M2 I4）。
 */
import { z } from 'zod'
import { idSchema } from '../conventions/index.js'
import { languageSchema } from './common.js'

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/)
const isoTime = z.string().meta({ description: 'ISO 8601 时间' })

// ───────────────────────── 项目语言 ─────────────────────────

export const audioFormatSchema = z.enum(['opus', 'mp3'])

export const projectLanguageSchema = z
  .object({
    lang: languageSchema,
    enabled: z.boolean(),
    isDefault: z.boolean(),
    sort: z.int().nonnegative(),
    fallbackLang: languageSchema
      .nullable()
      .meta({ description: '缺内容时回退到的语种，空 = 默认语种' }),
    displayName: z
      .string()
      .min(1)
      .max(40)
      .meta({ description: '终端语种选择器上的自称（如「日本語」）' }),
    voice: z.string().max(100).nullable().meta({ description: '默认音色（提供方音色名）' }),
    voiceLocale: z.string().max(20).nullable().meta({ description: '音色区域（zh-CN、ja-JP……）' }),
    rate: z.number().min(0.5).max(2),
    pitch: z.number().min(-12).max(12).meta({ description: '音高偏移（半音）' }),
    formats: z.array(audioFormatSchema).min(1),
  })
  .meta({ id: 'ProjectLanguage', title: '项目语种' })

export type ProjectLanguage = z.infer<typeof projectLanguageSchema>

// ───────────────────────── 点位多语言内容 ─────────────────────────

export const poiTextStatusSchema = z
  .enum(['draft', 'machine', 'review', 'approved', 'locked'])
  .meta({ description: '草稿 · 机器译稿待审 · 待审 · 已审 · 已锁定' })
export const poiTextSourceSchema = z.enum(['manual', 'import', 'mt', 'rewrite', 'migrated'])

export const qualityIssueSchema = z
  .object({
    rule: z.enum([
      'empty',
      'too_long',
      'whitespace',
      'duplicate',
      'punctuation',
      'read_time',
      'residual_source',
      'forbidden_term',
      'missing_script',
    ]),
    level: z.enum(['error', 'warning']),
    field: z.enum(['title', 'summary', 'body', 'script']),
    message: z.string(),
  })
  .meta({ id: 'QualityIssue', title: '质检问题' })

export const poiTextFieldsSchema = z.object({
  title: z.string().max(200),
  // 简介/正文/讲解稿不设字数上限（发版前简化口径）：写多长都收，屏上放不下由终端按规则缩短显示。
  summary: z.string().meta({ description: '简介；留空时保存正文后自动从正文摘取，可改' }),
  body: z.string().meta({ description: '介绍正文；讲解语音默认朗读它' }),
  script: z.string().meta({ description: '讲解稿（TTS 朗读用；为空时朗读正文）' }),
})

export const poiTextSchema = poiTextFieldsSchema
  .extend({
    id: idSchema,
    poiId: idSchema,
    lang: languageSchema,
    status: poiTextStatusSchema,
    source: poiTextSourceSchema,
    sourceRef: z.string().nullable(),
    detectedLang: z.string().nullable(),
    detectConfidence: z.number().nullable(),
    contentHash: sha256Schema,
    scriptHash: sha256Schema,
    revision: z.int().positive(),
    version: z.int().nonnegative(),
    updatedAt: isoTime,
    units: z.int().nonnegative().meta({ description: '讲解稿字数（中日韩）或词数' }),
    readMs: z.int().nonnegative().meta({ description: '朗读时长估算（毫秒）' }),
    issues: z.array(qualityIssueSchema),
  })
  .meta({ id: 'PoiText', title: '点位多语言内容' })

export type PoiText = z.infer<typeof poiTextSchema>

export const audioCellStatusSchema = z
  .enum(['ready', 'stale', 'missing', 'generating', 'failed', 'locked'])
  .meta({ description: '可播放 · 稿已变（过期）· 缺失 · 生成中 · 失败 · 已锁定' })

export const contentCellSchema = z.object({
  text: poiTextSchema.nullable(),
  audio: z.object({
    status: audioCellStatusSchema,
    audioId: idSchema.nullable(),
    assetId: idSchema.nullable().meta({ description: '当前 mp3（试听用）' }),
    durationMs: z.int().nullable(),
    errorKey: z.string().nullable(),
    voice: z.string().nullable().meta({ description: '当前音频用的声音（提供方音色名）' }),
    voiceOverride: z
      .boolean()
      .meta({ description: '这一条单独选过声音（不跟语种默认声音走，批量重生成时沿用）' }),
  }),
})

export const contentRowSchema = z
  .object({
    poiId: idSchema,
    spaceId: idSchema,
    code: z.string().nullable(),
    name: z.string(),
    placed: z.boolean(),
    cells: z.record(z.string(), contentCellSchema),
  })
  .meta({ id: 'ContentRow', title: '一个点位的各语种内容' })

export type ContentRow = z.infer<typeof contentRowSchema>

export const contentMatrixSchema = z
  .object({
    languages: z.array(projectLanguageSchema),
    rows: z.array(contentRowSchema),
    coverage: z.record(
      z.string(),
      z.object({
        texts: z.int(),
        approved: z.int(),
        audio: z.int(),
        stale: z.int(),
        issues: z.int(),
      }),
    ),
  })
  .meta({ id: 'ContentMatrix', title: '多语言内容表（点位 × 语种）' })

export type ContentMatrix = z.infer<typeof contentMatrixSchema>

export const poiTextRevisionSchema = z
  .object({
    revision: z.int(),
    title: z.string(),
    summary: z.string(),
    body: z.string(),
    script: z.string(),
    status: z.string(),
    source: z.string(),
    importBatchId: idSchema.nullable(),
    createdBy: idSchema.nullable(),
    createdAt: isoTime,
  })
  .meta({ id: 'PoiTextRevision', title: '修订快照（改前）' })

// ───────────────────────── 术语与读音词典 ─────────────────────────

export const glossaryTermSchema = z
  .object({
    id: idSchema,
    term: z.string().min(1).max(100),
    sourceLang: languageSchema,
    targetLang: languageSchema.nullable(),
    mode: z.enum(['keep', 'fixed', 'forbid']).meta({ description: '不译 · 固定译法 · 禁用写法' }),
    translation: z.string().max(200).nullable(),
    caseSensitive: z.boolean(),
    note: z.string().max(200).nullable(),
  })
  .meta({ id: 'GlossaryTerm', title: '术语' })

export type GlossaryTerm = z.infer<typeof glossaryTermSchema>

export const lexiconEntrySchema = z
  .object({
    id: idSchema,
    lang: languageSchema,
    grapheme: z.string().min(1).max(50).meta({ description: '原文写法' }),
    kind: z.enum(['alias', 'phoneme']).meta({ description: '替换读法 · 音标' }),
    value: z.string().min(1).max(100),
    alphabet: z.string().max(20).nullable(),
    note: z.string().max(200).nullable(),
  })
  .meta({ id: 'LexiconEntry', title: '读音词典条目' })

export type LexiconEntry = z.infer<typeof lexiconEntrySchema>

// ───────────────────────── 介绍表导入 ─────────────────────────

export const importFieldSchema = z.enum([
  'code',
  'title',
  'summary',
  'body',
  'script',
  'lang',
  'alias',
  'type',
])

export const importColumnSchema = z
  .object({
    sheet: z.string(),
    index: z.int().nonnegative(),
    header: z.string(),
    field: importFieldSchema.nullable().meta({ description: '映射到的字段；null = 忽略' }),
    lang: languageSchema.nullable(),
    langConfidence: z.number().min(0).max(1),
    band: z.enum(['high', 'medium', 'low']),
    headerConflict: z.boolean().meta({ description: '表头写的语种与内容识别结果不一致' }),
    decidedBy: z.enum(['auto', 'template', 'user']),
    samples: z.array(z.string()).max(3),
  })
  .meta({ id: 'ImportColumn', title: '导入列映射' })

export type ImportColumn = z.infer<typeof importColumnSchema>

export const importStatsSchema = z.object({
  new: z.int(),
  update: z.int(),
  unchanged: z.int(),
  conflict: z.int(),
  unmatched: z.int(),
  lowLang: z.int().meta({ description: '语种低置信、需要人选的单元' }),
  rows: z.int(),
})

export const importBatchSchema = z
  .object({
    id: idSchema,
    projectId: idSchema,
    fileName: z.string(),
    encoding: z.string().nullable(),
    layout: z.enum(['wide', 'long', 'sheets']).nullable(),
    status: z.enum(['parsing', 'ready', 'applied', 'undone', 'failed']),
    error: z.string().nullable(),
    columns: z.array(importColumnSchema),
    sheets: z.array(z.object({ name: z.string(), rows: z.int(), lang: languageSchema.nullable() })),
    detectedLangs: z.array(z.object({ lang: z.string(), cells: z.int(), enabled: z.boolean() })),
    templateApplied: z.boolean(),
    stats: importStatsSchema,
    /** 来源形态：sheet 表格（xlsx/csv）、document 文档（Word/PDF 按标题+段落或表格抽取）、zip 压缩包（表格+媒体） */
    sourceKind: z.enum(['sheet', 'document', 'zip']),
    /** 压缩包里的媒体文件与配对结果（非压缩包为空） */
    mediaFiles: z.array(
      z.object({
        fileName: z.string(),
        poiName: z.string(),
        matched: z.boolean(),
        /** 格式不支持、入库时挂不上（讲解音频只收 mp3 / opus，wav / m4a 为 true）；清单不得标「已配上」 */
        unsupported: z.boolean(),
      }),
    ),
    createdAt: isoTime,
    appliedAt: isoTime.nullable(),
    undoneAt: isoTime.nullable(),
    canUndo: z.boolean(),
  })
  .meta({ id: 'ImportBatch', title: '介绍表导入批次' })

export type ImportBatch = z.infer<typeof importBatchSchema>

export const importDiffSchema = z.enum(['new', 'update', 'unchanged', 'conflict', 'unmatched'])

export const importRowSchema = z
  .object({
    id: idSchema,
    sheet: z.string(),
    rowNo: z.int(),
    key: z.string().meta({ description: '这一行用来找点位的名称或编号' }),
    lang: z.string().nullable(),
    langConfidence: z.number().nullable(),
    langBand: z.enum(['high', 'medium', 'low']),
    langDecidedBy: z.enum(['auto', 'user']),
    match: z
      .object({
        poiId: idSchema,
        title: z.string(),
        method: z.enum(['code', 'import_key', 'name', 'alias', 'fuzzy', 'new', 'user']),
        score: z.number(),
      })
      .nullable(),
    candidates: z.array(z.object({ poiId: idSchema, title: z.string(), score: z.number() })),
    diff: importDiffSchema,
    conflictReason: z
      .enum(['locked', 'approved', 'edited_after_import', 'duplicate_in_file', 'ambiguous_match'])
      .nullable(),
    resolution: z.enum(['apply', 'skip', 'create', 'overwrite', 'keep', 'merge']).nullable(),
    before: poiTextFieldsSchema.nullable(),
    after: poiTextFieldsSchema,
    /** 整行把握分（0–100）：匹配、语种、差异、缺项综合；band 绿 ≥85 直接过、黄 60–84 建议看、红 <60 必须改 */
    confidence: z.number().min(0).max(100),
    band: z.enum(['green', 'yellow', 'red']),
    /** 这一行识别出的类型名（类型列的值；没有为 null） */
    typeName: z.string().nullable(),
    /** 新建点位的落位（预览步在底图上定的位置；没定为 null，入库后是待落位） */
    pixel: z.object({ x: z.number(), y: z.number() }).nullable(),
    /** 压缩包里配到这个点位的文件名（图片/音视频） */
    mediaFiles: z.array(z.string()),
    /**
     * 文件内重复组（B04）：同一文件里出现多次时给出（不是重复行为 null）。
     * matched = 多行匹配到同一点位同一语种，人选定一行（该行 resolution=apply）后其余行由后端自动 skip；
     * unmatched = 多行同名未匹配，主行（isPrimary）之外可选 skip / merge（并入主行）/ create（另建一个）。
     */
    duplicate: z
      .object({
        kind: z.enum(['matched', 'unmatched']),
        /** 重复的名字（行自己的名称） */
        name: z.string(),
        /** 组内全部单元的行号（含自己），升序去重 */
        rowNos: z.array(z.int()),
        /** 主行行号（组内第一行） */
        primaryRowNo: z.int(),
        /** 自己是不是主行 */
        isPrimary: z.boolean(),
      })
      .nullable(),
  })
  .meta({ id: 'ImportRow', title: '导入单元（点位 × 语种）' })

export type ImportRow = z.infer<typeof importRowSchema>

export const importApplyResultSchema = z
  .object({
    created: z.int(),
    updated: z.int(),
    unchanged: z.int(),
    skipped: z.int(),
    newPois: z.int(),
    staleAudio: z.int().meta({ description: '讲解稿有变化、音频已过期的条数' }),
    summariesDerived: z.int().meta({ description: '入库时简介为空、已自动从正文摘取的条数' }),
    voiceQueued: z
      .int()
      .meta({ description: '入库后已自动排队生成讲解音频的条数（未配置语音时为 0）' }),
    typesCreated: z.int().meta({ description: '类型列里新出现、已顺手建好的类型数' }),
    mediaAttached: z.int().meta({ description: '压缩包媒体按文件名配上并挂到点位的个数' }),
    mediaUnsupported: z
      .int()
      .meta({ description: '压缩包里格式不支持、未挂上的媒体个数（讲解音频只收 mp3 / opus）' }),
    translationsQueued: z.int().meta({
      description:
        '入库后已自动生成的机器译稿条数（没有可用翻译引擎时为 0，原因见 translationNote）',
    }),
    translationNote: z
      .string()
      .nullable()
      .meta({ description: '自动翻译的说明：无需翻译 / 未接入引擎的原因 / 已生成条数' }),
  })
  .meta({ id: 'ImportApplyResult', title: '导入结果' })

export const importUndoResultSchema = z
  .object({
    restored: z.int(),
    removed: z.int(),
    removedPois: z.int(),
    removedTypes: z
      .int()
      .meta({ description: '本批顺手新建、撤销时已无点位在用、一并删掉的类型数' }),
    kept: z.array(z.object({ poiId: idSchema, lang: z.string(), title: z.string() })).meta({
      description: '导入之后又被人编辑过、因此保留未还原的条目',
    }),
  })
  .meta({ id: 'ImportUndoResult', title: '撤销导入结果' })

// ───────────────────────── 语音 ─────────────────────────

export const voiceProviderStatusSchema = z
  .object({
    kind: z.enum(['edge-readaloud']),
    configured: z.boolean().meta({
      description: 'Edge：部署配置了 TTS_EDGE_URL（边车地址）',
    }),
    enabled: z.boolean().meta({ description: '本租户允许用它（Edge 默认允许）' }),
    experimental: z.boolean(),
    official: z.boolean().meta({ description: '官方接口；Edge 朗读是非官方接口，可能随时失效' }),
    free: z.boolean().meta({ description: '免费（Edge 朗读不计费、没有额度）' }),
    cloud: z.enum(['global', 'china']).nullable(),
    region: z.string().nullable(),
    endpoint: z.string().nullable(),
    keyLast4: z.string().nullable(),
    usage: z.object({ period: z.string(), chars: z.int(), requests: z.int() }),
  })
  .meta({ id: 'VoiceProviderStatus', title: '语音提供方状态' })

export const voiceStatusSchema = z
  .object({
    ready: z.boolean().meta({ description: '有可用的语音提供方' }),
    active: z.enum(['edge-readaloud']).nullable().meta({
      description:
        '生成时实际用的提供方：部署配置了 Edge 朗读边车且本租户没停用时为 Edge；没有可用提供方为 null',
    }),
    providers: z.array(voiceProviderStatusSchema),
    experimentalAllowed: z
      .boolean()
      .meta({ description: '平台是否允许打开非官方实验提供方（保留字段，恒为否）' }),
  })
  .meta({ id: 'VoiceStatus', title: '语音能力状态' })

export const voiceHealthSchema = z
  .object({
    available: z.boolean(),
    reason: z
      .enum(['not_deployed', 'unreachable', 'circuit_open'])
      .nullable()
      .meta({ description: '不可用原因：部署没启用边车 · 边车连不上 · 连续失败暂停中' }),
    detail: z.string().nullable().meta({ description: '给人看的一句说明' }),
    version: z.string().nullable().meta({ description: '边车里 edge-tts 库的版本' }),
    retryAt: isoTime.nullable().meta({ description: '暂停到什么时候（circuit_open 时）' }),
    checkedAt: isoTime,
  })
  .meta({ id: 'VoiceHealth', title: 'Edge 朗读可用性' })

export type VoiceHealth = z.infer<typeof voiceHealthSchema>

export const voiceOptionSchema = z
  .object({
    name: z.string(),
    locale: z.string(),
    displayName: z.string(),
    gender: z.enum(['female', 'male', 'neutral']).nullable(),
  })
  .meta({ id: 'VoiceOption', title: '音色' })

export const voiceScopeSchema = z
  .object({
    projectId: idSchema,
    mode: z.enum(['selected', 'stale', 'missing', 'all']),
    poiIds: z.array(idSchema).max(5000).optional().meta({
      description: '只生成这些点位（单个 = 数组里一个；多选 = 多个）；不给 = 整个项目或空间',
    }),
    spaceId: idSchema.optional().meta({
      description: '只生成这个空间里的点位（「全部」按空间算时带上）；不给 = 整个项目',
    }),
    langs: z.array(languageSchema).max(30).optional(),
    force: z.boolean().optional().meta({
      description: '连已是最新的也重新合成（不复用去重缓存）；「重新生成」与「全部」范围用',
    }),
  })
  .meta({ id: 'VoiceScope', title: '语音生成范围' })

export const voiceEstimateSchema = z
  .object({
    items: z.int().meta({ description: '范围内的条数（语言内容 × 格式）' }),
    toSynthesize: z.int().meta({ description: '去重后实际要合成的条数' }),
    deduped: z.int(),
    skipped: z
      .int()
      .meta({ description: '已有成品、这次会跳过的条数（与 deduped 同值，给界面直接显示）' }),
    chars: z.int().meta({ description: '预计计费字符' }),
    usedChars: z.int().meta({ description: '本月已合成字符（用量统计，不设额度）' }),
    provider: z
      .enum(['edge-readaloud'])
      .nullable()
      .meta({ description: '这批会用的提供方；未配置为 null' }),
  })
  .meta({ id: 'VoiceEstimate', title: '语音生成估算' })

export const ttsJobSchema = z
  .object({
    id: idSchema,
    projectId: idSchema,
    provider: z.string(),
    status: z.enum(['queued', 'running', 'paused_quota', 'done', 'cancelled']),
    total: z.int(),
    done: z.int(),
    skipped: z.int(),
    failed: z.int(),
    charsEstimated: z.int(),
    charsBilled: z.int(),
    createdAt: isoTime,
    finishedAt: isoTime.nullable(),
    cancelledAt: isoTime.nullable().meta({ description: '取消时间；没取消为 null' }),
    lastRetriedAt: isoTime.nullable().meta({ description: '最近一次「只重试失败项」的时间' }),
    cancellable: z.boolean().meta({ description: '还有排队中的条目，可以取消' }),
    retryable: z.boolean().meta({ description: '有失败条目，可以只重试失败项' }),
    failures: z.array(
      z.object({ poiTextId: idSchema, format: audioFormatSchema, errorKey: z.string().nullable() }),
    ),
    byLang: z
      .array(
        z.object({
          lang: z.string(),
          total: z.int(),
          done: z.int(),
          skipped: z.int(),
          failed: z.int(),
        }),
      )
      .meta({ description: '各语种进度（按项目语种顺序）' }),
    poiIds: z
      .array(idSchema)
      .nullable()
      .meta({ description: '只针对这些点位的批次；整项目批次为 null' }),
  })
  .meta({ id: 'TtsJob', title: '语音生成批次' })

export type TtsJob = z.infer<typeof ttsJobSchema>

export const generateResultSchema = z
  .object({
    outcome: z.enum(['queued', 'unconfigured', 'nothing']).meta({
      description: '已排队 · 未配置提供方（不报错，界面引导配置）· 范围内没有要生成的',
    }),
    job: ttsJobSchema.nullable(),
    estimate: voiceEstimateSchema,
  })
  .meta({ id: 'VoiceGenerateResult', title: '语音生成结果' })

export const audioAssetSchema = z
  .object({
    id: idSchema,
    poiTextId: idSchema,
    lang: z.string(),
    format: audioFormatSchema,
    origin: z.enum(['tts', 'human']),
    provider: z.string(),
    voice: z.string(),
    rate: z.number(),
    status: z.enum(['pending', 'generating', 'ready', 'failed', 'stale']),
    isCurrent: z.boolean(),
    locked: z.boolean(),
    assetId: idSchema.nullable(),
    durationMs: z.int().nullable(),
    loudnessLufs: z.number().nullable(),
    peaks: z.array(z.number()).nullable(),
    errorKey: z.string().nullable(),
    createdAt: isoTime,
  })
  .meta({ id: 'AudioAsset', title: '讲解音频' })

export type AudioAsset = z.infer<typeof audioAssetSchema>

// ───────────────────────── 媒体库 ─────────────────────────

export const mediaKindSchema = z.enum(['image', 'video', 'audio'])

export const mediaSchema = z
  .object({
    id: idSchema,
    projectId: idSchema,
    kind: mediaKindSchema,
    title: z.string(),
    tags: z.array(z.string()),
    assetId: idSchema,
    contentType: z.string(),
    byteSize: z.int().nonnegative(),
    sha256: sha256Schema,
    width: z.int().nullable(),
    height: z.int().nullable(),
    durationMs: z.int().nullable(),
    videoCodec: z.string().nullable(),
    audioCodec: z.string().nullable(),
    needsHevc: z.boolean().meta({ description: '视频是 H.265 编码，终端需支持 HEVC 硬解' }),
    posterAssetId: idSchema.nullable(),
    thumbAssetId: idSchema.nullable().meta({ description: '列表用的小缩略图（WebP）' }),
    variants: z.array(
      z.object({
        format: z.enum(['webp', 'avif']),
        width: z.int(),
        height: z.int(),
        assetId: idSchema,
        byteSize: z.int(),
      }),
    ),
    refCount: z.int().nonnegative(),
    /**
     * 视频转码（迁移 0017）：终端只保证硬解 H.264 ≤ 1080p。none = 原文件就能直接播；pending / running = 后台正在转
     * （progress 0–100）；ready = 已转好，终端用转好的文件；failed = 转码失败（error 是给人看的原因），终端仍用原文件。
     */
    transcode: z
      .object({
        status: z.enum(['none', 'pending', 'running', 'ready', 'failed']),
        progress: z.int().min(0).max(100),
        error: z.string().nullable(),
      })
      .meta({ id: 'MediaTranscode', title: '视频转码状态' }),
    /**
     * 缩略图派生（迁移 0041）：上传完成立即返回，缩略图在后台生成。
     * pending / running 时后台显示「正在生成缩略图」，failed 时可重试；老接口/老数据可能没有这个字段。
     */
    derive: z
      .object({
        status: z.enum(['none', 'pending', 'running', 'ready', 'failed']),
        error: z.string().nullable(),
      })
      .optional()
      .meta({ id: 'MediaDerive', title: '缩略图生成状态' }),
    version: z.int().nonnegative(),
    createdAt: isoTime,
    updatedAt: isoTime,
  })
  .meta({ id: 'Media', title: '媒体' })

export type Media = z.infer<typeof mediaSchema>

export const mediaRefSchema = z
  .object({
    poiId: idSchema,
    poiName: z.string(),
    role: z.enum(['cover', 'gallery', 'video']),
  })
  .meta({ id: 'MediaRef', title: '媒体引用处' })

/** 点位以外的引用处（0018）：项目 Logo、终端定制的待机播放 */
export const mediaUsageSchema = z
  .object({
    kind: z.enum(['brand', 'standby']),
    /** 给人看的位置，如「横版 Logo · 浅底」「待机播放 · 项目（草稿）」 */
    label: z.string(),
  })
  .meta({ id: 'MediaUsage', title: '媒体的其他引用处' })

// ───────────────────────── 点位图片与视频（迁移 0017） ─────────────────────────

export const poiMediaRoleSchema = z.enum(['cover', 'gallery', 'video'])

/** 图片停留时长范围（毫秒）：1–120 秒 */
export const POI_MEDIA_DWELL_MIN_MS = 1000
export const POI_MEDIA_DWELL_MAX_MS = 120_000
/** 图片默认停留 6 秒 */
export const POI_MEDIA_DEFAULT_IMAGE_MS = 6000

export const poiMediaItemSchema = mediaSchema
  .extend({
    role: poiMediaRoleSchema,
    /** 播放顺序（从 1 起） */
    sort: z.int(),
    /** 每项说明：语种 → 文字（可留空） */
    caption: z.record(z.string(), z.string()),
    /** 图片停留毫秒；null = 用点位的默认停留 */
    dwellMs: z.int().min(POI_MEDIA_DWELL_MIN_MS).max(POI_MEDIA_DWELL_MAX_MS).nullable(),
    /** 视频播完：next = 下一项；loop = 循环这一段 */
    videoEnd: z.enum(['next', 'loop']),
    /** 视频静音 */
    muted: z.boolean(),
  })
  .meta({ id: 'PoiMediaItem', title: '点位的一项图片或视频' })

export type PoiMediaItem = z.infer<typeof poiMediaItemSchema>

export const poiPlaybackSchema = z
  .object({
    /** auto = 自动轮播；manual = 游客自己翻页 */
    advance: z.enum(['auto', 'manual']),
    /** 图片默认停留毫秒 */
    imageMs: z.int().min(POI_MEDIA_DWELL_MIN_MS).max(POI_MEDIA_DWELL_MAX_MS),
    /** pause_narration = 播视频时暂停讲解；mute_video = 讲解照常、视频静音 */
    narration: z.enum(['pause_narration', 'mute_video']),
    version: z.int().nonnegative(),
  })
  .meta({ id: 'PoiPlayback', title: '点位图片视频的播放设置' })

export type PoiPlayback = z.infer<typeof poiPlaybackSchema>

export const poiMediaStateSchema = z
  .object({
    /** 按播放顺序排好 */
    items: z.array(poiMediaItemSchema),
    playback: poiPlaybackSchema,
  })
  .meta({ id: 'PoiMediaState', title: '点位的图片视频与播放设置' })

export type PoiMediaState = z.infer<typeof poiMediaStateSchema>

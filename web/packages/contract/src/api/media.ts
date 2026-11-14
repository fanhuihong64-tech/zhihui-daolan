/**
 * 媒体库接口（M2 I4）：图片 / 视频 / 音频入库（按内容哈希去重）、缩略图、标签、引用处、替换不改引用、关联到点位。
 */
import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  idSchema,
  timestampSchema,
} from '../conventions/index.js'
import {
  mediaKindSchema,
  mediaRefSchema,
  mediaSchema,
  mediaUsageSchema,
  POI_MEDIA_DWELL_MAX_MS,
  POI_MEDIA_DWELL_MIN_MS,
  poiMediaStateSchema,
} from '../entities/content.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

/** 媒体上传上限：单文件 1 GB（视频）；图片另有 2 亿像素上限 */
export const MEDIA_MAX_BYTES = 1024 * 1024 * 1024

/** 分片上传的片大小：8 MB（单次请求内存上限就是一片） */
export const MEDIA_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024

/** 分片会话 24 小时有效：刷新页面后同一文件（同 sha256）还能续传，过期由定时任务清理 */
export const MEDIA_UPLOAD_SESSION_HOURS = 24

const tagsSchema = z.array(z.string().min(1).max(30)).max(20)

export const media = {
  upload: base
    .meta({ permission: 'media.asset.upload', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/media`,
      summary: '上传媒体',
      description:
        'multipart 上传。图片自动生成多尺寸 WebP / AVIF 缩略图；视频用 ffprobe 读时长、尺寸与编码（标出 H.265），截一帧作封面；音频读时长。同一项目里同样内容的文件只存一份，重复上传返回已有的那条。',
      tags: ['media'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'MEDIA_INVALID'))
    .input(
      z.object({
        projectId: idSchema,
        file: z.file(),
        title: z.string().max(100).optional(),
        tags: z
          .union([
            tagsSchema,
            z.string().transform((s) =>
              s
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean),
            ),
          ])
          .optional(),
      }),
    )
    .output(mediaSchema),

  /**
   * 秒传：前端（或脚本）先算好压缩后文件的 sha256，问一下这个项目里有没有同样内容的素材。
   * 命中就直接用已有的那条，不传文件；只认未删除的、同项目的。
   */
  lookup: base
    .meta({ permission: 'media.asset.upload', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/media/lookup`,
      summary: '按内容哈希查重（秒传）',
      description:
        '哈希是「压缩后的文件」的 SHA-256：同一张图同参数压缩结果稳定，已经传过就直接复用，一个字节都不用再传。',
      tags: ['media'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(
      z.object({
        projectId: idSchema,
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        size: z.int().nonnegative().optional(),
      }),
    )
    .output(
      z
        .object({
          hit: z.boolean(),
          media: mediaSchema.optional(),
        })
        .meta({ id: 'MediaLookupResult', title: '秒传查询结果' }),
    ),

  /**
   * 开始分片上传：建会话（同一项目同一人同一个哈希复用没传完的那条，= 续传）。
   * 之后用原始字节 PUT /v1/media/uploads/{uploadId}?offset=… 一片一片传，最后调 complete。
   */
  uploadStart: base
    .meta({ permission: 'media.asset.upload', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/media/uploads`,
      summary: '开始分片上传',
      description:
        '返回 uploadId、每片大小与已收到的字节数（received > 0 表示上次没传完，从这里续）。分片不走 oRPC：PUT /v1/media/uploads/{uploadId}?offset=… 请求体是原始字节。',
      tags: ['media'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'MEDIA_INVALID'))
    .input(
      z.object({
        projectId: idSchema,
        name: z.string().min(1).max(200),
        size: z.int().positive().max(MEDIA_MAX_BYTES),
        contentType: z.string().min(1).max(120),
        /** 压缩后文件的 SHA-256；>200MB 的视频浏览器算不动，可以不传（服务端收尾时自己算） */
        sha256: z
          .string()
          .regex(/^[0-9a-f]{64}$/)
          .optional(),
        title: z.string().max(100).optional(),
        tags: tagsSchema.optional(),
      }),
    )
    .output(
      z
        .object({
          uploadId: idSchema,
          chunkSize: z.int().positive(),
          /** 服务端已经收到的字节数：前端从这里接着传 */
          received: z.int().nonnegative(),
          size: z.int().nonnegative(),
          expiresAt: timestampSchema,
        })
        .meta({ id: 'MediaUploadSession', title: '分片上传会话' }),
    ),

  /** 收尾：核对字节数与哈希 → 探测 → 入库 → 立即返回（缩略图在后台 media-derive 队列里出）。 */
  uploadComplete: base
    .meta({ permission: 'media.asset.upload', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/media/uploads/{uploadId}/complete`,
      summary: '结束分片上传',
      description:
        '核对大小与 SHA-256，读文件格式与尺寸后入库，立即返回（derive.status 为 pending，缩略图在后台生成）。同样内容的文件已存在时直接返回已有那条。',
      tags: ['media'],
    })
    .errors(
      errorsFor(
        'MEDIA_UPLOAD_NOT_FOUND',
        'MEDIA_UPLOAD_INCOMPLETE',
        'MEDIA_HASH_MISMATCH',
        'MEDIA_INVALID',
      ),
    )
    .input(z.object({ uploadId: idSchema }))
    .output(mediaSchema),

  /** 缩略图派生失败后重试（后台卡片上的「重试」）。 */
  deriveRetry: base
    .meta({ permission: 'media.asset.upload', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/media/{id}/derive`,
      summary: '重新生成缩略图',
      description: '把失败的缩略图派生重新排进队列；已经成功或正在跑的什么也不做。',
      tags: ['media'],
    })
    .errors(errorsFor('MEDIA_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(mediaSchema),

  list: base
    .meta({ permission: 'media.asset.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/media`,
      summary: '媒体列表',
      description: '新的在前；可按类型、标签、标题关键字筛选。',
      tags: ['media'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(
      cursorPageInputSchema.extend({
        projectId: idSchema,
        kind: mediaKindSchema.optional(),
        tag: z.string().max(30).optional(),
        q: z.string().max(100).optional(),
      }),
    )
    .output(
      cursorPageSchema(mediaSchema).extend({
        tags: z.array(z.object({ tag: z.string(), count: z.int() })),
      }),
    ),

  get: base
    .meta({ permission: 'media.asset.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/media/{id}`,
      summary: '媒体详情与引用处',
      tags: ['media'],
    })
    .errors(errorsFor('MEDIA_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(
      mediaSchema.extend({
        refs: z.array(mediaRefSchema),
        /** 点位以外的引用处：项目 Logo、待机播放（0018） */
        usages: z.array(mediaUsageSchema).default([]),
      }),
    ),

  update: base
    .meta({ permission: 'media.asset.manage', idempotent: true })
    .route({
      method: 'PATCH',
      path: `${API_PREFIX}/media/{id}`,
      summary: '改标题与标签',
      tags: ['media'],
    })
    .errors(errorsFor('MEDIA_NOT_FOUND', 'VERSION_CONFLICT'))
    .input(
      z.object({
        id: idSchema,
        expectedVersion: z.int().nonnegative(),
        title: z.string().min(1).max(100).optional(),
        tags: tagsSchema.optional(),
      }),
    )
    .output(mediaSchema),

  replace: base
    .meta({ permission: 'media.asset.upload', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/media/{id}/file`,
      summary: '替换文件',
      description: '换成新文件（类型须相同），媒体 ID 不变，所有引用处自动用上新文件。',
      tags: ['media'],
    })
    .errors(errorsFor('MEDIA_NOT_FOUND', 'MEDIA_INVALID'))
    .input(z.object({ id: idSchema, file: z.file() }))
    .output(mediaSchema),

  remove: base
    .meta({ permission: 'media.asset.manage', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/media/{id}`,
      summary: '删除媒体',
      description: '还被引用时拒绝（MEDIA_IN_USE）：点位、项目 Logo、终端待机播放都算引用。',
      tags: ['media'],
    })
    .errors(errorsFor('MEDIA_NOT_FOUND', 'MEDIA_IN_USE'))
    .input(z.object({ id: idSchema }))
    .output(z.object({ removed: z.boolean() })),

  attach: base
    .meta({ permission: 'media.asset.upload', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/pois/{poiId}/media`,
      summary: '关联到点位',
      description:
        '封面（cover，每个点位一张；新封面上位后旧封面退回图集，仍在播放顺序里）、图集（gallery）、视频（video）。新关联的排在播放顺序最后。',
      tags: ['media'],
    })
    .errors(errorsFor('POI_NOT_FOUND', 'MEDIA_NOT_FOUND', 'MEDIA_INVALID'))
    .input(
      z.object({
        poiId: idSchema,
        mediaId: idSchema,
        role: z.enum(['cover', 'gallery', 'video']).default('gallery'),
      }),
    )
    .output(poiMediaStateSchema),

  detach: base
    .meta({ permission: 'media.asset.upload', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/pois/{poiId}/media/{mediaId}`,
      summary: '从点位移除',
      tags: ['media'],
    })
    .errors(errorsFor('POI_NOT_FOUND'))
    .input(z.object({ poiId: idSchema, mediaId: idSchema }))
    .output(poiMediaStateSchema),

  ofPoi: base
    .meta({ permission: 'media.asset.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/pois/{poiId}/media`,
      summary: '点位的媒体',
      tags: ['media'],
    })
    .errors(errorsFor('POI_NOT_FOUND'))
    .input(z.object({ poiId: idSchema }))
    .output(poiMediaStateSchema),

  updatePoiItem: base
    .meta({ permission: 'media.asset.upload', idempotent: true })
    .route({
      method: 'PATCH',
      path: `${API_PREFIX}/pois/{poiId}/media/{mediaId}`,
      summary: '改点位里一项的说明与播放',
      description:
        '说明按语种给（空字符串 = 删掉这个语种的说明）；dwellMs 只对图片有效，null = 用点位默认停留；videoEnd、muted 只对视频有效。',
      tags: ['media'],
    })
    .errors(errorsFor('POI_NOT_FOUND', 'MEDIA_NOT_FOUND', 'VALIDATION_FAILED'))
    .input(
      z.object({
        poiId: idSchema,
        mediaId: idSchema,
        caption: z.record(z.string().min(2).max(20), z.string().max(200)).optional(),
        dwellMs: z
          .int()
          .min(POI_MEDIA_DWELL_MIN_MS)
          .max(POI_MEDIA_DWELL_MAX_MS)
          .nullable()
          .optional(),
        videoEnd: z.enum(['next', 'loop']).optional(),
        muted: z.boolean().optional(),
      }),
    )
    .output(poiMediaStateSchema),

  reorderPoi: base
    .meta({ permission: 'media.asset.upload', idempotent: true })
    .route({
      method: 'PUT',
      path: `${API_PREFIX}/pois/{poiId}/media-order`,
      summary: '调整点位图片视频的播放顺序',
      description: 'mediaIds 必须正好是这个点位当前关联的全部媒体，按新的播放顺序排。',
      tags: ['media'],
    })
    .errors(errorsFor('POI_NOT_FOUND', 'VALIDATION_FAILED'))
    .input(z.object({ poiId: idSchema, mediaIds: z.array(idSchema).max(200) }))
    .output(poiMediaStateSchema),

  setPlayback: base
    .meta({ permission: 'media.asset.upload', idempotent: true })
    .route({
      method: 'PUT',
      path: `${API_PREFIX}/pois/{poiId}/playback`,
      summary: '点位图片视频的播放设置',
      description: '自动轮播 / 手动翻页、图片默认停留、讲解音频与视频声音的关系。',
      tags: ['media'],
    })
    .errors(errorsFor('POI_NOT_FOUND'))
    .input(
      z.object({
        poiId: idSchema,
        advance: z.enum(['auto', 'manual']).optional(),
        imageMs: z.int().min(POI_MEDIA_DWELL_MIN_MS).max(POI_MEDIA_DWELL_MAX_MS).optional(),
        narration: z.enum(['pause_narration', 'mute_video']).optional(),
      }),
    )
    .output(poiMediaStateSchema),
}

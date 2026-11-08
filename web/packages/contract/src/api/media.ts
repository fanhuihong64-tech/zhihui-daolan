/**
 * 媒体库接口（M2 I4）：图片 / 视频 / 音频入库（按内容哈希去重）、缩略图、标签、引用处、替换不改引用、关联到点位。
 */
import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  idSchema,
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

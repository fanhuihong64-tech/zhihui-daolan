import { z } from 'zod'
import { API_PREFIX, idSchema } from '../conventions/index.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

/** 资源文件按内容哈希寻址、内容不可变，浏览器可长期缓存。 */
export const ASSET_CACHE_CONTROL = 'private, max-age=31536000, immutable'

/** 缩略图宽度：按 240/480/960/1600 档取不小于请求的最近一档（缓存命中率高） */
export const THUMB_WIDTHS = [240, 480, 960, 1600] as const
export const thumbWidthSchema = z.coerce
  .number()
  .int()
  .min(16)
  .max(4096)
  .default(480)
  .meta({ description: '目标宽度（像素），按档取整' })

export const thumbOutputSchema = z.object({
  headers: z.object({
    'cache-control': z.string(),
    etag: z.string(),
  }),
  body: z.file(),
})

export const asset = {
  get: base
    .meta({ permission: 'content.asset.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/assets/{id}`,
      summary: '读取资源文件',
      description:
        '返回文件本体（底图、图标等），Content-Type 为上传时记录的类型。资源不可变，响应带长期缓存与 ETag（内容 SHA-256）。',
      tags: ['content'],
      outputStructure: 'detailed',
    })
    .errors(errorsFor('ASSET_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(
      z.object({
        headers: z.object({
          'cache-control': z.string(),
          etag: z.string(),
        }),
        body: z.file(),
      }),
    ),

  thumb: base
    .meta({ permission: 'content.asset.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/assets/{id}/thumb`,
      summary: '图片缩略图',
      description:
        '图片资源（底图、媒体图片）的缩略图，WebP，不放大。第一次请求时生成并存进对象存储，之后直接返回。非图片资源返回 ASSET_NOT_FOUND。',
      tags: ['content'],
      outputStructure: 'detailed',
    })
    .errors(errorsFor('ASSET_NOT_FOUND'))
    .input(z.object({ id: idSchema, w: thumbWidthSchema }))
    .output(thumbOutputSchema),
}

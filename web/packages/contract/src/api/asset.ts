import { z } from 'zod'
import { API_PREFIX, idSchema } from '../conventions/index.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

/** 资源文件按内容哈希寻址、内容不可变，浏览器可长期缓存。 */
export const ASSET_CACHE_CONTROL = 'private, max-age=31536000, immutable'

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
}

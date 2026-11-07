import { eventIterator } from '@orpc/contract'
import { z } from 'zod'
import { API_PREFIX, idSchema } from '../conventions/index.js'
import { basemapStatusSchema, basemapVersionSchema, spaceSchema } from '../entities/space.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

/** 瓦片不可变（版本号进了 URL），浏览器与终端可长期缓存。 */
export const TILE_CACHE_CONTROL = 'private, max-age=31536000, immutable'

/** 底图上传上限：文件 512 MB（像素上限 5 亿，见切片器）。 */
export const BASEMAP_MAX_BYTES = 512 * 1024 * 1024

export const basemapProgressSchema = z
  .object({
    basemapId: idSchema,
    status: basemapStatusSchema,
    stage: z.enum(['preparing', 'tiling', 'packing', 'storing']).nullable(),
    progress: z.number().min(0).max(1),
    tileCount: z.int().nonnegative(),
    error: z.string().nullable(),
  })
  .meta({ id: 'BasemapProgress', title: '底图切片进度' })

export type BasemapProgress = z.infer<typeof basemapProgressSchema>

const tileCoord = z.coerce.number().int().nonnegative()

export const basemap = {
  upload: base
    .meta({ permission: 'space.space.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/spaces/{spaceId}/basemaps`,
      summary: '上传底图（生成新版本）',
      description:
        'multipart/form-data 上传原图（JPEG / PNG / WebP / TIFF，≤ 512 MB、≤ 5 亿像素）。立即返回排队中的版本；后台任务切 512 瓦片金字塔并打包 PMTiles，进度经 /v1/basemaps/{id}/progress（SSE）推送。activate=true（默认）时切片完成自动生效。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND', 'BASEMAP_INVALID'))
    .input(
      z.object({
        spaceId: idSchema,
        file: z.file().meta({ description: '底图原图' }),
        activate: z
          .union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])
          .default(true),
      }),
    )
    .output(basemapVersionSchema),

  list: base
    .meta({ permission: 'space.space.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/spaces/{spaceId}/basemaps`,
      summary: '底图版本列表',
      description: '某个空间的全部底图版本，新的在前。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND'))
    .input(z.object({ spaceId: idSchema }))
    .output(
      z
        .object({ items: z.array(basemapVersionSchema) })
        .meta({ id: 'BasemapVersionList', title: '底图版本列表' }),
    ),

  get: base
    .meta({ permission: 'space.space.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/basemaps/{id}`,
      summary: '底图版本详情',
      tags: ['space'],
    })
    .errors(errorsFor('BASEMAP_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(basemapVersionSchema),

  progress: base
    .meta({ permission: 'space.space.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/basemaps/{id}/progress`,
      summary: '切片进度（SSE）',
      description:
        '先推一次当前进度，之后每有变化推一次；到 ready 或 failed 后结束。关掉页面再打开，进度接着推。',
      tags: ['space'],
    })
    .errors(errorsFor('BASEMAP_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(eventIterator(basemapProgressSchema)),

  activate: base
    .meta({ permission: 'space.space.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/basemaps/{id}/activate`,
      summary: '切换到这一版底图',
      description:
        '只有切片完成（ready）的版本能生效；点位、路线的像素坐标不变（换图前请确认新图与旧图同尺寸同构图）。',
      tags: ['space'],
    })
    .errors(errorsFor('BASEMAP_NOT_FOUND', 'BASEMAP_NOT_READY'))
    .input(z.object({ id: idSchema }))
    .output(spaceSchema),

  tile: base
    .meta({ permission: 'space.space.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/basemaps/{id}/tiles/{z}/{x}/{y}`,
      summary: '读取一块瓦片',
      description:
        '从该版本的 PMTiles 里按偏移读出一块 512 WebP 瓦片（后台 MapLibre GL JS 的栅格源）。终端直接读整个 PMTiles 文件，不走这个接口。',
      tags: ['space'],
      outputStructure: 'detailed',
    })
    .errors(errorsFor('BASEMAP_NOT_FOUND', 'TILE_NOT_FOUND'))
    .input(z.object({ id: idSchema, z: tileCoord, x: tileCoord, y: tileCoord }))
    .output(
      z.object({
        headers: z.object({ 'cache-control': z.string(), 'content-type': z.string() }),
        body: z.file(),
      }),
    ),
}

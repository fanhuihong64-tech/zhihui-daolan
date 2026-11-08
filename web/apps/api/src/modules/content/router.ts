import { ASSET_CACHE_CONTROL } from '@zhijing/contract'
import type { ObjectStorage } from '@zhijing/storage'
import { contractError } from '../../auth/errors.js'
import { guarded } from '../../orpc/implementer.js'
import type { AssetRepository } from './repository.js'
import { ThumbnailService } from './thumbs.js'

/** 读一张资源的缩略图并组装响应；资源不存在或不是位图时 ASSET_NOT_FOUND（资源路由与平台封面共用） */
export async function thumbResponse(
  repository: AssetRepository,
  thumbs: ThumbnailService,
  tenantId: string,
  assetId: string,
  width: number,
) {
  const record = await repository.get(tenantId, assetId)
  const thumb = record ? await thumbs.render(record, width) : null
  if (!record || !thumb) throw contractError('ASSET_NOT_FOUND', { assetId })
  return {
    headers: { 'cache-control': ASSET_CACHE_CONTROL, etag: `"${record.sha256}-w${thumb.width}"` },
    body: new File([thumb.body as Uint8Array<ArrayBuffer>], `${record.id}-${thumb.width}.webp`, {
      type: 'image/webp',
    }),
  }
}

export function createAssetRouter(
  repository: AssetRepository,
  storage: ObjectStorage,
  thumbs: ThumbnailService = new ThumbnailService(storage),
) {
  return {
    get: guarded.asset.get.handler(async ({ input, context, errors }) => {
      const tenantId = context.principal?.tenantId ?? ''
      const record = await repository.get(tenantId, input.id)
      const object = record ? await storage.get(record.storageKey) : null
      if (!record || !object) {
        if (record)
          context.logger.warn({ assetId: record.id }, '资源元数据存在但对象存储里没有文件')
        throw errors.ASSET_NOT_FOUND({ data: { assetId: input.id } })
      }
      return {
        headers: { 'cache-control': ASSET_CACHE_CONTROL, etag: `"${record.sha256}"` },
        body: new File([object.body as Uint8Array<ArrayBuffer>], record.originalName ?? record.id, {
          type: record.contentType,
        }),
      }
    }),
    thumb: guarded.asset.thumb.handler(({ input, context }) =>
      thumbResponse(repository, thumbs, context.principal?.tenantId ?? '', input.id, input.w),
    ),
  }
}

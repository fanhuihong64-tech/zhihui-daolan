import { ASSET_CACHE_CONTROL } from '@zhijing/contract'
import type { ObjectStorage } from '@zhijing/storage'
import { guarded } from '../../orpc/implementer.js'
import type { AssetRepository } from './repository.js'

export function createAssetRouter(repository: AssetRepository, storage: ObjectStorage) {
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
  }
}

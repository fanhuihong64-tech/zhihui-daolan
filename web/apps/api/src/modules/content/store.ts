import { createHash } from 'node:crypto'
import { assets, type Database, withTenant } from '@zhijing/db'
import type { ObjectStorage } from '@zhijing/storage'

/**
 * 按内容寻址存一个文件：对象存储键 t/<租户>/sha256/<前两位>/<哈希><扩展名>，assets 表同租户同哈希只一行。
 * 返回资源 ID 与哈希。媒体库、介绍表原件、讲解音频共用。
 */
export async function storeAsset(
  db: Database,
  storage: ObjectStorage,
  tenantId: string,
  bytes: Uint8Array,
  contentType: string,
  ext: string,
  name: string,
): Promise<{ id: string; sha256: string; byteSize: number }> {
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const key = `t/${tenantId}/sha256/${sha256.slice(0, 2)}/${sha256}${ext}`
  const existing = await storage.head(key)
  if (!existing || existing.byteSize !== bytes.byteLength)
    await storage.put(key, bytes, { contentType })
  const id = await withTenant(db, tenantId, async (tx) => {
    const [row] = await tx
      .insert(assets)
      .values({
        tenantId,
        sha256,
        storageKey: key,
        contentType,
        byteSize: bytes.byteLength,
        originalName: name.slice(0, 200),
      })
      .onConflictDoUpdate({
        target: [assets.tenantId, assets.sha256],
        set: { storageKey: key, deletedAt: null },
      })
      .returning({ id: assets.id })
    return (row as { id: string }).id
  })
  return { id, sha256, byteSize: bytes.byteLength }
}

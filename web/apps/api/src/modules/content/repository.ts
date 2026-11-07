import type { AssetRef } from '@zhijing/contract'

/** 资源文件的元数据（本体在对象存储的 storageKey 处）。 */
export interface AssetRecord {
  id: string
  tenantId: string
  sha256: string
  storageKey: string
  contentType: string
  byteSize: number
  originalName: string | null
}

/**
 * 资源仓储（content 模块）。其他模块要展示资源引用时调用 describe，不直接查 assets 表。
 */
export interface AssetRepository {
  get(tenantId: string, id: string): Promise<AssetRecord | null>
  /** 批量取资源引用；不存在的 ID 不出现在结果里 */
  describe(tenantId: string, ids: readonly string[]): Promise<Map<string, AssetRef>>
}

export function toAssetRef(record: AssetRecord): AssetRef {
  return { assetId: record.id, contentType: record.contentType, byteSize: record.byteSize }
}

/** 内存实现（单元测试用） */
export class InMemoryAssetRepository implements AssetRepository {
  readonly #rows: AssetRecord[]

  constructor(rows: readonly AssetRecord[] = []) {
    this.#rows = [...rows]
  }

  async get(tenantId: string, id: string) {
    return this.#rows.find((row) => row.tenantId === tenantId && row.id === id) ?? null
  }

  async describe(tenantId: string, ids: readonly string[]) {
    const wanted = new Set(ids)
    return new Map(
      this.#rows
        .filter((row) => row.tenantId === tenantId && wanted.has(row.id))
        .map((row) => [row.id, toAssetRef(row)] as const),
    )
  }
}

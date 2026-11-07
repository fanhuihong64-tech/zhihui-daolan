import { and, assets, type Database, eq, inArray, isNull, withTenant } from '@zhijing/db'
import { type AssetRecord, type AssetRepository, toAssetRef } from './repository.js'

function toRecord(row: typeof assets.$inferSelect): AssetRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    sha256: row.sha256,
    storageKey: row.storageKey,
    contentType: row.contentType,
    byteSize: row.byteSize,
    originalName: row.originalName,
  }
}

/** PostgreSQL 实现：withTenant 事务内查询，RLS 兜底。 */
export class PgAssetRepository implements AssetRepository {
  readonly #db: Database

  constructor(db: Database) {
    this.#db = db
  }

  async get(tenantId: string, id: string) {
    const [row] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(assets)
        .where(and(eq(assets.tenantId, tenantId), eq(assets.id, id), isNull(assets.deletedAt))),
    )
    return row ? toRecord(row) : null
  }

  async describe(tenantId: string, ids: readonly string[]) {
    const unique = [...new Set(ids)]
    if (!unique.length) return new Map()
    const rows = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(assets)
        .where(
          and(eq(assets.tenantId, tenantId), inArray(assets.id, unique), isNull(assets.deletedAt)),
        ),
    )
    return new Map(rows.map((row) => [row.id, toAssetRef(toRecord(row))] as const))
  }
}

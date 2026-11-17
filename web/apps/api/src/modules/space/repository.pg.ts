import type {
  AssetRef,
  BasemapVersion,
  I18nText,
  Poi,
  PoiType,
  Route,
  Space,
} from '@zhijing/contract'
import { buildCursorPage, cornersToGeoref, georefPixelToGeo, ok } from '@zhijing/core'
import {
  and,
  asc,
  type BasemapVersionRow,
  basemapVersions,
  count,
  type Database,
  eq,
  gt,
  inArray,
  isNull,
  type PoiRow,
  type PoiTypeRow,
  pois,
  poiTypeLinks,
  poiTypes,
  type RouteRow,
  routes,
  type SpaceRow,
  type SQL,
  spaces,
  sql,
  withTenant,
} from '@zhijing/db'
import { poiSearchTerms } from '@zhijing/pack'
import type { AssetRepository } from '../content/repository.js'
import {
  type ListPoisQuery,
  type ListRoutesQuery,
  parseIdCursor,
  type SpaceRepository,
} from './repository.js'

const audit = (row: { createdAt: Date; updatedAt: Date; version: number }) => ({
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  version: row.version,
})

const ref = (assetsById: Map<string, AssetRef>, id: string | null) =>
  (id && assetsById.get(id)) || null

/** 库里的配准（控制点 jsonb，或 M0 的两角）→ 契约形状；两角配准也换算成同一种变换。 */
export function georefOf(row: SpaceRow): Space['georef'] {
  if (row.georef) {
    const g = row.georef
    const corner = (x: number, y: number) => georefPixelToGeo(g.transform, x, y)
    const sized = row.basemapWidth && row.basemapHeight
    return {
      method: g.method,
      topLeft: sized ? corner(0, 0) : null,
      bottomRight: sized ? corner(row.basemapWidth as number, row.basemapHeight as number) : null,
      controlPoints: g.controlPoints,
      transform: g.transform,
      residualsMeters: g.residualsMeters,
      rmsMeters: g.rmsMeters,
    }
  }
  if (!row.georefTopLeft || !row.georefBottomRight) return null
  const fit =
    row.basemapWidth && row.basemapHeight
      ? cornersToGeoref(
          row.basemapWidth,
          row.basemapHeight,
          row.georefTopLeft,
          row.georefBottomRight,
        )
      : null
  return {
    method: 'corners',
    topLeft: row.georefTopLeft,
    bottomRight: row.georefBottomRight,
    controlPoints: [],
    transform: fit?.transform ?? null,
    residualsMeters: [],
    rmsMeters: 0,
  }
}

export function toBasemapVersion(
  row: BasemapVersionRow,
  assetsById: Map<string, AssetRef>,
  activeId: string | null,
): BasemapVersion {
  const source = ref(assetsById, row.sourceAssetId)
  return {
    id: row.id,
    tenantId: row.tenantId,
    projectId: row.projectId,
    spaceId: row.spaceId,
    seq: row.seq,
    source: source ?? {
      assetId: row.sourceAssetId,
      contentType: 'application/octet-stream',
      byteSize: 0,
    },
    archive: ref(assetsById, row.archiveAssetId),
    width: row.width,
    height: row.height,
    maxLevel: row.maxLevel,
    zoomOffset: row.zoomOffset,
    tileSize: row.tileSize,
    tileCount: row.tileCount,
    status: row.status as BasemapVersion['status'],
    stage: (row.stage as BasemapVersion['stage']) ?? null,
    progress: row.progress,
    error: row.error,
    active: row.id === activeId,
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    ...audit(row),
  }
}

function toSpace(
  row: SpaceRow,
  assetsById: Map<string, AssetRef>,
  counts: { pois: number; routes: number },
  version: BasemapVersionRow | undefined,
): Space {
  const basemap = ref(assetsById, row.basemapAssetId)
  const archive = version ? ref(assetsById, version.archiveAssetId) : null
  return {
    id: row.id,
    tenantId: row.tenantId,
    projectId: row.projectId,
    parentId: row.parentId,
    kind: row.kind as Space['kind'],
    name: row.name as I18nText,
    floor: row.floor,
    sort: row.sort,
    basemap:
      basemap && row.basemapWidth && row.basemapHeight
        ? { ...basemap, width: row.basemapWidth, height: row.basemapHeight }
        : null,
    compass: ref(assetsById, row.compassAssetId),
    tiles:
      version && archive && version.status === 'ready'
        ? {
            versionId: version.id,
            seq: version.seq,
            minZoom: version.zoomOffset,
            maxZoom: version.zoomOffset + version.maxLevel,
            maxLevel: version.maxLevel,
            zoomOffset: version.zoomOffset,
            tileSize: version.tileSize,
            archive,
          }
        : null,
    georef: georefOf(row),
    northBearing: row.northBearing,
    entrance:
      row.entranceGeo || row.entranceX !== null
        ? {
            geo: row.entranceGeo,
            pixel:
              row.entranceX !== null && row.entranceY !== null
                ? { x: row.entranceX, y: row.entranceY }
                : null,
          }
        : null,
    poiCount: counts.pois,
    routeCount: counts.routes,
    ...audit(row),
  }
}

/**
 * 点位的分类（多选）：链接表为准；旧字段 type_id 永远算第一个分类——
 * 导入、复制、旧接口只写 type_id 时也不会丢（它不在链接里就排到最前）。
 */
export function mergeTypeIds(typeId: string | null, links?: readonly string[]): string[] {
  const list = [...new Set(links ?? [])]
  if (!typeId) return list
  return list.includes(typeId) ? [typeId, ...list.filter((id) => id !== typeId)] : [typeId, ...list]
}

export function toPoi(
  row: PoiRow,
  assetsById: Map<string, AssetRef>,
  typeIds?: readonly string[],
): Poi {
  return {
    id: row.id,
    tenantId: row.tenantId,
    projectId: row.projectId,
    spaceId: row.spaceId,
    typeId: row.typeId,
    typeIds: mergeTypeIds(row.typeId, typeIds),
    name: row.name as I18nText,
    intro: (row.intro as I18nText | null) ?? null,
    pixel: { x: row.x, y: row.y },
    floor: row.floor,
    geo: row.location,
    geoSource: row.geoSource as Poi['geoSource'],
    icon: ref(assetsById, row.iconAssetId),
    iconKey: (row.iconKey as Poi['iconKey']) ?? null,
    code: row.code,
    aliases: row.aliases,
    searchTerms: poiSearchTerms({ name: row.name as Record<string, string>, code: row.code }),
    displayLevel: row.displayLevel as Poi['displayLevel'],
    status: row.status as Poi['status'],
    labelVisible: row.labelVisible,
    tags: row.tags ?? [],
    typeUnconfirmed: row.typeUnconfirmed ?? false,
    closedReason: (row.closedReason as I18nText | null) ?? null,
    openHours: (row.openHours as Poi['openHours']) ?? null,
    blocks: (row.blocks as Poi['blocks']) ?? null,
    ...audit(row),
  }
}

function toPoiType(row: PoiTypeRow, assetsById: Map<string, AssetRef>, poiCount: number): PoiType {
  return {
    id: row.id,
    tenantId: row.tenantId,
    projectId: row.projectId,
    name: row.name as I18nText,
    icon: ref(assetsById, row.iconAssetId),
    iconKey: (row.iconKey as PoiType['iconKey']) ?? null,
    sort: row.sort,
    poiCount,
    ...audit(row),
  }
}

function toRoute(row: RouteRow): Route {
  return {
    id: row.id,
    tenantId: row.tenantId,
    projectId: row.projectId,
    spaceId: row.spaceId,
    kind: row.kind as Route['kind'],
    name: (row.name as I18nText | null) ?? null,
    points: row.points,
    lengthPx: row.lengthPx,
    ...audit(row),
  }
}

/**
 * PostgreSQL 实现。查询都在 withTenant 事务里（RLS 生效），仍显式带 tenant_id 命中索引；
 * 资源引用通过 content 模块的 AssetRepository.describe 取，不直接查 assets 表。
 */
export class PgSpaceRepository implements SpaceRepository {
  readonly #db: Database
  readonly #assets: AssetRepository

  constructor(db: Database, assetRepository: AssetRepository) {
    this.#db = db
    this.#assets = assetRepository
  }

  async #spacesWhere(tenantId: string, where: SQL) {
    const { rows, poiCounts, routeCounts, versions } = await withTenant(
      this.#db,
      tenantId,
      async (tx) => {
        const rows = await tx
          .select()
          .from(spaces)
          .where(and(eq(spaces.tenantId, tenantId), isNull(spaces.deletedAt), where))
          .orderBy(asc(spaces.sort), asc(spaces.id))
        const ids = rows.map((r) => r.id)
        if (!ids.length) return { rows, poiCounts: [], routeCounts: [], versions: [] }
        const poiCounts = await tx
          .select({ spaceId: pois.spaceId, n: count() })
          .from(pois)
          .where(
            and(eq(pois.tenantId, tenantId), inArray(pois.spaceId, ids), isNull(pois.deletedAt)),
          )
          .groupBy(pois.spaceId)
        const routeCounts = await tx
          .select({ spaceId: routes.spaceId, n: count() })
          .from(routes)
          .where(
            and(
              eq(routes.tenantId, tenantId),
              inArray(routes.spaceId, ids),
              isNull(routes.deletedAt),
            ),
          )
          .groupBy(routes.spaceId)
        const versionIds = rows.map((r) => r.basemapVersionId).filter((id): id is string => !!id)
        const versions = versionIds.length
          ? await tx.select().from(basemapVersions).where(inArray(basemapVersions.id, versionIds))
          : []
        return { rows, poiCounts, routeCounts, versions }
      },
    )
    const assetIds = [
      ...rows.flatMap((r) => [r.basemapAssetId, r.compassAssetId]),
      ...versions.map((v) => v.archiveAssetId),
    ].filter(Boolean)
    const assetsById = await this.#assets.describe(tenantId, assetIds as string[])
    const countOf = (list: { spaceId: string; n: number }[], id: string) =>
      list.find((c) => c.spaceId === id)?.n ?? 0
    return rows.map((row) =>
      toSpace(
        row,
        assetsById,
        { pois: countOf(poiCounts, row.id), routes: countOf(routeCounts, row.id) },
        versions.find((v) => v.id === row.basemapVersionId),
      ),
    )
  }

  async listSpaces(tenantId: string, projectId: string) {
    return this.#spacesWhere(tenantId, eq(spaces.projectId, projectId))
  }

  async getSpace(tenantId: string, id: string) {
    const [space] = await this.#spacesWhere(tenantId, eq(spaces.id, id))
    return space ?? null
  }

  async listPoiTypes(tenantId: string, projectId: string) {
    const { rows, counts } = await withTenant(this.#db, tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(poiTypes)
        .where(
          and(
            eq(poiTypes.tenantId, tenantId),
            eq(poiTypes.projectId, projectId),
            isNull(poiTypes.deletedAt),
          ),
        )
        .orderBy(asc(poiTypes.sort), asc(poiTypes.id))
      const counts = await tx.execute<{ type_id: string; n: string }>(sql`
        select type_id, count(distinct poi_id)::text as n from (
          select l.type_id, l.poi_id from poi_type_links l
            join pois p on p.id = l.poi_id and p.deleted_at is null
           where l.tenant_id = ${tenantId} and l.project_id = ${projectId}
          union
          select p.type_id, p.id from pois p
           where p.tenant_id = ${tenantId} and p.project_id = ${projectId}
             and p.deleted_at is null and p.type_id is not null
        ) x group by type_id`)
      return { rows, counts: counts.rows.map((r) => ({ typeId: r.type_id, n: Number(r.n) })) }
    })
    const assetsById = await this.#assets.describe(
      tenantId,
      rows.map((r) => r.iconAssetId).filter((id): id is string => id !== null),
    )
    return rows.map((row) =>
      toPoiType(row, assetsById, counts.find((c) => c.typeId === row.id)?.n ?? 0),
    )
  }

  async listPois(query: ListPoisQuery) {
    const cursor = parseIdCursor(query.cursor)
    if (!cursor.ok) return cursor
    const conditions: SQL[] = [
      eq(pois.tenantId, query.tenantId),
      eq(pois.projectId, query.projectId),
      isNull(pois.deletedAt),
    ]
    if (query.spaceId) conditions.push(eq(pois.spaceId, query.spaceId))
    if (query.typeId) conditions.push(eq(pois.typeId, query.typeId))
    if (cursor.value) conditions.push(gt(pois.id, cursor.value))
    const { rows, links } = await withTenant(this.#db, query.tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(pois)
        .where(and(...conditions))
        .orderBy(asc(pois.id))
        .limit(query.limit + 1)
      const links = rows.length
        ? await tx
            .select({ poiId: poiTypeLinks.poiId, typeId: poiTypeLinks.typeId })
            .from(poiTypeLinks)
            .innerJoin(
              poiTypes,
              and(eq(poiTypes.id, poiTypeLinks.typeId), isNull(poiTypes.deletedAt)),
            )
            .where(
              inArray(
                poiTypeLinks.poiId,
                rows.map((r) => r.id),
              ),
            )
            .orderBy(asc(poiTypeLinks.sort), asc(poiTypeLinks.createdAt))
        : []
      return { rows, links }
    })
    const typeIdsOf = (poiId: string) => links.filter((l) => l.poiId === poiId).map((l) => l.typeId)
    const assetsById = await this.#assets.describe(
      query.tenantId,
      rows.map((r) => r.iconAssetId).filter((id): id is string => id !== null),
    )
    return ok(
      buildCursorPage(
        rows.map((row) => toPoi(row, assetsById, typeIdsOf(row.id))),
        query.limit,
        (last) => ({ id: last.id }),
      ),
    )
  }

  async listRoutes(query: ListRoutesQuery) {
    const cursor = parseIdCursor(query.cursor)
    if (!cursor.ok) return cursor
    const conditions: SQL[] = [
      eq(routes.tenantId, query.tenantId),
      eq(routes.spaceId, query.spaceId),
      isNull(routes.deletedAt),
    ]
    if (cursor.value) conditions.push(gt(routes.id, cursor.value))
    const rows = await withTenant(this.#db, query.tenantId, (tx) =>
      tx
        .select()
        .from(routes)
        .where(and(...conditions))
        .orderBy(asc(routes.id))
        .limit(query.limit + 1),
    )
    return ok(buildCursorPage(rows.map(toRoute), query.limit, (last) => ({ id: last.id })))
  }

  async countsForProject(tenantId: string, projectId: string) {
    return withTenant(this.#db, tenantId, async (tx) => {
      const n = async (table: typeof spaces | typeof pois | typeof routes) => {
        const [row] = await tx
          .select({ n: count() })
          .from(table)
          .where(
            and(
              eq(table.tenantId, tenantId),
              eq(table.projectId, projectId),
              isNull(table.deletedAt),
            ),
          )
        return row?.n ?? 0
      }
      return { spaces: await n(spaces), pois: await n(pois), routes: await n(routes) }
    })
  }
}

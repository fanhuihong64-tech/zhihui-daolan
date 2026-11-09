import type { EventType, I18nText, Poi } from '@zhijing/contract'
import {
  findPoiConflicts,
  georefPixelToGeo,
  nearThresholdPx,
  type PoiConflicts,
} from '@zhijing/core'
import {
  and,
  appendToOutbox,
  type Database,
  eq,
  inArray,
  isNotNull,
  isNull,
  type PoiRow,
  pois,
  sql,
  type Transaction,
  withTenant,
} from '@zhijing/db'
import { poiCodeBase, uniquePoiCode } from '@zhijing/pack'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import { buildEvent } from '../../events.js'
import type { AssetRepository } from '../content/repository.js'
import type { SpaceActor, SpaceEditor } from './editor.pg.js'
import { toPoi } from './repository.pg.js'

type PoiPatch = {
  typeId?: string | null | undefined
  iconKey?: Poi['iconKey'] | undefined
  code?: string | null | undefined
  aliases?: string[] | undefined
  displayLevel?: Poi['displayLevel'] | undefined
  status?: Poi['status'] | undefined
  labelVisible?: boolean | undefined
  intro?: I18nText | null | undefined
}

const isUniqueViolation = (error: unknown) =>
  (error as { code?: string; cause?: { code?: string } }).code === '23505' ||
  (error as { cause?: { code?: string } }).cause?.code === '23505'

/**
 * 点位编辑（M2 I2）：单个与批量增删改、撤销删除、重复与过近检测。
 * 坐标以底图像素为准；空间已配准时同步推算经纬度（实测点位移动后改为推算，因为像素已变）。
 */
export class PoiEditor {
  readonly #db: Database
  readonly #assets: AssetRepository
  readonly #spaces: SpaceEditor

  constructor(deps: { db: Database; assets: AssetRepository; spaces: SpaceEditor }) {
    this.#db = deps.db
    this.#assets = deps.assets
    this.#spaces = deps.spaces
  }

  async #toPois(tenantId: string, rows: PoiRow[]) {
    const assetsById = await this.#assets.describe(
      tenantId,
      rows.map((r) => r.iconAssetId).filter((id): id is string => id !== null),
    )
    return rows.map((r) => toPoi(r, assetsById))
  }

  async #row(tx: Transaction, actor: SpaceActor, id: string, deleted = false) {
    const [row] = await tx
      .select()
      .from(pois)
      .where(
        and(
          eq(pois.tenantId, actor.tenantId),
          eq(pois.id, id),
          deleted ? isNotNull(pois.deletedAt) : isNull(pois.deletedAt),
        ),
      )
    if (!row) throw contractError('POI_NOT_FOUND', { poiId: id })
    return row
  }

  async get(actor: SpaceActor, id: string): Promise<Poi> {
    const row = await withTenant(this.#db, actor.tenantId, (tx) => this.#row(tx, actor, id))
    // 数据范围：范围外按点位不存在处理（不能借空间错误反推点位存在）
    // 只把范围错误改译，其他错误（库连接等）照常抛出，不被吞成 404
    try {
      await this.#spaces.space(actor, row.spaceId)
    } catch (error) {
      if ((error as { code?: string }).code === 'SPACE_NOT_FOUND')
        throw contractError('POI_NOT_FOUND', { poiId: id })
      throw error
    }
    const [poi] = await this.#toPois(actor.tenantId, [row])
    return poi as Poi
  }

  #event(
    actor: SpaceActor,
    change: 'created' | 'updated' | 'deleted' | 'restored',
    rows: PoiRow[],
  ) {
    const first = rows[0] as PoiRow
    return buildEvent('space.poi.changed' as EventType & 'space.poi.changed', {
      tenantId: actor.tenantId,
      traceId: actor.traceId,
      payload: {
        poiIds: rows.map((r) => r.id),
        spaceId: first.spaceId,
        projectId: first.projectId,
        change,
        actorUserId: actor.userId,
      },
    })
  }

  async #audit(
    tx: Transaction,
    actor: SpaceActor,
    action: 'poi.created' | 'poi.updated' | 'poi.deleted' | 'poi.restored',
    row: PoiRow,
    extra: { before?: Record<string, unknown>; after?: Record<string, unknown> } = {},
  ) {
    await appendAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action,
      targetType: 'poi',
      targetId: row.id,
      targetLabel: (row.name as I18nText).zh,
      ...extra,
      ...(actor.ip ? { ip: actor.ip } : {}),
      userAgent: actor.userAgent,
      ...(actor.traceId ? { traceId: actor.traceId } : {}),
    })
  }

  /** 像素 → 位置列：已配准时推算经纬度 */
  #geo(space: Awaited<ReturnType<SpaceEditor['space']>>, x: number, y: number) {
    const t = space.georef?.transform
    return t
      ? { location: georefPixelToGeo(t, x, y), geoSource: 'georef' }
      : { location: null, geoSource: null }
  }

  async create(
    actor: SpaceActor,
    input: { spaceId: string; name: I18nText; pixel: { x: number; y: number } } & PoiPatch,
  ): Promise<Poi> {
    const space = await this.#spaces.space(actor, input.spaceId)
    // 不传编号：按名称拼音首字母生成；并发撞号时换下一个序号重试
    const auto = input.code === undefined
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.#insert(actor, space, input, auto)
      } catch (error) {
        if (!isUniqueViolation(error)) throw error
        if (!auto || attempt >= 3) throw contractError('POI_CODE_TAKEN', { code: input.code ?? '' })
      }
    }
  }

  async #takenCodes(tx: Transaction, spaceId: string) {
    const rows = await tx
      .select({ code: pois.code })
      .from(pois)
      .where(and(eq(pois.spaceId, spaceId), isNull(pois.deletedAt), isNotNull(pois.code)))
    return rows.map((r) => r.code as string)
  }

  async #insert(
    actor: SpaceActor,
    space: Awaited<ReturnType<SpaceEditor['space']>>,
    input: { spaceId: string; name: I18nText; pixel: { x: number; y: number } } & PoiPatch,
    auto: boolean,
  ): Promise<Poi> {
    {
      const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
        const code = auto
          ? uniquePoiCode(poiCodeBase(input.name.zh), await this.#takenCodes(tx, space.id))
          : (input.code ?? null)
        const [inserted] = await tx
          .insert(pois)
          .values({
            tenantId: actor.tenantId,
            projectId: space.projectId,
            spaceId: space.id,
            name: input.name,
            intro: input.intro ?? null,
            x: input.pixel.x,
            y: input.pixel.y,
            floor: space.floor,
            typeId: input.typeId ?? null,
            iconKey: input.iconKey ?? null,
            code,
            aliases: input.aliases ?? [],
            displayLevel: input.displayLevel ?? 'far',
            status: input.status ?? 'active',
            labelVisible: input.labelVisible ?? true,
            ...this.#geo(space, input.pixel.x, input.pixel.y),
          })
          .returning()
        const row = inserted as PoiRow
        await this.#audit(tx, actor, 'poi.created', row, {
          after: { spaceId: space.id, x: row.x, y: row.y, iconKey: row.iconKey },
        })
        await appendToOutbox(tx, [this.#event(actor, 'created', [row])])
        return row
      })
      return (await this.#toPois(actor.tenantId, [row]))[0] as Poi
    }
  }

  /** 按名称重新生成编号（人确认后的批量操作）；dryRun 只算不写 */
  async regenerateCodes(
    actor: SpaceActor,
    input: {
      spaceId: string
      ids?: string[] | undefined
      onlyEmpty?: boolean | undefined
      dryRun?: boolean | undefined
    },
  ) {
    const space = await this.#spaces.space(actor, input.spaceId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(pois)
        .where(and(eq(pois.spaceId, space.id), isNull(pois.deletedAt)))
        .orderBy(pois.createdAt, pois.id)
      const wanted = new Set(input.ids ?? rows.map((r) => r.id))
      const missing = input.ids?.find((id) => !rows.some((r) => r.id === id))
      if (missing) throw contractError('POI_NOT_FOUND', { poiId: missing })
      const targets = rows.filter((r) => wanted.has(r.id) && (!input.onlyEmpty || r.code === null))
      const targetIds = new Set(targets.map((r) => r.id))
      // 不改的点位编号保持占用；要改的按创建顺序依次分配
      const taken = rows.filter((r) => !targetIds.has(r.id) && r.code).map((r) => r.code as string)
      const items = targets.map((r) => {
        const after = uniquePoiCode(poiCodeBase((r.name as I18nText).zh), taken)
        taken.push(after)
        return { id: r.id, name: (r.name as I18nText).zh, before: r.code, after, row: r }
      })
      const changed = items.filter((i) => i.before !== i.after)
      if (!input.dryRun && changed.length) {
        // 先清空再写入，避免两两互换时撞唯一索引
        await tx
          .update(pois)
          .set({ code: null })
          .where(
            inArray(
              pois.id,
              changed.map((i) => i.id),
            ),
          )
        const updated: PoiRow[] = []
        for (const i of changed) {
          const [next] = await tx
            .update(pois)
            .set({ code: i.after, version: sql`${pois.version} + 1` })
            .where(eq(pois.id, i.id))
            .returning()
          await this.#audit(tx, actor, 'poi.updated', next as PoiRow, {
            before: { code: i.before },
            after: { code: i.after, batch: true },
          })
          updated.push(next as PoiRow)
        }
        await appendToOutbox(tx, [this.#event(actor, 'updated', updated)])
      }
      return {
        items: changed.map(({ row: _row, ...i }) => i),
        applied: !input.dryRun && changed.length > 0,
      }
    })
  }

  async update(
    actor: SpaceActor,
    input: {
      id: string
      expectedVersion: number
      name?: I18nText | undefined
      pixel?: { x: number; y: number } | undefined
    } & PoiPatch,
  ): Promise<Poi> {
    const current = await this.get(actor, input.id)
    const space = await this.#spaces.space(actor, current.spaceId)
    const patch: Partial<typeof pois.$inferInsert> = {}
    if (input.name) patch.name = input.name
    if (input.intro !== undefined) patch.intro = input.intro
    if (input.typeId !== undefined) patch.typeId = input.typeId
    if (input.iconKey !== undefined) patch.iconKey = input.iconKey
    if (input.code !== undefined) patch.code = input.code
    if (input.aliases) patch.aliases = input.aliases
    if (input.displayLevel) patch.displayLevel = input.displayLevel
    if (input.status) patch.status = input.status
    if (input.labelVisible !== undefined) patch.labelVisible = input.labelVisible
    if (input.pixel)
      Object.assign(
        patch,
        { x: input.pixel.x, y: input.pixel.y },
        this.#geo(space, input.pixel.x, input.pixel.y),
      )
    try {
      const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
        const [updated] = await tx
          .update(pois)
          .set({ ...patch, version: sql`${pois.version} + 1` })
          .where(
            and(
              eq(pois.id, input.id),
              eq(pois.version, input.expectedVersion),
              isNull(pois.deletedAt),
            ),
          )
          .returning()
        if (!updated) {
          const row = await this.#row(tx, actor, input.id)
          throw contractError('VERSION_CONFLICT', {
            currentVersion: row.version,
            updatedAt: row.updatedAt.toISOString(),
            updatedBy: null,
          })
        }
        await this.#audit(tx, actor, 'poi.updated', updated, {
          before: { name: current.name, pixel: current.pixel, iconKey: current.iconKey },
          after: { ...patch, location: undefined },
        })
        await appendToOutbox(tx, [this.#event(actor, 'updated', [updated])])
        return updated
      })
      return (await this.#toPois(actor.tenantId, [row]))[0] as Poi
    } catch (error) {
      if (isUniqueViolation(error))
        throw contractError('POI_CODE_TAKEN', { code: input.code ?? '' })
      throw error
    }
  }

  async delete(actor: SpaceActor, input: { id: string; expectedVersion: number }) {
    await this.get(actor, input.id)
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [row] = await tx
        .update(pois)
        .set({ deletedAt: new Date(), version: sql`${pois.version} + 1` })
        .where(
          and(
            eq(pois.id, input.id),
            eq(pois.version, input.expectedVersion),
            isNull(pois.deletedAt),
          ),
        )
        .returning()
      if (!row) {
        const current = await this.#row(tx, actor, input.id)
        throw contractError('VERSION_CONFLICT', {
          currentVersion: current.version,
          updatedAt: current.updatedAt.toISOString(),
          updatedBy: null,
        })
      }
      await this.#audit(tx, actor, 'poi.deleted', row)
      await appendToOutbox(tx, [this.#event(actor, 'deleted', [row])])
    })
    return { id: input.id }
  }

  async restore(actor: SpaceActor, id: string): Promise<Poi> {
    try {
      const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
        const deleted = await this.#row(tx, actor, id, true)
        const [row] = await tx
          .update(pois)
          .set({ deletedAt: null, version: sql`${pois.version} + 1` })
          .where(eq(pois.id, id))
          .returning()
        await this.#audit(tx, actor, 'poi.restored', row as PoiRow)
        await appendToOutbox(tx, [this.#event(actor, 'restored', [row as PoiRow])])
        return { row: row as PoiRow, spaceId: deleted.spaceId }
      })
      await this.#spaces.space(actor, row.spaceId)
      return (await this.#toPois(actor.tenantId, [row.row]))[0] as Poi
    } catch (error) {
      if (isUniqueViolation(error)) throw contractError('POI_CODE_TAKEN', { code: '' })
      throw error
    }
  }

  async #rows(tx: Transaction, actor: SpaceActor, ids: readonly string[]) {
    const rows = await tx
      .select()
      .from(pois)
      .where(
        and(eq(pois.tenantId, actor.tenantId), inArray(pois.id, [...ids]), isNull(pois.deletedAt)),
      )
    const missing = ids.find((id) => !rows.some((r) => r.id === id))
    if (missing) throw contractError('POI_NOT_FOUND', { poiId: missing })
    return rows
  }

  async batchUpdate(
    actor: SpaceActor,
    items: {
      id: string
      pixel?: { x: number; y: number } | undefined
      typeId?: string | null | undefined
      iconKey?: Poi['iconKey'] | undefined
      displayLevel?: Poi['displayLevel'] | undefined
      status?: Poi['status'] | undefined
    }[],
  ): Promise<Poi[]> {
    const spaceCache = new Map<string, Awaited<ReturnType<SpaceEditor['space']>>>()
    const spaceOf = async (id: string) => {
      let s = spaceCache.get(id)
      if (!s) {
        s = await this.#spaces.space(actor, id)
        spaceCache.set(id, s)
      }
      return s
    }
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      this.#rows(
        tx,
        actor,
        items.map((i) => i.id),
      ),
    )
    for (const r of rows) await spaceOf(r.spaceId) // 数据范围
    const updated = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const out: PoiRow[] = []
      for (const item of items) {
        const row = rows.find((r) => r.id === item.id) as PoiRow
        const patch: Partial<typeof pois.$inferInsert> = {}
        if (item.typeId !== undefined) patch.typeId = item.typeId
        if (item.iconKey !== undefined) patch.iconKey = item.iconKey
        if (item.displayLevel) patch.displayLevel = item.displayLevel
        if (item.status) patch.status = item.status
        if (item.pixel)
          Object.assign(
            patch,
            { x: item.pixel.x, y: item.pixel.y },
            this.#geo(await spaceOf(row.spaceId), item.pixel.x, item.pixel.y),
          )
        const [next] = await tx
          .update(pois)
          .set({ ...patch, version: sql`${pois.version} + 1` })
          .where(eq(pois.id, item.id))
          .returning()
        await this.#audit(tx, actor, 'poi.updated', next as PoiRow, {
          after: { batch: true, ...patch, location: undefined },
        })
        out.push(next as PoiRow)
      }
      const bySpace = Map.groupBy(out, (r) => r.spaceId)
      await appendToOutbox(
        tx,
        [...bySpace.values()].map((group) => this.#event(actor, 'updated', group)),
      )
      return out
    })
    return this.#toPois(actor.tenantId, updated)
  }

  async batchDelete(actor: SpaceActor, ids: string[]) {
    const rows = await withTenant(this.#db, actor.tenantId, (tx) => this.#rows(tx, actor, ids))
    for (const spaceId of new Set(rows.map((r) => r.spaceId)))
      await this.#spaces.space(actor, spaceId)
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const deleted = await tx
        .update(pois)
        .set({ deletedAt: new Date(), version: sql`${pois.version} + 1` })
        .where(and(inArray(pois.id, ids), isNull(pois.deletedAt)))
        .returning()
      for (const row of deleted)
        await this.#audit(tx, actor, 'poi.deleted', row, { after: { batch: true } })
      const bySpace = Map.groupBy(deleted, (r) => r.spaceId)
      await appendToOutbox(
        tx,
        [...bySpace.values()].map((group) => this.#event(actor, 'deleted', group)),
      )
    })
    return { ids }
  }

  async check(
    actor: SpaceActor,
    input: {
      spaceId: string
      name: string
      pixel: { x: number; y: number }
      aliases?: string[] | undefined
      displayLevel?: Poi['displayLevel'] | undefined
      excludeId?: string | undefined
    },
  ): Promise<PoiConflicts & { nearPx: number }> {
    const space = await this.#spaces.space(actor, input.spaceId)
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select({
          id: pois.id,
          name: pois.name,
          aliases: pois.aliases,
          x: pois.x,
          y: pois.y,
          displayLevel: pois.displayLevel,
        })
        .from(pois)
        .where(and(eq(pois.spaceId, space.id), isNull(pois.deletedAt))),
    )
    const nearPx = nearThresholdPx(space.basemap?.width ?? 0, space.basemap?.height ?? 0)
    const result = findPoiConflicts(
      {
        ...(input.excludeId ? { id: input.excludeId } : {}),
        name: input.name,
        aliases: input.aliases ?? [],
        x: input.pixel.x,
        y: input.pixel.y,
        displayLevel: input.displayLevel ?? 'far',
      },
      rows.map((r) => ({
        id: r.id,
        name: (r.name as I18nText).zh,
        aliases: r.aliases,
        x: r.x,
        y: r.y,
        displayLevel: r.displayLevel as Poi['displayLevel'],
      })),
      { nearPx },
    )
    return { ...result, nearPx }
  }
}

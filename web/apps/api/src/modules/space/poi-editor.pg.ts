import type { EventType, I18nText, Poi, PoiType, PoiTypeName } from '@zhijing/contract'
import {
  findPoiConflicts,
  georefPixelToGeo,
  guessPoiTypeByName,
  inferIconKey,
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
  type PoiTypeRow,
  poiAliases,
  pois,
  poiTexts,
  poiTypeLinks,
  poiTypes,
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
import {
  operationSnapshotChanged,
  poiOperationSnapshot,
  recordSpaceOperation,
} from './operations.pg.js'
import { aliasesAfterRename, aliasesForNewPoi } from './poi-aliases.js'
import { toPoi } from './repository.pg.js'

/** 编号是不是按这个名称自动生成的：名称首字母（可带同名去重的数字尾巴） */
export function isAutoPoiCode(code: string, name: string): boolean {
  const base = poiCodeBase(name)
  if (!code.toUpperCase().startsWith(base.toUpperCase())) return false
  return /^\d*$/.test(code.slice(base.length))
}

type PoiPatch = {
  typeId?: string | null | undefined
  /** 分类多选：传了就整组替换链接；typeId 同步成第一个 */
  typeIds?: string[] | undefined
  iconKey?: Poi['iconKey'] | undefined
  code?: string | null | undefined
  aliases?: string[] | undefined
  displayLevel?: Poi['displayLevel'] | undefined
  status?: Poi['status'] | undefined
  labelVisible?: boolean | undefined
  intro?: I18nText | null | undefined
  tags?: string[] | undefined
  typeUnconfirmed?: boolean | undefined
  closedReason?: I18nText | null | undefined
  openHours?: Poi['openHours'] | undefined
  blocks?: Poi['blocks'] | undefined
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
    // 多分类：一次查齐这些点位的链接；没有链接的按单一 typeId 回退（导入、复制、旧数据）
    const links = rows.length
      ? await withTenant(this.#db, tenantId, (tx) =>
          tx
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
            .orderBy(poiTypeLinks.sort, poiTypeLinks.createdAt),
        )
      : []
    return rows.map((r) =>
      toPoi(
        r,
        assetsById,
        links.filter((l) => l.poiId === r.id).map((l) => l.typeId),
      ),
    )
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

  /** 按名称猜类型：项目类型清单喂给共用规则（core guessPoiTypeByName） */
  async #guessType(tx: Transaction, projectId: string, nameZh: string) {
    const rows = await tx
      .select({ id: poiTypes.id, name: poiTypes.name, iconKey: poiTypes.iconKey })
      .from(poiTypes)
      .where(and(eq(poiTypes.projectId, projectId), isNull(poiTypes.deletedAt)))
    return guessPoiTypeByName(
      nameZh,
      rows.map((r) => ({
        id: r.id,
        name: (r.name as I18nText).zh,
        iconKey: r.iconKey,
      })),
    )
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
        // 类型不给时按名称猜（点位简化：管理员只填名字/位置/介绍）；
        // 猜的结果标待确认，人工选了类型就是已确认。
        // 多分类：typeIds 优先；只给 typeId 的旧写法照旧。都不给时按名称猜一个（标待确认）
        let typeIds = input.typeIds?.length
          ? [...input.typeIds]
          : input.typeId
            ? [input.typeId]
            : []
        let typeUnconfirmed = false
        if (input.typeIds === undefined && input.typeId === undefined) {
          const guess = await this.#guessType(tx, space.projectId, input.name.zh)
          if (guess) {
            typeIds = [guess.typeId]
            typeUnconfirmed = !guess.certain
          }
        }
        const typeId = typeIds[0] ?? null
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
            typeId,
            typeUnconfirmed,
            iconKey: input.iconKey ?? null,
            code,
            aliases: aliasesForNewPoi(input.aliases ?? [], input.name.zh),
            tags: input.tags ?? [],
            displayLevel: input.displayLevel ?? 'far',
            status: input.status ?? 'active',
            labelVisible: input.labelVisible ?? true,
            closedReason: input.closedReason ?? null,
            openHours: input.openHours ?? null,
            blocks: input.blocks ?? null,
            ...this.#geo(space, input.pixel.x, input.pixel.y),
          })
          .returning()
        const row = inserted as PoiRow
        await this.#writeTypeLinks(tx, actor, row, typeIds)
        await this.#audit(tx, actor, 'poi.created', row, {
          after: { spaceId: space.id, x: row.x, y: row.y, iconKey: row.iconKey },
        })
        await recordSpaceOperation(tx, {
          tenantId: actor.tenantId,
          projectId: space.projectId,
          spaceId: space.id,
          kind: 'poi_create',
          targetType: 'poi',
          actorUserId: actor.userId,
          before: [],
          after: [poiOperationSnapshot(row)],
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
    if (input.typeIds !== undefined) patch.typeId = input.typeIds[0] ?? null
    if (input.iconKey !== undefined) patch.iconKey = input.iconKey
    if (input.code !== undefined) patch.code = input.code
    if (input.aliases) patch.aliases = input.aliases
    // 改名：旧名称自动生成的别名换成新名称的（用户手加的、删掉的不动）。
    // 名称没变时不重算——用户删掉的自动别名不会被加回来。
    if (input.name && input.name.zh.trim() !== current.name.zh.trim()) {
      const base = patch.aliases ?? current.aliases
      patch.aliases = aliasesAfterRename(base, current.name.zh, input.name.zh)
    }
    if (input.displayLevel) patch.displayLevel = input.displayLevel
    if (input.status) patch.status = input.status
    if (input.labelVisible !== undefined) patch.labelVisible = input.labelVisible
    if (input.tags) patch.tags = input.tags
    // 人工改类型即视为确认；显式传 typeUnconfirmed 时以它为准
    if (input.typeId !== undefined && input.typeUnconfirmed === undefined)
      patch.typeUnconfirmed = false
    if (input.typeUnconfirmed !== undefined) patch.typeUnconfirmed = input.typeUnconfirmed
    if (input.closedReason !== undefined) patch.closedReason = input.closedReason
    if (input.openHours !== undefined) patch.openHours = input.openHours
    if (input.blocks !== undefined) patch.blocks = input.blocks
    if (input.pixel)
      Object.assign(
        patch,
        { x: input.pixel.x, y: input.pixel.y },
        this.#geo(space, input.pixel.x, input.pixel.y),
      )
    try {
      const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
        const [beforeRow] = await tx.select().from(pois).where(eq(pois.id, input.id))
        // 改名且编号是按旧名称自动生成的（没人手改过）：编号跟着新名称重新生成，同空间内仍唯一
        if (
          input.code === undefined &&
          input.name &&
          input.name.zh.trim() !== current.name.zh.trim() &&
          current.code &&
          isAutoPoiCode(current.code, current.name.zh)
        ) {
          const taken = (await this.#takenCodes(tx, space.id)).filter((c) => c !== current.code)
          patch.code = uniquePoiCode(poiCodeBase(input.name.zh), taken)
        }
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
        if (input.typeIds !== undefined)
          await this.#writeTypeLinks(tx, actor, updated as PoiRow, input.typeIds)
        else if (input.typeId !== undefined && input.typeId !== current.typeId) {
          // 旧写法只改 typeId（导入、类型合并）：它就是新的第一个分类，原第一个分类换掉，其余分类保留
          const others = (
            await tx
              .select({ typeId: poiTypeLinks.typeId })
              .from(poiTypeLinks)
              .where(eq(poiTypeLinks.poiId, current.id))
              .orderBy(poiTypeLinks.sort, poiTypeLinks.createdAt)
          )
            .map((l) => l.typeId)
            .filter((id) => id !== current.typeId && id !== input.typeId)
          await this.#writeTypeLinks(tx, actor, updated as PoiRow, [
            ...(input.typeId ? [input.typeId] : []),
            ...others,
          ])
        }
        await this.#audit(tx, actor, 'poi.updated', updated, {
          before: { name: current.name, pixel: current.pixel, iconKey: current.iconKey },
          after: { ...patch, location: undefined },
        })
        if (beforeRow) {
          const before = poiOperationSnapshot(beforeRow)
          const after = poiOperationSnapshot(updated)
          if (operationSnapshotChanged(before, after))
            await recordSpaceOperation(tx, {
              tenantId: actor.tenantId,
              projectId: space.projectId,
              spaceId: space.id,
              kind: input.pixel ? 'poi_move' : 'poi_update',
              targetType: 'poi',
              actorUserId: actor.userId,
              before: [before],
              after: [after],
            })
        }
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
      // C08：点位与文本/别名同事务软删，deleted_at 用同一时间戳——restore 靠它辨认
      // 「随点位一起删的」子行，只恢复那一批，此前被单独删的子行不误恢复
      const now = new Date()
      const [row] = await tx
        .update(pois)
        .set({ deletedAt: now, version: sql`${pois.version} + 1` })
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
      await tx
        .update(poiTexts)
        .set({ deletedAt: now })
        .where(and(eq(poiTexts.poiId, input.id), isNull(poiTexts.deletedAt)))
      await tx
        .update(poiAliases)
        .set({ deletedAt: now })
        .where(and(eq(poiAliases.poiId, input.id), isNull(poiAliases.deletedAt)))
      await this.#audit(tx, actor, 'poi.deleted', row)
      const [deletedRow] = await tx.select().from(pois).where(eq(pois.id, input.id))
      if (deletedRow)
        await recordSpaceOperation(tx, {
          tenantId: actor.tenantId,
          projectId: deletedRow.projectId,
          spaceId: deletedRow.spaceId,
          kind: 'poi_delete',
          targetType: 'poi',
          actorUserId: actor.userId,
          before: [
            poiOperationSnapshot({
              ...deletedRow,
              deletedAt: null,
              version: deletedRow.version - 1,
            }),
          ],
          after: [poiOperationSnapshot(deletedRow)],
        })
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
        // C08：只恢复 deleted_at 与点位删除时间戳完全一致的子行（删除时同事务同戳级联的）；
        // 历史孤儿（旧删除留下的活子行）本就没有被删，不在此列
        const cascadeAt = deleted.deletedAt
        if (cascadeAt) {
          await tx
            .update(poiTexts)
            .set({ deletedAt: null })
            .where(and(eq(poiTexts.poiId, id), eq(poiTexts.deletedAt, cascadeAt)))
          await tx
            .update(poiAliases)
            .set({ deletedAt: null })
            .where(and(eq(poiAliases.poiId, id), eq(poiAliases.deletedAt, cascadeAt)))
        }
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
        if (item.typeId !== undefined) {
          patch.typeId = item.typeId
          patch.typeUnconfirmed = false
        }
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
      if (out.length) {
        const first = out[0] as PoiRow
        const moved = items.some((item) => item.pixel)
        const changed = out
          .map((row) => {
            const beforeRow = rows.find((r) => r.id === row.id)
            return beforeRow
              ? { before: poiOperationSnapshot(beforeRow), after: poiOperationSnapshot(row) }
              : null
          })
          .filter((pair): pair is NonNullable<typeof pair> => pair !== null)
          .filter((pair) => operationSnapshotChanged(pair.before, pair.after))
        if (changed.length)
          await recordSpaceOperation(tx, {
            tenantId: actor.tenantId,
            projectId: first.projectId,
            spaceId: first.spaceId,
            kind: moved ? 'poi_batch_move' : 'poi_update',
            targetType: 'poi',
            actorUserId: actor.userId,
            before: changed.map((pair) => pair.before),
            after: changed.map((pair) => pair.after),
          })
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
      // C08：同 delete，整批共用一个时间戳级联软删文本/别名
      const now = new Date()
      const deleted = await tx
        .update(pois)
        .set({ deletedAt: now, version: sql`${pois.version} + 1` })
        .where(and(inArray(pois.id, ids), isNull(pois.deletedAt)))
        .returning()
      const deletedIds = deleted.map((r) => r.id)
      if (deletedIds.length) {
        await tx
          .update(poiTexts)
          .set({ deletedAt: now })
          .where(and(inArray(poiTexts.poiId, deletedIds), isNull(poiTexts.deletedAt)))
        await tx
          .update(poiAliases)
          .set({ deletedAt: now })
          .where(and(inArray(poiAliases.poiId, deletedIds), isNull(poiAliases.deletedAt)))
      }
      for (const row of deleted)
        await this.#audit(tx, actor, 'poi.deleted', row, { after: { batch: true } })
      if (deleted.length) {
        const first = deleted[0] as PoiRow
        await recordSpaceOperation(tx, {
          tenantId: actor.tenantId,
          projectId: first.projectId,
          spaceId: first.spaceId,
          kind: 'poi_delete',
          targetType: 'poi',
          actorUserId: actor.userId,
          before: deleted.map((r) =>
            poiOperationSnapshot({ ...r, deletedAt: null, version: r.version - 1 }),
          ),
          after: deleted.map((r) => poiOperationSnapshot(r)),
        })
      }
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

  // ───────────────────────── 点位类型管理（A4） ─────────────────────────

  async #typeRow(tx: Transaction, actor: SpaceActor, id: string): Promise<PoiTypeRow> {
    const [row] = await tx
      .select()
      .from(poiTypes)
      .where(
        and(eq(poiTypes.tenantId, actor.tenantId), eq(poiTypes.id, id), isNull(poiTypes.deletedAt)),
      )
    if (!row) throw contractError('POI_TYPE_NOT_FOUND', { typeId: id })
    return row
  }

  /** 类型所在项目的数据范围校验（R18）：范围外按类型不存在处理，不暴露存在 */
  async #assertTypeScope(actor: SpaceActor, row: PoiTypeRow) {
    try {
      await this.#spaces.project(actor, row.projectId)
    } catch (error) {
      if ((error as { code?: string }).code === 'PROJECT_NOT_FOUND')
        throw contractError('POI_TYPE_NOT_FOUND', { typeId: row.id })
      throw error
    }
  }

  /** 路由层预检：类型存在且在调用者数据范围内，否则 POI_TYPE_NOT_FOUND（404） */
  async assertTypeInScope(actor: SpaceActor, id: string) {
    const row = await withTenant(this.#db, actor.tenantId, (tx) => this.#typeRow(tx, actor, id))
    await this.#assertTypeScope(actor, row)
    return row.projectId
  }

  /** 被改动的点位按空间分组发 space.poi.changed 事件（R32：发布/缓存靠它感知改动） */
  async #emitPoiUpdated(tx: Transaction, actor: SpaceActor, rows: PoiRow[]) {
    if (!rows.length) return
    const bySpace = Map.groupBy(rows, (r) => r.spaceId)
    await appendToOutbox(
      tx,
      [...bySpace.values()].map((group) => this.#event(actor, 'updated', group)),
    )
  }

  async #auditType(
    tx: Transaction,
    actor: SpaceActor,
    action:
      | 'poi_type.created'
      | 'poi_type.updated'
      | 'poi_type.deleted'
      | 'poi_type.merged'
      | 'poi_type.reordered',
    row: PoiTypeRow,
    extra: { before?: Record<string, unknown>; after?: Record<string, unknown> } = {},
  ) {
    await appendAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action,
      targetType: 'poi_type',
      targetId: row.id,
      targetLabel: (row.name as I18nText).zh,
      ...extra,
      ...(actor.ip ? { ip: actor.ip } : {}),
      userAgent: actor.userAgent,
      ...(actor.traceId ? { traceId: actor.traceId } : {}),
    })
  }

  // 类型写的项目数据范围：路由层先过 projects.get，编辑层再自检一遍（R18，防绕过路由的调用）。
  async createType(
    actor: SpaceActor,
    input: { projectId: string; name: PoiTypeName; iconKey?: Poi['iconKey'] | null | undefined },
  ) {
    await this.#spaces.project(actor, input.projectId)
    const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const siblings = await tx
        .select({ name: poiTypes.name, sort: poiTypes.sort })
        .from(poiTypes)
        .where(and(eq(poiTypes.projectId, input.projectId), isNull(poiTypes.deletedAt)))
      const zh = input.name.zh.trim()
      if (siblings.some((s) => (s.name as PoiTypeName).zh.trim() === zh))
        throw contractError('NAME_TAKEN', { field: 'name' })
      const sort = siblings.reduce((m, s) => Math.max(m, s.sort), 0) + 10
      const [inserted] = await tx
        .insert(poiTypes)
        .values({
          tenantId: actor.tenantId,
          projectId: input.projectId,
          name: input.name,
          iconKey: input.iconKey ?? inferIconKey(input.name.zh),
          sort,
        })
        .returning()
      const typeRow = inserted as PoiTypeRow
      await this.#auditType(tx, actor, 'poi_type.created', typeRow, {
        after: { name: input.name, iconKey: typeRow.iconKey },
      })
      return typeRow
    })
    return this.#toType(actor.tenantId, row)
  }

  async updateType(
    actor: SpaceActor,
    input: {
      id: string
      expectedVersion: number
      name?: PoiTypeName | undefined
      iconKey?: Poi['iconKey'] | null | undefined
      iconAssetId?: string | null | undefined
    },
  ) {
    await this.assertTypeInScope(actor, input.id)
    const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const current = await this.#typeRow(tx, actor, input.id)
      const patch: Partial<typeof poiTypes.$inferInsert> = {}
      if (input.name) {
        // 按语种合并：入参带上的语种覆盖（null 删键），没带的语种保持原值。
        // 老客户端带全量 name 的请求结果不变；靠「省略键」删语种的老写法不再删（后台已改传 null）。
        const merged: PoiTypeName = { ...(current.name as PoiTypeName) }
        for (const [lang, value] of Object.entries(input.name)) {
          if (lang === 'zh') {
            merged.zh = value as string
            continue
          }
          if (value === null || value === undefined) delete merged[lang]
          else merged[lang] = value
        }
        const zh = typeof merged.zh === 'string' ? merged.zh.trim() : ''
        if (!zh)
          throw contractError('VALIDATION_FAILED', {
            issues: [{ path: ['name', 'zh'], message: '中文名称不能为空' }],
          })
        const dup = await tx
          .select({ id: poiTypes.id, name: poiTypes.name })
          .from(poiTypes)
          .where(and(eq(poiTypes.projectId, current.projectId), isNull(poiTypes.deletedAt)))
        if (dup.some((d) => d.id !== input.id && (d.name as PoiTypeName).zh.trim() === zh))
          throw contractError('NAME_TAKEN', { field: 'name' })
        patch.name = merged
      }
      if (input.iconKey !== undefined) patch.iconKey = input.iconKey
      if (input.iconAssetId !== undefined) patch.iconAssetId = input.iconAssetId
      const [updated] = await tx
        .update(poiTypes)
        .set({ ...patch, version: sql`${poiTypes.version} + 1` })
        .where(
          and(
            eq(poiTypes.id, input.id),
            eq(poiTypes.version, input.expectedVersion),
            isNull(poiTypes.deletedAt),
          ),
        )
        .returning()
      if (!updated) {
        const cur = await this.#typeRow(tx, actor, input.id)
        throw contractError('VERSION_CONFLICT', {
          currentVersion: cur.version,
          updatedAt: cur.updatedAt.toISOString(),
          updatedBy: null,
        })
      }
      await this.#auditType(tx, actor, 'poi_type.updated', updated, { after: { ...patch } })
      return updated
    })
    return this.#toType(actor.tenantId, row)
  }

  /** 把点位的分类链接整组换成 typeIds（去重、保持顺序）；typeId 同步成第一个 */
  async #writeTypeLinks(
    tx: Transaction,
    actor: SpaceActor,
    row: PoiRow,
    typeIds: readonly string[],
  ) {
    const ids = [...new Set(typeIds.filter(Boolean))]
    await tx
      .delete(poiTypeLinks)
      .where(and(eq(poiTypeLinks.poiId, row.id), eq(poiTypeLinks.tenantId, actor.tenantId)))
    if (!ids.length) return
    await tx.insert(poiTypeLinks).values(
      ids.map((typeId, i) => ({
        tenantId: actor.tenantId,
        projectId: row.projectId,
        poiId: row.id,
        typeId,
        sort: i,
      })),
    )
  }

  async deleteType(
    actor: SpaceActor,
    input: { id: string; expectedVersion: number; transferToId?: string | null | undefined },
  ) {
    await this.assertTypeInScope(actor, input.id)
    if (input.transferToId) await this.assertTypeInScope(actor, input.transferToId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const current = await this.#typeRow(tx, actor, input.id)
      if (input.transferToId) {
        const target = await this.#typeRow(tx, actor, input.transferToId)
        if (target.projectId !== current.projectId || target.id === current.id)
          throw contractError('POI_TYPE_NOT_FOUND', { typeId: input.transferToId })
      }
      // 命中这个分类的点位：以它为唯一分类的要处理（转移或转未分类），还属于别的分类的只去掉这一条链接
      const affected = await tx.execute<{ id: string; exclusive: boolean }>(sql`
        select p.id,
          not exists (
            select 1 from poi_type_links l2
             where l2.poi_id = p.id and l2.type_id <> ${input.id}
          ) and (p.type_id = ${input.id} or exists (
            select 1 from poi_type_links l3 where l3.poi_id = p.id and l3.type_id = ${input.id}
          )) as exclusive
        from pois p
        where p.deleted_at is null and p.project_id = ${current.projectId}
          and (p.type_id = ${input.id} or exists (
            select 1 from poi_type_links l where l.poi_id = p.id and l.type_id = ${input.id}
          ))`)
      const exclusiveIds = affected.rows.filter((r) => r.exclusive).map((r) => r.id)
      await tx
        .delete(poiTypeLinks)
        .where(and(eq(poiTypeLinks.typeId, input.id), eq(poiTypeLinks.tenantId, actor.tenantId)))
      const moved = exclusiveIds.length
        ? await tx
            .update(pois)
            .set({ typeId: input.transferToId ?? null, version: sql`${pois.version} + 1` })
            .where(inArray(pois.id, exclusiveIds))
            .returning()
        : []
      if (input.transferToId && exclusiveIds.length)
        await tx.insert(poiTypeLinks).values(
          exclusiveIds.map((poiId) => ({
            tenantId: actor.tenantId,
            projectId: current.projectId,
            poiId,
            typeId: input.transferToId as string,
            sort: 0,
          })),
        )
      // 还属于别的分类、但旧字段正好指向被删分类的点位：把 typeId 换成它剩下的第一个分类
      const detached = affected.rows.filter((r) => !r.exclusive).map((r) => r.id)
      if (detached.length)
        await tx.execute(sql`
          update pois p set type_id = (
            select l.type_id from poi_type_links l
             where l.poi_id = p.id order by l.sort, l.created_at limit 1
          ), version = p.version + 1
          where p.id = any(${detached}::uuid[]) and p.type_id = ${input.id}`)
      const [deleted] = await tx
        .update(poiTypes)
        .set({ deletedAt: new Date(), version: sql`${poiTypes.version} + 1` })
        .where(
          and(
            eq(poiTypes.id, input.id),
            eq(poiTypes.version, input.expectedVersion),
            isNull(poiTypes.deletedAt),
          ),
        )
        .returning()
      if (!deleted) {
        const cur = await this.#typeRow(tx, actor, input.id)
        throw contractError('VERSION_CONFLICT', {
          currentVersion: cur.version,
          updatedAt: cur.updatedAt.toISOString(),
          updatedBy: null,
        })
      }
      await this.#auditType(tx, actor, 'poi_type.deleted', deleted, {
        after: { movedPois: moved.length, transferToId: input.transferToId ?? null },
      })
      // 被转移的点位也要发点位事件（R32）：否则发布打包与缓存感知不到这次改动
      await this.#emitPoiUpdated(tx, actor, moved as PoiRow[])
      return {
        id: input.id,
        movedPois: moved.length,
        detachedPois: affected.rows.length - moved.length,
      }
    })
  }

  async mergeTypes(actor: SpaceActor, input: { fromId: string; toId: string }) {
    await this.assertTypeInScope(actor, input.fromId)
    await this.assertTypeInScope(actor, input.toId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const from = await this.#typeRow(tx, actor, input.fromId)
      const to = await this.#typeRow(tx, actor, input.toId)
      if (from.projectId !== to.projectId || from.id === to.id)
        throw contractError('POI_TYPE_NOT_FOUND', { typeId: input.toId })
      const moved = await tx
        .update(pois)
        .set({ typeId: to.id, version: sql`${pois.version} + 1` })
        .where(and(eq(pois.typeId, from.id), isNull(pois.deletedAt)))
        .returning()
      await tx
        .update(poiTypes)
        .set({ deletedAt: new Date(), version: sql`${poiTypes.version} + 1` })
        .where(eq(poiTypes.id, from.id))
      await this.#auditType(tx, actor, 'poi_type.merged', from, {
        after: { toId: to.id, movedPois: moved.length },
      })
      // 同删除：被合并转移的点位发点位事件（R32）
      await this.#emitPoiUpdated(tx, actor, moved as PoiRow[])
      return { id: to.id, movedPois: moved.length }
    })
  }

  async reorderTypes(actor: SpaceActor, input: { projectId: string; ids: string[] }) {
    await this.#spaces.project(actor, input.projectId)
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const rows = await tx
        .select({ id: poiTypes.id })
        .from(poiTypes)
        .where(and(eq(poiTypes.projectId, input.projectId), isNull(poiTypes.deletedAt)))
      const known = new Set(rows.map((r) => r.id))
      const missing = input.ids.find((id) => !known.has(id))
      if (missing) throw contractError('POI_TYPE_NOT_FOUND', { typeId: missing })
      const before = rows.map((r) => r.id)
      for (const [i, id] of input.ids.entries()) {
        await tx
          .update(poiTypes)
          .set({ sort: (i + 1) * 10, version: sql`${poiTypes.version} + 1` })
          .where(eq(poiTypes.id, id))
      }
      // 排序也要留审计（R32）：以项目为对象记一条，带前后顺序便于追溯
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'poi_type.reordered',
        targetType: 'project',
        targetId: input.projectId,
        before: { typeIds: before },
        after: { typeIds: [...input.ids] },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
    })
  }

  async #toType(tenantId: string, row: PoiTypeRow) {
    const [countRow] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(pois)
        .where(and(eq(pois.typeId, row.id), isNull(pois.deletedAt))),
    )
    const assetsById = await this.#assets.describe(
      tenantId,
      row.iconAssetId ? [row.iconAssetId] : [],
    )
    const icon = row.iconAssetId ? (assetsById.get(row.iconAssetId) ?? null) : null
    return {
      id: row.id,
      tenantId: row.tenantId,
      projectId: row.projectId,
      name: row.name as PoiTypeName,
      icon,
      iconKey: (row.iconKey as PoiType['iconKey']) ?? null,
      sort: row.sort,
      poiCount: countRow?.n ?? 0,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      version: row.version,
    }
  }
}

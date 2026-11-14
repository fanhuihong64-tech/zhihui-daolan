/**
 * 空间编辑操作记录与撤回（二期 2C）。
 *
 * 点位 / 设备位的移动（单个与批量）、增删与关键字段修改在同一事务里记一行；批量操作共用 batchId。
 * 撤回前按对象当前 version 判断「这次操作之后有没有被别人或自己再改过」：对不上就拒绝（OPERATION_CONFLICT），
 * 不静默覆盖。撤回本身也记一行（kind = 'undo'，undoOf 指向被撤回的那条），为以后「重做」留位置。
 *
 * 记录只由编辑入口（PoiEditor / FleetService）写入；本文件只负责读、判断与撤回。
 */
import type { SpaceOperation, SpaceOperationSnapshot } from '@zhijing/contract'
import { georefPixelToGeo, uuidv7 } from '@zhijing/core'
import {
  and,
  appendToOutbox,
  type Database,
  desc,
  deviceSlots,
  eq,
  inArray,
  isNotNull,
  isNull,
  poiAliases,
  pois,
  poiTexts,
  spaceEditOperations,
  spaces,
  sql,
  type Transaction,
  withTenant,
} from '@zhijing/db'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import { buildEvent } from '../../events.js'
import type { SpaceActor, SpaceEditor } from './editor.pg.js'

export type SpaceOperationKind =
  | 'poi_move'
  | 'poi_batch_move'
  | 'poi_update'
  | 'poi_create'
  | 'poi_delete'
  | 'slot_move'
  | 'slot_update'
  | 'undo'

/** 点位行 → 快照（只留能还原与判冲突的字段） */
export function poiOperationSnapshot(row: {
  id: string
  version: number
  x: number
  y: number
  floor: number
  spaceId: string
  name: unknown
  status: string
  typeId: string | null
  iconKey: string | null
  displayLevel: string
  deletedAt: Date | null
}): SpaceOperationSnapshot {
  return {
    id: row.id,
    version: row.version,
    x: row.x,
    y: row.y,
    floor: row.floor,
    spaceId: row.spaceId,
    name: row.name as SpaceOperationSnapshot['name'],
    status: row.status,
    typeId: row.typeId,
    iconKey: row.iconKey,
    displayLevel: row.displayLevel,
    deletedAt: row.deletedAt?.toISOString() ?? null,
  }
}

/** 设备位行 → 快照 */
export function slotOperationSnapshot(row: {
  id: string
  version: number
  x: number | null
  y: number | null
  floor: number
  heading: number | null
  spaceId: string | null
  name: string
  status: string
  deletedAt: Date | null
}): SpaceOperationSnapshot {
  return {
    id: row.id,
    version: row.version,
    x: row.x,
    y: row.y,
    floor: row.floor,
    heading: row.heading,
    spaceId: row.spaceId,
    name: row.name,
    status: row.status,
    deletedAt: row.deletedAt?.toISOString() ?? null,
  }
}

/**
 * 记录一次空间编辑（由编辑入口在业务事务里调用）。批量操作传同一批 before / after。
 * 空改动（before 与 after 完全一样）不记，避免把「点开又关掉」这类空操作塞进撤回栈。
 */
export async function recordSpaceOperation(
  tx: Transaction,
  input: {
    tenantId: string
    projectId: string
    spaceId: string
    kind: SpaceOperationKind
    targetType: 'poi' | 'slot'
    actorUserId: string | null
    before: SpaceOperationSnapshot[]
    after: SpaceOperationSnapshot[]
    batchId?: string
  },
): Promise<void> {
  if (!input.after.length) return
  await tx.insert(spaceEditOperations).values({
    tenantId: input.tenantId,
    projectId: input.projectId,
    spaceId: input.spaceId,
    batchId: input.batchId ?? uuidv7(),
    kind: input.kind,
    targetType: input.targetType,
    targetIds: input.after.map((s) => s.id),
    before: input.before,
    after: input.after,
    actorUserId: input.actorUserId,
  })
}

/** 快照里这些字段真的变了才记一条操作（只改图片说明、排序之类不进撤回栈） */
export function operationSnapshotChanged(
  before: SpaceOperationSnapshot,
  after: SpaceOperationSnapshot,
): boolean {
  const keys: (keyof SpaceOperationSnapshot)[] = [
    'x',
    'y',
    'floor',
    'heading',
    'spaceId',
    'status',
    'typeId',
    'iconKey',
    'displayLevel',
  ]
  if (keys.some((key) => before[key] !== after[key])) return true
  return JSON.stringify(before.name ?? null) !== JSON.stringify(after.name ?? null)
}

/** 判断一个快照对当前行还算不算「这次操作之后没被改过」 */
function sameSnapshot(
  snapshot: SpaceOperationSnapshot,
  current: { version: number; deletedAt: Date | null } | undefined,
  expectDeleted: boolean | null,
): boolean {
  if (!current) return false
  if (current.version !== snapshot.version) return false
  if (expectDeleted === true && current.deletedAt === null) return false
  if (expectDeleted === false && current.deletedAt !== null) return false
  return true
}

export class SpaceOperations {
  readonly #db: Database
  readonly #spaces: SpaceEditor

  constructor(deps: { db: Database; spaces: SpaceEditor }) {
    this.#db = deps.db
    this.#spaces = deps.spaces
  }

  /** 最近的操作记录（新的在前）；每条带 canUndo / undoBlockedReason */
  async list(
    actor: SpaceActor,
    spaceId: string,
    limit = 50,
  ): Promise<{ items: SpaceOperation[]; latestUndoableId: string | null }> {
    const space = await this.#spaces.space(actor, spaceId)
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(spaceEditOperations)
        .where(eq(spaceEditOperations.spaceId, space.id))
        .orderBy(desc(spaceEditOperations.createdAt))
        .limit(Math.max(1, Math.min(200, limit))),
    )
    const poiIds = new Set<string>()
    const slotIds = new Set<string>()
    for (const row of rows) {
      if (row.undoneAt || row.kind === 'undo') continue
      for (const id of row.targetIds) (row.targetType === 'poi' ? poiIds : slotIds).add(id)
    }
    const currentPois = poiIds.size
      ? await withTenant(this.#db, actor.tenantId, (tx) =>
          tx
            .select({ id: pois.id, version: pois.version, deletedAt: pois.deletedAt })
            .from(pois)
            .where(inArray(pois.id, [...poiIds])),
        )
      : []
    const currentSlots = slotIds.size
      ? await withTenant(this.#db, actor.tenantId, (tx) =>
          tx
            .select({
              id: deviceSlots.id,
              version: deviceSlots.version,
              deletedAt: deviceSlots.deletedAt,
            })
            .from(deviceSlots)
            .where(inArray(deviceSlots.id, [...slotIds])),
        )
      : []
    const poiNow = new Map(currentPois.map((r) => [r.id, r] as const))
    const slotNow = new Map(currentSlots.map((r) => [r.id, r] as const))
    const canSlot = this.#canManageSlots(actor)
    const items = rows.map((row) =>
      this.#toContract(row, row.targetType === 'poi' ? poiNow : slotNow, canSlot),
    )
    const latestUndoable =
      items.find((item) => item.canUndo && item.actorUserId === actor.userId)?.id ?? null
    return { items, latestUndoableId: latestUndoable }
  }

  /** 撤回本人在这个空间最近一次操作（跳过本人无权撤回的设备位操作） */
  async undoLatest(actor: SpaceActor, spaceId: string): Promise<UndoResult> {
    const space = await this.#spaces.space(actor, spaceId)
    const actorUserId = actor.userId
    if (!actorUserId) throw contractError('OPERATION_NOT_FOUND')
    const canSlot = this.#canManageSlots(actor)
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select({
          id: spaceEditOperations.id,
          targetType: spaceEditOperations.targetType,
        })
        .from(spaceEditOperations)
        .where(
          and(
            eq(spaceEditOperations.spaceId, space.id),
            eq(spaceEditOperations.actorUserId, actorUserId),
            isNull(spaceEditOperations.undoneAt),
            sql`${spaceEditOperations.kind} <> 'undo'`,
          ),
        )
        .orderBy(desc(spaceEditOperations.createdAt), desc(spaceEditOperations.id))
        .limit(50),
    )
    const row = rows.find((r) => r.targetType !== 'slot' || canSlot)
    if (!row) throw contractError('OPERATION_NOT_FOUND')
    return this.#undo(actor, space.id, row.id)
  }

  /** 设备位操作沿用设备位权限；点位操作沿用空间编辑权限（路由层已校验） */
  #canManageSlots(actor: SpaceActor): boolean {
    return actor.permissions?.has('device.slot.manage') ?? false
  }

  /** 撤回指定操作（整批一起回） */
  async undo(actor: SpaceActor, spaceId: string, id: string): Promise<UndoResult> {
    const space = await this.#spaces.space(actor, spaceId)
    return this.#undo(actor, space.id, id)
  }

  async #undo(actor: SpaceActor, spaceId: string, id: string): Promise<UndoResult> {
    const result = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [op] = await tx
        .select()
        .from(spaceEditOperations)
        .where(and(eq(spaceEditOperations.id, id), eq(spaceEditOperations.spaceId, spaceId)))
        .for('update')
      if (!op) throw contractError('OPERATION_NOT_FOUND')
      if (op.targetType === 'slot' && !this.#canManageSlots(actor))
        throw contractError('PERMISSION_DENIED', { permission: 'device.slot.manage' })
      if (op.kind === 'undo')
        throw contractError('VALIDATION_FAILED', {
          issues: [{ path: ['id'], message: '撤回记录不能再撤回（重做暂未开放）' }],
        })
      if (op.undoneAt) throw contractError('OPERATION_ALREADY_UNDONE')

      const targetIds = op.targetIds
      const before = op.before as SpaceOperationSnapshot[]
      const after = op.after as SpaceOperationSnapshot[]
      const current =
        op.targetType === 'poi'
          ? await tx
              .select({
                id: pois.id,
                version: pois.version,
                deletedAt: pois.deletedAt,
                spaceId: pois.spaceId,
              })
              .from(pois)
              .where(inArray(pois.id, targetIds))
              .for('update')
          : await tx
              .select({
                id: deviceSlots.id,
                version: deviceSlots.version,
                deletedAt: deviceSlots.deletedAt,
                spaceId: deviceSlots.spaceId,
              })
              .from(deviceSlots)
              .where(inArray(deviceSlots.id, targetIds))
              .for('update')
      const now = new Map(current.map((r) => [r.id, r] as const))
      const expectDeleted =
        op.kind === 'poi_create' ? false : op.kind === 'poi_delete' ? true : null
      const conflicted =
        !after.length ||
        after.some((snap) => !sameSnapshot(snap, now.get(snap.id), expectDeleted)) ||
        (before.length > 0 && before.length !== after.length)
      if (conflicted) throw contractError('OPERATION_CONFLICT', { targetIds })

      const [space] = await tx
        .select({ projectId: spaces.projectId, georef: spaces.georef })
        .from(spaces)
        .where(eq(spaces.id, spaceId))
      if (!space) throw contractError('SPACE_NOT_FOUND', { spaceId })
      const geoAt = (x: number, y: number) => {
        const geo = space.georef as { transform?: Parameters<typeof georefPixelToGeo>[0] } | null
        const t = geo?.transform
        return t ? georefPixelToGeo(t, x, y) : null
      }

      if (op.kind === 'poi_create') {
        await this.#undoPoiCreate(tx, targetIds, after)
      } else if (op.kind === 'poi_delete') {
        await this.#undoPoiDelete(tx, before, after)
      } else if (op.targetType === 'poi') {
        await this.#restorePois(tx, before, after, geoAt)
      } else {
        await this.#restoreSlots(tx, before, after)
      }

      const undoneAt = new Date()
      const marked = await tx
        .update(spaceEditOperations)
        .set({ undoneAt, undoneBy: actor.userId })
        .where(and(eq(spaceEditOperations.id, op.id), isNull(spaceEditOperations.undoneAt)))
        .returning({ id: spaceEditOperations.id })
      if (!marked.length) throw contractError('OPERATION_ALREADY_UNDONE')

      const [undoRow] = await tx
        .insert(spaceEditOperations)
        .values({
          tenantId: actor.tenantId,
          projectId: space.projectId,
          spaceId,
          batchId: uuidv7(),
          kind: 'undo',
          targetType: op.targetType,
          targetIds,
          before: after,
          after: before,
          actorUserId: actor.userId,
          undoOf: op.id,
        })
        .returning()
      await this.#emit(
        tx,
        actor,
        spaceId,
        space.projectId,
        op.targetType as 'poi' | 'slot',
        targetIds,
        op.kind,
      )
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'space.operation_undone',
        targetType: 'space',
        targetId: spaceId,
        before: { operationId: op.id, kind: op.kind, targets: targetIds },
        after: { operationId: undoRow?.id },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      if (!undoRow) throw contractError('INTERNAL_ERROR')
      const resultItems = await this.#reload(tx, [op.id, undoRow.id], this.#canManageSlots(actor))
      const operation = resultItems.find((r) => r.id === op.id)
      const undoDone = resultItems.find((r) => r.id === undoRow.id)
      if (!operation || !undoDone) throw contractError('INTERNAL_ERROR')
      return {
        operation,
        undo: undoDone,
        restored: {
          poiIds: op.targetType === 'poi' ? targetIds : [],
          slotIds: op.targetType === 'slot' ? targetIds : [],
        },
      }
    })
    return result
  }

  /** 撤回「新建」：把对象软删（与手动删除一样级联文本与别名），版本 +1 */
  async #undoPoiCreate(tx: Transaction, ids: string[], after: SpaceOperationSnapshot[]) {
    const now = new Date()
    for (const id of ids) {
      const snap = after.find((r) => r.id === id)
      const [row] = await tx
        .update(pois)
        .set({ deletedAt: now, version: sql`${pois.version} + 1` })
        .where(and(eq(pois.id, id), eq(pois.version, snap?.version ?? -1), isNull(pois.deletedAt)))
        .returning({ id: pois.id })
      if (!row) throw contractError('OPERATION_CONFLICT', { targetIds: ids })
      await tx
        .update(poiTexts)
        .set({ deletedAt: now })
        .where(and(eq(poiTexts.poiId, id), isNull(poiTexts.deletedAt)))
      await tx
        .update(poiAliases)
        .set({ deletedAt: now })
        .where(and(eq(poiAliases.poiId, id), isNull(poiAliases.deletedAt)))
    }
  }

  /** 撤回「删除」：恢复点位与随它一起删的文本 / 别名（按删除时的同一时间戳辨认） */
  async #undoPoiDelete(
    tx: Transaction,
    before: SpaceOperationSnapshot[],
    after: SpaceOperationSnapshot[],
  ) {
    for (const snap of before) {
      const expected = after.find((r) => r.id === snap.id)
      const [row] = await tx
        .update(pois)
        .set({ deletedAt: null, version: sql`${pois.version} + 1` })
        .where(
          and(
            eq(pois.id, snap.id),
            eq(pois.version, expected?.version ?? -1),
            isNotNull(pois.deletedAt),
          ),
        )
        .returning({ id: pois.id })
      if (!row) throw contractError('OPERATION_CONFLICT', { targetIds: before.map((r) => r.id) })
      // 快照里的 deletedAt 是删除那一刻的时间戳；同一戳级联删掉的文本 / 别名一起恢复
      if (snap.deletedAt) {
        const at = new Date(snap.deletedAt)
        await tx
          .update(poiTexts)
          .set({ deletedAt: null })
          .where(and(eq(poiTexts.poiId, snap.id), eq(poiTexts.deletedAt, at)))
        await tx
          .update(poiAliases)
          .set({ deletedAt: null })
          .where(and(eq(poiAliases.poiId, snap.id), eq(poiAliases.deletedAt, at)))
      }
    }
  }

  /** 撤回移动 / 修改：按改前快照写回（只写快照里出现的字段），坐标变了顺带重算经纬度 */
  async #restorePois(
    tx: Transaction,
    before: SpaceOperationSnapshot[],
    after: SpaceOperationSnapshot[],
    geoAt: (x: number, y: number) => { lng: number; lat: number } | null,
  ) {
    for (const snap of before) {
      const expected = after.find((r) => r.id === snap.id)
      const patch: Record<string, unknown> = {
        version: sql`${pois.version} + 1`,
      }
      if (snap.x !== undefined) patch.x = snap.x
      if (snap.y !== undefined) patch.y = snap.y
      if (snap.x !== undefined && snap.y !== undefined) {
        const geo = geoAt(snap.x ?? 0, snap.y ?? 0)
        patch.location = geo
        patch.geoSource = geo ? 'georef' : null
      }
      if (snap.floor !== undefined) patch.floor = snap.floor
      if (snap.name !== undefined) patch.name = snap.name
      if (snap.status !== undefined) patch.status = snap.status
      if (snap.typeId !== undefined) patch.typeId = snap.typeId
      if (snap.iconKey !== undefined) patch.iconKey = snap.iconKey
      if (snap.displayLevel !== undefined) patch.displayLevel = snap.displayLevel
      const [row] = await tx
        .update(pois)
        .set(patch as never)
        .where(
          and(
            eq(pois.id, snap.id),
            eq(pois.version, expected?.version ?? -1),
            isNull(pois.deletedAt),
          ),
        )
        .returning({ id: pois.id })
      if (!row) throw contractError('OPERATION_CONFLICT', { targetIds: before.map((r) => r.id) })
    }
  }

  /** 撤回设备位移动 / 修改 */
  async #restoreSlots(
    tx: Transaction,
    before: SpaceOperationSnapshot[],
    after: SpaceOperationSnapshot[],
  ) {
    for (const snap of before) {
      const expected = after.find((r) => r.id === snap.id)
      const patch: Record<string, unknown> = {
        version: sql`${deviceSlots.version} + 1`,
      }
      if (snap.x !== undefined) patch.x = snap.x
      if (snap.y !== undefined) patch.y = snap.y
      if (snap.floor !== undefined) patch.floor = snap.floor
      if (snap.heading !== undefined) patch.heading = snap.heading
      if (snap.spaceId !== undefined) patch.spaceId = snap.spaceId
      if (snap.name !== undefined) patch.name = snap.name
      if (snap.status !== undefined) patch.status = snap.status
      const [row] = await tx
        .update(deviceSlots)
        .set(patch as never)
        .where(
          and(
            eq(deviceSlots.id, snap.id),
            eq(deviceSlots.version, expected?.version ?? -1),
            isNull(deviceSlots.deletedAt),
          ),
        )
        .returning({ id: deviceSlots.id })
      if (!row) throw contractError('OPERATION_CONFLICT', { targetIds: before.map((r) => r.id) })
    }
  }

  /** 撤回后发事件：点位改动触发路网增量重算；设备位移动也一样 */
  async #emit(
    tx: Transaction,
    actor: SpaceActor,
    spaceId: string,
    projectId: string,
    targetType: 'poi' | 'slot',
    targetIds: string[],
    undoneKind: string,
  ) {
    if (targetType === 'poi') {
      const change =
        undoneKind === 'poi_create'
          ? 'deleted'
          : undoneKind === 'poi_delete'
            ? 'restored'
            : 'updated'
      await appendToOutbox(tx, [
        buildEvent('space.poi.changed', {
          tenantId: actor.tenantId,
          traceId: actor.traceId,
          payload: {
            poiIds: targetIds,
            spaceId,
            projectId,
            change,
            actorUserId: actor.userId,
          },
        }),
      ])
      return
    }
    await appendToOutbox(
      tx,
      targetIds.map((slotId) =>
        buildEvent('device.slot.updated', {
          tenantId: actor.tenantId,
          traceId: actor.traceId,
          payload: { slotId, projectId, change: 'updated', spaceId },
        }),
      ),
    )
  }

  async #reload(tx: Transaction, ids: string[], canSlot: boolean) {
    const rows = await tx
      .select()
      .from(spaceEditOperations)
      .where(inArray(spaceEditOperations.id, ids))
    const poiIds = rows.filter((r) => r.targetType === 'poi').flatMap((r) => r.targetIds)
    const slotIds = rows.filter((r) => r.targetType === 'slot').flatMap((r) => r.targetIds)
    const currentPois = poiIds.length
      ? await tx
          .select({ id: pois.id, version: pois.version, deletedAt: pois.deletedAt })
          .from(pois)
          .where(inArray(pois.id, poiIds))
      : []
    const currentSlots = slotIds.length
      ? await tx
          .select({
            id: deviceSlots.id,
            version: deviceSlots.version,
            deletedAt: deviceSlots.deletedAt,
          })
          .from(deviceSlots)
          .where(inArray(deviceSlots.id, slotIds))
      : []
    const poiNow = new Map(currentPois.map((r) => [r.id, r] as const))
    const slotNow = new Map(currentSlots.map((r) => [r.id, r] as const))
    return rows.map((row) =>
      this.#toContract(row, row.targetType === 'poi' ? poiNow : slotNow, canSlot),
    )
  }

  #toContract(
    row: typeof spaceEditOperations.$inferSelect,
    current: Map<string, { version: number; deletedAt: Date | null }>,
    canSlot: boolean,
  ): SpaceOperation {
    const undone = row.undoneAt !== null
    const after = row.after as SpaceOperationSnapshot[]
    const expectDeleted =
      row.kind === 'poi_create' ? false : row.kind === 'poi_delete' ? true : null
    let reason: SpaceOperation['undoBlockedReason'] = null
    let canUndo = true
    if (row.kind === 'undo') {
      canUndo = false
      reason = 'superseded'
    } else if (undone) {
      canUndo = false
      reason = 'already_undone'
    } else if (row.targetType === 'slot' && !canSlot) {
      canUndo = false
      reason = 'forbidden'
    } else if (
      !after.length ||
      after.some((snap) => !sameSnapshot(snap, current.get(snap.id), expectDeleted))
    ) {
      canUndo = false
      reason = 'conflict'
    }
    return {
      id: row.id,
      spaceId: row.spaceId,
      batchId: row.batchId,
      kind: row.kind as SpaceOperation['kind'],
      targetType: row.targetType as SpaceOperation['targetType'],
      targetIds: row.targetIds,
      before: row.before as SpaceOperation['before'],
      after: row.after as SpaceOperation['after'],
      actorUserId: row.actorUserId,
      undoneAt: row.undoneAt?.toISOString() ?? null,
      undoneBy: row.undoneBy,
      undoOf: row.undoOf,
      createdAt: row.createdAt.toISOString(),
      canUndo,
      undoBlockedReason: reason,
    }
  }
}

export interface UndoResult {
  operation: SpaceOperation
  undo: SpaceOperation
  restored: { poiIds: string[]; slotIds: string[] }
}

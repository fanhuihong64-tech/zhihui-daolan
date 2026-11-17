/**
 * 把预览里确认过的行写进现有点位接口（不新建后端导入接口、不落临时表）。
 *
 * - 先更新、后新建；每一步都带幂等键（网络重试用同一个键，不会多建）；
 * - 中途失败就把已经写进去的退回原样，界面按行号报错；
 * - 一整批只记一份「写入前快照」：撤销时删掉新建的、把更新过的还原；
 *   导入后有人又改过的点位保留不动（与内容导入的撤回口径一致）；
 * - 表里有、项目里没有的分类先随批建好；撤销整批时把本次新建、且已经没有点位的分类一并删掉。
 */
import type { Poi, PoiType } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import {
  type CreatePayload,
  createPayloadOf,
  type ImportContext,
  type ImportRow,
  typeKey,
  type UpdatePayload,
  updatePayloadOf,
} from './import-model.ts'

/** 分类的增删查（只在表里有新分类时才用得到） */
export interface ImportTypeDeps {
  create: (name: string, idempotencyKey: string) => Promise<PoiType>
  list: () => Promise<readonly PoiType[]>
  remove: (id: string, expectedVersion: number, idempotencyKey: string) => Promise<unknown>
}

export interface ImportWriteDeps {
  create: (payload: CreatePayload, idempotencyKey: string) => Promise<Poi>
  update: (payload: UpdatePayload, idempotencyKey: string) => Promise<Poi>
  remove: (id: string, expectedVersion: number, idempotencyKey: string) => Promise<unknown>
  get: (id: string) => Promise<Poi>
  types?: ImportTypeDeps
}

export interface AppliedUpdate {
  rowId: string
  line: number
  before: Poi
  after: Poi
}

export interface ImportResult {
  created: { rowId: string; line: number; poi: Poi }[]
  updated: AppliedUpdate[]
  /** 预览里标为「没有变化」「待放」或用户没勾的行 */
  skipped: { rowId: string; line: number; reason: 'unchanged' | 'draft' | 'excluded' | 'blocked' }[]
  /** 这次随批新建的分类 */
  createdTypes: { id: string; name: string }[]
}

export interface UndoResult {
  removed: number
  restored: number
  /** 删掉的新分类数（本次新建、撤销后已没有点位的） */
  removedTypes: number
  /** 导入后又被改过、保持原样的点位 */
  kept: { id: string; name: string }[]
}

export class ImportWriteError extends Error {
  readonly line: number | null
  readonly rollbackErrors: string[]

  constructor(message: string, line: number | null, rollbackErrors: string[], cause?: unknown) {
    super(message, { cause })
    this.name = 'ImportWriteError'
    this.line = line
    this.rollbackErrors = rollbackErrors
  }
}

const failureCode = (error: unknown) => (error as { code?: unknown } | null)?.code

function beforePayloadOf(poi: Poi): UpdatePayload {
  const payload: UpdatePayload = {
    id: poi.id,
    expectedVersion: poi.version,
    name: poi.name,
    pixel: poi.pixel,
    typeId: poi.typeId,
    code: poi.code,
    aliases: poi.aliases,
    intro: poi.intro,
  }
  return payload
}

/** 执行一行的写入；返回新建的点位或更新前后快照 */
async function writeOne(
  row: ImportRow,
  ctx: ImportContext,
  deps: ImportWriteDeps,
): Promise<{ kind: 'create'; poi: Poi } | { kind: 'update'; before: Poi; after: Poi } | null> {
  const key = uuidv7()
  if (row.action === 'create') {
    const poi = await deps.create(createPayloadOf(row, ctx), key)
    return { kind: 'create', poi }
  }
  if (row.action === 'update') {
    const before = ctx.pois.find((poi) => poi.id === row.targetId)
    if (!before) throw Object.assign(new Error('要更新的点位不在了'), { code: 'POI_NOT_FOUND' })
    const payload = updatePayloadOf({ ...row, pixel: row.pixel }, before)
    if (!payload) return null
    const after = await deps.update(payload, key)
    return { kind: 'update', before, after }
  }
  return null
}

/** 删掉本次新建、现在已经没有点位的分类；返回删掉几个 */
async function dropEmptyTypes(
  createdTypes: readonly { id: string; name: string }[],
  deps: ImportWriteDeps,
): Promise<number> {
  if (!createdTypes.length || !deps.types) return 0
  const now = await deps.types.list()
  let removed = 0
  for (const item of createdTypes) {
    const type = now.find((t) => t.id === item.id)
    if (!type || type.poiCount > 0) continue
    await deps.types.remove(type.id, type.version, uuidv7())
    removed += 1
  }
  return removed
}

/** 表里要新建的分类：同名只建一个，按表里第一次出现的写法 */
function newTypesOf(rows: readonly ImportRow[]): Map<string, string> {
  const names = new Map<string, string>()
  for (const row of rows) {
    if (!row.included || !row.newType) continue
    if (row.action !== 'create' && row.action !== 'update') continue
    const key = typeKey(row.newType)
    if (!names.has(key)) names.set(key, row.newType)
  }
  return names
}

/** 把已写入的退回：新建的删掉，更新的按快照还原，新分类删掉 */
async function rollback(
  created: { poi: Poi }[],
  updated: AppliedUpdate[],
  deps: ImportWriteDeps,
  createdTypes: readonly { id: string; name: string }[] = [],
): Promise<string[]> {
  const problems: string[] = []
  for (const item of [...updated].reverse()) {
    try {
      const latest = await deps.get(item.after.id)
      await deps.update(
        { ...beforePayloadOf(item.before), expectedVersion: latest.version },
        uuidv7(),
      )
    } catch (error) {
      problems.push(`「${item.before.name.zh}」没还原：${(error as Error).message}`)
    }
  }
  for (const item of [...created].reverse()) {
    try {
      const latest = await deps.get(item.poi.id)
      await deps.remove(item.poi.id, latest.version, uuidv7())
    } catch (error) {
      if (failureCode(error) === 'POI_NOT_FOUND') continue
      problems.push(`「${item.poi.name.zh}」没删掉：${(error as Error).message}`)
    }
  }
  try {
    await dropEmptyTypes(createdTypes, deps)
  } catch (error) {
    problems.push(`新分类没删掉：${(error as Error).message}`)
  }
  return problems
}

export async function applyImport(
  rows: readonly ImportRow[],
  ctx: ImportContext,
  deps: ImportWriteDeps,
): Promise<ImportResult> {
  const result: ImportResult = { created: [], updated: [], skipped: [], createdTypes: [] }
  // 先把新分类建好，行里再带上分类 id
  const typeIds = new Map<string, string>()
  const wanted = newTypesOf(rows)
  if (wanted.size) {
    if (!deps.types) throw new ImportWriteError('建不了新分类', null, [])
    for (const [key, name] of wanted) {
      try {
        const type = await deps.types.create(name, uuidv7())
        typeIds.set(key, type.id)
        result.createdTypes.push({ id: type.id, name: type.name.zh })
      } catch (error) {
        const problems = await rollback([], [], deps, result.createdTypes)
        throw new ImportWriteError(
          `分类「${name}」没建成：${(error as Error).message}`,
          null,
          problems,
          error,
        )
      }
    }
  }
  const withType = (row: ImportRow): ImportRow =>
    row.newType ? { ...row, typeId: typeIds.get(typeKey(row.newType)) ?? null } : row
  for (const original of rows) {
    const row = withType(original)
    if (!row.included) {
      result.skipped.push({ rowId: row.id, line: row.line, reason: 'excluded' })
      continue
    }
    if (row.action === 'draft') {
      result.skipped.push({ rowId: row.id, line: row.line, reason: 'draft' })
      continue
    }
    if (row.action === 'blocked') {
      result.skipped.push({ rowId: row.id, line: row.line, reason: 'blocked' })
      continue
    }
    if (row.action === 'unchanged') {
      result.skipped.push({ rowId: row.id, line: row.line, reason: 'unchanged' })
      continue
    }
    try {
      const done = await writeOne(row, ctx, deps)
      if (!done) {
        result.skipped.push({ rowId: row.id, line: row.line, reason: 'unchanged' })
        continue
      }
      if (done.kind === 'create')
        result.created.push({ rowId: row.id, line: row.line, poi: done.poi })
      else
        result.updated.push({
          rowId: row.id,
          line: row.line,
          before: done.before,
          after: done.after,
        })
    } catch (error) {
      const problems = await rollback(result.created, result.updated, deps, result.createdTypes)
      const name = row.name.trim() || '这一行'
      throw new ImportWriteError(
        `第 ${row.line} 行「${name}」没写进去：${(error as Error).message}`,
        row.line,
        problems,
        error,
      )
    }
  }
  return result
}

/** 一键撤销整批：删除本次新建、还原本次更新；之后的改动保留 */
export async function undoImport(result: ImportResult, deps: ImportWriteDeps): Promise<UndoResult> {
  const kept: UndoResult['kept'] = []
  let removed = 0
  let restored = 0
  for (const item of [...result.created].reverse()) {
    try {
      const latest = await deps.get(item.poi.id)
      if (latest.version !== item.poi.version) {
        // 导入后有人改过这个新点位：保留，不替人做决定
        kept.push({ id: latest.id, name: latest.name.zh })
        continue
      }
      await deps.remove(item.poi.id, latest.version, uuidv7())
      removed += 1
    } catch (error) {
      if (failureCode(error) === 'POI_NOT_FOUND') continue
      throw error
    }
  }
  for (const item of [...result.updated].reverse()) {
    const latest = await deps.get(item.after.id)
    if (latest.version !== item.after.version) {
      kept.push({ id: latest.id, name: latest.name.zh })
      continue
    }
    await deps.update(
      { ...beforePayloadOf(item.before), expectedVersion: latest.version },
      uuidv7(),
    )
    restored += 1
  }
  const removedTypes = await dropEmptyTypes(result.createdTypes ?? [], deps)
  return { removed, restored, removedTypes, kept }
}

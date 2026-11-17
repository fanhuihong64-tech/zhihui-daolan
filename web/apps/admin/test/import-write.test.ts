import type { Poi } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import {
  type CreatePayload,
  evaluateRows,
  type ImportContext,
  type ImportRow,
  type RowInput,
  type UpdatePayload,
} from '../src/pages/space-editor/import-model.ts'
import {
  applyImport,
  type ImportWriteDeps,
  ImportWriteError,
  undoImport,
} from '../src/pages/space-editor/import-write.ts'

function poi(overrides: Partial<Poi> & Pick<Poi, 'id' | 'name'>): Poi {
  return {
    tenantId: 'tenant',
    projectId: 'project',
    spaceId: 'space',
    typeId: null,
    intro: null,
    pixel: { x: 100, y: 100 },
    floor: 0,
    geo: null,
    geoSource: null,
    icon: null,
    iconKey: null,
    code: null,
    aliases: [],
    searchTerms: [],
    displayLevel: 'far',
    status: 'active',
    labelVisible: true,
    tags: [],
    typeUnconfirmed: false,
    closedReason: null,
    openHours: null,
    blocks: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    version: 1,
    ...overrides,
  } as Poi
}

const ctx = (rows: RowInput[], pois: Poi[] = []): { ctx: ImportContext; rows: ImportRow[] } => ({
  ctx: {
    frame: { width: 2000, height: 1500, maxLevel: 12 },
    georef: null,
    floor: 0,
    types: [
      { id: 't-scenic', name: { zh: '景点' } },
      { id: 't-square', name: { zh: '广场' } },
    ] as never,
    pois,
    spaceId: 'space',
  },
  rows: evaluateRows(rows, {
    frame: { width: 2000, height: 1500, maxLevel: 12 },
    georef: null,
    floor: 0,
    types: [
      { id: 't-scenic', name: { zh: '景点' } },
      { id: 't-square', name: { zh: '广场' } },
    ] as never,
    pois,
    spaceId: 'space',
  }),
})

function input(overrides: Partial<RowInput> & Pick<RowInput, 'id' | 'name'>): RowInput {
  return {
    line: 2,
    enName: '',
    typeName: '',
    floorText: '',
    aliasText: '',
    code: '',
    intro: '',
    geo: null,
    pixelInput: null,
    coordPartial: false,
    included: true,
    targetId: null,
    ...overrides,
  }
}

/** 内存里的点位表：行为与 api.poi 一致（版本冲突、软删除的 NotFound） */
function memoryDeps(initial: Poi[] = [], initialTypes: { id: string; zh: string }[] = []) {
  const store = new Map(initial.map((p) => [p.id, p]))
  const typeStore = new Map(initialTypes.map((t) => [t.id, { ...t, version: 1 }]))
  let typeSeq = 0
  let failTypeCreate = false
  let seq = 0
  let failCreateAt = Number.POSITIVE_INFINITY
  const calls: string[] = []
  const deps: ImportWriteDeps = {
    create: async (payload: CreatePayload) => {
      seq += 1
      calls.push(`create:${payload.name.zh}`)
      if (seq >= failCreateAt) throw new Error('网络断了')
      const created = poi({
        id: `new-${seq}`,
        name: payload.name,
        pixel: payload.pixel,
        typeId: payload.typeId ?? null,
        code: payload.code ?? null,
        aliases: payload.aliases ?? [],
        intro: payload.intro ?? null,
        version: 1,
      })
      store.set(created.id, created)
      return created
    },
    update: async (payload: UpdatePayload) => {
      calls.push(`update:${payload.id}`)
      const current = store.get(payload.id)
      if (!current) throw Object.assign(new Error('没找到'), { code: 'POI_NOT_FOUND' })
      if (current.version !== payload.expectedVersion)
        throw Object.assign(new Error('版本冲突'), { code: 'VERSION_CONFLICT' })
      const next = { ...current, ...payload, version: current.version + 1 } as Poi
      store.set(next.id, next)
      return next
    },
    remove: async (id: string, expectedVersion: number) => {
      calls.push(`remove:${id}`)
      const current = store.get(id)
      if (!current) throw Object.assign(new Error('没找到'), { code: 'POI_NOT_FOUND' })
      if (current.version !== expectedVersion)
        throw Object.assign(new Error('版本冲突'), { code: 'VERSION_CONFLICT' })
      store.delete(id)
      return { id }
    },
    get: async (id: string) => {
      const found = store.get(id)
      if (!found) throw Object.assign(new Error('没找到'), { code: 'POI_NOT_FOUND' })
      return found
    },
    types: {
      create: async (name: string) => {
        calls.push(`createType:${name}`)
        if (failTypeCreate) throw new Error('建分类失败')
        typeSeq += 1
        const type = { id: `type-${typeSeq}`, zh: name, version: 1 }
        typeStore.set(type.id, type)
        return { id: type.id, name: { zh: name }, version: 1, poiCount: 0 } as never
      },
      list: async () =>
        [...typeStore.values()].map((t) => ({
          id: t.id,
          name: { zh: t.zh },
          version: t.version,
          poiCount: [...store.values()].filter((p) => p.typeId === t.id).length,
        })) as never,
      remove: async (id: string) => {
        calls.push(`removeType:${id}`)
        typeStore.delete(id)
        return { id, movedPois: 0 }
      },
    },
  }
  return {
    deps,
    store,
    calls,
    typeStore,
    failNextCreateAfter(n: number) {
      failCreateAt = n
    },
    failTypeCreate() {
      failTypeCreate = true
    },
  }
}

describe('整批写入', () => {
  it('更新已有 + 新建，一次撤销全部还原', async () => {
    const existing = poi({ id: 'p1', name: { zh: '故居' }, typeId: 't-scenic' })
    const { ctx: context, rows } = ctx(
      [
        input({ id: 'r1', name: '故居', typeName: '广场', pixelInput: { x: '100', y: '100' } }),
        input({ id: 'r2', name: '新地方', typeName: '景点', pixelInput: { x: '300', y: '400' } }),
      ],
      [existing],
    )
    const memory = memoryDeps([existing])
    const result = await applyImport(rows, context, memory.deps)
    expect(result.updated).toHaveLength(1)
    expect(result.created).toHaveLength(1)
    expect(memory.store.get('p1')?.typeId).toBe('t-square')
    expect(memory.store.size).toBe(2)

    const undone = await undoImport(result, memory.deps)
    expect(undone).toEqual({ removed: 1, restored: 1, removedTypes: 0, kept: [] })
    expect(memory.store.get('p1')?.typeId).toBe('t-scenic')
    expect(memory.store.has('new-1')).toBe(false)
  })

  it('中途失败：已经写进去的退回原样，报出行号', async () => {
    const { ctx: context, rows } = ctx([
      input({ id: 'r1', name: '第一个', pixelInput: { x: '10', y: '10' } }),
      input({ id: 'r2', name: '第二个', pixelInput: { x: '20', y: '20' } }),
    ])
    const memory = memoryDeps()
    memory.failNextCreateAfter(2)
    await expect(applyImport(rows, context, memory.deps)).rejects.toBeInstanceOf(ImportWriteError)
    expect(memory.store.size).toBe(0)
    expect(memory.calls).toContain('remove:new-1')
  })

  it('导入后被人改过的点位，撤销时保留不动', async () => {
    const existing = poi({ id: 'p1', name: { zh: '故居' }, typeId: 't-scenic' })
    const { ctx: context, rows } = ctx(
      [input({ id: 'r1', name: '故居', typeName: '广场', pixelInput: { x: '100', y: '100' } })],
      [existing],
    )
    const memory = memoryDeps([existing])
    const result = await applyImport(rows, context, memory.deps)
    // 模拟导入后别人又改了它
    const changed = { ...(memory.store.get('p1') as Poi), typeId: 't-scenic', version: 9 }
    memory.store.set('p1', changed)
    const undone = await undoImport(result, memory.deps)
    expect(undone.kept).toEqual([{ id: 'p1', name: '故居' }])
    expect(undone.restored).toBe(0)
    expect(memory.store.get('p1')?.version).toBe(9)
  })

  it('没变化的行不写；待放草稿也不写', async () => {
    const existing = poi({ id: 'p1', name: { zh: '故居' }, typeId: 't-scenic' })
    const { ctx: context, rows } = ctx(
      [
        input({ id: 'r1', name: '故居', pixelInput: { x: '100', y: '100' } }),
        input({ id: 'r2', name: '待放的地方' }),
      ],
      [existing],
    )
    const memory = memoryDeps([existing])
    const result = await applyImport(rows, context, memory.deps)
    expect(result.created).toHaveLength(0)
    expect(result.updated).toHaveLength(0)
    expect(result.skipped.map((s) => s.reason)).toEqual(['unchanged', 'draft'])
    expect(memory.calls).toEqual([])
  })
})

describe('分类自动建', () => {
  it('表里的新分类随批建一个，点位挂上；撤销整批时把空了的新分类删掉', async () => {
    const existing = poi({ id: 'p1', name: { zh: '故居' }, typeId: 't-scenic' })
    const { ctx: context, rows } = ctx(
      [
        input({ id: 'r1', name: '研学点', typeName: '研学基地', pixelInput: { x: '10', y: '10' } }),
        input({
          id: 'r2',
          name: '第二研学点',
          typeName: ' 研学基地',
          pixelInput: { x: '20', y: '20' },
        }),
        input({ id: 'r3', name: '故居', typeName: '研学基地' }),
      ],
      [existing],
    )
    expect(rows.map((r) => r.action)).toEqual(['create', 'create', 'update'])
    const memory = memoryDeps([existing])
    const result = await applyImport(rows, context, memory.deps)
    expect(memory.calls.filter((c) => c.startsWith('createType'))).toEqual(['createType:研学基地'])
    expect(result.createdTypes).toEqual([{ id: 'type-1', name: '研学基地' }])
    expect(memory.store.get('new-1')?.typeId).toBe('type-1')
    expect(memory.store.get('p1')?.typeId).toBe('type-1')

    const undone = await undoImport(result, memory.deps)
    expect(undone).toMatchObject({ removed: 2, restored: 1, removedTypes: 1 })
    expect(memory.typeStore.has('type-1')).toBe(false)
    expect(memory.store.get('p1')?.typeId).toBe('t-scenic')
  })

  it('撤销时新分类下还有别的点位（导入后被人改过保留的）就不删', async () => {
    const { ctx: context, rows } = ctx([
      input({ id: 'r1', name: '研学点', typeName: '研学基地', pixelInput: { x: '10', y: '10' } }),
    ])
    const memory = memoryDeps()
    const result = await applyImport(rows, context, memory.deps)
    const created = memory.store.get('new-1') as Poi
    memory.store.set('new-1', { ...created, version: 5 })
    const undone = await undoImport(result, memory.deps)
    expect(undone.kept).toHaveLength(1)
    expect(undone.removedTypes).toBe(0)
    expect(memory.typeStore.has('type-1')).toBe(true)
  })

  it('点位写到一半失败：已建的新分类也退掉', async () => {
    const { ctx: context, rows } = ctx([
      input({ id: 'r1', name: '研学点', typeName: '研学基地', pixelInput: { x: '10', y: '10' } }),
      input({ id: 'r2', name: '第二个', pixelInput: { x: '20', y: '20' } }),
    ])
    const memory = memoryDeps()
    memory.failNextCreateAfter(2)
    await expect(applyImport(rows, context, memory.deps)).rejects.toBeInstanceOf(ImportWriteError)
    expect(memory.store.size).toBe(0)
    expect(memory.typeStore.size).toBe(0)
  })

  it('分类建不成就整批不写', async () => {
    const { ctx: context, rows } = ctx([
      input({ id: 'r1', name: '研学点', typeName: '研学基地', pixelInput: { x: '10', y: '10' } }),
    ])
    const memory = memoryDeps()
    memory.failTypeCreate()
    await expect(applyImport(rows, context, memory.deps)).rejects.toBeInstanceOf(ImportWriteError)
    expect(memory.store.size).toBe(0)
  })
})

import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { BasemapVersion, DeviceSlot, I18nText, Poi, PoiIconKey } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import { useCallback, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { keys } from '../../api/queries.ts'
import type { Pixel } from './map-shared.ts'

/** 写接口都带幂等键：网络重试不会建出两个点位 */
const ctx = () => ({ context: { idempotencyKey: uuidv7() } })

/** 别人刚改过这个设备位（拖动前缓存的版本过期） */
function isVersionConflict(error: unknown) {
  return (error as { code?: unknown } | null)?.code === 'VERSION_CONFLICT'
}

export const basemapKeys = {
  list: (spaceId: string) => ['basemap', 'list', spaceId] as const,
}

export function useBasemaps(spaceId: string | undefined) {
  return useQuery({
    queryKey: basemapKeys.list(spaceId ?? ''),
    queryFn: async () => (await api.basemap.list({ spaceId: spaceId as string })).items,
    enabled: Boolean(spaceId),
  })
}

/** 一条可撤销的编辑 */
interface Command {
  label: string
  run: () => Promise<void>
  undo: () => Promise<void>
}

export type PoiPatch = Partial<{
  name: I18nText
  iconKey: PoiIconKey | null
  code: string | null
  aliases: string[]
  displayLevel: Poi['displayLevel']
  status: Poi['status']
  labelVisible: boolean
  typeId: string | null
  tags: string[]
  closedReason: I18nText | null
  openHours: Poi['openHours']
  blocks: NonNullable<Poi['blocks']>
}>

/**
 * 编辑器的写操作与撤销重做。每条命令执行时再取最新版本号（点位刚被别的命令改过），
 * 失败时不入栈并把原因交给调用方提示。撤销删除走 poi.restore（同一个 ID 回来）。
 */
export interface SlotMove {
  id: string
  /** 原位置（未标位置的设备位为 null） */
  from: Pixel | null
  to: Pixel
  /** 是否同时改朝向（批量旋转时勾选） */
  heading?: { from: number | null; to: number | null }
}

export function useEditorActions(
  projectId: string | undefined,
  spaceId: string | undefined,
  /** 当前空间的楼层：拖动设备位时写这个，不再写死 0（B3-2 多楼层修正） */
  spaceFloor = 0,
) {
  const qc = useQueryClient()
  const done = useRef<Command[]>([])
  const undone = useRef<Command[]>([])
  const [, bump] = useState(0)
  const [busy, setBusy] = useState(false)

  const pois = () => qc.getQueryData<Poi[]>(keys.pois(projectId ?? '')) ?? []
  const versionOf = (id: string) => pois().find((p) => p.id === id)?.version ?? 0
  const slots = () => qc.getQueryData<DeviceSlot[]>(keys.slots(projectId)) ?? []
  const patchSlots = (rows: DeviceSlot[]) => {
    qc.setQueryData<DeviceSlot[]>(keys.slots(projectId), (old = []) => {
      const next = [...old]
      for (const row of rows) {
        const i = next.findIndex((x) => x.id === row.id)
        if (i >= 0) next[i] = row
        else next.push(row)
      }
      return next
    })
  }
  /** 拖动后马上落到新位置（不等接口回来） */
  const paintSlots = (pixels: Map<string, Pixel>, floor: number) => {
    qc.setQueryData<DeviceSlot[]>(keys.slots(projectId), (old = []) =>
      old.map((s) => {
        const pixel = pixels.get(s.id)
        return pixel ? { ...s, position: { pixel, floor } } : s
      }),
    )
  }

  const patchCache = (changed: Poi[], removed: string[] = []) => {
    qc.setQueryData<Poi[]>(keys.pois(projectId ?? ''), (old = []) => {
      const next = old.filter((p) => !removed.includes(p.id))
      for (const p of changed) {
        const i = next.findIndex((x) => x.id === p.id)
        if (i >= 0) next[i] = p
        else next.push(p)
      }
      return next
    })
  }
  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: keys.pois(projectId ?? '') })
    void qc.invalidateQueries({ queryKey: keys.spaces(projectId ?? '') })
    void qc.invalidateQueries({ queryKey: keys.poiTypes(projectId ?? '') })
  }

  const exec = useCallback(async (cmd: Command) => {
    setBusy(true)
    try {
      await cmd.run()
      done.current.push(cmd)
      undone.current = []
    } finally {
      setBusy(false)
      bump((n) => n + 1)
      refreshAll()
    }
  }, [])

  const undo = async () => {
    const cmd = done.current.pop()
    if (!cmd) return null
    setBusy(true)
    try {
      await cmd.undo()
      undone.current.push(cmd)
    } catch (error) {
      done.current.push(cmd)
      throw error
    } finally {
      setBusy(false)
      bump((n) => n + 1)
      refreshAll()
    }
    return cmd.label
  }

  const redo = async () => {
    const cmd = undone.current.pop()
    if (!cmd) return null
    setBusy(true)
    try {
      await cmd.run()
      done.current.push(cmd)
    } catch (error) {
      undone.current.push(cmd)
      throw error
    } finally {
      setBusy(false)
      bump((n) => n + 1)
      refreshAll()
    }
    return cmd.label
  }

  const create = async (input: { name: I18nText; pixel: Pixel } & PoiPatch) => {
    let id: string | null = null
    let created: Poi | null = null
    await exec({
      label: `新建点位「${input.name.zh}」`,
      run: async () => {
        if (!id) {
          created = await api.poi.create({ spaceId: spaceId as string, ...input }, ctx())
          id = created.id
          patchCache([created])
        } else patchCache([await api.poi.restore({ id }, ctx())])
      },
      undo: async () => {
        await api.poi.delete({ id: id as string, expectedVersion: versionOf(id as string) }, ctx())
        patchCache([], [id as string])
      },
    })
    return created as unknown as Poi
  }

  const update = async (poi: Poi, patch: PoiPatch) => {
    const before: PoiPatch = {}
    for (const k of Object.keys(patch) as (keyof PoiPatch)[])
      (before as Record<string, unknown>)[k] = (poi as unknown as Record<string, unknown>)[k]
    await exec({
      label: `修改「${poi.name.zh}」`,
      run: async () =>
        patchCache([
          await api.poi.update({ id: poi.id, expectedVersion: versionOf(poi.id), ...patch }, ctx()),
        ]),
      undo: async () =>
        patchCache([
          await api.poi.update(
            { id: poi.id, expectedVersion: versionOf(poi.id), ...before },
            ctx(),
          ),
        ]),
    })
  }

  const move = async (moves: { id: string; from: Pixel; to: Pixel }[]) => {
    if (!moves.length) return
    const apply = async (key: 'from' | 'to') => {
      // 先改缓存（拖完松手立即落在新位置），再提交
      patchCache(
        pois()
          .filter((p) => moves.some((m) => m.id === p.id))
          .map((p) => ({
            ...p,
            pixel: (moves.find((m) => m.id === p.id) as (typeof moves)[0])[key],
          })),
      )
      const r = await api.poi.batchUpdate(
        { items: moves.map((m) => ({ id: m.id, pixel: m[key] })) },
        ctx(),
      )
      patchCache(r.items)
    }
    await exec({
      label: moves.length === 1 ? '移动点位' : `移动 ${moves.length} 个点位`,
      run: () => apply('to'),
      undo: () => apply('from'),
    })
  }

  const batch = async (
    ids: string[],
    patch: Pick<PoiPatch, 'iconKey' | 'displayLevel' | 'status'>,
  ) => {
    const before = pois().filter((p) => ids.includes(p.id))
    await exec({
      label: `批量修改 ${ids.length} 个点位`,
      run: async () =>
        patchCache(
          (await api.poi.batchUpdate({ items: ids.map((id) => ({ id, ...patch })) }, ctx())).items,
        ),
      undo: async () =>
        patchCache(
          (
            await api.poi.batchUpdate(
              {
                items: before.map((p) => ({
                  id: p.id,
                  ...('iconKey' in patch ? { iconKey: p.iconKey } : {}),
                  ...('displayLevel' in patch ? { displayLevel: p.displayLevel } : {}),
                  ...('status' in patch ? { status: p.status } : {}),
                })),
              },
              ctx(),
            )
          ).items,
        ),
    })
  }

  const remove = async (ids: string[]) => {
    const names = pois().filter((p) => ids.includes(p.id))
    await exec({
      label: ids.length === 1 ? `删除「${names[0]?.name.zh ?? ''}」` : `删除 ${ids.length} 个点位`,
      run: async () => {
        await api.poi.batchDelete({ ids }, ctx())
        patchCache([], ids)
      },
      undo: async () => {
        const back: Poi[] = []
        for (const id of ids) back.push(await api.poi.restore({ id }, ctx()))
        patchCache(back)
      },
    })
  }

  /**
   * 移动一台或多台设备位（拖动、方向键、批量平移/旋转、对齐共用）：
   * - 一次 place 请求（≤200 条；超过按 200 一批，任一批失败把已生效的挪回原处再报错）；
   * - 别人刚改过（VERSION_CONFLICT）时先重读一次版本再重试，仍冲突才提示是哪一台；
   * - 整批进撤销栈，一步撤销。
   */
  const moveSlots = async (
    moves: SlotMove[],
    options: { label?: string; spaceId?: string; floor?: number } = {},
  ) => {
    if (!moves.length) return
    const floor = options.floor ?? spaceFloor
    const targetSpace = options.spaceId ?? spaceId
    if (!targetSpace) return

    const pixels = (dir: 'from' | 'to') =>
      new Map(
        moves
          .map((m) => [m.id, dir === 'to' ? m.to : m.from] as const)
          .filter((entry): entry is readonly [string, Pixel] => entry[1] !== null),
      )
    const unplace = moves.filter((m) => m.from === null).map((m) => m.id)

    const freshSlots = async () => {
      await qc.refetchQueries({ queryKey: keys.slots(projectId) })
      return slots()
    }

    /** 按当前缓存版本拼一批 place 参数；版本取不到就重读一次 */
    const buildItems = (list: DeviceSlot[], dir: 'from' | 'to') => {
      const items: {
        id: string
        expectedVersion: number
        spaceId: string
        pixel: Pixel
        floor: number
      }[] = []
      for (const m of moves) {
        const pixel = dir === 'to' ? m.to : m.from
        if (!pixel) continue
        const slot = list.find((x) => x.id === m.id)
        if (!slot) throw new Error(`设备位已不在列表里：${m.id}`)
        items.push({
          id: m.id,
          expectedVersion: slot.version,
          spaceId: targetSpace,
          pixel: { x: Math.round(pixel.x), y: Math.round(pixel.y) },
          floor,
        })
      }
      return items
    }

    const send = async (items: ReturnType<typeof buildItems>) => {
      const applied: ReturnType<typeof buildItems> = []
      for (let i = 0; i < items.length; i += 200) {
        const chunk = items.slice(i, i + 200)
        try {
          const r = await api.deviceSlot.place({ items: chunk }, ctx())
          patchSlots(r.items)
          applied.push(...chunk)
        } catch (error) {
          // 前几批已经生效：尽力挪回去，不让界面和服务端各说各话
          if (applied.length) {
            try {
              const back = await freshSlots()
              const restore = applied.flatMap((it) => {
                const m = moves.find((x) => x.id === it.id)
                const s = back.find((x) => x.id === it.id)
                return m && m.from && s
                  ? [
                      {
                        id: it.id,
                        expectedVersion: s.version,
                        spaceId: targetSpace,
                        pixel: m.from,
                        floor,
                      },
                    ]
                  : []
              })
              if (restore.length)
                await api.deviceSlot.place(
                  { items: restore },
                  { context: { idempotencyKey: uuidv7() } },
                )
            } catch {
              /* 回滚失败就保留原错误，界面重读列表 */
            }
            await qc.invalidateQueries({ queryKey: keys.slots(projectId) })
          }
          throw error
        }
      }
    }

    const placeAt = async (dir: 'from' | 'to') => {
      if (dir === 'from' && unplace.length) {
        // 原来是「未标位置」的：撤销时退回未标位置
        for (const id of unplace) {
          const slot = slots().find((x) => x.id === id)
          if (!slot) continue
          patchSlots([
            await api.deviceSlot.update(
              { id, expectedVersion: slot.version, position: null },
              ctx(),
            ),
          ])
        }
      }
      const moving = dir === 'to' ? moves : moves.filter((m) => m.from !== null)
      if (!moving.length) return
      let list = slots()
      let items = buildItems(list, dir)
      try {
        await send(items)
      } catch (error) {
        if (!isVersionConflict(error)) throw error
        list = await freshSlots()
        items = buildItems(list, dir)
        try {
          await send(items)
        } catch (again) {
          if (!isVersionConflict(again)) throw again
          // 重试后还冲突：点名是哪一台，别让人对着一句泛泛的提示发愣
          const latest = await freshSlots()
          const names = items
            .filter((it) => {
              const s = latest.find((x) => x.id === it.id)
              return s && s.version !== it.expectedVersion
            })
            .map((it) => latest.find((x) => x.id === it.id)?.name)
            .filter((name): name is string => Boolean(name))
          throw Object.assign(new Error('VERSION_CONFLICT'), {
            code: 'VERSION_CONFLICT',
            slotNames: names,
          })
        }
      }
    }

    const setHeading = async (dir: 'from' | 'to') => {
      const rows = moves.filter((m) => m.heading)
      for (const m of rows) {
        const slot = slots().find((x) => x.id === m.id)
        if (!slot) continue
        patchSlots([
          await api.deviceSlot.update(
            {
              id: m.id,
              expectedVersion: slot.version,
              heading: dir === 'to' ? (m.heading?.to ?? null) : (m.heading?.from ?? null),
            },
            ctx(),
          ),
        ])
      }
    }

    const apply = async (dir: 'from' | 'to') => {
      paintSlots(dir === 'to' ? pixels('to') : pixels('from'), floor)
      await placeAt(dir)
      if (moves.some((m) => m.heading)) await setHeading(dir)
      await qc.invalidateQueries({ queryKey: keys.slots(projectId) })
    }

    await exec({
      label: options.label ?? (moves.length === 1 ? '移动设备位' : `移动 ${moves.length} 台设备位`),
      run: () => apply('to'),
      undo: () => apply('from'),
    })
  }

  const moveSlot = async (id: string, from: Pixel | null, to: Pixel) =>
    moveSlots([{ id, from, to }], { label: '设定「您在这里」' })

  return {
    busy,
    canUndo: done.current.length > 0,
    canRedo: undone.current.length > 0,
    undoLabel: done.current.at(-1)?.label,
    redoLabel: undone.current.at(-1)?.label,
    undo,
    redo,
    create,
    update,
    move,
    batch,
    remove,
    moveSlot,
    moveSlots,
  }
}

export type EditorActions = ReturnType<typeof useEditorActions>

/** 底图上传与切片进度（SSE）：返回当前进度；关页重开会从最新状态接着推 */
export async function uploadBasemap(
  spaceId: string,
  file: File,
  onProgress: (p: {
    stage: string | null
    progress: number
    status: string
    error: string | null
  }) => void,
): Promise<BasemapVersion> {
  const version = await api.basemap.upload({ spaceId, file, activate: true }, ctx())
  onProgress({ stage: 'preparing', progress: 0, status: version.status, error: null })
  for await (const p of await api.basemap.progress({ id: version.id })) {
    onProgress(p)
    if (p.status === 'ready' || p.status === 'failed') break
  }
  return api.basemap.get({ id: version.id })
}

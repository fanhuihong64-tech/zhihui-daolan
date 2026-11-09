import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { BasemapVersion, DeviceSlot, I18nText, Poi, PoiIconKey } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import { useCallback, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { keys } from '../../api/queries.ts'
import type { Pixel } from './editor-map.tsx'

/** 写接口都带幂等键：网络重试不会建出两个点位 */
const ctx = () => ({ context: { idempotencyKey: uuidv7() } })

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
export function useEditorActions(projectId: string | undefined, spaceId: string | undefined) {
  const qc = useQueryClient()
  const done = useRef<Command[]>([])
  const undone = useRef<Command[]>([])
  const [, bump] = useState(0)
  const [busy, setBusy] = useState(false)

  const pois = () => qc.getQueryData<Poi[]>(keys.pois(projectId ?? '')) ?? []
  const versionOf = (id: string) => pois().find((p) => p.id === id)?.version ?? 0
  const slots = () => qc.getQueryData<DeviceSlot[]>(keys.slots(projectId)) ?? []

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

  const moveSlot = async (id: string, from: Pixel | null, to: Pixel) => {
    const place = async (pixel: Pixel | null) => {
      const slot = slots().find((s) => s.id === id)
      if (!slot) return
      if (pixel)
        await api.deviceSlot.place(
          {
            items: [
              { id, expectedVersion: slot.version, spaceId: spaceId as string, pixel, floor: 0 },
            ],
          },
          ctx(),
        )
      else await api.deviceSlot.update({ id, expectedVersion: slot.version, position: null }, ctx())
      await qc.invalidateQueries({ queryKey: keys.slots(projectId) })
    }
    await exec({ label: '设定「您在这里」', run: () => place(to), undo: () => place(from) })
  }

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

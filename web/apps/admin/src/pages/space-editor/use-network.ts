import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { DeviceSlot, Poi, RouteNetwork, Space } from '@zhijing/contract'
import {
  addSegment,
  attachToNearest,
  checkGraph,
  DEFAULT_EDGE_ATTRS,
  type EdgeAttrs,
  moveNode,
  type Pt,
  planRoute,
  type RouteEndpoint,
  type RouteGraph,
  type RouteIssue,
  type RoutePlan,
  type RouteScale,
  removeEdges,
  removeNodes,
  resolveAnchor,
  type SnapTarget,
  updateEdges,
  uuidv7,
} from '@zhijing/core'
import { useCallback, useMemo, useRef, useState } from 'react'
import { api } from '../../api/client.ts'

export const networkKeys = { get: (spaceId: string) => ['route-network', spaceId] as const }

const EMPTY: RouteGraph = { nodes: [], edges: [] }

/** 「近乎重合」阈值：与服务端一致（底图长边的 0.15%，至少 4 像素） */
export function nearNodesPx(space: Space | undefined) {
  const w = space?.basemap?.width ?? 0
  const h = space?.basemap?.height ?? 0
  return Math.max(4, Math.round(Math.max(w, h) * 0.0015))
}

function toGraph(n: RouteNetwork): RouteGraph {
  return {
    nodes: n.nodes.map((x) => ({ ...x })),
    edges: n.edges.map(({ lengthPx: _px, lengthM: _m, ...e }) => ({ ...e })),
  }
}

/**
 * 路网编辑状态：整张图放在本地，画路、改属性、删除、挂接都只改本地并入撤销栈（快照），
 * 「保存」时整张提交（version 乐观锁）。检查与试走用 @zhijing/core 的同一套函数实时算。
 */
export function useNetwork(
  space: Space | undefined,
  pois: readonly Poi[],
  slots: readonly DeviceSlot[],
) {
  const qc = useQueryClient()
  const spaceId = space?.id
  const remote = useQuery({
    queryKey: networkKeys.get(spaceId ?? ''),
    queryFn: () => api.routeNetwork.get({ spaceId: spaceId as string }),
    enabled: Boolean(spaceId),
  })
  const [local, setLocal] = useState<{ spaceId: string; graph: RouteGraph } | null>(null)
  const past = useRef<{ label: string; graph: RouteGraph }[]>([])
  const future = useRef<{ label: string; graph: RouteGraph }[]>([])
  const [drawFrom, setDrawFrom] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [, bump] = useState(0)

  const dirty = local !== null && local.spaceId === spaceId
  const graph = dirty ? local.graph : remote.data ? toGraph(remote.data) : EMPTY
  const latest = useRef(graph)
  latest.current = graph

  const apply = useCallback(
    (label: string, fn: (g: RouteGraph) => RouteGraph) => {
      if (!spaceId) return latest.current
      const before = latest.current
      const next = fn(before)
      if (next === before) return before
      past.current.push({ label, graph: before })
      future.current = []
      latest.current = next
      setLocal({ spaceId, graph: next })
      bump((n) => n + 1)
      return next
    },
    [spaceId],
  )

  const undo = () => {
    const step = past.current.pop()
    if (!step || !spaceId) return null
    future.current.push({ label: step.label, graph: latest.current })
    setLocal({ spaceId, graph: step.graph })
    setDrawFrom(null)
    bump((n) => n + 1)
    return step.label
  }
  const redo = () => {
    const step = future.current.pop()
    if (!step || !spaceId) return null
    past.current.push({ label: step.label, graph: latest.current })
    setLocal({ spaceId, graph: step.graph })
    bump((n) => n + 1)
    return step.label
  }

  /** 画路：第一下定起点（吸附到节点或线上），之后每一下连一段，交叉处自动打断 */
  const drawTo = (target: SnapTarget | Pt, attrs: EdgeAttrs = DEFAULT_EDGE_ATTRS) => {
    if (drawFrom && latest.current.nodes.some((n) => n.id === drawFrom)) {
      if ('kind' in target && target.kind === 'node' && target.nodeId === drawFrom) {
        setDrawFrom(null) // 再点一下当前端点：结束这条路
        return
      }
      let end = drawFrom
      apply('画路', (g) => {
        const r = addSegment(g, drawFrom, target, attrs, uuidv7)
        end = r.nodeId
        return r.graph
      })
      setDrawFrom(end)
    } else {
      let start = ''
      apply('画路起点', (g) => {
        const r = resolveAnchor(g, target, uuidv7)
        start = r.nodeId
        return r.graph
      })
      setDrawFrom(start)
    }
  }

  const endDraw = () => {
    // 只落了起点、没连出任何路段的孤点不留
    if (drawFrom) {
      const used = latest.current.edges.some((e) => e.from === drawFrom || e.to === drawFrom)
      const node = latest.current.nodes.find((n) => n.id === drawFrom)
      if (!used && node && !node.poiId && !node.slotId) {
        past.current.pop()
        if (spaceId) {
          const g = {
            ...latest.current,
            nodes: latest.current.nodes.filter((n) => n.id !== drawFrom),
          }
          latest.current = g
          setLocal({ spaceId, graph: g })
        }
      }
    }
    setDrawFrom(null)
  }

  const removeSelected = (edgeIds: ReadonlySet<string>, nodeIds: ReadonlySet<string> = new Set()) =>
    apply(edgeIds.size + nodeIds.size === 1 ? '删除路段' : `删除 ${edgeIds.size} 段路`, (g) =>
      removeNodes(removeEdges(g, edgeIds), nodeIds),
    )

  const setEdgeAttrs = (ids: ReadonlySet<string>, patch: Partial<EdgeAttrs>) =>
    apply('修改路段属性', (g) =>
      updateEdges(g, ids, patch.kind === 'stairs' ? { ...patch, accessible: false } : patch),
    )

  const dragNode = (id: string, to: Pt) => apply('移动节点', (g) => moveNode(g, id, to))

  const placed = useMemo(
    () => slots.filter((s) => s.spaceId === spaceId && s.position),
    [slots, spaceId],
  )
  const activePois = useMemo(() => pois.filter((p) => p.status === 'active'), [pois])

  /** 智能挂接（规则版）：没挂上的点位与设备位连到最近的路 */
  const attachAll = () => {
    const maxSide = Math.max(space?.basemap?.width ?? 0, space?.basemap?.height ?? 0)
    let result: ReturnType<typeof attachToNearest> | null = null
    apply('挂接到最近的路', (g) => {
      result = attachToNearest(
        g,
        [
          ...activePois.map((p) => ({ id: p.id, kind: 'poi' as const, ...p.pixel })),
          ...placed.map((s) => ({
            id: s.id,
            kind: 'slot' as const,
            ...(s.position?.pixel as Pt),
          })),
        ],
        Math.max(60, maxSide * 0.025),
        uuidv7,
      )
      return result.attached.length ? result.graph : g
    })
    return result as unknown as ReturnType<typeof attachToNearest>
  }

  const nearPx = nearNodesPx(space)
  const issues: RouteIssue[] = useMemo(
    () =>
      checkGraph(graph, {
        pois: activePois.map((p) => ({ id: p.id, ...p.pixel })),
        slots: placed.map((s) => ({ id: s.id, ...(s.position?.pixel as Pt) })),
        nearPx,
      }),
    [graph, activePois, placed, nearPx],
  )

  const settings = remote.data?.settings
  const scale: RouteScale = space?.georef?.transform
    ? { georef: space.georef.transform }
    : { metersPerPixel: settings?.metersPerPixel ?? null }

  const plan = (
    from: RouteEndpoint,
    stops: RouteEndpoint[],
    opts: { accessible: boolean; optimizeOrder: boolean },
  ): RoutePlan =>
    planRoute(graph, from, stops, scale, {
      ...opts,
      walkSpeed: settings?.walkSpeed,
      accessibleSpeed: settings?.accessibleSpeed,
      stairsPenalty: settings?.stairsPenalty,
    })

  const save = async () => {
    if (!spaceId) return
    setSaving(true)
    try {
      const saved = await api.routeNetwork.save(
        {
          spaceId,
          expectedVersion: remote.data?.version ?? 0,
          nodes: latest.current.nodes.map((n) => ({
            id: n.id,
            x: Math.round(n.x * 10) / 10,
            y: Math.round(n.y * 10) / 10,
            poiId: n.poiId ?? null,
            slotId: n.slotId ?? null,
          })),
          edges: latest.current.edges.map((e) => ({ ...e, openHours: e.openHours ?? null })),
        },
        { context: { idempotencyKey: uuidv7() } },
      )
      qc.setQueryData(networkKeys.get(spaceId), saved)
      setLocal(null)
      return saved
    } finally {
      setSaving(false)
    }
  }

  const discard = () => {
    setLocal(null)
    past.current = []
    future.current = []
    setDrawFrom(null)
  }

  return {
    loading: remote.isPending,
    error: remote.error,
    network: remote.data,
    graph,
    dirty,
    saving,
    drawFrom,
    issues,
    nearPx,
    scaleKind: remote.data?.scale ?? 'none',
    scale,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
    undoLabel: past.current.at(-1)?.label,
    redoLabel: future.current.at(-1)?.label,
    undo,
    redo,
    drawTo,
    endDraw,
    removeSelected,
    setEdgeAttrs,
    dragNode,
    attachAll,
    plan,
    save,
    discard,
  }
}

export type NetworkState = ReturnType<typeof useNetwork>

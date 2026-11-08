import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { DeviceSlot, Poi, RouteNetwork, Space } from '@zhijing/contract'
import {
  addSegment,
  attachToNearest,
  checkGraph,
  DEFAULT_EDGE_ATTRS,
  danglingEnds,
  defaultMaxSnapPx,
  diffGraph,
  diffSize,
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
  removeNodeHealing,
  removeNodes,
  reportChanged,
  resolveAnchor,
  routesFromOrigin,
  type SnapTarget,
  type TopologyReport,
  topologize,
  UndoHistory,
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
 * 路网编辑状态：整张图放在本地，画路、改属性、删除、挂接都只改本地并入撤销栈（快照，最多 200 步），
 * 「保存」时先结束正在画的线、自动成网（拓扑化，可撤销），再只把改动发给服务端（version 乐观锁）。
 * 检查、试走、路线检查都用 @zhijing/core 的同一套函数实时算（与发布时写进内容包的一致）。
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
  const history = useRef(new UndoHistory<RouteGraph>(200))
  const [drawFrom, setDrawFrom] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [, bump] = useState(0)

  const dirty = local !== null && local.spaceId === spaceId
  // 服务端那份要记住同一个对象：每次渲染都新建会让「跟着路网重算」的地方（路线检查）无限重渲染，地图一直在忙
  const remoteGraph = useMemo(() => (remote.data ? toGraph(remote.data) : EMPTY), [remote.data])
  const graph = dirty ? local.graph : remoteGraph
  const latest = useRef(graph)
  latest.current = graph

  const apply = useCallback(
    (label: string, fn: (g: RouteGraph) => RouteGraph) => {
      if (!spaceId) return latest.current
      const before = latest.current
      const next = fn(before)
      if (next === before) return before
      history.current.push(label, before)
      latest.current = next
      setLocal({ spaceId, graph: next })
      bump((n) => n + 1)
      return next
    },
    [spaceId],
  )

  const undo = () => {
    if (!spaceId) return null
    const step = history.current.undo(latest.current)
    if (!step) return null
    latest.current = step.state
    setLocal({ spaceId, graph: step.state })
    // 撤销画路时，接着从上一段的终点画（起点被撤掉了就结束这条线）
    setDrawFrom((from) => (from && step.state.nodes.some((n) => n.id === from) ? from : null))
    bump((n) => n + 1)
    return step.label
  }
  const redo = () => {
    if (!spaceId) return null
    const step = history.current.redo(latest.current)
    if (!step) return null
    latest.current = step.state
    setLocal({ spaceId, graph: step.state })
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
      apply('加点', (g) => {
        const r = addSegment(g, drawFrom, target, attrs, uuidv7)
        end = r.nodeId
        return r.graph
      })
      setDrawFrom(end)
    } else {
      let start = ''
      apply('加点（起点）', (g) => {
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
        history.current.drop()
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

  /**
   * 删除：只删一个点时，度为 2 的点把两段接成一段（路不断）；其余连同路段一起删。
   * label 由调用方给（删段 / 删整条 / 框选删除），撤销提示里看得懂。
   */
  const removeSelected = (
    edgeIds: ReadonlySet<string>,
    nodeIds: ReadonlySet<string> = new Set(),
    label?: string,
  ) =>
    apply(
      label ??
        (nodeIds.size && !edgeIds.size
          ? nodeIds.size === 1
            ? '删点'
            : `删除 ${nodeIds.size} 个点`
          : edgeIds.size === 1
            ? '删段'
            : `删除 ${edgeIds.size} 段路`),
      (g) => {
        if (!edgeIds.size && nodeIds.size === 1)
          return removeNodeHealing(g, [...nodeIds][0] as string)
        return removeNodes(removeEdges(g, edgeIds), nodeIds)
      },
    )

  const setEdgeAttrs = (ids: ReadonlySet<string>, patch: Partial<EdgeAttrs>) =>
    apply('修改路段属性', (g) =>
      updateEdges(g, ids, patch.kind === 'stairs' ? { ...patch, accessible: false } : patch),
    )

  const dragNode = (id: string, to: Pt) => apply('移点', (g) => moveNode(g, id, to))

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

  /**
   * 保存：① 结束正在画的线（不让橡皮筋线跟着鼠标或连到别处）② 自动成网（合并重合点、打断交叉与 T 形、
   * 去重、合并共线），作为一步可撤销的「自动成网」③ 只把和服务端不同的部分发过去。
   * 保存过程中继续编辑不会丢：只有画面还是发出去的那张时才清掉本地副本。
   */
  const save = async (): Promise<{ changed: number; report: TopologyReport } | undefined> => {
    if (!spaceId) return
    endDraw()
    const topo = topologize(latest.current, {
      tolerancePx: Math.max(2, Math.round(nearPx / 2)),
      // 手点出来的折线很少正好共线：1° 以内才并，免得把有意的轻微转折抹平
      collinearDeg: 1,
      newId: uuidv7,
    })
    if (reportChanged(topo.report)) apply('自动成网', () => topo.graph)
    const target = latest.current
    const base = remote.data ? toGraph(remote.data) : EMPTY
    const diff = diffGraph(base, target)
    const changed = diffSize(diff)
    if (!changed && remote.data?.version) {
      setLocal(null)
      return { changed, report: topo.report }
    }
    setSaving(true)
    try {
      const node = (n: RouteGraph['nodes'][number]) => ({
        id: n.id,
        x: n.x,
        y: n.y,
        poiId: n.poiId ?? null,
        slotId: n.slotId ?? null,
      })
      const saved = await api.routeNetwork.patch(
        {
          spaceId,
          expectedVersion: remote.data?.version ?? 0,
          upsertNodes: diff.upsertNodes.map(node),
          upsertEdges: diff.upsertEdges.map(({ lengthM: _m, ...e }) => ({
            ...e,
            openHours: e.openHours ?? null,
          })),
          deleteNodeIds: diff.deleteNodeIds,
          deleteEdgeIds: diff.deleteEdgeIds,
        },
        { context: { idempotencyKey: uuidv7() } },
      )
      qc.setQueryData(networkKeys.get(spaceId), saved)
      if (latest.current === target) setLocal(null)
      return { changed, report: topo.report }
    } finally {
      setSaving(false)
    }
  }

  const discard = () => {
    setLocal(null)
    history.current.clear()
    setDrawFrom(null)
  }

  /** 路线检查：一台设备到全部（启用的）点位，与发布写进内容包的同一个函数（含未保存的修改） */
  const slotRoutes = (slotId: string) => {
    const s = placed.find((x) => x.id === slotId)
    const at = s?.position?.pixel
    if (!s || !at) return null
    return routesFromOrigin(
      graph,
      { slotId: s.id, x: at.x, y: at.y },
      activePois.map((p) => ({ poiId: p.id, ...p.pixel })),
      scale,
      {
        walkSpeed: settings?.walkSpeed,
        accessibleSpeed: settings?.accessibleSpeed,
        stairsPenalty: settings?.stairsPenalty,
        maxSnapPx: defaultMaxSnapPx(space?.basemap?.width ?? 0, space?.basemap?.height ?? 0),
      },
    )
  }

  /** 地图上的提醒：悬空端点（离别的路很近却没连上）、孤立段 */
  const marks = useMemo(
    () => ({
      danglingNodeIds: danglingEnds(graph, nearPx * 3),
      isolatedEdgeIds: issues.flatMap((i) => (i.kind === 'isolated' ? i.edgeIds : [])),
    }),
    [graph, issues, nearPx],
  )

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
    canUndo: history.current.canUndo,
    canRedo: history.current.canRedo,
    undoLabel: history.current.undoLabel,
    redoLabel: history.current.redoLabel,
    marks,
    slotRoutes,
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

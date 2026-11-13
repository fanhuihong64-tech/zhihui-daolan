/**
 * 设备位 → 全部点位的路线预计算（第三轮 route-engine）。发布时服务端跑一次，写进内容包设备层
 * （devices/<设备位>.json 的 routes），终端直接画；后台「路线检查」也用它，结果两边一致。
 *
 * 没挂上路网的点位 / 设备位不需要手工挂接：按「垂足」临时接到最近的路上（虚拟节点，不入库）：
 *   最近路段上的垂足处插入虚拟路口，再从点位位置连一小段步道到垂足。离路超过 maxSnapPx 的算到不了。
 *
 * B3-3 引擎升级：
 * - 点位挂接与设备位无关，`prepareOriginRouting` 每个「路网版本 + 点位集合」只算一次，结果可缓存；
 *   每台设备只额外挂接它自己（`routesFromPrepared`）。
 * - 入口节点坐标是派生值：设备位挪了，先在内存里按新坐标重挂（reattachAnchor），单点路线立刻从新位置出发。
 * - 一对多改单源 Dijkstra（一次出堆全部目标）：不再对每个点位各跑一次 A*。
 */
import {
  attachToNearest,
  DEFAULT_ACCESSIBLE_SPEED,
  DEFAULT_WALK_SPEED,
  edgeLengthPx,
  indexNodes,
  pathOf,
  prepareRouting,
  type RouteEdge,
  type RouteGraph,
  type RouteOptions,
  type RouteScale,
  type RoutingGraph,
  reattachAnchor,
  singleSource,
} from './route-graph.js'

export interface PrecomputeTarget {
  poiId: string
  x: number
  y: number
}

export interface PrecomputedRoute {
  poiId: string
  reachable: boolean
  /** 到不了的原因：起点 / 终点离路太远（没接上路网），或路不通 */
  reason?: 'origin_off_network' | 'target_off_network' | 'no_path'
  /** 折线（底图像素，含起点与终点）：[x0, y0, x1, y1, …] */
  path: number[]
  /** 米；没有尺度时为 null */
  meters: number | null
  /** 步行分钟（向上取整，至少 1）；没有尺度时为 null */
  minutes: number | null
  lengthPx: number
  hasStairs: boolean
}

export interface PrecomputeResult {
  routes: PrecomputedRoute[]
  /** 起点自己是否接上了路网（挂接或垂足吸附） */
  originOnNetwork: boolean
  unit: 'm' | 'px'
  /** 起点在路网里的入口节点（设备层 routeOrigin.anchorNodeId 用；没接上时为 null） */
  originNodeId: string | null
}

const VIRTUAL = 'v~'
const RATIO = Symbol('metersPerPixel')
const round1 = (v: number) => Math.round(v * 10) / 10

export type PrecomputeOptions = RouteOptions & {
  /** 垂足吸附的最大距离（原图像素） */
  maxSnapPx: number
  /** 入口节点离设备位不超过它就算没漂移（默认 0：位置有变化就按新坐标重挂） */
  originNearPx?: number
}

/** 预处理好的「到全部点位」路线环境：同一张路网 + 同一批点位只算一次，可跨设备复用 */
export interface PreparedOriginRouting {
  /** 已把点位挂上路网的图（边上带内部米数比例，供每台设备重挂后重算米数） */
  graph: RouteGraph
  /** 点位 → 路网节点 */
  targetNode: Map<string, string>
  /** 点位的原始顺序（结果按它给出，没接上的也要有一条 target_off_network） */
  targets: readonly PrecomputeTarget[]
  /** 路段自带米数模式（内容包）：新拆出的边要按每像素米数重新分摊 */
  perEdge: boolean
  globalRatio: number
  scale: RouteScale
  options: PrecomputeOptions
  /** 虚拟节点 ID（与已有节点不冲突；同一次预计算内递增） */
  nextId: () => string
}

/**
 * 准备点位挂接（B3-3 D②）：结果与设备位无关，按「路网版本 + 点位集合」缓存，
 * 每台设备只再挂自己那一个（见 routesFromPrepared）。
 */
export function prepareOriginRouting(
  graph: RouteGraph,
  targets: readonly PrecomputeTarget[],
  scale: RouteScale,
  options: PrecomputeOptions,
): PreparedOriginRouting {
  let seq = 0
  const vid = () => `${VIRTUAL}${++seq}`
  const perEdge =
    Boolean(scale.edgeMeters) && graph.edges.every((e) => typeof e.lengthM === 'number')
  let base = graph
  let globalRatio = 0
  if (perEdge) {
    const nodes = indexNodes(graph)
    let meters = 0
    let px = 0
    base = {
      nodes: graph.nodes,
      edges: graph.edges.map((e) => {
        const l = edgeLengthPx(e, nodes)
        meters += e.lengthM as number
        px += l
        return { ...e, [RATIO]: l > 0 ? (e.lengthM as number) / l : 0 }
      }),
    }
    globalRatio = px > 0 ? meters / px : 0
  }
  const attached = attachToNearest(
    base,
    targets.map((t) => ({ id: t.poiId, kind: 'poi' as const, x: t.x, y: t.y })),
    options.maxSnapPx,
    vid,
  )
  const targetNode = new Map<string, string>()
  for (const n of attached.graph.nodes) if (n.poiId) targetNode.set(n.poiId, n.id)
  return {
    graph: attached.graph,
    targetNode,
    targets,
    perEdge,
    globalRatio,
    scale,
    options,
    nextId: vid,
  }
}

/** 内容包模式：拆边 / 新短线的米数按每像素米数重新分摊，不能照抄整段的米数 */
function materializeMeters(graph: RouteGraph, perEdge: boolean, globalRatio: number): RouteGraph {
  if (!perEdge) return graph
  const nodes = indexNodes(graph)
  return {
    nodes: graph.nodes,
    edges: graph.edges.map((e) => {
      const r = (e as RouteEdge & { [RATIO]?: number })[RATIO] ?? globalRatio
      return { ...e, lengthM: r * edgeLengthPx(e, nodes) }
    }),
  }
}

/**
 * 从一个设备位出发到每个点位的最短路线（用 prepareOriginRouting 的结果）。
 * 起点若漂移（设备位挪过），先在内存里按新坐标重挂，不入库。
 */
export function routesFromPrepared(
  prepared: PreparedOriginRouting,
  origin: { slotId: string; x: number; y: number },
): PrecomputeResult {
  const options = prepared.options
  const anchored = reattachAnchor(
    prepared.graph,
    { id: origin.slotId, kind: 'slot', x: origin.x, y: origin.y },
    {
      maxDistancePx: options.maxSnapPx,
      nearPx: options.originNearPx ?? 0,
      newId: prepared.nextId,
    },
  )
  const graph = anchored.skipped ? prepared.graph : anchored.graph
  const start = anchored.skipped ? null : anchored.entryNodeId
  const virt = materializeMeters(graph, prepared.perEdge, prepared.globalRatio)
  const rg: RoutingGraph = prepareRouting(virt, prepared.scale, options)
  const speed = options.accessible
    ? (options.accessibleSpeed ?? DEFAULT_ACCESSIBLE_SPEED)
    : (options.walkSpeed ?? DEFAULT_WALK_SPEED)
  const targetIds: string[] = []
  for (const nodeId of prepared.targetNode.values())
    if (rg.index.has(nodeId)) targetIds.push(nodeId)
  const ss = start ? singleSource(rg, start, targetIds) : null
  const startIdx = start === undefined || start === null ? undefined : rg.index.get(start)
  const routes = prepared.targets.map((target): PrecomputedRoute => {
    const poiId = target.poiId
    const off = (reason: NonNullable<PrecomputedRoute['reason']>): PrecomputedRoute => ({
      poiId,
      reachable: false,
      reason,
      path: [],
      meters: null,
      minutes: null,
      lengthPx: 0,
      hasStairs: false,
    })
    if (!ss || startIdx === undefined) return off('origin_off_network')
    const goalId = prepared.targetNode.get(poiId)
    if (!goalId) return off('target_off_network')
    const goal = rg.index.get(goalId)
    if (goal === undefined) return off('target_off_network')
    const cost = ss.dist[goal] as number
    if (!Number.isFinite(cost)) return off('no_path')
    const p = pathOf(rg, startIdx, goal, cost, ss.prevArc)
    const path: number[] = []
    let lengthPx = 0
    for (let i = 0; i < p.points.length; i++) {
      const [x, y] = p.points[i] as [number, number]
      const px = path.at(-2)
      const py = path.at(-1)
      if (px !== undefined && py !== undefined) {
        const d = Math.hypot(x - px, y - py)
        if (d < 0.05) continue
        lengthPx += d
      }
      path.push(round1(x), round1(y))
    }
    const meters = rg.unit === 'm' ? Math.round(p.length * 10) / 10 : null
    return {
      poiId,
      reachable: true,
      path,
      meters,
      minutes: meters === null ? null : Math.max(1, Math.ceil(meters / speed / 60)),
      lengthPx: Math.round(lengthPx * 10) / 10,
      hasStairs: p.hasStairs,
    }
  })
  return {
    routes,
    originOnNetwork: start !== null,
    unit: rg.unit,
    originNodeId: start,
  }
}

/**
 * 从一个设备位出发到每个点位的最短路线（一次性版本）。需要给多台设备算时用
 * prepareOriginRouting + routesFromPrepared，点位挂接只算一次。
 * @param origin 设备位（「您在这里」）：已挂接的按挂接节点，漂移的按新坐标重挂，没挂的按垂足吸附
 * @param maxSnapPx 垂足吸附的最大距离（原图像素），超过算没接上
 */
export function routesFromOrigin(
  graph: RouteGraph,
  origin: { slotId: string; x: number; y: number },
  targets: readonly PrecomputeTarget[],
  scale: RouteScale,
  options: PrecomputeOptions,
): PrecomputeResult {
  return routesFromPrepared(prepareOriginRouting(graph, targets, scale, options), origin)
}

/** 垂足吸附的默认最大距离：底图长边的 3%，至少 60 像素（与编辑器「挂到最近的路」一致量级） */
export function defaultMaxSnapPx(width: number, height: number) {
  return Math.max(60, Math.round(Math.max(width, height) * 0.03))
}

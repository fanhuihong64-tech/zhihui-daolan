/**
 * 设备位 → 全部点位的路线预计算（第三轮 route-engine）。发布时服务端跑一次，写进内容包设备层
 * （devices/<设备位>.json 的 routes），终端直接画；后台「路线检查」也用它，结果两边一致。
 *
 * 没挂上路网的点位 / 设备位不需要手工挂接：按「垂足」临时接到最近的路上（虚拟节点，不入库）：
 *   最近路段上的垂足处插入虚拟路口，再从点位位置连一小段步道到垂足。离路超过 maxSnapPx 的算到不了。
 * 寻路是 A*（启发 = 直线像素 × 每像素最小代价，可采纳），长度按配准 / 比例尺换成米，用时按步行速度。
 */
import {
  attachToNearest,
  DEFAULT_ACCESSIBLE_SPEED,
  DEFAULT_WALK_SPEED,
  edgeLengthPx,
  findPath,
  indexNodes,
  prepareRouting,
  type RouteEdge,
  type RouteGraph,
  type RouteOptions,
  type RouteScale,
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
}

const VIRTUAL = 'v~'
const RATIO = Symbol('metersPerPixel')
const round1 = (v: number) => Math.round(v * 10) / 10

/**
 * 从一个设备位出发到每个点位的最短路线。
 * @param origin 设备位（「您在这里」）：已挂接的按挂接节点，没挂的按垂足吸附
 * @param maxSnapPx 垂足吸附的最大距离（原图像素），超过算没接上
 */
export function routesFromOrigin(
  graph: RouteGraph,
  origin: { slotId: string; x: number; y: number },
  targets: readonly PrecomputeTarget[],
  scale: RouteScale,
  options: RouteOptions & { maxSnapPx: number },
): PrecomputeResult {
  let seq = 0
  const vid = () => `${VIRTUAL}${++seq}`
  // 内容包的路段自带米数（edgeMeters）：拆边与接路的小段要按「每像素米数」重新分摊，不能照抄整段的米数
  const perEdge = scale.edgeMeters && graph.edges.every((e) => typeof e.lengthM === 'number')
  let base = graph
  let global = 0
  if (perEdge) {
    const nodes = indexNodes(graph)
    let m = 0
    let px = 0
    base = {
      nodes: graph.nodes,
      edges: graph.edges.map((e) => {
        const l = edgeLengthPx(e, nodes)
        m += e.lengthM as number
        px += l
        return { ...e, [RATIO]: l > 0 ? (e.lengthM as number) / l : 0 }
      }),
    }
    global = px > 0 ? m / px : 0
  }
  const attachedGraph = attachToNearest(
    base,
    [
      { id: origin.slotId, kind: 'slot', x: origin.x, y: origin.y },
      ...targets.map((t) => ({ id: t.poiId, kind: 'poi' as const, x: t.x, y: t.y })),
    ],
    options.maxSnapPx,
    vid,
  ).graph
  let virt = attachedGraph
  if (perEdge) {
    const nodes = indexNodes(attachedGraph)
    virt = {
      nodes: attachedGraph.nodes,
      edges: attachedGraph.edges.map((e) => {
        const r = (e as RouteEdge & { [RATIO]?: number })[RATIO] ?? global
        return { ...e, lengthM: r * edgeLengthPx(e, nodes) }
      }),
    }
  }
  const nodeOf = new Map<string, string>()
  let start: string | null = null
  for (const n of virt.nodes) {
    if (n.poiId) nodeOf.set(n.poiId, n.id)
    if (n.slotId === origin.slotId) start = n.id
  }
  const rg = prepareRouting(virt, scale, options)
  const speed = options.accessible
    ? (options.accessibleSpeed ?? DEFAULT_ACCESSIBLE_SPEED)
    : (options.walkSpeed ?? DEFAULT_WALK_SPEED)
  const routes = targets.map((t): PrecomputedRoute => {
    const off = (reason: PrecomputedRoute['reason']): PrecomputedRoute => ({
      poiId: t.poiId,
      reachable: false,
      reason: reason as NonNullable<PrecomputedRoute['reason']>,
      path: [],
      meters: null,
      minutes: null,
      lengthPx: 0,
      hasStairs: false,
    })
    if (!start) return off('origin_off_network')
    const goal = nodeOf.get(t.poiId)
    if (!goal) return off('target_off_network')
    const p = findPath(rg, start, goal)
    if (!p) return off('no_path')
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
      poiId: t.poiId,
      reachable: true,
      path,
      meters,
      minutes: meters === null ? null : Math.max(1, Math.ceil(meters / speed / 60)),
      lengthPx: Math.round(lengthPx * 10) / 10,
      hasStairs: p.hasStairs,
    }
  })
  return { routes, originOnNetwork: start !== null, unit: rg.unit }
}

/** 垂足吸附的默认最大距离：底图长边的 3%，至少 60 像素（与编辑器「挂到最近的路」一致量级） */
export function defaultMaxSnapPx(width: number, height: number) {
  return Math.max(60, Math.round(Math.max(width, height) * 0.03))
}

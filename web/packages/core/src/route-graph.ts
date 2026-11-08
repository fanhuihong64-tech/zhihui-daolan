/**
 * 路网（M2 I3）：节点 / 边图的编辑几何、规则检查与寻路。纯函数，后台编辑器、服务端与终端共用同一套逻辑；
 * 终端 Kotlin 端按 docs/路网与寻路.md 的移植说明照抄，并用 test/route-graph.test.ts 的测试向量校验。
 *
 * 坐标一律是底图像素（原点左上，y 向下）。边是两节点之间的直线段；一条弯路 = 一串度为 2 的节点。
 * 长度：空间已配准时按配准变换换算成米（各向异性也对）；未配准时用路网设置的「每像素米数」；都没有时只有像素。
 */
import type { GeorefTransform } from './basemap.js'

export type RouteEdgeKind = 'walkway' | 'road' | 'stairs' | 'ramp'

export const ROUTE_EDGE_KINDS: readonly RouteEdgeKind[] = ['walkway', 'road', 'stairs', 'ramp']

export interface RouteNode {
  id: string
  x: number
  y: number
  /** 挂接的点位：这个节点就是该点位在路网上的入口 */
  poiId?: string | null
  /** 挂接的设备位（「您在这里」的出发点） */
  slotId?: string | null
}

export interface RouteEdge {
  id: string
  from: string
  to: string
  kind: RouteEdgeKind
  /** 无障碍可通行（轮椅、婴儿车）。台阶一律不可通行，不看这个字段 */
  accessible: boolean
  /** 单向：只能从 from 走到 to */
  oneway: boolean
  /** 通行时段（当地时间 HH:MM），为空表示全天 */
  openHours?: { from: string; to: string } | null
  /** 保存时算好的米数（内容包 routes.json 的 lengthMeters）；RouteScale.edgeMeters 为真时寻路直接用它 */
  lengthM?: number | null
}

export interface RouteGraph {
  nodes: RouteNode[]
  edges: RouteEdge[]
}

export interface Pt {
  x: number
  y: number
}

/** 路网的长度尺度：配准变换优先，其次手填的每像素米数 */
export interface RouteScale {
  georef?: GeorefTransform | null
  metersPerPixel?: number | null
  /**
   * 用路段自带的 lengthM（终端与扫码带走读内容包时）：每条路段都有米数才按米，否则整张按像素。
   * 与终端 Kotlin 端（RouteGraph.kt）同一规则。
   */
  edgeMeters?: boolean
}

export type IdGen = () => string

// ───────────────────────── 几何 ─────────────────────────

export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)

/** 点到线段的最近点与参数 t（0 = a，1 = b） */
export function projectOnSegment(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
  const q = { x: a.x + t * dx, y: a.y + t * dy }
  return { t, point: q, distance: dist(p, q) }
}

/** 两线段的内部交点（不含端点附近 eps 像素以内的相交） */
export function segmentIntersection(a: Pt, b: Pt, c: Pt, d: Pt, eps = 1e-6) {
  const r = { x: b.x - a.x, y: b.y - a.y }
  const s = { x: d.x - c.x, y: d.y - c.y }
  const den = r.x * s.y - r.y * s.x
  if (Math.abs(den) < 1e-12) return null // 平行或共线：不自动打断
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den
  if (t <= eps || t >= 1 - eps || u <= eps || u >= 1 - eps) return null
  return { t, u, point: { x: a.x + t * r.x, y: a.y + t * r.y } }
}

/** 像素位移 → 地面米数；没有尺度时返回 null */
export function pixelDeltaMeters(dx: number, dy: number, scale: RouteScale): number | null {
  const t = scale.georef
  if (t) {
    const [a, b, , d, e] = t.matrix
    return Math.hypot(a * dx + b * dy, d * dx + e * dy)
  }
  if (scale.metersPerPixel && scale.metersPerPixel > 0)
    return Math.hypot(dx, dy) * scale.metersPerPixel
  return null
}

export function indexNodes(graph: RouteGraph) {
  return new Map(graph.nodes.map((n) => [n.id, n] as const))
}

export function edgeLengthPx(edge: RouteEdge, nodes: Map<string, RouteNode>) {
  const a = nodes.get(edge.from)
  const b = nodes.get(edge.to)
  return a && b ? dist(a, b) : 0
}

export function edgeLengthMeters(
  edge: RouteEdge,
  nodes: Map<string, RouteNode>,
  scale: RouteScale,
) {
  const a = nodes.get(edge.from)
  const b = nodes.get(edge.to)
  if (!a || !b) return null
  return pixelDeltaMeters(b.x - a.x, b.y - a.y, scale)
}

export const isEdgeAccessible = (e: RouteEdge) => e.kind !== 'stairs' && e.accessible

// ───────────────────────── 吸附与编辑 ─────────────────────────

export type SnapTarget =
  | { kind: 'node'; nodeId: string; point: Pt; distance: number }
  | { kind: 'edge'; edgeId: string; point: Pt; t: number; distance: number }

/**
 * 吸附（原图像素半径；编辑器把屏幕像素换算过来：节点 12 屏幕像素、线段 8 屏幕像素）。
 * 节点优先于线段；线段吸附点若离端点不到 nodeRadius，按节点算（避免拆出极短的边）。
 */
export function snapToGraph(
  graph: RouteGraph,
  p: Pt,
  radius: { node: number; edge: number },
  exclude: ReadonlySet<string> = new Set(),
): SnapTarget | null {
  let best: SnapTarget | null = null
  for (const n of graph.nodes) {
    if (exclude.has(n.id)) continue
    const d = dist(p, n)
    if (d <= radius.node && (!best || d < best.distance))
      best = { kind: 'node', nodeId: n.id, point: { x: n.x, y: n.y }, distance: d }
  }
  if (best) return best
  const nodes = indexNodes(graph)
  for (const e of graph.edges) {
    if (exclude.has(e.from) || exclude.has(e.to)) continue
    const a = nodes.get(e.from)
    const b = nodes.get(e.to)
    if (!a || !b) continue
    const pr = projectOnSegment(p, a, b)
    if (pr.distance > radius.edge || (best && pr.distance >= best.distance)) continue
    if (dist(pr.point, a) <= radius.node)
      best = { kind: 'node', nodeId: a.id, point: { x: a.x, y: a.y }, distance: pr.distance }
    else if (dist(pr.point, b) <= radius.node)
      best = { kind: 'node', nodeId: b.id, point: { x: b.x, y: b.y }, distance: pr.distance }
    else best = { kind: 'edge', edgeId: e.id, point: pr.point, t: pr.t, distance: pr.distance }
  }
  return best
}

/** 在边上插入节点：原边变成 from→新节点，新边 新节点→to，属性照抄（单向方向不变） */
export function splitEdge(
  graph: RouteGraph,
  edgeId: string,
  point: Pt,
  newId: IdGen,
): { graph: RouteGraph; nodeId: string } {
  const edge = graph.edges.find((e) => e.id === edgeId)
  if (!edge) throw new Error(`没有这条边：${edgeId}`)
  const node: RouteNode = { id: newId(), x: point.x, y: point.y }
  const second: RouteEdge = { ...edge, id: newId(), from: node.id, to: edge.to }
  return {
    nodeId: node.id,
    graph: {
      nodes: [...graph.nodes, node],
      edges: graph.edges.flatMap((e) => (e.id === edgeId ? [{ ...e, to: node.id }, second] : [e])),
    },
  }
}

export type EdgeAttrs = Omit<RouteEdge, 'id' | 'from' | 'to'>

export const DEFAULT_EDGE_ATTRS: EdgeAttrs = {
  kind: 'walkway',
  accessible: true,
  oneway: false,
  openHours: null,
}

/** 把吸附结果或自由点落成一个节点（必要时拆边） */
export function resolveAnchor(
  graph: RouteGraph,
  anchor: SnapTarget | Pt,
  newId: IdGen,
): { graph: RouteGraph; nodeId: string } {
  if ('kind' in anchor) {
    if (anchor.kind === 'node') return { graph, nodeId: anchor.nodeId }
    return splitEdge(graph, anchor.edgeId, anchor.point, newId)
  }
  const node: RouteNode = { id: newId(), x: anchor.x, y: anchor.y }
  return { graph: { ...graph, nodes: [...graph.nodes, node] }, nodeId: node.id }
}

/**
 * 画一段路：从节点 fromId 到 to（吸附结果或自由点）。新线段与已有边交叉处自动打断两者并共用交点节点。
 * 返回新图、终点节点与新建的边。起终点相同或线段为零长度时不建边。
 */
export function addSegment(
  graph: RouteGraph,
  fromId: string,
  to: SnapTarget | Pt,
  attrs: EdgeAttrs,
  newId: IdGen,
): { graph: RouteGraph; nodeId: string; edgeIds: string[] } {
  const end = resolveAnchor(graph, to, newId)
  let g = end.graph
  const nodes = indexNodes(g)
  const a = nodes.get(fromId)
  const b = nodes.get(end.nodeId)
  if (!a || !b || a.id === b.id || dist(a, b) < 1e-9)
    return { graph: g, nodeId: end.nodeId, edgeIds: [] }
  // 交叉：与不共享端点的边求内部交点，按沿新线段的距离排序
  const crossings: { t: number; edgeId: string; point: Pt }[] = []
  for (const e of g.edges) {
    if ([e.from, e.to].some((id) => id === a.id || id === b.id)) continue
    const c = nodes.get(e.from)
    const d = nodes.get(e.to)
    if (!c || !d) continue
    const hit = segmentIntersection(a, b, c, d)
    if (hit) crossings.push({ t: hit.t, edgeId: e.id, point: hit.point })
  }
  crossings.sort((p, q) => p.t - q.t)
  const chain = [a.id]
  for (const c of crossings) {
    const split = splitEdge(g, c.edgeId, c.point, newId)
    g = split.graph
    chain.push(split.nodeId)
  }
  chain.push(b.id)
  const edgeIds: string[] = []
  const added: RouteEdge[] = []
  for (let i = 0; i < chain.length - 1; i++) {
    const id = newId()
    edgeIds.push(id)
    added.push({ ...attrs, id, from: chain[i] as string, to: chain[i + 1] as string })
  }
  return { graph: { ...g, edges: [...g.edges, ...added] }, nodeId: b.id, edgeIds }
}

/** 删除边；随之变成孤点且没挂接点位 / 设备位的节点一起删 */
export function removeEdges(graph: RouteGraph, ids: ReadonlySet<string>): RouteGraph {
  const edges = graph.edges.filter((e) => !ids.has(e.id))
  const used = new Set(edges.flatMap((e) => [e.from, e.to]))
  return {
    edges,
    nodes: graph.nodes.filter((n) => used.has(n.id) || n.poiId || n.slotId),
  }
}

/** 删除节点与它的全部边（再清理孤点） */
export function removeNodes(graph: RouteGraph, ids: ReadonlySet<string>): RouteGraph {
  const edges = new Set(
    graph.edges.filter((e) => ids.has(e.from) || ids.has(e.to)).map((e) => e.id),
  )
  const g = removeEdges(graph, edges)
  return { ...g, nodes: g.nodes.filter((n) => !ids.has(n.id)) }
}

/** 移动节点（与之相连的边跟着动） */
export function moveNode(graph: RouteGraph, id: string, to: Pt): RouteGraph {
  return { ...graph, nodes: graph.nodes.map((n) => (n.id === id ? { ...n, x: to.x, y: to.y } : n)) }
}

export function updateEdges(
  graph: RouteGraph,
  ids: ReadonlySet<string>,
  patch: Partial<EdgeAttrs>,
): RouteGraph {
  return { ...graph, edges: graph.edges.map((e) => (ids.has(e.id) ? { ...e, ...patch } : e)) }
}

export interface AttachTarget {
  id: string
  kind: 'poi' | 'slot'
  x: number
  y: number
}

export interface AttachResult {
  graph: RouteGraph
  attached: { id: string; kind: 'poi' | 'slot'; distancePx: number }[]
  /** 离路网太远（超过 maxDistancePx）或路网为空，没挂上 */
  skipped: { id: string; kind: 'poi' | 'slot'; distancePx: number | null }[]
}

/**
 * 智能挂接（规则版）：没挂上路网的点位 / 设备位，找最近的边做垂足（必要时拆边），
 * 在点位处放一个入口节点，再用一段步道连到垂足；离路不到 1 像素时垂足节点本身就是入口。
 */
export function attachToNearest(
  graph: RouteGraph,
  targets: readonly AttachTarget[],
  maxDistancePx: number,
  newId: IdGen,
): AttachResult {
  let g = graph
  const attached: AttachResult['attached'] = []
  const skipped: AttachResult['skipped'] = []
  const has = (t: AttachTarget) =>
    g.nodes.some((n) => (t.kind === 'poi' ? n.poiId === t.id : n.slotId === t.id))
  for (const t of targets) {
    if (has(t)) continue
    const anchor = snapToGraph(g, t, { node: 0.5, edge: maxDistancePx })
    if (!anchor) {
      skipped.push({ id: t.id, kind: t.kind, distancePx: nearestEdgeDistance(g, t) })
      continue
    }
    const link = (node: RouteNode): RouteNode =>
      t.kind === 'poi' ? { ...node, poiId: t.id } : { ...node, slotId: t.id }
    if (anchor.distance < 1) {
      const r = resolveAnchor(g, anchor, newId)
      g = { ...r.graph, nodes: r.graph.nodes.map((n) => (n.id === r.nodeId ? link(n) : n)) }
    } else {
      const entry: RouteNode = link({ id: newId(), x: t.x, y: t.y })
      const r = resolveAnchor({ ...g, nodes: [...g.nodes, entry] }, anchor, newId)
      g = {
        ...r.graph,
        edges: [
          ...r.graph.edges,
          { ...DEFAULT_EDGE_ATTRS, id: newId(), from: entry.id, to: r.nodeId },
        ],
      }
    }
    attached.push({ id: t.id, kind: t.kind, distancePx: Math.round(anchor.distance) })
  }
  return { graph: g, attached, skipped }
}

function nearestEdgeDistance(graph: RouteGraph, p: Pt) {
  const nodes = indexNodes(graph)
  let best: number | null = null
  for (const e of graph.edges) {
    const a = nodes.get(e.from)
    const b = nodes.get(e.to)
    if (!a || !b) continue
    const d = projectOnSegment(p, a, b).distance
    if (best === null || d < best) best = d
  }
  return best === null ? null : Math.round(best)
}

// ───────────────────────── 规则检查 ─────────────────────────

export type RouteIssue =
  | { kind: 'isolated'; nodeIds: string[]; edgeIds: string[]; at: Pt }
  | { kind: 'unattached_poi'; poiId: string; at: Pt }
  | { kind: 'unattached_slot'; slotId: string; at: Pt }
  | { kind: 'unreachable_poi'; poiId: string; at: Pt }
  | { kind: 'unreachable_slot'; slotId: string; at: Pt }
  | { kind: 'near_nodes'; nodeIds: [string, string]; at: Pt; distancePx: number }
  | { kind: 'dead_end'; nodeId: string; at: Pt }
  | { kind: 'broken_edge'; edgeId: string }

/** 问题严重度：error 必须处理才能寻路；warning 建议处理；hint 只是提醒（断头路可能本来就是尽头） */
export function issueSeverity(issue: RouteIssue): 'error' | 'warning' | 'hint' {
  switch (issue.kind) {
    case 'broken_edge':
    case 'unreachable_poi':
    case 'unreachable_slot':
      return 'error'
    case 'isolated':
    case 'unattached_poi':
    case 'unattached_slot':
    case 'near_nodes':
      return 'warning'
    default:
      return 'hint'
  }
}

/** 连通分量（无向；单向边也算连通，方向问题由寻路报告） */
export function components(graph: RouteGraph): string[][] {
  const adj = new Map<string, string[]>(graph.nodes.map((n) => [n.id, []]))
  for (const e of graph.edges) {
    adj.get(e.from)?.push(e.to)
    adj.get(e.to)?.push(e.from)
  }
  const seen = new Set<string>()
  const out: string[][] = []
  for (const n of graph.nodes) {
    if (seen.has(n.id)) continue
    const comp: string[] = []
    const stack = [n.id]
    seen.add(n.id)
    while (stack.length) {
      const id = stack.pop() as string
      comp.push(id)
      for (const m of adj.get(id) ?? [])
        if (!seen.has(m)) {
          seen.add(m)
          stack.push(m)
        }
    }
    out.push(comp)
  }
  return out.sort((a, b) => b.length - a.length)
}

/**
 * 路网检查（规则版，保存前在编辑器里实时跑，服务端 routeNetwork.check 跑同一个函数）：
 * - isolated：不在最大连通片上的路段（孤岛）
 * - unattached_*：点位 / 设备位没挂上路网；unreachable_*：挂上了但不在主路网上
 * - near_nodes：两个节点距离 < nearPx 却没连在一起（多半是想连没连上）
 * - dead_end：度为 1 且没挂接任何东西的节点（断头路，可能是有意的）
 */
export function checkGraph(
  graph: RouteGraph,
  context: {
    pois?: readonly { id: string; x: number; y: number }[]
    slots?: readonly { id: string; x: number; y: number }[]
    nearPx?: number
  } = {},
): RouteIssue[] {
  const issues: RouteIssue[] = []
  const nodes = indexNodes(graph)
  const valid = graph.edges.filter((e) => {
    const ok = nodes.has(e.from) && nodes.has(e.to) && e.from !== e.to
    if (!ok) issues.push({ kind: 'broken_edge', edgeId: e.id })
    return ok
  })
  const g = { nodes: graph.nodes, edges: valid }
  const comps = components(g).filter((c) => c.length > 1 || hasEdge(g, c[0] as string))
  const main = new Set(comps[0] ?? [])
  const compOf = new Map<string, number>()
  comps.forEach((c, i) => {
    for (const id of c) compOf.set(id, i)
  })
  for (let i = 1; i < comps.length; i++) {
    const ids = comps[i] as string[]
    const set = new Set(ids)
    const first = nodes.get(ids[0] as string) as RouteNode
    issues.push({
      kind: 'isolated',
      nodeIds: ids,
      edgeIds: valid.filter((e) => set.has(e.from)).map((e) => e.id),
      at: { x: first.x, y: first.y },
    })
  }
  const degree = new Map<string, number>()
  for (const e of valid) {
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1)
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1)
  }
  for (const p of context.pois ?? []) {
    const n = graph.nodes.find((x) => x.poiId === p.id)
    if (!n) issues.push({ kind: 'unattached_poi', poiId: p.id, at: { x: p.x, y: p.y } })
    else if (!main.has(n.id) && comps.length)
      issues.push({ kind: 'unreachable_poi', poiId: p.id, at: { x: p.x, y: p.y } })
  }
  for (const s of context.slots ?? []) {
    const n = graph.nodes.find((x) => x.slotId === s.id)
    if (!n) issues.push({ kind: 'unattached_slot', slotId: s.id, at: { x: s.x, y: s.y } })
    else if (!main.has(n.id) && comps.length)
      issues.push({ kind: 'unreachable_slot', slotId: s.id, at: { x: s.x, y: s.y } })
  }
  const nearPx = context.nearPx ?? 6
  const linked = new Set(valid.map((e) => `${e.from}|${e.to}`))
  const sorted = [...graph.nodes].sort((a, b) => a.x - b.x)
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i] as RouteNode
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j] as RouteNode
      if (b.x - a.x >= nearPx) break
      const d = dist(a, b)
      if (d >= nearPx || linked.has(`${a.id}|${b.id}`) || linked.has(`${b.id}|${a.id}`)) continue
      issues.push({
        kind: 'near_nodes',
        nodeIds: [a.id, b.id],
        at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        distancePx: Math.round(d * 10) / 10,
      })
    }
  }
  for (const n of graph.nodes)
    if (degree.get(n.id) === 1 && !n.poiId && !n.slotId)
      issues.push({ kind: 'dead_end', nodeId: n.id, at: { x: n.x, y: n.y } })
  return issues
}

const hasEdge = (g: RouteGraph, id: string) => g.edges.some((e) => e.from === id || e.to === id)

// ───────────────────────── 寻路 ─────────────────────────

export interface RouteOptions {
  /** 无障碍模式：只走无障碍可通行的边（台阶一律不走） */
  accessible?: boolean
  /** 普通模式下台阶的代价倍数（默认 3：宁可多走一段平路也少爬台阶） */
  stairsPenalty?: number
  /** 当地时间 HH:MM：给了就排除不在通行时段的边 */
  at?: string
  /** 步行速度（米 / 秒），默认普通 1.1、无障碍 0.8 */
  walkSpeed?: number
  accessibleSpeed?: number
}

export const DEFAULT_WALK_SPEED = 1.1
export const DEFAULT_ACCESSIBLE_SPEED = 0.8
export const DEFAULT_STAIRS_PENALTY = 3

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/** 通行时段判断，支持跨午夜（22:00–06:00） */
export function isOpenAt(hours: RouteEdge['openHours'], at: string | undefined) {
  if (!hours || !at) return true
  const t = toMinutes(at)
  const a = toMinutes(hours.from)
  const b = toMinutes(hours.to)
  return a <= b ? t >= a && t < b : t >= a || t < b
}

interface Arc {
  to: string
  edge: RouteEdge
  /** 实际长度：米（有尺度）或像素 */
  length: number
  cost: number
}

/** 预处理好的寻路图：同一张图多次寻路时复用 */
export interface RoutingGraph {
  nodes: Map<string, RouteNode>
  adj: Map<string, Arc[]>
  /** 长度单位：有尺度时为米，否则为像素 */
  unit: 'm' | 'px'
  /** 启发函数用：每像素的最小代价（保证 A* 可采纳） */
  minCostPerPx: number
}

export function prepareRouting(
  graph: RouteGraph,
  scale: RouteScale,
  options: RouteOptions = {},
): RoutingGraph {
  const nodes = indexNodes(graph)
  const unit = scale.edgeMeters
    ? graph.edges.length > 0 && graph.edges.every((e) => typeof e.lengthM === 'number')
      ? 'm'
      : 'px'
    : pixelDeltaMeters(1, 0, scale) === null
      ? 'px'
      : 'm'
  const penalty = options.stairsPenalty ?? DEFAULT_STAIRS_PENALTY
  const adj = new Map<string, Arc[]>(graph.nodes.map((n) => [n.id, []]))
  let minCostPerPx = Number.POSITIVE_INFINITY
  for (const e of graph.edges) {
    const a = nodes.get(e.from)
    const b = nodes.get(e.to)
    if (!a || !b || a.id === b.id) continue
    if (options.accessible && !isEdgeAccessible(e)) continue
    if (!isOpenAt(e.openHours, options.at)) continue
    const px = dist(a, b)
    const length =
      unit === 'px'
        ? px
        : scale.edgeMeters
          ? (e.lengthM as number)
          : (pixelDeltaMeters(b.x - a.x, b.y - a.y, scale) as number)
    const cost = e.kind === 'stairs' ? length * penalty : length
    if (px > 0) minCostPerPx = Math.min(minCostPerPx, length / px)
    adj.get(a.id)?.push({ to: b.id, edge: e, length, cost })
    if (!e.oneway) adj.get(b.id)?.push({ to: a.id, edge: e, length, cost })
  }
  return { nodes, adj, unit, minCostPerPx: Number.isFinite(minCostPerPx) ? minCostPerPx : 0 }
}

/** 二叉堆（按优先级取最小） */
class MinHeap {
  #items: { key: string; p: number }[] = []
  get size() {
    return this.#items.length
  }
  push(key: string, p: number) {
    const a = this.#items
    a.push({ key, p })
    let i = a.length - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if ((a[parent] as { p: number }).p <= p) break
      ;[a[i], a[parent]] = [
        a[parent] as { key: string; p: number },
        a[i] as { key: string; p: number },
      ]
      i = parent
    }
  }
  pop() {
    const a = this.#items
    const top = a[0]
    const last = a.pop()
    if (a.length && last) {
      a[0] = last
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < a.length && (a[l] as { p: number }).p < (a[m] as { p: number }).p) m = l
        if (r < a.length && (a[r] as { p: number }).p < (a[m] as { p: number }).p) m = r
        if (m === i) break
        ;[a[i], a[m]] = [a[m] as { key: string; p: number }, a[i] as { key: string; p: number }]
        i = m
      }
    }
    return top
  }
}

export interface PathResult {
  nodeIds: string[]
  edgeIds: string[]
  /** 实际长度（米或像素，见 RoutingGraph.unit） */
  length: number
  /** 代价（含台阶惩罚） */
  cost: number
  /** 是否经过台阶 */
  hasStairs: boolean
  points: [number, number][]
}

/** A*：距离权重 + 台阶惩罚；启发 = 直线像素 × 每像素最小代价（可采纳，结果最优） */
export function findPath(rg: RoutingGraph, fromId: string, toId: string): PathResult | null {
  const goal = rg.nodes.get(toId)
  if (!rg.nodes.has(fromId) || !goal) return null
  const h = (id: string) => {
    const n = rg.nodes.get(id) as RouteNode
    return dist(n, goal) * rg.minCostPerPx
  }
  const g = new Map<string, number>([[fromId, 0]])
  const prev = new Map<string, Arc & { from: string }>()
  const closed = new Set<string>()
  const open = new MinHeap()
  open.push(fromId, h(fromId))
  while (open.size) {
    const cur = (open.pop() as { key: string }).key
    if (cur === toId) break
    if (closed.has(cur)) continue
    closed.add(cur)
    const base = g.get(cur) as number
    for (const arc of rg.adj.get(cur) ?? []) {
      const next = base + arc.cost
      if (next < (g.get(arc.to) ?? Number.POSITIVE_INFINITY)) {
        g.set(arc.to, next)
        prev.set(arc.to, { ...arc, from: cur })
        open.push(arc.to, next + h(arc.to))
      }
    }
  }
  if (!g.has(toId)) return null
  const nodeIds = [toId]
  const edgeIds: string[] = []
  let length = 0
  let hasStairs = false
  let at = toId
  while (at !== fromId) {
    const step = prev.get(at) as Arc & { from: string }
    edgeIds.push(step.edge.id)
    length += step.length
    hasStairs ||= step.edge.kind === 'stairs'
    at = step.from
    nodeIds.push(at)
  }
  nodeIds.reverse()
  edgeIds.reverse()
  return {
    nodeIds,
    edgeIds,
    length,
    cost: g.get(toId) as number,
    hasStairs,
    points: nodeIds.map((id) => {
      const n = rg.nodes.get(id) as RouteNode
      return [n.x, n.y]
    }),
  }
}

/** 点位 / 设备位 / 节点 → 路网节点 */
export type RouteEndpoint = { poiId: string } | { slotId: string } | { nodeId: string }

export function endpointNode(graph: RouteGraph, ep: RouteEndpoint): string | null {
  if ('nodeId' in ep) return graph.nodes.some((n) => n.id === ep.nodeId) ? ep.nodeId : null
  const n = graph.nodes.find((x) => ('poiId' in ep ? x.poiId === ep.poiId : x.slotId === ep.slotId))
  return n?.id ?? null
}

/**
 * 多目的地顺序（开放路径：从起点出发依次走完，不回起点）。
 * cost[i][j] 为第 i 点到第 j 点的代价（0 号是起点，Infinity 表示不可达）。
 * 目的地 ≤ 8 个用状态压缩动态规划（Held-Karp，精确最优）；更多用最近邻 + 2-opt。
 * 返回目的地的访问顺序（1 起的下标）。
 */
export function orderStops(cost: readonly (readonly number[])[]): number[] {
  const k = cost.length - 1
  if (k <= 0) return []
  const c = (i: number, j: number) => (cost[i] as readonly number[])[j] as number
  if (k <= 8) {
    const full = (1 << k) - 1
    const dp: number[][] = Array.from({ length: 1 << k }, () =>
      new Array<number>(k).fill(Number.POSITIVE_INFINITY),
    )
    const parent: number[][] = Array.from({ length: 1 << k }, () => new Array<number>(k).fill(-1))
    for (let j = 0; j < k; j++) (dp[1 << j] as number[])[j] = c(0, j + 1)
    for (let mask = 1; mask <= full; mask++)
      for (let j = 0; j < k; j++) {
        const cur = (dp[mask] as number[])[j] as number
        if (!(mask & (1 << j)) || !Number.isFinite(cur)) continue
        for (let n = 0; n < k; n++) {
          if (mask & (1 << n)) continue
          const next = mask | (1 << n)
          const v = cur + c(j + 1, n + 1)
          if (v < ((dp[next] as number[])[n] as number)) {
            ;(dp[next] as number[])[n] = v
            ;(parent[next] as number[])[n] = j
          }
        }
      }
    let last = 0
    for (let j = 1; j < k; j++)
      if (((dp[full] as number[])[j] as number) < ((dp[full] as number[])[last] as number)) last = j
    if (!Number.isFinite((dp[full] as number[])[last] as number))
      return Array.from({ length: k }, (_, i) => i + 1) // 有不可达的点：保持原顺序，由调用方报告
    const order: number[] = []
    let mask = full
    let j = last
    while (j >= 0) {
      order.push(j + 1)
      const p = (parent[mask] as number[])[j] as number
      mask &= ~(1 << j)
      j = p
    }
    return order.reverse()
  }
  // 最近邻
  const left = new Set(Array.from({ length: k }, (_, i) => i + 1))
  const order: number[] = []
  let at = 0
  while (left.size) {
    let best = -1
    for (const j of left) if (best < 0 || c(at, j) < c(at, best)) best = j
    order.push(best)
    left.delete(best)
    at = best
  }
  // 2-opt（开放路径；代价可不对称，所以按整段重算）
  const total = (o: number[]) =>
    o.reduce((s, j, i) => s + c(i === 0 ? 0 : (o[i - 1] as number), j), 0)
  let improved = true
  let best = total(order)
  while (improved) {
    improved = false
    for (let i = 0; i < k - 1; i++)
      for (let j = i + 1; j < k; j++) {
        const cand = [
          ...order.slice(0, i),
          ...order.slice(i, j + 1).reverse(),
          ...order.slice(j + 1),
        ]
        const v = total(cand)
        if (v + 1e-9 < best) {
          best = v
          order.splice(0, order.length, ...cand)
          improved = true
        }
      }
  }
  return order
}

export interface RoutePlanLeg extends PathResult {
  from: RouteEndpoint
  to: RouteEndpoint
  /** 米；没有尺度时为 null */
  meters: number | null
  /** 步行秒数；没有尺度时为 null */
  seconds: number | null
}

export type RoutePlan =
  | {
      reachable: true
      legs: RoutePlanLeg[]
      /** 目的地实际访问顺序（入参 stops 的下标） */
      order: number[]
      meters: number | null
      seconds: number | null
      lengthPx: number
      hasStairs: boolean
      accessible: boolean
    }
  | {
      reachable: false
      reason: 'start_not_on_network' | 'stop_not_on_network' | 'no_path'
      /** 出问题的目的地（入参 stops 的下标）；起点问题时为 null */
      stop: number | null
      accessible: boolean
    }

/**
 * 规划路线：起点 → 一个或多个目的地。optimizeOrder 为真时按路网代价重排目的地顺序（顺游）。
 * 不可达时说明原因（起点 / 某个目的地没挂上路网，或无障碍模式下没有不走台阶的路）。
 */
export function planRoute(
  graph: RouteGraph,
  from: RouteEndpoint,
  stops: readonly RouteEndpoint[],
  scale: RouteScale,
  options: RouteOptions & { optimizeOrder?: boolean } = {},
): RoutePlan {
  const accessible = Boolean(options.accessible)
  const start = endpointNode(graph, from)
  if (!start) return { reachable: false, reason: 'start_not_on_network', stop: null, accessible }
  const ids: string[] = [start]
  for (let i = 0; i < stops.length; i++) {
    const id = endpointNode(graph, stops[i] as RouteEndpoint)
    if (!id) return { reachable: false, reason: 'stop_not_on_network', stop: i, accessible }
    ids.push(id)
  }
  const rg = prepareRouting(graph, scale, options)
  const cache = new Map<string, PathResult | null>()
  const path = (i: number, j: number) => {
    const key = `${i}>${j}`
    if (!cache.has(key)) cache.set(key, findPath(rg, ids[i] as string, ids[j] as string))
    return cache.get(key) ?? null
  }
  let order = stops.map((_, i) => i + 1)
  if (options.optimizeOrder && stops.length > 1) {
    const cost = ids.map((_, i) =>
      ids.map((__, j) => (i === j ? 0 : (path(i, j)?.cost ?? Infinity))),
    )
    order = orderStops(cost)
  }
  const speed = accessible
    ? (options.accessibleSpeed ?? DEFAULT_ACCESSIBLE_SPEED)
    : (options.walkSpeed ?? DEFAULT_WALK_SPEED)
  const legs: RoutePlanLeg[] = []
  let prev = 0
  for (const j of order) {
    const p = path(prev, j)
    if (!p) return { reachable: false, reason: 'no_path', stop: j - 1, accessible }
    const meters = rg.unit === 'm' ? p.length : null
    legs.push({
      ...p,
      from: prev === 0 ? from : (stops[prev - 1] as RouteEndpoint),
      to: stops[j - 1] as RouteEndpoint,
      meters,
      seconds: meters === null ? null : meters / speed,
    })
    prev = j
  }
  const sum = (f: (l: RoutePlanLeg) => number | null) =>
    legs.some((l) => f(l) === null) ? null : legs.reduce((s, l) => s + (f(l) as number), 0)
  const nodes = rg.nodes
  return {
    reachable: true,
    legs,
    order: order.map((j) => j - 1),
    meters: sum((l) => l.meters),
    seconds: sum((l) => l.seconds),
    lengthPx: legs.reduce(
      (s, l) =>
        s +
        l.nodeIds.slice(1).reduce((t, id, i) => {
          const a = nodes.get(l.nodeIds[i] as string) as RouteNode
          return t + dist(a, nodes.get(id) as RouteNode)
        }, 0),
      0,
    ),
    hasStairs: legs.some((l) => l.hasStairs),
    accessible,
  }
}

/** 步行时间的人话：不足 1 分钟按 1 分钟，向上取整到分钟 */
export function formatWalkMinutes(seconds: number) {
  return Math.max(1, Math.ceil(seconds / 60))
}

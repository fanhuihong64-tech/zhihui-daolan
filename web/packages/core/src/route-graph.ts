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

// ───────────────────────── 挂接漂移与重挂（B3-3） ─────────────────────────

/**
 * 挂接漂移：设备位 / 点位挪了，但路网里的入口节点还留在老地方。
 * 入口节点的坐标是派生值，以设备位 / 点位的当前坐标为准；距离 > nearPx 即漂移。
 */
export interface AnchorDrift {
  id: string
  kind: 'poi' | 'slot'
  /** 当前的入口节点（挂接已经指向它，但坐标是老的） */
  nodeId: string
  /** 目标当前坐标 */
  x: number
  y: number
  /** 入口节点到目标的距离（原图像素） */
  distancePx: number
}

export function anchorDrifts(
  graph: RouteGraph,
  targets: readonly AttachTarget[],
  nearPx: number,
): AnchorDrift[] {
  const out: AnchorDrift[] = []
  for (const t of targets) {
    const n = entryNodeOf(graph, t)
    if (!n) continue
    const d = dist(n, t)
    if (d <= nearPx) continue
    out.push({
      id: t.id,
      kind: t.kind,
      nodeId: n.id,
      x: t.x,
      y: t.y,
      distancePx: Math.round(d * 10) / 10,
    })
  }
  return out
}

function entryNodeOf(graph: RouteGraph, t: { id: string; kind: 'poi' | 'slot' }) {
  return graph.nodes.find((n) => (t.kind === 'poi' ? n.poiId === t.id : n.slotId === t.id))
}

const degreeOf = (graph: RouteGraph, nodeId: string) =>
  graph.edges.filter((e) => e.from === nodeId || e.to === nodeId).length

/** 两张图按 ID 的差（本文件内用，避免与 route-topology 形成循环依赖） */
function diffOf(before: RouteGraph, after: RouteGraph) {
  const bn = indexNodes(before)
  const an = indexNodes(after)
  const be = new Map(before.edges.map((e) => [e.id, e] as const))
  const ae = new Map(after.edges.map((e) => [e.id, e] as const))
  const sameNode = (a: RouteNode, b: RouteNode) =>
    a.x === b.x &&
    a.y === b.y &&
    (a.poiId ?? null) === (b.poiId ?? null) &&
    (a.slotId ?? null) === (b.slotId ?? null)
  const sameEdge = (a: RouteEdge, b: RouteEdge) =>
    a.from === b.from &&
    a.to === b.to &&
    a.kind === b.kind &&
    a.accessible === b.accessible &&
    a.oneway === b.oneway &&
    (a.openHours?.from ?? null) === (b.openHours?.from ?? null) &&
    (a.openHours?.to ?? null) === (b.openHours?.to ?? null)
  return {
    changedNodeIds: after.nodes.filter((n) => {
      const o = bn.get(n.id)
      return !o || !sameNode(o, n)
    }).length,
    changedEdgeIds: after.edges.filter((e) => {
      const o = be.get(e.id)
      return !o || !sameEdge(o, e)
    }).length,
    deletedNodeIds: before.nodes.filter((n) => !an.has(n.id)).map((n) => n.id),
    deletedEdgeIds: before.edges.filter((e) => !ae.has(e.id)).map((e) => e.id),
    upsertNodeIds: after.nodes
      .filter((n) => {
        const o = bn.get(n.id)
        return !o || !sameNode(o, n)
      })
      .map((n) => n.id),
    upsertEdgeIds: after.edges
      .filter((e) => {
        const o = be.get(e.id)
        return !o || !sameEdge(o, e)
      })
      .map((e) => e.id),
  }
}

/** 两条边在 node 处是否近乎共线（拆边产生的垂足一定共线；手工岔口不能愈合，否则会拉出斜线） */
function collinearAt(graph: RouteGraph, nodeId: string): boolean {
  const inc = graph.edges.filter((e) => e.from === nodeId || e.to === nodeId)
  if (inc.length !== 2) return false
  const nodes = indexNodes(graph)
  const m = nodes.get(nodeId)
  const [e1, e2] = inc as [RouteEdge, RouteEdge]
  const p = nodes.get(e1.from === nodeId ? e1.to : e1.from)
  const q = nodes.get(e2.from === nodeId ? e2.to : e2.from)
  if (!m || !p || !q) return false
  const v1 = { x: m.x - p.x, y: m.y - p.y }
  const v2 = { x: q.x - m.x, y: q.y - m.y }
  const n1 = Math.hypot(v1.x, v1.y)
  const n2 = Math.hypot(v2.x, v2.y)
  if (n1 === 0 || n2 === 0) return false
  return Math.abs(v1.x * v2.y - v1.y * v2.x) / (n1 * n2) < 1e-6
}

/** 删掉度为 2 且共线的节点，两段接成一段（属性照抄前一段；单向方向不变） */
function healCollinear(graph: RouteGraph, nodeId: string): RouteGraph {
  const inc = graph.edges.filter((e) => e.from === nodeId || e.to === nodeId)
  if (inc.length !== 2) return graph
  const [e1, e2] = inc as [RouteEdge, RouteEdge]
  const p = e1.from === nodeId ? e1.to : e1.from
  const q = e2.from === nodeId ? e2.to : e2.from
  if (p === q) return graph
  const from = e1.oneway ? (e1.to === nodeId ? p : q) : p
  const merged: RouteEdge = { ...e1, from, to: from === p ? q : p }
  return {
    nodes: graph.nodes.filter((n) => n.id !== nodeId),
    edges: graph.edges.flatMap((e) => (e.id === e2.id ? [] : e.id === e1.id ? [merged] : [e])),
  }
}

export interface ReattachOptions {
  /** 垂足吸附的最大距离（原图像素），超过算没接上 */
  maxDistancePx: number
  /** 距离不超过它就当作没漂移（默认 0：位置有变化就重挂） */
  nearPx?: number
  newId: IdGen
  /** 忽略 nearPx，强制重挂 */
  force?: boolean
}

export interface ReattachResult {
  graph: RouteGraph
  /** 新的入口节点；没挂上（离路太远）时为 null */
  entryNodeId: string | null
  changed: boolean
  /**
   * 旧入口节点度为 2 以上（手工连了多段路）：路一段没删，只把挂接搬到新入口，
   * 调用方应提示用户检查那段旧连线。
   */
  manual: boolean
  /** 离路太远，没挂上（返回的图已摘掉旧入口，调用方不想删就别用） */
  skipped: boolean
  previousNodeId: string | null
  removedEdgeIds: string[]
}

/**
 * 按目标当前坐标重新挂接（B3-3 A）：删掉旧入口节点，若它是自动挂接产生的「专用短连线」
 * （度为 1，另一端是拆边产生的垂足）就连线一起删并把垂足愈合，再按新坐标挂一次。
 * 手工连了多段路的入口（度 ≥ 2）不删路，只把挂接搬到新入口并标记 manual。
 */
export function reattachAnchor(
  graph: RouteGraph,
  target: AttachTarget,
  options: ReattachOptions,
): ReattachResult {
  const nearPx = options.nearPx ?? 0
  const entry = entryNodeOf(graph, target)
  if (entry && !options.force && dist(entry, target) <= nearPx)
    return {
      graph,
      entryNodeId: entry.id,
      changed: false,
      manual: false,
      skipped: false,
      previousNodeId: entry.id,
      removedEdgeIds: [],
    }

  let manual = false
  let cleaned = graph
  if (entry) {
    const inc = graph.edges.filter((e) => e.from === entry.id || e.to === entry.id)
    // 度 ≥ 3：手工岔口，路一段都不能动；度 2 但两段不共线：手工拐点，同样保留
    if (inc.length >= 3 || (inc.length === 2 && !collinearAt(graph, entry.id))) {
      manual = true
      cleaned = {
        ...graph,
        nodes: graph.nodes.map((n) =>
          n.id === entry.id
            ? { ...n, ...(target.kind === 'poi' ? { poiId: null } : { slotId: null }) }
            : n,
        ),
      }
    } else if (inc.length === 2) {
      // 正好落在路上（attachToNearest 拆边得到的度 2 节点）：摘掉挂接后把两段愈合回一整段
      const stripped = {
        ...graph,
        nodes: graph.nodes.map((n) =>
          n.id === entry.id
            ? { ...n, ...(target.kind === 'poi' ? { poiId: null } : { slotId: null }) }
            : n,
        ),
      }
      cleaned = healCollinear(stripped, entry.id)
    } else {
      const link = inc[0]
      const footId = link ? (link.from === entry.id ? link.to : link.from) : null
      const footDegree = footId ? degreeOf(graph, footId) : 0
      cleaned = {
        nodes: graph.nodes.filter((n) => n.id !== entry.id),
        edges: link ? graph.edges.filter((e) => e.id !== link.id) : graph.edges,
      }
      // 垂足是拆边产生的（度 3）：删掉短线后愈合，恢复成原来的一整段（仅共线时）
      if (footId && footDegree === 3 && collinearAt(cleaned, footId))
        cleaned = healCollinear(cleaned, footId)
    }
  }

  const attached = attachToNearest(
    cleaned,
    [{ id: target.id, kind: target.kind, x: target.x, y: target.y }],
    options.maxDistancePx,
    options.newId,
  )
  const next = attached.graph.nodes.find((n) =>
    target.kind === 'poi' ? n.poiId === target.id : n.slotId === target.id,
  )
  if (!next)
    return {
      graph: cleaned,
      entryNodeId: null,
      changed: entry !== undefined,
      manual,
      skipped: true,
      previousNodeId: entry?.id ?? null,
      removedEdgeIds: entry ? diffOf(graph, cleaned).deletedEdgeIds : [],
    }
  const diff = diffOf(graph, attached.graph)
  return {
    graph: attached.graph,
    entryNodeId: next.id,
    changed:
      diff.changedNodeIds +
        diff.changedEdgeIds +
        diff.deletedNodeIds.length +
        diff.deletedEdgeIds.length >
      0,
    manual,
    skipped: false,
    previousNodeId: entry?.id ?? null,
    removedEdgeIds: diff.deletedEdgeIds,
  }
}

export interface ReattachDriftedOptions {
  /** 漂移阈值（原图像素）：入口节点离目标超过它才重挂 */
  nearPx: number
  /** 垂足吸附的最大距离（原图像素） */
  maxDistancePx: number
  newId: IdGen
}

export interface ReattachDriftedReport {
  graph: RouteGraph
  reattached: {
    id: string
    kind: 'poi' | 'slot'
    fromNodeId: string | null
    toNodeId: string
    distancePx: number
    manual: boolean
  }[]
  /** 离路太远、没挂上的（原图不变） */
  skipped: { id: string; kind: 'poi' | 'slot'; distancePx: number | null }[]
  changedNodeIds: string[]
  changedEdgeIds: string[]
  deletedNodeIds: string[]
  deletedEdgeIds: string[]
}

/**
 * 把全部漂移的入口按当前坐标重挂（B3-3 A）。纯函数：结果由调用方决定是否入库。
 * 离路太远的目标保持原样（不删它的旧入口），由检查报告它没挂上。
 */
export function reattachDrifted(
  graph: RouteGraph,
  targets: readonly AttachTarget[],
  options: ReattachDriftedOptions,
): ReattachDriftedReport {
  const drifts = anchorDrifts(graph, targets, options.nearPx)
  const byId = new Map(targets.map((t) => [`${t.kind}:${t.id}`, t] as const))
  let g = graph
  const reattached: ReattachDriftedReport['reattached'] = []
  const skipped: ReattachDriftedReport['skipped'] = []
  for (const d of drifts) {
    const target = byId.get(`${d.kind}:${d.id}`)
    if (!target) continue
    const r = reattachAnchor(g, target, {
      maxDistancePx: options.maxDistancePx,
      nearPx: options.nearPx,
      newId: options.newId,
    })
    if (r.skipped) {
      skipped.push({ id: d.id, kind: d.kind, distancePx: nearestEdgeDistance(g, target) })
      continue
    }
    g = r.graph
    if (!r.entryNodeId) continue
    reattached.push({
      id: d.id,
      kind: d.kind,
      fromNodeId: r.previousNodeId,
      toNodeId: r.entryNodeId,
      distancePx: d.distancePx,
      manual: r.manual,
    })
  }
  const diff = diffOf(graph, g)
  return {
    graph: g,
    reattached,
    skipped,
    changedNodeIds: diff.upsertNodeIds,
    changedEdgeIds: diff.upsertEdgeIds,
    deletedNodeIds: diff.deletedNodeIds,
    deletedEdgeIds: diff.deletedEdgeIds,
  }
}

// ───────────────────────── 规则检查 ─────────────────────────

export type RouteIssue =
  | { kind: 'isolated'; nodeIds: string[]; edgeIds: string[]; at: Pt }
  | { kind: 'unattached_poi'; poiId: string; at: Pt }
  | { kind: 'unattached_slot'; slotId: string; at: Pt }
  | { kind: 'unreachable_poi'; poiId: string; at: Pt }
  | { kind: 'unreachable_slot'; slotId: string; at: Pt }
  /** 入口节点还在老位置（点位挪了，路网没跟着变） */
  | { kind: 'poi_anchor_drift'; poiId: string; nodeId: string; at: Pt; distancePx: number }
  | { kind: 'slot_anchor_drift'; slotId: string; nodeId: string; at: Pt; distancePx: number }
  | { kind: 'near_nodes'; nodeIds: [string, string]; at: Pt; distancePx: number }
  | { kind: 'dead_end'; nodeId: string; at: Pt }
  | { kind: 'broken_edge'; edgeId: string }

/** 问题严重度：error 必须处理才能寻路；warning 建议处理；hint 只是提醒（断头路可能本来就是尽头） */
export function issueSeverity(issue: RouteIssue): 'error' | 'warning' | 'hint' {
  switch (issue.kind) {
    case 'broken_edge':
    case 'unreachable_poi':
    case 'unreachable_slot':
    case 'poi_anchor_drift':
    case 'slot_anchor_drift':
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
 * - *_anchor_drift：挂接点还在老位置（点位 / 设备位挪过），距离 > nearPx（B3-3）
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
  const nearPx = context.nearPx ?? 6
  for (const p of context.pois ?? []) {
    const n = graph.nodes.find((x) => x.poiId === p.id)
    if (!n) issues.push({ kind: 'unattached_poi', poiId: p.id, at: { x: p.x, y: p.y } })
    else if (!main.has(n.id) && comps.length)
      issues.push({ kind: 'unreachable_poi', poiId: p.id, at: { x: p.x, y: p.y } })
    else if (dist(n, p) > nearPx)
      issues.push({
        kind: 'poi_anchor_drift',
        poiId: p.id,
        nodeId: n.id,
        at: { x: p.x, y: p.y },
        distancePx: Math.round(dist(n, p) * 10) / 10,
      })
  }
  for (const s of context.slots ?? []) {
    const n = graph.nodes.find((x) => x.slotId === s.id)
    if (!n) issues.push({ kind: 'unattached_slot', slotId: s.id, at: { x: s.x, y: s.y } })
    else if (!main.has(n.id) && comps.length)
      issues.push({ kind: 'unreachable_slot', slotId: s.id, at: { x: s.x, y: s.y } })
    else if (dist(n, s) > nearPx)
      issues.push({
        kind: 'slot_anchor_drift',
        slotId: s.id,
        nodeId: n.id,
        at: { x: s.x, y: s.y },
        distancePx: Math.round(dist(n, s) * 10) / 10,
      })
  }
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

/** 预处理好的寻路图：同一张图多次寻路时复用（B3-3 D：整数下标 + 紧凑数组，字符串只在边界上换算） */
export interface RoutingGraph {
  nodes: Map<string, RouteNode>
  /** 下标 → 节点 ID / 坐标 */
  ids: string[]
  index: Map<string, number>
  xs: Float64Array
  ys: Float64Array
  /** CSR 邻接表：节点 i 的出弧是 offsets[i] … offsets[i+1]-1 */
  offsets: Int32Array
  to: Int32Array
  /** 弧的起点节点下标 */
  from: Int32Array
  /** 实际长度：米（有尺度）或像素 */
  length: Float64Array
  /** 代价（含台阶惩罚） */
  cost: Float64Array
  /** 弧对应的路段 ID */
  edge: string[]
  stairs: Uint8Array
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
  const ids = graph.nodes.map((n) => n.id)
  const index = new Map<string, number>(ids.map((id, i) => [id, i] as const))
  const xs = new Float64Array(ids.length)
  const ys = new Float64Array(ids.length)
  graph.nodes.forEach((n, i) => {
    xs[i] = n.x
    ys[i] = n.y
  })
  const arcFrom: number[] = []
  const arcTo: number[] = []
  const arcLength: number[] = []
  const arcCost: number[] = []
  const arcEdge: string[] = []
  const arcStairs: number[] = []
  const degree = new Int32Array(ids.length)
  let minCostPerPx = Number.POSITIVE_INFINITY
  const push = (a: number, b: number, e: RouteEdge, len: number, c: number) => {
    arcFrom.push(a)
    arcTo.push(b)
    arcLength.push(len)
    arcCost.push(c)
    arcEdge.push(e.id)
    arcStairs.push(e.kind === 'stairs' ? 1 : 0)
    degree[a] = (degree[a] as number) + 1
  }
  for (const e of graph.edges) {
    const a = index.get(e.from)
    const b = index.get(e.to)
    if (a === undefined || b === undefined || a === b) continue
    if (options.accessible && !isEdgeAccessible(e)) continue
    if (!isOpenAt(e.openHours, options.at)) continue
    const dx = (xs[b] as number) - (xs[a] as number)
    const dy = (ys[b] as number) - (ys[a] as number)
    const px = Math.hypot(dx, dy)
    const len =
      unit === 'px'
        ? px
        : scale.edgeMeters
          ? (e.lengthM as number)
          : (pixelDeltaMeters(dx, dy, scale) as number)
    const c = e.kind === 'stairs' ? len * penalty : len
    if (px > 0) minCostPerPx = Math.min(minCostPerPx, len / px)
    push(a, b, e, len, c)
    if (!e.oneway) push(b, a, e, len, c)
  }
  const offsets = new Int32Array(ids.length + 1)
  for (let i = 0; i < ids.length; i++)
    offsets[i + 1] = (offsets[i] as number) + (degree[i] as number)
  const cursor = Int32Array.from(offsets.subarray(0, ids.length))
  const arcCount = arcTo.length
  const csrTo = new Int32Array(arcCount)
  const csrFrom = new Int32Array(arcCount)
  const csrLength = new Float64Array(arcCount)
  const csrCost = new Float64Array(arcCount)
  const csrStairs = new Uint8Array(arcCount)
  const csrEdge = new Array<string>(arcCount)
  for (let k = 0; k < arcCount; k++) {
    const a = arcFrom[k] as number
    const slot = cursor[a] as number
    cursor[a] = slot + 1
    csrTo[slot] = arcTo[k] as number
    csrFrom[slot] = a
    csrLength[slot] = arcLength[k] as number
    csrCost[slot] = arcCost[k] as number
    csrStairs[slot] = arcStairs[k] as number
    csrEdge[slot] = arcEdge[k] as string
  }
  return {
    nodes,
    ids,
    index,
    xs,
    ys,
    offsets,
    to: csrTo,
    from: csrFrom,
    length: csrLength,
    cost: csrCost,
    edge: csrEdge,
    stairs: csrStairs,
    unit,
    minCostPerPx: Number.isFinite(minCostPerPx) ? minCostPerPx : 0,
  }
}

/** 二叉堆（按节点的当前代价取最小；下标寻路用，不建对象） */
class IndexHeap {
  readonly nodes: number[] = []
  readonly prio: number[] = []
  get size() {
    return this.nodes.length
  }
  push(node: number, p: number) {
    const a = this.nodes
    const q = this.prio
    a.push(node)
    q.push(p)
    let i = a.length - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if ((q[parent] as number) <= p) break
      ;[a[i], a[parent]] = [a[parent] as number, a[i] as number]
      ;[q[i], q[parent]] = [q[parent] as number, q[i] as number]
      i = parent
    }
  }
  pop(): number {
    const a = this.nodes
    const q = this.prio
    const top = a[0] as number
    const lastNode = a.pop() as number
    const lastPrio = q.pop() as number
    if (a.length) {
      a[0] = lastNode
      q[0] = lastPrio
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < a.length && (q[l] as number) < (q[m] as number)) m = l
        if (r < a.length && (q[r] as number) < (q[m] as number)) m = r
        if (m === i) break
        ;[a[i], a[m]] = [a[m] as number, a[i] as number]
        ;[q[i], q[m]] = [q[m] as number, q[i] as number]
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

/** 单源结果：dist 为代价，prevArc 为到达该节点用掉的弧下标（-1 = 起点 / 不可达） */
export interface SingleSourceResult {
  dist: Float64Array
  prevArc: Int32Array
}

/**
 * 单源 Dijkstra（B3-3 D①）：一次求出起点到全图的代价，给了 goals 就在全部目标出堆后早停。
 * 与 A* 同一套权重（距离 + 台阶惩罚）；并列最短路可能选到不同的那条，长度一致。
 */
export function singleSource(
  rg: RoutingGraph,
  fromId: string,
  goals?: readonly string[],
): SingleSourceResult | null {
  const start = rg.index.get(fromId)
  if (start === undefined) return null
  const n = rg.ids.length
  const dist = new Float64Array(n).fill(Number.POSITIVE_INFINITY)
  const prevArc = new Int32Array(n).fill(-1)
  const done = new Uint8Array(n)
  const pending = new Set<number>()
  for (const id of goals ?? []) {
    const i = rg.index.get(id)
    if (i !== undefined) pending.add(i)
  }
  dist[start] = 0
  const heap = new IndexHeap()
  heap.push(start, 0)
  while (heap.size) {
    const cur = heap.pop()
    if (done[cur]) continue
    done[cur] = 1
    pending.delete(cur)
    if (goals && pending.size === 0) break
    const base = dist[cur] as number
    for (let a = rg.offsets[cur] as number; a < (rg.offsets[cur + 1] as number); a++) {
      const next = rg.to[a] as number
      const value = base + (rg.cost[a] as number)
      if (value < (dist[next] as number)) {
        dist[next] = value
        prevArc[next] = a
        heap.push(next, value)
      }
    }
  }
  return { dist, prevArc }
}

/** A*（单对查询：试走、编辑器连线预览）：启发 = 直线像素 × 每像素最小代价（可采纳，结果最优） */
export function findPath(rg: RoutingGraph, fromId: string, toId: string): PathResult | null {
  const start = rg.index.get(fromId)
  const goal = rg.index.get(toId)
  if (start === undefined || goal === undefined) return null
  const n = rg.ids.length
  const dist = new Float64Array(n).fill(Number.POSITIVE_INFINITY)
  const prevArc = new Int32Array(n).fill(-1)
  const done = new Uint8Array(n)
  const gx = rg.xs[goal] as number
  const gy = rg.ys[goal] as number
  const h = (i: number) =>
    Math.hypot((rg.xs[i] as number) - gx, (rg.ys[i] as number) - gy) * rg.minCostPerPx
  dist[start] = 0
  const heap = new IndexHeap()
  heap.push(start, h(start))
  while (heap.size) {
    const cur = heap.pop()
    if (cur === goal) break
    if (done[cur]) continue
    done[cur] = 1
    const base = dist[cur] as number
    for (let a = rg.offsets[cur] as number; a < (rg.offsets[cur + 1] as number); a++) {
      const next = rg.to[a] as number
      const value = base + (rg.cost[a] as number)
      if (value < (dist[next] as number)) {
        dist[next] = value
        prevArc[next] = a
        heap.push(next, value + h(next))
      }
    }
  }
  const target = dist[goal] as number
  if (!Number.isFinite(target)) return null
  return pathOf(rg, start, goal, target, prevArc)
}

/** 由单源 / A* 的前驱复原一条路径 */
export function pathOf(
  rg: RoutingGraph,
  start: number,
  goal: number,
  cost: number,
  prevArc: Int32Array,
): PathResult {
  const nodeIds: string[] = [rg.ids[goal] as string]
  const edgeIds: string[] = []
  const points: [number, number][] = [[rg.xs[goal] as number, rg.ys[goal] as number]]
  let length = 0
  let hasStairs = false
  let at = goal
  while (at !== start) {
    const arc = prevArc[at] as number
    if (arc < 0) break
    const prev = rg.from[arc] as number
    edgeIds.push(rg.edge[arc] as string)
    length += rg.length[arc] as number
    if (rg.stairs[arc]) hasStairs = true
    at = prev
    nodeIds.push(rg.ids[at] as string)
    points.push([rg.xs[at] as number, rg.ys[at] as number])
  }
  nodeIds.reverse()
  edgeIds.reverse()
  points.reverse()
  return { nodeIds, edgeIds, length, cost, hasStairs, points }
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

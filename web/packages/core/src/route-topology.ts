/**
 * 路网拓扑化与编辑辅助（第三轮 route-engine）：把「手画的线」整理成能寻路的网。纯函数，后台编辑器保存前跑、
 * 单测锁定行为；终端不需要（内容包里已经是整理好的网）。
 *
 * 拓扑化顺序（每一步都只改必要的地方，节点 / 路段 ID 尽量保留，好让增量保存只发改动）：
 *   1. 合并重合节点：距离 < tolerancePx 的节点并成一个（挂了点位 / 设备位的优先当代表；两个挂了不同东西的不合并）
 *   2. 端点落在线上（T 形路口）：节点离某段路的内部 < tolerancePx 时，把那段路在这个节点处打断
 *   3. 交叉打断：两段路在内部相交，交点处新建路口节点，两段都打断
 *   4. 去掉零长度与重复路段（同一对节点之间只留一段；一条单向一条双向或两条反向单向 → 合成双向）
 *   5. 合并共线：度为 2、没挂东西、两侧属性相同且几乎一条直线（偏角 < collinearDeg）的节点去掉，两段并成一段
 */
import {
  type IdGen,
  indexNodes,
  type Pt,
  projectOnSegment,
  type RouteEdge,
  type RouteGraph,
  type RouteNode,
  removeEdges,
  segmentIntersection,
} from './route-graph.js'

export interface TopologyReport {
  mergedNodes: number
  tJunctions: number
  crossings: number
  removedEdges: number
  mergedCollinear: number
}

export interface TopologyOptions {
  /** 原图像素：小于这个距离视为同一点 / 落在线上 */
  tolerancePx: number
  /** 共线合并的最大偏角（度），默认 1.5；传 0 关掉 */
  collinearDeg?: number
  newId: IdGen
}

export const emptyReport = (): TopologyReport => ({
  mergedNodes: 0,
  tJunctions: 0,
  crossings: 0,
  removedEdges: 0,
  mergedCollinear: 0,
})

export const reportChanged = (r: TopologyReport) =>
  r.mergedNodes + r.tJunctions + r.crossings + r.removedEdges + r.mergedCollinear > 0

/** 均匀网格：按包围盒把对象放进格子，查询附近的候选（避免 N×M 全量比较） */
class Grid<T> {
  readonly #cells = new Map<string, T[]>()
  constructor(readonly size: number) {}
  #key(cx: number, cy: number) {
    return `${cx}:${cy}`
  }
  insert(item: T, x0: number, y0: number, x1: number, y1: number) {
    const s = this.size
    for (let cx = Math.floor(x0 / s); cx <= Math.floor(x1 / s); cx++)
      for (let cy = Math.floor(y0 / s); cy <= Math.floor(y1 / s); cy++) {
        const k = this.#key(cx, cy)
        const cell = this.#cells.get(k)
        if (cell) cell.push(item)
        else this.#cells.set(k, [item])
      }
  }
  query(x0: number, y0: number, x1: number, y1: number): Set<T> {
    const s = this.size
    const out = new Set<T>()
    for (let cx = Math.floor(x0 / s); cx <= Math.floor(x1 / s); cx++)
      for (let cy = Math.floor(y0 / s); cy <= Math.floor(y1 / s); cy++)
        for (const it of this.#cells.get(this.#key(cx, cy)) ?? []) out.add(it)
    return out
  }
}

const attached = (n: RouteNode) => Boolean(n.poiId || n.slotId)

/** 1. 合并重合节点 */
function mergeNearNodes(g: RouteGraph, tol: number, report: TopologyReport): RouteGraph {
  if (g.nodes.length < 2) return g
  const grid = new Grid<RouteNode>(Math.max(tol * 2, 1))
  for (const n of g.nodes) grid.insert(n, n.x, n.y, n.x, n.y)
  const rep = new Map<string, RouteNode>()
  const find = (n: RouteNode): RouteNode => {
    let r = n
    while (rep.has(r.id) && rep.get(r.id) !== r) r = rep.get(r.id) as RouteNode
    return r
  }
  for (const n of g.nodes) {
    for (const m of grid.query(n.x - tol, n.y - tol, n.x + tol, n.y + tol)) {
      if (m.id === n.id) continue
      if (Math.hypot(m.x - n.x, m.y - n.y) >= tol) continue
      const a = find(n)
      const b = find(m)
      if (a.id === b.id) continue
      // 两个都挂了东西（不同点位 / 设备位）不合：那是两个入口
      if (attached(a) && attached(b)) continue
      const keep = attached(b) && !attached(a) ? b : a
      const drop = keep === a ? b : a
      rep.set(drop.id, keep)
      rep.set(keep.id, keep)
    }
  }
  const map = new Map<string, string>()
  for (const n of g.nodes) {
    const r = find(n)
    if (r.id !== n.id) map.set(n.id, r.id)
  }
  if (!map.size) return g
  report.mergedNodes += map.size
  const to = (id: string) => map.get(id) ?? id
  return {
    nodes: g.nodes.filter((n) => !map.has(n.id)),
    edges: g.edges.map((e) =>
      map.has(e.from) || map.has(e.to) ? { ...e, from: to(e.from), to: to(e.to) } : e,
    ),
  }
}

/** 在一段路上按参数 t（升序）依次插入已有节点，属性照抄；返回替换用的新路段（第一段沿用原 ID） */
function splitAt(edge: RouteEdge, cuts: { t: number; nodeId: string }[], newId: IdGen) {
  const sorted = [...cuts].sort((a, b) => a.t - b.t)
  const chain = [edge.from, ...sorted.map((c) => c.nodeId), edge.to]
  const out: RouteEdge[] = []
  for (let i = 0; i < chain.length - 1; i++) {
    const from = chain[i] as string
    const to = chain[i + 1] as string
    if (from === to) continue
    out.push({ ...edge, id: i === 0 ? edge.id : newId(), from, to })
  }
  return out
}

function edgeGrid(g: RouteGraph, nodes: Map<string, RouteNode>, pad: number) {
  const grid = new Grid<RouteEdge>(64)
  for (const e of g.edges) {
    const a = nodes.get(e.from)
    const b = nodes.get(e.to)
    if (!a || !b) continue
    grid.insert(
      e,
      Math.min(a.x, b.x) - pad,
      Math.min(a.y, b.y) - pad,
      Math.max(a.x, b.x) + pad,
      Math.max(a.y, b.y) + pad,
    )
  }
  return grid
}

/** 2. 端点落在线上：把线在节点处打断（节点不动） */
function splitTJunctions(
  g: RouteGraph,
  tol: number,
  newId: IdGen,
  report: TopologyReport,
): RouteGraph {
  const nodes = indexNodes(g)
  const grid = edgeGrid(g, nodes, tol)
  const cuts = new Map<string, { t: number; nodeId: string }[]>()
  for (const n of g.nodes) {
    for (const e of grid.query(n.x - tol, n.y - tol, n.x + tol, n.y + tol)) {
      if (e.from === n.id || e.to === n.id) continue
      const a = nodes.get(e.from) as RouteNode
      const b = nodes.get(e.to) as RouteNode
      const pr = projectOnSegment(n, a, b)
      if (pr.distance >= tol) continue
      // 离端点太近的交给「合并重合节点」
      if (Math.hypot(pr.point.x - a.x, pr.point.y - a.y) < tol) continue
      if (Math.hypot(pr.point.x - b.x, pr.point.y - b.y) < tol) continue
      const list = cuts.get(e.id) ?? []
      if (!list.some((c) => c.nodeId === n.id)) list.push({ t: pr.t, nodeId: n.id })
      cuts.set(e.id, list)
    }
  }
  if (!cuts.size) return g
  for (const list of cuts.values()) report.tJunctions += list.length
  return {
    nodes: g.nodes,
    edges: g.edges.flatMap((e) => {
      const c = cuts.get(e.id)
      return c ? splitAt(e, c, newId) : [e]
    }),
  }
}

/** 3. 交叉打断 */
function splitCrossings(g: RouteGraph, newId: IdGen, report: TopologyReport): RouteGraph {
  const nodes = indexNodes(g)
  const grid = edgeGrid(g, nodes, 0)
  const cuts = new Map<string, { t: number; nodeId: string }[]>()
  const added: RouteNode[] = []
  const seen = new Set<string>()
  for (const e of g.edges) {
    const a = nodes.get(e.from)
    const b = nodes.get(e.to)
    if (!a || !b) continue
    const cands = grid.query(
      Math.min(a.x, b.x),
      Math.min(a.y, b.y),
      Math.max(a.x, b.x),
      Math.max(a.y, b.y),
    )
    for (const f of cands) {
      if (f.id === e.id) continue
      const key = e.id < f.id ? `${e.id}|${f.id}` : `${f.id}|${e.id}`
      if (seen.has(key)) continue
      seen.add(key)
      if ([f.from, f.to].some((id) => id === e.from || id === e.to)) continue
      const c = nodes.get(f.from)
      const d = nodes.get(f.to)
      if (!c || !d) continue
      const hit = segmentIntersection(a, b, c, d)
      if (!hit) continue
      const node: RouteNode = { id: newId(), x: hit.point.x, y: hit.point.y }
      added.push(node)
      report.crossings++
      const le = cuts.get(e.id) ?? []
      le.push({ t: hit.t, nodeId: node.id })
      cuts.set(e.id, le)
      const lf = cuts.get(f.id) ?? []
      lf.push({ t: hit.u, nodeId: node.id })
      cuts.set(f.id, lf)
    }
  }
  if (!added.length) return g
  return {
    nodes: [...g.nodes, ...added],
    edges: g.edges.flatMap((e) => {
      const c = cuts.get(e.id)
      return c ? splitAt(e, c, newId) : [e]
    }),
  }
}

/** 4. 零长度与重复路段 */
function dedupeEdges(g: RouteGraph, report: TopologyReport): RouteGraph {
  const nodes = indexNodes(g)
  const byPair = new Map<string, RouteEdge>()
  const out: RouteEdge[] = []
  for (const e of g.edges) {
    const a = nodes.get(e.from)
    const b = nodes.get(e.to)
    if (!a || !b || e.from === e.to || Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) {
      report.removedEdges++
      continue
    }
    const key = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`
    const prev = byPair.get(key)
    if (!prev) {
      byPair.set(key, e)
      out.push(e)
      continue
    }
    report.removedEdges++
    // 同一对节点：任一条双向或两条方向相反 → 合成双向
    if (prev.oneway && (!e.oneway || e.from !== prev.from)) {
      const merged = { ...prev, oneway: false }
      byPair.set(key, merged)
      out[out.indexOf(prev)] = merged
    }
  }
  return report.removedEdges ? { nodes: g.nodes, edges: out } : g
}

const sameAttrs = (a: RouteEdge, b: RouteEdge) =>
  a.kind === b.kind &&
  a.accessible === b.accessible &&
  a.oneway === b.oneway &&
  (a.openHours?.from ?? '') === (b.openHours?.from ?? '') &&
  (a.openHours?.to ?? '') === (b.openHours?.to ?? '')

/** 5. 合并共线的度 2 节点 */
function mergeCollinear(g: RouteGraph, maxDeg: number, report: TopologyReport): RouteGraph {
  if (maxDeg <= 0) return g
  const limit = (maxDeg * Math.PI) / 180
  let edges = g.edges
  const nodes = indexNodes(g)
  const removed = new Set<string>()
  const incident = new Map<string, RouteEdge[]>()
  const rebuild = () => {
    incident.clear()
    for (const e of edges) {
      incident.set(e.from, [...(incident.get(e.from) ?? []), e])
      incident.set(e.to, [...(incident.get(e.to) ?? []), e])
    }
  }
  rebuild()
  for (const n of g.nodes) {
    if (attached(n)) continue
    const inc = incident.get(n.id)
    if (!inc || inc.length !== 2) continue
    const [e1, e2] = inc as [RouteEdge, RouteEdge]
    if (e1.id === e2.id || !sameAttrs(e1, e2)) continue
    const p = e1.from === n.id ? e1.to : e1.from
    const q = e2.from === n.id ? e2.to : e2.from
    if (p === q) continue
    // 单向：必须首尾相接 p → n → q
    if (e1.oneway) {
      const flows = (e1.to === n.id && e2.from === n.id) || (e2.to === n.id && e1.from === n.id)
      if (!flows) continue
    }
    const a = nodes.get(p) as RouteNode
    const b = nodes.get(q) as RouteNode
    const v1 = Math.atan2(n.y - a.y, n.x - a.x)
    const v2 = Math.atan2(b.y - n.y, b.x - n.x)
    let dev = Math.abs(v1 - v2)
    if (dev > Math.PI) dev = 2 * Math.PI - dev
    if (dev > limit) continue
    // 已经有 p—q 直连的不并（会变成重复路段）
    if ((incident.get(p) ?? []).some((e) => e.from === q || e.to === q)) continue
    const from = e1.oneway ? (e1.to === n.id ? p : q) : p
    const to = from === p ? q : p
    const merged: RouteEdge = { ...e1, from, to }
    edges = edges.filter((e) => e.id !== e2.id).map((e) => (e.id === e1.id ? merged : e))
    removed.add(n.id)
    report.mergedCollinear++
    rebuild()
  }
  if (!removed.size) return g
  return { nodes: g.nodes.filter((n) => !removed.has(n.id)), edges }
}

/** 把手画的线整理成路网（见文件头的五步）；返回新图与每一步的计数 */
export function topologize(
  graph: RouteGraph,
  options: TopologyOptions,
): { graph: RouteGraph; report: TopologyReport } {
  const report = emptyReport()
  const tol = Math.max(0.5, options.tolerancePx)
  let g = mergeNearNodes(graph, tol, report)
  g = splitTJunctions(g, tol, options.newId, report)
  g = splitCrossings(g, options.newId, report)
  g = dedupeEdges(g, report)
  g = mergeCollinear(g, options.collinearDeg ?? 1.5, report)
  // 合并后可能留下没有路段、也没挂东西的孤点
  const used = new Set(g.edges.flatMap((e) => [e.from, e.to]))
  const nodes = g.nodes.filter((n) => used.has(n.id) || attached(n))
  return { graph: nodes.length === g.nodes.length ? g : { ...g, nodes }, report }
}

// ───────────────────────── 选择：一段 / 整条 / 相连一片 / 框选 ─────────────────────────

function incidence(g: RouteGraph) {
  const m = new Map<string, RouteEdge[]>()
  for (const e of g.edges) {
    m.set(e.from, [...(m.get(e.from) ?? []), e])
    m.set(e.to, [...(m.get(e.to) ?? []), e])
  }
  return m
}

/**
 * 整条路：从这一段往两头走，穿过「度为 2 且没挂东西」的节点，到路口（度 ≥ 3）、尽头或入口为止。
 * 用户眼里的「这一条线」。
 */
export function chainOf(graph: RouteGraph, edgeId: string): string[] {
  const start = graph.edges.find((e) => e.id === edgeId)
  if (!start) return []
  const inc = incidence(graph)
  const nodes = indexNodes(graph)
  const out = new Set([start.id])
  for (const head of [start.from, start.to]) {
    let at = head
    let via = start.id
    for (;;) {
      const node = nodes.get(at)
      const list = inc.get(at) ?? []
      if (!node || list.length !== 2 || attached(node)) break
      const next = list.find((e) => e.id !== via)
      if (!next || out.has(next.id)) break
      out.add(next.id)
      via = next.id
      at = next.from === at ? next.to : next.from
    }
  }
  return [...out]
}

/** 相连的一整片（同一个连通分量里的全部路段） */
export function componentEdgesOf(graph: RouteGraph, edgeId: string): string[] {
  const start = graph.edges.find((e) => e.id === edgeId)
  if (!start) return []
  const inc = incidence(graph)
  const seenNodes = new Set<string>([start.from, start.to])
  const stack = [start.from, start.to]
  const out = new Set<string>()
  while (stack.length) {
    const id = stack.pop() as string
    for (const e of inc.get(id) ?? []) {
      out.add(e.id)
      for (const n of [e.from, e.to])
        if (!seenNodes.has(n)) {
          seenNodes.add(n)
          stack.push(n)
        }
    }
  }
  return [...out]
}

/** 框选：两端都在框里的路段，和框里的节点 */
export function selectInBox(
  graph: RouteGraph,
  box: { x0: number; y0: number; x1: number; y1: number },
): { edgeIds: string[]; nodeIds: string[] } {
  const [x0, x1] = [Math.min(box.x0, box.x1), Math.max(box.x0, box.x1)]
  const [y0, y1] = [Math.min(box.y0, box.y1), Math.max(box.y0, box.y1)]
  const inside = (p: Pt) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1
  const nodeIds = graph.nodes.filter(inside).map((n) => n.id)
  const set = new Set(nodeIds)
  return {
    nodeIds,
    edgeIds: graph.edges.filter((e) => set.has(e.from) && set.has(e.to)).map((e) => e.id),
  }
}

/**
 * 删一个点：度为 2 且两侧属性相同时把两段接成一段（路不断），否则连同它的路段一起删。
 * 挂了点位 / 设备位的节点只解除挂接、不删（点位本身不在路网里）。
 */
export function removeNodeHealing(graph: RouteGraph, nodeId: string): RouteGraph {
  const node = graph.nodes.find((n) => n.id === nodeId)
  if (!node) return graph
  const inc = graph.edges.filter((e) => e.from === nodeId || e.to === nodeId)
  if (inc.length === 2) {
    const [e1, e2] = inc as [RouteEdge, RouteEdge]
    const p = e1.from === nodeId ? e1.to : e1.from
    const q = e2.from === nodeId ? e2.to : e2.from
    const direct = graph.edges.some(
      (e) => (e.from === p && e.to === q) || (e.from === q && e.to === p),
    )
    if (p !== q && !direct && sameAttrs(e1, e2)) {
      const from = e1.oneway ? (e1.to === nodeId ? p : q) : p
      const merged: RouteEdge = { ...e1, from, to: from === p ? q : p }
      return {
        nodes: graph.nodes.filter((n) => n.id !== nodeId),
        edges: graph.edges.filter((e) => e.id !== e2.id).map((e) => (e.id === e1.id ? merged : e)),
      }
    }
  }
  const g = removeEdges(graph, new Set(inc.map((e) => e.id)))
  return { ...g, nodes: g.nodes.filter((n) => n.id !== nodeId) }
}

// ───────────────────────── 悬空端点 / 孤立段 ─────────────────────────

/** 悬空端点：度为 1、没挂东西，且离别的路不到 nearPx（多半是想连没连上，和「本来就是尽头」区分开） */
export function danglingEnds(graph: RouteGraph, nearPx: number): string[] {
  const inc = incidence(graph)
  const nodes = indexNodes(graph)
  const out: string[] = []
  for (const n of graph.nodes) {
    const list = inc.get(n.id) ?? []
    if (list.length !== 1 || attached(n)) continue
    const own = list[0] as RouteEdge
    const close = graph.edges.some((e) => {
      if (e.id === own.id) return false
      const a = nodes.get(e.from)
      const b = nodes.get(e.to)
      if (!a || !b) return false
      return projectOnSegment(n, a, b).distance < nearPx
    })
    if (close) out.push(n.id)
  }
  return out
}

// ───────────────────────── 增量保存：两张图的差 ─────────────────────────

export interface GraphDiff {
  upsertNodes: RouteNode[]
  upsertEdges: RouteEdge[]
  deleteNodeIds: string[]
  deleteEdgeIds: string[]
}

const nodeEq = (a: RouteNode, b: RouteNode) =>
  a.x === b.x &&
  a.y === b.y &&
  (a.poiId ?? null) === (b.poiId ?? null) &&
  (a.slotId ?? null) === (b.slotId ?? null)

const edgeEq = (a: RouteEdge, b: RouteEdge) => a.from === b.from && a.to === b.to && sameAttrs(a, b)

/** before → after 需要发的改动（按 ID 对比；属性完全一样的不发） */
export function diffGraph(before: RouteGraph, after: RouteGraph): GraphDiff {
  const bn = indexNodes(before)
  const an = indexNodes(after)
  const be = new Map(before.edges.map((e) => [e.id, e] as const))
  const ae = new Map(after.edges.map((e) => [e.id, e] as const))
  return {
    upsertNodes: after.nodes.filter((n) => {
      const o = bn.get(n.id)
      return !o || !nodeEq(o, n)
    }),
    upsertEdges: after.edges.filter((e) => {
      const o = be.get(e.id)
      return !o || !edgeEq(o, e)
    }),
    deleteNodeIds: before.nodes.filter((n) => !an.has(n.id)).map((n) => n.id),
    deleteEdgeIds: before.edges.filter((e) => !ae.has(e.id)).map((e) => e.id),
  }
}

export const diffSize = (d: GraphDiff) =>
  d.upsertNodes.length + d.upsertEdges.length + d.deleteNodeIds.length + d.deleteEdgeIds.length

/** 把差应用到一张图上（服务端增量保存与单测用） */
export function applyDiff(graph: RouteGraph, d: GraphDiff): RouteGraph {
  const delN = new Set(d.deleteNodeIds)
  const delE = new Set(d.deleteEdgeIds)
  const nodes = new Map(graph.nodes.filter((n) => !delN.has(n.id)).map((n) => [n.id, n] as const))
  for (const n of d.upsertNodes) nodes.set(n.id, n)
  const edges = new Map(graph.edges.filter((e) => !delE.has(e.id)).map((e) => [e.id, e] as const))
  for (const e of d.upsertEdges) edges.set(e.id, e)
  return { nodes: [...nodes.values()], edges: [...edges.values()] }
}

// ───────────────────────── 撤销栈 ─────────────────────────

/**
 * 撤销 / 重做（快照式，上限默认 200 步；路网编辑每一步都是整张图的不可变快照，结构共享，内存只多改动的部分）。
 * push 记「做之前」的样子；undo 传入当前的样子换回上一步；redo 反之。
 */
export class UndoHistory<T> {
  #past: { label: string; state: T }[] = []
  #future: { label: string; state: T }[] = []
  constructor(readonly limit = 200) {}
  push(label: string, before: T) {
    this.#past.push({ label, state: before })
    if (this.#past.length > this.limit) this.#past.splice(0, this.#past.length - this.limit)
    this.#future = []
  }
  undo(current: T): { label: string; state: T } | null {
    const step = this.#past.pop()
    if (!step) return null
    this.#future.push({ label: step.label, state: current })
    return step
  }
  redo(current: T): { label: string; state: T } | null {
    const step = this.#future.pop()
    if (!step) return null
    this.#past.push({ label: step.label, state: current })
    return step
  }
  /** 丢掉最近一步（不进重做栈）：比如只落了个起点就结束了 */
  drop() {
    this.#past.pop()
  }
  clear() {
    this.#past = []
    this.#future = []
  }
  get canUndo() {
    return this.#past.length > 0
  }
  get canRedo() {
    return this.#future.length > 0
  }
  get undoLabel() {
    return this.#past.at(-1)?.label
  }
  get redoLabel() {
    return this.#future.at(-1)?.label
  }
  get size() {
    return this.#past.length
  }
}

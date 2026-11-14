/**
 * 路网增量重算（二期 2C）：上次算好的「每台设备位 → 全部点位」结果按配对复用，只重算受影响的那些。
 *
 * 判定规则（全部保守，宁可多算也不漏算）：
 * - 点位 / 设备位的坐标或尺度参数变了（逐对输入指纹对不上）→ 它的全部配对受影响；
 * - 图变了：改动落在「只通向某个点位 / 设备位的末梢路段」上 → 只有那个点位 / 设备位的配对受影响；
 *   其余改动按连通分量算（分量里的起点 / 终点都受影响）；
 * - 受影响配对超过全部配对的 60%，或上次结果与当前整图对不上、缓存缺失时 → 退回全量并给出原因。
 *
 * 结果与全量逐项一致：复用的就是上次那张图算出的同一个对象，重算的走同一个纯函数（prepareOriginRouting +
 * routesFromPrepared），不引入近似。
 */
import { createHash } from 'node:crypto'
import {
  components,
  DEFAULT_ACCESSIBLE_SPEED,
  DEFAULT_WALK_SPEED,
  diffGraph,
  indexNodes,
  type PrecomputedRoute,
  type PrecomputeOptions,
  pathOf,
  prepareOriginRouting,
  prepareRouting,
  projectOnSegment,
  type RouteEdge,
  type RouteGraph,
  type RouteScale,
  reattachAnchor,
  routesFromPrepared,
  singleSource,
} from '@zhijing/core'

export interface RoutePairRoute extends PrecomputedRoute {
  /** 这一对（设备位坐标 + 点位坐标 + 尺度 / 速度参数）的指纹；变了就必须重算 */
  inputHash: string
  /** 点位坐标（上次算这一行时的）：点位移动后用来找它挂接的旧边 */
  poiX: number
  poiY: number
}

export interface CachedSlotRoutes {
  slotId: string
  networkVersion: number
  graphHash: string
  unit: 'm' | 'px'
  originOnNetwork: boolean
  originNodeId: string | null
  originX: number
  originY: number
  routes: RoutePairRoute[]
}

export interface RoutePoint {
  id: string
  x: number
  y: number
}

export interface ComputeRoutesInput {
  /** 本次要用的图（自动重挂之后） */
  graph: RouteGraph
  /** 本次开始前的图（库里的），用来判断改了什么 */
  before: RouteGraph
  networkVersion: number
  pois: RoutePoint[]
  slots: RoutePoint[]
  scale: RouteScale
  options: PrecomputeOptions
  /** 上次落库的结果 */
  previous: CachedSlotRoutes[]
  /** 受影响配对占比超过它就直接全量（默认 0.6） */
  maxAffectedRatio?: number
}

export interface ComputeRoutesOutput {
  mode: 'incremental' | 'full'
  /** 退回全量的原因；增量为 null */
  fallbackReason: string | null
  affectedPairs: number
  totalPairs: number
  slots: CachedSlotRoutes[]
}

const sha = (value: string) => createHash('sha256').update(value).digest('hex')

/** 整图指纹：节点与边按 id 排序后规范化（坐标、属性、时段都算进去） */
export function hashGraph(graph: RouteGraph): string {
  const nodes = [...graph.nodes]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((n) => `${n.id},${n.x},${n.y},${n.poiId ?? ''},${n.slotId ?? ''}`)
  const edges = [...graph.edges]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(
      (e) =>
        `${e.id},${e.from},${e.to},${e.kind},${e.accessible ? 1 : 0},${e.oneway ? 1 : 0},${
          e.openHours ? `${e.openHours.from}-${e.openHours.to}` : ''
        }`,
    )
  return sha(`n|${nodes.join(';')}|e|${edges.join(';')}`)
}

/** 尺度 / 速度参数指纹：它们变了，米数与步行分钟全变，所有配对都要重算 */
export function hashOptions(scale: RouteScale, options: PrecomputeOptions): string {
  return sha(
    JSON.stringify({
      scale,
      walkSpeed: options.walkSpeed ?? null,
      accessibleSpeed: options.accessibleSpeed ?? null,
      stairsPenalty: options.stairsPenalty ?? null,
      accessible: options.accessible ?? null,
      maxSnapPx: options.maxSnapPx,
      originNearPx: options.originNearPx ?? null,
    }),
  )
}

/** 一对（设备位、点位）的输入指纹：两边坐标 + 尺度参数 */
export function pairInputHash(slot: RoutePoint, poi: RoutePoint, optionHash: string): string {
  return sha(`${slot.id}:${slot.x},${slot.y}|${poi.id}:${poi.x},${poi.y}|${optionHash}`)
}

function makePrepared(
  graph: RouteGraph,
  pois: RoutePoint[],
  scale: RouteScale,
  options: PrecomputeOptions,
) {
  return prepareOriginRouting(
    graph,
    pois.map((p) => ({ poiId: p.id, x: p.x, y: p.y })),
    scale,
    options,
  )
}

function toCached(
  slot: RoutePoint,
  result: ReturnType<typeof routesFromPrepared>,
  pois: RoutePoint[],
  optionHash: string,
  graphHash: string,
  networkVersion: number,
): CachedSlotRoutes {
  const byPoi = new Map(pois.map((p) => [p.id, p] as const))
  return {
    slotId: slot.id,
    networkVersion,
    graphHash,
    unit: result.unit,
    originOnNetwork: result.originOnNetwork,
    originNodeId: result.originNodeId,
    originX: slot.x,
    originY: slot.y,
    routes: result.routes.flatMap((route) => {
      const poi = byPoi.get(route.poiId)
      return poi
        ? [{ ...route, inputHash: pairInputHash(slot, poi, optionHash), poiX: poi.x, poiY: poi.y }]
        : []
    }),
  }
}

/** 全量：一次挂接点位，逐台设备位算全部路线 */
export function computeFullRoutes(input: Omit<ComputeRoutesInput, 'previous' | 'before'>): {
  slots: CachedSlotRoutes[]
  totalPairs: number
} {
  const graphHash = hashGraph(input.graph)
  const optionHash = hashOptions(input.scale, input.options)
  const prepared = makePrepared(input.graph, input.pois, input.scale, input.options)
  const slots = input.slots.map((slot) =>
    toCached(
      slot,
      routesFromPrepared(prepared, { slotId: slot.id, x: slot.x, y: slot.y }),
      input.pois,
      optionHash,
      graphHash,
      input.networkVersion,
    ),
  )
  return { slots, totalPairs: input.slots.length * input.pois.length }
}

/** 设备位到「指定点位子集」的路线：只跑这几个目标（singleSource 早停），路径复原与全量同一套 */
function selectRoutes(
  prepared: ReturnType<typeof prepareOriginRouting>,
  slot: RoutePoint,
  pois: RoutePoint[],
  wanted: ReadonlySet<string>,
): {
  unit: 'm' | 'px'
  originOnNetwork: boolean
  originNodeId: string | null
  routes: PrecomputedRoute[]
} {
  const options = prepared.options
  const anchored = reattachAnchor(
    prepared.graph,
    { id: slot.id, kind: 'slot', x: slot.x, y: slot.y },
    {
      maxDistancePx: options.maxSnapPx,
      nearPx: options.originNearPx ?? 0,
      newId: prepared.nextId,
    },
  )
  const graph = anchored.skipped ? prepared.graph : anchored.graph
  const start = anchored.skipped ? null : anchored.entryNodeId
  const rg = prepareRouting(graph, prepared.scale, options)
  const speed = options.accessible
    ? (options.accessibleSpeed ?? DEFAULT_ACCESSIBLE_SPEED)
    : (options.walkSpeed ?? DEFAULT_WALK_SPEED)
  const targets = pois.filter((p) => wanted.has(p.id))
  const goalIds = targets
    .map((p) => prepared.targetNode.get(p.id))
    .filter((id): id is string => Boolean(id) && rg.index.has(id as string))
  const ss = start ? singleSource(rg, start, goalIds) : null
  const startIdx = start === null ? undefined : rg.index.get(start)
  const routes = targets.map((target): PrecomputedRoute => {
    const off = (reason: NonNullable<PrecomputedRoute['reason']>): PrecomputedRoute => ({
      poiId: target.id,
      reachable: false,
      reason,
      path: [],
      meters: null,
      minutes: null,
      lengthPx: 0,
      hasStairs: false,
    })
    if (!ss || startIdx === undefined) return off('origin_off_network')
    const goalId = prepared.targetNode.get(target.id)
    if (!goalId) return off('target_off_network')
    const goal = rg.index.get(goalId)
    if (goal === undefined) return off('target_off_network')
    const cost = ss.dist[goal] as number
    if (!Number.isFinite(cost)) return off('no_path')
    const p = pathOf(rg, startIdx, goal, cost, ss.prevArc)
    // 与 @zhijing/core routesFromPrepared 完全相同的取整与去重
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
      path.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10)
    }
    const meters = rg.unit === 'm' ? Math.round(p.length * 10) / 10 : null
    return {
      poiId: target.id,
      reachable: true,
      path,
      meters,
      minutes: meters === null ? null : Math.max(1, Math.ceil(meters / speed / 60)),
      lengthPx: Math.round(lengthPx * 10) / 10,
      hasStairs: p.hasStairs,
    }
  })
  return { unit: rg.unit, originOnNetwork: start !== null, originNodeId: start, routes }
}

type Pt = { x: number; y: number }

interface Attachment {
  /** 点位入口节点坐标 */
  entry: Pt
  /** 入口接到路网的位置（垂足或节点）；直接挂在节点上时与 entry 相同 */
  foot: Pt
}

/** 新图里每个点位的挂接方式（prepareOriginRouting 之后：入口节点 + 它接到哪里） */
function attachmentsOf(graph: RouteGraph): Map<string, Attachment> {
  const nodes = indexNodes(graph)
  const incident = new Map<string, RouteEdge[]>()
  for (const e of graph.edges) {
    incident.set(e.from, [...(incident.get(e.from) ?? []), e])
    incident.set(e.to, [...(incident.get(e.to) ?? []), e])
  }
  const out = new Map<string, Attachment>()
  for (const n of graph.nodes) {
    if (!n.poiId) continue
    const entry = { x: n.x, y: n.y }
    const list = incident.get(n.id) ?? []
    let foot = entry
    if (list.length === 1) {
      const edge = list[0] as RouteEdge
      const other = nodes.get(edge.from === n.id ? edge.to : edge.from)
      if (other) foot = { x: other.x, y: other.y }
    }
    out.set(n.poiId, { entry, foot })
  }
  return out
}

/** 上次结果里这个点位的挂接方式：路线最后两点 = 垂足 → 入口（没有拆边时两点重合） */
function previousAttachment(rows: readonly CachedSlotRoutes[], poiId: string): Attachment | null {
  for (const row of rows) {
    const route = row.routes.find((r) => r.poiId === poiId)
    if (!route || route.path.length < 2) continue
    const n = route.path.length
    const entry = { x: route.path[n - 2] as number, y: route.path[n - 1] as number }
    if (n >= 4) {
      const before = { x: route.path[n - 4] as number, y: route.path[n - 3] as number }
      if (Math.hypot(before.x - entry.x, before.y - entry.y) > 0.5) return { entry, foot: before }
    }
    return { entry, foot: entry }
  }
  return null
}

/** 折线是否经过某个点（顶点或在某段上）。先看包围盒，避免对每条路线逐段算投影 */
function pathTouchesPoint(path: readonly number[], point: Pt): boolean {
  if (path.length < 2) return false
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (let i = 0; i + 1 < path.length; i += 2) {
    const x = path[i] as number
    const y = path[i + 1] as number
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  if (point.x < minX - 0.5 || point.x > maxX + 0.5) return false
  if (point.y < minY - 0.5 || point.y > maxY + 0.5) return false
  for (let i = 0; i + 3 < path.length; i += 2) {
    const p = { x: path[i] as number, y: path[i + 1] as number }
    const q = { x: path[i + 2] as number, y: path[i + 3] as number }
    if (projectOnSegment(point, p, q).distance < 0.5) return true
  }
  return false
}

/** 图变化的影响范围：末梢路段只影响它通向的点位 / 设备位；其余按连通分量 */
function affectedByGraphChange(before: RouteGraph, after: RouteGraph) {
  const diff = diffGraph(before, after)
  if (
    !diff.upsertNodes.length &&
    !diff.upsertEdges.length &&
    !diff.deleteNodeIds.length &&
    !diff.deleteEdgeIds.length
  )
    return {
      poiIds: new Set<string>(),
      slotIds: new Set<string>(),
      nodes: new Set<string>(),
      broad: false,
    }

  const beforeNodes = indexNodes(before)
  const afterNodes = indexNodes(after)
  const degree = (graph: RouteGraph) => {
    const d = new Map<string, number>()
    for (const e of graph.edges) {
      d.set(e.from, (d.get(e.from) ?? 0) + 1)
      d.set(e.to, (d.get(e.to) ?? 0) + 1)
    }
    return d
  }
  const beforeDeg = degree(before)
  const afterDeg = degree(after)
  const poiIds = new Set<string>()
  const slotIds = new Set<string>()
  const broadNodes = new Set<string>()
  let broad = false

  const leafTarget = (
    nodeId: string,
    nodes: Map<string, { poiId?: string | null; slotId?: string | null }>,
    deg: Map<string, number>,
  ) => {
    const node = nodes.get(nodeId)
    if (!node || (deg.get(nodeId) ?? 0) > 1) return false
    if (node.poiId) poiIds.add(node.poiId)
    else if (node.slotId) slotIds.add(node.slotId)
    else return false
    return true
  }

  for (const edge of diff.upsertEdges) {
    const a = leafTarget(edge.from, afterNodes, afterDeg)
    const b = leafTarget(edge.to, afterNodes, afterDeg)
    // 末梢边只影响它通向的那个点位 / 设备位；两端都普通才按分量算
    if (!a && !b) {
      broad = true
      broadNodes.add(edge.from)
      broadNodes.add(edge.to)
    }
  }
  const beforeEdges = new Map(before.edges.map((e) => [e.id, e] as const))
  for (const id of diff.deleteEdgeIds) {
    const edge = beforeEdges.get(id)
    if (!edge) continue
    const a = leafTarget(edge.from, beforeNodes, beforeDeg)
    const b = leafTarget(edge.to, beforeNodes, beforeDeg)
    if (!a && !b) {
      broad = true
      broadNodes.add(edge.from)
      broadNodes.add(edge.to)
    }
  }
  for (const n of diff.upsertNodes) {
    const node = afterNodes.get(n.id)
    if (node?.poiId) poiIds.add(node.poiId)
    else if (node?.slotId) slotIds.add(node.slotId)
    else broadNodes.add(n.id)
  }
  for (const id of diff.deleteNodeIds) {
    const node = beforeNodes.get(id)
    if (node?.poiId) poiIds.add(node.poiId)
    else if (node?.slotId) slotIds.add(node.slotId)
    else broadNodes.add(id)
  }

  const nodeSet = new Set<string>(broadNodes)
  if (broad || broadNodes.size) {
    // 两个图的连通分量都算上：删边造成分裂时，删除前那一侧也要算
    for (const graph of [after, before]) {
      for (const comp of components(graph)) {
        if (comp.some((id) => broadNodes.has(id))) for (const id of comp) nodeSet.add(id)
      }
    }
    for (const graph of [after, before]) {
      const nodes = indexNodes(graph)
      for (const id of nodeSet) {
        const node = nodes.get(id)
        if (node?.poiId) poiIds.add(node.poiId)
        else if (node?.slotId) slotIds.add(node.slotId)
      }
    }
  }
  return { poiIds, slotIds, nodes: nodeSet, broad }
}

/**
 * 增量：判断受影响配对，能复用就复用，受影响范围过大 / 缓存对不上就退回全量。
 * 返回的 slots 已是「本次的完整结果」，调用方直接落库即可。
 */
export function computeRoutes(input: ComputeRoutesInput): ComputeRoutesOutput {
  const totalPairs = input.slots.length * input.pois.length
  const optionHash = hashOptions(input.scale, input.options)
  const graphHash = hashGraph(input.graph)
  const previousHash = hashGraph(input.before)
  const maxRatio = input.maxAffectedRatio ?? 0.6

  const fallback = (reason: string): ComputeRoutesOutput => {
    const full = computeFullRoutes(input)
    return {
      mode: 'full',
      fallbackReason: reason,
      affectedPairs: totalPairs,
      totalPairs,
      slots: full.slots,
    }
  }

  if (!input.previous.length) return fallback('cache_missing')
  if (totalPairs === 0)
    return { mode: 'incremental', fallbackReason: null, affectedPairs: 0, totalPairs: 0, slots: [] }
  // 上次结果必须是在「本次开始前的图」上算的；否则配对关系不可比
  if (input.previous.some((row) => row.graphHash !== previousHash)) return fallback('cache_stale')

  const prevBySlot = new Map(input.previous.map((r) => [r.slotId, r] as const))
  const poiById = new Map(input.pois.map((p) => [p.id, p] as const))
  // 点位挂接（含垂足拆边）只算一次：既用来判定挂接变化，也用来重算受影响的路线
  const prepared = makePrepared(input.graph, input.pois, input.scale, input.options)
  const changed = affectedByGraphChange(input.before, input.graph)

  const movedSlots = new Set<string>()
  const movedPois = new Set<string>()
  for (const slot of input.slots) {
    const previous = prevBySlot.get(slot.id)
    if (!previous) {
      movedSlots.add(slot.id)
      continue
    }
    if (previous.originX !== slot.x || previous.originY !== slot.y) {
      movedSlots.add(slot.id)
      continue
    }
    for (const route of previous.routes) {
      const poi = poiById.get(route.poiId)
      if (!poi) continue
      if (route.inputHash !== pairInputHash(slot, poi, optionHash)) movedPois.add(poi.id)
    }
  }
  // 点位挂接会拆边：点位移动 / 新增 / 删除会改变挂接点，经过那里的路线会多（或少）一个顶点，
  // 甚至让别的点位改挂到新入口上。按「上次的挂接方式 vs 这次的挂接方式」判断：
  // 变了的点位自己的路线全部重算；旧路径经过旧 / 新挂接点的其它路线也重算。
  const corridor = new Map<string, Set<string>>()
  const markPair = (slotId: string, poiId: string) => {
    const key = `${slotId}:${poiId}`
    corridor.set(key, (corridor.get(key) ?? new Set<string>()).add(key))
  }
  const markCorridor = (poiId: string, oldA: Attachment | null, newA: Attachment | null) => {
    for (const slot of input.slots) {
      markPair(slot.id, poiId)
      const previous = prevBySlot.get(slot.id)
      if (!previous) continue
      for (const route of previous.routes) {
        if (route.poiId === poiId) continue
        const touched =
          (oldA &&
            (pathTouchesPoint(route.path, oldA.foot) ||
              pathTouchesPoint(route.path, oldA.entry))) ||
          (newA &&
            (pathTouchesPoint(route.path, newA.foot) || pathTouchesPoint(route.path, newA.entry)))
        if (touched) markPair(slot.id, route.poiId)
      }
    }
  }
  const previousPoiIds = new Set<string>()
  for (const row of input.previous) for (const route of row.routes) previousPoiIds.add(route.poiId)
  const newPoiIds = new Set(input.pois.map((p) => p.id))
  const deletedPoiIds = [...previousPoiIds].filter((id) => !newPoiIds.has(id))
  const newAttachments = attachmentsOf(prepared.graph)

  // 只有点位集合 / 位置真的变了才需要比对挂接（图本身的改动走下面的分量规则）
  const graphChanged = graphHash !== previousHash
  if (
    graphChanged ||
    movedPois.size ||
    deletedPoiIds.length ||
    input.pois.some((p) => !previousPoiIds.has(p.id))
  ) {
    // 已经有信号节点（显式入口）的点位不拆边：它挪动只改自己的末梢，不影响旁路线
    const explicit = new Set(
      [...input.graph.nodes, ...input.before.nodes]
        .filter((n) => n.poiId)
        .map((n) => n.poiId as string),
    )
    for (const poi of input.pois) {
      const oldA = previousAttachment(input.previous, poi.id)
      const newA = newAttachments.get(poi.id) ?? null
      const moved = movedPois.has(poi.id)
      // 自己挪了，或挂接点变了（别的点位挪走后它改挂了）
      const reattached =
        moved ||
        (oldA !== null &&
          newA !== null &&
          Math.hypot(oldA.foot.x - newA.foot.x, oldA.foot.y - newA.foot.y) > 0.5)
      if (!reattached) continue
      if (explicit.has(poi.id) || oldA === null) {
        for (const slot of input.slots) markPair(slot.id, poi.id)
        continue
      }
      markCorridor(poi.id, oldA, newA)
    }
    for (const poiId of deletedPoiIds) {
      const oldA = previousAttachment(input.previous, poiId)
      if (explicit.has(poiId)) {
        for (const slot of input.slots) markPair(slot.id, poiId)
        continue
      }
      markCorridor(poiId, oldA, null)
    }
  }

  // 图改动落在末梢：只影响那个点位 / 设备位；其余按分量
  const graphPoiIds = changed.poiIds
  const graphSlotIds = changed.slotIds
  const graphNodes = changed.nodes
  if (graphNodes.size) {
    const nodes = indexNodes(input.graph)
    for (const [id, node] of nodes) {
      if (!graphNodes.has(id)) continue
      if (node.poiId) graphPoiIds.add(node.poiId)
      else if (node.slotId) graphSlotIds.add(node.slotId)
    }
  }
  // 没挂上路网的起点 / 终点靠垂足吸附：图一变就可能换位置，保守算受影响
  const attachedPois = new Set<string>()
  const attachedSlots = new Set<string>()
  for (const node of input.graph.nodes) {
    if (node.poiId) attachedPois.add(node.poiId)
    if (node.slotId) attachedSlots.add(node.slotId)
  }
  const unattachedSlots = input.slots.filter((s) => !attachedSlots.has(s.id)).map((s) => s.id)

  // 图里改了真实路段（分量 / 内部节点）时，没挂上路网、靠垂足吸附的起点可能换位置
  const structuralChange = changed.nodes.size > 0
  const slotAffected = (slot: RoutePoint) =>
    movedSlots.has(slot.id) ||
    graphSlotIds.has(slot.id) ||
    (structuralChange && unattachedSlots.includes(slot.id))
  const poiAffected = (poi: RoutePoint) => movedPois.has(poi.id) || graphPoiIds.has(poi.id)

  const affectedKeys = new Set<string>()
  for (const [key] of corridor) affectedKeys.add(key)
  for (const slot of input.slots) {
    const previous = prevBySlot.get(slot.id)
    const all = slotAffected(slot)
    for (const poi of input.pois) {
      const known = previous?.routes.some((r) => r.poiId === poi.id) ?? false
      if (all || poiAffected(poi) || !known) affectedKeys.add(`${slot.id}:${poi.id}`)
    }
  }
  if (affectedKeys.size > Math.ceil(totalPairs * maxRatio)) return fallback('affected_too_many')

  // 内容包「边上自带米数」模式要按比例重分摊，复用的路线米数不能直接沿用 → 退回全量
  if (prepared.perEdge) return fallback('edge_meters_unsupported')

  const slots = input.slots.map((slot) => {
    const previous = prevBySlot.get(slot.id)
    const affectedPois = input.pois.filter((poi) => affectedKeys.has(`${slot.id}:${poi.id}`))
    const stamp = (route: PrecomputedRoute, poi: RoutePoint): RoutePairRoute => ({
      ...route,
      inputHash: pairInputHash(slot, poi, optionHash),
      poiX: poi.x,
      poiY: poi.y,
    })
    if (previous && !affectedPois.length)
      return {
        ...previous,
        networkVersion: input.networkVersion,
        graphHash,
        originX: slot.x,
        originY: slot.y,
        routes: input.pois.flatMap((poi) => {
          const route = previous.routes.find((r) => r.poiId === poi.id)
          return route ? [stamp(route, poi)] : []
        }),
      }

    // 整台设备都受影响（新设备位 / 起点挪动 / 图里真实路段变了）→ 直接全量一遍这台
    if (!previous || affectedPois.length === input.pois.length)
      return toCached(
        slot,
        routesFromPrepared(prepared, { slotId: slot.id, x: slot.x, y: slot.y }),
        input.pois,
        optionHash,
        graphHash,
        input.networkVersion,
      )

    // 只重算受影响的几个目标；其余路线原样复用
    const subset = selectRoutes(prepared, slot, input.pois, new Set(affectedPois.map((p) => p.id)))
    const fresh = new Map(subset.routes.map((r) => [r.poiId, r] as const))
    const old = new Map(previous.routes.map((r) => [r.poiId, r] as const))
    return {
      slotId: slot.id,
      networkVersion: input.networkVersion,
      graphHash,
      unit: subset.unit,
      originOnNetwork: subset.originOnNetwork,
      originNodeId: subset.originNodeId,
      originX: slot.x,
      originY: slot.y,
      routes: input.pois.flatMap((poi) => {
        const route = fresh.get(poi.id) ?? old.get(poi.id)
        return route ? [stamp(route, poi)] : []
      }),
    }
  })
  return {
    mode: 'incremental',
    fallbackReason: null,
    affectedPairs: affectedKeys.size,
    totalPairs,
    slots,
  }
}

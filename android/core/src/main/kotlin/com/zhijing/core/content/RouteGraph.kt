package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageRouteEdgeKind
import com.zhijing.core.generated.pkg.PackageRouteNetwork
import com.zhijing.core.generated.pkg.PackageRoutes
import java.util.PriorityQueue
import kotlin.math.ceil
import kotlin.math.hypot
import kotlin.math.max

/**
 * 终端离线寻路：逐行照抄 web/packages/core/src/route-graph.ts 的寻路部分（docs/路网与寻路.md §4–5），
 * 读内容包 v1.2 的 routes.json（@zhijing/pack routes.ts 同一规则）：
 * - 只取一个空间的节点与路段；长度用路段自带的 lengthMeters，一张网里有一条没有米数就整张按像素（不报米数与用时）；
 * - A*：代价 = 长度，台阶 × stairsPenalty；启发 = 直线像素 × 全图每像素最小代价（可采纳）；
 * - 无障碍：只走 accessible 且不是台阶的边；单向只加正向弧；给了当地时间就排除不在通行时段的边；
 * - 顺游：目的地 ≤ 8 个 Held-Karp 精确最优，更多最近邻 + 2-opt（开放路径，不回起点）。
 * 测试向量 core/src/test/resources/route-v12.json 与 Node 端同一份字节。
 */
enum class EdgeKind { WALKWAY, ROAD, STAIRS, RAMP }

data class RouteNode(
    val id: String,
    val x: Double,
    val y: Double,
    val poiId: String? = null,
    val slotId: String? = null,
)

data class RouteEdge(
    val id: String,
    val from: String,
    val to: String,
    val kind: EdgeKind = EdgeKind.WALKWAY,
    val accessible: Boolean = true,
    val oneway: Boolean = false,
    val openFrom: String? = null,
    val openTo: String? = null,
    /** 米；null 表示这条路段没有尺度 */
    val lengthM: Double? = null,
) {
    val isAccessible: Boolean get() = kind != EdgeKind.STAIRS && accessible
}

data class RouteGraph(val nodes: List<RouteNode>, val edges: List<RouteEdge>) {
    val isEmpty: Boolean get() = edges.isEmpty()

    companion object {
        val EMPTY = RouteGraph(emptyList(), emptyList())

        /** routes.json → 某个空间的路网与它的设置（没有这一空间的设置时为 null，用默认速度与惩罚） */
        fun fromPackage(routes: PackageRoutes, spaceId: String): Pair<RouteGraph, PackageRouteNetwork?> {
            val nodes = routes.nodes.filter { it.spaceId == spaceId }
            val ids = nodes.mapTo(HashSet()) { it.id }
            val graph = RouteGraph(
                nodes = nodes.map { RouteNode(it.id, it.x, it.y, it.poiId, it.slotId) },
                edges = routes.edges.filter { it.from in ids && it.to in ids }.map {
                    RouteEdge(
                        id = it.id,
                        from = it.from,
                        to = it.to,
                        kind = when (it.kind) {
                            PackageRouteEdgeKind.ROAD -> EdgeKind.ROAD
                            PackageRouteEdgeKind.STAIRS -> EdgeKind.STAIRS
                            PackageRouteEdgeKind.RAMP -> EdgeKind.RAMP
                            else -> EdgeKind.WALKWAY
                        },
                        accessible = it.accessible,
                        oneway = it.oneway ?: false,
                        openFrom = it.openHours?.from,
                        openTo = it.openHours?.to,
                        lengthM = it.lengthMeters,
                    )
                },
            )
            return graph to routes.networks?.firstOrNull { it.spaceId == spaceId }
        }
    }
}

data class RouteOptions(
    /** 无障碍模式：只走无障碍可通行的边（台阶一律不走） */
    val accessible: Boolean = false,
    /** 普通模式下台阶的代价倍数（默认 3） */
    val stairsPenalty: Double = RoutePlanner.DEFAULT_STAIRS_PENALTY,
    /** 当地时间 HH:mm：给了就排除不在通行时段的边 */
    val at: String? = null,
    val walkSpeed: Double = RoutePlanner.DEFAULT_WALK_SPEED,
    val accessibleSpeed: Double = RoutePlanner.DEFAULT_ACCESSIBLE_SPEED,
) {
    companion object {
        /** 用包里这一空间的路网设置（速度、台阶惩罚） */
        fun of(network: PackageRouteNetwork?, accessible: Boolean, at: String? = null) = RouteOptions(
            accessible = accessible,
            stairsPenalty = network?.stairsPenalty ?: RoutePlanner.DEFAULT_STAIRS_PENALTY,
            at = at,
            walkSpeed = network?.walkSpeed ?: RoutePlanner.DEFAULT_WALK_SPEED,
            accessibleSpeed = network?.accessibleSpeed ?: RoutePlanner.DEFAULT_ACCESSIBLE_SPEED,
        )
    }
}

/** 点位 / 设备位 / 节点 → 路网节点 */
sealed interface RouteEndpoint {
    data class Poi(val poiId: String) : RouteEndpoint
    data class Slot(val slotId: String) : RouteEndpoint
    data class Node(val nodeId: String) : RouteEndpoint
}

class PathResult(
    val nodeIds: List<String>,
    val edgeIds: List<String>,
    /** 实际长度（米或像素，见 [RoutingGraph.metric]） */
    val length: Double,
    /** 代价（含台阶惩罚） */
    val cost: Double,
    val hasStairs: Boolean,
    /** 沿线底图像素点 */
    val points: List<Pair<Double, Double>>,
    /** 每条路段的长度（与 [length] 同单位），与 points 的相邻两点一一对应 */
    val lengths: List<Double> = emptyList(),
)

class RouteLeg(
    val path: PathResult,
    val from: RouteEndpoint,
    val to: RouteEndpoint,
    /** 米；没有尺度时为 null */
    val meters: Double?,
    /** 步行秒数；没有尺度时为 null */
    val seconds: Double?,
)

sealed interface RoutePlan {
    val accessible: Boolean

    data class Reachable(
        val legs: List<RouteLeg>,
        /** 目的地实际访问顺序（入参 stops 的下标） */
        val order: List<Int>,
        val meters: Double?,
        val seconds: Double?,
        val lengthPx: Double,
        val hasStairs: Boolean,
        override val accessible: Boolean,
    ) : RoutePlan

    data class Unreachable(
        val reason: Reason,
        /** 出问题的目的地（入参 stops 的下标）；起点问题时为 null */
        val stop: Int?,
        override val accessible: Boolean,
    ) : RoutePlan

    enum class Reason(val key: String) {
        START_NOT_ON_NETWORK("start_not_on_network"),
        STOP_NOT_ON_NETWORK("stop_not_on_network"),
        NO_PATH("no_path"),
    }
}

/** 预处理好的寻路图：同一张图多次寻路复用 */
class RoutingGraph internal constructor(
    val nodes: Map<String, RouteNode>,
    internal val adj: Map<String, List<Arc>>,
    /** 有尺度：长度单位为米；否则为像素 */
    val metric: Boolean,
    internal val minCostPerPx: Double,
)

internal class Arc(val to: String, val edge: RouteEdge, val length: Double, val cost: Double)

object RoutePlanner {
    const val DEFAULT_WALK_SPEED = 1.1
    const val DEFAULT_ACCESSIBLE_SPEED = 0.8
    const val DEFAULT_STAIRS_PENALTY = 3.0

    private fun toMinutes(hhmm: String): Int {
        val parts = hhmm.split(":")
        return (parts.getOrNull(0)?.toIntOrNull() ?: 0) * 60 + (parts.getOrNull(1)?.toIntOrNull() ?: 0)
    }

    /** 通行时段判断，支持跨午夜（22:00–06:00） */
    fun isOpenAt(from: String?, to: String?, at: String?): Boolean {
        if (from == null || to == null || at == null) return true
        val t = toMinutes(at)
        val a = toMinutes(from)
        val b = toMinutes(to)
        return if (a <= b) t >= a && t < b else t >= a || t < b
    }

    /** 这张网是否按米：每条路段都有米数 */
    fun isMetric(graph: RouteGraph): Boolean = graph.edges.isNotEmpty() && graph.edges.all { it.lengthM != null }

    fun prepare(graph: RouteGraph, options: RouteOptions = RouteOptions()): RoutingGraph {
        val nodes = graph.nodes.associateBy { it.id }
        val metric = isMetric(graph)
        val adj = HashMap<String, MutableList<Arc>>()
        for (n in graph.nodes) adj[n.id] = ArrayList()
        var minCostPerPx = Double.POSITIVE_INFINITY
        for (e in graph.edges) {
            val a = nodes[e.from] ?: continue
            val b = nodes[e.to] ?: continue
            if (a.id == b.id) continue
            if (options.accessible && !e.isAccessible) continue
            if (!isOpenAt(e.openFrom, e.openTo, options.at)) continue
            val px = hypot(b.x - a.x, b.y - a.y)
            val length = if (metric) e.lengthM!! else px
            val cost = if (e.kind == EdgeKind.STAIRS) length * options.stairsPenalty else length
            if (px > 0) minCostPerPx = minOf(minCostPerPx, length / px)
            adj.getValue(a.id).add(Arc(b.id, e, length, cost))
            if (!e.oneway) adj.getValue(b.id).add(Arc(a.id, e, length, cost))
        }
        return RoutingGraph(nodes, adj, metric, if (minCostPerPx.isFinite()) minCostPerPx else 0.0)
    }

    /** A*：距离权重 + 台阶惩罚；PriorityQueue 懒删除（弹出已关闭的节点直接跳过） */
    fun findPath(rg: RoutingGraph, fromId: String, toId: String): PathResult? {
        val goal = rg.nodes[toId] ?: return null
        if (fromId !in rg.nodes) return null
        fun h(id: String): Double {
            val n = rg.nodes.getValue(id)
            return hypot(n.x - goal.x, n.y - goal.y) * rg.minCostPerPx
        }
        val g = HashMap<String, Double>()
        g[fromId] = 0.0
        val prev = HashMap<String, Pair<String, Arc>>()
        val closed = HashSet<String>()
        val open = PriorityQueue<Pair<String, Double>>(compareBy { it.second })
        open.add(fromId to h(fromId))
        while (open.isNotEmpty()) {
            val cur = open.poll()!!.first
            if (cur == toId) break
            if (!closed.add(cur)) continue
            val base = g.getValue(cur)
            for (arc in rg.adj[cur].orEmpty()) {
                val next = base + arc.cost
                if (next < (g[arc.to] ?: Double.POSITIVE_INFINITY)) {
                    g[arc.to] = next
                    prev[arc.to] = cur to arc
                    open.add(arc.to to next + h(arc.to))
                }
            }
        }
        val total = g[toId] ?: return null
        val nodeIds = ArrayList<String>().apply { add(toId) }
        val edgeIds = ArrayList<String>()
        val lengths = ArrayList<Double>()
        var length = 0.0
        var stairs = false
        var at = toId
        while (at != fromId) {
            val (from, arc) = prev.getValue(at)
            edgeIds.add(arc.edge.id)
            lengths.add(arc.length)
            length += arc.length
            stairs = stairs || arc.edge.kind == EdgeKind.STAIRS
            at = from
            nodeIds.add(at)
        }
        nodeIds.reverse()
        edgeIds.reverse()
        lengths.reverse()
        return PathResult(
            nodeIds = nodeIds,
            edgeIds = edgeIds,
            length = length,
            cost = total,
            hasStairs = stairs,
            points = nodeIds.map { rg.nodes.getValue(it).let { n -> n.x to n.y } },
            lengths = lengths,
        )
    }

    fun endpointNode(graph: RouteGraph, ep: RouteEndpoint): String? = when (ep) {
        is RouteEndpoint.Node -> ep.nodeId.takeIf { id -> graph.nodes.any { it.id == id } }
        is RouteEndpoint.Poi -> graph.nodes.firstOrNull { it.poiId == ep.poiId }?.id
        is RouteEndpoint.Slot -> graph.nodes.firstOrNull { it.slotId == ep.slotId }?.id
    }

    /**
     * 多目的地顺序（开放路径）。cost[i][j] 为第 i 点到第 j 点的代价（0 号是起点，Infinity 表示不可达）。
     * 返回目的地的访问顺序（1 起的下标）。
     */
    fun orderStops(cost: Array<DoubleArray>): List<Int> {
        val k = cost.size - 1
        if (k <= 0) return emptyList()
        fun c(i: Int, j: Int) = cost[i][j]
        if (k <= 8) {
            val full = (1 shl k) - 1
            val dp = Array(1 shl k) { DoubleArray(k) { Double.POSITIVE_INFINITY } }
            val parent = Array(1 shl k) { IntArray(k) { -1 } }
            for (j in 0 until k) dp[1 shl j][j] = c(0, j + 1)
            for (mask in 1..full) for (j in 0 until k) {
                val cur = dp[mask][j]
                if (mask and (1 shl j) == 0 || !cur.isFinite()) continue
                for (n in 0 until k) {
                    if (mask and (1 shl n) != 0) continue
                    val next = mask or (1 shl n)
                    val v = cur + c(j + 1, n + 1)
                    if (v < dp[next][n]) {
                        dp[next][n] = v
                        parent[next][n] = j
                    }
                }
            }
            var last = 0
            for (j in 1 until k) if (dp[full][j] < dp[full][last]) last = j
            if (!dp[full][last].isFinite()) return (1..k).toList() // 有不可达的点：保持原顺序，由调用方报告
            val order = ArrayList<Int>()
            var mask = full
            var j = last
            while (j >= 0) {
                order.add(j + 1)
                val p = parent[mask][j]
                mask = mask and (1 shl j).inv()
                j = p
            }
            return order.reversed()
        }
        // 最近邻
        val left = LinkedHashSet((1..k).toList())
        val order = ArrayList<Int>()
        var at = 0
        while (left.isNotEmpty()) {
            var best = -1
            for (j in left) if (best < 0 || c(at, j) < c(at, best)) best = j
            order.add(best)
            left.remove(best)
            at = best
        }
        // 2-opt（代价可不对称，按整段重算）
        fun total(o: List<Int>): Double = o.indices.sumOf { i -> c(if (i == 0) 0 else o[i - 1], o[i]) }
        var improved = true
        var best = total(order)
        while (improved) {
            improved = false
            for (i in 0 until k - 1) for (j in i + 1 until k) {
                val cand = order.subList(0, i) + order.subList(i, j + 1).reversed() + order.subList(j + 1, order.size)
                val v = total(cand)
                if (v + 1e-9 < best) {
                    best = v
                    order.clear()
                    order.addAll(cand)
                    improved = true
                }
            }
        }
        return order
    }

    /** 规划路线：起点 → 一个或多个目的地；optimizeOrder 为真时按路网代价重排目的地顺序（顺游） */
    fun plan(
        graph: RouteGraph,
        from: RouteEndpoint,
        stops: List<RouteEndpoint>,
        options: RouteOptions = RouteOptions(),
        optimizeOrder: Boolean = false,
    ): RoutePlan {
        val accessible = options.accessible
        val start = endpointNode(graph, from) ?: return RoutePlan.Unreachable(RoutePlan.Reason.START_NOT_ON_NETWORK, null, accessible)
        val ids = ArrayList<String>().apply { add(start) }
        stops.forEachIndexed { i, s ->
            ids.add(endpointNode(graph, s) ?: return RoutePlan.Unreachable(RoutePlan.Reason.STOP_NOT_ON_NETWORK, i, accessible))
        }
        val rg = prepare(graph, options)
        val cache = HashMap<Long, PathResult?>()
        fun path(i: Int, j: Int): PathResult? = cache.getOrPut(i.toLong() * 1000 + j) { findPath(rg, ids[i], ids[j]) }
        var order = stops.indices.map { it + 1 }
        if (optimizeOrder && stops.size > 1) {
            val cost = Array(ids.size) { i -> DoubleArray(ids.size) { j -> if (i == j) 0.0 else path(i, j)?.cost ?: Double.POSITIVE_INFINITY } }
            order = orderStops(cost)
        }
        val speed = if (accessible) options.accessibleSpeed else options.walkSpeed
        val legs = ArrayList<RouteLeg>()
        var prev = 0
        for (j in order) {
            val p = path(prev, j) ?: return RoutePlan.Unreachable(RoutePlan.Reason.NO_PATH, j - 1, accessible)
            val meters = if (rg.metric) p.length else null
            legs.add(RouteLeg(p, if (prev == 0) from else stops[prev - 1], stops[j - 1], meters, meters?.div(speed)))
            prev = j
        }
        fun sum(f: (RouteLeg) -> Double?): Double? = if (legs.any { f(it) == null }) null else legs.sumOf { f(it)!! }
        val lengthPx = legs.sumOf { leg ->
            leg.path.points.zipWithNext().sumOf { (a, b) -> hypot(b.first - a.first, b.second - a.second) }
        }
        return RoutePlan.Reachable(
            legs = legs,
            order = order.map { it - 1 },
            meters = sum { it.meters },
            seconds = sum { it.seconds },
            lengthPx = lengthPx,
            hasStairs = legs.any { it.path.hasStairs },
            accessible = accessible,
        )
    }

    /** 步行时间的人话：不足 1 分钟按 1 分钟，向上取整到分钟 */
    fun walkMinutes(seconds: Double): Int = max(1, ceil(seconds / 60).toInt())

    /** 离某点最近的路网节点（「您在这里」没挂接设备位时的出发点）；超过 [maxPx] 像素视为不在路网上 */
    fun nearestNode(graph: RouteGraph, x: Double, y: Double, maxPx: Double): RouteNode? =
        graph.nodes.filter { n -> graph.edges.any { it.from == n.id || it.to == n.id } }
            .minByOrNull { hypot(it.x - x, it.y - y) }
            ?.takeIf { hypot(it.x - x, it.y - y) <= maxPx }
}


/** 步骤列表里的一步（终端体验设计 §6.2）：直行 / 左转 / 右转后走一段，或到达第几站 */
enum class StepKind { START, LEFT, RIGHT, ARRIVE }

data class RouteStep(
    val kind: StepKind,
    /** 第几段（顺游的第几站，0 起） */
    val leg: Int,
    /** 这一步走的底图像素长度（ARRIVE 为 0） */
    val lengthPx: Double,
    /** 米；没有尺度时为 null（界面只显示相对长短） */
    val meters: Double?,
)

object RouteSteps {
    /** 转角超过这个度数才算一次转向（手绘图上的路有弯，小弯不报） */
    const val TURN_DEGREES = 35.0

    /**
     * 把路线拆成步骤：每段先「沿路前行」，遇到转角 > 35° 记一次左转 / 右转（底图 y 向下：叉积为正是顺时针 = 右转），
     * 每段结尾「到达」。方向是相对行进方向的，和地图朝向无关。
     */
    fun of(plan: RoutePlan.Reachable, metric: Boolean): List<RouteStep> {
        val out = ArrayList<RouteStep>()
        plan.legs.forEachIndexed { legIndex, leg ->
            val pts = leg.path.points
            val lens = leg.path.lengths
            var kind = StepKind.START
            var runPx = 0.0
            var runLen = 0.0
            for (i in 0 until pts.size - 1) {
                val (ax, ay) = pts[i]
                val (bx, by) = pts[i + 1]
                if (i > 0) {
                    val (px, py) = pts[i - 1]
                    val v1x = ax - px
                    val v1y = ay - py
                    val v2x = bx - ax
                    val v2y = by - ay
                    val angle = Math.toDegrees(kotlin.math.atan2(v1x * v2y - v1y * v2x, v1x * v2x + v1y * v2y))
                    if (kotlin.math.abs(angle) > TURN_DEGREES && runPx > 0) {
                        out.add(RouteStep(kind, legIndex, runPx, if (metric) runLen else null))
                        kind = if (angle > 0) StepKind.RIGHT else StepKind.LEFT
                        runPx = 0.0
                        runLen = 0.0
                    }
                }
                runPx += hypot(bx - ax, by - ay)
                runLen += lens.getOrElse(i) { 0.0 }
            }
            if (runPx > 0) out.add(RouteStep(kind, legIndex, runPx, if (metric) runLen else null))
            out.add(RouteStep(StepKind.ARRIVE, legIndex, 0.0, null))
        }
        return out
    }
}

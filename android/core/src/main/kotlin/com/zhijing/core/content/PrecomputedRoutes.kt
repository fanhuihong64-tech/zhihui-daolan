package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageDeviceRoute
import kotlin.math.hypot

/**
 * 内容包 v1.4 设备层的预计算路线（devices/<设备位>.json 的 routes）：发布时服务端用与后台「路线检查」同一个函数
 * （web/packages/core/src/route-precompute.ts，A* + 没挂接的点位按垂足吸附）算好「这台设备到每个点位」的折线、米数、步行分钟。
 * 终端直接画；旧包（没有 routes）、无障碍、按通行时段排除路段、顺游多站时仍用本地 A*（[RoutePlanner]）。
 */
object PrecomputedRoutes {
    /** 按点位索引；字段缺省（旧包）时为空 */
    fun index(routes: List<PackageDeviceRoute>?): Map<String, PackageDeviceRoute> =
        routes.orEmpty().associateBy { it.poiId }

    /** 折线 [x0, y0, x1, y1, …] → 点列；长度不成对时丢掉最后一个数 */
    fun points(route: PackageDeviceRoute): List<Pair<Double, Double>> =
        (0 until route.path.size / 2).map { route.path[2 * it] to route.path[2 * it + 1] }

    /** 图上像素长度（附近排序用） */
    fun lengthPx(route: PackageDeviceRoute): Double =
        points(route).zipWithNext { a, b -> hypot(b.first - a.first, b.second - a.second) }.sum()

    /**
     * 预计算路线 → 与本地寻路同形的规划结果（一段）。米数按每小段像素长度分摊，转向提示（[RouteSteps]）照常能算。
     * 到不了或折线不足两点时返回 null。
     */
    fun toPlan(route: PackageDeviceRoute, start: RouteEndpoint, walkSpeed: Double): RoutePlan.Reachable? {
        if (!route.reachable) return null
        val pts = points(route)
        if (pts.size < 2) return null
        val segPx = pts.zipWithNext { a, b -> hypot(b.first - a.first, b.second - a.second) }
        val totalPx = segPx.sum()
        val meters = route.meters
        val lengths = if (meters != null && totalPx > 0) segPx.map { it / totalPx * meters } else segPx
        val path = PathResult(
            nodeIds = emptyList(),
            edgeIds = emptyList(),
            length = meters ?: totalPx,
            cost = meters ?: totalPx,
            hasStairs = route.hasStairs,
            points = pts,
            lengths = lengths,
        )
        val seconds = meters?.let { it / walkSpeed }
        val leg = RouteLeg(path, start, RouteEndpoint.Poi(route.poiId), meters, seconds)
        return RoutePlan.Reachable(
            legs = listOf(leg),
            order = listOf(0),
            meters = meters,
            seconds = seconds,
            lengthPx = totalPx,
            hasStairs = route.hasStairs,
            accessible = false,
        )
    }
}

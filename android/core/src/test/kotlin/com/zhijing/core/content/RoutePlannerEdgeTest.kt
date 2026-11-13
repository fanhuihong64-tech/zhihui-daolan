package com.zhijing.core.content

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 路网规划的边界：不可达原因、无障碍与台阶惩罚、单向、通行时段、顺游排序、吸附点。
 * 与 Node 共享的向量在 RouteGraphTest；这里补它没覆盖的组合与退化输入。
 */
class RoutePlannerEdgeTest {
    private fun node(id: String, x: Double, y: Double, poi: String? = null, slot: String? = null) =
        RouteNode(id, x, y, poi, slot)

    private fun edge(
        id: String,
        from: String,
        to: String,
        kind: EdgeKind = EdgeKind.WALKWAY,
        lengthM: Double? = null,
        accessible: Boolean = true,
        oneway: Boolean = false,
        openFrom: String? = null,
        openTo: String? = null,
    ) = RouteEdge(id, from, to, kind, accessible, oneway, openFrom, openTo, lengthM)

    private fun graph(nodes: List<RouteNode>, edges: List<RouteEdge>) = RouteGraph(nodes, edges)

    @Test
    fun `起点 终点不在路网或走不通时给出准确原因`() {
        val g = graph(
            listOf(node("A", 0.0, 0.0), node("B", 100.0, 0.0), node("C", 500.0, 500.0, poi = "poi-c")),
            listOf(edge("e1", "A", "B", lengthM = 100.0)),
        )
        val start = RoutePlanner.plan(g, RouteEndpoint.Node("Z"), listOf(RouteEndpoint.Node("B")))
        assertEquals(RoutePlan.Reason.START_NOT_ON_NETWORK, (start as RoutePlan.Unreachable).reason)
        assertNull(start.stop)

        val stop = RoutePlanner.plan(g, RouteEndpoint.Node("A"), listOf(RouteEndpoint.Node("B"), RouteEndpoint.Poi("nope")))
        assertEquals(RoutePlan.Reason.STOP_NOT_ON_NETWORK, (stop as RoutePlan.Unreachable).reason)
        assertEquals(1, stop.stop)

        // poi-c 在路网节点上，但与 A 不连通：端点存在，路走不通
        val noPath = RoutePlanner.plan(g, RouteEndpoint.Node("A"), listOf(RouteEndpoint.Node("B"), RouteEndpoint.Poi("poi-c")))
        assertEquals(RoutePlan.Reason.NO_PATH, (noPath as RoutePlan.Unreachable).reason)
        assertEquals(1, noPath.stop)

        val noStops = RoutePlanner.plan(g, RouteEndpoint.Node("A"), emptyList()) as RoutePlan.Reachable
        assertTrue(noStops.legs.isEmpty())
        assertEquals(0.0, noStops.lengthPx, 1e-9)
        assertEquals(0.0, noStops.meters!!, 1e-9)
    }

    @Test
    fun `无障碍模式绕开台阶 台阶惩罚只改代价不改长度`() {
        val nodes = listOf(node("A", 0.0, 0.0), node("B", 0.0, 100.0), node("D", 100.0, 50.0))
        val edges = listOf(
            edge("stairs", "A", "B", EdgeKind.STAIRS, lengthM = 50.0),
            edge("w1", "A", "D", lengthM = 120.0),
            edge("w2", "D", "B", lengthM = 120.0),
        )
        val g = graph(nodes, edges)
        val normal = RoutePlanner.prepare(g, RouteOptions())
        val stairs = RoutePlanner.findPath(normal, "A", "B")!!
        assertEquals(listOf("stairs"), stairs.edgeIds)
        assertEquals(50.0, stairs.length, 1e-9)
        assertEquals(150.0, stairs.cost, 1e-9)
        assertTrue(stairs.hasStairs)

        val cheapStairs = RoutePlanner.prepare(g, RouteOptions(stairsPenalty = 1.0))
        assertEquals(50.0, RoutePlanner.findPath(cheapStairs, "A", "B")!!.cost, 1e-9)

        val barrierFree = RoutePlanner.prepare(g, RouteOptions(accessible = true, accessibleSpeed = 0.8))
        val walk = RoutePlanner.findPath(barrierFree, "A", "B")!!
        assertEquals(listOf("w1", "w2"), walk.edgeIds)
        assertFalse(walk.hasStairs)
        val plan = RoutePlanner.plan(
            g,
            RouteEndpoint.Node("A"),
            listOf(RouteEndpoint.Node("B")),
            RouteOptions(accessible = true, accessibleSpeed = 0.8),
        ) as RoutePlan.Reachable
        assertTrue(plan.accessible)
        assertEquals(240.0, plan.meters!!, 1e-9)
        assertEquals(300.0, plan.seconds!!, 1e-9)
    }

    @Test
    fun `单向路段只走正向`() {
        val g = graph(
            listOf(node("A", 0.0, 0.0), node("B", 100.0, 0.0)),
            listOf(edge("one", "A", "B", lengthM = 100.0, oneway = true)),
        )
        val rg = RoutePlanner.prepare(g)
        assertEquals(100.0, RoutePlanner.findPath(rg, "A", "B")!!.length, 1e-9)
        assertNull(RoutePlanner.findPath(rg, "B", "A"))
        assertEquals(
            RoutePlan.Reason.NO_PATH,
            (RoutePlanner.plan(g, RouteEndpoint.Node("B"), listOf(RouteEndpoint.Node("A"))) as RoutePlan.Unreachable).reason,
        )
    }

    @Test
    fun `通行时段在整条规划里生效 支持跨午夜`() {
        val g = graph(
            listOf(node("A", 0.0, 0.0), node("B", 100.0, 0.0), node("D", 0.0, 60.0), node("E", 100.0, 60.0)),
            listOf(
                edge("day", "A", "B", lengthM = 100.0, openFrom = "08:00", openTo = "20:00"),
                edge("x1", "A", "D", lengthM = 100.0),
                edge("x2", "D", "E", lengthM = 100.0),
                edge("x3", "E", "B", lengthM = 100.0),
            ),
        )
        val day = RoutePlanner.prepare(g, RouteOptions(at = "12:00"))
        assertEquals(listOf("day"), RoutePlanner.findPath(day, "A", "B")!!.edgeIds)
        val night = RoutePlanner.prepare(g, RouteOptions(at = "21:00"))
        assertEquals(listOf("x1", "x2", "x3"), RoutePlanner.findPath(night, "A", "B")!!.edgeIds)

        val nightGate = graph(
            listOf(node("A", 0.0, 0.0), node("B", 100.0, 0.0)),
            listOf(edge("night", "A", "B", lengthM = 100.0, openFrom = "22:00", openTo = "06:00")),
        )
        assertNotNull(RoutePlanner.findPath(RoutePlanner.prepare(nightGate, RouteOptions(at = "23:30")), "A", "B"))
        assertNotNull(RoutePlanner.findPath(RoutePlanner.prepare(nightGate, RouteOptions(at = "05:59")), "A", "B"))
        assertNull(RoutePlanner.findPath(RoutePlanner.prepare(nightGate, RouteOptions(at = "12:00")), "A", "B"))
    }

    @Test
    fun `顺游按代价重排 并把顺序映射回入参下标`() {
        val g = graph(
            listOf(node("A", 0.0, 0.0), node("B", 10.0, 0.0), node("C", 100.0, 0.0), node("N", 110.0, 0.0)),
            listOf(
                edge("ab", "A", "B", lengthM = 10.0),
                edge("bc", "B", "C", lengthM = 90.0),
                edge("cn", "C", "N", lengthM = 10.0),
            ),
        )
        val stops = listOf(RouteEndpoint.Node("C"), RouteEndpoint.Node("B"))
        val direct = RoutePlanner.plan(g, RouteEndpoint.Node("A"), stops, optimizeOrder = false) as RoutePlan.Reachable
        assertEquals(listOf(0, 1), direct.order)
        assertEquals(190.0, direct.meters!!, 1e-9)
        val best = RoutePlanner.plan(g, RouteEndpoint.Node("A"), stops, optimizeOrder = true) as RoutePlan.Reachable
        assertEquals(listOf(1, 0), best.order)
        assertEquals(100.0, best.meters!!, 1e-9)
        assertEquals(RouteEndpoint.Node("B"), best.legs.first().to)
    }

    @Test
    fun `超过八个目的地走最近邻加二优化 每站只去一次`() {
        val xs = listOf(50.0, 10.0, 90.0, 30.0, 70.0, 20.0, 80.0, 40.0, 60.0, 100.0)
        val nodes = listOf(node("A", 0.0, 0.0)) + xs.mapIndexed { i, x -> node("n$i", x, 0.0) }
        val edges = mutableListOf<RouteEdge>()
        var prev = "A"
        var prevX = 0.0
        for (i in xs.indices.sortedBy { xs[it] }) {
            edges += edge("e$i", prev, "n$i", lengthM = xs[i] - prevX)
            prev = "n$i"
            prevX = xs[i]
        }
        val g = graph(nodes, edges)
        val stops = (0 until 10).map { RouteEndpoint.Node("n$it") }
        val plan = RoutePlanner.plan(g, RouteEndpoint.Node("A"), stops, optimizeOrder = true) as RoutePlan.Reachable
        assertEquals((0..9).toList(), plan.order.sorted())
        assertEquals(10, plan.legs.size)
        // 一条直线上，最优开放路径就是按 x 递增走
        assertEquals(listOf(1, 5, 3, 7, 0, 8, 4, 6, 2, 9), plan.order)
        assertEquals(100.0, plan.meters!!, 1e-9)
    }

    @Test
    fun `最近节点只在有路段的点里选 超出阈值返回空`() {
        val g = graph(
            listOf(
                node("A", 0.0, 0.0),
                node("B", 1000.0, 1000.0),
                node("isolated", 5.0, 5.0, poi = "poi-iso"),
            ),
            listOf(edge("e", "A", "B", lengthM = 1000.0)),
        )
        assertEquals("A", RoutePlanner.nearestNode(g, 10.0, 10.0, 50.0)!!.id)
        assertNull(RoutePlanner.nearestNode(g, 10.0, 10.0, 5.0))
        assertNull(RoutePlanner.nearestNode(g, 2000.0, 2000.0, 100.0))
        assertNull(RoutePlanner.nearestNode(RouteGraph.EMPTY, 0.0, 0.0, 100.0))
    }

    @Test
    fun `端点映射 点位与设备位取第一个匹配 不存在返回空`() {
        val g = graph(
            listOf(
                node("A", 0.0, 0.0),
                node("P1", 10.0, 0.0, poi = "poi-1"),
                node("P2", 20.0, 0.0, poi = "poi-1"),
                node("S1", 30.0, 0.0, slot = "slot-1"),
            ),
            listOf(edge("e", "A", "P1", lengthM = 10.0)),
        )
        assertEquals("P1", RoutePlanner.endpointNode(g, RouteEndpoint.Poi("poi-1")))
        assertEquals("S1", RoutePlanner.endpointNode(g, RouteEndpoint.Slot("slot-1")))
        assertEquals("A", RoutePlanner.endpointNode(g, RouteEndpoint.Node("A")))
        assertNull(RoutePlanner.endpointNode(g, RouteEndpoint.Poi("nope")))
        assertNull(RoutePlanner.endpointNode(g, RouteEndpoint.Slot("nope")))
        assertNull(RoutePlanner.endpointNode(g, RouteEndpoint.Node("nope")))
    }

    @Test
    fun `步骤只报大转角 长度按段累计`() {
        val right = graph(
            listOf(node("A", 0.0, 0.0), node("B", 100.0, 0.0), node("C", 100.0, 100.0)),
            listOf(edge("ab", "A", "B", lengthM = 100.0), edge("bc", "B", "C", lengthM = 100.0)),
        )
        val p = RoutePlanner.plan(right, RouteEndpoint.Node("A"), listOf(RouteEndpoint.Node("C"))) as RoutePlan.Reachable
        val steps = RouteSteps.of(p, metric = true)
        assertEquals(listOf(StepKind.START, StepKind.RIGHT, StepKind.ARRIVE), steps.map { it.kind })
        assertEquals(listOf(100.0, 100.0, 0.0), steps.map { it.lengthPx })
        assertEquals(listOf(100.0, 100.0, null), steps.map { it.meters })

        val left = graph(
            listOf(node("A", 0.0, 0.0), node("B", 100.0, 0.0), node("D", 100.0, -100.0)),
            listOf(edge("ab", "A", "B", lengthM = 100.0), edge("bd", "B", "D", lengthM = 100.0)),
        )
        val lp = RoutePlanner.plan(left, RouteEndpoint.Node("A"), listOf(RouteEndpoint.Node("D"))) as RoutePlan.Reachable
        assertEquals(listOf(StepKind.START, StepKind.LEFT, StepKind.ARRIVE), RouteSteps.of(lp, metric = true).map { it.kind })

        // 20 度的小弯不报转向，整段算一步
        val shallow = graph(
            listOf(node("A", 0.0, 0.0), node("B", 100.0, 0.0), node("C", 200.0, 36.4)),
            listOf(edge("ab", "A", "B", lengthM = 100.0), edge("bc", "B", "C", lengthM = 100.0)),
        )
        val sp = RoutePlanner.plan(shallow, RouteEndpoint.Node("A"), listOf(RouteEndpoint.Node("C"))) as RoutePlan.Reachable
        assertEquals(listOf(StepKind.START, StepKind.ARRIVE), RouteSteps.of(sp, metric = true).map { it.kind })

        // 无尺度：不给米数
        val px = graph(
            listOf(node("A", 0.0, 0.0), node("B", 100.0, 0.0), node("C", 100.0, 100.0)),
            listOf(edge("ab", "A", "B"), edge("bc", "B", "C")),
        )
        val pp = RoutePlanner.plan(px, RouteEndpoint.Node("A"), listOf(RouteEndpoint.Node("C"))) as RoutePlan.Reachable
        assertNull(pp.meters)
        assertTrue(RouteSteps.of(pp, metric = false).all { it.meters == null })
    }
}

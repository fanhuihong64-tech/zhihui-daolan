package com.zhijing.core.map

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.hypot

/**
 * 终点收尾（T38）：实线在目的地印刷字区外截断，虚线引线用最短折线指到标记锚点。
 *
 * 坐标：目标 (800,450)；印刷字区 = 锚点以下左右 ±80、往下 120；外扩 12（约 8dp 的底图像素）后
 * 避让框 = (708,450)–(892,582)；截断框再外扩 8（线帽半径）= (700,442)–(900,590)。
 */
class ConnectorRouteTest {
    private val target = ViewPoint(800.0, 450.0)
    private val label = ConnectorRoute.labelBox(target)
    private val box = label.grown(12.0, 0.0, 12.0, 12.0)
    private val stopBox = box.grown(8.0)

    private fun plan(vararg legs: List<ViewPoint>) = ConnectorRoute.plan(legs.toList(), target, margin = 12.0, clearance = 8.0)

    private fun assertOutsideBox(p: ViewPoint, label: String) {
        assertFalse("$label $p 落在避让框内", box.containsStrict(p))
    }

    private fun assertLinesClean(plan: ConnectorRoute.Plan) {
        for (line in plan.lines) {
            assertTrue("每段实线至少两点", line.size >= 2)
            line.zipWithNext().forEach { (a, b) ->
                assertFalse("实线段 $a→$b 穿过避让框", ConnectorRoute.crossesInterior(a, b, box))
            }
            line.forEach { assertOutsideBox(it, "实线点") }
        }
    }

    private fun assertConnectorClean(points: List<ViewPoint>) {
        assertTrue("引线至少两点", points.size >= 2)
        assertEquals("引线终点是标记锚点", target, points.last())
        points.zipWithNext().forEach { (a, b) ->
            assertFalse("引线段 $a→$b 穿过避让框", ConnectorRoute.crossesInterior(a, b, box))
        }
        points.dropLast(1).forEach { assertOutsideBox(it, "引线点") }
    }

    // —— 截断 ——

    @Test
    fun cutsAtFirstEntryWhenNodeIsInsideText() {
        // 最后一个路网节点 (800,500) 就在印刷字里；折线从左边沿道路进来
        val plan = plan(listOf(ViewPoint(300.0, 600.0), ViewPoint(800.0, 500.0)))
        assertTrue("节点在框里必须截断", plan.trimmed)
        assertTrue("最后一个节点在截断框里", plan.nodeInside)
        val cut = plan.lines.last().last()
        assertEquals("截断点落在截断框左边", stopBox.l, cut.x, 1e-9)
        assertTrue("截断点 y 在截断框内", cut.y in stopBox.t..stopBox.b)
        assertOutsideBox(cut, "截断点")
        // 截断后不再有原来的末点
        assertFalse(plan.lines.any { it.contains(ViewPoint(800.0, 500.0)) })
        assertLinesClean(plan)
        assertEquals("端点圆点在截断点", cut, plan.dot)
        assertConnectorClean(plan.connector)
    }

    @Test
    fun keepsLineWhenNodeIsOutsideText() {
        // 路网末节点在印字区左下很远处：实线照画，引线绕框
        val node = ViewPoint(400.0, 660.0)
        val plan = plan(listOf(ViewPoint(300.0, 650.0), node))
        assertFalse("节点在框外不截断", plan.trimmed)
        assertFalse(plan.nodeInside)
        assertEquals("实线原样", node, plan.lines.last().last())
        assertEquals("端点圆点在路网节点", node, plan.dot)
        assertLinesClean(plan)
        assertConnectorClean(plan.connector)
    }

    @Test
    fun cutsAtFirstCrossingWhenLineCrossesBoxTwice() {
        // 先横穿印字区（在框里），出来绕一圈又穿一次：只认第一次进入
        val legs = listOf(
            ViewPoint(650.0, 470.0),
            ViewPoint(870.0, 480.0),
            ViewPoint(640.0, 560.0),
            ViewPoint(860.0, 500.0),
        )
        val plan = plan(legs)
        assertTrue(plan.trimmed)
        assertEquals("第一次进入就截断：只留起点和截断点", 2, plan.lines.last().size)
        assertEquals(legs[0], plan.lines.last().first())
        assertOutsideBox(plan.lines.last().last(), "截断点")
        assertLinesClean(plan)
        assertConnectorClean(plan.connector)
    }

    @Test
    fun cutsVerticallyFromAbove() {
        // 从正上方下来：在截断框上边停住，引线是到锚点的一小段
        val plan = plan(listOf(ViewPoint(800.0, 300.0), ViewPoint(800.0, 500.0)))
        assertTrue(plan.trimmed)
        val cut = plan.lines.last().last()
        assertEquals(stopBox.t, cut.y, 1e-9)
        assertEquals(800.0, cut.x, 1e-9)
        assertConnectorClean(plan.connector)
        assertTrue("从正上方到锚点是直线", plan.connector.size == 2)
    }

    @Test
    fun keepsEarlierLegsAndTrimsOnlyTheLast() {
        val first = listOf(ViewPoint(200.0, 300.0), ViewPoint(400.0, 320.0))
        val plan = plan(first, listOf(ViewPoint(400.0, 320.0), ViewPoint(800.0, 520.0)))
        assertEquals(2, plan.lines.size)
        assertEquals(first, plan.lines.first())
        assertTrue(plan.trimmed)
        assertLinesClean(plan)
        assertConnectorClean(plan.connector)
    }

    // —— 引线 ——

    @Test
    fun connectorFromLeft() = assertShortestConnector(ViewPoint(stopBox.l, 500.0))

    @Test
    fun connectorFromRight() = assertShortestConnector(ViewPoint(stopBox.r, 500.0))

    @Test
    fun connectorFromDirectlyBelow() = assertShortestConnector(ViewPoint(800.0, stopBox.b + 2.0))

    @Test
    fun connectorFromBottomLeft() = assertShortestConnector(ViewPoint(stopBox.l, stopBox.b))

    @Test
    fun connectorFromBottomRight() = assertShortestConnector(ViewPoint(stopBox.r, stopBox.b))

    @Test
    fun connectorIsStraightWhenNothingBlocksIt() {
        val from = ViewPoint(800.0, 430.0) // 锚点正上方，避让框顶边以上
        val path = ConnectorRoute.connector(from, target, box)
        assertEquals("不穿框就直线", 2, path.size)
        assertEquals(from, path.first())
        assertEquals(target, path.last())
    }

    @Test
    fun crossesInteriorIgnoresEdgesAndEndpoints() {
        assertTrue(ConnectorRoute.crossesInterior(ViewPoint(700.0, 500.0), ViewPoint(900.0, 500.0), box))
        // 沿框上边、沿左边、终点落在边上都不算穿框
        assertFalse(ConnectorRoute.crossesInterior(ViewPoint(700.0, box.t), ViewPoint(900.0, box.t), box))
        assertFalse(ConnectorRoute.crossesInterior(ViewPoint(box.l, 400.0), ViewPoint(box.l, 600.0), box))
        assertFalse(ConnectorRoute.crossesInterior(ViewPoint(760.0, 400.0), ViewPoint(760.0, box.t), box))
        // 端点落在角点上不算穿框
        assertFalse(ConnectorRoute.crossesInterior(ViewPoint(700.0, 440.0), ViewPoint(box.l, box.t), box))
    }

    /** 截断点在给定位置：引线每段不穿框、终点是锚点、且不比经角点的最短绕行更远（容差 1px） */
    private fun assertShortestConnector(from: ViewPoint) {
        assertOutsideBox(from, "截断点")
        val path = ConnectorRoute.connector(from, target, box)
        assertConnectorClean(path)
        val ours = ConnectorRoute.length(path)
        val best = shortestAroundBySampling(from, target, box)
        assertTrue("引线 $ours 比经角点的最短绕行 $best 更远", ours <= best + 1.0)
        // 反方向也成立：不超过任何一条经角点的可行走法
        val oneCorner = bestOneCorner(from, target, box)
        if (oneCorner.isFinite()) assertTrue("比经最近角点的走法远：$ours > $oneCorner", ours <= oneCorner + 1.0)
    }

    private val corners = listOf(
        ViewPoint(box.l, box.t),
        ViewPoint(box.r, box.t),
        ViewPoint(box.r, box.b),
        ViewPoint(box.l, box.b),
    )

    private fun bestOneCorner(from: ViewPoint, to: ViewPoint, box: ConnectorRoute.Box): Double =
        corners.filter { visibleBySampling(from, it, box) && visibleBySampling(it, to, box) }
            .minOfOrNull { hypot(it.x - from.x, it.y - from.y) + hypot(to.x - it.x, to.y - it.y) }
            ?: Double.POSITIVE_INFINITY

    private fun shortestAroundBySampling(from: ViewPoint, to: ViewPoint, box: ConnectorRoute.Box): Double {
        var best = Double.POSITIVE_INFINITY
        if (visibleBySampling(from, to, box)) return hypot(to.x - from.x, to.y - from.y)
        for (c in corners) {
            if (visibleBySampling(from, c, box) && visibleBySampling(c, to, box)) {
                best = minOf(best, hypot(c.x - from.x, c.y - from.y) + hypot(to.x - c.x, to.y - c.y))
            }
        }
        for (c1 in corners) for (c2 in corners) {
            if (c1 == c2) continue
            if (visibleBySampling(from, c1, box) && visibleBySampling(c1, c2, box) && visibleBySampling(c2, to, box)) {
                val d = hypot(c1.x - from.x, c1.y - from.y) + hypot(c2.x - c1.x, c2.y - c1.y) + hypot(to.x - c2.x, to.y - c2.y)
                best = minOf(best, d)
            }
        }
        return best
    }

    /** 途经点的底图印字：路线在字框处断开，两段都不进框，字完整露出来 */
    @Test
    fun splitAtCutsLineAtPrintedLabel() {
        val line = listOf(ViewPoint(600.0, 500.0), ViewPoint(800.0, 500.0), ViewPoint(1000.0, 500.0))
        val labelBox = ConnectorRoute.Box(760.0, 470.0, 840.0, 540.0)
        val out = ConnectorRoute.splitAt(listOf(line), listOf(labelBox), margin = 4.0)
        assertEquals("断开成两段", 2, out.size)
        assertEquals(756.0, out[0].last().x, 1e-6)
        assertEquals(844.0, out[1].first().x, 1e-6)
        assertEquals(1000.0, out[1].last().x, 1e-6)
        for (part in out) {
            part.zipWithNext().forEach { (a, b) -> assertFalse(ConnectorRoute.crossesInterior(a, b, labelBox)) }
        }
    }

    /** 整段都在字框里：什么都不画；完全不在框里的线原样保留 */
    @Test
    fun splitAtKeepsLinesClearOfLabels() {
        val inside = listOf(ViewPoint(780.0, 500.0), ViewPoint(820.0, 500.0))
        val outside = listOf(ViewPoint(100.0, 100.0), ViewPoint(200.0, 100.0))
        val box = ConnectorRoute.Box(760.0, 470.0, 840.0, 540.0)
        assertTrue(ConnectorRoute.splitAt(listOf(inside), listOf(box)).isEmpty())
        assertEquals(listOf(outside), ConnectorRoute.splitAt(listOf(outside), listOf(box)))
    }

    /** 与 :core 无关的独立判定：密集采样，点严格落在框内才算穿框 */
    private fun visibleBySampling(a: ViewPoint, b: ViewPoint, box: ConnectorRoute.Box): Boolean {
        val steps = 2000
        for (i in 1 until steps) {
            val k = i.toDouble() / steps
            val x = a.x + (b.x - a.x) * k
            val y = a.y + (b.y - a.y) * k
            if (x > box.l + 1e-3 && x < box.r - 1e-3 && y > box.t + 1e-3 && y < box.b - 1e-3) return false
        }
        return true
    }
}

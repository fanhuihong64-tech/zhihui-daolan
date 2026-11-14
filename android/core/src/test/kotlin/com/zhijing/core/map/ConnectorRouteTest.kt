package com.zhijing.core.map

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 终点引线（T35 返工二）：从最后一个路网节点到点位标记的折线必须绕开终点自己的印刷字缓冲区，
 * 任何一段都不穿字框内部；节点在框里时从框边起画。
 */
class ConnectorRouteTest {
    private val target = ViewPoint(800.0, 450.0)
    private val box = ConnectorRoute.bufferBox(target)

    private fun assertClean(plan: ConnectorRoute.Plan) {
        assertTrue("至少两点才成线", plan.points.size >= 2)
        // 折线走直角：每一段横平竖直
        plan.points.zipWithNext().forEach { (a, b) ->
            assertTrue("段 $a→$b 不是横平竖直", a.x == b.x || a.y == b.y)
            assertFalse("段 $a→$b 穿过印刷字框", ConnectorRoute.crossesInterior(a, b, box))
        }
        // 终点落在框上边缘（标记底板会盖住这里），折线不进入框内
        assertEquals(target.x, plan.points.last().x, 1e-9)
        assertEquals(box.t, plan.points.last().y, 1e-9)
        // 除最后一点外，其余点都不在框内（边界上的起点允许）
        plan.points.dropLast(1).forEach { p ->
            assertFalse("点 $p 落在字框内", p.x > box.l + 1e-6 && p.x < box.r - 1e-6 && p.y > box.t + 1e-6 && p.y < box.b - 1e-6)
        }
    }

    @Test
    fun nodeBottomRight() {
        val node = ViewPoint(1190.0, 620.0)
        val plan = ConnectorRoute.plan(node, target)
        assertTrue(plan.fromNode)
        assertEquals(node, plan.points.first())
        assertClean(plan)
        // 从右边绕到框上方
        assertTrue(plan.points.any { it.x > box.r })
        assertTrue(plan.points.any { it.y < box.t })
    }

    @Test
    fun nodeBottomLeft() {
        val node = ViewPoint(410.0, 700.0)
        val plan = ConnectorRoute.plan(node, target)
        assertTrue(plan.fromNode)
        assertEquals(node, plan.points.first())
        assertClean(plan)
        assertTrue(plan.points.any { it.x < box.l })
    }

    @Test
    fun nodeDirectlyBelow() {
        val node = ViewPoint(800.0, 780.0)
        val plan = ConnectorRoute.plan(node, target)
        assertTrue(plan.fromNode)
        assertClean(plan)
        // 正下方：必须先离开框（横向或下移），不能直接竖着穿字
        assertTrue(plan.points.any { it.y > box.b || it.x < box.l || it.x > box.r })
    }

    @Test
    fun nodeInsideBoxStartsAtEdge() {
        val node = ViewPoint(800.0, 500.0) // 就在印刷名下
        val plan = ConnectorRoute.plan(node, target)
        assertFalse("节点在框内时从框边起画", plan.fromNode)
        assertFalse("不从节点起画", plan.points.first() == node)
        assertClean(plan)
        val first = plan.points.first()
        val onEdge = first.x == box.l || first.x == box.r || first.y == box.t || first.y == box.b
        assertTrue("起点应在框边上：$first", onEdge)
        // 起点到框边的距离是零（节点到框边不画）
        assertTrue(first.x in box.l..box.r && first.y in box.t..box.b)
    }

    @Test
    fun nodeAboveBox() {
        val node = ViewPoint(700.0, 200.0)
        val plan = ConnectorRoute.plan(node, target)
        assertTrue(plan.fromNode)
        assertClean(plan)
        // 已经在框上方：直接横到框正上方再落下（节点 → 框上方 → 框上边缘）
        assertEquals(3, plan.points.size)
    }

    @Test
    fun nearestBoundaryPicksClosestEdge() {
        // 靠近右边：取右边中点
        val nearRight = ConnectorRoute.nearestBoundary(ViewPoint(860.0, 450.0), box.l, box.r, box.t, box.b)
        assertEquals(box.r, nearRight.x, 1e-9)
        // 靠近下边：取下边中点
        val nearBottom = ConnectorRoute.nearestBoundary(ViewPoint(760.0, 540.0), box.l, box.r, box.t, box.b)
        assertEquals(box.b, nearBottom.y, 1e-9)
    }
}

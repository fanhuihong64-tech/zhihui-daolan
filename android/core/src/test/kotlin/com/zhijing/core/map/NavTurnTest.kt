package com.zhijing.core.map

import com.zhijing.core.content.PathResult
import com.zhijing.core.content.RouteEndpoint
import com.zhijing.core.content.RouteLeg
import com.zhijing.core.content.RoutePlan
import com.zhijing.core.content.RouteSteps
import com.zhijing.core.content.StepKind
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * 导航转向判定：直行 / 左转 / 右转 / 掉头，以及地图旋转 90°、180° 时左右不反。
 * 坐标与底图一致：x 向右、y 向下。
 */
class NavTurnTest {
    private fun turn(v1x: Double, v1y: Double, v2x: Double, v2y: Double, rotation: Double = 0.0) =
        NavDirections.turn(v1x, v1y, v2x, v2y, rotation)

    @Test
    fun straightWhenHeadingBarelyChanges() {
        assertEquals(NavTurn.STRAIGHT, turn(0.0, 1.0, 0.05, 1.0))
        assertEquals(NavTurn.STRAIGHT, turn(1.0, 0.0, 1.0, 0.1))
        assertEquals(NavTurn.STRAIGHT, turn(0.0, -1.0, -0.2, -1.0))
    }

    @Test
    fun leftAndRightFromScreenHeading() {
        // 向下走（+y）时，屏幕上的左是 +x、右是 -x
        assertEquals(NavTurn.LEFT, turn(0.0, 1.0, 1.0, 0.0))
        assertEquals(NavTurn.RIGHT, turn(0.0, 1.0, -1.0, 0.0))
        // 向上走（-y）时，左是 -x、右是 +x
        assertEquals(NavTurn.LEFT, turn(0.0, -1.0, -1.0, 0.0))
        assertEquals(NavTurn.RIGHT, turn(0.0, -1.0, 1.0, 0.0))
    }

    @Test
    fun uturnIsNotLeftOrRight() {
        assertEquals(NavTurn.U_TURN, turn(0.0, -1.0, 0.0, 1.0))
        assertEquals(NavTurn.U_TURN, turn(1.0, 0.0, -1.0, 0.0))
    }

    @Test
    fun rotationDoesNotFlipLeftOrRight() {
        val left = { r: Double -> turn(0.0, 1.0, 1.0, 0.0, r) }
        val right = { r: Double -> turn(0.0, 1.0, -1.0, 0.0, r) }
        for (r in listOf(0.0, 90.0, 180.0, 270.0, -90.0)) {
            assertEquals("left flips at $r", NavTurn.LEFT, left(r))
            assertEquals("right flips at $r", NavTurn.RIGHT, right(r))
        }
    }

    @Test
    fun rotationStillDetectsStraightAndUturn() {
        assertEquals(NavTurn.STRAIGHT, turn(0.0, 1.0, 0.0, 2.0, 90.0))
        assertEquals(NavTurn.U_TURN, turn(0.0, -1.0, 0.0, 1.0, 180.0))
    }

    @Test
    fun polylineThreePoints() {
        // 从 (-100,0) 到 (0,0) 再向上：向上走时右转 = +x；这里是 -y，所以左转？向上(-y)的左是 -x，
        // 下一点在 (0,-100)，对行进方向 (1,0) 来说是左转（屏幕逆时针）
        assertEquals(NavTurn.LEFT, NavDirections.at(-100.0, 0.0, 0.0, 0.0, 0.0, -100.0))
        // 下一点在 (0,100)：右转
        assertEquals(NavTurn.RIGHT, NavDirections.at(-100.0, 0.0, 0.0, 0.0, 0.0, 100.0))
        // 继续向右：直行
        assertEquals(NavTurn.STRAIGHT, NavDirections.at(-100.0, 0.0, 0.0, 0.0, 100.0, 0.0))
    }
}


/** 同一条折线：RouteSteps（步骤文案）与 NavDirections.at（图上转向点）判定一致，不各算各的 */
class RouteStepsDirectionConsistencyTest {
    private fun plan(points: List<Pair<Double, Double>>): RoutePlan.Reachable {
        val path = PathResult(
            nodeIds = emptyList(),
            edgeIds = emptyList(),
            length = 0.0,
            cost = 0.0,
            hasStairs = false,
            points = points,
        )
        val leg = RouteLeg(path, RouteEndpoint.Slot("a"), RouteEndpoint.Poi("b"), null, null)
        return RoutePlan.Reachable(
            legs = listOf(leg),
            order = listOf(0),
            meters = null,
            seconds = null,
            lengthPx = 0.0,
            hasStairs = false,
            accessible = true,
        )
    }

    private fun turnAt(points: List<Pair<Double, Double>>, index: Int): NavTurn {
        val a = points[index - 1]
        val b = points[index]
        val c = points[index + 1]
        return NavDirections.at(a.first, a.second, b.first, b.second, c.first, c.second)
    }

    @Test
    fun routeStepsLeftAndRightMatchNavDirections() {
        val cases = listOf(
            // 向右走，再向上：左转
            listOf(0.0 to 100.0, 100.0 to 100.0, 100.0 to 0.0) to 1,
            // 向右走，再向下：右转
            listOf(0.0 to 100.0, 100.0 to 100.0, 100.0 to 200.0) to 1,
        )
        for ((points, index) in cases) {
            val expected = turnAt(points, index)
            val steps = RouteSteps.of(plan(points), metric = false)
            val stepTurn = steps.mapNotNull {
                when (it.kind) {
                    StepKind.LEFT -> NavTurn.LEFT
                    StepKind.RIGHT -> NavTurn.RIGHT
                    else -> null
                }
            }.single()
            assertEquals(expected, stepTurn)
        }
    }

    @Test
    fun routeStepsStraightWhenBarelyBent() {
        val points = listOf(0.0 to 100.0, 100.0 to 100.0, 200.0 to 105.0)
        val steps = RouteSteps.of(plan(points), metric = false)
        assertEquals(listOf(StepKind.START, StepKind.ARRIVE), steps.map { it.kind })
        assertEquals(NavTurn.STRAIGHT, turnAt(points, 1))
    }
}

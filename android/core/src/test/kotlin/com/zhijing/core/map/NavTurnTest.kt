package com.zhijing.core.map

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

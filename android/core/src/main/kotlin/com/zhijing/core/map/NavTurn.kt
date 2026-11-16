package com.zhijing.core.map

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin

/** 路线在屏幕上的转向（与步骤文案、箭头图形共用一套判定） */
enum class NavTurn { STRAIGHT, LEFT, RIGHT, U_TURN }

/**
 * 导航转向判定：输入是底图坐标里的前后两段向量（y 向下），先按 [mapRotationDeg] 把地图旋转抵消，
 * 再按叉积判断左 / 右。旋转不改变左右手性——地图转 90°、180° 之后左仍是左、右仍是右；
 * 只有「把屏幕绝对方向当成行进方向」这类写法才会把左右弄反。
 *
 * - 转角 ≤ [TURN_DEGREES]：直行；
 * - 转角 ≥ [U_TURN_DEGREES]：掉头；
 * - 其余：叉积为正（屏幕顺时针）右转，为负左转。
 */
object NavDirections {
    /** 与 RouteSteps 同一阈值：手绘路的小弯不报成转向 */
    const val TURN_DEGREES = 35.0
    const val U_TURN_DEGREES = 150.0

    fun turn(
        v1x: Double,
        v1y: Double,
        v2x: Double,
        v2y: Double,
        mapRotationDeg: Double = 0.0,
    ): NavTurn {
        val a = rotate(v1x, v1y, -mapRotationDeg)
        val b = rotate(v2x, v2y, -mapRotationDeg)
        val cross = a.first * b.second - a.second * b.first
        val dot = a.first * b.first + a.second * b.second
        val angle = Math.toDegrees(atan2(cross, dot))
        return when {
            abs(angle) >= U_TURN_DEGREES -> NavTurn.U_TURN
            abs(angle) <= TURN_DEGREES -> NavTurn.STRAIGHT
            angle > 0 -> NavTurn.RIGHT
            else -> NavTurn.LEFT
        }
    }

    /** 三点折线（前一点 → 拐点 → 下一点）的转向 */
    fun at(
        px: Double,
        py: Double,
        ax: Double,
        ay: Double,
        bx: Double,
        by: Double,
        mapRotationDeg: Double = 0.0,
    ): NavTurn = turn(ax - px, ay - py, bx - ax, by - ay, mapRotationDeg)

    private fun rotate(x: Double, y: Double, deg: Double): Pair<Double, Double> {
        if (deg == 0.0) return x to y
        val r = Math.toRadians(deg)
        val c = cos(r)
        val s = sin(r)
        return (x * c - y * s) to (x * s + y * c)
    }
}

package com.zhijing.core.iso

import com.zhijing.core.map.ViewPoint
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.round

/**
 * 预研用的平面几何小工具：环的清理 / 定向 / 自交检测、线段去重键。
 * 全部纯函数，退化输入返回 null / false，不抛异常（界面传入脏多边形时不能崩）。
 */
internal object IsoGeometry {
    private const val AREA_EPS = 1e-6
    private const val SEG_EPS = 1e-9
    private const val KEY_SCALE = 1000.0

    /** 去掉相邻重复点（含首尾重复），返回清理后的环；少于 3 点返回空。 */
    fun clean(points: List<ViewPoint>): List<ViewPoint> {
        if (points.isEmpty()) return emptyList()
        val out = ArrayList<ViewPoint>(points.size)
        for (p in points) {
            val last = out.lastOrNull()
            if (last == null || !same(last, p)) out.add(p)
        }
        while (out.size > 1 && same(out.first(), out.last())) out.removeAt(out.lastIndex)
        return if (out.size < 3) emptyList() else out
    }

    /** 有向面积（y 向下的屏幕坐标系；正值 = 顺时针）。 */
    fun signedArea(points: List<ViewPoint>): Double {
        if (points.size < 3) return 0.0
        var s = 0.0
        for (i in points.indices) {
            val a = points[i]
            val b = points[(i + 1) % points.size]
            s += a.x * b.y - b.x * a.y
        }
        return s / 2.0
    }

    /** 环是否简单（不自交、无重合的非相邻点、面积不为 0）。 */
    fun isSimple(points: List<ViewPoint>): Boolean {
        val ring = clean(points)
        if (ring.isEmpty() || abs(signedArea(ring)) <= AREA_EPS) return false
        val n = ring.size
        for (i in 0 until n) {
            for (j in i + 1 until n) {
                if (j == i + 1 || (i == 0 && j == n - 1)) continue
                if (same(ring[i], ring[j])) return false
                val a1 = ring[i]
                val a2 = ring[(i + 1) % n]
                val b1 = ring[j]
                val b2 = ring[(j + 1) % n]
                if (segmentsIntersect(a1, a2, b1, b2)) return false
            }
        }
        return true
    }

    /** 按期望的绕向返回环：outer 为正面积，hole 为负面积。 */
    fun orient(points: List<ViewPoint>, positive: Boolean): List<ViewPoint> =
        if ((signedArea(points) > 0) == positive) points else points.reversed()

    /** 点是否在简单环内（射线法，边界附近的结果不保证，够预研用）。 */
    fun contains(ring: List<ViewPoint>, p: ViewPoint): Boolean {
        var inside = false
        var j = ring.lastIndex
        for (i in ring.indices) {
            val a = ring[i]
            val b = ring[j]
            if ((a.y > p.y) != (b.y > p.y)) {
                val x = (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x
                if (p.x < x) inside = !inside
            }
            j = i
        }
        return inside
    }

    /** 线段 a→b 的单位右法向（y 向下坐标系里指向行进方向右侧）。 */
    fun rightNormal(a: ViewPoint, b: ViewPoint): ViewPoint? {
        val dx = b.x - a.x
        val dy = b.y - a.y
        val len = hypot(dx, dy)
        if (len <= SEG_EPS) return null
        return ViewPoint(dy / len, -dx / len)
    }

    /** 墙的外法向 → 方位档位。 */
    fun facingOf(normal: ViewPoint): IsoFacing =
        if (abs(normal.x) >= abs(normal.y)) {
            if (normal.x >= 0) IsoFacing.EAST else IsoFacing.WEST
        } else {
            if (normal.y >= 0) IsoFacing.SOUTH else IsoFacing.NORTH
        }

    fun shadeOf(facing: IsoFacing): IsoShade = when (facing) {
        IsoFacing.SOUTH -> IsoShade.FACE_LIT
        IsoFacing.EAST, IsoFacing.WEST -> IsoShade.FACE_MID
        IsoFacing.NORTH -> IsoShade.FACE_SHADE
    }

    /**
     * 线段去重键：端点与方向无关，按 0.001 底图像素取整。
     * 两个房间共用一条墙时只会留下一条，避免同一条墙画两遍（叠面发黑）。
     */
    fun segmentKey(a: ViewPoint, b: ViewPoint): SegmentKey {
        val a1 = q(a)
        val b1 = q(b)
        val aFirst = if (a1.x != b1.x) a1.x < b1.x else a1.y <= b1.y
        return if (aFirst) SegmentKey(a1, b1) else SegmentKey(b1, a1)
    }

    private fun q(p: ViewPoint): QuantizedPoint =
        QuantizedPoint(round(p.x * KEY_SCALE).toLong(), round(p.y * KEY_SCALE).toLong())

    data class QuantizedPoint(val x: Long, val y: Long)

    data class SegmentKey(val a: QuantizedPoint, val b: QuantizedPoint)

    private fun same(a: ViewPoint, b: ViewPoint): Boolean =
        abs(a.x - b.x) <= SEG_EPS && abs(a.y - b.y) <= SEG_EPS

    /**
     * 两线段是否相交（含端点接触与共线重叠）。
     * 相邻边共用端点，由 [isSimple] 在外层跳过。
     */
    private fun segmentsIntersect(a1: ViewPoint, a2: ViewPoint, b1: ViewPoint, b2: ViewPoint): Boolean {
        val d1 = cross(b1, b2, a1)
        val d2 = cross(b1, b2, a2)
        val d3 = cross(a1, a2, b1)
        val d4 = cross(a1, a2, b2)
        if (((d1 > SEG_EPS && d2 < -SEG_EPS) || (d1 < -SEG_EPS && d2 > SEG_EPS)) &&
            ((d3 > SEG_EPS && d4 < -SEG_EPS) || (d3 < -SEG_EPS && d4 > SEG_EPS))
        ) {
            return true
        }
        return (abs(d1) <= SEG_EPS && onSegment(b1, b2, a1)) ||
            (abs(d2) <= SEG_EPS && onSegment(b1, b2, a2)) ||
            (abs(d3) <= SEG_EPS && onSegment(a1, a2, b1)) ||
            (abs(d4) <= SEG_EPS && onSegment(a1, a2, b2))
    }

    private fun cross(a: ViewPoint, b: ViewPoint, p: ViewPoint): Double =
        (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)

    private fun onSegment(a: ViewPoint, b: ViewPoint, p: ViewPoint): Boolean =
        p.x >= minOf(a.x, b.x) - SEG_EPS && p.x <= maxOf(a.x, b.x) + SEG_EPS &&
            p.y >= minOf(a.y, b.y) - SEG_EPS && p.y <= maxOf(a.y, b.y) + SEG_EPS
}

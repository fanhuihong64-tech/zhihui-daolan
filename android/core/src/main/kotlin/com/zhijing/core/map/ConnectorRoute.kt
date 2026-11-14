package com.zhijing.core.map

import kotlin.math.abs

/**
 * 导航终点引线（T35 返工二）：从最后一个路网节点到点位标记的虚线，必须绕开终点自己的印刷字缓冲区
 * （[PRINT_LABEL_BUFFER_X] / [PRINT_LABEL_BUFFER_ABOVE] / [PRINT_LABEL_BUFFER_BELOW]），
 * 不能像直线那样从底图印着的地名上穿过去。
 *
 * 规则：
 * - 缓冲框以点位标记为参照：左右 ±[bufferX]，上 [bufferAbove]、下 [bufferBelow]；
 * - 折线走直角（L 形 / ⌐ 形）：先离开框（往侧面或上下），沿框外侧走到框正上方，
 *   再从正上方竖着落到**框的上边缘**为止——终点标记画在框内（标记底板盖住这条落线的末端），
 *   所以折线本身不进入框内，也不压字；
 * - 如果节点本身就在框里：从框边缘离节点最近的一点起画（节点到框边这一段不画）。
 */
object ConnectorRoute {
    /** 绕行时离缓冲框的间距（底图像素）：留一点余量，折线不贴字框边 */
    const val MARGIN = 6.0

    /** 折线 + 起点是否就是路网节点（false = 节点在框内，从框边起画，不在节点画圆点） */
    data class Plan(val points: List<ViewPoint>, val fromNode: Boolean)

    fun plan(
        node: ViewPoint,
        target: ViewPoint,
        bufferX: Double = PRINT_LABEL_BUFFER_X,
        bufferAbove: Double = PRINT_LABEL_BUFFER_ABOVE,
        bufferBelow: Double = PRINT_LABEL_BUFFER_BELOW,
        margin: Double = MARGIN,
    ): Plan {
        val l = target.x - bufferX
        val r = target.x + bufferX
        val t = target.y - bufferAbove
        val b = target.y + bufferBelow
        val terminal = ViewPoint(target.x, t)

        val inside = node.x > l && node.x < r && node.y > t && node.y < b
        val start = if (inside) nearestBoundary(node, l, r, t, b) else node
        val fromNode = !inside

        val pts = ArrayList<ViewPoint>()
        // 起点：节点（在框外）或框边缘最近点（节点在框内，节点到框边这一段不画）
        pts += start
        var cursor = start

        // 起点正好落在框的上/下边缘且横向在框内：先竖着离开框，再走横向；第一段只擦过边界点
        if (cursor.x in l..r && (abs(cursor.y - t) <= 1e-9 || abs(cursor.y - b) <= 1e-9)) {
            cursor = ViewPoint(cursor.x, if (abs(cursor.y - t) <= 1e-9) t - margin else b + margin)
            pts += cursor
        }

        val corridorY = t - margin
        if (cursor.y <= corridorY) {
            // 已在框上方：横着挪到框正上方，再竖着落到框上边缘
            if (cursor.x != target.x) pts += ViewPoint(target.x, cursor.y)
            pts += terminal
        } else {
            // 在框下方或侧面：先横着离开框，再竖着上到框上方，横到框正上方，最后竖落到上边缘
            val sideX = if (cursor.x <= target.x) l - margin else r + margin
            if (cursor.x != sideX) pts += ViewPoint(sideX, cursor.y)
            if (cursor.y != corridorY) pts += ViewPoint(sideX, corridorY)
            if (sideX != target.x) pts += ViewPoint(target.x, corridorY)
            pts += terminal
        }
        return Plan(dedupe(pts), fromNode)
    }

    /** 缓冲框边界上离点最近的一点（点必在框内） */
    fun nearestBoundary(p: ViewPoint, l: Double, r: Double, t: Double, b: Double): ViewPoint {
        val cx = p.x.coerceIn(l, r)
        val cy = p.y.coerceIn(t, b)
        val candidates = listOf(
            ViewPoint(cx, t) to abs(p.y - t),
            ViewPoint(cx, b) to abs(p.y - b),
            ViewPoint(l, cy) to abs(p.x - l),
            ViewPoint(r, cy) to abs(p.x - r),
        )
        return candidates.minBy { it.second }.first
    }

    /** 去掉相邻重复点（同一位置不重复落笔） */
    private fun dedupe(pts: List<ViewPoint>): List<ViewPoint> {
        val out = ArrayList<ViewPoint>(pts.size)
        for (p in pts) if (out.isEmpty() || out.last().x != p.x || out.last().y != p.y) out += p
        return out
    }

    /** 缓冲框（底图像素），测试与绘制共用 */
    data class Box(val l: Double, val t: Double, val r: Double, val b: Double)

    fun bufferBox(
        target: ViewPoint,
        bufferX: Double = PRINT_LABEL_BUFFER_X,
        bufferAbove: Double = PRINT_LABEL_BUFFER_ABOVE,
        bufferBelow: Double = PRINT_LABEL_BUFFER_BELOW,
    ): Box = Box(target.x - bufferX, target.y - bufferAbove, target.x + bufferX, target.y + bufferBelow)

    /** 线段是否穿过缓冲框内部（不含边界；测试用） */
    fun crossesInterior(from: ViewPoint, to: ViewPoint, box: Box): Boolean {
        val steps = 400
        for (i in 0..steps) {
            val k = i.toDouble() / steps
            val x = from.x + (to.x - from.x) * k
            val y = from.y + (to.y - from.y) * k
            if (x > box.l + 1e-6 && x < box.r - 1e-6 && y > box.t + 1e-6 && y < box.b - 1e-6) return true
        }
        return false
    }
}

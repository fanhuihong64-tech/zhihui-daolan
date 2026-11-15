package com.zhijing.core.map

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max

/**
 * 导航终点收尾（T38）：实线在目的地印刷字区外停住，虚线引线用最短路径指到标记锚点。
 *
 * 印刷字区以终点标记为参照：底图地名烘在栅格里，拿不到真实字形框，沿用估算
 * （[PRINT_LABEL_BUFFER_X] / [PRINT_LABEL_BUFFER_BELOW]）——左右各 ±80、从标记锚点（下尖角）
 * 往下 120 底图像素，名字一般印在点位下方。锚点以上不取：那里是标记底板，没有印刷字，
 * 向上扩框还会把锚点自己包进去，引线终点就落在框里了。
 *
 * 两层框：
 * - 避让框 [Plan.box] = 印刷字区左右、下各外扩 `margin`（调用方按屏幕约 8dp 换算成底图像素）；
 *   实线、引线都不进入它内部；
 * - 截断框 [Plan.stopBox] = 避让框再外扩 `clearance`（线帽半径 / 端点圆点半径按屏换算），
 *   实线一进截断框就截断——圆头与端点圆点都整个落在避让框外。
 *
 * 引线从实线截断点连到标记锚点：直线不穿避让框就画直线；穿了就绕框角点，在经 1 个或 2 个角点的
 * 走法里取最短（凸多边形的最短绕行必经顶点，所以不会比经最近角点更远）。
 */
object ConnectorRoute {
    private const val EPS = 1e-6

    /** 底图像素里的矩形框 */
    data class Box(val l: Double, val t: Double, val r: Double, val b: Double) {
        fun grown(by: Double): Box = Box(l - by, t - by, r + by, b + by)

        fun grown(left: Double, top: Double, right: Double, bottom: Double): Box =
            Box(l - left, t - top, r + right, b + bottom)

        /** 严格在框内（贴边不算） */
        fun containsStrict(p: ViewPoint): Boolean =
            p.x > l + EPS && p.x < r - EPS && p.y > t + EPS && p.y < b - EPS
    }

    /**
     * [lines]：实线折线（最后一段已截断，每段 ≥ 2 点）；
     * [connector]：引线折线，从实线截断点到标记锚点；没有终点（或节点就是锚点）时为空；
     * [dot]：画端点小圆点的位置（截断点 / 路网最后一个节点），没有引线时为 null；
     * [trimmed]：实线是否真的被截过；[nodeInside]：最后一个路网节点是否落在截断框里（那里的转向点不画）。
     */
    data class Plan(
        val lines: List<List<ViewPoint>>,
        val connector: List<ViewPoint>,
        val dot: ViewPoint?,
        val trimmed: Boolean,
        val nodeInside: Boolean,
        val box: Box,
        val stopBox: Box,
    )

    fun plan(
        legs: List<List<ViewPoint>>,
        target: ViewPoint,
        margin: Double = 0.0,
        clearance: Double = 0.0,
        bufferX: Double = PRINT_LABEL_BUFFER_X,
        bufferBelow: Double = PRINT_LABEL_BUFFER_BELOW,
    ): Plan {
        val box = labelBox(target, bufferX, bufferBelow).grown(margin, 0.0, margin, margin)
        val stopBox = box.grown(max(0.0, clearance))
        val lines = ArrayList<List<ViewPoint>>(legs.size)
        var stop: ViewPoint? = null
        var trimmed = false
        legs.forEachIndexed { i, leg ->
            if (i != legs.lastIndex || leg.size < 2) {
                lines += leg
                return@forEachIndexed
            }
            val cut = cutAtFirstEntry(leg, stopBox)
            if (cut == null) {
                lines += leg
                stop = leg.last()
                return@forEachIndexed
            }
            trimmed = true
            stop = cut.point
            if (cut.kept.size >= 2) lines += cut.kept
        }
        val node = legs.lastOrNull()?.lastOrNull()
        val nodeInside = node != null && stopBox.containsStrict(node)
        val connector = stop?.let { connector(it, target, box) } ?: emptyList()
        return Plan(
            lines = lines.filter { it.size >= 2 },
            connector = connector,
            dot = if (connector.size >= 2) stop else null,
            trimmed = trimmed,
            nodeInside = nodeInside,
            box = box,
            stopBox = stopBox,
        )
    }

    /** 印刷字区（未外扩）：锚点以下、文字所在那块——左右 ±[bufferX]，从锚点往下 [bufferBelow] */
    fun labelBox(
        target: ViewPoint,
        bufferX: Double = PRINT_LABEL_BUFFER_X,
        bufferBelow: Double = PRINT_LABEL_BUFFER_BELOW,
    ): Box = Box(target.x - bufferX, target.y, target.x + bufferX, target.y + bufferBelow)

    /**
     * 引线：从 [from]（实线截断点）到 [to]（标记锚点），不进入 [box] 内部。
     * 直线可行就直线；否则在经 1 个 / 2 个角点的走法里取最短。
     */
    fun connector(from: ViewPoint, to: ViewPoint, box: Box): List<ViewPoint> {
        if (abs(from.x - to.x) < EPS && abs(from.y - to.y) < EPS) return emptyList()
        if (!crossesInterior(from, to, box)) return listOf(from, to)
        val corners = listOf(
            ViewPoint(box.l, box.t),
            ViewPoint(box.r, box.t),
            ViewPoint(box.r, box.b),
            ViewPoint(box.l, box.b),
        )
        var best: List<ViewPoint>? = null
        var bestLength = Double.MAX_VALUE
        fun consider(candidates: List<ViewPoint>) {
            val path = dedupe(candidates)
            if (path.size < 2) return
            val d = length(path)
            if (d < bestLength - 1e-9) {
                bestLength = d
                best = path
            }
        }
        for (c in corners) if (visible(from, c, box) && visible(c, to, box)) consider(listOf(from, c, to))
        for (c1 in corners) {
            for (c2 in corners) {
                if (c1 == c2) continue
                if (!visible(from, c1, box) || !visible(c1, c2, box) || !visible(c2, to, box)) continue
                consider(listOf(from, c1, c2, to))
            }
        }
        // 凸矩形的绕行必经角点，上面的候选里总有可行解；兜底退回直线（只在极端的浮点边界下发生）
        return best ?: listOf(from, to)
    }

    /** 线段是否穿过框内部（贴边不算） */
    fun crossesInterior(from: ViewPoint, to: ViewPoint, box: Box): Boolean = interiorRange(from, to, box) != null

    /**
     * 把折线在若干印刷字框（各外扩 [margin]）处断开，返回若干段（每段 ≥ 2 点）。
     * 导航路线避让途经点的底图印字用：路线在字框里消失，名字完整露出来；不在字框处绕行，
     * 免得线在字旁拐一个难看的弯。框与 [plan] 的 [Box] 同一坐标系（底图像素）。
     */
    fun splitAt(
        lines: List<List<ViewPoint>>,
        boxes: List<Box>,
        margin: Double = 0.0,
    ): List<List<ViewPoint>> {
        if (boxes.isEmpty()) return lines
        val grown = boxes.map { it.grown(margin) }
        val out = ArrayList<List<ViewPoint>>()
        for (line in lines) {
            if (line.size < 2) continue
            var current = ArrayList<ViewPoint>()
            for (i in 0 until line.size - 1) {
                val a = line[i]
                val b = line[i + 1]
                val inside = grown.mapNotNull { interiorRange(a, b, it) }.sortedBy { it.first }
                val merged = ArrayList<Pair<Double, Double>>()
                for (r in inside) {
                    val last = merged.lastOrNull()
                    if (last != null && r.first <= last.second + EPS) {
                        merged[merged.size - 1] = last.first to max(last.second, r.second)
                    } else {
                        merged += r
                    }
                }
                fun visiblePart(t0: Double, t1: Double) {
                    val p0 = at(a, b, t0)
                    val p1 = at(a, b, t1)
                    if (t0 <= EPS) {
                        if (current.isEmpty()) current += p0
                        current += p1
                    } else {
                        if (current.size >= 2) out += dedupe(current)
                        current = arrayListOf(p0, p1)
                    }
                    if (t1 < 1 - EPS) {
                        if (current.size >= 2) out += dedupe(current)
                        current = ArrayList()
                    }
                }
                var t = 0.0
                for (r in merged) {
                    if (r.first > t + EPS) visiblePart(t, r.first)
                    t = max(t, r.second)
                }
                if (t < 1 - EPS) visiblePart(t, 1.0)
            }
            if (current.size >= 2) out += dedupe(current)
        }
        return out.filter { it.size >= 2 }
    }

    /** 折线长度（底图像素） */
    fun length(path: List<ViewPoint>): Double = path.zipWithNext().sumOf { (a, b) -> hypot(b.x - a.x, b.y - a.y) }

    /** 第一次进入框内部的位置：返回框外那段折线（末点落在框边 / 截断框上）与截断点 */
    private class Cut(val kept: List<ViewPoint>, val point: ViewPoint)

    private fun cutAtFirstEntry(points: List<ViewPoint>, box: Box): Cut? {
        if (points.size < 2) return null
        if (box.containsStrict(points[0])) {
            // 起点已经在框里（正常路线不会这样）：框内那段不画，从离开框的那一点起算
            for (i in 0 until points.size - 1) {
                val range = interiorRange(points[i], points[i + 1], box) ?: continue
                if (range.second < 1.0 - EPS) {
                    val p = at(points[i], points[i + 1], range.second)
                    return Cut(listOf(p), p)
                }
            }
            return Cut(emptyList(), points[0])
        }
        for (i in 0 until points.size - 1) {
            val a = points[i]
            val b = points[i + 1]
            val range = interiorRange(a, b, box) ?: continue
            val p = at(a, b, max(range.first, 0.0))
            val kept = ArrayList<ViewPoint>(i + 2)
            kept += points.subList(0, i + 1)
            if (kept.last().x != p.x || kept.last().y != p.y) kept += p
            return Cut(kept, p)
        }
        return null
    }

    private fun visible(a: ViewPoint, b: ViewPoint, box: Box): Boolean = !crossesInterior(a, b, box)

    /**
     * 线段落在框闭包内的参数区间 [lo, hi]；没有内部部分时返回 null。
     * 先把线段裁到闭框上（Liang–Barsky），再看区间中点是否严格在框内——沿框边走的段会被排除。
     */
    private fun interiorRange(a: ViewPoint, b: ViewPoint, box: Box): Pair<Double, Double>? {
        val dx = b.x - a.x
        val dy = b.y - a.y
        var lo = 0.0
        var hi = 1.0
        fun clip(p: Double, q: Double): Boolean {
            if (abs(p) < 1e-12) return q >= -EPS
            val t = q / p
            if (p < 0) {
                if (t > hi) return false
                if (t > lo) lo = t
            } else {
                if (t < lo) return false
                if (t < hi) hi = t
            }
            return true
        }
        // x ≥ l、x ≤ r、y ≥ t、y ≤ b
        if (!clip(-dx, a.x - box.l)) return null
        if (!clip(dx, box.r - a.x)) return null
        if (!clip(-dy, a.y - box.t)) return null
        if (!clip(dy, box.b - a.y)) return null
        if (hi - lo <= EPS) return null
        val m = (lo + hi) / 2
        val mx = a.x + dx * m
        val my = a.y + dy * m
        if (mx <= box.l + EPS || mx >= box.r - EPS || my <= box.t + EPS || my >= box.b - EPS) return null
        return lo to hi
    }

    private fun at(a: ViewPoint, b: ViewPoint, t: Double): ViewPoint =
        ViewPoint(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)

    private fun dedupe(points: List<ViewPoint>): List<ViewPoint> {
        val out = ArrayList<ViewPoint>(points.size)
        for (p in points) {
            val last = out.lastOrNull()
            if (last == null || last.x != p.x || last.y != p.y) out += p
        }
        return out
    }
}

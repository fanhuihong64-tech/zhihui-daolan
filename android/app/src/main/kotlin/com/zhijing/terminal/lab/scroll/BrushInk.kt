package com.zhijing.terminal.lab.scroll

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalColors
import kotlin.math.sin

/**
 * ③ 毛笔路线：沿路线逐段写出，笔画不是均匀描边。
 *
 * 起笔重（1.24 倍宽）、行笔匀（1.04 → 0.94）、收笔轻（0.94 → 0.06）；
 * 用「左右两条偏移线围成的一整块填充」画，端头补两枚圆点当笔锋，不是多道 Stroke 叠出来的。
 * 边缘有 0.35dp 的确定性毛糙；后 70% 的笔画上压两道细飞白（纸色虚线），低档关掉。
 */
internal object BrushInk {
    const val BASE_WIDTH_DP = 13f

    /** 笔画粗细：t 是沿整条路线的位置（0 起笔、1 收笔） */
    fun widthFactor(t: Float): Float {
        val x = t.coerceIn(0f, 1f)
        return when {
            x < 0.10f -> lerp(1.14f, 1.02f, smooth(x / 0.10f))
            x < 0.80f -> lerp(1.02f, 0.92f, (x - 0.10f) / 0.70f)
            else -> lerp(0.92f, 0.06f, smooth((x - 0.80f) / 0.20f))
        }
    }

    /**
     * Chaikin 切角平滑：只把折角削圆，绝不越过原折线（Catmull-Rom 在急弯会甩出去，
     * 在终点拐进牌位时会勾出一个多余的尾巴）。端点保留，路网节点的顺序不变。
     */
    fun smooth(points: List<Offset>, iterations: Int = 2): List<Offset> {
        if (points.size < 3) return points
        var current = points
        repeat(iterations) {
            val next = ArrayList<Offset>(current.size * 2)
            next += current.first()
            for (i in 0 until current.size - 1) {
                val a = current[i]
                val b = current[i + 1]
                next += a * 0.75f + b * 0.25f
                next += a * 0.25f + b * 0.75f
            }
            next += current.last()
            current = next
        }
        return current
    }

    fun cumulative(points: List<Offset>): FloatArray {
        val out = FloatArray(points.size)
        for (i in 1 until points.size) out[i] = out[i - 1] + (points[i] - points[i - 1]).getDistance()
        return out
    }

    /** 取到 [fraction] 长度为止的一段（含插值出来的笔尖） */
    fun cut(points: List<Offset>, fraction: Float): List<Offset> {
        if (points.size < 2) return points
        val cum = cumulative(points)
        val total = cum.last()
        if (total <= 0f) return listOf(points.first())
        val target = total * fraction.coerceIn(0f, 1f)
        if (target <= 0f) return listOf(points.first())
        val out = ArrayList<Offset>()
        for (i in points.indices) {
            if (cum[i] <= target) {
                out += points[i]
            } else {
                val seg = points[i] - points[i - 1]
                val segLen = seg.getDistance()
                val t = if (segLen <= 0f) 0f else (target - cum[i - 1]) / segLen
                out += points[i - 1] + seg * t.coerceIn(0f, 1f)
                break
            }
        }
        if (out.size < 2) out += points.first()
        return out
    }

    /** 把一段中心线围成有粗细变化的墨块；[totalLength] 是整条路线的长度，用来取全局粗细 */
    fun outline(points: List<Offset>, totalLength: Float, baseWidth: Float, roughness: Float): Path {
        val cum = cumulative(points)
        val left = ArrayList<Offset>(points.size)
        val right = ArrayList<Offset>(points.size)
        for (i in points.indices) {
            val prev = points[(i - 1).coerceAtLeast(0)]
            val next = points[(i + 1).coerceAtMost(points.lastIndex)]
            var tangent = next - prev
            val len = tangent.getDistance()
            if (len <= 0f) tangent = Offset(1f, 0f) else tangent /= len
            val normal = Offset(-tangent.y, tangent.x)
            val t = if (totalLength <= 0f) 0f else cum[i] / totalLength
            val halfWidth = baseWidth * widthFactor(t) / 2f
            val wobble = if (roughness <= 0f) 0f else sin(i * 12.9898f + 1.7f) * roughness
            val wobble2 = if (roughness <= 0f) 0f else sin(i * 7.233f + 4.1f) * roughness
            left += points[i] + normal * (halfWidth + wobble)
            right += points[i] - normal * (halfWidth - wobble2)
        }
        return Path().apply {
            moveTo(left.first().x, left.first().y)
            for (i in 1 until left.size) lineTo(left[i].x, left[i].y)
            for (i in right.indices.reversed()) lineTo(right[i].x, right[i].y)
            close()
        }
    }

    /** 一道飞白：笔路一侧、后半段的细线（画成纸色虚线，等于把墨刮开） */
    fun dryLine(points: List<Offset>, totalLength: Float, baseWidth: Float, side: Float): Path? {
        if (points.size < 3 || totalLength <= 0f) return null
        val cum = cumulative(points)
        val path = Path()
        var started = false
        for (i in points.indices) {
            val t = cum[i] / totalLength
            if (t < 0.55f) continue
            val prev = points[(i - 1).coerceAtLeast(0)]
            val next = points[(i + 1).coerceAtMost(points.lastIndex)]
            var tangent = next - prev
            val len = tangent.getDistance()
            if (len <= 0f) tangent = Offset(1f, 0f) else tangent /= len
            val normal = Offset(-tangent.y, tangent.x)
            val p = points[i] + normal * (baseWidth * widthFactor(t) * 0.16f * side)
            if (!started) {
                path.moveTo(p.x, p.y)
                started = true
            } else {
                path.lineTo(p.x, p.y)
            }
        }
        return if (started) path else null
    }

    private fun lerp(a: Float, b: Float, t: Float): Float = a + (b - a) * t.coerceIn(0f, 1f)

    private fun smooth(t: Float): Float {
        val x = t.coerceIn(0f, 1f)
        return x * x * (3f - 2f * x)
    }
}

/**
 * 画路线。只画已经写出来的部分：整段墨块 1 次填充 + 起笔 / 笔尖两枚圆点 + 两道飞白；
 * 低档去掉飞白与毛边，剩 3 次绘制。
 */
internal fun DrawScope.drawBrushRoute(
    frame: ScrollMapFrame,
    route: List<Offset>,
    stageProgress: Float,
    colors: TerminalColors,
    lowTier: Boolean,
) {
    if (stageProgress <= 0f || route.size < 2) return
    val dp = 1.dp.toPx()
    val pixels = route.map { frame.at(it.x, it.y) }
    val smoothed = BrushInk.smooth(pixels)
    val total = BrushInk.cumulative(smoothed).last()
    if (total <= 0f) return

    val written = ScrollMapTimeline.written(stageProgress)
    val cut = BrushInk.cut(smoothed, written)
    if (cut.size < 2) return

    val base = BrushInk.BASE_WIDTH_DP * dp
    val ink = colors.textPrimary.copy(alpha = 0.92f)
    val roughness = if (lowTier) 0f else 0.35f * dp
    drawPath(BrushInk.outline(cut, total, base, roughness), ink)
    drawCircle(ink, radius = base * BrushInk.widthFactor(0f) / 2f, center = cut.first())
    drawCircle(ink, radius = base * BrushInk.widthFactor(written) / 2f, center = cut.last())

    if (!lowTier && written > 0.55f) {
        // 只在下缘留一道飞白：多了就成了虚线描边
        BrushInk.dryLine(cut, total, base, side = 1f)?.let { line ->
            drawPath(
                line,
                colors.surfacePage.copy(alpha = 0.4f),
                style = Stroke(
                    width = 1f * dp,
                    cap = StrokeCap.Round,
                    join = StrokeJoin.Round,
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f * dp, 10f * dp), 0f),
                ),
            )
        }
    }
}

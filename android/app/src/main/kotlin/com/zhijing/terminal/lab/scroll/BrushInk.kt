package com.zhijing.terminal.lab.scroll

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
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
 * - 起笔顿笔：开头 7% 从 1.7 倍行笔宽收到行笔宽，圆钝头；
 * - 行笔：1.0 倍宽、±3.5% 的轻微起伏；
 * - 收笔出锋：最后 18% 从行笔宽收到 0.10 倍（≤行笔 0.3）；
 * - 墨色：末段用纸色薄薄刮一道，越写越干；
 * - 飞白：只在 S 弯与末段，沿笔画内部刮两三道断续细丝，1080p 截图肉眼可见。
 *
 * 用「左右两条偏移线围成的一整块填充」画，端头补圆点当笔锋，不是多道 Stroke 叠出来的。
 */
internal object BrushInk {
    const val BASE_WIDTH_DP = 15f

    /** 笔画粗细：t 是沿整条路线的位置（0 起笔、1 收笔） */
    fun widthFactor(t: Float): Float {
        val x = t.coerceIn(0f, 1f)
        return when {
            x < 0.07f -> lerp(1.7f, bodyAt(0.07f), smooth(x / 0.07f))
            x < 0.82f -> bodyAt(x)
            else -> lerp(bodyAt(0.82f), 0.22f, smooth((x - 0.82f) / 0.18f))
        }
    }

    /** 行笔的轻微起伏：±3.5%，不是忽粗忽细 */
    private fun bodyAt(t: Float): Float = 1f + 0.035f * sin(t * 17f)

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

    /** 取 [fromT]..[toT] 之间的一段（按整条路线长度算），用来刮飞白 / 提亮末段 */
    fun segment(points: List<Offset>, totalLength: Float, fromT: Float, toT: Float): List<Offset> {
        if (points.size < 2 || totalLength <= 0f) return emptyList()
        val from = (fromT.coerceIn(0f, 1f) * totalLength).coerceAtMost(totalLength)
        val to = (toT.coerceIn(0f, 1f) * totalLength).coerceAtMost(totalLength)
        if (to - from < 1f) return emptyList()
        val cum = cumulative(points)
        fun atLength(len: Float): Offset {
            if (len <= 0f) return points.first()
            for (i in 1 until points.size) {
                if (cum[i] >= len) {
                    val seg = points[i] - points[i - 1]
                    val segLen = cum[i] - cum[i - 1]
                    val t = if (segLen <= 0f) 0f else (len - cum[i - 1]) / segLen
                    return points[i - 1] + seg * t.coerceIn(0f, 1f)
                }
            }
            return points.last()
        }
        val out = ArrayList<Offset>()
        out += atLength(from)
        for (i in points.indices) if (cum[i] > from && cum[i] < to) out += points[i]
        out += atLength(to)
        return out
    }

    /**
     * 把一段中心线围成有粗细变化的墨块。[totalLength] 是整条路线的长度，[lengthBefore] 是这一段之前
     * 已经写过的长度（默认 0，整条路线从头画时就是 0）。
     */
    fun outline(
        points: List<Offset>,
        totalLength: Float,
        baseWidth: Float,
        roughness: Float,
        lengthBefore: Float = 0f,
    ): Path {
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
            val t = if (totalLength <= 0f) 0f else (lengthBefore + cum[i]) / totalLength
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

    /** 一道飞白：笔路一侧、某一段里的细线（画成纸色虚线，等于把墨刮开） */
    fun dryLine(
        points: List<Offset>,
        totalLength: Float,
        baseWidth: Float,
        offsetFactor: Float,
        lengthBefore: Float = 0f,
    ): Path? {
        if (points.size < 3 || totalLength <= 0f) return null
        val cum = cumulative(points)
        val path = Path()
        var started = false
        for (i in points.indices) {
            val prev = points[(i - 1).coerceAtLeast(0)]
            val next = points[(i + 1).coerceAtMost(points.lastIndex)]
            var tangent = next - prev
            val len = tangent.getDistance()
            if (len <= 0f) tangent = Offset(1f, 0f) else tangent /= len
            val normal = Offset(-tangent.y, tangent.x)
            val t = (lengthBefore + cum[i]) / totalLength
            val p = points[i] + normal * (baseWidth * widthFactor(t) * offsetFactor)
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
 * 画路线。只画已经写出来的部分：整段墨块 1 次填充 + 起笔 / 笔尖两枚圆点；
 * 末段一道纸色薄层把墨提淡，S 弯与末段刮四条断续飞白。低档去掉飞白与末段提亮。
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
    if (written <= 0f) return
    val cut = BrushInk.cut(smoothed, written)
    if (cut.size < 2) return

    val base = BrushInk.BASE_WIDTH_DP * dp
    val ink = colors.textPrimary.copy(alpha = 0.93f)
    val roughness = if (lowTier) 0f else 0.35f * dp
    drawPath(BrushInk.outline(cut, total, base, roughness), ink)
    // 起笔圆钝头（顿笔）：圆心沿笔路往前挪，别在起点后面鼓成一个圆球
    val start = cut.first()
    val second = cut.getOrNull(1) ?: cut.last()
    val startDir = (second - start).let { if (it.getDistance() > 0f) it / it.getDistance() else Offset(1f, 0f) }
    drawCircle(ink, radius = base * 0.85f, center = start + startDir * (base * 0.55f))
    drawCircle(ink, radius = base * BrushInk.widthFactor(written) / 2f, center = cut.last())

    if (!lowTier) {
        // 越写越干：最后两成薄薄刮一层纸色，墨色略淡，边缘仍深；笔尖最后 6% 保持实墨
        val tail = BrushInk.segment(cut, total, 0.80f, minOf(written, 0.94f))
        if (tail.size >= 2) {
            val path = Path()
            tail.forEachIndexed { i, p -> if (i == 0) path.moveTo(p.x, p.y) else path.lineTo(p.x, p.y) }
            drawPath(
                path,
                colors.surfacePage.copy(alpha = 0.09f),
                style = Stroke(base * 0.44f, cap = StrokeCap.Round, join = StrokeJoin.Round),
            )
        }
        // 飞白：只在 S 弯与末段，刮三两道短丝（不是规则虚线）；中间不刮，免得像车道线
        val streaks = listOf(
            Triple(0.30f, 0.345f, -0.30f),
            Triple(0.35f, 0.395f, 0.10f),
            Triple(0.395f, 0.435f, 0.34f),
            Triple(0.79f, 0.835f, -0.30f),
            Triple(0.845f, 0.885f, 0.10f),
            Triple(0.895f, 0.93f, 0.34f),
        )
        for ((from, to, offsetFactor) in streaks) {
            val end = minOf(to, written)
            if (end <= from) continue
            val part = BrushInk.segment(cut, total, from, end)
            if (part.size < 2) continue
            val line = BrushInk.dryLine(part, total, base, offsetFactor, lengthBefore = from * total) ?: continue
            drawPath(
                line,
                colors.surfacePage.copy(alpha = 0.60f),
                style = Stroke(width = 2f * dp, cap = StrokeCap.Round, join = StrokeJoin.Round),
            )
        }
    }
}

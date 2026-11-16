package com.zhijing.terminal.lab.scroll

import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.drawText
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalColors
import kotlin.math.cos
import kotlin.math.sin

/**
 * ④ 到达盖章：一枚盖在纸上的朱砂方印，不是按钮、不接收点击。
 *
 * 印面实色 #C0462C（取自主题 actionFill），四边粗细起伏 + 边缘毛糙；印面里再刻一道纸色细框，
 * 印文「到」反白。盖章段 480ms，前 25%（120ms）从 0.94 → 1.06 压下去，再回弹到 1.00 停住；透明度只升不降，不闪。
 */
internal object CinnabarSeal {
    /** 480ms 的盖章窗口：前 25%（120ms）下压，后 75% 回弹 */
    const val PRESS = 0.25f

    fun scaleAt(progress: Float): Float {
        val e = progress.coerceIn(0f, 1f)
        return if (e < PRESS) {
            lerp(0.94f, 1.06f, smooth(e / PRESS))
        } else {
            lerp(1.06f, 1.0f, smooth((e - PRESS) / (1f - PRESS)))
        }
    }

    /** 只升不降：第一下压下去就显色，之后不再闪 */
    fun alphaAt(progress: Float): Float = (progress.coerceIn(0f, 1f) / 0.25f).coerceIn(0f, 1f) * 0.94f

    /** 实心印面：毛糙的方块，四边略不齐 */
    fun blockPath(sizePx: Float): Path {
        val jitter = sizePx * 0.007f
        return Path().apply { appendRoughSquare(sizePx / 2f, jitter, 9) }
    }

    /** 刻在印面里的纸色细框，离边约一成，宽窄也随边变化 */
    fun framePath(sizePx: Float): Path {
        val jitter = sizePx * 0.006f
        return Path().apply { appendInnerSquare(sizePx / 2f, sizePx * 0.11f, jitter, 9) }
    }

    private fun Path.appendRoughSquare(half: Float, jitter: Float, steps: Int) {
        var first = true
        for (side in 0 until 4) for (s in 0 until steps) {
            val p = edgePoint(side, s, steps, half)
            val jx = sin(side * 2.3f + s * 1.7f) * jitter
            val jy = cos(side * 1.9f + s * 2.9f) * jitter
            if (first) {
                moveTo(p.first + jx, p.second + jy)
                first = false
            } else {
                lineTo(p.first + jx, p.second + jy)
            }
        }
        close()
    }

    /** 内框：一条闭合线，每边的距离各自不同，边框就有粗细起伏 */
    private fun Path.appendInnerSquare(half: Float, border: Float, jitter: Float, steps: Int) {
        var first = true
        for (side in 0 until 4) {
            val thickness = border * (0.72f + 0.5f * (0.5f + 0.5f * sin(side * 2.1f + 0.7f)))
            val innerHalf = half - thickness
            for (s in 0 until steps) {
                val p = edgePoint(side, s, steps, innerHalf)
                val jx = sin(side * 2.3f + s * 1.7f) * jitter
                val jy = cos(side * 1.9f + s * 2.9f) * jitter
                if (first) {
                    moveTo(p.first + jx, p.second + jy)
                    first = false
                } else {
                    lineTo(p.first + jx, p.second + jy)
                }
            }
        }
        close()
    }

    private fun edgePoint(side: Int, step: Int, steps: Int, half: Float): Pair<Float, Float> {
        val u = step / steps.toFloat()
        return when (side) {
            0 -> (-half + 2f * half * u) to -half
            1 -> half to (-half + 2f * half * u)
            2 -> (half - 2f * half * u) to half
            else -> -half to (half - 2f * half * u)
        }
    }

    private fun lerp(a: Float, b: Float, t: Float): Float = a + (b - a) * t.coerceIn(0f, 1f)

    private fun smooth(t: Float): Float {
        val x = t.coerceIn(0f, 1f)
        return x * x * (3f - 2f * x)
    }
}

/** 画印章。中心、边长由调用方按纸的大小算好；旋转 -3°，纸面吸收不均处点几粒纸色小点。 */
internal fun DrawScope.drawCinnabarSeal(
    center: androidx.compose.ui.geometry.Offset,
    sizePx: Float,
    stageProgress: Float,
    glyph: TextLayoutResult,
    colors: TerminalColors,
) {
    if (stageProgress <= 0f) return
    val dp = 1.dp.toPx()
    val scale = CinnabarSeal.scaleAt(stageProgress)
    val alpha = CinnabarSeal.alphaAt(stageProgress)
    if (alpha <= 0f) return
    withTransform({
        translate(center.x, center.y)
        rotate(-3f, pivot = androidx.compose.ui.geometry.Offset.Zero)
        scale(scale, scale, pivot = androidx.compose.ui.geometry.Offset.Zero)
    }) {
        drawPath(CinnabarSeal.blockPath(sizePx), colors.actionFill.copy(alpha = alpha))
        drawPath(
            CinnabarSeal.framePath(sizePx),
            colors.surfacePage.copy(alpha = alpha * 0.55f),
            style = Stroke(2f * dp),
        )
        drawText(
            glyph,
            color = colors.surfacePage.copy(alpha = alpha),
            topLeft = androidx.compose.ui.geometry.Offset(-glyph.size.width / 2f, -glyph.size.height / 2f),
        )
        // 纸的吸收不均：几粒透出纸色的小点，位置固定，不闪
        val half = sizePx / 2f
        for ((fx, fy) in listOf(0.24f to 0.18f, 0.78f to 0.27f, 0.2f to 0.79f, 0.72f to 0.74f)) {
            drawCircle(
                colors.surfacePage.copy(alpha = alpha * 0.38f),
                radius = 1.3f * dp,
                center = androidx.compose.ui.geometry.Offset(-half + sizePx * fx, -half + sizePx * fy),
            )
        }
    }
}

/** 印章落点：挨着终点牌侧边但留出间隙，不压牌、不遮牌名；优先右侧，放不下再放左侧 */
internal fun sealCenter(
    frame: ScrollMapFrame,
    destination: ScrollMapPoint,
    sizePx: Float,
    plateHalfWidth: Float,
    plateHeight: Float,
): androidx.compose.ui.geometry.Offset {
    val anchor = frame.at(destination)
    val gap = sizePx * 0.10f
    val margin = sizePx * 0.55f
    val y = (anchor.y - plateHeight * 0.55f)
        .coerceIn(frame.paper.top + margin, frame.paper.bottom - margin)
    val right = anchor.x + plateHalfWidth + gap + sizePx / 2f
    val left = anchor.x - plateHalfWidth - gap - sizePx / 2f
    return when {
        right <= frame.paper.right - margin -> androidx.compose.ui.geometry.Offset(right, y)
        left >= frame.paper.left + margin -> androidx.compose.ui.geometry.Offset(left, y)
        // 两侧都放不下：垂到牌下方，仍留出杆与外框的间隙
        else -> androidx.compose.ui.geometry.Offset(
            (anchor.x + plateHalfWidth * 0.6f).coerceIn(frame.paper.left + margin, frame.paper.right - margin),
            (anchor.y + plateHeight * 0.55f + sizePx / 2f + gap)
                .coerceIn(frame.paper.top + margin, frame.paper.bottom - margin),
        )
    }
}

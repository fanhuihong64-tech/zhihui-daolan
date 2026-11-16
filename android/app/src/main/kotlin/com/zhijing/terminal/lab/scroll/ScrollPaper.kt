package com.zhijing.terminal.lab.scroll

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalColors
import kotlin.math.sin
import kotlin.random.Random

/** 纸面的一根纤维（归一化坐标），程序化生成，不用外部图片 */
internal data class PaperFiber(val x: Float, val y: Float, val length: Float, val slope: Float)

/** 纸纹：纤维 + 地图上几道极浅的等高线。固定种子，每次画出来一样，截图可复现。 */
internal class PaperGrain private constructor(
    val fibers: List<PaperFiber>,
    val contours: List<List<Offset>>,
) {
    companion object {
        fun create(seed: Int = 20261116): PaperGrain {
            val rnd = Random(seed)
            val fibers = List(150) {
                PaperFiber(
                    x = rnd.nextFloat(),
                    y = rnd.nextFloat(),
                    length = 0.003f + rnd.nextFloat() * 0.011f,
                    slope = (rnd.nextFloat() - 0.5f) * 0.06f,
                )
            }
            val contours = List(4) { band ->
                List(44) { i ->
                    val x = 0.03f + 0.94f * i / 43f
                    val base = 0.16f + 0.22f * band
                    val y = base + sin(x * 9.2f + band * 1.7f) * 0.012f + sin(x * 21f + band) * 0.004f
                    Offset(x, y)
                }
            }
            return PaperGrain(fibers, contours)
        }
    }
}

/** 纸纹路径（像素坐标），按纸的大小算一次；低档不给，省掉每条纤维的绘制。 */
@Composable
internal fun rememberPaperGrainPath(paper: Rect, lowTier: Boolean): Path? =
    remember(paper, lowTier) {
        if (lowTier) return@remember null
        val grain = PaperGrain.create()
        Path().apply {
            for (f in grain.fibers) {
                val x = paper.left + f.x * paper.width
                val y = paper.top + f.y * paper.height
                moveTo(x, y)
                lineTo(x + f.length * paper.width, y + f.slope * paper.height)
            }
        }
    }

/** 地图上的等高线（像素坐标），只在印地图的区域里，极浅；和纸纹一起缓存。 */
@Composable
internal fun rememberContourPath(map: Rect, lowTier: Boolean): Path? =
    remember(map, lowTier) {
        if (lowTier) return@remember null
        val grain = PaperGrain.create()
        Path().apply {
            for (line in grain.contours) {
                line.forEachIndexed { i, p ->
                    val x = map.left + p.x * map.width
                    val y = map.top + p.y * map.height
                    if (i == 0) moveTo(x, y) else lineTo(x, y)
                }
            }
        }
    }

/**
 * ① 长卷展开：纸从中线向两边拉开，两头各一根卷轴，轴头压住纸边。
 * 只改绘制裁切范围，不做布局动画；卷轴随纸边移动，影分两层（不模糊、不发光）。
 */
internal fun DrawScope.drawScrollPaper(
    frame: ScrollMapFrame,
    reveal: Float,
    colors: TerminalColors,
    grainPath: Path?,
    contourPath: Path?,
) {
    val r = reveal.coerceIn(0f, 1f)
    val dp = 1.dp.toPx()
    val paper = frame.paper
    val rodW = 13.dp.toPx()
    val coreW = rodW * 2.4f
    val half = paper.width * r / 2f
    val visible = Rect(paper.center.x - half, paper.top, paper.center.x + half, paper.bottom)
    val shadowWidth = maxOf(visible.width, coreW)

    // 纸下两层影：近的一层淡、远的一层更淡；悬空感靠面阶，不靠模糊
    drawRect(
        colors.textPrimary.copy(alpha = 0.05f),
        topLeft = Offset(paper.center.x - shadowWidth / 2f, visible.top + 7f * dp),
        size = Size(shadowWidth, visible.height),
    )
    drawRect(
        colors.textPrimary.copy(alpha = 0.03f),
        topLeft = Offset(paper.center.x - shadowWidth / 2f, visible.top + 16f * dp),
        size = Size(shadowWidth, visible.height),
    )

    // 没打开（或刚打开一点）时，中间露出一卷纸的圆背
    if (visible.width < coreW) drawRollCore(paper, coreW, colors)

    if (r > 0.001f) {
        clipRect(visible.left, visible.top, visible.right, visible.bottom) {
            drawRect(colors.surfacePage, visible.topLeft, visible.size)
            contourPath?.let { drawPath(it, colors.textPrimary.copy(alpha = 0.045f), style = Stroke(1f * dp)) }
            grainPath?.let { drawPath(it, colors.textPrimary.copy(alpha = 0.05f), style = Stroke(0.7f * dp)) }
            drawRect(colors.lineHairline, visible.topLeft, visible.size, style = Stroke(1f * dp))
        }
    }

    drawScrollRollers(visible, colors)
}

/** 合卷时露出的纸卷：圆背 + 两道卷层细线，低档也不省（这是「卷」的形状，不是纹理） */
private fun DrawScope.drawRollCore(paper: Rect, width: Float, colors: TerminalColors) {
    val dp = 1.dp.toPx()
    val core = Rect(paper.center.x - width / 2f, paper.top + 3f * dp, paper.center.x + width / 2f, paper.bottom - 3f * dp)
    drawRoundRect(colors.surfacePage, core.topLeft, core.size, CornerRadius(width / 2f))
    drawRoundRect(
        colors.lineHairline,
        core.topLeft,
        core.size,
        CornerRadius(width / 2f),
        style = Stroke(1f * dp),
    )
    for (side in listOf(-1f, 1f)) {
        val x = paper.center.x + side * width * 0.17f
        drawLine(
            colors.textPrimary.copy(alpha = 0.07f),
            start = Offset(x, core.top + 8f * dp),
            end = Offset(x, core.bottom - 8f * dp),
            strokeWidth = 1f * dp,
        )
    }
}

/** 卷轴：一根墨色圆杆 + 上下轴头 + 一道纸色高光；闭合时两根并在一起，像一卷没打开的纸。 */
private fun DrawScope.drawScrollRollers(visible: Rect, colors: TerminalColors) {
    val dp = 1.dp.toPx()
    val rodW = 13f * dp
    val rodH = visible.height + 26f * dp
    val top = visible.top - 13f * dp
    var leftCenter = visible.left
    var rightCenter = visible.right
    val minDistance = rodW * 2.4f
    if (rightCenter - leftCenter < minDistance) {
        leftCenter = visible.center.x - minDistance / 2f
        rightCenter = visible.center.x + minDistance / 2f
    }
    val ink = colors.textPrimary.copy(alpha = 0.9f)
    for (cx in listOf(leftCenter, rightCenter)) {
        val x = cx - rodW / 2f
        drawRoundRect(ink, Offset(x, top), Size(rodW, rodH), CornerRadius(rodW / 2f))
        drawLine(
            colors.surfacePage.copy(alpha = 0.22f),
            start = Offset(x + rodW * 0.32f, top + 8f * dp),
            end = Offset(x + rodW * 0.32f, top + rodH - 8f * dp),
            strokeWidth = 1.6f * dp,
        )
        // 轴头：上下各一枚，比杆宽一圈
        val knobW = rodW * 1.8f
        val knobH = 13f * dp
        drawRoundRect(
            ink,
            Offset(cx - knobW / 2f, top - knobH * 0.55f),
            Size(knobW, knobH),
            CornerRadius(knobH / 2f),
        )
        drawRoundRect(
            ink,
            Offset(cx - knobW / 2f, top + rodH - knobH * 0.45f),
            Size(knobW, knobH),
            CornerRadius(knobH / 2f),
        )
    }
}

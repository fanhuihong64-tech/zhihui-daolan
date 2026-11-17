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
import kotlin.math.max
import kotlin.math.min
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
 * ① 卷轴展开：横屏是从中线向左右、竖屏是从中线向上下；纸在两条卷轴之间露出。
 * 只改绘制裁切范围，不做布局动画；纸下的影分两层（不模糊、不发光）。
 *
 * [mapContent] 在纸的裁切区里画地图本体（区块 / 水面 / 树丛 / 通道），随纸一起展开。
 */
internal fun DrawScope.drawScrollPaper(
    frame: ScrollMapFrame,
    reveal: Float,
    colors: TerminalColors,
    grainPath: Path?,
    contourPath: Path?,
    mapContent: DrawScope.() -> Unit,
) {
    val r = reveal.coerceIn(0f, 1f)
    val dp = 1.dp.toPx()
    val paper = frame.paper
    val vertical = frame.portrait
    val coreThickness = 44f * dp
    val extent = (if (vertical) paper.height else paper.width) * r
    val visible = if (vertical) {
        Rect(paper.left, paper.center.y - extent / 2f, paper.right, paper.center.y + extent / 2f)
    } else {
        Rect(paper.center.x - extent / 2f, paper.top, paper.center.x + extent / 2f, paper.bottom)
    }
    val shortSide = if (vertical) visible.height else visible.width
    val shadowShort = max(shortSide, coreThickness)
    val shadow = if (vertical) {
        Rect(paper.left, paper.center.y - shadowShort / 2f, paper.right, paper.center.y + shadowShort / 2f)
    } else {
        Rect(paper.center.x - shadowShort / 2f, paper.top, paper.center.x + shadowShort / 2f, paper.bottom)
    }

    // 纸下两层影：近的一层淡、远的一层更淡；悬空感靠面阶，不靠模糊
    drawRect(
        colors.textPrimary.copy(alpha = 0.05f),
        topLeft = shadow.topLeft + Offset(0f, 7f * dp),
        size = shadow.size,
    )
    drawRect(
        colors.textPrimary.copy(alpha = 0.03f),
        topLeft = shadow.topLeft + Offset(0f, 16f * dp),
        size = shadow.size,
    )

    // 没打开（或刚打开一点）时，中间露出一卷纸的圆背
    if (shortSide < coreThickness) drawRollCore(paper, visible, coreThickness, vertical, colors)

    if (r > 0.001f) {
        clipRect(visible.left, visible.top, visible.right, visible.bottom) {
            drawRect(colors.surfacePage, visible.topLeft, visible.size)
            contourPath?.let { drawPath(it, colors.textPrimary.copy(alpha = 0.035f), style = Stroke(1f * dp)) }
            grainPath?.let { drawPath(it, colors.textPrimary.copy(alpha = 0.05f), style = Stroke(0.7f * dp)) }
            mapContent()
            drawRect(colors.lineHairline, visible.topLeft, visible.size, style = Stroke(1f * dp))
        }
    }

    drawScrollRollers(visible, vertical, colors)
}

/** 合卷时露出的纸卷：圆背 + 两道卷层细线，低档也不省（这是「卷」的形状，不是纹理） */
private fun DrawScope.drawRollCore(
    paper: Rect,
    visible: Rect,
    thickness: Float,
    vertical: Boolean,
    colors: TerminalColors,
) {
    val dp = 1.dp.toPx()
    val core = if (vertical) {
        Rect(visible.left + 3f * dp, paper.center.y - thickness / 2f, visible.right - 3f * dp, paper.center.y + thickness / 2f)
    } else {
        Rect(paper.center.x - thickness / 2f, visible.top + 3f * dp, paper.center.x + thickness / 2f, visible.bottom - 3f * dp)
    }
    if (core.width <= 0f || core.height <= 0f) return
    val radius = min(core.width, core.height) / 2f
    drawRoundRect(colors.surfacePage, core.topLeft, core.size, CornerRadius(radius))
    drawRoundRect(colors.lineHairline, core.topLeft, core.size, CornerRadius(radius), style = Stroke(1f * dp))
    for (side in listOf(-1f, 1f)) {
        if (vertical) {
            val y = paper.center.y + side * thickness * 0.17f
            drawLine(
                colors.textPrimary.copy(alpha = 0.07f),
                start = Offset(core.left + 10f * dp, y),
                end = Offset(core.right - 10f * dp, y),
                strokeWidth = 1f * dp,
            )
        } else {
            val x = paper.center.x + side * thickness * 0.17f
            drawLine(
                colors.textPrimary.copy(alpha = 0.07f),
                start = Offset(x, core.top + 10f * dp),
                end = Offset(x, core.bottom - 10f * dp),
                strokeWidth = 1f * dp,
            )
        }
    }
}

/**
 * 卷轴：一根有直径的墨色圆柱（1080 宽屏上 26dp），靠三段实色面阶表现明暗（不发光、不用渐变刷）；
 * 两端轴头比杆粗、伸到纸外。合卷时两根并在一起，中间是纸卷的圆背。
 */
private fun DrawScope.drawScrollRollers(visible: Rect, vertical: Boolean, colors: TerminalColors) {
    val dp = 1.dp.toPx()
    val diameter = 26f * dp
    val overhang = 18f * dp
    val minDistance = 72f * dp
    val ink = colors.textPrimary

    if (vertical) {
        var top = visible.top
        var bottom = visible.bottom
        if (bottom - top < minDistance) {
            top = visible.center.y - minDistance / 2f
            bottom = visible.center.y + minDistance / 2f
        }
        for (cy in listOf(top, bottom)) drawHorizontalRod(cy, visible.left, visible.right, diameter, overhang, ink, colors, dp)
    } else {
        var left = visible.left
        var right = visible.right
        if (right - left < minDistance) {
            left = visible.center.x - minDistance / 2f
            right = visible.center.x + minDistance / 2f
        }
        for (cx in listOf(left, right)) drawVerticalRod(cx, visible.top, visible.bottom, diameter, overhang, ink, colors, dp)
    }
}

private fun DrawScope.drawVerticalRod(
    cx: Float,
    top: Float,
    bottom: Float,
    diameter: Float,
    overhang: Float,
    ink: androidx.compose.ui.graphics.Color,
    colors: TerminalColors,
    dp: Float,
) {
    val x = cx - diameter / 2f
    val y = top - overhang
    val h = bottom - top + overhang * 2f
    drawRoundRect(ink.copy(alpha = 0.9f), Offset(x, y), Size(diameter, h), CornerRadius(diameter / 2f))
    // 受光面（左上）+ 背光边（右下）：两段实色，不渐变
    drawLine(
        colors.surfacePage.copy(alpha = 0.2f),
        Offset(x + diameter * 0.28f, y + 10f * dp),
        Offset(x + diameter * 0.28f, y + h - 10f * dp),
        strokeWidth = 5f * dp,
    )
    drawLine(
        ink.copy(alpha = 0.35f),
        Offset(x + diameter * 0.78f, y + 8f * dp),
        Offset(x + diameter * 0.78f, y + h - 8f * dp),
        strokeWidth = 2f * dp,
    )
    // 轴头：上下各一枚，比杆粗、伸到纸外
    val capW = diameter * 1.5f
    val capH = 18f * dp
    for (capY in listOf(top - overhang - capH * 0.35f, bottom + overhang - capH * 0.65f)) {
        drawRoundRect(ink.copy(alpha = 0.92f), Offset(cx - capW / 2f, capY), Size(capW, capH), CornerRadius(capH / 2f))
        drawLine(
            colors.surfacePage.copy(alpha = 0.2f),
            Offset(cx - capW * 0.32f, capY + capH * 0.3f),
            Offset(cx + capW * 0.32f, capY + capH * 0.3f),
            strokeWidth = 2f * dp,
        )
    }
}

private fun DrawScope.drawHorizontalRod(
    cy: Float,
    left: Float,
    right: Float,
    diameter: Float,
    overhang: Float,
    ink: androidx.compose.ui.graphics.Color,
    colors: TerminalColors,
    dp: Float,
) {
    val y = cy - diameter / 2f
    val x = left - overhang
    val w = right - left + overhang * 2f
    drawRoundRect(ink.copy(alpha = 0.9f), Offset(x, y), Size(w, diameter), CornerRadius(diameter / 2f))
    drawLine(
        colors.surfacePage.copy(alpha = 0.2f),
        Offset(x + 10f * dp, y + diameter * 0.28f),
        Offset(x + w - 10f * dp, y + diameter * 0.28f),
        strokeWidth = 5f * dp,
    )
    drawLine(
        ink.copy(alpha = 0.35f),
        Offset(x + 8f * dp, y + diameter * 0.78f),
        Offset(x + w - 8f * dp, y + diameter * 0.78f),
        strokeWidth = 2f * dp,
    )
    val capW = 18f * dp
    val capH = diameter * 1.5f
    for (capX in listOf(left - overhang - capW * 0.35f, right + overhang - capW * 0.65f)) {
        drawRoundRect(ink.copy(alpha = 0.92f), Offset(capX, cy - capH / 2f), Size(capW, capH), CornerRadius(capW / 2f))
        drawLine(
            colors.surfacePage.copy(alpha = 0.2f),
            Offset(capX + capW * 0.3f, cy - capH * 0.32f),
            Offset(capX + capW * 0.3f, cy + capH * 0.32f),
            strokeWidth = 2f * dp,
        )
    }
}

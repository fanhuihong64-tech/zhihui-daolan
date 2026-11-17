package com.zhijing.terminal.lab.scroll

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalColors
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

/**
 * 纸上的地图本体（全部淡墨线性画，不用位图、不用彩色）：
 * 区块画成一处建筑（一笔屋脊 + 檐下墨洗 + 柱/窗短笔）或一圈院墙 + 院里的树；
 * 水面用同心圆 + 塘边芦苇（不是蓝色）；树是三五笔墨点攒成的树冠 + 一笔树干；
 * 通道就是路线本身——一道浅墨路床，毛笔再写上去。
 *
 * 夹具里的底图是 PMTiles 瓦片，没有可直接叠的位图；底图上还印着 GATE A / HALL B / VIEW C 字样，
 * 竖屏转 90° 后会横躺。所以按任务书给的后备方案：用夹具里真实的道路、水塘、点位坐标画淡墨图。
 */
internal fun DrawScope.drawMapInk(
    frame: ScrollMapFrame,
    scene: ScrollMapScene,
    colors: TerminalColors,
) {
    val dp = 1.dp.toPx()
    val ink = colors.textPrimary

    // 区块：不是占位灰框，每块是一处建筑或一座院落
    scene.ink.blocks.forEachIndexed { index, block ->
        val r = frame.rectFor(block)
        if (r.width < 16f * dp || r.height < 14f * dp) return@forEachIndexed
        if (index % 2 == 1) drawCourtyard(r, ink, dp) else drawBuilding(r, ink, dp, index)
    }

    // 水面：同心圆 + 极浅墨洗；塘边两三笔芦苇
    scene.ink.water?.let { water ->
        val center = frame.at(water.x, water.y)
        val radius = frame.radiusOfBasemapHeight(water.radius)
        drawCircle(ink.copy(alpha = 0.05f), radius, center)
        drawCircle(ink.copy(alpha = 0.26f), radius, center, style = Stroke(1.4f * dp))
        drawCircle(ink.copy(alpha = 0.13f), radius * 0.7f, center, style = Stroke(1.1f * dp))
        drawCircle(ink.copy(alpha = 0.10f), radius * 0.4f, center, style = Stroke(1f * dp))
        drawArc(
            ink.copy(alpha = 0.14f),
            startAngle = 12f,
            sweepAngle = 58f,
            useCenter = false,
            topLeft = Offset(center.x - radius * 0.55f, center.y - radius * 0.7f),
            size = Size(radius * 0.7f, radius * 0.45f),
            style = Stroke(1f * dp, cap = StrokeCap.Round),
        )
        // 三笔芦苇：实数色细线 + 一点穗头，不引入新颜色
        for (angle in listOf(-38f, 6f, 48f)) {
            val rad = (angle * Math.PI / 180.0).toFloat()
            val base = center + Offset(cos(rad) * radius * 0.9f, sin(rad) * radius * 0.9f)
            val tip = base + Offset(cos(rad) * 3f * dp, -15f * dp)
            drawLine(ink.copy(alpha = 0.18f), base, tip, 1.2f * dp, cap = StrokeCap.Round)
            drawCircle(ink.copy(alpha = 0.20f), 1.4f * dp, tip)
        }
    }

    // 树丛：三五笔墨点攒成树冠（20–36px），一笔树干；大小、浓淡各不相同
    scene.ink.trees.forEachIndexed { index, tree ->
        val c = frame.at(tree.x, tree.y)
        val crown = (10f + (index % 3) * 2.5f) * dp
        val tone = when (index % 3) {
            0 -> 0.85f
            1 -> 1f
            else -> 0.9f
        }
        drawInkTree(c, crown, ink, dp, tone)
    }

    // 通道：路床是一道浅墨带，毛笔再写上去
    if (scene.route.size >= 2) {
        val path = Path()
        BrushInk.smooth(scene.route.map { frame.at(it) }).forEachIndexed { i, p ->
            if (i == 0) path.moveTo(p.x, p.y) else path.lineTo(p.x, p.y)
        }
        val roadW = 34f * dp
        drawPath(
            path,
            ink.copy(alpha = 0.055f),
            style = Stroke(roadW, cap = StrokeCap.Round, join = StrokeJoin.Round),
        )
    }
}

/**
 * 一处建筑：一笔坡屋顶（两端微翘）、檐下淡墨洗、两到三笔柱/窗、一道门槛；
 * 右侧再压一截低一点的侧翼屋顶，避免像方盒子。墨洗有浓淡，边不是死正矩形。
 */
private fun DrawScope.drawBuilding(rect: Rect, ink: androidx.compose.ui.graphics.Color, dp: Float, variant: Int) {
    val w = rect.width
    val h = rect.height
    val ground = rect.bottom - h * 0.10f
    val roofBase = rect.top + h * (0.26f + 0.04f * (variant % 2))
    val rise = h * (0.07f + 0.02f * (variant % 2))

    // 屋脊：一笔带弧的横线，两端各一小笔翘檐
    // 坡屋顶：两坡 + 一段短屋脊（不是圆拱帐篷）
    val roof = Path().apply {
        moveTo(rect.left + w * 0.02f, roofBase + h * 0.05f)
        quadraticTo(rect.center.x - w * 0.20f, roofBase - rise * 1.05f, rect.center.x - w * 0.07f, roofBase - rise)
        lineTo(rect.center.x + w * 0.07f, roofBase - rise)
        quadraticTo(rect.center.x + w * 0.20f, roofBase - rise * 1.05f, rect.right - w * 0.02f, roofBase + h * 0.03f)
    }
    drawPath(roof, ink.copy(alpha = 0.26f), style = Stroke(1.5f * dp, cap = StrokeCap.Round))
    drawLine(
        ink.copy(alpha = 0.18f),
        Offset(rect.left + w * 0.02f, roofBase + h * 0.05f),
        Offset(rect.left - w * 0.005f, roofBase + h * 0.08f),
        1.2f * dp,
        cap = StrokeCap.Round,
    )
    drawLine(
        ink.copy(alpha = 0.18f),
        Offset(rect.right - w * 0.02f, roofBase + h * 0.03f),
        Offset(rect.right + w * 0.005f, roofBase + h * 0.06f),
        1.2f * dp,
        cap = StrokeCap.Round,
    )

    // 侧翼：低一点的一段屋顶 + 檐下墨洗，像一处厢房
    val wingL = rect.left + w * (0.56f + 0.05f * (variant % 2))
    val wingR = rect.right - w * 0.03f
    val wingBase = roofBase + h * 0.20f
    val wingRise = h * 0.045f
    val wing = Path().apply {
        moveTo(wingL, wingBase + h * 0.01f)
        quadraticTo(wingL + (wingR - wingL) * 0.22f, wingBase - wingRise, wingL + (wingR - wingL) * 0.38f, wingBase - wingRise)
        lineTo(wingL + (wingR - wingL) * 0.62f, wingBase - wingRise)
        quadraticTo(wingR - (wingR - wingL) * 0.18f, wingBase - wingRise, wingR, wingBase)
    }
    drawPath(wing, ink.copy(alpha = 0.20f), style = Stroke(1.2f * dp, cap = StrokeCap.Round))
    val wingBody = Path().apply {
        moveTo(wingL + w * 0.02f, wingBase + h * 0.04f)
        lineTo(wingR - w * 0.01f, wingBase + h * 0.03f)
        lineTo(wingR - w * 0.03f, ground)
        lineTo(wingL + w * 0.04f, ground)
        close()
    }
    drawPath(wingBody, ink.copy(alpha = 0.018f))
    drawPath(wingBody, ink.copy(alpha = 0.055f), style = Stroke(0.8f * dp))

    // 主体：檐下淡墨洗，边缘不用死正矩形
    val body = Path().apply {
        moveTo(rect.left + w * 0.06f, roofBase + h * 0.08f)
        lineTo(rect.right - w * 0.05f, roofBase + h * 0.06f)
        lineTo(rect.right - w * 0.07f, ground - h * 0.01f)
        lineTo(rect.left + w * 0.08f, ground)
        close()
    }
    drawPath(body, ink.copy(alpha = 0.024f))
    drawPath(body, ink.copy(alpha = 0.07f), style = Stroke(0.8f * dp))

    // 柱 / 窗：两三笔短竖，间距不完全等分
    val columns = 3
    for (i in 0 until columns) {
        val x = rect.left + w * (0.20f + 0.21f * i + 0.03f * (variant % 2))
        drawLine(
            ink.copy(alpha = 0.12f),
            Offset(x, roofBase + h * 0.12f),
            Offset(x, ground - h * 0.02f),
            1f * dp,
        )
    }
    // 门：中间稍深的一短竖
    drawLine(
        ink.copy(alpha = 0.20f),
        Offset(rect.center.x, ground - h * 0.17f),
        Offset(rect.center.x, ground),
        2f * dp,
        cap = StrokeCap.Round,
    )
    // 墙基
    drawLine(
        ink.copy(alpha = 0.12f),
        Offset(rect.left + w * 0.06f, ground),
        Offset(rect.right - w * 0.05f, ground),
        1f * dp,
    )
}

/** 一座院落：一圈淡墨院墙（留一个门洞）+ 院内一棵树，不是等分竖线的灰框 */
private fun DrawScope.drawCourtyard(rect: Rect, ink: androidx.compose.ui.graphics.Color, dp: Float) {
    val inset = min(rect.width, rect.height) * 0.12f
    val left = rect.left + inset
    val right = rect.right - inset
    val top = rect.top + inset
    val bottom = rect.bottom - inset
    if (right - left < 12f * dp || bottom - top < 12f * dp) return

    // 院内极浅墨洗
    drawRect(ink.copy(alpha = 0.012f), Offset(left, top), Size(right - left, bottom - top))
    // 院墙：四角不是死正方（各切一点），下方留门洞；线比区块略重
    val gap = (right - left) * 0.22f
    val cut = min(right - left, bottom - top) * 0.04f
    val wall = Path().apply {
        moveTo(left + gap / 2f, bottom)
        lineTo(left + cut, bottom)
        lineTo(left, bottom - cut)
        lineTo(left, top + cut)
        lineTo(left + cut, top)
        lineTo(right - cut, top)
        lineTo(right, top + cut)
        lineTo(right, bottom - cut)
        lineTo(right - cut, bottom)
        lineTo(right - gap / 2f, bottom)
    }
    drawPath(
        wall,
        ink.copy(alpha = 0.22f),
        style = Stroke(1.2f * dp, cap = StrokeCap.Round, join = StrokeJoin.Round),
    )
    // 门柱两小笔 + 院内一条碎石小径
    drawLine(ink.copy(alpha = 0.18f), Offset(rect.center.x - gap / 2f, bottom), Offset(rect.center.x - gap / 2f, bottom - 6f * dp), 1.2f * dp)
    drawLine(ink.copy(alpha = 0.18f), Offset(rect.center.x + gap / 2f, bottom), Offset(rect.center.x + gap / 2f, bottom - 6f * dp), 1.2f * dp)
    val pathTop = rect.center.y - inset * 0.1f + 13f * dp * 0.55f
    drawLine(ink.copy(alpha = 0.10f), Offset(rect.center.x, bottom), Offset(rect.center.x, pathTop), 1f * dp)
    // 院内一棵树
    drawInkTree(
        center = Offset(rect.center.x, rect.center.y - inset * 0.1f),
        crown = 13f * dp,
        ink = ink,
        dp = dp,
        tone = 0.95f,
    )
}

/** 树：三五笔墨点攒成树冠，浓淡不一；一笔树干 */
private fun DrawScope.drawInkTree(
    center: Offset,
    crown: Float,
    ink: androidx.compose.ui.graphics.Color,
    dp: Float,
    tone: Float = 1f,
) {
    val blobs = listOf(
        Triple(0f, 0f, 1f),
        Triple(-0.52f, 0.24f, 0.78f),
        Triple(0.50f, 0.20f, 0.82f),
        Triple(0.06f, -0.50f, 0.70f),
        Triple(-0.12f, 0.52f, 0.66f),
    )
    // 每个墨点都有自己的一圈淡边：几个圆瓣叠在一起，才像树冠，而不是一个圆球
    for ((dx, dy, scale) in blobs) {
        val p = center + Offset(dx * crown, dy * crown)
        val r = crown * 0.62f * scale
        drawCircle(ink.copy(alpha = 0.11f * tone), radius = r, center = p)
        drawCircle(ink.copy(alpha = 0.22f * tone), radius = r, center = p, style = Stroke(0.9f * dp))
    }
    // 两粒更深的，攒出浓淡
    drawCircle(ink.copy(alpha = 0.20f * tone), radius = crown * 0.42f, center = center + Offset(-crown * 0.15f, crown * 0.05f))
    drawCircle(ink.copy(alpha = 0.26f * tone), radius = crown * 0.42f, center = center + Offset(-crown * 0.15f, crown * 0.05f), style = Stroke(0.9f * dp))
    drawCircle(ink.copy(alpha = 0.15f * tone), radius = crown * 0.34f, center = center + Offset(crown * 0.28f, -crown * 0.18f))
    // 冠里再点三粒深墨，浓淡更明显
    for ((dx, dy) in listOf(-0.28f to -0.12f, 0.18f to -0.30f, 0.30f to 0.22f)) {
        drawCircle(
            ink.copy(alpha = 0.28f * tone),
            radius = crown * 0.10f,
            center = center + Offset(dx * crown, dy * crown),
        )
    }
    // 树干
    drawLine(
        ink.copy(alpha = 0.26f * tone),
        center + Offset(0f, crown * 0.55f),
        center + Offset(0f, crown * 1.1f),
        1.4f * dp,
        cap = StrokeCap.Round,
    )
}

/** 「您在这里」：只有一圈朱砂细环，笔头从环里起笔 */
internal fun DrawScope.drawHereMarker(center: Offset, colors: TerminalColors) {
    val dp = 1.dp.toPx()
    val cinnabar = colors.actionFill
    drawCircle(cinnabar.copy(alpha = 0.92f), radius = 20f * dp, center = center, style = Stroke(2f * dp))
}

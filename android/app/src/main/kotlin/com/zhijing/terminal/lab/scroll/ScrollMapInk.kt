package com.zhijing.terminal.lab.scroll

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalColors

/**
 * 纸上的地图本体（全部淡墨线性画，不用位图、不用彩色）：
 * 区块用极浅的墨洗 + 一道细边 + 两三笔短排线；水面用同心圆（不是蓝色）；树丛是三五粒墨点；
 * 通道就是路线本身——一道浅墨路床，中心用纸色刮干净，留下两条极淡的路缘，毛笔再写上去。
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
    val ink2 = colors.textSecondary

    // 区块：场地 / 建筑，浅墨洗 + 细边 + 两三笔排线
    scene.ink.blocks.forEach { block ->
        val r = frame.rectFor(block)
        if (r.width < 2f || r.height < 2f) return@forEach
        drawRect(ink.copy(alpha = 0.04f), r.topLeft, r.size)
        drawRect(ink.copy(alpha = 0.20f), r.topLeft, r.size, style = Stroke(1f * dp))
        val hatchCount = if (r.width > r.height) 3 else 2
        for (i in 0 until hatchCount) {
            val t = (i + 1f) / (hatchCount + 1f)
            if (r.width > r.height) {
                val x = r.left + r.width * t
                drawLine(ink.copy(alpha = 0.10f), Offset(x, r.top + 4f * dp), Offset(x, r.bottom - 4f * dp), 1f * dp)
            } else {
                val y = r.top + r.height * t
                drawLine(ink.copy(alpha = 0.10f), Offset(r.left + 4f * dp, y), Offset(r.right - 4f * dp, y), 1f * dp)
            }
        }
    }

    // 水面：同心圆 + 极浅墨洗；不用蓝色
    scene.ink.water?.let { water ->
        val center = frame.at(water.x, water.y)
        val radius = frame.radiusOfBasemapHeight(water.radius)
        drawCircle(ink.copy(alpha = 0.05f), radius, center)
        drawCircle(ink.copy(alpha = 0.26f), radius, center, style = Stroke(1.4f * dp))
        drawCircle(ink.copy(alpha = 0.13f), radius * 0.7f, center, style = Stroke(1.1f * dp))
        drawCircle(ink.copy(alpha = 0.10f), radius * 0.4f, center, style = Stroke(1f * dp))
        // 两点水纹，避免像靶心
        drawArc(
            ink.copy(alpha = 0.14f),
            startAngle = 12f,
            sweepAngle = 58f,
            useCenter = false,
            topLeft = Offset(center.x - radius * 0.55f, center.y - radius * 0.7f),
            size = Size(radius * 0.7f, radius * 0.45f),
            style = Stroke(1f * dp, cap = StrokeCap.Round),
        )
    }

    // 树丛：三五粒墨点，一簇一簇
    scene.ink.trees.forEach { tree ->
        val c = frame.at(tree.x, tree.y)
        val clusters = listOf(
            0f to 0f,
            -7f to 4f,
            7f to 3f,
            -2f to -6f,
        )
        clusters.forEachIndexed { i, (dx, dy) ->
            drawCircle(
                ink2.copy(alpha = (if (i == 0) 0.40f else 0.28f)),
                radius = (if (i == 0) 3.8f else 2.8f) * dp,
                center = Offset(c.x + dx * dp, c.y + dy * dp),
            )
        }
        drawLine(
            ink.copy(alpha = 0.20f),
            start = Offset(c.x, c.y + 5f * dp),
            end = Offset(c.x, c.y + 11f * dp),
            strokeWidth = 1.2f * dp,
        )
    }

    // 通道：路床是极浅墨带，中心刮回纸色，只留两条极淡的路缘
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

/** 「您在这里」：朱砂细环 + 实心点，落在路线起点（纸面物件，不循环闪烁） */
internal fun DrawScope.drawHereMarker(center: Offset, colors: TerminalColors) {
    val dp = 1.dp.toPx()
    val cinnabar = colors.actionFill
    // 只有一圈朱砂细环：笔头从环里起笔，不要再点一个圆点（会像眼睛）
    drawCircle(cinnabar.copy(alpha = 0.92f), radius = 20f * dp, center = center, style = Stroke(2f * dp))
}

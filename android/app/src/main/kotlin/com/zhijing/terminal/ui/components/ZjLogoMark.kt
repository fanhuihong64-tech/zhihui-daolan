package com.zhijing.terminal.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.terminal.R
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.ZjObject
import kotlin.math.min

/**
 * 「径」主标（按 ref/logo-c2.png 复刻，栅格 528 × 461；与后台 objects/logo-mark.tsx 同一组路径）：
 * 左「彳」两撇一竖用墨色，右半是连续的「圣」字形圆头粗笔（朱砂 → 赭金），右下角是「终点圆点 + 细环」。
 * 笔画一律圆头、等粗；颜色跟主题走（深色上墨色换成暖白），渐变只在这里与主按钮、重点卡出现。
 */
@Composable
fun ZjLogoMark(height: Dp, modifier: Modifier = Modifier, description: String? = null) {
    val c = LocalTerminalColors.current
    Box(
        modifier = modifier
            .height(height)
            .aspectRatio(LOGO_WIDTH / LOGO_HEIGHT)
            .then(if (description != null) Modifier.semantics { contentDescription = description } else Modifier),
    ) {
        Canvas(Modifier.fillMaxSize()) {
            val k = min(size.width / LOGO_WIDTH, size.height / LOGO_HEIGHT)
            val dx = (size.width - LOGO_WIDTH * k) / 2
            val dy = (size.height - LOGO_HEIGHT * k) / 2
            translate(dx, dy) {
                scale(k, pivot = Offset.Zero) {
                    for ((path, width) in inkPaths) {
                        drawPath(path, c.textPrimary, style = Stroke(width = width, cap = StrokeCap.Round, join = StrokeJoin.Round))
                    }
                    // 渐变按路径坐标系铺：与后台 logo-mark.tsx 同值，(200,20) 朱砂 → (520,420) 赭金；
                    // 不能用整块画布的 Offset.Zero→Infinite，那样缩放到画布后右半会几乎全落在赭金端。
                    val sweep = Brush.linearGradient(
                        colors = listOf(c.actionFill, c.actionGold),
                        start = Offset(200f, 20f),
                        end = Offset(520f, 420f),
                    )
                    for (path in roadPaths) {
                        drawPath(path, sweep, style = Stroke(width = 48f, cap = StrokeCap.Round, join = StrokeJoin.Round))
                    }
                    drawCircle(c.actionFill, radius = 12f, center = Offset(491f, 414f))
                    drawCircle(
                        color = c.actionFill,
                        radius = 27f,
                        center = Offset(491f, 414f),
                        style = Stroke(width = 6f),
                    )
                }
            }
        }
    }
}

/**
 * App 图标预览：按 logo-a2.png 的构成（晨光渐变底 + 白色路程 + 终点圆点）画正方形/圆形遮罩下的样子。
 * 前景取 adaptive icon 的 [R.drawable.ic_launcher_foreground] 1.5 倍居中（108 图层 → 72 可见区），
 * 与桌面上的实际遮罩一致。
 */
@Composable
fun ZjAppIcon(size: Dp, round: Boolean, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val shape = if (round) CircleShape else RoundedCornerShape(percent = 22)
    Box(
        modifier = modifier
            .size(size)
            .clip(shape)
            .background(ZjObject.sweep(c.actionFill, c.actionGold)),
        contentAlignment = Alignment.Center,
    ) {
        Image(
            painter = painterResource(R.drawable.ic_launcher_foreground),
            contentDescription = null,
            contentScale = ContentScale.FillBounds,
            modifier = Modifier.requiredSize(size * 1.5f),
        )
    }
}

private const val LOGO_WIDTH = 528f
private const val LOGO_HEIGHT = 461f

/** 「彳」两撇与两竖：墨色、圆头，线宽 52 / 50 / 46（与后台 logo-mark.tsx 同值）。 */
private val inkPaths: List<Pair<Path, Float>> = listOf(
    Path().apply {
        moveTo(132f, 30f)
        lineTo(26f, 146f)
    } to 52f,
    Path().apply {
        moveTo(14f, 288f)
        lineTo(152f, 110f)
    } to 52f,
    Path().apply {
        moveTo(116f, 170f)
        lineTo(116f, 432f)
    } to 50f,
    Path().apply {
        moveTo(340f, 245f)
        lineTo(340f, 402f)
    } to 46f,
)

/** 右半「圣」的连续圆头粗笔：晨光渐变、线宽 48（与后台 logo-mark.tsx 同值）。 */
private val roadPaths: List<Path> = listOf(
    Path().apply {
        moveTo(218f, 38f)
        lineTo(398f, 38f)
        cubicTo(436f, 38f, 446f, 80f, 418f, 108f)
        cubicTo(382f, 148f, 322f, 192f, 226f, 242f)
    },
    Path().apply {
        moveTo(348f, 182f)
        cubicTo(420f, 172f, 496f, 206f, 488f, 250f)
        cubicTo(480f, 292f, 432f, 308f, 396f, 300f)
    },
    Path().apply {
        moveTo(302f, 274f)
        cubicTo(280f, 322f, 222f, 342f, 206f, 372f)
        cubicTo(192f, 398f, 232f, 414f, 300f, 414f)
        lineTo(432f, 414f)
    },
)

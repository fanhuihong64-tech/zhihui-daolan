package com.zhijing.terminal.lab.ambient

import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.provider.Settings
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import kotlinx.coroutines.delay
import java.util.Random
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * 会呼吸的背景（样板）：一块随早晚与四季变化的纸面。
 *
 * - **天地**：天光纸面随晨昏明显变化，夜里压到暖黑；一枚淡日沿天空弧线走（晨低在左、午高、暮低在右），
 *   入夜换月（天还亮时细墨线，天黑后淡月）。不发光、没有放射光晕。
 * - **景带**：远山按四季换色，再加当季的点缀（柳丝 / 荷叶 / 落叶 / 雪顶）；都在提亮纸面之上，不进内容列。
 * - **文字区**：内容坐在一块「局部提亮的纸面」上，夜景也保住 4.5:1（见 [AmbientMoment.textZoneColor]）。
 * - **形状即用法**：它是纸面物件，不可点、不抢焦点、没有任何语义。
 * - **不跑逐帧动画**：颜色只在参数变化时重画（[AmbientClock] 每分钟给一次新参数）；唯一的微动是
 *   高档次里一片墨晕 52 秒一个来回的漂移（[AmbientMotion]），可关。
 * - **离屏预算**：背景与漂移各一张 1/4 尺寸位图（低档 1/8），纸纹一张短边 1/4 的小图平铺；不建全屏位图。
 *
 * @param drift 是否画那片会漂移的墨晕层。正式首页传 false：那一层是持续的动画循环，弱盒子不烧 GPU；
 *   样板 / 待机预览保持默认 true。
 */
@Composable
fun AmbientBackground(
    timeOfDay: Float,
    season: Float,
    quality: AmbientQuality = AmbientQuality.HIGH,
    reduceMotion: Boolean = false,
    drift: Boolean = true,
    modifier: Modifier = Modifier,
) {
    val moment = remember(timeOfDay, season) { AmbientMoment.at(timeOfDay, season) }
    BoxWithConstraints(modifier) {
        val density = LocalDensity.current
        val widthPx = with(density) { maxWidth.toPx() }.roundToInt().coerceAtLeast(1)
        val heightPx = with(density) { maxHeight.toPx() }.roundToInt().coerceAtLeast(1)
        val landscape = widthPx > heightPx

        val scenery = remember(widthPx, heightPx, moment, quality, landscape) {
            AmbientScenery.render(widthPx, heightPx, moment, quality, landscape)
        }
        val driftBitmap = remember(widthPx, heightPx, moment, quality, landscape, drift) {
            if (drift && quality == AmbientQuality.HIGH) AmbientScenery.renderDriftWash(widthPx, heightPx, moment, landscape) else null
        }
        val grain = remember(widthPx, heightPx, quality) {
            AmbientPaper.tile(
                edge = AmbientBudget.grainEdge(widthPx, heightPx),
                strength = if (quality == AmbientQuality.LOW) 0.6f else 1f,
            )
        }
        // 位图包装与纸纹刷子只建一次：绘制时不再逐帧新建对象
        val sceneryImage = remember(scenery) { scenery.asImageBitmap() }
        val driftImage = remember(driftBitmap) { driftBitmap?.asImageBitmap() }
        val grainBrush = remember(grain) {
            ShaderBrush(ImageShader(grain.asImageBitmap(), TileMode.Repeated, TileMode.Repeated))
        }

        Canvas(Modifier.fillMaxSize()) {
            val full = IntSize(size.width.roundToInt(), size.height.roundToInt())
            drawImage(image = sceneryImage, dstSize = full, filterQuality = FilterQuality.Low)
            // 纸纹：短边 1/4 的小图平铺，不放大，按设备像素一对一
            drawRect(brush = grainBrush)
        }

        // 唯一的微动：一片墨晕在 52 秒里来回漂移屏宽的 1.2%，只动一层。
        // 关掉动效时这一层照画，只是不移动——它是画面的一部分，不是动效本身。
        val drifting = driftImage
        if (drifting != null) {
            DriftWash(
                image = drifting,
                animated = AmbientMotion.driftEnabled(quality, reduceMotion),
            )
        }
    }
}

/** 漂移墨晕层：动画只改这一层的平移，底下的纸面与远山不重绘。 */
@Composable
private fun DriftWash(image: androidx.compose.ui.graphics.ImageBitmap, animated: Boolean) {
    val offset = if (animated) {
        val transition = rememberInfiniteTransition()
        val phase by transition.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                animation = tween(AmbientMotion.driftPeriodMs, easing = LinearEasing),
                repeatMode = RepeatMode.Reverse,
            ),
        )
        phase
    } else {
        0.5f
    }
    Canvas(Modifier.fillMaxSize()) {
        val dx = (offset * 2f - 1f) * AmbientMotion.driftFraction * size.width
        val dy = (offset * 2f - 1f) * AmbientMotion.driftFraction * size.height * 0.5f
        translate(dx, dy) {
            drawImage(
                image = image,
                srcOffset = IntOffset.Zero,
                srcSize = IntSize(image.width, image.height),
                dstOffset = IntOffset.Zero,
                dstSize = IntSize(size.width.roundToInt(), size.height.roundToInt()),
                filterQuality = FilterQuality.Low,
            )
        }
    }
}

/** 真实时间 → 背景参数；每分钟更新一次（不跑逐帧动画）。可传假时钟。 */
@Composable
fun rememberAmbientParams(clock: AmbientClock? = null): AmbientParams {
    val actual = clock ?: remember { AmbientClock() }
    var params by remember(actual) { mutableStateOf(actual.now) }
    LaunchedEffect(actual) {
        while (true) {
            delay(AmbientClock.updateIntervalMs)
            params = actual.now
        }
    }
    return params
}

/** 系统「减少动效」：动画时长倍数被设为 0 时视为开启（无障碍设置里关掉动画）。 */
@Composable
fun rememberReduceMotion(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
}

/**
 * 静态背景的离屏渲染（高档 1/4、低档 1/8 尺寸；放大时自带柔化，正好是水墨该有的软边）。
 * 画序：天光纸面 → 墨晕 → 日月 → 地平线一抹 → 远山 → 近山（冬有雪顶）→ 季节点缀 → 提亮纸面。
 */
internal object AmbientScenery {
    fun render(
        widthPx: Int,
        heightPx: Int,
        moment: AmbientMoment,
        quality: AmbientQuality,
        landscape: Boolean,
    ): Bitmap {
        val size = AmbientBudget.scenerySize(widthPx, heightPx, quality)
        val bitmap = Bitmap.createBitmap(size.width, size.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val w = size.width.toFloat()
        val h = size.height.toFloat()
        val unit = min(w, h)
        val sheetTop = AmbientLayout.sheetTop(landscape) * h

        canvas.drawColor(moment.paper.toArgb())
        if (quality != AmbientQuality.LOW) {
            washes(canvas, w, h, unit, moment)
        }
        sky(canvas, w, h, sheetTop, unit, moment)
        if (quality != AmbientQuality.LOW) {
            horizon(canvas, w, h, sheetTop, unit, moment)
            ridge(canvas, w, h, sheetTop, moment, far = true)
            ridge(canvas, w, h, sheetTop, moment, far = false)
            snowCaps(canvas, w, h, sheetTop, moment)
            accents(canvas, w, h, sheetTop, unit, moment)
        }
        sheet(canvas, w, h, sheetTop, unit, moment)
        return bitmap
    }

    /** 漂移的那片墨晕：只在高档建，和背景分开，动起来时只重绘这一层。 */
    fun renderDriftWash(widthPx: Int, heightPx: Int, moment: AmbientMoment, landscape: Boolean): Bitmap {
        val size = AmbientBudget.scenerySize(widthPx, heightPx, AmbientQuality.HIGH)
        val bitmap = Bitmap.createBitmap(size.width, size.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val w = size.width.toFloat()
        val h = size.height.toFloat()
        softOval(canvas, 0.58f * w, 0.40f * h, 0.46f * w, 0.26f * h, moment.wash, moment.washAlpha * 0.7f, 0.16f * min(w, h))
        return bitmap
    }

    private fun washes(canvas: Canvas, w: Float, h: Float, unit: Float, moment: AmbientMoment) {
        softOval(canvas, -0.06f * w, 0.26f * h, 0.62f * w, 0.30f * h, moment.wash, moment.washAlpha, 0.20f * unit)
        softOval(canvas, 0.96f * w, 0.12f * h, 0.54f * w, 0.26f * h, moment.wash, moment.washAlpha * 0.85f, 0.18f * unit)
        softOval(canvas, 0.46f * w, 0.58f * h, 0.78f * w, 0.22f * h, moment.wash, moment.washAlpha * 0.75f, 0.20f * unit)
    }

    /** 太阳 / 月亮：沿天空弧线走。晨低在左、午高、暮低在右。 */
    private fun sky(canvas: Canvas, w: Float, h: Float, sheetTop: Float, unit: Float, moment: AmbientMoment) {
        val horizon = sheetTop - 0.20f * h
        val top = 0.08f * h
        fun position(progress: Float): Offset {
            val x = 0.10f * w + 0.80f * w * progress
            val y = horizon - sin(Math.PI * progress.toDouble()).toFloat() * (horizon - top)
            return Offset(x, y)
        }
        if (moment.sunAlpha > 0f) {
            val center = position(moment.sunProgress)
            val radius = 0.050f * unit
            val paint = fill(moment.sun, moment.sunAlpha).apply {
                maskFilter = BlurMaskFilter((0.010f * unit).coerceAtLeast(1f), BlurMaskFilter.Blur.NORMAL)
            }
            canvas.drawCircle(center.x, center.y, radius, paint)
        }
        if (moment.moonInkAlpha > 0f || moment.moonPaleAlpha > 0f) {
            val center = position(moment.moonProgress)
            val radius = 0.038f * unit
            if (moment.moonInkAlpha > 0f) {
                canvas.drawCircle(center.x, center.y, radius, stroke(moment.moonInk, moment.moonInkAlpha, (0.010f * unit).coerceAtLeast(1f)))
            }
            if (moment.moonPaleAlpha > 0f) {
                canvas.drawCircle(center.x, center.y, radius, stroke(moment.moonPale, moment.moonPaleAlpha, (0.007f * unit).coerceAtLeast(1f)))
            }
        }
    }

    /** 朝霞 / 落日：纸面与山之间一条极淡的朱砂。 */
    private fun horizon(canvas: Canvas, w: Float, h: Float, sheetTop: Float, unit: Float, moment: AmbientMoment) {
        if (moment.horizonAlpha <= 0f) return
        softOval(
            canvas,
            0.5f * w,
            sheetTop - 0.10f * h,
            0.80f * w,
            0.09f * h,
            moment.horizon,
            moment.horizonAlpha,
            0.08f * unit,
        )
    }

    /** 远山（浅）与近山（季节色）。山脊只在提亮纸面之上，不进文字区。 */
    private fun ridge(canvas: Canvas, w: Float, h: Float, sheetTop: Float, moment: AmbientMoment, far: Boolean) {
        val path = ridgePath(w, h, sheetTop, far)
        val color = if (far) AmbientPalette.blend(moment.ridge, moment.paper, 0.42f) else moment.ridge
        val alpha = if (far) moment.ridgeAlpha * 0.55f else moment.ridgeAlpha
        val paint = fill(color, alpha).apply {
            if (far) maskFilter = BlurMaskFilter((w * 0.004f).coerceAtLeast(1f), BlurMaskFilter.Blur.NORMAL)
        }
        canvas.drawPath(path, paint)
    }

    /** 冬：山脊顶部留一道雪。把山体填成雪色，再把下移一点的山体填回山色。 */
    private fun snowCaps(canvas: Canvas, w: Float, h: Float, sheetTop: Float, moment: AmbientMoment) {
        val weight = moment.accentWeight(AmbientAccent.SNOW)
        if (weight <= 0.02f) return
        val path = ridgePath(w, h, sheetTop, far = false)
        canvas.save()
        canvas.clipPath(path)
        canvas.drawPath(path, fill(AmbientPalette.accentColor.getValue(AmbientAccent.SNOW), 0.62f * weight))
        canvas.translate(0f, 0.028f * h)
        canvas.drawPath(path, fill(moment.ridge, moment.ridgeAlpha))
        canvas.restore()
    }

    /** 每季一组点缀，最多 6 个元素；都在景带与边角，不进内容列。 */
    private fun accents(canvas: Canvas, w: Float, h: Float, sheetTop: Float, unit: Float, moment: AmbientMoment) {
        willow(canvas, w, h, unit, moment)
        lotus(canvas, w, h, sheetTop, unit, moment)
        fallingLeaves(canvas, w, h, unit, moment)
        snow(canvas, w, h, unit, moment)
    }

    /**
     * 春：一根从左上角斜伸进来的柳枝，垂下 6 条长短不一的细丝（越往下越细、同一阵风往右偏），
     * 丝上挂细长尖叶。整组只算 1 个元素，只在左上角，不进内容列。
     */
    private fun willow(canvas: Canvas, w: Float, h: Float, unit: Float, moment: AmbientMoment) {
        val weight = moment.accentWeight(AmbientAccent.WILLOW)
        if (weight <= 0.02f) return
        val color = AmbientPalette.accentColor.getValue(AmbientAccent.WILLOW)
        val hair = (0.0040f * unit).coerceAtLeast(0.7f)

        // 主枝：从画面外斜进来，末梢收在右上方向
        val branchStart = Offset(-0.03f * w, -0.02f * h)
        val branchC1 = Offset(0.05f * w, 0.015f * h)
        val branchC2 = Offset(0.13f * w, 0.035f * h)
        val branchEnd = Offset(0.21f * w, 0.078f * h)
        canvas.drawPath(cubicPath(branchStart, branchC1, branchC2, branchEnd), stroke(color, 0.32f * weight, hair * 1.8f))

        // 六条垂丝：长短不同，统一向右偏一点；细丝越往下越细
        val anchors = listOf(
            Triple(0.052f, 0.011f, 0.200f),
            Triple(0.090f, 0.019f, 0.255f),
            Triple(0.130f, 0.032f, 0.170f),
            Triple(0.172f, 0.053f, 0.225f),
            Triple(0.074f, 0.016f, 0.135f),
            Triple(0.116f, 0.027f, 0.105f),
        )
        for ((index, anchor) in anchors.withIndex()) {
            val (ax, ay, lengthFraction) = anchor
            val x0 = ax * w
            val y0 = ay * h
            val length = lengthFraction * h
            val lean = (0.026f + 0.006f * (index % 3)) * w
            val p0 = Offset(x0, y0)
            val p1 = Offset(x0 + lean * 0.12f, y0 + length * 0.30f)
            val p2 = Offset(x0 + lean * 0.95f, y0 + length * 0.72f)
            val p3 = Offset(x0 + lean, y0 + length)
            canvas.drawPath(cubicPath(p0, p1, p2, p3), stroke(color, 0.30f * weight, hair * 0.55f))
            // 上半段再描一遍，丝从根到梢渐细
            canvas.drawPath(cubicPath(p0, p1, p2, p3, 0f, 0.55f), stroke(color, 0.32f * weight, hair))

            // 细长尖叶：挂在丝的下半段，叶尖顺着丝的方向、略向两侧张开
            for (k in 1..2) {
                val t = 0.46f + 0.22f * k
                val base = cubicPoint(p0, p1, p2, p3, t)
                val ahead = cubicPoint(p0, p1, p2, p3, (t + 0.06f).coerceAtMost(1f))
                val tangent = Math.toDegrees(
                    kotlin.math.atan2((ahead.y - base.y).toDouble(), (ahead.x - base.x).toDouble()),
                ).toFloat()
                val side = if ((index + k) % 2 == 0) 1f else -1f
                val leafLength = (0.026f + 0.004f * ((index + k) % 3)) * unit
                canvas.save()
                canvas.rotate(tangent + side * 34f, base.x, base.y)
                canvas.drawPath(lensPath(base.x, base.y, leafLength, leafLength * 0.20f), fill(color, 0.34f * weight))
                canvas.restore()
            }
        }
    }

    /**
     * 夏：三片侧斜看的伞形荷叶（扁圆、边缘起伏、有叶脐与放射叶脉），叶柄弯着落到纸面线；
     * 旁边一支淡赭的荷花苞。整组 4 个元素，只在左边、纸面线以上。
     */
    private fun lotus(canvas: Canvas, w: Float, h: Float, sheetTop: Float, unit: Float, moment: AmbientMoment) {
        val weight = moment.accentWeight(AmbientAccent.LOTUS)
        if (weight <= 0.02f) return
        val leafColor = AmbientPalette.accentColor.getValue(AmbientAccent.LOTUS)
        val stemWidth = (0.0045f * unit).coerceAtLeast(0.7f)

        val pads = listOf(
            Triple(0.070f, -0.055f, 0.055f),
            Triple(0.180f, -0.022f, 0.042f),
            Triple(0.262f, -0.070f, 0.031f),
        )
        for ((index, pad) in pads.withIndex()) {
            val (cx, dy, rxFraction) = pad
            val x = cx * w
            val y = sheetTop + dy * h
            val rx = rxFraction * unit
            val ry = rx * 0.34f

            // 叶柄：从叶底弯到纸面线以下，被纸面盖住一截
            val stem = Path().apply {
                moveTo(x, y + ry * 0.2f)
                cubicTo(
                    x - rx * 0.35f, y + (sheetTop - y) * 0.45f,
                    x + rx * 0.25f, y + (sheetTop - y) * 0.80f,
                    x + rx * 0.10f, sheetTop + 0.02f * h,
                )
            }
            canvas.drawPath(stem, stroke(leafColor, 0.28f * weight, stemWidth))

            canvas.save()
            canvas.rotate(if (index % 2 == 0) -5f else 4f, x, y)
            // 伞面：上沿一道浅拱，下沿三个小波
            val padPath = Path().apply {
                moveTo(x - rx, y)
                cubicTo(x - rx * 0.55f, y - ry * 1.55f, x + rx * 0.55f, y - ry * 1.55f, x + rx, y)
                quadTo(x + rx * 0.62f, y + ry * 0.55f, x + rx * 0.33f, y + ry * 0.12f)
                quadTo(x + rx * 0.02f, y + ry * 0.58f, x - rx * 0.30f, y + ry * 0.14f)
                quadTo(x - rx * 0.62f, y + ry * 0.55f, x - rx, y)
                close()
            }
            canvas.drawPath(padPath, fill(leafColor, 0.30f * weight))
            // 叶脐
            canvas.drawOval(x - rx * 0.10f, y - ry * 0.18f, x + rx * 0.10f, y + ry * 0.18f, fill(leafColor, 0.42f * weight))
            // 放射叶脉
            val vein = stroke(leafColor, 0.26f * weight, (0.0030f * unit).coerceAtLeast(0.6f))
            for (angleDeg in -64..64 step 32) {
                val rad = Math.toRadians(angleDeg.toDouble())
                val ex = x + (rx * 0.92f * cos(rad).toFloat())
                val ey = y - (ry * 1.05f * sin(rad).toFloat())
                canvas.drawLine(x, y, ex, ey, vein)
            }
            canvas.restore()
        }

        // 荷花苞：淡赭色的小尖苞，一根细柄落到纸面线
        val budX = 0.155f * w
        val budTipY = sheetTop - 0.075f * h
        val r = 0.013f * unit
        // 花苞用现有的暖色相混出来（荷叶绿 + 一抹朱砂），不新增色值：淡赭 / 暖粉灰
        val budColor = AmbientPalette.blend(leafColor, AmbientPalette.horizonColor, 0.5f)
        canvas.drawPath(
            Path().apply {
                moveTo(budX, budTipY)
                cubicTo(budX - r * 0.85f, budTipY + r * 0.9f, budX - r * 0.55f, budTipY + r * 1.9f, budX, budTipY + r * 2.05f)
                cubicTo(budX + r * 0.55f, budTipY + r * 1.9f, budX + r * 0.85f, budTipY + r * 0.9f, budX, budTipY)
                close()
            },
            fill(budColor, 0.34f * weight),
        )
        canvas.drawLine(budX, budTipY + r * 2.0f, budX - r * 0.2f, sheetTop + 0.01f * h, stroke(leafColor, 0.26f * weight, stemWidth * 0.8f))
    }

    /** 秋：五片银杏扇形落叶，1080 宽屏上约 26–38px；角度、高低、大小都不同，像正在飘落。 */
    private fun fallingLeaves(canvas: Canvas, w: Float, h: Float, unit: Float, moment: AmbientMoment) {
        val weight = moment.accentWeight(AmbientAccent.LEAF)
        if (weight <= 0.02f) return
        val color = AmbientPalette.accentColor.getValue(AmbientAccent.LEAF)
        val spots = listOf(
            LeafSpot(0.86f, 0.17f, 0.022f, 16f, 1.00f),
            LeafSpot(0.73f, 0.27f, 0.019f, -28f, 0.85f),
            LeafSpot(0.93f, 0.35f, 0.020f, 44f, 0.90f),
            LeafSpot(0.64f, 0.13f, 0.016f, -9f, 0.70f),
            LeafSpot(0.81f, 0.41f, 0.015f, 68f, 0.60f),
        )
        for (spot in spots) {
            val x = spot.fx * w
            val y = spot.fy * h
            val r = spot.radius * unit
            canvas.save()
            canvas.rotate(spot.angleDeg, x, y)
            // 银杏扇：叶柄端在 (x,y)，向上张开，外缘中间一个小缺口
            val fan = Path().apply {
                moveTo(x, y)
                lineTo(x - r * 0.80f, y - r * 0.58f)
                quadTo(x - r * 0.62f, y - r * 0.98f, x - r * 0.10f, y - r * 1.04f)
                quadTo(x - r * 0.03f, y - r * 0.78f, x + r * 0.03f, y - r * 1.04f)
                quadTo(x + r * 0.62f, y - r * 0.98f, x + r * 0.80f, y - r * 0.58f)
                close()
            }
            canvas.drawPath(fan, fill(color, 0.60f * weight * spot.alpha))
            canvas.drawLine(x, y, x, y + r * 0.55f, stroke(color, 0.42f * weight * spot.alpha, (0.0035f * unit).coerceAtLeast(0.6f)))
            canvas.restore()
        }
    }

    private data class LeafSpot(
        val fx: Float,
        val fy: Float,
        val radius: Float,
        val angleDeg: Float,
        val alpha: Float,
    )

    /** 冬：山脊雪顶与稀疏雪点（返工二未改）。 */
    private fun snow(canvas: Canvas, w: Float, h: Float, unit: Float, moment: AmbientMoment) {
        val weight = moment.accentWeight(AmbientAccent.SNOW)
        if (weight <= 0.02f) return
        val paint = fill(AmbientPalette.accentColor.getValue(AmbientAccent.SNOW), 0.55f * weight)
        val dots = listOf(
            Triple(0.12f, 0.14f, 1f), Triple(0.22f, 0.30f, 0.8f), Triple(0.86f, 0.12f, 1f),
            Triple(0.78f, 0.26f, 0.9f), Triple(0.90f, 0.34f, 0.7f),
        )
        for ((fx, fy, scale) in dots) {
            canvas.drawCircle(fx * w, fy * h, 0.008f * unit * scale, paint)
        }
    }

    /** 三次贝塞尔路径；[from]/[to] 用来只取一段（柳丝的上半截加粗）。 */
    private fun cubicPath(p0: Offset, p1: Offset, p2: Offset, p3: Offset, from: Float = 0f, to: Float = 1f): Path {
        val path = Path()
        if (from <= 0f && to >= 1f) {
            path.moveTo(p0.x, p0.y)
            path.cubicTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y)
            return path
        }
        val steps = 10
        for (i in 0..steps) {
            val t = from + (to - from) * i / steps
            val point = cubicPoint(p0, p1, p2, p3, t)
            if (i == 0) path.moveTo(point.x, point.y) else path.lineTo(point.x, point.y)
        }
        return path
    }

    private fun cubicPoint(p0: Offset, p1: Offset, p2: Offset, p3: Offset, t: Float): Offset {
        val u = 1f - t
        val x = u * u * u * p0.x + 3f * u * u * t * p1.x + 3f * u * t * t * p2.x + t * t * t * p3.x
        val y = u * u * u * p0.y + 3f * u * u * t * p1.y + 3f * u * t * t * p2.y + t * t * t * p3.y
        return Offset(x, y)
    }

    /** 两头尖的细长叶：从 (x,y) 沿 +x 方向长出去。 */
    private fun lensPath(x: Float, y: Float, length: Float, halfWidth: Float): Path = Path().apply {
        moveTo(x, y)
        quadTo(x + length * 0.45f, y - halfWidth, x + length, y)
        quadTo(x + length * 0.45f, y + halfWidth, x, y)
        close()
    }

    /** 提亮纸面：内容坐在上面；上缘与右侧用模糊化开，像一张纸压在山前。 */
    private fun sheet(canvas: Canvas, w: Float, h: Float, sheetTop: Float, unit: Float, moment: AmbientMoment) {
        val paint = fill(moment.sheet, 1f).apply {
            maskFilter = BlurMaskFilter((0.032f * w).coerceAtLeast(1f), BlurMaskFilter.Blur.NORMAL)
        }
        val radius = 0.03f * w
        canvas.drawRoundRect(-0.06f * w, sheetTop, 1.06f * w, h + 0.06f * h, radius, radius, paint)
    }

    private fun ridgePath(w: Float, h: Float, sheetTop: Float, far: Boolean): Path {
        val base = if (far) sheetTop - 0.10f * h else sheetTop - 0.02f * h
        val amplitude = if (far) 0.07f * h else 0.05f * h
        val phase = if (far) 0.7f else 2.1f
        val steps = 20
        val points = (0..steps).map { i ->
            val t = i.toFloat() / steps
            val bump = 0.55f * sin(t * 6.2f + phase) +
                0.30f * sin(t * 13.7f + phase * 1.9f) +
                0.15f * sin(t * 27.1f + phase * 3.1f)
            Offset(w * t, base - amplitude * bump)
        }
        val path = Path()
        path.moveTo(0f, h)
        path.lineTo(points.first().x, points.first().y)
        for (i in 0 until points.lastIndex) {
            val current = points[i]
            val next = points[i + 1]
            path.quadTo(current.x, current.y, (current.x + next.x) / 2f, (current.y + next.y) / 2f)
        }
        path.lineTo(points.last().x, points.last().y)
        path.lineTo(w, h)
        path.close()
        return path
    }

    private fun softOval(
        canvas: Canvas,
        cx: Float,
        cy: Float,
        rx: Float,
        ry: Float,
        color: androidx.compose.ui.graphics.Color,
        alpha: Float,
        blur: Float,
    ) {
        if (alpha <= 0f || rx <= 0f || ry <= 0f) return
        val paint = fill(color, alpha).apply {
            maskFilter = BlurMaskFilter(blur.coerceAtLeast(1f), BlurMaskFilter.Blur.NORMAL)
        }
        canvas.drawOval(cx - rx, cy - ry, cx + rx, cy + ry, paint)
    }

    private fun fill(color: androidx.compose.ui.graphics.Color, alpha: Float): Paint = Paint().apply {
        isAntiAlias = true
        this.color = color.toArgb()
        this.alpha = (alpha.coerceIn(0f, 1f) * 255f).roundToInt()
        style = Paint.Style.FILL
    }

    private fun stroke(color: androidx.compose.ui.graphics.Color, alpha: Float, width: Float): Paint = Paint().apply {
        isAntiAlias = true
        this.color = color.toArgb()
        this.alpha = (alpha.coerceIn(0f, 1f) * 255f).roundToInt()
        style = Paint.Style.STROKE
        strokeWidth = width
        strokeCap = Paint.Cap.ROUND
    }
}

/** 纸纹：固定种子的浅墨点与短纤维，生成一张小图平铺；同一台设备每次画出来一样。 */
internal object AmbientPaper {
    const val seed = 20261116L
    private const val INK = 0x3A3229

    fun tile(edge: Int, strength: Float): Bitmap {
        val size = edge.coerceAtLeast(8)
        val pixels = IntArray(size * size)
        val random = Random(seed)
        val speckles = size * size / 14
        for (i in 0 until speckles) {
            val alpha = ((3 + random.nextInt(8)) * strength).roundToInt().coerceIn(1, 24)
            pixels[random.nextInt(pixels.size)] = (alpha shl 24) or INK
        }
        repeat(size / 6) {
            val y = random.nextInt(size)
            val x = random.nextInt(size)
            val length = 2 + random.nextInt(7)
            val alpha = ((5 + random.nextInt(6)) * strength).roundToInt().coerceIn(1, 24)
            for (k in 0 until length) pixels[y * size + (x + k) % size] = (alpha shl 24) or INK
        }
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        bitmap.setPixels(pixels, 0, size, 0, 0, size, size)
        return bitmap
    }
}

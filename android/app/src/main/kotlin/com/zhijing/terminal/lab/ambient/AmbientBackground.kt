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
 */
@Composable
fun AmbientBackground(
    timeOfDay: Float,
    season: Float,
    quality: AmbientQuality = AmbientQuality.HIGH,
    reduceMotion: Boolean = false,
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
        val drift = remember(widthPx, heightPx, moment, quality, landscape) {
            if (quality == AmbientQuality.HIGH) AmbientScenery.renderDriftWash(widthPx, heightPx, moment, landscape) else null
        }
        val grain = remember(widthPx, heightPx, quality) {
            AmbientPaper.tile(
                edge = AmbientBudget.grainEdge(widthPx, heightPx),
                strength = if (quality == AmbientQuality.LOW) 0.6f else 1f,
            )
        }
        // 位图包装与纸纹刷子只建一次：绘制时不再逐帧新建对象
        val sceneryImage = remember(scenery) { scenery.asImageBitmap() }
        val driftImage = remember(drift) { drift?.asImageBitmap() }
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
        val willow = moment.accentWeight(AmbientAccent.WILLOW)
        if (willow > 0.02f) {
            val color = AmbientPalette.accentColor.getValue(AmbientAccent.WILLOW)
            val strokePaint = stroke(color, 0.38f * willow, (0.010f * unit).coerceAtLeast(1f))
            val budPaint = fill(color, 0.34f * willow)
            for (i in 0..2) {
                val x0 = (0.02f + 0.055f * i) * w
                val path = Path().apply {
                    moveTo(x0, 0f)
                    cubicTo(x0 + 0.030f * w, 0.08f * h, x0 - 0.030f * w, 0.16f * h, x0 + 0.018f * w, 0.25f * h)
                    cubicTo(x0 + 0.040f * w, 0.30f * h, x0 + 0.010f * w, 0.33f * h, x0 + 0.004f * w, 0.35f * h)
                }
                canvas.drawPath(path, strokePaint)
                // 新芽：每笔一片小椭圆，挂在柳丝外侧（每季 ≤ 6 个元素：3 笔柳丝 + 3 片芽）
                val bx = x0 + 0.018f * w
                val by = 0.14f * h
                val r = 0.009f * unit
                canvas.drawOval(bx - r, by - r * 0.4f, bx + r, by + r * 0.4f, budPaint)
            }
        }
        val lotus = moment.accentWeight(AmbientAccent.LOTUS)
        if (lotus > 0.02f) {
            val color = AmbientPalette.accentColor.getValue(AmbientAccent.LOTUS)
            val leafPaint = fill(color, 0.34f * lotus)
            val stemPaint = stroke(color, 0.30f * lotus, (0.008f * unit).coerceAtLeast(1f))
            // 荷叶只放在纸面线上方的左边：叶面向上升，叶柄落进山影
            for ((cx, radiusFraction) in listOf(0.075f to 0.075f, 0.235f to 0.055f)) {
                val baseX = cx * w
                val baseY = sheetTop - 0.004f * h
                val r = radiusFraction * unit
                canvas.drawLine(baseX, baseY, baseX + 0.35f * r, baseY - 0.9f * r, stemPaint)
                val leaf = Path().apply {
                    moveTo(baseX, baseY - 0.85f * r)
                    cubicTo(baseX - 1.05f * r, baseY - 1.25f * r, baseX - 0.75f * r, baseY - 2.05f * r, baseX, baseY - 2.10f * r)
                    cubicTo(baseX + 0.75f * r, baseY - 2.05f * r, baseX + 1.05f * r, baseY - 1.25f * r, baseX, baseY - 0.85f * r)
                    close()
                }
                canvas.drawPath(leaf, leafPaint)
            }
        }
        val leaf = moment.accentWeight(AmbientAccent.LEAF)
        if (leaf > 0.02f) {
            val paint = fill(AmbientPalette.accentColor.getValue(AmbientAccent.LEAF), 0.36f * leaf)
            val spots = listOf(
                Triple(0.86f, 0.22f, 1f), Triple(0.74f, 0.30f, 0.8f), Triple(0.92f, 0.36f, 1.1f),
                Triple(0.66f, 0.20f, 0.9f),
            )
            for ((fx, fy, scale) in spots) {
                val r = 0.012f * unit * scale
                val x = fx * w
                val y = fy * h
                canvas.drawOval(x - r, y - r * 0.45f, x + r, y + r * 0.45f, paint)
            }
        }
        val snow = moment.accentWeight(AmbientAccent.SNOW)
        if (snow > 0.02f) {
            val paint = fill(AmbientPalette.accentColor.getValue(AmbientAccent.SNOW), 0.55f * snow)
            val dots = listOf(
                Triple(0.12f, 0.14f, 1f), Triple(0.22f, 0.30f, 0.8f), Triple(0.86f, 0.12f, 1f),
                Triple(0.78f, 0.26f, 0.9f), Triple(0.90f, 0.34f, 0.7f),
            )
            for ((fx, fy, scale) in dots) {
                canvas.drawCircle(fx * w, fy * h, 0.008f * unit * scale, paint)
            }
        }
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

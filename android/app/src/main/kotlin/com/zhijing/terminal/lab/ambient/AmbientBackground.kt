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
 * 会呼吸的背景（样板）：一块随早晚与四季缓缓变化的纸面——噪声纸纹、几片水墨晕染、远山剪影，
 * 必要时在地平线留一抹极淡的朱砂。不抢内容、不闪，低配也不卡。
 *
 * - **形状即用法**：它是纸面物件，不可点、不抢焦点、没有任何语义；能点的东西仍靠面阶与细线浮出来。
 * - **不跑逐帧动画**：颜色只在参数变化时重画（[AmbientClock] 每分钟给一次新参数）；
 *   唯一的微动是高档次里一片墨晕 52 秒一个来回的漂移（[AmbientMotion]），可关。
 * - **离屏预算**：背景与漂移各一张 1/4 尺寸位图（面积 1/16），纸纹一张短边 1/4 的小图平铺；
 *   1080×1920 合计约 1.27 MB，不建全屏位图（见 [AmbientBudget]）。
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

        val scenery = remember(widthPx, heightPx, moment, quality) {
            AmbientScenery.render(widthPx, heightPx, moment, quality)
        }
        val drift = remember(widthPx, heightPx, moment, quality) {
            if (quality == AmbientQuality.HIGH) AmbientScenery.renderDriftWash(widthPx, heightPx, moment) else null
        }
        val grain = remember(widthPx, heightPx, quality) {
            AmbientPaper.tile(
                edge = AmbientBudget.grainEdge(widthPx, heightPx),
                strength = if (quality == AmbientQuality.LOW) 0.6f else 1f,
            )
        }
        // 位图包装与纸纹刷子只建一次：绘制时不再逐帧新建对象
        val sceneryImage = remember(scenery) { scenery?.asImageBitmap() }
        val driftImage = remember(drift) { drift?.asImageBitmap() }
        val grainBrush = remember(grain) {
            ShaderBrush(ImageShader(grain.asImageBitmap(), TileMode.Repeated, TileMode.Repeated))
        }

        // 底：静态纸面（高档含远山与光，中档只到墨晕，低档只有单色）
        Canvas(Modifier.fillMaxSize()) {
            val full = IntSize(size.width.roundToInt(), size.height.roundToInt())
            if (sceneryImage != null) {
                drawImage(image = sceneryImage, dstSize = full, filterQuality = FilterQuality.Low)
            } else {
                drawRect(moment.paper)
            }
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

/** 静态背景的离屏渲染（1/4 尺寸，放大时自带柔化，正好是水墨该有的软边）。 */
internal object AmbientScenery {
    fun render(widthPx: Int, heightPx: Int, moment: AmbientMoment, quality: AmbientQuality): Bitmap? {
        if (quality == AmbientQuality.LOW) return null
        val size = AmbientBudget.scenerySize(widthPx, heightPx)
        val bitmap = Bitmap.createBitmap(size.width, size.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val w = size.width.toFloat()
        val h = size.height.toFloat()
        val unit = min(w, h)

        canvas.drawColor(moment.paper.toArgb())
        canvas.drawRect(0f, 0f, w, h, fill(moment.seasonal, moment.seasonalAlpha))

        // 墨晕：三片大椭圆，分在左、右、下，文字区最多压到一片
        softOval(canvas, -0.06f * w, 0.32f * h, 0.62f * w, 0.42f * h, moment.wash, moment.washAlpha, 0.20f * unit)
        softOval(canvas, 0.96f * w, 0.16f * h, 0.54f * w, 0.34f * h, moment.wash, moment.washAlpha * 0.85f, 0.18f * unit)
        softOval(canvas, 0.46f * w, 1.02f * h, 0.78f * w, 0.32f * h, moment.wash, moment.washAlpha * 0.75f, 0.22f * unit)

        // 朝霞 / 落日：地平线上一抹朱砂，极淡
        if (moment.horizonAlpha > 0f) {
            softOval(canvas, 0.5f * w, 0.86f * h, 0.78f * w, 0.14f * h, moment.horizon, moment.horizonAlpha, 0.10f * unit)
        }

        if (quality == AmbientQuality.HIGH) {
            // 淡淡的光：上方一片暖白光
            softOval(canvas, 0.34f * w, -0.08f * h, 0.70f * w, 0.40f * h, moment.glow, moment.glowAlpha, 0.26f * unit)
            ridge(canvas, w, h, moment, far = true)
            ridge(canvas, w, h, moment, far = false)
        }
        return bitmap
    }

    /** 漂移的那片墨晕：只在高档建，和背景分开，动起来时只重绘这一层。 */
    fun renderDriftWash(widthPx: Int, heightPx: Int, moment: AmbientMoment): Bitmap? {
        val size = AmbientBudget.scenerySize(widthPx, heightPx)
        val bitmap = Bitmap.createBitmap(size.width, size.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val w = size.width.toFloat()
        val h = size.height.toFloat()
        softOval(canvas, 0.58f * w, 0.44f * h, 0.46f * w, 0.30f * h, moment.wash, moment.washAlpha * 0.7f, 0.18f * min(w, h))
        return bitmap
    }

    /** 远山剪影：两条，远的浅、近的深；只画在文字安全区以下，山脊顶端不低于 78% 屏高。 */
    private fun ridge(canvas: Canvas, w: Float, h: Float, moment: AmbientMoment, far: Boolean) {
        val base = if (far) h * (AmbientBudget.ridgeTopFraction + 0.06f) else h * (AmbientBudget.ridgeTopFraction + 0.12f)
        val amplitude = if (far) h * 0.06f else h * 0.05f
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
        val alpha = if (far) moment.ridgeAlpha * (2f / 3f) else moment.ridgeAlpha
        val paint = fill(moment.ridge, alpha.coerceIn(0f, 1f)).apply {
            if (far) maskFilter = BlurMaskFilter((w * 0.004f).coerceAtLeast(1f), BlurMaskFilter.Blur.NORMAL)
        }
        canvas.drawPath(path, paint)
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
        val paint = Paint().apply {
            isAntiAlias = true
            this.color = color.toArgb()
            this.alpha = (alpha.coerceIn(0f, 1f) * 255f).roundToInt()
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

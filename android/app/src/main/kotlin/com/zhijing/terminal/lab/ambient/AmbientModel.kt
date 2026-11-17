package com.zhijing.terminal.lab.ambient

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.unit.IntSize
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * 「会呼吸的背景」样板：背景由两个连续量决定——一天里的位置（[timeOfDay] 0..24）与一年里的位置
 * （[season] 0..1，0 = 春分）。颜色全部取自设计规范 v2 的暖中性，不出现紫蓝。
 *
 * 三层分工（返工一）：
 * - **天地**：纸面随晨昏明显变化，夜里压到暖黑；一枚淡日沿天空弧线走，入夜换月。
 * - **景带**：远山按四季换色（低彩度，但四季两两 ΔE ≥ 8），再加当季的点缀；都只在屏幕下半的景带里。
 * - **文字区**：内容坐在一块「局部提亮的纸面」上（[AmbientMoment.sheet]），夜景也保住 4.5:1。
 *
 * 本包是样板，不接入任何正式页面：正式 App 的行为与 APK 内容不受影响。
 */
enum class AmbientQuality {
    /** 高档：纸纹 + 墨晕 + 远山 + 日月 + 季节点缀（墨晕可缓慢漂移） */
    HIGH,

    /** 中档：纸纹 + 一片静态墨晕 + 日月 + 提亮纸面 */
    MEDIUM,

    /** 低档：单色纸面 + 极淡纸纹 + 日月小圆 + 提亮纸面；不画远山与点缀 */
    LOW,
    ;

    companion object {
        /**
         * 按机器档位选默认质量：低内存机直接低档，4 GB 以下中档。
         * 入参来自 `ActivityManager`：`MemoryInfo.totalMem / 1 MB` 与 `isLowRamDevice`。
         */
        fun forDevice(totalRamMb: Int, lowRamDevice: Boolean): AmbientQuality = when {
            lowRamDevice || totalRamMb < 2048 -> LOW
            totalRamMb < 4096 -> MEDIUM
            else -> HIGH
        }
    }
}

/** 四季的点缀：每季一组，只在景带与边角出现，不进内容列。 */
enum class AmbientAccent { WILLOW, LOTUS, LEAF, SNOW }

data class AmbientAccentWeight(val accent: AmbientAccent, val weight: Float)

/**
 * 某一刻的完整画法参数（纯数据，无隐藏状态）。测试直接拿它算对比度与色差，渲染层也只用它。
 */
data class AmbientMoment(
    val timeOfDay: Float,
    val season: Float,
    /** 天空 / 场景纸面（夜里很暗） */
    val paper: Color,
    val wash: Color,
    val washAlpha: Float,
    /** 近山：季节色，[ridgeAlpha] 为不透明度 */
    val ridge: Color,
    val ridgeAlpha: Float,
    /** 文字区「局部提亮的纸面」 */
    val sheet: Color,
    /** 朝霞 / 落日：朱砂，只在地平线上一抹 */
    val horizon: Color,
    val horizonAlpha: Float,
    val sun: Color,
    val sunAlpha: Float,
    /** 0 = 左低，0.5 = 最高，1 = 右低；[sunAlpha] 为 0 时表示不画 */
    val sunProgress: Float,
    /** 天光还亮时用细墨线月，夜里换成淡月 */
    val moonInk: Color,
    val moonInkAlpha: Float,
    val moonPale: Color,
    val moonPaleAlpha: Float,
    val moonProgress: Float,
    val accents: List<AmbientAccentWeight>,
) {
    /** 文字落在这块提亮纸面上；对比度以它为准。 */
    fun textZoneColor(): Color = sheet

    /** 远山的代表色（季节色叠在当时的天空上），色差与连续性按它算。 */
    fun ridgeComposite(): Color = AmbientPalette.blend(paper, ridge, ridgeAlpha)

    fun accentWeight(accent: AmbientAccent): Float = accents.firstOrNull { it.accent == accent }?.weight ?: 0f

    companion object {
        fun at(timeOfDay: Float, season: Float): AmbientMoment = AmbientPalette.moment(timeOfDay, season)

        fun at(params: AmbientParams): AmbientMoment = at(params.timeOfDay, params.season)
    }
}

/** 背景参数：一天中的位置与一年中的位置（连续量）。 */
data class AmbientParams(val timeOfDay: Float, val season: Float)

/** 调色板：时间插值、季节插值、日月位置、合成与色差计算。全部是纯函数。 */
object AmbientPalette {
    /** 远山近层的不透明度：白天厚一点，夜里薄一点（月光下的山是浅影） */
    private const val ridgeAlphaDay = 0.66f
    private const val ridgeAlphaNight = 0.60f

    /** 文字区的提亮纸面：往暖白纸面靠 86%，夜里也是灯下的纸。 */
    private const val sheetLift = 0.86f
    private val sheetPaper = Color(0xFFFAF4E8)

    val horizonColor = Color(0xFFC0462C)
    val moonInkColor = Color(0xFF2E2820)
    val moonPaleColor = Color(0xFFEDE6D8)

    private data class Key(
        val hour: Float,
        val paper: Long,
        val wash: Long,
        val washAlpha: Float,
        val horizonAlpha: Float,
    )

    /**
     * 一天的天空关键帧（纸面 / 墨 / 地平线一抹）。夜里纸面压到暖黑——一眼是夜；
     * 晨昏各给四级台阶，保证相邻一小时之间没有跳变。
     */
    private val keys = arrayOf(
        Key(0f, 0xFF383028, 0xFF6A5A46, 0.060f, 0.00f),
        Key(2f, 0xFF3A332A, 0xFF6A5A46, 0.060f, 0.00f),
        Key(3f, 0xFF3B342B, 0xFF6A5A46, 0.060f, 0.00f),
        Key(4f, 0xFF4A3E33, 0xFF6E5F4A, 0.058f, 0.01f),
        Key(4.8f, 0xFF5E4F3E, 0xFF6F6049, 0.055f, 0.03f),
        Key(5.4f, 0xFF7E6A52, 0xFF6B5942, 0.050f, 0.05f),
        Key(6f, 0xFFA68C6C, 0xFF6A5640, 0.048f, 0.05f),
        Key(6.6f, 0xFFC8B08C, 0xFF6F5C46, 0.046f, 0.04f),
        Key(7.2f, 0xFFE4D2B2, 0xFF74614B, 0.044f, 0.03f),
        Key(8f, 0xFFF2E7D3, 0xFF7A6750, 0.042f, 0.02f),
        Key(9.5f, 0xFFFAF3E7, 0xFF6A6055, 0.038f, 0.00f),
        Key(12f, 0xFFFFFDF8, 0xFF5A5147, 0.034f, 0.00f),
        Key(15f, 0xFFFBF4E6, 0xFF6A5B49, 0.040f, 0.00f),
        Key(16.5f, 0xFFF6E9D2, 0xFF6E5B45, 0.046f, 0.01f),
        Key(17.5f, 0xFFEEDCC0, 0xFF6B5741, 0.050f, 0.03f),
        Key(18.2f, 0xFFD9BE97, 0xFF695540, 0.052f, 0.05f),
        Key(19f, 0xFFAE8D66, 0xFF68543E, 0.055f, 0.05f),
        Key(19.8f, 0xFF7E6549, 0xFF6C5B45, 0.056f, 0.03f),
        Key(20.6f, 0xFF574838, 0xFF6E5E48, 0.058f, 0.01f),
        Key(21.6f, 0xFF443A30, 0xFF6A5A46, 0.060f, 0.00f),
        Key(23f, 0xFF3C352D, 0xFF6A5A46, 0.060f, 0.00f),
    )

    /**
     * 四季远山（近层）。仍是低彩度暖中性：春淡青灰、夏荷绿灰、秋赭金、冬灰白。
     * 两两之间的合成色差 ≥ 8（CIE76 ΔE），远看也分得出季节。
     */
    private val ridgeSeason = arrayOf(
        0.00f to 0xFF7E8E7A,
        0.25f to 0xFF42593B,
        0.50f to 0xFF8E6B3A,
        0.75f to 0xFFA5A096,
    )

    /** 季节点缀的锚点与其颜色（笔意线条 / 剪影，都很淡）。 */
    val accentColor = mapOf(
        AmbientAccent.WILLOW to Color(0xFF7E8E6A),
        AmbientAccent.LOTUS to Color(0xFF5E7452),
        AmbientAccent.LEAF to Color(0xFFA9763C),
        AmbientAccent.SNOW to Color(0xFFF2EDE2),
    )

    /** 日 / 月的窗口（小时）。晨 6 点升、晚 18 点落；月相反。 */
    private const val sunRise = 6f
    private const val sunSet = 18f
    private const val moonRise = 18f
    private const val moonSet = 6f

    fun moment(timeOfDay: Float, season: Float): AmbientMoment {
        val hour = normalizeHour(timeOfDay)
        val paper = paperAt(hour)
        val sheet = lerp(paper, sheetPaper, sheetLift)
        val sun = sunState(hour)
        val moon = moonState(hour, paper)
        return AmbientMoment(
            timeOfDay = hour,
            season = normalizeSeason(season),
            paper = paper,
            wash = washAt(hour),
            washAlpha = washAlphaAt(hour),
            ridge = ridgeSeasonColor(season),
            ridgeAlpha = ridgeAlphaAt(hour),
            sheet = sheet,
            horizon = horizonColor,
            horizonAlpha = horizonAlphaAt(hour),
            sun = sun.color,
            sunAlpha = sun.alpha,
            sunProgress = sun.progress,
            moonInk = moonInkColor,
            moonInkAlpha = moon.inkAlpha,
            moonPale = moonPaleColor,
            moonPaleAlpha = moon.paleAlpha,
            moonProgress = moon.progress,
            accents = accentWeights(season),
        )
    }

    /** 一年位置 → 远山颜色：四季锚点之间线性插值，保证每天都有变化。 */
    fun ridgeSeasonColor(season: Float): Color {
        val s = normalizeSeason(season) * ridgeSeason.size
        val i = s.toInt().coerceIn(0, ridgeSeason.lastIndex)
        val t = s - i
        return lerp(color(ridgeSeason[i].second), color(ridgeSeason[(i + 1) % ridgeSeason.size].second), t)
    }

    /**
     * 四季点缀的权重：每季一个三角窗（宽 0.25），相邻两季在交界处各占一半，
     * 所以点缀是淡入淡出的，不会硬切。权重和恒为 1。
     */
    fun accentWeights(season: Float): List<AmbientAccentWeight> {
        val s = normalizeSeason(season)
        val order = listOf(AmbientAccent.WILLOW, AmbientAccent.LOTUS, AmbientAccent.LEAF, AmbientAccent.SNOW)
        return order.mapIndexed { index, accent ->
            val anchor = index / 4f
            var distance = abs(s - anchor)
            if (distance > 0.5f) distance = 1f - distance
            AmbientAccentWeight(accent, (1f - distance / 0.25f).coerceIn(0f, 1f))
        }.filter { it.weight > 0f }
    }

    private data class SunState(val color: Color, val alpha: Float, val progress: Float)
    private data class MoonState(val inkAlpha: Float, val paleAlpha: Float, val progress: Float)

    /** 白天的太阳：晨低在左、午高、暮低在右；晨昏偏朱砂，正午近纸白。 */
    private fun sunState(hour: Float): SunState {
        val rise = sunriseAlpha(hour)
        val progress = ((hour - sunRise) / (sunSet - sunRise)).coerceIn(0f, 1f)
        val dawn = Color(0xFFD9A183)
        val noon = Color(0xFFF6E6C4)
        val dusk = Color(0xFFC98A3E)
        val color = when {
            hour <= 7.5f -> lerp(dawn, noon, smooth((hour - sunRise) / 1.5f))
            hour >= 16.5f -> lerp(noon, dusk, smooth((hour - 16.5f) / 1.5f))
            else -> noon
        }
        return SunState(color, rise, progress)
    }

    private fun sunriseAlpha(hour: Float): Float = when {
        hour < 5.6f || hour > 18.4f -> 0f
        hour < 6.6f -> smooth((hour - 5.6f) / 1f) * 0.85f
        hour < 17.4f -> 0.85f
        else -> (1f - smooth((hour - 17.4f) / 1f)) * 0.85f
    }

    /** 夜里的月亮：天还亮时是一道细墨线，天色暗下来换成淡月。 */
    private fun moonState(hour: Float, paper: Color): MoonState {
        val progress = if (hour >= moonRise || hour < moonSet) {
            ((hour - moonRise + 24f) % 24f) / 12f
        } else {
            0.5f
        }
        val visible = when {
            hour < 4.6f -> 1f
            hour < 6.6f -> 1f - smooth((hour - 4.6f) / 2f)
            hour < 17.4f -> 0f
            hour < 19.4f -> smooth((hour - 17.4f) / 2f)
            else -> 1f
        }
        val skyLight = ((luminance(paper) - 0.12f) / 0.30f).coerceIn(0f, 1f)
        return MoonState(
            inkAlpha = visible * 0.18f * skyLight,
            paleAlpha = visible * 0.55f * (1f - skyLight),
            progress = progress,
        )
    }

    private fun paperAt(hour: Float): Color = keyed(hour) { it.paper }

    private fun washAt(hour: Float): Color = keyed(hour) { it.wash }

    private fun washAlphaAt(hour: Float): Float = keyedFloat(hour) { it.washAlpha }

    private fun horizonAlphaAt(hour: Float): Float = keyedFloat(hour) { it.horizonAlpha }

    private inline fun keyed(hour: Float, pick: (Key) -> Long): Color {
        val (from, to, t) = neighbors(hour)
        return lerp(color(pick(from)), color(pick(to)), t)
    }

    private inline fun keyedFloat(hour: Float, pick: (Key) -> Float): Float {
        val (from, to, t) = neighbors(hour)
        return pick(from) + (pick(to) - pick(from)) * t
    }

    private data class Neighbors(val from: Key, val to: Key, val t: Float)

    private fun neighbors(hour: Float): Neighbors {
        val index = keys.indexOfLast { it.hour <= hour }.coerceAtLeast(0)
        val from = keys[index]
        val to = keys[(index + 1) % keys.size]
        val span = if (to.hour <= from.hour) to.hour + 24f - from.hour else to.hour - from.hour
        val t = smooth(if (span <= 0f) 0f else ((hour - from.hour + 24f) % 24f) / span)
        return Neighbors(from, to, t)
    }

    /** 夜里山薄、白天山厚；黄昏有一段过渡。 */
    private fun ridgeAlphaAt(hour: Float): Float = when {
        hour in 6f..8f -> ridgeAlphaNight + (ridgeAlphaDay - ridgeAlphaNight) * smooth((hour - 6f) / 2f)
        hour in 8f..17f -> ridgeAlphaDay
        hour in 17f..20f -> ridgeAlphaDay + (ridgeAlphaNight - ridgeAlphaDay) * smooth((hour - 17f) / 3f)
        else -> ridgeAlphaNight
    }

    /** WCAG 相对亮度。 */
    fun luminance(c: Color): Float {
        fun channel(v: Float): Float = if (v <= 0.04045f) v / 12.92f else ((v + 0.055f) / 1.055f).pow(2.4f)
        return 0.2126f * channel(c.red) + 0.7152f * channel(c.green) + 0.0722f * channel(c.blue)
    }

    /** WCAG 对比度（1..21）。 */
    fun contrastRatio(a: Color, b: Color): Float {
        val la = luminance(a)
        val lb = luminance(b)
        return (max(la, lb) + 0.05f) / (min(la, lb) + 0.05f)
    }

    /** CIE76 色差（sRGB → XYZ D65 → Lab）。 */
    fun deltaE(a: Color, b: Color): Float {
        val la = lab(a)
        val lb = lab(b)
        val dl = la[0] - lb[0]
        val da = la[1] - lb[1]
        val db = la[2] - lb[2]
        return kotlin.math.sqrt(dl * dl + da * da + db * db)
    }

    /** 颜色的彩度 C*（Lab），用来守住「低彩度」。 */
    fun chroma(c: Color): Float {
        val lab = lab(c)
        return kotlin.math.sqrt(lab[1] * lab[1] + lab[2] * lab[2])
    }

    private fun lab(c: Color): FloatArray {
        fun lin(v: Float): Float = if (v <= 0.04045f) v / 12.92f else ((v + 0.055f) / 1.055f).pow(2.4f)
        val r = lin(c.red)
        val g = lin(c.green)
        val b = lin(c.blue)
        val x = (0.4124f * r + 0.3576f * g + 0.1805f * b) / 0.95047f
        val y = 0.2126f * r + 0.7152f * g + 0.0722f * b
        val z = (0.0193f * r + 0.1192f * g + 0.9505f * b) / 1.08883f
        fun f(t: Float): Float = if (t > 0.008856f) t.pow(1f / 3f) else 7.787f * t + 16f / 116f
        val fx = f(x)
        val fy = f(y)
        val fz = f(z)
        return floatArrayOf(116f * fy - 16f, 500f * (fx - fy), 200f * (fy - fz))
    }

    /** 把 [top] 以 [alpha] 叠在 [base] 上（sRGB 直混，与渲染一致）。 */
    fun blend(base: Color, top: Color, alpha: Float): Color {
        val a = alpha.coerceIn(0f, 1f)
        if (a <= 0f) return base
        if (a >= 1f) return top
        return Color(
            red = top.red * a + base.red * (1f - a),
            green = top.green * a + base.green * (1f - a),
            blue = top.blue * a + base.blue * (1f - a),
            alpha = 1f,
        )
    }

    private fun normalizeHour(hour: Float): Float {
        val x = if (hour.isFinite()) hour else 0f
        return ((x % 24f) + 24f) % 24f
    }

    private fun normalizeSeason(season: Float): Float {
        val x = if (season.isFinite()) season else 0f
        return ((x % 1f) + 1f) % 1f
    }

    private fun smooth(t: Float): Float {
        val x = t.coerceIn(0f, 1f)
        return x * x * (3f - 2f * x)
    }

    private fun color(argb: Long): Color = Color(argb.toInt())
}

/**
 * 真实时间 → 背景参数。注入 [clock] 与 [zone] 就能换成假时钟（测试、截图、样板预览）。
 * 参数变化极慢：一分钟只走 1/60 小时，所以按分钟读一次足够，不跑逐帧动画。
 */
class AmbientClock(
    private val clock: () -> Long = { System.currentTimeMillis() },
    private val zone: ZoneId = ZoneId.systemDefault(),
) {
    val now: AmbientParams get() = paramsAt(clock())

    fun nowMillis(): Long = clock()

    fun paramsAt(epochMillis: Long): AmbientParams {
        val zoned = ZonedDateTime.ofInstant(Instant.ofEpochMilli(epochMillis), zone)
        val millisOfDay = zoned.toLocalTime().toNanoOfDay() / 1_000_000L
        return AmbientParams(
            timeOfDay = millisOfDay / 3_600_000f,
            season = seasonOf(zoned.toLocalDate()),
        )
    }

    /** 一年里的位置：春分（3 月 20 日附近）为 0，冬至约 0.75。 */
    fun seasonOf(date: LocalDate): Float {
        val yearDays = date.lengthOfYear()
        val spring = LocalDate.of(date.year, 3, 20)
        val offset = ((date.dayOfYear - spring.dayOfYear) % yearDays + yearDays) % yearDays
        return offset / yearDays.toFloat()
    }

    companion object {
        /** 每分钟读一次参数：相邻两次之间只差 1/60 小时，肉眼看不出。 */
        const val updateIntervalMs = 60_000L
    }
}

/** 微动参数：唯一允许的动效是墨晕漂移，一个来回 40–60 秒，幅度 ≤ 屏宽的 1.2%。 */
object AmbientMotion {
    const val driftPeriodMs = 52_000
    const val driftFraction = 0.012f

    /** 只在高档且没开「减少动效」时漂移；中低档静止。 */
    fun driftEnabled(quality: AmbientQuality, reduceMotion: Boolean): Boolean =
        quality == AmbientQuality.HIGH && !reduceMotion
}

/**
 * 版式：景带（天 + 山）在上，文字区「提亮纸面」在下。
 * [sheetTop] 以下就是纸面，远山与点缀都不进这条线；文字只落在纸面上。
 */
object AmbientLayout {
    const val portraitSheetTop = 0.62f
    const val landscapeSheetTop = 0.56f

    fun sheetTop(landscape: Boolean): Float = if (landscape) landscapeSheetTop else portraitSheetTop
}

/**
 * 离屏位图预算：所有离屏位图每一边都不超过屏幕的 [offscreenDivisor] 分之一
 * （高档 1/4、低档 1/8），1080×1920 高档三张合计约 1.27 MB。
 */
object AmbientBudget {
    const val offscreenDivisor = 4
    const val lowDivisor = 8

    fun scenerySize(widthPx: Int, heightPx: Int, quality: AmbientQuality = AmbientQuality.HIGH): IntSize {
        val divisor = if (quality == AmbientQuality.LOW) lowDivisor else offscreenDivisor
        return IntSize(
            (widthPx / divisor).coerceAtLeast(1),
            (heightPx / divisor).coerceAtLeast(1),
        )
    }

    /** 纸纹小图：短边的 1/4，平铺，不放大。 */
    fun grainEdge(widthPx: Int, heightPx: Int): Int = (min(widthPx, heightPx) / offscreenDivisor).coerceIn(48, 512)

    fun bytesOf(size: IntSize): Long = size.width.toLong() * size.height * 4L

    fun totalBytes(widthPx: Int, heightPx: Int, quality: AmbientQuality): Long {
        val scenery = bytesOf(scenerySize(widthPx, heightPx, quality))
        val grain = grainEdge(widthPx, heightPx).toLong().let { it * it * 4L }
        return when (quality) {
            AmbientQuality.HIGH -> scenery * 2 + grain
            AmbientQuality.MEDIUM -> scenery + grain
            AmbientQuality.LOW -> scenery + grain
        }
    }

    /** 上限按「三张四分之一位图」给，随屏幕缩放，不随分辨率失控。 */
    fun limitBytes(widthPx: Int, heightPx: Int): Long = bytesOf(scenerySize(widthPx, heightPx)) * 3 + 1_048_576L
}

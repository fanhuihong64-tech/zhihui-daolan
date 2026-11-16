package com.zhijing.terminal.lab.ambient

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.unit.IntSize
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * 「会呼吸的背景」样板：背景只由两个连续量决定——一天里的位置（[timeOfDay] 0..24）与一年里的
 * 位置（[season] 0..1，0 = 春分）。颜色全部取自设计规范 v2 的暖中性（[com.zhijing.core.design.TerminalTokens]
 * 的纸面与墨色），朱砂只作极淡的朝霞 / 落日一抹；不出现紫蓝，也不出现彩色渐变。
 *
 * 本包是样板，不接入任何正式页面：正式 App 的行为与 APK 内容不受影响。
 */
enum class AmbientQuality {
    /** 高档：纸纹 + 墨晕 + 远山 + 一抹地平线（墨晕可缓慢漂移） */
    HIGH,

    /** 中档：纸纹 + 静态墨晕，不画远山、不漂移 */
    MEDIUM,

    /** 低档：单色纸面 + 极淡纸纹；不再画墨晕，省填充与位图 */
    LOW,
    ;

    companion object {
        /**
         * 按机器档位选默认质量：低内存机直接低档，4 GB 以下中档。
         * 入参来自 `ActivityManager`：`memoryClass` 不给总量，所以调用方传
         * `ActivityManager.MemoryInfo.totalMem / 1 MB` 与 `isLowRamDevice`。
         */
        fun forDevice(totalRamMb: Int, lowRamDevice: Boolean): AmbientQuality = when {
            lowRamDevice || totalRamMb < 2048 -> LOW
            totalRamMb < 4096 -> MEDIUM
            else -> HIGH
        }
    }
}

/**
 * 某一刻的完整画法参数（纯数据，无隐藏状态）。测试直接拿它算合成色与对比度，
 * 渲染层也只用它，两边不可能算出两套颜色。
 */
data class AmbientMoment(
    val timeOfDay: Float,
    val season: Float,
    val paper: Color,
    val seasonal: Color,
    val seasonalAlpha: Float,
    val wash: Color,
    val washAlpha: Float,
    val horizon: Color,
    val horizonAlpha: Float,
    val glow: Color,
    val glowAlpha: Float,
    val ridge: Color,
    val ridgeAlpha: Float,
) {
    /**
     * 文字所在区域最坏情况下的合成色：
     * 纸面 → 季节薄雾 → 墨晕（按两片可能叠到的最重算）→ 地平线一抹。
     * 光斑只会提亮，不参与「最暗」计算；远山只画在屏幕底部的景带里
     * （[AmbientBudget.textSafeFraction] 以下），文字不落在那条带上，所以也不算。
     */
    fun textZoneWorst(): Color {
        val worst = (washAlpha * AmbientPalette.WASH_OVERLAP).coerceAtMost(1f)
        return AmbientPalette.blend(
            AmbientPalette.blend(
                AmbientPalette.blend(paper, seasonal, seasonalAlpha),
                wash,
                worst,
            ),
            horizon,
            horizonAlpha,
        )
    }

    companion object {
        fun at(timeOfDay: Float, season: Float): AmbientMoment = AmbientPalette.moment(timeOfDay, season)

        fun at(params: AmbientParams): AmbientMoment = at(params.timeOfDay, params.season)
    }
}

/** 背景参数：一天中的位置与一年中的位置（连续量，不是四张图硬切）。 */
data class AmbientParams(val timeOfDay: Float, val season: Float)

/** 调色板：时间插值、季节插值、合成与对比度计算。全部是纯函数。 */
object AmbientPalette {
    /**
     * 文字区允许两片墨晕轻微重叠（渲染时仍分散摆放），合成按这个倍数留余量：
     * 对比度测试因此比实际最暗处更严。
     */
    const val WASH_OVERLAP = 1.15f

    /** 季节只改纸面色温；10% 的薄雾，远看是同一个暖纸面，不会变成彩色背景。 */
    const val seasonalAlpha = 0.10f

    /** 朝霞 / 落日：朱砂，只在地平线附近一抹。 */
    val horizonColor = Color(0xFFC0462C)

    /**
     * 一天的关键帧（纸面 / 墨晕 / 光 / 远山 / 地平线一抹）。相邻关键帧之间用平滑插值，
     * 22 点之后接回 0 点，一天是闭合的环。
     */
    private data class Key(
        val hour: Float,
        val paper: Long,
        val wash: Long,
        val washAlpha: Float,
        val glow: Long,
        val glowAlpha: Float,
        val ridge: Long,
        val ridgeAlpha: Float,
        val horizonAlpha: Float,
    )

    private val keys = arrayOf(
        // 夜里：纸面压到暖灰（不是黑底），仍保住墨字的对比度
        Key(0f, 0xFFEFE8DC, 0xFF2E2820, 0.046f, 0xFFB9A183, 0.03f, 0xFF3B3226, 0.10f, 0.00f),
        // 拂晓：地平线起一抹极淡朱砂
        Key(5f, 0xFFF2EBDD, 0xFF3A3128, 0.056f, 0xFFD8A88A, 0.06f, 0xFF4A3E2E, 0.09f, 0.05f),
        // 早晨
        Key(7f, 0xFFF9F3E8, 0xFF4A4034, 0.053f, 0xFFE7BC92, 0.07f, 0xFF55483A, 0.07f, 0.05f),
        // 正午：最亮、最平的纸面
        Key(12f, 0xFFFFFDF8, 0xFF5A5147, 0.043f, 0xFFFFFFFF, 0.05f, 0xFF6B5D4C, 0.05f, 0.00f),
        // 午后
        Key(16f, 0xFFFBF5EA, 0xFF6A5B49, 0.051f, 0xFFE7C49A, 0.06f, 0xFF6B5B48, 0.07f, 0.00f),
        // 傍晚：赭金变暖，朱砂第二抹
        Key(18f, 0xFFF7EEDE, 0xFF5A4636, 0.060f, 0xFFC98A3E, 0.09f, 0xFF4E3F31, 0.09f, 0.06f),
        // 入夜
        Key(20f, 0xFFF1EADC, 0xFF40372C, 0.054f, 0xFFC08A5E, 0.05f, 0xFF453A2D, 0.10f, 0.03f),
        // 深夜
        Key(22f, 0xFFEFE8DC, 0xFF2E2820, 0.046f, 0xFFB9A183, 0.03f, 0xFF3B3226, 0.10f, 0.00f),
    )

    /** 四季锚点：春分 0、夏至 0.25、秋分 0.5、冬至 0.75；都是低彩度的暖中性。 */
    private val seasonal = arrayOf(
        0.00f to 0xFFE9EEE6, // 春：淡青（灰绿，彩度极低）
        0.25f to 0xFFEDF0E4, // 夏：浅荷绿
        0.50f to 0xFFF2E6D3, // 秋：赭金
        0.75f to 0xFFF1F0EC, // 冬：灰白
    )

    fun moment(timeOfDay: Float, season: Float): AmbientMoment {
        val hour = normalizeHour(timeOfDay)
        val a = keys.indexOfLast { it.hour <= hour }.coerceAtLeast(0)
        val from = keys[a]
        val to = keys[(a + 1) % keys.size]
        val span = if (to.hour <= from.hour) to.hour + 24f - from.hour else to.hour - from.hour
        val t = smooth(if (span <= 0f) 0f else ((hour - from.hour + 24f) % 24f) / span)
        return AmbientMoment(
            timeOfDay = hour,
            season = normalizeSeason(season),
            paper = color(from.paper).let { lerp(it, color(to.paper), t) },
            seasonal = seasonalTint(season),
            seasonalAlpha = seasonalAlpha,
            wash = color(from.wash).let { lerp(it, color(to.wash), t) },
            washAlpha = from.washAlpha + (to.washAlpha - from.washAlpha) * t,
            horizon = horizonColor,
            horizonAlpha = from.horizonAlpha + (to.horizonAlpha - from.horizonAlpha) * t,
            glow = color(from.glow).let { lerp(it, color(to.glow), t) },
            glowAlpha = from.glowAlpha + (to.glowAlpha - from.glowAlpha) * t,
            ridge = color(from.ridge).let { lerp(it, color(to.ridge), t) },
            ridgeAlpha = from.ridgeAlpha + (to.ridgeAlpha - from.ridgeAlpha) * t,
        )
    }

    /** 一年位置 → 季节薄雾色；0 与 1 是同一个点，首尾闭合。 */
    fun seasonalTint(season: Float): Color {
        val s = normalizeSeason(season) * seasonal.size
        val i = s.toInt().coerceIn(0, seasonal.lastIndex)
        val t = smooth(s - i)
        val from = color(seasonal[i].second)
        val to = color(seasonal[(i + 1) % seasonal.size].second)
        return lerp(from, to, t)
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
 * 离屏位图预算：所有离屏位图每一边都不超过屏幕的 1/4（面积 ≤ 1/16），
 * 1080×1920 三张合计约 1.27 MB。低档不建位图（纸纹小图除外）。
 */
object AmbientBudget {
    const val offscreenDivisor = 4

    /**
     * 文字安全区：屏幕上方 76%。远山与地平线一抹都只画在这条线以下，
     * 落在景带上的内容一定是卡片（自带面），不靠背景读字。
     */
    const val textSafeFraction = 0.76f

    /** 远山最高处不低于屏幕的 78%（含山脊起伏的顶点），留 2% 余量。 */
    const val ridgeTopFraction = 0.78f

    fun scenerySize(widthPx: Int, heightPx: Int): IntSize = IntSize(
        (widthPx / offscreenDivisor).coerceAtLeast(1),
        (heightPx / offscreenDivisor).coerceAtLeast(1),
    )

    /** 纸纹小图：短边的 1/4，平铺，不放大。 */
    fun grainEdge(widthPx: Int, heightPx: Int): Int = (min(widthPx, heightPx) / offscreenDivisor).coerceIn(48, 512)

    fun bytesOf(size: IntSize): Long = size.width.toLong() * size.height * 4L

    /** 高档三张（背景 + 漂移墨晕 + 纸纹），中档两张，低档只有纸纹。 */
    fun totalBytes(widthPx: Int, heightPx: Int, quality: AmbientQuality): Long {
        val scenery = bytesOf(scenerySize(widthPx, heightPx))
        val grain = grainEdge(widthPx, heightPx).toLong().let { it * it * 4L }
        return when (quality) {
            AmbientQuality.HIGH -> scenery * 2 + grain
            AmbientQuality.MEDIUM -> scenery + grain
            AmbientQuality.LOW -> grain
        }
    }

    /** 上限按「三张四分之一位图」给，随屏幕缩放，不随分辨率失控。 */
    fun limitBytes(widthPx: Int, heightPx: Int): Long = bytesOf(scenerySize(widthPx, heightPx)) * 3 + 1_048_576L
}

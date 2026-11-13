package com.zhijing.core.design

import kotlin.math.min

/**
 * 布局形态，按宽高比划分（终端体验设计 §2.3），不按像素。
 * 边界值集中在 [TerminalBreakpoints]，界面只用这一层分类，不各自比较宽高比。
 */
enum class TerminalLayout {
    /** 宽/高 < 0.50：紧凑竖屏（超高竖屏、条形屏） */
    COMPACT_PORTRAIT,
    /** 0.50–0.80：普通竖屏（基准） */
    PORTRAIT,
    /** 0.80–1.25：方屏，用横屏布局、右栏收窄 */
    SQUARE,
    /** 1.25–1.60：紧凑横屏（4:3、5:4 一类） */
    COMPACT_LANDSCAPE,
    /** 1.60–2.10：普通横屏（16:9 基准） */
    LANDSCAPE,
    /** > 2.10：宽横屏（32:9 条形屏） */
    ULTRA_WIDE,
    ;

    val isPortraitFamily: Boolean get() = this == COMPACT_PORTRAIT || this == PORTRAIT
    val isLandscapeFamily: Boolean get() = this == COMPACT_LANDSCAPE || this == LANDSCAPE || this == ULTRA_WIDE
}

/** 布局断点（宽/高）。改边界只改这里，[TerminalScale.layoutFor] 与界面都跟着变。 */
object TerminalBreakpoints {
    const val COMPACT_PORTRAIT_MAX_ASPECT = 0.50f
    const val PORTRAIT_MAX_ASPECT = 0.80f
    const val SQUARE_MAX_ASPECT = 1.25f
    const val COMPACT_LANDSCAPE_MAX_ASPECT = 1.60f
    const val LANDSCAPE_MAX_ASPECT = 2.10f
}

/**
 * 终端自适应规则（终端体验设计 §2.1、§2.2）。
 *
 * - 设计单位按短边 1080 归一：density = 短边像素 / 1080，于是 1 设计单位 = 1 dp。
 * - 字号系数按屏幕物理尺寸（对角线英寸）取表并线性插值，钳制在 0.85–1.25；只作用于文字和图标。
 */
object TerminalScale {
    const val BASE_UNIT = 1080f
    const val MIN_FONT_COEFFICIENT = 0.85f
    const val MAX_FONT_COEFFICIENT = 1.25f

    /** 对角线英寸 → 字号系数（§2.2 表，16:9）。 */
    val FONT_COEFFICIENT_BY_DIAGONAL: List<Pair<Float, Float>> = listOf(
        32f to 1.15f,
        43f to 1.00f,
        55f to 1.00f,
        65f to 0.92f,
        75f to 0.88f,
        86f to 0.85f,
    )

    /** 让 1 设计单位 = 1 dp 的 density。 */
    fun density(widthPx: Int, heightPx: Int): Float {
        require(widthPx > 0 && heightPx > 0) { "屏幕尺寸必须为正：${widthPx}x$heightPx" }
        return min(widthPx, heightPx) / BASE_UNIT
    }

    /**
     * 字号系数。
     * @param diagonalInches 屏幕对角线英寸（后台设备位填写；未知时为 null，按基准 1.0）
     * @param override 后台手动覆盖值，同样受钳制
     */
    fun fontCoefficient(diagonalInches: Float?, override: Float? = null): Float {
        if (override != null) return override.coerceIn(MIN_FONT_COEFFICIENT, MAX_FONT_COEFFICIENT)
        if (diagonalInches == null || diagonalInches <= 0f) return 1f
        val table = FONT_COEFFICIENT_BY_DIAGONAL
        val raw = when {
            diagonalInches <= table.first().first -> extrapolate(table[0], table[1], diagonalInches)
            diagonalInches >= table.last().first -> table.last().second
            else -> {
                val upper = table.indexOfFirst { it.first >= diagonalInches }
                lerp(table[upper - 1], table[upper], diagonalInches)
            }
        }
        return raw.coerceIn(MIN_FONT_COEFFICIENT, MAX_FONT_COEFFICIENT)
    }

    /**
     * 字号系数再乘定制的字体档（标准 ×1、大 ×1.25、特大 ×1.5，终端体验设计 §12.2）：物理尺寸系数先钳制，
     * 字体档倍数在钳制之后乘，所以大字档在任何尺寸上都确实变大。
     */
    fun fontCoefficient(diagonalInches: Float?, override: Float?, tierMultiplier: Float): Float =
        fontCoefficient(diagonalInches, override) * tierMultiplier.coerceIn(1f, 1.5f)

    /**
     * 低位操作带（离地 400–1200 mm，终端体验设计 §2）在屏幕上的位置：返回 (上沿, 下沿) 占屏高的比例（0 = 屏幕顶、1 = 屏幕底）。
     * 需要设备位上填的对角线英寸与下沿离地高度；缺任何一个、或整块屏都在操作带以上时返回 null（界面不做调整）。
     */
    fun reachBand(widthPx: Int, heightPx: Int, diagonalInches: Double?, bottomHeightMm: Long?): Pair<Float, Float>? {
        if (diagonalInches == null || diagonalInches <= 0 || bottomHeightMm == null || bottomHeightMm < 0) return null
        if (widthPx <= 0 || heightPx <= 0) return null
        val heightMm = diagonalInches * 25.4 * heightPx / kotlin.math.hypot(widthPx.toDouble(), heightPx.toDouble())
        val bottom = bottomHeightMm.toDouble()
        if (bottom >= REACH_TOP_MM) return null
        val top = ((bottom + heightMm - REACH_TOP_MM) / heightMm).coerceIn(0.0, 1.0)
        val low = ((bottom + heightMm - REACH_BOTTOM_MM) / heightMm).coerceIn(0.0, 1.0)
        return top.toFloat() to low.toFloat()
    }

    const val REACH_BOTTOM_MM = 400.0
    const val REACH_TOP_MM = 1200.0

    fun layoutFor(widthPx: Int, heightPx: Int): TerminalLayout {
        require(widthPx > 0 && heightPx > 0) { "屏幕尺寸必须为正：${widthPx}x$heightPx" }
        return layoutForAspect(widthPx.toFloat() / heightPx)
    }

    /** 按宽高比取布局档；边界值见 [TerminalBreakpoints]（宽/高正好落在上限时归下一档）。 */
    fun layoutForAspect(aspect: Float): TerminalLayout = when {
        aspect < TerminalBreakpoints.COMPACT_PORTRAIT_MAX_ASPECT -> TerminalLayout.COMPACT_PORTRAIT
        aspect < TerminalBreakpoints.PORTRAIT_MAX_ASPECT -> TerminalLayout.PORTRAIT
        aspect <= TerminalBreakpoints.SQUARE_MAX_ASPECT -> TerminalLayout.SQUARE
        aspect <= TerminalBreakpoints.COMPACT_LANDSCAPE_MAX_ASPECT -> TerminalLayout.COMPACT_LANDSCAPE
        aspect <= TerminalBreakpoints.LANDSCAPE_MAX_ASPECT -> TerminalLayout.LANDSCAPE
        else -> TerminalLayout.ULTRA_WIDE
    }

    private fun lerp(a: Pair<Float, Float>, b: Pair<Float, Float>, x: Float): Float {
        val t = (x - a.first) / (b.first - a.first)
        return a.second + (b.second - a.second) * t
    }

    /** 小于 32 寸时沿 32→43 的斜率外推（屏越小字越放大），再由钳制兜住上限。 */
    private fun extrapolate(a: Pair<Float, Float>, b: Pair<Float, Float>, x: Float): Float = lerp(a, b, x)
}

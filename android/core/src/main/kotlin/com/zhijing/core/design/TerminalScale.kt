package com.zhijing.core.design

import kotlin.math.min

/** 布局形态，按宽高比划分（终端体验设计 §2.3），不按像素。 */
enum class TerminalLayout {
    /** 宽/高 < 0.50：超高竖屏 */
    TALL_PORTRAIT,
    /** 0.50–0.80：竖屏基准 */
    PORTRAIT,
    /** 0.80–1.25：方屏，用横屏布局、右栏收窄 */
    SQUARE,
    /** 1.25–2.10：横屏基准 */
    LANDSCAPE,
    /** > 2.10：超宽横屏 */
    ULTRA_WIDE,
    ;

    val isPortraitFamily: Boolean get() = this == TALL_PORTRAIT || this == PORTRAIT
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

    fun layoutFor(widthPx: Int, heightPx: Int): TerminalLayout {
        require(widthPx > 0 && heightPx > 0) { "屏幕尺寸必须为正：${widthPx}x$heightPx" }
        val aspect = widthPx.toFloat() / heightPx
        return when {
            aspect < 0.50f -> TerminalLayout.TALL_PORTRAIT
            aspect < 0.80f -> TerminalLayout.PORTRAIT
            aspect <= 1.25f -> TerminalLayout.SQUARE
            aspect <= 2.10f -> TerminalLayout.LANDSCAPE
            else -> TerminalLayout.ULTRA_WIDE
        }
    }

    private fun lerp(a: Pair<Float, Float>, b: Pair<Float, Float>, x: Float): Float {
        val t = (x - a.first) / (b.first - a.first)
        return a.second + (b.second - a.second) * t
    }

    /** 小于 32 寸时沿 32→43 的斜率外推（屏越小字越放大），再由钳制兜住上限。 */
    private fun extrapolate(a: Pair<Float, Float>, b: Pair<Float, Float>, x: Float): Float = lerp(a, b, x)
}

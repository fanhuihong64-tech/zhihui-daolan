package com.zhijing.core.design

import kotlin.math.min

/**
 * 屏幕尺寸基准与缩放（终端体验设计 §2.1）。
 *
 * 设计稿按短边 1080 单位绘制（横屏 1920×1080、竖屏 1080×1920），以 160 dpi 的 1080 dp 短边为基准屏。
 * 设备实际的短边 dp 由“短边像素 × 160 / densityDpi”算出，再除以基准短边得到 [uiScale]：
 * - 基准屏（1920×1080@160、3840×2160@320）短边都是 1080 dp，[uiScale] = 1，界面与旧版逐像素一致；
 * - 小屏按比例缩小，大屏按比例放大，两端由 [MIN_UI_SCALE] / [MAX_UI_SCALE] 兜住。
 *
 * 只做纯计算，不读 Android API，方便单测和在 :core 复用。
 */
object TerminalViewport {
    /** 设计基准短边（dp）：1080。 */
    const val BASE_SHORT_SIDE_DP = 1080f

    /** 设计基准密度：160 dpi（mdpi）。 */
    const val BASE_DENSITY_DPI = 160

    /** 缩放下限：再小的屏也不把界面缩到基准的 75% 以下。 */
    const val MIN_UI_SCALE = 0.75f

    /** 缩放上限：再大的屏也不把界面放大到基准的 160% 以上。 */
    const val MAX_UI_SCALE = 1.6f

    /** 系统字体缩放下限（防止把字号设得过小）。 */
    const val MIN_SYSTEM_FONT_SCALE = 0.9f

    /** 系统字体缩放上限（防止 2.0 倍字体撑破版面）。 */
    const val MAX_SYSTEM_FONT_SCALE = 1.3f

    /** 屏幕短边折算成 dp（160 dpi 为 1 dp = 1 px）。 */
    fun shortSideDp(widthPx: Int, heightPx: Int, densityDpi: Int): Float {
        require(widthPx > 0 && heightPx > 0) { "屏幕尺寸必须为正：${widthPx}x$heightPx" }
        require(densityDpi > 0) { "densityDpi 必须为正：$densityDpi" }
        return min(widthPx, heightPx).toFloat() * BASE_DENSITY_DPI / densityDpi
    }

    /** 短边 dp → 缩放系数，钳制在 [MIN_UI_SCALE, MAX_UI_SCALE]。 */
    fun uiScale(shortSideDp: Float): Float {
        require(shortSideDp > 0f) { "短边必须为正：$shortSideDp" }
        return (shortSideDp / BASE_SHORT_SIDE_DP).coerceIn(MIN_UI_SCALE, MAX_UI_SCALE)
    }

    /** 屏幕像素 + densityDpi → 缩放系数。 */
    fun uiScale(widthPx: Int, heightPx: Int, densityDpi: Int): Float =
        uiScale(shortSideDp(widthPx, heightPx, densityDpi))

    /**
     * 实际参与排版的缩放系数。
     *
     * 终端主题已按短边像素重设密度（1 设计单位 = 短边像素 / 1080），小屏本身就会等比缩小；
     * uiScale 若再小于 1，同一块屏会被缩两次（例如 1080p@320、720p@240 文字比旧版小 25%）。
     * 所以小于 1 一律按 1 处理：缩小只由密度归一负责，uiScale 只保留大于 1 的大屏放大。
     * 基准屏 1920×1080@160、3840×2160@320 的 uiScale 本来就是 1，外观不变。
     */
    fun effectiveUiScale(uiScale: Float): Float {
        require(uiScale > 0f) { "缩放必须为正：$uiScale" }
        return uiScale.coerceAtLeast(1f)
    }

    /** 系统字体缩放钳制在 [MIN_SYSTEM_FONT_SCALE, MAX_SYSTEM_FONT_SCALE]。 */
    fun clampSystemFontScale(fontScale: Float): Float =
        fontScale.coerceIn(MIN_SYSTEM_FONT_SCALE, MAX_SYSTEM_FONT_SCALE)
}

/**
 * 文字尺寸上下限（设计单位，等效 sp）。所有文字按“基准 sp × uiScale”缩放后再夹在这里：
 * - 下限 14：正文再小也不小于 14 sp 等效，远看仍可读；
 * - 上限 160：标题/设备码在超大屏上不无限放大，避免撑破版面。
 */
object TerminalTextBounds {
    const val MIN_SP = 14f
    const val MAX_SP = 160f

    /** 基准字号 → 缩放后的字号（已钳制）。 */
    fun scaledSp(baseSp: Float, uiScale: Float): Float {
        require(baseSp >= 0f) { "字号不能为负：$baseSp" }
        require(uiScale > 0f) { "缩放必须为正：$uiScale" }
        return (baseSp * uiScale).coerceIn(MIN_SP, MAX_SP)
    }
}

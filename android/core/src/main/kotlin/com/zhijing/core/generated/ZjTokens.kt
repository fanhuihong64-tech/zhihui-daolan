// 由 web/packages/tokens/tokens.source.json 生成（在 web/ 下运行 pnpm gen），勿手改。
@file:Suppress("unused", "MagicNumber")

package com.zhijing.core.generated

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** 语义颜色（浅/深两套字段完全一致）。组件只用这里的语义色，不直接写色值。 */
class ZjColorScheme(
    val surfaceSidebar: Color,
    val surfacePage: Color,
    val surfaceCard: Color,
    val surfaceRaised: Color,
    val surfaceHover: Color,
    val surfaceInverse: Color,
    val surfaceInverseHover: Color,
    val surfaceOverlay: Color,
    val textPrimary: Color,
    val textSecondary: Color,
    val textMuted: Color,
    val textInverse: Color,
    val lineHairline: Color,
    val lineStrong: Color,
    val accentPrimary: Color,
    val accentFill: Color,
    val accentFillHover: Color,
    val accentOnFill: Color,
    val accentSubtle: Color,
    val statusSuccess: Color,
    val statusSuccessSubtle: Color,
    val statusWarning: Color,
    val statusWarningSubtle: Color,
    val statusDanger: Color,
    val statusDangerSubtle: Color,
    val statusDangerFill: Color,
    val statusDangerFillHover: Color,
    val statusOnDangerFill: Color,
    val focusRing: Color,
)

/** 文字样式：字号、行高、字距（em）。 */
class ZjTextStyle(val fontSize: TextUnit, val lineHeight: TextUnit, val letterSpacingEm: Float)

/** 墨白 MONO 设计 token。 */
object ZjTokens {
    val Light = ZjColorScheme(
        surfaceSidebar = Color(0xFFF4F4F2),
        surfacePage = Color(0xFFFAFAF9),
        surfaceCard = Color(0xFFFFFFFF),
        surfaceRaised = Color(0xFFF0F0EE),
        surfaceHover = Color(0x0A171715),
        surfaceInverse = Color(0xFF171715),
        surfaceInverseHover = Color(0xFF242422),
        surfaceOverlay = Color(0x52171715),
        textPrimary = Color(0xFF171715),
        textSecondary = Color(0xFF52524F),
        textMuted = Color(0xFF6D6D68),
        textInverse = Color(0xFFFAFAF9),
        lineHairline = Color(0x14171715),
        lineStrong = Color(0x29171715),
        accentPrimary = Color(0xFFB4412A),
        accentFill = Color(0xFFB4412A),
        accentFillHover = Color(0xFF9E3822),
        accentOnFill = Color(0xFFFFFFFF),
        accentSubtle = Color(0x14B4412A),
        statusSuccess = Color(0xFF157D47),
        statusSuccessSubtle = Color(0x14157D47),
        statusWarning = Color(0xFF9D5E00),
        statusWarningSubtle = Color(0x149D5E00),
        statusDanger = Color(0xFFC62F48),
        statusDangerSubtle = Color(0x14C62F48),
        statusDangerFill = Color(0xFFC62F48),
        statusDangerFillHover = Color(0xFFAD2840),
        statusOnDangerFill = Color(0xFFFFFFFF),
        focusRing = Color(0xFF171715),
    )

    val Dark = ZjColorScheme(
        surfaceSidebar = Color(0xFF0F0F0E),
        surfacePage = Color(0xFF151514),
        surfaceCard = Color(0xFF1B1B1A),
        surfaceRaised = Color(0xFF242422),
        surfaceHover = Color(0x0AEDEDEC),
        surfaceInverse = Color(0xFFEDEDEC),
        surfaceInverseHover = Color(0xFFDCDCD9),
        surfaceOverlay = Color(0x8F000000),
        textPrimary = Color(0xFFEDEDEC),
        textSecondary = Color(0xFFA1A1A0),
        textMuted = Color(0xFF8B8B85),
        textInverse = Color(0xFF171715),
        lineHairline = Color(0x14EDEDEC),
        lineStrong = Color(0x29EDEDEC),
        accentPrimary = Color(0xFFDB6848),
        accentFill = Color(0xFFC0462C),
        accentFillHover = Color(0xFFB4412A),
        accentOnFill = Color(0xFFFFFFFF),
        accentSubtle = Color(0x14DB6848),
        statusSuccess = Color(0xFF4CC38A),
        statusSuccessSubtle = Color(0x144CC38A),
        statusWarning = Color(0xFFE0A23B),
        statusWarningSubtle = Color(0x14E0A23B),
        statusDanger = Color(0xFFE85A6D),
        statusDangerSubtle = Color(0x14E85A6D),
        statusDangerFill = Color(0xFFC62F48),
        statusDangerFillHover = Color(0xFFAD2840),
        statusOnDangerFill = Color(0xFFFFFFFF),
        focusRing = Color(0xFFEDEDEC),
    )

    /** 间距（8pt 栅格），s4 = 16.dp */
    object Space {
        val s0 = 0.dp
        val s1 = 4.dp
        val s2 = 8.dp
        val s3 = 12.dp
        val s4 = 16.dp
        val s6 = 24.dp
        val s8 = 32.dp
        val s12 = 48.dp
        val s16 = 64.dp
        val s24 = 96.dp
    }

    /** 圆角：标签 · 控件 · 卡片 · 面板 · 圆形 */
    object Radius {
        val tag = 6.dp
        val control = 8.dp
        val card = 12.dp
        val panel = 16.dp
        val round = 9999.dp
    }

    /** 字号阶梯（后台 + 终端大字 terminal*） */
    object Typography {
        val caption = ZjTextStyle(12.sp, 18.sp, 0.0f)
        val small = ZjTextStyle(13.sp, 20.sp, 0.0f)
        val body = ZjTextStyle(14.sp, 22.sp, 0.0f)
        val bodyLarge = ZjTextStyle(16.sp, 24.sp, 0.0f)
        val title = ZjTextStyle(20.sp, 28.sp, 0.0f)
        val headline = ZjTextStyle(24.sp, 32.sp, 0.0f)
        val display = ZjTextStyle(32.sp, 40.sp, 0.0f)
        val hero = ZjTextStyle(44.sp, 52.sp, -0.01f)
        val terminalBody = ZjTextStyle(24.sp, 32.sp, 0.0f)
        val terminalTitle = ZjTextStyle(32.sp, 40.sp, 0.0f)
        val terminalHeadline = ZjTextStyle(48.sp, 56.sp, 0.0f)
        val terminalDisplay = ZjTextStyle(72.sp, 80.sp, -0.01f)
        val terminalCode = ZjTextStyle(120.sp, 120.sp, -0.02f)
    }

    /** 字重：只有 400 与 500 */
    object FontWeight {
        const val regular = 400
        const val medium = 500
    }

    /** 断点下沿：手机 <768 · 平板 768–1279 · PC ≥1280 */
    object Breakpoint {
        val tablet = 768.dp
        val desktop = 1280.dp
    }

    /** 最小触控目标：后台 ≥44 · 终端 ≥64 */
    object TouchTarget {
        val admin = 44.dp
        val terminal = 64.dp
    }

    /** 控件高度 */
    object ControlHeight {
        val sm = 32.dp
        val md = 36.dp
        val lg = 44.dp
    }

    /** 层级（Modifier.zIndex） */
    object ZIndex {
        const val base = 0.0f
        const val raised = 10.0f
        const val sticky = 100.0f
        const val nav = 200.0f
        const val dropdown = 1000.0f
        const val overlay = 1100.0f
        const val modal = 1200.0f
        const val popover = 1300.0f
        const val toast = 1400.0f
        const val tooltip = 1500.0f
    }

    /** 动效：全局一条曲线；时长 ms，上限 350 */
    object Motion {
        const val durationPressMs = 120
        const val durationHoverMs = 160
        const val durationMenuMs = 200
        const val durationExitMs = 200
        const val durationEnterMs = 320
        const val durationLayoutMs = 320
        const val durationMaxMs = 350
        const val durationReducedMs = 160
        val easing = CubicBezierEasing(0.22f, 1.0f, 0.36f, 1.0f)
        val distanceEnterSm = 6.dp
        val distanceEnter = 8.dp
        val distanceEnterLg = 12.dp
        const val scalePress = 0.98f
        const val scalePressLg = 0.97f
        const val springStiffness = 380.0f
        /** 由 stiffness 380 / damping 34 / mass 1 换算 */
        const val springDampingRatio = 0.8721f
        const val staggerIntervalMs = 40
        const val staggerMaxItems = 6
    }
}

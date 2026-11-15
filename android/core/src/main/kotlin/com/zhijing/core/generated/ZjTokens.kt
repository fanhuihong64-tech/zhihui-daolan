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
    val accentSecondary: Color,
    val accentSecondaryHover: Color,
    val accentSecondarySubtle: Color,
    val statusSuccess: Color,
    val statusSuccessSubtle: Color,
    val statusWarning: Color,
    val statusWarningSubtle: Color,
    val statusDanger: Color,
    val statusDangerSubtle: Color,
    val statusInfo: Color,
    val statusInfoSubtle: Color,
    val statusDangerFill: Color,
    val statusDangerFillHover: Color,
    val statusOnDangerFill: Color,
    val mapPoi: Color,
    val mapPoiRing: Color,
    val mapSelected: Color,
    val mapYouAreHere: Color,
    val mapDevice: Color,
    val mapRoute: Color,
    val mapHighlight: Color,
    val dataviz1: Color,
    val dataviz2: Color,
    val dataviz3: Color,
    val dataviz4: Color,
    val dataviz5: Color,
    val dataviz6: Color,
    val dataviz7: Color,
    val dataviz8: Color,
    val tagCinnabarDot: Color,
    val tagCinnabarText: Color,
    val tagCinnabarBg: Color,
    val tagOchreDot: Color,
    val tagOchreText: Color,
    val tagOchreBg: Color,
    val tagGambogeDot: Color,
    val tagGambogeText: Color,
    val tagGambogeBg: Color,
    val tagMalachiteDot: Color,
    val tagMalachiteText: Color,
    val tagMalachiteBg: Color,
    val tagAzuriteDot: Color,
    val tagAzuriteText: Color,
    val tagAzuriteBg: Color,
    val tagSkyDot: Color,
    val tagSkyText: Color,
    val tagSkyBg: Color,
    val tagRougeDot: Color,
    val tagRougeText: Color,
    val tagRougeBg: Color,
    val tagInkDot: Color,
    val tagInkText: Color,
    val tagInkBg: Color,
    val brandSeal: Color,
    val brandOnSeal: Color,
    val brandNight: Color,
    val brandNightRaised: Color,
    val brandPaper: Color,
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
        surfaceOverlay = Color(0x7A171715),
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
        accentSecondary = Color(0xFF2B5F92),
        accentSecondaryHover = Color(0xFF24537F),
        accentSecondarySubtle = Color(0x142B5F92),
        statusSuccess = Color(0xFF2C7653),
        statusSuccessSubtle = Color(0x142C7653),
        statusWarning = Color(0xFF8A5E00),
        statusWarningSubtle = Color(0x148A5E00),
        statusDanger = Color(0xFFBA2A52),
        statusDangerSubtle = Color(0x14BA2A52),
        statusInfo = Color(0xFF2B5F92),
        statusInfoSubtle = Color(0x142B5F92),
        statusDangerFill = Color(0xFFBA2A52),
        statusDangerFillHover = Color(0xFF9E2246),
        statusOnDangerFill = Color(0xFFFFFFFF),
        mapPoi = Color(0xFF171715),
        mapPoiRing = Color(0xFFFFFFFF),
        mapSelected = Color(0xFF2B5F92),
        mapYouAreHere = Color(0xFFB4412A),
        mapDevice = Color(0xFF171715),
        mapRoute = Color(0xFF2B5F92),
        mapHighlight = Color(0x52E2A43A),
        dataviz1 = Color(0xFF326699),
        dataviz2 = Color(0xFFF2AF30),
        dataviz3 = Color(0xFFBD4C31),
        dataviz4 = Color(0xFF038C65),
        dataviz5 = Color(0xFF8BBFDE),
        dataviz6 = Color(0xFF5E3312),
        dataviz7 = Color(0xFFD06188),
        dataviz8 = Color(0xFF27303B),
        tagCinnabarDot = Color(0xFFB4412A),
        tagCinnabarText = Color(0xFF9E3822),
        tagCinnabarBg = Color(0x1AB4412A),
        tagOchreDot = Color(0xFF9C6440),
        tagOchreText = Color(0xFF7E4F30),
        tagOchreBg = Color(0x1A9C6440),
        tagGambogeDot = Color(0xFFE2A43A),
        tagGambogeText = Color(0xFF7A5300),
        tagGambogeBg = Color(0x1AE2A43A),
        tagMalachiteDot = Color(0xFF2C7653),
        tagMalachiteText = Color(0xFF23664A),
        tagMalachiteBg = Color(0x1A2C7653),
        tagAzuriteDot = Color(0xFF2B5F92),
        tagAzuriteText = Color(0xFF24537F),
        tagAzuriteBg = Color(0x1A2B5F92),
        tagSkyDot = Color(0xFF4E93C2),
        tagSkyText = Color(0xFF2B6A93),
        tagSkyBg = Color(0x1A4E93C2),
        tagRougeDot = Color(0xFFBE2D4E),
        tagRougeText = Color(0xFFA3274A),
        tagRougeBg = Color(0x1ABE2D4E),
        tagInkDot = Color(0xFF52524F),
        tagInkText = Color(0xFF3F3F3C),
        tagInkBg = Color(0x1A52524F),
        brandSeal = Color(0xFFB4412A),
        brandOnSeal = Color(0xFFFFFFFF),
        brandNight = Color(0xFF141B24),
        brandNightRaised = Color(0xFF1A2330),
        brandPaper = Color(0xFFF6F3EC),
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
        accentSecondary = Color(0xFF82AADB),
        accentSecondaryHover = Color(0xFF8DB3E0),
        accentSecondarySubtle = Color(0x1482AADB),
        statusSuccess = Color(0xFF5DBE8E),
        statusSuccessSubtle = Color(0x145DBE8E),
        statusWarning = Color(0xFFE6B24F),
        statusWarningSubtle = Color(0x14E6B24F),
        statusDanger = Color(0xFFEE6E8A),
        statusDangerSubtle = Color(0x14EE6E8A),
        statusInfo = Color(0xFF82AADB),
        statusInfoSubtle = Color(0x1482AADB),
        statusDangerFill = Color(0xFFBA2A52),
        statusDangerFillHover = Color(0xFF9E2246),
        statusOnDangerFill = Color(0xFFFFFFFF),
        mapPoi = Color(0xFFEDEDEC),
        mapPoiRing = Color(0xFF1B1B1A),
        mapSelected = Color(0xFF82AADB),
        mapYouAreHere = Color(0xFFDB6848),
        mapDevice = Color(0xFFEDEDEC),
        mapRoute = Color(0xFF82AADB),
        mapHighlight = Color(0x52E6B24F),
        dataviz1 = Color(0xFF6FA1D4),
        dataviz2 = Color(0xFFFBB633),
        dataviz3 = Color(0xFFE96849),
        dataviz4 = Color(0xFF6AD4A9),
        dataviz5 = Color(0xFFA7D1EA),
        dataviz6 = Color(0xFF955C32),
        dataviz7 = Color(0xFFE383A2),
        dataviz8 = Color(0xFFD6E8FF),
        tagCinnabarDot = Color(0xFFB4412A),
        tagCinnabarText = Color(0xFFE58A6E),
        tagCinnabarBg = Color(0x29B4412A),
        tagOchreDot = Color(0xFF9C6440),
        tagOchreText = Color(0xFFD3A27D),
        tagOchreBg = Color(0x299C6440),
        tagGambogeDot = Color(0xFFE2A43A),
        tagGambogeText = Color(0xFFE9BC64),
        tagGambogeBg = Color(0x29E2A43A),
        tagMalachiteDot = Color(0xFF2C7653),
        tagMalachiteText = Color(0xFF6CC89A),
        tagMalachiteBg = Color(0x292C7653),
        tagAzuriteDot = Color(0xFF2B5F92),
        tagAzuriteText = Color(0xFF8DB3E0),
        tagAzuriteBg = Color(0x292B5F92),
        tagSkyDot = Color(0xFF4E93C2),
        tagSkyText = Color(0xFF9CCBEA),
        tagSkyBg = Color(0x294E93C2),
        tagRougeDot = Color(0xFFBE2D4E),
        tagRougeText = Color(0xFFEE8197),
        tagRougeBg = Color(0x29BE2D4E),
        tagInkDot = Color(0xFF52524F),
        tagInkText = Color(0xFFBDBDBA),
        tagInkBg = Color(0x2952524F),
        brandSeal = Color(0xFFB4412A),
        brandOnSeal = Color(0xFFFFFFFF),
        brandNight = Color(0xFF141B24),
        brandNightRaised = Color(0xFF1A2330),
        brandPaper = Color(0xFFF6F3EC),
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
        val control = 10.dp
        val card = 14.dp
        val panel = 18.dp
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
        const val overlayStacked = 1250.0f
        const val modalStacked = 1260.0f
        const val popover = 1300.0f
        const val toast = 1400.0f
        const val tooltip = 1500.0f
    }

    /** 动效：全局一条曲线；时长 ms，上限 350 */
    object Motion {
        const val durationFastMs = 120
        const val durationBaseMs = 200
        const val durationSlowMs = 320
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

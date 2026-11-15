package com.zhijing.terminal.ui.theme

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.zhijing.core.design.TerminalColors
import com.zhijing.core.design.TerminalLayout
import com.zhijing.core.design.TerminalScale
import com.zhijing.core.design.TerminalTextBounds
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.design.TerminalViewport
import com.zhijing.terminal.R
import kotlin.math.roundToInt

/** 当前屏幕的自适应结果。 */
@Immutable
data class TerminalMetrics(
    val widthPx: Int,
    val heightPx: Int,
    val layout: TerminalLayout,
    /** 字号系数（按后台填的物理尺寸；只作用于文字与图标） */
    val fontCoefficient: Float,
    /** 尺寸基准缩放：短边 dp / 1080 钳制 0.75–1.6 后再取 ≥1；基准屏为 1，小屏不再二次缩小 */
    val uiScale: Float = 1f,
    /** 已钳制的系统字体缩放（0.9–1.3），再乘到 fontCoefficient 上 */
    val systemFontScale: Float = 1f,
) {
    /** 图标尺寸随字号系数和尺寸基准缩放 */
    fun icon(size: Dp): Dp = size * fontCoefficient * uiScale

    /** 设计单位（dp）按尺寸基准缩放 */
    fun scaled(size: Dp): Dp = size * uiScale

    /** 页面安全边距：公共壳统一从这里取，不再写死 TerminalTokens.Safe.edge */
    val edge: Dp get() = scaled(TerminalTokens.Safe.edge)
}

/** 文字按“基准 sp × uiScale”缩放，并夹在 [TerminalTextBounds] 的上下限里（行高同比例）。 */
fun TextStyle.scaledForUi(uiScale: Float): TextStyle {
    if (!fontSize.isSp) return this
    val scaled = TerminalTextBounds.scaledSp(fontSize.value, uiScale)
    if (scaled == fontSize.value) return this
    val ratio = if (fontSize.value > 0f) scaled / fontSize.value else 1f
    return copy(
        fontSize = scaled.sp,
        lineHeight = if (lineHeight.isSp) (lineHeight.value * ratio).sp else lineHeight,
    )
}

val LocalTerminalColors = staticCompositionLocalOf { TerminalTokens.Light }
val LocalTerminalMetrics = staticCompositionLocalOf {
    TerminalMetrics(1080, 1920, TerminalLayout.PORTRAIT, 1f)
}

/** 中文思源黑体（项目常用字子集）；西文由同一字体覆盖，保证中西文基线一致。 */
val ZjSans = FontFamily(
    Font(R.font.zj_noto_sans_sc_400, FontWeight.Normal),
    Font(R.font.zj_noto_sans_sc_500, FontWeight.Medium),
)

/** 数字、时间、设备码、IP：Geist Mono（等宽） */
val ZjMono = FontFamily(
    Font(R.font.zj_geist_mono_400, FontWeight.Normal),
    Font(R.font.zj_geist_mono_500, FontWeight.Medium),
)

/** 终端字号阶梯（终端体验设计 §10.3）。只用 400 / 500。 */
object TerminalType {
    private fun style(size: Float, lineHeight: Float, weight: FontWeight, family: FontFamily = ZjSans, tracking: Float = 0f) =
        TextStyle(
            fontFamily = family,
            fontWeight = weight,
            fontSize = size.sp,
            lineHeight = lineHeight.sp,
            letterSpacing = tracking.em,
        )

    val caption = style(TerminalTokens.FontSize.caption, 32f, FontWeight.Normal)
    val label = style(TerminalTokens.FontSize.label, 36f, FontWeight.Normal)
    val body = style(TerminalTokens.FontSize.body, 45f, FontWeight.Normal)
    val item = style(TerminalTokens.FontSize.item, 42f, FontWeight.Medium)
    val title = style(TerminalTokens.FontSize.title, 64f, FontWeight.Medium)
    val display = style(TerminalTokens.FontSize.display, 80f, FontWeight.Medium, tracking = -0.01f)
    val code = style(TerminalTokens.FontSize.hero, 120f, FontWeight.Medium, family = ZjMono, tracking = -0.02f)
    val monoLabel = style(TerminalTokens.FontSize.label, 36f, FontWeight.Normal, family = ZjMono)
    val monoCaption = style(TerminalTokens.FontSize.caption, 32f, FontWeight.Normal, family = ZjMono)

    /** 键盘字（等宽，远看清楚） */
    val keyLabel = style(40f, 48f, FontWeight.Medium, family = ZjMono)

    /** 码位里的单个字符 */
    val slot = style(64f, 72f, FontWeight.Medium, family = ZjMono)

    /** 12 位展开时码位更多、格子更窄，字缩一点，字与凹槽边留出空隙 */
    val slotCompact = style(52f, 60f, FontWeight.Medium, family = ZjMono)

    /** 密码框里的字 */
    val slotSmall = style(40f, 48f, FontWeight.Normal, family = ZjMono)
}

/** 全局曲线 cubic-bezier(0.22, 1, 0.36, 1)（设计规范 v2；与物件层同一条，无弹跳） */
val ZjEase = ZjObject.ease

/**
 * 终端主题：按短边 1080 重设密度（1 设计单位 = 1 dp），按物理尺寸设字号系数，提供终端语义色。
 * 密度归一眼看屏幕像素，uiScale 不再参与缩小（见 [TerminalViewport.effectiveUiScale]），只用于大屏放大；
 * 基准屏（1920×1080@160、3840×2160@320）的 uiScale = 1、系统字体缩放 1 时，外观与旧版一致。
 *
 * @param diagonalInches 屏幕对角线英寸，来自后台设备位；未知传 null（系数 1.0）。不用系统报告的 xdpi/ydpi；
 *   只把 densityDpi 用于估算屏幕短边 dp（uiScale 有 0.75–1.6 钳制兜底）。
 */
@Composable
fun TerminalTheme(
    colors: TerminalColors = TerminalTokens.Light,
    diagonalInches: Float? = null,
    fontCoefficientOverride: Float? = null,
    content: @Composable () -> Unit,
) {
    BoxWithConstraints {
        val system = LocalDensity.current
        val widthPx = with(system) { maxWidth.toPx() }.roundToInt().coerceAtLeast(1)
        val heightPx = with(system) { maxHeight.toPx() }.roundToInt().coerceAtLeast(1)
        val densityDpi = (system.density * TerminalViewport.BASE_DENSITY_DPI).roundToInt().coerceAtLeast(1)
        val coefficient = TerminalScale.fontCoefficient(diagonalInches, fontCoefficientOverride)
        val systemFontScale = TerminalViewport.clampSystemFontScale(system.fontScale)
        val metrics = TerminalMetrics(
            widthPx = widthPx,
            heightPx = heightPx,
            layout = TerminalScale.layoutFor(widthPx, heightPx),
            fontCoefficient = coefficient,
            uiScale = TerminalViewport.effectiveUiScale(TerminalViewport.uiScale(widthPx, heightPx, densityDpi)),
            systemFontScale = systemFontScale,
        )
        val density = Density(
            density = TerminalScale.density(widthPx, heightPx),
            fontScale = coefficient * systemFontScale,
        )
        CompositionLocalProvider(
            LocalDensity provides density,
            LocalTerminalColors provides colors,
            LocalTerminalMetrics provides metrics,
        ) {
            content()
        }
    }
}

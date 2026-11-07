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
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.R
import kotlin.math.roundToInt

/** 当前屏幕的自适应结果。 */
@Immutable
data class TerminalMetrics(
    val widthPx: Int,
    val heightPx: Int,
    val layout: TerminalLayout,
    /** 字号系数（只作用于文字与图标） */
    val fontCoefficient: Float,
) {
    /** 图标尺寸随字号系数缩放 */
    fun icon(size: Dp): Dp = size * fontCoefficient
}

val LocalTerminalColors = staticCompositionLocalOf { TerminalTokens.Dark }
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

    val caption = style(TerminalTokens.FontSize.caption, 31f, FontWeight.Normal)
    val label = style(TerminalTokens.FontSize.label, 34f, FontWeight.Normal)
    val body = style(TerminalTokens.FontSize.body, 45f, FontWeight.Normal)
    val item = style(TerminalTokens.FontSize.item, 42f, FontWeight.Medium)
    val title = style(TerminalTokens.FontSize.title, 64f, FontWeight.Medium)
    val display = style(TerminalTokens.FontSize.display, 80f, FontWeight.Medium, tracking = -0.01f)
    val code = style(TerminalTokens.FontSize.hero, 120f, FontWeight.Medium, family = ZjMono, tracking = -0.02f)
    val monoLabel = style(TerminalTokens.FontSize.label, 34f, FontWeight.Normal, family = ZjMono)
    val monoCaption = style(TerminalTokens.FontSize.caption, 31f, FontWeight.Normal, family = ZjMono)

    /** 键盘字（等宽，远看清楚） */
    val keyLabel = style(40f, 48f, FontWeight.Medium, family = ZjMono)

    /** 码位里的单个字符 */
    val slot = style(64f, 72f, FontWeight.Medium, family = ZjMono)

    /** 密码框里的字 */
    val slotSmall = style(40f, 48f, FontWeight.Normal, family = ZjMono)

    /** 激活码 / 设备码的中号显示 */
    val codeMedium = style(72f, 80f, FontWeight.Medium, family = ZjMono, tracking = -0.01f)
}

/** 全局曲线 cubic-bezier(0.22, 1, 0.36, 1)（终端体验设计 §10.5） */
val ZjEase = com.zhijing.core.generated.ZjTokens.Motion.easing

/**
 * 终端主题：按短边 1080 重设密度（1 设计单位 = 1 dp），按物理尺寸设字号系数（fontScale），提供终端语义色。
 *
 * @param diagonalInches 屏幕对角线英寸，来自后台设备位；未知传 null（系数 1.0）。不用系统报告的 dpi。
 */
@Composable
fun TerminalTheme(
    colors: TerminalColors = TerminalTokens.Dark,
    diagonalInches: Float? = null,
    fontCoefficientOverride: Float? = null,
    content: @Composable () -> Unit,
) {
    BoxWithConstraints {
        val system = LocalDensity.current
        val widthPx = with(system) { maxWidth.toPx() }.roundToInt().coerceAtLeast(1)
        val heightPx = with(system) { maxHeight.toPx() }.roundToInt().coerceAtLeast(1)
        val coefficient = TerminalScale.fontCoefficient(diagonalInches, fontCoefficientOverride)
        val metrics = TerminalMetrics(
            widthPx = widthPx,
            heightPx = heightPx,
            layout = TerminalScale.layoutFor(widthPx, heightPx),
            fontCoefficient = coefficient,
        )
        val density = Density(
            density = TerminalScale.density(widthPx, heightPx),
            fontScale = coefficient,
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

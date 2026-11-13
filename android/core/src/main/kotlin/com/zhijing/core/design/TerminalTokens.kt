package com.zhijing.core.design

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.zhijing.core.generated.ZjTokens

/** 终端语义色（深 / 浅两套字段一致）。 */
data class TerminalColors(
    val surfacePage: Color,
    val surfacePanel: Color,
    val surfaceRaised: Color,
    val lineHairline: Color,
    val textPrimary: Color,
    val textSecondary: Color,
    val textMuted: Color,
    /** 主操作底（朱砂），只给「到这去 / 开始导航」一类主操作 */
    val actionFill: Color,
    val actionOnFill: Color,
    /** 一屏唯一的关键数字（朱砂） */
    val keyFigure: Color,
    /** 次操作：中性反色 */
    val inverseFill: Color,
    val inverseOnFill: Color,
    val statusSuccess: Color,
    val statusWarning: Color,
    val statusDanger: Color,
    /** 二维码底与码点：任何主题下都是白底深码，保证手机能扫 */
    val qrBackground: Color,
    val qrForeground: Color,
)

/**
 * 终端 token（终端体验设计 §10.2、§10.6）。
 *
 * 能从 tokens 生成物 [ZjTokens] 取的都从那里取；§10.6 里 tokens 包还没有的黛蓝色阶（dai.800 / 100 / 300 / 400）
 * 和终端尺寸先在这里定义，等 tokens.source.json 加上 `terminal` 组后改为生成物，届时删掉本文件里的同名值。
 */
object TerminalTokens {
    private val Dai800 = Color(0xFF243142)
    private val Dai100 = Color(0xFFE3E8EE)
    private val Dai300 = Color(0xFFA9B6C6)

    /**
     * 弱文字：对抬起面 [Dai800] 5.06:1、对面板 6.08:1、对页面底 6.60:1，都过 4.5；
     * 旧值 #8796A8 落在抬起面上只有 4.37:1，次要说明在设置页输入框里偏灰看不清（T17）。
     */
    private val Dai400 = Color(0xFF93A2B4)

    /** 黛蓝深色（默认）：户外与长时间显示。 */
    val Dark = TerminalColors(
        surfacePage = ZjTokens.Dark.brandNight,
        surfacePanel = ZjTokens.Dark.brandNightRaised,
        surfaceRaised = Dai800,
        lineHairline = Dai100.copy(alpha = 0.10f),
        textPrimary = Dai100,
        textSecondary = Dai300,
        textMuted = Dai400,
        actionFill = ZjTokens.Dark.accentFill,
        actionOnFill = ZjTokens.Dark.accentOnFill,
        keyFigure = ZjTokens.Dark.accentPrimary,
        inverseFill = Dai100,
        inverseOnFill = ZjTokens.Light.brandNight,
        statusSuccess = ZjTokens.Dark.statusSuccess,
        statusWarning = ZjTokens.Dark.statusWarning,
        statusDanger = ZjTokens.Dark.statusDanger,
        qrBackground = Color.White,
        qrForeground = ZjTokens.Light.brandNight,
    )

    /** 墨白浅色（可选）：室内光线充足处。 */
    val Light = TerminalColors(
        surfacePage = ZjTokens.Light.surfacePage,
        surfacePanel = ZjTokens.Light.surfaceCard,
        surfaceRaised = ZjTokens.Light.surfaceRaised,
        lineHairline = ZjTokens.Light.textPrimary.copy(alpha = 0.08f),
        textPrimary = ZjTokens.Light.textPrimary,
        textSecondary = ZjTokens.Light.textSecondary,
        textMuted = ZjTokens.Light.textMuted,
        actionFill = ZjTokens.Light.accentFill,
        actionOnFill = ZjTokens.Light.accentOnFill,
        keyFigure = ZjTokens.Light.accentPrimary,
        inverseFill = ZjTokens.Light.surfaceInverse,
        inverseOnFill = ZjTokens.Light.textInverse,
        statusSuccess = ZjTokens.Light.statusSuccess,
        statusWarning = ZjTokens.Light.statusWarning,
        statusDanger = ZjTokens.Light.statusDanger,
        qrBackground = Color.White,
        qrForeground = ZjTokens.Light.textPrimary,
    )

    /**
     * 字号阶梯（设计单位，按 sp 使用）。实际显示字号 = 基准字号 × uiScale，并夹在 14–160 sp 等效
     * （见 [TerminalTextBounds]）；再乘物理尺寸字号系数与系统字体缩放。
     */
    object FontSize {
        const val caption = 24f
        const val label = 26f
        const val body = 30f
        const val item = 32f
        const val title = 52f
        const val display = 72f
        const val hero = 120f
    }

    object Touch {
        val min = 64.dp
        val regular = 96.dp
        val primary = 112.dp
    }

    object Radius {
        val tag = 12.dp
        val control = 20.dp
        val panel = 28.dp
    }

    /**
     * 间距阶梯（4 / 8 网格）：界面只用这几档，不再就地写 20、28 一类散值。
     * - [tight] 图标与名称、标题与副行
     * - [control] 按钮列、分类格之间
     * - [section] 面板里「标题 → 说明 → 内容」的节奏
     * - [block] 面板边距、地图浮层外边距
     */
    object Space {
        val hairline = 4.dp
        val tight = 8.dp
        val control = 12.dp
        val row = 16.dp
        val section = 24.dp
        val block = 32.dp
        val page = 40.dp
    }

    /** 描边只有两档：1 细线、2 焦点/选中。 */
    object Stroke {
        val hairline = 1.dp
        val focus = 2.dp
    }

    object Safe {
        val edge = 40.dp
    }

    /**
     * 地图标记专用色（在任何主题下都不变色，语义独立于界面配色）。
     * R29：临时关闭点位的底板色。此前裸用 #8A94A0 配白字对比度只有约 3.08:1，不达标；
     * 这里的石板灰 #5B6572 按 WCAG 相对亮度计算：对白字（名称牌）5.92:1、对图标墨色
     * #E3E8EE（Dai100）4.80:1，两边都 ≥ 4.5:1，同时比正常点位底板 #1F2A37 明显更灰更浅，
     * 「变灰 = 临时关闭」的语义保留。组件只引用本令牌，不再写裸色值。
     */
    object Map {
        /** 临时关闭点位标记底板（石板灰） */
        val closedPlate = Color(0xFF5B6572)
    }

    object Idle {
        const val homeSeconds = 60
        const val attractSeconds = 180
    }

    /**
     * 按定制取配色（终端体验设计 §12.2）：
     * - [brand] 品牌色只换主操作底（「到这去 / 开始导航」）与品牌位，白字；关键数字仍是朱砂；
     *   「您在这里」在地图标记层用固定朱砂，不经过这里，任何定制都改不了；
     * - [highContrast] 高对比：次文字提到主文字、弱文字提到次文字、细线加重。
     */
    fun colorsFor(light: Boolean, brand: Color? = null, highContrast: Boolean = false): TerminalColors {
        var c = if (light) Light else Dark
        if (brand != null) c = c.copy(actionFill = brand, actionOnFill = Color.White)
        if (highContrast) {
            c = c.copy(
                textSecondary = c.textPrimary,
                textMuted = c.textSecondary,
                lineHairline = c.textPrimary.copy(alpha = if (light) 0.24f else 0.28f),
            )
        }
        return c
    }

    /** #RRGGBB → Color；不合法返回 null */
    fun parseHex(hex: String?): Color? {
        if (hex == null || !Regex("^#[0-9A-Fa-f]{6}$").matches(hex)) return null
        return Color(0xFF000000 or hex.substring(1).toLong(16))
    }
}

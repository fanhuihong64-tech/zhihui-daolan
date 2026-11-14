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
    /** 晨光渐变终点（赭金）：只给主按钮、重点卡 1px 描边、Logo */
    val actionGold: Color,
    /** 主按钮底部暗边：实心胶囊的「厚度」，按下时消失 */
    val actionEdge: Color,
    /** 一屏唯一的关键数字（朱砂） */
    val keyFigure: Color,
    /** 次操作：中性反色 */
    val inverseFill: Color,
    val inverseOnFill: Color,
    val statusSuccess: Color,
    val statusWarning: Color,
    val statusDanger: Color,
    /** 危险按钮：同形危险色 + 底部暗边，按住 1 秒才执行 */
    val dangerFill: Color,
    val dangerEdge: Color,
    val dangerOnFill: Color,
    /** 二维码底与码点：任何主题下都是白底深码，保证手机能扫 */
    val qrBackground: Color,
    val qrForeground: Color,
)

/**
 * 终端 token（终端体验设计 §10.2、§10.6）。
 *
 * 色值与圆角按《知径设计规范 v2》（2026-11-13）落在本文件：后台 objects/tokens.css 的同一组值；
 * 终端尺寸与物件层（阴影、按下厚度、握纹、凹槽）在 app 的 ui/theme/ZjObjectTokens.kt。
 * 生成物 [ZjTokens] 仍是后台尺度的 token，终端不直接取它的色阶。
 */
object TerminalTokens {
    /** 暖白纸面（v2 浅色）：主底 / 卡 / 抬升 */
    private val PaperPage = Color(0xFFF7F4EE)
    private val PaperCard = Color(0xFFFDFBF7)
    private val PaperRaised = Color(0xFFEFE9DF)
    private val Ink = Color(0xFF1F1B16)
    private val Ink2 = Color(0xFF5E554A)
    private val Ink3 = Color(0xFF7B7266)

    /** 暖黑面板（v2 深色）：夜间 / 数据面板 / 大屏夜间 */
    private val WarmNight = Color(0xFF12110F)
    private val WarmNightPanel = Color(0xFF161513)
    private val WarmNightRaised = Color(0xFF1C1A18)
    private val NightInk = Color(0xFFF2EEE7)
    private val NightInk2 = Color(0xFFA39B8E)

    /** 深色上的弱文字：对 #161513 约 5.2:1，仍是同一支暖灰，不是新色相 */
    private val NightInk3 = Color(0xFF8A8175)

    /** 品牌朱砂与晨光渐变终点；深色上关键数字用提亮版 */
    private val Cinnabar = Color(0xFFC0462C)
    private val OchreGold = Color(0xFFC98A3E)
    private val CinnabarEdge = Color(0xFFA33A24)
    private val CinnabarOnDark = Color(0xFFDB6848)

    /** 状态色（v2 浅色原值；深色上用同色相的提亮版保证对比度） */
    private val Success = Color(0xFF157D47)
    private val Warning = Color(0xFF9D5E00)
    private val Danger = Color(0xFFC62F48)
    private val SuccessNight = Color(0xFF5FBE8F)
    private val WarningNight = Color(0xFFE0A94F)
    private val DangerNight = Color(0xFFE8798C)

    /** 暖黑深色（默认夜间 / 户外长时间显示）。 */
    val Dark = TerminalColors(
        surfacePage = WarmNight,
        surfacePanel = WarmNightPanel,
        surfaceRaised = WarmNightRaised,
        lineHairline = NightInk.copy(alpha = 0.10f),
        textPrimary = NightInk,
        textSecondary = NightInk2,
        textMuted = NightInk3,
        actionFill = Cinnabar,
        actionOnFill = Color.White,
        actionGold = OchreGold,
        actionEdge = CinnabarEdge,
        keyFigure = CinnabarOnDark,
        inverseFill = NightInk,
        inverseOnFill = WarmNight,
        statusSuccess = SuccessNight,
        statusWarning = WarningNight,
        statusDanger = DangerNight,
        dangerFill = Danger,
        dangerEdge = Color(0xFF9E2138),
        dangerOnFill = Color.White,
        qrBackground = Color.White,
        qrForeground = Ink,
    )

    /** 暖白纸面（默认日间）：浅底墨字。 */
    val Light = TerminalColors(
        surfacePage = PaperPage,
        surfacePanel = PaperCard,
        surfaceRaised = PaperRaised,
        lineHairline = Ink.copy(alpha = 0.08f),
        textPrimary = Ink,
        textSecondary = Ink2,
        textMuted = Ink3,
        actionFill = Cinnabar,
        actionOnFill = Color.White,
        actionGold = OchreGold,
        actionEdge = CinnabarEdge,
        keyFigure = Cinnabar,
        inverseFill = Ink,
        inverseOnFill = PaperPage,
        statusSuccess = Success,
        statusWarning = Warning,
        statusDanger = Danger,
        dangerFill = Danger,
        dangerEdge = Color(0xFF9E2138),
        dangerOnFill = Color.White,
        qrBackground = Color.White,
        qrForeground = Ink,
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

    /** 圆角（v2）：小签 6、按钮与输入 10、卡片 16、面板与弹窗 20、主按钮全胶囊。 */
    object Radius {
        val tag = 6.dp
        val control = 10.dp
        val card = 16.dp
        val panel = 20.dp
        val pill = 999.dp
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
     * 这里的暖灰 #6E675C 按 WCAG 相对亮度计算：对白字（名称牌）5.6:1、对图标墨色
     * #F2EEE7 4.9:1，两边都 ≥ 4.5:1，同时比正常点位底板（墨黑 #1F1B16）明显更灰更浅，
     * 「变灰 = 临时关闭」的语义保留。组件只引用本令牌，不再写裸色值。
     */
    object Map {
        /** 临时关闭点位标记底板（暖灰） */
        val closedPlate = Color(0xFF6E675C)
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
        if (brand != null) {
            // 品牌色只换主操作底：渐变终点取同色提亮一档，底部暗边取同色压深一档，主按钮仍是「实心 + 厚度」
            c = c.copy(
                actionFill = brand,
                actionOnFill = Color.White,
                actionGold = androidx.compose.ui.graphics.lerp(brand, Color.White, 0.18f),
                actionEdge = androidx.compose.ui.graphics.lerp(brand, Color.Black, 0.18f),
            )
        }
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

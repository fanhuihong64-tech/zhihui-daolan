package com.zhijing.terminal.guide

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.zhijing.core.content.GuideContent
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.objects.ZjCard
import com.zhijing.terminal.ui.objects.ZjSurface
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType

/**
 * 语言入口的纯逻辑（第七件·5）：两种方案共用一份行数据与面板落位规则，单测直接验这里。
 *
 * - 方案一 TOP_BUTTON：顶栏工具区「语言 · 当前语言名」按钮；竖屏底部面板、横屏侧边面板。
 * - 方案二 HOME_BUTTON：主页工具区一颗大按钮（顶栏不再放语言）；竖横屏都用侧边面板。
 */
object LanguagePanelLogic {
    enum class Variant { TOP_BUTTON, HOME_BUTTON }

    enum class Placement { BOTTOM, SIDE }

    fun placement(variant: Variant, portrait: Boolean): Placement = when (variant) {
        Variant.TOP_BUTTON -> if (portrait) Placement.BOTTOM else Placement.SIDE
        Variant.HOME_BUTTON -> Placement.SIDE
    }

    /** 面板里的语种行：内容包发布的全部语种（保持包内顺序）；包里没给时只列当前语，当前语不在列表里时补在末尾 */
    fun rows(languages: List<String>, current: String): List<String> {
        val base = languages.ifEmpty { listOf(current) }
        return if (current in base) base else base + current
    }

    /** 按钮上显示的当前语言名（用该语言自己的写法：中文 / English / 日本語 / 한국어） */
    fun buttonLabel(current: String): String = GuideStrings.languageName(current, current)

    /**
     * 面板里的一行：本族写法，以及（与界面语写法不同时）界面语写法。
     * 界面语就是中文时「中文」的本族写法与界面语写法相同，只显示一次，不再「中文 中文」。
     */
    fun rowLabels(lang: String, uiLang: String): Pair<String, String?> {
        val native = GuideStrings.languageName(lang, lang)
        val inUi = GuideStrings.languageName(lang, uiLang)
        return native to inUi.takeIf { it != native }
    }
}

/**
 * 语言入口方案开关（第七件·5）：两种方案都已实现，总控在真机截图后定版，改这一处即可。
 * 默认方案一（顶栏按钮 + 竖屏底部 / 横屏侧边面板）。
 */
object LanguageUiConfig {
    var variant: LanguagePanelLogic.Variant = LanguagePanelLogic.Variant.TOP_BUTTON
}

/** 方案一：顶栏「语言」按钮（与常用语、大字同在顶栏工具区），显示当前语言名，点开语言面板 */
@Composable
fun LanguageButton(session: GuideSession, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    ZjButton(
        ZjButtonVariant.Secondary,
        { session.langPanelOpen = true },
        modifier.height(TerminalTokens.Touch.min),
        height = TerminalTokens.Touch.min,
        horizontalPadding = TerminalTokens.Space.row,
        contentSpacing = TerminalTokens.Space.tight,
    ) {
        // 只写当前语言名 + 下拉箭头：顶栏位置紧，语言名本身已经说明这是语言入口
        Txt(LanguagePanelLogic.buttonLabel(session.lang), TerminalType.item, c.textPrimary, maxLines = 1)
        Glyph(GuideGlyph.CHEVRON, 28.dp, c.textMuted)
    }
}

/** 方案二：主页工具区的大按钮（整行、高 112），顶栏不再放语言入口 */
@Composable
fun LanguageHomeButton(session: GuideSession, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(session.lang)
    ZjButton(
        ZjButtonVariant.Secondary,
        { session.langPanelOpen = true },
        modifier.fillMaxWidth(),
        height = TerminalTokens.Touch.primary,
        horizontalPadding = TerminalTokens.Space.block,
        contentSpacing = TerminalTokens.Space.control,
    ) {
        Txt(s.language, TerminalType.item, c.textSecondary, maxLines = 1)
        Txt(LanguagePanelLogic.buttonLabel(session.lang), TerminalType.item, c.textPrimary, maxLines = 1)
        Spacer(Modifier.weight(1f))
        Glyph(GuideGlyph.CHEVRON, 36.dp, c.textMuted)
    }
}

/**
 * 语言面板：列出内容包发布的全部语种（当前语朱砂勾——朱砂只给「当前选中」），选完即关；
 * 底部带大字开关，与顶栏的大字、常用语同属一个工具区。点面板外关掉。
 * 落位按 [LanguagePanelLogic.placement]：方案一竖屏底部 / 横屏侧边，方案二恒侧边。
 */
@Composable
fun LanguagePanel(content: GuideContent, session: GuideSession, onClose: () -> Unit) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(session.lang)
    val portrait = LocalTerminalMetrics.current.layout.isPortraitFamily
    val placement = LanguagePanelLogic.placement(LanguageUiConfig.variant, portrait)
    val rows = LanguagePanelLogic.rows(content.languages, session.lang)
    Box(
        Modifier
            .fillMaxSize()
            .background(Color(0xB30B1118))
            .clickable(remember { MutableInteractionSource() }, null) { onClose() },
    ) {
        val panelModifier = when (placement) {
            LanguagePanelLogic.Placement.BOTTOM -> Modifier.align(Alignment.BottomCenter).fillMaxWidth()
            LanguagePanelLogic.Placement.SIDE -> Modifier
                .align(Alignment.CenterEnd)
                .fillMaxHeight()
                .then(if (portrait) Modifier.fillMaxWidth(0.86f) else Modifier.width(600.dp))
        }
        ZjSurface(
            panelModifier
                .background(c.surfacePanel)
                // 面板自身吃掉点击，不穿透到遮罩（不会误关）
                .clickable(remember { MutableInteractionSource() }, null) {}
                .padding(LocalTerminalMetrics.current.edge),
        ) {
        Column(Modifier.fillMaxSize()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Txt(s.language, TerminalType.title, c.textPrimary, maxLines = 1)
                Spacer(Modifier.weight(1f))
                ZjButton(
                    ZjButtonVariant.Secondary,
                    { onClose() },
                    Modifier.size(TerminalTokens.Touch.min),
                    horizontalPadding = 0.dp,
                ) { Glyph(GuideGlyph.CLOSE, 36.dp, c.textPrimary) }
            }
            Spacer(Modifier.height(TerminalTokens.Space.section))
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                for (lang in rows) {
                    val on = lang == session.lang
                    val (native, inUi) = LanguagePanelLogic.rowLabels(lang, session.lang)
                    ZjCard(
                        modifier = Modifier.fillMaxWidth().height(104.dp),
                        onClick = {
                            session.lang = lang
                            onClose()
                        },
                        selected = on,
                        contentPadding = 20.dp,
                    ) {
                        Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
                            Txt(native, TerminalType.item, c.textPrimary, maxLines = 1)
                            // 本族写法与界面语写法相同时（如界面语就是中文时的「中文」）只显示一次
                            if (inUi != null) {
                                Spacer(Modifier.width(TerminalTokens.Space.row))
                                Txt(inUi, TerminalType.label, c.textSecondary, maxLines = 1)
                            }
                            Spacer(Modifier.weight(1f))
                            if (on) Glyph(GuideGlyph.CHECK, 36.dp, c.keyFigure)
                        }
                    }
                }
            }
            Spacer(Modifier.height(TerminalTokens.Space.section))
            Box(Modifier.fillMaxWidth().height(TerminalTokens.Stroke.hairline).background(c.lineHairline))
            Spacer(Modifier.height(TerminalTokens.Space.row))
            // 开关自带「大字」字样，不再在左侧重复一遍
            LargeTextToggle(session)
        }
        }
    }
}

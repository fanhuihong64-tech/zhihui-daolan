package com.zhijing.terminal.ui.objects

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.components.ZjLogoMark
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType

/**
 * 物件样板页（只在 debug 构建里存在）：一屏摆出五种物件、StepDot 三态与主 / 次 / 危险按钮的全部状态。
 * 页面上只写物件名和状态名，不写说明句；[showStateLabels] = false 时连状态名也去掉，用来做「无字测试」。
 */
@Composable
fun ObjectsSampleScreen(
    showStateLabels: Boolean = true,
    modifier: Modifier = Modifier,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val portrait = m.layout.isPortraitFamily
    Column(
        modifier
            .fillMaxSize()
            .background(c.surfacePage)
            .padding(m.edge),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            ZjLogoMark(height = m.icon(56.dp))
            Spacer(Modifier.width(m.scaled(20.dp)))
            Txt("物件", TerminalType.title, c.textPrimary)
        }
        Spacer(Modifier.height(m.scaled(24.dp)))
        if (portrait) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(m.scaled(20.dp))) {
                PaperSection(showStateLabels)
                CardSection(showStateLabels)
                ButtonSection(showStateLabels)
                GripSection(showStateLabels)
                SlotSection(showStateLabels)
                StepSection(showStateLabels)
            }
        } else {
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(m.scaled(32.dp))) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(m.scaled(16.dp))) {
                    PaperSection(showStateLabels)
                    CardSection(showStateLabels)
                    ButtonSection(showStateLabels)
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(m.scaled(16.dp))) {
                    GripSection(showStateLabels)
                    SlotSection(showStateLabels)
                    StepSection(showStateLabels)
                }
            }
        }
    }
}

@Composable
private fun SectionTitle(text: String) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Txt(text, TerminalType.label, c.textMuted)
    Spacer(Modifier.height(m.scaled(8.dp)))
}

@Composable
private fun StateLabel(text: String) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Spacer(Modifier.height(m.scaled(4.dp)))
    Txt(text, TerminalType.label, c.textMuted, maxLines = 1)
}

/** 一个物件 + 它的状态名（无字版不写状态名）。 */
@Composable
private fun RowScope.Specimen(caption: String, showLabel: Boolean, content: @Composable () -> Unit) {
    Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
        content()
        if (showLabel) StateLabel(caption)
    }
}

/* ── 纸面 ─────────────────────────────────────────────────────── */

@Composable
private fun PaperSection(showCaptions: Boolean) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Column(Modifier.fillMaxWidth()) {
        SectionTitle("纸面")
        Row(horizontalArrangement = Arrangement.spacedBy(m.scaled(24.dp))) {
            Specimen("白面", showCaptions) {
                ZjSurface(Modifier.widthIn(min = m.scaled(240.dp)).height(m.scaled(88.dp))) {
                    Txt("点位名称", TerminalType.item, c.textPrimary)
                }
            }
            Specimen("分组", showCaptions) {
                ZjSurface(Modifier.widthIn(min = m.scaled(240.dp)).height(m.scaled(88.dp))) {
                    Column {
                        Txt("主题", TerminalType.item, c.textPrimary)
                        Txt("二层展厅", TerminalType.label, c.textSecondary)
                    }
                }
            }
        }
    }
}

/* ── 卡片 ─────────────────────────────────────────────────────── */

@Composable
private fun CardSection(showCaptions: Boolean) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Column(Modifier.fillMaxWidth()) {
        SectionTitle("卡片")
        Row(horizontalArrangement = Arrangement.spacedBy(m.scaled(12.dp))) {
            Specimen("常态", showCaptions) {
                ZjCard(Modifier.fillMaxWidth().height(m.scaled(128.dp)), onClick = {}) {
                    Txt("卡片", TerminalType.item, c.textPrimary)
                }
            }
            Specimen("重点", showCaptions) {
                ZjCard(Modifier.fillMaxWidth().height(m.scaled(128.dp)), accent = true, onClick = {}) {
                    Txt("卡片", TerminalType.item, c.textPrimary)
                }
            }
            Specimen("按下", showCaptions) {
                ZjCard(Modifier.fillMaxWidth().height(m.scaled(128.dp)), state = ZjObjectState.Active, onClick = {}) {
                    Txt("卡片", TerminalType.item, c.textPrimary)
                }
            }
            Specimen("选中", showCaptions) {
                ZjCard(Modifier.fillMaxWidth().height(m.scaled(128.dp)), selected = true, onClick = {}) {
                    Txt("卡片", TerminalType.item, c.textPrimary)
                }
            }
            Specimen("禁用", showCaptions) {
                ZjCard(Modifier.fillMaxWidth().height(m.scaled(128.dp)), enabled = false, onClick = {}) {
                    Txt("卡片", TerminalType.item, c.textPrimary)
                }
            }
        }
    }
}

/* ── 按钮 ─────────────────────────────────────────────────────── */

@Composable
private fun ButtonSection(showCaptions: Boolean) {
    val m = LocalTerminalMetrics.current
    Column(Modifier.fillMaxWidth()) {
        SectionTitle("按钮")
        Row(horizontalArrangement = Arrangement.spacedBy(m.scaled(12.dp))) {
            Specimen("常态", showCaptions) {
                ZjButton(ZjButtonVariant.Primary, onClick = {}, modifier = Modifier.fillMaxWidth()) { ZjButtonLabel("主按钮") }
            }
            Specimen("按下", showCaptions) {
                ZjButton(ZjButtonVariant.Primary, onClick = {}, modifier = Modifier.fillMaxWidth(), state = ZjObjectState.Active) { ZjButtonLabel("主按钮") }
            }
            Specimen("禁用", showCaptions) {
                ZjButton(ZjButtonVariant.Primary, onClick = {}, modifier = Modifier.fillMaxWidth(), enabled = false) { ZjButtonLabel("主按钮") }
            }
        }
        Spacer(Modifier.height(m.scaled(4.dp)))
        Row(horizontalArrangement = Arrangement.spacedBy(m.scaled(12.dp))) {
            Specimen("常态", showCaptions) {
                ZjButton(ZjButtonVariant.Secondary, onClick = {}, modifier = Modifier.fillMaxWidth()) { ZjButtonLabel("次按钮") }
            }
            Specimen("按下", showCaptions) {
                ZjButton(ZjButtonVariant.Secondary, onClick = {}, modifier = Modifier.fillMaxWidth(), state = ZjObjectState.Active) { ZjButtonLabel("次按钮") }
            }
            Specimen("禁用", showCaptions) {
                ZjButton(ZjButtonVariant.Secondary, onClick = {}, modifier = Modifier.fillMaxWidth(), enabled = false) { ZjButtonLabel("次按钮") }
            }
        }
        Spacer(Modifier.height(m.scaled(4.dp)))
        Row(horizontalArrangement = Arrangement.spacedBy(m.scaled(12.dp))) {
            Specimen("常态", showCaptions) {
                ZjButton(ZjButtonVariant.Danger, onClick = {}, modifier = Modifier.fillMaxWidth()) { ZjButtonLabel("危险按钮") }
            }
            Specimen("按住", showCaptions) {
                ZjButton(
                    ZjButtonVariant.Danger,
                    onClick = {},
                    modifier = Modifier.fillMaxWidth(),
                    state = ZjObjectState.Active,
                    holdProgress = 0.6f,
                ) { ZjButtonLabel("危险按钮") }
            }
            Specimen("禁用", showCaptions) {
                ZjButton(ZjButtonVariant.Danger, onClick = {}, modifier = Modifier.fillMaxWidth(), enabled = false) { ZjButtonLabel("危险按钮") }
            }
        }
    }
}

/* ── 抓手件 ───────────────────────────────────────────────────── */

@Composable
private fun GripSection(showCaptions: Boolean) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Column(Modifier.fillMaxWidth()) {
        SectionTitle("抓手件")
        Row(horizontalArrangement = Arrangement.spacedBy(m.scaled(12.dp))) {
            Specimen("常态", showCaptions) {
                ZjGrip("grip-normal") { Txt("抓手件", TerminalType.item, c.textPrimary) }
            }
            Specimen("按住", showCaptions) {
                ZjGrip("grip-active", state = ZjObjectState.Active) { Txt("抓手件", TerminalType.item, c.textPrimary) }
            }
            Specimen("禁用", showCaptions) {
                ZjGrip("grip-disabled", enabled = false) { Txt("抓手件", TerminalType.item, c.textPrimary) }
            }
        }
    }
}

/* ── 凹槽 ─────────────────────────────────────────────────────── */

@Composable
private fun SlotSection(showCaptions: Boolean) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Column(Modifier.fillMaxWidth()) {
        SectionTitle("凹槽")
        Row(horizontalArrangement = Arrangement.spacedBy(m.scaled(12.dp))) {
            Specimen("空", showCaptions) {
                ZjSlot("slot-empty", Modifier.fillMaxWidth()) {
                    Txt("凹槽", TerminalType.item, c.textPrimary)
                }
            }
            Specimen("靠近", showCaptions) {
                ZjSlot("slot-over", Modifier.fillMaxWidth(), state = ZjObjectState.Over) {
                    Txt("凹槽", TerminalType.item, c.textPrimary)
                }
            }
            Specimen("已放入", showCaptions) {
                ZjSlot("slot-filled", Modifier.fillMaxWidth(), filled = true) {
                    Txt("凹槽", TerminalType.item, c.textPrimary)
                }
            }
            Specimen("禁用", showCaptions) {
                ZjSlot("slot-disabled", Modifier.fillMaxWidth(), enabled = false) {
                    Txt("凹槽", TerminalType.item, c.textPrimary)
                }
            }
        }
    }
}

/* ── 流程记号 ─────────────────────────────────────────────────── */

@Composable
private fun StepSection(showCaptions: Boolean) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Column(Modifier.fillMaxWidth()) {
        SectionTitle("记号")
        Row(horizontalArrangement = Arrangement.spacedBy(m.scaled(24.dp))) {
            Specimen("做完", showCaptions) { ZjStepDot(ZjStepStatus.Done, diameter = 24.dp) }
            Specimen("正在", showCaptions) { ZjStepDot(ZjStepStatus.Current, diameter = 24.dp) }
            Specimen("未到", showCaptions) { ZjStepDot(ZjStepStatus.Todo, diameter = 24.dp) }
            Specimen("您在这里", showCaptions) { ZjStepDot(ZjStepStatus.Current, diameter = 24.dp, breathe = true) }
        }
    }
}

package com.zhijing.terminal.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.activation.ActivationCodes
import com.zhijing.core.activation.CodeCheck
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalInfo
import com.zhijing.terminal.versionLine
import com.zhijing.terminal.ui.components.BackChevron
import com.zhijing.terminal.ui.components.CharKeypad
import com.zhijing.terminal.ui.components.CodeSlots
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.ui.components.TerminalHeader
import com.zhijing.terminal.ui.components.ToneLine
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType

/** 竖屏键盘键高：屏幕大，键再高一点更好按，也把标题与码位往上提 */
private val PORTRAIT_KEY_HEIGHT = 144.dp

/** 激活码输入后的反馈 */
sealed interface CodeFeedback {
    data class Invalid(val remaining: Int) : CodeFeedback
    data class Cooling(val untilMs: Long) : CodeFeedback
    data object Confusable : CodeFeedback
    data object BadChars : CodeFeedback
    data object TooLong : CodeFeedback
    data class Failed(val reason: String) : CodeFeedback
}

/** 键盘只放字母表里的 32 个字符（没有 0 / O / 1 / I），按 8 列排 */
val ACTIVATION_KEY_ROWS = listOf("23456789", "ABCDEFGH", "JKLMNPQR", "STUVWXYZ")

fun clockLabel(ms: Long): String {
    val s = ((ms + 999) / 1000).coerceAtLeast(0)
    return "%d:%02d".format(s / 60, s % 60)
}

/**
 * 激活码页（docs/历史/M1-实施计划.md §9.2）：默认 6 个凹槽（3+3）；继续输到第 7 位时就地展开成 12 个（4-4-4），
 * 删回 6 位以内再收回。键盘键高 ≥96，输错 5 次进入 10 分钟冷却，冷却中如实显示剩余时间。
 */
@Composable
fun ActivationCodeScreen(
    input: String,
    feedback: CodeFeedback?,
    submitting: Boolean,
    nowMs: Long,
    info: TerminalInfo,
    onKey: (Char) -> Unit,
    onDelete: () -> Unit,
    onClear: () -> Unit,
    onSubmit: () -> Unit,
    onBack: () -> Unit,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val cooling = (feedback as? CodeFeedback.Cooling)?.takeIf { it.untilMs > nowMs }
    val expanded = ActivationCodes.normalize(input).length > ActivationCodes.SHORT_LENGTH
    val slotCount = if (expanded) ActivationCodes.LENGTH else ActivationCodes.SHORT_LENGTH
    val slotGroup = if (expanded) ActivationCodes.GROUP else ActivationCodes.SHORT_GROUP
    val slotWidth = if (expanded) 64.dp else 76.dp
    val slotStyle = if (expanded) TerminalType.slotCompact else TerminalType.slot
    val complete = ActivationCodes.check(input) is CodeCheck.Complete
    val canType = cooling == null && !submitting
    val (line, tone) = feedbackLine(feedback, cooling, nowMs)

    Column(
        Modifier
            .fillMaxSize()
            .background(c.surfacePage)
            .padding(LocalTerminalMetrics.current.edge),
    ) {
        TerminalHeader(stringResource(R.string.brand_name), info.versionLine())
        if (m.layout.isPortraitFamily) {
            Spacer(Modifier.weight(0.55f))
            Txt(stringResource(R.string.ac_title), TerminalType.title, c.textPrimary)
            Spacer(Modifier.height(20.dp))
            Txt(stringResource(R.string.ac_subtitle), TerminalType.body, c.textSecondary)
            Spacer(Modifier.height(56.dp))
            CodeSlots(input, slotCount, slotGroup, slotWidth = slotWidth, slotStyle = slotStyle)
            Spacer(Modifier.height(TerminalTokens.Space.section))
            ToneLine(line, tone)
            Spacer(Modifier.height(48.dp))
            Keys(canType, complete, submitting, PORTRAIT_KEY_HEIGHT, onKey, onDelete, onClear, onSubmit, onBack)
            // 键盘留在低位操作带（终端体验设计 §2.4），同时把标题与码位往上提
            Spacer(Modifier.weight(0.45f))
        } else {
            Row(Modifier.weight(1f).padding(top = 40.dp)) {
                Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    Txt(stringResource(R.string.ac_title), TerminalType.title, c.textPrimary)
                    Spacer(Modifier.height(20.dp))
                    Txt(stringResource(R.string.ac_subtitle), TerminalType.body, c.textSecondary)
                    Spacer(Modifier.height(64.dp))
                    CodeSlots(input, slotCount, slotGroup, slotWidth = slotWidth, slotStyle = slotStyle)
                    Spacer(Modifier.height(TerminalTokens.Space.section))
                    ToneLine(line, tone)
                }
                Spacer(Modifier.width(64.dp))
                Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    Keys(canType, complete, submitting, TerminalTokens.Touch.regular, onKey, onDelete, onClear, onSubmit, onBack)
                }
            }
        }
    }
}

@Composable
private fun feedbackLine(feedback: CodeFeedback?, cooling: CodeFeedback.Cooling?, nowMs: Long): Pair<String, LineTone> = when {
    cooling != null -> stringResource(R.string.ac_cooldown, clockLabel(cooling.untilMs - nowMs)) to LineTone.DANGER
    feedback is CodeFeedback.Invalid -> stringResource(R.string.ac_invalid, feedback.remaining) to LineTone.DANGER
    feedback is CodeFeedback.Confusable -> stringResource(R.string.ac_confusable) to LineTone.WARNING
    feedback is CodeFeedback.BadChars -> stringResource(R.string.ac_bad_chars) to LineTone.WARNING
    feedback is CodeFeedback.TooLong -> stringResource(R.string.ac_too_long) to LineTone.WARNING
    feedback is CodeFeedback.Failed -> feedback.reason to LineTone.DANGER
    else -> stringResource(R.string.ac_hint) to LineTone.NEUTRAL
}

@Composable
private fun Keys(
    canType: Boolean,
    complete: Boolean,
    submitting: Boolean,
    keyHeight: Dp,
    onKey: (Char) -> Unit,
    onDelete: () -> Unit,
    onClear: () -> Unit,
    onSubmit: () -> Unit,
    onBack: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(TerminalTokens.Space.control)) {
        CharKeypad(ACTIVATION_KEY_ROWS, onKey, Modifier.fillMaxWidth(), keyHeight = keyHeight, enabled = canType)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(TerminalTokens.Space.control)) {
            ZjButton(
                ZjButtonVariant.Secondary,
                onBack,
                Modifier.weight(1f),
                height = keyHeight,
                contentSpacing = 8.dp,
            ) {
                BackChevron(32.dp, LocalTerminalColors.current.textPrimary)
                ZjButtonLabel(stringResource(R.string.ac_back))
            }
            ZjButton(ZjButtonVariant.Secondary, if (canType) onClear else null, Modifier.weight(1f), enabled = canType, height = keyHeight) {
                ZjButtonLabel(stringResource(R.string.ac_clear))
            }
            ZjButton(ZjButtonVariant.Secondary, if (canType) onDelete else null, Modifier.weight(1f), enabled = canType, height = keyHeight) {
                ZjButtonLabel(stringResource(R.string.ac_delete))
            }
        }
        // 本页唯一的主按钮：整行渐变胶囊，6 或 12 位输满才可按；没输满时是平的禁用块
        ZjButton(
            ZjButtonVariant.Primary,
            if (canType && complete) onSubmit else null,
            Modifier.fillMaxWidth(),
            enabled = canType && complete,
            height = keyHeight,
        ) {
            ZjButtonLabel(stringResource(if (submitting) R.string.ac_submitting else R.string.ac_submit))
        }
    }
}

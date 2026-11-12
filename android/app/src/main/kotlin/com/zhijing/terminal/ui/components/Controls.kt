package com.zhijing.terminal.ui.components

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.generated.ZjTokens
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjEase

enum class ButtonKind {
    /** 中性反色（深底浅字反过来）：一屏一个主操作 */
    PRIMARY,

    /** 抬起面 + 细线 */
    SECONDARY,

    /** 只有文字，用于返回 */
    QUIET,
}

/** 终端按钮：≥96 高（常规），按下缩到 0.98，120 ms。不可用时降为弱文字。 */
@Composable
fun TerminalButton(
    text: String,
    kind: ButtonKind,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    height: Dp = TerminalTokens.Touch.regular,
    style: TextStyle = TerminalType.item,
    horizontalPadding: Dp = 32.dp,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val enabled = onClick != null
    val shape = RoundedCornerShape(m.scaled(TerminalTokens.Radius.control))
    val fill = when {
        !enabled -> c.surfacePanel
        kind == ButtonKind.PRIMARY -> c.inverseFill
        kind == ButtonKind.SECONDARY -> c.surfaceRaised
        else -> Color.Transparent
    }
    val content = when {
        !enabled -> c.textMuted
        kind == ButtonKind.PRIMARY -> c.inverseOnFill
        else -> c.textPrimary
    }
    val animatedFill by animateColorAsState(fill, tween(ZjTokens.Motion.durationMenuMs, easing = ZjEase), label = "fill")
    Box(
        modifier = modifier
            .heightIn(min = m.scaled(height))
            .scale(if (pressed) ZjTokens.Motion.scalePress else 1f)
            .clip(shape)
            .background(animatedFill)
            .then(
                if (kind == ButtonKind.SECONDARY || !enabled) {
                    Modifier.border(m.scaled(1.dp), c.lineHairline, shape)
                } else {
                    Modifier
                },
            )
            .then(
                if (enabled) {
                    Modifier.clickable(interactionSource = interaction, indication = null, role = Role.Button) { onClick?.invoke() }
                } else {
                    Modifier
                },
            )
            .padding(horizontal = m.scaled(horizontalPadding)),
        contentAlignment = Alignment.Center,
    ) {
        Txt(text, style, content, maxLines = 1)
    }
}

/** 字符键盘：按行排列，每键等宽，键高 [keyHeight]（≥64，常规 96–112）。 */
@Composable
fun CharKeypad(
    rows: List<String>,
    onKey: (Char) -> Unit,
    modifier: Modifier = Modifier,
    keyHeight: Dp = TerminalTokens.Touch.primary,
    gap: Dp = 12.dp,
    enabled: Boolean = true,
) {
    val m = LocalTerminalMetrics.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(m.scaled(gap))) {
        rows.forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(m.scaled(gap))) {
                row.forEach { ch ->
                    KeyCap(ch.toString(), if (enabled) ({ onKey(ch) }) else null, Modifier.weight(1f), keyHeight)
                }
            }
        }
    }
}

@Composable
fun KeyCap(
    label: String,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    height: Dp = TerminalTokens.Touch.primary,
    style: TextStyle = TerminalType.keyLabel,
) {
    TerminalButton(
        text = label,
        kind = ButtonKind.SECONDARY,
        onClick = onClick,
        modifier = modifier.semantics { contentDescription = label },
        height = height,
        style = style,
        horizontalPadding = 8.dp,
    )
}

/**
 * 分组的码位：每组 [group] 位，组间留宽缝。已输入的字用朱砂（本屏唯一关键数字），当前位是一条细线。
 */
@Composable
fun CodeSlots(
    value: String,
    length: Int,
    group: Int,
    modifier: Modifier = Modifier,
    slotWidth: Dp = 72.dp,
    slotHeight: Dp = 104.dp,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        for (i in 0 until length) {
            if (i > 0 && i % group == 0) {
                Spacer(Modifier.width(m.scaled(32.dp)))
            } else if (i > 0) {
                Spacer(Modifier.width(m.scaled(8.dp)))
            }
            val ch = value.getOrNull(i)
            val active = i == value.length
            val shape = RoundedCornerShape(m.scaled(TerminalTokens.Radius.tag))
            Box(
                Modifier
                    .size(m.scaled(slotWidth), m.scaled(slotHeight))
                    .clip(shape)
                    .background(c.surfacePanel)
                    .border(
                        m.scaled(if (active) 2.dp else 1.dp),
                        if (active) c.textSecondary else c.lineHairline,
                        shape,
                    ),
                contentAlignment = Alignment.Center,
            ) {
                if (ch != null) Txt(ch.toString(), TerminalType.slot, c.keyFigure, maxLines = 1)
            }
        }
    }
}

enum class LineTone { NEUTRAL, POSITIVE, WARNING, DANGER }

/** 一行说明：圆点（语义色）+ 文字。用于状态与错误提示。 */
@Composable
fun ToneLine(text: String, tone: LineTone, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val dot = when (tone) {
        LineTone.NEUTRAL -> c.textMuted
        LineTone.POSITIVE -> c.statusSuccess
        LineTone.WARNING -> c.statusWarning
        LineTone.DANGER -> c.statusDanger
    }
    val m = LocalTerminalMetrics.current
    Row(modifier.heightIn(min = m.scaled(48.dp)), verticalAlignment = Alignment.CenterVertically) {
        Canvas(Modifier.size(m.scaled(14.dp))) { drawCircle(dot) }
        Spacer(Modifier.width(m.scaled(16.dp)))
        Txt(text, TerminalType.body, c.textSecondary, maxLines = 2)
    }
}

/** 竖向小间距 */
@Composable
fun VGap(size: Dp) = Spacer(Modifier.height(size))

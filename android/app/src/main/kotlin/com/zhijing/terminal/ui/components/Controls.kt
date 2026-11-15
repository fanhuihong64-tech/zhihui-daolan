package com.zhijing.terminal.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.objects.ZjObjectState
import com.zhijing.terminal.ui.objects.ZjSlot
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType

/**
 * 字符键盘：固定 [columns] 列（缺省取最长一行的字数），空位居同宽占位，所以每一行、每一列的键宽都相同，
 * 上一行的列线对得下一行（T17：地址键盘第 3 行只有 9 个字母，原来用 weight 均分整行，键比上一行宽）。
 */
@Composable
fun CharKeypad(
    rows: List<String>,
    onKey: (Char) -> Unit,
    modifier: Modifier = Modifier,
    keyHeight: Dp = TerminalTokens.Touch.primary,
    gap: Dp = TerminalTokens.Space.control,
    enabled: Boolean = true,
    columns: Int = rows.maxOfOrNull { it.length } ?: 0,
) {
    val m = LocalTerminalMetrics.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(m.scaled(gap))) {
        rows.forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(m.scaled(gap))) {
                row.forEach { ch ->
                    KeyCap(ch.toString(), if (enabled) ({ onKey(ch) }) else null, Modifier.weight(1f), keyHeight)
                }
                repeat((columns - row.length).coerceAtLeast(0)) {
                    Spacer(Modifier.weight(1f))
                }
            }
        }
    }
}

/** 键盘键：一颗次按钮（实心胶囊 + 厚度），按下会沉；同尺寸同内边距，列线对得整齐。 */
@Composable
fun KeyCap(
    label: String,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    height: Dp = TerminalTokens.Touch.primary,
    style: TextStyle = TerminalType.keyLabel,
) {
    ZjButton(
        variant = ZjButtonVariant.Secondary,
        onClick = onClick,
        modifier = modifier.semantics { contentDescription = label },
        enabled = onClick != null,
        height = height,
        horizontalPadding = 8.dp,
    ) {
        ZjButtonLabel(label, style)
    }
}

/**
 * 分组的码位：每组 [group] 位，组间留宽缝。已输入的字用朱砂（本屏唯一关键数字），当前位是 2 号描边。
 * 码位比例固定为「宽 + 16」的竖长矩形，宽度还会按可用宽度收窄（横屏左栏在 1280 宽的档位上不够放 12 个 60，
 * 不按可用宽度算会把最后一位挤出栏外——e 档实测）。
 */
@Composable
fun CodeSlots(
    value: String,
    length: Int,
    group: Int,
    modifier: Modifier = Modifier,
    slotWidth: Dp = 72.dp,
    slotStyle: TextStyle = TerminalType.slot,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val gapSmall = m.scaled(TerminalTokens.Space.tight)
    val gapGroup = m.scaled(TerminalTokens.Space.section)
    BoxWithConstraints(modifier) {
        val groups = (length + group - 1) / group
        val gaps = gapSmall * (length - 1) + (gapGroup - gapSmall) * (groups - 1)
        val fit = ((maxWidth - gaps) / length).coerceAtLeast(m.scaled(32.dp))
        val width = minOf(m.scaled(slotWidth), fit)
        val height = width + m.scaled(16.dp)
        Row(verticalAlignment = Alignment.CenterVertically) {
            for (i in 0 until length) {
                if (i > 0 && i % group == 0) {
                    Spacer(Modifier.width(gapGroup))
                } else if (i > 0) {
                    Spacer(Modifier.width(gapSmall))
                }
                val ch = value.getOrNull(i)
                val active = i == value.length
                // 码位是「能放进一个字符」的凹槽：空位虚线、填入后收成细线，当前位亮起
                ZjSlot(
                    id = "code-slot-$i",
                    modifier = Modifier.size(width, height),
                    state = if (active) ZjObjectState.Over else null,
                    filled = ch != null,
                    minHeight = 0.dp,
                    horizontalPadding = 0.dp,
                    verticalPadding = 0.dp,
                ) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        if (ch != null) Txt(ch.toString(), slotStyle, c.keyFigure, maxLines = 1)
                    }
                }
            }
        }
    }
}

/**
 * 返回箭头（24 网格、线宽 2、圆端，与地图上的线性图标同一套画法）。
 * 「返回」按钮统一用它做前置图标：裸文字容易看成标签，加了箭头才像可点的返回。
 */
@Composable
fun BackChevron(size: Dp, color: Color, modifier: Modifier = Modifier) {
    Canvas(modifier.size(size)) {
        val u = this.size.minDimension / 24f
        val stroke = Stroke(width = 2f * u, cap = StrokeCap.Round, join = StrokeJoin.Round)
        val path = Path().apply {
            moveTo(15f * u, 5f * u)
            lineTo(8f * u, 12f * u)
            lineTo(15f * u, 19f * u)
        }
        drawPath(path, color, style = stroke)
    }
}

/**
 * 退格键图标（24 网格、线宽 2、圆端，与返回箭头同一套画法）：窄键放不下「删除」两个字时用它。
 */
@Composable
fun BackspaceGlyph(size: Dp, color: Color, modifier: Modifier = Modifier) {
    Canvas(modifier.size(size)) {
        val u = this.size.minDimension / 24f
        val stroke = Stroke(width = 2f * u, cap = StrokeCap.Round, join = StrokeJoin.Round)
        fun p(x: Float, y: Float) = androidx.compose.ui.geometry.Offset(x * u, y * u)
        fun line(vararg pts: Float) {
            val path = Path().apply {
                moveTo(pts[0] * u, pts[1] * u)
                var i = 2
                while (i < pts.size) {
                    lineTo(pts[i] * u, pts[i + 1] * u)
                    i += 2
                }
            }
            drawPath(path, color, style = stroke)
        }
        line(8f, 5f, 21f, 5f, 21f, 19f, 8f, 19f, 2f, 12f, 8f, 5f)
        line(11f, 9f, 17f, 15f)
        line(17f, 9f, 11f, 15f)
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

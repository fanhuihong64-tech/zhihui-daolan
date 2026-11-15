package com.zhijing.terminal.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.common.BitMatrix
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.ui.objects.ZjCard
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.scaledForUi

@Composable
fun Txt(
    text: String,
    style: TextStyle,
    color: Color,
    modifier: Modifier = Modifier,
    maxLines: Int = Int.MAX_VALUE,
) {
    val uiScale = LocalTerminalMetrics.current.uiScale
    BasicText(
        text = text,
        modifier = modifier,
        style = style.scaledForUi(uiScale).copy(color = color),
        maxLines = maxLines,
        overflow = TextOverflow.Ellipsis,
    )
}

/**
 * 品牌标「径」：与后台同一枚主标（左「彳」墨色、右半晨光渐变、右下终点圆点 + 细环）。
 * 颜色从主题取，深色页上墨色自动变暖白；[markSize] 是标的高度，宽度按 528 : 461 展。
 */
@Composable
fun BrandMark(markSize: Dp, modifier: Modifier = Modifier, description: String? = null) {
    ZjLogoMark(height = markSize, modifier = modifier, description = description)
}

/** 顶栏：左侧「径」主标 + 知径，右侧版本（等宽）。 */
@Composable
fun TerminalHeader(brand: String, trailing: String, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Row(modifier = modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        BrandMark(markSize = m.icon(40.dp))
        Spacer(Modifier.width(m.scaled(16.dp)))
        Txt(brand, TerminalType.item, c.textPrimary)
        Spacer(Modifier.weight(1f))
        Txt(trailing, TerminalType.monoCaption, c.textMuted)
    }
}

enum class StatusTone { POSITIVE, NEUTRAL, MUTED }

/** 状态小签：圆点 + 文字。 */
@Composable
fun StatusTag(text: String, tone: StatusTone, modifier: Modifier = Modifier, onPanel: Boolean = true) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val dot = when (tone) {
        StatusTone.POSITIVE -> c.statusSuccess
        StatusTone.NEUTRAL -> c.textSecondary
        StatusTone.MUTED -> c.textMuted
    }
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(m.scaled(TerminalTokens.Radius.tag)))
            .background(if (onPanel) c.surfacePage else c.surfacePanel)
            .padding(horizontal = m.scaled(16.dp), vertical = m.scaled(8.dp)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Canvas(Modifier.size(m.scaled(12.dp))) { drawCircle(dot) }
        Spacer(Modifier.width(m.scaled(12.dp)))
        Txt(text, TerminalType.label, if (tone == StatusTone.MUTED) c.textMuted else c.textSecondary, maxLines = 1)
    }
}

/**
 * 可点的面板行：一张卡片（微浮起 + 细边，点开看里面）。
 * [onClick] 为 null 时不可点，整行降为弱文字；不可点的入口仍保留卡片外形（位置不跳）。
 */
@Composable
fun EntryRow(
    iconRes: Int,
    title: String,
    description: String,
    status: String,
    tone: StatusTone,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    actionLabel: String? = null,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val enabled = onClick != null
    ZjCard(
        modifier = modifier.fillMaxWidth(),
        onClick = onClick,
        enabled = enabled,
        contentPadding = 24.dp,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Image(
                painter = painterResource(iconRes),
                contentDescription = null,
                colorFilter = ColorFilter.tint(if (enabled) c.textPrimary else c.textMuted),
                modifier = Modifier.size(m.icon(48.dp)),
            )
            Spacer(Modifier.width(m.scaled(28.dp)))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(m.scaled(4.dp))) {
                Txt(title, TerminalType.item, if (enabled) c.textPrimary else c.textSecondary, maxLines = 1)
                Txt(description, TerminalType.label, c.textMuted, maxLines = 2)
            }
            Spacer(Modifier.width(m.scaled(24.dp)))
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(m.scaled(8.dp))) {
                StatusTag(status, tone)
                if (actionLabel != null && enabled) {
                    Txt(actionLabel + "  ›", TerminalType.label, c.textSecondary, maxLines = 1)
                }
            }
        }
    }
}

/** 二维码：白底深码 + 安静区，任何主题下都能扫。 */
@Composable
fun QrCode(content: String, size: Dp, description: String, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val matrix = remember(content) { encodeQr(content) }
    Box(
        modifier = modifier
            .size(size)
            .clip(RoundedCornerShape(TerminalTokens.Radius.control))
            .background(c.qrBackground)
            .padding(size * 0.06f)
            .semantics { contentDescription = description },
    ) {
        Canvas(Modifier.size(size * 0.88f)) {
            val n = matrix.width
            val cell = this.size.minDimension / n
            for (y in 0 until n) {
                for (x in 0 until n) {
                    if (matrix[x, y]) {
                        drawRect(
                            color = c.qrForeground,
                            topLeft = Offset(x * cell, y * cell),
                            size = Size(cell + 0.5f, cell + 0.5f),
                        )
                    }
                }
            }
        }
    }
}

private fun encodeQr(content: String): BitMatrix =
    QRCodeWriter().encode(
        content,
        BarcodeFormat.QR_CODE,
        0,
        0,
        mapOf(
            EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M,
            EncodeHintType.MARGIN to 0,
            EncodeHintType.CHARACTER_SET to "UTF-8",
        ),
    )

/** 信息表的一行：标签（次文字）+ 值（等宽） */
@Composable
fun InfoLine(label: String, value: String, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Row(modifier = modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Txt(label, TerminalType.label, c.textMuted, modifier = Modifier.width(m.scaled(160.dp)), maxLines = 1)
        Txt(value, TerminalType.monoLabel, c.textSecondary, maxLines = 1)
    }
}

package com.zhijing.terminal.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.activation.ActivationUi
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalInfo
import com.zhijing.terminal.versionLine
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.ui.components.QrCode
import com.zhijing.terminal.ui.components.TerminalHeader
import com.zhijing.terminal.ui.components.ToneLine
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.objects.ZjSlot
import com.zhijing.terminal.ui.objects.ZjSurface
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import kotlinx.coroutines.withTimeoutOrNull

/** 剩余时间：「9 分钟」「45 秒」 */
fun remainingLabel(ms: Long): String {
    val s = (ms / 1000).coerceAtLeast(0)
    return if (s >= 60) "${(s + 59) / 60} 分钟" else "$s 秒"
}

/**
 * 激活页：一屏只讲「把这台设备绑到后台」。大二维码与 6 位短码同放在平纸面上，是同一件事的两种办法；
 * 剩余时间用二维码外沿的细进度环和短码下的细线表示，只改绘制进度，不做宽高动画。
 * 状态靠形态：注册中是空凹槽、连不上时码变淡并出现断开记号；没配服务器时不画假码，只给去设置的按钮。
 * 右下「输入后台短码」进反向激活；版本行退到页脚角落。
 */
@Composable
fun DeviceCodeScreen(
    state: ActivationUi,
    info: TerminalInfo,
    nowMs: Long,
    onServerSettings: () -> Unit,
    onUseActivationCode: () -> Unit,
    /** 无字验收用：false 时遮掉标题、说明与状态行，只留名称、码与按钮 */
    showText: Boolean = true,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val waiting = state as? ActivationUi.Waiting
    val fraction = waiting?.let { remainingFraction(it.rotatesAtMs, nowMs) }
    Column(
        Modifier
            .fillMaxSize()
            .background(c.surfacePage)
            .padding(m.edge),
        horizontalAlignment = if (m.layout.isPortraitFamily) Alignment.CenterHorizontally else Alignment.Start,
    ) {
        // 隐藏入口：按住品牌 Logo 5 秒进服务器设置（游客误触几乎不可能）
        TerminalHeader(
            stringResource(R.string.brand_name),
            "",
            modifier = Modifier.pointerInput(Unit) {
                detectTapGestures(onPress = {
                    // 按住满 5 秒（超时未松手）才触发；提前松手或移出都不算
                    if (withTimeoutOrNull(SERVER_SETTINGS_HOLD_MS) { tryAwaitRelease() } == null) onServerSettings()
                })
            },
        )
        if (m.layout.isPortraitFamily) {
            Spacer(Modifier.weight(1f))
            if (showText) {
                Txt(stringResource(R.string.code_title), TerminalType.title, c.textPrimary)
                Spacer(Modifier.height(TerminalTokens.Space.row))
                Txt(subtitleFor(state), TerminalType.body, c.textSecondary)
                Spacer(Modifier.height(TerminalTokens.Space.section))
            }
            ClaimPane(state, fraction, QR_SIZE_PORTRAIT, onServerSettings)
            Spacer(Modifier.height(TerminalTokens.Space.page))
            ShortCodeBlock(state, fraction, Modifier.fillMaxWidth(), centered = true)
            if (showText) {
                Spacer(Modifier.height(TerminalTokens.Space.section))
                StatusLine(state, nowMs)
            }
            Spacer(Modifier.weight(0.8f))
        } else {
            Row(
                Modifier.weight(1f).padding(top = TerminalTokens.Space.section),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ClaimPane(state, fraction, QR_SIZE_LANDSCAPE, onServerSettings)
                Spacer(Modifier.width(TerminalTokens.Space.page * 2))
                Column(
                    Modifier.weight(1f).fillMaxHeight(),
                    verticalArrangement = Arrangement.Center,
                ) {
                    if (showText) {
                        Txt(stringResource(R.string.code_title), TerminalType.title, c.textPrimary)
                        Spacer(Modifier.height(TerminalTokens.Space.row))
                        Txt(subtitleFor(state), TerminalType.body, c.textSecondary)
                        Spacer(Modifier.height(TerminalTokens.Space.page))
                    }
                    ShortCodeBlock(state, fraction, Modifier.fillMaxWidth(), centered = false)
                    if (showText) {
                        Spacer(Modifier.height(TerminalTokens.Space.section))
                        StatusLine(state, nowMs)
                    }
                }
            }
        }
        BottomBar(info, onUseActivationCode, showText)
    }
}

/** 没有二维码可扫时不再教人扫码：如实说在后台输码，或先配服务器 */
@Composable
private fun subtitleFor(state: ActivationUi): String {
    val waiting = state as? ActivationUi.Waiting
    return when {
        state is ActivationUi.NotConfigured -> stringResource(R.string.code_subtitle_not_configured)
        waiting != null && waiting.claimUrl == null -> stringResource(R.string.code_subtitle_no_qr)
        else -> stringResource(R.string.code_subtitle)
    }
}

@Composable
private fun ClaimPane(
    state: ActivationUi,
    fraction: Float?,
    qrSize: Dp,
    onServerSettings: () -> Unit,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val waiting = state as? ActivationUi.Waiting
    val url = waiting?.claimUrl
    val noServer = state is ActivationUi.NotConfigured || (waiting != null && url == null)
    val issue = waiting?.connectionIssue == true
    val outer = qrSize + m.scaled(QR_RING_PADDING) * 2
    ZjSurface(Modifier.size(outer)) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            when {
                noServer -> NoServerPane(qrSize, onServerSettings)
                url != null -> {
                    val alpha = if (issue) ISSUE_ALPHA else 1f
                    Canvas(Modifier.fillMaxSize().graphicsLayer { this.alpha = alpha }) {
                        drawProgressRing(fraction ?: 1f, c.lineHairline, c.textSecondary, m.scaled(2.dp).toPx())
                    }
                    QrCode(
                        url,
                        qrSize,
                        stringResource(R.string.code_qr_desc),
                        Modifier.graphicsLayer { this.alpha = alpha },
                    )
                    if (issue) {
                        // 断开记号骑在进度环顶端：一眼看出环断了，也不像角落的关闭按钮
                        BreakMark(Modifier.align(Alignment.TopCenter), c.statusWarning)
                    }
                }
                // 正在注册 / 重试：码还没领到，用空凹槽表示「这里会有一张码」
                else -> ZjSlot(
                    id = "claim-code-pending",
                    modifier = Modifier.size(qrSize),
                    minHeight = 0.dp,
                    horizontalPadding = 0.dp,
                    verticalPadding = 0.dp,
                ) {}
            }
        }
    }
}

@Composable
private fun NoServerPane(size: Dp, onServerSettings: () -> Unit) {
    val c = LocalTerminalColors.current
    Column(
        Modifier.size(size),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Txt(stringResource(R.string.code_no_qr), TerminalType.body, c.textSecondary, maxLines = 1)
        Spacer(Modifier.height(TerminalTokens.Space.section))
        ZjButton(ZjButtonVariant.Secondary, onServerSettings) {
            ZjButtonLabel(stringResource(R.string.code_server_settings))
        }
    }
}

@Composable
private fun ShortCodeBlock(
    state: ActivationUi,
    fraction: Float?,
    modifier: Modifier,
    centered: Boolean,
) {
    val c = LocalTerminalColors.current
    val waiting = state as? ActivationUi.Waiting
    val issue = waiting?.connectionIssue == true
    val alpha = if (issue) ISSUE_ALPHA else 1f
    val label = stringResource(R.string.code_label)
    Column(
        modifier,
        horizontalAlignment = if (centered) Alignment.CenterHorizontally else Alignment.Start,
    ) {
        Txt(label, TerminalType.label, c.textMuted)
        Spacer(Modifier.height(TerminalTokens.Space.control))
        if (waiting != null) {
            val grouped = waiting.deviceCode.chunked(3).joinToString(" ")
            Txt(
                grouped,
                TerminalType.code,
                c.keyFigure,
                maxLines = 1,
                modifier = Modifier
                    .graphicsLayer { this.alpha = alpha }
                    .semantics { contentDescription = "$label ${waiting.deviceCode.toList().joinToString(" ")}" },
            )
            if (fraction != null) {
                Spacer(Modifier.height(TerminalTokens.Space.section))
                ProgressLine(
                    fraction,
                    Modifier.graphicsLayer { this.alpha = alpha },
                )
            }
        } else {
            EmptyCodeSlots()
        }
    }
}

/** 还没领到码时的 6 个空凹槽（3+3）：形状表示这里会被填上，不用一行说明 */
@Composable
private fun EmptyCodeSlots() {
    val m = LocalTerminalMetrics.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        repeat(6) { i ->
            if (i == 3) {
                Spacer(Modifier.width(m.scaled(TerminalTokens.Space.section)))
            } else if (i > 0) {
                Spacer(Modifier.width(m.scaled(TerminalTokens.Space.tight)))
            }
            ZjSlot(
                id = "code-pending-$i",
                modifier = Modifier.size(m.scaled(56.dp), m.scaled(72.dp)),
                minHeight = 0.dp,
                horizontalPadding = 0.dp,
                verticalPadding = 0.dp,
            ) {}
        }
    }
}

/** 短码下的细进度线：线随剩余时间缩短，只改绘制长度 */
@Composable
private fun ProgressLine(fraction: Float, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Canvas(modifier.width(m.scaled(420.dp)).height(m.scaled(6.dp))) {
        val stroke = size.height
        val start = stroke / 2
        val end = size.width - stroke / 2
        drawLine(c.lineHairline, Offset(start, stroke / 2), Offset(end, stroke / 2), strokeWidth = stroke, cap = StrokeCap.Round)
        val tip = start + (end - start) * fraction.coerceIn(0f, 1f)
        if (tip > start) {
            drawLine(c.textSecondary, Offset(start, stroke / 2), Offset(tip, stroke / 2), strokeWidth = stroke, cap = StrokeCap.Round)
        }
    }
}

/** 二维码外沿的细进度环：360° 一圈从顶部开始，随时间收短 */
private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawProgressRing(
    fraction: Float,
    trackColor: androidx.compose.ui.graphics.Color,
    progressColor: androidx.compose.ui.graphics.Color,
    stroke: Float,
) {
    val inset = stroke / 2
    val ringSize = Size(size.width - stroke, size.height - stroke)
    val style = Stroke(width = stroke, cap = StrokeCap.Round)
    drawArc(
        color = trackColor,
        startAngle = -90f,
        sweepAngle = 360f,
        useCenter = false,
        topLeft = Offset(inset, inset),
        size = ringSize,
        style = style,
    )
    val sweep = 360f * fraction.coerceIn(0f, 1f)
    if (sweep > 0f) {
        drawArc(
            color = progressColor,
            startAngle = -90f,
            sweepAngle = sweep,
            useCenter = false,
            topLeft = Offset(inset, inset),
            size = ringSize,
            style = style,
        )
    }
}

/** 断开记号：两笔圆头短线交叉，长在二维码右上角的静区里，不盖住码 */
@Composable
private fun BreakMark(modifier: Modifier, color: androidx.compose.ui.graphics.Color) {
    val m = LocalTerminalMetrics.current
    Canvas(modifier.size(m.scaled(32.dp))) {
        val u = size.minDimension / 24f
        val stroke = 2f * u
        drawLine(color, Offset(7f * u, 7f * u), Offset(17f * u, 17f * u), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(color, Offset(17f * u, 7f * u), Offset(7f * u, 17f * u), strokeWidth = stroke, cap = StrokeCap.Round)
    }
}

@Composable
private fun StatusLine(state: ActivationUi, nowMs: Long) {
    // 没配服务器时码区已经有一句「还没配好服务器」和设置按钮，不再重复第三遍
    if (state is ActivationUi.NotConfigured) return
    val (text, tone) = when (state) {
        ActivationUi.NotConfigured -> return
        ActivationUi.Registering -> stringResource(R.string.code_registering) to LineTone.NEUTRAL
        is ActivationUi.Waiting -> if (state.connectionIssue) {
            stringResource(R.string.code_connection_issue) to LineTone.WARNING
        } else {
            stringResource(R.string.code_waiting_admin, remainingLabel(state.rotatesAtMs - nowMs)) to LineTone.NEUTRAL
        }
        is ActivationUi.Retrying -> stringResource(R.string.code_retrying, state.reason, remainingLabel(state.retryAtMs - nowMs)) to LineTone.WARNING
        is ActivationUi.Activated -> stringResource(R.string.done_title) to LineTone.POSITIVE
    }
    ToneLine(text, tone)
}

/** 页脚：左边弱色版本行，右边反向激活入口（次按钮） */
@Composable
private fun BottomBar(info: TerminalInfo, onUseActivationCode: () -> Unit, showText: Boolean) {
    val c = LocalTerminalColors.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        if (showText) Txt(info.versionLine(), TerminalType.monoCaption, c.textMuted, maxLines = 1)
        Spacer(Modifier.weight(1f))
        ZjButton(ZjButtonVariant.Secondary, onUseActivationCode) {
            ZjButtonLabel(stringResource(R.string.code_use_activation_code))
        }
    }
}

/** 服务器给码的 TTL 是 10 分钟，终端到期前 1 分钟换码，所以一圈按 9 分钟画 */
private const val CODE_ROTATE_WINDOW_MS = 9 * 60_000L

/** 连接不稳时码仍有效，只压低不隐藏 */
private const val ISSUE_ALPHA = 0.5f

/** 二维码外沿的静区：留到圆环半径大于二维码对角线，环才不会被白底方框切掉 */
private val QR_RING_PADDING = 110.dp

private val QR_SIZE_PORTRAIT = 420.dp
private val QR_SIZE_LANDSCAPE = 400.dp
private const val SERVER_SETTINGS_HOLD_MS = 5_000L

private fun remainingFraction(rotatesAtMs: Long, nowMs: Long): Float =
    ((rotatesAtMs - nowMs).toFloat() / CODE_ROTATE_WINDOW_MS).coerceIn(0f, 1f)

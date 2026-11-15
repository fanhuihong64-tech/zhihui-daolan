package com.zhijing.terminal.ui.screens

import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.withTimeoutOrNull
import com.zhijing.core.activation.ActivationUi
import com.zhijing.hal.NetworkStatus
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalInfo
import com.zhijing.terminal.versionLine
import com.zhijing.terminal.ui.components.InfoLine
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.ui.components.QrCode
import com.zhijing.terminal.ui.components.TerminalHeader
import com.zhijing.terminal.ui.components.ToneLine
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType

/** 剩余时间：「9 分钟」「45 秒」 */
fun remainingLabel(ms: Long): String {
    val s = (ms / 1000).coerceAtLeast(0)
    return if (s >= 60) "${(s + 59) / 60} 分钟" else "$s 秒"
}

/**
 * 设备码页（终端体验设计 §3.1）：超大 8 位设备码（Geist Mono 120，朱砂——本屏唯一的关键数字）、认领二维码、
 * 激活状态与轮换倒计时、本机信息；右下「使用激活码」。设备码来自服务端注册，到期前 1 分钟自动换新。
 */
@Composable
fun DeviceCodeScreen(
    state: ActivationUi,
    network: NetworkStatus,
    info: TerminalInfo,
    nowMs: Long,
    onServerSettings: () -> Unit,
    onUseActivationCode: () -> Unit,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val waiting = state as? ActivationUi.Waiting
    Column(
        Modifier
            .fillMaxSize()
            .background(c.surfacePage)
            .padding(LocalTerminalMetrics.current.edge),
    ) {
        // 隐藏入口：按住品牌 Logo 5 秒进服务器设置（游客误触几乎不可能）
        TerminalHeader(
            stringResource(R.string.brand_name),
            info.versionLine(),
            modifier = Modifier.pointerInput(Unit) {
                detectTapGestures(onPress = {
                    // 按住满 5 秒（超时未松手）才触发；提前松手或移出都不算
                    if (withTimeoutOrNull(SERVER_SETTINGS_HOLD_MS) { tryAwaitRelease() } == null) onServerSettings()
                })
            },
        )
        if (m.layout.isPortraitFamily) {
            Spacer(Modifier.weight(1f))
            Txt(stringResource(R.string.code_title), TerminalType.title, c.textPrimary)
            Spacer(Modifier.height(20.dp))
            Txt(stringResource(R.string.code_subtitle_portrait), TerminalType.body, c.textSecondary)
            Spacer(Modifier.height(72.dp))
            CodeBlock(state, nowMs)
            Spacer(Modifier.height(72.dp))
            Row(verticalAlignment = Alignment.Top) {
                ClaimQr(waiting?.claimUrl, 360.dp)
                Spacer(Modifier.width(48.dp))
                InfoBlock(network, info, Modifier.weight(1f))
            }
            Spacer(Modifier.weight(0.6f))
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                ZjButton(ZjButtonVariant.Secondary, onUseActivationCode) {
                    ZjButtonLabel(stringResource(R.string.code_use_activation_code))
                }
            }
        } else {
            Row(Modifier.weight(1f).padding(top = 40.dp)) {
                Column(Modifier.weight(1.15f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    Txt(stringResource(R.string.code_title), TerminalType.title, c.textPrimary)
                    Spacer(Modifier.height(20.dp))
                    Txt(stringResource(R.string.code_subtitle), TerminalType.body, c.textSecondary)
                    Spacer(Modifier.height(80.dp))
                    CodeBlock(state, nowMs)
                }
                Spacer(Modifier.width(80.dp))
                Column(Modifier.weight(0.85f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    ClaimQr(waiting?.claimUrl, 400.dp)
                    Spacer(Modifier.height(48.dp))
                    InfoBlock(network, info)
                }
            }
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                ZjButton(ZjButtonVariant.Secondary, onUseActivationCode) {
                    ZjButtonLabel(stringResource(R.string.code_use_activation_code))
                }
            }
        }
    }
}

@Composable
private fun CodeBlock(state: ActivationUi, nowMs: Long) {
    val c = LocalTerminalColors.current
    val label = stringResource(R.string.code_label)
    Txt(label, TerminalType.label, c.textMuted)
    Spacer(Modifier.height(12.dp))
    val code = (state as? ActivationUi.Waiting)?.deviceCode
    if (code != null) {
        Txt(
            code.chunked(4).joinToString(" "),
            TerminalType.code,
            c.keyFigure,
            maxLines = 1,
            modifier = Modifier.semantics { contentDescription = "$label ${code.toList().joinToString(" ")}" },
        )
    } else {
        Txt(stringResource(R.string.code_placeholder), TerminalType.code, c.textMuted.copy(alpha = 0.4f), maxLines = 1)
    }
    Spacer(Modifier.height(32.dp))
    val (text, tone) = when (state) {
        ActivationUi.NotConfigured -> stringResource(R.string.code_not_configured) to LineTone.WARNING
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

@Composable
private fun ClaimQr(url: String?, size: androidx.compose.ui.unit.Dp) {
    val c = LocalTerminalColors.current
    if (url != null) {
        QrCode(url, size, stringResource(R.string.code_qr_desc))
    } else {
        // 没有后台地址时不画一个扫了也没用的码，如实说明去哪输入
        Box(Modifier.width(size).height(size / 3), contentAlignment = Alignment.CenterStart) {
            Txt(stringResource(R.string.code_no_qr), TerminalType.label, c.textMuted, maxLines = 2)
        }
    }
}

@Composable
private fun InfoBlock(network: NetworkStatus, info: TerminalInfo, modifier: Modifier = Modifier) {
    val none = stringResource(R.string.info_none)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(16.dp)) {
        InfoLine(stringResource(R.string.info_model), info.model)
        InfoLine(stringResource(R.string.info_resolution), info.resolution)
        InfoLine(stringResource(R.string.info_ip), network.ipv4 ?: none)
        InfoLine(stringResource(R.string.info_android), info.androidRelease)
        InfoLine(stringResource(R.string.info_version), info.versionLine())
    }
}

/** 隐藏入口：按住品牌 Logo 满 5 秒进服务器设置 */
private const val SERVER_SETTINGS_HOLD_MS = 5_000L

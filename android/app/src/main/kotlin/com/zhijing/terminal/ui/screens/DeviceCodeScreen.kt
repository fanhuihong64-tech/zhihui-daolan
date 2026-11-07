package com.zhijing.terminal.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.zhijing.core.activation.ActivationState
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.device.DeviceIdentity
import com.zhijing.hal.NetworkStatus
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalInfo
import com.zhijing.terminal.ui.components.InfoLine
import com.zhijing.terminal.ui.components.QrCode
import com.zhijing.terminal.ui.components.StatusTag
import com.zhijing.terminal.ui.components.StatusTone
import com.zhijing.terminal.ui.components.TerminalHeader
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType

/** 二维码内容：后台 / 手机扫码后按设备码与设备 ID 激活。格式随 M1 设备协议定稿可调整。 */
fun activationUri(identity: DeviceIdentity): String =
    "zhijing://device/activate?code=${identity.deviceCode}&id=${identity.deviceId}"

/**
 * 设备码页（终端体验设计 §3.1）：超大 8 位设备码（Geist Mono 120，朱砂——本屏唯一的关键数字）、二维码、激活状态与本机信息。
 */
@Composable
fun DeviceCodeScreen(
    identity: DeviceIdentity,
    activation: ActivationState,
    network: NetworkStatus,
    info: TerminalInfo,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Column(
        Modifier
            .fillMaxSize()
            .background(c.surfacePage)
            .padding(TerminalTokens.Safe.edge),
    ) {
        TerminalHeader(stringResource(R.string.brand_name), info.appVersion)
        if (m.layout.isPortraitFamily) {
            Spacer(Modifier.weight(1f))
            Txt(stringResource(R.string.code_title), TerminalType.title, c.textPrimary)
            Spacer(Modifier.height(20.dp))
            Txt(stringResource(R.string.code_subtitle_portrait), TerminalType.body, c.textSecondary)
            Spacer(Modifier.height(72.dp))
            CodeBlock(identity, activation)
            Spacer(Modifier.height(72.dp))
            Row(verticalAlignment = Alignment.Top) {
                QrCode(activationUri(identity), 360.dp, stringResource(R.string.code_qr_desc))
                Spacer(Modifier.width(48.dp))
                InfoBlock(identity, network, info, Modifier.weight(1f))
            }
            Spacer(Modifier.weight(0.6f))
        } else {
            Row(Modifier.weight(1f).padding(top = 40.dp)) {
                Column(Modifier.weight(1.15f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    Txt(stringResource(R.string.code_title), TerminalType.title, c.textPrimary)
                    Spacer(Modifier.height(20.dp))
                    Txt(stringResource(R.string.code_subtitle), TerminalType.body, c.textSecondary)
                    Spacer(Modifier.height(80.dp))
                    CodeBlock(identity, activation)
                }
                Spacer(Modifier.width(80.dp))
                Column(Modifier.weight(0.85f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    QrCode(activationUri(identity), 400.dp, stringResource(R.string.code_qr_desc))
                    Spacer(Modifier.height(48.dp))
                    InfoBlock(identity, network, info)
                }
            }
        }
    }
}

@Composable
private fun CodeBlock(identity: DeviceIdentity, activation: ActivationState) {
    val c = LocalTerminalColors.current
    val label = stringResource(R.string.code_label)
    Txt(label, TerminalType.label, c.textMuted)
    Spacer(Modifier.height(12.dp))
    Txt(
        identity.groupedCode,
        TerminalType.code,
        c.keyFigure,
        maxLines = 1,
        modifier = Modifier.semantics { contentDescription = "$label ${identity.deviceCode.toList().joinToString(" ")}" },
    )
    Spacer(Modifier.height(40.dp))
    val (text, tone) = when (activation) {
        ActivationState.Unknown, ActivationState.ServiceUnavailable ->
            stringResource(R.string.code_waiting_service) to StatusTone.NEUTRAL
        ActivationState.Pending -> stringResource(R.string.code_waiting_admin) to StatusTone.NEUTRAL
        is ActivationState.Activated -> stringResource(R.string.code_activated, activation.projectName) to StatusTone.POSITIVE
        is ActivationState.Failed -> stringResource(R.string.code_failed, activation.reason) to StatusTone.MUTED
    }
    StatusTag(text, tone, onPanel = false)
}

@Composable
private fun InfoBlock(identity: DeviceIdentity, network: NetworkStatus, info: TerminalInfo, modifier: Modifier = Modifier) {
    val none = stringResource(R.string.info_none)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(14.dp)) {
        InfoLine(stringResource(R.string.info_model), info.model)
        InfoLine(stringResource(R.string.info_resolution), info.resolution)
        InfoLine(stringResource(R.string.info_ip), network.ipv4 ?: none)
        InfoLine(stringResource(R.string.info_android), info.androidRelease)
        InfoLine(stringResource(R.string.info_version), info.appVersion)
        InfoLine(stringResource(R.string.info_device_id), identity.deviceId.substringBefore('-'))
    }
}

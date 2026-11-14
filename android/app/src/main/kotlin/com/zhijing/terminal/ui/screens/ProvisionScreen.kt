package com.zhijing.terminal.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalInfo
import com.zhijing.terminal.versionLine
import com.zhijing.terminal.provisioning.HotspotState
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.ui.components.QrCode
import com.zhijing.terminal.ui.components.TerminalHeader
import com.zhijing.terminal.ui.components.ToneLine
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.objects.ZjStepDot
import com.zhijing.terminal.ui.objects.ZjStepStatus
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType

/** 扫码配网页：① 连终端热点 ② 打开配网页。终端不打字。 */
@Composable
fun ProvisionScreen(state: HotspotState, info: TerminalInfo, onRetry: () -> Unit, onBack: () -> Unit) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Column(
        Modifier
            .fillMaxSize()
            .background(c.surfacePage)
            .padding(LocalTerminalMetrics.current.edge),
    ) {
        TerminalHeader(stringResource(R.string.brand_name), info.versionLine())
        Spacer(Modifier.weight(1f))
        Txt(stringResource(R.string.net_scan_title), TerminalType.title, c.textPrimary)
        Spacer(Modifier.height(20.dp))
        Txt(stringResource(R.string.prov_subtitle), TerminalType.body, c.textSecondary)
        Spacer(Modifier.height(56.dp))
        val qr: Dp = if (m.layout.isPortraitFamily) 400.dp else 360.dp
        when (state) {
            is HotspotState.Ready -> {
                val steps = @Composable {
                    Step(stringResource(R.string.prov_step1, state.ssid), ZjStepStatus.Current) {
                        QrCode(state.wifiQr, qr, stringResource(R.string.prov_step1_desc))
                    }
                    Spacer(Modifier.width(64.dp).height(48.dp))
                    Step(stringResource(R.string.prov_step2), ZjStepStatus.Todo) {
                        QrCode(state.pageUrl, qr, stringResource(R.string.prov_step2_desc))
                    }
                }
                if (m.layout.isPortraitFamily) Column { steps() } else Row { steps() }
                Spacer(Modifier.height(32.dp))
                Txt(state.pageUrl, TerminalType.monoLabel, c.textMuted, maxLines = 1)
            }
            HotspotState.Idle, HotspotState.Starting -> ToneLine(stringResource(R.string.prov_starting), LineTone.NEUTRAL)
            is HotspotState.Failed -> ToneLine(state.reason, LineTone.DANGER)
            is HotspotState.Submitted -> ToneLine(stringResource(R.string.prov_submitted, state.ssid ?: "—"), LineTone.POSITIVE)
        }
        Spacer(Modifier.weight(1f))
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            ZjButton(ZjButtonVariant.Secondary, onBack) { ZjButtonLabel(stringResource(R.string.ac_back)) }
            if (state is HotspotState.Failed) {
                ZjButton(ZjButtonVariant.Primary, onRetry) { ZjButtonLabel(stringResource(R.string.prov_retry)) }
            }
        }
    }
}

/** 一步：流程记号（正在 / 还没到）+ 说明 + 二维码 */
@Composable
private fun Step(caption: String, status: ZjStepStatus, content: @Composable () -> Unit) {
    val c = LocalTerminalColors.current
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            ZjStepDot(status, diameter = 20.dp)
            Spacer(Modifier.width(12.dp))
            Txt(caption, TerminalType.item, c.textPrimary, maxLines = 2)
        }
        Spacer(Modifier.height(20.dp))
        content()
    }
}

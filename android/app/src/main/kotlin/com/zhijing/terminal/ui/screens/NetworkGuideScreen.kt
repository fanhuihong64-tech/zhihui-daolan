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
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.hal.NetworkStatus
import com.zhijing.hal.Transport
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalInfo
import com.zhijing.terminal.versionLine
import com.zhijing.terminal.ui.components.EntryRow
import com.zhijing.terminal.ui.components.StatusTone
import com.zhijing.terminal.ui.components.TerminalHeader
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType

/** 各入口；为 null 的入口显示为不可点。 */
class NetworkGuideActions(
    val openWifi: (() -> Unit)?,
    val openEthernet: (() -> Unit)?,
    val openCellular: (() -> Unit)?,
    val openScan: (() -> Unit)? = null,
    val checkUsb: (() -> Unit)? = null,
)

/** U 盘配网的当前状态（一行说明 + 语气） */
data class UsbLine(val status: String, val description: String?, val tone: StatusTone)

/**
 * 联网引导页（终端体验设计 §3.1）：五个入口。扫码配网（终端临时热点 + 手机网页）、Wi‑Fi 大键盘、U 盘自动读取；
 * 有线与移动数据跳系统设置。任一方式连上后由上层自动进入设备码页。
 */
@Composable
fun NetworkGuideScreen(
    network: NetworkStatus,
    info: TerminalInfo,
    actions: NetworkGuideActions,
    usb: UsbLine? = null,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val brand = stringResource(R.string.brand_name)
    val footer = "${info.model} · ${info.androidRelease} · ${info.resolution}"

    Column(
        Modifier
            .fillMaxSize()
            .background(c.surfacePage)
            .padding(LocalTerminalMetrics.current.edge),
    ) {
        TerminalHeader(brand, info.versionLine())
        if (m.layout.isPortraitFamily) {
            Spacer(Modifier.weight(1f))
            Heading()
            Spacer(Modifier.height(56.dp))
            Entries(network, actions, usb)
            Spacer(Modifier.height(48.dp))
            Txt(footer, TerminalType.monoCaption, c.textMuted, maxLines = 1)
        } else {
            Row(Modifier.weight(1f).padding(top = 40.dp)) {
                Column(Modifier.weight(0.9f).fillMaxHeight()) {
                    Spacer(Modifier.weight(1f))
                    Heading()
                    Spacer(Modifier.weight(1f))
                    Txt(footer, TerminalType.monoCaption, c.textMuted, maxLines = 1)
                }
                Spacer(Modifier.width(64.dp))
                Column(Modifier.weight(1.1f).fillMaxHeight(), verticalArrangement = Arrangement.Bottom) {
                    Entries(network, actions, usb)
                }
            }
        }
    }
}

@Composable
private fun Heading() {
    val c = LocalTerminalColors.current
    Txt(stringResource(R.string.net_title), TerminalType.display, c.textPrimary)
    Spacer(Modifier.height(20.dp))
    Txt(stringResource(R.string.net_subtitle), TerminalType.body, c.textSecondary)
}

@Composable
private fun Entries(network: NetworkStatus, actions: NetworkGuideActions, usb: UsbLine?) {
    val connected = stringResource(R.string.net_status_connected)
    val notConnected = stringResource(R.string.net_status_not_connected)
    val unavailable = stringResource(R.string.net_status_unavailable)
    val open = stringResource(R.string.net_open_settings)

    fun statusOf(t: Transport) =
        if (network.online && network.transport == t) connected to StatusTone.POSITIVE else notConnected to StatusTone.NEUTRAL

    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        EntryRow(
            iconRes = R.drawable.ic_net_scan,
            title = stringResource(R.string.net_scan_title),
            description = stringResource(R.string.net_scan_desc),
            status = if (actions.openScan != null) stringResource(R.string.net_status_ready) else unavailable,
            tone = if (actions.openScan != null) StatusTone.NEUTRAL else StatusTone.MUTED,
            onClick = actions.openScan,
            actionLabel = stringResource(R.string.net_open),
        )
        val (wifiStatus, wifiTone) = statusOf(Transport.WIFI)
        EntryRow(
            iconRes = R.drawable.ic_net_wifi,
            title = stringResource(R.string.net_wifi_title),
            description = stringResource(R.string.net_wifi_desc),
            status = wifiStatus,
            tone = wifiTone,
            onClick = actions.openWifi,
            actionLabel = stringResource(R.string.net_open),
        )
        val (ethStatus, ethTone) = statusOf(Transport.ETHERNET)
        EntryRow(
            iconRes = R.drawable.ic_net_ethernet,
            title = stringResource(R.string.net_ethernet_title),
            description = stringResource(R.string.net_ethernet_desc),
            status = ethStatus,
            tone = ethTone,
            onClick = actions.openEthernet,
            actionLabel = open,
        )
        val (cellStatus, cellTone) = statusOf(Transport.CELLULAR)
        EntryRow(
            iconRes = R.drawable.ic_net_cellular,
            title = stringResource(R.string.net_cellular_title),
            description = stringResource(R.string.net_cellular_desc),
            status = cellStatus,
            tone = cellTone,
            onClick = actions.openCellular,
            actionLabel = open,
        )
        EntryRow(
            iconRes = R.drawable.ic_net_usb,
            title = stringResource(R.string.net_usb_title),
            description = usb?.description ?: stringResource(R.string.net_usb_desc),
            status = usb?.status ?: unavailable,
            tone = usb?.tone ?: StatusTone.MUTED,
            onClick = actions.checkUsb,
            actionLabel = stringResource(R.string.net_usb_check),
        )
    }
}

package com.zhijing.terminal.ui.screens

import androidx.compose.foundation.Canvas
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalInfo
import com.zhijing.terminal.versionLine
import com.zhijing.terminal.provisioning.WifiNetwork
import com.zhijing.terminal.ui.components.CharKeypad
import com.zhijing.terminal.ui.components.KeyCap
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.ui.components.TerminalHeader
import com.zhijing.terminal.ui.components.ToneLine
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.objects.ZjCard
import com.zhijing.terminal.ui.objects.ZjSlot
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType

/** Wi‑Fi 页的状态（由上层持有） */
data class WifiUi(
    val networks: List<WifiNetwork>,
    val scanNote: String?,
    val selected: String?,
    val password: String,
    val showPassword: Boolean,
    val upper: Boolean,
    val symbols: Boolean,
    val connecting: Boolean,
    val status: Pair<String, LineTone>?,
)

class WifiActions(
    val onSelect: (String) -> Unit,
    val onKey: (Char) -> Unit,
    val onDelete: () -> Unit,
    val onToggleCase: () -> Unit,
    val onToggleSymbols: () -> Unit,
    val onToggleShow: () -> Unit,
    val onConnect: () -> Unit,
    val onOpenSystem: (() -> Unit)?,
    val onBack: () -> Unit,
)

private val LETTERS = listOf("1234567890", "qwertyuiop", "asdfghjkl")
private const val LETTERS_LAST = "zxcvbnm"
private val SYMBOLS = listOf("1234567890", "!@#$%^&*()", "-_=+[]{};:")
private const val SYMBOLS_LAST = "'\",.<>/?~"

/**
 * Wi‑Fi 大键盘连接页（终端体验设计 §3.1）：左 / 上是扫描到的网络，右 / 下是密码框与全键盘（键高 ≥88）。
 */
@Composable
fun WifiScreen(ui: WifiUi, info: TerminalInfo, actions: WifiActions) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Column(
        Modifier
            .fillMaxSize()
            .background(c.surfacePage)
            .padding(LocalTerminalMetrics.current.edge),
    ) {
        TerminalHeader(stringResource(R.string.brand_name), info.versionLine())
        if (m.layout.isPortraitFamily) {
            Spacer(Modifier.height(56.dp))
            Txt(stringResource(R.string.wifi_title), TerminalType.title, c.textPrimary)
            Spacer(Modifier.height(32.dp))
            Networks(ui, actions, maxRows = 4)
            Spacer(Modifier.weight(1f))
            Entry(ui, actions)
            Spacer(Modifier.height(24.dp))
            Keyboard(ui, actions, TerminalTokens.Touch.regular)
        } else {
            Row(Modifier.weight(1f).padding(top = 32.dp)) {
                Column(Modifier.weight(0.8f).fillMaxHeight()) {
                    Txt(stringResource(R.string.wifi_title), TerminalType.title, c.textPrimary)
                    Spacer(Modifier.height(32.dp))
                    Networks(ui, actions, maxRows = 6)
                }
                Spacer(Modifier.width(56.dp))
                Column(Modifier.weight(1.2f).fillMaxHeight(), verticalArrangement = Arrangement.Bottom) {
                    Entry(ui, actions)
                    Spacer(Modifier.height(24.dp))
                    Keyboard(ui, actions, 88.dp)
                }
            }
        }
    }
}

@Composable
private fun Networks(ui: WifiUi, actions: WifiActions, maxRows: Int) {
    val c = LocalTerminalColors.current
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (ui.networks.isEmpty()) {
            ToneLine(ui.scanNote ?: stringResource(R.string.wifi_scanning), LineTone.NEUTRAL)
        }
        ui.networks.take(maxRows).forEach { n ->
            val selected = n.ssid == ui.selected
            ZjCard(
                modifier = Modifier.fillMaxWidth(),
                onClick = { actions.onSelect(n.ssid) },
                selected = selected,
                contentPadding = 28.dp,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SignalBars(n.level)
                    Spacer(Modifier.width(24.dp))
                    Txt(n.ssid, TerminalType.item, c.textPrimary, Modifier.weight(1f), maxLines = 1)
                    if (n.secured) Txt(stringResource(R.string.wifi_secured), TerminalType.label, c.textMuted, maxLines = 1)
                }
            }
        }
        if (actions.onOpenSystem != null) {
            ZjButton(
                ZjButtonVariant.Secondary,
                actions.onOpenSystem,
                height = TerminalTokens.Touch.min,
            ) { ZjButtonLabel(stringResource(R.string.wifi_open_system), TerminalType.label) }
        }
    }
}

@Composable
private fun SignalBars(level: Int) {
    val c = LocalTerminalColors.current
    Canvas(Modifier.size(40.dp, 32.dp)) {
        val w = size.width / 4
        for (i in 0 until 4) {
            val h = size.height * (i + 1) / 4
            drawRoundRect(
                color = if (i < level) c.textSecondary else c.lineHairline,
                topLeft = Offset(i * w + w * 0.15f, size.height - h),
                size = Size(w * 0.7f, h),
                cornerRadius = CornerRadius(w * 0.2f),
            )
        }
    }
}

@Composable
private fun Entry(ui: WifiUi, actions: WifiActions) {
    val c = LocalTerminalColors.current
    val label = ui.selected?.let { stringResource(R.string.wifi_password_for, it) } ?: stringResource(R.string.wifi_pick_first)
    Txt(label, TerminalType.label, c.textMuted, maxLines = 1)
    Spacer(Modifier.height(12.dp))
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        // 密码栏是「能填进去」的凹槽，旁边是能按的「显示/隐藏」按钮
        ZjSlot(
            id = "wifi-password",
            modifier = Modifier.weight(1f),
            filled = ui.password.isNotEmpty(),
            minHeight = TerminalTokens.Touch.regular,
            horizontalPadding = 28.dp,
            verticalPadding = 12.dp,
        ) {
            val shown = if (ui.showPassword) ui.password else "•".repeat(ui.password.length)
            Txt(shown.ifEmpty { " " }, TerminalType.slotSmall, c.textPrimary, maxLines = 1)
        }
        Spacer(Modifier.width(8.dp))
        ZjButton(
            ZjButtonVariant.Secondary,
            actions.onToggleShow,
            height = TerminalTokens.Touch.min,
            horizontalPadding = 20.dp,
        ) { ZjButtonLabel(stringResource(if (ui.showPassword) R.string.wifi_hide else R.string.wifi_show), TerminalType.label) }
    }
    Spacer(Modifier.height(12.dp))
    ui.status?.let { (text, tone) -> ToneLine(text, tone) }
}

@Composable
private fun Keyboard(ui: WifiUi, actions: WifiActions, keyHeight: Dp) {
    val rows = if (ui.symbols) SYMBOLS else LETTERS.map { if (ui.upper) it.uppercase() else it }
    val last = if (ui.symbols) SYMBOLS_LAST else if (ui.upper) LETTERS_LAST.uppercase() else LETTERS_LAST
    val canType = !ui.connecting
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        CharKeypad(rows, actions.onKey, Modifier.fillMaxWidth(), keyHeight = keyHeight, enabled = canType)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            KeyCap(
                stringResource(if (ui.upper) R.string.wifi_lower else R.string.wifi_upper),
                if (canType && !ui.symbols) actions.onToggleCase else null,
                Modifier.weight(1.5f),
                keyHeight,
                TerminalType.item,
            )
            last.forEach { ch -> KeyCap(ch.toString(), if (canType) ({ actions.onKey(ch) }) else null, Modifier.weight(1f), keyHeight) }
            KeyCap(stringResource(R.string.ac_delete), if (canType) actions.onDelete else null, Modifier.weight(1.5f), keyHeight, TerminalType.item)
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            ZjButton(ZjButtonVariant.Secondary, actions.onBack, Modifier.weight(1.2f), height = keyHeight) {
                ZjButtonLabel(stringResource(R.string.ac_back))
            }
            KeyCap(stringResource(if (ui.symbols) R.string.wifi_letters else R.string.wifi_symbols), if (canType) actions.onToggleSymbols else null, Modifier.weight(1.2f), keyHeight, TerminalType.item)
            KeyCap(stringResource(R.string.wifi_space), if (canType) ({ actions.onKey(' ') }) else null, Modifier.weight(2f), keyHeight, TerminalType.item)
            ZjButton(
                ZjButtonVariant.Primary,
                if (canType && ui.selected != null) actions.onConnect else null,
                Modifier.weight(2f),
                enabled = canType && ui.selected != null,
                height = keyHeight,
            ) {
                ZjButtonLabel(stringResource(if (ui.connecting) R.string.wifi_connecting else R.string.wifi_connect))
            }
        }
    }
}

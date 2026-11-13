package com.zhijing.terminal.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalInfo
import com.zhijing.terminal.versionLine
import com.zhijing.terminal.provisioning.WifiNetwork
import com.zhijing.terminal.ui.components.ButtonKind
import com.zhijing.terminal.ui.components.CharKeypad
import com.zhijing.terminal.ui.components.KeyCap
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.ui.components.TerminalButton
import com.zhijing.terminal.ui.components.TerminalHeader
import com.zhijing.terminal.ui.components.ToneLine
import com.zhijing.terminal.ui.components.Txt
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
            val shape = RoundedCornerShape(TerminalTokens.Radius.control)
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 88.dp)
                    .clip(shape)
                    .background(if (selected) c.surfaceRaised else c.surfacePanel)
                    .border(if (selected) 2.dp else 1.dp, if (selected) c.textSecondary else c.lineHairline, shape)
                    .clickable(role = Role.Button) { actions.onSelect(n.ssid) }
                    .padding(horizontal = 28.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SignalBars(n.level)
                Spacer(Modifier.width(24.dp))
                Txt(n.ssid, TerminalType.item, c.textPrimary, Modifier.weight(1f), maxLines = 1)
                if (n.secured) Txt(stringResource(R.string.wifi_secured), TerminalType.label, c.textMuted, maxLines = 1)
            }
        }
        if (actions.onOpenSystem != null) {
            TerminalButton(stringResource(R.string.wifi_open_system), ButtonKind.QUIET, actions.onOpenSystem, height = TerminalTokens.Touch.min, style = TerminalType.label)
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
    val shape = RoundedCornerShape(TerminalTokens.Radius.control)
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = TerminalTokens.Touch.regular)
            .clip(shape)
            .background(c.surfacePanel)
            .border(1.dp, c.lineHairline, shape)
            .padding(start = 28.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val shown = if (ui.showPassword) ui.password else "•".repeat(ui.password.length)
        Box(Modifier.weight(1f)) {
            Txt(shown.ifEmpty { " " }, TerminalType.slotSmall, c.textPrimary, maxLines = 1)
        }
        TerminalButton(
            stringResource(if (ui.showPassword) R.string.wifi_hide else R.string.wifi_show),
            ButtonKind.QUIET,
            actions.onToggleShow,
            height = TerminalTokens.Touch.min,
            style = TerminalType.label,
        )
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
            TerminalButton(stringResource(R.string.ac_back), ButtonKind.QUIET, actions.onBack, Modifier.weight(1.2f), keyHeight)
            KeyCap(stringResource(if (ui.symbols) R.string.wifi_letters else R.string.wifi_symbols), if (canType) actions.onToggleSymbols else null, Modifier.weight(1.2f), keyHeight, TerminalType.item)
            KeyCap(stringResource(R.string.wifi_space), if (canType) ({ actions.onKey(' ') }) else null, Modifier.weight(2f), keyHeight, TerminalType.item)
            TerminalButton(
                stringResource(if (ui.connecting) R.string.wifi_connecting else R.string.wifi_connect),
                ButtonKind.PRIMARY,
                if (canType && ui.selected != null) actions.onConnect else null,
                Modifier.weight(2f),
                keyHeight,
            )
        }
    }
}

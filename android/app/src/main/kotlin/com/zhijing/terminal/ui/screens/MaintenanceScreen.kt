package com.zhijing.terminal.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalInfo
import com.zhijing.terminal.versionLine
import com.zhijing.terminal.ui.components.ButtonKind
import com.zhijing.terminal.ui.components.CharKeypad
import com.zhijing.terminal.ui.components.CodeSlots
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.ui.components.TerminalButton
import com.zhijing.terminal.ui.components.TerminalHeader
import com.zhijing.terminal.ui.components.ToneLine
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.TerminalType

class MaintenanceActions(
    val onDigit: (Char) -> Unit,
    val onDelete: () -> Unit,
    val onUnlock: () -> Unit,
    val onWifi: () -> Unit,
    val onSystemSettings: () -> Unit,
    val onExitKiosk: () -> Unit,
    val onClose: () -> Unit,
    /** 刷新内容：按后台期望版本对账，打开下载 / 刷新进度页；没有激活（不能对账）时为 null */
    val onRefreshContent: (() -> Unit)? = null,
)

/**
 * 隐藏维护页（四角手势进入）：先验本地维护密码（占位，后台下发维护码随后续版本），通过后是刷新内容（已激活时）、Wi‑Fi、系统设置、退出锁定。
 */
@Composable
fun MaintenanceScreen(
    pinConfigured: Boolean,
    pin: String,
    unlocked: Boolean,
    wrongPin: Boolean,
    deviceOwner: Boolean,
    info: TerminalInfo,
    actions: MaintenanceActions,
) {
    val c = LocalTerminalColors.current
    Column(
        Modifier
            .fillMaxSize()
            .background(c.surfacePage)
            .padding(TerminalTokens.Safe.edge),
    ) {
        TerminalHeader(stringResource(R.string.brand_name), info.versionLine())
        Spacer(Modifier.weight(1f))
        Txt(stringResource(R.string.mt_title), TerminalType.title, c.textPrimary)
        Spacer(Modifier.height(40.dp))
        Column(Modifier.widthIn(max = 720.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            when {
                !pinConfigured -> {
                    ToneLine(stringResource(R.string.mt_no_pin), LineTone.WARNING)
                    TerminalButton(stringResource(R.string.mt_close), ButtonKind.SECONDARY, actions.onClose, Modifier.fillMaxWidth())
                }
                !unlocked -> {
                    CodeSlots(pin.map { '•' }.joinToString(""), 6, 6, slotWidth = 88.dp, slotHeight = 104.dp)
                    ToneLine(stringResource(if (wrongPin) R.string.mt_wrong_pin else R.string.mt_enter_pin), if (wrongPin) LineTone.DANGER else LineTone.NEUTRAL)
                    CharKeypad(listOf("123", "456", "789"), actions.onDigit, Modifier.fillMaxWidth())
                    androidx.compose.foundation.layout.Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        TerminalButton(stringResource(R.string.mt_close), ButtonKind.QUIET, actions.onClose, Modifier.weight(1f), TerminalTokens.Touch.primary)
                        TerminalButton("0", ButtonKind.SECONDARY, { actions.onDigit('0') }, Modifier.weight(1f), TerminalTokens.Touch.primary, TerminalType.keyLabel)
                        TerminalButton(stringResource(R.string.ac_delete), ButtonKind.SECONDARY, actions.onDelete, Modifier.weight(1f), TerminalTokens.Touch.primary)
                    }
                    TerminalButton(stringResource(R.string.mt_unlock), ButtonKind.PRIMARY, if (pin.length >= 4) actions.onUnlock else null, Modifier.fillMaxWidth())
                }
                else -> {
                    actions.onRefreshContent?.let {
                        TerminalButton(stringResource(R.string.mt_refresh_content), ButtonKind.SECONDARY, it, Modifier.fillMaxWidth())
                    }
                    TerminalButton(stringResource(R.string.wifi_title), ButtonKind.SECONDARY, actions.onWifi, Modifier.fillMaxWidth())
                    TerminalButton(stringResource(R.string.mt_system_settings), ButtonKind.SECONDARY, actions.onSystemSettings, Modifier.fillMaxWidth())
                    TerminalButton(stringResource(R.string.mt_exit_kiosk), ButtonKind.SECONDARY, actions.onExitKiosk, Modifier.fillMaxWidth())
                    if (!deviceOwner) ToneLine(stringResource(R.string.mt_not_owner), LineTone.WARNING)
                    TerminalButton(stringResource(R.string.mt_close), ButtonKind.PRIMARY, actions.onClose, Modifier.fillMaxWidth())
                }
            }
        }
        Spacer(Modifier.weight(1f))
    }
}

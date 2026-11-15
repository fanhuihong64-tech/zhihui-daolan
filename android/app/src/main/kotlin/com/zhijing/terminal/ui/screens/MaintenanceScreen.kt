package com.zhijing.terminal.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.notice.RolloutNoticeView
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalInfo
import com.zhijing.terminal.versionLine
import com.zhijing.terminal.ui.components.BackChevron
import com.zhijing.terminal.ui.components.CharKeypad
import com.zhijing.terminal.ui.components.CodeSlots
import com.zhijing.terminal.ui.components.InfoLine
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.ui.components.TerminalHeader
import com.zhijing.terminal.ui.components.ToneLine
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType

class MaintenanceActions(
    val onDigit: (Char) -> Unit,
    val onDelete: () -> Unit,
    val onUnlock: () -> Unit,
    val onWifi: () -> Unit,
    val onSystemSettings: () -> Unit,
    val onExitKiosk: () -> Unit,
    val onClose: () -> Unit,
    /** 进服务器设置（隐藏入口：维护页解锁后点「服务器地址」按钮；先过维护密码） */
    val onServerSettings: () -> Unit,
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
    /** 下发提示（B3-5）：安静下发（设备层小差分）只在这页显示，不打扰游客；未解锁时不显示 */
    rolloutNotice: RolloutNoticeView? = null,
) {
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
            Spacer(Modifier.weight(1f))
            Txt(stringResource(R.string.mt_title), TerminalType.title, c.textPrimary)
            Spacer(Modifier.height(40.dp))
            Column(Modifier.widthIn(max = 720.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Status(pinConfigured, unlocked, wrongPin, deviceOwner)
                if (unlocked) RolloutLine(rolloutNotice)
                Controls(pinConfigured, pin, unlocked, actions)
            }
            Spacer(Modifier.weight(1f))
        } else {
            // 横屏：左边标题、状态与本机版本，右边密码键盘或维护操作，键盘不挤出屏幕
            Row(Modifier.weight(1f).padding(top = 40.dp)) {
                Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    Txt(stringResource(R.string.mt_title), TerminalType.title, c.textPrimary)
                    Spacer(Modifier.height(24.dp))
                    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        Status(pinConfigured, unlocked, wrongPin, deviceOwner)
                        if (unlocked) RolloutLine(rolloutNotice)
                    }
                    Spacer(Modifier.height(48.dp))
                    InfoLine(stringResource(R.string.info_version), info.versionLine())
                }
                Spacer(Modifier.width(64.dp))
                Column(
                    Modifier.weight(1f).fillMaxHeight(),
                    verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
                ) {
                    Controls(pinConfigured, pin, unlocked, actions)
                }
            }
        }
    }
}

/** 状态说明：没设密码、输密码、密码不对、不是 Device Owner */
@Composable
private fun Status(pinConfigured: Boolean, unlocked: Boolean, wrongPin: Boolean, deviceOwner: Boolean) {
    when {
        !pinConfigured -> ToneLine(stringResource(R.string.mt_no_pin), LineTone.WARNING)
        !unlocked -> ToneLine(
            stringResource(if (wrongPin) R.string.mt_wrong_pin else R.string.mt_enter_pin),
            if (wrongPin) LineTone.DANGER else LineTone.NEUTRAL,
        )
        !deviceOwner -> ToneLine(stringResource(R.string.mt_not_owner), LineTone.WARNING)
    }
}

/** 下发提示一行：更新中带百分比、等空闲、已更新、失败原因（quiet 的下发只有这里看得到） */
@Composable
private fun RolloutLine(notice: RolloutNoticeView?) {
    if (notice == null) return
    val label = notice.versionLabel
    val text = when (notice) {
        is RolloutNoticeView.Downloading -> listOfNotNull(
            if (label.isNullOrEmpty()) {
                stringResource(R.string.mt_rollout_updating_plain)
            } else {
                stringResource(R.string.mt_rollout_updating, label)
            },
            notice.percent?.let { stringResource(R.string.mt_rollout_percent, it) },
        ).joinToString(" ")
        is RolloutNoticeView.Ready -> stringResource(R.string.mt_rollout_ready)
        is RolloutNoticeView.Done -> stringResource(R.string.mt_rollout_done, label.orEmpty())
        is RolloutNoticeView.Failed -> stringResource(R.string.mt_rollout_failed, errorText(notice.errorKey))
    }
    ToneLine(text, if (notice is RolloutNoticeView.Failed) LineTone.WARNING else LineTone.NEUTRAL)
}

/** 密码键盘（未解锁）或维护操作（已解锁）；调用方给出纵向间距 */
@Composable
private fun Controls(pinConfigured: Boolean, pin: String, unlocked: Boolean, actions: MaintenanceActions) {
    when {
        !pinConfigured -> ZjButton(ZjButtonVariant.Secondary, actions.onClose, Modifier.fillMaxWidth()) {
            ZjButtonLabel(stringResource(R.string.mt_close))
        }
        !unlocked -> {
            CodeSlots(pin.map { '•' }.joinToString(""), 6, 6, slotWidth = 88.dp)
            CharKeypad(listOf("123", "456", "789"), actions.onDigit, Modifier.fillMaxWidth(), columns = 3)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(TerminalTokens.Space.control)) {
                ZjButton(
                    ZjButtonVariant.Secondary,
                    actions.onClose,
                    Modifier.weight(1f),
                    height = TerminalTokens.Touch.primary,
                    contentSpacing = 8.dp,
                ) {
                    BackChevron(32.dp, LocalTerminalColors.current.textPrimary)
                    ZjButtonLabel(stringResource(R.string.mt_close))
                }
                ZjButton(ZjButtonVariant.Secondary, { actions.onDigit('0') }, Modifier.weight(1f), height = TerminalTokens.Touch.primary) {
                    ZjButtonLabel("0", TerminalType.keyLabel)
                }
                ZjButton(ZjButtonVariant.Secondary, actions.onDelete, Modifier.weight(1f), height = TerminalTokens.Touch.primary) {
                    ZjButtonLabel(stringResource(R.string.ac_delete))
                }
            }
            ZjButton(
                ZjButtonVariant.Primary,
                if (pin.length >= 4) actions.onUnlock else null,
                Modifier.fillMaxWidth(),
                enabled = pin.length >= 4,
            ) { ZjButtonLabel(stringResource(R.string.mt_unlock)) }
        }
        else -> {
            ZjButton(ZjButtonVariant.Secondary, actions.onServerSettings, Modifier.fillMaxWidth()) {
                ZjButtonLabel(stringResource(R.string.ss_title))
            }
            actions.onRefreshContent?.let {
                ZjButton(ZjButtonVariant.Secondary, it, Modifier.fillMaxWidth()) {
                    ZjButtonLabel(stringResource(R.string.mt_refresh_content))
                }
            }
            ZjButton(ZjButtonVariant.Secondary, actions.onWifi, Modifier.fillMaxWidth()) {
                ZjButtonLabel(stringResource(R.string.wifi_title))
            }
            ZjButton(ZjButtonVariant.Secondary, actions.onSystemSettings, Modifier.fillMaxWidth()) {
                ZjButtonLabel(stringResource(R.string.mt_system_settings))
            }
            ZjButton(ZjButtonVariant.Secondary, actions.onExitKiosk, Modifier.fillMaxWidth()) {
                ZjButtonLabel(stringResource(R.string.mt_exit_kiosk))
            }
            ZjButton(ZjButtonVariant.Primary, actions.onClose, Modifier.fillMaxWidth()) {
                ZjButtonLabel(stringResource(R.string.mt_close))
            }
        }
    }
}

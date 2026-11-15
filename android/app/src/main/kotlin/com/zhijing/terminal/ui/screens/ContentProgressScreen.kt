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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.zhijing.core.content.ContentSyncPhase
import com.zhijing.core.content.ContentSyncProgress
import com.zhijing.core.content.RefreshResult
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalInfo
import com.zhijing.terminal.versionLine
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
import java.util.Locale
import kotlin.math.roundToInt

/**
 * 下载 / 刷新内容进度页（墨白）：总进度百分比（朱砂——本屏唯一的关键数字）、一条细进度条、阶段说明；
 * 右侧（竖屏在下方）当前文件、已下载、速度、剩余时间、逐文件校验计数。
 *
 * 出现时机：终端还没有导览内容而正在下载首个版本时代替「已激活」页；维护页「刷新内容」打开（[onClose] 非空，有返回按钮）。
 * 有内容时后台推来的更新在后台静默进行（游客照常使用，切换时主界面热重载），不弹本页。
 *
 * @param progress 进度快照；null 表示还没有开始（显示「检查」）
 * @param hasContent 终端当前是否有可用内容（决定失败文案：「当前内容照常可用」或「从已下部分继续」）
 */
@Composable
fun ContentProgressScreen(
    progress: ContentSyncProgress?,
    hasContent: Boolean,
    info: TerminalInfo,
    onClose: (() -> Unit)?,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val p = progress ?: ContentSyncProgress(ContentSyncPhase.CHECKING)
    Column(
        Modifier
            .fillMaxSize()
            .background(c.surfacePage)
            .padding(LocalTerminalMetrics.current.edge),
    ) {
        TerminalHeader(stringResource(R.string.brand_name), info.versionLine())
        if (m.layout.isPortraitFamily) {
            Spacer(Modifier.weight(1f))
            Headline(p, hasContent)
            Spacer(Modifier.height(64.dp))
            Details(p)
            Spacer(Modifier.weight(1f))
            Actions(onClose)
        } else {
            Row(Modifier.weight(1f).padding(top = 40.dp)) {
                Column(Modifier.weight(1.15f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    Headline(p, hasContent)
                }
                Spacer(Modifier.width(80.dp))
                Column(Modifier.weight(0.85f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    Details(p)
                    Spacer(Modifier.height(48.dp))
                    Actions(onClose)
                }
            }
        }
    }
}

@Composable
private fun Headline(p: ContentSyncProgress, hasContent: Boolean) {
    val c = LocalTerminalColors.current
    val pct = (p.fraction * 100).roundToInt().coerceIn(0, 100)
    Txt(stringResource(R.string.cs_title), TerminalType.title, c.textPrimary)
    Spacer(Modifier.height(32.dp))
    // 百分比：失败时不显示数字（避免「0%」误读成没下过），只留说明
    if (p.phase != ContentSyncPhase.FAILED) {
        Txt("$pct%", TerminalType.code, c.keyFigure, maxLines = 1)
        Spacer(Modifier.height(24.dp))
    }
    ProgressTrack(p.fraction, pct, Modifier.widthIn(max = 880.dp).fillMaxWidth())
    Spacer(Modifier.height(32.dp))
    val (text, tone) = statusLine(p, hasContent)
    ToneLine(text, tone)
}

/** 细进度条：发丝线底 + 主文字色填充（朱砂只给百分比数字） */
@Composable
private fun ProgressTrack(fraction: Float, pct: Int, modifier: Modifier) {
    val c = LocalTerminalColors.current
    val desc = stringResource(R.string.cs_progress_desc, pct)
    Box(
        modifier
            .height(8.dp)
            .background(c.lineHairline)
            .semantics {
                contentDescription = desc
                progressBarRangeInfo = ProgressBarRangeInfo(fraction.coerceIn(0f, 1f), 0f..1f)
            },
    ) {
        Box(
            Modifier
                .fillMaxHeight()
                .fillMaxWidth(fraction.coerceIn(0f, 1f))
                .background(c.textPrimary),
        )
    }
}

@Composable
private fun statusLine(p: ContentSyncProgress, hasContent: Boolean): Pair<String, LineTone> = when (p.phase) {
    ContentSyncPhase.CHECKING -> when (p.refresh) {
        RefreshResult.UPDATE_COMING -> stringResource(R.string.cs_coming) to LineTone.NEUTRAL
        RefreshResult.QUEUED -> stringResource(R.string.cs_queued) to LineTone.NEUTRAL
        else -> stringResource(R.string.cs_checking) to LineTone.NEUTRAL
    }
    ContentSyncPhase.DOWNLOADING -> stringResource(R.string.cs_downloading) to LineTone.NEUTRAL
    ContentSyncPhase.RETRYING -> stringResource(R.string.cs_retrying, p.attempt, remainingLabel(p.retryInMs ?: 0)) to LineTone.WARNING
    ContentSyncPhase.VERIFYING -> stringResource(R.string.cs_verifying) to LineTone.NEUTRAL
    ContentSyncPhase.WAITING_IDLE -> stringResource(R.string.cs_waiting_idle) to LineTone.NEUTRAL
    ContentSyncPhase.SWITCHING -> stringResource(R.string.cs_switching) to LineTone.NEUTRAL
    ContentSyncPhase.SUCCEEDED -> when (p.refresh) {
        RefreshResult.UP_TO_DATE -> stringResource(R.string.cs_done_current) to LineTone.POSITIVE
        RefreshResult.NO_RELEASE -> stringResource(R.string.cs_done_no_release) to LineTone.NEUTRAL
        else -> stringResource(R.string.cs_done_updated, p.releaseSeq ?: 0L) to LineTone.POSITIVE
    }
    ContentSyncPhase.FAILED -> stringResource(
        if (hasContent) R.string.cs_failed_keep else R.string.cs_failed_first,
        errorText(p.errorKey),
    ) to LineTone.DANGER
}

/** 失败错误键 → 人话（维护页的安静下发也用同一套，别两处各写一份） */
@Composable
internal fun errorText(key: String?): String = when (key) {
    "DOWNLOAD_FAILED" -> stringResource(R.string.cs_err_download)
    "DISK_FULL" -> stringResource(R.string.cs_err_disk)
    "HASH_MISMATCH", "FILE_MISSING", "PACKAGE_INVALID", "PACKAGE_UNREADABLE" -> stringResource(R.string.cs_err_hash)
    "SWITCH_FAILED" -> stringResource(R.string.cs_err_switch)
    "KEY_UNKNOWN", "SIGNATURE_INVALID" -> stringResource(R.string.cs_err_key)
    "reconcile_failed" -> stringResource(R.string.cs_err_reconcile)
    "SUPERSEDED" -> stringResource(R.string.cs_err_superseded)
    else -> key ?: "—"
}

@Composable
private fun Details(p: ContentSyncProgress) {
    val none = stringResource(R.string.info_none)
    val estimating = stringResource(R.string.cs_estimating)
    val downloading = p.phase == ContentSyncPhase.DOWNLOADING
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        InfoLine(stringResource(R.string.cs_label_file), p.currentFile ?: none)
        InfoLine(stringResource(R.string.cs_label_bytes), if (p.total > 0) "${mb(p.bytes)} / ${mb(p.total)}" else none)
        InfoLine(
            stringResource(R.string.cs_label_speed),
            when (val bps = p.bytesPerSecond) {
                null -> if (downloading) estimating else none
                else -> "${mb(bps)}/s"
            },
        )
        InfoLine(
            stringResource(R.string.cs_label_eta),
            when (val left = p.remainingSeconds) {
                null -> if (downloading) estimating else none
                else -> remainingLabel(left * 1000)
            },
        )
        InfoLine(
            stringResource(R.string.cs_label_files),
            if (p.filesTotal > 0) stringResource(R.string.cs_files_value, p.filesChecked, p.filesTotal) else none,
        )
    }
}

@Composable
private fun Actions(onClose: (() -> Unit)?) {
    if (onClose == null) return
    ZjButton(
        ZjButtonVariant.Secondary,
        onClose,
        Modifier.widthIn(max = 720.dp).fillMaxWidth(),
    ) { ZjButtonLabel(stringResource(R.string.cs_close)) }
}

/** 字节 → 「12.3 MB」（1 MB 以下显示 KB） */
private fun mb(bytes: Long): String = when {
    bytes >= 1024L * 1024L -> String.format(Locale.ROOT, "%.1f MB", bytes / 1024.0 / 1024.0)
    else -> String.format(Locale.ROOT, "%.0f KB", bytes / 1024.0)
}

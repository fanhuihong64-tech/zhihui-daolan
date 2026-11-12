package com.zhijing.terminal.assist

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.assist.AssistCenter
import com.zhijing.core.assist.AssistDestination
import com.zhijing.core.assist.AssistPhase
import com.zhijing.core.assist.AssistPhones
import com.zhijing.core.assist.AssistView
import com.zhijing.core.content.GuideContent
import com.zhijing.core.design.TerminalScale
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.generated.pkg.PackageAssist
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.core.generated.protocol.AssistHandling
import com.zhijing.core.generated.protocol.AssistReason
import com.zhijing.core.generated.protocol.AssistStatus
import com.zhijing.terminal.assist.call.AssistCallCloser
import com.zhijing.terminal.assist.call.AssistCallHub
import com.zhijing.terminal.assist.call.AssistCallOverlay
import com.zhijing.terminal.guide.GuideMode
import com.zhijing.terminal.guide.GuideSession
import com.zhijing.terminal.guide.LocalNarration
import com.zhijing.terminal.guide.Pressable
import com.zhijing.terminal.ui.components.ButtonKind
import com.zhijing.terminal.ui.components.TerminalButton
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjMono
import kotlinx.coroutines.delay

/**
 * 导览上的求助层（GuideHost 里只加这一处接线）：求助入口 + 选原因 + 已通知 / 排队页。
 *
 * 入口位置（第七件·6）：导览界面在场时入口嵌在顶栏工具区（[AssistBarButton]，全应用一处、不浮动、不挡内容），
 * 本层不再画悬浮按钮；导览界面不在场（待机播放画面）时退回旧的左下常驻按钮（[embeddedButton] = false）。
 * 求助页盖在导览（含屏保）之上，直到游客关掉、后台标为已解决 / 误报，或超时无人理会。
 * 朱砂（keyFigure）只用在求助按钮、选中的原因与紧急电话上。
 * 「选原因页开着」的状态由宿主持有：顶栏按钮与本层要共用它。
 */
@Composable
fun BoxScope.AssistLayer(
    content: GuideContent,
    session: GuideSession,
    center: AssistCenter,
    choosing: Boolean,
    onChoosingChange: (Boolean) -> Unit,
    embeddedButton: Boolean = false,
) {
    val view by center.view.collectAsState()
    val online by center.online.collectAsState()
    val s = AssistStrings.of(session.lang)
    if (!embeddedButton && session.mode != GuideMode.ATTRACT && view == null && !choosing) {
        AssistButton(s.button, content, Modifier.align(Alignment.BottomStart)) { onChoosingChange(true) }
    }
    when {
        view != null -> AssistStatusPage(content, session, view!!, online, s, onClose = { center.dismiss() }, onGo = { poi ->
            center.dismiss()
            session.startNav(listOf(poi.id), tour = false)
        })
        choosing -> AssistReasonPage(s, onCancel = { onChoosingChange(false) }) { reason ->
            onChoosingChange(false)
            center.raise(reason, session.lang)
        }
    }
    // 关掉选原因页：游客走开（导览闲置回首页）时一并收起
    LaunchedEffect(session.mode, session.isClean) {
        if (session.mode == GuideMode.ATTRACT) onChoosingChange(false)
    }
    // 通话：右上角「通话中」标识与管理员画面；求助页关掉或单子已解决 / 误报时挂断
    AssistCallHub.current?.let { call ->
        AssistCallOverlay(call, session.lang)
        AssistCallCloser(call, view)
    }
}

/**
 * 顶栏工具区里的求助按钮（第七件·6）：与语言、常用语、大字同高（Touch.min）、同区，
 * 在导览的每个模式下都长在顶栏里，不浮动、不遮挡任何页面内容。
 */
@Composable
fun AssistBarButton(session: GuideSession, onClick: () -> Unit) {
    val c = LocalTerminalColors.current
    val s = AssistStrings.of(session.lang)
    val shape = RoundedCornerShape(TerminalTokens.Radius.control)
    Pressable(
        onClick = onClick,
        modifier = Modifier
            .height(TerminalTokens.Touch.min)
            .border(2.dp, c.keyFigure, shape),
        fill = c.surfacePanel,
        border = false,
        description = s.button,
    ) {
        Txt(s.button, TerminalType.label, c.keyFigure, Modifier.padding(horizontal = 24.dp), maxLines = 1)
    }
}

/** 求助按钮离屏幕下沿的距离：设备位填了尺寸与离地高度时抬到低位操作带（离地 ≥ 400 mm）以内，否则贴底留安全边 */
@Composable
private fun reachBottomPadding(content: GuideContent): Dp {
    val m = LocalTerminalMetrics.current
    val band = if (content.custom.a11y.reachBand) TerminalScale.reachBand(m.widthPx, m.heightPx, content.diagonalInches, content.bottomHeightMm) else null
    val edge = LocalTerminalMetrics.current.edge
    val low = band?.second ?: return edge
    val px = m.heightPx * (1f - low)
    val dp = with(LocalDensity.current) { px.toDp() }
    return if (dp > edge) dp else edge
}

@Composable
private fun AssistButton(label: String, content: GuideContent, modifier: Modifier, onClick: () -> Unit) {
    val c = LocalTerminalColors.current
    val shape = RoundedCornerShape(TerminalTokens.Radius.control)
    Pressable(
        onClick = onClick,
        modifier = modifier
            .padding(start = LocalTerminalMetrics.current.edge, bottom = reachBottomPadding(content))
            .heightIn(min = TerminalTokens.Touch.primary)
            .widthIn(min = 220.dp)
            .border(2.dp, c.keyFigure, shape),
        fill = c.surfacePanel,
        border = false,
        description = label,
    ) {
        Txt(label, TerminalType.title, c.keyFigure, Modifier.padding(horizontal = 40.dp), maxLines = 1)
    }
}

@Composable
private fun AssistScaffold(body: @Composable () -> Unit) {
    val c = LocalTerminalColors.current
    Box(
        Modifier
            .fillMaxSize()
            .background(c.surfacePage)
            // 吃掉点击，不让下面的导览收到
            .clickable(remember { MutableInteractionSource() }, null) {},
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            Modifier
                .widthIn(max = 1200.dp)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(LocalTerminalMetrics.current.edge),
        ) { body() }
    }
}

@Composable
fun AssistReasonPage(s: AssistStrings, onCancel: () -> Unit, onSend: (AssistReason) -> Unit) {
    val c = LocalTerminalColors.current
    var picked by remember { mutableStateOf<AssistReason?>(null) }
    AssistScaffold {
        Spacer(Modifier.height(48.dp))
        Txt(s.chooseTitle, TerminalType.display, c.textPrimary)
        Spacer(Modifier.height(48.dp))
        val reasons = listOf(AssistReason.UNWELL, AssistReason.DIRECTIONS, AssistReason.LOST, AssistReason.OTHER)
        reasons.chunked(2).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                row.forEach { r ->
                    val selected = picked == r
                    val shape = RoundedCornerShape(TerminalTokens.Radius.panel)
                    Pressable(
                        onClick = { picked = r },
                        modifier = Modifier
                            .weight(1f)
                            .height(200.dp)
                            .then(if (selected) Modifier.border(3.dp, c.keyFigure, shape) else Modifier),
                        fill = c.surfacePanel,
                        radius = TerminalTokens.Radius.panel,
                        border = !selected,
                        description = s.reasons.getValue(r),
                    ) {
                        Txt(s.reasons.getValue(r), TerminalType.title, if (selected) c.keyFigure else c.textPrimary, Modifier.padding(horizontal = 24.dp), maxLines = 2)
                    }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
        Spacer(Modifier.height(24.dp))
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TerminalButton(s.cancel, ButtonKind.QUIET, onCancel, height = TerminalTokens.Touch.primary)
            Spacer(Modifier.weight(1f))
            TerminalButton(
                s.confirm,
                ButtonKind.PRIMARY,
                picked?.let { r -> { onSend(r) } },
                height = TerminalTokens.Touch.primary,
                style = TerminalType.title,
                horizontalPadding = 56.dp,
            )
        }
    }
}

/** 屏上要显示的电话与它们的说明（急救 / 景区救援） */
fun assistPhoneRows(assist: PackageAssist?, reason: AssistReason, online: Boolean, s: AssistStrings): List<Pair<String, String>> {
    val emergency = assist?.emergencyPhone?.takeIf { it.isNotEmpty() } ?: AssistPhones.EMERGENCY
    return AssistPhones.phonesFor(assist, reason, online).map { phone -> (if (phone == emergency) s.emergencyLabel else s.rescueLabel) to phone }
}

/** 最近服务点（没有服务类点位时 null，不显示路线） */
fun nearestServicePoi(content: GuideContent, reason: AssistReason): PackagePoi? {
    val candidates = content.nearby().map { n ->
        AssistDestination.Candidate(n.poi.id, n.poi.iconKey, content.categoryOf(n.poi)?.key, n.pixels, content.onNetwork(n.poi))
    }
    val id = AssistDestination.pick(candidates, reason)?.poiId ?: return null
    return content.pois.firstOrNull { it.id == id }
}

@Composable
fun AssistStatusPage(
    content: GuideContent,
    session: GuideSession,
    view: AssistView,
    online: Boolean,
    s: AssistStrings,
    onClose: () -> Unit,
    onGo: (PackagePoi) -> Unit,
) {
    val c = LocalTerminalColors.current
    val narration = LocalNarration.current
    // 语音播报（视障）：内容包短语库里「请在原地稍等，工作人员马上过来」有这一语种的音频就放一次；没有就只显示
    LaunchedEffect(view.localId, session.lang) {
        val phrase = content.phrasebook?.phrases?.firstOrNull { it.intent == STAFF_COMING_INTENT } ?: return@LaunchedEffect
        val audio = content.phraseAudio(phrase, session.lang) ?: return@LaunchedEffect
        narration?.play(audio.file, "assist|${view.localId}|${audio.lang}", audio.durationMs)
    }
    // 后台标为已解决 / 误报后稍等自动收起；一直没人理会的求助页 10 分钟后收起（排队项不受影响）
    LaunchedEffect(view.localId, view.closed) {
        delay(if (view.closed) CLOSED_DISMISS_MS else IDLE_DISMISS_MS)
        onClose()
    }
    val headline = when {
        view.phase == AssistPhase.QUEUED -> s.queued
        view.phase == AssistPhase.SENT -> s.sending
        else -> s.notified
    }
    val statusLine = when {
        view.status == AssistStatus.RESOLVED || view.status == AssistStatus.FALSE_ALARM -> s.resolved
        view.handling == AssistHandling.ONSITE -> s.onsite
        view.status == AssistStatus.HANDLING -> s.handling
        else -> s.tierLine[view.tier]
    }
    val phones = assistPhoneRows(content.manifest.assist, view.reason, online && view.phase != AssistPhase.QUEUED, s)
    val destination = remember(content, view.reason) { nearestServicePoi(content, view.reason) }
    AssistScaffold {
        Spacer(Modifier.height(48.dp))
        Txt(s.reasons.getValue(view.reason), TerminalType.item, c.textSecondary)
        Spacer(Modifier.height(16.dp))
        Txt(headline, TerminalType.display, c.textPrimary, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        if (statusLine != null) {
            Spacer(Modifier.height(24.dp))
            Txt(statusLine, TerminalType.body, c.textSecondary)
        }
        if (phones.isNotEmpty()) {
            Spacer(Modifier.height(48.dp))
            Txt(s.phonesTitle, TerminalType.label, c.textSecondary)
            Spacer(Modifier.height(12.dp))
            phones.forEach { (label, phone) ->
                Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.Bottom) {
                    Txt(label, TerminalType.title, c.textPrimary, Modifier.widthIn(min = 280.dp))
                    Txt(phone, TerminalType.display.copy(fontFamily = ZjMono), c.keyFigure)
                }
            }
        }
        if (view.replies.isNotEmpty()) {
            Spacer(Modifier.height(48.dp))
            Txt(s.repliesTitle, TerminalType.label, c.textSecondary)
            view.replies.forEach { r ->
                Spacer(Modifier.height(12.dp))
                Box(
                    Modifier
                        .fillMaxWidth()
                        .background(c.surfacePanel, RoundedCornerShape(TerminalTokens.Radius.panel))
                        .padding(32.dp),
                ) { Txt(r.text, TerminalType.title, c.textPrimary) }
            }
        }
        if (destination != null) {
            Spacer(Modifier.height(48.dp))
            Txt(s.routeTitle, TerminalType.label, c.textSecondary)
            Spacer(Modifier.height(12.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Txt(content.title(destination, session.lang).text, TerminalType.title, c.textPrimary, Modifier.weight(1f), maxLines = 2)
                Spacer(Modifier.width(24.dp))
                TerminalButton(s.routeGo, ButtonKind.SECONDARY, { onGo(destination) }, height = TerminalTokens.Touch.primary)
            }
        }
        Spacer(Modifier.height(64.dp))
        TerminalButton(s.close, ButtonKind.PRIMARY, onClose, Modifier.fillMaxWidth(), height = TerminalTokens.Touch.primary)
    }
}

private const val STAFF_COMING_INTENT = "staff_coming"
private const val CLOSED_DISMISS_MS = 20_000L
private const val IDLE_DISMISS_MS = 10 * 60_000L

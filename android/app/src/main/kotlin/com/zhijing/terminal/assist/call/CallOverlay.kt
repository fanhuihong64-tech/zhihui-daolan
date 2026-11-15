package com.zhijing.terminal.assist.call

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.zhijing.core.assist.AssistView
import com.zhijing.core.assist.call.CallEndReason
import com.zhijing.core.assist.call.CallPhase
import com.zhijing.core.assist.call.CallState
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.TerminalType
import org.webrtc.EglBase
import org.webrtc.RendererCommon
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoTrack

/**
 * 求助层右上角的通话标识（AssistLayer 里接这一处）：响铃提醒、「通话中」（摄像头 / 麦克风开着时，朱砂，隐私提示）、
 * 管理员画面小窗、挂断；结束后停留几秒自动收起（由 :core 状态机回空闲）。默认不录像，这里也不显示本机画面。
 */
@Composable
fun BoxScope.AssistCallOverlay(call: AssistCall, lang: String) {
    val state by call.state.collectAsState()
    val remote by call.remoteVideo.collectAsState(null)
    if (!state.visible) return
    AssistCallBadge(
        state = state,
        s = CallStrings.of(lang),
        remote = remote,
        egl = call.eglContext,
        onHangup = { call.hangup(CallEndReason.LOCAL) },
        modifier = Modifier.align(Alignment.TopEnd),
    )
}

/** 无 WebRTC 依赖的展示部分（remote = null 时不画小窗），截图测试直接用它 */
@Composable
fun AssistCallBadge(
    state: CallState,
    s: CallStrings,
    remote: VideoTrack?,
    egl: EglBase.Context?,
    onHangup: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = LocalTerminalColors.current
    val live = state.live
    val shape = RoundedCornerShape(TerminalTokens.Radius.panel)
    Column(
        modifier
            .padding(LocalTerminalMetrics.current.edge)
            .widthIn(min = 320.dp, max = 560.dp)
            .background(c.surfacePanel, shape)
            .border(if (live) 2.dp else 1.dp, if (live) c.keyFigure else c.lineHairline, shape)
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        val label = s.status(state.phase, state.endReason)
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.semantics {
                liveRegion = LiveRegionMode.Polite
                contentDescription = label
            },
        ) {
            if (live) {
                Box(Modifier.size(16.dp).background(c.keyFigure, CircleShape))
                Spacer(Modifier.width(16.dp))
            }
            Txt(label, TerminalType.item, if (live) c.keyFigure else c.textPrimary, maxLines = 2)
        }
        if (live && state.degraded != null) Txt(s.voiceOnly, TerminalType.label, c.textSecondary, maxLines = 2)
        if (live && remote != null && egl != null && state.videoOn) RemoteVideo(remote, egl, s.adminVideo)
        if (live || state.phase == CallPhase.RINGING) {
            ZjButton(ZjButtonVariant.Secondary, onHangup, height = TerminalTokens.Touch.primary) {
                ZjButtonLabel(s.hangup)
            }
        }
    }
}

@Composable
private fun RemoteVideo(track: VideoTrack, egl: EglBase.Context, description: String) {
    val c = LocalTerminalColors.current
    val shape = RoundedCornerShape(TerminalTokens.Radius.control)
    AndroidView(
        factory = { ctx ->
            SurfaceViewRenderer(ctx).apply {
                init(egl, null)
                setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FIT)
                setEnableHardwareScaler(true)
            }
        },
        modifier = Modifier
            .width(480.dp)
            .aspectRatio(16f / 9f)
            .clip(shape)
            .background(c.surfacePage)
            .semantics { contentDescription = description },
        update = { v ->
            val old = v.tag as? VideoTrack
            if (old !== track) {
                if (old != null) runCatching { old.removeSink(v) }
                runCatching { track.addSink(v) }
                v.tag = track
            }
        },
        onRelease = { v ->
            // 挂断时轨道可能已随 PeerConnection 释放，移除失败可以忽略
            (v.tag as? VideoTrack)?.let { runCatching { it.removeSink(v) } }
            v.tag = null
            runCatching { v.release() }
        },
    )
}

/** 求助页曾经打开过、后来被关掉（游客点「返回导览」、超时收起）或单子已解决 / 误报：挂断（没有通话时什么也不做） */
@Composable
fun AssistCallCloser(call: AssistCall, view: AssistView?) {
    val open = remember { mutableStateOf(false) }
    val showing = view != null && !view.closed
    LaunchedEffect(showing) {
        if (showing) {
            open.value = true
        } else if (open.value) {
            open.value = false
            call.hangup(CallEndReason.CLOSED)
        }
    }
}

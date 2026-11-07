package com.zhijing.terminal.guide

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import com.zhijing.core.content.GuideContent
import kotlinx.coroutines.delay

/**
 * 导览宿主：持有会话与相机，跑闲置计时（无操作 60 秒回首页并清空、再 3 分钟进屏保，时长取内容包定制），
 * 旁听所有按下事件记「有人」；屏保里的第一下只唤醒，不当作点击（终端体验设计 §3.2）。
 */
@Composable
fun GuideHost(content: GuideContent) {
    val session = remember(content) { GuideSession(content, System.currentTimeMillis()) }
    val camera = remember(content) { MapCamera(content.basemap.width.toDouble(), content.basemap.height.toDouble()) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(1_000)
            now = System.currentTimeMillis()
        }
    }
    val terminal = content.manifest.terminal
    val idle = if (session.mode == GuideMode.ATTRACT) {
        IdlePhase.Active
    } else {
        IdlePolicy.phase(now - session.lastTouchMs, terminal.idleHomeSeconds.toInt(), terminal.idleAttractSeconds.toInt(), session.isClean)
    }
    val atRest = session.mode == GuideMode.ATTRACT || (session.isClean && now - session.lastTouchMs >= GuideIdle.QUIET_MS)
    LaunchedEffect(atRest) { GuideIdle.set(atRest) }
    DisposableEffect(Unit) { onDispose { GuideIdle.set(true) } }
    LaunchedEffect(idle) {
        when (idle) {
            IdlePhase.ResetHome -> session.resetToHome()
            IdlePhase.Attract -> session.enterAttract()
            else -> Unit
        }
    }
    Box(
        Modifier
            .fillMaxSize()
            .pointerInput(session) {
                awaitPointerEventScope {
                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        if (event.type != PointerEventType.Press) continue
                        val t = System.currentTimeMillis()
                        now = t
                        if (session.touch(t)) event.changes.forEach { it.consume() }
                    }
                }
            },
    ) {
        GuideScreen(content, session, camera, now, idle)
    }
}

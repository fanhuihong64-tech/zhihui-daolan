package com.zhijing.terminal.ui

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.zhijing.core.activation.ActivationState
import com.zhijing.core.activation.pollUntilActivated
import com.zhijing.core.device.DeviceIdentity
import com.zhijing.core.generated.ZjTokens
import com.zhijing.hal.NetworkStatus
import com.zhijing.terminal.AppGraph
import com.zhijing.terminal.ui.screens.DeviceCodeScreen
import com.zhijing.terminal.ui.screens.NetworkGuideActions
import com.zhijing.terminal.ui.screens.NetworkGuideScreen
import com.zhijing.terminal.ui.screens.SplashScreen
import kotlinx.coroutines.delay

private sealed interface Stage {
    data object Splash : Stage
    data object NeedNetwork : Stage
    data object DeviceCode : Stage
}

/** 首次启动流程：启动页 → 判断网络 → 无网：联网引导；有网：设备码（等待激活）。 */
@Composable
fun TerminalRoot(graph: AppGraph, actions: NetworkGuideActions) {
    val network: NetworkStatus? by graph.networkMonitor.status.collectAsState(initial = null)
    val identity: DeviceIdentity? by produceState<DeviceIdentity?>(null) { value = graph.identityRepository.getOrCreate() }
    var minSplashElapsed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(MIN_SPLASH_MS)
        minSplashElapsed = true
    }

    val net = network
    val id = identity
    val stage = when {
        net == null || id == null || !minSplashElapsed -> Stage.Splash
        !net.online -> Stage.NeedNetwork
        else -> Stage.DeviceCode
    }

    Crossfade(targetState = stage, animationSpec = tween(ZjTokens.Motion.durationEnterMs), label = "stage") { s ->
        when (s) {
            Stage.Splash -> SplashScreen(graph.terminalInfo().appVersion)
            Stage.NeedNetwork -> NetworkGuideScreen(net ?: NetworkStatus.Offline, graph.terminalInfo(), actions)
            Stage.DeviceCode -> if (id != null && net != null) {
                val activation by remember(id) { graph.activationClient.pollUntilActivated(id) }
                    .collectAsState(initial = ActivationState.Unknown)
                DeviceCodeScreen(id, activation, net, graph.terminalInfo())
            }
        }
    }
}

private const val MIN_SPLASH_MS = 900L

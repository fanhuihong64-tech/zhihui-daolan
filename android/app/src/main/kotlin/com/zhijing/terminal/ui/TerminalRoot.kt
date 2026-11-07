package com.zhijing.terminal.ui

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import com.zhijing.core.activation.ActivationCodes
import com.zhijing.core.activation.ActivationUi
import com.zhijing.core.activation.CodeAttempt
import com.zhijing.core.activation.CodeCheck
import com.zhijing.core.generated.ZjTokens
import com.zhijing.terminal.AppGraph
import com.zhijing.terminal.TerminalController
import com.zhijing.terminal.TerminalController.CredentialsState
import com.zhijing.terminal.device.ScreenControl
import com.zhijing.terminal.ui.screens.ActivatedScreen
import com.zhijing.terminal.ui.screens.ActivationCodeScreen
import com.zhijing.terminal.ui.screens.CodeFeedback
import com.zhijing.terminal.ui.screens.DeviceCodeScreen
import com.zhijing.terminal.ui.screens.NetworkGuideActions
import com.zhijing.terminal.ui.screens.NetworkGuideScreen
import com.zhijing.terminal.ui.screens.SplashScreen
import com.zhijing.terminal.ui.theme.ZjEase
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch

private sealed interface Stage {
    data object Splash : Stage
    data object NeedNetwork : Stage
    data object DeviceCode : Stage
    data object ActivationCode : Stage
    data object Activated : Stage
}

/**
 * 首次启动流程：启动页 → 已激活：激活成功页（设备网关状态）；未激活且无网：联网引导；有网：设备码（可切到激活码输入）。
 * 关屏指令 / 开关机计划的关机时段在最上层盖黑色遮罩（触摸不穿透）。
 */
@Composable
fun TerminalRoot(graph: AppGraph, controller: TerminalController, actions: NetworkGuideActions) {
    val network by controller.network.collectAsState()
    val credentials by controller.credentials.collectAsState()
    val activationFlow by controller.activation.collectAsState()
    val activation by remember(activationFlow) { activationFlow?.state ?: flowOf(ActivationUi.Registering) }
        .collectAsState(initial = ActivationUi.Registering)
    val gateway by controller.gateway.collectAsState()
    val justActivated by controller.justActivated.collectAsState()
    val screenOff by ScreenControl.screenOff.collectAsState()
    val now by produceState(System.currentTimeMillis()) {
        while (true) {
            delay(1_000)
            value = System.currentTimeMillis()
        }
    }
    var minSplashElapsed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(MIN_SPLASH_MS)
        minSplashElapsed = true
    }
    var codeEntry by remember { mutableStateOf(false) }
    var input by remember { mutableStateOf("") }
    var feedback by remember { mutableStateOf<CodeFeedback?>(null) }
    var submitting by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    val creds = credentials
    val stage = when {
        !minSplashElapsed || creds == CredentialsState.Loading -> Stage.Splash
        creds is CredentialsState.Active -> Stage.Activated
        !network.online -> Stage.NeedNetwork
        codeEntry -> Stage.ActivationCode
        else -> Stage.DeviceCode
    }
    val info = remember { graph.terminalInfo() }

    Box(Modifier.fillMaxSize()) {
        Crossfade(targetState = stage, animationSpec = tween(ZjTokens.Motion.durationEnterMs, easing = ZjEase), label = "stage") { s ->
            when (s) {
                Stage.Splash -> SplashScreen(info.appVersion)
                Stage.NeedNetwork -> NetworkGuideScreen(network, info, actions)
                Stage.DeviceCode -> DeviceCodeScreen(activation, network, info, now) {
                    feedback = activationFlow?.codeCooldownUntil()?.let { CodeFeedback.Cooling(it) }
                    codeEntry = true
                }
                Stage.ActivationCode -> ActivationCodeScreen(
                    input = input,
                    feedback = feedback,
                    submitting = submitting,
                    nowMs = now,
                    info = info,
                    onKey = { ch ->
                        if (ActivationCodes.normalize(input).length < ActivationCodes.LENGTH) input += ch
                        if (feedback !is CodeFeedback.Cooling) feedback = null
                    },
                    onDelete = { input = input.dropLast(1) },
                    onClear = { input = "" },
                    onSubmit = {
                        val flow = activationFlow ?: return@ActivationCodeScreen
                        submitting = true
                        scope.launch {
                            val result = flow.activateWithCode(input)
                            submitting = false
                            feedback = when (result) {
                                is CodeAttempt.Success -> null
                                is CodeAttempt.Invalid -> CodeFeedback.Invalid(result.remaining)
                                is CodeAttempt.CoolingDown -> CodeFeedback.Cooling(result.untilMs)
                                is CodeAttempt.Failed -> CodeFeedback.Failed(result.reason)
                                is CodeAttempt.Malformed -> when (result.check) {
                                    is CodeCheck.Confusable -> CodeFeedback.Confusable
                                    is CodeCheck.TooLong -> CodeFeedback.TooLong
                                    else -> CodeFeedback.BadChars
                                }
                            }
                            if (result is CodeAttempt.Success) {
                                input = ""
                                codeEntry = false
                            }
                        }
                    },
                    onBack = {
                        codeEntry = false
                        if (feedback !is CodeFeedback.Cooling) feedback = null
                    },
                )
                Stage.Activated -> (creds as? CredentialsState.Active)?.credentials?.let {
                    ActivatedScreen(it.projectName, it.slotName, gateway, justActivated, network, info, now)
                }
            }
        }
        if (screenOff) {
            // 软关屏：全黑并吞掉触摸（亮度由 MainActivity 降到最低）
            Box(
                Modifier
                    .fillMaxSize()
                    .background(Color.Black)
                    .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {},
            )
        }
    }
}

private const val MIN_SPLASH_MS = 900L

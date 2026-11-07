package com.zhijing.terminal

import android.content.Context
import android.util.Log
import com.zhijing.core.activation.ActivationFlow
import com.zhijing.core.credentials.DeviceCredentials
import com.zhijing.core.gateway.GatewayClient
import com.zhijing.core.gateway.GatewayState
import com.zhijing.core.generated.protocol.DeviceActivation
import com.zhijing.core.network.HttpClients
import com.zhijing.core.protocol.DeviceProtocol
import com.zhijing.core.server.ServerUrls
import com.zhijing.hal.NetworkStatus
import com.zhijing.terminal.device.AndroidTelemetry
import com.zhijing.terminal.device.PowerAlarms
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 终端主流程：没有凭据 → 激活（注册、设备码、长轮询 / 激活码）；有凭据 → 换令牌、连设备网关、执行指令。
 * 凭据被吊销（4403 / 已退役）时清掉凭据与设备密钥，自动回到设备码页。
 */
class TerminalController(private val context: Context, private val graph: AppGraph) {
    private val started = AtomicBoolean(false)

    /** 本地凭据：读取中 / 没有（未激活）/ 已激活 */
    private val _credentials = MutableStateFlow<CredentialsState>(CredentialsState.Loading)
    val credentials: StateFlow<CredentialsState> = _credentials.asStateFlow()

    private val _activation = MutableStateFlow<ActivationFlow?>(null)
    val activation: StateFlow<ActivationFlow?> = _activation.asStateFlow()

    private val _gateway = MutableStateFlow<GatewayState>(GatewayState.Idle)
    val gateway: StateFlow<GatewayState> = _gateway.asStateFlow()

    /** 本次进程里刚完成激活（激活成功页播放动效） */
    val justActivated = MutableStateFlow(false)

    val network = MutableStateFlow(NetworkStatus.Offline)

    private val handler = CoroutineExceptionHandler { _, e -> Log.w(TAG, "终端主流程异常：${e.javaClass.simpleName}") }

    sealed interface CredentialsState {
        data object Loading : CredentialsState
        data object None : CredentialsState
        data class Active(val credentials: DeviceCredentials) : CredentialsState
    }

    fun start() {
        if (!started.compareAndSet(false, true)) return
        graph.scope.launch(handler) {
            graph.networkMonitor.status.collect { status ->
                val cameOnline = status.online && !network.value.online
                network.value = status
                if (cameOnline || status.online) {
                    _activation.value?.wakeUp()
                    currentGateway?.networkAvailable()
                }
            }
        }
        graph.scope.launch(handler) {
            runCatching { PowerAlarms.reschedule(context) }
            graph.serverConfig.load()
            while (true) {
                runCatching {
                    graph.credentialStore.credentials.collectLatest { creds ->
                        if (creds == null) {
                            _credentials.value = CredentialsState.None
                            runActivation()
                        } else {
                            _credentials.value = CredentialsState.Active(creds)
                            runGateway(creds)
                        }
                    }
                }.onFailure { Log.w(TAG, "主流程中断，5 秒后重试：${it.javaClass.simpleName}") }
                delay(5_000)
            }
        }
    }

    /** 服务器地址被 U 盘 / 扫码配网更新后调用 */
    fun serverConfigChanged() {
        _activation.value?.wakeUp()
    }

    @Volatile
    private var currentGateway: GatewayClient? = null

    private suspend fun runActivation() {
        graph.activatedApiBase = null
        graph.tokenProvider.clear()
        _gateway.value = GatewayState.Idle
        val flow = ActivationFlow(
            transport = graph.authApi,
            buildRegistration = { graph.registration.build() },
            clock = graph.clock,
            onActivated = { a -> onActivated(a) },
            isConfigured = { graph.serverConfig.current.apiBase != null },
        )
        _activation.value = flow
        flow.run()
    }

    private suspend fun onActivated(a: DeviceActivation) {
        val base = checkNotNull(graph.serverConfig.current.apiBase) { "激活时没有服务器地址" }
        justActivated.value = true
        graph.credentialStore.save(
            DeviceCredentials(
                deviceId = a.deviceId,
                credentialId = a.credentialId,
                tenantId = a.tenantId,
                projectId = a.projectId,
                projectName = a.projectName,
                slotId = a.slotId,
                slotName = a.slotName,
                gatewayUrl = a.gatewayUrl,
                apiBase = base,
                activatedAt = DeviceProtocol.iso(graph.clock.nowMs()),
            ),
        )
    }

    private suspend fun runGateway(creds: DeviceCredentials) {
        graph.activatedApiBase = creds.apiBase
        val client = GatewayClient(
            http = HttpClients.shared,
            tokens = graph.tokenProvider,
            gatewayUrl = { t -> ServerUrls.gateway(creds.apiBase, t.gatewayUrl ?: creds.gatewayUrl) },
            telemetry = AndroidTelemetry(context, graph.displayAudio) { network.value },
            executor = graph.commandExecutor,
            ledger = graph.commandLedger,
            clock = graph.clock,
            onRevoked = { reason ->
                Log.i(TAG, "凭据失效：$reason")
                graph.signer.reset()
                graph.credentialStore.clear()
            },
            log = { Log.i(TAG, it) },
        )
        currentGateway = client
        val mirror = graph.scope.launch { client.state.collect { _gateway.value = it } }
        try {
            client.run()
        } finally {
            mirror.cancel()
            currentGateway = null
        }
    }

    private companion object {
        const val TAG = "Zhijing"
    }
}

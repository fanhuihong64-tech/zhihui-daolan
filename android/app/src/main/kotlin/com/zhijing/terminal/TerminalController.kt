package com.zhijing.terminal

import android.content.Context
import com.zhijing.core.activation.ActivationFlow
import com.zhijing.core.credentials.DeviceCredentials
import com.zhijing.core.assist.AssistWire
import com.zhijing.core.gateway.GatewayClient
import com.zhijing.core.gateway.GatewayState
import com.zhijing.core.gateway.OfflineHeartbeats
import com.zhijing.core.generated.protocol.DeviceActivation
import com.zhijing.core.network.HttpClients
import com.zhijing.core.notice.RolloutNoticeView
import com.zhijing.core.protocol.DeviceProtocol
import com.zhijing.core.server.ServerUrls
import com.zhijing.hal.NetworkStatus
import com.zhijing.core.server.NetConfig
import com.zhijing.core.server.ServerSource
import com.zhijing.terminal.device.AndroidTelemetry
import com.zhijing.terminal.device.ConfigWatch
import com.zhijing.terminal.device.PowerAlarms
import com.zhijing.terminal.provisioning.HotspotProvisioner
import com.zhijing.terminal.provisioning.UsbNetConfigReader
import com.zhijing.terminal.provisioning.UsbReadResult
import com.zhijing.terminal.provisioning.WifiConnectResult
import com.zhijing.terminal.provisioning.WifiConnector
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChangedBy
import kotlinx.coroutines.launch
import timber.log.Timber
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

    /** Wi‑Fi 直连 / 网络建议 */
    val wifi = WifiConnector(context)

    /** U 盘配网：未激活或离线时每 5 秒读一次 */
    val usb = MutableStateFlow<UsbReadResult>(UsbReadResult.NoDrive)
    private val usbReader = UsbNetConfigReader(context)
    private val usbWake = Channel<Unit>(Channel.CONFLATED)
    private var usbApplied: String? = null

    /** 扫码配网（临时热点 + 手机网页） */
    val hotspot = HotspotProvisioner(context, graph.scope, { wifi.results().map { it.ssid } }) { cfg ->
        applyNetConfig(cfg, ServerSource.QR)
    }

    private val handler = CoroutineExceptionHandler { _, e -> Timber.tag(TAG).w("终端主流程异常：${e.javaClass.simpleName}") }

    sealed interface CredentialsState {
        data object Loading : CredentialsState
        data object None : CredentialsState
        data class Active(val credentials: DeviceCredentials) : CredentialsState
    }

    fun start() {
        if (!started.compareAndSet(false, true)) return
        // 内容包：读当前槽 + 盯 U 盘（与激活状态无关，离线部署也能先装好内容）
        graph.contentSync.start()
        // 设备能力：开机测一次，之后 USB / 音频 / 摄像头插拔时重测（求助降级与心跳上报用）
        graph.capabilities.start()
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
            while (true) {
                val unactivated = _credentials.value !is CredentialsState.Active
                if (unactivated || !network.value.online) {
                    val r = withContext(Dispatchers.IO) { runCatching { usbReader.read() }.getOrDefault(UsbReadResult.NoDrive) }
                    usb.value = r
                    if (r is UsbReadResult.Found && r.fingerprint != usbApplied) {
                        usbApplied = r.fingerprint
                        applyNetConfig(r.config, ServerSource.USB)
                    }
                }
                withTimeoutOrNull(USB_POLL_MS) { usbWake.receive() }
            }
        }
        graph.scope.launch(handler) { applyCustomization() }
        // 下发提示条跟着内容下载 / 校验 / 切换的进度走（B3-5）：下载百分比、空闲就绪、切完「已更新到」
        graph.scope.launch(handler) {
            graph.contentMonitor.state.collect { progress ->
                if (progress != null) graph.rolloutNotices.onProgress(progress)
            }
        }
        graph.scope.launch(handler) {
            runCatching { PowerAlarms.reschedule(context) }
            graph.serverConfig.load()
            while (true) {
                runCatching {
                    // 凭据轮换只换凭据 ID 与密钥别名，不重启长连接（在线续期即可），所以按设备与服务器地址去重
                    graph.credentialStore.credentials.distinctUntilChangedBy { it?.let { c -> c.deviceId to c.apiBase } }.collectLatest { creds ->
                        graph.contentSync.setDeviceId(creds?.deviceId)
                        if (creds == null) {
                            _credentials.value = CredentialsState.None
                            runActivation()
                        } else {
                            _credentials.value = CredentialsState.Active(creds)
                            runGateway(creds)
                        }
                    }
                }.onFailure { Timber.tag(TAG).w("主流程中断，5 秒后重试：${it.javaClass.simpleName}") }
                delay(5_000)
            }
        }
    }

    /** 服务器地址被 U 盘 / 扫码配网更新后调用 */
    fun serverConfigChanged() {
        _activation.value?.wakeUp()
    }

    fun checkUsbNow() {
        usbApplied = null
        usbWake.trySend(Unit)
    }

    /** 应用 U 盘 / 扫码得到的配置：先写服务器地址，再连 Wi‑Fi。返回 Wi‑Fi 连接结果（没有 Wi‑Fi 项为 null）。 */
    suspend fun applyNetConfig(cfg: NetConfig, source: ServerSource): WifiConnectResult? {
        cfg.serverUrl?.let { if (graph.serverConfig.override(it, source)) serverConfigChanged() }
        val result = cfg.wifi?.let { creds -> withContext(Dispatchers.Main) { wifi.connect(creds) } }
        Timber.tag(TAG).i("已应用${if (source == ServerSource.USB) " U 盘" else "扫码"}配网：wifi=${cfg.wifi?.ssid} result=${result?.javaClass?.simpleName}")
        return result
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

    private suspend fun runGateway(initial: DeviceCredentials) {
        // 以存储里最新的为准（collect 按设备去重，拿到的可能是轮换前的那份）
        val creds = graph.credentialStore.current() ?: initial
        graph.activatedApiBase = creds.apiBase
        graph.signer.use(creds.keyAlias)
        val client = GatewayClient(
            http = HttpClients.shared,
            tokens = graph.tokenProvider,
            gatewayUrl = { t -> ServerUrls.gateway(creds.apiBase, t.gatewayUrl ?: creds.gatewayUrl) },
            telemetry = AndroidTelemetry(context, graph.displayAudio, { network.value }, { graph.contentSync.versionLabel() }, { graph.capabilities.current.value }),
            executor = graph.commandExecutor,
            ledger = graph.commandLedger,
            clock = graph.clock,
            onRevoked = { reason ->
                Timber.tag(TAG).i("凭据失效：$reason")
                graph.signer.reset()
                graph.credentialStore.clear()
            },
            log = { Timber.tag(TAG).i(it) },
            offline = OfflineHeartbeats(),
            onOnline = { reconcileContent(graph.contentReconciler.nextOnlineTrigger()) },
            onAssist = { type, payload -> AssistWire.dispatch(graph.assist, type, payload, graph.assistCall::onSignal) },
            onRolloutNotice = { notice ->
                graph.rolloutNotices.onRolloutNotice(notice)
                // 提示到了、更新指令却迟迟没来（网关丢帧、终端没收到）：主动对一次账，api 会重投同一条指令。
                // 只在「还在下载前、连百分比都没有」时补，避免打扰真正在下载/等空闲的更新。
                graph.scope.launch(handler) {
                    delay(NOTICE_HEAL_MS)
                    val view = graph.rolloutNotices.guest.value
                    if (
                        view is RolloutNoticeView.Downloading &&
                        view.percent == null &&
                        view.versionLabel == notice.versionLabel
                    ) {
                        reconcileContent(com.zhijing.core.generated.protocol.DeviceContentTrigger.RECONNECT)
                    }
                }
            },
            usage = graph.usageRecorder.queue,
        )
        currentGateway = client
        // 本地配置变更（物理音量键 / 系统设置 / 时段音量）→ 立刻补发一条心跳对账（第七件·11）
        val configWatch = ConfigWatch(context, graph.displayAudio) { client.heartbeatNow() }
        configWatch.start()
        graph.onCredentialsRotated = { client.reauthenticate() }
        // 提示条真的显示出来时回「已显示」，后台把目标从「已送达」升级为「已通知」
        graph.rolloutNotices.onShown = { rolloutId -> client.reportNoticeShown(rolloutId) }
        graph.assist.link = AssistWire.link(client::sendLive)
        graph.assistCall.attach(client::sendLive, client::report)
        val mirror = graph.scope.launch {
            client.state.collect {
                _gateway.value = it
                // 求助：连上（hello）即补发断网时排队的求助
                graph.assist.setOnline(it is GatewayState.Online)
            }
        }
        val rotation = graph.scope.launch { rotateWhenDue() }
        try {
            client.run()
        } finally {
            configWatch.stop()
            mirror.cancel()
            graph.assist.link = null
            graph.rolloutNotices.onShown = null
            graph.assistCall.detach()
            graph.assist.setOnline(false)
            rotation.cancel()
            graph.onCredentialsRotated = null
            currentGateway = null
        }
    }

    /** 开机、重连后的例行内容对账：需要更新时 api 下发 updateContent，网关推过来按指令执行 */
    private suspend fun reconcileContent(trigger: com.zhijing.core.generated.protocol.DeviceContentTrigger) {
        runCatching { graph.contentReconciler.reconcile(trigger) }
            .onSuccess { Timber.tag(TAG).i("内容对账（${trigger.name.lowercase()}）：${it.state.name.lowercase()}") }
            .onFailure { Timber.tag(TAG).w("内容对账失败：${it.javaClass.simpleName}") }
    }

    /** 凭据 30 天定期轮换：连上后 1 分钟查一次，之后每小时查；没到期不发请求，失败下个周期再试 */
    private suspend fun rotateWhenDue() {
        delay(ROTATION_FIRST_CHECK_MS)
        while (true) {
            runCatching { graph.rotator.rotateIfDue() }
                .onSuccess { r -> if (r != null) Timber.tag(TAG).i("凭据已按周期轮换") }
                .onFailure { Timber.tag(TAG).w("凭据定期轮换失败，稍后再试：${it.javaClass.simpleName}") }
            delay(ROTATION_CHECK_MS)
        }
    }

    /**
     * 终端定制里不在界面上的部分（终端体验设计 §12.3，按项目时区本地执行、不依赖网络）：
     * - 开关机计划：内容包换了就存下来并重排闹钟、交给主板（指令下发的计划优先；标准安卓不能真关机，关机时段软关屏）；
     * - 时段音量：每 [VOLUME_TICK_MS] 算一次，变了才设系统媒体音量，所以后台临时调的音量保持到下一个时段边界。
     * 内容包没给声音设置时不碰音量。新内容包到了（热更新）就按新配置重来。
     */
    private suspend fun applyCustomization() {
        graph.contentSync.content.collectLatest { content ->
            val custom = content?.custom
            runCatching {
                if (PowerAlarms.savePackage(context, custom?.powerParams())) {
                    PowerAlarms.reschedule(context)
                    // 主板有定时开关机适配时一并下发（指令计划优先）；不支持时只有软关屏，不算失败
                    PowerAlarms.syncHardware(context, graph.powerScheduler)
                        .onFailure { Timber.tag(TAG).i("定制开关机计划：主板不支持定时开关机，按时段软关屏") }
                }
            }
            if (custom?.volume == null) return@collectLatest
            var last: Int? = null
            while (true) {
                val v = custom.volumeAt(System.currentTimeMillis())
                if (v != null && v != last) {
                    runCatching { graph.displayAudio.setVolume(v / 100f) }
                    last = v
                }
                delay(VOLUME_TICK_MS)
            }
        }
    }

    private companion object {
        const val VOLUME_TICK_MS = 15_000L
        const val TAG = "Zhijing"
        const val USB_POLL_MS = 5_000L
        const val ROTATION_FIRST_CHECK_MS = 60_000L
        const val ROTATION_CHECK_MS = 3_600_000L
        /** 收到下发提示后等这么久还没有下载进度，就主动对账一次（补网关丢帧） */
        const val NOTICE_HEAL_MS = 15_000L
    }
}

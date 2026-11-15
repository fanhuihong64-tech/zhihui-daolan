package com.zhijing.terminal.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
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
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import com.zhijing.core.activation.ActivationCodes
import com.zhijing.core.activation.ActivationUi
import com.zhijing.core.activation.CodeAttempt
import com.zhijing.core.activation.CodeCheck
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.server.LanDiscovery
import com.zhijing.core.server.LanProbe
import com.zhijing.core.server.LanScan
import com.zhijing.core.server.ServerHealthResult
import com.zhijing.core.server.ServerSource
import com.zhijing.core.server.ServerUrls
import com.zhijing.core.server.WifiCredentials
import com.zhijing.core.server.WifiSecurity
import com.zhijing.terminal.AppGraph
import com.zhijing.terminal.BuildConfig
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalController
import com.zhijing.terminal.TerminalController.CredentialsState
import com.zhijing.terminal.device.ScreenControl
import com.zhijing.terminal.guide.GuideHost
import com.zhijing.terminal.kiosk.CornerSequence
import com.zhijing.terminal.kiosk.KioskPolicy
import com.zhijing.terminal.kiosk.MaintenancePin
import com.zhijing.terminal.provisioning.UsbReadResult
import com.zhijing.terminal.provisioning.WifiConnectResult
import com.zhijing.terminal.provisioning.WifiNetwork
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.ui.components.StatusTone
import com.zhijing.terminal.ui.screens.ActivatedScreen
import com.zhijing.terminal.ui.screens.ActivationCodeScreen
import com.zhijing.terminal.ui.screens.CodeFeedback
import com.zhijing.terminal.ui.screens.ContentProgressScreen
import com.zhijing.terminal.ui.screens.DeviceCodeScreen
import com.zhijing.terminal.ui.screens.MaintenanceActions
import com.zhijing.terminal.ui.screens.MaintenanceScreen
import com.zhijing.terminal.ui.screens.NetworkGuideActions
import com.zhijing.terminal.ui.screens.NetworkGuideScreen
import com.zhijing.terminal.ui.screens.ProvisionScreen
import com.zhijing.terminal.ui.screens.ServerSettingsScreen
import com.zhijing.terminal.ui.screens.ServerSettingsState
import com.zhijing.terminal.ui.screens.SettingsNotice
import com.zhijing.terminal.ui.screens.SplashScreen
import com.zhijing.terminal.ui.screens.UsbLine
import com.zhijing.terminal.ui.screens.WifiActions
import com.zhijing.terminal.ui.screens.WifiScreen
import com.zhijing.terminal.ui.screens.WifiUi
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.ZjEase
import com.zhijing.terminal.ui.theme.ZjObject
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch

/** 宿主 Activity 提供的系统操作 */
class HostActions(
    val openWifiSettings: () -> Unit,
    val openEthernetSettings: () -> Unit,
    val openCellularSettings: () -> Unit,
    val openSystemSettings: () -> Unit,
    val exitKiosk: () -> Unit,
)

private sealed interface Stage {
    data object Splash : Stage
    data object NeedNetwork : Stage
    data object Wifi : Stage
    data object Scan : Stage
    data object DeviceCode : Stage
    data object ActivationCode : Stage
    data object Activated : Stage
    data object Maintenance : Stage
    data object ServerSettings : Stage
}

private enum class NetPage { GUIDE, WIFI, SCAN }

/**
 * 首次启动流程：启动页 → 已激活：激活成功页（设备网关状态）；未激活且无网：联网引导（扫码配网 / Wi‑Fi 大键盘 / U 盘）；
 * 有网：设备码（可切到激活码输入）。四角手势进入维护页。
 * 关屏指令 / 开关机计划的关机时段在最上层盖黑色遮罩（触摸不穿透）。
 */
@Composable
fun TerminalRoot(graph: AppGraph, controller: TerminalController, host: HostActions) {
    val network by controller.network.collectAsState()
    val credentials by controller.credentials.collectAsState()
    val activationFlow by controller.activation.collectAsState()
    val activation by remember(activationFlow) { activationFlow?.state ?: flowOf(ActivationUi.Registering) }
        .collectAsState(initial = ActivationUi.Registering)
    val gateway by controller.gateway.collectAsState()
    val justActivated by controller.justActivated.collectAsState()
    val usbResult by controller.usb.collectAsState()
    val hotspot by controller.hotspot.state.collectAsState()
    val screenOff by ScreenControl.screenOff.collectAsState()
    val guideContent by graph.contentSync.content.collectAsState()
    val syncProgress by graph.contentMonitor.state.collectAsState()
    val rolloutNotice by graph.rolloutNotices.maintenance.collectAsState()
    // 激活成功页只在激活那一刻展示：内容开始下载或已就绪后，停留一会儿（看完动效）就复位，
    // 否则本进程一直停在「等待后台发布导览内容」，要重开 App 才进导览。
    LaunchedEffect(justActivated, guideContent != null, syncProgress != null) {
        if (justActivated && (guideContent != null || syncProgress != null)) {
            delay(JUST_ACTIVATED_LINGER_MS)
            controller.justActivated.value = false
        }
    }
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
    val scope = rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current

    // 激活码页
    var codeEntry by remember { mutableStateOf(false) }
    var input by remember { mutableStateOf("") }
    var feedback by remember { mutableStateOf<CodeFeedback?>(null) }
    var submitting by remember { mutableStateOf(false) }

    // 联网子页与 Wi‑Fi 页
    var netPage by remember { mutableStateOf(NetPage.GUIDE) }
    var wifiFromMaintenance by remember { mutableStateOf(false) }
    var networks by remember { mutableStateOf(emptyList<WifiNetwork>()) }
    var selected by remember { mutableStateOf<String?>(null) }
    var password by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }
    var upper by remember { mutableStateOf(false) }
    var symbols by remember { mutableStateOf(false) }
    var connecting by remember { mutableStateOf(false) }
    var wifiStatus by remember { mutableStateOf<Pair<String, LineTone>?>(null) }

    // 维护
    val pinStore = remember { MaintenancePin(context) }
    val corners = remember { CornerSequence() }
    var maintenance by remember { mutableStateOf(false) }
    var pin by remember { mutableStateOf("") }
    var unlocked by remember { mutableStateOf(false) }
    var wrongPin by remember { mutableStateOf(false) }
    // 维护页「刷新内容」打开的进度页
    var contentPage by remember { mutableStateOf(false) }

    // 服务器设置（隐藏入口：激活页长按 Logo 5 秒、维护页解锁后点「服务器地址」按钮；都要过维护密码）
    var serverSettings by remember { mutableStateOf(false) }
    var serverSettingsStateRef: ServerSettingsState? = null
    // 局域网自动发现：mDNS 先找，再用同网段（本机 IPv4 的 /24）端口表探测
    val lanFinder = remember {
        LanDiscovery(
            browser = graph.lanBrowser,
            probe = LanProbe { base -> graph.serverProbe.measure(base) },
            candidates = { LanScan.targets(LanScan.hosts(network.ipv4)) },
        )
    }
    val serverSettingsState = remember {
        ServerSettingsState(
            pinStore = MaintenancePin(context),
            probe = graph.serverProbe,
            applyAddress = { url ->
                val changed = url != graph.serverConfig.current.apiBase
                if (!graph.serverConfig.override(url, ServerSource.MANUAL)) {
                    SettingsNotice.Res(R.string.ss_save_failed)
                } else {
                    // 已激活设备改地址后要重新激活：清掉旧凭据与设备密钥，回到设备码页重新认领
                    if (changed && credentials is CredentialsState.Active) {
                        graph.signer.reset()
                        graph.tokenProvider.clear()
                        graph.credentialStore.clear()
                    }
                    null
                }
            },
            restoreDefaultAddress = {
                val def = ServerUrls.normalize(BuildConfig.ZJ_SERVER_URL.takeIf { it.isNotBlank() })
                when {
                    def == null -> SettingsNotice.Res(R.string.ss_no_default)
                    def == graph.serverConfig.current.apiBase -> null
                    else -> {
                        val r = graph.serverProbe.check(def)
                        when (r) {
                            is ServerHealthResult.Fail -> SettingsNotice.Reason(r.reason)
                            ServerHealthResult.Ok -> {
                                graph.serverConfig.clearOverride()
                                null
                            }
                        }
                    }
                }
            },
            onSaved = {
                serverSettings = false
                serverSettingsStateRef?.close()
            },
            finder = lanFinder,
        )
    }
    serverSettingsStateRef = serverSettingsState

    val creds = credentials
    val stage = when {
        !minSplashElapsed || creds == CredentialsState.Loading -> Stage.Splash
        maintenance -> Stage.Maintenance
        serverSettings -> Stage.ServerSettings
        wifiFromMaintenance -> Stage.Wifi
        creds is CredentialsState.Active -> Stage.Activated
        !network.online -> when (netPage) {
            NetPage.WIFI -> Stage.Wifi
            NetPage.SCAN -> Stage.Scan
            NetPage.GUIDE -> Stage.NeedNetwork
        }
        codeEntry -> Stage.ActivationCode
        else -> Stage.DeviceCode
    }
    LaunchedEffect(network.online) {
        if (network.online) {
            netPage = NetPage.GUIDE
            wifiStatus = null
            connecting = false
        }
    }
    val baseInfo = remember { graph.terminalInfo() }
    // 角落版本行带上当前内容版本（装了内容才有）：维护、激活、进度页都能一眼看出终端跑的是哪一版
    val contentLabel = guideContent?.manifest?.let { "v${it.releaseSeq}" }
    val info = remember(baseInfo, contentLabel) { baseInfo.copy(contentVersion = contentLabel) }

    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { }
    if (stage == Stage.Wifi) {
        LaunchedEffect(Unit) {
            if (!controller.wifi.scanPermissionGranted()) {
                val perms = buildList {
                    add(Manifest.permission.ACCESS_FINE_LOCATION)
                    add(Manifest.permission.ACCESS_COARSE_LOCATION)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.NEARBY_WIFI_DEVICES)
                }
                runCatching { permissionLauncher.launch(perms.toTypedArray()) }
            }
            while (true) {
                controller.wifi.requestScan()
                delay(1_500)
                networks = controller.wifi.results()
                delay(8_000)
            }
        }
    }

    val usbLine = when (val r = usbResult) {
        UsbReadResult.NoDrive -> UsbLine(stringResource(R.string.usb_waiting), null, StatusTone.NEUTRAL)
        UsbReadResult.NoFile -> UsbLine(stringResource(R.string.usb_no_file), stringResource(R.string.usb_no_file_desc), StatusTone.MUTED)
        is UsbReadResult.Found -> UsbLine(stringResource(R.string.usb_found), r.config.wifi?.ssid?.let { "Wi‑Fi「$it」" } ?: r.config.serverUrl, StatusTone.POSITIVE)
        is UsbReadResult.Invalid -> UsbLine(stringResource(R.string.usb_invalid), r.reason, StatusTone.MUTED)
        is UsbReadResult.Unreadable -> UsbLine(stringResource(R.string.usb_unreadable), r.reason, StatusTone.MUTED)
    }
    val statusConnecting = stringResource(R.string.wifi_status_connecting)
    val statusApproval = stringResource(R.string.wifi_status_approval)
    val scanNote = if (controller.wifi.scanPermissionGranted()) null else stringResource(R.string.wifi_no_permission)
    val suggestionNote = if (controller.wifi.canConfigureDirectly) null else stringResource(R.string.wifi_note_suggestion)

    Box(
        Modifier
            .fillMaxSize()
            .pointerInput(Unit) {
                // 只旁听按下事件（Initial 阶段、不消费），不影响角落里的按钮
                awaitPointerEventScope {
                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        if (event.type != PointerEventType.Press) continue
                        val p = event.changes.firstOrNull()?.position ?: continue
                        val corner = CornerSequence.cornerOf(p.x, p.y, size.width.toFloat(), size.height.toFloat())
                        if (corners.tap(corner, System.currentTimeMillis())) {
                            maintenance = true
                            unlocked = false
                            pin = ""
                            wrongPin = false
                        }
                    }
                }
            },
    ) {
        Crossfade(targetState = stage, animationSpec = tween(ZjObject.durationEnterMs, easing = ZjEase), label = "stage") { s ->
            // 安装、联网、激活、维护各页用墨白（浅色）主题：白天室内装机看得清，朱砂只留给设备码这类关键数字；
            // 启动页保持暖白纸面（与系统启动画面衔接），进导览后由 GuideHost 按终端定制换配色
            CompositionLocalProvider(LocalTerminalColors provides if (s == Stage.Splash) LocalTerminalColors.current else TerminalTokens.Light) {
                when (s) {
                    Stage.Splash -> SplashScreen(info.appVersion)
                    Stage.NeedNetwork -> NetworkGuideScreen(
                        network,
                        info,
                        NetworkGuideActions(
                            openWifi = { netPage = NetPage.WIFI },
                            openEthernet = host.openEthernetSettings,
                            openCellular = host.openCellularSettings,
                            openScan = { netPage = NetPage.SCAN },
                            checkUsb = { controller.checkUsbNow() },
                        ),
                        usbLine,
                    )
                    Stage.Scan -> {
                        DisposableEffect(Unit) {
                            controller.hotspot.start()
                            onDispose { controller.hotspot.stop() }
                        }
                        ProvisionScreen(hotspot, info, onRetry = {
                            controller.hotspot.stop()
                            controller.hotspot.start()
                        }, onBack = { netPage = NetPage.GUIDE })
                    }
                    Stage.Wifi -> WifiScreen(
                        WifiUi(
                            networks = networks,
                            scanNote = scanNote,
                            selected = selected,
                            password = password,
                            showPassword = showPassword,
                            upper = upper,
                            symbols = symbols,
                            connecting = connecting,
                            status = wifiStatus ?: suggestionNote?.let { it to LineTone.NEUTRAL },
                        ),
                        info,
                        WifiActions(
                            onSelect = {
                                if (selected != it) password = ""
                                selected = it
                                wifiStatus = null
                            },
                            onKey = { ch -> if (password.length < 63) password += ch },
                            onDelete = { password = password.dropLast(1) },
                            onToggleCase = { upper = !upper },
                            onToggleSymbols = { symbols = !symbols },
                            onToggleShow = { showPassword = !showPassword },
                            onConnect = connect@{
                                val ssid = selected ?: return@connect
                                val secured = networks.firstOrNull { it.ssid == ssid }?.secured ?: password.isNotEmpty()
                                if (secured && password.length < 8) {
                                    wifiStatus = "Wi‑Fi 密码至少 8 位" to LineTone.WARNING
                                    return@connect
                                }
                                connecting = true
                                val result = controller.wifi.connect(
                                    WifiCredentials(ssid, password, if (secured) WifiSecurity.WPA2 else WifiSecurity.OPEN),
                                )
                                wifiStatus = when (result) {
                                    WifiConnectResult.Connecting -> statusConnecting to LineTone.NEUTRAL
                                    WifiConnectResult.NeedsApproval -> statusApproval to LineTone.WARNING
                                    is WifiConnectResult.Failed -> result.reason to LineTone.DANGER
                                }
                                scope.launch {
                                    delay(if (result == WifiConnectResult.Connecting) 20_000 else 1_000)
                                    connecting = false
                                }
                            },
                            onOpenSystem = host.openWifiSettings,
                            onBack = {
                                netPage = NetPage.GUIDE
                                wifiFromMaintenance = false
                            },
                        ),
                    )
                    Stage.DeviceCode -> DeviceCodeScreen(
                        activation,
                        info,
                        now,
                        onServerSettings = { serverSettings = true },
                        onUseActivationCode = {
                            feedback = activationFlow?.codeCooldownUntil()?.let { CodeFeedback.Cooling(it) }
                            codeEntry = true
                        },
                    )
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
                        onSubmit = submit@{
                            val flow = activationFlow ?: return@submit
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
                        // 有已校验的内容包就进导览；没有就停在「已激活，等待后台发布导览内容」
                        val content = guideContent
                        val closeContentPage = {
                            contentPage = false
                            graph.contentMonitor.clear()
                        }
                        if (contentPage) {
                            // 维护页打开：结束（成功或失败）10 秒后自动回导览
                            ContentProgressScreen(syncProgress, content != null, info, onClose = closeContentPage)
                            if (syncProgress?.finished == true) {
                                LaunchedEffect(syncProgress) {
                                    delay(CONTENT_PAGE_LINGER_MS)
                                    closeContentPage()
                                }
                            }
                        } else if (content != null && !justActivated) {
                            GuideHost(content, graph.takeawayLinks, graph.assist, graph.usageRecorder, graph.rolloutNotices)
                        } else if (content == null && !justActivated && syncProgress != null) {
                            // 还没有内容、首个版本正在下载：进度页代替「等待后台发布」
                            ContentProgressScreen(syncProgress, hasContent = false, info = info, onClose = null)
                        } else {
                            // 激活后内容已经到了（停留看动效那几秒）：并入项目品牌 Logo 与欢迎语；还没有内容时留空
                            ActivatedScreen(
                                it.projectName, it.slotName, gateway, justActivated, network, info, now,
                                brandLogo = content?.brandLogoFile(dark = false, topbar = false),
                                welcome = content?.let { c -> c.welcome(c.uiDefaultLanguage) },
                                contentReady = content != null,
                            )
                        }
                    }
                    Stage.Maintenance -> MaintenanceScreen(
                        rolloutNotice = rolloutNotice,
                        pinConfigured = pinStore.isConfigured,
                        pin = pin,
                        unlocked = unlocked,
                        wrongPin = wrongPin,
                        deviceOwner = KioskPolicy.isDeviceOwner(context),
                        info = info,
                        actions = MaintenanceActions(
                            onServerSettings = {
                                maintenance = false
                                unlocked = false
                                pin = ""
                                serverSettings = true
                            },
                            onDigit = { d ->
                                if (pin.length < 6) pin += d
                                wrongPin = false
                            },
                            onDelete = { pin = pin.dropLast(1) },
                            onUnlock = {
                                if (pinStore.verify(pin)) unlocked = true else wrongPin = true
                                pin = ""
                            },
                            onWifi = {
                                maintenance = false
                                wifiFromMaintenance = true
                            },
                            onSystemSettings = {
                                host.exitKiosk()
                                host.openSystemSettings()
                            },
                            onExitKiosk = host.exitKiosk,
                            onClose = {
                                maintenance = false
                                unlocked = false
                                pin = ""
                            },
                            onRefreshContent = if (creds is CredentialsState.Active) {
                                {
                                    maintenance = false
                                    unlocked = false
                                    pin = ""
                                    contentPage = true
                                    scope.launch {
                                        // 失败已由 refresh 报给进度页（reconcile_failed）
                                        runCatching { graph.contentReconciler.refresh(graph.contentMonitor) }
                                    }
                                }
                            } else {
                                null
                            },
                        ),
                    )
                    Stage.ServerSettings -> ServerSettingsScreen(
                        state = serverSettingsState,
                        currentUrl = graph.serverConfig.current.apiBase,
                        activated = creds is CredentialsState.Active,
                        info = info,
                        onClose = {
                            serverSettings = false
                            serverSettingsState.close()
                        },
                    )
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
private const val CONTENT_PAGE_LINGER_MS = 10_000L

/** 激活成功页在内容到来后再停留的时长（动效约 1 秒，留足看清项目名） */
private const val JUST_ACTIVATED_LINGER_MS = 4_000L

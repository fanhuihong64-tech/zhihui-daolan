package com.zhijing.terminal

import android.content.Context
import android.os.StatFs
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.preferencesDataStoreFile
import com.zhijing.core.activation.DeviceAuthApi
import com.zhijing.core.assist.AssistCenter
import com.zhijing.core.assist.FileAssistQueueStore
import com.zhijing.core.content.ContentSyncMonitor
import com.zhijing.core.content.ContentUpdater
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.core.content.RangeDownloader
import com.zhijing.core.credentials.EncryptedCredentialStore
import com.zhijing.core.credentials.KeystoreAesGcm
import com.zhijing.core.device.DeviceIdentityRepository
import com.zhijing.core.content.ContentReconciler
import com.zhijing.core.credentials.CredentialRotator
import com.zhijing.core.credentials.DeviceCredentials
import com.zhijing.core.device.KeyringSigner
import com.zhijing.core.device.KeystoreSignerFactory
import com.zhijing.core.gateway.CommandLedger
import com.zhijing.core.content.TakeawayApi
import com.zhijing.core.gateway.DeviceTokenProvider
import com.zhijing.core.network.HttpClients
import com.zhijing.core.notice.RolloutNoticeCenter
import com.zhijing.core.protocol.ServerClock
import com.zhijing.core.server.NsdLanBrowser
import com.zhijing.core.server.ServerConfigStore
import com.zhijing.core.server.ServerHealthProbe
import com.zhijing.hal.DefaultDisplayAudioController
import com.zhijing.hal.DefaultNetworkMonitor
import com.zhijing.hal.DefaultScreenInfoProvider
import com.zhijing.hal.DeviceHardware
import com.zhijing.hal.DisplayAudioController
import com.zhijing.hal.NetworkMonitor
import com.zhijing.hal.PowerScheduler
import com.zhijing.hal.ScreenInfoProvider
import com.zhijing.hal.UnsupportedPowerScheduler
import com.zhijing.terminal.assist.CapabilityMonitor
import com.zhijing.terminal.assist.call.AssistCall
import com.zhijing.terminal.assist.call.AssistCallHub
import com.zhijing.terminal.device.AndroidCommandExecutor
import com.zhijing.terminal.device.RegistrationBuilder
import com.zhijing.terminal.guide.ContentSync
import com.zhijing.terminal.guide.GuideIdle
import com.zhijing.terminal.provisioning.UsbNetConfigReader
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import timber.log.Timber
import java.io.File

/** 手工依赖组装（模块少，暂不引入 DI 框架）。整个进程一份，由 [ZhijingApplication] 持有。 */
class AppGraph(context: Context) {
    private val app = context.applicationContext

    /** 进程级协程作用域：激活、长连接、DataStore 都挂在这里 */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    val networkMonitor: NetworkMonitor = DefaultNetworkMonitor(app)
    val screenInfo: ScreenInfoProvider = DefaultScreenInfoProvider(app)
    val displayAudio: DisplayAudioController = DefaultDisplayAudioController(app)

    /** 硬件定时开关机：主板 SDK 适配插件替换；默认如实报告不支持 */
    val powerScheduler: PowerScheduler = UnsupportedPowerScheduler()

    /** 本机安装 ID（终端信息里显示的「设备 ID」在激活后换成服务端设备 ID） */
    val identityRepository = DeviceIdentityRepository(
        PreferenceDataStoreFactory.create { app.preferencesDataStoreFile(DeviceIdentityRepository.STORE_NAME) },
    )

    val serverConfig = ServerConfigStore(
        PreferenceDataStoreFactory.create { app.preferencesDataStoreFile(ServerConfigStore.STORE_NAME) },
        BuildConfig.ZJ_SERVER_URL,
    )

    /** 服务器设置页的健康检查（请求 `<地址>/healthz`，测试连接与保存前各跑一次） */
    val serverProbe = ServerHealthProbe()

    /** 局域网自动发现的 mDNS 浏览：找 `_zhijing._tcp`，找不到时由端口探测兜底 */
    val lanBrowser = NsdLanBrowser(app)

    val clock = ServerClock()
    /** 设备密钥：别名跟着凭据走（轮换后换新别名） */
    val signerFactory = KeystoreSignerFactory()
    val signer = KeyringSigner(signerFactory)
    val credentialStore = EncryptedCredentialStore(
        File(app.filesDir, "datastore/zj_credentials.enc"),
        KeystoreAesGcm(),
        scope,
    )

    /** 激活后固定用激活时的服务器地址（换令牌、连网关）；激活前用当前配置 */
    @Volatile
    var activatedApiBase: String? = null

    val authApi = DeviceAuthApi(HttpClients.shared, { activatedApiBase ?: serverConfig.current.apiBase }, clock)
    val tokenProvider = DeviceTokenProvider(authApi, signer, clock, { credentialStore.current() })
    /** 扫码带走：用设备访问令牌向 api 换一次性短链（断网时界面显示「联网后可用」） */
    val takeawayLinks = TakeawayApi(HttpClients.shared, { activatedApiBase ?: serverConfig.current.apiBase }, tokenProvider)

    /** 互动事件统计（数据统计）：本地队列落盘，网关客户端联网后按批上报；界面经 GuideHost 记录 */
    val usageRecorder = com.zhijing.core.usage.UsageRecorder(
        com.zhijing.core.usage.UsageQueue(File(app.filesDir, "usage/events.jsonl")),
    )
    val commandLedger = CommandLedger(File(app.filesDir, "zj_command_ledger.jsonl"))
    /** 设备能力（摄像头、麦克风、扬声器、板卡）：启动与 USB / 音频设备插拔时重测，随注册与心跳上报 */
    val capabilities = CapabilityMonitor(app, scope)

    /** 现场求助：去重、断网排队（落盘）与补发；长连接在线时由 [TerminalController] 接上网关 */
    val assist = AssistCenter(FileAssistQueueStore(File(app.filesDir, "assist-queue.json")), { capabilities.current.value }).also {
        // 数据统计接线：求助被受理时记一条 assist.requested（去重命中与取消都不记）
        it.onAccepted = {
            usageRecorder.record(com.zhijing.core.generated.protocol.DeviceUsageEventType.ASSIST_REQUESTED)
        }
    }

    /** 现场求助通话（WebRTC）：信令由 [TerminalController] 接上网关，求助层经 [AssistCallHub] 取 */
    val assistCall = AssistCall(app, capabilities.current, scope).also { AssistCallHub.current = it }
    val registration = RegistrationBuilder(app, signer, screenInfo) { capabilities.current.value }

    /** 内容包：信任构建时注入的签名公钥（-Pzhijing.packageKeys=，逗号分隔 base64），双槽存放在 files/content */
    val packageStore = PackageStore(File(app.filesDir, "content"), PackageTrust.parse(BuildConfig.ZJ_PACKAGE_KEYS))
    val contentSync = ContentSync(packageStore, scope) { runCatching { UsbNetConfigReader(app).removableRoots() }.getOrDefault(emptyList()) }

    /** 下载 / 刷新内容的进度（进度页订阅；ContentUpdater 与刷新内容对账往里报） */
    val contentMonitor = ContentSyncMonitor()

    /** 下发提示条（B3-5）：网关的 rollout.notice、updateContent 的 notice 与下载进度都汇到这里 */
    val rolloutNotices = RolloutNoticeCenter()

    /** 网络下发：下载区 files/content-download（断点续传的 .part 就在这里），空间按 files 所在分区算 */
    val contentUpdater = ContentUpdater(
        slots = contentSync,
        downloader = RangeDownloader(
            HttpClients.shared,
            File(app.filesDir, "content-download"),
            freeBytes = { runCatching { StatFs(app.filesDir.path).availableBytes }.getOrDefault(Long.MAX_VALUE) },
        ),
        isIdle = GuideIdle::isIdle,
        log = { Timber.tag("ContentUpdater").i(it) },
        monitor = contentMonitor,
    )
    /** 凭据轮换成功后的回调（长连接在线时由 [TerminalController] 挂上：换令牌并 auth.refresh 续期） */
    @Volatile
    var onCredentialsRotated: (suspend () -> Unit)? = null

    /** 凭据轮换：30 天定期 + rotateCredentials 指令；成功后切到新密钥别名、作废缓存的令牌 */
    val rotator = CredentialRotator(
        store = credentialStore,
        signers = signerFactory,
        transport = authApi,
        clock = clock,
        onRotated = { c: DeviceCredentials ->
            signer.use(c.keyAlias)
            tokenProvider.clear()
            runCatching { onCredentialsRotated?.invoke() }
                .onFailure { Timber.tag("Zhijing").w("轮换后在线续期失败，下次重连用新令牌：${it.javaClass.simpleName}") }
        },
    )

    /** 内容对账：按本机当前内容哈希问 api 期望版本（刷新内容指令、开机、重连） */
    val contentReconciler = ContentReconciler(authApi, tokenProvider) { contentSync.activeContentHash() }

    val commandExecutor = AndroidCommandExecutor(
        app,
        displayAudio,
        powerScheduler,
        HttpClients.shared,
        contentUpdater,
        rotator,
        contentReconciler,
        rolloutNotices,
    )

    fun terminalInfo(): TerminalInfo = TerminalInfo.from(DeviceHardware.current(), screenInfo.current(), AppVersion.label)
}

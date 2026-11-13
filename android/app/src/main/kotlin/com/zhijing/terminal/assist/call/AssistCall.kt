package com.zhijing.terminal.assist.call

import android.Manifest
import android.annotation.SuppressLint
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import com.zhijing.core.assist.call.CallController
import com.zhijing.core.assist.call.CallData
import com.zhijing.core.assist.call.CallEffect
import com.zhijing.core.assist.call.CallEndReason
import com.zhijing.core.assist.call.CallEvent
import com.zhijing.core.assist.call.CallState
import com.zhijing.core.assist.call.LocalMedia
import com.zhijing.core.assist.call.MediaIssue
import com.zhijing.core.assist.call.SignalPacer
import com.zhijing.core.generated.protocol.AssistSignalPayload
import com.zhijing.core.generated.protocol.DeviceCameraKind
import com.zhijing.core.generated.protocol.DeviceCapabilities
import com.zhijing.core.generated.protocol.DeviceEventKind
import com.zhijing.core.generated.protocol.DeviceEventPayload
import com.zhijing.core.generated.protocol.DeviceEventPayloadLevel
import com.zhijing.core.generated.protocol.DeviceMessageType
import com.zhijing.core.generated.protocol.DeviceMicrophoneKind
import com.zhijing.terminal.kiosk.ZhijingAdminReceiver
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.webrtc.EglBase
import org.webrtc.VideoTrack
import timber.log.Timber

/**
 * 现场求助的通话层（进程一份，[AssistCallHub] 持有）：把网关下行的 assist.signal 喂给 :core 的 [CallController]，
 * 执行它给出的效果（建 / 释放 [CallPeer]、上行信令、上报设备问题），每秒喂 Tick 与 getStats 样本。
 *
 * - 上行信令经 [TerminalController] 接上的 sendLive 发（只在在线时发，不进离线队列：过时的信令没有意义），
 *   按 [SignalPacer] 排队，免得候选一涌而出撞上网关每秒 20 条的限流；
 * - 权限：kiosk 设备通常是 Device Owner，通话前自己给 CAMERA / RECORD_AUDIO 授权；授不了就按 :core 规则降级
 *   （缺摄像头权限只收画面，缺麦克风权限拒接）并以设备事件 peripheral 上报，后台设备页可见。
 */
class AssistCall(
    context: Context,
    private val capabilities: StateFlow<DeviceCapabilities?>,
    private val scope: CoroutineScope,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val context: Context = context.applicationContext
    private val controller = CallController(now, ::localMedia, onEffects = ::run)
    val state: StateFlow<CallState> = controller.state

    private val _peer = MutableStateFlow<CallPeer?>(null)

    /** 管理员画面；没有画面、降级或挂断后为 null */
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    val remoteVideo: kotlinx.coroutines.flow.Flow<VideoTrack?> = _peer.flatMapLatest { it?.remoteVideo ?: flowOf(null) }

    val eglContext: EglBase.Context get() = CallPeer.eglBase().eglBaseContext

    @Volatile
    private var sendLive: ((DeviceMessageType, JsonObject) -> Boolean)? = null

    @Volatile
    private var report: ((DeviceEventPayload) -> Unit)? = null

    private val outbox = Channel<AssistSignalPayload>(Channel.UNLIMITED)
    private val pacer = SignalPacer()

    init {
        scope.launch { drainOutbox() }
        scope.launch {
            // 有通话（含响铃与结束页）时每秒检查超时，通话中顺带取 getStats
            state.map { it.visible }.distinctUntilChanged().collectLatest { visible ->
                if (!visible) return@collectLatest
                while (isActive) {
                    delay(TICK_MS)
                    controller.handle(CallEvent.Tick)
                    val cur = controller.state.value
                    if (cur.live) _peer.value?.sampleStats(now())
                }
            }
        }
    }

    /** 长连接上线时由 [TerminalController] 接上；断开时 [detach] */
    fun attach(sendLive: (DeviceMessageType, JsonObject) -> Boolean, report: (DeviceEventPayload) -> Unit) {
        this.sendLive = sendLive
        this.report = report
    }

    fun detach() {
        sendLive = null
        report = null
    }

    /** 网关下行 assist.signal（AssistWire.dispatch 的 onSignal） */
    fun onSignal(p: AssistSignalPayload) = controller.handle(CallEvent.Signal(p))

    /** 游客点挂断，或求助单关闭 / 游客关掉求助页 */
    fun hangup(reason: CallEndReason) = controller.handle(CallEvent.Hangup(reason))

    private fun run(effects: List<CallEffect>) {
        for (e in effects) {
            when (e) {
                is CallEffect.Send -> outbox.trySend(e.payload)
                is CallEffect.StartPeer -> {
                    _peer.value?.release()
                    val peer = CallPeer(context, e.callId, controller::handle)
                    _peer.value = peer
                    peer.start(e.plan, e.offerSdp, e.iceServers)
                }
                is CallEffect.AddRemoteCandidate -> _peer.value?.addRemoteCandidate(e.candidate)
                is CallEffect.StopVideo -> _peer.value?.stopVideo()
                is CallEffect.Release -> {
                    _peer.value?.release()
                    _peer.value = null
                }
                is CallEffect.Report -> reportIssue(e.issue, e.callId)
            }
        }
    }

    private suspend fun drainOutbox() {
        for (p in outbox) {
            val wait = pacer.reserve(now())
            if (wait > 0) delay(wait)
            val send = sendLive
            if (send == null || !CallData.send(send, p)) Timber.tag(TAG).i("信令没发出去（离线）：${p.kind.name.lowercase()}")
        }
    }

    private fun reportIssue(issue: MediaIssue, callId: String) {
        Timber.tag(TAG).w("通话设备问题：${issue.wire}")
        val component = when (issue) {
            MediaIssue.CAMERA_PERMISSION, MediaIssue.CAMERA_OPEN_FAILED -> "camera"
            MediaIssue.NO_SPEAKER -> "speaker"
            else -> "microphone"
        }
        val data = buildJsonObject {
            put("feature", "assistCall")
            put("component", component)
            put("issue", issue.wire)
            put("callId", callId)
        }
        report?.invoke(DeviceEventPayload(DeviceEventKind.PERIPHERAL, DeviceEventPayloadLevel.WARN, "现场求助通话：${issue.wire}", data))
    }

    /** offer 到达时的本机媒体：能力自检的结果 + 运行时权限（Device Owner 先自己授权） */
    private fun localMedia(): LocalMedia {
        grantAsDeviceOwner()
        val caps = capabilities.value
        val granted = { p: String -> ContextCompat.checkSelfPermission(context, p) == PackageManager.PERMISSION_GRANTED }
        return LocalMedia(
            // 还没测出能力时按「有」试，打不开再由通话层报
            camera = caps?.camera?.let { it != DeviceCameraKind.NONE } ?: true,
            microphone = caps?.microphone?.let { it != DeviceMicrophoneKind.NONE } ?: true,
            speaker = caps?.speaker ?: true,
            cameraPermission = granted(Manifest.permission.CAMERA),
            microphonePermission = granted(Manifest.permission.RECORD_AUDIO),
        )
    }

    private fun grantAsDeviceOwner() {
        val dpm = context.getSystemService(DevicePolicyManager::class.java) ?: return
        if (!runCatching { dpm.isDeviceOwnerApp(context.packageName) }.getOrDefault(false)) return
        val admin = ComponentName(context, ZhijingAdminReceiver::class.java)
        for (p in listOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)) {
            if (ContextCompat.checkSelfPermission(context, p) == PackageManager.PERMISSION_GRANTED) continue
            runCatching { dpm.setPermissionGrantState(admin, context.packageName, p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED) }
        }
    }

    companion object {
        private const val TAG = "AssistCall"
        private const val TICK_MS = 1_000L
    }
}

/** 进程内的通话层入口（AppGraph 创建时登记），求助层从这里取，免得改 GuideHost / TerminalRoot 的参数 */
object AssistCallHub {
    // AssistCall 只持有 Application context（AppGraph 传入），与进程同寿命，不会泄漏界面
    @SuppressLint("StaticFieldLeak")
    @Volatile
    var current: AssistCall? = null
}

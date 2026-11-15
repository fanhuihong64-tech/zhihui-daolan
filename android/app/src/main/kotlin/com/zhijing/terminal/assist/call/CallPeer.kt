package com.zhijing.terminal.assist.call

import android.content.Context
import android.media.AudioManager
import com.zhijing.core.assist.call.CallEvent
import com.zhijing.core.assist.call.IceCandidateData
import com.zhijing.core.assist.call.IceState
import com.zhijing.core.assist.call.MediaIssue
import com.zhijing.core.assist.call.MediaPlan
import com.zhijing.core.assist.call.StatsEntry
import com.zhijing.core.assist.call.WeakNetwork
import com.zhijing.core.generated.protocol.AssistIceServer
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.Camera2Enumerator
import org.webrtc.CameraVideoCapturer
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.RtpSender
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import org.webrtc.audio.JavaAudioDeviceModule
import timber.log.Timber
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * 一通电话的 WebRTC 部分（stream-webrtc-android，即 org.webrtc）：建 PeerConnectionFactory 与 PeerConnection、
 * 按方案打开麦克风 / 摄像头加轨、设 offer、建 answer、收发候选、每秒 getStats、停视频、释放。
 * 所有 WebRTC 调用都在一个单线程执行器上串行；结果以 [CallEvent] 交回 :core 的状态机（[emit]）。
 *
 * 隐私：摄像头只在这通电话里打开，[release] 关 PeerConnection 并释放摄像头、麦克风与工厂（含音频设备模块）。
 */
class CallPeer(
    private val context: Context,
    private val callId: String,
    private val emit: (CallEvent) -> Unit,
    private val log: (String) -> Unit = { Timber.tag(TAG).i(it) },
) {
    private val exec: ExecutorService = Executors.newSingleThreadExecutor { r -> Thread(r, "zj-call").apply { isDaemon = true } }
    private val _remoteVideo = MutableStateFlow<VideoTrack?>(null)

    /** 管理员画面（没有、降级或挂断后为 null） */
    val remoteVideo: StateFlow<VideoTrack?> = _remoteVideo.asStateFlow()

    private var factory: PeerConnectionFactory? = null
    private var adm: JavaAudioDeviceModule? = null
    private var pc: PeerConnection? = null
    private var audioSource: AudioSource? = null
    private var audioTrack: AudioTrack? = null
    private var videoSource: VideoSource? = null
    private var videoTrack: VideoTrack? = null
    private var videoSender: RtpSender? = null
    private var capturer: CameraVideoCapturer? = null
    private var textureHelper: SurfaceTextureHelper? = null
    private var remoteSet = false
    private val pendingRemote = mutableListOf<IceCandidate>()
    private var recvVideo = false
    private var released = false
    private var savedAudioMode: Int? = null

    fun start(plan: MediaPlan, offerSdp: String, iceServers: List<AssistIceServer>) = post {
        recvVideo = plan.recvVideo
        val f = createFactory()
        factory = f
        val config = PeerConnection.RTCConfiguration(iceServers.map(::toIceServer)).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
            bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
            rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE
        }
        val conn = f.createPeerConnection(config, observer)
        if (conn == null) {
            emit(CallEvent.PeerFailed(callId))
            return@post
        }
        pc = conn
        enterCallAudio()
        conn.setRemoteDescription(
            sdp(
                onSet = { post { afterRemote(plan) } },
                onFail = { msg -> log("设 offer 失败：$msg"); emit(CallEvent.PeerFailed(callId)) },
            ),
            SessionDescription(SessionDescription.Type.OFFER, offerSdp),
        )
    }

    /** offer 设好后：加本机轨（复用 offer 里的收发器，不重新协商），建 answer */
    private fun afterRemote(plan: MediaPlan) {
        val conn = pc ?: return
        val f = factory ?: return
        remoteSet = true
        pendingRemote.forEach { conn.addIceCandidate(it) }
        pendingRemote.clear()
        if (plan.sendAudio) {
            val src = f.createAudioSource(MediaConstraints())
            audioSource = src
            audioTrack = f.createAudioTrack("zj-audio", src).also { conn.addTrack(it, listOf(STREAM_ID)) }
        }
        if (plan.sendVideo) openCamera(f, conn)
        conn.createAnswer(
            sdp(
                onCreate = { answer ->
                    post {
                        val c = pc ?: return@post
                        c.setLocalDescription(
                            sdp(
                                onSet = { emit(CallEvent.AnswerReady(callId, answer.description)) },
                                onFail = { msg -> log("设 answer 失败：$msg"); emit(CallEvent.PeerFailed(callId)) },
                            ),
                            answer,
                        )
                    }
                },
                onFail = { msg -> log("建 answer 失败：$msg"); emit(CallEvent.PeerFailed(callId)) },
            ),
            MediaConstraints(),
        )
    }

    private fun openCamera(f: PeerConnectionFactory, conn: PeerConnection) {
        val enumerator = runCatching { Camera2Enumerator(context) }.getOrNull()
        val name = enumerator?.let { pickCamera(it) }
        if (enumerator == null || name == null) {
            // 能力自检看到的是系统不认的 UVC 摄像头（Camera2 列不出来）：本阶段不发画面，照常收
            emit(CallEvent.MediaFailed(callId, MediaIssue.CAMERA_OPEN_FAILED))
            return
        }
        val cam = enumerator.createCapturer(name, cameraEvents) ?: run {
            emit(CallEvent.MediaFailed(callId, MediaIssue.CAMERA_OPEN_FAILED))
            return
        }
        val helper = SurfaceTextureHelper.create("zj-call-camera", eglBase().eglBaseContext)
        val src = f.createVideoSource(false)
        cam.initialize(helper, context, src.capturerObserver)
        cam.startCapture(CAPTURE_WIDTH, CAPTURE_HEIGHT, CAPTURE_FPS)
        capturer = cam
        textureHelper = helper
        videoSource = src
        val track = f.createVideoTrack("zj-video", src)
        videoTrack = track
        videoSender = conn.addTrack(track, listOf(STREAM_ID))
    }

    /** 前置（对着游客）优先，其次外接，最后后置 */
    private fun pickCamera(e: Camera2Enumerator): String? {
        val names = e.deviceNames.toList()
        return names.firstOrNull { e.isFrontFacing(it) }
            ?: names.firstOrNull { !e.isFrontFacing(it) && !e.isBackFacing(it) }
            ?: names.firstOrNull()
    }

    fun addRemoteCandidate(c: IceCandidateData) = post {
        val ice = IceCandidate(c.sdpMid ?: "", c.sdpMLineIndex ?: 0, c.candidate)
        val conn = pc
        if (conn != null && remoteSet) conn.addIceCandidate(ice) else pendingRemote += ice
    }

    /** 弱网降级：停发本机画面、关摄像头，不再显示管理员画面；不重新协商 */
    fun stopVideo() = post {
        recvVideo = false
        _remoteVideo.value?.let { runCatching { it.setEnabled(false) } }
        _remoteVideo.value = null
        runCatching { videoSender?.setTrack(null, false) }
        stopCamera()
    }

    /** 每秒一次：getStats 摊平后交给 :core 判弱网 */
    fun sampleStats(nowMs: Long) = post {
        val conn = pc ?: return@post
        conn.getStats { report ->
            val entries = report.statsMap.values.map { StatsEntry(it.type, it.members) }
            emit(CallEvent.Stats(callId, WeakNetwork.sample(entries, nowMs)))
        }
    }

    /** 关 PeerConnection，释放摄像头、麦克风与工厂；之后的调用都忽略 */
    fun release() {
        post {
            if (released) return@post
            released = true
            _remoteVideo.value = null
            // 先关连接（发送器、接收器随之释放），再停摄像头、放音频源与工厂
            runCatching { pc?.dispose() }
            pc = null
            stopCamera()
            runCatching { audioTrack?.dispose() }
            audioTrack = null
            runCatching { audioSource?.dispose() }
            audioSource = null
            runCatching { factory?.dispose() }
            factory = null
            runCatching { adm?.release() }
            adm = null
            leaveCallAudio()
            pendingRemote.clear()
            log("通话资源已释放")
        }
        exec.shutdown()
    }

    private fun stopCamera() {
        runCatching { capturer?.stopCapture() }
        runCatching { capturer?.dispose() }
        capturer = null
        runCatching { videoTrack?.dispose() }
        videoTrack = null
        videoSender = null
        runCatching { videoSource?.dispose() }
        videoSource = null
        runCatching { textureHelper?.dispose() }
        textureHelper = null
    }

    private fun createFactory(): PeerConnectionFactory {
        initializeOnce(context)
        val module = JavaAudioDeviceModule.builder(context)
            .setUseHardwareAcousticEchoCanceler(JavaAudioDeviceModule.isBuiltInAcousticEchoCancelerSupported())
            .setUseHardwareNoiseSuppressor(JavaAudioDeviceModule.isBuiltInNoiseSuppressorSupported())
            .setAudioRecordErrorCallback(object : JavaAudioDeviceModule.AudioRecordErrorCallback {
                override fun onWebRtcAudioRecordInitError(errorMessage: String) = micFailed(errorMessage)
                override fun onWebRtcAudioRecordStartError(errorCode: JavaAudioDeviceModule.AudioRecordStartErrorCode, errorMessage: String) = micFailed(errorMessage)
                override fun onWebRtcAudioRecordError(errorMessage: String) = micFailed(errorMessage)
            })
            .createAudioDeviceModule()
        adm = module
        val egl = eglBase().eglBaseContext
        return PeerConnectionFactory.builder()
            .setAudioDeviceModule(module)
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl))
            .createPeerConnectionFactory()
    }

    private fun micFailed(message: String) {
        log("麦克风打不开：$message")
        emit(CallEvent.MediaFailed(callId, MediaIssue.MICROPHONE_OPEN_FAILED))
    }

    /** 通话音频：通信模式，外放（终端没有听筒） */
    @Suppress("DEPRECATION")
    private fun enterCallAudio() {
        val am = context.getSystemService(AudioManager::class.java) ?: return
        runCatching {
            savedAudioMode = am.mode
            am.mode = AudioManager.MODE_IN_COMMUNICATION
            am.isSpeakerphoneOn = true
        }
    }

    @Suppress("DEPRECATION")
    private fun leaveCallAudio() {
        val am = context.getSystemService(AudioManager::class.java) ?: return
        val mode = savedAudioMode ?: return
        runCatching {
            am.isSpeakerphoneOn = false
            am.mode = mode
        }
        savedAudioMode = null
    }

    private val cameraEvents = object : CameraVideoCapturer.CameraEventsHandler {
        override fun onCameraError(errorDescription: String) {
            log("摄像头出错：$errorDescription")
            emit(CallEvent.MediaFailed(callId, MediaIssue.CAMERA_OPEN_FAILED))
        }
        override fun onCameraDisconnected() {
            emit(CallEvent.MediaFailed(callId, MediaIssue.CAMERA_OPEN_FAILED))
        }
        override fun onCameraFreezed(errorDescription: String) = log("摄像头卡住：$errorDescription")
        override fun onCameraOpening(cameraName: String) = Unit
        override fun onFirstFrameAvailable() = Unit
        override fun onCameraClosed() = Unit
    }

    private val observer = object : PeerConnection.Observer {
        override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
            emit(CallEvent.Ice(callId, mapIce(state)))
        }
        override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) = Unit
        override fun onIceCandidate(candidate: IceCandidate) {
            emit(CallEvent.LocalCandidate(callId, IceCandidateData(candidate.sdp, candidate.sdpMid, candidate.sdpMLineIndex)))
        }
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
        override fun onAddStream(stream: MediaStream) = Unit
        override fun onRemoveStream(stream: MediaStream) = Unit
        override fun onDataChannel(channel: DataChannel) = Unit
        override fun onRenegotiationNeeded() = Unit
        override fun onAddTrack(receiver: RtpReceiver, streams: Array<out MediaStream>) = Unit
        override fun onTrack(transceiver: RtpTransceiver) {
            val track = transceiver.receiver?.track() as? VideoTrack ?: return
            post { if (recvVideo && !released) _remoteVideo.value = track }
        }
    }

    private fun post(block: () -> Unit) {
        if (exec.isShutdown) return
        runCatching {
            exec.execute {
                runCatching(block).onFailure {
                    log("通话层出错：${it.javaClass.simpleName}")
                    if (!released) emit(CallEvent.PeerFailed(callId))
                }
            }
        }
    }

    companion object {
        private const val TAG = "AssistCall"
        private const val STREAM_ID = "zj-terminal"

        /** 景区网络常见上行有限：640×480、20 帧够认人，弱网再降语音 */
        private const val CAPTURE_WIDTH = 640
        private const val CAPTURE_HEIGHT = 480
        private const val CAPTURE_FPS = 20

        @Volatile
        private var initialized = false

        @Volatile
        private var egl: EglBase? = null

        @Synchronized
        private fun initializeOnce(context: Context) {
            if (initialized) return
            PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context.applicationContext).createInitializationOptions())
            initialized = true
        }

        /** 进程内共用的 EGL 上下文（编解码与小窗渲染共用） */
        @Synchronized
        fun eglBase(): EglBase = egl ?: EglBase.create().also { egl = it }

        fun toIceServer(s: AssistIceServer): PeerConnection.IceServer {
            val b = PeerConnection.IceServer.builder(s.urls)
            s.username?.let { b.setUsername(it) }
            s.credential?.let { b.setPassword(it) }
            return b.createIceServer()
        }

        fun mapIce(state: PeerConnection.IceConnectionState): IceState = when (state) {
            PeerConnection.IceConnectionState.NEW -> IceState.NEW
            PeerConnection.IceConnectionState.CHECKING -> IceState.CHECKING
            PeerConnection.IceConnectionState.CONNECTED -> IceState.CONNECTED
            PeerConnection.IceConnectionState.COMPLETED -> IceState.COMPLETED
            PeerConnection.IceConnectionState.DISCONNECTED -> IceState.DISCONNECTED
            PeerConnection.IceConnectionState.FAILED -> IceState.FAILED
            PeerConnection.IceConnectionState.CLOSED -> IceState.CLOSED
        }

        private fun sdp(
            onCreate: (SessionDescription) -> Unit = {},
            onSet: () -> Unit = {},
            onFail: (String) -> Unit,
        ) = object : SdpObserver {
            override fun onCreateSuccess(desc: SessionDescription) = onCreate(desc)
            override fun onSetSuccess() = onSet()
            override fun onCreateFailure(error: String) = onFail(error)
            override fun onSetFailure(error: String) = onFail(error)
        }
    }
}

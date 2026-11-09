package com.zhijing.core.assist.call

import com.zhijing.core.generated.protocol.AssistIceServer
import com.zhijing.core.generated.protocol.AssistSignalKind
import com.zhijing.core.generated.protocol.AssistSignalPayload
import com.zhijing.core.generated.protocol.AssistSignalPayloadMedia

/**
 * 终端一侧的通话状态机（纯 Kotlin，WebRTC 由 :app 的通话层按 [CallEffect] 执行，结果再以 [CallEvent] 喂回来）。
 *
 * 协议（以契约、api 与后台为准）：
 * - 管理员接单（接听视频 / 语音）后 api 发 ring（带 ICE 服务器；它的 callId 是 api 生成的）→ 只当提醒，记下 ICE；
 * - 管理员自己生成 callId 发 offer → 以 offer 的 callId 为准；终端自动应答（游客按过求助，不用再点接听）；
 * - 双向 candidate；degrade = 弱网双方停发视频、不重新协商；hangup 挂断；后台 45 秒无 answer 自己挂断。
 * - 只认当前 callId 的 candidate / degrade / hangup；挂断过的 callId 再来的 ring / offer 一律忽略。
 *
 * 阶段：空闲 → 响铃提醒 → 收到 offer（打开设备、建 answer）→ 已应答（等 ICE 连上）→ 通话中 → 结束（挂断 / 失败），
 * 结束页停留 [CallTimeouts.endedLingerMs] 后回空闲。
 */
enum class CallPhase { IDLE, RINGING, OFFERED, ANSWERED, ACTIVE, ENDED }

/** 结束原因；wire 是发给后台的 hangup.reason */
enum class CallEndReason(val wire: String) {
    /** 后台挂断 */
    REMOTE("remote"),

    /** 游客在终端上挂断 */
    LOCAL("local"),

    /** 求助单关闭（已解决 / 误报）或游客关掉求助页 */
    CLOSED("closed"),

    /** 没有麦克风 / 扬声器或打不开，通不了话 */
    NO_MEDIA("no_media"),

    /** 连接断了或一直连不上 */
    NETWORK("network"),

    /** 建 answer 等本地步骤失败 */
    FAILED("failed"),

    /** 被同一终端上新的一通电话取代 */
    REPLACED("replaced"),
}

/** 本机此刻能用的媒体：硬件有没有（能力自检）+ 运行时权限有没有 */
data class LocalMedia(
    val camera: Boolean,
    val microphone: Boolean,
    val speaker: Boolean,
    val cameraPermission: Boolean = true,
    val microphonePermission: Boolean = true,
)

/** 这通电话怎么打：终端发不发声音 / 画面，收不收管理员画面 */
data class MediaPlan(val sendAudio: Boolean, val sendVideo: Boolean, val recvVideo: Boolean) {
    val video get() = sendVideo || recvVideo
}

/** 需要上报的设备问题（经设备事件 peripheral 上报，后台设备页可见） */
enum class MediaIssue(val wire: String) {
    NO_MICROPHONE("no_microphone"),
    NO_SPEAKER("no_speaker"),
    MICROPHONE_PERMISSION("microphone_permission"),
    CAMERA_PERMISSION("camera_permission"),
    MICROPHONE_OPEN_FAILED("microphone_open_failed"),
    CAMERA_OPEN_FAILED("camera_open_failed"),
}

sealed interface PlanResult {
    data class Go(val plan: MediaPlan, val issues: List<MediaIssue>) : PlanResult
    data class Refuse(val issue: MediaIssue) : PlanResult
}

object CallPolicy {
    /**
     * 按 offer 的媒体与本机能力决定怎么打（与契约 assistTierFor、后台 callOptions 对齐）：
     * - 没有麦克风或扬声器：能力档是「文字」，后台本不该打来（能力刚变化时可能）→ 拒接（hangup no_media），并上报；
     * - 有麦克风但没授权：同样拒接并上报（kiosk 设备通常预授权，缺了是装机问题）；
     * - 视频：有摄像头且已授权才发画面，没有就只收管理员画面（后台按「单向视频」打）；有摄像头没授权 → 只收并上报；
     * - 语音：不发也不收画面。
     */
    fun plan(media: AssistSignalPayloadMedia, local: LocalMedia): PlanResult {
        if (!local.speaker) return PlanResult.Refuse(MediaIssue.NO_SPEAKER)
        if (!local.microphone) return PlanResult.Refuse(MediaIssue.NO_MICROPHONE)
        if (!local.microphonePermission) return PlanResult.Refuse(MediaIssue.MICROPHONE_PERMISSION)
        if (media == AssistSignalPayloadMedia.VOICE) return PlanResult.Go(MediaPlan(sendAudio = true, sendVideo = false, recvVideo = false), emptyList())
        val issues = if (local.camera && !local.cameraPermission) listOf(MediaIssue.CAMERA_PERMISSION) else emptyList()
        return PlanResult.Go(MediaPlan(sendAudio = true, sendVideo = local.camera && local.cameraPermission, recvVideo = true), issues)
    }
}

data class CallTimeouts(
    /** ring 之后等 offer（管理员要先打开自己的麦克风和摄像头） */
    val ringMs: Long = 60_000,
    /** 收到 offer 到发出 answer（打开本机设备、建 answer） */
    val answerMs: Long = 15_000,
    /** 发出 answer 后等 ICE 连上 */
    val connectMs: Long = 30_000,
    /** 通话中断线后等恢复 */
    val disconnectedMs: Long = 15_000,
    /** 结束页停留 */
    val endedLingerMs: Long = 4_000,
)

enum class IceState { NEW, CHECKING, CONNECTED, COMPLETED, DISCONNECTED, FAILED, CLOSED }

/** 弱网降级由谁判的：本机 getStats，或后台发来的 degrade */
enum class DegradeBy { LOCAL, REMOTE }

data class CallState(
    val phase: CallPhase = CallPhase.IDLE,
    val requestId: String? = null,
    /** 当前这通电话的 callId（offer 的）；响铃阶段为 null */
    val callId: String? = null,
    val media: AssistSignalPayloadMedia? = null,
    val plan: MediaPlan? = null,
    /** 最近一次 ring 带来的 ICE 服务器（按求助单记，offer 来时用同一张单的） */
    val iceServers: List<AssistIceServer> = emptyList(),
    val iceRequestId: String? = null,
    val phaseSinceMs: Long = 0,
    val connectedAtMs: Long? = null,
    val disconnectedSinceMs: Long? = null,
    val degraded: DegradeBy? = null,
    val weak: WeakState = WeakState(),
    val endReason: CallEndReason? = null,
    /** 已结束的 callId（含 ring 的），最近 [MAX_ENDED] 个；它们再来的信令一律忽略 */
    val endedCallIds: List<String> = emptyList(),
) {
    /** 设备开着、PeerConnection 在用 */
    val live get() = phase == CallPhase.OFFERED || phase == CallPhase.ANSWERED || phase == CallPhase.ACTIVE

    /** 屏上要显示「通话中」类标识（含响铃提醒与结束页） */
    val visible get() = phase != CallPhase.IDLE

    /** 此刻该不该有画面（发或收）：降级后为 false */
    val videoOn get() = live && degraded == null && plan?.video == true

    companion object {
        const val MAX_ENDED = 16
    }
}

sealed interface CallEvent {
    data class Signal(val payload: AssistSignalPayload) : CallEvent

    /** 通话层建好 answer */
    data class AnswerReady(val callId: String, val sdp: String) : CallEvent

    /** 通话层收集到本机候选 */
    data class LocalCandidate(val callId: String, val candidate: IceCandidateData) : CallEvent

    data class Ice(val callId: String, val state: IceState) : CallEvent

    /** 每秒一笔 getStats 样本 */
    data class Stats(val callId: String, val sample: NetSample) : CallEvent

    /** 本机设备打不开：麦克风打不开 = 结束；摄像头打不开 = 只收画面并上报 */
    data class MediaFailed(val callId: String, val issue: MediaIssue) : CallEvent

    /** 建 PeerConnection / 设 offer / 建 answer 出错 */
    data class PeerFailed(val callId: String) : CallEvent

    /** 终端这边挂断（游客点挂断，或求助单关闭） */
    data class Hangup(val reason: CallEndReason) : CallEvent

    /** 定时检查超时（通话层每秒一次即可） */
    data object Tick : CallEvent
}

sealed interface CallEffect {
    data class Send(val payload: AssistSignalPayload) : CallEffect

    /** 建 PeerConnection（用这些 ICE 服务器）、按 plan 打开设备加轨、设 offer、建 answer，完成后回 [CallEvent.AnswerReady] */
    data class StartPeer(
        val requestId: String,
        val callId: String,
        val media: AssistSignalPayloadMedia,
        val plan: MediaPlan,
        val offerSdp: String,
        val iceServers: List<AssistIceServer>,
    ) : CallEffect

    data class AddRemoteCandidate(val callId: String, val candidate: IceCandidateData) : CallEffect

    /** 停发本机画面、关掉摄像头，不再显示管理员画面（弱网降级，不重新协商） */
    data class StopVideo(val callId: String) : CallEffect

    /** 关 PeerConnection，释放摄像头与麦克风 */
    data class Release(val callId: String) : CallEffect

    data class Report(val issue: MediaIssue, val callId: String) : CallEffect
}

data class Transition(val state: CallState, val effects: List<CallEffect> = emptyList())

object CallMachine {
    fun reduce(
        s: CallState,
        e: CallEvent,
        nowMs: Long,
        local: () -> LocalMedia,
        t: CallTimeouts = CallTimeouts(),
        limits: WeakLimits = WeakNetwork.LIMITS,
    ): Transition = when (e) {
        is CallEvent.Signal -> onSignal(s, e.payload, nowMs, local)
        is CallEvent.AnswerReady -> onAnswer(s, e, nowMs)
        is CallEvent.LocalCandidate ->
            if (s.live && e.callId == s.callId) Transition(s, listOf(send(s, AssistSignalKind.CANDIDATE, CallData.candidate(e.candidate)))) else Transition(s)
        is CallEvent.Ice -> onIce(s, e, nowMs)
        is CallEvent.Stats -> onStats(s, e, limits)
        is CallEvent.MediaFailed -> onMediaFailed(s, e, nowMs)
        is CallEvent.PeerFailed -> if (s.live && e.callId == s.callId) end(s, CallEndReason.FAILED, nowMs, notify = true) else Transition(s)
        is CallEvent.Hangup -> when {
            s.live -> end(s, e.reason, nowMs, notify = true)
            // 响铃时还不知道管理员的 callId，发不了 hangup；后台 45 秒没 answer 会自己挂
            s.phase == CallPhase.RINGING -> end(s, e.reason, nowMs, notify = false)
            else -> Transition(s)
        }
        CallEvent.Tick -> onTick(s, nowMs, t)
    }

    private fun onSignal(s: CallState, p: AssistSignalPayload, nowMs: Long, local: () -> LocalMedia): Transition {
        if (p.callId in s.endedCallIds) return Transition(s)
        return when (p.kind) {
            AssistSignalKind.RING -> {
                // 正在通话：别的提醒不打断（同一终端一次一通）
                if (s.live) return Transition(s)
                Transition(
                    s.copy(
                        phase = CallPhase.RINGING,
                        requestId = p.requestId,
                        callId = null,
                        media = p.media,
                        plan = null,
                        iceServers = CallData.iceServers(p.data),
                        iceRequestId = p.requestId,
                        phaseSinceMs = nowMs,
                        connectedAtMs = null,
                        disconnectedSinceMs = null,
                        degraded = null,
                        weak = WeakState(),
                        endReason = null,
                        // ring 的 callId 是 api 的，之后不会再用；记进已结束，防止重复的 ring 再次响铃
                        endedCallIds = remember(s.endedCallIds, p.callId),
                    ),
                )
            }
            AssistSignalKind.OFFER -> onOffer(s, p, nowMs, local)
            AssistSignalKind.CANDIDATE -> {
                if (!s.live || p.callId != s.callId) return Transition(s)
                val c = CallData.candidate(p.data) ?: return Transition(s)
                Transition(s, listOf(CallEffect.AddRemoteCandidate(p.callId, c)))
            }
            AssistSignalKind.DEGRADE -> {
                if (!s.live || p.callId != s.callId || s.degraded != null || s.plan?.video != true) return Transition(s)
                Transition(s.copy(degraded = DegradeBy.REMOTE), listOf(CallEffect.StopVideo(p.callId)))
            }
            AssistSignalKind.HANGUP -> when {
                s.live && p.callId == s.callId -> end(s, CallEndReason.REMOTE, nowMs, notify = false)
                // 响铃中管理员放弃（还没发 offer）：同一张单的 hangup 都算
                s.phase == CallPhase.RINGING && p.requestId == s.requestId -> end(s, CallEndReason.REMOTE, nowMs, notify = false, extra = p.callId)
                else -> Transition(s)
            }
            // answer 只由终端发，后台不会发给终端
            AssistSignalKind.ANSWER -> Transition(s)
        }
    }

    private fun onOffer(s: CallState, p: AssistSignalPayload, nowMs: Long, local: () -> LocalMedia): Transition {
        if (s.live && p.callId == s.callId) return Transition(s) // 重复的 offer
        val sdp = CallData.offerSdp(p.data) ?: return Transition(s)
        val effects = mutableListOf<CallEffect>()
        var base = s
        if (s.live) {
            // 管理员重新打来（旧的那通终端没收到 hangup）：新 callId 取代旧的
            val old = end(s, CallEndReason.REPLACED, nowMs, notify = true)
            effects += old.effects
            base = old.state
        }
        val ice = if (base.iceRequestId == p.requestId) base.iceServers else emptyList()
        val fresh = base.copy(
            requestId = p.requestId,
            callId = p.callId,
            media = p.media,
            iceServers = ice,
            iceRequestId = if (ice.isEmpty()) null else p.requestId,
            phaseSinceMs = nowMs,
            connectedAtMs = null,
            disconnectedSinceMs = null,
            degraded = null,
            weak = WeakState(),
            endReason = null,
        )
        return when (val r = CallPolicy.plan(p.media, local())) {
            is PlanResult.Refuse -> {
                val refused = fresh.copy(phase = CallPhase.ENDED, plan = null, endReason = CallEndReason.NO_MEDIA, endedCallIds = remember(fresh.endedCallIds, p.callId))
                Transition(
                    refused,
                    effects + CallEffect.Report(r.issue, p.callId) +
                        CallEffect.Send(CallData.payload(p.requestId, p.callId, AssistSignalKind.HANGUP, p.media, CallData.withReason(CallEndReason.NO_MEDIA.wire))),
                )
            }
            is PlanResult.Go -> Transition(
                fresh.copy(phase = CallPhase.OFFERED, plan = r.plan),
                effects + r.issues.map { CallEffect.Report(it, p.callId) } +
                    CallEffect.StartPeer(p.requestId, p.callId, p.media, r.plan, sdp, ice),
            )
        }
    }

    private fun onAnswer(s: CallState, e: CallEvent.AnswerReady, nowMs: Long): Transition {
        if (s.phase != CallPhase.OFFERED || e.callId != s.callId) return Transition(s)
        val out = send(s, AssistSignalKind.ANSWER, CallData.answer(e.sdp))
        // 网关会丢弃超过 32KB 的信令，后台永远等不到 answer：直接按失败结束
        if (CallData.encodedBytes(out.payload) > CallData.MAX_PAYLOAD_BYTES) return end(s, CallEndReason.FAILED, nowMs, notify = true)
        return Transition(s.copy(phase = CallPhase.ANSWERED, phaseSinceMs = nowMs), listOf(out))
    }

    private fun onIce(s: CallState, e: CallEvent.Ice, nowMs: Long): Transition {
        if (!s.live || e.callId != s.callId) return Transition(s)
        return when (e.state) {
            IceState.CONNECTED, IceState.COMPLETED ->
                if (s.phase == CallPhase.OFFERED) Transition(s) // answer 还没发出去，等 AnswerReady
                else Transition(s.copy(phase = CallPhase.ACTIVE, connectedAtMs = s.connectedAtMs ?: nowMs, disconnectedSinceMs = null, phaseSinceMs = if (s.phase == CallPhase.ACTIVE) s.phaseSinceMs else nowMs))
            IceState.DISCONNECTED -> if (s.phase == CallPhase.ACTIVE && s.disconnectedSinceMs == null) Transition(s.copy(disconnectedSinceMs = nowMs)) else Transition(s)
            IceState.FAILED, IceState.CLOSED -> end(s, CallEndReason.NETWORK, nowMs, notify = true)
            IceState.NEW, IceState.CHECKING -> Transition(s)
        }
    }

    private fun onStats(s: CallState, e: CallEvent.Stats, limits: WeakLimits): Transition {
        if (s.phase != CallPhase.ACTIVE || e.callId != s.callId) return Transition(s)
        // 只有视频通话才需要降级；已降过的不再判
        if (!s.videoOn) return Transition(s)
        val r = WeakNetwork.step(s.weak, e.sample, limits)
        if (!r.weak) return Transition(s.copy(weak = r.state))
        val next = s.copy(weak = r.state, degraded = DegradeBy.LOCAL)
        return Transition(next, listOf(CallEffect.StopVideo(e.callId), send(next, AssistSignalKind.DEGRADE, CallData.withReason(CallData.DEGRADE_WEAK_NETWORK))))
    }

    private fun onMediaFailed(s: CallState, e: CallEvent.MediaFailed, nowMs: Long): Transition {
        if (!s.live || e.callId != s.callId) return Transition(s)
        val report = CallEffect.Report(e.issue, e.callId)
        return when (e.issue) {
            MediaIssue.CAMERA_OPEN_FAILED, MediaIssue.CAMERA_PERMISSION -> {
                // 摄像头打不开：不发画面，照常收管理员画面与声音
                val plan = s.plan?.copy(sendVideo = false)
                Transition(s.copy(plan = plan), listOf(report))
            }
            else -> {
                val ended = end(s, CallEndReason.NO_MEDIA, nowMs, notify = true)
                Transition(ended.state, listOf(report) + ended.effects)
            }
        }
    }

    private fun onTick(s: CallState, nowMs: Long, t: CallTimeouts): Transition {
        val inPhase = nowMs - s.phaseSinceMs
        return when (s.phase) {
            CallPhase.RINGING -> if (inPhase >= t.ringMs) Transition(idle(s)) else Transition(s)
            CallPhase.OFFERED -> if (inPhase >= t.answerMs) end(s, CallEndReason.FAILED, nowMs, notify = true) else Transition(s)
            CallPhase.ANSWERED -> if (inPhase >= t.connectMs) end(s, CallEndReason.NETWORK, nowMs, notify = true) else Transition(s)
            CallPhase.ACTIVE -> {
                val since = s.disconnectedSinceMs
                if (since != null && nowMs - since >= t.disconnectedMs) end(s, CallEndReason.NETWORK, nowMs, notify = true) else Transition(s)
            }
            CallPhase.ENDED -> if (inPhase >= t.endedLingerMs) Transition(idle(s)) else Transition(s)
            CallPhase.IDLE -> Transition(s)
        }
    }

    private fun end(s: CallState, reason: CallEndReason, nowMs: Long, notify: Boolean, extra: String? = null): Transition {
        val effects = mutableListOf<CallEffect>()
        val id = s.callId
        if (s.live && id != null) {
            if (notify) effects += send(s, AssistSignalKind.HANGUP, CallData.withReason(reason.wire))
            effects += CallEffect.Release(id)
        }
        var ended = s.endedCallIds
        if (id != null) ended = remember(ended, id)
        if (extra != null) ended = remember(ended, extra)
        val next = s.copy(
            phase = CallPhase.ENDED,
            endReason = reason,
            phaseSinceMs = nowMs,
            disconnectedSinceMs = null,
            weak = WeakState(),
            endedCallIds = ended,
        )
        return Transition(next, effects)
    }

    private fun idle(s: CallState) = CallState(
        endedCallIds = s.endedCallIds,
        // 同一张单可能挂断后再打：ICE 服务器留着，下一个 offer 还能用
        iceServers = s.iceServers,
        iceRequestId = s.iceRequestId,
    )

    private fun send(s: CallState, kind: AssistSignalKind, data: kotlinx.serialization.json.JsonObject?): CallEffect.Send {
        val media = if (s.degraded != null) AssistSignalPayloadMedia.VOICE else s.media ?: AssistSignalPayloadMedia.VOICE
        return CallEffect.Send(CallData.payload(s.requestId.orEmpty(), s.callId.orEmpty(), kind, media, data))
    }

    private fun remember(list: List<String>, id: String): List<String> =
        if (id in list) list else (list + id).takeLast(CallState.MAX_ENDED)
}

/**
 * 有状态的外壳：线程安全地串行喂事件、对外发布状态（:app 的通话层持有一个）。
 * 效果回调里再调 [handle]（同一线程）是可重入的。
 */
class CallController(
    private val now: () -> Long,
    private val local: () -> LocalMedia,
    private val timeouts: CallTimeouts = CallTimeouts(),
    private val onEffects: (List<CallEffect>) -> Unit,
) {
    private val _state = kotlinx.coroutines.flow.MutableStateFlow(CallState())
    val state: kotlinx.coroutines.flow.StateFlow<CallState> = _state

    /** 效果在锁内按顺序交出（不同线程的事件不会让「释放」跑到「建立」前面）；[onEffects] 里只能做不阻塞的事 */
    fun handle(e: CallEvent) {
        synchronized(this) {
            val t = CallMachine.reduce(_state.value, e, now(), local, timeouts)
            _state.value = t.state
            if (t.effects.isNotEmpty()) onEffects(t.effects)
        }
    }
}

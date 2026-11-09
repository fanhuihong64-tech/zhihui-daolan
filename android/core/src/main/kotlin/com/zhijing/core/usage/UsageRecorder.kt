package com.zhijing.core.usage

import com.zhijing.core.generated.protocol.DeviceUsageEvent
import com.zhijing.core.generated.protocol.DeviceUsageEventType
import com.zhijing.core.protocol.DeviceProtocol
import com.zhijing.core.protocol.Uuid7

/**
 * 互动事件记录入口（数据统计）：界面只管调这里，会话切分、事件信封、本地排队都在本类。
 *
 * 会话口径（总控定版）：第一次触摸开始会话（[touch]），无操作超时回到待机/屏保时结束（[endSession]）；
 * 没有会话时记任何事件都会先自动开会话。会话 ID 与事件 ID 都是 UUIDv7，服务端按事件 ID 去重。
 * 绝不采集个人信息：事件只有计数型字段与对象 ID（点位/公告）。
 */
class UsageRecorder(
    val queue: UsageQueue,
    private val nowMs: () -> Long = { System.currentTimeMillis() },
) {
    /** 当前界面语言（界面层随会话语言同步） */
    @Volatile
    var lang: String = "zh-Hans"

    /** 当前内容包发布序号（内容层同步；无内容包时 null） */
    @Volatile
    var releaseSeq: Long? = null

    @Volatile
    private var sessionId: String? = null

    @Volatile
    private var sessionStartMs: Long = 0

    val activeSessionId: String?
        get() = sessionId

    /** 第一次触摸：没有会话就开一个（并记 session.started）。已有会话只更新活跃时间，不记事件。 */
    @Synchronized
    fun touch(now: Long = nowMs()) {
        if (sessionId == null) startSession(now)
    }

    /** 开新会话；旧会话还在时先给它补一条 ended（异常路径，如内容热更新重建界面）。 */
    @Synchronized
    fun startSession(now: Long = nowMs()) {
        if (sessionId != null) endSession(now)
        val id = Uuid7.next(now)
        sessionId = id
        sessionStartMs = now
        enqueue(DeviceUsageEventType.SESSION_STARTED, now, id)
    }

    /** 结束当前会话（记 session.ended 带时长）；没有会话时什么都不做。 */
    @Synchronized
    fun endSession(now: Long = nowMs()) {
        val id = sessionId ?: return
        sessionId = null
        enqueue(
            DeviceUsageEventType.SESSION_ENDED,
            now,
            id,
            durationMs = (now - sessionStartMs).coerceAtLeast(0),
        )
    }

    /** 记一条普通事件（点位打开、路线生成、扫码带走、公告点开、求助发起等）。 */
    fun record(
        type: DeviceUsageEventType,
        objectId: String? = null,
        durationMs: Long? = null,
        completed: Boolean? = null,
        toLang: String? = null,
        now: Long = nowMs(),
    ) {
        synchronized(this) {
            if (sessionId == null) startSession(now)
            enqueue(type, now, sessionId!!, objectId, durationMs, completed, toLang)
        }
    }

    /** 语言切换：lang 记切换前语言，toLang 记新语言；之后本记录器的 lang 更新为新语言。 */
    fun languageChanged(from: String, to: String, now: Long = nowMs()) {
        synchronized(this) {
            if (sessionId == null) startSession(now)
            enqueue(DeviceUsageEventType.LANGUAGE_CHANGED, now, sessionId!!, toLang = to, langOverride = from)
            lang = to
        }
    }

    private fun enqueue(
        type: DeviceUsageEventType,
        now: Long,
        session: String,
        objectId: String? = null,
        durationMs: Long? = null,
        completed: Boolean? = null,
        toLang: String? = null,
        langOverride: String? = null,
    ) {
        queue.enqueue(
            DeviceUsageEvent(
                id = Uuid7.next(now),
                type = type,
                sessionId = session,
                lang = langOverride ?: lang,
                releaseSeq = releaseSeq,
                occurredAt = DeviceProtocol.iso(now),
                objectId = objectId,
                durationMs = durationMs,
                completed = completed,
                toLang = toLang,
            ),
        )
    }
}

/**
 * 讲解播放的事件归集：界面把播放状态快照喂进来，本类判定「播完」与「中途停」。
 * 只认点位讲解的 key（NarrationSelect.key 的「点位|语种」格式）；常用语 key（phrase| 开头）不计。
 * 同一条讲解在一次播放里只报一次：ended 报听完；key 变化/停播（key 变 null）且放过一段时报未听完。
 */
class UsageNarrationTracker(private val recorder: UsageRecorder) {
    private var key: String? = null
    private var reported = false

    @Synchronized
    fun onState(key: String?, playing: Boolean, positionMs: Long, ended: Boolean, now: Long) {
        val poiId = key?.let { poiIdOf(it) }
        if (key != this.key) {
            // 上一条被切走/停掉：放过且没报过 → 未听完
            flush(now)
            this.key = key
            reported = false
        }
        if (poiId == null) return
        // 同一条讲解重新从头播（位置回到开头）算新的一次播放，重置已报标记
        if (playing && positionMs < lastPosition && positionMs <= 1_000) reported = false
        if (ended && !reported) {
            recorder.record(
                DeviceUsageEventType.NARRATION_PLAYED,
                objectId = poiId,
                completed = true,
                now = now,
            )
            reported = true
        }
        if (playing) lastPosition = positionMs
    }

    private var lastPosition: Long = 0

    private fun flush(now: Long) {
        val poiId = key?.let { poiIdOf(it) } ?: return
        if (!reported && lastPosition > 0) {
            recorder.record(
                DeviceUsageEventType.NARRATION_PLAYED,
                objectId = poiId,
                completed = false,
                now = now,
            )
        }
        lastPosition = 0
    }

    companion object {
        /** 讲解 key 是「点位ID|语种」；常用语 key 以 phrase| 开头，不算讲解。 */
        fun poiIdOf(key: String): String? {
            if (key.startsWith("phrase|")) return null
            val poi = key.substringBefore('|')
            return poi.takeIf { it.isNotEmpty() && key.contains('|') }
        }
    }
}

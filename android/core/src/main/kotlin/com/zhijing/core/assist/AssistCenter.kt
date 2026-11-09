package com.zhijing.core.assist

import com.zhijing.core.generated.protocol.AssistAckPayload
import com.zhijing.core.generated.protocol.AssistHandling
import com.zhijing.core.generated.protocol.AssistRaisePayload
import com.zhijing.core.generated.protocol.AssistReason
import com.zhijing.core.generated.protocol.AssistReplyPayload
import com.zhijing.core.generated.protocol.AssistStatus
import com.zhijing.core.generated.protocol.AssistTier
import com.zhijing.core.generated.protocol.DeviceCapabilities
import com.zhijing.core.protocol.DeviceProtocol
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.io.File
import java.security.SecureRandom

/** 往网关发一条 assist.raise；只在长连接在线时发，发不出去返回 false（由 [AssistCenter] 自己排队，不进网关的通用队列） */
fun interface AssistLink {
    fun raise(payload: AssistRaisePayload): Boolean
}

/** 还没收到 assist.ack 的求助（落盘，重启后仍会补发） */
@Serializable
data class PendingRaise(
    val localId: String,
    val reason: AssistReason,
    val raisedAt: String,
    val raisedAtMs: Long,
    val lang: String? = null,
    /** 第一次没能直接发出（断网），或发出后连接断了没等到回执：之后的发送都标 queued */
    val queued: Boolean = false,
)

interface AssistQueueStore {
    fun load(): List<PendingRaise>
    fun save(items: List<PendingRaise>)
}

class MemoryAssistQueueStore : AssistQueueStore {
    private var items: List<PendingRaise> = emptyList()
    override fun load() = items
    override fun save(items: List<PendingRaise>) {
        this.items = items
    }
}

/** 落盘：一个 JSON 数组，先写临时文件再改名；读坏了按空处理（求助不能因为一个坏文件发不出去） */
class FileAssistQueueStore(private val file: File) : AssistQueueStore {
    private val serializer = ListSerializer(PendingRaise.serializer())

    override fun load(): List<PendingRaise> =
        runCatching { DeviceProtocol.json.decodeFromString(serializer, file.readText()) }.getOrDefault(emptyList())

    override fun save(items: List<PendingRaise>) {
        runCatching {
            file.parentFile?.mkdirs()
            val tmp = File(file.path + ".tmp")
            tmp.writeText(DeviceProtocol.json.encodeToString(serializer, items))
            if (!tmp.renameTo(file)) {
                file.delete()
                tmp.renameTo(file)
            }
        }
    }
}

/** 求助发送进度 */
enum class AssistPhase {
    /** 断网，已在本地排队，联网后自动补发 */
    QUEUED,

    /** 已发出，等后台回执 */
    SENT,

    /** 后台已受理（assist.ack） */
    ACKED,
}

/** 屏上正在显示的这次求助 */
data class AssistView(
    val localId: String,
    val reason: AssistReason,
    /** 这次能提供的档位：在线时取设备能力，断网为仅报警 */
    val tier: AssistTier,
    val phase: AssistPhase,
    val raisedAtMs: Long,
    val requestId: String? = null,
    val status: AssistStatus? = null,
    val handling: AssistHandling? = null,
    /** 被并进 60 秒内的同一张求助单 */
    val merged: Boolean = false,
    /** 管理员的文字回复（文字档，先到先显示） */
    val replies: List<AssistReplyPayload> = emptyList(),
) {
    val closed: Boolean get() = status == AssistStatus.RESOLVED || status == AssistStatus.FALSE_ALARM
}

sealed interface RaiseResult {
    val view: AssistView

    /** 直接发出了 */
    data class Sent(override val view: AssistView) : RaiseResult

    /** 断网，已排队 */
    data class Queued(override val view: AssistView) : RaiseResult

    /** 60 秒内的重复按压：不再发，沿用上一次 */
    data class Duplicate(override val view: AssistView) : RaiseResult
}

/**
 * 终端求助中心：防误触去重、断网排队补发、回执与文字回复。纯 Kotlin，界面与网关都只跟它说话。
 *
 * - 去重：同一台设备 [dedupeMs]（60 秒）内再按只算一次，不管选的原因（后台同样按 60 秒合并，两边一致）。
 * - 发送：在线时直接发 assist.raise；发不出去进本地队列（落盘），屏上显示救援电话；
 *   连上网关（hello）时 [setOnline] 补发队列里所有没收到回执的，queued = true，localId 不变（后台按它去重）。
 * - 回执：assist.ack 清掉对应排队项并把屏上状态改为「已通知管理员」；assist.reply 按 replyId 去重追加。
 */
class AssistCenter(
    private val store: AssistQueueStore,
    private val capabilities: () -> DeviceCapabilities?,
    private val clock: () -> Long = System::currentTimeMillis,
    private val newLocalId: () -> String = ::randomLocalId,
    private val dedupeMs: Long = DEDUPE_MS,
) {
    private val lock = Any()
    private var pending: List<PendingRaise> = store.load()
    private var lastAcceptedMs: Long? = null

    @Volatile
    var link: AssistLink? = null

    /**
     * 新求助被受理时回调（已发送或已排队都算；60 秒去重命中的重复按压不触发）。
     * 数据统计把 assist.requested 记在这里：游客取消选原因、关掉求助页都不经过受理，
     * 不会误记；补发队列也不重复触发（只在受理这一刻记一次）。
     */
    @Volatile
    var onAccepted: ((PendingRaise) -> Unit)? = null

    private val _online = MutableStateFlow(false)

    /** 网关长连接在线（hello 之后）；界面据此决定显示哪些电话 */
    val online: StateFlow<Boolean> = _online.asStateFlow()

    private val _view = MutableStateFlow<AssistView?>(null)

    /** 屏上显示的求助；游客关掉后为 null（最近一次仍在 [latest] 里，回执与回复照样记上） */
    val view: StateFlow<AssistView?> = _view.asStateFlow()

    private var latest: AssistView? = null
    private var visible = false

    private fun publish(v: AssistView?, show: Boolean = visible) {
        latest = v
        visible = show && v != null
        _view.value = if (visible) v else null
    }

    fun pendingCount(): Int = synchronized(lock) { pending.size }

    fun pending(): List<PendingRaise> = synchronized(lock) { pending }

    /** 游客确认一次求助 */
    fun raise(reason: AssistReason, lang: String?): RaiseResult = synchronized(lock) {
        val now = clock()
        val last = lastAcceptedMs
        val current = latest
        if (last != null && current != null && now - last in 0 until dedupeMs) {
            publish(current, show = true)
            return RaiseResult.Duplicate(current)
        }
        lastAcceptedMs = now
        val item = PendingRaise(newLocalId(), reason, DeviceProtocol.iso(now), now, lang)
        val sent = _online.value && trySend(item)
        val entry = if (sent) item else item.copy(queued = true)
        pending = (pending + entry).takeLast(MAX_PENDING)
        store.save(pending)
        val capTier = capabilities()?.tier
        val view = AssistView(
            localId = entry.localId,
            reason = reason,
            tier = AssistTiers.effective(capTier, if (sent) NetQuality.GOOD else NetQuality.OFFLINE),
            phase = if (sent) AssistPhase.SENT else AssistPhase.QUEUED,
            raisedAtMs = now,
        )
        publish(view, show = true)
        onAccepted?.invoke(entry)
        if (sent) RaiseResult.Sent(view) else RaiseResult.Queued(view)
    }

    /** 长连接状态变化：上线时补发队列 */
    fun setOnline(value: Boolean) {
        _online.value = value
        if (value) flush()
    }

    /** 补发所有没收到回执的求助（按按下的先后）；发出后队列项保留到回执为止 */
    fun flush(): Int = synchronized(lock) {
        if (!_online.value || pending.isEmpty()) return 0
        var sent = 0
        val next = pending.sortedBy { it.raisedAtMs }.map { p ->
            val item = p.copy(queued = true)
            if (trySend(item)) sent++
            item
        }
        pending = next
        store.save(pending)
        val v = latest
        if (sent > 0 && v != null && v.phase == AssistPhase.QUEUED && pending.any { it.localId == v.localId }) {
            publish(v.copy(phase = AssistPhase.SENT, tier = AssistTiers.effective(capabilities()?.tier, NetQuality.GOOD)))
        }
        sent
    }

    fun onAck(ack: AssistAckPayload) = synchronized(lock) {
        if (pending.any { it.localId == ack.localId }) {
            pending = pending.filterNot { it.localId == ack.localId }
            store.save(pending)
        }
        val v = latest ?: return@synchronized
        if (v.localId != ack.localId && v.requestId != ack.requestId) return@synchronized
        val tier = if (v.tier == AssistTier.ALARM) AssistTiers.effective(capabilities()?.tier, NetQuality.GOOD) else v.tier
        publish(v.copy(
            phase = AssistPhase.ACKED,
            requestId = ack.requestId,
            status = ack.status,
            handling = ack.handling ?: v.handling,
            merged = v.merged || ack.merged,
            tier = tier,
        ))
    }

    fun onReply(reply: AssistReplyPayload) = synchronized(lock) {
        val v = latest ?: return@synchronized
        if (v.localId != reply.localId && v.requestId != reply.requestId) return@synchronized
        if (v.replies.any { it.replyId == reply.replyId }) return@synchronized
        publish(v.copy(replies = v.replies + reply, requestId = v.requestId ?: reply.requestId))
    }

    /** 游客关掉求助页（排队项不受影响，联网后照样补发） */
    fun dismiss() = synchronized(lock) {
        publish(latest, show = false)
    }

    /** 最近一次求助（不管屏上是否还开着） */
    fun latest(): AssistView? = synchronized(lock) { latest }

    private fun trySend(p: PendingRaise): Boolean {
        val l = link ?: return false
        val caps = capabilities()
        val payload = AssistRaisePayload(
            localId = p.localId,
            reason = p.reason,
            tier = AssistTiers.effective(caps?.tier, NetQuality.GOOD),
            raisedAt = p.raisedAt,
            queued = p.queued,
            lang = p.lang,
            capabilities = caps,
        )
        return runCatching { l.raise(payload) }.getOrDefault(false)
    }

    companion object {
        const val DEDUPE_MS = 60_000L
        const val MAX_PENDING = 20
        private val random = SecureRandom()

        /** 32 位：a + 31 位十六进制，满足契约的 8–64 位字母数字 _ - */
        fun randomLocalId(): String {
            val b = ByteArray(16).also(random::nextBytes)
            return "a" + b.joinToString("") { "%02x".format(it.toInt() and 0xFF) }.substring(1)
        }
    }
}

package com.zhijing.core.gateway

import com.zhijing.core.activation.DeviceApiException
import com.zhijing.core.activation.DeviceErrorText
import com.zhijing.core.generated.protocol.DeviceAuthRefresh
import com.zhijing.core.generated.protocol.DeviceCommandAck
import com.zhijing.core.generated.protocol.DeviceCommandKind
import com.zhijing.core.generated.protocol.DeviceCommandPayload
import com.zhijing.core.generated.protocol.DeviceCommandPhase
import com.zhijing.core.generated.protocol.DeviceEnvelope
import com.zhijing.core.generated.protocol.DeviceErrorInfo
import com.zhijing.core.generated.protocol.DeviceErrorPayload
import com.zhijing.core.generated.protocol.DeviceEventKind
import com.zhijing.core.generated.protocol.DeviceEventPayload
import com.zhijing.core.generated.protocol.DeviceEventPayloadLevel
import com.zhijing.core.generated.protocol.DeviceHeartbeatPayload
import com.zhijing.core.generated.protocol.DeviceHello
import com.zhijing.core.generated.protocol.DeviceMessageType
import com.zhijing.core.generated.protocol.DeviceOfflineSummary
import com.zhijing.core.generated.protocol.DeviceRolloutNoticeShown
import com.zhijing.core.generated.protocol.DeviceUsageBatch
import com.zhijing.core.generated.protocol.RolloutNoticePayload
import com.zhijing.core.protocol.DeviceProtocol
import com.zhijing.core.usage.UsageQueue
import com.zhijing.core.protocol.ServerClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.random.Random

/** 长连接状态（给界面与心跳用）。 */
sealed interface GatewayState {
    data object Idle : GatewayState
    data object Connecting : GatewayState
    data class Online(val sessionId: String, val sinceMs: Long) : GatewayState
    data class Reconnecting(val attempt: Int, val retryAtMs: Long, val reason: String) : GatewayState

    /** 4409：同一设备身份在另一台终端上连上了，不抢回 */
    data class Replaced(val reason: String) : GatewayState

    /** 4403 / 已退役：凭据已清，回设备码页 */
    data class Revoked(val reason: String) : GatewayState
}

/** 指令执行结果。[afterAck] 在最终回执发出后执行（重启要先回执再重启）。 */
class CommandOutcome(
    val phase: DeviceCommandPhase,
    val result: JsonObject? = null,
    val error: DeviceErrorInfo? = null,
    val afterAck: (suspend () -> Unit)? = null,
) {
    companion object {
        fun ok(result: JsonObject? = null, afterAck: (suspend () -> Unit)? = null) =
            CommandOutcome(DeviceCommandPhase.SUCCEEDED, result, null, afterAck)

        fun rejected(code: String, message: String) = CommandOutcome(DeviceCommandPhase.REJECTED, null, DeviceErrorInfo(code, message))
        fun failed(code: String, message: String) = CommandOutcome(DeviceCommandPhase.FAILED, null, DeviceErrorInfo(code, message))
    }
}

interface CommandExecutor {
    suspend fun execute(command: DeviceCommandPayload): CommandOutcome

    /** 带进度的执行（长任务用 [progress] 发 phase = progress 的中间回执，离线时不排队）；默认同 [execute] */
    suspend fun execute(command: DeviceCommandPayload, progress: (JsonObject) -> Unit): CommandOutcome = execute(command)

    /**
     * 长任务（更新内容）：不受 60 秒超时；不随一次连接断开而取消（挂在 [GatewayClient.run] 的作用域里）；
     * 执行中被重启打断后同一指令再次下发时重新执行（下载从断点续传），而不是回 interrupted。
     */
    fun isLongRunning(kind: DeviceCommandKind): Boolean = false
}

interface Telemetry {
    suspend fun heartbeat(seq: Long, clockSkewMs: Long?): DeviceHeartbeatPayload
}

/**
 * 设备网关长连接（docs/历史/M1-实施计划.md §3.4–§3.8）：
 * - OkHttp WebSocket，`Authorization: Bearer <令牌>`；收到 hello 才算在线，按 hello 的周期发心跳，用 serverTime 对时；
 * - 令牌到期前 5 分钟换新令牌并发 `auth.refresh`；
 * - 断开按关闭码处理（[CloseCodePolicy]），重连指数退避 + 抖动，网络恢复时 [networkAvailable] 立即重连；
 * - 指令按 commandId 去重（[CommandLedger]，最近 500 条，落盘），过期指令回 rejected；
 * - 离线时回执与事件进本地队列（上限 [MAX_PENDING]），重连后先发回执再发事件；心跳不排队，
 *   改为按 [offlineSampleMs] 记离线样本（[OfflineHeartbeats]），重连后作为 offlineSummary 事件一次补交；
 * - 每次连上（hello）后调 [onOnline]（内容对账）；凭据轮换后 [reauthenticate] 用新凭据换令牌并在线续期，不断线。
 * 令牌不进日志。
 */
class GatewayClient(
    http: OkHttpClient,
    private val tokens: TokenProvider,
    private val gatewayUrl: (GrantedToken) -> String,
    private val telemetry: Telemetry,
    private val executor: CommandExecutor,
    private val ledger: CommandLedger,
    private val clock: ServerClock,
    private val onRevoked: suspend (reason: String) -> Unit,
    private val log: (String) -> Unit = {},
    random: Random = Random.Default,
    private val offline: OfflineHeartbeats? = null,
    private val offlineSampleMs: Long = OFFLINE_SAMPLE_MS,
    private val onOnline: suspend (sessionId: String) -> Unit = {},
    /** 现场求助下行（assist.ack / assist.reply / assist.signal），交给求助中心处理 */
    private val onAssist: (DeviceMessageType, JsonObject) -> Unit = { _, _ -> },
    /** 下发提示（rollout.notice）：新 App 收到即显示；旧 App 解不出类型时按未知消息忽略 */
    private val onRolloutNotice: (RolloutNoticePayload) -> Unit = {},
    private val usage: UsageQueue? = null,
) {
    private val client = http.newBuilder()
        .pingInterval(20, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()
    private val backoff = Backoff(random = random)
    private val wake = Channel<Unit>(Channel.CONFLATED)
    private val _state = MutableStateFlow<GatewayState>(GatewayState.Idle)
    val state: StateFlow<GatewayState> = _state.asStateFlow()

    @Volatile
    private var live: WebSocket? = null

    @Volatile
    private var grant: GrantedToken? = null
    private val pendingAcks = ArrayDeque<String>()
    private val pendingEvents = ArrayDeque<String>()
    private var heartbeatSeq = 0L

    /** 长任务的作用域（[run] 期间有效） */
    @Volatile
    private var longScope: CoroutineScope? = null
    private val running: MutableSet<String> = ConcurrentHashMap.newKeySet()

    /** 网络恢复 / 变化：结束退避等待，立即重连 */
    fun networkAvailable() {
        wake.trySend(Unit)
    }

    /** 上报一条终端事件（离线时排队） */
    fun report(event: DeviceEventPayload) {
        send(DeviceMessageType.EVENT, DeviceProtocol.payload(event))
    }

    /** 下发提示真的显示出来了：后台据此把目标从「已送达」升级为「已通知」（离线排队，重连补发） */
    fun reportNoticeShown(rolloutId: String) {
        report(
            DeviceEventPayload(
                kind = DeviceEventKind.ROLLOUT_NOTICE_SHOWN,
                level = DeviceEventPayloadLevel.INFO,
                message = "已显示下发提示",
                data = DeviceProtocol.payload(DeviceRolloutNoticeShown(rolloutId)),
            ),
        )
    }

    /** 立即补发心跳的唤醒口（与周期心跳共用序号，不另起节奏） */
    private val heartbeatWake = Channel<Unit>(Channel.CONFLATED)

    /**
     * 立即补发一次心跳（第七件·11：终端本地改了音量 / 亮度后，把实际值马上送上去，不等周期心跳）。
     * 没有连接时（心跳循环不在跑）信号留在通道里，下次连上发完第一条周期心跳后顺带再对一次账，无副作用。
     */
    fun heartbeatNow() {
        heartbeatWake.trySend(Unit)
    }

    /** 只在在线时发（不进通用离线队列）：现场求助自己排队、自己补发。发出去返回 true */
    fun sendLive(type: DeviceMessageType, payload: JsonObject): Boolean {
        val ws = live ?: return false
        return ws.send(DeviceProtocol.encode(DeviceProtocol.envelope(type, payload, clock.nowMs())))
    }

    /** 凭据轮换后：用新凭据换令牌，在线时发 auth.refresh 续期（不断线）；离线时下次连接自然用新令牌 */
    suspend fun reauthenticate() {
        val next = tokens.token(forceNew = true)
        grant = next
        send(DeviceMessageType.AUTH_REFRESH, DeviceProtocol.payload(DeviceAuthRefresh(next.token)))
    }

    /** 一直运行到凭据被吊销 / 退役（返回）或协程取消；被顶替（4409）时停一段时间后再试。 */
    suspend fun run(): Unit = coroutineScope {
        longScope = this
        if (offline != null) launch { offlineLoop(offline) }
        try {
            runLoop()
        } finally {
            longScope = null
            coroutineContext.cancelChildren()
        }
    }

    private suspend fun runLoop() {
        var refresh = false
        while (true) {
            val token = try {
                tokens.token(forceNew = refresh)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (e is DeviceApiException && TokenFailurePolicy.clearsCredentials(e.code)) {
                    revoke(DeviceErrorText.of(e))
                    return
                }
                offline?.wentOffline(clock.localNow())
                waitBackoff(0, "换令牌失败：${DeviceErrorText.of(e)}")
                continue
            }
            grant = token
            refresh = false
            val end = connectOnce(token)
            offline?.wentOffline(clock.localNow())
            if (end.wasOnline) backoff.reset()
            log("连接结束 code=${end.code}")
            when (val action = CloseCodePolicy.decide(end.code)) {
                is CloseAction.ClearCredentials -> {
                    revoke(action.reason)
                    return
                }
                is CloseAction.StandDown -> {
                    _state.value = GatewayState.Replaced(action.reason)
                    // 不永远离线：隔一段时间再试；网络恢复等唤醒信号不提前抢回
                    delay(action.retryAfterMs)
                    backoff.reset()
                }
                is CloseAction.Reconnect -> {
                    refresh = action.refreshToken
                    waitBackoff(action.minDelayMs, action.reason)
                }
            }
        }
    }

    private suspend fun revoke(reason: String) {
        tokens.clear()
        _state.value = GatewayState.Revoked(reason)
        onRevoked(reason)
    }

    private suspend fun waitBackoff(minDelayMs: Long, reason: String) {
        val wait = maxOf(minDelayMs, backoff.next())
        _state.value = GatewayState.Reconnecting(backoff.attempt, clock.localNow() + wait, reason)
        if (minDelayMs > 0) delay(minDelayMs)
        val rest = wait - minDelayMs
        if (rest > 0) {
            val woken = withTimeoutOrNull(rest) { wake.receive() } != null
            if (woken) backoff.reset()
        }
    }

    private sealed interface WsEvent {
        data class Text(val text: String) : WsEvent
        data class Closed(val code: Int, val reason: String) : WsEvent
        data class Failure(val httpStatus: Int?, val message: String) : WsEvent
    }

    private class SessionEnd(val code: Int, val wasOnline: Boolean)

    private suspend fun connectOnce(token: GrantedToken): SessionEnd = coroutineScope {
        _state.value = GatewayState.Connecting
        val events = Channel<WsEvent>(Channel.UNLIMITED)
        val url = gatewayUrl(token)
        val request = Request.Builder().url(url).header("Authorization", "Bearer ${token.token}").build()
        val socket = client.newWebSocket(
            request,
            object : WebSocketListener() {
                override fun onMessage(webSocket: WebSocket, text: String) {
                    events.trySend(WsEvent.Text(text))
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(code, null)
                    events.trySend(WsEvent.Closed(code, reason))
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    events.trySend(WsEvent.Closed(code, reason))
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    events.trySend(WsEvent.Failure(response?.code, t.javaClass.simpleName))
                }
            },
        )
        val session = Job(coroutineContext[Job])
        val sessionScope = CoroutineScope(coroutineContext + session)
        var wasOnline = false
        try {
            for (event in events) {
                when (event) {
                    is WsEvent.Text -> if (onText(event.text, socket, sessionScope)) wasOnline = true
                    is WsEvent.Closed -> return@coroutineScope SessionEnd(event.code, wasOnline)
                    is WsEvent.Failure -> {
                        // 握手被拒：401 令牌问题（换令牌重连），其余当网络中断
                        val code = if (event.httpStatus == 401) CloseCodePolicy.TOKEN_INVALID else CloseCodePolicy.NETWORK_LOST
                        log("连接失败 http=${event.httpStatus} ${event.message}")
                        return@coroutineScope SessionEnd(code, wasOnline)
                    }
                }
            }
            SessionEnd(CloseCodePolicy.NETWORK_LOST, wasOnline)
        } finally {
            live = null
            session.cancel()
            socket.cancel()
        }
    }

    /** 返回 true 表示这条消息让连接进入在线（hello）。 */
    private fun onText(text: String, socket: WebSocket, scope: CoroutineScope): Boolean {
        val env = runCatching { DeviceProtocol.json.decodeFromString(DeviceEnvelope.serializer(), text) }.getOrElse {
            log("忽略无法解析的消息")
            return false
        }
        when (env.type) {
            DeviceMessageType.HELLO -> {
                val hello = runCatching { DeviceProtocol.json.decodeFromJsonElement(DeviceHello.serializer(), env.payload) }
                    .getOrElse { return false }
                runCatching { clock.observe(DeviceProtocol.parseIso(hello.serverTime)) }
                live = socket
                _state.value = GatewayState.Online(hello.sessionId, clock.localNow())
                flushPending(socket)
                offline?.drain(clock.localNow())?.let { report(offlineEvent(it)) }
                scope.launch { runCatching { flushUsage(socket) } }
                scope.launch {
                    runCatching { onOnline(hello.sessionId) }.onFailure { if (it is CancellationException) throw it }
                }
                scope.launch { heartbeatLoop(hello.heartbeatSeconds.coerceIn(5, 300)) }
                scope.launch { refreshLoop() }
                return true
            }
            DeviceMessageType.COMMAND -> {
                val cmd = runCatching { DeviceProtocol.json.decodeFromJsonElement(DeviceCommandPayload.serializer(), env.payload) }
                    .getOrElse {
                        log("忽略无法解析的指令")
                        return false
                    }
                val target = if (executor.isLongRunning(cmd.kind)) longScope ?: scope else scope
                target.launch { handleCommand(cmd) }
            }
            DeviceMessageType.ERROR -> {
                val err = runCatching { DeviceProtocol.json.decodeFromJsonElement(DeviceErrorPayload.serializer(), env.payload) }.getOrNull()
                log("网关错误 ${err?.code} close=${err?.closeCode}")
            }
            DeviceMessageType.ASSIST_ACK, DeviceMessageType.ASSIST_REPLY, DeviceMessageType.ASSIST_SIGNAL ->
                runCatching { onAssist(env.type, env.payload) }.onFailure { log("求助消息处理失败：${it.javaClass.simpleName}") }
            DeviceMessageType.ROLLOUT_NOTICE -> {
                // 新提示；解不出来（旧网关 / 以后新增的类型）按未知消息忽略，不断线
                val notice = runCatching { DeviceProtocol.json.decodeFromJsonElement(RolloutNoticePayload.serializer(), env.payload) }
                    .getOrElse {
                        log("忽略无法解析的下发提示")
                        return false
                    }
                runCatching { onRolloutNotice(notice) }.onFailure { log("下发提示处理失败：${it.javaClass.simpleName}") }
            }
            else -> Unit
        }
        return false
    }

    private suspend fun heartbeatLoop(seconds: Long) {
        while (true) {
            try {
                val hb = telemetry.heartbeat(++heartbeatSeq, clock.skewMs)
                send(DeviceMessageType.HEARTBEAT, DeviceProtocol.payload(hb))
                // 在线时顺带把互动事件队列排空（断线时 socket.send 返回 false 自动停，事件仍在队列里）
                live?.let { runCatching { flushUsage(it) } }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log("心跳采集失败 ${e.javaClass.simpleName}")
            }
            // 周期等待可被 heartbeatNow 打断：本地配置一变就立刻补发一条（遥测键仍是心跳载荷那一套，不改协议形状）
            withTimeoutOrNull(seconds * 1000) { heartbeatWake.receive() }
        }
    }

    /**
     * 互动事件批量上报（数据统计）：从 [usage] 队列按批取（≤500 条且 ≤128 KB），直发当前连接，
     * 发送成功才出队；服务端按事件 ID 幂等，重发不重复计数。不走 pendingEvents 排队，避免双份积压。
     * 加锁：连上时与心跳时可能同时排空，不加锁两路会取到同一批、各出队一次，把下一批没发就丢了。
     */
    @Synchronized
    private fun flushUsage(socket: WebSocket) {
        val queue = usage ?: return
        while (true) {
            val batch = queue.peekBatch() ?: return
            val payload = DeviceEventPayload(
                kind = DeviceEventKind.USAGE_BATCH,
                level = DeviceEventPayloadLevel.INFO,
                message = "互动事件 ${batch.size} 条",
                data = DeviceProtocol.payload(DeviceUsageBatch(batch)),
            )
            val text = DeviceProtocol.encode(
                DeviceProtocol.envelope(DeviceMessageType.EVENT, DeviceProtocol.payload(payload), clock.nowMs()),
            )
            if (!socket.send(text)) return
            queue.ack(batch.size)
        }
    }

    /** 离线期按周期记心跳样本（只在失联且有记录起点时记） */
    private suspend fun offlineLoop(recorder: OfflineHeartbeats) {
        while (true) {
            delay(offlineSampleMs)
            if (live != null || !recorder.recording) continue
            try {
                recorder.record(clock.localNow(), telemetry.heartbeat(++heartbeatSeq, clock.skewMs))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log("离线心跳采集失败 ${e.javaClass.simpleName}")
            }
        }
    }

    private suspend fun refreshLoop() {
        while (true) {
            val current = grant ?: return
            val wait = current.expiresAtMs - DeviceTokenProvider.MIN_REMAINING_MS - clock.localNow()
            if (wait > 0) delay(wait)
            val next = try {
                tokens.token(forceNew = true)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // 到期仍没续上，网关会以 4401 断开，重连时再换
                delay(REFRESH_RETRY_MS)
                continue
            }
            grant = next
            send(DeviceMessageType.AUTH_REFRESH, DeviceProtocol.payload(DeviceAuthRefresh(next.token)))
        }
    }

    internal suspend fun handleCommand(cmd: DeviceCommandPayload) {
        val long = executor.isLongRunning(cmd.kind)
        if (long && cmd.commandId in running) return // 正在执行（重连后重复下发）：进度与最终回执照常会发
        val existing = ledger.get(cmd.commandId)
        if (existing != null && !(long && existing.finalAck == null)) {
            // 重复下发：不再执行。之前的最终回执可能没送达，补发一次；执行中被打断的，如实回失败
            val ack = existing.finalAck ?: ackJson(
                cmd.commandId,
                CommandOutcome.failed("interrupted", "执行过程中终端重启或崩溃，未确认是否完成"),
            ).also { ledger.record(cmd.commandId, it) }
            sendRaw(DeviceMessageType.COMMAND_ACK, ack)
            return
        }
        val expired = runCatching { DeviceProtocol.parseIso(cmd.expiresAt) < clock.nowMs() }.getOrDefault(false)
        if (expired) {
            val ack = ackJson(cmd.commandId, CommandOutcome.rejected("expired", "指令已过期"))
            ledger.record(cmd.commandId, ack)
            sendRaw(DeviceMessageType.COMMAND_ACK, ack)
            return
        }
        ledger.record(cmd.commandId, null)
        sendRaw(DeviceMessageType.COMMAND_ACK, ackJson(cmd.commandId, CommandOutcome(DeviceCommandPhase.RECEIVED)))
        if (long) running += cmd.commandId
        val outcome = try {
            withTimeout(if (long) LONG_COMMAND_TIMEOUT_MS else COMMAND_TIMEOUT_MS) {
                executor.execute(cmd) { result ->
                    // 中间进度只在在线时发：离线排队没有意义（最终回执会排队补发）
                    val text = ackJson(cmd.commandId, CommandOutcome(DeviceCommandPhase.PROGRESS, result))
                    sendIfOnline(DeviceMessageType.COMMAND_ACK, text)
                }
            }
        } catch (e: TimeoutCancellationException) {
            CommandOutcome.failed("timeout", "执行超时")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            CommandOutcome.failed("error", e.message ?: e.javaClass.simpleName)
        } finally {
            running -= cmd.commandId
        }
        val ack = ackJson(cmd.commandId, outcome)
        ledger.record(cmd.commandId, ack)
        sendRaw(DeviceMessageType.COMMAND_ACK, ack)
        outcome.afterAck?.let {
            delay(AFTER_ACK_DELAY_MS)
            it()
        }
    }

    private fun ackJson(commandId: String, outcome: CommandOutcome): String =
        DeviceProtocol.json.encodeToString(
            DeviceCommandAck.serializer(),
            DeviceCommandAck(commandId, outcome.phase, outcome.error, outcome.result),
        )

    private fun sendRaw(type: DeviceMessageType, payloadJson: String) {
        send(type, DeviceProtocol.json.parseToJsonElement(payloadJson) as JsonObject)
    }

    private fun sendIfOnline(type: DeviceMessageType, payloadJson: String) {
        val payload = DeviceProtocol.json.parseToJsonElement(payloadJson) as JsonObject
        live?.send(DeviceProtocol.encode(DeviceProtocol.envelope(type, payload, clock.nowMs())))
    }

    private fun send(type: DeviceMessageType, payload: JsonObject) {
        val text = DeviceProtocol.encode(DeviceProtocol.envelope(type, payload, clock.nowMs()))
        val ws = live
        if (ws != null && ws.send(text)) return
        if (type == DeviceMessageType.HEARTBEAT || type == DeviceMessageType.AUTH_REFRESH) return
        synchronized(pendingAcks) {
            val queue = if (type == DeviceMessageType.COMMAND_ACK) pendingAcks else pendingEvents
            queue.addLast(text)
            // 满了先丢最旧的事件，回执尽量保留
            while (pendingAcks.size + pendingEvents.size > MAX_PENDING) {
                if (pendingEvents.isNotEmpty()) pendingEvents.removeFirst() else pendingAcks.removeFirst()
            }
        }
    }

    private fun flushPending(ws: WebSocket) {
        val batch = synchronized(pendingAcks) {
            (pendingAcks + pendingEvents).also {
                pendingAcks.clear()
                pendingEvents.clear()
            }
        }
        batch.forEach { ws.send(it) }
    }

    fun pendingCount(): Int = synchronized(pendingAcks) { pendingAcks.size + pendingEvents.size }

    companion object {
        const val MAX_PENDING = 1000
        const val COMMAND_TIMEOUT_MS = 60_000L

        /** 长任务（更新内容）上限：指令有效期 7 天，单次执行给 24 小时（限速下载大包也够） */
        const val LONG_COMMAND_TIMEOUT_MS = 24 * 3_600_000L
        const val AFTER_ACK_DELAY_MS = 1_500L
        const val REFRESH_RETRY_MS = 30_000L

        /** 离线样本间隔：5 分钟一条，288 条约 24 小时 */
        const val OFFLINE_SAMPLE_MS = 5 * 60_000L

        fun offlineEvent(summary: DeviceOfflineSummary): DeviceEventPayload {
            val minutes = runCatching {
                (DeviceProtocol.parseIso(summary.offlineTo) - DeviceProtocol.parseIso(summary.offlineFrom)) / 60_000
            }.getOrDefault(0L)
            return DeviceEventPayload(
                kind = DeviceEventKind.OFFLINE_SUMMARY,
                level = DeviceEventPayloadLevel.INFO,
                message = "离线约 $minutes 分钟，补报 ${summary.samples.size} 条心跳" +
                    if (summary.dropped > 0) "（更早的 ${summary.dropped} 条已丢弃）" else "",
                data = DeviceProtocol.payload(summary),
            )
        }
    }
}

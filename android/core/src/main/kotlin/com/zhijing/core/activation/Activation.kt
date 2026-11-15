package com.zhijing.core.activation

import com.zhijing.core.gateway.Backoff
import com.zhijing.core.generated.protocol.DeviceActivateRequest
import com.zhijing.core.generated.protocol.DeviceActivation
import com.zhijing.core.generated.protocol.DevicePollRequest
import com.zhijing.core.generated.protocol.DevicePollResponseState
import com.zhijing.core.generated.protocol.DeviceRegisterRequest
import com.zhijing.core.generated.protocol.DeviceRegisterResponse
import com.zhijing.core.protocol.DeviceProtocol
import com.zhijing.core.protocol.ServerClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.random.Random

/** 设备码页看到的激活状态。 */
sealed interface ActivationUi {
    /** 构建时没给服务器地址，也还没经 U 盘 / 扫码配网写入 */
    data object NotConfigured : ActivationUi

    data object Registering : ActivationUi

    /**
     * 设备码已领到，等后台认领（长轮询中）。
     * @param rotatesAtMs 本地时间：到这个时间点终端自动重新注册换码（到期前 1 分钟）
     * @param connectionIssue 长轮询暂时连不上（码仍有效，正在重试）
     */
    data class Waiting(
        val deviceCode: String,
        val claimUrl: String?,
        val rotatesAtMs: Long,
        val connectionIssue: Boolean = false,
    ) : ActivationUi

    /** 注册失败，[retryAtMs]（本地时间）自动重试 */
    data class Retrying(val reason: String, val retryAtMs: Long) : ActivationUi

    data class Activated(val activation: DeviceActivation) : ActivationUi
}

/** 一次激活码提交的结果。 */
sealed interface CodeAttempt {
    data class Success(val activation: DeviceActivation) : CodeAttempt
    data class Malformed(val check: CodeCheck) : CodeAttempt
    data class Invalid(val remaining: Int) : CodeAttempt
    data class CoolingDown(val untilMs: Long) : CodeAttempt
    data class Failed(val reason: String) : CodeAttempt
}

/**
 * 激活流程（docs/历史/M1-实施计划.md §3.2）：注册领设备码 → 长轮询等后台认领 → 到期前 1 分钟重新注册轮换（同一指纹 + 公钥，旧码立即失效）；
 * 或者在等待中用激活码激活。拿到激活结果后调 [onActivated]（保存凭据），[run] 返回。
 *
 * 不伪造任何状态：连不上就显示连不上，并按退避自动重试。
 */
class ActivationFlow(
    private val transport: DeviceAuthTransport,
    private val buildRegistration: suspend () -> DeviceRegisterRequest,
    private val clock: ServerClock,
    private val onActivated: suspend (DeviceActivation) -> Unit,
    private val isConfigured: () -> Boolean = { true },
    random: Random = Random.Default,
) {
    private val _state = MutableStateFlow<ActivationUi>(ActivationUi.Registering)
    val state: StateFlow<ActivationUi> = _state.asStateFlow()

    private val done = CompletableDeferred<DeviceActivation>()
    private val finishLock = Mutex()
    private val limiter = AttemptLimiter(MAX_CODE_FAILURES, CODE_WINDOW_MS)
    private val backoff = Backoff(baseMs = 2_000, maxMs = 60_000, random = random)
    private val wake = Channel<Unit>(Channel.CONFLATED)

    @Volatile
    private var current: DeviceRegisterResponse? = null

    /** 网络恢复、服务器地址改了：立刻结束等待重试 */
    fun wakeUp() {
        wake.trySend(Unit)
    }

    /** 当前激活码冷却结束时间（本地），没有冷却为 null */
    fun codeCooldownUntil(): Long? = limiter.cooldownUntil(clock.localNow())

    suspend fun run(): DeviceActivation = coroutineScope {
        val loop = launch { registerLoop() }
        val result = done.await()
        loop.cancel()
        result
    }

    suspend fun activateWithCode(raw: String): CodeAttempt {
        val check = ActivationCodes.check(raw)
        if (check !is CodeCheck.Complete) return CodeAttempt.Malformed(check)
        val now = clock.localNow()
        limiter.cooldownUntil(now)?.let { return CodeAttempt.CoolingDown(it) }
        val reg = current ?: return CodeAttempt.Failed("终端还没连上激活服务，请稍候再试")
        return try {
            val res = transport.activate(DeviceActivateRequest(reg.registrationId, reg.pollToken, check.code))
            val activation = res.activation ?: return CodeAttempt.Failed("激活服务没有返回激活结果")
            finish(activation)
            CodeAttempt.Success(activation)
        } catch (e: CancellationException) {
            throw e
        } catch (e: DeviceApiException) {
            val at = clock.localNow()
            when (e.code) {
                "ACTIVATION_CODE_INVALID" -> {
                    limiter.fail(at)
                    limiter.cooldownUntil(at)?.let { CodeAttempt.CoolingDown(it) } ?: CodeAttempt.Invalid(limiter.remaining(at))
                }
                "RATE_LIMITED" -> {
                    val until = at + (e.retryAfterSeconds ?: (CODE_WINDOW_MS / 1000)) * 1000
                    limiter.coolUntil(until)
                    CodeAttempt.CoolingDown(until)
                }
                "DEVICE_REGISTRATION_INVALID" -> {
                    wakeUp()
                    CodeAttempt.Failed("设备码刚刚更换，请再提交一次")
                }
                else -> CodeAttempt.Failed(DeviceErrorText.of(e))
            }
        } catch (e: Exception) {
            CodeAttempt.Failed(DeviceErrorText.of(e))
        }
    }

    private suspend fun registerLoop() {
        while (!done.isCompleted) {
            if (!isConfigured()) {
                _state.value = ActivationUi.NotConfigured
                waitOrWake(CONFIG_RECHECK_MS)
                continue
            }
            if (_state.value !is ActivationUi.Waiting) _state.value = ActivationUi.Registering
            val reg = try {
                transport.register(buildRegistration())
            } catch (e: CancellationException) {
                throw e
            } catch (e: ServerNotConfiguredException) {
                _state.value = ActivationUi.NotConfigured
                waitOrWake(CONFIG_RECHECK_MS)
                continue
            } catch (e: Exception) {
                val wait = retryDelay(e)
                current = null
                _state.value = ActivationUi.Retrying(DeviceErrorText.of(e), clock.localNow() + wait)
                waitOrWake(wait)
                continue
            }
            backoff.reset()
            current = reg
            val remaining = DeviceProtocol.parseIso(reg.expiresAt) - clock.nowMs()
            val lead = if (remaining > 2 * ROTATE_LEAD_MS) remaining - ROTATE_LEAD_MS else remaining / 2
            val rotateAt = clock.localNow() + lead.coerceAtLeast(MIN_CODE_LIFETIME_MS)
            _state.value = ActivationUi.Waiting(reg.deviceCode, reg.claimUrl, rotateAt)
            pollUntil(reg, rotateAt)
        }
    }

    private suspend fun pollUntil(reg: DeviceRegisterResponse, rotateAt: Long) {
        while (!done.isCompleted) {
            val left = rotateAt - clock.localNow()
            if (left <= 0) return
            val wait = minOf(reg.pollWaitSeconds, (left / 1000).coerceAtLeast(1))
            val started = clock.localNow()
            val res = try {
                transport.poll(DevicePollRequest(reg.registrationId, reg.pollToken, wait))
            } catch (e: CancellationException) {
                throw e
            } catch (e: DeviceApiException) {
                if (e.code == "DEVICE_REGISTRATION_INVALID") return
                markIssue(true)
                waitOrWake(retryDelay(e).coerceAtMost(left))
                continue
            } catch (e: Exception) {
                markIssue(true)
                waitOrWake(minOf(POLL_RETRY_MS, left))
                continue
            }
            markIssue(false)
            when (res.state) {
                DevicePollResponseState.ACTIVATED -> {
                    res.activation?.let { finish(it) }
                    return
                }
                DevicePollResponseState.EXPIRED, DevicePollResponseState.SUPERSEDED -> return
                DevicePollResponseState.PENDING -> {
                    // 服务端没有等就返回时别空转
                    if (clock.localNow() - started < 500) delay(1_000)
                }
            }
        }
    }

    private suspend fun finish(activation: DeviceActivation) = finishLock.withLock {
        if (done.isCompleted) return@withLock
        onActivated(activation)
        _state.value = ActivationUi.Activated(activation)
        done.complete(activation)
    }

    private fun markIssue(issue: Boolean) {
        val s = _state.value
        if (s is ActivationUi.Waiting && s.connectionIssue != issue) _state.value = s.copy(connectionIssue = issue)
    }

    private fun retryDelay(e: Throwable): Long =
        if (e is DeviceApiException && e.code == "RATE_LIMITED" && e.retryAfterSeconds != null) {
            e.retryAfterSeconds * 1000
        } else {
            backoff.next()
        }

    private suspend fun waitOrWake(ms: Long) {
        if (ms <= 0) return
        withTimeoutOrNull(ms) { wake.receive() }
    }

    companion object {
        const val MAX_CODE_FAILURES = 5
        const val CODE_WINDOW_MS = 10 * 60_000L
        const val ROTATE_LEAD_MS = 60_000L
        private const val MIN_CODE_LIFETIME_MS = 5_000L
        private const val POLL_RETRY_MS = 3_000L
        private const val CONFIG_RECHECK_MS = 5_000L
    }
}

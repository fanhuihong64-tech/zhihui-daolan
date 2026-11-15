package com.zhijing.core.gateway

import com.zhijing.core.activation.DeviceAuthTransport
import com.zhijing.core.credentials.DeviceCredentials
import com.zhijing.core.device.DeviceSigner
import com.zhijing.core.generated.protocol.DeviceTokenRequest
import com.zhijing.core.protocol.DeviceProtocol
import com.zhijing.core.protocol.ServerClock
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.security.SecureRandom
import java.util.Base64

/** 访问令牌（只在内存）。[expiresAtMs] 已换算成本地时间。 */
class GrantedToken(val token: String, val expiresAtMs: Long, val gatewayUrl: String?) {
    /** 令牌不进日志 */
    override fun toString(): String = "GrantedToken(expiresAtMs=$expiresAtMs)"
}

interface TokenProvider {
    suspend fun token(forceNew: Boolean): GrantedToken
    fun clear()
}

/**
 * 设备私钥签名换访问令牌（docs/历史/M1-实施计划.md §3.3）：签名原文 `zhijing-device-token\n设备ID\n凭据ID\n时间戳\nnonce`，
 * ES256 DER 签名的 base64。时间戳按校准后的服务器时间给，避免终端时钟偏差超过 ±300 秒被拒。
 */
class DeviceTokenProvider(
    private val transport: DeviceAuthTransport,
    private val signer: DeviceSigner,
    private val clock: ServerClock,
    private val credentials: suspend () -> DeviceCredentials?,
    private val nonce: () -> String = ::randomNonce,
) : TokenProvider {
    private val mutex = Mutex()

    @Volatile
    private var cached: GrantedToken? = null

    override suspend fun token(forceNew: Boolean): GrantedToken = mutex.withLock {
        val c = cached
        if (!forceNew && c != null && c.expiresAtMs - clock.localNow() > MIN_REMAINING_MS) return@withLock c
        val creds = credentials() ?: throw IllegalStateException("终端还没有激活")
        val timestamp = DeviceProtocol.iso(clock.nowMs())
        val n = nonce()
        val input = DeviceProtocol.tokenSigningInput(creds.deviceId, creds.credentialId, timestamp, n)
        val signature = Base64.getEncoder().encodeToString(signer.sign(input.toByteArray(Charsets.UTF_8)))
        val res = transport.token(DeviceTokenRequest(creds.deviceId, creds.credentialId, timestamp, n, signature))
        clock.observe(DeviceProtocol.parseIso(res.serverTime))
        val grant = GrantedToken(res.accessToken, DeviceProtocol.parseIso(res.expiresAt) - clock.offsetMs, res.gatewayUrl)
        cached = grant
        grant
    }

    override fun clear() {
        cached = null
    }

    companion object {
        /** 剩余不足 5 分钟就换新的 */
        const val MIN_REMAINING_MS = 5 * 60_000L

        private val random = SecureRandom()

        fun randomNonce(): String {
            val bytes = ByteArray(16)
            random.nextBytes(bytes)
            return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        }
    }
}

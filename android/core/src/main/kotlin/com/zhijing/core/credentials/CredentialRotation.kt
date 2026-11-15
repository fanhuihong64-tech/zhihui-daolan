package com.zhijing.core.credentials

import com.zhijing.core.activation.DeviceUpkeepTransport
import com.zhijing.core.device.DeviceSigner
import com.zhijing.core.device.KeystoreDeviceSigner
import com.zhijing.core.device.SignerFactory
import com.zhijing.core.generated.protocol.DevicePublicKey
import com.zhijing.core.generated.protocol.DevicePublicKeyAlgorithm
import com.zhijing.core.generated.protocol.DeviceRotateRequest
import com.zhijing.core.gateway.DeviceTokenProvider
import com.zhijing.core.protocol.DeviceProtocol
import com.zhijing.core.protocol.ServerClock
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.Base64

/** 轮换周期：上次轮换（没有则激活时间）起满 30 天到期；时间读不出来按到期处理（宁可多轮换一次）。 */
object RotationPolicy {
    const val PERIOD_MS = DeviceProtocol.CREDENTIAL_ROTATE_DAYS * 86_400_000L

    fun since(credentials: DeviceCredentials): Long? =
        runCatching { DeviceProtocol.parseIso(credentials.credentialRotatedAt ?: credentials.activatedAt) }.getOrNull()

    fun dueAtMs(credentials: DeviceCredentials): Long? = since(credentials)?.let { it + PERIOD_MS }

    fun isDue(credentials: DeviceCredentials, nowMs: Long): Boolean = dueAtMs(credentials)?.let { nowMs >= it } ?: true
}

sealed interface RotationResult {
    data class Rotated(val credentialId: String, val keyAlias: String, val rotatedAt: String) : RotationResult
    data object NotActivated : RotationResult
}

/**
 * 凭据轮换（docs/历史/M1-实施计划.md §3.3）：在新别名下生成一对新密钥，旧私钥与新私钥各签同一原文调 `device-auth/rotate`；
 * 成功后把新凭据 ID、新别名、轮换时间写回加密凭据，删掉旧密钥，并切换 [onRotated]（换令牌、在线续期）。
 * 失败时删掉新生成的密钥，旧凭据照常可用（服务端只在两签都通过后才原子换凭据）。
 *
 * 已知窗口：服务端已换成新凭据、终端写盘之前断电，终端只剩已吊销的旧凭据，需要重新激活。写盘紧跟在响应之后，窗口在毫秒级。
 */
class CredentialRotator(
    private val store: CredentialStore,
    private val signers: SignerFactory,
    private val transport: DeviceUpkeepTransport,
    private val clock: ServerClock,
    private val onRotated: suspend (DeviceCredentials) -> Unit = {},
    private val nonce: () -> String = { DeviceTokenProvider.randomNonce() },
    private val newAlias: (nowMs: Long) -> String = { "${KeystoreDeviceSigner.ALIAS}_r$it" },
) {
    private val mutex = Mutex()

    /** 立即轮换（收到 rotateCredentials 指令，或周期到期） */
    suspend fun rotate(): RotationResult = mutex.withLock {
        val creds = store.current() ?: return@withLock RotationResult.NotActivated
        val oldAlias = creds.keyAlias ?: KeystoreDeviceSigner.ALIAS
        val alias = newAlias(clock.localNow()).let { if (it == oldAlias) "${it}_b" else it }
        val old: DeviceSigner = signers.forAlias(oldAlias)
        val next: DeviceSigner = signers.forAlias(alias)
        next.reset() // 同名残留（上次失败）先清掉，保证是一对新密钥
        try {
            val spki = Base64.getEncoder().encodeToString(next.publicKeySpki())
            val timestamp = DeviceProtocol.iso(clock.nowMs())
            val n = nonce()
            val input = DeviceProtocol.rotateSigningInput(creds.deviceId, creds.credentialId, timestamp, n, "ES256", spki)
                .toByteArray(Charsets.UTF_8)
            val request = DeviceRotateRequest(
                deviceId = creds.deviceId,
                credentialId = creds.credentialId,
                timestamp = timestamp,
                nonce = n,
                newPublicKey = DevicePublicKey(DevicePublicKeyAlgorithm.ES256, spki),
                signature = Base64.getEncoder().encodeToString(old.sign(input)),
                newSignature = Base64.getEncoder().encodeToString(next.sign(input)),
            )
            val res = transport.rotate(request)
            runCatching { clock.observe(DeviceProtocol.parseIso(res.serverTime)) }
            val updated = creds.copy(credentialId = res.credentialId, keyAlias = alias, credentialRotatedAt = res.rotatedAt)
            store.save(updated)
            old.reset()
            onRotated(updated)
            RotationResult.Rotated(res.credentialId, alias, res.rotatedAt)
        } catch (e: Exception) {
            next.reset()
            throw e
        }
    }

    /** 周期到期才轮换；返回 null 表示还没到期或没激活 */
    suspend fun rotateIfDue(): RotationResult? {
        val creds = store.current() ?: return null
        return if (RotationPolicy.isDue(creds, clock.nowMs())) rotate() else null
    }
}

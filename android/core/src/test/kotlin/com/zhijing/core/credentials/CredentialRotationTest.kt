package com.zhijing.core.credentials

import com.zhijing.core.activation.DeviceApiException
import com.zhijing.core.activation.DeviceUpkeepTransport
import com.zhijing.core.device.DeviceSigner
import com.zhijing.core.device.KeyringSigner
import com.zhijing.core.device.KeystoreDeviceSigner
import com.zhijing.core.device.SignerFactory
import com.zhijing.core.generated.protocol.DeviceContentDesiredRequest
import com.zhijing.core.generated.protocol.DeviceContentDesiredResponse
import com.zhijing.core.generated.protocol.DeviceRotateRequest
import com.zhijing.core.generated.protocol.DeviceRotateResponse
import com.zhijing.core.protocol.DeviceProtocol
import com.zhijing.core.protocol.ServerClock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

/** 软件 P-256 密钥替身：与 Keystore 实现同样的 SPKI 与 DER 签名格式 */
private class SoftSigner : DeviceSigner {
    var pair: KeyPair? = null
    var resets = 0

    private fun keys(): KeyPair = pair ?: KeyPairGenerator.getInstance("EC").run {
        initialize(ECGenParameterSpec("secp256r1"))
        generateKeyPair()
    }.also { pair = it }

    override fun publicKeySpki(): ByteArray = keys().public.encoded

    override fun sign(data: ByteArray): ByteArray = Signature.getInstance("SHA256withECDSA").run {
        initSign(keys().private)
        update(data)
        sign()
    }

    override fun backing() = "software"

    override fun reset() {
        resets++
        pair = null
    }
}

private class SoftFactory : SignerFactory {
    val signers = mutableMapOf<String, SoftSigner>()
    override fun forAlias(alias: String): SoftSigner = signers.getOrPut(alias) { SoftSigner() }
}

private class MemoryStore(initial: DeviceCredentials?) : CredentialStore {
    private val state = MutableStateFlow(initial)
    override val credentials: StateFlow<DeviceCredentials?> = state
    override suspend fun current() = state.value
    override suspend fun save(credentials: DeviceCredentials) {
        state.value = credentials
    }
    override suspend fun clear() {
        state.value = null
    }
}

private fun verify(spkiB64: String, data: ByteArray, sigB64: String): Boolean {
    val key = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(Base64.getDecoder().decode(spkiB64)))
    return Signature.getInstance("SHA256withECDSA").run {
        initVerify(key)
        update(data)
        verify(Base64.getDecoder().decode(sigB64))
    }
}

class CredentialRotationTest {
    private val activated = DeviceCredentials(
        deviceId = "0196f0a0-0000-7000-8000-0000000000d1",
        credentialId = "0196f0a0-0000-7000-8000-0000000000c1",
        tenantId = "t",
        projectId = "p",
        projectName = "项目",
        slotId = "s",
        slotName = "入口导览屏",
        apiBase = "http://127.0.0.1:3000",
        activatedAt = "2026-10-01T00:00:00Z",
    )

    /** 服务端替身：按契约验两签（旧公钥来自登记、新公钥来自请求），通过才换凭据 */
    private class Server(var oldSpki: () -> String) : DeviceUpkeepTransport {
        val requests = mutableListOf<DeviceRotateRequest>()
        var reject: String? = null

        override suspend fun rotate(request: DeviceRotateRequest): DeviceRotateResponse {
            requests += request
            reject?.let { throw DeviceApiException(401, it) }
            val input = DeviceProtocol.rotateSigningInput(
                request.deviceId,
                request.credentialId,
                request.timestamp,
                request.nonce,
                "ES256",
                request.newPublicKey.spki,
            ).toByteArray()
            check(verify(oldSpki(), input, request.signature)) { "旧签名不对" }
            check(verify(request.newPublicKey.spki, input, request.newSignature)) { "新签名不对" }
            return DeviceRotateResponse("0196f0a0-0000-7000-8000-0000000000c2", "2026-11-08T09:00:00Z", "2026-11-08T09:00:00Z")
        }

        override suspend fun content(request: DeviceContentDesiredRequest): DeviceContentDesiredResponse = error("不该调用")
    }

    @Test
    fun `轮换签名原文与契约一致`() {
        assertEquals(
            "zhijing-device-rotate\nd\nc\nts\nn\nES256\nSPKI",
            DeviceProtocol.rotateSigningInput("d", "c", "ts", "n", "ES256", "SPKI"),
        )
    }

    @Test
    fun `周期 30 天 从上次轮换或激活起算`() {
        val activatedMs = DeviceProtocol.parseIso(activated.activatedAt)
        assertFalse(RotationPolicy.isDue(activated, activatedMs + 29L * 86_400_000))
        assertTrue(RotationPolicy.isDue(activated, activatedMs + 30L * 86_400_000))
        val rotated = activated.copy(credentialRotatedAt = "2026-11-01T00:00:00Z")
        assertFalse(RotationPolicy.isDue(rotated, activatedMs + 31L * 86_400_000))
        assertTrue(RotationPolicy.isDue(activated.copy(activatedAt = "坏时间"), 0))
    }

    @Test
    fun `双签轮换成功 写回新凭据与别名 删旧密钥`() = runTest {
        val factory = SoftFactory()
        val store = MemoryStore(activated)
        val oldSigner = factory.forAlias(KeystoreDeviceSigner.ALIAS)
        val oldSpki = Base64.getEncoder().encodeToString(oldSigner.publicKeySpki())
        val server = Server { oldSpki }
        var notified: DeviceCredentials? = null
        val rotator = CredentialRotator(store, factory, server, ServerClock { 1_000L }, onRotated = { notified = it }, nonce = { "nonce-0123456789abcdef" })

        val r = rotator.rotate() as RotationResult.Rotated

        val saved = store.current()!!
        assertEquals("0196f0a0-0000-7000-8000-0000000000c2", saved.credentialId)
        assertEquals("${KeystoreDeviceSigner.ALIAS}_r1000", saved.keyAlias)
        assertEquals("2026-11-08T09:00:00Z", saved.credentialRotatedAt)
        assertEquals(saved, notified)
        assertEquals(r.keyAlias, saved.keyAlias)
        // 旧密钥删除；新密钥保留且就是请求里登记的公钥
        assertNull(oldSigner.pair)
        val next = factory.signers.getValue(saved.keyAlias!!)
        assertEquals(server.requests.single().newPublicKey.spki, Base64.getEncoder().encodeToString(next.publicKeySpki()))
        assertEquals(activated.credentialId, server.requests.single().credentialId)

        // 再轮换一次：以新别名的密钥做旧签名，换到又一个新别名
        server.oldSpki = { Base64.getEncoder().encodeToString(next.publicKeySpki()) }
        val again = CredentialRotator(store, factory, server, ServerClock { 2_000L })
        val r2 = again.rotate() as RotationResult.Rotated
        assertEquals("${KeystoreDeviceSigner.ALIAS}_r2000", r2.keyAlias)
        assertNull(next.pair)
    }

    @Test
    fun `服务端拒绝时旧凭据不动 新密钥删除`() = runTest {
        val factory = SoftFactory()
        val store = MemoryStore(activated)
        val oldSpki = Base64.getEncoder().encodeToString(factory.forAlias(KeystoreDeviceSigner.ALIAS).publicKeySpki())
        val server = Server { oldSpki }.apply { reject = "DEVICE_AUTH_FAILED" }
        val rotator = CredentialRotator(store, factory, server, ServerClock { 5L })
        try {
            rotator.rotate()
            fail("应抛出")
        } catch (e: DeviceApiException) {
            assertEquals("DEVICE_AUTH_FAILED", e.code)
        }
        assertEquals(activated, store.current())
        assertNull(factory.signers.getValue("${KeystoreDeviceSigner.ALIAS}_r5").pair)
        assertTrue(factory.signers.getValue(KeystoreDeviceSigner.ALIAS).pair != null)
    }

    @Test
    fun `没激活不轮换 没到期不发请求`() = runTest {
        val factory = SoftFactory()
        val server = Server { "" }
        assertEquals(RotationResult.NotActivated, CredentialRotator(MemoryStore(null), factory, server, ServerClock { 0 }).rotate())
        val fresh = activated.copy(activatedAt = DeviceProtocol.iso(1_000_000L))
        assertNull(CredentialRotator(MemoryStore(fresh), factory, server, ServerClock { 1_000_000L + 86_400_000 }).rotateIfDue())
        assertTrue(server.requests.isEmpty())
    }

    @Test
    fun `KeyringSigner 跟随凭据别名 吊销后回默认别名`() {
        val factory = SoftFactory()
        val keyring = KeyringSigner(factory)
        val defaultSpki = keyring.publicKeySpki().toList()
        keyring.use("${KeystoreDeviceSigner.ALIAS}_r9")
        assertNotEquals(defaultSpki, keyring.publicKeySpki().toList())
        keyring.reset()
        assertEquals(KeystoreDeviceSigner.ALIAS, keyring.alias)
        assertNull(factory.signers.getValue("${KeystoreDeviceSigner.ALIAS}_r9").pair)
    }
}

package com.zhijing.core.credentials

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class CredentialStoreTest {
    @get:Rule
    val tmp = TemporaryFolder()

    /** 测试用可逆「加密」：逐字节异或（真机用 Keystore AES-GCM） */
    private val xor = object : BytesCipher {
        override fun encrypt(plain: ByteArray) = ByteArray(plain.size) { (plain[it].toInt() xor 0x5A).toByte() }
        override fun decrypt(sealed: ByteArray) = encrypt(sealed)
    }

    private val creds = DeviceCredentials(
        deviceId = "dev", credentialId = "cred", tenantId = "t", projectId = "p", projectName = "测试项目",
        slotId = "s", slotName = "测试设备位", gatewayUrl = null, apiBase = "https://zj.example.com", activatedAt = "2026-11-08T04:10:00Z",
    )

    @Test
    fun `凭据加密落盘 可读回可清除`() = runBlocking {
        val file = tmp.root.resolve("creds.enc")
        val job = Job()
        val store = EncryptedCredentialStore(file, xor, CoroutineScope(Dispatchers.IO + job))
        assertNull(store.current())
        store.save(creds)
        assertEquals(creds, store.current())
        assertFalse(file.readBytes().decodeToString().contains("测试项目"))
        store.clear()
        assertNull(store.current())
        job.cancelAndJoin()
    }

    @Test
    fun `解不开的文件视为未激活`() = runBlocking {
        val file = tmp.root.resolve("broken.enc")
        file.writeBytes(byteArrayOf(1, 2, 3))
        val job = Job()
        val broken = object : BytesCipher {
            override fun encrypt(plain: ByteArray) = plain
            override fun decrypt(sealed: ByteArray): ByteArray = throw IllegalStateException("密钥丢失")
        }
        val store = EncryptedCredentialStore(file, broken, CoroutineScope(Dispatchers.IO + job))
        assertNull(store.current())
        job.cancelAndJoin()
    }
}

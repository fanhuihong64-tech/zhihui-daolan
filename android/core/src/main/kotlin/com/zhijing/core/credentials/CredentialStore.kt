package com.zhijing.core.credentials

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.datastore.core.CorruptionException
import androidx.datastore.core.DataStore
import androidx.datastore.core.DataStoreFactory
import androidx.datastore.core.Serializer
import androidx.datastore.core.handlers.ReplaceFileCorruptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** 激活结果里终端需要长期保存的部分。令牌只在内存（1 小时），不落盘。 */
@Serializable
data class DeviceCredentials(
    val deviceId: String,
    val credentialId: String,
    val tenantId: String,
    val projectId: String,
    val projectName: String,
    val slotId: String,
    val slotName: String,
    val gatewayUrl: String? = null,
    /** 激活时的服务器地址（之后换令牌、连网关都用它） */
    val apiBase: String,
    /** UTC ISO 8601 */
    val activatedAt: String,
    /** 当前私钥在 Keystore 里的别名；null 为激活时的默认别名（轮换后换成新别名） */
    val keyAlias: String? = null,
    /** 上次轮换凭据的时间（UTC ISO 8601）；没轮换过为 null，按 [activatedAt] 算周期 */
    val credentialRotatedAt: String? = null,
)

@Serializable
data class CredentialsRecord(val credentials: DeviceCredentials? = null)

interface CredentialStore {
    val credentials: Flow<DeviceCredentials?>
    suspend fun current(): DeviceCredentials?
    suspend fun save(credentials: DeviceCredentials)
    suspend fun clear()
}

/** 对称加密抽象（Keystore AES-GCM；单测用假实现）。 */
interface BytesCipher {
    fun encrypt(plain: ByteArray): ByteArray
    fun decrypt(sealed: ByteArray): ByteArray
}

/** Keystore 里的 AES-256-GCM 密钥；密文格式 `IV(12) || 密文+标签`。 */
class KeystoreAesGcm(private val alias: String = "zj_credentials_aes_v1") : BytesCipher {
    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(alias, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    override fun encrypt(plain: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key())
        return cipher.iv + cipher.doFinal(plain)
    }

    override fun decrypt(sealed: ByteArray): ByteArray {
        require(sealed.size > IV_BYTES) { "密文太短" }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, sealed, 0, IV_BYTES))
        return cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES)
    }

    private companion object {
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
    }
}

/** DataStore 序列化：整份记录 JSON 后加密。解不开（密钥丢失、文件损坏）视为未激活，终端回到设备码页重新激活。 */
class EncryptedRecordSerializer(private val cipher: BytesCipher) : Serializer<CredentialsRecord> {
    private val json = Json { ignoreUnknownKeys = true }
    override val defaultValue: CredentialsRecord = CredentialsRecord()

    override suspend fun readFrom(input: InputStream): CredentialsRecord {
        val bytes = input.readBytes()
        if (bytes.isEmpty()) return defaultValue
        return try {
            json.decodeFromString(CredentialsRecord.serializer(), cipher.decrypt(bytes).decodeToString())
        } catch (e: Exception) {
            throw CorruptionException("设备凭据无法解密", e)
        }
    }

    override suspend fun writeTo(t: CredentialsRecord, output: OutputStream) {
        output.write(cipher.encrypt(json.encodeToString(CredentialsRecord.serializer(), t).encodeToByteArray()))
    }
}

/** 加密 DataStore 保存设备凭据（docs/历史/M1-实施计划.md §9.2）。 */
class EncryptedCredentialStore(file: File, cipher: BytesCipher, scope: CoroutineScope) : CredentialStore {
    private val store: DataStore<CredentialsRecord> = DataStoreFactory.create(
        serializer = EncryptedRecordSerializer(cipher),
        corruptionHandler = ReplaceFileCorruptionHandler { CredentialsRecord() },
        scope = scope,
        produceFile = { file },
    )

    override val credentials: Flow<DeviceCredentials?> = store.data.map { it.credentials }.distinctUntilChanged()

    override suspend fun current(): DeviceCredentials? = store.data.first().credentials

    override suspend fun save(credentials: DeviceCredentials) {
        store.updateData { CredentialsRecord(credentials) }
    }

    override suspend fun clear() {
        store.updateData { CredentialsRecord() }
    }
}

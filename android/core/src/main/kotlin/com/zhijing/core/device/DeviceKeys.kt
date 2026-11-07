package com.zhijing.core.device

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/** 设备密钥：签名换令牌。私钥不出芯片。 */
interface DeviceSigner {
    /** 公钥 SubjectPublicKeyInfo（DER） */
    fun publicKeySpki(): ByteArray

    /** SHA256withECDSA，DER 编码签名 */
    fun sign(data: ByteArray): ByteArray

    /** 私钥所在：strongbox / tee / software / unknown（上报与排障用） */
    fun backing(): String

    /** 删除密钥（吊销后重新激活前调用，换一对新密钥） */
    fun reset()
}

/**
 * Android Keystore 里的 ECDSA P-256 密钥（docs/M1-实施计划.md §3.3：minSdk 28 不能用 Ed25519）。
 * 优先放 StrongBox（API 28+ 的独立安全芯片），没有就降级到 TEE；两者都没有的老主板由 Keystore 软件实现兜底。
 */
class KeystoreDeviceSigner(private val alias: String = ALIAS) : DeviceSigner {
    private val keyStore: KeyStore by lazy { KeyStore.getInstance(PROVIDER).apply { load(null) } }

    @Synchronized
    private fun privateKey(): PrivateKey {
        (keyStore.getKey(alias, null) as? PrivateKey)?.let { return it }
        generate(strongBox = true)
        return keyStore.getKey(alias, null) as PrivateKey
    }

    private fun generate(strongBox: Boolean) {
        val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setIsStrongBoxBacked(strongBox)
            .build()
        val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER)
        try {
            generator.initialize(spec)
            generator.generateKeyPair()
        } catch (e: StrongBoxUnavailableException) {
            if (!strongBox) throw e
            generate(strongBox = false)
        } catch (e: java.security.ProviderException) {
            // 部分 ROM 在 StrongBox 不可用时抛 ProviderException 而不是 StrongBoxUnavailableException
            if (!strongBox) throw e
            generate(strongBox = false)
        }
    }

    override fun publicKeySpki(): ByteArray {
        privateKey()
        return keyStore.getCertificate(alias).publicKey.encoded
    }

    override fun sign(data: ByteArray): ByteArray =
        Signature.getInstance("SHA256withECDSA").run {
            initSign(privateKey())
            update(data)
            sign()
        }

    override fun backing(): String = runCatching {
        val key = privateKey()
        val info = KeyFactory.getInstance(key.algorithm, PROVIDER).getKeySpec(key, KeyInfo::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            when (info.securityLevel) {
                KeyProperties.SECURITY_LEVEL_STRONGBOX -> "strongbox"
                KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT -> "tee"
                KeyProperties.SECURITY_LEVEL_SOFTWARE -> "software"
                else -> "unknown"
            }
        } else {
            @Suppress("DEPRECATION")
            val inside = info.isInsideSecureHardware
            if (inside) "tee" else "software"
        }
    }.getOrDefault("unknown")

    @Synchronized
    override fun reset() {
        runCatching { keyStore.deleteEntry(alias) }
    }

    companion object {
        const val PROVIDER = "AndroidKeyStore"
        const val ALIAS = "zj_device_es256_v1"
    }
}

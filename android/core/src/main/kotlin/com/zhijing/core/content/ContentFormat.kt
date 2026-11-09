package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageDelta
import com.zhijing.core.generated.pkg.PackageDevice
import com.zhijing.core.generated.pkg.PackageFile
import com.zhijing.core.generated.pkg.PackageManifest
import com.zhijing.core.generated.pkg.PackageNotices
import com.zhijing.core.generated.pkg.PackagePhrasebook
import com.zhijing.core.generated.pkg.PackagePois
import com.zhijing.core.generated.pkg.PackageRoutes
import com.zhijing.core.generated.pkg.PackageSpaces
import kotlinx.serialization.json.Json
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.util.Base64

/**
 * 内容包 v1 的格式原语（docs/内容包格式.md §3），与 web/packages/pack/src/format.ts 逐条对应：
 * 内容哈希、签名原文、密钥标识、清单签名校验。两边用同一份测试向量 package-v1.json。
 */
object ContentFormat {
    const val FORMAT = "zhijing.package"
    const val DELTA_FORMAT = "zhijing.package.delta"
    const val FORMAT_VERSION = 1L
    const val SIGNING_PREFIX = "zhijing-package-v1"
    const val MANIFEST = "manifest.json"
    const val SIGNATURE = "manifest.sig"
    const val DELTA = "delta.json"

    val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
    }

    fun sha256Hex(bytes: ByteArray): String = hex(MessageDigest.getInstance("SHA-256").digest(bytes))

    fun sha256Hex(file: File): String = file.inputStream().use { sha256Hex(it) }

    fun sha256Hex(input: InputStream): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(64 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            md.update(buf, 0, n)
        }
        return hex(md.digest())
    }

    private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }

    /** files 按 path 的 UTF-8 字节序排序后逐行 `path\tsha256\tsize\n`，取 SHA-256 */
    fun contentHash(files: List<Triple<String, String, Long>>): String {
        val sorted = files.sortedWith { a, b -> compareBytes(a.first.toByteArray(), b.first.toByteArray()) }
        val text = sorted.joinToString("") { "${it.first}\t${it.second}\t${it.third}\n" }
        return sha256Hex(text.toByteArray(Charsets.UTF_8))
    }

    fun contentHashOf(files: List<PackageFile>): String = contentHash(files.map { Triple(it.path, it.sha256, it.size) })

    private fun compareBytes(a: ByteArray, b: ByteArray): Int {
        for (i in 0 until minOf(a.size, b.size)) {
            val d = (a[i].toInt() and 0xff) - (b[i].toInt() and 0xff)
            if (d != 0) return d
        }
        return a.size - b.size
    }

    fun signingMessage(manifestBytes: ByteArray): ByteArray = "$SIGNING_PREFIX\n".toByteArray(Charsets.UTF_8) + manifestBytes

    /** 公钥原始 32 字节的 SHA-256 前 16 位十六进制 */
    fun keyId(publicKey: ByteArray): String = sha256Hex(publicKey).substring(0, 16)

    fun verifyManifest(manifestBytes: ByteArray, signatureText: String, publicKey: ByteArray): Boolean {
        val signature = runCatching { Base64.getDecoder().decode(signatureText.trim()) }.getOrNull() ?: return false
        return Ed25519.verify(publicKey, signingMessage(manifestBytes), signature)
    }

    fun parseManifest(bytes: ByteArray): PackageManifest = json.decodeFromString(PackageManifest.serializer(), bytes.toString(Charsets.UTF_8))
    fun parseDelta(bytes: ByteArray): PackageDelta = json.decodeFromString(PackageDelta.serializer(), bytes.toString(Charsets.UTF_8))
    fun parseSpaces(bytes: ByteArray): PackageSpaces = json.decodeFromString(PackageSpaces.serializer(), bytes.toString(Charsets.UTF_8))
    fun parsePois(bytes: ByteArray): PackagePois = json.decodeFromString(PackagePois.serializer(), bytes.toString(Charsets.UTF_8))
    fun parseRoutes(bytes: ByteArray): PackageRoutes = json.decodeFromString(PackageRoutes.serializer(), bytes.toString(Charsets.UTF_8))
    fun parseDevice(bytes: ByteArray): PackageDevice = json.decodeFromString(PackageDevice.serializer(), bytes.toString(Charsets.UTF_8))

    /** v1.3 常用短语库；包里登记为 role = pois（role 是 v1.0 的封闭枚举），按路径识别 */
    const val PHRASES = "phrases.json"
    fun parsePhrasebook(bytes: ByteArray): PackagePhrasebook = json.decodeFromString(PackagePhrasebook.serializer(), bytes.toString(Charsets.UTF_8))

    /** v1.5 公告；同样登记为 role = pois，按路径识别。设备层里的 notices 字段优先，这个文件是没设备层时的回退 */
    const val NOTICES = "notices.json"
    fun parseNotices(bytes: ByteArray): PackageNotices = json.decodeFromString(PackageNotices.serializer(), bytes.toString(Charsets.UTF_8))

    /** 包内路径是否安全（不以 / 开头、不含 ..、只用约定字符），与契约里的正则一致 */
    fun safePath(path: String): Boolean =
        path.length in 1..200 && !path.startsWith("/") && path.split('/').none { it == ".." || it.isEmpty() } &&
            path.all { it.isLetterOrDigit() && it.code < 128 || it in "._/-" }
}

/** 终端信任的签名公钥：keyId → 公钥 32 字节。来源：构建时注入（BuildConfig），后台下发轮换在后续版本。 */
class PackageTrust(keys: List<ByteArray>) {
    private val byId: Map<String, ByteArray> = keys.filter { it.size == 32 }.associateBy { ContentFormat.keyId(it) }

    fun keyFor(keyId: String): ByteArray? = byId[keyId]

    val isEmpty: Boolean get() = byId.isEmpty()

    companion object {
        /** 逗号分隔的 base64 公钥列表 */
        fun parse(list: String): PackageTrust =
            PackageTrust(list.split(',').map { it.trim() }.filter { it.isNotEmpty() }.mapNotNull { runCatching { Base64.getDecoder().decode(it) }.getOrNull() })
    }
}

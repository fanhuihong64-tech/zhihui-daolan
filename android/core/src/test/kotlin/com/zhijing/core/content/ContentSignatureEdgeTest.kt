package com.zhijing.core.content

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.math.BigInteger
import java.util.Base64

private fun hexBytes(s: String) = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

private fun littleEndian(value: BigInteger, size: Int): ByteArray {
    val be = value.toByteArray().let { if (it.size > size) it.copyOfRange(it.size - size, it.size) else it }
    return ByteArray(size) { i -> if (i < be.size) be[be.size - 1 - i] else 0 }
}

private val ED_L: BigInteger = BigInteger.TWO.pow(252) + BigInteger("27742317777372353535851937790883648493")

/** RFC 8032 §7.1 TEST 1：空消息。 */
private val RFC1_PUB = hexBytes("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")
private val RFC1_SIG = hexBytes("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b")

class Ed25519MalformedInputTest {
    @Test
    fun `公钥与签名长度不对一律拒绝`() {
        val msg = "zhijing".toByteArray()
        assertFalse(Ed25519.verify(RFC1_PUB.copyOf(31), msg, RFC1_SIG))
        assertFalse(Ed25519.verify(RFC1_PUB + byteArrayOf(0), msg, RFC1_SIG))
        assertFalse(Ed25519.verify(RFC1_PUB, msg, RFC1_SIG.copyOf(63)))
        assertFalse(Ed25519.verify(RFC1_PUB, msg, RFC1_SIG + byteArrayOf(0)))
        assertFalse(Ed25519.verify(ByteArray(0), ByteArray(0), ByteArray(0)))
    }

    @Test
    fun `公钥编码越界或不在曲线上返回 false 而不是抛异常`() {
        val msg = ByteArray(0)
        assertFalse(Ed25519.verify(ByteArray(32) { 0xFF.toByte() }, msg, RFC1_SIG))
        assertFalse(Ed25519.verify(ByteArray(32), msg, RFC1_SIG))
        // y = 2：不是曲线上的点（recoverX 无解）
        val y2 = ByteArray(32).also { it[0] = 2 }
        assertFalse(Ed25519.verify(y2, msg, RFC1_SIG))
    }

    @Test
    fun `S 不小于 L 的签名拒绝（可延展性）`() {
        assertTrue(Ed25519.verify(RFC1_PUB, ByteArray(0), RFC1_SIG))
        val s = BigInteger(1, RFC1_SIG.copyOfRange(32, 64).reversedArray())
        assertTrue(s < ED_L)

        val malleable = RFC1_SIG.copyOf(64)
        littleEndian(s + ED_L, 32).copyInto(malleable, 32)
        assertFalse(Ed25519.verify(RFC1_PUB, ByteArray(0), malleable))

        val atL = RFC1_SIG.copyOf(64)
        littleEndian(ED_L, 32).copyInto(atL, 32)
        assertFalse(Ed25519.verify(RFC1_PUB, ByteArray(0), atL))
    }

    @Test
    fun `改原文 改签名任意字节 换公钥都验不过`() {
        val message = "manifest".toByteArray()
        // 用测试密钥对无签名能力的消息签名，确保改一个字节就失败
        val pair = java.security.KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
        val pub = pair.public.encoded.takeLast(32).toByteArray()
        val sig = java.security.Signature.getInstance("Ed25519").run {
            initSign(pair.private)
            update(message)
            sign()
        }
        assertTrue(Ed25519.verify(pub, message, sig))
        assertFalse(Ed25519.verify(pub, "manifesT".toByteArray(), sig))
        assertFalse(Ed25519.verify(pub, message, sig.copyOf().also { it[0] = (it[0].toInt() xor 0x01).toByte() }))
        assertFalse(Ed25519.verify(pub, message, sig.copyOf().also { it[40] = (it[40].toInt() xor 0x80).toByte() }))
        assertFalse(Ed25519.verify(ByteArray(32) { 9 }, message, sig))
    }

    @Test
    fun `签名原文固定加前缀`() {
        val manifest = "{\"a\":1}".toByteArray()
        val signed = ContentFormat.signingMessage(manifest)
        assertEquals("zhijing-package-v1\n", signed.copyOf(19).toString(Charsets.UTF_8))
        assertTrue(signed.copyOfRange(19, signed.size).contentEquals(manifest))
    }

    @Test
    fun `验清单签名 容忍前后空白 拒绝坏 base64 与错误公钥`() {
        val built = TestPackages.version(1)
        val manifest = built.entries["manifest.json"]!!
        val sig = built.entries["manifest.sig"]!!.toString(Charsets.UTF_8)
        assertTrue(ContentFormat.verifyManifest(manifest, sig, TestPackages.publicKey))
        assertTrue(ContentFormat.verifyManifest(manifest, " \n$sig\t ", TestPackages.publicKey))
        assertFalse(ContentFormat.verifyManifest(manifest, "", TestPackages.publicKey))
        assertFalse(ContentFormat.verifyManifest(manifest, "AAAA", TestPackages.publicKey))
        assertFalse(ContentFormat.verifyManifest(manifest, sig, ByteArray(32) { 1 }))
        // 换一个合法但不同的公钥
        val other = java.security.KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
        assertFalse(ContentFormat.verifyManifest(manifest, sig, other.public.encoded.takeLast(32).toByteArray()))
        // 清单末尾多一个字节（签名覆盖原文）
        assertFalse(ContentFormat.verifyManifest(manifest + byteArrayOf(0x0A), sig, TestPackages.publicKey))
    }
}

class ContentFormatEdgeTest {
    @Test
    fun `keyId 是公钥 SHA-256 的前 16 位十六进制`() {
        val pub = TestPackages.publicKey
        assertEquals(16, ContentFormat.keyId(pub).length)
        assertEquals(ContentFormat.sha256Hex(pub).substring(0, 16), ContentFormat.keyId(pub))
    }

    @Test
    fun `信任列表 忽略坏条目与长度不对的公钥 多个公钥都能查`() {
        val a = TestPackages.publicKey
        val b = java.security.KeyPairGenerator.getInstance("Ed25519").generateKeyPair().public.encoded.takeLast(32).toByteArray()
        val trust = PackageTrust.parse(
            " ${Base64.getEncoder().encodeToString(a)} , not-base64 , ${Base64.getEncoder().encodeToString(ByteArray(31))} , ${Base64.getEncoder().encodeToString(b)} ",
        )
        assertTrue(trust.keyFor(ContentFormat.keyId(a))!!.contentEquals(a))
        assertTrue(trust.keyFor(ContentFormat.keyId(b))!!.contentEquals(b))
        assertNull(trust.keyFor("0".repeat(16)))
        assertTrue(PackageTrust(emptyList()).isEmpty)
        assertTrue(PackageTrust.parse("").isEmpty)
        assertTrue(PackageTrust.parse(" , ").isEmpty)
    }

    @Test
    fun `清单解析容忍未知字段与旧版缺失的可选字段`() {
        val json = Json.parseToJsonElement(TestPackages.version(1).entries["manifest.json"]!!.toString(Charsets.UTF_8)).jsonObject
        val future = JsonObject(json + ("futureField" to kotlinx.serialization.json.JsonPrimitive("ignored")))
        assertNotNull(ContentFormat.parseManifest(future.toString().toByteArray()))

        val old = JsonObject(
            json.filterKeys {
                it !in setOf("formatRevision", "languageSettings", "mediaTier", "deviceLayers", "brand", "assist")
            },
        )
        val parsed = ContentFormat.parseManifest(old.toString().toByteArray())
        assertNull(parsed.formatRevision)
        assertNull(parsed.deviceLayers)
        assertEquals(json["contentHash"]!!.toString().trim('"'), parsed.contentHash)

        val missingRequired = JsonObject(json - "files")
        assertTrue(runCatching { ContentFormat.parseManifest(missingRequired.toString().toByteArray()) }.isFailure)
        assertTrue(runCatching { ContentFormat.parseManifest("not json".toByteArray()) }.isFailure)
    }

    @Test
    fun `内容哈希按 UTF-8 字节序排序 与入参顺序无关`() {
        val a = Triple("a", "a1", 2L)
        val b = Triple("B", "b1", 1L)
        val expected = ContentFormat.sha256Hex("B\tb1\t1\na\ta1\t2\n".toByteArray())
        assertEquals(expected, ContentFormat.contentHash(listOf(a, b)))
        assertEquals(expected, ContentFormat.contentHash(listOf(b, a)))
        // 大小写不同的两个路径不能合并
        assertFalse(ContentFormat.contentHash(listOf(a, b)) == ContentFormat.contentHash(listOf(a, Triple("b", "b1", 1L))))
    }

    @Test
    fun `包内路径安全边界`() {
        assertTrue(ContentFormat.safePath("blobs/a-1.pmtiles"))
        assertTrue(ContentFormat.safePath("a".repeat(200)))
        assertFalse(ContentFormat.safePath("a".repeat(201)))
        assertFalse(ContentFormat.safePath(""))
        assertFalse(ContentFormat.safePath("/abs"))
        assertFalse(ContentFormat.safePath("a//b"))
        assertFalse(ContentFormat.safePath("a/../b"))
        assertFalse(ContentFormat.safePath(".."))
        assertFalse(ContentFormat.safePath("中文.json"))
        assertFalse(ContentFormat.safePath("a\\b"))
        assertFalse(ContentFormat.safePath("a b"))
        assertFalse(ContentFormat.safePath("a:b"))
    }
}

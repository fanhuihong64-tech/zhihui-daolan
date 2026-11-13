package com.zhijing.core.content

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64

/**
 * 网络下发前的快速预检：只读清单 / 签名 / 差分基线，不落盘、不切换。
 * 这里逐个错误键验证，保证后台能按错误目录给出准确文案。
 */
class PackagePrecheckTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val v1 = TestPackages.version(1)
    private val v2 = TestPackages.version(2)

    private fun source(bytes: ByteArray, name: String = "pkg.zip"): PackageSource {
        val f = File(tmp.root, name)
        f.writeBytes(bytes)
        return FilePackageSource(f)
    }

    private fun store(name: String, trust: PackageTrust = TestPackages.trust) =
        PackageStore(File(tmp.root, name), trust)

    private fun editEntries(bytes: ByteArray, edit: (MutableMap<String, ByteArray>) -> Unit): ByteArray {
        val entries = TestPackages.unzip(bytes)
        edit(entries)
        return TestPackages.zip(entries)
    }

    /** 用自己的密钥重签清单，用来造「签名正确但清单内部不一致」的包 */
    private fun resignWithOwnKey(mutate: (JsonObject) -> JsonObject): Pair<ByteArray, PackageTrust> {
        val pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
        val pub = pair.public.encoded.takeLast(32).toByteArray()
        val entries = TestPackages.unzip(v1.zip)
        val manifest = Json.parseToJsonElement(entries["manifest.json"]!!.toString(Charsets.UTF_8)).jsonObject
        val changed = JsonObject(mutate(manifest) + ("keyId" to JsonPrimitive(ContentFormat.keyId(pub))))
        val bytes = changed.toString().toByteArray(Charsets.UTF_8)
        val sig = Signature.getInstance("Ed25519").run {
            initSign(pair.private)
            update(ContentFormat.signingMessage(bytes))
            sign()
        }
        entries["manifest.json"] = bytes
        entries["manifest.sig"] = Base64.getEncoder().encodeToString(sig).toByteArray()
        return TestPackages.zip(entries) to PackageTrust(listOf(pub))
    }

    @Test
    fun `完整包预检通过且不切换内容`() {
        val s = store("ok")
        assertNull(s.precheck(source(v1.zip), delta = false, expectedContentHash = v1.contentHash))
        assertNull(s.active())
        assertNull(s.activeContentHash())
    }

    @Test
    fun `来源不存在 包损坏 缺文件 路径逃逸`() {
        val s = store("shape")
        assertEquals("PACKAGE_NOT_FOUND", s.precheck(FilePackageSource(File(tmp.root, "nope.zip")), false, v1.contentHash)?.errorKey)
        // 不是 zip：没有可读条目，按包结构无效处理（与导入同一错误键）
        assertEquals("PACKAGE_INVALID", s.precheck(source(byteArrayOf(1, 2, 3)), false, v1.contentHash)?.errorKey)

        val noManifest = editEntries(v1.zip) { it.remove("manifest.json") }
        assertEquals("PACKAGE_INVALID", s.precheck(source(noManifest, "a.zip"), false, v1.contentHash)?.errorKey)

        val noSig = editEntries(v1.zip) { it.remove("manifest.sig") }
        assertEquals("SIGNATURE_MISSING", s.precheck(source(noSig, "b.zip"), false, v1.contentHash)?.errorKey)

        val escape = editEntries(v1.zip) { it["../evil.txt"] = ByteArray(1) }
        assertEquals("PACKAGE_INVALID", s.precheck(source(escape, "c.zip"), false, v1.contentHash)?.errorKey)

        val badJson = editEntries(v1.zip) { it["manifest.json"] = "{".toByteArray() }
        assertEquals("PACKAGE_INVALID", s.precheck(source(badJson, "d.zip"), false, v1.contentHash)?.errorKey)
    }

    @Test
    fun `格式版本 签名 信任与内容哈希`() {
        val future = editEntries(v1.zip) {
            it["manifest.json"] = it["manifest.json"]!!.toString(Charsets.UTF_8)
                .replace("\"formatVersion\": 1", "\"formatVersion\": 2").toByteArray()
        }
        assertEquals("FORMAT_UNSUPPORTED", store("fmt").precheck(source(future, "f.zip"), false, v1.contentHash)?.errorKey)
        assertEquals("SIGNATURE_UNTRUSTED", store("trust", PackageTrust(emptyList())).precheck(source(v1.zip), false, v1.contentHash)?.errorKey)

        val tampered = editEntries(v1.zip) {
            it["manifest.json"] = it["manifest.json"]!!.toString(Charsets.UTF_8)
                .replace("\"releaseSeq\": 1", "\"releaseSeq\": 9").toByteArray()
        }
        assertEquals("SIGNATURE_INVALID", store("sig").precheck(source(tampered, "s.zip"), false, v1.contentHash)?.errorKey)

        val (badHash, badHashTrust) = resignWithOwnKey {
            JsonObject(it + ("contentHash" to JsonPrimitive("0".repeat(64))))
        }
        assertEquals("HASH_MISMATCH", store("hash", badHashTrust).precheck(source(badHash, "h.zip"), false, "0".repeat(64))?.errorKey)
    }

    @Test
    fun `下发要求的版本与包不一致`() {
        val s = store("expected")
        assertEquals("HASH_MISMATCH", s.precheck(source(v1.zip), false, "f".repeat(64))?.errorKey)
        assertNull(s.active())
    }

    @Test
    fun `差分包 缺差分文件 没有基线 基线不符 正常通过`() {
        // 缺 delta.json
        val noDelta = editEntries(v1.zip) { it.remove(ContentFormat.DELTA) }
        assertEquals("DELTA_INVALID", store("d0").precheck(source(noDelta, "d0.zip"), true, v1.contentHash)?.errorKey)

        // 终端还没有内容
        val delta = TestPackages.delta(v1, v2)
        assertEquals("DELTA_NO_BASE", store("d1").precheck(source(delta, "d1.zip"), true, v2.contentHash)?.errorKey)

        // 当前版本不是差分基线
        val onV2 = store("d2")
        assertTrue(onV2.importPackage(source(v2.zip, "v2.zip")) is ImportResult.Activated)
        assertEquals("DELTA_BASE_MISMATCH", onV2.precheck(source(delta, "d2.zip"), true, v2.contentHash)?.errorKey)

        // 基线正确：通过且不落盘
        val onV1 = store("d3")
        assertTrue(onV1.importPackage(source(v1.zip, "v1.zip")) is ImportResult.Activated)
        assertNull(onV1.precheck(source(delta, "d3.zip"), true, v2.contentHash))
        assertEquals(v1.contentHash, onV1.activeContentHash())
    }
}

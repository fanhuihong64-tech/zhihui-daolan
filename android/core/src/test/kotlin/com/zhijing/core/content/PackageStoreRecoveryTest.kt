package com.zhijing.core.content

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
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
 * 离线缓存（内容槽 + state.json）在重启、断电、文件损坏后的恢复能力。
 * 版本包用测试密钥重签，每次的底图 blob 名不同，用来验证旧版本回收。
 */
class PackageStoreRecoveryTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
    private val publicKey: ByteArray = pair.public.encoded.takeLast(32).toByteArray()
    private val trust = PackageTrust(listOf(publicKey))

    private class Variant(val zip: ByteArray, val contentHash: String, val blob: String)

    private fun sign(message: ByteArray): String =
        Base64.getEncoder().encodeToString(Signature.getInstance("Ed25519").run { initSign(pair.private); update(message); sign() })

    /** 第 [seq] 版：换一个底图 blob 名（内容不同），点位名也换，清单重新签名 */
    private fun variant(seq: Int): Variant {
        val fixture = javaClass.classLoader!!.getResourceAsStream("fixture-v1.zip")!!.readBytes()
        val entries = TestPackages.unzip(fixture)
        val oldPath = entries.keys.first { it.startsWith("blobs/") }
        val newPath = "blobs/basemap-$seq.pmtiles"
        entries[newPath] = entries.remove(oldPath)!!
        val newSha = ContentFormat.sha256Hex(entries[newPath]!!)
        val oldSha = oldPath.removePrefix("blobs/").removeSuffix(".pmtiles")
        entries["spaces.json"] = entries["spaces.json"]!!.toString(Charsets.UTF_8)
            .replace(oldPath, newPath).replace(oldSha, newSha).toByteArray()
        if (seq > 1) {
            entries["pois.json"] = entries["pois.json"]!!.toString(Charsets.UTF_8)
                .replace("GATE A", "GATE A$seq").toByteArray()
        }
        val manifest = Json.parseToJsonElement(entries["manifest.json"]!!.toString(Charsets.UTF_8)).jsonObject
        val files = manifest["files"]!!.jsonArray.map { element ->
            val f = element.jsonObject
            val path = if (f["path"]!!.jsonPrimitive.content == oldPath) newPath else f["path"]!!.jsonPrimitive.content
            val data = entries[path]!!
            JsonObject(
                f + mapOf(
                    "path" to JsonPrimitive(path),
                    "sha256" to JsonPrimitive(ContentFormat.sha256Hex(data)),
                    "size" to JsonPrimitive(data.size),
                ),
            )
        }
        val hash = ContentFormat.contentHash(
            files.map { Triple(it["path"]!!.jsonPrimitive.content, it["sha256"]!!.jsonPrimitive.content, it["size"]!!.jsonPrimitive.long) },
        )
        val next = JsonObject(
            manifest + mapOf(
                "files" to JsonArray(files),
                "contentHash" to JsonPrimitive(hash),
                "releaseSeq" to JsonPrimitive(seq),
                "keyId" to JsonPrimitive(ContentFormat.keyId(publicKey)),
            ),
        )
        val bytes = Json.encodeToString(JsonObject.serializer(), next).toByteArray()
        entries["manifest.json"] = bytes
        entries["manifest.sig"] = sign(ContentFormat.signingMessage(bytes)).toByteArray()
        return Variant(TestPackages.zip(entries), hash, newPath.removePrefix("blobs/"))
    }

    private fun zipFile(dir: File, name: String, bytes: ByteArray): File =
        File(dir, name).apply { parentFile?.mkdirs(); writeBytes(bytes) }

    private fun open(root: File) = PackageStore(root, trust)

    @Test
    fun `重启后读回当前与上一版本 回滚也跨实例可用`() {
        val v1 = variant(1)
        val v2 = variant(2)
        val root = File(tmp.root, "persist")
        val store = open(root)
        assertTrue(store.importPackage(FilePackageSource(zipFile(tmp.root, "v1.zip", v1.zip))) is ImportResult.Activated)
        assertTrue(store.importPackage(FilePackageSource(zipFile(tmp.root, "v2.zip", v2.zip))) is ImportResult.Activated)

        val reopened = open(root)
        assertEquals(v2.contentHash, reopened.active()!!.manifest.contentHash)
        assertEquals(v2.contentHash, reopened.activeContentHash())
        assertEquals(v1.contentHash, reopened.previousContentHash())
        assertEquals(v2.blob, reopened.active()!!.spaces.spaces.single().basemap.file.removePrefix("blobs/"))

        val afterRollback = open(root)
        assertEquals(v1.contentHash, afterRollback.rollback()!!.manifest.contentHash)
        assertEquals(v1.contentHash, afterRollback.activeContentHash())
        assertEquals(v2.contentHash, afterRollback.previousContentHash())
        // 回滚后的指针也要落盘
        assertEquals(v1.contentHash, open(root).activeContentHash())
    }

    @Test
    fun `state 文件损坏或指向不存在的槽时按没有内容处理 之后还能重新导入`() {
        val v1 = variant(1)
        val root = File(tmp.root, "broken")
        val store = open(root)
        store.importPackage(FilePackageSource(zipFile(tmp.root, "v1.zip", v1.zip)))

        File(root, "state.json").writeText("not json {{{")
        val broken = open(root)
        assertNull(broken.activeContentHash())
        assertNull(broken.previousContentHash())
        assertNull(broken.active())

        File(root, "state.json").writeText("""{"active":"z","previous":"q"}""")
        val missing = open(root)
        assertNull(missing.activeContentHash())
        assertNull(missing.previousContentHash())
        assertNull(runCatching { missing.active() }.getOrNull())

        // 损坏后再导入照样能用
        assertTrue(missing.importPackage(FilePackageSource(zipFile(tmp.root, "v1b.zip", v1.zip))) is ImportResult.Activated)
        assertEquals(v1.contentHash, open(root).activeContentHash())
    }

    @Test
    fun `设备位选择持久化 文件坏掉按未选`() {
        val root = File(tmp.root, "selection")
        val store = open(root)
        assertNull(store.selectedSlot())
        assertTrue(store.selectSlot("slot-x"))
        assertFalse(store.selectSlot("slot-x"))
        assertEquals("slot-x", open(root).selectedSlot())

        File(root, "device-layer.json").writeText("{oops")
        assertNull(open(root).selectedSlot())
        assertFalse(open(root).selectSlot(null))

        val store2 = open(root)
        assertTrue(store2.selectSlot("slot-y"))
        assertTrue(store2.selectSlot(null))
        assertNull(open(root).selectedSlot())
    }

    @Test
    fun `只保留当前与上一版本引用的 blob`() {
        val v1 = variant(1)
        val v2 = variant(2)
        val v3 = variant(3)
        val root = File(tmp.root, "gc")
        val store = open(root)
        val blobs = File(root, "blobs")
        store.importPackage(FilePackageSource(zipFile(tmp.root, "v1.zip", v1.zip)))
        assertTrue(File(blobs, v1.blob).isFile)
        store.importPackage(FilePackageSource(zipFile(tmp.root, "v2.zip", v2.zip)))
        assertTrue(File(blobs, v1.blob).isFile)
        assertTrue(File(blobs, v2.blob).isFile)
        store.importPackage(FilePackageSource(zipFile(tmp.root, "v3.zip", v3.zip)))

        assertFalse(File(blobs, v1.blob).exists())
        assertTrue(File(blobs, v2.blob).isFile)
        assertTrue(File(blobs, v3.blob).isFile)
        assertEquals(v3.contentHash, store.activeContentHash())
        assertEquals(v2.contentHash, store.previousContentHash())
    }

    @Test
    fun `上一槽被改坏时回滚失败 当前版本不受影响`() {
        val v1 = variant(1)
        val v2 = variant(2)
        val root = File(tmp.root, "tamper")
        val store = open(root)
        store.importPackage(FilePackageSource(zipFile(tmp.root, "v1.zip", v1.zip)))
        store.importPackage(FilePackageSource(zipFile(tmp.root, "v2.zip", v2.zip)))

        val prevDir = File(root, "slots").listFiles()!!.first { dir ->
            File(dir, "manifest.json").let { m ->
                m.isFile && m.readText(Charsets.UTF_8).contains(v1.contentHash)
            }
        }
        File(prevDir, "manifest.json").writeText(
            File(prevDir, "manifest.json").readText(Charsets.UTF_8).replace(v1.contentHash, "0".repeat(64)),
        )
        assertNull(open(root).rollback())
        assertEquals(v2.contentHash, open(root).activeContentHash())
    }

    @Test
    fun `导入失败不动当前与上一版本`() {
        val v1 = variant(1)
        val v2 = variant(2)
        val v3 = variant(3)
        val root = File(tmp.root, "failed")
        val store = open(root)
        store.importPackage(FilePackageSource(zipFile(tmp.root, "v1.zip", v1.zip)))
        store.importPackage(FilePackageSource(zipFile(tmp.root, "v2.zip", v2.zip)))

        // 新版本的文件被改坏（清单仍是签名时的哈希）：逐文件校验失败，不切换
        val entries = TestPackages.unzip(v3.zip)
        entries["pois.json"] = entries["pois.json"]!!.toString(Charsets.UTF_8).replace("GATE A3", "GATE Z").toByteArray()
        val bad = File(tmp.root, "bad.zip").apply { writeBytes(TestPackages.zip(entries)) }

        val result = open(root).importPackage(FilePackageSource(bad))
        assertEquals("HASH_MISMATCH", (result as ImportResult.Failed).errorKey)
        assertEquals(v2.contentHash, open(root).activeContentHash())
        assertEquals(v1.contentHash, open(root).previousContentHash())
    }

    @Test
    fun `清空后没有内容 重新导入可用 设备位选择也清掉`() {
        val v1 = variant(1)
        val root = File(tmp.root, "clear")
        val store = open(root)
        store.importPackage(FilePackageSource(zipFile(tmp.root, "v1.zip", v1.zip)))
        store.selectSlot("slot-a")
        store.clear()
        assertFalse(root.exists())
        assertNull(store.active())
        assertNull(store.selectedSlot())
        assertTrue(store.importPackage(FilePackageSource(zipFile(tmp.root, "v1b.zip", v1.zip))) is ImportResult.Activated)
        assertNotNull(open(root).active())
    }
}

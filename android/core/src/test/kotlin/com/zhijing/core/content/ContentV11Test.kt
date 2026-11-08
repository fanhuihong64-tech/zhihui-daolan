package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageDeviceLayer
import com.zhijing.core.generated.pkg.PackageDeviceOrientation
import com.zhijing.core.generated.pkg.PackageLanguage
import com.zhijing.core.generated.pkg.PackageMediaRef
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

private fun res(name: String): ByteArray = ContentV11Test::class.java.classLoader!!.getResourceAsStream(name)!!.readBytes()

private fun unzipAll(bytes: ByteArray): Map<String, ByteArray> {
    val out = linkedMapOf<String, ByteArray>()
    ZipInputStream(bytes.inputStream()).use { z ->
        while (true) {
            val e = z.nextEntry ?: break
            out[e.name] = z.readBytes()
        }
    }
    return out
}

private fun zipAll(entries: Map<String, ByteArray>): ByteArray {
    val out = ByteArrayOutputStream()
    ZipOutputStream(out).use { z ->
        for ((k, v) in entries) {
            z.putNextEntry(ZipEntry(k))
            z.write(v)
            z.closeEntry()
        }
    }
    return out.toByteArray()
}

/**
 * 内容包 v1.1：选取规则与 Node 对拍（package-v1.json 的 v11 段），夹具 fixture-v11.zip 的多语言、讲解音频、图片、设备层，
 * v1.0 → v1.1 差分，v1.0 包照常读。夹具由 web/tools/package-build/src/fixture-v11.ts 生成（底图地名 + 测试文本 + 测试音调）。
 */
class ContentV11Test {
    @get:Rule
    val tmp = TemporaryFolder()

    private val json = Json { ignoreUnknownKeys = true }
    private val v11: JsonObject = Json.parseToJsonElement(res("package-v1.json").toString(Charsets.UTF_8)).jsonObject["v11"]!!.jsonObject
    private val trust = PackageTrust.parse(DEV_KEY)
    private val slot = "01a1b800-0000-7000-8000-000000000001"

    private fun JsonElement.strOrNull(): String? = if (this is JsonNull) null else jsonPrimitive.content

    @Test
    fun languageChainMatchesNode() {
        val m = v11["manifest"]!!.jsonObject
        val settings = json.decodeFromJsonElement(kotlinx.serialization.builtins.ListSerializer(PackageLanguage.serializer()), m["languageSettings"]!!)
        val fallback = m["fallbackLanguages"]!!.jsonArray.map { it.jsonPrimitive.content }
        for (c in v11["chains"]!!.jsonArray.map { it.jsonObject }) {
            val lang = c["lang"]!!.jsonPrimitive.content
            assertEquals(lang, c["chain"]!!.jsonArray.map { it.jsonPrimitive.content }, ContentSelect.languageChain(m["defaultLanguage"]!!.jsonPrimitive.content, fallback, settings, lang))
        }
    }

    @Test
    fun audioPickMatchesNode() {
        val m = v11["manifest"]!!.jsonObject
        val settings = json.decodeFromJsonElement(kotlinx.serialization.builtins.ListSerializer(PackageLanguage.serializer()), m["languageSettings"]!!)
        val fallback = m["fallbackLanguages"]!!.jsonArray.map { it.jsonPrimitive.content }
        val audio = json.decodeFromJsonElement(
            kotlinx.serialization.builtins.ListSerializer(PackageMediaRef.serializer()),
            v11["audio"]!!.jsonObject["poi"]!!.jsonObject["audio"]!!,
        )
        for (c in v11["audio"]!!.jsonObject["cases"]!!.jsonArray.map { it.jsonObject }) {
            val lang = c["lang"]!!.jsonPrimitive.content
            val target = if (c["target"]!!.jsonPrimitive.content == "h5") ContentSelect.AudioTarget.H5 else ContentSelect.AudioTarget.TERMINAL
            val chain = ContentSelect.languageChain(m["defaultLanguage"]!!.jsonPrimitive.content, fallback, settings, lang)
            val got = ContentSelect.pickAudio(chain, audio, lang, target)
            assertEquals("$lang/$target", c["file"]!!.strOrNull(), got?.ref?.file)
            assertEquals(c["actualLang"]!!.strOrNull(), got?.lang)
            assertEquals(if (c["fallback"] is JsonNull) null else c["fallback"]!!.jsonPrimitive.boolean, got?.fallback)
        }
    }

    @Test
    fun deviceLayerPickMatchesNode() {
        val m = v11["manifest"]!!.jsonObject
        val layers = json.decodeFromJsonElement(kotlinx.serialization.builtins.ListSerializer(PackageDeviceLayer.serializer()), m["deviceLayers"]!!)
        val paths = m["files"]!!.jsonArray.map { it.jsonObject["path"]!!.jsonPrimitive.content }.toSet()
        for (c in v11["device"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(c.toString(), c["file"]!!.strOrNull(), ContentSelect.deviceLayerPath(layers, paths, c["slotId"]!!.strOrNull(), c["deviceId"]!!.strOrNull()))
        }
        val n = v11["deviceNoRoot"]!!.jsonObject
        assertEquals(n["file"]!!.strOrNull(), ContentSelect.deviceLayerPath(layers, emptySet(), n["slotId"]!!.strOrNull(), n["deviceId"]!!.strOrNull()))
    }

    private fun store() = PackageStore(File(tmp.root, "content"), trust)

    private fun source(bytes: ByteArray, name: String): PackageSource {
        val f = File(tmp.root, name)
        f.writeBytes(bytes)
        return FilePackageSource(f)
    }

    @Test
    fun fixtureMultilingualAudioImages() {
        val s = store()
        assertTrue(s.importPackage(source(res("fixture-v11.zip"), "v11.zip")) is ImportResult.Activated)
        val c = GuideContent(s.active()!!)
        assertEquals(1L, c.manifest.formatRevision)
        assertEquals(listOf("zh-Hans", "en", "ja", "ko"), c.languages)
        assertEquals("日本語", c.displayName("ja"))
        assertEquals(listOf("ko", "ja", "en", "zh-Hans"), c.chain("ko"))
        val hall = c.pois.first { it.texts.first().title == "HALL B" }
        // 正文：韩文缺 → 日文
        assertEquals("ja", c.body(hall, "ko")!!.lang)
        assertTrue(c.body(hall, "zh-Hans")!!.text.contains("\n\n"))
        assertEquals("这是示例讲解稿，音频为测试音调。", c.script(hall, "zh-Hans")!!.text)
        // 讲解音频：终端取 opus；韩文 → 日文（没有音频）→ 英文，标注回退
        val zh = c.audio(hall, "zh-Hans")!!
        assertEquals("opus", zh.ref.format)
        assertFalse(zh.fallback)
        assertTrue(zh.file.isFile)
        assertEquals(3000L, zh.durationMs)
        val ko = c.audio(hall, "ko")!!
        assertEquals("en", ko.lang)
        assertTrue(ko.fallback)
        assertTrue(c.hasAudio(hall))
        val gate = c.pois.first { it.texts.first().title == "GATE A" }
        assertNull(c.audio(gate, "zh-Hans"))
        // 图片：封面 + 320 缩略图
        val images = c.images(hall)
        assertEquals(1, images.size)
        assertTrue(images[0].file.isFile && images[0].thumb.isFile && images[0].thumb != images[0].file)
        assertTrue(c.images(gate).isEmpty())
    }

    @Test
    fun deviceLayerSelection() {
        val s = store()
        s.importPackage(source(res("fixture-v11.zip"), "v11.zip"))
        // 没有选设备位、清单也没登记本机：用包根 device.json
        assertEquals("device.json", ContentSelect.deviceLayerPath(s.active()!!.manifest.deviceLayers, s.active()!!.manifest.files.map { it.path }.toSet(), null, null))
        assertNull(s.active()!!.device!!.slotId)
        // 下发指定设备位：读 devices/<设备位>.json（带竖屏方向与朝向）
        assertTrue(s.selectSlot(slot))
        assertFalse(s.selectSlot(slot))
        val pkg = s.active()!!
        assertEquals(slot, pkg.device!!.slotId)
        val c = GuideContent(pkg)
        assertEquals(PackageDeviceOrientation.PORTRAIT, c.orientation)
        assertEquals(90.0, c.headingDeg!!, 0.0)
        assertEquals(600.0 to 480.0, c.here)
        // 设备位持久化：新开一个 PackageStore（重启）照用
        assertEquals(slot, store().selectedSlot())
    }

    @Test
    fun deltaFromV10ToV11() {
        val s = store()
        val v1 = res("fixture-v1.zip")
        val v11 = res("fixture-v11.zip")
        assertTrue(s.importPackage(source(v1, "v1.zip")) is ImportResult.Activated)
        val base = ContentFormat.parseManifest(unzipAll(v1)["manifest.json"]!!)
        val target = unzipAll(v11)
        val targetManifest = ContentFormat.parseManifest(target["manifest.json"]!!)
        val before = base.files.associate { it.path to it.sha256 }
        val added = targetManifest.files.filter { before[it.path] != it.sha256 }
        val removed = base.files.map { it.path }.filter { p -> targetManifest.files.none { it.path == p } }
        val delta = """{"format":"zhijing.package.delta","formatVersion":1,"projectId":"${targetManifest.projectId}",""" +
            """"baseContentHash":"${base.contentHash}","targetContentHash":"${targetManifest.contentHash}",""" +
            """"added":[${added.joinToString(",") { """{"path":"${it.path}","sha256":"${it.sha256}","size":${it.size},"role":"${it.role.name.lowercase()}"}""" }}],""" +
            """"removed":[${removed.joinToString(",") { "\"$it\"" }}]}"""
        // 底图没变：差分里不带
        assertTrue(added.none { it.path.endsWith(".pmtiles") })
        assertTrue(added.any { it.path.startsWith("devices/") } && added.any { it.path.endsWith(".opus") })
        val entries = linkedMapOf("delta.json" to delta.toByteArray(), "manifest.json" to target["manifest.json"]!!, "manifest.sig" to target["manifest.sig"]!!)
        for (f in added) entries[f.path] = target[f.path]!!
        val result = s.importDelta(source(zipAll(entries), "delta.zip"))
        assertTrue(result.toString(), result is ImportResult.Activated)
        assertEquals(targetManifest.contentHash, s.active()!!.manifest.contentHash)
        val c = GuideContent(s.active()!!)
        assertNotNull(c.audio(c.pois.first { it.texts.first().title == "HALL B" }, "en"))
    }

    @Test
    fun v10PackageStillReads() {
        val s = store()
        s.importPackage(source(res("fixture-v1.zip"), "v1.zip"))
        val c = GuideContent(s.active()!!)
        assertNull(c.manifest.formatRevision)
        assertNull(c.displayName("en"))
        assertEquals(listOf("ko", "en", "zh-Hans"), c.chain("ko"))
        val hall = c.pois.first { it.texts.first().title == "HALL B" }
        assertNull(c.audio(hall, "zh-Hans"))
        assertNull(c.script(hall, "zh-Hans"))
        assertTrue(c.images(hall).isEmpty())
        assertNotNull(c.here)
        assertNull(c.orientation)
    }
}

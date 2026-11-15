package com.zhijing.core.content

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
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
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Base64
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

private fun hex(s: String) = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
private fun b64(s: String) = Base64.getDecoder().decode(s)
private fun resource(name: String): ByteArray = PackageStoreTest::class.java.classLoader!!.getResourceAsStream(name)!!.readBytes()

/** 开发签名公钥（夹具包 fixture-v1.zip 由 web/tools/package-build 用开发密钥签名） */
const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="

class ContentFormatTest {
    private val vector: JsonObject = Json.parseToJsonElement(resource("package-v1.json").toString(Charsets.UTF_8)).jsonObject
    private fun str(key: String) = vector[key]!!.jsonPrimitive.content

    @Test
    fun rfc8032Test1() {
        // RFC 8032 §7.1 TEST 1（空消息）
        val pub = hex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")
        val sig = hex("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b")
        assertTrue(Ed25519.verify(pub, ByteArray(0), sig))
        sig[10] = (sig[10].toInt() xor 1).toByte()
        assertFalse(Ed25519.verify(pub, ByteArray(0), sig))
    }

    @Test
    fun rfc8032Test2() {
        val pub = hex("3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c")
        val sig = hex("92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00")
        assertTrue(Ed25519.verify(pub, hex("72"), sig))
        assertFalse(Ed25519.verify(pub, hex("73"), sig))
    }

    @Test
    fun sharedVectorWithNode() {
        val pub = b64(str("publicKeyBase64"))
        assertEquals(str("keyId"), ContentFormat.keyId(pub))
        val files = vector["files"]!!.jsonArray.map { it.jsonObject }
        for (f in files) {
            val data = f["dataUtf8"]!!.jsonPrimitive.content.toByteArray(Charsets.UTF_8)
            assertEquals(f["sha256"]!!.jsonPrimitive.content, ContentFormat.sha256Hex(data))
            assertEquals(f["size"]!!.jsonPrimitive.long, data.size.toLong())
        }
        val triples = files.map { Triple(it["path"]!!.jsonPrimitive.content, it["sha256"]!!.jsonPrimitive.content, it["size"]!!.jsonPrimitive.long) }
        assertEquals(str("contentHash"), ContentFormat.contentHash(triples))
        assertEquals(str("contentHash"), ContentFormat.contentHash(triples.reversed()))
        val manifest = b64(str("manifestBase64"))
        assertTrue(ContentFormat.verifyManifest(manifest, str("signatureBase64"), pub))
        assertFalse(ContentFormat.verifyManifest(manifest + byteArrayOf(0x0a), str("signatureBase64"), pub))
        assertFalse(ContentFormat.verifyManifest(manifest, "AAAA", pub))
    }

    @Test
    fun projectionMatchesWebCore() {
        val proj = vector["projection"]!!.jsonObject
        val frame = proj["frame"]!!.jsonObject
        val world = BasemapProjection.TILE_SIZE * Math.pow(2.0, (frame["zoomOffset"]!!.jsonPrimitive.int + frame["maxLevel"]!!.jsonPrimitive.int).toDouble())
        for (p in proj["points"]!!.jsonArray.map { it.jsonObject }) {
            val (lng, lat) = BasemapProjection.pixelToPseudo(world, p["x"]!!.jsonPrimitive.double, p["y"]!!.jsonPrimitive.double)
            assertEquals(p["lng"]!!.jsonPrimitive.double, lng, 1e-12)
            assertEquals(p["lat"]!!.jsonPrimitive.double, lat, 1e-12)
        }
    }

    @Test
    fun safePaths() {
        assertTrue(ContentFormat.safePath("blobs/abc.pmtiles"))
        assertFalse(ContentFormat.safePath("../x"))
        assertFalse(ContentFormat.safePath("/etc/passwd"))
        assertFalse(ContentFormat.safePath("a//b"))
    }
}

class PackageStoreTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val trust = PackageTrust.parse(DEV_KEY)

    private fun source(bytes: ByteArray, name: String = "pkg.zip"): PackageSource {
        val f = File(tmp.root, name)
        f.writeBytes(bytes)
        return FilePackageSource(f)
    }

    /** 读出 zip 全部条目，改写后重新打包（只用于造坏包） */
    private fun rezip(bytes: ByteArray, edit: (MutableMap<String, ByteArray>) -> Unit): ByteArray {
        val entries = linkedMapOf<String, ByteArray>()
        ZipInputStream(bytes.inputStream()).use { z ->
            while (true) {
                val e = z.nextEntry ?: break
                entries[e.name] = z.readBytes()
            }
        }
        edit(entries)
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

    private val fixture = resource("fixture-v1.zip")

    @Test
    fun importsFixtureAndReadsContent() {
        val store = PackageStore(File(tmp.root, "content"), trust)
        val result = store.importPackage(source(fixture))
        assertTrue(result.toString(), result is ImportResult.Activated)
        val pkg = store.active()!!
        assertEquals(3, pkg.pois.pois.size)
        val content = GuideContent(pkg)
        assertEquals(listOf("GATE A", "HALL B", "VIEW C"), content.pois.map { it.texts.first().title }.sorted())
        assertNotNull(content.here)
        assertTrue(content.basemapFile.isFile)
        // 同一个包再导入：不切换
        assertTrue(store.importPackage(source(fixture, "again.zip")) is ImportResult.Unchanged)
    }

    @Test
    fun rejectsUntrustedKeyTamperAndMissingFiles() {
        val untrusted = PackageStore(File(tmp.root, "a"), PackageTrust(emptyList()))
        assertEquals("SIGNATURE_UNTRUSTED", (untrusted.importPackage(source(fixture)) as ImportResult.Failed).errorKey)

        val store = PackageStore(File(tmp.root, "b"), trust)
        val tamperedPois = rezip(fixture) { it["pois.json"] = it["pois.json"]!!.toString(Charsets.UTF_8).replace("GATE A", "GATE Z").toByteArray() }
        assertEquals("HASH_MISMATCH", (store.importPackage(source(tamperedPois, "t1.zip")) as ImportResult.Failed).errorKey)

        val tamperedManifest = rezip(fixture) { it["manifest.json"] = it["manifest.json"]!!.toString(Charsets.UTF_8).replace("\"releaseSeq\": 1", "\"releaseSeq\": 2").toByteArray() }
        assertEquals("SIGNATURE_INVALID", (store.importPackage(source(tamperedManifest, "t2.zip")) as ImportResult.Failed).errorKey)

        val missing = rezip(fixture) { m -> m.keys.filter { it.startsWith("blobs/") }.forEach { m.remove(it) } }
        assertEquals("FILE_MISSING", (store.importPackage(source(missing, "t3.zip")) as ImportResult.Failed).errorKey)

        val escape = rezip(fixture) { it["../evil.txt"] = ByteArray(1) }
        assertEquals("PACKAGE_INVALID", (store.importPackage(source(escape, "t4.zip")) as ImportResult.Failed).errorKey)
        // 全部失败后仍然没有当前版本（不会半切换）
        assertNull(store.active())
    }

    @Test
    fun failedImportKeepsCurrentVersionAndRollbackRestoresPrevious() {
        val store = PackageStore(File(tmp.root, "c"), trust)
        assertTrue(store.importPackage(source(fixture)) is ImportResult.Activated)
        val first = store.active()!!
        // 同一版本（内容哈希相同）里夹了坏文件：判为未变化，不碰当前槽
        val bad = rezip(fixture) { it["spaces.json"] = "{}".toByteArray() }
        assertTrue(store.importPackage(source(bad, "bad.zip")) is ImportResult.Unchanged)
        assertEquals(first.slot, store.active()!!.slot)
        assertNull(store.rollback()) // 只有一个版本
    }

    @Test
    fun deltaRequiresMatchingBase() {
        val store = PackageStore(File(tmp.root, "d"), trust)
        val delta = rezip(fixture) { m ->
            m.keys.filter { it != "manifest.json" && it != "manifest.sig" }.forEach { m.remove(it) }
            m["delta.json"] = """{"format":"zhijing.package.delta","formatVersion":1,"projectId":"p","baseContentHash":"${"0".repeat(64)}","targetContentHash":"${"1".repeat(64)}","added":[],"removed":[]}""".toByteArray()
        }
        assertEquals("DELTA_NO_BASE", (store.importDelta(source(delta, "d1.zip")) as ImportResult.Failed).errorKey)
        store.importPackage(source(fixture))
        assertEquals("DELTA_BASE_MISMATCH", (store.importDelta(source(delta, "d2.zip")) as ImportResult.Failed).errorKey)
    }

    @Test
    fun deltaOfSameVersionRebuildsFromCurrentSlot() {
        val store = PackageStore(File(tmp.root, "e"), trust)
        store.importPackage(source(fixture))
        val hash = store.active()!!.manifest.contentHash
        // 目标 = 当前版本、只带清单：所有文件都从当前槽补齐，校验通过后判定为未变化
        val delta = rezip(fixture) { m ->
            m.keys.filter { it != "manifest.json" && it != "manifest.sig" }.forEach { m.remove(it) }
            m["delta.json"] = """{"format":"zhijing.package.delta","formatVersion":1,"projectId":"p","baseContentHash":"$hash","targetContentHash":"$hash","added":[],"removed":[]}""".toByteArray()
        }
        assertTrue(store.importDelta(source(delta, "d.zip")) is ImportResult.Unchanged)
    }

    @Test
    fun readsPmTilesFromFixture() {
        val store = PackageStore(File(tmp.root, "f"), trust)
        store.importPackage(source(fixture))
        val content = GuideContent(store.active()!!)
        PmTiles(content.basemapFile).use { t ->
            assertEquals(10, t.header.minZoom)
            assertEquals(12, t.header.maxZoom)
            assertTrue(t.metadataJson().contains("pixel-mercator"))
            val b = content.basemap
            for (level in 0..b.maxLevel.toInt()) {
                val (z, x, y) = BasemapProjection.tileZxy(b, level, 0, 0)
                assertNotNull("level $level", t.tile(z, x, y))
            }
            assertNull(t.tile(12, 0, 0))
        }
    }
}

class GuideContentTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private fun content(): GuideContent {
        val f = File(tmp.root, "p.zip")
        f.writeBytes(resource("fixture-v1.zip"))
        val store = PackageStore(File(tmp.root, "c"), PackageTrust.parse(DEV_KEY))
        store.importPackage(FilePackageSource(f))
        return GuideContent(store.active()!!)
    }

    @Test
    fun fallbackLanguage() {
        val c = content()
        val gate = c.pois.first { it.texts.first().title == "GATE A" }
        val ko = c.title(gate, "ko")
        assertEquals("GATE A", ko.text)
        assertEquals("zh-Hans", ko.lang)
        assertTrue(ko.isFallbackFor("ko"))
        assertEquals(listOf("zh-Hans", "en", "ja", "ko"), c.languages)
    }

    @Test
    fun customizationFallsBackToPlatformDefaults() {
        // 夹具是平台默认定制（只有基础字段）：扩展项全部回落，界面语言 = 项目语种，地图身份稳定
        val c = content()
        val custom = c.custom
        assertEquals(com.zhijing.core.customize.ThemeMode.DARK, custom.themeMode)
        assertEquals(com.zhijing.core.customize.FontTier.STANDARD, custom.fontTier)
        assertEquals(c.manifest.terminal.categories, c.categories)
        assertEquals(c.manifest.defaultLanguage, c.uiDefaultLanguage)
        assertEquals(null, custom.volume)
        assertEquals(null, custom.powerParams())
        assertEquals(c.mapKey, content().mapKey)
        assertTrue(c.highlights().all { it.images.isNotEmpty() })
    }

    @Test
    fun searchByNameAndInitials() {
        val c = content()
        val hits = c.search("ga", "zh-Hans")
        assertEquals("GATE A", hits.first().title.text)
        assertEquals(0..1, hits.first().highlight)
        assertEquals("HALL B", c.search("hallb", "zh-Hans").single().title.text)
        assertTrue(c.search("zzz", "zh-Hans").isEmpty())
        assertEquals(2..2, GuideContent.highlightRange("韶山烈士陵园", "l", listOf("shaoshanlieshilingyuan", "sslsly")))
        assertEquals(2..5, GuideContent.highlightRange("韶山烈士陵园", "lsly", listOf("sslsly")))
    }

    @Test
    fun nearbyAndDirectionWithoutGeoref() {
        val c = content()
        val near = c.nearby()
        assertEquals(3, near.size)
        assertTrue(near.zipWithNext().all { it.first.pixels <= it.second.pixels })
        assertNull(near.first().meters) // 底图没有配准：不给米数
        val hall = c.pois.first { it.texts.first().title == "HALL B" }
        // 您在这里 (600, 480)，HALL B (819, 299)：地图上右上方
        assertEquals(1, c.mapDirection(hall))
    }
}

class MarkerPlannerTest {
    private fun m(id: String, x: Float, y: Float, group: String? = "a", level: DisplayLevel = DisplayLevel.FAR, selected: Boolean = false, printed: Boolean = false) =
        MarkerInput(id, x, y, if (selected) 100 else 0, group, level, printed, selected, 120f)

    @Test
    fun tiers() {
        assertEquals(ZoomTier.FAR, MarkerPlanner.tier(1.0, 1.0, 8.0))
        assertEquals(ZoomTier.MID, MarkerPlanner.tier(2.9, 1.0, 8.0))
        assertEquals(ZoomTier.NEAR, MarkerPlanner.tier(8.0, 1.0, 8.0))
    }

    @Test
    fun noOverlapAndClusterSameGroup() {
        val placed = MarkerPlanner.plan(listOf(m("1", 100f, 100f), m("2", 110f, 105f), m("3", 400f, 400f)), ZoomTier.FAR, 1000f, 1000f)
        assertEquals(2, placed.size)
        assertEquals(2, placed.first { it.id == "1" }.count)
        val differentGroup = MarkerPlanner.plan(listOf(m("1", 100f, 100f), m("2", 110f, 105f, group = "b")), ZoomTier.FAR, 1000f, 1000f)
        assertEquals(listOf(1), differentGroup.map { it.count })
    }

    @Test
    fun displayLevelAndLabels() {
        val inputs = listOf(m("far", 100f, 100f), m("near", 500f, 500f, level = DisplayLevel.NEAR), m("printed", 800f, 300f, printed = true))
        assertEquals(setOf("far", "printed"), MarkerPlanner.plan(inputs, ZoomTier.FAR, 1000f, 1000f).map { it.id }.toSet())
        val mid = MarkerPlanner.plan(inputs, ZoomTier.MID, 1000f, 1000f)
        assertTrue(mid.first { it.id == "far" }.showLabel)
        assertFalse(mid.first { it.id == "printed" }.showLabel) // 底图已印名称：不重复贴字
        // 选中 / 导航目的地也不在已印名字的点位上再贴一张
        val selectedPrinted = MarkerPlanner.plan(listOf(m("printed", 800f, 300f, printed = true, selected = true)), ZoomTier.NEAR, 1000f, 1000f)
        assertFalse(selectedPrinted.single().showLabel)
        assertTrue(MarkerPlanner.plan(inputs, ZoomTier.NEAR, 1000f, 1000f).any { it.id == "near" })
    }

    @Test
    fun selectedWinsAndObstaclesBlock() {
        val placed = MarkerPlanner.plan(listOf(m("1", 100f, 100f), m("2", 105f, 100f, group = "b", selected = true)), ZoomTier.NEAR, 1000f, 1000f)
        assertEquals(listOf("2"), placed.map { it.id })
        val blocked = MarkerPlanner.plan(listOf(m("1", 100f, 100f)), ZoomTier.FAR, 1000f, 1000f, listOf(floatArrayOf(60f, 20f, 140f, 120f)))
        assertTrue(blocked.isEmpty())
    }
}

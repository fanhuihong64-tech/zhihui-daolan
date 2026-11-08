package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageFile
import com.zhijing.core.generated.pkg.PackageFileRole
import com.zhijing.core.generated.pkg.PackagePoiIcon
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * 项目自定义点位图标：解析 pois.json 的可选 icons，只认随整包验过的位图，其余回到内置图标。
 * 选用规则与 Node（@zhijing/pack iconRasterFiles）对拍：poi-icons-v14.json，与
 * web/tools/package-build/test/vectors/poi-icons-v14.json 同一份字节（Node 侧的测试会比对两份字节）。
 */
class PoiIconsTest {
    @get:Rule val tmp = TemporaryFolder()

    private val shaA = "a".repeat(64)
    private val shaB = "b".repeat(64)
    private val shaC = "c".repeat(64)

    private fun poisJson(icons: String?) = """
        {"pois":[]${if (icons != null) ""","icons":$icons""" else ""},"future":{"x":1}}
    """.trimIndent().toByteArray()

    @Test
    fun oldPackageWithoutIconsParsesAndHasNone() {
        val pois = ContentFormat.parsePois(poisJson(null))
        assertNull(pois.icons)
        assertTrue(PoiIcons.rasterFiles(pois.icons, emptyList()) { tmp.root.resolve(it) }.isEmpty())
    }

    @Test
    fun picksListedRasterFilesSharedAcrossKeys() {
        val dir = tmp.newFolder("blobs")
        dir.resolve("$shaB.png").writeBytes(byteArrayOf(1))
        dir.resolve("$shaC.png").writeBytes(byteArrayOf(2))
        val pois = ContentFormat.parsePois(
            poisJson(
                """[
                {"iconKey":"ic_poi_food","file":"blobs/$shaA.svg","sha256":"$shaA","format":"svg","size":10,"rasterFile":"blobs/$shaB.png","rasterSha256":"$shaB"},
                {"iconKey":"ic_poi_scenic","file":"blobs/$shaA.svg","sha256":"$shaA","format":"svg","size":10,"rasterFile":"blobs/$shaB.png","rasterSha256":"$shaB"},
                {"iconKey":"ic_poi_toilet","file":"blobs/$shaC.png","sha256":"$shaC","format":"png","size":1,"rasterFile":"blobs/$shaC.png","rasterSha256":"$shaC"},
                {"iconKey":"ic_poi_parking","file":"blobs/$shaA.svg","sha256":"$shaA","format":"svg","size":10,"rasterFile":null},
                {"iconKey":"ic_poi_shop","file":"blobs/$shaA.webp","sha256":"$shaA","format":"webp","size":10,"rasterFile":"blobs/$shaA.png"},
                {"iconKey":"BAD","file":"blobs/$shaC.png","sha256":"$shaC","format":"png","size":1,"rasterFile":"blobs/$shaC.png"}
                ]""",
            ),
        )
        val files = listOf(shaB, shaC).map { PackageFile("blobs/$it.png", it, 1, PackageFileRole.IMAGE) }
        val got = PoiIcons.rasterFiles(pois.icons, files) { tmp.root.resolve(it) }
        assertEquals(listOf("ic_poi_food", "ic_poi_scenic", "ic_poi_toilet"), got.keys.toList())
        assertEquals(got["ic_poi_food"], got["ic_poi_scenic"])
        assertEquals("$shaC.png", got["ic_poi_toilet"]?.name)
    }

    @Test
    fun unlistedOrMissingFileFallsBackToBuiltIn() {
        val pois = ContentFormat.parsePois(
            poisJson("""[{"iconKey":"ic_poi_food","file":"blobs/$shaA.svg","sha256":"$shaA","format":"svg","size":10,"rasterFile":"blobs/$shaB.png"}]"""),
        )
        val listed = listOf(PackageFile("blobs/$shaB.png", shaB, 1, PackageFileRole.IMAGE))
        assertTrue(PoiIcons.rasterFiles(pois.icons, emptyList()) { tmp.root.resolve(it) }.isEmpty())
        assertTrue(PoiIcons.rasterFiles(pois.icons, listed) { tmp.root.resolve(it) }.isEmpty())
    }

    @Test
    fun matchesNodeVector() {
        val raw = PoiIconsTest::class.java.classLoader!!.getResourceAsStream("poi-icons-v14.json")!!.readBytes()
        val cases = Json.parseToJsonElement(raw.toString(Charsets.UTF_8)).jsonObject["cases"]!!.jsonArray
        val json = Json { ignoreUnknownKeys = true }
        assertEquals(5, cases.size)
        for ((n, el) in cases.withIndex()) {
            val c = el.jsonObject
            val name = c["name"]!!.jsonPrimitive.content
            val root = tmp.newFolder("case$n")
            for (p in c["present"]!!.jsonArray) root.resolve(p.jsonPrimitive.content).apply { parentFile.mkdirs() }.writeBytes(byteArrayOf(1))
            val icons = c["icons"]!!.let { if (it is JsonNull) null else json.decodeFromJsonElement(ListSerializer(PackagePoiIcon.serializer()), it) }
            val files = c["files"]!!.jsonArray.map { PackageFile(it.jsonPrimitive.content, "0".repeat(64), 1, PackageFileRole.IMAGE) }
            val got = PoiIcons.rasterFiles(icons, files) { root.resolve(it) }.mapValues { it.value.relativeTo(root).invariantSeparatorsPath }
            val expected = c["expected"]!!.jsonObject.mapValues { it.value.jsonPrimitive.content }
            assertEquals(name, expected.toList(), got.toList())
        }
    }
}

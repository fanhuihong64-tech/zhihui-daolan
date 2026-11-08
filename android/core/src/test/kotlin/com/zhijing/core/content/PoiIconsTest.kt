package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageFile
import com.zhijing.core.generated.pkg.PackageFileRole
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** 项目自定义点位图标：解析 pois.json 的可选 icons，只认随整包验过的位图，其余回到内置图标。 */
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
}

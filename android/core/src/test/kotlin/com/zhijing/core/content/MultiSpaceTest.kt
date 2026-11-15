package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageDevice
import com.zhijing.core.generated.pkg.PackagePois
import com.zhijing.core.generated.pkg.PackageSpace
import com.zhijing.core.generated.pkg.PackageSpaces
import com.zhijing.core.generated.pkg.PackageText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * 多空间（楼层 / 馆区）：默认空间取本设备位所在的那一个，切空间只换地图与点位，包级的东西不变；
 * 跨空间的点位能在列表 / 搜索里看到、按 id 找到（界面点了切过去）。
 *
 * 夹具：把 fixture-v12 导入后，在内存里再拼一个「2F」空间（同一张底图、复制两个点位到 2F），
 * 不经签名校验也不改真实内容包——测试专用。
 */
class MultiSpaceTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private class Built(val pkg: LoadedPackage, val slotDir: File, val blobDir: File)

    /** 导入夹具，返回包与两个目录（构造派生包时要用） */
    private fun imported(zip: String = "fixture-v12.zip"): Built {
        val dir = tmp.newFolder()
        val zipFile = File(dir, zip)
        zipFile.writeBytes(javaClass.classLoader!!.getResourceAsStream(zip)!!.readBytes())
        val root = File(dir, "content")
        val store = PackageStore(root, PackageTrust.parse(DEV_KEY))
        val result = store.importPackage(FilePackageSource(zipFile))
        assertTrue(result.toString(), result is ImportResult.Activated)
        val pkg = store.active()!!
        return Built(pkg, File(File(root, "slots"), pkg.slot), File(root, "blobs"))
    }

    /** 在夹具包上拼第二个空间「2F」：同一张底图，搬两个点位过去；[hereSpace] 给设备层标「您在这里」的空间 */
    private fun twoSpaces(hereSpace: (String) -> String? = { it }): GuideContent {
        val b = imported()
        val base = b.pkg
        val first = base.spaces.spaces.first()
        val second = PackageSpace(
            id = "s2",
            names = listOf(PackageText("zh-Hans", "2F"), PackageText("en", "2F")),
            basemap = first.basemap,
        )
        val moved = base.pois.pois.filter { it.spaceId == first.id }.take(2).map {
            it.copy(id = "${it.id}-f2", spaceId = "s2")
        }
        val device = (base.device ?: PackageDevice()).copy(hereSpaceId = hereSpace(first.id))
        val pkg = LoadedPackage(
            base.slot,
            base.manifest,
            PackageSpaces(listOf(first, second)),
            PackagePois(base.pois.pois + moved),
            base.routes,
            device,
            b.slotDir,
            b.blobDir,
        )
        return GuideContent(pkg)
    }

    private fun single(): GuideContent {
        val b = imported("fixture-v1.zip")
        return GuideContent(b.pkg)
    }

    @Test
    fun singleSpaceStaysAsBefore() {
        val c = single()
        assertFalse(c.multiSpace)
        assertEquals(1, c.spaces.size)
        assertEquals(c.spaces.first().id, c.space.id)
        assertEquals(c.space.id, c.defaultSpaceId)
        assertTrue(c.elsewhere().isEmpty())
        // 切到不存在的空间：留在原地，不崩
        assertEquals(c.space.id, c.inSpace("nope").space.id)
    }

    @Test
    fun defaultSpaceIsDeviceSpace() {
        val c = twoSpaces { "s2" }
        assertEquals("s2", c.defaultSpaceId)
        assertEquals("s2", c.space.id)
        assertTrue(c.multiSpace)
        // 「您在这里」只属于设备位所在的空间
        assertNotNull(c.here)
        assertNull(c.inSpace(c.spaces.first { it.id != "s2" }.id).here)
    }

    @Test
    fun defaultSpaceFallsBackToFirstWithoutDeviceSignal() {
        val c = twoSpaces { null }.inSpace("s2")
        assertEquals(c.spaces.first().id, c.defaultSpaceId)
        // 显式给了不存在的空间 id：回默认空间
        assertEquals(c.spaces.first().id, c.inSpace("nope").space.id)
    }

    @Test
    fun switchingSpaceChangesMapPointsAndKey() {
        val c = twoSpaces()
        val first = c.space.id
        val second = c.spaces.first { it.id != first }.id
        val other = c.inSpace(second)
        assertEquals(second, other.space.id)
        assertTrue(other.pois.all { it.spaceId == second })
        assertEquals(2, other.pois.size)
        assertFalse(c.mapKey == other.mapKey)
        // 包级的东西不随空间变
        assertEquals(c.languages, other.languages)
        assertEquals(c.custom.categories, other.custom.categories)
        assertEquals(c.manifest.contentHash, other.manifest.contentHash)
        assertEquals(c.pkg, other.pkg)
        // 已在本空间时返回自己
        assertTrue(other.inSpace(second) === other)
    }

    @Test
    fun crossSpacePoisAreFoundListedAndSearchable() {
        val c = twoSpaces()
        val second = c.spaces.first { it.id != c.space.id }.id
        val abroad = c.pkg.pois.pois.first { it.spaceId == second }
        assertEquals(abroad.id, c.poi(abroad.id)?.id)
        assertTrue(c.elsewhere().any { it.id == abroad.id })
        assertTrue(c.pois.none { it.id == abroad.id })
        val title = c.title(abroad, "zh-Hans").text
        val hit = c.search(title, "zh-Hans").firstOrNull { it.poi.id == abroad.id }
        assertNotNull("跨空间点位应能搜到", hit)
        // 当前空间的点位排在同分的前面
        val same = c.search(title, "zh-Hans")
        assertTrue(same.first().poi.spaceId == c.space.id || same.none { it.poi.spaceId == c.space.id })
    }

    @Test
    fun categoryCountCoversAllSpaces() {
        val c = twoSpaces()
        val key = c.categoryOf(c.pkg.pois.pois.first { it.spaceId != c.space.id })?.key
        assertNotNull(key)
        // 分类计数按整包算：别的空间有这类点位，分类不会因为本层没有就变灰
        assertTrue(c.countIn(key!!) > 0)
        assertTrue(c.elsewhere(key).isNotEmpty() || c.pois.any { c.categoryOf(it)?.key == key })
    }

    @Test
    fun nearbyListStaysInCurrentSpace() {
        val c = twoSpaces()
        val second = c.spaces.first { it.id != c.space.id }.id
        assertTrue(c.nearby().all { it.poi.spaceId == c.space.id })
        assertTrue(c.inSpace(second).nearby().all { it.poi.spaceId == second })
    }
}

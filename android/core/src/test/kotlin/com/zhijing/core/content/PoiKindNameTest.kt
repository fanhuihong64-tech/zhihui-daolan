package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageDisplayLevel
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.core.generated.pkg.PackagePoiText
import com.zhijing.core.generated.pkg.PackagePoiType
import com.zhijing.core.generated.pkg.PackagePois
import com.zhijing.core.generated.pkg.PackageText
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * 点位类型名（内容包 v1.8）：按当前语种的回退链取 types 里该类型的名字，链上没有取中文，
 * 点位没类型 / 老包无 types / 类型 id 对不上时回落到分类名。夹具沿用 fixture-v11.zip 的清单与空间。
 */
class PoiKindNameTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val trust = PackageTrust.parse(DEV_KEY)

    private fun contentWith(build: (spaceId: String) -> PackagePois): GuideContent {
        val store = PackageStore(File(tmp.root, "content"), trust)
        val source = File(tmp.root, "v11.zip").apply {
            writeBytes(
                PoiKindNameTest::class.java.classLoader!!.getResourceAsStream("fixture-v11.zip")!!.readBytes(),
            )
        }
        store.importPackage(FilePackageSource(source))
        val base = store.active()!!
        val spaceId = base.spaces.spaces.first().id
        return GuideContent(
            LoadedPackage(
                base.slot,
                base.manifest,
                base.spaces,
                build(spaceId),
                base.routes,
                base.device,
                File(tmp.root, "slot"),
                File(tmp.root, "blobs"),
            ),
        )
    }

    private fun poi(spaceId: String, iconKey: String, typeId: String?): PackagePoi =
        PackagePoi(
            id = "poi-kind",
            spaceId = spaceId,
            typeId = typeId,
            code = null,
            iconKey = iconKey,
            x = 0.0,
            y = 0.0,
            displayLevel = PackageDisplayLevel.MID,
            labelPrinted = false,
            texts = listOf(PackagePoiText(lang = "zh-Hans", title = "湖心亭")),
            aliases = emptyList(),
            searchKeys = emptyList(),
            openHours = emptyList(),
            images = emptyList(),
            audio = emptyList(),
        )

    private fun types(vararg names: Pair<String, String>) = listOf(
        PackagePoiType(
            id = "t1",
            iconKey = "ic_poi_scenic",
            names = names.map { (lang, text) -> PackageText(lang = lang, text = text) },
        ),
    )

    private fun packageOf(
        spaceId: String,
        typeId: String?,
        types: List<PackagePoiType>?,
        iconKey: String = "ic_poi_scenic",
    ) = PackagePois(pois = listOf(poi(spaceId, iconKey, typeId)), types = types)

    private fun fallbackToCategory(c: GuideContent, lang: String): String? {
        val p = c.pois.single()
        return c.categoryOf(p)?.let { category -> c.pick(category.names, lang)?.text }
    }

    @Test
    fun japaneseNameWhenPresent() {
        val c = contentWith { spaceId ->
            packageOf(spaceId, "t1", types("zh-Hans" to "景点", "en" to "Sights", "ja" to "見どころ"))
        }
        assertEquals("見どころ", c.kindName(c.pois.single(), "ja"))
    }

    @Test
    fun missingLanguageFollowsChainThenChinese() {
        val c = contentWith { spaceId ->
            packageOf(spaceId, "t1", types("zh-Hans" to "景点", "en" to "Sights"))
        }
        // 夹具的回退链 ko → ja → en → zh-Hans：没有 ko/ja 时取英文
        assertEquals("Sights", c.kindName(c.pois.single(), "ko"))
        val zhOnly = contentWith { spaceId -> packageOf(spaceId, "t1", types("zh-Hans" to "景点")) }
        assertEquals("景点", zhOnly.kindName(zhOnly.pois.single(), "ko"))
    }

    @Test
    fun oldPackageWithoutTypesFallsBackToCategory() {
        val c = contentWith { spaceId -> packageOf(spaceId, null, null) }
        assertEquals(fallbackToCategory(c, "ja"), c.kindName(c.pois.single(), "ja"))
    }

    @Test
    fun danglingTypeIdFallsBackWithoutCrash() {
        val c = contentWith { spaceId ->
            packageOf(spaceId, "t-missing", types("zh-Hans" to "景点"))
        }
        assertEquals(fallbackToCategory(c, "ja"), c.kindName(c.pois.single(), "ja"))
    }

    @Test
    fun emptyTypeNamesFallBackToCategory() {
        val c = contentWith { spaceId ->
            packageOf(
                spaceId,
                "t1",
                listOf(PackagePoiType(id = "t1", iconKey = null, names = emptyList())),
            )
        }
        assertEquals(fallbackToCategory(c, "ja"), c.kindName(c.pois.single(), "ja"))
    }

    @Test
    fun unrelatedLanguageOnlyFallsBackToCategory() {
        val c = contentWith { spaceId -> packageOf(spaceId, "t1", types("fr" to "Site")) }
        assertEquals(fallbackToCategory(c, "ja"), c.kindName(c.pois.single(), "ja"))
    }
}

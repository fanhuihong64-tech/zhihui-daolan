package com.zhijing.core.customize

import com.zhijing.core.content.ContentFormat
import com.zhijing.core.generated.pkg.PackageBrand
import com.zhijing.core.generated.pkg.PackageBrandLogos
import com.zhijing.core.generated.pkg.PackageDisplayLevel
import com.zhijing.core.generated.pkg.PackageLogo
import com.zhijing.core.generated.pkg.PackageMediaRef
import com.zhijing.core.generated.pkg.PackageMediaRefRole
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.core.generated.pkg.PackageTerminalConfig
import com.zhijing.core.generated.pkg.PackageText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZonedDateTime
import java.time.ZoneId

/** 待机播放的规整与按时段取组、品牌 Logo 与欢迎语的取用（终端体验设计 §12.4） */
class StandbyTest {
    private val zone = "Asia/Shanghai"

    private fun terminal(standby: String?, attractCaption: String? = null): PackageTerminalConfig {
        val extra = buildString {
            if (standby != null) append(""","standby":$standby""")
            if (attractCaption != null) append(""","attractCaption":"$attractCaption"""")
        }
        val raw = """{"theme":"dark","layoutPortrait":"map","layoutLandscape":"map",
            "modules":{"search":true,"categories":true,"nearby":true,"routes":true,"time":true,"weather":true,"notices":true},
            "categories":[],"attractMode":"drift","attractDriftMs":50000,"idleHomeSeconds":60,"idleAttractSeconds":180$extra}"""
        return ContentFormat.json.decodeFromString(PackageTerminalConfig.serializer(), raw)
    }

    private fun poi(id: String, vararg images: Pair<String, PackageMediaRefRole?>) = PackagePoi(
        id = id, spaceId = "s", iconKey = "scenic", x = 0.0, y = 0.0, displayLevel = PackageDisplayLevel.values().first(),
        labelPrinted = true, texts = emptyList(), aliases = emptyList(), searchKeys = emptyList(), openHours = emptyList(),
        images = images.map { (f, role) -> PackageMediaRef(file = f, sha256 = "0".repeat(64), role = role) }, audio = emptyList(),
    )

    private val present = setOf("blobs/a.webp", "blobs/v.mp4", "blobs/v.webp", "blobs/cover.webp", "blobs/night.webp")
    private val exists: (String) -> Boolean = { it in present }

    private fun at(iso: String) = ZonedDateTime.parse(iso).withZoneSameInstant(ZoneId.of(zone)).toInstant().toEpochMilli()

    private val full = """{"idleSeconds":120,"caption":"测试文本：待机说明","items":[
        {"kind":"image","mediaId":"m1","poiId":null,"file":"blobs/a.webp","durationMs":5000,"transition":"fade"},
        {"kind":"image","mediaId":"m2","poiId":null,"file":"blobs/gone.webp","durationMs":5000,"transition":"fade"},
        {"kind":"image","mediaId":"m3","poiId":null,"file":null,"durationMs":5000,"transition":"fade"},
        {"kind":"video","mediaId":"m4","poiId":null,"file":"blobs/v.mp4","posterFile":"blobs/v.webp","durationMs":null,"transition":"none"},
        {"kind":"poi","mediaId":null,"poiId":"p1","durationMs":999999,"transition":"fade"},
        {"kind":"poi","mediaId":null,"poiId":"p-missing","durationMs":5000,"transition":"fade"},
        {"kind":"poi","mediaId":null,"poiId":"p2","durationMs":5000,"transition":"fade"}],
      "periods":[
        {"from":"20:00","to":"08:00","weekdays":[5],"items":[{"kind":"image","mediaId":"n","poiId":null,"file":"blobs/night.webp","durationMs":2000,"transition":"fade"}]},
        {"from":"09:00","to":"12:00","weekdays":[],"items":[{"kind":"image","mediaId":"x","poiId":null,"file":"blobs/gone.webp","durationMs":5000,"transition":"fade"}]}]}"""

    private val pois = listOf(
        poi("p1", "blobs/gallery-missing.webp" to PackageMediaRefRole.GALLERY, "blobs/cover.webp" to PackageMediaRefRole.COVER),
        poi("p2", "blobs/nothing.webp" to null),
    )

    @Test
    fun skipsMissingAndNormalizes() {
        val plan = Standbys.from(terminal(full), pois, zone, exists)!!
        assertEquals(120, plan.idleSeconds)
        assertEquals("测试文本：待机说明", plan.caption)
        assertEquals(3, plan.slides.size)
        val img = plan.slides[0] as StandbySlide.Image
        assertEquals(5_000L, img.durationMs)
        assertTrue(img.fade)
        val video = plan.slides[1] as StandbySlide.Video
        assertEquals("blobs/v.webp", video.posterFile)
        assertNull(video.durationMs)
        val poi = plan.slides[2] as StandbySlide.Poi
        assertEquals("blobs/cover.webp", poi.coverFile)
        assertEquals(Standbys.DEFAULT_SLIDE_MS, poi.durationMs) // 999 秒超出 3–600 → 8 秒
        // 第二个时段一项都放不了，整段丢掉
        assertEquals(1, plan.periods.size)
        assertEquals(Standbys.DEFAULT_SLIDE_MS, plan.periods[0].slides[0].durationMs) // 2 秒低于 3 秒 → 8 秒
    }

    @Test
    fun periodsByLocalTimeWeekdayAndMidnight() {
        val plan = Standbys.from(terminal(full), pois, zone, exists)!!
        val night = plan.periods[0].slides
        // 2026-11-13 是周五：周五 21:00 命中
        assertEquals(night, plan.slidesAt(at("2026-11-13T21:00:00+08:00")))
        // 周六 02:00 属于周五晚上那段（跨午夜按前一天）
        assertEquals(night, plan.slidesAt(at("2026-11-14T02:00:00+08:00")))
        // 周五 02:00 属于周四晚上，不命中
        assertEquals(plan.slides, plan.slidesAt(at("2026-11-13T02:00:00+08:00")))
        // 周六 21:00 不在星期里
        assertEquals(plan.slides, plan.slidesAt(at("2026-11-14T21:00:00+08:00")))
        // 用项目时区：UTC 13:00 = 上海 21:00
        assertEquals(night, plan.slidesAt(at("2026-11-13T13:00:00Z")))
        // 到点结束（[from, to)）
        assertEquals(plan.slides, plan.slidesAt(at("2026-11-14T08:00:00+08:00")))
    }

    @Test
    fun fallbacks() {
        assertNull(Standbys.from(terminal(null), pois, zone, exists))
        val nothing = """{"idleSeconds":5,"items":[{"kind":"video","mediaId":"m","poiId":null,"file":null,"durationMs":null,"transition":"fade"}],"periods":[]}"""
        assertNull(Standbys.from(terminal(nothing), pois, zone, exists))
        val one = """{"idleSeconds":5,"caption":" ","items":[{"kind":"image","mediaId":"m","poiId":null,"file":"blobs/a.webp","durationMs":null,"transition":"none"}],"periods":[]}"""
        val plan = Standbys.from(terminal(one, attractCaption = "测试文本：屏保说明"), pois, zone, exists)!!
        assertEquals(Standbys.DEFAULT_IDLE_SECONDS, plan.idleSeconds)
        assertEquals("测试文本：屏保说明", plan.caption)
        assertEquals(Standbys.DEFAULT_SLIDE_MS, plan.slides[0].durationMs)
        assertNull(Standbys.from(terminal(one), pois, zone, exists)!!.caption)
    }

    private fun logo(name: String) = PackageLogo(file = "$name.png", width = 10, height = 4, topbarFile = "$name-t.png", screensaverFile = "$name-s.png")

    @Test
    fun brandLogoAndWelcome() {
        val both = PackageBrand(PackageBrandLogos(logo("hl"), logo("hd"), logo("sl"), null), null, emptyList())
        assertEquals("hd.png", Brands.logoFor(both, dark = true)!!.file)
        assertEquals("hl.png", Brands.logoFor(both, dark = false)!!.file)
        assertEquals("sl.png", Brands.logoFor(both, dark = true, square = true)!!.file) // 缺深底方版 → 浅底方版
        val lightOnly = PackageBrand(PackageBrandLogos(logo("hl"), null, null, null), null, emptyList())
        assertEquals("hl.png", Brands.logoFor(lightOnly, dark = true)!!.file)
        assertEquals("hl.png", Brands.logoFor(lightOnly, dark = true, square = true)!!.file)
        assertNull(Brands.logoFor(PackageBrand(PackageBrandLogos(null, null, null, null), null, emptyList()), dark = true))
        assertNull(Brands.logoFor(null, dark = false))

        val w = PackageBrand(
            PackageBrandLogos(null, null, null, null),
            null,
            listOf(PackageText("zh-Hans", "测试文本：欢迎"), PackageText("en", "Test text: welcome"), PackageText("ja", " ")),
        )
        assertEquals("Test text: welcome", Brands.welcome(w, listOf("en", "zh-Hans")))
        assertEquals("测试文本：欢迎", Brands.welcome(w, listOf("ja", "zh-Hans")))
        assertEquals("测试文本：欢迎", Brands.welcome(w, listOf("ko")))
        assertNull(Brands.welcome(null, listOf("en")))
    }
}

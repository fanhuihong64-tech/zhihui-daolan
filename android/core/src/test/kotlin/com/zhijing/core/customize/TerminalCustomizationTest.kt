package com.zhijing.core.customize

import com.zhijing.core.content.ContentFormat
import com.zhijing.core.design.TerminalScale
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.generated.pkg.PackageDevice
import com.zhijing.core.generated.pkg.PackageModuleKey
import com.zhijing.core.generated.pkg.PackagePower
import com.zhijing.core.generated.pkg.PackageSound
import com.zhijing.core.generated.pkg.PackageTerminalConfig
import com.zhijing.core.generated.pkg.PackageThemeSchedule
import com.zhijing.core.generated.pkg.PackageVolumePeriod
import com.zhijing.core.generated.protocol.PowerScheduleRule
import com.zhijing.core.generated.protocol.SetPowerScheduleParams
import com.zhijing.core.power.PowerPlans
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.OffsetDateTime

private fun res(name: String): String =
    TerminalCustomizationTest::class.java.classLoader!!.getResourceAsStream(name)!!.readBytes().toString(Charsets.UTF_8)

/**
 * 终端定制：与 Node 对拍（terminal-runtime-v1.json、terminal-custom-v1.json，与 web/tools/package-build/test/vectors 同一份字节），
 * 加上回落、按时段切换、计划执行的单测。
 */
class TerminalCustomizationTest {
    private val json: Json = ContentFormat.json
    private val runtime = Json.parseToJsonElement(res("terminal-runtime-v1.json")).jsonObject
    private val custom = Json.parseToJsonElement(res("terminal-custom-v1.json")).jsonObject

    private fun terminal(e: JsonElement) = json.decodeFromJsonElement(PackageTerminalConfig.serializer(), e)

    private fun key(k: PackageModuleKey) = k.name.lowercase()

    /** Kotlin 运行配置 → 与 terminal.ts 的 TerminalRuntime 同形的 JSON（只用来对拍） */
    private fun shape(c: TerminalCustomization): JsonObject = buildJsonObject {
        putJsonObject("theme") {
            put("mode", c.themeMode.name.lowercase())
            put("lightFrom", c.lightFrom)
            put("darkFrom", c.darkFrom)
        }
        put("brandColor", c.brandColor)
        put("fontScale", c.fontTier.name.lowercase())
        put("layoutPortrait", c.layoutPortrait.name.lowercase())
        put("layoutLandscape", c.layoutLandscape.name.lowercase())
        putJsonArray("modules") { c.modules.forEach { add(key(it)) } }
        putJsonArray("categories") { c.categories.forEach { add(it.key) } }
        putJsonObject("attract") {
            put("mode", c.attract.mode.name.lowercase())
            put("driftMs", c.attract.driftMs)
            put("highlights", c.attract.highlights)
            put("carouselMs", c.attract.carouselMs)
        }
        putJsonObject("idle") {
            put("homeSeconds", c.idleHomeSeconds)
            put("attractSeconds", c.idleAttractSeconds)
        }
        putJsonObject("languages") {
            putJsonArray("enabled") { c.languages.forEach { add(it) } }
            put("default", c.defaultLanguage)
        }
        putJsonObject("accessibility") {
            put("largeText", c.a11y.largeText)
            put("voice", c.a11y.voice)
            put("highContrast", c.a11y.highContrast)
            put("reachBand", c.a11y.reachBand)
        }
        put("keySound", c.keySound)
        val v = c.volume
        if (v == null) {
            put("volume", JsonNull)
        } else {
            putJsonObject("volume") {
                put("otherPercent", v.otherPercent)
                putJsonArray("periods") {
                    v.periods.forEach { p -> add(buildJsonObject { put("from", p.from); put("to", p.to); put("percent", p.percent) }) }
                }
            }
        }
        val p = c.power
        if (p == null) {
            put("power", JsonNull)
        } else {
            putJsonObject("power") {
                put("on", p.on)
                put("off", p.off)
                putJsonArray("offWeekdays") { p.offWeekdays.forEach { add(it) } }
            }
        }
        putJsonObject("guide") {
            put("enabled", c.guide.enabled)
            put("persona", c.guide.persona)
            put("tone", c.guide.tone.name.lowercase())
            put("offline", c.guide.offline.name.lowercase())
        }
    }

    /** 数字统一成 double 再比（Node 的 1.5 / 50000 与 Kotlin 的 Int 写法不同） */
    private fun norm(e: JsonElement): JsonElement = when (e) {
        is JsonObject -> JsonObject(e.mapValues { norm(it.value) })
        is JsonArray -> JsonArray(e.map(::norm))
        is JsonPrimitive -> if (!e.isString && e !== JsonNull && e.content.toDoubleOrNull() != null) JsonPrimitive(e.double) else e
    }

    @Test
    fun `与 Node 对拍：规整结果、字体倍数、各时刻的主题音量与开关机`() {
        val cases = runtime["cases"]!!.jsonArray
        assertTrue(cases.size >= 8)
        for (item in cases) {
            val case = item.jsonObject
            val name = case["name"]!!.jsonPrimitive.content
            val ctx = case["ctx"]!!.jsonObject
            val c = TerminalCustomizations.from(
                terminal(case["terminal"]!!),
                ctx["languages"]!!.jsonArray.map { it.jsonPrimitive.content },
                ctx["defaultLanguage"]!!.jsonPrimitive.content,
                ctx["timeZone"]!!.jsonPrimitive.content,
            )
            val expected = case["expected"]!!.jsonObject
            assertEquals(name, norm(expected["runtime"]!!), norm(shape(c)))
            assertEquals(name, expected["fontMultiplier"]!!.jsonPrimitive.double, c.fontMultiplier(false).toDouble(), 1e-9)
            assertEquals(name, expected["fontMultiplierLargeText"]!!.jsonPrimitive.double, c.fontMultiplier(true).toDouble(), 1e-9)
            val plan = c.powerPlan()
            for (a in expected["at"]!!.jsonArray) {
                val at = a.jsonObject
                val iso = at["at"]!!.jsonPrimitive.content
                val ms = OffsetDateTime.parse(iso).toInstant().toEpochMilli()
                assertEquals("$name $iso 主题", at["theme"]!!.jsonPrimitive.content, c.themeAt(ms).name.lowercase())
                val vol = at["volume"]!!
                assertEquals("$name $iso 音量", if (vol is JsonNull) null else vol.jsonPrimitive.content.toInt(), c.volumeAt(ms))
                // 开关机走与指令下发同一套 PowerPlans（按事件找最近一次开 / 关），结果要与 Node 的按区间判断一致
                val off = plan?.let { PowerPlans.isOffAt(it, ms) } ?: false
                assertEquals("$name $iso 关机", at["powerOff"]!!.jsonPrimitive.boolean, off)
            }
        }
    }

    @Test
    fun `设备层选用：带 terminal 的设备位整体用它，其余用清单的`() {
        val expected = custom["expected"]!!.jsonObject
        val common = terminal(expected["common"]!!)
        for (l in expected["layers"]!!.jsonArray) {
            val layer = l.jsonObject
            val own = layer["terminal"]?.let(::terminal)
            val device = PackageDevice(slotId = layer["slotId"]!!.jsonPrimitive.content, terminal = own)
            val picked = own ?: common
            assertEquals(terminal(layer["effective"]!!), picked)
            assertEquals(picked, device.terminal ?: common)
        }
    }

    @Test
    fun `地图自动回中秒数：缺省 15，0 关闭，越界回落 15`() {
        assertEquals(15, of(base).idleRecenterSeconds)
        assertEquals(0, TerminalCustomizations.from(base, listOf("zh-Hans"), "zh-Hans", "Asia/Shanghai", 0).idleRecenterSeconds)
        assertEquals(30, TerminalCustomizations.from(base, listOf("zh-Hans"), "zh-Hans", "Asia/Shanghai", 30L).idleRecenterSeconds)
        assertEquals(15, TerminalCustomizations.from(base, listOf("zh-Hans"), "zh-Hans", "Asia/Shanghai", 9999).idleRecenterSeconds)
        // 契约 terminal.idleRecenterSeconds（feat/customize-v2）：from 缺省读它，of 经 pick 后传入（单台覆盖优先）
        assertEquals(45, of(base.copy(idleRecenterSeconds = 45L)).idleRecenterSeconds)
        assertEquals(0, of(base.copy(idleRecenterSeconds = 0L)).idleRecenterSeconds)
        assertEquals(15, of(base.copy(idleRecenterSeconds = 3L)).idleRecenterSeconds)
    }

    private val base: PackageTerminalConfig by lazy {
        terminal(runtime["cases"]!!.jsonArray.first { it.jsonObject["name"]!!.jsonPrimitive.content == "base-only" }.jsonObject["terminal"]!!)
    }

    private fun of(t: PackageTerminalConfig, zone: String = "Asia/Shanghai") = TerminalCustomizations.from(t, listOf("zh-Hans", "en"), "zh-Hans", zone)

    private fun at(iso: String) = OffsetDateTime.parse(iso).toInstant().toEpochMilli()

    @Test
    fun `回落：值不合法时用平台默认`() {
        val c = of(
            base.copy(
                brandColor = "#12345",
                themeSchedule = PackageThemeSchedule("7:00", "18:30"),
                attractDriftMs = 1_000,
                attractCarouselMs = 999_999,
                idleHomeSeconds = 5,
                idleAttractSeconds = 99_999,
                uiLanguages = listOf("fr"),
                uiDefaultLanguage = "fr",
                sound = PackageSound(keySound = false, otherPercent = 140, periods = listOf(PackageVolumePeriod("25:00", "08:00", 50), PackageVolumePeriod("08:00", "09:00", 30))),
                power = PackagePower("07:00", "24:00", listOf(1)),
            ),
        )
        assertNull(c.brandColor)
        assertEquals(ThemeMode.DARK, c.themeMode)
        assertEquals(TerminalCustomizations.DEFAULT_DRIFT_MS, c.attract.driftMs)
        assertEquals(TerminalCustomizations.DEFAULT_CAROUSEL_MS, c.attract.carouselMs)
        assertEquals(60, c.idleHomeSeconds)
        assertEquals(180, c.idleAttractSeconds)
        assertEquals(listOf("zh-Hans", "en"), c.languages)
        assertEquals("zh-Hans", c.defaultLanguage)
        assertFalse(c.keySound)
        assertEquals(60, c.volume?.otherPercent)
        assertEquals(listOf(VolumePeriod("08:00", "09:00", 30)), c.volume?.periods)
        assertNull(c.power)
        assertNull(c.powerPlan())
        // 旧包没有声音设置：不碰系统音量
        assertNull(of(base).volumeAt(at("2026-11-09T12:00:00+08:00")))
    }

    @Test
    fun `按时段切换：白天浅色、傍晚后深色，按项目时区不按设备时区`() {
        val c = of(base.copy(themeSchedule = PackageThemeSchedule("07:00", "18:30")))
        assertEquals(ThemeTone.DARK, c.themeAt(at("2026-11-09T06:59:59+08:00")))
        assertEquals(ThemeTone.LIGHT, c.themeAt(at("2026-11-09T07:00:00+08:00")))
        assertEquals(ThemeTone.LIGHT, c.themeAt(at("2026-11-09T18:29:00+08:00")))
        assertEquals(ThemeTone.DARK, c.themeAt(at("2026-11-09T18:30:00+08:00")))
        // 同一时刻在伦敦项目是凌晨：深色
        val london = of(base.copy(themeSchedule = PackageThemeSchedule("07:00", "18:30")), "Europe/London")
        assertEquals(ThemeTone.DARK, london.themeAt(at("2026-11-09T12:00:00+08:00")))
        assertEquals(ThemeTone.LIGHT, london.themeAt(at("2026-11-09T20:00:00+08:00")))
    }

    @Test
    fun `计划执行：开关机计划交给 PowerPlans，下一次事件与关屏时段正确`() {
        val c = of(base.copy(power = PackagePower("07:30", "22:00", listOf(7))))
        val plan = c.powerPlan()!!
        assertEquals(setOf(1, 2, 3, 4, 5, 6), plan.rules.single().days)
        assertFalse(PowerPlans.isOffAt(plan, at("2026-11-14T12:00:00+08:00"))) // 周六开
        assertTrue(PowerPlans.isOffAt(plan, at("2026-11-15T12:00:00+08:00"))) // 周日全天关
        assertTrue(PowerPlans.isOffAt(plan, at("2026-11-16T07:00:00+08:00")))
        val next = PowerPlans.nextEvent(plan, at("2026-11-15T12:00:00+08:00"))!!
        assertEquals(at("2026-11-16T07:30:00+08:00"), next.atMs)
        // 指令下发的计划优先于内容包里的
        val command = SetPowerScheduleParams("Asia/Shanghai", listOf(PowerScheduleRule(listOf(1L, 2L, 3L, 4L, 5L, 6L, 7L), "06:00", "23:00")))
        assertEquals(command, PowerPlans.effective(command, c.powerParams()))
        assertEquals(c.powerParams(), PowerPlans.effective(null, c.powerParams()))
        assertEquals(c.powerParams(), PowerPlans.effective(SetPowerScheduleParams("Asia/Shanghai", emptyList()), c.powerParams()))
        assertNull(of(base).powerParams())
    }

    @Test
    fun `音量：跨夜时段与先到先得`() {
        val c = of(
            base.copy(
                sound = PackageSound(
                    keySound = true,
                    otherPercent = 50,
                    periods = listOf(PackageVolumePeriod("21:00", "07:00", 10), PackageVolumePeriod("07:00", "21:00", 80), PackageVolumePeriod("12:00", "13:00", 100)),
                ),
            ),
        )
        assertEquals(10, c.volumeAt(at("2026-11-09T02:00:00+08:00")))
        assertEquals(80, c.volumeAt(at("2026-11-09T12:30:00+08:00")))
        assertEquals(10, c.volumeAt(at("2026-11-09T21:00:00+08:00")))
    }

    @Test
    fun `配色：品牌色只换主操作，高对比加重文字`() {
        val brand = TerminalTokens.parseHex("#2B5F92")!!
        val c = TerminalTokens.colorsFor(light = false, brand = brand)
        assertEquals(brand, c.actionFill)
        assertEquals(TerminalTokens.Dark.keyFigure, c.keyFigure)
        assertEquals(TerminalTokens.Dark.surfacePage, c.surfacePage)
        val hc = TerminalTokens.colorsFor(light = true, highContrast = true)
        assertEquals(TerminalTokens.Light.textPrimary, hc.textSecondary)
        assertEquals(TerminalTokens.Light, TerminalTokens.colorsFor(light = true))
        assertNull(TerminalTokens.parseHex("2B5F92"))
    }

    @Test
    fun `字体档与低位操作带`() {
        assertEquals(1.0f, TerminalScale.fontCoefficient(null, null, FontTier.STANDARD.multiplier), 1e-6f)
        // 86 寸物理系数 0.85，特大档再乘 1.5
        assertEquals(0.85f * 1.5f, TerminalScale.fontCoefficient(86f, null, FontTier.XLARGE.multiplier), 1e-6f)
        // 55 寸竖屏（高约 1218 mm），下沿离地 600：操作带 400–1200 mm 落在屏幕下半
        val band = TerminalScale.reachBand(1080, 1920, 55.0, 600)
        assertNotNull(band)
        val (top, low) = band!!
        assertTrue(top > 0.45f && top < 0.55f)
        assertEquals(1f, low, 1e-6f)
        assertNull(TerminalScale.reachBand(1080, 1920, null, 600))
        assertNull(TerminalScale.reachBand(1080, 1920, 55.0, 1300))
    }

    @Test
    fun `模块顺序：去重、补齐、按开关过滤`() {
        val c = of(base.copy(moduleOrder = listOf(PackageModuleKey.NEARBY, PackageModuleKey.NEARBY, PackageModuleKey.TIME)))
        assertEquals(listOf(PackageModuleKey.NEARBY, PackageModuleKey.TIME, PackageModuleKey.SEARCH, PackageModuleKey.CATEGORIES), c.modules)
        assertTrue(c.has(PackageModuleKey.SEARCH))
        assertFalse(c.has(PackageModuleKey.WEATHER))
    }
}

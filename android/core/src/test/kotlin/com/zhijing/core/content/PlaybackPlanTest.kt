package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageLanguage
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.core.generated.pkg.PackagePoiPlaybackAdvance
import com.zhijing.core.generated.pkg.PackagePoiPlaybackNarration
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * 内容包 v1.4 点位图片视频播放编排：与 Node 对拍（poi-playback-v14.json，与
 * web/tools/package-build/test/vectors/poi-playback-v14.json 同一份字节，Node 侧的测试会比对两份字节）。
 * 点位用生成的 PackagePoi 解析：v1.4 新字段（playback、muted、captions、videoEnd）都可空带默认值，
 * 去掉它们的旧包照常解析。
 */
class PlaybackPlanTest {
    private val raw = PlaybackPlanTest::class.java.classLoader!!.getResourceAsStream("poi-playback-v14.json")!!.readBytes()
    private val vec: JsonObject = Json.parseToJsonElement(raw.toString(Charsets.UTF_8)).jsonObject
    private val json = Json { ignoreUnknownKeys = true }
    private val manifest = vec["manifest"]!!.jsonObject
    private val settings = json.decodeFromJsonElement(ListSerializer(PackageLanguage.serializer()), manifest["languageSettings"]!!)
    private val fallback = manifest["fallbackLanguages"]!!.jsonArray.map { it.jsonPrimitive.content }
    private val defaultLanguage = manifest["defaultLanguage"]!!.jsonPrimitive.content
    private val pois = vec["pois"]!!.jsonArray.map { json.decodeFromJsonElement(PackagePoi.serializer(), it) }.associateBy { it.id }

    private fun chain(lang: String) = ContentSelect.languageChain(defaultLanguage, fallback, settings, lang)
    private fun JsonElement.strOrNull(): String? = if (this is JsonNull) null else jsonPrimitive.content
    private fun JsonElement.longOrNull(): Long? = if (this is JsonNull) null else jsonPrimitive.long

    @Test
    fun parsesV14Fields() {
        val p = pois.getValue("p-v14").playback
        assertNotNull(p)
        assertEquals(PackagePoiPlaybackAdvance.AUTO, p!!.advance)
        assertEquals(8000L, p.imageMs)
        assertEquals(PackagePoiPlaybackNarration.PAUSE_NARRATION, p.narration)
        assertEquals(3, p.items.size)
        assertEquals(false, p.items[0].muted)
        assertEquals(2, p.items[0].captions?.size)
        // 图片项没有 muted：可空默认 null
        assertNull(p.items[1].muted)
        // 旧包没有 playback
        assertNull(pois.getValue("p-legacy").playback)
    }

    @Test
    fun legacyPoiWithoutV14FieldsStillParses() {
        val legacy = """
            {"id":"old","spaceId":"s","code":null,"iconKey":"ic_poi_scenic","x":1,"y":2,"displayLevel":"far",
             "labelPrinted":false,"texts":[],"aliases":[],"searchKeys":[],"openHours":[],
             "images":[{"lang":null,"file":"blobs/a.webp","sha256":"${"a".repeat(64)}","durationMs":null}],"audio":[]}
        """.trimIndent()
        val poi = json.decodeFromString(PackagePoi.serializer(), legacy)
        assertNull(poi.playback)
        assertNull(poi.videos)
        val plan = PlaybackPlan.plan(chain("zh-Hans"), poi, "zh-Hans")
        assertEquals(PlaybackPlan.Mode.AUTO, plan.mode)
        assertEquals(listOf(6000L), plan.steps.map { it.durationMs })
        assertEquals(6000L, plan.totalMs)
    }

    @Test
    fun plansMatchNode() {
        for (c in vec["cases"]!!.jsonArray.map { it.jsonObject }) {
            val lang = c["lang"]!!.jsonPrimitive.content
            val poi = pois.getValue(c["poiId"]!!.jsonPrimitive.content)
            val want = c["plan"]!!.jsonObject
            val got = PlaybackPlan.plan(chain(lang), poi, lang)
            val label = "${poi.id} / $lang"
            assertEquals(label, want["mode"]!!.jsonPrimitive.content, got.mode.name.lowercase())
            assertEquals(label, want["totalMs"]!!.longOrNull(), got.totalMs)
            val steps = want["steps"]!!.jsonArray.map { it.jsonObject }
            assertEquals(label, steps.size, got.steps.size)
            for ((i, s) in steps.withIndex()) {
                val g = got.steps[i]
                val at = "$label #$i"
                assertEquals(at, s["kind"]!!.jsonPrimitive.content, g.kind.name.lowercase())
                assertEquals(at, s["file"]!!.jsonPrimitive.content, g.file)
                assertEquals(at, s["posterFile"]!!.strOrNull(), g.posterFile)
                assertEquals(at, s["durationMs"]!!.longOrNull(), g.durationMs)
                assertEquals(at, s["advance"]!!.jsonPrimitive.content, g.advance.name.lowercase())
                assertEquals(at, s["muted"]!!.jsonPrimitive.boolean, g.muted)
                assertEquals(at, s["pauseNarration"]!!.jsonPrimitive.boolean, g.pauseNarration)
                assertEquals(at, s["muteWhileNarrating"]!!.jsonPrimitive.boolean, g.muteWhileNarrating)
                assertEquals(at, s["caption"]!!.strOrNull(), g.caption)
            }
        }
    }
}
